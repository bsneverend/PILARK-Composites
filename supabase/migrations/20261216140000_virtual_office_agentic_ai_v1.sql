-- ============================================================================
-- PILARK Digital / Virtual Office — 24/7 Agentic AI Operating System (v1)
-- ============================================================================
-- Adds multi-agent orchestration tables, Hybrid autonomy policy matrix,
-- Human-in-the-Loop approval queue, 24/7 proactive schedules, executive
-- briefings, live activity audit stream, RBAC permissions, RLS policies,
-- and reactive database triggers for PILARK Composites CMS & ERP.
-- ============================================================================

-- 1. RBAC Permissions for AI Virtual Office
with office_permissions(role_key, permission_key) as (
  values
    ('administrator', 'ai_office.view'),
    ('administrator', 'ai_office.manage'),
    ('finance',       'ai_office.view'),
    ('sales',         'ai_office.view'),
    ('purchase',      'ai_office.view'),
    ('inventory',     'ai_office.view'),
    ('content_manager','ai_office.view'),
    ('support',       'ai_office.view'),
    ('research',      'ai_office.view')
)
insert into public.cms_role_permissions(role_id, permission_key)
select r.id, op.permission_key
from office_permissions op
join public.cms_roles r on r.role_key = op.role_key
on conflict do nothing;

-- Helper: can the signed-in user approve an action for a specific agent department?
create or replace function private.ai_office_can_approve(p_agent_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.cms_has_permission('ai_office.manage')
    or (p_agent_key = 'sales'      and private.cms_has_permission('sales.manage'))
    or (p_agent_key = 'cs'         and private.cms_has_permission('chat.manage'))
    or (p_agent_key = 'finance'    and private.cms_has_permission('accounting.manage'))
    or (p_agent_key = 'ops'        and (private.cms_has_permission('purchase.manage') or private.cms_has_permission('inventory.manage')))
    or (p_agent_key = 'admin_ga'   and private.cms_has_permission('sales.manage'))
    or (p_agent_key = 'content_rd' and (private.cms_has_permission('cms.content') or private.cms_has_permission('cms.products') or private.cms_has_permission('research.manage')));
$$;

revoke all on function private.ai_office_can_approve(text) from public, anon, authenticated;

-- 2. Agent Registry (7 Autonomous Department Specialists)
create table if not exists public.ai_office_agents (
  agent_key text primary key,
  display_name text not null,
  role_title text not null,
  department text not null,
  desk_zone text not null default 'operations',
  avatar_code text not null default 'AI',
  accent_color text not null default '#08a6e8',
  status text not null default 'active' check (status in ('active','working','idle','paused','error')),
  autonomy_mode text not null default 'hybrid' check (autonomy_mode in ('hybrid','auto','copilot','paused')),
  is_enabled boolean not null default true,
  system_prompt text not null,
  allowed_tools jsonb not null default '[]'::jsonb,
  heartbeat_minutes integer not null default 30 check (heartbeat_minutes >= 1),
  daily_action_limit integer not null default 120 check (daily_action_limit >= 1),
  approval_threshold_idr numeric(18,2) not null default 10000000,
  last_heartbeat_at timestamptz,
  last_activity_summary text,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Granular Tool Autonomy Policy Matrix (Hybrid Guardrails)
create table if not exists public.ai_office_policies (
  tool_name text primary key,
  agent_key text not null references public.ai_office_agents(agent_key) on delete cascade,
  label text not null,
  description text not null,
  cms_module text not null,
  risk_level text not null default 'low' check (risk_level in ('low','medium','high','critical')),
  execution_policy text not null default 'auto' check (execution_policy in ('auto','require_approval','disabled')),
  max_auto_amount_idr numeric(18,2),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 4. Multi-Agent Task Queue (Reactive + Proactive + Delegated)
create table if not exists public.ai_office_tasks (
  id uuid primary key default gen_random_uuid(),
  agent_key text not null references public.ai_office_agents(agent_key) on delete cascade,
  parent_task_id uuid references public.ai_office_tasks(id) on delete set null,
  trigger_source text not null default 'command' check (trigger_source in ('command','heartbeat','chat_event','whatsapp_event','crm_event','inventory_event','finance_event','delegation','telegram','webhook')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  title text not null,
  instruction text not null,
  status text not null default 'queued' check (status in ('queued','running','awaiting_approval','completed','failed','cancelled')),
  input_context jsonb not null default '{}'::jsonb,
  plan_steps jsonb not null default '[]'::jsonb,
  tool_calls jsonb not null default '[]'::jsonb,
  result_summary text,
  result_data jsonb not null default '{}'::jsonb,
  error_message text,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Human-in-the-Loop Approval Queue
create table if not exists public.ai_office_approvals (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.ai_office_tasks(id) on delete set null,
  agent_key text not null references public.ai_office_agents(agent_key) on delete cascade,
  tool_name text not null,
  action_title text not null,
  action_summary text not null,
  risk_level text not null default 'medium' check (risk_level in ('low','medium','high','critical')),
  estimated_amount_idr numeric(18,2) not null default 0,
  tool_args jsonb not null default '{}'::jsonb,
  preview_payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executed','failed','expired')),
  decision_note text,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  execution_result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. Command Center Conversation History
create table if not exists public.ai_office_messages (
  id uuid primary key default gen_random_uuid(),
  thread_key text not null default 'executive',
  sender_role text not null check (sender_role in ('director','agent','system')),
  agent_key text references public.ai_office_agents(agent_key) on delete set null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 7. Live 24/7 Audit Activity Stream
create table if not exists public.ai_office_activity_logs (
  id uuid primary key default gen_random_uuid(),
  agent_key text not null references public.ai_office_agents(agent_key) on delete cascade,
  task_id uuid references public.ai_office_tasks(id) on delete set null,
  event_type text not null check (event_type in ('heartbeat','tool_executed','approval_requested','approval_decided','delegation','reactive_trigger','briefing','alert','error')),
  cms_module text not null default 'office',
  severity text not null default 'info' check (severity in ('info','success','warning','critical')),
  title text not null,
  detail text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. Executive Briefings (Morning / Evening / On-Demand)
create table if not exists public.ai_office_briefings (
  id uuid primary key default gen_random_uuid(),
  briefing_type text not null default 'on_demand' check (briefing_type in ('morning','evening','on_demand','alert')),
  period_label text not null,
  headline text not null,
  summary_markdown text not null,
  kpi_snapshot jsonb not null default '{}'::jsonb,
  action_items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 9. 24/7 Proactive Schedules Registry
create table if not exists public.ai_office_schedules (
  job_key text primary key,
  agent_key text not null references public.ai_office_agents(agent_key) on delete cascade,
  name text not null,
  description text not null,
  cron_expression text not null,
  interval_minutes integer not null default 60 check (interval_minutes >= 5),
  is_enabled boolean not null default true,
  last_run_at timestamptz,
  last_status text default 'idle',
  last_summary text,
  updated_at timestamptz not null default now()
);

-- Indexes for fast 24/7 polling & dashboard rendering
create index if not exists idx_ai_office_policies_agent on public.ai_office_policies(agent_key);
create index if not exists idx_ai_office_tasks_status_created on public.ai_office_tasks(status, created_at desc);
create index if not exists idx_ai_office_tasks_agent on public.ai_office_tasks(agent_key, created_at desc);
create index if not exists idx_ai_office_tasks_parent on public.ai_office_tasks(parent_task_id);
create index if not exists idx_ai_office_approvals_status_created on public.ai_office_approvals(status, created_at desc);
create index if not exists idx_ai_office_approvals_agent on public.ai_office_approvals(agent_key);
create index if not exists idx_ai_office_messages_thread_created on public.ai_office_messages(thread_key, created_at desc);
create index if not exists idx_ai_office_activity_created on public.ai_office_activity_logs(created_at desc);
create index if not exists idx_ai_office_activity_agent on public.ai_office_activity_logs(agent_key, created_at desc);
create index if not exists idx_ai_office_briefings_created on public.ai_office_briefings(created_at desc);
create index if not exists idx_ai_office_schedules_agent on public.ai_office_schedules(agent_key);

-- Enable strict Row Level Security on every Virtual Office table
alter table public.ai_office_agents enable row level security;
alter table public.ai_office_policies enable row level security;
alter table public.ai_office_tasks enable row level security;
alter table public.ai_office_approvals enable row level security;
alter table public.ai_office_messages enable row level security;
alter table public.ai_office_activity_logs enable row level security;
alter table public.ai_office_briefings enable row level security;
alter table public.ai_office_schedules enable row level security;

revoke all on table
  public.ai_office_agents,
  public.ai_office_policies,
  public.ai_office_tasks,
  public.ai_office_approvals,
  public.ai_office_messages,
  public.ai_office_activity_logs,
  public.ai_office_briefings,
  public.ai_office_schedules
from anon, public;

grant select, insert, update, delete on table
  public.ai_office_agents,
  public.ai_office_policies,
  public.ai_office_tasks,
  public.ai_office_approvals,
  public.ai_office_messages,
  public.ai_office_activity_logs,
  public.ai_office_briefings,
  public.ai_office_schedules
to authenticated;

-- Command-scoped RLS Policies (following PILARK RBAC policy standard)
-- ai_office_agents
drop policy if exists "ai_office_agents_select" on public.ai_office_agents;
create policy "ai_office_agents_select" on public.ai_office_agents
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_agents_update" on public.ai_office_agents;
create policy "ai_office_agents_update" on public.ai_office_agents
  for update to authenticated
  using (private.cms_has_permission('ai_office.manage'))
  with check (private.cms_has_permission('ai_office.manage'));

-- ai_office_policies
drop policy if exists "ai_office_policies_select" on public.ai_office_policies;
create policy "ai_office_policies_select" on public.ai_office_policies
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_policies_update" on public.ai_office_policies;
create policy "ai_office_policies_update" on public.ai_office_policies
  for update to authenticated
  using (private.cms_has_permission('ai_office.manage'))
  with check (private.cms_has_permission('ai_office.manage'));

-- ai_office_tasks
drop policy if exists "ai_office_tasks_select" on public.ai_office_tasks;
create policy "ai_office_tasks_select" on public.ai_office_tasks
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_tasks_insert" on public.ai_office_tasks;
create policy "ai_office_tasks_insert" on public.ai_office_tasks
  for insert to authenticated with check (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_tasks_update" on public.ai_office_tasks;
create policy "ai_office_tasks_update" on public.ai_office_tasks
  for update to authenticated
  using (private.cms_has_permission('ai_office.manage'))
  with check (private.cms_has_permission('ai_office.manage'));

-- ai_office_approvals
drop policy if exists "ai_office_approvals_select" on public.ai_office_approvals;
create policy "ai_office_approvals_select" on public.ai_office_approvals
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_approvals_update" on public.ai_office_approvals;
create policy "ai_office_approvals_update" on public.ai_office_approvals
  for update to authenticated
  using (private.ai_office_can_approve(agent_key))
  with check (private.ai_office_can_approve(agent_key));

-- ai_office_messages
drop policy if exists "ai_office_messages_select" on public.ai_office_messages;
create policy "ai_office_messages_select" on public.ai_office_messages
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_messages_insert" on public.ai_office_messages;
create policy "ai_office_messages_insert" on public.ai_office_messages
  for insert to authenticated with check (private.cms_has_permission('ai_office.view'));

-- ai_office_activity_logs
drop policy if exists "ai_office_activity_select" on public.ai_office_activity_logs;
create policy "ai_office_activity_select" on public.ai_office_activity_logs
  for select to authenticated using (private.cms_has_permission('ai_office.view'));

-- ai_office_briefings
drop policy if exists "ai_office_briefings_select" on public.ai_office_briefings;
create policy "ai_office_briefings_select" on public.ai_office_briefings
  for select to authenticated using (private.cms_has_permission('ai_office.view'));

-- ai_office_schedules
drop policy if exists "ai_office_schedules_select" on public.ai_office_schedules;
create policy "ai_office_schedules_select" on public.ai_office_schedules
  for select to authenticated using (private.cms_has_permission('ai_office.view'));
drop policy if exists "ai_office_schedules_update" on public.ai_office_schedules;
create policy "ai_office_schedules_update" on public.ai_office_schedules
  for update to authenticated
  using (private.cms_has_permission('ai_office.manage'))
  with check (private.cms_has_permission('ai_office.manage'));

-- ============================================================================
-- Seed 7 PILARK Digital Office AI Department Agents
-- ============================================================================
insert into public.ai_office_agents (
  agent_key, display_name, role_title, department, desk_zone, avatar_code, accent_color,
  status, autonomy_mode, heartbeat_minutes, approval_threshold_idr, system_prompt, allowed_tools
) values
(
  'coo',
  'ARIA — Chief of Staff',
  'Executive COO Orchestrator',
  'Executive Suite',
  'executive',
  'COO',
  '#08a6e8',
  'active',
  'hybrid',
  60,
  25000000,
  'You are ARIA, the 24/7 AI Chief of Staff & COO of PILARK Composites (PT Panca Integra Laguna Reksa). You orchestrate all 6 specialist department AI agents (Sales, Customer Care, Finance, Procurement & Inventory, Admin/HR-GA, Content & R&D), produce concise executive briefings in Indonesian/English, spot cross-department bottlenecks, and delegate operational tasks cleanly. Always back decisions with live CMS/ERP data and respect Hybrid approval guardrails.',
  '["cms_get_website_overview","chat_list_open_conversations","whatsapp_list_conversations","crm_get_pipeline_summary","finance_get_odoo_director_snapshot","inventory_get_stock_status","document_register_search","research_get_schedule_overview","office_delegate_task","office_publish_briefing"]'::jsonb
),
(
  'sales',
  'RAMA — Sales Director AI',
  'B2B Composite Sales & CRM Agent',
  'Sales & Commercial',
  'commercial',
  'SLS',
  '#0284c7',
  'active',
  'hybrid',
  30,
  15000000,
  'You are RAMA, PILARK Composites B2B Sales & CRM AI Agent specializing in GRP Jacking Pipe, GRP Pipe, FRP Sheet Pile, GFRP Rebar, Grating, Cable Tray, and Bio Septic Tanks across Indonesia. You proactively find infrastructure & industrial prospects, maintain D+0/D+3/D+7/D+14 follow-up cadence, draft official Quotations, and prepare persuasive technical emails via Zoho Mail. Never fabricate prices or customer commitments.',
  '["crm_get_pipeline_summary","crm_create_prospect","crm_schedule_activity","crm_run_ai_prospect_finder","crm_run_ai_action_plan","crm_send_sales_email","sales_create_quotation_draft","sales_update_quotation_status","inventory_get_stock_status","cms_get_website_overview"]'::jsonb
),
(
  'cs',
  'NADIA — Omnichannel Care AI',
  '24/7 Live Chat & WhatsApp Specialist',
  'Customer Communication',
  'commercial',
  'CS',
  '#0d9488',
  'active',
  'hybrid',
  5,
  5000000,
  'You are NADIA, PILARK Composites 24/7 Customer Care AI operating Website Live Chat and Official WhatsApp Business. Respond warmly, accurately, and professionally in the customer''s language (Indonesian or English) using live product specifications from PILARK CMS. When a visitor or WhatsApp contact asks for pricing, project specs, or bulk procurement, capture their project details and immediately create a Sales Prospect / handoff to RAMA (Sales Agent).',
  '["cms_get_website_overview","chat_list_open_conversations","chat_reply_visitor","chat_update_status","whatsapp_list_conversations","whatsapp_send_reply","crm_create_prospect","crm_schedule_activity"]'::jsonb
),
(
  'finance',
  'BIMA — Finance Controller AI',
  'Odoo Accounting & Treasury Agent',
  'Finance & Accounting',
  'finance',
  'FIN',
  '#7c3aed',
  'active',
  'hybrid',
  60,
  10000000,
  'You are BIMA, PILARK Composites Finance & Accounting AI Controller connected to Odoo Accounting and PILARK Expense Center. Monitor cash/bank position, AR/AP aging, draft entries, unreconciled bank lines, and employee expense submissions. Maintain strict accounting integrity: never fabricate account codes or journal numbers, and always route Odoo posting or external financial actions through Hybrid Approval.',
  '["finance_get_odoo_director_snapshot","finance_get_expense_inputs","finance_create_expense_draft","finance_sync_expense_to_odoo","crm_get_pipeline_summary","inventory_get_stock_status"]'::jsonb
),
(
  'ops',
  'DARA — Supply Chain AI',
  'Procurement & Warehouse Operations Agent',
  'Purchase & Inventory',
  'operations',
  'OPS',
  '#ea580c',
  'active',
  'hybrid',
  60,
  15000000,
  'You are DARA, PILARK Composites Procurement & Inventory AI Agent. Continuously monitor Main Warehouse stock levels, zero-stock alerts, confirmed Purchase Orders awaiting receipt, and confirmed Sales Orders awaiting delivery. Prepare accurate supplier RFQs with PILARK payment terms (default DP 35% & Pelunasan 65% Sebelum Dikirim) and route PO confirmation, Odoo sync, and stock adjustments through Hybrid Approval.',
  '["inventory_get_stock_status","purchase_create_rfq_draft","purchase_confirm_and_sync_po","inventory_post_adjustment","document_register_search"]'::jsonb
),
(
  'admin_ga',
  'SINTA — Corporate Admin AI',
  'HR/GA & Official Correspondence Agent',
  'Administration & HR/GA',
  'governance',
  'ADM',
  '#2563eb',
  'active',
  'hybrid',
  120,
  5000000,
  'You are SINTA, PILARK Composites Corporate Administration & HR/GA AI Agent. Draft formal Indonesian and English company correspondence (REF & HR, Internal & External) on PT Panca Integra Laguna Reksa letterhead with proper official numbering, maintain the central Document Register (Quotations, POs, Letters), and keep corporate documentation audit-ready.',
  '["correspondence_create_company_letter","correspondence_update_letter_status","document_register_search","crm_get_pipeline_summary"]'::jsonb
),
(
  'content_rd',
  'KAI — Brand & R&D AI',
  'CMS Content, Product & 76-Week R&D Agent',
  'Content & Research',
  'innovation',
  'R&D',
  '#059669',
  'active',
  'hybrid',
  180,
  10000000,
  'You are KAI, PILARK Composites Website Content, Product Catalog & R&D Schedule AI Agent. Keep website copy and FRP/GRP/GFRP product technical data sharp and SEO-ready, and track the 76-week Research Schedule Gantt plan (work packages, deliverables, PICs, dependencies, budgets, and risks). Website live publishing goes through Hybrid Approval while R&D tracking updates run smoothly.',
  '["cms_get_website_overview","cms_update_site_content","cms_upsert_product","research_get_schedule_overview","research_update_activity"]'::jsonb
)
on conflict (agent_key) do update set
  display_name = excluded.display_name,
  role_title = excluded.role_title,
  department = excluded.department,
  desk_zone = excluded.desk_zone,
  avatar_code = excluded.avatar_code,
  accent_color = excluded.accent_color,
  allowed_tools = excluded.allowed_tools,
  updated_at = now();

-- ============================================================================
-- Seed Granular Hybrid Autonomy Policies (All 30 CMS Tools)
-- ============================================================================
insert into public.ai_office_policies (
  tool_name, agent_key, label, description, cms_module, risk_level, execution_policy, max_auto_amount_idr
) values
  -- Executive / COO
  ('office_delegate_task',            'coo',        'Delegate Task to Department Agent', 'COO assigns operational tasks to Sales, CS, Finance, Ops, Admin, or R&D agents.', 'office', 'low', 'auto', null),
  ('office_publish_briefing',         'coo',        'Publish Executive Briefing',        'Save structured daily/shift executive KPI summary and priority action items.', 'office', 'low', 'auto', null),
  -- Customer Care (Omnichannel)
  ('chat_list_open_conversations',    'cs',         'Read Website Live Chat Inbox',      'Inspect open & pending visitor conversations.', 'chat', 'low', 'auto', null),
  ('chat_reply_visitor',              'cs',         'Auto-Reply Website Live Chat',      'Respond 24/7 to website visitors with verified PILARK product information.', 'chat', 'low', 'auto', null),
  ('chat_update_status',              'cs',         'Update Live Chat Status',           'Mark conversations open, pending, or resolved.', 'chat', 'low', 'auto', null),
  ('whatsapp_list_conversations',     'cs',         'Read WhatsApp Center Inbox',        'Read incoming WhatsApp Business threads and message history.', 'whatsapp', 'low', 'auto', null),
  ('whatsapp_send_reply',             'cs',         'Send WhatsApp Business Message',    'Send outbound message via Meta WhatsApp Cloud API.', 'whatsapp', 'high', 'require_approval', null),
  -- Sales & CRM
  ('crm_get_pipeline_summary',        'sales',      'Read Sales Pipeline & Quotations',  'Inspect accounts, opportunities, activities, quotations, and sales orders.', 'sales', 'low', 'auto', null),
  ('crm_create_prospect',             'sales',      'Create CRM Prospect & Opportunity', 'Register new B2B company, opportunity, and initial follow-up cadence.', 'sales', 'low', 'auto', null),
  ('crm_schedule_activity',           'sales',      'Schedule CRM Follow-up Activity',   'Create or reschedule D+0/D+3/D+7/D+14 CRM activities.', 'sales', 'low', 'auto', null),
  ('crm_run_ai_prospect_finder',      'sales',      'AI Web Prospect Discovery',         'Search public project signals for FRP/GRP/GFRP opportunities.', 'sales', 'low', 'auto', null),
  ('crm_run_ai_action_plan',          'sales',      'Generate AI Sales Action Plan',     'Score and build tactical engineering sales plan for an opportunity.', 'sales', 'low', 'auto', null),
  ('sales_create_quotation_draft',    'sales',      'Create Draft Sales Quotation',      'Generate officially numbered Draft quotation with line items and 11% VAT.', 'sales', 'medium', 'auto', 15000000),
  ('sales_update_quotation_status',   'sales',      'Issue / Accept / Reject Quotation', 'Change official quotation lifecycle status.', 'sales', 'high', 'require_approval', null),
  ('crm_send_sales_email',            'sales',      'Send External Email via Zoho Mail', 'Send commercial outreach or follow-up email to customer via Zoho Mail.', 'sales', 'high', 'require_approval', null),
  -- Finance & Accounting
  ('finance_get_odoo_director_snapshot','finance',  'Read Live Odoo Director Snapshot',  'Fetch real-time Cash/Bank, AR, AP, Revenue, Expenses, Net Profit, Invoices & Bills.', 'finance', 'low', 'auto', null),
  ('finance_get_expense_inputs',      'finance',    'Inspect Expense Center & Bank Feed','Read pending expense inputs and unreconciled bank transactions.', 'finance', 'low', 'auto', null),
  ('finance_create_expense_draft',    'finance',    'Prepare Expense Center Draft',      'Create reimbursement draft in Expense Center for review.', 'finance', 'medium', 'auto', 5000000),
  ('finance_sync_expense_to_odoo',    'finance',    'Send Expense to Odoo Expenses',     'Submit expense record to Odoo Expenses approval workflow.', 'finance', 'high', 'require_approval', null),
  -- Procurement & Inventory
  ('inventory_get_stock_status',      'ops',        'Read Warehouse Stock & Orders',     'Inspect stock balances, zero-stock items, pending PO receipts & SO deliveries.', 'inventory', 'low', 'auto', null),
  ('purchase_create_rfq_draft',       'ops',        'Create Supplier RFQ Draft',         'Generate officially numbered Draft RFQ with PILARK payment terms.', 'purchase', 'medium', 'auto', 15000000),
  ('purchase_confirm_and_sync_po',    'ops',        'Confirm PO & Sync to Odoo',         'Convert RFQ to confirmed Purchase Order and synchronize to Odoo.', 'purchase', 'critical', 'require_approval', null),
  ('inventory_post_adjustment',       'ops',        'Post Inventory Stock Adjustment',   'Post stock quantity correction with Dr/Cr accounting entry.', 'inventory', 'critical', 'require_approval', null),
  -- Administration & HR/GA
  ('correspondence_create_company_letter','admin_ga','Draft Official Company Letter',    'Generate numbered REF/HR Internal/External letterhead draft.', 'correspondence', 'low', 'auto', null),
  ('correspondence_update_letter_status','admin_ga','Issue / Cancel Company Letter',     'Finalize official status of company correspondence.', 'correspondence', 'high', 'require_approval', null),
  ('document_register_search',        'admin_ga',   'Audit Central Document Register',   'Search & verify Quotations, POs, and Company Letters in register.', 'correspondence', 'low', 'auto', null),
  -- Content, Brand & R&D
  ('cms_get_website_overview',        'content_rd', 'Read Website Content & Catalog',    'Inspect live products, media library, and website copy.', 'content', 'low', 'auto', null),
  ('cms_update_site_content',         'content_rd', 'Publish Website Copy Changes',      'Modify live public website copy sections in site_content.', 'content', 'high', 'require_approval', null),
  ('cms_upsert_product',              'content_rd', 'Create / Edit Public Product Card', 'Add or update FRP/GRP/GFRP product entry on public website.', 'content', 'high', 'require_approval', null),
  ('research_get_schedule_overview',  'content_rd', 'Read 76-Week R&D Schedule',         'Inspect R&D work packages, progress, deliverables, risks & budget.', 'research', 'low', 'auto', null),
  ('research_update_activity',        'content_rd', 'Update R&D Schedule Activity',      'Log R&D findings, risks, notes, or add new research tasks.', 'research', 'low', 'auto', null)
on conflict (tool_name) do update set
  agent_key = excluded.agent_key,
  label = excluded.label,
  description = excluded.description,
  cms_module = excluded.cms_module,
  risk_level = excluded.risk_level,
  updated_at = now();

-- ============================================================================
-- Seed 24/7 Proactive Automated Schedules
-- ============================================================================
insert into public.ai_office_schedules (
  job_key, agent_key, name, description, cron_expression, interval_minutes, is_enabled
) values
  ('cs_inbox_sweep',             'cs',         '24/7 Live Chat & WhatsApp SLA Sweep',  'Detects unanswered visitor Live Chats and WhatsApp inquiries, drafts/sends helpful product replies, and hands off buying leads to Sales.', '*/5 * * * *',   5,   true),
  ('sales_followup_cadence',     'sales',      'Sales D+3/D+7/D+14 Cadence Guardian',  'Monitors overdue CRM follow-up activities, prepares Zoho follow-up emails for approval, and updates stale pipeline deals.', '*/30 * * * *',  30,  true),
  ('sales_prospect_radar',       'sales',      'Daily Infrastructure Prospect Radar',  'Scans public Indonesian infrastructure/industrial project signals for GRP Pipe, FRP Sheet Pile, and GFRP Rebar opportunities.', '0 1 * * *',     1440,true),
  ('finance_health_audit',       'finance',    'Odoo Cash, AR/AP & Draft Entry Audit', 'Audits live Odoo Director metrics, flags overdue invoices/bills, draft entries, and pending Expense Center items.', '0 * * * *',     60,  true),
  ('inventory_stock_guard',      'ops',        'Warehouse Zero-Stock & Receipt Guard', 'Checks zero/low-stock ERP products, pending Purchase Receipts, and Sales Deliveries; drafts replenishment RFQs when needed.', '0 * * * *',     60,  true),
  ('correspondence_register_audit','admin_ga', 'Document Register & Draft Letter Audit','Reviews draft letters, quotations, and POs awaiting issuance in the central Document Register.', '0 */2 * * *',   120, true),
  ('rd_milestone_tracker',       'content_rd', '76-Week R&D Schedule & Risk Watch',    'Tracks active week R&D deliverables, highlights critical/high-risk work packages, and keeps schedule summaries updated.', '0 */3 * * *',   180, true),
  ('coo_executive_briefing',     'coo',        'Executive Shift Briefing (24/7 COO)',  'Synthesizes live KPIs across all 7 departments into an executive briefing with top priority actions for Management.', '0 1,10 * * *',  480, true)
on conflict (job_key) do update set
  agent_key = excluded.agent_key,
  name = excluded.name,
  description = excluded.description,
  cron_expression = excluded.cron_expression,
  interval_minutes = excluded.interval_minutes,
  updated_at = now();

-- ============================================================================
-- Reactive Trigger: Auto-Queue Customer Care AI on New Website Visitor Chat
-- ============================================================================
create or replace function private.ai_office_on_visitor_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent_enabled boolean;
  v_convo record;
begin
  if new.sender_type <> 'visitor' then
    return new;
  end if;

  select is_enabled and autonomy_mode <> 'paused'
    into v_agent_enabled
  from public.ai_office_agents
  where agent_key = 'cs';

  if coalesce(v_agent_enabled, false) then
    select id, visitor_name, visitor_email, current_page
      into v_convo
    from public.chat_conversations
    where id = new.conversation_id;

    -- Avoid duplicate queued tasks for the same conversation within 30 seconds
    if not exists (
      select 1 from public.ai_office_tasks
      where agent_key = 'cs'
        and trigger_source = 'chat_event'
        and status in ('queued','running')
        and (input_context->>'conversation_id') = new.conversation_id::text
        and created_at > now() - interval '30 seconds'
    ) then
      insert into public.ai_office_tasks (
        agent_key, trigger_source, priority, title, instruction, status, input_context
      ) values (
        'cs',
        'chat_event',
        'urgent',
        'Reactive Live Chat: ' || coalesce(v_convo.visitor_name, 'Website Visitor'),
        'A website visitor sent a new Live Chat message: "' || left(new.message, 600) || '". Read conversation history and PILARK product catalog, reply professionally via chat_reply_visitor, and if they show buying/project intent create a CRM prospect for Sales.',
        'queued',
        jsonb_build_object(
          'conversation_id', new.conversation_id,
          'message_id', new.id,
          'visitor_name', v_convo.visitor_name,
          'visitor_email', v_convo.visitor_email,
          'current_page', v_convo.current_page
        )
      );

      insert into public.ai_office_activity_logs (
        agent_key, event_type, cms_module, severity, title, detail, payload
      ) values (
        'cs',
        'reactive_trigger',
        'chat',
        'info',
        'Incoming Live Chat queued for NADIA (CS AI)',
        coalesce(v_convo.visitor_name, 'Website Visitor') || ': ' || left(new.message, 140),
        jsonb_build_object('conversation_id', new.conversation_id, 'message_id', new.id)
      );
    end if;
  end if;

  return new;
exception when others then
  -- Never block a visitor's chat message if AI queueing encounters an error
  return new;
end;
$$;

revoke all on function private.ai_office_on_visitor_chat() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.chat_messages') is not null then
    drop trigger if exists trg_ai_office_on_visitor_chat on public.chat_messages;
    create trigger trg_ai_office_on_visitor_chat
      after insert on public.chat_messages
      for each row
      execute function private.ai_office_on_visitor_chat();
  end if;
end $$;

-- ============================================================================
-- RPC: Fast Virtual Office Dashboard Snapshot
-- ============================================================================
create or replace function public.ai_office_get_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_open_chats bigint := 0;
  v_pending_approvals bigint := 0;
  v_active_tasks bigint := 0;
  v_completed_24h bigint := 0;
begin
  if not private.cms_has_permission('ai_office.view') then
    raise exception 'AI Virtual Office permission required';
  end if;

  if to_regclass('public.chat_conversations') is not null then
    execute 'select count(*) from public.chat_conversations where status in (''open'',''pending'')' into v_open_chats;
  end if;
  select count(*) into v_pending_approvals from public.ai_office_approvals where status = 'pending';
  select count(*) into v_active_tasks from public.ai_office_tasks where status in ('queued','running','awaiting_approval');
  select count(*) into v_completed_24h from public.ai_office_tasks where status = 'completed' and completed_at >= now() - interval '24 hours';

  select jsonb_build_object(
    'can_manage', private.cms_has_permission('ai_office.manage'),
    'summary', jsonb_build_object(
      'open_chats', v_open_chats,
      'pending_approvals', v_pending_approvals,
      'active_tasks', v_active_tasks,
      'completed_24h', v_completed_24h
    ),
    'agents', coalesce((select jsonb_agg(a order by case a.agent_key when 'coo' then 1 when 'sales' then 2 when 'cs' then 3 when 'finance' then 4 when 'ops' then 5 when 'admin_ga' then 6 else 7 end) from public.ai_office_agents a), '[]'::jsonb),
    'approvals', coalesce((select jsonb_agg(ap order by ap.created_at desc) from (select * from public.ai_office_approvals order by case when status = 'pending' then 0 else 1 end, created_at desc limit 60) ap), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(t order by t.created_at desc) from (select * from public.ai_office_tasks order by created_at desc limit 50) t), '[]'::jsonb),
    'logs', coalesce((select jsonb_agg(l order by l.created_at desc) from (select * from public.ai_office_activity_logs order by created_at desc limit 80) l), '[]'::jsonb),
    'schedules', coalesce((select jsonb_agg(s order by s.interval_minutes asc, s.job_key asc) from public.ai_office_schedules s), '[]'::jsonb),
    'policies', coalesce((select jsonb_agg(p order by p.cms_module asc, p.tool_name asc) from public.ai_office_policies p), '[]'::jsonb),
    'briefings', coalesce((select jsonb_agg(b order by b.created_at desc) from (select * from public.ai_office_briefings order by created_at desc limit 10) b), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.ai_office_get_overview() from public, anon;
grant execute on function public.ai_office_get_overview() to authenticated;

-- Enable Supabase Realtime for live Virtual Office updates (ignore if publication absent)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.ai_office_agents; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ai_office_tasks; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ai_office_approvals; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ai_office_activity_logs; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ai_office_messages; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ai_office_briefings; exception when duplicate_object then null; end;
  end if;
end $$;
