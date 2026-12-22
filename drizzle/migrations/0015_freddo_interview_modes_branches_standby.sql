ALTER TYPE public.pipeline_stage ADD VALUE IF NOT EXISTS 'standby';

CREATE TABLE public.org_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text,
  location_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX org_branches_org_name_key ON public.org_branches (org_id, lower(name));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.org_branches TO authenticated;
GRANT ALL ON public.org_branches TO service_role;
ALTER TABLE public.org_branches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "org members manage branches" ON public.org_branches FOR ALL TO authenticated
  USING (org_id = (select public.current_org_id()))
  WITH CHECK (org_id = (select public.current_org_id()));

ALTER TABLE public.applications
  ADD COLUMN category text,
  ADD COLUMN branch_id uuid REFERENCES public.org_branches(id) ON DELETE SET NULL;
ALTER TABLE public.applications
  ADD CONSTRAINT applications_category_check CHECK (category IS NULL OR category IN ('A','A-','B+','B','B-','C'));
CREATE INDEX applications_branch_id_idx ON public.applications (branch_id) WHERE branch_id IS NOT NULL;

ALTER TABLE public.vacancy_scheduling
  ADD COLUMN mode text,
  ADD COLUMN format text,
  ADD COLUMN multi_branch boolean NOT NULL DEFAULT false;
ALTER TABLE public.vacancy_scheduling
  ADD CONSTRAINT vacancy_scheduling_mode_check CHECK (mode IS NULL OR mode IN ('in_person','virtual')),
  ADD CONSTRAINT vacancy_scheduling_format_check CHECK (format IS NULL OR format IN ('group','individual'));

ALTER TABLE public.availability_slots
  ADD COLUMN branch_id uuid REFERENCES public.org_branches(id) ON DELETE SET NULL,
  ADD COLUMN meet_link text;
CREATE INDEX availability_slots_branch_id_idx ON public.availability_slots (branch_id) WHERE branch_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_booking_by_token(_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b record; result jsonb;
BEGIN
  SELECT ib.*, v.title AS vacancy_title, v.public_slug, o.name AS org_name,
         o.consultancy_name, o.brand_color, o.logo_url, o.timezone, o.custom_features,
         a.first_name, a.last_name, a.email AS candidate_email, a.branch_id AS app_branch_id,
         vs.duration_minutes AS cfg_duration, vs.instructions AS candidate_instructions,
         vs.mode AS cfg_mode, COALESCE(vs.multi_branch, false) AS cfg_multi,
         bs.location AS slot_location, bs.location_url AS slot_location_url
  INTO b
  FROM public.interview_bookings ib
  JOIN public.vacancies v ON v.id = ib.vacancy_id
  JOIN public.organizations o ON o.id = ib.org_id
  JOIN public.applications a ON a.id = ib.application_id
  LEFT JOIN public.vacancy_scheduling vs ON vs.vacancy_id = ib.vacancy_id AND vs.stage = ib.stage
  LEFT JOIN public.availability_slots bs ON bs.id = ib.slot_id
  WHERE ib.booking_token = _token LIMIT 1;

  IF b IS NULL THEN RETURN NULL; END IF;

  result := jsonb_build_object(
    'id', b.id, 'status', b.status, 'stage', b.stage, 'scheduled_at', b.scheduled_at,
    'meet_link', b.meet_link,
    'duration_minutes', COALESCE(b.duration_minutes, b.cfg_duration, 30),
    'vacancy_title', b.vacancy_title, 'org_name', b.org_name, 'consultancy_name', b.consultancy_name,
    'brand_color', COALESCE(b.brand_color, '#0F766E'), 'logo_url', b.logo_url,
    'timezone', COALESCE(b.timezone, 'America/Argentina/Buenos_Aires'),
    'in_person', COALESCE(b.cfg_mode = 'in_person', (b.custom_features->>'in_person_interviews')::boolean, false),
    'location', b.slot_location, 'location_url', b.slot_location_url,
    'instructions', b.candidate_instructions,
    'first_name', b.first_name, 'last_name', b.last_name, 'candidate_email', b.candidate_email,
    'slots', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('id', s.id, 'start_at', s.start_at, 'end_at', s.end_at,
          'location', s.location, 'location_url', s.location_url,
          'remaining', s.capacity - s.booked_count, 'capacity', s.capacity) ORDER BY s.start_at)
       FROM public.availability_slots s
       WHERE s.vacancy_id = b.vacancy_id AND s.stage = b.stage AND s.status = 'open'
         AND s.booked_count < s.capacity
         AND (NOT b.cfg_multi OR s.branch_id = b.app_branch_id)
         AND s.start_at > now() AND s.start_at < now() + interval '60 days'),
      '[]'::jsonb)
  );
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.reserve_slot(_token uuid, _slot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b record; s record; affected int; multi boolean; cfg_mode text; app_branch uuid; org_in_person boolean;
BEGIN
  SELECT * INTO b FROM public.interview_bookings WHERE booking_token = _token LIMIT 1;
  IF b IS NULL THEN RAISE EXCEPTION 'Booking inválido' USING ERRCODE = '22023'; END IF;
  IF b.status = 'scheduled' THEN RAISE EXCEPTION 'La entrevista ya fue agendada' USING ERRCODE = '22023'; END IF;

  SELECT COALESCE(vs.multi_branch, false), vs.mode INTO multi, cfg_mode
    FROM public.vacancy_scheduling vs WHERE vs.vacancy_id = b.vacancy_id AND vs.stage = b.stage;
  multi := COALESCE(multi, false);
  SELECT a.branch_id INTO app_branch FROM public.applications a WHERE a.id = b.application_id;
  SELECT COALESCE((o.custom_features->>'in_person_interviews')::boolean, false) INTO org_in_person
    FROM public.organizations o WHERE o.id = b.org_id;
  IF multi AND app_branch IS NULL THEN
    RAISE EXCEPTION 'Falta seleccionar sucursal' USING ERRCODE = '22023';
  END IF;

  UPDATE public.availability_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'booked' ELSE 'open' END
  WHERE id = _slot_id AND vacancy_id = b.vacancy_id AND stage = b.stage
    AND status = 'open' AND booked_count < capacity AND start_at > now()
    AND (NOT multi OR branch_id = app_branch);
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected = 0 THEN RAISE EXCEPTION 'El horario ya no está disponible' USING ERRCODE = '22023'; END IF;

  SELECT * INTO s FROM public.availability_slots WHERE id = _slot_id;
  UPDATE public.interview_bookings
    SET slot_id = _slot_id, scheduled_at = s.start_at,
        duration_minutes = EXTRACT(EPOCH FROM (s.end_at - s.start_at))/60
    WHERE id = b.id;

  RETURN jsonb_build_object('booking_id', b.id, 'application_id', b.application_id, 'vacancy_id', b.vacancy_id,
    'org_id', b.org_id, 'stage', b.stage, 'recruiter_id', b.recruiter_id, 'start_at', s.start_at, 'end_at', s.end_at,
    'location', s.location, 'location_url', s.location_url, 'capacity', s.capacity,
    'in_person', COALESCE(cfg_mode = 'in_person', org_in_person, false),
    'slot_meet_link', s.meet_link);
END $function$;

CREATE POLICY "Org members read own training-docs" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'training-docs' AND (NULLIF(split_part(name, '/', 1), ''))::uuid = (select public.current_org_id()));
CREATE POLICY "Org members insert own training-docs" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'training-docs' AND (NULLIF(split_part(name, '/', 1), ''))::uuid = (select public.current_org_id()));
CREATE POLICY "Org members delete own training-docs" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'training-docs' AND (NULLIF(split_part(name, '/', 1), ''))::uuid = (select public.current_org_id()));