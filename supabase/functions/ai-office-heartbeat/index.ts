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
import { fetchExternalComments, publishPostSimultaneous } from "../_shared/social-connectors.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ai-office-cron-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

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

    return new Response(
      JSON.stringify({
        ok: true,
        ran_at: now.toISOString(),
        reactive_tasks_processed: executedTasks.length,
        proactive_jobs_processed: executedJobs.length,
        proactive_jobs_skipped_zero_call: skippedJobs.length,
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
