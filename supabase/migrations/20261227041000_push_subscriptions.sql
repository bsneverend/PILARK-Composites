-- ============================================================================
-- PILARK Admin CMS & ERP — Native Web Push Subscriptions (VAPID)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  user_email text,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active_user
  ON public.push_subscriptions (is_active, user_id);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_email
  ON public.push_subscriptions (lower(user_email))
  WHERE user_email IS NOT NULL AND user_email <> '';

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subs_manage_own ON public.push_subscriptions;
CREATE POLICY push_subs_manage_own
  ON public.push_subscriptions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON TABLE public.push_subscriptions FROM anon;
GRANT ALL ON TABLE public.push_subscriptions TO service_role, authenticated;
