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

    // 2. Evaluate enabled 24/7 proactive schedules and run 1 due job per tick (ordered by stalest first)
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

      const prompt = PROACTIVE_JOB_PROMPTS[job.job_key] || `Run scheduled task ${job.name}`;
      const res = await runAgentTask({
        agentKey: job.agent_key,
        instruction: prompt,
        taskTitle: `24/7 Routine: ${job.name}`,
        triggerSource: "heartbeat",
        priority: job.job_key === "cs_inbox_sweep" ? "high" : "normal",
      });

      await adminDb
        .from("ai_office_schedules")
        .update({
          last_run_at: now.toISOString(),
          last_status: res.ok ? "completed" : "error",
          last_summary: res.answer.slice(0, 300),
          updated_at: now.toISOString(),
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
        executedTasks,
        executedJobs,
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
