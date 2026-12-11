CREATE OR REPLACE FUNCTION public.application_identity_key(sensitive jsonb, screening jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE raw text; digits text; field text; item record;
BEGIN
  FOREACH field IN ARRAY ARRAY['dni','cuil','cuit'] LOOP
    raw := sensitive ->> field;
    digits := regexp_replace(coalesce(raw,''), '[^0-9]', '', 'g');
    IF length(digits) = 11 THEN digits := substring(digits from 3 for 8); END IF;
    digits := ltrim(digits, '0');
    IF length(digits) >= 6 THEN RETURN digits; END IF;
  END LOOP;
  IF jsonb_typeof(screening) = 'object' THEN
    FOR item IN SELECT key, value FROM jsonb_each(screening) ORDER BY key LOOP
      IF item.key ~* '(\mdni\M|\mcuil\M|\mcuit\M|documento)' THEN
        raw := CASE WHEN jsonb_typeof(item.value) = 'array' THEN item.value ->> 0 ELSE item.value #>> '{}' END;
        digits := regexp_replace(coalesce(raw,''), '[^0-9]', '', 'g');
        IF length(digits) = 11 THEN digits := substring(digits from 3 for 8); END IF;
        digits := ltrim(digits, '0');
        IF length(digits) >= 6 THEN RETURN digits; END IF;
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.application_identity_key(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.application_identity_key(jsonb,jsonb) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS applications_vacancy_identity_lookup
ON public.applications (vacancy_id, public.application_identity_key(sensitive_answers, screening_answers));

CREATE OR REPLACE FUNCTION public.guard_freddo_application_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE identity_key text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.vacancies v JOIN public.organizations o ON o.id = v.org_id
    WHERE v.id = NEW.vacancy_id
      AND (o.name ILIKE '%freddo%' OR o.custom_features->>'delayed_rejection_email' = 'true')
  ) THEN RETURN NEW; END IF;
  identity_key := public.application_identity_key(NEW.sensitive_answers, NEW.screening_answers);
  IF identity_key IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.vacancy_id = OLD.vacancy_id AND identity_key IS NOT DISTINCT FROM
      public.application_identity_key(OLD.sensitive_answers, OLD.screening_answers)
    THEN RETURN NEW; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.vacancy_id::text || ':' || identity_key, 0));
  IF EXISTS (
    SELECT 1 FROM public.applications a
    WHERE a.vacancy_id = NEW.vacancy_id AND a.id IS DISTINCT FROM NEW.id
      AND public.application_identity_key(a.sensitive_answers, a.screening_answers) = identity_key
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505',
      MESSAGE = 'Ya te postulaste a esta vacante. Solo se permite una postulación por persona.',
      CONSTRAINT = 'applications_vacancy_identity_uniq';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_freddo_application_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_freddo_application_identity() TO service_role;
CREATE TRIGGER guard_freddo_application_identity
BEFORE INSERT OR UPDATE OF vacancy_id, sensitive_answers, screening_answers ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.guard_freddo_application_identity();