-- Register Clara's Executive Accounting PDF & HD PNG Report Generator tool
INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'finance_send_executive_report_wa',
  'finance',
  'Generate & Send Executive Accounting PDF / HD PNG Report to Private WA',
  'Generate Big-4 / CFO-grade PILARK Composites multi-page A4 Executive PDF and HD PNG visual ledger of Odoo 20 draft reimbursements or vendor bills (with optional embedded real receipt proofs) and send directly to Private Management / Finance Manager WhatsApp.',
  'finance',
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

-- Ensure Clara (finance) & Aria (coo) have finance_send_executive_report_wa in allowed_tools
UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM jsonb_array_elements_text(
    COALESCE(allowed_tools, '[]'::jsonb) || '["finance_send_executive_report_wa","odoo_list_attachments","odoo_send_attachment_wa"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
