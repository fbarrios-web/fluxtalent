ALTER TABLE public.availability_slots
  DROP CONSTRAINT availability_slots_vacancy_stage_start_key;

CREATE UNIQUE INDEX availability_slots_vacancy_stage_start_branch_key
  ON public.availability_slots (
    vacancy_id,
    stage,
    start_at,
    COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

COMMENT ON INDEX public.availability_slots_vacancy_stage_start_branch_key IS
  'Un horario por vacante, etapa y sucursal; el UUID cero agrupa los horarios sin sucursal.';