-- ============================================================================
-- PILARK Executive Calendar & One-Tap Invite Suite
-- ============================================================================
-- 1. Adds email columns to internal directories so AI resolves participant
--    emails automatically for Google Calendar & Apple Calendar (.ics) invites.
-- 2. Upgrades company_meeting_schedules with organizer_email
--    (pilarkomposit@gmail.com), attendee_emails[], google_calendar_link,
--    google_event_id, and secure ics_token for 1-tap iPhone/Android .ics import.
-- ============================================================================

ALTER TABLE public.employee_whatsapp_directory
  ADD COLUMN IF NOT EXISTS email text;

CREATE INDEX IF NOT EXISTS idx_employee_wa_dir_email
  ON public.employee_whatsapp_directory (lower(email))
  WHERE email IS NOT NULL AND email <> '';

ALTER TABLE public.research_team_whatsapp_directory
  ADD COLUMN IF NOT EXISTS email text;

CREATE INDEX IF NOT EXISTS idx_research_team_wa_dir_email
  ON public.research_team_whatsapp_directory (lower(email))
  WHERE email IS NOT NULL AND email <> '';

ALTER TABLE public.company_meeting_schedules
  ADD COLUMN IF NOT EXISTS attendee_emails text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS organizer_email text NOT NULL DEFAULT 'pilarkomposit@gmail.com',
  ADD COLUMN IF NOT EXISTS google_event_id text,
  ADD COLUMN IF NOT EXISTS google_calendar_link text,
  ADD COLUMN IF NOT EXISTS ics_token text;

UPDATE public.company_meeting_schedules
SET ics_token = encode(gen_random_bytes(16), 'hex')
WHERE ics_token IS NULL OR ics_token = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_company_meeting_schedules_ics_token
  ON public.company_meeting_schedules (ics_token)
  WHERE ics_token IS NOT NULL;
