INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'finance_sync_mandiri_zoho_mail',
  'finance',
  'Bank Mandiri Kopra Zoho Mail & Excel Reconciliation + PILARK Executive PDF',
  'Reads Bank Mandiri Kopra reports (.xls/.xlsx/.csv) from Zoho Mail (sales@pilarkomposit.com) or direct WhatsApp attachments, reconciles closing balance and mutations against live Odoo 20 Bank Mandiri General Ledger, optionally syncs new statement rows into CMS bank_transactions, and generates an official PILARK-standard Executive Reconciliation PDF.',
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
    COALESCE(allowed_tools, '[]'::jsonb) || '["finance_sync_mandiri_zoho_mail"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
