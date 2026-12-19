-- Grant real internal team WhatsApp coordination tool to ALL 8 PILARK AI Department Heads
-- Allows Rama, Clara, Aria, Kai, Dara, Sinta, Nadia, Maya to genuinely message registered internal
-- PILARK team members (Ibu Ayu, Pak Dhiego, Putri, Rizal, Pak Bagus, etc.) via WhatsApp when asked,
-- with strict 24-hour Meta Cloud API window verification and zero hallucination on delivery failures.

INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'pilark_message_team_member_wa',
  'coo',
  'Message Registered PILARK Team Member via WhatsApp',
  'Send a real coordination WhatsApp message to a registered internal PILARK Management/Employee/Engineer contact (e.g. Ibu Ayu, Pak Dhiego, Putri, Rizal, Pak Bagus) with strict Meta 24h window verification.',
  'office',
  'low',
  'auto'
)
ON CONFLICT (tool_name) DO UPDATE
  SET label = EXCLUDED.label,
      description = EXCLUDED.description,
      risk_level = EXCLUDED.risk_level,
      execution_policy = EXCLUDED.execution_policy;

UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM (
    SELECT jsonb_array_elements_text(COALESCE(allowed_tools, '[]'::jsonb)) AS elem
    UNION ALL SELECT 'pilark_message_team_member_wa'
  ) t
);
