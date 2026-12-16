# PILARK Digital / Virtual Office — 24/7 Agentic AI Setup Guide

This guide activates the complete 24/7 Agentic AI Virtual Office on PILARK Composites' live Supabase (`seelqcgjfuuwurslwtgf`) and Cloudflare Pages deployment.

## Architecture Overview

| Layer | Component | Purpose |
|---|---|---|
| **Database & RBAC** | `supabase/migrations/20261216140000_virtual_office_agentic_ai_v1.sql` | 8 Virtual Office tables, 7 AI Department Agents, 31 Hybrid CMS tool policies, 8 proactive 24/7 schedules, Realtime publication, strict RLS, and reactive Live Chat trigger |
| **Interactive API** | `supabase/functions/ai-office-agent` | Handles Command Center chat, COO cross-department delegation, 1-click Approval execution/rejection, and manual "Run Now" triggers |
| **24/7 Heartbeat Daemon** | `supabase/functions/ai-office-heartbeat` | Triggered every 5 minutes by `pg_cron` — drains reactive queue and runs due proactive department patrols |
| **Instant Event Webhook** | `supabase/functions/ai-office-webhook` | Instant response on `chat_messages` DB Webhook + optional Telegram Director Command Bot (`/status`, `/briefing`, `/approvals`, `/approve <id>`) |
| **Admin CMS UI** | `admin.html`, `virtual-office.css`, `virtual-office.js` | Native **✦ AI Virtual Office** HQ inside PILARK Admin Dashboard |

## Step 1 — Apply Database Migration

From the repository root, push the migration to PILARK's Supabase project:

```bash
supabase link --project-ref seelqcgjfuuwurslwtgf
supabase db push
```

Or paste and execute `supabase/migrations/20261216140000_virtual_office_agentic_ai_v1.sql` directly in **Supabase Dashboard → SQL Editor**.

## Step 2 — Configure Edge Function Secrets

In **Supabase Dashboard → Edge Functions → Secrets** (or via CLI):

```bash
supabase secrets set \
  GEMINI_API_KEY="your-gemini-api-key" \
  GEMINI_MODEL="gemini-3-flash-preview" \
  AI_OFFICE_CRON_SECRET="$(openssl rand -hex 24)" \
  AI_OFFICE_WEBHOOK_SECRET="$(openssl rand -hex 24)"
```

*(Optional — for 24/7 Executive Alerts & Director Commands via Telegram)*:

```bash
supabase secrets set \
  TELEGRAM_BOT_TOKEN="your-telegram-bot-token" \
  TELEGRAM_DIRECTOR_CHAT_ID="your-telegram-chat-id" \
  TELEGRAM_WEBHOOK_SECRET="$(openssl rand -hex 24)"
```

## Step 3 — Deploy the 3 Virtual Office Edge Functions

```bash
supabase functions deploy ai-office-agent --no-verify-jwt
supabase functions deploy ai-office-heartbeat --no-verify-jwt
supabase functions deploy ai-office-webhook --no-verify-jwt
```

> Note: `ai-office-agent` performs strict Supabase Auth JWT + `cms_get_my_access` RBAC verification internally, `ai-office-heartbeat` validates `x-ai-office-cron-secret`, and `ai-office-webhook` validates `x-ai-office-webhook-secret` / `x-telegram-bot-api-secret-token`.

## Step 4 — Enable 24/7 Proactive & Reactive Cron (`pg_cron`)

1. Open `supabase/virtual-office-cron.sql`.
2. Replace `<YOUR_AI_OFFICE_CRON_SECRET>` with the exact `AI_OFFICE_CRON_SECRET` set in Step 2.
3. Run it once in **Supabase Dashboard → SQL Editor**.

Your 7 AI Department Agents will now patrol all PILARK CMS modules every 5 minutes, 24/7!

## Step 5 — (Optional) Instant Live Chat Database Webhook & Telegram Bot

- **Instant Live Chat Reply (< 3 seconds):** In **Supabase Dashboard → Database → Webhooks**, create a webhook on table `public.chat_messages` (`INSERT`) pointing to:
  `https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/ai-office-webhook`
  with header `x-ai-office-webhook-secret: <YOUR_AI_OFFICE_WEBHOOK_SECRET>`.
- **Telegram Director Bot:** Register webhook with:
  ```bash
  curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
    -H "Content-Type: application/json" \
    -d '{"url":"https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/ai-office-webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
  ```

## Hybrid Smart Guardrails (Default Policy)

- **Runs Automatically 24/7:** Reading & analyzing all CMS/ERP modules, replying to Website Live Chat, creating CRM Prospects & D+0/D+3/D+7/D+14 follow-up schedules, AI web prospecting, generating Draft Quotations / Draft RFQs / Draft Company Letters / Draft Expenses (within IDR threshold), updating R&D schedule progress, and publishing Executive Briefings.
- **Requires 1-Click Approval in Approval Queue:** Sending external Zoho Mail commercial emails, sending outbound WhatsApp Business messages, issuing/accepting Quotations, confirming Purchase Orders & syncing to Odoo, posting Inventory Stock Adjustments, syncing Expenses to Odoo, issuing final Company Letters, and publishing live Website Copy or Product changes.

Administrators can adjust every agent's autonomy mode (`Hybrid Smart`, `Full Auto`, `Co-Pilot`, `Paused`) and every individual CMS tool policy live in **Admin CMS → ✦ AI Virtual Office → 24/7 Automations & Policies**.
