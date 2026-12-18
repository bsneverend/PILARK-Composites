-- Enable research_send_visual_report_wa tool for KAI (content_rd)
UPDATE public.ai_office_agents
SET
  allowed_tools = (
    SELECT jsonb_agg(DISTINCT elem)
    FROM jsonb_array_elements(COALESCE(allowed_tools, '[]'::jsonb) || '["research_send_visual_report_wa"]'::jsonb) AS elem
  ),
  updated_at = now()
WHERE agent_key = 'content_rd';

INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'research_send_visual_report_wa',
  'content_rd',
  'Send HD Visual Research Progress Chart / Gantt Timetable PNG to WhatsApp',
  'Render live CMS Research Schedule data into a crisp HD PNG executive progress report or Gantt timetable and deliver it directly via WhatsApp.',
  'research',
  'low',
  'auto'
)
ON CONFLICT (tool_name) DO UPDATE SET
  agent_key = EXCLUDED.agent_key,
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  cms_module = EXCLUDED.cms_module,
  risk_level = EXCLUDED.risk_level,
  execution_policy = EXCLUDED.execution_policy;
