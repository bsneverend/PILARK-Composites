// ============================================================================
// PILARK Virtual Office — Interactive Agent Command & Approval Edge Function
// ============================================================================
// Endpoints (POST JSON):
//   - { action: "command", agent_key: "coo"|"sales"|..., thread_key, message }
//   - { action: "approve", approval_id, note? }
//   - { action: "reject",  approval_id, note? }
//   - { action: "run_job", job_key }
//   - { action: "process_task", task_id }
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createAdminClient,
  executeApprovedAction,
  getEnvConfig,
  runAgentTask,
} from "../_shared/ai-office-engine.ts";
import { PROACTIVE_JOB_PROMPTS } from "../_shared/ai-office-jobs.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function authenticateCmsUser(req: Request) {
  const { supabaseUrl, anonKey } = getEnvConfig();
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { error: "Missing Authorization bearer token." };

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userRes, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userRes?.user) return { error: "Invalid or expired CMS session." };

  const { data: access, error: accErr } = await userClient.rpc("cms_get_my_access");
  if (accErr) return { error: `Unable to verify permissions: ${accErr.message}` };

  const permissions: string[] = Array.isArray(access?.permissions) ? access.permissions : [];
  if (!permissions.includes("ai_office.view")) {
    return { error: "Your account does not have permission to access PILARK AI Virtual Office." };
  }

  return {
    user: userRes.user,
    token,
    permissions,
    canManage: permissions.includes("ai_office.manage"),
  };
}

function canApproveForAgent(permissions: string[], agentKey: string): boolean {
  if (permissions.includes("ai_office.manage")) return true;
  if (agentKey === "sales" && permissions.includes("sales.manage")) return true;
  if (agentKey === "cs" && permissions.includes("chat.manage")) return true;
  if (agentKey === "finance" && permissions.includes("accounting.manage")) return true;
  if (agentKey === "ops" && (permissions.includes("purchase.manage") || permissions.includes("inventory.manage"))) return true;
  if (agentKey === "admin_ga" && permissions.includes("sales.manage")) return true;
  if (agentKey === "content_rd" && (permissions.includes("cms.content") || permissions.includes("cms.products") || permissions.includes("research.manage"))) return true;
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "POST required" }, 405);

  const auth = await authenticateCmsUser(req);
  if ("error" in auth) return jsonResponse({ error: auth.error }, 401);

  try {
    const body = await req.json();
    const action = String(body?.action || "command");
    const adminDb = createAdminClient();

    if (action === "command") {
      const agentKey = String(body?.agent_key || "coo").trim();
      const message = String(body?.message || "").trim();
      const threadKey = String(body?.thread_key || (agentKey === "coo" ? "executive" : `agent:${agentKey}`));
      if (!message) return jsonResponse({ error: "Command message is required." }, 400);

      // Save Director message
      await adminDb.from("ai_office_messages").insert({
        thread_key: threadKey,
        sender_role: "director",
        agent_key: agentKey,
        content: message,
        created_by: auth.user.id,
      });

      // Load recent conversation history for context
      const { data: recentMsgs } = await adminDb
        .from("ai_office_messages")
        .select("sender_role, content")
        .eq("thread_key", threadKey)
        .order("created_at", { ascending: false })
        .limit(10);

      const history = (recentMsgs || [])
        .reverse()
        .slice(0, -1)
        .map((m: Record<string, unknown>) => ({
          role: (m.sender_role === "director" ? "user" : "model") as "user" | "model",
          text: String(m.content || ""),
        }));

      const result = await runAgentTask({
        agentKey,
        instruction: message,
        taskTitle: message.slice(0, 120),
        triggerSource: "command",
        priority: "high",
        threadHistory: history,
        userJwt: auth.token,
        userId: auth.user.id,
      });

      // Save agent response into Command Center thread
      await adminDb.from("ai_office_messages").insert({
        thread_key: threadKey,
        sender_role: "agent",
        agent_key: agentKey,
        content: result.answer,
        metadata: {
          task_id: result.taskId,
          tool_trace: result.toolTrace,
          approvals_created: result.approvalsCreated,
          ok: result.ok,
        },
      });

      return jsonResponse(result, result.ok ? 200 : 502);
    }

    if (action === "approve") {
      const approvalId = String(body?.approval_id || "").trim();
      const note = body?.note ? String(body.note).slice(0, 500) : null;
      if (!approvalId) return jsonResponse({ error: "approval_id is required." }, 400);

      const { data: ap } = await adminDb.from("ai_office_approvals").select("agent_key").eq("id", approvalId).maybeSingle();
      if (!ap) return jsonResponse({ error: "Approval not found." }, 404);
      if (!canApproveForAgent(auth.permissions, ap.agent_key)) {
        return jsonResponse({ error: "You do not have permission to approve actions for this department." }, 403);
      }

      const out = await executeApprovedAction(approvalId, auth.user.id, note, auth.token);
      return jsonResponse(out, out.ok ? 200 : 400);
    }

    if (action === "reject") {
      const approvalId = String(body?.approval_id || "").trim();
      const note = body?.note ? String(body.note).slice(0, 500) : "Rejected by reviewer";
      if (!approvalId) return jsonResponse({ error: "approval_id is required." }, 400);

      const { data: ap } = await adminDb.from("ai_office_approvals").select("agent_key, action_title, task_id").eq("id", approvalId).maybeSingle();
      if (!ap) return jsonResponse({ error: "Approval not found." }, 404);
      if (!canApproveForAgent(auth.permissions, ap.agent_key)) {
        return jsonResponse({ error: "You do not have permission to reject actions for this department." }, 403);
      }

      const { error } = await adminDb
        .from("ai_office_approvals")
        .update({
          status: "rejected",
          decision_note: note,
          decided_by: auth.user.id,
          decided_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", approvalId)
        .eq("status", "pending");

      if (error) return jsonResponse({ error: error.message }, 400);

      await adminDb.from("ai_office_activity_logs").insert({
        agent_key: ap.agent_key,
        task_id: ap.task_id || null,
        event_type: "approval_decided",
        severity: "info",
        title: `Rejected: ${ap.action_title}`,
        detail: note,
        payload: { approval_id: approvalId, decision: "rejected" },
      });

      return jsonResponse({ ok: true, approval_id: approvalId, status: "rejected" });
    }

    if (action === "run_job") {
      const jobKey = String(body?.job_key || "").trim();
      const { data: job } = await adminDb.from("ai_office_schedules").select("*").eq("job_key", jobKey).maybeSingle();
      if (!job) return jsonResponse({ error: `Unknown schedule job: ${jobKey}` }, 404);

      const prompt = PROACTIVE_JOB_PROMPTS[jobKey] || `Run scheduled proactive check "${job.name}" and report findings.`;
      const result = await runAgentTask({
        agentKey: job.agent_key,
        instruction: prompt,
        taskTitle: `Manual Run: ${job.name}`,
        triggerSource: "heartbeat",
        priority: "high",
        userJwt: auth.token,
        userId: auth.user.id,
      });

      await adminDb
        .from("ai_office_schedules")
        .update({
          last_run_at: new Date().toISOString(),
          last_status: result.ok ? "completed" : "error",
          last_summary: result.answer.slice(0, 300),
          updated_at: new Date().toISOString(),
        })
        .eq("job_key", jobKey);

      return jsonResponse({ ok: result.ok, job_key: jobKey, result });
    }

    if (action === "process_task") {
      const taskId = String(body?.task_id || "").trim();
      const { data: task } = await adminDb.from("ai_office_tasks").select("*").eq("id", taskId).maybeSingle();
      if (!task) return jsonResponse({ error: "Task not found." }, 404);

      const result = await runAgentTask({
        agentKey: task.agent_key,
        instruction: task.instruction,
        taskTitle: task.title,
        triggerSource: task.trigger_source,
        priority: task.priority,
        existingTaskId: task.id,
        inputContext: (task.input_context || {}) as Record<string, unknown>,
        userJwt: auth.token,
        userId: auth.user.id,
      });
      return jsonResponse(result, result.ok ? 200 : 502);
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
