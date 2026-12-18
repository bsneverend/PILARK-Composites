INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES (
  'odoo_audit_reimbursements',
  'finance',
  'Exact Cross-Module Odoo Reimbursement Audit (hr.expense + account.move ERF)',
  'Run a 100% deterministic server-computed reimbursement audit across BOTH Odoo hr.expense (exact counts & totals grouped by state) AND account.move (all ERF-PILAR reimbursement vendor bills & payment journals) to prevent partial-limit miscounting or missing historical ERF batches.',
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
    COALESCE(allowed_tools, '[]'::jsonb) || '["odoo_audit_reimbursements"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
