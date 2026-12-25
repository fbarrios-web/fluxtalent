// Server-only helper to send stage emails (rejection/offer) without a logged-in user,
// e.g. from the public apply endpoint or the background CV analysis worker.
import { sendStageEmail } from "@/lib/scheduling.functions";

/**
 * Pick a user in the org that has Gmail/Outlook connected, preferring the
 * vacancy creator, then any assignee, then any org profile.
 */
async function resolveSenderId(
  supabaseAdmin: any,
  orgId: string,
  preferredUserId?: string | null,
): Promise<string | null> {
  const { data: profiles } = await supabaseAdmin
    .from("profiles")
    .select("id, google_refresh_token, google_email, microsoft_refresh_token, microsoft_email, google_connected_at, microsoft_connected_at")
    .eq("org_id", orgId);
  const usable = (profiles ?? []).filter(
    (p: any) =>
      (p.google_refresh_token && p.google_email) ||
      (p.microsoft_refresh_token && p.microsoft_email),
  );
  if (!usable.length) return null;
  if (preferredUserId) {
    const match = usable.find((p: any) => p.id === preferredUserId);
    if (match) return match.id;
  }
  return usable[0].id;
}

/** Best-effort rejection email for auto-discarded applications. Never throws. */
export async function sendAutoRejectionEmail(
  supabaseAdmin: any,
  applicationId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data: app } = await supabaseAdmin
      .from("applications")
      .select("id, org_id, vacancy_id")
      .eq("id", applicationId)
      .maybeSingle();
    if (!app) return { ok: false, error: "application not found" };

    const { data: vac } = await supabaseAdmin
      .from("vacancies")
      .select("created_by")
      .eq("id", app.vacancy_id)
      .maybeSingle();

    const senderId = await resolveSenderId(supabaseAdmin, app.org_id, vac?.created_by);
    if (!senderId) {
      return { ok: false, error: "no connected mailbox" };
    }
    await sendStageEmail(supabaseAdmin, senderId, applicationId, "rejection");
    return { ok: true };
  } catch (e: any) {
    console.error("[sendAutoRejectionEmail]", e?.message ?? e);
    return { ok: false, error: e?.message ?? "unknown" };
  }
}

export type RejectionDispatch = { status: "sent" | "scheduled" | "disabled" | "failed"; dueAt?: string; error?: string };

/**
 * Punto único para el mail de "No avanza".
 * - Vacante con la casilla "No enviar mail de No avanza" tildada → no se envía.
 * - Freddo → 72 hs después, días hábiles 10-17, sin feriados nacionales.
 * - Resto de las cuentas → se envía en el momento.
 * Nunca lanza error.
 */
export async function dispatchRejectionEmail(
  supabase: any,
  senderUserId: string | null,
  applicationId: string,
): Promise<RejectionDispatch> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: app } = await supabaseAdmin
      .from("applications").select("id, org_id, vacancy_id").eq("id", applicationId).maybeSingle();
    if (!app) return { status: "failed", error: "Postulación no encontrada" };
    const [{ data: vac }, { data: org }] = await Promise.all([
      supabaseAdmin.from("vacancies").select("created_by, rejection_email_disabled").eq("id", app.vacancy_id).maybeSingle(),
      supabaseAdmin.from("organizations").select("name, custom_features").eq("id", app.org_id).maybeSingle(),
    ]);
    if ((vac as any)?.rejection_email_disabled) return { status: "disabled" };
    const { isFreddoOrg, rejectionDueAt, REJECTION_DELAY_HOURS } = await import("@/lib/freddo-rules");
    if (isFreddoOrg(org as any)) {
      const now = new Date();
      const base = new Date(now.getTime() + REJECTION_DELAY_HOURS * 3600_000 - 3 * 3600_000);
      const year = base.getUTCFullYear();
      const { loadArgentinaHolidays } = await import("./argentina-holidays.server");
      const holidays = new Set(await loadArgentinaHolidays(year, true));
      // Only load the next calendar when the due date can cross New Year.
      if (base.getUTCMonth() === 11 && base.getUTCDate() >= 25) {
        for (const date of await loadArgentinaHolidays(year + 1, true)) holidays.add(date);
      }
      const due = rejectionDueAt(now, holidays).toISOString();
      await supabaseAdmin.from("applications")
        .update({ rejection_email_due_at: due, rejection_email_sender_id: senderUserId })
        .eq("id", app.id);
      await supabaseAdmin.from("application_events").insert({
        application_id: app.id, actor_id: senderUserId, type: "rejection_email_scheduled", payload: { due_at: due },
      });
      return { status: "scheduled", dueAt: due };
    }
    if (senderUserId) {
      await sendStageEmail(supabase, senderUserId, app.id, "rejection");
      return { status: "sent" };
    }
    const r = await sendAutoRejectionEmail(supabaseAdmin, app.id);
    return r.ok ? { status: "sent" } : { status: "failed", ...(r.error ? { error: r.error } : {}) };
  } catch (e: any) {
    console.error("[dispatchRejectionEmail]", e?.message ?? e);
    return { status: "failed", error: e?.message ?? "No se pudo enviar el email" };
  }
}

/** Envía los mails de "No avanza" programados que ya vencieron (solo en horario hábil). */
export async function sendDueRejectionEmails(supabaseAdmin: any, limit = 10): Promise<number> {
  const { isInRejectionWindow } = await import("@/lib/freddo-rules");
  const now = new Date();
  // Cheap weekday/hour check before requesting the official annual calendar.
  if (!isInRejectionWindow(now)) return 0;
  const { loadArgentinaHolidays } = await import("./argentina-holidays.server");
  const holidays = await loadArgentinaHolidays(new Date(now.getTime() - 3 * 3600_000).getUTCFullYear());
  // Also protects emails scheduled before the holiday rule was added.
  if (!isInRejectionWindow(now, holidays)) return 0;
  const nowIso = new Date().toISOString();
  const { data: due } = await supabaseAdmin
    .from("applications")
    .select("id, org_id, vacancy_id, stage, rejection_email_due_at, rejection_email_sender_id")
    .not("rejection_email_due_at", "is", null)
    .lte("rejection_email_due_at", nowIso)
    .order("rejection_email_due_at")
    .limit(limit);
  let sent = 0;
  for (const row of due ?? []) {
    if (!isInRejectionWindow(new Date(), holidays)) break;
    // Reclamar atómicamente: solo una corrida envía cada mail.
    const { data: claimed } = await supabaseAdmin.from("applications")
      .update({ rejection_email_due_at: null })
      .eq("id", row.id).eq("rejection_email_due_at", row.rejection_email_due_at).select("id");
    if (!claimed?.length) continue;
    if (row.stage !== "rejected") continue;
    const { data: vac } = await supabaseAdmin.from("vacancies")
      .select("created_by, rejection_email_disabled").eq("id", row.vacancy_id).maybeSingle();
    if (vac?.rejection_email_disabled) continue;
    try {
      const senderId = await resolveSenderId(supabaseAdmin, row.org_id, row.rejection_email_sender_id ?? vac?.created_by);
      if (!senderId) throw new Error("no connected mailbox");
      await sendStageEmail(supabaseAdmin, senderId, row.id, "rejection");
      sent++;
    } catch (e: any) {
      console.error("[sendDueRejectionEmails]", row.id, e?.message ?? e);
      await supabaseAdmin.from("application_events").insert({
        application_id: row.id, type: "rejection_email_failed", payload: { error: String(e?.message ?? e).slice(0, 300) },
      });
    }
  }
  return sent;
}
