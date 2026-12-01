CREATE OR REPLACE FUNCTION public.claim_pending_ai_analyses(_limit integer DEFAULT 5, _stale_seconds integer DEFAULT 180)
 RETURNS TABLE(application_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Mark stale 'running' rows that already exhausted retries as terminal 'error'
  -- so a single poison-pill CV (e.g. oversized/corrupt PDF causing worker OOM)
  -- cannot loop forever and crash batches of healthy CVs.
  UPDATE public.applications a
     SET ai_status = 'error',
         ai_last_error = COALESCE(NULLIF(a.ai_last_error, ''), 'El análisis falló repetidamente al procesar el archivo.'),
         updated_at = now()
   WHERE a.ai_status = 'running'
     AND a.updated_at < now() - make_interval(secs => _stale_seconds)
     AND COALESCE(a.ai_attempts, 0) >= 8;

  RETURN QUERY
  WITH cte AS (
    SELECT a.id
    FROM public.applications a
    WHERE a.cv_url IS NOT NULL
      AND (
        (a.ai_status = 'pending'
          AND (a.ai_next_attempt_at IS NULL OR a.ai_next_attempt_at <= now())
          AND COALESCE(a.ai_attempts, 0) < 5)
        OR (a.ai_status = 'running'
          AND a.updated_at < now() - make_interval(secs => _stale_seconds)
          AND COALESCE(a.ai_attempts, 0) < 8)
      )
    ORDER BY a.created_at ASC
    LIMIT _limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.applications a
    SET ai_status = 'running',
        ai_attempts = COALESCE(a.ai_attempts, 0) + 1,
        updated_at = now()
  FROM cte
  WHERE a.id = cte.id
  RETURNING a.id;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.claim_pending_ai_analyses(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_ai_analyses(integer, integer) TO service_role;