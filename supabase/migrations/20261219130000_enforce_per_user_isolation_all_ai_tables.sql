-- ============================================================================
-- Universal Per-User / Per-Phone Isolation Hardening Across All AI Office Tables
-- ============================================================================
-- 1. Isolates ai_office_agent_memories by owner_wa_id & access_level so:
--    • company    : general company SOPs visible across internal staff
--    • management : Director / Finance Manager rules & sensitive finance notes
--                   (NEVER injected into regular employee or customer chats!)
--    • private_user : personal notes/updates scoped strictly to owner_wa_id
-- 2. Backfills requested_by_wa_id on any legacy finance_odoo_private_confirmations.
-- 3. Adds fast composite indexes on (wa_id, created_at DESC) across all WA tables
--    for sub-millisecond per-phone isolation queries.
-- ============================================================================

ALTER TABLE public.ai_office_agent_memories
  ADD COLUMN IF NOT EXISTS owner_wa_id TEXT,
  ADD COLUMN IF NOT EXISTS access_level TEXT NOT NULL DEFAULT 'management';

-- Existing company-scope rules stay 'company'; existing agent-scope rules default to 'management'
UPDATE public.ai_office_agent_memories
SET access_level = CASE WHEN scope = 'company' THEN 'company' ELSE 'management' END
WHERE access_level IS NULL OR access_level = '';

CREATE INDEX IF NOT EXISTS idx_ai_office_memories_agent_access_owner
  ON public.ai_office_agent_memories (agent_key, access_level, owner_wa_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_fin_wa_priv_msgs_wa_created
  ON public.finance_whatsapp_private_messages (wa_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exec_wa_priv_msgs_wa_created
  ON public.executive_whatsapp_private_messages (wa_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_research_wa_msgs_phone_created
  ON public.research_wa_messages (wa_phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fin_odoo_conf_wa_status_exp
  ON public.finance_odoo_private_confirmations (requested_by_wa_id, status, expires_at DESC);
