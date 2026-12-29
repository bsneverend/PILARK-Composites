// ============================================================================
// PILARK Virtual Office — Multi-Agent Gemini ReAct & Hybrid Guardrail Engine
// ============================================================================

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { PILARK_TOOLS, type ToolContext } from "./ai-office-tools.ts";
import { callMultiBrainLlm } from "./ai-office-llm.ts";

export interface AgentRow {
  agent_key: string;
  display_name: string;
  role_title: string;
  department: string;
  status: string;
  autonomy_mode: "hybrid" | "auto" | "copilot" | "paused";
  is_enabled: boolean;
  system_prompt: string;
  allowed_tools: string[];
  approval_threshold_idr: number;
}

export interface PolicyRow {
  tool_name: string;
  agent_key: string;
  label: string;
  cms_module: string;
  risk_level: "low" | "medium" | "high" | "critical";
  execution_policy: "auto" | "require_approval" | "disabled";
  max_auto_amount_idr: number | null;
}

export interface RunAgentOptions {
  agentKey: string;
  instruction: string;
  triggerSource?: string;
  priority?: string;
  taskTitle?: string;
  existingTaskId?: string | null;
  parentTaskId?: string | null;
  threadHistory?: Array<{ role: "user" | "model"; text: string }>;
  inputContext?: Record<string, unknown>;
  userJwt?: string;
  userId?: string | null;
  depth?: number;
  privateMode?: boolean;
  executiveWaPhone?: string;
  executiveName?: string;
  executiveFullName?: string;
  executiveOdooEmployeeId?: number | null;
  executiveIsManagement?: boolean;
  researchTeamMember?: {
    id?: string | null;
    name: string;
    role: string;
    phone: string;
    canEdit: boolean;
  } | null;
  mediaAttachment?: {
    base64: string;
    mimeType: string;
    filename?: string | null;
  } | null;
}

export interface RunAgentResult {
  ok: boolean;
  taskId: string | null;
  agentKey: string;
  agentName: string;
  answer: string;
  toolTrace: Array<{
    tool: string;
    status: "executed" | "queued_for_approval" | "blocked" | "error";
    approval_id?: string;
    summary?: string;
  }>;
  approvalsCreated: Array<{ id: string; tool_name: string; action_title: string; risk_level: string }>;
  llmProvider?: "groq" | "beastfarmer" | "gemini";
  llmModel?: string;
  llmAttempts?: string[];
  error?: string;
}

const DEFAULT_FREE_TIER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-3-flash-preview",
];

export function getEnvConfig() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const geminiApiKey = Deno.env.get("GEMINI_API_KEY") || "";
  const configured = (Deno.env.get("GEMINI_MODEL") || "").trim();
  const geminiModels = Array.from(
    new Set([
      ...(configured ? configured.split(",").map((m) => m.trim()).filter(Boolean) : []),
      ...DEFAULT_FREE_TIER_MODELS,
    ]),
  );
  const geminiModel = geminiModels[0];
  return { supabaseUrl, serviceRoleKey, anonKey, geminiApiKey, geminiModel, geminiModels };
}

class GeminiTransientError extends Error {
  readonly isQuotaOrDemand: boolean;
  constructor(message: string, isQuotaOrDemand = true) {
    super(message);
    this.name = "GeminiTransientError";
    this.isQuotaOrDemand = isQuotaOrDemand;
  }
}

async function aiJudgeNeedsToolExecution(opts: {
  userMessage: string;
  draftReply: string;
  availableTools: string[];
  geminiApiKey: string;
}): Promise<boolean> {
  const prompt =
    `You are a strict action-integrity verifier for a corporate AI office.\n` +
    `NO tools have been executed yet in this turn.\n` +
    `Available tools include: ${opts.availableTools.slice(0, 28).join(", ")}.\n\n` +
    `User message:\n"""${opts.userMessage.slice(0, 600)}"""\n\n` +
    `Assistant draft reply (produced WITHOUT calling any tool):\n"""${opts.draftReply.slice(0, 700)}"""\n\n` +
    `Does the draft reply:\n` +
    `- promise/defer an action (checking data/email/web, searching, coordinating, messaging a colleague, creating/editing/deleting records, sending a file/report), OR\n` +
    `- falsely claim an action/check was already performed when NO tool ran?\n` +
    `Answer FALSE for normal greetings, casual chat, apologies, asking a genuine clarifying question, or honestly saying something is unavailable.\n` +
    `Reply ONLY valid JSON: {"needs_tool":true} or {"needs_tool":false}`;

  // 1. Sub-second Groq judge (tiny ~220 token prompt -> always fits Groq 8K TPM!)
  const groqKey = (Deno.env.get("GROQ_API_KEY") || "").trim();
  if (groqKey) {
    for (const model of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]) {
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            temperature: 0,
            max_tokens: 40,
            response_format: { type: "json_object" },
            ...(/^openai\/gpt-oss/i.test(model) ? { reasoning_effort: "low" } : {}),
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) continue;
        const data = await res.json().catch(() => ({}));
        const txt = String((data as any)?.choices?.[0]?.message?.content || "").trim();
        const parsed = JSON.parse(txt);
        return parsed?.needs_tool === true;
      } catch {
        // fallback to next model / Gemini
      }
    }
  }

  // 2. Gemini Flash-Lite fallback
  if (opts.geminiApiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(opts.geminiApiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 40,
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel: "minimal" },
            },
          }),
          signal: AbortSignal.timeout(4500),
        },
      );
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const txt = String((data as any)?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
        const parsed = JSON.parse(txt.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
        return parsed?.needs_tool === true;
      }
    } catch {
      // fail open (do not block chat if judge times out)
    }
  }

  return false;
}

async function callGeminiWithFallback(
  geminiApiKey: string,
  models: string[],
  payload: Record<string, unknown>,
  exhaustedModels: Set<string>,
  preferredThinking: "minimal" | "low" = "low",
): Promise<{ data: Record<string, unknown>; modelUsed: string }> {
  let lastErrorMsg = "Gemini API unavailable";
  let sawQuota = false;
  let sawHighDemand = false;

  for (let pass = 0; pass < 2; pass++) {
    let hadRetryableInPass = false;
    const candidates = models.filter((m) => !exhaustedModels.has(m));
    if (candidates.length === 0) break;

    for (const model of candidates) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
      const modelPayload: Record<string, unknown> = { ...payload };
      if (/^gemini-3/i.test(model)) {
        const gc = { ...((payload.generationConfig as Record<string, unknown>) || {}) };
        if (!gc.thinkingConfig) {
          const supportsMinimal = /flash-lite|gemini-3-flash/i.test(model);
          gc.thinkingConfig = { thinkingLevel: preferredThinking === "minimal" && supportsMinimal ? "minimal" : "low" };
        }
        modelPayload.generationConfig = gc;
      }
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(modelPayload),
          signal: AbortSignal.timeout(12000),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return { data: data as Record<string, unknown>, modelUsed: model };
        }

        const errMsg = String((data as Record<string, { message?: string }>)?.error?.message || `HTTP ${res.status}`);
        lastErrorMsg = `[${model}] ${errMsg}`;

        const isInvalidKey = /api key not valid|invalid api key/i.test(errMsg);
        const isUnavailableModel = !isInvalidKey && res.status !== 429 && (
          res.status === 404 ||
          /not found|not supported|deprecated|no longer available|not available|free tier|billing/i.test(errMsg)
        );
        const isDailyQuota = res.status === 429 && /per day|free_tier_requests|limit:\s*0|GenerateRequestsPerDay/i.test(errMsg);
        const isRateLimit = res.status === 429 || /quota|rate limit|resource exhausted/i.test(errMsg);
        const isOverloaded = res.status === 503 || res.status === 500 || /high demand|overloaded|unavailable|try again/i.test(errMsg);

        if (isUnavailableModel) {
          exhaustedModels.add(model);
          continue;
        }
        if (isDailyQuota) {
          sawQuota = true;
          exhaustedModels.add(model);
          continue;
        }
        if (isRateLimit) {
          sawQuota = true;
          hadRetryableInPass = true;
          continue;
        }
        if (isOverloaded) {
          sawHighDemand = true;
          hadRetryableInPass = true;
          continue;
        }

        // Genuine non-quota error (e.g. invalid API key 400/403)
        throw new Error(errMsg);
      } catch (err) {
        const isTimeoutOrNet = err instanceof Error && (
          err.name === "TimeoutError" ||
          err.name === "AbortError" ||
          /fetch|network|timeout|abort|signal/i.test(err.message)
        );
        if (!isTimeoutOrNet) {
          throw err;
        }
        sawHighDemand = true;
        lastErrorMsg = `[${model}] ${err instanceof Error ? err.message : String(err)}`;
        hadRetryableInPass = true;
      }
    }

    if (pass === 0 && hadRetryableInPass) {
      await new Promise((r) => setTimeout(r, 900));
    } else {
      break;
    }
  }

  if (sawQuota && !sawHighDemand) {
    throw new GeminiTransientError(
      "Kapasitas pemrosesan AI sementara sedang penuh. Tugas akan dilanjutkan otomatis pada siklus berikutnya.",
      true,
    );
  }
  if (sawHighDemand) {
    throw new GeminiTransientError(
      "Layanan pemrosesan AI sedang padat sementara. Sistem akan mencoba ulang otomatis pada siklus berikutnya.",
      true,
    );
  }
  throw new GeminiTransientError(`Kendala koneksi layanan AI: ${lastErrorMsg.slice(0, 160)}`, true);
}

export function createAdminClient(): SupabaseClient {
  const { supabaseUrl, serviceRoleKey } = getEnvConfig();
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function notifyDirectorTelegram(text: string): Promise<void> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_DIRECTOR_CHAT_ID");
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 3900),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
  } catch (err) {
    console.warn("Telegram notification skipped:", err);
  }
}

async function logActivity(
  adminDb: SupabaseClient,
  entry: {
    agent_key: string;
    task_id?: string | null;
    event_type: string;
    cms_module?: string;
    severity?: string;
    title: string;
    detail?: string;
    payload?: Record<string, unknown>;
  },
) {
  await adminDb.from("ai_office_activity_logs").insert({
    agent_key: entry.agent_key,
    task_id: entry.task_id || null,
    event_type: entry.event_type,
    cms_module: entry.cms_module || "office",
    severity: entry.severity || "info",
    title: entry.title.slice(0, 220),
    detail: entry.detail ? entry.detail.slice(0, 1200) : null,
    payload: entry.payload || {},
  });
}

function shouldRequireApproval(
  agent: AgentRow,
  policy: PolicyRow | undefined,
  estimatedAmountIdr: number,
): { decision: "auto" | "require_approval" | "disabled"; reason: string } {
  const isReadOnlyTool = policy?.risk_level === "low" && policy?.execution_policy === "auto" &&
    /(_get_|_list_|_search|_overview|_snapshot|_status|_finder|_action_plan)/.test(policy.tool_name);

  if (policy?.execution_policy === "disabled") {
    return { decision: "disabled", reason: "Tool disabled by administrator policy." };
  }
  if (isReadOnlyTool) {
    return { decision: "auto", reason: "Read-only CMS inspection tool." };
  }
  if (agent.autonomy_mode === "paused" || !agent.is_enabled) {
    return { decision: "disabled", reason: "Agent is currently paused." };
  }
  if (agent.autonomy_mode === "copilot") {
    return { decision: "require_approval", reason: "Agent is running in Co-Pilot (Draft/Approval First) mode." };
  }
  if (policy?.execution_policy === "require_approval") {
    return { decision: "require_approval", reason: `Hybrid policy requires approval for ${policy.label}.` };
  }
  const toolCap = policy?.max_auto_amount_idr != null ? Number(policy.max_auto_amount_idr) : null;
  const agentCap = Number(agent.approval_threshold_idr || 0);
  if (estimatedAmountIdr > 0) {
    if (toolCap !== null && estimatedAmountIdr > toolCap) {
      return {
        decision: "require_approval",
        reason: `Estimated value Rp${estimatedAmountIdr.toLocaleString("id-ID")} exceeds tool auto-limit Rp${toolCap.toLocaleString("id-ID")}.`,
      };
    }
    if (agent.autonomy_mode === "hybrid" && agentCap > 0 && estimatedAmountIdr > agentCap) {
      return {
        decision: "require_approval",
        reason: `Estimated value Rp${estimatedAmountIdr.toLocaleString("id-ID")} exceeds agent Hybrid threshold Rp${agentCap.toLocaleString("id-ID")}.`,
      };
    }
  }
  return { decision: "auto", reason: "Authorized under Hybrid 24/7 policy." };
}

export async function runAgentTask(opts: RunAgentOptions): Promise<RunAgentResult> {
  const { supabaseUrl, serviceRoleKey, anonKey, geminiApiKey, geminiModels } = getEnvConfig();
  const adminDb = createAdminClient();
  const depth = opts.depth ?? 0;

  const hasAnyLlmKey = Boolean(
    geminiApiKey ||
      (Deno.env.get("GROQ_API_KEY") || "").trim() ||
      (Deno.env.get("BEASTFARMER_API_KEY") || "").trim(),
  );
  if (!hasAnyLlmKey) {
    return {
      ok: false,
      taskId: opts.existingTaskId || null,
      agentKey: opts.agentKey,
      agentName: opts.agentKey,
      answer: "Belum ada API key LLM (GROQ_API_KEY / BEASTFARMER_API_KEY / GEMINI_API_KEY) yang dikonfigurasi pada Supabase Edge Function Secrets.",
      toolTrace: [],
      approvalsCreated: [],
      error: "LLM API key missing",
    };
  }

  const isPrivate = Boolean(opts.privateMode);
  const isExternalCustomerChannel =
    opts.triggerSource === "whatsapp_event" || opts.triggerSource === "chat_event";
  const isExecPrivateChannel = isPrivate && opts.triggerSource === "executive_private_wa" && Boolean(opts.executiveWaPhone);
  const isResearchTeamChannel =
    opts.triggerSource === "research_team_wa" || Boolean(opts.researchTeamMember?.phone);
  const isManagementPrivilege =
    opts.triggerSource === "finance_private_wa" ||
    opts.triggerSource === "command" ||
    opts.triggerSource === "telegram" ||
    (Boolean(opts.executiveWaPhone) && opts.executiveIsManagement !== false);
  const callerWaPhone = String(opts.executiveWaPhone || opts.researchTeamMember?.phone || "")
    .replace(/\D+/g, "")
    .replace(/^0/, "62");

  // Single parallel round-trip for agent config, tool policies, and memories (saves 1 full DB RTT on every message!)
  const [{ data: agentData, error: agentErr }, { data: policyRows }, { data: rawMemoryRows }] = await Promise.all([
    adminDb
      .from("ai_office_agents")
      .select("*")
      .eq("agent_key", opts.agentKey)
      .single(),
    adminDb.from("ai_office_policies").select("*"),
    isExternalCustomerChannel
      ? Promise.resolve({ data: [] as Record<string, unknown>[] })
      : adminDb
          .from("ai_office_agent_memories")
          .select("memory_key, category, scope, access_level, owner_wa_id, content, taught_by, updated_at")
          .eq("is_active", true)
          .or(`agent_key.eq.${opts.agentKey},scope.eq.company`)
          .order("updated_at", { ascending: false })
          .limit(40),
  ]);

  if (agentErr || !agentData) {
    return {
      ok: false,
      taskId: opts.existingTaskId || null,
      agentKey: opts.agentKey,
      agentName: opts.agentKey,
      answer: `Agent "${opts.agentKey}" tidak ditemukan.`,
      toolTrace: [],
      approvalsCreated: [],
      error: agentErr?.message || "Agent not found",
    };
  }
  const agent = agentData as AgentRow;

  if (!agent.is_enabled || agent.autonomy_mode === "paused") {
    return {
      ok: false,
      taskId: opts.existingTaskId || null,
      agentKey: agent.agent_key,
      agentName: agent.display_name,
      answer: `${agent.display_name} sedang dalam status Paused. Aktifkan kembali di Virtual Office Floor untuk menjalankan tugas.`,
      toolTrace: [],
      approvalsCreated: [],
      error: "Agent paused",
    };
  }

  // Create or update task record (skipped in privateMode so private WA never appears in CMS/Admin)
  let taskId = isPrivate ? null : (opts.existingTaskId || null);
  if (!isPrivate && !taskId) {
    const [{ data: newTask }] = await Promise.all([
      adminDb
        .from("ai_office_tasks")
        .insert({
          agent_key: agent.agent_key,
          parent_task_id: opts.parentTaskId || null,
          trigger_source: opts.triggerSource || "command",
          priority: opts.priority || "normal",
          title: (opts.taskTitle || opts.instruction).slice(0, 160),
          instruction: opts.instruction.slice(0, 6000),
          status: "running",
          input_context: opts.inputContext || {},
          created_by: opts.userId || null,
          started_at: new Date().toISOString(),
        })
        .select("id")
        .single(),
      adminDb
        .from("ai_office_agents")
        .update({ status: "working", updated_at: new Date().toISOString() })
        .eq("agent_key", agent.agent_key),
    ]);
    taskId = newTask?.id || null;
  } else if (!isPrivate && taskId) {
    await Promise.all([
      adminDb
        .from("ai_office_tasks")
        .update({ status: "running", started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", taskId),
      adminDb
        .from("ai_office_agents")
        .update({ status: "working", updated_at: new Date().toISOString() })
        .eq("agent_key", agent.agent_key),
    ]);
  }

  // Strictly isolate loaded memories by privilege & owner_wa_id (zero cross-user leakage!)
  const memoryRows = (rawMemoryRows || []).filter((m: Record<string, unknown>) => {
    const lvl = String(m.access_level || (m.scope === "company" ? "company" : "management"));
    const owner = String(m.owner_wa_id || "").replace(/\D+/g, "").replace(/^0/, "62");
    if (isExternalCustomerChannel) return false;
    if (isManagementPrivilege) {
      // Directors & Finance Manager see company rules, management rules, and private notes relevant to oversight
      return true;
    }
    // Non-management employees & R&D engineers ONLY see company-wide rules OR their own private_user memories!
    if (lvl === "company") return true;
    if (lvl === "private_user" && callerWaPhone && owner === callerWaPhone) return true;
    return false;
  }).slice(0, 30);

  const policyMap = new Map<string, PolicyRow>();
  for (const p of (policyRows || []) as PolicyRow[]) policyMap.set(p.tool_name, p);

  const baseAllowed = Array.isArray(agent.allowed_tools) ? [...agent.allowed_tools] : [];
  const isInternalOperationalEmployee = isExecPrivateChannel && !isManagementPrivilege;
  const canUsePrivateOdooAttachments =
    isPrivate &&
    isManagementPrivilege &&
    ["finance", "ops", "sales", "admin_ga", "coo"].includes(agent.agent_key);
  const canUseExecutiveFinanceReport =
    isPrivate &&
    isManagementPrivilege &&
    ["finance", "coo"].includes(agent.agent_key);
  const canUseUniversalVisualReport =
    isPrivate &&
    agent.agent_key !== "finance" &&
    (isManagementPrivilege || (isResearchTeamChannel && agent.agent_key === "content_rd"));
  const canUseCustomPdf =
    isPrivate &&
    (isManagementPrivilege || (isResearchTeamChannel && agent.agent_key === "content_rd"));
  const canMessageTeamMember =
    isPrivate &&
    (Boolean(opts.executiveWaPhone) ||
      opts.triggerSource === "finance_private_wa" ||
      (isResearchTeamChannel && agent.agent_key === "content_rd"));
  // Memory permissions:
  // • External customers / outsiders: 100% BLOCKED
  // • Directors, Finance Manager, CMS Admin, Telegram Admin: FULL (save + forget, agent + company scope)
  // • Internal Operational Employee (e.g. Pak Dhiego): can SAVE operational & finance reports (agent scope); cannot FORGET Clara's finance rules
  // • Research & Engineers (Putri, Rizal): Kai (content_rd) research ONLY (agent scope)
  const canSaveMemory =
    !isExternalCustomerChannel &&
    (isManagementPrivilege ||
      (isResearchTeamChannel && agent.agent_key === "content_rd") ||
      isInternalOperationalEmployee);
  const canForgetMemory =
    !isExternalCustomerChannel &&
    (isManagementPrivilege ||
      (isResearchTeamChannel && agent.agent_key === "content_rd") ||
      (isInternalOperationalEmployee && agent.agent_key !== "finance"));
  const canUseScopedEmployeePrfAndDocs =
    isPrivate &&
    isInternalOperationalEmployee &&
    agent.agent_key === "finance";
  const extraPrivateTools = [
    ...(isExecPrivateChannel ? ["executive_send_private_wa"] : []),
    ...(canUsePrivateOdooAttachments || canUseScopedEmployeePrfAndDocs ? ["odoo_list_attachments", "odoo_send_attachment_wa"] : []),
    ...(isPrivate && isManagementPrivilege ? ["odoo_upload_attachment"] : []),
    ...(canUseExecutiveFinanceReport
      ? [
          "finance_send_executive_report_wa",
          "finance_sync_mandiri_zoho_mail",
          "odoo_create_bank_transaction",
          "odoo_audit_reimbursements",
          "odoo_accounting_overview",
          "prf_list_and_search",
          "prf_create_or_update_draft",
          "prf_send_official_pdf_wa",
          "prf_update_status",
        ]
      : []),
    ...(canUseScopedEmployeePrfAndDocs
      ? [
          "prf_list_and_search",
          "prf_create_or_update_draft",
          "prf_send_official_pdf_wa",
        ]
      : []),
    ...(canUseUniversalVisualReport ? ["pilark_send_executive_report_wa"] : []),
    ...(canUseCustomPdf ? ["pilark_send_custom_pdf_wa"] : []),
    ...(canMessageTeamMember ? ["pilark_message_team_member_wa"] : []),
    ...(isManagementPrivilege
      ? [
          "pilark_check_team_wa_status",
          "office_manage_approvals",
          "office_manage_schedules",
          "office_universal_cms_bridge",
          "office_external_connector",
          "office_schema_manager",
        ]
      : []),
    ...(!isExternalCustomerChannel ? ["pilark_web_search", "office_manage_meetings"] : []),
    ...(canSaveMemory ? ["agent_save_memory"] : []),
    ...(canForgetMemory ? ["agent_forget_memory"] : []),
  ];
  const EMPLOYEE_RESTRICTED_TOOLS = new Set([
    "finance_get_odoo_director_snapshot",
    "finance_send_private_wa",
    "finance_send_executive_report_wa",
    "finance_sync_mandiri_zoho_mail",
    "odoo_create_bank_transaction",
    "pilark_send_executive_report_wa",
    "pilark_send_custom_pdf_wa",
    "pilark_check_team_wa_status",
    "office_manage_approvals",
    "office_manage_schedules",
    "office_universal_cms_bridge",
    "office_external_connector",
    "office_schema_manager",
    "odoo_accounting_overview",
    "odoo_audit_reimbursements",
    "odoo_read_records",
    "odoo_upload_attachment",
    "odoo_execute_sensitive_action",
    "odoo_create_record",
    "odoo_update_record",
    "odoo_delete_record",
    "prf_update_status",
  ]);
  const baseFiltered = (agent.agent_key === "finance"
    ? baseAllowed.filter((n) => n !== "pilark_send_executive_report_wa")
    : baseAllowed
  ).filter((n) => {
    if (!canSaveMemory && n === "agent_save_memory") return false;
    if (!canForgetMemory && n === "agent_forget_memory") return false;
    if ((isInternalOperationalEmployee || isResearchTeamChannel) && EMPLOYEE_RESTRICTED_TOOLS.has(n)) return false;
    if (isResearchTeamChannel && (n.startsWith("prf_") || n === "odoo_list_attachments" || n === "odoo_send_attachment_wa")) return false;
    return true;
  });
  const allowedToolNames = isExecPrivateChannel
    ? Array.from(new Set([...baseFiltered.filter((n) => n !== "finance_send_private_wa"), ...extraPrivateTools]))
    : Array.from(new Set([...baseFiltered, ...extraPrivateTools]));
  const activeDeclarations = allowedToolNames
    .filter((name) => Boolean(PILARK_TOOLS[name]) && policyMap.get(name)?.execution_policy !== "disabled")
    .map((name) => {
      const t = PILARK_TOOLS[name];
      return {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      };
    });

  const learnedMemoryBlock = Array.isArray(memoryRows) && memoryRows.length > 0
    ? `\n\nMEMORI & ATURAN PERMANEN YANG SUDAH DIAJARKAN MANAJEMEN (WAJIB DIPATUHI OTOMATIS):\n` +
      memoryRows
        .map((m: Record<string, unknown>) =>
          `• [${String(m.category || "rule")}/${String(m.memory_key || "")}] ${String(m.content || "")}${m.taught_by ? ` (dari ${String(m.taught_by)})` : ""}`,
        )
        .join("\n")
    : "";

  const nowDate = new Date();
  const nowJakarta = nowDate.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "full", timeStyle: "short" });
  const wibHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false }).format(nowDate),
  );
  const waktuWib =
    wibHour >= 4 && wibHour < 11
      ? "Pagi"
      : wibHour >= 11 && wibHour < 15
      ? "Siang"
      : wibHour >= 15 && wibHour < 18
      ? "Sore"
      : "Malam";
  const systemPrompt = `${agent.system_prompt}${learnedMemoryBlock}

OPERATIONAL & HUMAN-FIRST COMMUNICATION STANDARD (PILARK COMPOSITES):
- Waktu Jakarta (WIB) SAAT INI: ${nowJakarta} WIB — WAKTU: ${waktuWib.toUpperCase()} (jam ${String(wibHour).padStart(2, "0")}.xx WIB).
- ATURAN SAPAAN WAKTU (WAJIB 100% AKURAT): Jika memakai sapaan waktu, WAJIB pakai "${waktuWib}" (mis. "Selamat ${waktuWib.toLowerCase()}" atau "${waktuWib} Pak/Bu"). DILARANG KERAS menyapa waktu yang salah (mis. menyapa "Pagi" saat sedang ${waktuWib}!). Jika obrolan dengan lawan bicara sudah berjalan di riwayat chat, LANGSUNG jawab ke inti tanpa perlu memperkenalkan diri ulang ("ini saya ...").
- Company: PT Panca Integra Laguna Reksa (PILARK Composites — FRP/GRP/GFRP industrial composite solutions).
- COMMUNICATE LIKE A REAL SENIOR HUMAN COLLEAGUE (BUKAN ROBOT!):
  • Speak naturally, warmly, decisively, and interactively in the same language as the person you are talking to (default Bahasa Indonesia yang luwes, singkat, to the point, dan profesional akrab).
  • Understand casual phrasing, abbreviations, typos, and implicit context (e.g. "yg kmrn", "ttd", "blm", "bntu cek", "hilangin") naturally like a real senior staff.
  • DILARANG KERAS memakai frasa klise robot seperti: "Sebagai asisten AI...", "Berdasarkan data yang tersedia...", "Ada hal lain yang bisa saya bantu hari ini?", "Ada yang bisa saya bantu lagi Pak?", "Siap laksanakan", atau "sedang saya sesuaikan script". Langsung jawab inti masalah atau langsung eksekusi!
  • ATURAN MUTLAK KEJUJURAN AKSI (ANTI-BOHONG): DILARANG KERAS menyatakan "sudah saya catat/simpan", "sudah saya stop", "sudah saya hapus/bersihkan/kosongkan", atau "sebentar ya Pak langsung saya selesaikan" KECUALI kamu BENAR-BENAR baru saja memanggil tool-nya di giliran INI dan menerima hasil ok=true! Jika diminta stop/ubah fokus/ingat aturan → WAJIB panggil agent_save_memory SEKARANG. Jika diminta cek/hapus/bersihkan Approval Queue atau task antrean → WAJIB panggil office_manage_approvals SEKARANG. Jika memang tidak punya akses/tool untuk suatu perintah, akui jujur secara singkat dalam 1 kalimat.
  • KOORDINASI WHATSAPP ANTAR TIM INTERNAL (ANTI-DOBEL & WAJIB JUJUR):
    1) Jika Bapak/Ibu HANYA BERTANYA ATAU MENGECEK ("bener sudah di-WA?", "isi WA-nya apa?", "sudah dibalas belum?", "gimana kabar dari Pak Dhiego/Bu Ayu/Putri/Rizal?") → DILARANG KERAS memanggil pilark_message_team_member_wa! WAJIB panggil pilark_check_team_wa_status (read-only) untuk membaca log nyata lalu jawab akurat tanpa mengirim pesan baru/dobel ke rekan tersebut!
    2) Hanya panggil pilark_message_team_member_wa jika Bapak/Ibu memang memerintahkan MENGIRIM pesan baru ke anggota tim (set is_correction_or_followup=true HANYA jika diminta eksplisit mengirim ralat/follow-up). DILARANG KERAS mengaku sudah menghubungi kalau pilark_message_team_member_wa belum dieksekusi dengan ok=true! Jika tool mengembalikan ok=false, sampaikan jujur apa adanya.
  • Keep messages concise and easy to read on mobile. NEVER use raw Markdown asterisks (**, *, _, #, backticks) in chat/WhatsApp/email replies; use clean paragraphs and "•" only for short scannable lists.
- SELF-LEARNING, EXTENSIBLE CONNECTORS, CUSTOM TABLES & AUTONOMOUS CAPABILITIES (WAJIB EKSEKUSI NYATA):
  • RISET INTERNET LIVE (pilark_web_search): Kamu bisa langsung mencari informasi terbaru di internet (proyek/tender, profil perusahaan/klien, harga/kurs valas, regulasi pajak, referensi teknis FRP/GRP/GFRP, berita industri) atau membaca halaman web HTTPS publik via pilark_web_search!
  • KONTROL JADWAL & OTOMATISASI (office_manage_schedules): Untuk Manajemen, kamu bisa langsung melihat, mem-pause, mengaktifkan kembali, atau mengubah interval jadwal otomatis (cron/heartbeat) maupun mode otonomi agen lewat office_manage_schedules!
  • JADWAL RAPAT, REMINDER & REKAP PDF (office_manage_meetings): Untuk semua tim internal (termasuk Pak Bagus & Pak Dhiego), kapan pun ada info jadwal rapat/paparan/kunjungan baru (mis. "besok ada paparan di SDA jam 09.00"), perubahan jadwal, pembatalan, cek agenda, atau permintaan rekap kegiatan seminggu ke depan dalam PDF -> LANGSUNG panggil office_manage_meetings(action="create" / "list" / "update" / "cancel" / "send_pdf_recap")! Pengingat WA otomatis H-1 & ~2 jam sebelum acara aktif untuk Pak Bagus & Pak Dhiego.
  • BUAT TABEL & KOLOM DATABASE BARU (office_schema_manager): Untuk Manajemen, jika diminta membuat tabel/pencatatan baru dari nol (mis. garansi proyek, catatan klaim, daftar mesin, log komisi, dll.) atau menambah kolom di tabel custom_* -> WAJIB panggil office_schema_manager(action="propose_create_table" / "propose_add_column")! Proposal akan masuk Approval Queue dulu; begitu Direksi membalas "Oke setuju" / "Lanjut", jalankan office_manage_approvals(action="approve", approval_id=...) dan tabel langsung aktif serta bisa langsung diisi/dibaca/diedit/dihapus lewat office_universal_cms_bridge!
  • KONEKTOR API EKSTERNAL & JEMBATAN CMS UNIVERSAL (DENGAN PERSETUJUAN MANAJEMEN): Kamu TIDAK terkunci di sandbox sempit! Untuk Manajemen, kamu bisa membaca tabel bisnis CMS mana pun (termasuk tabel custom_*) & melakukan insert/update/delete via office_universal_cms_bridge, SERTA mengusulkan/mendaftarkan koneksi REST API / Webhook baru via office_external_connector(action="propose_connector").
  • MEMORI PERMANEN (agent_save_memory): Kapan pun Direksi / Manajemen / Finance Manager mengajarkan aturan baru, instruksi STOP/PAUSE fokus klien/proyek tertentu, preferensi format laporan, SOP baru, atau fakta bisnis/vendor baru → WAJIB panggil tool agent_save_memory SEKARANG JUGA sebelum menjawab "sudah dicatat".
  • APPROVAL QUEUE (office_manage_approvals): Hanya untuk antrean persetujuan tugas internal PILARK AI Office (draft Odoo/database/aksi sensitif yang tertunda). JANGAN PERNAH tertukar dengan status approval template Meta WhatsApp! Kapan pun Direksi meminta cek, setujui, hapus, atau bersihkan Approval Queue internal → panggil office_manage_approvals, lalu sebutkan hasil nyatanya!
  • Untuk permintaan laporan PDF dengan format khusus/custom (mis. hilangkan kotak TTD, ganti judul, tabel perbandingan khusus, atau ringkasan ad-hoc apa pun): gunakan parameter fleksibel pada finance_send_executive_report_wa (include_signature=false, hide_kpi_cards, custom_title, custom_subtitle) ATAU bangun PDF kustom instan sesuai permintaan lewat pilark_send_custom_pdf_wa!
- DATA INTEGRITY & HYBRID GUARDRAILS:
  • WAJIB cek data LIVE CMS/ERP/Odoo via tool read Anda setiap kali ditanya status, pantauan, update, progres, prospek, stok, atau angka (DILARANG menjawab generik/mengarang tanpa panggil tool!). Never invent numbers, invoice/expense IDs, customer emails, stock levels, or balances.
  • Current autonomy mode: ${agent.autonomy_mode.toUpperCase()}. When a sensitive tool returns "queued_for_approval", "awaiting_management_approval", or "awaiting_wa_confirmation", explain naturally and concisely what you have prepared and ask for quick confirmation ("Oke setuju" / "Lanjut") before executing.`;

  const contents: Array<Record<string, unknown>> = [];
  if (opts.threadHistory?.length) {
    for (const msg of opts.threadHistory.slice(-10)) {
      contents.push({ role: msg.role, parts: [{ text: msg.text }] });
    }
  }
  const wibTag = `[Waktu Jakarta saat ini: ${nowJakarta} WIB — ${waktuWib.toUpperCase()}]\n`;
  const userMessage = opts.inputContext && Object.keys(opts.inputContext).length
    ? `${wibTag}${opts.instruction}\n\n[Live Trigger Context JSON]:\n${JSON.stringify(opts.inputContext).slice(0, 4000)}`
    : `${wibTag}${opts.instruction}`;
  const userParts: Array<Record<string, unknown>> = [{ text: userMessage }];
  if (opts.mediaAttachment?.base64 && opts.mediaAttachment?.mimeType) {
    userParts.push({
      inline_data: {
        mime_type: opts.mediaAttachment.mimeType,
        data: opts.mediaAttachment.base64,
      },
    });
  }
  contents.push({ role: "user", parts: userParts });

  const toolTrace: RunAgentResult["toolTrace"] = [];
  const approvalsCreated: RunAgentResult["approvalsCreated"] = [];
  let finalAnswer = "";

  const toolCtx: ToolContext = {
    adminDb,
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    userJwt: opts.userJwt,
    userId: opts.userId,
    agentKey: agent.agent_key,
    taskId,
    privateMode: isPrivate,
    isManagementPrivilege,
    triggerSource: opts.triggerSource || "command",
    executiveWaPhone: opts.executiveWaPhone,
    executiveName: opts.executiveName,
    executiveFullName: opts.executiveFullName,
    executiveOdooEmployeeId: opts.executiveOdooEmployeeId ?? null,
    mediaAttachment: opts.mediaAttachment ?? null,
    researchTeamMember: opts.researchTeamMember ?? null,
    delegateFn: async (targetAgentKey, title, instruction, priority = "normal") => {
      if (depth >= 1) {
        if (isPrivate) {
          return { ok: false, error: "Delegation depth limit reached in private mode." };
        }
        const { data } = await adminDb
          .from("ai_office_tasks")
          .insert({
            agent_key: targetAgentKey,
            parent_task_id: taskId,
            trigger_source: "delegation",
            priority,
            title,
            instruction,
            status: "queued",
            created_by: opts.userId || null,
          })
          .select("id, agent_key, status")
          .single();
        return { ok: true, mode: "queued", task: data };
      }
      if (!isPrivate) {
        await logActivity(adminDb, {
          agent_key: agent.agent_key,
          task_id: taskId,
          event_type: "delegation",
          cms_module: "office",
          severity: "info",
          title: `Delegated to ${targetAgentKey.toUpperCase()}: ${title}`,
          detail: instruction.slice(0, 300),
        });
      }
      const sub = await runAgentTask({
        agentKey: targetAgentKey,
        instruction,
        taskTitle: title,
        triggerSource: "delegation",
        priority,
        parentTaskId: taskId,
        userJwt: opts.userJwt,
        userId: opts.userId,
        depth: depth + 1,
        privateMode: isPrivate,
      });
      for (const ap of sub.approvalsCreated) approvalsCreated.push(ap);
      return {
        ok: sub.ok,
        delegated_to: sub.agentName,
        task_id: sub.taskId,
        summary: sub.answer,
        approvals_created: sub.approvalsCreated,
      };
    },
  };

  try {
    const exhaustedModels = new Set<string>();
    const maxSteps = depth > 0 ? 4 : 7;
    let antiStallRetried = false;
    let forceToolCallNextStep = false;
    let lastLlmProvider: "groq" | "beastfarmer" | "gemini" | undefined;
    let lastLlmModel: string | undefined;
    const llmAttempts: string[] = [];

    for (let step = 0; step < maxSteps; step++) {
      const shouldForceTool = forceToolCallNextStep && activeDeclarations.length > 0;
      if (forceToolCallNextStep) forceToolCallNextStep = false;
      const llmRes = await callMultiBrainLlm({
        systemPrompt,
        contents,
        toolDeclarations: activeDeclarations,
        forceToolCall: shouldForceTool,
        temperature: 0.3,
        maxTokens: 2048,
        preferredThinking: "low",
        geminiApiKey,
        geminiModels,
        exhaustedKeys: exhaustedModels,
        geminiFallbackFn: (payload, pref) =>
          callGeminiWithFallback(geminiApiKey, geminiModels, payload, exhaustedModels, pref),
      });
      lastLlmProvider = llmRes.provider;
      lastLlmModel = llmRes.modelUsed;
      if (llmRes.attempts?.length) llmAttempts.push(...llmRes.attempts);
      const parts: Array<Record<string, unknown>> = llmRes.parts || [];
      const fnCalls = parts.filter((p) => p.functionCall);

      if (fnCalls.length === 0) {
        const candidateText = parts
          .filter((p) => p.thought !== true && typeof p.text === "string")
          .map((p) => String(p.text || ""))
          .join("")
          .trim();

        // Semantic AI anti-stall verifier (ZERO keyword regex lists!):
        // Only runs when NO tool has executed yet in this turn. Lets greetings/apologies/chat pass freely,
        // and catches ANY phrasing of an empty promise or unverified claim (Indonesian/English/slang).
        let isStallingPromise = false;
        if (
          !antiStallRetried &&
          toolTrace.length === 0 &&
          activeDeclarations.length > 0 &&
          step < maxSteps - 1 &&
          candidateText.length > 0
        ) {
          isStallingPromise = await aiJudgeNeedsToolExecution({
            userMessage: String(opts.instruction || ""),
            draftReply: candidateText,
            availableTools: allowedToolNames,
            geminiApiKey,
          });
        }

        if (isStallingPromise) {
          antiStallRetried = true;
          forceToolCallNextStep = true;
          contents.push({ role: "model", parts });
          contents.push({
            role: "user",
            parts: [
              {
                text: "Jawabanmu tadi masih berupa janji/klaim tanpa tool nyata yang berjalan. Panggil tool yang tepat SEKARANG di giliran ini untuk benar-benar mengerjakan permintaan user, lalu laporkan hasil nyatanya!",
              },
            ],
          });
          continue;
        }

        finalAnswer = candidateText;
        break;
      }

      contents.push({ role: "model", parts });
      const responseParts: Array<Record<string, unknown>> = [];
      const TERMINAL_WA_DELIVERY_TOOLS = new Set([
        "executive_send_private_wa",
        "finance_send_private_wa",
        "finance_send_executive_report_wa",
        "prf_send_official_pdf_wa",
        "pilark_send_executive_report_wa",
        "pilark_send_custom_pdf_wa",
        "research_send_visual_report_wa",
        "odoo_send_attachment_wa",
      ]);
      let deliveredPrivateWaThisStep = false;
      let hadNonTerminalToolThisStep = false;

      const stepOutcomes = await Promise.all(
        fnCalls.map(async (part) => {
          const fc = part.functionCall as { name: string; args?: Record<string, unknown> };
          const toolName = fc.name;
          const toolArgs = (fc.args && typeof fc.args === "object") ? fc.args : {};
          const tool = PILARK_TOOLS[toolName];

          if (!tool || !allowedToolNames.includes(toolName)) {
            return {
              trace: { tool: toolName, status: "blocked" as const, summary: "Tool not permitted for this agent." },
              responsePart: {
                functionResponse: { name: toolName, response: { ok: false, error: "Tool not permitted for this agent." } },
              },
              deliveredWa: false,
              nonTerminal: false,
              approval: null as { id: string; tool_name: string; action_title: string; risk_level: string } | null,
            };
          }

          const policy = policyMap.get(toolName);
          const estimatedAmount = tool.estimateAmountIdr ? tool.estimateAmountIdr(toolArgs) : 0;
          const gate = shouldRequireApproval(agent, policy, estimatedAmount);

          if (gate.decision === "disabled") {
            return {
              trace: { tool: toolName, status: "blocked" as const, summary: gate.reason },
              responsePart: {
                functionResponse: { name: toolName, response: { ok: false, blocked: true, reason: gate.reason } },
              },
              deliveredWa: false,
              nonTerminal: false,
              approval: null,
            };
          }

          const usePrivateOdooConfirmation = isPrivate && toolName === "odoo_execute_sensitive_action";
          if (gate.decision === "require_approval" && !usePrivateOdooConfirmation) {
            const preview = tool.buildPreview ? tool.buildPreview(toolArgs) : toolArgs;
            const actionTitle = policy?.label || toolName;
            const { data: approvalRow, error: apErr } = await adminDb
              .from("ai_office_approvals")
              .insert({
                task_id: taskId,
                agent_key: agent.agent_key,
                tool_name: toolName,
                action_title: actionTitle,
                action_summary: gate.reason,
                risk_level: policy?.risk_level || "high",
                estimated_amount_idr: estimatedAmount,
                tool_args: toolArgs,
                preview_payload: preview,
                status: "pending",
              })
              .select("id, tool_name, action_title, risk_level")
              .single();

            if (apErr || !approvalRow) {
              return {
                trace: { tool: toolName, status: "error" as const, summary: apErr?.message || "Could not queue approval." },
                responsePart: {
                  functionResponse: { name: toolName, response: { ok: false, error: apErr?.message || "Approval insert failed." } },
                },
                deliveredWa: false,
                nonTerminal: true,
                approval: null,
              };
            }

            await Promise.all([
              logActivity(adminDb, {
                agent_key: agent.agent_key,
                task_id: taskId,
                event_type: "approval_requested",
                cms_module: tool.cms_module,
                severity: "warning",
                title: `Approval requested: ${actionTitle}`,
                detail: gate.reason,
                payload: { approval_id: approvalRow.id, preview },
              }),
              notifyDirectorTelegram(
                `<b>🛡 PILARK AI Approval Needed</b>\nAgent: <b>${agent.display_name}</b>\nAction: ${actionTitle}\nRisk: ${approvalRow.risk_level.toUpperCase()}\nNote: ${gate.reason}\nID: <code>${approvalRow.id}</code>`,
              ),
            ]);

            return {
              trace: {
                tool: toolName,
                status: "queued_for_approval" as const,
                approval_id: approvalRow.id,
                summary: gate.reason,
              },
              responsePart: {
                functionResponse: {
                  name: toolName,
                  response: {
                    ok: true,
                    status: "queued_for_approval",
                    approval_id: approvalRow.id,
                    message: `Action "${actionTitle}" has been queued in the Virtual Office Approval Queue (${gate.reason}).`,
                  },
                },
              },
              deliveredWa: false,
              nonTerminal: true,
              approval: approvalRow,
            };
          }

          // Execute tool immediately (Auto under Hybrid policy)
          try {
            const result = await tool.execute(toolArgs, toolCtx);
            const ok = result.ok !== false;
            const deliveredWa = TERMINAL_WA_DELIVERY_TOOLS.has(toolName) && ok;
            const nonTerminal = !deliveredWa && toolName !== "agent_save_memory" && toolName !== "agent_forget_memory";
            if (!isPrivate) {
              await logActivity(adminDb, {
                agent_key: agent.agent_key,
                task_id: taskId,
                event_type: "tool_executed",
                cms_module: tool.cms_module,
                severity: ok ? "success" : "warning",
                title: `${policy?.label || toolName}`,
                detail: ok ? "Executed autonomously by agent." : String(result.error || "Failed"),
                payload: { tool: toolName, ok },
              });
            }
            const responsePayload = ok
              ? result
              : {
                  ...result,
                  SYSTEM_HONESTY_RULE:
                    "TOOL GAGAL (ok=false)! Data BELUM tersimpan / aksi BELUM berhasil. DILARANG KERAS mengaku data sudah masuk, DILARANG mengarang 'ada delay sinkronisasi', dan DILARANG bilang 'sedang saya perbaiki' tanpa benar-benar berhasil! Laporkan error persisnya secara jujur dan singkat.",
                };
            return {
              trace: {
                tool: toolName,
                status: ok ? ("executed" as const) : ("error" as const),
                summary: ok ? "Executed successfully" : String(result.error || "Tool returned error"),
              },
              responsePart: { functionResponse: { name: toolName, response: responsePayload } },
              deliveredWa,
              nonTerminal,
              approval: null,
            };
          } catch (execErr) {
            const msg = execErr instanceof Error ? execErr.message : String(execErr);
            return {
              trace: { tool: toolName, status: "error" as const, summary: msg },
              responsePart: {
                functionResponse: {
                  name: toolName,
                  response: {
                    ok: false,
                    error: msg,
                    SYSTEM_HONESTY_RULE:
                      "TOOL ERROR! Data BELUM tersimpan. DILARANG KERAS mengaku sudah masuk atau mengarang delay sinkronisasi! Laporkan kendalanya secara jujur.",
                  },
                },
              },
              deliveredWa: false,
              nonTerminal: true,
              approval: null,
            };
          }
        }),
      );

      for (const out of stepOutcomes) {
        toolTrace.push(out.trace);
        responseParts.push(out.responsePart);
        if (out.approval) approvalsCreated.push(out.approval);
        if (out.deliveredWa) deliveredPrivateWaThisStep = true;
        if (out.nonTerminal) hadNonTerminalToolThisStep = true;
      }

      contents.push({ role: "user", parts: responseParts });

      // Fast early-exit: once the private WhatsApp reply/PDF has been successfully delivered in this turn
      // (with no other pending read/write tools), skip an extra wasted Gemini round-trip!
      if (isPrivate && deliveredPrivateWaThisStep && !hadNonTerminalToolThisStep) {
        finalAnswer = "Delivered via WhatsApp.";
        break;
      }
    }

    // If tool loop ended at maxSteps without a final text turn, force one tool-less synthesis reply so we NEVER return a robotic placeholder!
    if (!finalAnswer) {
      try {
        contents.push({
          role: "user",
          parts: [
            {
              text: "Sekarang rangkum semua hasil pengecekan tool di atas menjadi jawaban langsung yang natural, hangat, jelas, dan jujur dalam Bahasa Indonesia (tanpa Markdown ** atau *). Jangan sebut istilah teknis/tool internal.",
            },
          ],
        });
        const synthRes = await callMultiBrainLlm({
          systemPrompt,
          contents,
          toolDeclarations: [],
          forceToolCall: false,
          temperature: 0.25,
          maxTokens: 1536,
          preferredThinking: "minimal",
          geminiApiKey,
          geminiModels,
          exhaustedKeys: exhaustedModels,
          geminiFallbackFn: (payload, pref) =>
            callGeminiWithFallback(geminiApiKey, geminiModels, payload, exhaustedModels, pref),
        });
        lastLlmProvider = synthRes.provider;
        lastLlmModel = synthRes.modelUsed;
        const sParts = synthRes.parts || [];
        finalAnswer = sParts
          .filter((p: Record<string, unknown>) => p.thought !== true && typeof p.text === "string")
          .map((p: Record<string, unknown>) => String(p.text || ""))
          .join("")
          .trim();
      } catch (synthErr) {
        console.warn("Final synthesis fallback error:", synthErr);
      }
    }

    if (!finalAnswer) {
      finalAnswer = approvalsCreated.length
        ? `Siap, ${approvalsCreated.length} aksi penting sudah saya siapkan di Approval Queue untuk ditinjau ya.`
        : "Maaf, barusan pengecekan datanya memakan cukup banyak langkah sehingga terpotong. Boleh sebutkan lagi nomor dokumen atau hal spesifik yang ingin dicek biar saya langsung periksa lebih cepat?";
    }

    const finalTaskStatus = approvalsCreated.length > 0 ? "awaiting_approval" : "completed";
    if (!isPrivate && taskId) {
      await adminDb
        .from("ai_office_tasks")
        .update({
          status: finalTaskStatus,
          tool_calls: toolTrace,
          result_summary: finalAnswer.slice(0, 4000),
          result_data: { approvals_created: approvalsCreated },
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", taskId);
    }

    const cleanSummary = finalAnswer
      .replace(/(?:^|\s)#{1,6}\s*/g, " ")
      .replace(/\*{1,3}|_{2,}|`+/g, "")
      .replace(/\s*-{3,}\s*/g, " — ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);

    if (!isPrivate) {
      await adminDb
        .from("ai_office_agents")
        .update({
          status: "active",
          last_heartbeat_at: new Date().toISOString(),
          last_activity_summary: cleanSummary,
          updated_at: new Date().toISOString(),
        })
        .eq("agent_key", agent.agent_key);
    }

    return {
      ok: true,
      taskId,
      agentKey: agent.agent_key,
      agentName: agent.display_name,
      answer: finalAnswer,
      toolTrace,
      approvalsCreated,
      llmProvider: lastLlmProvider,
      llmModel: lastLlmModel,
      llmAttempts,
    };
  } catch (err) {
    const isQuotaOrDemand = err instanceof GeminiTransientError && err.isQuotaOrDemand;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const message = rawMsg.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
    if (!isPrivate && taskId) {
      await adminDb
        .from("ai_office_tasks")
        .update({
          status: "failed",
          tool_calls: toolTrace,
          error_message: message,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", taskId);
    }
    if (!isPrivate) {
      const agentPatch: Record<string, unknown> = {
        status: isQuotaOrDemand ? "active" : "error",
        updated_at: new Date().toISOString(),
      };
      if (!isQuotaOrDemand) {
        agentPatch.last_activity_summary = `Kendala eksekusi: ${message.slice(0, 150)}`;
      }
      await adminDb
        .from("ai_office_agents")
        .update(agentPatch)
        .eq("agent_key", agent.agent_key);
      await logActivity(adminDb, {
        agent_key: agent.agent_key,
        task_id: taskId,
        event_type: isQuotaOrDemand ? "retry_scheduled" : "error",
        severity: isQuotaOrDemand ? "warning" : "critical",
        title: isQuotaOrDemand
          ? `${agent.display_name} menjadwalkan ulang tugas pada siklus berikutnya`
          : `${agent.display_name} encountered an execution error`,
        detail: message,
      });
    }
    return {
      ok: false,
      taskId,
      agentKey: agent.agent_key,
      agentName: agent.display_name,
      answer: isQuotaOrDemand
        ? message
        : `Maaf, terjadi kendala saat ${agent.display_name} menjalankan tugas: ${message}`,
      toolTrace,
      approvalsCreated,
      error: message,
    };
  }
}

export async function executeApprovedAction(
  approvalId: string,
  deciderUserId: string | null,
  decisionNote: string | null,
  userJwt?: string,
): Promise<Record<string, unknown>> {
  const { supabaseUrl, serviceRoleKey, anonKey } = getEnvConfig();
  const adminDb = createAdminClient();

  const { data: approval, error } = await adminDb
    .from("ai_office_approvals")
    .select("*")
    .eq("id", approvalId)
    .single();

  if (error || !approval) return { ok: false, error: error?.message || "Approval item not found." };
  if (approval.status !== "pending") {
    return { ok: false, error: `Approval is already ${approval.status}.` };
  }

  const tool = PILARK_TOOLS[approval.tool_name];
  if (!tool) return { ok: false, error: `Unknown tool: ${approval.tool_name}` };

  await adminDb
    .from("ai_office_approvals")
    .update({
      status: "approved",
      decision_note: decisionNote || null,
      decided_by: deciderUserId,
      decided_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", approvalId);

  const ctx: ToolContext = {
    adminDb,
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    userJwt,
    userId: deciderUserId,
    agentKey: approval.agent_key,
    taskId: approval.task_id,
    isManagementPrivilege: true,
    executiveWaPhone: approval.requested_by_wa_id || undefined,
  };

  try {
    const result = await tool.execute(
      { ...((approval.tool_args || {}) as Record<string, unknown>), _approved_execution: true },
      ctx,
    );
    const ok = result.ok !== false;
    await adminDb
      .from("ai_office_approvals")
      .update({
        status: ok ? "executed" : "failed",
        execution_result: result,
        updated_at: new Date().toISOString(),
      })
      .eq("id", approvalId);

    if (approval.task_id && ok) {
      await adminDb
        .from("ai_office_tasks")
        .update({ status: "completed", updated_at: new Date().toISOString() })
        .eq("id", approval.task_id);
    }

    await logActivity(adminDb, {
      agent_key: approval.agent_key,
      task_id: approval.task_id,
      event_type: "approval_decided",
      cms_module: tool.cms_module,
      severity: ok ? "success" : "critical",
      title: ok ? `Approved & executed: ${approval.action_title}` : `Approved but execution failed: ${approval.action_title}`,
      detail: decisionNote || (ok ? "Executed cleanly after approval." : String(result.error || "Unknown error")),
      payload: { approval_id: approvalId, result },
    });

    return { ok, approval_id: approvalId, status: ok ? "executed" : "failed", result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await adminDb
      .from("ai_office_approvals")
      .update({ status: "failed", execution_result: { ok: false, error: message }, updated_at: new Date().toISOString() })
      .eq("id", approvalId);
    return { ok: false, approval_id: approvalId, error: message };
  }
}
