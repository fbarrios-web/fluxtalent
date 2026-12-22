import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const screeningQuestionSchema = z.object({
  question: z.string().min(3).max(300),
  required: z.boolean().default(false),
  qtype: z.enum(["text", "single", "multi", "range"]).default("text"),
  options: z.array(z.object({
    value: z.string().min(1).max(120),
    discard: z.boolean().default(false),
    min: z.number().nullable().optional(),
    max: z.number().nullable().optional(),
    discard_below: z.boolean().optional(),
    discard_above: z.boolean().optional(),
  })).max(20).default([]),
});

export const createVacancy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      title: z.string().min(2).max(120),
      area: z.string().max(80).optional(),
      seniority: z.enum(["intern", "junior", "mid", "senior", "lead", "manager", "director"]).optional(),
      modality: z.enum(["remote", "hybrid", "onsite"]).optional(),
      location: z.string().max(120).optional(),
      work_schedule: z.string().max(200).optional(),
      image_url: z.string().url().optional().or(z.literal("")),
      description: z.string().max(5000).optional(),
      responsibilities: z.string().max(5000).optional(),
      requirements: z.string().max(5000).optional(),
      nice_to_have: z.string().max(5000).optional(),
      competencies: z.array(z.string().max(60)).max(20).optional(),
      min_match: z.number().int().min(0).max(100).default(60),
      status: z.enum(["draft", "active", "paused", "closed"]).default("draft"),
      screening: z.array(screeningQuestionSchema).max(10).default([]),
      sensitive_field_ids: z.array(z.string().max(60)).max(6).optional(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    let { data: profile } = await supabase.from("profiles").select("org_id").eq("id", userId).maybeSingle();

    // Backfill: if profile/org missing (e.g. trigger failed at signup), create them now
    if (!profile?.org_id) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: u } = await supabaseAdmin.auth.admin.getUserById(userId);
      const email = u?.user?.email ?? "";
      const meta = (u?.user?.user_metadata ?? {}) as Record<string, string>;
      const { data: newOrg, error: orgErr } = await supabaseAdmin
        .from("organizations")
        .insert({ name: meta.org_name || "Mi empresa", trial_ends_at: new Date(Date.now() + 15 * 86400000).toISOString(), subscription_status: "trialing" })
        .select("id").single();
      if (orgErr) throw orgErr;
      const { error: profErr } = await supabaseAdmin.from("profiles").upsert({
        id: userId, org_id: newOrg.id, display_name: meta.display_name || email.split("@")[0] || "Usuario",
      });
      if (profErr) throw profErr;
      await supabaseAdmin.from("user_roles").upsert({ user_id: userId, role: "recruiter" as any }, { onConflict: "user_id,role" });
      profile = { org_id: newOrg.id };
    }

    // Solo pedimos el nombre de la empresa. La conexión con Google/Microsoft
    // se pide recién cuando se agenda o se envían emails, no para crear la vacante.
    const { data: gateOrg } = await supabase
      .from("organizations").select("name").eq("id", profile.org_id!).maybeSingle();
    if (!gateOrg?.name) {
      throw new Error("Completá el nombre de la empresa en Configuración antes de crear vacantes.");
    }

    // Promo "Starter free 1 mes": se activa con la primera vacante.
    const { grantStarterPromoIfEligible } = await import("@/lib/promo.server");
    const promoEndsAt = await grantStarterPromoIfEligible(supabase, profile.org_id!);

    // Plan limit: active vacancies + subscription must be active.
    const { assertCanCreateVacancy } = await import("@/lib/plan-limits");
    await assertCanCreateVacancy(supabase, profile.org_id!);
    const { data: subOrg } = await supabase
      .from("organizations")
      .select("subscription_status, trial_ends_at, current_period_end, grace_until, is_unlimited")
      .eq("id", profile.org_id!)
      .maybeSingle();
    {
      const { canWriteOrg } = await import("@/lib/entitlement");
      if (!canWriteOrg(subOrg)) {
        throw new Error("Tu suscripción no está activa. Reactivala para crear nuevas vacantes.");
      }
    }


    const { screening, sensitive_field_ids, ...rest } = data;

    // Plan Custom: subdominio propio + datos sensibles del formulario.
    const { data: orgCfg } = await supabase
      .from("organizations")
      .select("subdomain, custom_features, sensitive_fields")
      .eq("id", profile.org_id!)
      .maybeSingle();
    const { orgSubdomainHost } = await import("@/lib/vacancy-url");
    const publicHost = orgCfg ? orgSubdomainHost(orgCfg as any) : null;

    let sensitiveIds: string[] = [];
    if ((orgCfg as any)?.custom_features?.sensitive_fields === true) {
      const allIds = (((orgCfg as any).sensitive_fields ?? []) as any[]).map(f => String(f.id));
      // Por defecto todos prendidos; el reclutador puede apagar alguno.
      sensitiveIds = (sensitive_field_ids ?? allIds).filter(id => allIds.includes(id));
    }

    const { data: vac, error } = await supabase
      .from("vacancies")
      .insert({
        ...rest,
        org_id: profile.org_id!,
        created_by: userId,
        public_host: publicHost,
        sensitive_field_ids: sensitiveIds,
      } as any)
      .select("id, public_slug")
      .single();
    if (error) throw error;

    if (screening.length) {
      await supabase.from("screening_questions").insert(
        screening.map((q, i) => ({
          vacancy_id: vac.id, position: i,
          question: q.question, required: q.required,
          qtype: q.qtype, options: q.options as any,
        }))
      );
    }
    return { ...vac, promo_ends_at: promoEndsAt };
  });

export const updateVacancy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      patch: z.object({
        title: z.string().optional(),
        area: z.string().optional(),
        seniority: z.enum(["intern", "junior", "mid", "senior", "lead", "manager", "director"]).optional(),
        modality: z.enum(["remote", "hybrid", "onsite"]).optional(),
        location: z.string().optional(),
        work_schedule: z.string().max(200).optional(),
        image_url: z.string().url().optional().or(z.literal("")),
        status: z.enum(["draft", "active", "paused", "closed"]).optional(),
        min_match: z.number().int().min(0).max(100).optional(),
        description: z.string().optional(),
        responsibilities: z.string().optional(),
        requirements: z.string().optional(),
        nice_to_have: z.string().optional(),
        competencies: z.array(z.string()).optional(),
        sensitive_field_ids: z.array(z.string().max(60)).max(6).optional(),
        rejection_email_disabled: z.boolean().optional(),
      }),
      screening: z.array(screeningQuestionSchema).max(10).optional(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    // Reactivation gate: closed -> non-closed must respect max active vacancies of the plan.
    if (data.patch.status && data.patch.status !== "closed") {
      const { data: prev } = await context.supabase
        .from("vacancies").select("status, org_id").eq("id", data.id).maybeSingle();
      if (data.patch.status === "active" && prev?.org_id) {
        // Promo "Starter free 1 mes": arranca al activar la vacante.
        const { grantStarterPromoIfEligible } = await import("@/lib/promo.server");
        await grantStarterPromoIfEligible(context.supabase, prev.org_id);
      }
      if (prev && prev.status === "closed" && prev.org_id) {
        const { assertCanActivateVacancy } = await import("@/lib/plan-limits");
        await assertCanActivateVacancy(context.supabase, prev.org_id);
      }
    }
    const { error } = await context.supabase.from("vacancies").update(data.patch).eq("id", data.id);
    if (error) throw error;

    if (data.screening) {
      await context.supabase.from("screening_questions").delete().eq("vacancy_id", data.id);
      if (data.screening.length) {
        await context.supabase.from("screening_questions").insert(
          data.screening.map((q, i) => ({
            vacancy_id: data.id, position: i,
            question: q.question, required: q.required,
            qtype: q.qtype, options: q.options as any,
          }))
        );
      }
    }
    // Re-evaluate auto-rejection when min_match changes:
    // Any application that has not advanced beyond received/read and scores below
    // the new threshold gets auto-rejected and receives the rejection email.
    let autoRejected = 0;
    if (typeof data.patch.min_match === "number") {
      const min = data.patch.min_match;
      const { data: low } = await context.supabase
        .from("applications")
        .select("id, match_score")
        .eq("vacancy_id", data.id)
        .in("stage", ["received", "read"])
        .not("match_score", "is", null)
        .lt("match_score", min);
      if (low?.length) {
        const { data: flippedRows } = await context.supabase.from("applications").update({ stage: "rejected" })
          .in("id", low.map((a: any) => a.id)).in("stage", ["received", "read"]).select("id");
        const ids = (flippedRows ?? []).map((a: any) => a.id);
        const flippedSet = new Set(ids);
        low.splice(0, low.length, ...low.filter((a: any) => flippedSet.has(a.id)));
        await context.supabase.from("application_events").insert(
          low.map((a: any) => ({
            application_id: a.id,
            actor_id: context.userId,
            type: "auto_reject",
            payload: { reason: `match ${a.match_score}% < ${min}% (umbral actualizado)` },
          })),
        );
        // Send rejection email to each (best-effort, in parallel)
        try {
          const { dispatchRejectionEmail } = await import("@/lib/stage-email.server");
          await Promise.allSettled(
            ids.map((id: string) => dispatchRejectionEmail(context.supabase as any, context.userId, id)),
          );
        } catch { /* noop */ }
        autoRejected = ids.length;
      }
    }
    return { ok: true, autoRejected };
  });


export const moveApplicationStage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      stage: z.enum(["received", "read", "shortlisted", "interview_1", "interview_2", "interview_3", "standby", "offer", "hired", "rejected"]),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("applications").update(
      data.stage === "rejected" ? { stage: data.stage } : { stage: data.stage, rejection_email_due_at: null },
    ).eq("id", data.id);
    if (error) throw error;
    await context.supabase.from("application_events").insert({
      application_id: data.id,
      actor_id: context.userId,
      type: "stage_change",
      payload: { stage: data.stage },
    });

    // Auto-trigger emails based on new stage
    let inviteWarning: string | null = null;
    let rejection: string | null = null;
    if (data.stage === "interview_1" || data.stage === "interview_2" || data.stage === "interview_3") {
      try {
        const { inviteForInterview } = await import("@/lib/scheduling.functions");
        await inviteForInterview(context.supabase as any, context.userId, data.id, data.stage);
      } catch (e: any) {
        inviteWarning = e?.message ?? "No se pudo enviar la invitación";
      }
    } else if (data.stage === "rejected") {
      const { dispatchRejectionEmail } = await import("@/lib/stage-email.server");
      const r = await dispatchRejectionEmail(context.supabase as any, context.userId, data.id);
      rejection = r.status;
      if (r.status === "failed") inviteWarning = r.error ?? "No se pudo enviar el email";
    } else if (data.stage === "offer") {
      try {
        const { sendStageEmail } = await import("@/lib/scheduling.functions");
        await sendStageEmail(context.supabase as any, context.userId, data.id, "offer");
      } catch (e: any) {
        inviteWarning = e?.message ?? "No se pudo enviar el email";
      }
    }
    return { ok: true, inviteWarning, rejection };
  });

/** Categoría del candidato: A a B- lo lleva a "Stand by"; C a "No avanza". */
export const setApplicationCategory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      category: z.enum(["A", "A-", "B+", "B", "B-", "C"]).nullable(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { stageForCategory } = await import("@/lib/freddo-rules");
    const { data: current, error: readErr } = await context.supabase.from("applications")
      .select("id, stage").eq("id", data.id).maybeSingle();
    if (readErr) throw readErr;
    if (!current) throw new Error("Postulante no encontrado");
    const target = data.category ? stageForCategory(data.category) : null;
    const stageChanged = !!target && target !== current.stage;
    const { error } = await context.supabase.from("applications").update({
      category: data.category,
      ...(stageChanged ? { stage: target } : {}),
      ...(target === "standby" ? { rejection_email_due_at: null } : {}),
    }).eq("id", data.id);
    if (error) throw error;
    await context.supabase.from("application_events").insert([
      { application_id: data.id, actor_id: context.userId, type: "category_set", payload: { category: data.category } },
      ...(stageChanged ? [{ application_id: data.id, actor_id: context.userId, type: "stage_change", payload: { stage: target, category: data.category } }] : []),
    ]);
    let rejection: string | null = null;
    let warning: string | null = null;
    if (stageChanged && target === "rejected") {
      const { dispatchRejectionEmail } = await import("@/lib/stage-email.server");
      const r = await dispatchRejectionEmail(context.supabase as any, context.userId, data.id);
      rejection = r.status;
      if (r.status === "failed") warning = r.error ?? "No se pudo enviar el email";
    }
    return { ok: true, stage: stageChanged ? target : current.stage, rejection, warning };
  });

/** Sucursal asignada; si estaba en una entrevista sin invitación, la envía ahora. */
export const setApplicationBranch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), branchId: z.string().uuid().nullable() }).parse(input))
  .handler(async ({ data, context }) => {
    let branchName: string | null = null;
    if (data.branchId) {
      const { data: branch } = await context.supabase.from("org_branches")
        .select("id, name").eq("id", data.branchId).maybeSingle();
      if (!branch) throw new Error("Sucursal no encontrada");
      branchName = branch.name;
    }
    const { data: updated, error } = await context.supabase.from("applications")
      .update({ branch_id: data.branchId }).eq("id", data.id).select("id, stage").maybeSingle();
    if (error) throw error;
    if (!updated) throw new Error("Postulante no encontrado");
    await context.supabase.from("application_events").insert({
      application_id: data.id, actor_id: context.userId, type: "branch_set", payload: { branch: branchName },
    });
    let invited = false;
    let inviteWarning: string | null = null;
    const stage = updated.stage;
    if (data.branchId && (stage === "interview_1" || stage === "interview_2" || stage === "interview_3")) {
      const { data: booking } = await context.supabase.from("interview_bookings")
        .select("id").eq("application_id", data.id).eq("stage", stage).maybeSingle();
      if (!booking) {
        try {
          const { inviteForInterview } = await import("@/lib/scheduling.functions");
          await inviteForInterview(context.supabase as any, context.userId, data.id, stage);
          invited = true;
        } catch (e: any) {
          inviteWarning = e?.message ?? "No se pudo enviar la invitación";
        }
      }
    }
    return { ok: true, invited, inviteWarning };
  });

export const sendTrainingEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      applicationId: z.string().uuid(),
      subject: z.string().trim().min(3).max(200),
      body: z.string().trim().min(3).max(8000),
      attachmentPath: z.string().max(500).nullable().optional(),
      attachmentName: z.string().max(200).nullable().optional(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { sendTrainingEmailFor } = await import("@/lib/scheduling.functions");
    return await sendTrainingEmailFor(context.supabase as any, context.userId, data);
  });

export const markApplicationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    // El estado "read" es la marca de leído (doble tilde). Las orgs con
    // custom_features.legacy_read_column (Bridge) la ven como columna aparte;
    // el resto la ve dentro de Recibidos con la doble tilde verde.
    const { data: updated, error } = await context.supabase
      .from("applications")
      .update({ stage: "read" })
      .eq("id", data.id)
      .eq("stage", "received")
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!updated) return { changed: false };

    const { error: eventError } = await context.supabase.from("application_events").insert({
      application_id: data.id,
      actor_id: context.userId,
      type: "stage_change",
      payload: { stage: "read", automatic: true },
    });
    if (eventError) throw eventError;
    return { changed: true };
  });

export const updateApplicationNotes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), notes: z.string().max(5000) }).parse(input))
  .handler(async ({ data, context }) => {
    const notes = data.notes.trim() || null;
    const { error } = await context.supabase
      .from("applications")
      .update({ recruiter_notes: notes })
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

export const saveScorecard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      application_id: z.string().uuid(),
      stage: z.string(),
      ratings: z.record(z.string(), z.number().int().min(1).max(5)),
      overall: z.number().int().min(1).max(5),
      recommendation: z.string().max(40),
      notes: z.string().max(4000).optional(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("scorecards").insert({
      application_id: data.application_id,
      interviewer_id: context.userId,
      stage: data.stage as any,
      ratings: data.ratings,
      overall: data.overall,
      recommendation: data.recommendation,
      notes: data.notes,
    });
    if (error) throw error;
    return { ok: true };
  });

export const getSignedCvUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ path: z.string() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: signed, error } = await context.supabase.storage.from("cvs").createSignedUrl(data.path, 60 * 10);
    if (error) throw error;
    return { url: signed.signedUrl };
  });

// Authenticated-only: avoids letting anonymous callers enumerate whether a
// given DNI/name/birthdate triplet belongs to a registered user.
// Pre-signup uniqueness is still enforced by saveIdentity (unique constraint).
export const checkIdentityAvailable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      dni: z.string().trim().min(6).max(20),
      full_name: z.string().trim().min(3).max(120),
      birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: exists, error } = await context.supabase.rpc("identity_exists", {
      _dni: data.dni, _full_name: data.full_name, _birth_date: data.birth_date,
    });
    if (error) throw error;
    return { available: !exists };
  });

export const saveIdentity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      dni: z.string().trim().min(6).max(20),
      full_name: z.string().trim().min(3).max(120),
      birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("profiles").update({
      dni: data.dni, full_name: data.full_name, birth_date: data.birth_date,
    } as any).eq("id", context.userId);
    if (error) {
      if ((error as any).code === "23505") {
        throw new Error("DUPLICATE_USER: Usuario duplicado");
      }
      throw error;
    }
    return { ok: true };
  });

const CV_ALLOWED: Record<string, string> = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const CV_MAX_BYTES = 10 * 1024 * 1024;
function validateCvUpload(b64: string, filename: string | null | undefined) {
  const ext = (filename?.split(".").pop() || "pdf").toLowerCase();
  const mime = CV_ALLOWED[ext];
  if (!mime) throw new Error("Formato de CV no permitido (PDF, DOC o DOCX)");
  if (b64.length > Math.ceil(CV_MAX_BYTES / 3) * 4 + 4) throw new Error("El CV supera los 10 MB");
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  if (bin.length > CV_MAX_BYTES) throw new Error("El CV supera los 10 MB");
  if (ext === "pdf" && !(bin[0] === 0x25 && bin[1] === 0x50 && bin[2] === 0x44 && bin[3] === 0x46)) throw new Error("El archivo no es un PDF válido");
  return { ext, mime, bin };
}

// Manually create an application from the recruiter side (upload CV + trigger AI).
export const manualCreateApplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      vacancy_id: z.string().uuid(),
      first_name: z.string().trim().min(1).max(80),
      last_name: z.string().trim().min(1).max(80),
      email: z.string().trim().email().max(200),
      phone: z.string().trim().max(40).optional().nullable(),
      linkedin: z.string().trim().max(300).optional().nullable(),
      cv_base64: z.string().optional().nullable(),
      cv_filename: z.string().max(200).optional().nullable(),
      cv_mime: z.string().max(120).optional().nullable(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase.from("profiles").select("org_id").eq("id", userId).maybeSingle();
    if (!profile?.org_id) throw new Error("Perfil sin organización");
    const { data: vac } = await supabase.from("vacancies").select("id, org_id").eq("id", data.vacancy_id).maybeSingle();
    if (!vac || vac.org_id !== profile.org_id) throw new Error("Vacante no disponible");

    let cv_url: string | null = null;
    if (data.cv_base64) {
      // Use admin client to upload (cvs bucket has no authenticated INSERT policy)
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { ext, mime: cvMime, bin } = validateCvUpload(data.cv_base64, data.cv_filename);
      const path = `${vac.org_id}/${vac.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabaseAdmin.storage.from("cvs").upload(path, bin, {
        contentType: cvMime, upsert: false,
      });
      if (upErr) throw new Error("Error al subir CV: " + upErr.message);
      cv_url = path;
    }

    // Always analyze any uploaded CV — the queue worker is the safety net.
    const analyzeAi = !!cv_url;

    const { data: appRow, error } = await supabase.from("applications").insert({
      vacancy_id: vac.id, org_id: vac.org_id,
      first_name: data.first_name, last_name: data.last_name,
      email: data.email, phone: data.phone || null,
      linkedin: (await import("@/lib/linkedin")).normalizeLinkedin(data.linkedin),
      cv_url, source: "manual",
      ai_status: analyzeAi ? "pending" : "skipped",
    }).select("id").single();
    if (error) { if ((error as any).code === "23505") throw new Error(`${data.email} ya se postuló a esta vacante`); throw error; }

    await supabase.from("application_events").insert({
      application_id: appRow.id, actor_id: userId, type: "manual_created", payload: {},
    });

    // Best-effort low-latency kick (may be cancelled by Workers when the
    // response is sent). Reliable processing is handled by the pg_cron-backed
    // worker at /api/public/hooks/process-cv-queue (drains every minute with
    // retries + backoff), so the row never gets stuck "Analizando".
    if (analyzeAi) {
      try {
        const origin = process.env.PUBLIC_APP_URL || "https://fluxtalent.lovable.app";
        const secret = process.env.INTERNAL_ANALYZE_SECRET;
        if (secret) {
          void fetch(`${origin}/api/public/analyze`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ applicationId: appRow.id, secret }),
          }).catch(() => {});
        }
      } catch { /* ignore */ }
    }


    return { id: appRow.id };
  });


// Extract first_name/last_name/email from a CV using AI, then create the application
// reusing the same flow as manualCreateApplication (upload + async analyze).
export const bulkCreateApplicationFromCv = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      vacancy_id: z.string().uuid(),
      cv_base64: z.string().min(1),
      cv_filename: z.string().max(200),
      cv_mime: z.string().max(120).optional().nullable(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase.from("profiles").select("org_id").eq("id", userId).maybeSingle();
    if (!profile?.org_id) throw new Error("Perfil sin organización");
    const { data: vac } = await supabase.from("vacancies").select("id, org_id").eq("id", data.vacancy_id).maybeSingle();
    if (!vac || vac.org_id !== profile.org_id) throw new Error("Vacante no disponible");

    // Extract name + email via AI
    const { aiJSON } = await import("@/lib/ai-gateway.server");
    const { ext, mime, bin } = validateCvUpload(data.cv_base64, data.cv_filename);
    let extracted: { first_name: string; last_name: string; email: string } = { first_name: "", last_name: "", email: "" };
    try {
      extracted = await aiJSON<{ first_name: string; last_name: string; email: string }>({
        system: "Extraés datos de contacto de un CV. Devolvés sólo JSON.",
        user: [
          { type: "text", text: `Del CV adjunto extraé el nombre, apellido y email principal del candidato. Si algún dato no aparece, devolvé string vacío. Nombre y apellido en formato propio (Title Case). Archivo: ${data.cv_filename}.` },
          { type: "file", file: { filename: data.cv_filename, file_data: `data:${mime};base64,${data.cv_base64}` } },
        ],
        schema: {
          name: "cv_contact",
          description: "Datos de contacto del CV",
          parameters: {
            type: "object",
            properties: {
              first_name: { type: "string" },
              last_name: { type: "string" },
              email: { type: "string" },
            },
            required: ["first_name", "last_name", "email"],
          },
        },
      });
    } catch (e: any) {
      throw new Error("No se pudo leer el CV: " + (e?.message ?? "error de IA"));
    }

    const first_name = (extracted.first_name || "").trim() || "Sin nombre";
    const last_name = (extracted.last_name || "").trim() || "—";
    const email = (extracted.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error(`No se detectó un email válido en "${data.cv_filename}"`);
    }

    // Upload CV (admin client, cvs bucket has no authenticated INSERT policy)
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const path = `${vac.org_id}/${vac.id}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabaseAdmin.storage.from("cvs").upload(path, bin, {
      contentType: mime, upsert: false,
    });
    if (upErr) throw new Error("Error al subir CV: " + upErr.message);

    const analyzeAi = true;

    const { data: appRow, error } = await supabase.from("applications").insert({
      vacancy_id: vac.id, org_id: vac.org_id,
      first_name, last_name, email,
      cv_url: path, source: "manual",
      ai_status: "pending",
    }).select("id").single();
    if (error) { if ((error as any).code === "23505") throw new Error(`"${data.cv_filename}": ${email} ya se postuló a esta vacante`); throw error; }

    await supabase.from("application_events").insert({
      application_id: appRow.id, actor_id: userId, type: "bulk_uploaded", payload: { filename: data.cv_filename },
    });

    // Best-effort kick + queue safety net — see manualCreateApplication note above.
    if (analyzeAi) {
      try {
        const origin = process.env.PUBLIC_APP_URL || "https://fluxtalent.lovable.app";
        const secret = process.env.INTERNAL_ANALYZE_SECRET;
        if (secret) {
          void fetch(`${origin}/api/public/analyze`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ applicationId: appRow.id, secret }),
          }).catch(() => {});
        }
      } catch { /* ignore */ }
    }
    return { id: appRow.id, first_name, last_name, email };
  });

