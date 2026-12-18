-- Register PILARK Universal 8-Department Executive Visual PNG & A4 PDF Report Tool
INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'pilark_send_executive_report_wa',
  'coo',
  'Generate & Send Executive Visual PNG & A4 PDF Report (All 8 Divisions)',
  'Render live PILARK Composites CMS/CRM/Odoo data for ANY division (Executive Briefing, Sales Pipeline, Actual Sales & Quotations, Social Media & Branding, Inventory & Procurement, Customer Care Omnichannel, Admin Document Register, Finance Snapshot, R&D Schedule & Catalog) into Big-4 grade HD PNG + Multi-Page A4 PDF and send directly via WhatsApp.',
  'office',
  'low',
  'auto'
)
ON CONFLICT (tool_name) DO UPDATE
SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  risk_level = EXCLUDED.risk_level,
  execution_policy = EXCLUDED.execution_policy,
  updated_at = now();

-- Equip ALL 8 PILARK AI Department Heads with pilark_send_executive_report_wa
UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM jsonb_array_elements_text(
    COALESCE(allowed_tools, '[]'::jsonb) || '["pilark_send_executive_report_wa"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('coo', 'finance', 'sales', 'cs', 'ops', 'admin_ga', 'content_rd', 'social_brand');
