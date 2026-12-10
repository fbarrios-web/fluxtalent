ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS rejection_email_due_at timestamptz;
ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS rejection_email_sender_id uuid;
ALTER TABLE public.vacancies ADD COLUMN IF NOT EXISTS rejection_email_disabled boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS applications_rejection_email_due_idx ON public.applications (rejection_email_due_at) WHERE rejection_email_due_at IS NOT NULL;