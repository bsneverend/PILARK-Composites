-- ============================================================================
-- PILARK Enterprise R&D Schedule & Simultaneous Engineer/Researcher <-> Kai WA
-- ============================================================================
-- 1. Upgrades research_schedule_items with baseline tracking (baseline_start_week,
--    baseline_end_week), actual dates, milestone flag, delayed status, and updater audit.
-- 2. Upgrades research_progress_history with schedule shift & note tracking.
-- 3. Adds research_activity_notes for chronological lab/engineering logs.
-- 4. Adds research_team_whatsapp_directory for managing real Engineers & Researchers
--    directly in CMS (zero-code onboarding).
-- 5. Adds research_wa_messages for simultaneous R&D Team <-> Kai WhatsApp coordination
--    (completely isolated from Customer WhatsApp Center & Finance Expense Center).
-- 6. Equips KAI (content_rd) with full live R&D management & team coordination tools.
-- ============================================================================

-- 1. Upgrade research_schedule_items
ALTER TABLE public.research_schedule_items
  DROP CONSTRAINT IF EXISTS research_schedule_items_status_check;

ALTER TABLE public.research_schedule_items
  ADD CONSTRAINT research_schedule_items_status_check
  CHECK (status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'completed'::text, 'delayed'::text, 'on_hold'::text]));

ALTER TABLE public.research_schedule_items
  ADD COLUMN IF NOT EXISTS baseline_start_week integer,
  ADD COLUMN IF NOT EXISTS baseline_end_week integer,
  ADD COLUMN IF NOT EXISTS actual_start_date date,
  ADD COLUMN IF NOT EXISTS actual_end_date date,
  ADD COLUMN IF NOT EXISTS is_milestone boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_updated_by_name text,
  ADD COLUMN IF NOT EXISTS last_update_source text NOT NULL DEFAULT 'cms';

-- Snapshot existing master schedule as original baseline (only where baseline is still null)
UPDATE public.research_schedule_items
SET
  baseline_start_week = COALESCE(baseline_start_week, start_week),
  baseline_end_week = COALESCE(baseline_end_week, end_week)
WHERE baseline_start_week IS NULL OR baseline_end_week IS NULL;

-- 2. Upgrade research_progress_history for full schedule shift & note auditing
ALTER TABLE public.research_progress_history
  ADD COLUMN IF NOT EXISTS old_start_week integer,
  ADD COLUMN IF NOT EXISTS new_start_week integer,
  ADD COLUMN IF NOT EXISTS old_end_week integer,
  ADD COLUMN IF NOT EXISTS new_end_week integer,
  ADD COLUMN IF NOT EXISTS change_type text NOT NULL DEFAULT 'progress',
  ADD COLUMN IF NOT EXISTS note text,
  ADD COLUMN IF NOT EXISTS changed_by_name text,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'cms';

CREATE INDEX IF NOT EXISTS idx_research_progress_history_item_time
  ON public.research_progress_history (research_item_id, changed_at DESC);

-- 3. Chronological Lab / Engineering Activity Notes
CREATE TABLE IF NOT EXISTS public.research_activity_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  research_item_id uuid NOT NULL REFERENCES public.research_schedule_items(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  author_role text,
  source text NOT NULL DEFAULT 'cms',
  note_type text NOT NULL DEFAULT 'update' CHECK (note_type IN ('update', 'finding', 'blocker', 'schedule_change', 'milestone')),
  content text NOT NULL,
  attachment_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_activity_notes_item_time
  ON public.research_activity_notes (research_item_id, created_at DESC);

ALTER TABLE public.research_activity_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research activity notes read" ON public.research_activity_notes;
CREATE POLICY "research activity notes read"
  ON public.research_activity_notes
  FOR SELECT
  TO authenticated
  USING (private.cms_has_permission('research.manage'));

DROP POLICY IF EXISTS "research activity notes write" ON public.research_activity_notes;
CREATE POLICY "research activity notes write"
  ON public.research_activity_notes
  FOR ALL
  TO authenticated
  USING (private.cms_has_permission('research.manage'))
  WITH CHECK (private.cms_has_permission('research.manage'));

-- 4. Real Engineer & Researcher WhatsApp Directory (managed directly in CMS)
CREATE TABLE IF NOT EXISTS public.research_team_whatsapp_directory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_name text NOT NULL,
  role_title text NOT NULL DEFAULT 'Researcher',
  specialty text,
  wa_phone text NOT NULL UNIQUE,
  can_edit_schedule boolean NOT NULL DEFAULT true,
  receive_alerts boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_team_wa_active_phone
  ON public.research_team_whatsapp_directory (wa_phone)
  WHERE is_active = true;

ALTER TABLE public.research_team_whatsapp_directory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research team wa directory read" ON public.research_team_whatsapp_directory;
CREATE POLICY "research team wa directory read"
  ON public.research_team_whatsapp_directory
  FOR SELECT
  TO authenticated
  USING (private.cms_has_permission('research.manage'));

DROP POLICY IF EXISTS "research team wa directory write" ON public.research_team_whatsapp_directory;
CREATE POLICY "research team wa directory write"
  ON public.research_team_whatsapp_directory
  FOR ALL
  TO authenticated
  USING (private.cms_has_permission('research.manage'))
  WITH CHECK (private.cms_has_permission('research.manage'));

-- 5. Simultaneous R&D Team <-> Kai WhatsApp Coordination Messages
--    Completely isolated from public.whatsapp_messages (Customer) & employee_reimbursement_wa_logs (Finance)
CREATE TABLE IF NOT EXISTS public.research_wa_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_member_id uuid REFERENCES public.research_team_whatsapp_directory(id) ON DELETE SET NULL,
  member_name text NOT NULL,
  member_role text,
  wa_phone text NOT NULL,
  wa_message_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  message_type text NOT NULL DEFAULT 'text',
  message_text text,
  media_summary text,
  related_codes text[] NOT NULL DEFAULT '{}',
  actions_taken jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_wa_messages_phone_time
  ON public.research_wa_messages (wa_phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_research_wa_messages_recent
  ON public.research_wa_messages (created_at DESC);

ALTER TABLE public.research_wa_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research wa messages read" ON public.research_wa_messages;
CREATE POLICY "research wa messages read"
  ON public.research_wa_messages
  FOR SELECT
  TO authenticated
  USING (private.cms_has_permission('research.manage'));

-- 6. Upgrade KAI (content_rd) allowed tools & execution policies
UPDATE public.ai_office_agents
SET
  allowed_tools = '[
    "cms_get_website_overview",
    "cms_update_site_content",
    "cms_upsert_product",
    "research_get_schedule_overview",
    "research_get_activity_detail",
    "research_update_activity",
    "research_shift_schedule",
    "research_add_activity_note",
    "research_notify_team_wa"
  ]'::jsonb,
  updated_at = now()
WHERE agent_key = 'content_rd';

INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES
  ('research_get_activity_detail', 'content_rd', 'Inspect R&D Activity Details, Notes & History', 'Read full WBS activity metadata, chronological lab notes, and schedule shift/progress history.', 'research', 'low', 'auto'),
  ('research_shift_schedule', 'content_rd', 'Shift R&D Schedule Weeks (Single / Work Package Cascade)', 'Advance or delay R&D task or work package start/end weeks with optional child cascade and baseline variance tracking.', 'research', 'low', 'auto'),
  ('research_add_activity_note', 'content_rd', 'Add Timestamped Lab / Engineering Note to R&D Activity', 'Append chronological lab finding, progress update, blocker, or schedule change note to an R&D activity.', 'research', 'low', 'auto'),
  ('research_notify_team_wa', 'content_rd', 'Coordinate with Registered R&D Engineer/Researcher via WhatsApp', 'Send a coordination update or handoff ping to another active registered R&D engineer or researcher via WhatsApp.', 'research', 'low', 'auto')
ON CONFLICT (tool_name) DO UPDATE SET
  agent_key = EXCLUDED.agent_key,
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  cms_module = EXCLUDED.cms_module,
  risk_level = EXCLUDED.risk_level,
  execution_policy = EXCLUDED.execution_policy;
