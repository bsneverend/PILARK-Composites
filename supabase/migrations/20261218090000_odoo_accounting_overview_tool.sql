INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'odoo_accounting_overview',
  'finance',
  'Full-Odoo Accounting Controller Radar (All Journals, AR/AP, GL & Trial Balance)',
  '1-call complete X-ray of PILARK Odoo 20 Accounting: all journals (MISC, BILL, INV, Bank, Cash), all account.move counts/totals/residuals, hr.expense breakdown, payments, and live Trial Balance per CoA account.',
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
    COALESCE(allowed_tools, '[]'::jsonb) || '["odoo_accounting_overview"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
