-- Persistent Self-Learning Memory & Learned SOPs/Preferences for ALL PILARK AI Employees
-- Allows Management / Directors / Finance Manager to teach Clara, Kai, Rama, Aria, Nadia, Dara, Sinta, Maya
-- new preferences, formatting rules, client facts, and SOPs directly via WhatsApp/CMS and have them
-- remembered and applied permanently across every future conversation.

CREATE TABLE IF NOT EXISTS public.ai_office_agent_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_key text NOT NULL,
  scope text NOT NULL DEFAULT 'agent', -- 'agent' (specific agent) or 'company' (shared across all 8 agents)
  category text NOT NULL DEFAULT 'preference', -- 'preference' | 'sop' | 'report_format' | 'fact' | 'correction'
  memory_key text NOT NULL,
  content text NOT NULL,
  taught_by text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_key, memory_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_office_agent_memories_lookup
  ON public.ai_office_agent_memories (agent_key, is_active, updated_at DESC);

ALTER TABLE public.ai_office_agent_memories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage ai_office_agent_memories" ON public.ai_office_agent_memories;
CREATE POLICY "Admins manage ai_office_agent_memories"
  ON public.ai_office_agent_memories
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- Register new self-learning & flexible custom PDF tools in ai_office_policies
INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES
  ('agent_save_memory', 'coo', 'Save Learned Rule / Preference', 'Persist a new SOP, preference, formatting rule, or business fact taught by Management across all future conversations.', 'office', 'low', 'auto'),
  ('agent_forget_memory', 'coo', 'Remove Obsolete Learned Memory', 'Deactivate or remove an outdated learned rule or preference from persistent agent memory.', 'office', 'low', 'auto'),
  ('pilark_send_custom_pdf_wa', 'coo', 'Send Custom Executive PDF via WhatsApp', 'Render and deliver an on-the-fly PILARK-branded executive A4 PDF with arbitrary custom columns, rows, summary totals, and optional signature block.', 'office', 'low', 'auto')
ON CONFLICT (tool_name) DO UPDATE
  SET label = EXCLUDED.label,
      description = EXCLUDED.description,
      risk_level = EXCLUDED.risk_level,
      execution_policy = EXCLUDED.execution_policy;

-- Grant self-learning memory + custom PDF builder to ALL 8 AI employees
UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM (
    SELECT jsonb_array_elements_text(COALESCE(allowed_tools, '[]'::jsonb)) AS elem
    UNION ALL SELECT 'agent_save_memory'
    UNION ALL SELECT 'agent_forget_memory'
    UNION ALL SELECT 'pilark_send_custom_pdf_wa'
  ) t
);
