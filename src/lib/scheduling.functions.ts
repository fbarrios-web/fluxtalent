import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { interviewSetup, isFreddoOrg, missingBranch, MISSING_BRANCH_MESSAGE } from "@/lib/freddo-rules";

const STAGE_LABELS: Record<string, string> = {
  interview_1: "primera entrevista",
  interview_2: "segunda entrevista",
  interview_3: "entrevista final",
};

// ---------- Google connection ----------

const DEFAULT_APP_ORIGIN = "https://fluxtalent.lovable.app";
const GOOGLE_CALLBACK_PATH = "/api/public/google/callback";

function callbackUrl(origin: string) {
  return `${origin.replace(/\/$/, "")}${GOOGLE_CALLBACK_PATH}`;
}

function normalizeOrigin(value?: string | null) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function configuredAppOrigin() {
  return normalizeOrigin(process.env.PUBLIC_APP_URL) ?? DEFAULT_APP_ORIGIN;
}

function isTrustedOrigin(origin: string) {
  try {
    const url = new URL(origin);
    const isLovableHost = url.hostname === "fluxtalent.lovable.app" || url.hostname.endsWith(".lovable.app");
    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    const isConfigured = origin === configuredAppOrigin();
    return (url.protocol === "https:" && (isLovableHost || isConfigured)) || (url.protocol === "http:" && isLocal);
  } catch {
    return false;
  }
}

function safeReturnOrigin(inputOrigin: string) {
  const origin = normalizeOrigin(inputOrigin);
  return origin && isTrustedOrigin(origin) ? origin : configuredAppOrigin();
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function oauthCandidates(inputOrigin: string) {
  const returnOrigin = safeReturnOrigin(inputOrigin);
  const origins = unique([returnOrigin, configuredAppOrigin(), DEFAULT_APP_ORIGIN]);
  return { returnOrigin, callbackUris: origins.map(callbackUrl) };
}

type OAuthCheck = {
  callbackUri: string;
  status: "requires_manual_check" | "redirect_uri_mismatch" | "verification_unavailable";
  statusCode?: number;
  detail?: string;
};

async function buildOAuthState(userId: string, callbackUri: string, returnOrigin: string) {
  const payload = JSON.stringify({ userId, callbackUri, returnOrigin, nonce: crypto.randomUUID(), ts: Date.now() });
  const sig = await hmac(payload, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  return `${btoa(payload)}.${sig}`;
}

async function verifyGoogleAuthUrl(authUrl: string): Promise<Omit<OAuthCheck, "callbackUri">> {
  try {
    const res = await fetch(authUrl, { method: "GET", redirect: "manual" });
    const body = await res.text().catch(() => "");
    const location = res.headers.get("location") ?? "";
    const evidence = `${body} ${location}`;
    if (res.status === 400 && evidence.includes("redirect_uri_mismatch")) {
      return { status: "redirect_uri_mismatch", statusCode: res.status };
    }
    if (evidence.includes("redirect_uri_mismatch")) {
      return { status: "redirect_uri_mismatch", statusCode: res.status };
    }
    return { status: "requires_manual_check", statusCode: res.status };
  } catch (err) {
    return { status: "verification_unavailable", detail: err instanceof Error ? err.message : "No se pudo verificar Google OAuth" };
  }
}

async function resolveGoogleOAuth(userId: string, inputOrigin: string) {
  const { googleAuthUrl } = await import("@/lib/google.server");
  const { returnOrigin, callbackUris } = oauthCandidates(inputOrigin);
  const checks: OAuthCheck[] = [];

  for (const callbackUri of callbackUris) {
    const state = await buildOAuthState(userId, callbackUri, returnOrigin);
    const url = googleAuthUrl(callbackUri, state);
    const check = await verifyGoogleAuthUrl(url);
    checks.push({ callbackUri, ...check });

    if (check.status !== "redirect_uri_mismatch") {
      return { ok: true as const, url, callbackUri, returnOrigin, requiredCallbackUris: callbackUris, checks, verificationStatus: check.status };
    }
  }

  return {
    ok: false as const,
    error: "redirect_uri_mismatch",
    returnOrigin,
    requiredCallbackUris: callbackUris,
    checks,
  };
}

export const verifyGoogleOAuthConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ origin: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    const { googleOAuthClientDiagnostics, verifyGoogleClientCredentials } = await import("@/lib/google.server");
    const result = await resolveGoogleOAuth(context.userId, data.origin);
    const firstCallback = oauthCandidates(data.origin).callbackUris[0];
    const credentials = firstCallback
      ? await verifyGoogleClientCredentials(firstCallback)
      : { ok: false, status: "unknown" as const };
    const diagnostics = googleOAuthClientDiagnostics();
    if (result.ok) {
      return {
        ok: true,
        callbackUri: result.callbackUri,
        returnOrigin: result.returnOrigin,
        requiredCallbackUris: result.requiredCallbackUris,
        checks: result.checks,
        verificationStatus: result.verificationStatus,
        credentials,
        diagnostics,
      };
    }
    return { ...result, credentials, diagnostics };
  });

export const googleStartUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ origin: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    return resolveGoogleOAuth(context.userId, data.origin);
  });

async function hmac(payload: string, secret: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyOAuthState(state: string): Promise<{ userId: string; callbackUri: string | null; returnOrigin: string | null } | null> {
  const [encoded, sig] = state.split(".");
  if (!encoded || !sig) return null;
  let payload: string;
  try { payload = atob(encoded); } catch { return null; }
  const expected = await hmac(payload, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  if (expected !== sig) return null;

  try {
    const parsed = JSON.parse(payload) as { userId?: string; callbackUri?: string; returnOrigin?: string; ts?: number };
    if (!parsed.userId || !parsed.ts || Date.now() - parsed.ts > 10 * 60_000) return null;
    const callbackUri = parsed.callbackUri && callbackUrl(new URL(parsed.callbackUri).origin) === parsed.callbackUri
      ? parsed.callbackUri
      : null;
    const returnOrigin = parsed.returnOrigin && isTrustedOrigin(parsed.returnOrigin) ? parsed.returnOrigin : null;
    return { userId: parsed.userId, callbackUri, returnOrigin };
  } catch {
    // Backward compatibility for links generated before the JSON state payload.
  }

  const [userId, , tsStr] = payload.split(".");
  const ts = Number(tsStr);
  if (!userId || !ts || Date.now() - ts > 10 * 60_000) return null;
  return { userId, callbackUri: null, returnOrigin: null };
}

export const googleDisconnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await context.supabase.from("profiles").update({
      google_refresh_token: null, google_email: null, google_connected_at: null,
    }).eq("id", context.userId);
    return { ok: true };
  });

export const getGoogleStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.from("profiles")
      .select("google_email, google_connected_at, google_refresh_token").eq("id", context.userId).maybeSingle();
    const base = {
      connected: !!data?.google_email && !!data?.google_refresh_token,
      email: data?.google_email ?? null,
      connectedAt: data?.google_connected_at ?? null,
      hasGmailScope: false as boolean,
      hasCalendarScope: false as boolean,
      scopeCheckError: null as string | null,
    };
    if (!data?.google_refresh_token) return base;
    try {
      const { refreshAccessToken, getTokenScopes } = await import("@/lib/google.server");
      const { access_token } = await refreshAccessToken(data.google_refresh_token);
      const scopes = await getTokenScopes(access_token);
      base.hasGmailScope = scopes.includes("https://www.googleapis.com/auth/gmail.send");
      base.hasCalendarScope = scopes.includes("https://www.googleapis.com/auth/calendar.events");
    } catch (e: any) {
      base.scopeCheckError = e?.message ?? String(e);
    }
    return base;
  });


// ---------- Org branding ----------

export const saveOrgBranding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    consultancyName: z.string().max(120).optional().nullable(),
    contactEmail: z.string().email().max(255).optional().nullable().or(z.literal("").transform(() => null)),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable(),
    logoUrl: z.string().url().max(500).optional().nullable().or(z.literal("").transform(() => null)),
    signatureHtml: z.string().max(2000).optional().nullable(),
    timezone: z.string().max(60).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: p } = await context.supabase.from("profiles").select("org_id").eq("id", context.userId).maybeSingle();
    if (!p?.org_id) throw new Error("Organización no encontrada");
    const patch: Record<string, unknown> = {};
    if (data.consultancyName !== undefined) patch.consultancy_name = data.consultancyName;
    if (data.contactEmail !== undefined) patch.contact_email = data.contactEmail;
    if (data.brandColor !== undefined) patch.brand_color = data.brandColor;
    if (data.logoUrl !== undefined) patch.logo_url = data.logoUrl;
    if (data.signatureHtml !== undefined) patch.signature_html = data.signatureHtml;
    if (data.timezone !== undefined) patch.timezone = data.timezone;
    const { error } = await context.supabase.from("organizations").update(patch as never).eq("id", p.org_id);
    if (error) throw error;
    return { ok: true };
  });

// ---------- Vacancy scheduling config & availability ----------

const stageEnum = z.enum(["interview_1", "interview_2", "interview_3"]);

export const getVacancyScheduling = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: cfg } = await context.supabase.from("vacancy_scheduling")
      .select("*").eq("vacancy_id", data.vacancyId).eq("stage", data.stage).maybeSingle();
    const { data: rules } = await context.supabase.from("availability_rules")
      .select("*").eq("vacancy_id", data.vacancyId).eq("stage", data.stage)
      .order("weekday").order("start_time");
    const { data: slots } = await context.supabase.from("availability_slots")
      .select("*").eq("vacancy_id", data.vacancyId).eq("stage", data.stage)
      .gte("start_at", new Date().toISOString())
      .order("start_at").limit(500);
    const { data: vacOrg } = await context.supabase.from("vacancies")
      .select("org_id, organizations(name, custom_features)").eq("id", data.vacancyId).maybeSingle();
    const org = (vacOrg as any)?.organizations;
    const orgInPerson = org?.custom_features?.in_person_interviews === true;
    const setup = interviewSetup(cfg as any, orgInPerson);
    // Historial: grupos u horarios ya realizados que tuvieron inscriptos.
    const { data: pastSlots } = await context.supabase.from("availability_slots")
      .select("*").eq("vacancy_id", data.vacancyId).eq("stage", data.stage)
      .lt("start_at", new Date().toISOString()).gt("booked_count", 0)
      .order("start_at", { ascending: false }).limit(200);
    const { data: branches } = (vacOrg as any)?.org_id
      ? await context.supabase.from("org_branches").select("id, name, address, location_url")
          .eq("org_id", (vacOrg as any).org_id).order("name")
      : { data: [] };
    return {
      config: cfg, rules: rules ?? [], slots: slots ?? [], pastSlots: pastSlots ?? [],
      branches: branches ?? [], setup, canConfigureMode: isFreddoOrg(org), orgId: ((vacOrg as any)?.org_id ?? null) as string | null,
      inPerson: setup.mode === "in_person" || setup.format === "group",
    };
  });

/** Modalidad de la etapa: presencial o virtual, grupal o individual, multisucursal. */
export const saveSchedulingMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    mode: z.enum(["in_person", "virtual"]),
    format: z.enum(["group", "individual"]),
    multiBranch: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: vac } = await context.supabase.from("vacancies")
      .select("id, org_id, created_by").eq("id", data.vacancyId).maybeSingle();
    if (!vac) throw new Error("Vacante no encontrada");
    const patch = {
      mode: data.mode, format: data.format,
      multi_branch: data.mode === "in_person" && data.multiBranch,
    };
    const { data: existing } = await context.supabase.from("vacancy_scheduling")
      .select("vacancy_id").eq("vacancy_id", data.vacancyId).eq("stage", data.stage).maybeSingle();
    const { error } = existing
      ? await context.supabase.from("vacancy_scheduling").update(patch)
          .eq("vacancy_id", data.vacancyId).eq("stage", data.stage)
      : await context.supabase.from("vacancy_scheduling").insert({
          vacancy_id: data.vacancyId, stage: data.stage, org_id: vac.org_id,
          recruiter_id: vac.created_by ?? context.userId, duration_minutes: 30, enabled: true, ...patch,
        });
    if (error) throw error;
    return { ok: true };
  });

export const saveVacancyScheduling = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    durationMinutes: z.number().int().min(15).max(240),
    instructions: z.string().max(2000).optional().nullable(),
    enabled: z.boolean().default(true),
    interviewerEmail: z.string().email().max(255).optional().nullable().or(z.literal("").transform(() => null)),
    extraInvitees: z.array(z.string().email()).max(20).default([]),
    rules: z.array(z.object({
      weekdays: z.array(z.number().int().min(0).max(6)).min(1),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      effectiveUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    })).max(50),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: vac } = await context.supabase.from("vacancies")
      .select("id, org_id, created_by").eq("id", data.vacancyId).maybeSingle();
    if (!vac) throw new Error("Vacante no encontrada");
    const orgId = vac.org_id;

    await context.supabase.from("vacancy_scheduling").upsert({
      vacancy_id: data.vacancyId,
      stage: data.stage,
      org_id: orgId,
      recruiter_id: vac.created_by ?? context.userId,
      duration_minutes: data.durationMinutes,
      instructions: data.instructions ?? null,
      enabled: data.enabled,
      interviewer_email: data.interviewerEmail ?? null,
      extra_invitees: data.extraInvitees ?? [],
    } as any, { onConflict: "vacancy_id,stage" } as any);

    await context.supabase.from("availability_rules")
      .delete().eq("vacancy_id", data.vacancyId).eq("stage", data.stage);
    const expanded = data.rules.flatMap(r => r.weekdays.map(wd => ({
      vacancy_id: data.vacancyId,
      org_id: orgId,
      stage: data.stage,
      weekday: wd,
      start_time: r.startTime,
      end_time: r.endTime,
      effective_from: r.effectiveFrom ?? null,
      effective_until: r.effectiveUntil ?? null,
    })));
    if (expanded.length) {
      const { error } = await context.supabase.from("availability_rules").insert(expanded);
      if (error) throw error;
    }

    // Las franjas cambiaron: borramos los slots futuros generados por reglas
    // (no tocamos los manuales ni los ya reservados). Se regeneran a continuación.
    await context.supabase.from("availability_slots")
      .delete()
      .eq("vacancy_id", data.vacancyId)
      .eq("stage", data.stage)
      .or("source.is.null,source.eq.rule")
      .neq("status", "booked")
      .gt("start_at", new Date().toISOString());

    return { ok: true };
  });

export const checkSchedulingOverlaps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    durationMinutes: z.number().int().min(15).max(240),
    days: z.number().int().min(7).max(60).default(30),
    rules: z.array(z.object({
      weekdays: z.array(z.number().int().min(0).max(6)).min(1),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      effectiveUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    })).max(50).default([]),
    manualStartISO: z.string().optional().nullable(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: vac } = await context.supabase.from("vacancies")
      .select("id, org_id").eq("id", data.vacancyId).maybeSingle();
    if (!vac) throw new Error("Vacante no encontrada");
    const { data: org } = await context.supabase.from("organizations")
      .select("timezone").eq("id", vac.org_id).maybeSingle();
    const tz = org?.timezone || "America/Argentina/Buenos_Aires";

    const { expandRulesToSlots, findOverlaps } = await import("@/lib/scheduling-overlap.server");
    const candidates = data.manualStartISO
      ? [{
          start: new Date(data.manualStartISO).toISOString(),
          end: new Date(new Date(data.manualStartISO).getTime() + data.durationMinutes * 60_000).toISOString(),
        }]
      : expandRulesToSlots(data.rules, data.durationMinutes, tz, data.days);

    const overlaps = await findOverlaps(context.supabase, {
      orgId: vac.org_id,
      vacancyId: data.vacancyId,
      stage: data.stage,
      candidates,
    });
    return { count: overlaps.length, overlaps: overlaps.slice(0, 30), timezone: tz };
  });

export const regenerateSlots = createServerFn({ method: "POST" })

  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    days: z.number().int().min(7).max(60).default(30),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: cfg } = await context.supabase.from("vacancy_scheduling")
      .select("duration_minutes, org_id").eq("vacancy_id", data.vacancyId).eq("stage", data.stage).maybeSingle();
    if (!cfg) throw new Error("Configurá primero la duración del slot.");
    const { data: rules } = await context.supabase.from("availability_rules")
      .select("*").eq("vacancy_id", data.vacancyId).eq("stage", data.stage);

    // Limpiamos slots futuros generados por reglas para reflejar las franjas actuales
    await context.supabase.from("availability_slots")
      .delete()
      .eq("vacancy_id", data.vacancyId)
      .eq("stage", data.stage)
      .or("source.is.null,source.eq.rule")
      .neq("status", "booked")
      .gt("start_at", new Date().toISOString());

    if (!rules?.length) return { created: 0 };
    const { data: org } = await context.supabase.from("organizations")
      .select("timezone").eq("id", cfg.org_id).maybeSingle();
    const tz = org?.timezone || "America/Argentina/Buenos_Aires";

    const duration = cfg.duration_minutes;
    const inserts: { vacancy_id: string; org_id: string; stage: string; start_at: string; end_at: string; source: string }[] = [];
    const now = new Date();
    for (let d = 0; d < data.days; d++) {
      const day = new Date(now);
      day.setUTCDate(day.getUTCDate() + d);
      const wd = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(day));
      const isoWeekdayStr = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(day);
      const weekdayMap: Record<string, number> = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
      const weekday = weekdayMap[isoWeekdayStr] ?? wd;
      const ymd = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(day);
      for (const r of rules.filter(x => {
        if (x.weekday !== weekday) return false;
        if (x.effective_from && ymd < x.effective_from) return false;
        if (x.effective_until && ymd > x.effective_until) return false;
        return true;
      })) {
        const startLocal = `${ymd}T${r.start_time}`;
        const endLocal = `${ymd}T${r.end_time}`;
        const startUtcBase = zonedToUtc(startLocal, tz);
        const endUtc = zonedToUtc(endLocal, tz);
        let cursor = startUtcBase.getTime();
        while (cursor + duration * 60_000 <= endUtc.getTime()) {
          const s = new Date(cursor);
          const e = new Date(cursor + duration * 60_000);
          if (s.getTime() > Date.now() + 3600_000) {
            inserts.push({
              vacancy_id: data.vacancyId,
              org_id: cfg.org_id,
              stage: data.stage,
              start_at: s.toISOString(),
              end_at: e.toISOString(),
              source: "rule",
            });
          }
          cursor += duration * 60_000;
        }
      }
    }
    if (!inserts.length) return { created: 0 };
    // Los horarios ya reservados o cargados a mano se conservan: no se duplican.
    const taken = new Set<number>();
    for (let from = 0; ; from += 1000) {
      const { data: page, error: readErr } = await context.supabase.from("availability_slots")
        .select("id, start_at").eq("vacancy_id", data.vacancyId).eq("stage", data.stage)
        .gt("start_at", now.toISOString()).order("id").range(from, from + 999);
      if (readErr) throw readErr;
      for (const row of page ?? []) taken.add(new Date(row.start_at).getTime());
      if ((page?.length ?? 0) < 1000) break;
    }
    const fresh = inserts.filter(i => !taken.has(new Date(i.start_at).getTime()));
    if (!fresh.length) return { created: 0 };
    const { error } = await context.supabase.from("availability_slots").insert(fresh);
    if (error) throw error;
    return { created: fresh.length };
  });

// Convert "YYYY-MM-DDTHH:mm" interpreted in given IANA tz → UTC Date
function zonedToUtc(localISO: string, timeZone: string): Date {
  const [date, time] = localISO.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const asUtc = Date.UTC(y, m - 1, d, hh, mm);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const parts = dtf.formatToParts(new Date(asUtc));
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offset = local - asUtc;
  return new Date(asUtc - offset);
}

export const setSlotStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    slotId: z.string().uuid(),
    status: z.enum(["open", "blocked"]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("availability_slots")
      .update({ status: data.status }).eq("id", data.slotId).neq("status", "booked");
    if (error) throw error;
    return { ok: true };
  });

export const addManualSlot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    startISO: z.string(),
    durationMinutes: z.number().int().min(15).max(240),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: vac } = await context.supabase.from("vacancies")
      .select("org_id, created_by").eq("id", data.vacancyId).maybeSingle();
    if (!vac) throw new Error("Vacante no encontrada");
    const start = new Date(data.startISO);
    const end = new Date(start.getTime() + data.durationMinutes * 60_000);
    const { error } = await context.supabase.from("availability_slots").insert({
      vacancy_id: data.vacancyId, org_id: vac.org_id, stage: data.stage,
      start_at: start.toISOString(), end_at: end.toISOString(),
      source: "manual", status: "open",
    });
    if (error) throw error;

    // Ensure a scheduling config row exists and is enabled so invites can be sent
    // when the recruiter is only using manual slots (no weekly rules).
    const { data: existingCfg } = await context.supabase.from("vacancy_scheduling")
      .select("enabled").eq("vacancy_id", data.vacancyId).eq("stage", data.stage).maybeSingle();
    if (!existingCfg) {
      await context.supabase.from("vacancy_scheduling").insert({
        vacancy_id: data.vacancyId,
        stage: data.stage,
        org_id: vac.org_id,
        recruiter_id: (vac as any).created_by ?? context.userId,
        duration_minutes: data.durationMinutes,
        enabled: true,
      } as any);
    } else if (!existingCfg.enabled) {
      await context.supabase.from("vacancy_scheduling")
        .update({ enabled: true })
        .eq("vacancy_id", data.vacancyId).eq("stage", data.stage);
    }
    return { ok: true };
  });

/** Grupo de entrevista presencial: día/horario, cupo y ubicación. */
export const addGroupSlot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    vacancyId: z.string().uuid(),
    stage: stageEnum.default("interview_1"),
    startISO: z.string(),
    durationMinutes: z.number().int().min(15).max(480),
    capacity: z.number().int().min(1).max(200),
    location: z.string().trim().max(300).optional().nullable(),
    locationUrl: z.string().trim().url().max(1000).optional().nullable().or(z.literal("").transform(() => null)),
    branchId: z.string().uuid().optional().nullable(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: vac } = await context.supabase.from("vacancies")
      .select("org_id, created_by").eq("id", data.vacancyId).maybeSingle();
    if (!vac) throw new Error("Vacante no encontrada");
    const start = new Date(data.startISO);
    if (!(start.getTime() > Date.now())) throw new Error("Elegí una fecha y hora futura.");
    const end = new Date(start.getTime() + data.durationMinutes * 60_000);
    const { data: existingCfg } = await context.supabase.from("vacancy_scheduling")
      .select("enabled, mode, format, multi_branch").eq("vacancy_id", data.vacancyId).eq("stage", data.stage).maybeSingle();
    const { data: org } = await context.supabase.from("organizations")
      .select("custom_features").eq("id", vac.org_id).maybeSingle();
    const setup = interviewSetup(existingCfg, (org as any)?.custom_features?.in_person_interviews === true);
    const location = data.location?.trim() || null;
    if (setup.mode === "in_person" && !location) throw new Error("Completá la ubicación.");
    if (setup.multiBranch && !data.branchId) throw new Error("Elegí la sucursal.");
    const { error } = await context.supabase.from("availability_slots").insert({
      vacancy_id: data.vacancyId, org_id: vac.org_id, stage: data.stage,
      start_at: start.toISOString(), end_at: end.toISOString(),
      source: "manual", status: "open",
      capacity: setup.format === "individual" ? 1 : data.capacity,
      location: setup.mode === "in_person" ? location : null,
      location_url: setup.mode === "in_person" ? data.locationUrl ?? null : null,
      branch_id: setup.multiBranch ? data.branchId ?? null : null,
    });
    if (error) {
      if ((error as any).code === "23505") throw new Error("Ya hay un horario cargado en ese día y horario.");
      throw error;
    }
    if (!existingCfg) {
      await context.supabase.from("vacancy_scheduling").insert({
        vacancy_id: data.vacancyId, stage: data.stage, org_id: vac.org_id,
        recruiter_id: (vac as any).created_by ?? context.userId,
        duration_minutes: Math.min(data.durationMinutes, 240), enabled: true,
      } as any);
    } else if (!existingCfg.enabled) {
      await context.supabase.from("vacancy_scheduling").update({ enabled: true })
        .eq("vacancy_id", data.vacancyId).eq("stage", data.stage);
    }
    return { ok: true };
  });

export const deleteGroupSlot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ slotId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: slot } = await context.supabase.from("availability_slots")
      .select("booked_count").eq("id", data.slotId).maybeSingle();
    if ((slot as any)?.booked_count > 0) throw new Error("Este grupo ya tiene postulantes anotados; no se puede eliminar. Podés cerrarlo para que no se sumen más.");
    const { error } = await context.supabase.from("availability_slots").delete().eq("id", data.slotId);
    if (error) throw error;
    return { ok: true };
  });

export const updateGroupSlot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    slotId: z.string().uuid(),
    startISO: z.string().datetime().optional(),
    durationMinutes: z.number().int().min(15).max(480).optional(),
    capacity: z.number().int().min(1).max(200),
    location: z.string().trim().max(500),
    locationUrl: z.string().trim().url().max(1000).nullable(),
    branchId: z.string().uuid().nullable().optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: slot, error: readErr } = await context.supabase.from("availability_slots")
      .select("booked_count, status, start_at, end_at, branch_id").eq("id", data.slotId).maybeSingle();
    if (readErr) throw readErr;
    if (!slot) throw new Error("Grupo no encontrado");
    const s = slot as any;
    if (data.capacity < s.booked_count) throw new Error(`El cupo no puede ser menor a los ${s.booked_count} inscriptos.`);
    const patch: Record<string, unknown> = {
      capacity: data.capacity, location: data.location || null, location_url: data.locationUrl,
    };
    if (data.branchId !== undefined) {
      if (s.booked_count > 0 && data.branchId !== s.branch_id) throw new Error("Este grupo ya tiene inscriptos; no se puede cambiar la sucursal.");
      patch.branch_id = data.branchId;
    }
    // Raising capacity on a full group leaves status 'booked', which blocks new
    // bookings (the booking RPC requires status = 'open'). Reopen it so the
    // extra spots can actually be booked.
    if (s.status === "booked" && data.capacity > s.booked_count) {
      patch.status = "open";
    }
    if (data.startISO && data.durationMinutes) {
      const start = new Date(data.startISO);
      const changed = start.getTime() !== new Date(s.start_at).getTime()
        || data.durationMinutes !== Math.round((new Date(s.end_at).getTime() - new Date(s.start_at).getTime()) / 60000);
      if (changed) {
        if (s.booked_count > 0) throw new Error("Este grupo ya tiene inscriptos; no se puede cambiar el día u horario.");
        patch.start_at = start.toISOString();
        patch.end_at = new Date(start.getTime() + data.durationMinutes * 60000).toISOString();
      }
    }
    const { error } = await context.supabase.from("availability_slots").update(patch as any).eq("id", data.slotId);
    if (error) {
      if ((error as any).code === "23505") throw new Error("Ya hay un horario cargado en ese día y horario.");
      throw error;
    }
    return { ok: true };
  });

// ---------- Trigger interview invite ----------

export async function inviteForInterview(
  supabase: any,
  userId: string,
  applicationId: string,
  stage: "interview_1" | "interview_2" | "interview_3",
) {
  const { data: app } = await supabase.from("applications")
    .select("id, first_name, last_name, email, vacancy_id, branch_id")
    .eq("id", applicationId).maybeSingle();
  if (!app) throw new Error("Postulante no encontrado");
  const { data: vac } = await supabase.from("vacancies")
    .select("id, title, org_id").eq("id", app.vacancy_id).maybeSingle();
  if (!vac) throw new Error("Vacante no encontrada");
  const { data: org } = await supabase.from("organizations")
    .select("name, consultancy_name, contact_email, brand_color, logo_url, signature_html, timezone, custom_features")
    .eq("id", vac.org_id).maybeSingle();
  if (!org) throw new Error("Organización no encontrada");
  const { data: cfg } = await supabase.from("vacancy_scheduling")
    .select("recruiter_id, enabled, interviewer_email, extra_invitees, mode, format, multi_branch")
    .eq("vacancy_id", vac.id).eq("stage", stage).maybeSingle();
  if (!cfg || !cfg.enabled) throw new Error(`Configurá la agenda de ${STAGE_LABELS[stage]} para esta vacante antes de invitar.`);
  // Multisucursal: sin sucursal asignada no se envía la invitación.
  if (missingBranch(interviewSetup(cfg, org.custom_features?.in_person_interviews === true), app.branch_id)) {
    throw new Error(MISSING_BRANCH_MESSAGE);
  }
  const recruiterId = cfg.recruiter_id ?? userId;
  const { data: recruiter } = await supabase.from("profiles")
    .select("id, google_refresh_token, google_email, google_connected_at, microsoft_refresh_token, microsoft_email, microsoft_connected_at, display_name")
    .eq("id", recruiterId).maybeSingle();
  const { pickProvider, providerAccessToken, sendUserMail } = await import("@/lib/mail-provider.server");
  const provider = recruiter ? pickProvider(recruiter) : null;
  if (!recruiter || !provider) {
    throw new Error("El reclutador debe conectar Google o Microsoft en Integraciones antes de invitar.");
  }

  // booking_token is a public access credential: only the service role can read it.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: existing } = await supabase.from("interview_bookings")
    .select("id, status, scheduled_at").eq("application_id", app.id).eq("stage", stage).maybeSingle();
  let booking = existing;
  if (!booking) {
    const { data: created, error } = await supabase.from("interview_bookings").insert({
      application_id: app.id,
      vacancy_id: vac.id,
      org_id: vac.org_id,
      stage,
      recruiter_id: recruiterId,
    }).select("id, status").single();
    if (error) throw error;
    booking = created;
  } else if (booking.status === "scheduled") {
    const scheduledAt = booking.scheduled_at ? new Date(booking.scheduled_at).getTime() : 0;
    if (!scheduledAt || scheduledAt <= Date.now()) {
      const { data: reopened, error } = await supabase.from("interview_bookings").update({
        status: "pending",
        slot_id: null,
        scheduled_at: null,
        meet_link: null,
        google_event_id: null,
      }).eq("id", booking.id).select("id, status, scheduled_at").single();
      if (error) throw error;
      booking = reopened;
    } else {
      throw new Error("Esta entrevista ya está agendada. Si querés reenviar o cambiar el horario, liberá la reserva anterior desde Agenda.");
    }
  }

  const { data: tokenRow } = await supabaseAdmin.from("interview_bookings")
    .select("booking_token").eq("id", booking.id).maybeSingle();
  const bookingToken = (tokenRow as { booking_token: string } | null)?.booking_token;
  if (!bookingToken) throw new Error("No se pudo generar el link de reserva.");

  const origin = process.env.PUBLIC_APP_URL || "https://fluxtalent.lovable.app";
  const scheduleUrl = `${origin}/schedule/${bookingToken}`;

  const { interviewInviteHtml } = await import("@/lib/email-templates");
  let access_token: string;
  try {
    access_token = await providerAccessToken(recruiter, provider);
  } catch (e: any) {
    console.error("[inviteForInterview] provider token failed", { provider, message: e?.message ?? String(e) });
    throw new Error(`No se pudo autorizar ${provider === "microsoft" ? "Microsoft" : "Google"}. Reconectá la integración e intentá nuevamente.`);
  }
  const logoUrl = await signedLogoUrl(supabase, org.logo_url);
  const brand = {
    consultancyName: org.consultancy_name || org.name,
    contactEmail: org.contact_email,
    brandColor: org.brand_color || "#0F766E",
    logoUrl,
    signatureHtml: org.signature_html,
  };
  const stageLabel = STAGE_LABELS[stage];
  const html = interviewInviteHtml({
    ...brand,
    firstName: app.first_name || "",
    vacancyTitle: vac.title,
    scheduleUrl,
    stageLabel,
  });
  try {
    await sendUserMail({
      profile: recruiter,
      provider,
      accessToken: access_token,
      fromName: brand.consultancyName,
      to: app.email,
      subject: `Coordinemos tu ${stageLabel} — ${vac.title}`,
      html,
      replyTo: brand.contactEmail || undefined,
    });
  } catch (e: any) {
    const message = e?.message ?? String(e);
    console.error("[inviteForInterview] mail send failed", { provider, applicationId: app.id, message });
    if (/insufficient.*scope|invalid_scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT|Mail\.Send|Calendars\.ReadWrite|OnlineMeetings\.ReadWrite/i.test(message)) {
      throw new Error(`Reconectá ${provider === "microsoft" ? "Microsoft" : "Google"} desde Integraciones para autorizar envío de mails y calendario.`);
    }
    throw new Error(`No se pudo enviar la invitación por ${provider === "microsoft" ? "Outlook" : "Gmail"}: ${message}`);
  }


  await supabase.from("application_events").insert({
    application_id: app.id,
    actor_id: userId,
    type: "interview_invite_sent",
    payload: { stage, booking_id: booking.id },
  });

  return { ok: true, bookingToken };
}

export const sendInterviewInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    applicationId: z.string().uuid(),
    stage: z.enum(["interview_1", "interview_2", "interview_3"]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    return await inviteForInterview(context.supabase, context.userId, data.applicationId, data.stage);
  });

// ---------- Send stage email (rejection / offer) ----------

function renderTemplate(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? "");
}

export async function sendStageEmail(
  supabase: any,
  userId: string,
  applicationId: string,
  kind: "rejection" | "offer",
) {
  const { data: app } = await supabase.from("applications")
    .select("id, first_name, last_name, email, vacancy_id")
    .eq("id", applicationId).maybeSingle();
  if (!app?.email) throw new Error("Postulante sin email");
  const { data: vac } = await supabase.from("vacancies")
    .select("id, title, org_id").eq("id", app.vacancy_id).maybeSingle();
  if (!vac) throw new Error("Vacante no encontrada");
  const { data: org } = await supabase.from("organizations")
    .select("name, consultancy_name, contact_email, brand_color, logo_url, signature_html")
    .eq("id", vac.org_id).maybeSingle();
  if (!org) throw new Error("Organización no encontrada");

  const { data: tpl } = await supabase.from("email_templates")
    .select("subject, body").eq("org_id", vac.org_id).eq("key", kind).maybeSingle();
  if (!tpl) throw new Error("Template de email no encontrado. Configurá los templates en Configuración.");

  const { data: sender } = await supabase.from("profiles")
    .select("id, google_refresh_token, google_email, google_connected_at, microsoft_refresh_token, microsoft_email, microsoft_connected_at, display_name")
    .eq("id", userId).maybeSingle();
  const { pickProvider, providerAccessToken, sendUserMail } = await import("@/lib/mail-provider.server");
  const provider = sender ? pickProvider(sender) : null;
  if (!sender || !provider) {
    throw new Error("Conectá Gmail u Outlook en Integraciones para enviar mails automáticos.");
  }

  const logoUrl = await signedLogoUrl(supabase, org.logo_url);
  const vars = {
    first_name: app.first_name || "",
    last_name: app.last_name || "",
    vacancy_title: vac.title,
    signature: stripHtml(org.signature_html || sender.display_name || org.consultancy_name || org.name || ""),
  };
  const subject = renderTemplate(tpl.subject, vars);
  const bodyText = renderTemplate(tpl.body, vars);
  const { brandShellHtml } = await import("@/lib/email-templates");
  const html = brandShellHtml({
    consultancyName: org.consultancy_name || org.name,
    contactEmail: org.contact_email,
    brandColor: org.brand_color || "#0F766E",
    logoUrl,
    signatureHtml: org.signature_html,
  }, `<div style="font-size:15px;line-height:1.7;color:#111">${escapeHtmlMultiline(bodyText)}</div>`);

  const access_token = await providerAccessToken(sender, provider);
  await sendUserMail({
    profile: sender,
    provider,
    accessToken: access_token,
    fromName: org.consultancy_name || org.name,
    to: app.email,
    subject,
    html,
    replyTo: org.contact_email || undefined,
  });


  await supabase.from("application_events").insert({
    application_id: app.id,
    actor_id: userId,
    type: kind === "rejection" ? "rejection_email_sent" : "offer_email_sent",
    payload: { subject, to: app.email },
  });
  return { ok: true };
}

/** Mail para el nuevo ingresante con los datos del entrenamiento y un PDF opcional. */
export async function sendTrainingEmailFor(
  supabase: any,
  userId: string,
  input: { applicationId: string; subject: string; body: string; attachmentPath?: string | null; attachmentName?: string | null },
) {
  const { data: app } = await supabase.from("applications")
    .select("id, first_name, email, stage, org_id").eq("id", input.applicationId).maybeSingle();
  if (!app?.email) throw new Error("Postulante sin email");
  if (app.stage !== "hired") throw new Error('El postulante tiene que estar en "Contratado".');
  const { data: org } = await supabase.from("organizations")
    .select("name, consultancy_name, contact_email, brand_color, logo_url, signature_html")
    .eq("id", app.org_id).maybeSingle();
  if (!org) throw new Error("Organización no encontrada");

  let downloadUrl: string | null = null;
  if (input.attachmentPath) {
    // El archivo tiene que ser de este postulante y de esta cuenta.
    if (!input.attachmentPath.startsWith(`${app.org_id}/${app.id}/`) || !/\.pdf$/i.test(input.attachmentPath)) {
      throw new Error("El archivo adjunto no es válido.");
    }
    const { data: signed, error } = await supabase.storage.from("training-docs")
      .createSignedUrl(input.attachmentPath, 60 * 60 * 24 * 60);
    if (error || !signed?.signedUrl) throw new Error("No se pudo preparar el PDF. Volvé a cargarlo.");
    downloadUrl = signed.signedUrl;
  }

  const { data: sender } = await supabase.from("profiles")
    .select("id, google_refresh_token, google_email, google_connected_at, microsoft_refresh_token, microsoft_email, microsoft_connected_at, display_name")
    .eq("id", userId).maybeSingle();
  const { pickProvider, providerAccessToken, sendUserMail } = await import("@/lib/mail-provider.server");
  const provider = sender ? pickProvider(sender) : null;
  if (!sender || !provider) throw new Error("Conectá Gmail u Outlook en Integraciones para enviar mails.");

  const color = org.brand_color || "#0F766E";
  const { brandShellHtml } = await import("@/lib/email-templates");
  const button = downloadUrl
    ? `<p style="margin:24px 0 8px"><a href="${downloadUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">Descargar ${escapeHtmlMultiline(input.attachmentName || "material de entrenamiento")} (PDF)</a></p><p style="font-size:12px;color:#666">El link está disponible durante 60 días.</p>`
    : "";
  const html = brandShellHtml({
    consultancyName: org.consultancy_name || org.name,
    contactEmail: org.contact_email,
    brandColor: color,
    logoUrl: await signedLogoUrl(supabase, org.logo_url),
    signatureHtml: org.signature_html,
  }, `<div style="font-size:15px;line-height:1.7;color:#111">${escapeHtmlMultiline(input.body)}</div>${button}`);

  await sendUserMail({
    profile: sender, provider,
    accessToken: await providerAccessToken(sender, provider),
    fromName: org.consultancy_name || org.name,
    to: app.email, subject: input.subject, html,
    replyTo: org.contact_email || undefined,
  });
  await supabase.from("application_events").insert({
    application_id: app.id, actor_id: userId, type: "training_email_sent",
    payload: { subject: input.subject, to: app.email, attachment: input.attachmentName ?? null },
  });
  return { ok: true };
}

async function signedLogoUrl(supabase: any, raw: string | null | undefined): Promise<string | null> {
  if (!raw) return null;
  if (raw.startsWith("http")) return raw;
  const { data } = await supabase.storage.from("org-assets").createSignedUrl(raw, 60 * 60 * 24 * 7);
  return data?.signedUrl ?? null;
}

function stripHtml(s: string) { return s.replace(/<[^>]*>/g, "").trim(); }
function escapeHtmlMultiline(s: string) {
  return s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!)).replace(/\n/g, "<br/>");
}



