INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'odoo_create_bank_transaction',
  'finance',
  'Create Modul Bank Transaction (account.bank.statement.line) & Assign Counterpart Account',
  'Creates a true Modul Bank reconciliation transaction (account.bank.statement.line) on Bank Mandiri journal BNK1 (date, payment_ref label, signed amount -/+), and optionally maps the Bank Suspense counterpart line to the requested CoA account code (e.g. 66110180 or 66110170) cleanly in 1 call.',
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
    COALESCE(allowed_tools, '[]'::jsonb) || '["odoo_create_bank_transaction"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
