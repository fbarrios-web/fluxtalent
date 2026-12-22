ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS mp_renewal_checked_at timestamptz;

CREATE OR REPLACE FUNCTION public.apply_verified_payment(_org_id uuid, _provider text, _payment_id text, _amount numeric, _paid_at timestamp with time zone, _price numeric DEFAULT NULL::numeric, _preapproval_id text DEFAULT NULL::text, _next_payment_date timestamp with time zone DEFAULT NULL::timestamp with time zone, _raw jsonb DEFAULT NULL::jsonb, _currency text DEFAULT 'ars'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE o public.organizations%ROWTYPE; p public.payments%ROWTYPE; period_end timestamptz; candidate timestamptz; paid_at timestamptz := coalesce(_paid_at, now());
BEGIN
  IF _provider NOT IN ('mercadopago', 'paypal') OR nullif(_payment_id, '') IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Invalid verified payment'; END IF;
  SELECT * INTO o FROM public.organizations WHERE id = _org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization not found'; END IF;
  SELECT * INTO p FROM public.payments WHERE provider = _provider AND provider_payment_id = _payment_id;
  IF FOUND AND p.org_id <> _org_id THEN RAISE EXCEPTION 'Payment belongs to another organization'; END IF;
  IF FOUND AND p.status = 'approved' THEN RETURN jsonb_build_object('periodEnd', o.current_period_end, 'previousStatus', o.subscription_status, 'duplicate', true); END IF;

  -- A payment older than the last applied one is history: record it, never
  -- let it rewrite the plan, the period or the usage cycle.
  IF o.last_payment_at IS NOT NULL AND paid_at <= o.last_payment_at THEN
    INSERT INTO public.payments(org_id,provider,provider_payment_id,amount_ars,currency,status,paid_at,raw,created_at)
    VALUES (_org_id,_provider,_payment_id,_amount,_currency,'approved',paid_at,_raw,paid_at)
    ON CONFLICT(provider,provider_payment_id) DO UPDATE SET status='approved',paid_at=EXCLUDED.paid_at,raw=EXCLUDED.raw,amount_ars=EXCLUDED.amount_ars,currency=EXCLUDED.currency;
    RETURN jsonb_build_object('periodEnd', coalesce(o.current_period_end, paid_at + interval '30 days'), 'previousStatus', o.subscription_status, 'duplicate', true, 'historical', true);
  END IF;

  candidate := CASE WHEN _next_payment_date IS NOT NULL AND _next_payment_date > paid_at THEN _next_payment_date
    ELSE greatest(coalesce(o.current_period_end, paid_at), paid_at) + interval '30 days' END;
  period_end := greatest(candidate, coalesce(o.current_period_end, candidate));

  INSERT INTO public.payments(org_id,provider,provider_payment_id,amount_ars,currency,status,paid_at,raw)
  VALUES (_org_id,_provider,_payment_id,_amount,_currency,'approved',paid_at,_raw)
  ON CONFLICT(provider,provider_payment_id) DO UPDATE SET status='approved',paid_at=EXCLUDED.paid_at,raw=EXCLUDED.raw,amount_ars=EXCLUDED.amount_ars,currency=EXCLUDED.currency;
  UPDATE public.organizations SET subscription_status='active',current_period_end=period_end,last_payment_at=paid_at,grace_until=NULL,usage_cycle_start=paid_at,
    plan_currency=_currency,plan_price_ars=coalesce(_price,plan_price_ars),mp_preapproval_id=coalesce(_preapproval_id,mp_preapproval_id)
  WHERE id=_org_id;
  INSERT INTO public.activity_events(org_id,event_type,metadata) VALUES (_org_id,'subscription.payment_applied',jsonb_build_object('provider',_provider,'payment_id',_payment_id,'period_end',period_end,'previous_status',o.subscription_status));
  RETURN jsonb_build_object('periodEnd',period_end,'previousStatus',o.subscription_status,'duplicate',false);
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_verified_payment(uuid, text, text, numeric, timestamptz, numeric, text, timestamptz, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_verified_payment(uuid, text, text, numeric, timestamptz, numeric, text, timestamptz, jsonb, text) TO service_role;

-- Organizations paying through Mercado Pago whose period is about to end or
-- recently ended: claimed atomically so each one is checked every 20 minutes.
CREATE OR REPLACE FUNCTION public.claim_mp_renewal_checks(_limit integer DEFAULT 2)
 RETURNS TABLE(org_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.organizations o SET mp_renewal_checked_at = now()
  WHERE o.id IN (
    SELECT c.id FROM public.organizations c
    WHERE c.subscription_status IN ('active', 'past_due')
      AND NOT coalesce(c.is_unlimited, false)
      AND c.current_period_end IS NOT NULL
      AND c.current_period_end < now() + interval '2 hours'
      AND c.current_period_end > now() - interval '10 days'
      AND (c.mp_preapproval_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.payments p WHERE p.org_id = c.id AND p.provider = 'mercadopago'))
      AND (c.mp_renewal_checked_at IS NULL OR c.mp_renewal_checked_at < now() - interval '20 minutes')
    ORDER BY c.mp_renewal_checked_at NULLS FIRST
    LIMIT greatest(1, least(coalesce(_limit, 2), 5))
    FOR UPDATE SKIP LOCKED
  )
  RETURNING o.id;
$function$;

REVOKE ALL ON FUNCTION public.claim_mp_renewal_checks(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mp_renewal_checks(integer) TO service_role;

-- Historical Mercado Pago payments backfilled on 2026-12-22 keep their real date.
UPDATE public.payments SET created_at = paid_at
WHERE provider = 'mercadopago' AND paid_at IS NOT NULL AND created_at >= '2026-12-22 11:56:00+00' AND created_at < '2026-12-22 11:57:00+00' AND paid_at < '2026-12-01+00';