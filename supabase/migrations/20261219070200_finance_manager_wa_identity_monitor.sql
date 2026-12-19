-- Dedicated WhatsApp identity/encryption-change monitor EXCLUSIVELY for Finance Manager (Ibu Ayu)
CREATE TABLE IF NOT EXISTS public.finance_manager_identity_monitor (
  wa_id TEXT PRIMARY KEY,
  contact_label TEXT NOT NULL DEFAULT 'Finance Manager',
  trusted_identity_key_hash TEXT,
  last_seen_identity_key_hash TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_baseline' CHECK (status IN ('awaiting_baseline', 'trusted', 'changed_alert')),
  block_on_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  change_count INTEGER NOT NULL DEFAULT 0,
  first_captured_at TIMESTAMPTZ,
  last_verified_at TIMESTAMPTZ,
  last_changed_at TIMESTAMPTZ,
  last_change_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_manager_identity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  previous_hash TEXT,
  new_hash TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fm_identity_events_created
  ON public.finance_manager_identity_events (created_at DESC);

ALTER TABLE public.finance_manager_identity_monitor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_manager_identity_events ENABLE ROW LEVEL SECURITY;

-- Service-role only (never readable/writable from public/anon/regular CMS clients)
REVOKE ALL ON TABLE public.finance_manager_identity_monitor FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.finance_manager_identity_events FROM PUBLIC, anon, authenticated;
