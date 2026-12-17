-- ============================================================================
-- PILARK Virtual Office — Service-Role-Only OAuth Token Vault (TikTok Auto-Refresh)
-- ============================================================================
-- Stores OAuth access/refresh tokens exchanged via Login Kit inside Edge Functions.
-- RLS is enabled with NO client/authenticated policies so tokens are NEVER readable
-- from the browser — only Edge Functions using SUPABASE_SERVICE_ROLE_KEY can access.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.social_oauth_tokens (
  platform text PRIMARY KEY CHECK (platform IN ('tiktok', 'youtube', 'instagram')),
  access_token text NOT NULL,
  refresh_token text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  open_id text,
  scope text,
  creator_username text,
  creator_nickname text,
  creator_avatar_url text,
  creator_info jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.social_oauth_tokens ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke direct client access; service_role bypasses RLS.
REVOKE ALL ON public.social_oauth_tokens FROM anon, authenticated;
