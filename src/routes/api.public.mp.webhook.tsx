import { createFileRoute } from "@tanstack/react-router";

/**
 * Mercado Pago webhook (preapproval + payment notifications).
 * Acepta tanto ?type=payment&data.id=... como ?topic=payment&id=... (y JSON body).
 * La notificación solo dispara la verificación: siempre consultamos el estado
 * real del pago o suscripción directamente en Mercado Pago antes de aplicar cambios.
 */
export const Route = createFileRoute("/api/public/mp/webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          isMercadoPagoConfigured,
          mercadopagoRequest,
          MercadoPagoApiError,
          isNumericId,
          isAlphanumericId,
        } = await import("@/lib/mercadopago.server");
        if (!isMercadoPagoConfigured()) return new Response("MP not configured", { status: 503 });

        const url = new URL(request.url);
        let type = url.searchParams.get("type") || url.searchParams.get("topic");
        const id = url.searchParams.get("data.id") || url.searchParams.get("id");
        const bodyText = await request.text();
        let body: any = {};
        try { body = bodyText ? JSON.parse(bodyText) : {}; } catch {}
        type = type ?? body?.type ?? body?.topic;
        const dataId = String(id ?? body?.data?.id ?? body?.id ?? "").trim();

        if (!type || !dataId) return new Response("ok"); // ack noisy pings

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { resolveOrgId, applyApprovedPayment, applyFailedPayment, syncOrgMercadoPagoPayments } =
          await import("@/lib/billing-renew.server");

        async function fetchMP(path: string) {
          return mercadopagoRequest(path);
        }

        async function notifyConfirmation(orgId: string, plan: any, amount: number, periodEnd: string, paymentId: string) {
          try {
            const { data: owner } = await supabaseAdmin
              .from("profiles").select("id, full_name").eq("org_id", orgId).order("created_at", { ascending: true }).limit(1).maybeSingle();
            if (!owner?.id) return;
            const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(owner.id);
            const recipientEmail = authUser?.user?.email;
            if (!recipientEmail) return;
            const { dispatchTransactionalEmail } = await import("@/lib/email/dispatch.server");
            await dispatchTransactionalEmail({
              templateName: "subscription-confirmed",
              recipientEmail,
              templateData: { fullName: owner.full_name ?? undefined, planName: plan?.name, amountArs: amount, periodEnd },
              idempotencyKey: `sub-confirmed-${paymentId}`,
            });
          } catch (e) { console.error("[mp.webhook] email confirm failed", e); }
        }

        const { PLANS, planByPrice } = await import("@/lib/plans");

        try {
          if (type === "payment") {
            if (!isNumericId(dataId)) return new Response("ok");
            let p: any;
            try {
              p = await fetchMP(`/v1/payments/${dataId}`);
            } catch (e) {
              if (e instanceof MercadoPagoApiError && e.status === 404) return new Response("ok");
              throw e;
            }
            if (!p) return new Response("ok");

            const preapprovalId =
              p.metadata?.preapproval_id ?? p.metadata?.preapprovalId ?? p.point_of_interaction?.transaction_data?.subscription_id ?? null;
            const { orgId, planIdRaw } = await resolveOrgId(supabaseAdmin, {
              externalReference: p.external_reference,
              preapprovalId,
              payerEmail: p.payer?.email,
            });
            if (!orgId) {
              console.error("[mp.webhook] no org for payment", dataId, p.external_reference);
              return new Response("ok");
            }

            const txAmount = Number(p.transaction_amount ?? 0);
            const planFromId = planIdRaw ? PLANS.find(x => x.id === planIdRaw) : undefined;
            const plan = planFromId ?? planByPrice(txAmount);

            if (p.status === "approved" && txAmount > 0) {
              let nextPaymentDate: string | null = null;
              if (isAlphanumericId(preapprovalId)) {
                try {
                  const pa: any = await fetchMP(`/preapproval/${preapprovalId}`);
                  nextPaymentDate = pa?.next_payment_date ?? null;
                } catch (e) { console.error("[mp.webhook] preapproval lookup for payment failed", e); }
              }
              const { periodEnd, duplicate } = await applyApprovedPayment(supabaseAdmin, {
                orgId,
                providerPaymentId: String(p.id),
                amountArs: txAmount,
                paidAt: p.date_approved ?? null,
                plan,
                preapprovalId,
                nextPaymentDate,
                raw: { ...p, resolved_plan: plan.id },
                kind: preapprovalId ? "renewal" : "checkout",
              });
              if (!duplicate) {
                try {
                  const { cancelPaddleSubscription } = await import("@/lib/billing-provider.server");
                  await cancelPaddleSubscription(supabaseAdmin, orgId);
                } catch (e) { console.error("[mp.webhook] paddle auto-cancel failed", e); }
                await notifyConfirmation(orgId, plan, txAmount, periodEnd, String(p.id));
              }
            } else if (["rejected", "cancelled", "refunded", "charged_back"].includes(p.status)) {
              await supabaseAdmin.from("payments").upsert({
                org_id: orgId,
                provider: "mercadopago",
                provider_payment_id: String(p.id),
                amount_ars: txAmount,
                status: p.status,
                paid_at: null,
                raw: p,
              }, { onConflict: "provider,provider_payment_id" });
              await applyFailedPayment(supabaseAdmin, { orgId, paymentId: String(p.id), status: p.status });
            }
          } else if (type === "subscription_authorized_payment" || type === "authorized_payment") {
            if (!isNumericId(dataId)) return new Response("ok");
            const ap: any = await fetchMP(`/authorized_payments/${dataId}`);
            if (!ap) return new Response("ok");
            const preapprovalId = ap.preapproval_id ?? null;
            const pa: any = isAlphanumericId(preapprovalId) ? await fetchMP(`/preapproval/${preapprovalId}`) : null;
            const { orgId, planIdRaw } = await resolveOrgId(supabaseAdmin, {
              externalReference: ap.external_reference ?? pa?.external_reference,
              preapprovalId,
              payerEmail: pa?.payer_email,
            });
            if (!orgId) {
              console.error("[mp.webhook] no org for authorized_payment", dataId, preapprovalId);
              return new Response("ok");
            }

            const amount = Number(ap.transaction_amount ?? pa?.auto_recurring?.transaction_amount ?? 0);
            const plan = (planIdRaw ? PLANS.find(x => x.id === planIdRaw) : undefined) ?? planByPrice(amount);
            const status = ap.status ?? ap.payment?.status;
            const approved = status === "approved" || ap.payment?.status === "approved" || ap.payment?.status_detail === "accredited";

            if (approved && amount > 0) {
              const { periodEnd, duplicate } = await applyApprovedPayment(supabaseAdmin, {
                orgId,
                providerPaymentId: String(ap.payment?.id ?? ap.id),
                amountArs: amount,
                paidAt: ap.date_created ?? null,
                plan,
                preapprovalId,
                nextPaymentDate: pa?.next_payment_date ?? null,
                raw: { ...ap, resolved_plan: plan.id },
                kind: "renewal",
              });
              if (!duplicate) {
                await notifyConfirmation(orgId, plan, amount, periodEnd, String(ap.payment?.id ?? ap.id));
              }
            } else if (["rejected", "cancelled", "recycling"].includes(String(status))) {
              await applyFailedPayment(supabaseAdmin, {
                orgId,
                paymentId: String(ap.payment?.id ?? ap.id),
                status: String(status),
              });
            }
          } else if (type === "preapproval" || type === "subscription_preapproval") {
            if (!isAlphanumericId(dataId)) return new Response("ok");
            const pa: any = await fetchMP(`/preapproval/${dataId}`);
            if (!pa) return new Response("ok");
            const { orgId, planIdRaw } = await resolveOrgId(supabaseAdmin, {
              externalReference: pa.external_reference,
              preapprovalId: pa.id,
              payerEmail: pa.payer_email,
            });
            if (!orgId) {
              console.error("[mp.webhook] no org for preapproval", dataId, pa.external_reference);
              return new Response("ok");
            }
            const paAmount = Number(pa.auto_recurring?.transaction_amount ?? 0);
            const plan = (planIdRaw ? PLANS.find(x => x.id === planIdRaw) : undefined)
              ?? (paAmount > 0 ? planByPrice(paAmount) : undefined);
            if (pa.status === "authorized") {
              const { nextPeriodEnd } = await import("@/lib/billing-renew.server");
              const { data: cur } = await supabaseAdmin
                .from("organizations").select("current_period_end").eq("id", orgId).maybeSingle();
              const patch: Record<string, any> = {
                subscription_status: "active",
                mp_preapproval_id: pa.id,
                plan_currency: "ars",
                grace_until: null,
                current_period_end: pa.next_payment_date ?? nextPeriodEnd(cur?.current_period_end),
              };
              if (plan && plan.priceArs > 0) patch.plan_price_ars = plan.priceArs;
              await supabaseAdmin.from("organizations").update(patch as any).eq("id", orgId);
              await syncOrgMercadoPagoPayments(supabaseAdmin, orgId, { preapprovalId: pa.id });
              await supabaseAdmin.from("activity_events").insert({
                org_id: orgId,
                event_type: "mp.preapproval_authorized",
                metadata: { preapproval_id: pa.id, plan_id: plan?.id, plan_name: plan?.name },
              });
            } else if (pa.status === "cancelled" || pa.status === "paused") {
              await supabaseAdmin
                .from("organizations")
                .update({ subscription_status: "canceled", mp_preapproval_id: pa.status === "cancelled" ? null : pa.id })
                .eq("id", orgId);
              await supabaseAdmin.from("activity_events").insert({
                org_id: orgId,
                event_type: "mp.preapproval_canceled",
                metadata: { preapproval_id: pa.id, status: pa.status },
              });
            }
          }
        } catch (e) {
          console.error("[mp.webhook] processing failed", type, dataId, e);
          return new Response("Internal error", { status: 500 });
        }

        return Response.json({ ok: true });
      },
      GET: async () => new Response("ok"),
    },
  },
});
