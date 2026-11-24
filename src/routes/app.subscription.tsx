import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMySubscription, createPreapproval, cancelSubscription, requestInvoiceC, startPlanCheckout, startUsdPlanCheckout, syncMyMercadoPagoSubscription } from "@/lib/subscription.functions";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { AlertTriangle, CheckCircle2, CreditCard, ExternalLink, FileText, Loader2, RefreshCw, ShieldCheck, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useRef, useState } from "react";
import { planByPrice, formatLimit, formatArs, formatUsd, TRIAL_DAYS, mergePlanOverrides, MP_PLAN_LINKS } from "@/lib/plans";
import { getPlanPricing } from "@/lib/pricing.functions";
import { usePaddleCheckout } from "@/hooks/usePaddleCheckout";
import { changePaddlePlan, getPaddlePortalUrl } from "@/utils/payments.functions";
import { useT } from "@/lib/i18n";
import { PaypalSubscribeButton } from "@/components/paypal-subscribe-button";
import { useAuth } from "@/lib/auth";
import { useDefaultCurrency } from "@/lib/use-default-currency";

export const Route = createFileRoute("/app/subscription")({
  staticData: { sitemap: false },
  component: SubscriptionPage,
  head: () => ({ meta: [{ title: "Suscripción — FLUX Talent" }] }),
});

function SubscriptionPage() {
  const t = useT();
  const { session, loading: authLoading } = useAuth();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [currency, setCurrency] = useDefaultCurrency();
  const qc = useQueryClient();
  const getSub = useServerFn(getMySubscription);
  const createPre = useServerFn(createPreapproval);
  const cancel = useServerFn(cancelSubscription);
  const startCheckout = useServerFn(startPlanCheckout);
  const startUsd = useServerFn(startUsdPlanCheckout);
  const syncMp = useServerFn(syncMyMercadoPagoSubscription);
  const returnSyncedRef = useRef(false);
  const getPricing = useServerFn(getPlanPricing);
  const changePlan = useServerFn(changePaddlePlan);
  const getPortal = useServerFn(getPaddlePortalUrl);
  const { openCheckout, loading: paddleLoading } = usePaddleCheckout();
  const { data: overrides } = useQuery({ queryKey: ["plan-pricing"], queryFn: () => getPricing() });
  const plans = mergePlanOverrides(overrides);

  const { data: sub, isLoading, error } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: () => getSub(),
    enabled: !authLoading && !!session,
    retry: 1,
  });

  const { data: history } = useQuery({
    queryKey: ["my-payments"],
    queryFn: async () => {
      const { data } = await supabase.from("payments").select("id, amount_ars, currency, status, paid_at, created_at, provider").order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const subscribeMut = useMutation({
    mutationFn: () => createPre(),
    onSuccess: (r) => { window.location.href = r.init_point; },
    onError: (e: any) => toast.error(e.message ?? t("Error")),
  });
  const cancelMut = useMutation({
    mutationFn: () => cancel(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-subscription"] });
      setCancelOpen(false);
      toast.success(t("Suscripción cancelada. Vas a conservar el acceso hasta el final del período pago."));
    },
    onError: (e: any) => toast.error(e?.message ?? t("No se pudo cancelar la suscripción")),
  });
  const planCheckoutMut = useMutation({
    mutationFn: (planId: "starter" | "pro" | "enterprise") => startCheckout({ data: { planId } }),
    onSuccess: (r) => { window.open(r.url, "_blank", "noopener"); },
    onError: (e: any) => toast.error(e.message ?? t("No se pudo iniciar el checkout")),
  });
  const usdCheckoutMut = useMutation({
    mutationFn: (planId: "starter" | "pro" | "enterprise") => startUsd({ data: { planId } }),
    onSuccess: (r) => { window.open(r.url, "_blank", "noopener"); },
    onError: (e: any) => toast.error(e.message ?? t("No se pudo iniciar el checkout")),
  });
  const syncMpMut = useMutation({
    mutationFn: (preapprovalId?: string) => syncMp({ data: preapprovalId ? { preapprovalId } : {} }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["my-subscription"] });
      qc.invalidateQueries({ queryKey: ["my-payments"] });
      if (r.appliedCount > 0) {
        toast.success(t("Pago confirmado. Tu plan ya está activo."));
      } else {
        toast.info(t("No encontramos nuevos pagos aprobados todavía."));
      }
    },
    onError: (e: any) => toast.error(e?.message ?? t("No se pudo verificar el pago")),
  });

  useEffect(() => {
    if (authLoading || !session || returnSyncedRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const preapprovalId = params.get("preapproval_id") ?? undefined;
    if (params.get("mp_return") === "1" || params.get("ok") === "1" || preapprovalId) {
      returnSyncedRef.current = true;
      syncMpMut.mutate(preapprovalId);
    }
  }, [authLoading, session]);


  if (authLoading || isLoading) return <div className="grid h-96 place-items-center"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-6 md:p-10">
        <h1 className="font-display text-4xl">{t("Suscripción")}</h1>
        <p className="mt-2 text-destructive">{t("No se pudo cargar tu suscripción. Probá recargar la página.")}</p>
      </div>
    );
  }

  if (!sub) {
    return (
      <div className="mx-auto max-w-3xl p-6 md:p-10">
        <h1 className="font-display text-4xl">{t("Suscripción")}</h1>
        <p className="mt-2 text-muted-foreground">{t("No encontramos tu organización. Completá el alta para activar tu prueba gratuita.")}</p>
      </div>
    );
  }

  const activePlanBase = planByPrice(sub.plan_price_ars);
  const activePlan = plans.find(p => p.id === activePlanBase.id) ?? activePlanBase;
  const effectiveCvLimit = Number((sub as any).cv_limit_override ?? 0) === -1
    ? -1
    : Number((sub as any).cv_limit_override ?? 0) > 0 && activePlan.maxCvsPerMonth !== -1
      ? Number((sub as any).cv_limit_override)
      : activePlan.maxCvsPerMonth;
  const isTrial = sub.subscription_status === "trialing";
  const isActive = sub.subscription_status === "active";

  const statusBadges: Record<string, { label: string; cls: string }> = {
    trialing: { label: t("En prueba · {n} días restantes", { n: sub.daysLeft }), cls: "bg-accent text-accent-foreground" },
    active: { label: t("Activa"), cls: "bg-primary/10 text-primary" },
    past_due: { label: t("Pago pendiente"), cls: "bg-destructive/10 text-destructive" },
    canceled: { label: t("Cancelada"), cls: "bg-muted text-muted-foreground" },
  };
  const statusBadge = statusBadges[sub.subscription_status] ?? { label: String(sub.subscription_status), cls: "bg-muted text-muted-foreground" };

  return (
    <div className="mx-auto max-w-5xl p-6 md:p-10">
      <h1 className="font-display text-4xl">{t("Suscripción")}</h1>
      <p className="mt-1 text-muted-foreground">{t("Gestioná tu plan, tu prueba y tus pagos.")}</p>

      {/* Estado actual */}
      <div className="mt-8 rounded-2xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{t("Plan {status}", { status: isTrial ? t("en prueba") : t("activo") })}</p>
            <p className="font-display text-3xl">FLUX Talent — {activePlan.name}</p>
            <div className="mt-1 flex items-baseline gap-2">
              {activePlan.originalPriceArs != null && activePlan.originalPriceArs > activePlan.priceArs && activePlan.priceArs > 0 && (
                <span className="text-sm text-muted-foreground line-through">
                  ARS {activePlan.originalPriceArs.toLocaleString("es-AR")}/mes
                </span>
              )}
              <span className="text-sm text-muted-foreground">
                {activePlan.priceArs === 0
                  ? t("Gratis / {n} días", { n: TRIAL_DAYS })
                  : activePlan.priceArs === -1
                    ? t("A medida")
                    : sub.plan_currency === "usd" && activePlan.priceUsd
                      ? t("{price} / mes", { price: formatUsd(activePlan.priceUsd) })
                      : t("{price} / mes", { price: formatArs(activePlan.priceArs) })}
              </span>
              {activePlan.originalPriceArs != null && activePlan.originalPriceArs > activePlan.priceArs && activePlan.priceArs > 0 && (
                <span className="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">
                  -{Math.round((1 - activePlan.priceArs / activePlan.originalPriceArs) * 100)}%
                </span>
              )}
            </div>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusBadge.cls}`}>{statusBadge.label}</span>
        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-4">
          <Info label={isTrial ? t("Días de prueba restantes") : isActive ? t("Próximo cobro en") : t("Estado")} value={isTrial || isActive ? t("{n} días", { n: sub.daysLeft }) : "—"} />
          <Info label={t("Vacantes incluidas")} value={formatLimit(activePlan.maxVacancies)} />
          <Info label={t("CVs / mes incluidos")} value={formatLimit(effectiveCvLimit)} />
          <Info label={t("Último pago")} value={sub.last_payment_at ? new Date(sub.last_payment_at).toLocaleDateString("es-AR") : "—"} />
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          {(!isActive || sub.effective_status === "subscription_expired") && (
            <Button variant="outline" size="lg" onClick={() => syncMpMut.mutate(undefined)} disabled={syncMpMut.isPending}>
              {syncMpMut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              {t("Ya pagué, verificar")}
            </Button>
          )}
          {!isActive && (
            (() => {
              const targetPlanId = MP_PLAN_LINKS[activePlan.id] ? activePlan.id : "pro";
              const targetPlan = plans.find(p => p.id === targetPlanId);
              const useLink = !!MP_PLAN_LINKS[targetPlanId as "starter" | "pro" | "enterprise"];
              return (
                <Button
                  onClick={() => useLink ? planCheckoutMut.mutate(targetPlanId as "starter" | "pro" | "enterprise") : subscribeMut.mutate()}
                  disabled={subscribeMut.isPending || planCheckoutMut.isPending}
                  size="lg"
                >
                  {(subscribeMut.isPending || planCheckoutMut.isPending) ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
                  {isTrial ? t("Activar {name} ahora", { name: targetPlan?.name ?? t("suscripción") }) : t("Suscribirme a {name}", { name: targetPlan?.name ?? "FLUX Talent" })}
                </Button>
              );
            })()
          )}
          {isActive && (
            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" className="text-destructive hover:text-destructive">
                  <X className="mr-2 h-4 w-4" /> {t("Cancelar suscripción")}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-destructive" />
                    {t("Cancelar suscripción")}
                  </DialogTitle>
                  <DialogDescription asChild>
                    <div className="space-y-2 pt-2 text-sm">
                      <p>{t("Al cancelar:")}</p>
                      <ul className="list-disc space-y-1 pl-5">
                        <li>{t("Se da de baja tu suscripción {provider} y no se generarán nuevos cobros.", { provider: sub.plan_currency === "usd" ? t("en Paddle (USD)") : t("en Mercado Pago") })}</li>
                        <li><strong>{t("Conservás el acceso completo al sistema hasta el final del período ya pago")}</strong>{t(" (por ejemplo: si pagaste el 20/6 y cancelás el 10/7, podés seguir usándolo hasta el 20/7).")}</li>
                        <li>{t("Al vencer el período, las funcionalidades (crear vacantes, recibir CVs, análisis con IA) quedan deshabilitadas hasta reactivar la suscripción.")}</li>
                        <li>{t("Tus datos se conservan: si te volvés a suscribir, recuperás todo.")}</li>
                      </ul>
                    </div>
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="ghost" onClick={() => setCancelOpen(false)} disabled={cancelMut.isPending}>{t("Volver")}</Button>
                  <Button variant="destructive" onClick={() => cancelMut.mutate()} disabled={cancelMut.isPending}>
                    {cancelMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {t("Sí, cancelar suscripción")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          {isActive && sub.paddle_subscription_id && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  const { url } = await getPortal();
                  window.open(url, "_blank", "noopener,noreferrer");
                } catch (e: any) {
                  toast.error(e?.message ?? t("No se pudo abrir el portal"));
                }
              }}
            >
              <ExternalLink className="mr-2 h-4 w-4" /> {t("Gestionar en el portal")}
            </Button>
          )}
        </div>
      </div>

      {/* Planes */}
      <div className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl">{t("Planes disponibles")}</h2>
          <div className="inline-flex overflow-hidden rounded-full border border-border text-sm">
            <button
              type="button"
              onClick={() => setCurrency("ars")}
              className={`px-4 py-1.5 ${currency === "ars" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground"}`}
            >
              {t("ARS · Mercado Pago")}
            </button>
            <button
              type="button"
              onClick={() => setCurrency("usd")}
              className={`flex items-center gap-2 px-4 py-1.5 ${currency === "usd" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground"}`}
            >
              {t("USD · PayPal")}
            </button>
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {currency === "ars"
            ? t("Cobramos en pesos argentinos vía Mercado Pago.")
            : t("Pago mensual en dólares con PayPal: podés usar tu cuenta PayPal o una tarjeta internacional.")}
        </p>


        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map(p => {
            const isCurrent = p.id === activePlan.id;
            const hasUsd = currency === "usd" && p.priceUsd != null && p.priceUsd > 0;

            return (
              <div
                key={p.id}
                className={`relative flex flex-col rounded-2xl border bg-card p-6 ${p.highlighted ? "border-primary shadow-sm" : "border-border"}`}
              >
                {p.highlighted && (
                  <span className="absolute -top-3 left-6 inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                    <Sparkles className="h-3 w-3" /> {t("Recomendado")}
                  </span>
                )}
                <div className="flex items-baseline justify-between">
                  <h3 className="font-display text-2xl">{p.name}</h3>
                  {isCurrent && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t("Tu plan")}</span>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{p.tagline}</p>

                <div className="mt-4">
                  {currency === "ars" ? (
                    <>
                      {p.originalPriceArs != null && p.originalPriceArs > p.priceArs && p.priceArs > 0 && (
                        <span className="mr-2 text-sm text-muted-foreground line-through">
                          ARS {p.originalPriceArs.toLocaleString("es-AR")}
                        </span>
                      )}
                      <span className="font-display text-3xl">{formatArs(p.priceArs)}</span>
                      {p.priceArs === 0 ? (
                        <span className="text-sm text-muted-foreground"> / {TRIAL_DAYS} días</span>
                      ) : p.priceArs === -1 ? null : (
                        <span className="text-sm text-muted-foreground"> / mes</span>
                      )}
                      {p.originalPriceArs != null && p.originalPriceArs > p.priceArs && p.priceArs > 0 && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">
                          -{Math.round((1 - p.priceArs / p.originalPriceArs) * 100)}%
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="font-display text-3xl">{formatUsd(p.priceUsd ?? (p.priceArs === -1 ? -1 : p.priceArs === 0 ? 0 : undefined))}</span>
                      {p.priceUsd && p.priceUsd > 0 && (
                        <span className="text-sm text-muted-foreground"> / mes</span>
                      )}
                    </>
                  )}
                </div>

                <ul className="mt-5 space-y-2 text-sm">
                  {p.features.map(f => (
                    <li key={f} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {f}</li>
                  ))}
                </ul>

                <div className="mt-6 flex-1" />

                {isCurrent ? (
                  <Button variant="outline" disabled className="mt-4 w-full">{t("Plan actual")}</Button>
                ) : p.contactOnly ? (
                  <Button asChild className="mt-4 w-full" variant="outline">
                    <a href="mailto:soporte@fluxtalent.com.ar?subject=Plan%20Custom%20FLUX%20Talent">{t("Contactar a ventas")}</a>
                  </Button>
                ) : hasUsd ? (
                  <PaypalSubscribeButton planId={p.id as "starter" | "pro" | "enterprise"} />
                ) : MP_PLAN_LINKS[p.id] ? (
                  <Button
                    className="mt-4 w-full"
                    variant={p.highlighted ? "default" : "outline"}
                    onClick={() => planCheckoutMut.mutate(p.id as "starter" | "pro" | "enterprise")}
                    disabled={planCheckoutMut.isPending}
                  >
                    {planCheckoutMut.isPending && planCheckoutMut.variables === p.id ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <CreditCard className="mr-2 h-4 w-4" />
                    )}
                    {t("Suscribirme a {name}", { name: p.name })}
                  </Button>
                ) : (
                  <Button variant="outline" disabled className="mt-4 w-full">{t("Próximamente")}</Button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Historial */}
      <div className="mt-10 rounded-2xl border border-border bg-card p-6">
        <h2 className="font-semibold">{t("Historial de pagos")}</h2>
        {!history?.length ? (
          <p className="mt-3 text-sm text-muted-foreground">{t("Cuando hagas tu primer pago, aparece acá.")}</p>
        ) : (
          <table className="mt-4 w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr><th className="py-2">{t("Fecha")}</th><th>{t("Monto")}</th><th>{t("Método")}</th><th>{t("Estado")}</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.map((p: any) => {
                const providerLabel = p.provider === "mercadopago" ? "Mercado Pago" : p.provider === "paypal" ? "PayPal (USD)" : p.provider === "paddle" ? "Paddle (USD)" : p.provider === "manual" ? t("Manual") : p.provider;
                const statusMap: Record<string, { label: string; cls: string }> = {
                  approved: { label: t("Aprobado"), cls: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
                  pending: { label: t("Pendiente"), cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" },
                  in_process: { label: t("En proceso"), cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" },
                  rejected: { label: t("Rechazado"), cls: "bg-destructive/10 text-destructive" },
                  cancelled: { label: t("Cancelado"), cls: "bg-muted text-muted-foreground" },
                  refunded: { label: t("Reembolsado"), cls: "bg-muted text-muted-foreground" },
                };
                const st = statusMap[p.status] ?? { label: p.status, cls: "bg-primary/10 text-primary" };
                const amt = Number(p.amount_ars);
                const amountLabel = p.currency === "usd" ? formatUsd(amt) : formatArs(amt);
                return (
                  <tr key={p.id}>
                    <td className="py-2">{new Date(p.paid_at ?? p.created_at).toLocaleDateString("es-AR")}</td>
                    <td>{amountLabel}</td>
                    <td>{providerLabel}</td>
                    <td><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> {t("Pago seguro vía Mercado Pago. Cancelás cuando quieras.")}</p>
        <InvoiceCDialog defaultAmount={sub.plan_price_ars} />
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}

function InvoiceCDialog({ defaultAmount }: { defaultAmount: number | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    business_name: "",
    cuit_or_dni: "",
    email: "",
    phone: "",
    address: "",
    notes: "",
  });
  const submit = useServerFn(requestInvoiceC);
  const mut = useMutation({
    mutationFn: () => submit({ data: { ...form, amount_ars: defaultAmount ?? undefined } }),
    onSuccess: (r: any) => {
      toast.success(t("Solicitud enviada. Te facturamos a la brevedad."));
      if (r?.emailWarning) toast.warning(r.emailWarning);
      setOpen(false);
      setForm({ business_name: "", cuit_or_dni: "", email: "", phone: "", address: "", notes: "" });
    },
    onError: (e: any) => toast.error(e?.message ?? t("No se pudo enviar la solicitud")),
  });


  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><FileText className="mr-2 h-4 w-4" /> {t("Solicitar Factura C")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("Solicitar Factura C")}</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div>
            <Label>{t("Razón social o nombre")}</Label>
            <Input value={form.business_name} onChange={e => setForm(f => ({ ...f, business_name: e.target.value }))} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>{t("CUIT / DNI")}</Label>
              <Input value={form.cuit_or_dni} onChange={e => setForm(f => ({ ...f, cuit_or_dni: e.target.value }))} />
            </div>
            <div>
              <Label>{t("Email de facturación")}</Label>
              <Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>{t("Teléfono")}</Label>
              <Input type="tel" placeholder="+54 ..." value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
            </div>
            <div>
              <Label>{t("Domicilio (opcional)")}</Label>
              <Input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
            </div>
          </div>

          <div>
            <Label>{t("Notas (opcional)")}</Label>
            <Textarea rows={3} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </div>
          {defaultAmount != null && (
            <p className="text-xs text-muted-foreground">{t("Monto a facturar: {amount}", { amount: formatArs(defaultAmount) })}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("Cancelar")}</Button>
          <Button onClick={() => mut.mutate()} disabled={mut.isPending || !form.business_name || !form.cuit_or_dni || !form.email || !form.phone}>
            {mut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("Enviar solicitud")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
