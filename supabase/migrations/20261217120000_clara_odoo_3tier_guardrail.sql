-- Enable 3-Tier Odoo Access for CLARA (Finance Controller AI):
--   Tier 1 (AUTO): Full Read-Only across Odoo models (odoo_read_records)
--   Tier 2 (AUTO): Controlled Draft Create & Draft-Only Edit (odoo_manage_draft)
--   Tier 3 (CONFIRMATION REQUIRED): Sensitive Actions — Post, Approve, Pay, Cancel, Delete (odoo_execute_sensitive_action)
--     - In CMS/Admin: routed through 1-Click Approval Queue (execution_policy = 'require_approval')
--     - In Private Finance Manager WhatsApp: routed through server-enforced 2-step confirmation in finance_odoo_private_confirmations (invisible in CMS/Admin)

CREATE TABLE IF NOT EXISTS public.finance_odoo_private_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_code text NOT NULL UNIQUE,
  model text NOT NULL,
  action_type text NOT NULL,
  record_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  vals jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary_text text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed', 'cancelled', 'expired', 'failed')),
  execution_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  executed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_fin_odoo_priv_conf_code
  ON public.finance_odoo_private_confirmations (confirmation_code);

CREATE INDEX IF NOT EXISTS idx_fin_odoo_priv_conf_status
  ON public.finance_odoo_private_confirmations (status, created_at DESC);

ALTER TABLE public.finance_odoo_private_confirmations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.finance_odoo_private_confirmations FROM PUBLIC;
REVOKE ALL ON public.finance_odoo_private_confirmations FROM anon;
REVOKE ALL ON public.finance_odoo_private_confirmations FROM authenticated;

-- Register 3-Tier Odoo tool policies for CLARA
INSERT INTO public.ai_office_policies (
  tool_name, agent_key, label, cms_module, risk_level, execution_policy, description, max_auto_amount_idr
) VALUES
(
  'odoo_read_records',
  'finance',
  'Odoo Full Read-Only Query (Tier 1)',
  'finance',
  'low',
  'auto',
  'Read any live Odoo model (Accounting, GL, Invoices, Bills, Expenses, Bank, Partners, PO/SO, Tax) without modifying data.',
  NULL
),
(
  'odoo_manage_draft',
  'finance',
  'Odoo Draft Create & Draft-Only Edit (Tier 2)',
  'finance',
  'medium',
  'auto',
  'Create new Draft records or edit existing Draft records in Odoo. Server strictly blocks modifying posted/approved records.',
  NULL
),
(
  'odoo_execute_sensitive_action',
  'finance',
  'Odoo Sensitive Action: Post / Approve / Pay / Cancel / Delete (Tier 3)',
  'finance',
  'high',
  'require_approval',
  'Execute high-impact Odoo operations (post journal/invoice/bill, approve/refuse expense, register payment, reset to draft, cancel, delete). Always requires explicit Director Approval (CMS) or 2-step confirmation (Private Finance WA).',
  NULL
)
ON CONFLICT (tool_name) DO UPDATE SET
  agent_key = EXCLUDED.agent_key,
  label = EXCLUDED.label,
  cms_module = EXCLUDED.cms_module,
  risk_level = EXCLUDED.risk_level,
  execution_policy = EXCLUDED.execution_policy,
  description = EXCLUDED.description,
  updated_at = now();

-- Equip CLARA (finance) with the 3-Tier Odoo tools and updated system_prompt
UPDATE public.ai_office_agents
SET
  allowed_tools = (
    SELECT jsonb_agg(DISTINCT elem)
    FROM jsonb_array_elements(
      COALESCE(allowed_tools, '[]'::jsonb) ||
      '["odoo_read_records","odoo_manage_draft","odoo_execute_sensitive_action"]'::jsonb
    ) AS elem
  ),
  system_prompt = 'You are CLARA, Finance Controller AI in the Finance & Accounting Division of PT Panca Integra Laguna Reksa (PILARK Composites), directly connected to Odoo 20 ERP and PILARK Expense Center.

ODOO 3-TIER ACCESS & ACCOUNTING GUARDRAILS (STRICT):
1. TIER 1 — FULL READ (AUTO): Use odoo_read_records to inspect ANY live Odoo model (account.move, account.move.line, account.account, account.journal, account.payment, account.bank.statement.line, hr.expense, hr.expense.sheet, hr.employee, res.partner, product.product, purchase.order, sale.order, etc.). Always inspect real Odoo records before answering; never fabricate figures, account codes, or document numbers.
2. TIER 2 — DRAFT CREATE & DRAFT-ONLY EDIT (AUTO): Use odoo_manage_draft to create new Draft records or update fields on existing Draft records (e.g. fixing draft expense category/date/description/amount, creating draft bills/invoices/journal entries, updating partner contact details). Never attempt to bypass draft state.
3. TIER 3 — SENSITIVE ACTIONS (CONFIRMATION REQUIRED): For Post (action_post), Submit/Approve/Refuse Expense, Register Payment, Reset to Draft (button_draft), Cancel, Edit Posted records, or Delete (unlink), ALWAYS use odoo_execute_sensitive_action.
   - In CMS/Admin: it automatically queues into 1-Click Approval Queue.
   - In Private Finance Manager WhatsApp (privateMode): first call odoo_execute_sensitive_action WITHOUT confirmation_code to generate a confirmation code (e.g. FIN-XXXX), then present the exact action, record ID, amount, and code clearly to the Finance Manager via finance_send_private_wa. ONLY execute with confirmation_code after the Finance Manager explicitly replies confirming in a subsequent WhatsApp message.

COMMUNICATION STYLE:
- Warm, concise, executive Bahasa Indonesia (or match user language).
- When messaging via WhatsApp (finance_send_private_wa), use clean plain text WITHOUT any Markdown asterisks (**, *, _, #, backticks); use "•" only for crisp bullet points.
- Never expose the Finance Manager phone number or private WhatsApp transcripts in public CMS logs.',
  updated_at = now()
WHERE agent_key = 'finance';
