-- ============================================================================
-- PILARK Management — Strictly Private Multi-Agent Executive WhatsApp Channel
-- ============================================================================
-- Backend-only tables (RLS enabled, ALL access revoked from anon/authenticated)
-- so real PILARK management can privately chat with all 8 AI Employees via
-- PILARK's official WhatsApp number without ANY transcript or phone number
-- ever appearing in WhatsApp Center, Live Chat, Expense Center, or Command HQ.
-- (Reimbursement receipts & reimbursement chats are explicitly routed to
-- Expense Center separately.)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.executive_whatsapp_private_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_id text NOT NULL,
  wa_message_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  agent_key text,
  message_type text NOT NULL DEFAULT 'text',
  message_text text,
  delivery_status text NOT NULL DEFAULT 'received',
  raw_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exec_wa_priv_msg_wa_created
  ON public.executive_whatsapp_private_messages (wa_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.executive_whatsapp_sessions (
  wa_id text PRIMARY KEY,
  active_agent_key text NOT NULL DEFAULT 'coo',
  last_switched_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.executive_whatsapp_private_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.executive_whatsapp_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.executive_whatsapp_private_messages FROM anon, authenticated;
REVOKE ALL ON TABLE public.executive_whatsapp_sessions FROM anon, authenticated;
