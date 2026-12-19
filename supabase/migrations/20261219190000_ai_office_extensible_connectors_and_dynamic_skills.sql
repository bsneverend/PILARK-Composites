-- ============================================================================
-- Extensible AI Office Connectors, Schedule Config & Per-User WA Approvals
-- ============================================================================
-- 1. ai_office_custom_connectors: allows AI staff to propose & register new
--    external REST API / webhook integrations with Director/Management approval.
-- 2. requested_by_wa_id on ai_office_approvals: enables seamless per-user
--    WhatsApp approval ("oke setuju / lanjut") isolated strictly by phone!
-- 3. Pre-seeds safe public utility connectors (Open Exchange Rate FX API) as active.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ai_office_custom_connectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  base_url TEXT NOT NULL,
  allowed_methods TEXT[] NOT NULL DEFAULT ARRAY['GET']::TEXT[],
  default_headers JSONB NOT NULL DEFAULT '{}'::JSONB,
  auth_type TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none', 'bearer_env', 'header_env')),
  auth_env_var TEXT,
  auth_header_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'active', 'disabled', 'rejected')),
  proposed_by_agent TEXT,
  approved_by_wa_id TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_office_custom_connectors_status
  ON public.ai_office_custom_connectors (status, connector_key);

ALTER TABLE public.ai_office_approvals
  ADD COLUMN IF NOT EXISTS requested_by_wa_id TEXT;

CREATE INDEX IF NOT EXISTS idx_ai_office_approvals_wa_status
  ON public.ai_office_approvals (requested_by_wa_id, status, created_at DESC);

-- Pre-register safe live FX Exchange Rate connector (read-only public API)
INSERT INTO public.ai_office_custom_connectors (
  connector_key, name, description, base_url, allowed_methods, status, proposed_by_agent, approved_at
)
VALUES (
  'exchange_rate_live',
  'Live Currency Exchange Rate (USD/EUR/CNY/SGD to IDR)',
  'Public live FX rates API for import/export pricing & financial conversion.',
  'https://open.er-api.com/v6/latest',
  ARRAY['GET']::TEXT[],
  'active',
  'system',
  now()
)
ON CONFLICT (connector_key) DO NOTHING;
