// ============================================================================
// PILARK Virtual Office — 24/7 Proactive & Reactive Heartbeat Edge Function
// ============================================================================
// Triggered every 5 minutes by Supabase pg_cron (see supabase/virtual-office-cron.sql)
// or any external uptime scheduler with header:
//   x-ai-office-cron-secret: <AI_OFFICE_CRON_SECRET>
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  createAdminClient,
  notifyDirectorTelegram,
  runAgentTask,
} from "../_shared/ai-office-engine.ts";
import { PROACTIVE_JOB_PROMPTS } from "../_shared/ai-office-jobs.ts";
import { PILARK_TOOLS } from "../_shared/ai-office-tools.ts";
import { fetchExternalComments, publishPostSimultaneous } from "../_shared/social-connectors.ts";
import {
  getExecutiveWaDirectory,
  getFinanceManagerConfig,
  sendPrivateExecutiveWhatsApp,
  sendPrivateFinanceWhatsApp,
} from "../_shared/whatsapp.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ai-office-cron-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function getJakartaParts(date: Date): { dateKey: string; weekday: string; hour: number; minute: number } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday || "Mon",
    hour: Number(parts.hour || 0),
    minute: Number(parts.minute || 0),
  };
}

async function runPrivateFinanceWhatsAppRoutine(
  adminDb: ReturnType<typeof createAdminClient>,
  now: Date,
): Promise<{ action: string; ok?: boolean }> {
  const { phone, name } = getFinanceManagerConfig();
  if (!phone) return { action: "disabled" };

  // Check CLARA (finance agent) is enabled
  const { data: clara } = await adminDb
    .from("ai_office_agents")
    .select("is_enabled, autonomy_mode")
    .eq("agent_key", "finance")
    .maybeSingle();
  if (!clara?.is_enabled || clara.autonomy_mode === "paused") {
    return { action: "agent_paused" };
  }

  // 1. Ensure CLARA's official first introduction has been delivered (1x only)
  const { data: introRows } = await adminDb
    .from("finance_whatsapp_private_messages")
    .select("id, delivery_status, created_at")
    .eq("wa_id", phone)
    .eq("message_kind", "intro")
    .order("created_at", { ascending: false })
    .limit(3);

  const introDelivered = (introRows || []).some((r: any) =>
    ["sent", "delivered", "read"].includes(String(r.delivery_status || "")),
  );

  if (!introDelivered) {
    // Only retry intro attempt every 30 minutes (e.g. while Meta template is still PENDING approval)
    const { data: recentAttempt } = await adminDb
      .from("finance_whatsapp_private_messages")
      .select("created_at")
      .eq("wa_id", phone)
      .eq("message_kind", "intro_attempt")
      .gte("created_at", new Date(now.getTime() - 30 * 60 * 1000).toISOString())
      .limit(1);
    if (recentAttempt && recentAttempt.length > 0) {
      return { action: "intro_pending_cooldown" };
    }
    const introRes = await sendPrivateFinanceWhatsApp(adminDb, { messageKind: "intro" });
    if (!introRes.ok) {
      await adminDb.from("finance_whatsapp_private_messages").insert({
        wa_id: phone,
        direction: "outbound",
        message_kind: "intro_attempt",
        message_type: "system",
        message_text: null,
        delivery_status: "pending_template",
        raw_payload: { meta_code: introRes.meta_code ?? null, error: introRes.error ?? null },
      });
      return { action: "intro_waiting_approval", ok: false };
    }
    return { action: "intro_sent", ok: true };
  }

  const wib = getJakartaParts(now);
  const isWeekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(wib.weekday);
  const minutesNow = wib.hour * 60 + wib.minute;

  if (!isWeekday) {
    // Silent weekend daily sync (Sat & Sun, once per day after 08:30 WIB) so CMS Live Bank Balance stays 365-day live
    if (minutesNow >= 8 * 60 + 30) {
      const startOfWibDay = new Date(`${wib.dateKey}T00:00:00+07:00`).toISOString();
      const { data: todaySnap } = await adminDb
        .from("finance_mandiri_balance_snapshots")
        .select("id")
        .gte("synced_at", startOfWibDay)
        .limit(1);

      if (!todaySnap || todaySnap.length === 0) {
        try {
          const syncOut = (await PILARK_TOOLS.finance_sync_mandiri_zoho_mail.execute(
            { source_mode: "zoho_mail", send_pdf: false },
            {
              adminDb,
              agentKey: "finance",
              supabaseUrl: Deno.env.get("SUPABASE_URL") || "",
              serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
              autonomyMode: "autonomous",
            } as any,
          )) as any;

          // Guarantee today's snapshot exists in finance_mandiri_balance_snapshots
          const { data: afterSnap } = await adminDb
            .from("finance_mandiri_balance_snapshots")
            .select("id")
            .gte("synced_at", startOfWibDay)
            .limit(1);

          if (!afterSnap || afterSnap.length === 0) {
            const parsedBal = Number(syncOut?.kopra_report?.closing_balance_idr);
            let finalBal = Number.isFinite(parsedBal) && parsedBal > 0 ? parsedBal : NaN;
            if (!Number.isFinite(finalBal)) {
              const { data: prevSnap } = await adminDb
                .from("finance_mandiri_balance_snapshots")
                .select("closing_balance_idr")
                .order("synced_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              finalBal = Number(prevSnap?.closing_balance_idr);
            }
            if (Number.isFinite(finalBal)) {
              await adminDb.from("finance_mandiri_balance_snapshots").insert({
                report_date: wib.dateKey,
                company_name: "PT Panca Integra Laguna Reksa",
                opening_balance_idr: finalBal,
                closing_balance_idr: finalBal,
                transaction_count: Number(syncOut?.kopra_report?.transaction_count || 0),
                source_mode: "zoho_mail",
                email_subject: String(syncOut?.matched_email?.subject || syncOut?.latest_empty_mandiri_email?.subject || "Kopra Weekend Silent Sync"),
                mailbox: "finance@pilarkomposit.com",
                synced_at: new Date().toISOString(),
              });
            }
          }
          return { action: "weekend_silent_bank_sync", ok: Boolean(syncOut?.ok) };
        } catch (err) {
          console.error("Weekend silent Mandiri sync error:", err);
          return { action: "weekend_silent_bank_sync", ok: false, error: String(err) };
        }
      }
    }
    return { action: "weekend_standby" };
  }

  // 2. Weekday morning routine report at 08:30 WIB (window 08:30–09:29 WIB, strictly 1x per weekday)
  if (minutesNow >= 8 * 60 + 30 && minutesNow < 9 * 60 + 30) {
    const startOfWibDay = new Date(`${wib.dateKey}T00:00:00+07:00`).toISOString();
    const { data: todayReports } = await adminDb
      .from("finance_whatsapp_private_messages")
      .select("id")
      .eq("wa_id", phone)
      .eq("message_kind", "daily_report")
      .gte("created_at", startOfWibDay)
      .limit(1);

    if (!todayReports || todayReports.length === 0) {
      const res = await runAgentTask({
        agentKey: "finance",
        triggerSource: "finance_private_daily",
        priority: "high",
        privateMode: true,
        executiveWaPhone: phone,
        taskTitle: "Private Daily Finance Morning Report",
        instruction:
          `Tulis update pagi yang hangat dan natural (pukul 08:30 WIB) untuk ${name} (Finance Manager PILARK Composites), persis seperti rekan Finance senior yang mengirim pesan WhatsApp singkat di pagi hari:\n` +
          `1. WAJIB panggil KETIGA tool ini dulu untuk data live lengkap: finance_sync_mandiri_zoho_mail(source_mode="zoho_mail", send_pdf=false), odoo_audit_reimbursements(), dan finance_get_odoo_director_snapshot().\n` +
          `2. Mulai dengan sapaan pagi hangat (mis. "Selamat pagi ${name}, izin update singkat kondisi keuangan pagi ini ya"), lalu rangkum secara padat dan enak dibaca di HP (maks. 820 karakter) dengan angka AKURAT dari ketiga tool tadi:\n` +
          `   • Saldo Riil Bank Mandiri (Kopra Zoho Mail) + info bila email pagi ini 0 transaksi (No record found)\n` +
          `   • Saldo Buku Odoo Bank Mandiri (11120004) & Selisih (Variance) Kopra vs Odoo\n` +
          `   • AR / AP & Draft Vendor Bills\n` +
          `   • Total Draft Reimburse Odoo penuh (jumlah item + total Rp lintas hr.expense & MISC dari odoo_audit_reimbursements — jangan cuma sebut draft CMS lokal!)\n` +
          `3. WAJIB kirim 1 kali via finance_send_private_wa (message_kind="daily_report"). Teks polos rapi TANPA tanda bintang/Markdown (**, *, _, #, backtick), tidak kaku seperti robot, dan tutup dengan tawaran singkat kalau Ibu mau dikirim PDF detailnya.`,
      });
      return { action: "daily_report_sent", ok: res.ok };
    }
  }

  // 3. Weekday working-hours action reminder (10:00–17:00 WIB, max 1x per 4 hours, ONLY if real pending items exist)
  if (minutesNow >= 10 * 60 && minutesNow < 17 * 60) {
    const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString();
    const { data: recentSent } = await adminDb
      .from("finance_whatsapp_private_messages")
      .select("id")
      .eq("wa_id", phone)
      .in("message_kind", ["daily_report", "reminder"])
      .gte("created_at", fourHoursAgo)
      .limit(1);

    if (!recentSent || recentSent.length === 0) {
      const [expPending, bankPending] = await Promise.all([
        adminDb
          .from("odoo_transaction_inputs")
          .select("id")
          .in("status", ["draft", "error"])
          .limit(5),
        adminDb
          .from("bank_transactions")
          .select("id")
          .neq("status", "reconciled")
          .limit(5),
      ]);
      const pendingExpCount = expPending.data?.length || 0;
      const pendingBankCount = bankPending.data?.length || 0;

      if (pendingExpCount > 0 || pendingBankCount > 0) {
        const res = await runAgentTask({
          agentKey: "finance",
          triggerSource: "finance_private_reminder",
          priority: "normal",
          privateMode: true,
          taskTitle: "Private Finance Action Reminder",
          instruction:
            `Terdapat item keuangan yang perlu perhatian (${pendingExpCount} draft/error di Expense Center dan ${pendingBankCount} transaksi bank belum rekonsiliasi). ` +
            `Cek detailnya via finance_get_expense_inputs dan finance_get_odoo_director_snapshot bila perlu, lalu kirim 1 pesan pengingat yang hangat, sopan, dan natural seperti rekan kerja asli ke ${name} via finance_send_private_wa (message_kind="reminder") — contoh gaya: "Halo ${name}, izin mengingatkan sebentar...". ` +
            `Teks polos rapi TANPA tanda bintang/Markdown (**, *, _, #, backtick), maksimal 700 karakter.`,
        });
        return { action: "reminder_sent", ok: res.ok };
      }
    }
  }

  return { action: "standby" };
}

function isAuthorizedCron(req: Request): boolean {
  const expectedSecret = Deno.env.get("AI_OFFICE_CRON_SECRET");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const headerSecret = req.headers.get("x-ai-office-cron-secret") || "";
  const authHeader = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();

  if (expectedSecret && headerSecret === expectedSecret) return true;
  if (serviceKey && authHeader === serviceKey) return true;
  return false;
}

async function checkJobNeedsAi(
  adminDb: ReturnType<typeof createAdminClient>,
  jobKey: string,
): Promise<{ needed: boolean; skipSummary?: string }> {
  try {
    if (jobKey === "social_autopublish_dispatcher") {
      const nowIso = new Date().toISOString();
      const { data: cfg } = await adminDb.from("social_brand_config").select("auto_publish_videos, auto_publish_stories").eq("id", "default").maybeSingle();
      const { data: duePosts } = await adminDb
        .from("social_media_posts")
        .select("*")
        .eq("status", "scheduled")
        .lte("scheduled_at", nowIso)
        .order("scheduled_at", { ascending: true })
        .limit(3);

      if (!duePosts || duePosts.length === 0) {
        return { needed: false, skipSummary: "Antrean publikasi YT/IG/TikTok terpantau — belum ada jadwal yang jatuh tempo." };
      }

      // Deterministic zero-AI-token simultaneous dispatch!
      let dispatched = 0;
      const summaries: string[] = [];
      for (const post of duePosts as Array<Record<string, unknown>>) {
        const isStory = post.content_type === "ig_story";
        if (isStory && cfg?.auto_publish_stories === false) continue;
        if (!isStory && cfg?.auto_publish_videos === false) continue;

        const out = await publishPostSimultaneous(post, adminDb);
        await adminDb
          .from("social_media_posts")
          .update({
            status: out.overallStatus,
            publish_results: out.results,
            published_at: out.overallStatus === "published" || out.overallStatus === "partial" ? new Date().toISOString() : null,
            last_error: Object.values(out.results).find((r) => !r.ok)?.detail || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", post.id);

        await adminDb.from("ai_office_activity_logs").insert({
          agent_key: "social_brand",
          event_type: "tool_executed",
          cms_module: "social",
          severity: out.overallStatus === "published" ? "success" : "warning",
          title: `MAYA Auto-Publish [${post.post_code}]: ${out.overallStatus}`,
          detail: `${post.title} → ${Object.entries(out.results).map(([k, v]) => `${k}:${v.status}`).join(", ")}`,
          payload: out.results,
        });
        dispatched++;
        summaries.push(`${post.post_code}:${out.overallStatus}`);
      }
      return {
        needed: false,
        skipSummary: dispatched > 0 ? `Auto-dispatch ${dispatched} konten (${summaries.join(", ")}).` : "Autopilot publish sedang dijeda di pengaturan.",
      };
    }

    if (jobKey === "social_daily_story_planner") {
      const nowIso = new Date().toISOString();
      const horizonIso = new Date(Date.now() + 36 * 3600 * 1000).toISOString();
      const { data: upcomingStories } = await adminDb
        .from("social_media_posts")
        .select("post_code, scheduled_at")
        .eq("content_type", "ig_story")
        .eq("status", "scheduled")
        .gte("scheduled_at", nowIso)
        .lte("scheduled_at", horizonIso);
      if (upcomingStories && upcomingStories.length >= 1) {
        return {
          needed: false,
          skipSummary: `Jadwal IG Story 36 jam ke depan sudah terisi (${upcomingStories.map((s: { post_code: string }) => s.post_code).join(", ")}) — tidak perlu buat duplikat.`,
        };
      }
      return { needed: true };
    }

    if (jobKey === "social_comment_sweep") {
      const { data: cfg } = await adminDb.from("social_brand_config").select("auto_reply_comments").eq("id", "default").maybeSingle();
      if (cfg?.auto_reply_comments === false) {
        return { needed: false, skipSummary: "Auto-reply komentar sedang dijeda di pengaturan." };
      }
      const fetched = await fetchExternalComments();
      for (const cm of fetched.comments) {
        await adminDb.from("social_media_comments").upsert(
          {
            platform: cm.platform,
            external_comment_id: cm.external_comment_id,
            post_external_id: cm.post_external_id,
            post_title: cm.post_title,
            author_name: cm.author_name,
            author_handle: cm.author_handle,
            comment_text: cm.comment_text,
            status: "pending",
          },
          { onConflict: "platform,external_comment_id", ignoreDuplicates: true },
        );
      }
      const { data: pending } = await adminDb.from("social_media_comments").select("id").eq("status", "pending").limit(5);
      const ytSt = fetched.connectors?.youtube?.status || "unknown";
      const igSt = fetched.connectors?.instagram?.status || "unknown";
      const igErr = fetched.connectors?.instagram?.detail ? ` (${fetched.connectors.instagram.detail})` : "";
      const ytErr = fetched.connectors?.youtube?.detail ? ` (${fetched.connectors.youtube.detail})` : "";
      if (!pending || pending.length === 0) {
        return {
          needed: false,
          skipSummary: `Inbox komentar bersih — YT: ${ytSt}${ytErr} | IG: ${igSt}${igErr}.`,
        };
      }
      return { needed: true };
    }

    if (jobKey === "cs_inbox_sweep") {
      // Check Live Chat: any open/pending conversation whose latest message is from 'visitor'
      const { data: openChats } = await adminDb
        .from("chat_conversations")
        .select("id")
        .in("status", ["open", "pending"])
        .order("updated_at", { ascending: false })
        .limit(20);
      let awaitingChat = 0;
      if (openChats && openChats.length > 0) {
        const ids = openChats.map((c: { id: string }) => c.id);
        const { data: msgs } = await adminDb
          .from("chat_messages")
          .select("conversation_id, sender_type, created_at")
          .in("conversation_id", ids)
          .order("created_at", { ascending: false })
          .limit(120);
        const seen = new Set<string>();
        for (const m of (msgs || []) as Array<{ conversation_id: string; sender_type: string }>) {
          if (seen.has(m.conversation_id)) continue;
          seen.add(m.conversation_id);
          if (m.sender_type === "visitor") awaitingChat++;
        }
      }

      // Check WhatsApp: any inbound message in last 6 hours that is still the latest message
      let awaitingWa = 0;
      const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
      const { data: waConvos } = await adminDb
        .from("whatsapp_conversations")
        .select("id")
        .gte("last_message_at", sixHoursAgo)
        .order("last_message_at", { ascending: false })
        .limit(15);
      if (waConvos && waConvos.length > 0) {
        const waIds = waConvos.map((c: { id: string }) => c.id);
        const { data: waMsgs } = await adminDb
          .from("whatsapp_messages")
          .select("conversation_id, direction, created_at")
          .in("conversation_id", waIds)
          .order("created_at", { ascending: false })
          .limit(80);
        const seenWa = new Set<string>();
        for (const m of (waMsgs || []) as Array<{ conversation_id: string; direction: string }>) {
          if (seenWa.has(m.conversation_id)) continue;
          seenWa.add(m.conversation_id);
          if (m.direction === "inbound") awaitingWa++;
        }
      }

      if (awaitingChat === 0 && awaitingWa === 0) {
        return {
          needed: false,
          skipSummary: "Inbox Live Chat & WhatsApp terkendali — seluruh pesan pelanggan sudah tertangani.",
        };
      }
      return { needed: true };
    }

    if (jobKey === "inventory_stock_guard") {
      const { data: lowBalances } = await adminDb
        .from("inventory_balances")
        .select("product_id, quantity")
        .lte("quantity", 5)
        .limit(5);
      const { data: openPos } = await adminDb
        .from("purchase_orders")
        .select("id")
        .in("status", ["quotation", "sent"])
        .limit(5);
      if ((!lowBalances || lowBalances.length === 0) && (!openPos || openPos.length === 0)) {
        return {
          needed: false,
          skipSummary: "Stok gudang dalam batas aman dan tidak ada antrean RFQ/PO yang tertunda.",
        };
      }
      return { needed: true };
    }

    if (jobKey === "sales_followup_cadence") {
      const { data: opps } = await adminDb
        .from("sales_opportunities")
        .select("id")
        .not("stage", "in", "(won,lost)")
        .limit(5);
      const { data: acts } = await adminDb
        .from("sales_activities")
        .select("id")
        .neq("status", "done")
        .limit(5);
      if ((!opps || opps.length === 0) && (!acts || acts.length === 0)) {
        return {
          needed: false,
          skipSummary: "Pipeline CRM & jadwal follow-up terpantau — siap menindaklanjuti prospek baru.",
        };
      }
      return { needed: true };
    }
  } catch (err) {
    console.warn("Pre-check fallback to AI for", jobKey, err);
  }
  return { needed: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!isAuthorizedCron(req)) {
    return new Response(JSON.stringify({ error: "Unauthorized heartbeat trigger." }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const adminDb = createAdminClient();
  const now = new Date();
  const executedTasks: Array<Record<string, unknown>> = [];
  const executedJobs: Array<Record<string, unknown>> = [];
  const skippedJobs: Array<Record<string, unknown>> = [];

  try {
    // 0. Recover any stale tasks stuck in 'running' for > 5 minutes
    const staleCutoff = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
    await adminDb
      .from("ai_office_tasks")
      .update({ status: "failed", error_message: "Timed out before completion", completed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("status", "running")
      .lt("started_at", staleCutoff);
    await adminDb
      .from("ai_office_agents")
      .update({ status: "active", updated_at: now.toISOString() })
      .eq("status", "working")
      .lt("updated_at", staleCutoff);

    // 1. Drain urgent/queued reactive tasks (up to 3 per 5-minute heartbeat cycle)
    const { data: queuedTasks } = await adminDb
      .from("ai_office_tasks")
      .select("*")
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(3);

    for (const task of queuedTasks || []) {
      const res = await runAgentTask({
        agentKey: task.agent_key,
        instruction: task.instruction,
        taskTitle: task.title,
        triggerSource: task.trigger_source,
        priority: task.priority,
        existingTaskId: task.id,
        inputContext: (task.input_context || {}) as Record<string, unknown>,
      });
      executedTasks.push({ id: task.id, agent: task.agent_key, ok: res.ok, approvals: res.approvalsCreated.length });
    }

    // 2. Evaluate enabled 24/7 proactive schedules and run at most 1 AI job per tick (zero-call pre-checks save Free-Tier quota)
    const { data: schedules } = await adminDb
      .from("ai_office_schedules")
      .select("*")
      .eq("is_enabled", true)
      .order("last_run_at", { ascending: true, nullsFirst: true });

    let jobsRunCount = 0;
    for (const job of schedules || []) {
      if (jobsRunCount >= 1) break;
      const lastRun = job.last_run_at ? new Date(job.last_run_at).getTime() : 0;
      const intervalMs = Math.max(5, Number(job.interval_minutes || 60)) * 60 * 1000;
      if (lastRun > 0 && now.getTime() - lastRun < intervalMs - 15000) continue;

      const precheck = await checkJobNeedsAi(adminDb, job.job_key);
      if (!precheck.needed) {
        await adminDb
          .from("ai_office_schedules")
          .update({
            last_run_at: now.toISOString(),
            last_status: "completed",
            last_summary: precheck.skipSummary || "Standby bersih (0 AI call).",
            updated_at: now.toISOString(),
          })
          .eq("job_key", job.job_key);
        await adminDb
          .from("ai_office_agents")
          .update({
            status: "active",
            last_heartbeat_at: now.toISOString(),
            updated_at: now.toISOString(),
          })
          .eq("agent_key", job.agent_key);
        skippedJobs.push({ job_key: job.job_key, agent: job.agent_key, reason: "zero_call_clean" });
        continue;
      }

      // Guard: skip if this agent already has a task actively running
      const { data: activeTasks } = await adminDb
        .from("ai_office_tasks")
        .select("id")
        .eq("agent_key", job.agent_key)
        .eq("status", "running")
        .limit(1);
      if (activeTasks && activeTasks.length > 0) {
        skippedJobs.push({ job_key: job.job_key, agent: job.agent_key, reason: "agent_already_running" });
        continue;
      }

      // Claim schedule slot BEFORE running AI so a worker timeout never causes 5-minute retry storms
      await adminDb
        .from("ai_office_schedules")
        .update({
          last_run_at: now.toISOString(),
          last_status: "running",
          updated_at: now.toISOString(),
        })
        .eq("job_key", job.job_key);

      const prompt = PROACTIVE_JOB_PROMPTS[job.job_key] || `Run scheduled task ${job.name}`;
      const res = await runAgentTask({
        agentKey: job.agent_key,
        instruction: prompt,
        taskTitle: `24/7 Routine: ${job.name}`,
        triggerSource: "heartbeat",
        priority: job.job_key === "cs_inbox_sweep" ? "high" : "normal",
      });

      const cleanJobSummary = res.answer
        .replace(/(?:^|\s)#{1,6}\s*/g, " ")
        .replace(/\*{1,3}|_{2,}|`+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 260);

      await adminDb
        .from("ai_office_schedules")
        .update({
          last_run_at: new Date().toISOString(),
          last_status: res.ok ? "completed" : "error",
          last_summary: cleanJobSummary,
          updated_at: new Date().toISOString(),
        })
        .eq("job_key", job.job_key);

      executedJobs.push({ job_key: job.job_key, agent: job.agent_key, ok: res.ok, approvals: res.approvalsCreated.length });
      jobsRunCount++;

      if (job.job_key === "coo_executive_briefing" && res.ok) {
        await notifyDirectorTelegram(`<b>📊 PILARK 24/7 Executive Briefing (ARIA COO)</b>\n\n${res.answer.slice(0, 3200)}`);
      }
    }

    // 3. CLARA private Finance Manager WhatsApp routine (strictly privateMode, zero CMS/Admin trace)
    let privateFinanceStatus: { action: string; ok?: boolean } = { action: "skipped" };
    try {
      privateFinanceStatus = await runPrivateFinanceWhatsAppRoutine(adminDb, now);
    } catch (privErr) {
      console.error("Private Finance WA routine error:", privErr);
      privateFinanceStatus = { action: "error", ok: false };
    }

    // 4. SINTA (Admin HR/GA) automatic company meeting WA reminders (H-1 & ~2 hours before)
    let meetingRemindersSent = 0;
    try {
      meetingRemindersSent = await runCompanyMeetingReminders(adminDb, now);
    } catch (mtgErr) {
      console.error("Meeting reminder routine error:", mtgErr);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        ran_at: now.toISOString(),
        reactive_tasks_processed: executedTasks.length,
        proactive_jobs_processed: executedJobs.length,
        proactive_jobs_skipped_zero_call: skippedJobs.length,
        private_finance_wa: privateFinanceStatus.action,
        meeting_reminders_sent: meetingRemindersSent,
        executedTasks,
        executedJobs,
        skippedJobs,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});

async function runCompanyMeetingReminders(
  adminDb: ReturnType<typeof createAdminClient>,
  now: Date,
): Promise<number> {
  const windowEnd = new Date(now.getTime() + 27 * 3600 * 1000).toISOString();
  const { data: meetings, error } = await adminDb
    .from("company_meeting_schedules")
    .select("*")
    .eq("status", "scheduled")
    .gt("meeting_at", now.toISOString())
    .lte("meeting_at", windowEnd)
    .order("meeting_at", { ascending: true })
    .limit(15);
  if (error || !meetings || meetings.length === 0) return 0;

  const wib = getJakartaParts(now);
  const directory = getExecutiveWaDirectory();
  const directorPhone = directory.find((m) => m.role_type === "director")?.phone || "62811230893";
  const dhiegoPhone = directory.find((m) => /dhiego/i.test(m.name || m.short_name))?.phone || "628111618368";
  let sentCount = 0;

  for (const m of meetings) {
    const startMs = new Date(String(m.meeting_at)).getTime();
    const hoursLeft = (startMs - now.getTime()) / (3600 * 1000);
    const fmtDate = new Date(startMs).toLocaleDateString("id-ID", {
      timeZone: "Asia/Jakarta",
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
    const fmtTime = new Date(startMs).toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).replace(":", ".") + " WIB";

    const sendH1 = !m.reminded_h1_at && hoursLeft <= 26 && hoursLeft > 16 && wib.hour >= 7 && wib.hour <= 20;
    const sendSoon = !m.reminded_soon_at && hoursLeft <= 2.25 && hoursLeft > 0.1;
    if (!sendH1 && !sendSoon) continue;

    const label = sendSoon ? "PENGINGAT RAPAT (~2 JAM LAGI)" : "PENGINGAT JADWAL BESOK (H-1)";
    const recipients: Array<{ phone: string; callName: string }> = [];
    if (m.notify_director) recipients.push({ phone: directorPhone, callName: "Pak Bagus" });
    if (m.notify_dhiego) recipients.push({ phone: dhiegoPhone, callName: "Pak Dhiego" });

    for (const r of recipients) {
      const msg =
        `${label}\n` +
        `Halo ${r.callName}, ini Sinta (Admin HR/GA). Mengingatkan agenda kegiatan berikut:\n\n` +
        `• Agenda: ${String(m.title)}\n` +
        `• Waktu: ${fmtDate}, pukul ${fmtTime}\n` +
        (m.location ? `• Lokasi: ${String(m.location)}\n` : "") +
        (m.participants ? `• Peserta: ${String(m.participants)}\n` : "") +
        (m.notes ? `• Catatan: ${String(m.notes)}\n` : "") +
        `\nMohon persiapannya ya Pak. Terima kasih.`;
      await sendPrivateExecutiveWhatsApp(adminDb, {
        waId: r.phone,
        agentKey: "admin_ga",
        message: msg,
      });
      sentCount++;
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (sendH1) patch.reminded_h1_at = new Date().toISOString();
    if (sendSoon) patch.reminded_soon_at = new Date().toISOString();
    await adminDb.from("company_meeting_schedules").update(patch).eq("id", m.id);
  }
  return sentCount;
}

