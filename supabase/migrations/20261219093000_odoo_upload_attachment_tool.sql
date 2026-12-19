INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'odoo_upload_attachment',
  'finance',
  'Upload WhatsApp PDF/Image Attachment directly into Odoo 20 Record (ir.attachment)',
  'Uploads a PDF invoice, receipt, or image received via WhatsApp (either in the current message or recent chat history) directly into Odoo 20 ir.attachment on account.move, account.payment, hr.expense, purchase.order, or sale.order.',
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

UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM jsonb_array_elements_text(
    COALESCE(allowed_tools, '[]'::jsonb) || '["odoo_upload_attachment"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'ops', 'sales', 'admin_ga', 'coo');
