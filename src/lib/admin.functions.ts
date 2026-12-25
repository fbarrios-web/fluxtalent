import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { canAccessJobBoard } from "./job-board-access";

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error) throw error;
  if (!data) throw new Error("Acción solo permitida para administradores.");
}

export const adminAmI = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    return { isAdmin: !!data, canAccessJobBoard: canAccessJobBoard(!!data) };
  });

export const adminMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const sb = supabaseAdmin;

    const [{ count: orgs }, { count: users }, { count: vacancies }, { count: applications }, { data: orgsByStatus }, { data: payments30 }, { data: signups14 }, { data: events7 }] = await Promise.all([
      sb.from("organizations").select("*", { count: "exact", head: true }).is("archived_at", null),
      sb.from("profiles").select("*", { count: "exact", head: true }),
      sb.from("vacancies").select("*", { count: "exact", head: true }),
      sb.from("applications").select("*", { count: "exact", head: true }),
      sb.from("organizations").select("subscription_status, plan_price_ars, is_unlimited").is("archived_at", null),
      sb.from("payments").select("amount_ars, paid_at, created_at").gte("created_at", new Date(Date.now() - 30 * 86400000).toISOString()),
      sb.from("profiles").select("created_at").gte("created_at", new Date(Date.now() - 15 * 86400000).toISOString()),
      sb.from("activity_events").select("event_type, created_at").gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString()),
    ]);


    const byStatus = (orgsByStatus ?? []).reduce<Record<string, number>>((acc, r: any) => {
      acc[r.subscription_status] = (acc[r.subscription_status] ?? 0) + 1;
      return acc;
    }, {});
    const activeOrgs = (orgsByStatus ?? []).filter((r: any) => !r.is_unlimited);
    const mrr = activeOrgs.reduce((sum: number, r: any) => sum + (r.subscription_status === "active" ? Number(r.plan_price_ars || 0) : 0), 0);
    const revenue30 = (payments30 ?? []).reduce((sum: number, p: any) => sum + Number(p.amount_ars || 0), 0);

    // Daily signup buckets (14 days)
    const days: { date: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const arDay = (t: number) => new Date(t - 3 * 3600000).toISOString().slice(0, 10); // Buenos Aires (UTC-3)
      const key = arDay(Date.now() - i * 86400000);
      const count = (signups14 ?? []).filter((s: any) => arDay(new Date(s.created_at).getTime()) === key).length;
      days.push({ date: key.slice(5), count });
    }

    // Top event types last 7d
    const eventCounts: Record<string, number> = {};
    (events7 ?? []).forEach((e: any) => { eventCounts[e.event_type] = (eventCounts[e.event_type] ?? 0) + 1; });
    const topEvents = Object.entries(eventCounts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ type: k, count: v }));

    return {
      orgs: orgs ?? 0,
      users: users ?? 0,
      vacancies: vacancies ?? 0,
      applications: applications ?? 0,
      byStatus,
      mrr,
      revenue30,
      signupsByDay: days,
      topEvents,
    };
  });

export const adminListOrgs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ archived: z.boolean().optional() }).default({}).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("organizations")
      .select("id, name, subscription_status, trial_ends_at, current_period_end, plan_price_ars, last_payment_at, created_at, mp_preapproval_id, parent_org_id, is_unlimited, archived_at, subdomain, custom_features")
      .order("created_at", { ascending: false });
    q = data.archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
    const { data: rows, error } = await q;
    if (error) throw error;
    const orgs = rows ?? [];


    // Look up the owner email for each org (first profile in the org)
    const orgIds = orgs.map((o: any) => o.id);
    const ownerByOrg = new Map<string, { display_name: string; email: string }>();
    if (orgIds.length) {
      const { data: profs } = await supabaseAdmin
        .from("profiles")
        .select("id, org_id, display_name, created_at")
        .in("org_id", orgIds)
        .order("created_at", { ascending: true });
      const firstProfByOrg = new Map<string, { id: string; display_name: string }>();
      (profs ?? []).forEach((p: any) => {
        if (p.org_id && !firstProfByOrg.has(p.org_id)) {
          firstProfByOrg.set(p.org_id, { id: p.id, display_name: p.display_name ?? "" });
        }
      });
      // Page through auth.users to map id → email
      const emailById = new Map<string, string>();
      let page = 1;
      while (true) {
        const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
        list?.users?.forEach((u: any) => emailById.set(u.id, u.email ?? ""));
        if (!list?.users?.length || list.users.length < 200) break;
        page++;
        if (page > 50) break;
      }
      firstProfByOrg.forEach((p, orgId) => {
        ownerByOrg.set(orgId, { display_name: p.display_name, email: emailById.get(p.id) ?? "" });
      });
    }

    // Per-org stats: users count, vacancies (total & active), CVs processed
    const usersByOrg = new Map<string, number>();
    const vacTotalByOrg = new Map<string, number>();
    const vacActiveByOrg = new Map<string, number>();
    const cvsByOrg = new Map<string, number>();

    if (orgIds.length) {
      // Page through results: the API caps each response at 1000 rows,
      // which silently dropped CVs for newer accounts.
      const fetchAll = async (table: string, cols: string) => {
        const out: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await (supabaseAdmin.from(table as any) as any)
            .select(cols).in("org_id", orgIds).order("id").range(from, from + 999);
          if (error) throw error;
          out.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
        return { data: out };
      };
      const [{ data: allProfs }, { data: vacs }, { data: apps }] = await Promise.all([
        fetchAll("profiles", "org_id"),
        fetchAll("vacancies", "org_id, status"),
        fetchAll("applications", "org_id, cv_url"),
      ]);
      (allProfs ?? []).forEach((p: any) => {
        if (p.org_id) usersByOrg.set(p.org_id, (usersByOrg.get(p.org_id) ?? 0) + 1);
      });
      (vacs ?? []).forEach((v: any) => {
        if (!v.org_id) return;
        vacTotalByOrg.set(v.org_id, (vacTotalByOrg.get(v.org_id) ?? 0) + 1);
        if (v.status === "active") vacActiveByOrg.set(v.org_id, (vacActiveByOrg.get(v.org_id) ?? 0) + 1);
      });
      (apps ?? []).forEach((a: any) => {
        if (a.org_id && a.cv_url) cvsByOrg.set(a.org_id, (cvsByOrg.get(a.org_id) ?? 0) + 1);
      });
    }

    return orgs.map((o: any) => ({
      ...o,
      owner_email: ownerByOrg.get(o.id)?.email ?? "",
      owner_name: ownerByOrg.get(o.id)?.display_name ?? "",
      users_count: usersByOrg.get(o.id) ?? 0,
      vacancies_total: vacTotalByOrg.get(o.id) ?? 0,
      vacancies_active: vacActiveByOrg.get(o.id) ?? 0,
      cvs_processed: cvsByOrg.get(o.id) ?? 0,
    }));
  });

export const adminGrantLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      org_id: z.string().uuid(),
      action: z.enum(["activate_30", "activate_90", "activate_365", "extend_trial_15", "mark_paid_manual", "suspend", "cancel", "set_plan", "grant_admin_unlimited", "revoke_admin_unlimited"]),
      plan_price_ars: z.number().int().min(-1).optional(),
      days: z.number().int().positive().max(3650).optional(),
    }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const now = Date.now();
    const days = (d: number) => new Date(now + d * 86400000).toISOString();
    let patch: Record<string, unknown> = {};


    switch (data.action) {
      case "activate_30": patch = { subscription_status: "active", current_period_end: days(30), last_payment_at: new Date().toISOString() }; break;
      case "activate_90": patch = { subscription_status: "active", current_period_end: days(90), last_payment_at: new Date().toISOString() }; break;
      case "activate_365": patch = { subscription_status: "active", current_period_end: days(365), last_payment_at: new Date().toISOString() }; break;
      case "extend_trial_15": patch = { subscription_status: "trialing", trial_ends_at: days(15), archived_at: null }; break;
      case "mark_paid_manual": patch = { subscription_status: "active", current_period_end: days(30), last_payment_at: new Date().toISOString() }; break;
      case "suspend": patch = { subscription_status: "past_due" }; break;
      case "cancel": patch = { subscription_status: "canceled", archived_at: new Date().toISOString() }; break;
      case "set_plan": {
        if (data.plan_price_ars === undefined) throw new Error("Falta el precio del plan");
        const periodDays = data.days ?? 30;
        patch = {
          subscription_status: "active",
          plan_price_ars: data.plan_price_ars,
          current_period_end: days(periodDays),
          last_payment_at: new Date().toISOString(),
        };
        break;
      }
      case "grant_admin_unlimited": {
        patch = {
          is_unlimited: true,
          subscription_status: "active",
          plan_price_ars: 0,
          current_period_end: new Date(now + 3650 * 86400000).toISOString(),
        };
        break;
      }
      case "revoke_admin_unlimited": {
        patch = { is_unlimited: false };
        break;
      }
    }

    const { error } = await supabaseAdmin.from("organizations").update(patch as never).eq("id", data.org_id);
    if (error) throw error;



    if (data.action === "mark_paid_manual" || data.action === "set_plan" || data.action.startsWith("activate_")) {
      await supabaseAdmin.from("payments").insert({
        org_id: data.org_id,
        provider: "manual",
        amount_ars: data.action === "set_plan" ? Math.max(0, data.plan_price_ars ?? 0) : 20000,
        status: "approved",
        paid_at: new Date().toISOString(),
        raw: { by: context.userId, action: data.action, plan_price_ars: data.plan_price_ars, days: data.days },
      });
    }

    await supabaseAdmin.from("activity_events").insert({
      org_id: data.org_id, user_id: context.userId, event_type: `admin.${data.action}`, metadata: { plan_price_ars: data.plan_price_ars, days: data.days },
    });

    // Notify user when the trial is extended by admin.
    if (data.action === "extend_trial_15") {
      try {
        const { data: profs } = await supabaseAdmin
          .from("profiles")
          .select("id, display_name, created_at")
          .eq("org_id", data.org_id)
          .order("created_at", { ascending: true })
          .limit(1);
        const owner = profs?.[0];
        if (owner?.id) {
          const { data: userInfo } = await supabaseAdmin.auth.admin.getUserById(owner.id);
          const email = userInfo?.user?.email;
          if (email) {
            const { dispatchTransactionalEmail } = await import("@/lib/email/dispatch.server");
            await dispatchTransactionalEmail({
              templateName: "trial-extended",
              recipientEmail: email,
              templateData: {
                fullName: owner.display_name ?? undefined,
                appUrl: "https://fluxtalent.com.ar/app/dashboard",
              },
              idempotencyKey: `trial-extended-${data.org_id}-${Date.now()}`,
            });
          }
        }
      } catch (e) {
        console.error("[extend_trial_15] email dispatch failed", e);
      }
    }

    return { ok: true };
  });

/** Plan Custom: subdominio propio + funciones personalizadas por organización. */
export const adminSetCustomFeatures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      org_id: z.string().uuid(),
      subdomain: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/).nullable(),
      features: z.object({
        subdomain: z.boolean(),
        sensitive_fields: z.boolean(),
        personality_test: z.boolean(),
        in_person_interviews: z.boolean().default(false),
      }),
    }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: cur } = await supabaseAdmin.from("organizations").select("custom_features").eq("id", data.org_id).maybeSingle();
    const patch: Record<string, unknown> = {
      subdomain: data.features.subdomain ? data.subdomain : null,
      custom_features: { ...(((cur as any)?.custom_features ?? {}) as object), ...data.features },
    };
    const { error } = await supabaseAdmin.from("organizations").update(patch as never).eq("id", data.org_id);
    if (error) {
      if ((error as any).code === "23505") throw new Error("Ese subdominio ya está en uso por otra organización.");
      throw error;
    }
    await supabaseAdmin.from("activity_events").insert({
      org_id: data.org_id, user_id: context.userId, event_type: "admin.custom_features", metadata: { ...data.features, subdomain: data.subdomain },
    });
    return { ok: true };
  });

export const adminCreateUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      email: z.string().email(),
      password: z.string().min(8).max(72),
      display_name: z.string().min(1).max(80),
      org_name: z.string().min(1).max(120),
      grant_license: z.enum(["none", "trial_15", "active_30", "active_365"]).default("trial_15"),
    }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { org_name: data.org_name, display_name: data.display_name },
    });
    if (createErr) throw createErr;
    const newUserId = created.user!.id;

    // Wait for trigger to create org/profile
    let orgId: string | null = null;
    for (let i = 0; i < 5; i++) {
      const { data: prof } = await supabaseAdmin.from("profiles").select("org_id").eq("id", newUserId).single();
      if (prof?.org_id) { orgId = prof.org_id; break; }
      await new Promise(r => setTimeout(r, 250));
    }

    if (orgId && data.grant_license !== "none") {
      const now = Date.now();
      const patch: any = {};
      if (data.grant_license === "trial_15") {
        patch.subscription_status = "trialing";
        patch.trial_ends_at = new Date(now + 15 * 86400000).toISOString();
      } else if (data.grant_license === "active_30") {
        patch.subscription_status = "active";
        patch.current_period_end = new Date(now + 30 * 86400000).toISOString();
        patch.last_payment_at = new Date().toISOString();
      } else if (data.grant_license === "active_365") {
        patch.subscription_status = "active";
        patch.current_period_end = new Date(now + 365 * 86400000).toISOString();
        patch.last_payment_at = new Date().toISOString();
      }
      await supabaseAdmin.from("organizations").update(patch as never).eq("id", orgId);
    }

    return { user_id: newUserId, org_id: orgId };
  });

export const adminListPayments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("payments")
      .select("id, org_id, provider, provider_payment_id, amount_ars, status, paid_at, created_at, organizations(name)")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return data ?? [];
  });

export const adminListUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id, display_name, org_id, organizations(name, subscription_status)")
      .order("created_at", { ascending: false })
      .limit(500);
    return profiles ?? [];
  });

/** Export full client base (organizations + key contact) for admin. */
export const adminExportClients = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: orgs }, { data: profiles }, { data: payments }] = await Promise.all([
      supabaseAdmin.from("organizations")
        .select("id, name, subscription_status, trial_ends_at, current_period_end, plan_price_ars, last_payment_at, created_at, parent_org_id")
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("profiles").select("id, org_id, display_name"),
      supabaseAdmin.from("payments").select("org_id, amount_ars, status"),
    ]);

    const ids = (profiles ?? []).map((p: any) => p.id);
    const emailMap = new Map<string, string>();
    if (ids.length) {
      // paginate auth.admin.listUsers if needed
      let page = 1;
      while (true) {
        const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
        list?.users?.forEach((u: any) => emailMap.set(u.id, u.email ?? ""));
        if (!list?.users?.length || list.users.length < 200) break;
        page++;
        if (page > 50) break;
      }
    }

    const ownerByOrg = new Map<string, { name: string; email: string }>();
    (profiles ?? []).forEach((p: any) => {
      if (p.org_id && !ownerByOrg.has(p.org_id)) {
        ownerByOrg.set(p.org_id, { name: p.display_name ?? "", email: emailMap.get(p.id) ?? "" });
      }
    });

    const paidByOrg = new Map<string, number>();
    (payments ?? []).forEach((p: any) => {
      if (p.status === "approved") paidByOrg.set(p.org_id, (paidByOrg.get(p.org_id) ?? 0) + Number(p.amount_ars || 0));
    });

    return (orgs ?? []).map((o: any) => {
      const owner = ownerByOrg.get(o.id);
      return {
        org_id: o.id,
        organizacion: o.name,
        es_sub_organizacion: o.parent_org_id ? "Sí" : "No",
        contacto: owner?.name ?? "",
        email: owner?.email ?? "",
        estado: o.subscription_status,
        plan_ars: Number(o.plan_price_ars ?? 0),
        trial_vence: o.trial_ends_at ?? "",
        periodo_vence: o.current_period_end ?? "",
        ultimo_pago: o.last_payment_at ?? "",
        total_pagado_ars: paidByOrg.get(o.id) ?? 0,
        creada: o.created_at,
      };
    });
  });

/** Consumo de plataforma: IA, emails y almacenamiento. */
// Per-organization split: real AI tokens (ai_usage_log), applications and CV storage.
async function usageByOrg(sb: any, since: string) {
  const [{ data: logs }, { data: apps }, { data: orgs }] = await Promise.all([
    sb.from("ai_usage_log").select("org_id, prompt_tokens, completion_tokens, created_at").gte("created_at", since).limit(100000),
    sb.from("applications").select("org_id").gte("created_at", since).limit(100000),
    sb.from("organizations").select("id, name"),
  ]);
  const names = new Map((orgs ?? []).map((o: any) => [o.id, o.name]));
  const rows = new Map<string, any>();
  const row = (id: string | null) => {
    const k = id ?? "none";
    if (!rows.has(k)) rows.set(k, { orgId: id, name: id ? names.get(id) ?? "—" : "Sin organización", calls: 0, inTok: 0, outTok: 0, apps30: 0, cvFiles: 0, cvBytes: 0, firstLog: null as string | null });
    return rows.get(k);
  };
  for (const l of logs ?? []) {
    const r = row(l.org_id); r.calls++; r.inTok += l.prompt_tokens; r.outTok += l.completion_tokens;
    if (!r.firstLog || l.created_at < r.firstLog) r.firstLog = l.created_at;
  }
  for (const a of apps ?? []) row(a.org_id).apps30++;
  // CV files are stored under "<org_id>/<vacancy_id>/<file>" in the cvs bucket,
  // so listing the org folder returns vacancy subfolders (no metadata) and we
  // must list each subfolder to reach the actual files.
  for (const r of rows.values()) {
    if (!r.orgId) continue;
    let offset = 0;
    while (offset <= 20000) {
      const { data } = await sb.storage.from("cvs").list(r.orgId, { limit: 1000, offset });
      if (!data?.length) break;
      for (const f of data) {
        if (f.metadata?.size) { r.cvFiles++; r.cvBytes += Number(f.metadata.size); continue; }
        // Folder (vacancy): list its files.
        let subOffset = 0;
        while (subOffset <= 20000) {
          const { data: inner } = await sb.storage.from("cvs").list(`${r.orgId}/${f.name}`, { limit: 1000, offset: subOffset });
          if (!inner?.length) break;
          for (const x of inner) if (x.metadata?.size) { r.cvFiles++; r.cvBytes += Number(x.metadata.size); }
          if (inner.length < 1000) break;
          subOffset += 1000;
        }
      }
      if (data.length < 1000) break;
      offset += 1000;
    }
  }
  return [...rows.values()].sort((a, b) => (b.inTok + b.outTok) - (a.inTok + a.outTok) || b.apps30 - a.apps30).slice(0, 25);
}

export const adminUsage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const sb = supabaseAdmin;

    const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
    const since7 = new Date(Date.now() - 7 * 86400000).toISOString();

    // AI: 1 análisis por aplicación creada
    const [{ count: apps30 }, { count: apps7 }, { count: appsTotal }] = await Promise.all([
      sb.from("applications").select("*", { count: "exact", head: true }).gte("created_at", since30),
      sb.from("applications").select("*", { count: "exact", head: true }).gte("created_at", since7),
      sb.from("applications").select("*", { count: "exact", head: true }),
    ]);

    // Eventos relacionados a IA / emails / entrevistas (últimos 30d)
    const { data: evts } = await sb
      .from("activity_events")
      .select("event_type, created_at")
      .gte("created_at", since30);
    const evtCount = (prefix: string) =>
      (evts ?? []).filter((e: any) => String(e.event_type).startsWith(prefix)).length;

    const aiCalls30 = (apps30 ?? 0) + evtCount("ai.") + evtCount("report.");
    const emails30 = evtCount("email.") + evtCount("interview.invite") + evtCount("interview.booked") + evtCount("rejection.");
    const interviews30 = evtCount("interview.");

    // Storage: listado de objetos por bucket
    async function bucketStats(bucket: string) {
      let total = 0, size = 0, offset = 0;
      while (true) {
        const { data, error } = await sb.storage.from(bucket).list("", { limit: 1000, offset, sortBy: { column: "created_at", order: "desc" } });
        if (error || !data?.length) break;
        for (const f of data as any[]) {
          // recursivo: si parece carpeta (sin metadata) listamos su contenido
          if (!f.metadata) {
            let sub = 0;
            const { data: inner } = await sb.storage.from(bucket).list(f.name, { limit: 1000 });
            (inner ?? []).forEach((x: any) => { if (x.metadata?.size) { sub += Number(x.metadata.size); total++; } });
            size += sub;
          } else {
            total++;
            size += Number(f.metadata.size || 0);
          }
        }
        if (data.length < 1000) break;
        offset += 1000;
        if (offset > 10000) break;
      }
      return { files: total, bytes: size };
    }

    const [cvs, orgAssets] = await Promise.all([bucketStats("cvs"), bucketStats("org-assets")]);

    // Estimaciones de costo (USD)
    // Gemini Flash: input ~$0.075/M tok, output ~$0.30/M tok. Asumimos 2500 in + 600 out por CV.
    const inTokPerCV = 2500, outTokPerCV = 600;
    const aiInTok = aiCalls30 * inTokPerCV;
    const aiOutTok = aiCalls30 * outTokPerCV;
    const aiCostUsd = (aiInTok / 1_000_000) * 0.075 + (aiOutTok / 1_000_000) * 0.30;

    // Resend: 3.000 gratis + $0.40 por 1.000
    const emailsBillable = Math.max(0, emails30 - 3000);
    const emailCostUsd = (emailsBillable / 1000) * 0.40;

    // Storage: aprox. $0.021/GB/mes (S3 estándar) — referencia
    const totalGB = (cvs.bytes + orgAssets.bytes) / 1_073_741_824;
    const storageCostUsd = totalGB * 0.021;

    return {
      ai: { calls30: aiCalls30, calls7: (apps7 ?? 0), inTok: aiInTok, outTok: aiOutTok, costUsd: aiCostUsd },
      emails: { sent30: emails30, billable: emailsBillable, costUsd: emailCostUsd },
      interviews30,
      storage: { cvs, orgAssets, totalBytes: cvs.bytes + orgAssets.bytes, totalGB, costUsd: storageCostUsd },
      apps: { total: appsTotal ?? 0, last30: apps30 ?? 0, last7: apps7 ?? 0 },
      totalCostUsd: aiCostUsd + emailCostUsd + storageCostUsd,
      byOrg: await usageByOrg(sb, since30),
    };
  });

/** Delete an organization and all its data (users, vacancies, applications, etc.). */
export const adminDeleteOrg = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ org_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Collect user ids in this org first (needed to delete auth users).
    const { data: profs } = await supabaseAdmin.from("profiles").select("id").eq("org_id", data.org_id);
    const userIds = (profs ?? []).map((p: any) => p.id);

    // Purge all org data via SECURITY DEFINER function.
    // Use the authenticated client so auth.uid() is populated inside the RPC guard.
    const { error: rpcErr } = await context.supabase.rpc("admin_delete_org", { _org_id: data.org_id });
    if (rpcErr) throw rpcErr;

    // Delete the auth users so the login is fully removed.
    const failed: string[] = [];
    for (const uid of userIds) {
      const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(uid);
      if (delErr) failed.push(uid);
    }
    if (failed.length) {
      throw new Error(`Eliminamos la organización pero no pudimos borrar ${failed.length} usuario/s de autenticación. Volvé a intentarlo o eliminalos individualmente desde "Usuarios".`);
    }

    return { ok: true, deleted_users: userIds.length };
  });

/** Delete a single user. If it's the last user of the org, delete the whole org. */
export const adminDeleteUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ user_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (data.user_id === context.userId) {
      throw new Error("No podés eliminar tu propia cuenta desde el panel de admin.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: prof } = await supabaseAdmin.from("profiles").select("id, org_id").eq("id", data.user_id).single();
    const orgId = prof?.org_id ?? null;

    let deletedOrg = false;
    if (orgId) {
      const { count } = await supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("org_id", orgId);
      if ((count ?? 0) <= 1) {
        // Last member — remove the whole organization (cascade cleans data).
        const { error: rpcErr } = await context.supabase.rpc("admin_delete_org", { _org_id: orgId });
        if (rpcErr) throw new Error("No pudimos eliminar la organización asociada: " + rpcErr.message);
        deletedOrg = true;
      }
    }

    // Deleting the auth user cascades to profiles / user_roles / sessions.
    const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(data.user_id);
    if (delErr) throw new Error("No pudimos eliminar el usuario: " + delErr.message);

    return { ok: true, deleted_org: deletedOrg };
  });

/** Archive or unarchive an organization: hides it from admin lists and metrics. */
export const adminSetOrgArchived = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ org_id: z.string().uuid(), archived: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("organizations")
      .update({ archived_at: data.archived ? new Date().toISOString() : null } as never)
      .eq("id", data.org_id);
    if (error) throw error;
    return { ok: true };
  });


/** Generate a one-time token to sign in as the owner of an organization ("ingresar como"). */
export const adminImpersonateOrg = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ org_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: profs } = await supabaseAdmin
      .from("profiles").select("id, display_name, created_at")
      .eq("org_id", data.org_id)
      .order("created_at", { ascending: true }).limit(1);
    const target = (profs ?? [])[0] as any;
    if (!target) throw new Error("Esta organización no tiene usuarios para ingresar.");

    const { data: userRes, error: userErr } = await supabaseAdmin.auth.admin.getUserById(target.id);
    if (userErr || !userRes?.user?.email) throw new Error("No pudimos obtener el email del usuario.");
    const email = userRes.user.email;

    const { data: link, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    if (linkErr || !link?.properties?.hashed_token) {
      throw new Error("No pudimos generar el acceso: " + (linkErr?.message ?? "token vacío"));
    }

    const { data: org } = await supabaseAdmin.from("organizations").select("name").eq("id", data.org_id).maybeSingle();

    return {
      email,
      token_hash: link.properties.hashed_token,
      label: (org as any)?.name || email,
    };
  });
