-- Register read-only internal team WhatsApp log checker (prevents accidental double-sends when checking status)
INSERT INTO public.ai_office_policies (
  tool_name,
  agent_key,
  label,
  description,
  cms_module,
  risk_level,
  execution_policy,
  max_auto_amount_idr
)
VALUES (
  'pilark_check_team_wa_status',
  'coo',
  'Cek Log WhatsApp Koordinasi Tim (Read-Only)',
  'Membaca riwayat pesan terkirim dan balasan koordinasi WhatsApp tim internal tanpa mengirim pesan baru (anti-duplikat).',
  'office',
  'low',
  'auto',
  NULL
)
ON CONFLICT (tool_name) DO UPDATE
SET label = EXCLUDED.label,
    description = EXCLUDED.description,
    execution_policy = 'auto',
    risk_level = 'low';

UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem ORDER BY elem)
  FROM jsonb_array_elements_text(
    COALESCE(allowed_tools, '[]'::jsonb) || '["pilark_check_team_wa_status"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('coo', 'finance', 'sales', 'cs', 'ops', 'admin_ga', 'content_rd', 'social_brand');
