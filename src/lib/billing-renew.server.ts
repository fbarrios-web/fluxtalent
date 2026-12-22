/**
 * Helpers server-only para activar / renovar la suscripción de una org a partir
 * de un pago de Mercado Pago (checkout inicial o cobro recurrente automático).
 *
 * Reglas:
 * - El período se extiende desde `current_period_end` si todavía está vigente
 *   (así una renovación anticipada no "regala" ni "come" días), y desde hoy si
 *   ya venció.
 * - Cualquier pago aprobado limpia `grace_until` y vuelve la org a `active`,
 *   incluso si estaba en `past_due` o `canceled` (reactivación automática).
 */

type Sb = any;

const MONTH_MS = 30 * 86_400_000;

export function nextPeriodEnd(currentEnd: string | null | undefined, from = Date.now()): string {
  const cur = currentEnd ? new Date(currentEnd).getTime() : 0;
  const base = cur > from ? cur : from;
  return new Date(base + MONTH_MS).toISOString();
}

/**
 * Resuelve el org_id de un evento de Mercado Pago probando, en orden:
 * external_reference ("<orgId>" o "<orgId>:<planId>"), el preapproval guardado
 * en la org, y por último el email del pagador.
 */
export async function resolveOrgId(
  supabaseAdmin: Sb,
  opts: { externalReference?: string | null; preapprovalId?: string | null; payerEmail?: string | null },
): Promise<{ orgId: string | null; planIdRaw?: string }> {
  const ref = String(opts.externalReference ?? "").trim();
  if (ref) {
    const [orgId, planIdRaw] = ref.split(":");
    if (orgId && /^[0-9a-f-]{36}$/i.test(orgId)) {
      const { data } = await supabaseAdmin.from("organizations").select("id").eq("id", orgId).maybeSingle();
      if (data?.id) return { orgId: data.id, planIdRaw };
    }
  }

  if (opts.preapprovalId) {
    const { data } = await supabaseAdmin
      .from("organizations")
      .select("id")
      .eq("mp_preapproval_id", String(opts.preapprovalId))
      .maybeSingle();
    if (data?.id) return { orgId: data.id };
  }

  const email = String(opts.payerEmail ?? "").trim().toLowerCase();
  if (email) {
    try {
      const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const user = (list?.users ?? []).find((u: any) => (u.email ?? "").toLowerCase() === email);
      if (user) {
        const { data: prof } = await supabaseAdmin.from("profiles").select("org_id").eq("id", user.id).maybeSingle();
        if (prof?.org_id) return { orgId: prof.org_id };
      }
    } catch (e) {
      console.error("[resolveOrgId] email lookup failed", e);
    }
  }

  return { orgId: null };
}

/** Registra el pago (idempotente) y deja la org activa con el período extendido. */
export async function applyApprovedPayment(
  supabaseAdmin: Sb,
  args: {
    orgId: string;
    providerPaymentId: string;
    amountArs: number;
    paidAt?: string | null;
    plan?: { id: string; name: string; priceArs: number } | null;
    preapprovalId?: string | null;
    nextPaymentDate?: string | null;
    raw?: any;
    kind?: "checkout" | "renewal";
  },
) {
  // Payment, access and quota cycle commit together; repeated deliveries are no-ops.
  const { data, error } = await supabaseAdmin.rpc("apply_verified_payment", {
    _org_id: args.orgId,
    _provider: "mercadopago",
    _payment_id: args.providerPaymentId,
    _amount: args.amountArs,
    _paid_at: args.paidAt ?? new Date().toISOString(),
    _price: args.plan && args.plan.priceArs > 0 ? args.plan.priceArs : null,
    _preapproval_id: args.preapprovalId ?? null,
    _next_payment_date: args.nextPaymentDate ?? null,
    _raw: args.raw ?? null,
    _currency: "ars",
  });
  if (error) throw error;
  if (!data?.periodEnd) throw new Error("No se pudo confirmar la renovación");
  return data as { periodEnd: string; previousStatus: string | null; duplicate: boolean };
}

/** Cobro rechazado: pasa la org a past_due con ventana de gracia. */
export async function applyFailedPayment(
  supabaseAdmin: Sb,
  args: { orgId: string; paymentId: string; status: string },
) {
  const { graceDeadline } = await import("@/lib/entitlement");
  const graceUntil = graceDeadline();
  await supabaseAdmin
    .from("organizations")
    .update({ subscription_status: "past_due", grace_until: graceUntil })
    .eq("id", args.orgId);
  await supabaseAdmin.from("activity_events").insert({
    org_id: args.orgId,
    event_type: "payment.failed",
    metadata: { provider: "mercadopago", payment_id: args.paymentId, status: args.status, grace_until: graceUntil },
  });
}

/**
 * Sincroniza los pagos aprobados en Mercado Pago para una organización (ruta de
 * retorno, botón "Verificar pago" o reconciliación tras webhook de suscripción).
 */
export async function syncOrgMercadoPagoPayments(
  supabaseAdmin: Sb,
  orgId: string,
  opts: {
    preapprovalId?: string | null;
    mpRequest?: (path: string) => Promise<any>;
  } = {},
): Promise<{ appliedCount: number; periodEnd: string | null }> {
  const { isAlphanumericId, mercadopagoRequest } = await import("@/lib/mercadopago.server");
  const mpFetch = opts.mpRequest ?? ((path: string) => mercadopagoRequest(path));
  const { PLANS, planByPrice } = await import("@/lib/plans");

  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("id, mp_preapproval_id, current_period_end")
    .eq("id", orgId)
    .maybeSingle();
  if (!org?.id) return { appliedCount: 0, periodEnd: null };

  const preapprovalIds = new Set<string>();
  if (isAlphanumericId(org.mp_preapproval_id)) preapprovalIds.add(org.mp_preapproval_id);
  if (isAlphanumericId(opts.preapprovalId)) preapprovalIds.add(opts.preapprovalId!);

  try {
    const search = await mpFetch(`preapproval/search?external_reference=${encodeURIComponent(orgId)}&limit=10`);
    for (const item of search?.results ?? []) {
      if (isAlphanumericId(item?.id)) preapprovalIds.add(String(item.id));
    }
  } catch (e) {
    console.error("[syncOrgMercadoPagoPayments] preapproval search failed", e);
  }

  let appliedCount = 0;
  let latestPeriodEnd: string | null = org.current_period_end ?? null;

  for (const preId of preapprovalIds) {
    try {
      const pa = await mpFetch(`preapproval/${preId}`);
      if (pa?.external_reference && !String(pa.external_reference).startsWith(orgId) && org.mp_preapproval_id !== preId) {
        continue;
      }
      const apRes = await mpFetch(`authorized_payments/search?preapproval_id=${encodeURIComponent(preId)}`);
      const items = [...(apRes?.results ?? [])].reverse();
      for (const ap of items) {
        const status = ap?.status ?? ap?.payment?.status;
        const approved = status === "approved" || ap?.payment?.status === "approved" || ap?.payment?.status_detail === "accredited";
        if (!approved) continue;
        const amount = Number(ap?.transaction_amount ?? pa?.auto_recurring?.transaction_amount ?? 0);
        if (amount <= 0) continue;
        const refParts = String(pa?.external_reference ?? "").split(":");
        const plan = (refParts[1] ? PLANS.find((p) => p.id === refParts[1]) : undefined) ?? planByPrice(amount);
        const res = await applyApprovedPayment(supabaseAdmin, {
          orgId,
          providerPaymentId: String(ap?.payment?.id ?? ap?.id),
          amountArs: amount,
          paidAt: ap?.date_created ?? null,
          plan,
          preapprovalId: preId,
          nextPaymentDate: pa?.next_payment_date ?? null,
          raw: { ...ap, resolved_plan: plan.id },
          kind: "renewal",
        });
        latestPeriodEnd = res.periodEnd;
        if (!res.duplicate) appliedCount += 1;
      }
    } catch (e) {
      console.error("[syncOrgMercadoPagoPayments] preapproval sync failed", preId, e);
    }
  }

  try {
    const payRes = await mpFetch(
      `v1/payments/search?external_reference=${encodeURIComponent(orgId)}&sort=date_created&criteria=desc&limit=10`,
    );
    for (const p of payRes?.results ?? []) {
      if (p?.status !== "approved") continue;
      const amount = Number(p?.transaction_amount ?? 0);
      if (amount <= 0) continue;
      const preId = p?.metadata?.preapproval_id ?? p?.point_of_interaction?.transaction_data?.subscription_id ?? null;
      const refParts = String(p?.external_reference ?? "").split(":");
      const plan = (refParts[1] ? PLANS.find((x) => x.id === refParts[1]) : undefined) ?? planByPrice(amount);
      const res = await applyApprovedPayment(supabaseAdmin, {
        orgId,
        providerPaymentId: String(p.id),
        amountArs: amount,
        paidAt: p.date_approved ?? p.date_created ?? null,
        plan,
        preapprovalId: preId,
        raw: { ...p, resolved_plan: plan.id },
        kind: preId ? "renewal" : "checkout",
      });
      latestPeriodEnd = res.periodEnd;
      if (!res.duplicate) appliedCount += 1;
    }
  } catch (e) {
    console.error("[syncOrgMercadoPagoPayments] payments search failed", e);
  }

  return { appliedCount, periodEnd: latestPeriodEnd };
}

/**
 * Red de seguridad independiente del webhook: revisa en Mercado Pago las
 * organizaciones cuyo período está por vencer o venció hace poco y aplica los
 * cobros aprobados. Lo llama el worker periódico; cada organización se revisa
 * como máximo cada 20 minutos (reclamo atómico en la base).
 */
export async function reconcileDueMercadoPagoRenewals(
  supabaseAdmin: Sb,
  opts: { limit?: number; mpRequest?: (path: string) => Promise<any> } = {},
): Promise<{ checked: number; applied: number }> {
  const { data, error } = await supabaseAdmin.rpc("claim_mp_renewal_checks", { _limit: opts.limit ?? 2 });
  if (error) throw error;
  let applied = 0;
  const rows: Array<{ org_id: string }> = data ?? [];
  for (const row of rows) {
    try {
      const res = await syncOrgMercadoPagoPayments(
        supabaseAdmin,
        row.org_id,
        opts.mpRequest ? { mpRequest: opts.mpRequest } : {},
      );
      applied += res.appliedCount;
      if (res.appliedCount > 0) console.log("[reconcileDueMercadoPagoRenewals] renewal applied", row.org_id);
    } catch (e) {
      console.error("[reconcileDueMercadoPagoRenewals]", row.org_id, e);
    }
  }
  return { checked: rows.length, applied };
}
