import { createFileRoute } from "@tanstack/react-router";

// Public endpoint to receive applications from the apply form.
// FormData with: vacancy_id, first_name, last_name, email, phone, linkedin, answers (json), cv (File)
export const Route = createFileRoute("/api/public/apply")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        }),
      POST: async ({ request }) => {
        const cors = { "Access-Control-Allow-Origin": "*" };
        // Reporte de errores del lado del navegador (ej. "Failed to fetch").
        if ((request.headers.get("content-type") ?? "").includes("application/json")) {
          try {
            const j = await request.json();
            console.error("[apply-client-error]", JSON.stringify(j).slice(0, 1500));
          } catch { /* noop */ }
          return Response.json({ ok: true }, { headers: cors });
        }
        try {
          const form = await request.formData();
          const vacancyId = String(form.get("vacancy_id") ?? "");
          const first_name = String(form.get("first_name") ?? "").trim();
          const last_name = String(form.get("last_name") ?? "").trim();
          const email = String(form.get("email") ?? "").trim().toLowerCase();
          const phone = String(form.get("phone") ?? "").trim() || null;
          const linkedinRaw = String(form.get("linkedin") ?? "").trim();
          const answers = JSON.parse(String(form.get("answers") ?? "{}"));
          const cv = form.get("cv") as File | null;

          if (!vacancyId || !first_name || !last_name || !email) {
            return Response.json({ error: "Faltan campos requeridos" }, { status: 400, headers: cors });
          }
          if (!phone) {
            return Response.json({ error: "El teléfono es obligatorio" }, { status: 400, headers: cors });
          }
          if (!cv || cv.size === 0) {
            return Response.json({ error: "El CV es obligatorio" }, { status: 400, headers: cors });
          }
          const { normalizeLinkedin } = await import("@/lib/linkedin");
          const linkedin = linkedinRaw ? normalizeLinkedin(linkedinRaw) : null;
          if (linkedinRaw && !linkedin) {
            return Response.json({ error: "El link de LinkedIn no es válido" }, { status: 400, headers: cors });
          }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return Response.json({ error: "Email inválido" }, { status: 400, headers: cors });
          }

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: vac, error: vErr } = await supabaseAdmin
            .from("vacancies")
            .select("id, org_id, status")
            .eq("id", vacancyId)
            .single();
          if (vErr || !vac || vac.status !== "active") {
            return Response.json({ error: "Esta vacante no está recibiendo postulaciones en este momento." }, { status: 404, headers: cors });
          }

          // Block postulations when the organization's subscription is inactive
          // (canceled past period_end, past_due, or trial expired).
          const { data: org } = await supabaseAdmin
            .from("organizations")
            .select("subscription_status, trial_ends_at, current_period_end, grace_until, is_unlimited")
            .eq("id", vac.org_id)
            .maybeSingle();
          const { canWriteOrg } = await import("@/lib/entitlement");
          if (!canWriteOrg(org)) {
            return Response.json({ error: "Esta vacante no está recibiendo postulaciones en este momento." }, { status: 403, headers: cors });
          }

          // Una única postulación por persona y vacante: bloquear por email.
          const DUP_MSG = "Ya te postulaste a esta vacante. Solo se permite una postulación por persona.";
          const { data: dupRows } = await supabaseAdmin
            .from("applications")
            .select("id")
            .eq("vacancy_id", vac.id)
            .ilike("email", email)
            .limit(1);
          if (dupRows && dupRows.length) {
            return Response.json({ error: DUP_MSG }, { status: 409, headers: cors });
          }

          // Datos sensibles obligatorios (plan Custom): validar en el servidor.
          const { data: vacCfg } = await supabaseAdmin
            .from("vacancies")
            .select("sensitive_field_ids, organizations!inner(custom_features, sensitive_fields)")
            .eq("id", vac.id)
            .maybeSingle();
          const orgCfg = (vacCfg as any)?.organizations;
          const sensitiveAnswers: Record<string, string> = {};
          if (orgCfg?.custom_features?.sensitive_fields === true) {
            const enabledIds = new Set((((vacCfg as any)?.sensitive_field_ids ?? []) as any[]).map(String));
            const fields = ((orgCfg.sensitive_fields ?? []) as any[]).filter(f => enabledIds.has(String(f.id)));
            if (fields.length) {
              let raw: any = {};
              try { raw = JSON.parse(String(form.get("sensitive_answers") ?? "{}")); } catch { raw = {}; }
              for (const f of fields) {
                const v = String(raw[f.id] ?? "").trim();
                if (!v) return Response.json({ error: "Respondé todas las preguntas obligatorias" }, { status: 400, headers: cors });
                if (f.type === "number" && !Number.isFinite(Number(v))) return Response.json({ error: `El campo "${f.label}" debe ser un número.` }, { status: 400, headers: cors });
                if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return Response.json({ error: `El campo "${f.label}" debe ser una fecha válida.` }, { status: 400, headers: cors });
                if (f.type === "cuil") {
                  const { isValidCuil } = await import("@/lib/freddo-rules");
                  if (!isValidCuil(v)) return Response.json({ error: "El CUIL no es válido. Revisá los 11 números." }, { status: 400, headers: cors });
                }
                if (f.type === "select") {
                  const allowed: string[] = f.depends_on
                    ? (((f.option_groups ?? {}) as Record<string, string[]>)[String(raw[f.depends_on] ?? "").trim()] ?? [])
                    : ((f.options ?? []) as string[]);
                  if (!allowed.includes(v)) return Response.json({ error: `Elegí una opción válida en "${f.label}".` }, { status: 400, headers: cors });
                }
                                if (v.length > 200) return Response.json({ error: `El campo "${f.label}" es demasiado largo.` }, { status: 400, headers: cors });
                sensitiveAnswers[String(f.id)] = v;
              }
            }
          }

          // Una única postulación por persona y vacante: bloquear por DNI
          // (campo fijo de datos personales o pregunta filtro con "DNI"/"documento").
          {
            // CUIL y DNI se comparan por el número de DNI (el CUIL lo contiene).
            const { dniFromIdentity } = await import("@/lib/freddo-rules");
            const digits = (s: unknown) => dniFromIdentity(s);
            const isDniLabel = (s: unknown) => /\bdni\b|\bcuil\b|\bcuit\b|documento/i.test(String(s ?? ""));
            const dniFieldIds = new Set([
              "dni", "cuil",
              ...((orgCfg?.sensitive_fields ?? []) as any[])
                .filter(f => isDniLabel(f?.label) || f?.type === "cuil")
                .map(f => String(f.id)),
            ]);
            const extractDni = (sens: any, scr: any): string => {
              for (const id of dniFieldIds) {
                const d = digits(sens?.[id]);
                if (d.length >= 6) return d;
              }
              for (const [k, val] of Object.entries(scr ?? {})) {
                if (!isDniLabel(k)) continue;
                const d = digits(Array.isArray(val) ? val[0] : val);
                if (d.length >= 6) return d;
              }
              return "";
            };
            const myDni = extractDni(sensitiveAnswers, answers);
            if (myDni) {
              const { data: prev } = await supabaseAdmin
                .from("applications")
                .select("sensitive_answers, screening_answers")
                .eq("vacancy_id", vac.id)
                .limit(5000);
              if ((prev ?? []).some((p: any) => extractDni(p.sensitive_answers, p.screening_answers) === myDni)) {
                return Response.json({ error: DUP_MSG }, { status: 409, headers: cors });
              }
            }
          }
          // Enforce plan CV-per-month cap (Free = 20, Starter = 200, etc.).
          const { getOrgPlan, getCvsThisMonth } = await import("@/lib/plan-limits");
          const planForOrg = await getOrgPlan(supabaseAdmin, vac.org_id);
          if (planForOrg.maxCvsPerMonth !== -1) {
            const usedCvs = await getCvsThisMonth(supabaseAdmin, vac.org_id);
            if (usedCvs >= planForOrg.maxCvsPerMonth) {
              return Response.json({
                error: "Esta vacante alcanzó el cupo de postulaciones del mes. Probá nuevamente más adelante.",
              }, { status: 403, headers: cors });
            }
          }


          const ALLOWED_CV_EXTS = new Set(["pdf", "doc", "docx", "odt", "rtf"]);
          const ALLOWED_CV_MIMES = new Set([
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.oasis.opendocument.text",
            "application/rtf",
            "text/rtf",
          ]);
          let cv_url: string | null = null;
          if (cv && cv.size > 0) {
            if (cv.size > 20 * 1024 * 1024) {
              return Response.json({ error: "Tu CV pesa más de 20MB. Guardalo como PDF para que pese menos y volvé a adjuntarlo." }, { status: 400, headers: cors });
            }
            const ext = (cv.name.split(".").pop() || "pdf").toLowerCase();
            if (!ALLOWED_CV_EXTS.has(ext)) {
              return Response.json({ error: "Ese tipo de archivo no es compatible. Adjuntá tu CV en PDF o Word (.doc, .docx)." }, { status: 400, headers: cors });
            }
            if (cv.type && !ALLOWED_CV_MIMES.has(cv.type)) {
              return Response.json({ error: "Ese tipo de archivo no es compatible. Adjuntá tu CV en PDF o Word (.doc, .docx)." }, { status: 400, headers: cors });
            }
            const path = `${vac.org_id}/${vac.id}/${crypto.randomUUID()}.${ext}`;
            const buf = new Uint8Array(await cv.arrayBuffer());
            const { error: upErr } = await supabaseAdmin.storage.from("cvs").upload(path, buf, {
              contentType: cv.type || "application/pdf",
              upsert: false,
            });
            if (upErr) {
              console.error("[apply] cv upload", upErr);
              return Response.json({ error: "Tuvimos un inconveniente momentáneo al guardar tu CV. Esperá un minuto y volvé a enviar." }, { status: 500, headers: cors });
            }
            cv_url = path;
          }

          // Auto-discard rule: if any answer selects an option marked discard=true.
          let autoDiscard = false;
          const { data: qs } = await supabaseAdmin
            .from("screening_questions")
            .select("question, qtype, options, required")
            .eq("vacancy_id", vac.id);
          for (const q of qs ?? []) {
            const a0 = (answers as any)[(q as any).question];
            const empty = a0 == null || (Array.isArray(a0) ? a0.length === 0 : String(a0).trim() === "");
            if ((q as any).required && empty) {
              return Response.json({ error: "Respondé todas las preguntas obligatorias" }, { status: 400, headers: cors });
            }
          }
          for (const q of qs ?? []) {
            const ans = (answers as any)[(q as any).question];
            const opts: any[] = ((q as any).options ?? []) as any[];
            if (!opts.length || ans == null) continue;
            if ((q as any).qtype === "range") {
              const n = Number(String(ans).replace(/[^\d.-]/g, ""));
              const r = opts[0] ?? {};
              if (String(ans).trim() !== "" && Number.isFinite(n)) {
                const below = r.discard_below !== false, above = r.discard_above !== false;
                if ((below && r.min != null && n < r.min) || (above && r.max != null && n > r.max)) { autoDiscard = true; break; }
              }
              continue;
            }
            const chosen: string[] = Array.isArray(ans) ? ans : [String(ans)];
            if (opts.some(o => o?.discard && chosen.includes(o.value))) {
              autoDiscard = true; break;
            }
          }

          // Plan cap was already enforced above; analyze any uploaded CV.

          const analyzeAi = !!cv_url;

          const { data: appRow, error: insErr } = await supabaseAdmin
            .from("applications")
            .insert({
              vacancy_id: vac.id,
              org_id: vac.org_id,
              first_name, last_name, email, phone, linkedin,
              cv_url,
              screening_answers: answers,
              sensitive_answers: sensitiveAnswers,
              ai_status: analyzeAi ? "pending" : "skipped",
              stage: autoDiscard ? ("rejected" as any) : undefined,
            })
            .select("id")
            .single();
          if (insErr) {
            console.error("[apply] insert", insErr);
            return Response.json({ error: "Error al procesar la postulación. Intentá de nuevo." }, { status: 500, headers: cors });
          }

          // Descarte automático por respuestas de filtro: mail de "No avanza".
          if (autoDiscard) {
            try {
              const { dispatchRejectionEmail } = await import("@/lib/stage-email.server");
              await dispatchRejectionEmail(supabaseAdmin, null, appRow.id);
            } catch (e) { console.error("[apply] auto-reject email", e); }
          }

          // Best-effort low-latency kick: dispatch the analysis right away so
          // ideal-case CVs finish in a few seconds. The handler is cancelled
          // when the response is sent on Cloudflare Workers, so this is NOT
          // reliable on its own — the row stays at ai_status='pending' and a
          // pg_cron-backed worker (/api/public/hooks/process-cv-queue) drains
          // it within ~1 minute and retries with backoff if anything fails.
          if (analyzeAi) {
            const origin = process.env.PUBLIC_APP_URL || new URL(request.url).origin;
            const secret = process.env.INTERNAL_ANALYZE_SECRET;
            if (secret) {
              void fetch(`${origin}/api/public/analyze`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ applicationId: appRow.id, secret }),
              }).catch(() => {});
            }
          }



          return Response.json({ ok: true, id: appRow.id }, { headers: cors });
        } catch (e: any) {
          console.error("[apply]", e);
          return Response.json({ error: "Error al procesar la postulación. Intentá de nuevo." }, { status: 500, headers: cors });
        }
      },
    },
  },
});
