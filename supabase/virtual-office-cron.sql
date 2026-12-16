-- ============================================================================
-- PILARK Virtual Office 24/7 Heartbeat Cron Setup (Supabase pg_cron + pg_net)
-- ============================================================================
-- Run this ONCE in Supabase Dashboard → SQL Editor AFTER deploying:
--   1. Migration 20261216140000_virtual_office_agentic_ai_v1.sql
--   2. Edge Function: ai-office-heartbeat
--   3. Edge Function Secret: AI_OFFICE_CRON_SECRET
--
-- Replace <YOUR_AI_OFFICE_CRON_SECRET> below with the exact value saved in
-- Supabase Edge Function Secrets (AI_OFFICE_CRON_SECRET).
-- ============================================================================

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Remove old schedule if re-running
select cron.unschedule('pilark-virtual-office-heartbeat-5m')
where exists (select 1 from cron.job where jobname = 'pilark-virtual-office-heartbeat-5m');

-- Invoke ai-office-heartbeat every 5 minutes, 24 hours a day, 7 days a week
select cron.schedule(
  'pilark-virtual-office-heartbeat-5m',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/ai-office-heartbeat',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-ai-office-cron-secret', '<YOUR_AI_OFFICE_CRON_SECRET>'
    ),
    body := jsonb_build_object('source', 'pg_cron', 'triggered_at', now()),
    timeout_milliseconds := 55000
  );
  $$
);

-- Verify scheduled job
select jobid, jobname, schedule, active from cron.job where jobname = 'pilark-virtual-office-heartbeat-5m';
