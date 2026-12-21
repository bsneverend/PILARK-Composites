-- ============================================================================
-- PILARK AI Office — Company Meeting & Agenda Schedules (Admin HR/GA — Sinta)
-- ============================================================================
-- Stores corporate meetings, presentations, site visits, and reminders created
-- via WhatsApp by Directors or Employees (e.g. Pak Bagus / Pak Dhiego).
-- Heartbeat cron checks every 5 minutes for H-1 and ~2-hour WA reminders.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.company_meeting_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  meeting_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ,
  location TEXT,
  participants TEXT,
  related_project TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled')),
  created_by_name TEXT,
  created_by_wa_id TEXT,
  notify_director BOOLEAN NOT NULL DEFAULT true,
  notify_dhiego BOOLEAN NOT NULL DEFAULT true,
  reminded_h1_at TIMESTAMPTZ,
  reminded_soon_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_meeting_schedules_upcoming
  ON public.company_meeting_schedules (status, meeting_at ASC);

ALTER TABLE public.company_meeting_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_meetings_auth_all ON public.company_meeting_schedules;
CREATE POLICY company_meetings_auth_all
  ON public.company_meeting_schedules
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.company_meeting_schedules FROM anon;
GRANT ALL ON TABLE public.company_meeting_schedules TO service_role, authenticated;
