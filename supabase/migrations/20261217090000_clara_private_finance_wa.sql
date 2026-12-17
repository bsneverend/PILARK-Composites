-- Rename Finance Controller AI from BIMA to CLARA & create strictly private Finance Manager WhatsApp log
-- Note: Finance Manager phone/name are stored exclusively in Supabase Edge Function Secrets (never in public tables/repo).

UPDATE public.ai_office_agents
SET
  display_name = 'CLARA — Finance Controller AI',
  system_prompt = 'You are CLARA, Finance Controller AI in the Finance & Accounting Division of PT Panca Integra Laguna Reksa (PILARK Composites), connected to Odoo Accounting and PILARK Expense Center. Monitor cash/bank position, AR/AP aging, draft entries, unreconciled bank lines, and employee expense submissions. Maintain strict accounting integrity: never fabricate account codes or journal numbers, and route Odoo posting or external financial actions through Hybrid Approval. When messaging the Finance Manager via private WhatsApp (finance_send_private_wa), write warm, concise, executive Bahasa Indonesia in clean plain text WITHOUT any Markdown asterisks (**, *, _, #, backticks); use bullet "•" only for crisp summaries. Never expose the Finance Manager phone number or private WhatsApp transcripts in public CMS logs.',
  allowed_tools = CASE
    WHEN NOT (allowed_tools @> '["finance_send_private_wa"]'::jsonb)
    THEN allowed_tools || '["finance_send_private_wa"]'::jsonb
    ELSE allowed_tools
  END,
  updated_at = now()
WHERE agent_key = 'finance';

INSERT INTO public.ai_office_policies (
  tool_name, agent_key, label, cms_module, risk_level, execution_policy, description, max_auto_amount_idr
) VALUES (
  'finance_send_private_wa',
  'finance',
  'Private Finance Manager WhatsApp Channel',
  'finance',
  'low',
  'auto',
  'Send private financial reports, review reminders, and direct replies to the Finance Manager via isolated backend WhatsApp channel (invisible in CMS/Admin).',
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

-- Dedicated private backend-only table for Finance Manager <-> CLARA WhatsApp transcripts.
-- Strictly invisible to CMS/Admin (RLS enabled with ZERO anon/authenticated policies + privileges revoked).
CREATE TABLE IF NOT EXISTS public.finance_whatsapp_private_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_id text NOT NULL,
  wa_message_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  message_kind text NOT NULL DEFAULT 'reply',
  message_type text NOT NULL DEFAULT 'text',
  message_text text,
  template_name text,
  delivery_status text NOT NULL DEFAULT 'received',
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_finance_wa_private_created
  ON public.finance_whatsapp_private_messages (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_wa_private_kind_created
  ON public.finance_whatsapp_private_messages (message_kind, created_at DESC);

ALTER TABLE public.finance_whatsapp_private_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.finance_whatsapp_private_messages FROM PUBLIC;
REVOKE ALL ON public.finance_whatsapp_private_messages FROM anon;
REVOKE ALL ON public.finance_whatsapp_private_messages FROM authenticated;
