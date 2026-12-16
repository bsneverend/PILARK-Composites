-- PILARK Digital / Virtual Office RBAC, RLS, & Reactive Trigger tests.
-- Run with: supabase test db

begin;

create extension if not exists pgtap with schema extensions;
select plan(16);

select has_table('public','ai_office_agents','ai_office_agents exists');
select has_table('public','ai_office_policies','ai_office_policies exists');
select has_table('public','ai_office_tasks','ai_office_tasks exists');
select has_table('public','ai_office_approvals','ai_office_approvals exists');
select has_table('public','ai_office_messages','ai_office_messages exists');
select has_table('public','ai_office_activity_logs','ai_office_activity_logs exists');
select has_table('public','ai_office_briefings','ai_office_briefings exists');
select has_table('public','ai_office_schedules','ai_office_schedules exists');

select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in (
     'ai_office_agents','ai_office_policies','ai_office_tasks','ai_office_approvals',
     'ai_office_messages','ai_office_activity_logs','ai_office_briefings','ai_office_schedules'
   ) and c.relrowsecurity),
  8::bigint,
  'all 8 Virtual Office tables have RLS enabled'
);

select is((select count(*) from public.ai_office_agents), 7::bigint, 'all 7 PILARK AI department agents seeded');
select is((select count(*) from public.ai_office_schedules), 8::bigint, 'all 8 24/7 proactive schedules seeded');
select ok((select count(*) from public.ai_office_policies) >= 28, 'all CMS tool autonomy policies seeded');

-- Verify reactive Live Chat trigger automatically queues CS AI task
insert into public.chat_conversations(id, visitor_name, visitor_email, current_page)
values ('00000000-0000-0000-0000-000000000199', 'Budi Proyek', 'budi@kontraktor.co.id', '/product/grp-jacking-pipe');

insert into public.chat_messages(conversation_id, sender_type, message)
values ('00000000-0000-0000-0000-000000000199', 'visitor', 'Halo, kami butuh penawaran GRP Jacking Pipe DN1000 untuk proyek di Jakarta.');

select ok(
  exists (
    select 1 from public.ai_office_tasks
    where agent_key = 'cs'
      and trigger_source = 'chat_event'
      and status = 'queued'
      and (input_context->>'conversation_id') = '00000000-0000-0000-0000-000000000199'
  ),
  'incoming visitor chat automatically queues urgent task for CS agent'
);

-- Verify RBAC isolation
insert into auth.users(id,email,aud,role,email_confirmed_at,created_at,updated_at) values
  ('00000000-0000-0000-0000-000000000101','vo-norole@invalid.local','authenticated','authenticated',now(),now(),now()),
  ('00000000-0000-0000-0000-000000000102','vo-admin@invalid.local','authenticated','authenticated',now(),now(),now()),
  ('00000000-0000-0000-0000-000000000103','vo-sales@invalid.local','authenticated','authenticated',now(),now(),now());

insert into public.cms_user_roles(user_id,role_id)
select v.user_id, r.id
from (values
  ('00000000-0000-0000-0000-000000000102','administrator'),
  ('00000000-0000-0000-0000-000000000103','sales')
) v(user_id,role_key)
join public.cms_roles r on r.role_key = v.role_key;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000101';
select is((select count(*) from public.ai_office_agents), 0::bigint, 'unassigned user cannot read Virtual Office agents');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000103';
select is((select count(*) from public.ai_office_agents), 7::bigint, 'sales role can view Virtual Office agents');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000102';
select is(
  (with updated as (update public.ai_office_agents set autonomy_mode = 'hybrid' where agent_key = 'coo' returning agent_key) select count(*) from updated),
  1::bigint,
  'administrator can update Virtual Office agent configuration'
);

select * from finish();
rollback;
