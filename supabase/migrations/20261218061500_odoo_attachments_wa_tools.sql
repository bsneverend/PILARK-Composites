-- Register odoo_list_attachments & odoo_send_attachment_wa tool policies (auto for private Management / Finance WA)
INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES
  (
    'odoo_list_attachments',
    'finance',
    'Search Real Uploaded Files & PDFs Across Odoo Records',
    'Inspect ir.attachment across Odoo account.move, purchase.order, sale.order, hr.expense, and account.payment in one fast call.',
    'finance',
    'low',
    'auto'
  ),
  (
    'odoo_send_attachment_wa',
    'finance',
    'Send Real Odoo PDF/Image Attachment to Private Management WhatsApp',
    'Download binary PDF/image from Odoo ir.attachment and send it directly into the authorized private Management or Finance Manager WhatsApp chat.',
    'finance',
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
