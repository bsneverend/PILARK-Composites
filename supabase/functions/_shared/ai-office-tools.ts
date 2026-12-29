// ============================================================================
// PILARK Virtual Office — Complete CMS & ERP Tool Registry (31 Tools)
// ============================================================================
// Covers every module in PILARK Composites CMS:
//   - Content Management (Website Overview, Copy, Products, Media)
//   - Customer Communication (Live Chat, WhatsApp Business)
//   - Sales & CRM (Pipeline, Prospects, Activities, AI Finder, Quotations, Zoho Mail)
//   - Finance & Accounting (Odoo Director Snapshot, Expense Center, Bank Feed)
//   - Procurement & Inventory (Stock Balance, RFQ/PO, Odoo Sync, Adjustments)
//   - Administration & HR/GA (Official Company Letters, Document Register)
//   - Research & Development (76-Week Gantt Schedule)
//   - Executive Orchestration (Cross-Agent Delegation & Briefings)
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  fetchExternalComments,
  getSocialConnectorStatus,
  publishPostSimultaneous,
  sendExternalCommentReply,
} from "./social-connectors.ts";
import {
  sendPrivateFinanceWhatsApp,
  sendPrivateExecutiveWhatsApp,
  sendStaffTemplateWhatsApp,
  sendResearchTeamWhatsApp,
  sendWhatsAppImageMedia,
  sendWhatsAppFileMedia,
  getFinanceManagerConfig,
  getExecutiveWaDirectory,
  normalizeWaPhone,
  downloadMetaWhatsAppMedia,
} from "./whatsapp.ts";
import { generateResearchVisualReportPng } from "./research-visual-report.ts";
import {
  generateExecutiveFinanceReport,
  generateFlexibleCustomPdf,
  VALID_FINANCE_REPORT_TYPES,
  type FinanceExecutiveReportType,
} from "./finance-visual-report.ts";
import { generateOfficialPrfPdfAndPng, type PrfRecord } from "./prf-pdf-generator.ts";
import {
  generateUniversalExecutiveReport,
  type UniversalExecutiveReportType,
} from "./executive-visual-reports.ts";
import {
  runOfficeExternalConnector,
  runOfficeManageMeetings,
  runOfficeManageSchedules,
  runOfficeSchemaManager,
  runOfficeUniversalCmsBridge,
  runPilarkWebSearch,
} from "./ai-office-extensible-tools.ts";
import {
  executeOdooSensitiveActionNow,
  inspectOdooTargetSnapshot,
  odooAccountingOverview,
  odooAuditReimbursements,
  odooCreateBankStatementTransaction,
  odooDownloadAttachmentBinary,
  odooFetchBankMandiriReconciliationSnapshot,
  odooManageDraft,
  odooReadRecords,
  odooSearchAttachments,
  odooUploadAttachment,
} from "./odoo-client.ts";
import {
  fetchZohoMessageContentAndAttachments,
  getZohoMailSession,
  searchZohoMailMessages,
} from "./zoho-mail-client.ts";
import {
  parseKopraMandiriSpreadsheet,
  type KopraMandiriTxRow,
  type ParsedKopraMandiriReport,
} from "./spreadsheet-parser.ts";

export interface ToolContext {
  adminDb: SupabaseClient;
  supabaseUrl: string;
  serviceRoleKey: string;
  anonKey: string;
  userJwt?: string;
  userId?: string | null;
  agentKey: string;
  taskId?: string | null;
  privateMode?: boolean;
  isManagementPrivilege?: boolean;
  triggerSource?: string;
  executiveWaPhone?: string;
  executiveName?: string;
  executiveFullName?: string;
  executiveOdooEmployeeId?: number | null;
  mediaAttachment?: {
    base64: string;
    mimeType: string;
    filename?: string | null;
  } | null;
  researchTeamMember?: {
    id?: string | null;
    name: string;
    role: string;
    phone: string;
    canEdit: boolean;
  } | null;
  delegateFn?: (targetAgentKey: string, title: string, instruction: string, priority?: string) => Promise<Record<string, unknown>>;
}

function isManagementCaller(ctx: ToolContext): boolean {
  return Boolean(
    ctx.isManagementPrivilege ||
      ctx.triggerSource === "command" ||
      ctx.triggerSource === "telegram" ||
      ctx.triggerSource === "finance_private_wa",
  );
}

function isEmployeeOwnedPrf(prf: Record<string, unknown>, ctx: ToolContext): boolean {
  const normPhone = normalizeWaPhone(ctx.executiveWaPhone || "");
  const src = String(prf.created_by_source || "").trim().toLowerCase();
  if (normPhone && src === `employee_wa:${normPhone}`) return true;
  const reqName = String(prf.requester_name || "").trim().toLowerCase();
  const fullName = String(ctx.executiveFullName || ctx.executiveName || "")
    .replace(/\b(pak|bapak|ibu|bu|pak\/bu|mas|mbak)\b/gi, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!reqName || !fullName) return false;
  if (reqName.includes(fullName)) return true;
  const tokens = fullName.split(" ").filter((t) => t.length >= 3);
  return tokens.length > 0 && tokens.every((t) => reqName.includes(t));
}

async function getEmployeeOwnedOdooTargets(ctx: ToolContext): Promise<{
  expenseIds: Set<number>;
  billIds: Set<number>;
  allowedPairs: Set<string>;
}> {
  const expenseIds = new Set<number>();
  const billIds = new Set<number>();
  const normPhone = normalizeWaPhone(ctx.executiveWaPhone || "");
  const cleanName = String(ctx.executiveFullName || ctx.executiveName || "")
    .replace(/\b(pak|bapak|ibu|bu|pak\/bu|mas|mbak)\b/gi, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 1. Odoo hr.expense records belonging to this employee
  try {
    let empId = Number(ctx.executiveOdooEmployeeId || 0) || 0;
    if (!empId && normPhone) {
      const { data: dirRow } = await ctx.adminDb
        .from("employee_whatsapp_directory")
        .select("odoo_employee_id")
        .eq("wa_phone", normPhone)
        .maybeSingle();
      if (dirRow?.odoo_employee_id) empId = Number(dirRow.odoo_employee_id);
    }
    const domain: unknown[] = empId > 0
      ? [["employee_id", "=", empId]]
      : cleanName
      ? [["employee_id.name", "ilike", cleanName]]
      : [];
    if (domain.length > 0) {
      const expRes = await odooReadRecords({
        model: "hr.expense",
        domain,
        fields: ["id", "name"],
        limit: 120,
      });
      if (expRes.ok && Array.isArray(expRes.records)) {
        for (const r of expRes.records as Array<Record<string, unknown>>) {
          const id = Number(r.id || 0);
          if (id > 0) expenseIds.add(id);
        }
      }
    }
  } catch (e) {
    console.warn("getEmployeeOwnedOdooTargets hr.expense lookup warning:", e);
  }

  // 2. Reimbursement logs & PRFs submitted by this employee
  if (normPhone) {
    const [{ data: logRows }, { data: prfRows }] = await Promise.all([
      ctx.adminDb
        .from("employee_reimbursement_wa_logs")
        .select("odoo_expense_id")
        .eq("wa_phone", normPhone)
        .not("odoo_expense_id", "is", null)
        .limit(120),
      ctx.adminDb
        .from("payment_request_forms")
        .select("requester_name, created_by_source, odoo_bill_id")
        .not("odoo_bill_id", "is", null)
        .limit(100),
    ]);
    for (const l of (logRows || []) as Array<Record<string, unknown>>) {
      const id = Number(l.odoo_expense_id || 0);
      if (id > 0) expenseIds.add(id);
    }
    for (const p of (prfRows || []) as Array<Record<string, unknown>>) {
      if (isEmployeeOwnedPrf(p, ctx)) {
        const bid = Number(p.odoo_bill_id || 0);
        if (bid > 0) billIds.add(bid);
      }
    }
  }

  const allowedPairs = new Set<string>();
  for (const id of expenseIds) allowedPairs.add(`hr.expense:${id}`);
  for (const id of billIds) allowedPairs.add(`account.move:${id}`);
  return { expenseIds, billIds, allowedPairs };
}

export interface ToolDeclaration {
  name: string;
  description: string;
  cms_module: string;
  parameters: Record<string, unknown>;
  estimateAmountIdr?: (args: Record<string, unknown>) => number;
  buildPreview?: (args: Record<string, unknown>) => Record<string, unknown>;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<Record<string, unknown>>;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function sanitizeCustomerMessage(raw: string): string {
  return String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*{2,3}([^*\n]+?)\*{2,3}/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/(^|[\s([{"'])\*([^*\n]+?)\*(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
    .replace(/(^|[\s([{"'])_([^_\n]+?)_(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^[ \t]*[-*][ \t]+/gm, "• ")
    .replace(/\s*\((?:RAMA|ARIA|NADIA|SINTA|BIMA|CLARA|GALIH|DARA|MAYA|KAI)\)\s*/gi, (m) =>
      m.startsWith(" ") && m.endsWith(" ") ? " " : "",
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function invokeEdgeFunction(
  ctx: ToolContext,
  slug: string,
  options: { method?: "GET" | "POST"; query?: string; body?: unknown; isFormData?: boolean } = {},
): Promise<Record<string, unknown>> {
  const method = options.method || "POST";
  const url = `${ctx.supabaseUrl}/functions/v1/${slug}${options.query ? `?${options.query}` : ""}`;
  const usingUserJwt = Boolean(ctx.userJwt);
  const bearerToken = usingUserJwt ? ctx.userJwt! : ctx.serviceRoleKey;
  const apiKeyHeader = usingUserJwt ? (ctx.anonKey || ctx.serviceRoleKey) : ctx.serviceRoleKey;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearerToken}`,
    apikey: apiKeyHeader,
  };
  let body: BodyInit | undefined;
  if (method !== "GET" && options.body !== undefined) {
    if (options.isFormData && options.body instanceof FormData) {
      body = options.body;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: `Edge function ${slug} timed out or unreachable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const data = await res.json().catch(() => ({ raw_status: res.status }));
  if (!res.ok || data?.error || data?.ok === false) {
    return {
      ok: false,
      status: res.status,
      error: data?.error || data?.message || `Edge function ${slug} failed (HTTP ${res.status})`,
      data,
    };
  }
  return { ok: true, data };
}

export const PILARK_TOOLS: Record<string, ToolDeclaration> = {
  // --------------------------------------------------------------------------
  // 1. EXECUTIVE ORCHESTRATION
  // --------------------------------------------------------------------------
  office_delegate_task: {
    name: "office_delegate_task",
    description:
      "Delegate a focused operational task to a specialist PILARK AI department agent (sales, cs, finance, ops, admin_ga, or content_rd) and receive their execution summary.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      properties: {
        target_agent_key: {
          type: "STRING",
          enum: ["sales", "cs", "finance", "ops", "admin_ga", "content_rd"],
          description: "Specialist department agent key to handle the task.",
        },
        title: { type: "STRING", description: "Short clear task title." },
        instruction: { type: "STRING", description: "Detailed actionable instruction for the specialist agent." },
        priority: { type: "STRING", enum: ["low", "normal", "high", "urgent"] },
      },
      required: ["target_agent_key", "title", "instruction"],
    },
    execute: async (args, ctx) => {
      const target = String(args.target_agent_key || "");
      const title = String(args.title || "Delegated Task").slice(0, 180);
      const instruction = String(args.instruction || "").slice(0, 4000);
      const priority = String(args.priority || "normal");
      if (ctx.delegateFn) {
        return await ctx.delegateFn(target, title, instruction, priority);
      }
      const { data, error } = await ctx.adminDb
        .from("ai_office_tasks")
        .insert({
          agent_key: target,
          parent_task_id: ctx.taskId || null,
          trigger_source: "delegation",
          priority,
          title,
          instruction,
          status: "queued",
          created_by: ctx.userId || null,
        })
        .select("id, agent_key, status, title")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, queued_task: data };
    },
  },

  office_publish_briefing: {
    name: "office_publish_briefing",
    description:
      "Publish a structured Executive Briefing into the Virtual Office Briefings log with headline, markdown summary, KPI snapshot, and prioritized action items.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      properties: {
        briefing_type: { type: "STRING", enum: ["morning", "evening", "on_demand", "alert"] },
        period_label: { type: "STRING", description: "Period label e.g. '16 Dec 2026 — Morning Shift'" },
        headline: { type: "STRING", description: "Concise executive headline." },
        summary_markdown: { type: "STRING", description: "Structured markdown summary covering Sales, CS, Finance, Ops, Admin, R&D." },
        kpi_snapshot: { type: "OBJECT", description: "Key numeric KPIs collected from live CMS/ERP." },
        action_items: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Top actionable recommendations for the Director.",
        },
      },
      required: ["headline", "summary_markdown"],
    },
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb
        .from("ai_office_briefings")
        .insert({
          briefing_type: String(args.briefing_type || "on_demand"),
          period_label: String(args.period_label || todayIso()),
          headline: String(args.headline || "PILARK Executive Briefing").slice(0, 240),
          summary_markdown: String(args.summary_markdown || ""),
          kpi_snapshot: (args.kpi_snapshot && typeof args.kpi_snapshot === "object") ? args.kpi_snapshot : {},
          action_items: Array.isArray(args.action_items) ? args.action_items : [],
        })
        .select("id, headline, briefing_type, created_at")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, briefing: data };
    },
  },

  // --------------------------------------------------------------------------
  // 2. CONTENT MANAGEMENT (WEBSITE, PRODUCTS, MEDIA)
  // --------------------------------------------------------------------------
  cms_get_website_overview: {
    name: "cms_get_website_overview",
    description:
      "Read live PILARK website products catalog (site_products), website copy sections (site_content), and media assets (site_media).",
    cms_module: "content",
    parameters: {
      type: "OBJECT",
      properties: {
        search: { type: "STRING", description: "Optional search keyword to filter products." },
      },
    },
    execute: async (args, ctx) => {
      const search = String(args.search || "").trim().toLowerCase();
      const [products, content, media] = await Promise.all([
        ctx.adminDb.from("site_products").select("*").order("updated_at", { ascending: false }).limit(60),
        ctx.adminDb.from("site_content").select("*").limit(40),
        ctx.adminDb.from("site_media").select("*").limit(40),
      ]);
      let productList = products.data || [];
      if (search) {
        productList = productList.filter((p: Record<string, unknown>) =>
          JSON.stringify(p).toLowerCase().includes(search)
        );
      }
      return {
        ok: true,
        counts: {
          products: (products.data || []).length,
          content_sections: (content.data || []).length,
          media_assets: (media.data || []).length,
        },
        products: productList.slice(0, 25),
        content_sections: content.data || [],
        media_assets: media.data || [],
      };
    },
  },

  cms_update_site_content: {
    name: "cms_update_site_content",
    description:
      "Update live public website copy for a specific section (hero, company, applications, services) in site_content.",
    cms_module: "content",
    parameters: {
      type: "OBJECT",
      properties: {
        section: { type: "STRING", enum: ["hero", "company", "applications", "services"] },
        data: {
          type: "OBJECT",
          description: "Key-value fields for the section (e.g. eyebrow, title, copy, copy1, copy2).",
        },
      },
      required: ["section", "data"],
    },
    buildPreview: (args) => ({
      target_table: "site_content",
      section: args.section,
      proposed_copy: args.data,
    }),
    execute: async (args, ctx) => {
      const section = String(args.section || "").trim();
      const payloadData = (args.data && typeof args.data === "object") ? args.data : {};
      const { data: existing } = await ctx.adminDb.from("site_content").select("data").eq("section", section).maybeSingle();
      const merged = { ...(existing?.data || {}), ...payloadData };
      const { data, error } = await ctx.adminDb
        .from("site_content")
        .upsert({ section, data: merged, updated_at: new Date().toISOString() }, { onConflict: "section" })
        .select("*")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, updated_section: data };
    },
  },

  cms_upsert_product: {
    name: "cms_upsert_product",
    description:
      "Create or update a public website product in site_products (title, category, description, features, specifications).",
    cms_module: "content",
    parameters: {
      type: "OBJECT",
      properties: {
        id: { type: "STRING", description: "URL slug id e.g. 'grp-jacking-pipe'" },
        title: { type: "STRING" },
        category: { type: "STRING" },
        description: { type: "STRING" },
        image_url: { type: "STRING" },
        features: { type: "ARRAY", items: { type: "STRING" } },
        specifications: { type: "ARRAY", items: { type: "OBJECT" } },
      },
      required: ["id", "title"],
    },
    buildPreview: (args) => ({
      target_table: "site_products",
      product_id: args.id,
      title: args.title,
      category: args.category,
      description: args.description,
    }),
    execute: async (args, ctx) => {
      const id = String(args.id || "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      const { data: existing } = await ctx.adminDb.from("site_products").select("*").eq("id", id).maybeSingle();
      const row: Record<string, unknown> = {
        ...(existing || {}),
        id,
        image_url: String(args.image_url || existing?.image_url || "assets/hero-thumbnail.jpg"),
        updated_at: new Date().toISOString(),
      };
      if (args.title) row.title = String(args.title);
      if (args.category) row.category = String(args.category);
      if (args.description) row.description = String(args.description);
      if (Array.isArray(args.features)) row.features = args.features;
      if (Array.isArray(args.specifications)) row.specifications = args.specifications;
      const { data, error } = await ctx.adminDb.from("site_products").upsert(row, { onConflict: "id" }).select("*").single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, product: data };
    },
  },

  // --------------------------------------------------------------------------
  // 3. CUSTOMER COMMUNICATION (LIVE CHAT & WHATSAPP BUSINESS)
  // --------------------------------------------------------------------------
  chat_list_open_conversations: {
    name: "chat_list_open_conversations",
    description:
      "List website Live Chat conversations and their latest messages, highlighting conversations where the last message was sent by a visitor awaiting a reply.",
    cms_module: "chat",
    parameters: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", enum: ["all", "open", "pending", "resolved"] },
        limit: { type: "INTEGER" },
      },
    },
    execute: async (args, ctx) => {
      const status = String(args.status || "open");
      const limit = Math.min(Number(args.limit || 20), 40);
      let q = ctx.adminDb.from("chat_conversations").select("*").order("updated_at", { ascending: false }).limit(limit);
      if (status !== "all") q = q.eq("status", status);
      const { data: convos, error } = await q;
      if (error) return { ok: false, error: error.message };
      const ids = (convos || []).map((c: Record<string, unknown>) => c.id);
      let messages: Record<string, unknown>[] = [];
      if (ids.length) {
        const msgRes = await ctx.adminDb
          .from("chat_messages")
          .select("*")
          .in("conversation_id", ids)
          .order("created_at", { ascending: true })
          .limit(300);
        messages = msgRes.data || [];
      }
      const enriched = (convos || []).map((c: Record<string, unknown>) => {
        const thread = messages.filter((m) => m.conversation_id === c.id);
        const last = thread[thread.length - 1] || null;
        return {
          ...c,
          message_count: thread.length,
          awaiting_reply: last ? last.sender_type === "visitor" : false,
          last_message: last,
          recent_messages: thread.slice(-8),
        };
      });
      return {
        ok: true,
        total: enriched.length,
        awaiting_reply_count: enriched.filter((x) => x.awaiting_reply).length,
        conversations: enriched,
      };
    },
  },

  chat_reply_visitor: {
    name: "chat_reply_visitor",
    description:
      "Send a professional, helpful reply directly to a website visitor inside Live Chat (chat_messages).",
    cms_module: "chat",
    parameters: {
      type: "OBJECT",
      properties: {
        conversation_id: { type: "STRING", description: "UUID of the chat_conversations row." },
        message: { type: "STRING", description: "Clean plain-text reply (1-4000 chars, no markdown asterisks) in the visitor's language." },
      },
      required: ["conversation_id", "message"],
    },
    buildPreview: (args) => ({
      channel: "Website Live Chat",
      conversation_id: args.conversation_id,
      message: sanitizeCustomerMessage(String(args.message || "")),
    }),
    execute: async (args, ctx) => {
      const conversation_id = String(args.conversation_id || "").trim();
      const message = sanitizeCustomerMessage(String(args.message || "")).slice(0, 4000);
      if (!conversation_id || !message) return { ok: false, error: "conversation_id and message are required." };
      const { data, error } = await ctx.adminDb
        .from("chat_messages")
        .insert({ conversation_id, sender_type: "admin", message })
        .select("id, conversation_id, created_at")
        .single();
      if (error) return { ok: false, error: error.message };
      await ctx.adminDb
        .from("chat_conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conversation_id);
      return { ok: true, sent_message: data };
    },
  },

  chat_update_status: {
    name: "chat_update_status",
    description: "Update the status of a website Live Chat conversation (open, pending, resolved).",
    cms_module: "chat",
    parameters: {
      type: "OBJECT",
      properties: {
        conversation_id: { type: "STRING" },
        status: { type: "STRING", enum: ["open", "pending", "resolved"] },
      },
      required: ["conversation_id", "status"],
    },
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb
        .from("chat_conversations")
        .update({ status: String(args.status), updated_at: new Date().toISOString() })
        .eq("id", String(args.conversation_id))
        .select("id, status, updated_at")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, conversation: data };
    },
  },

  whatsapp_list_conversations: {
    name: "whatsapp_list_conversations",
    description: "Fetch official PILARK WhatsApp Business conversations and optionally messages for one conversation.",
    cms_module: "whatsapp",
    parameters: {
      type: "OBJECT",
      properties: {
        conversation_id: { type: "STRING", description: "Optional conversation_id to fetch full thread messages." },
      },
    },
    execute: async (args, ctx) => {
      if (args.conversation_id) {
        const { data, error } = await ctx.adminDb
          .from("whatsapp_messages")
          .select("id, conversation_id, direction, message_type, message_text, delivery_status, created_at")
          .eq("conversation_id", String(args.conversation_id))
          .order("created_at", { ascending: true })
          .limit(40);
        if (error) return { ok: false, error: error.message };
        return { ok: true, conversation_id: args.conversation_id, messages: data || [] };
      }
      const { data: convos, error } = await ctx.adminDb
        .from("whatsapp_conversations")
        .select("id, wa_id, customer_name, status, last_message_at, updated_at")
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(25);
      if (error) return { ok: false, error: error.message };
      const ids = (convos || []).map((c: Record<string, unknown>) => c.id);
      let msgs: Record<string, unknown>[] = [];
      if (ids.length) {
        const mRes = await ctx.adminDb
          .from("whatsapp_messages")
          .select("id, conversation_id, direction, message_type, message_text, created_at")
          .in("conversation_id", ids)
          .order("created_at", { ascending: false })
          .limit(120);
        msgs = mRes.data || [];
      }
      const enriched = (convos || []).map((c: Record<string, unknown>) => {
        const latest = msgs.find((m) => m.conversation_id === c.id) || null;
        return {
          ...c,
          awaiting_reply: latest ? latest.direction === "inbound" : false,
          last_message: latest,
        };
      });
      return {
        ok: true,
        total: enriched.length,
        awaiting_reply_count: enriched.filter((x) => x.awaiting_reply).length,
        conversations: enriched,
      };
    },
  },

  whatsapp_send_reply: {
    name: "whatsapp_send_reply",
    description: "Send an official WhatsApp Business message to a customer conversation via Meta Cloud API. Always write clean plain text without markdown asterisks.",
    cms_module: "whatsapp",
    parameters: {
      type: "OBJECT",
      properties: {
        conversation_id: { type: "STRING", description: "WhatsApp conversation ID." },
        customer_name: { type: "STRING", description: "Customer display name for approval preview." },
        message: { type: "STRING", description: "Clean plain-text WhatsApp message body (no markdown asterisks)." },
      },
      required: ["conversation_id", "message"],
    },
    buildPreview: (args) => ({
      channel: "WhatsApp Business (Meta Cloud API)",
      conversation_id: args.conversation_id,
      customer_name: args.customer_name || "WhatsApp Customer",
      message: sanitizeCustomerMessage(String(args.message || "")),
    }),
    execute: async (args, ctx) => {
      return await invokeEdgeFunction(ctx, "whatsapp-send-message", {
        body: {
          conversation_id: String(args.conversation_id),
          message: sanitizeCustomerMessage(String(args.message || "")).slice(0, 4000),
        },
      });
    },
  },

  // --------------------------------------------------------------------------
  // 4. SALES & CRM
  // --------------------------------------------------------------------------
  crm_get_pipeline_summary: {
    name: "crm_get_pipeline_summary",
    description:
      "Read live Sales CRM accounts, opportunities, overdue/planned activities, quotations, sales orders, and partners.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        stage_filter: { type: "STRING", description: "Optional stage filter e.g. PROSPECT, CONTACTED, QUOTATION" },
      },
    },
    execute: async (args, ctx) => {
      const today = todayIso();
      const [accounts, opps, activities, quotations, orders, partners] = await Promise.all([
        ctx.adminDb.from("sales_accounts").select("id, company_name, industry, city, priority, contact_person, public_email, public_phone, whatsapp_phone").order("created_at", { ascending: false }).limit(40),
        ctx.adminDb.from("sales_opportunities").select("id, opportunity_name, product, stage, lead_status, probability, estimated_pilark_value, estimated_project_value, next_action, next_follow_up, account_id, project_id").order("updated_at", { ascending: false }).limit(50),
        ctx.adminDb.from("sales_activities").select("id, opportunity_id, activity_type, subject, due_date, status, notes").order("due_date", { ascending: true }).limit(50),
        ctx.adminDb.from("sales_quotations").select("id, quotation_no, quotation_date, project_name, total_amount, status, partner_id, accounting_partners(name)").order("quotation_date", { ascending: false }).limit(30),
        ctx.adminDb.from("sales_orders").select("id, order_no, order_date, total_amount, status, accounting_partners(name)").order("order_date", { ascending: false }).limit(30),
        ctx.adminDb.from("accounting_partners").select("id, name, partner_type, email, phone").eq("is_active", true).order("name").limit(60),
      ]);
      let oppList = opps.data || [];
      if (args.stage_filter) {
        const f = String(args.stage_filter).toUpperCase();
        oppList = oppList.filter((o: Record<string, unknown>) => String(o.stage || "").toUpperCase() === f);
      }
      const overdueActivities = (activities.data || []).filter(
        (a: Record<string, unknown>) => a.status === "PLANNED" && String(a.due_date || "") <= today
      );
      const totalPipelineIdr = oppList.reduce(
        (sum: number, o: Record<string, unknown>) => sum + Number(o.estimated_pilark_value || o.estimated_project_value || 0),
        0
      );
      return {
        ok: true,
        today,
        kpis: {
          accounts_count: (accounts.data || []).length,
          opportunities_count: oppList.length,
          hot_opportunities: oppList.filter((o: Record<string, unknown>) => o.lead_status === "HOT").length,
          overdue_activities_count: overdueActivities.length,
          quotations_count: (quotations.data || []).length,
          orders_count: (orders.data || []).length,
          total_pipeline_idr: totalPipelineIdr,
        },
        overdue_activities: overdueActivities.slice(0, 15),
        opportunities: oppList.slice(0, 20),
        quotations: (quotations.data || []).slice(0, 15),
        sales_orders: (orders.data || []).slice(0, 15),
        partners: (partners.data || []).slice(0, 30),
      };
    },
  },

  crm_create_prospect: {
    name: "crm_create_prospect",
    description:
      "Register or update a B2B company account, sales opportunity (with required sales_strategy & valid stage), and automatic follow-up activity in PILARK Sales CRM so it IMMEDIATELY appears in CMS Sales Pipeline & PDF reports.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        company_name: { type: "STRING" },
        industry: { type: "STRING" },
        city: { type: "STRING" },
        priority: { type: "STRING", enum: ["HOT", "WARM", "COLD"] },
        sales_strategy: {
          type: "STRING",
          enum: ["DIRECT PROJECT", "SPECIFICATION", "CONTRACTOR", "ENGINEERING PARTNER", "VENDOR REGISTRATION", "CHANNEL PARTNER"],
          description: "Default 'DIRECT PROJECT'.",
        },
        stage: {
          type: "STRING",
          enum: ["PROSPECT", "CONTACTED", "MEETING", "TECHNICAL PRESENTATION", "SPECIFICATION", "RFQ", "QUOTATION", "NEGOTIATION", "PO", "WON", "LOST"],
          description: "Default 'PROSPECT'.",
        },
        contact_name: { type: "STRING" },
        contact_email: { type: "STRING" },
        contact_whatsapp: { type: "STRING" },
        opportunity_name: { type: "STRING" },
        product: { type: "STRING", description: "e.g. IPAL Communal Tank, GRP Jacking Pipe, GRP Pipe, FRP Sheet Pile, GFRP Rebar" },
        application: { type: "STRING" },
        estimated_pilark_value: { type: "NUMBER" },
        technical_requirement: { type: "STRING" },
        next_action: { type: "STRING" },
        notes: { type: "STRING" },
      },
      required: ["company_name", "opportunity_name"],
    },
    execute: async (args, ctx) => {
      const companyName = String(args.company_name || "").trim();
      const oppName = String(args.opportunity_name || "").trim();
      if (!companyName || !oppName) {
        return { ok: false, error: "company_name dan opportunity_name wajib diisi." };
      }
      const validPriorities = ["HOT", "WARM", "COLD"];
      const priority = validPriorities.includes(String(args.priority || "").toUpperCase())
        ? String(args.priority).toUpperCase()
        : "WARM";
      const validStrategies = [
        "DIRECT PROJECT",
        "SPECIFICATION",
        "CONTRACTOR",
        "ENGINEERING PARTNER",
        "VENDOR REGISTRATION",
        "CHANNEL PARTNER",
      ];
      const salesStrategy = validStrategies.includes(String(args.sales_strategy || "").toUpperCase())
        ? String(args.sales_strategy).toUpperCase()
        : "DIRECT PROJECT";
      const validStages = [
        "PROSPECT",
        "CONTACTED",
        "MEETING",
        "TECHNICAL PRESENTATION",
        "SPECIFICATION",
        "RFQ",
        "QUOTATION",
        "NEGOTIATION",
        "PO",
        "WON",
        "LOST",
      ];
      const stage = validStages.includes(String(args.stage || "").toUpperCase())
        ? String(args.stage).toUpperCase()
        : "PROSPECT";

      // 1. Reuse existing company account if it already exists (avoids UNIQUE company_name error)
      const { data: existingAcc } = await ctx.adminDb
        .from("sales_accounts")
        .select("id, company_name")
        .ilike("company_name", companyName)
        .limit(1)
        .maybeSingle();

      let acc = existingAcc;
      if (!acc) {
        const { data: insertedAcc, error: accErr } = await ctx.adminDb
          .from("sales_accounts")
          .insert({
            company_name: companyName,
            industry: args.industry ? String(args.industry) : "Infrastructure & Utilities",
            city: args.city ? String(args.city) : "Indonesia",
            priority,
            contact_person: args.contact_name ? String(args.contact_name) : null,
            public_email: args.contact_email ? String(args.contact_email) : null,
            whatsapp_phone: args.contact_whatsapp ? String(args.contact_whatsapp) : null,
            notes: args.notes ? String(args.notes) : null,
          })
          .select("id, company_name")
          .single();
        if (accErr || !insertedAcc) {
          return { ok: false, error: `Gagal menyimpan sales_accounts: ${accErr?.message || "unknown error"}` };
        }
        acc = insertedAcc;
      }

      // 2. Insert or update sales_opportunities (includes required NOT NULL sales_strategy!)
      const followDate = addDaysIso(3);
      const estVal = Number(args.estimated_pilark_value || 0);
      const nextAction = args.next_action
        ? String(args.next_action)
        : "Initial technical qualification & proposal preparation";

      const { data: existingOpp } = await ctx.adminDb
        .from("sales_opportunities")
        .select("id, opportunity_name, stage, lead_status")
        .eq("account_id", acc.id)
        .ilike("opportunity_name", oppName)
        .limit(1)
        .maybeSingle();

      let opp: any = null;
      if (existingOpp) {
        const { data: updatedOpp, error: updErr } = await ctx.adminDb
          .from("sales_opportunities")
          .update({
            product: args.product ? String(args.product) : undefined,
            application: args.application ? String(args.application) : undefined,
            sales_strategy: salesStrategy,
            stage,
            lead_status: priority,
            estimated_pilark_value: estVal > 0 ? estVal : undefined,
            technical_requirement: args.technical_requirement ? String(args.technical_requirement) : undefined,
            notes: args.notes ? String(args.notes) : undefined,
            next_action: nextAction,
            next_follow_up: followDate,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingOpp.id)
          .select("id, opportunity_name, product, stage, lead_status, sales_strategy, updated_at")
          .single();
        if (updErr || !updatedOpp) {
          return { ok: false, error: `Gagal update sales_opportunities: ${updErr?.message || "unknown error"}` };
        }
        opp = updatedOpp;
      } else {
        const { data: insertedOpp, error: oppErr } = await ctx.adminDb
          .from("sales_opportunities")
          .insert({
            account_id: acc.id,
            opportunity_name: oppName,
            product: String(args.product || "Other GFRP / FRP / GRP Solution"),
            application: args.application ? String(args.application) : null,
            sales_strategy: salesStrategy,
            stage,
            lead_status: priority,
            probability: stage === "PROSPECT" ? 15 : 25,
            estimated_pilark_value: estVal,
            estimated_project_value: estVal,
            technical_requirement: args.technical_requirement ? String(args.technical_requirement) : null,
            notes: args.notes ? String(args.notes) : "Created via PILARK Virtual Office AI.",
            next_action: nextAction,
            next_follow_up: followDate,
          })
          .select("id, opportunity_name, product, stage, lead_status, sales_strategy, updated_at")
          .single();
        if (oppErr || !insertedOpp) {
          return { ok: false, error: `Gagal menyimpan sales_opportunities: ${oppErr?.message || "unknown error"}` };
        }
        opp = insertedOpp;
      }

      const { error: actErr } = await ctx.adminDb.from("sales_activities").insert({
        opportunity_id: opp.id,
        activity_type: "FIRST CONTACT",
        subject: `Initial technical contact — ${companyName}`,
        activity_date: todayIso(),
        due_date: todayIso(),
        status: "PLANNED",
        notes: args.notes ? String(args.notes) : "Queued by PILARK AI Sales Agent.",
      });

      const { count: totalPipelineCount } = await ctx.adminDb
        .from("sales_opportunities")
        .select("id", { count: "exact", head: true });

      return {
        ok: true,
        account: acc,
        opportunity: opp,
        activity_created: !actErr,
        total_opportunities_now: totalPipelineCount ?? null,
        next_follow_up: followDate,
      };
    },
  },

  crm_schedule_activity: {
    name: "crm_schedule_activity",
    description: "Create a sales activity (FOLLOW-UP, CALL, EMAIL, WHATSAPP, MEETING, TECHNICAL PRESENTATION, RFQ, NOTE) for an opportunity.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        opportunity_id: { type: "STRING" },
        activity_type: {
          type: "STRING",
          enum: ["FIRST CONTACT", "FOLLOW-UP", "CALL", "WHATSAPP", "EMAIL", "MEETING", "TECHNICAL PRESENTATION", "RFQ", "QUOTATION", "NOTE"],
        },
        subject: { type: "STRING" },
        due_date: { type: "STRING", description: "YYYY-MM-DD" },
        notes: { type: "STRING" },
      },
      required: ["opportunity_id", "activity_type", "subject"],
    },
    execute: async (args, ctx) => {
      const due = String(args.due_date || addDaysIso(3));
      const { data, error } = await ctx.adminDb
        .from("sales_activities")
        .insert({
          opportunity_id: String(args.opportunity_id),
          activity_type: String(args.activity_type || "FOLLOW-UP"),
          subject: String(args.subject),
          activity_date: todayIso(),
          due_date: due,
          status: "PLANNED",
          notes: String(args.notes || ""),
        })
        .select("id, opportunity_id, activity_type, subject, due_date, status")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, activity: data };
    },
  },

  crm_run_ai_prospect_finder: {
    name: "crm_run_ai_prospect_finder",
    description: "Invoke PILARK's existing sales-ai-prospect-finder to discover real public infrastructure/industrial project leads.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        product_focus: { type: "STRING", description: "e.g. GRP Jacking Pipe, FRP Sheet Pile, GFRP Rebar, Mixed GFRP / FRP / GRP" },
        market: { type: "STRING", description: "e.g. Indonesia, Jakarta, Kalimantan, Bali" },
        limit: { type: "INTEGER" },
      },
    },
    execute: async (args, ctx) => {
      const { data: accounts } = await ctx.adminDb.from("sales_accounts").select("company_name").limit(100);
      return await invokeEdgeFunction(ctx, "sales-ai-prospect-finder", {
        body: {
          product_focus: String(args.product_focus || "Mixed GFRP / FRP / GRP"),
          market: String(args.market || "Indonesia"),
          limit: Math.min(Number(args.limit || 6), 12),
          existing_accounts: (accounts || []).map((a: Record<string, unknown>) => a.company_name).filter(Boolean),
        },
      });
    },
  },

  crm_run_ai_action_plan: {
    name: "crm_run_ai_action_plan",
    description: "Invoke PILARK's sales-ai-action-plan for a specific opportunity ID and store the tactical engineering plan.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        opportunity_id: { type: "STRING" },
      },
      required: ["opportunity_id"],
    },
    execute: async (args, ctx) => {
      const oppId = String(args.opportunity_id || "");
      const { data: opp, error } = await ctx.adminDb.from("sales_opportunities").select("*").eq("id", oppId).single();
      if (error || !opp) return { ok: false, error: error?.message || "Opportunity not found." };
      return await invokeEdgeFunction(ctx, "sales-ai-action-plan", {
        body: { opportunity: opp, project: {}, stakeholders: [], contacts: [] },
      });
    },
  },

  crm_send_sales_email: {
    name: "crm_send_sales_email",
    description: "Send an external B2B sales email through PILARK's connected Zoho Mail account and log it to the CRM.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        opportunity_id: { type: "STRING" },
        to: { type: "STRING", description: "Recipient email address." },
        subject: { type: "STRING" },
        body_text: { type: "STRING", description: "Professional email body (plain text, paragraphs separated by blank lines)." },
      },
      required: ["opportunity_id", "to", "subject", "body_text"],
    },
    buildPreview: (args) => ({
      channel: "Zoho Mail (External Commercial Email)",
      to: args.to,
      subject: args.subject,
      body_preview: String(args.body_text || "").slice(0, 1200),
      opportunity_id: args.opportunity_id,
    }),
    execute: async (args, ctx) => {
      const text = String(args.body_text || "").trim();
      const html = text
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`)
        .join("");
      const form = new FormData();
      form.append("opportunity_id", String(args.opportunity_id));
      form.append("to", String(args.to));
      form.append("subject", String(args.subject));
      form.append("html", html);
      form.append("notes", text);
      return await invokeEdgeFunction(ctx, "send-sales-email", { body: form, isFormData: true });
    },
  },

  sales_create_quotation_draft: {
    name: "sales_create_quotation_draft",
    description:
      "Generate an officially numbered Draft Sales Quotation in PILARK CMS (sales_quotations + sales_quotation_lines) with 11% VAT calculation.",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        partner_id: { type: "STRING", description: "UUID from accounting_partners (customer)." },
        project_name: { type: "STRING" },
        reference: { type: "STRING" },
        delivery_time: { type: "STRING" },
        delivery_term: { type: "STRING" },
        warranty: { type: "STRING" },
        notes: { type: "STRING" },
        salesperson_name: { type: "STRING" },
        lines: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              item_code: { type: "STRING" },
              item_name: { type: "STRING" },
              description: { type: "STRING" },
              quantity: { type: "NUMBER" },
              uom: { type: "STRING" },
              unit_price: { type: "NUMBER" },
            },
            required: ["item_name", "quantity", "unit_price"],
          },
        },
      },
      required: ["partner_id", "lines"],
    },
    estimateAmountIdr: (args) => {
      const lines = Array.isArray(args.lines) ? args.lines : [];
      const sub = lines.reduce((s: number, l: Record<string, unknown>) => s + Number(l.quantity || 0) * Number(l.unit_price || 0), 0);
      return Math.round(sub * 1.11);
    },
    buildPreview: (args) => ({
      document_type: "Sales Quotation (Draft)",
      partner_id: args.partner_id,
      project_name: args.project_name || null,
      lines: args.lines,
    }),
    execute: async (args, ctx) => {
      const date = todayIso();
      const rawLines = Array.isArray(args.lines) ? args.lines : [];
      if (!rawLines.length) return { ok: false, error: "At least one quotation item line is required." };
      const lines = rawLines.map((l: Record<string, unknown>, idx: number) => {
        const qty = Number(l.quantity || 1);
        const price = Number(l.unit_price || 0);
        return {
          line_no: idx + 1,
          item_code: String(l.item_code || ""),
          item_name: String(l.item_name || "Composite Item"),
          description: String(l.description || ""),
          quantity: qty,
          uom: String(l.uom || "PCS"),
          unit_price: price,
          line_total: Math.round(qty * price * 100) / 100,
        };
      });
      const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
      const taxAmount = Math.round(subtotal * 11) / 100;
      const totalAmount = subtotal + taxAmount;

      const { data: qn, error: numErr } = await ctx.adminDb.rpc("next_sales_quotation_no", { p_date: date });
      if (numErr) return { ok: false, error: numErr.message };

      const { data: q, error: qErr } = await ctx.adminDb
        .from("sales_quotations")
        .insert({
          quotation_no: qn,
          quotation_date: date,
          project_name: args.project_name ? String(args.project_name) : null,
          partner_id: String(args.partner_id),
          reference: args.reference ? String(args.reference) : null,
          currency_code: "IDR",
          subtotal,
          tax_rate: 11,
          tax_amount: taxAmount,
          total_amount: totalAmount,
          delivery_time: String(args.delivery_time || "TBA"),
          delivery_term: args.delivery_term ? String(args.delivery_term) : null,
          warranty: String(args.warranty || "1 Year"),
          notes: args.notes ? String(args.notes) : "Drafted by PILARK AI Sales Agent.",
          salesperson_name: String(args.salesperson_name || "Sales Engineer"),
          status: "draft",
          created_by: ctx.userId || null,
        })
        .select("id, quotation_no, total_amount, status")
        .single();
      if (qErr) return { ok: false, error: qErr.message };

      const { error: lErr } = await ctx.adminDb
        .from("sales_quotation_lines")
        .insert(lines.map((l) => ({ ...l, quotation_id: q.id })));
      if (lErr) {
        await ctx.adminDb.from("sales_quotations").delete().eq("id", q.id);
        return { ok: false, error: lErr.message };
      }
      return { ok: true, quotation: q, line_count: lines.length };
    },
  },

  sales_update_quotation_status: {
    name: "sales_update_quotation_status",
    description: "Update status of an existing Sales Quotation (sent, accepted, rejected).",
    cms_module: "sales",
    parameters: {
      type: "OBJECT",
      properties: {
        quotation_id: { type: "STRING" },
        status: { type: "STRING", enum: ["draft", "sent", "accepted", "rejected"] },
      },
      required: ["quotation_id", "status"],
    },
    buildPreview: (args) => ({ quotation_id: args.quotation_id, new_status: args.status }),
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb
        .from("sales_quotations")
        .update({ status: String(args.status), updated_at: new Date().toISOString(), updated_by: ctx.userId || null })
        .eq("id", String(args.quotation_id))
        .select("id, quotation_no, status")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, quotation: data };
    },
  },

  // --------------------------------------------------------------------------
  // 5. FINANCE & ACCOUNTING (ODOO + EXPENSE CENTER)
  // --------------------------------------------------------------------------
  finance_get_odoo_director_snapshot: {
    name: "finance_get_odoo_director_snapshot",
    description:
      "Fetch live Odoo Director Dashboard financial KPIs (Cash & Bank, AR, AP, Revenue, Expenses, Net Profit, recent Customer Invoices, Vendor Bills, Draft Entries).",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        start_date: { type: "STRING", description: "YYYY-MM-DD (defaults to start of current month)" },
        end_date: { type: "STRING", description: "YYYY-MM-DD (defaults to today)" },
      },
    },
    execute: async (args, ctx) => {
      const now = new Date();
      const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      const start = String(args.start_date || firstOfMonth);
      const end = String(args.end_date || todayIso());
      return await invokeEdgeFunction(ctx, "odoo-director-dashboard", {
        method: "GET",
        query: `start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
      });
    },
  },

  finance_get_expense_inputs: {
    name: "finance_get_expense_inputs",
    description: "Inspect recent Expense Center transactions (odoo_transaction_inputs) and unreconciled bank transactions.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        limit: { type: "INTEGER" },
      },
    },
    execute: async (args, ctx) => {
      const limit = Math.min(Number(args.limit || 25), 50);
      const isMgmt = Boolean(
        ctx.isManagementPrivilege ||
          ctx.triggerSource === "command" ||
          ctx.triggerSource === "telegram" ||
          ctx.triggerSource === "finance_private_wa",
      );
      if (!isMgmt) {
        const expenses = await ctx.adminDb
          .from("odoo_transaction_inputs")
          .select("id, input_type, transaction_date, amount, reference, description, submitter_role, status, created_at")
          .eq("input_type", "reimbursement")
          .order("created_at", { ascending: false })
          .limit(limit);
        const expList = expenses.data || [];
        return {
          ok: true,
          scope: "reimbursement_only",
          expense_inputs_count: expList.length,
          draft_or_error_expenses: expList.filter((e: Record<string, unknown>) => ["draft", "error"].includes(String(e.status || ""))),
          recent_expenses: expList.slice(0, 15),
        };
      }
      const [expenses, bankTx] = await Promise.all([
        ctx.adminDb.from("odoo_transaction_inputs").select("*").order("created_at", { ascending: false }).limit(limit),
        ctx.adminDb.from("bank_transactions").select("id, transaction_date, description, amount, status").order("transaction_date", { ascending: false }).limit(limit),
      ]);
      const expList = expenses.data || [];
      const bankList = bankTx.data || [];
      return {
        ok: true,
        expense_inputs_count: expList.length,
        draft_or_error_expenses: expList.filter((e: Record<string, unknown>) => ["draft", "error"].includes(String(e.status || ""))),
        recent_expenses: expList.slice(0, 15),
        unreconciled_bank_count: bankList.filter((b: Record<string, unknown>) => b.status !== "reconciled").length,
        recent_bank_transactions: bankList.slice(0, 15),
      };
    },
  },

  finance_create_expense_draft: {
    name: "finance_create_expense_draft",
    description: "Create a draft employee reimbursement / expense entry in Expense Center (odoo_transaction_inputs).",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        transaction_date: { type: "STRING" },
        amount: { type: "NUMBER" },
        reference: { type: "STRING" },
        description: { type: "STRING" },
        submitter_role: { type: "STRING", enum: ["employee", "finance", "manager", "director"] },
      },
      required: ["amount", "description"],
    },
    estimateAmountIdr: (args) => Number(args.amount || 0),
    buildPreview: (args) => ({
      module: "Expense Center",
      amount_idr: Number(args.amount || 0),
      description: args.description,
      reference: args.reference || null,
    }),
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb
        .from("odoo_transaction_inputs")
        .insert({
          input_type: "reimbursement",
          transaction_date: String(args.transaction_date || todayIso()),
          amount: Number(args.amount || 0),
          reference: args.reference ? String(args.reference) : null,
          description: String(args.description || ""),
          submitter_role: String(args.submitter_role || "employee"),
          status: "draft",
          created_by: ctx.userId || null,
        })
        .select("id, transaction_date, amount, status, description")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, expense_draft: data };
    },
  },

  finance_sync_expense_to_odoo: {
    name: "finance_sync_expense_to_odoo",
    description: "Send an existing Expense Center transaction to Odoo Expenses workflow.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        transaction_id: { type: "STRING" },
        amount: { type: "NUMBER" },
      },
      required: ["transaction_id"],
    },
    estimateAmountIdr: (args) => Number(args.amount || 0),
    buildPreview: (args) => ({ action: "Send to Odoo Expenses", transaction_id: args.transaction_id }),
    execute: async (args, ctx) => {
      return await invokeEdgeFunction(ctx, "odoo-expense-sync", {
        body: { transaction_id: String(args.transaction_id) },
      });
    },
  },

  finance_send_private_wa: {
    name: "finance_send_private_wa",
    description:
      "Send a private WhatsApp message from CLARA (Finance Controller AI) directly to the Finance Manager via the isolated private backend channel (never visible in CMS/Admin). Always write clean plain text without markdown asterisks.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        message: {
          type: "STRING",
          description: "Clean plain-text Bahasa Indonesia message body (no markdown asterisks, max 900 chars for templates).",
        },
        message_kind: {
          type: "STRING",
          enum: ["intro", "daily_report", "reminder", "reply"],
          description: "Message category: intro, daily_report, reminder, or reply.",
        },
      },
      required: ["message"],
    },
    execute: async (args, ctx) => {
      const rawKind = String(args.message_kind || "reply").trim();
      const messageKind = (
        ["intro", "daily_report", "reminder", "reply"].includes(rawKind) ? rawKind : "reply"
      ) as "intro" | "daily_report" | "reminder" | "reply";
      const res = await sendPrivateFinanceWhatsApp(ctx.adminDb, {
        message: sanitizeCustomerMessage(String(args.message || "")),
        messageKind,
      });
      return res;
    },
  },

  executive_send_private_wa: {
    name: "executive_send_private_wa",
    description:
      "Send a strictly private WhatsApp reply to the PILARK Management member currently chatting with you. Messages are stored ONLY in the backend-only executive private table and NEVER appear in WhatsApp Center, Live Chat, Expense Center, or Command HQ. Plain text only (no Markdown asterisks).",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      properties: {
        message: {
          type: "STRING",
          description:
            "Warm, natural, concise Indonesian WhatsApp message like a real PILARK senior teammate. Plain text only, NO Markdown (**, *, _, #, backticks).",
        },
      },
      required: ["message"],
    },
    execute: async (args, ctx) => {
      if (!ctx.privateMode || !ctx.executiveWaPhone) {
        return { ok: false, error: "executive_send_private_wa hanya aktif pada mode chat pribadi manajemen." };
      }
      return await sendPrivateExecutiveWhatsApp(ctx.adminDb, {
        waId: ctx.executiveWaPhone,
        agentKey: ctx.agentKey,
        message: sanitizeCustomerMessage(String(args.message || "")),
      });
    },
  },

  odoo_read_records: {
    name: "odoo_read_records",
    description:
      "TIER 1 (FULL READ-ONLY, AUTO): Query any live Odoo 20 ERP model (account.move, account.move.line, account.account, account.journal, account.payment, account.bank.statement.line, hr.expense, hr.expense.sheet, hr.employee, res.partner, product.product, purchase.order, sale.order, account.tax, etc.) using search_read, search_count, or fields_get.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        model: {
          type: "STRING",
          description: "Odoo technical model name, e.g. 'account.move', 'hr.expense', 'account.account', 'res.partner'.",
        },
        operation: {
          type: "STRING",
          enum: ["search_read", "search_count", "fields_get"],
          description: "Defaults to 'search_read'. Use 'fields_get' to inspect exact field names of a model.",
        },
        domain_json: {
          type: "STRING",
          description: "Optional JSON string of Odoo search domain, e.g. '[[\"state\",\"=\",\"draft\"]]'. Defaults to '[]'.",
        },
        fields: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional list of field names to return, e.g. ['id','name','date','total_amount','state'].",
        },
        limit: {
          type: "INTEGER",
          description: "Maximum records to return (1-50, default 20).",
        },
        order: {
          type: "STRING",
          description: "Sort order, e.g. 'date desc, id desc' (default 'id desc').",
        },
      },
      required: ["model"],
    },
    execute: async (args) => {
      let domain: unknown[] = [];
      if (args.domain_json) {
        try {
          const parsed = JSON.parse(String(args.domain_json));
          if (Array.isArray(parsed)) domain = parsed;
        } catch {
          return { ok: false, error: "domain_json harus berupa array JSON valid, contoh: [[\"state\",\"=\",\"draft\"]]." };
        }
      }
      const fields = Array.isArray(args.fields) ? args.fields.map((f) => String(f)) : undefined;
      return await odooReadRecords({
        model: String(args.model || ""),
        operation: String(args.operation || "search_read"),
        domain,
        fields,
        limit: Number(args.limit || 50),
        order: String(args.order || "id desc"),
      });
    },
  },

  odoo_audit_reimbursements: {
    name: "odoo_audit_reimbursements",
    description:
      "MANDATORY FIRST TOOL for ANY question about reimbursement counts, totals, statuses, date ranges, or comparing an Excel reimbursement sheet against Odoo! Runs a 100% deterministic server-side audit across BOTH Odoo hr.expense (exact counts & IDR sums grouped by state: draft, in_payment, done, etc. — NEVER truncated!) AND Odoo account.move (all ERF-PILAR / Reimbursement vendor bills & payment journals, including historical ERF 001 batches that were booked in Accounting rather than hr.expense).",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        employee_name: {
          type: "STRING",
          description: "Optional employee name filter (e.g. 'Dhiego'). Leave empty for all employees.",
        },
        date_from: {
          type: "STRING",
          description: "Optional start date YYYY-MM-DD (e.g. '2026-08-01').",
        },
        date_to: {
          type: "STRING",
          description: "Optional end date YYYY-MM-DD.",
        },
      },
    },
    execute: async (args) => {
      return await odooAuditReimbursements({
        employee_name: args.employee_name ? String(args.employee_name) : null,
        date_from: args.date_from ? String(args.date_from) : null,
        date_to: args.date_to ? String(args.date_to) : null,
      });
    },
  },

  odoo_accounting_overview: {
    name: "odoo_accounting_overview",
    description:
      "FULL-ODOO ACCOUNTING X-RAY (1-call complete visibility): Returns ALL Odoo 20 journals (MISC, BILL, INV, Bank, Cash), ALL account.move counts/totals/open residuals by type & journal, hr.expense by state, account.payment inbound/outbound totals, AND the live General Ledger / Trial Balance aggregated per CoA account! Use this whenever asked for a full picture of Odoo accounting, cash/bank/CoA balances, all journals, open AP/AR, or to discover what records exist across the entire Odoo ledger.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        date_from: {
          type: "STRING",
          description: "Optional start date YYYY-MM-DD (e.g. '2026-08-01'). Leave empty for all time.",
        },
        date_to: {
          type: "STRING",
          description: "Optional end date YYYY-MM-DD.",
        },
      },
    },
    execute: async (args) => {
      return await odooAccountingOverview({
        date_from: args.date_from ? String(args.date_from) : null,
        date_to: args.date_to ? String(args.date_to) : null,
      });
    },
  },

  odoo_list_attachments: {
    name: "odoo_list_attachments",
    description:
      "Search real uploaded files/PDFs/images/payment proofs (ir.attachment) across Odoo Bills/Invoices/Journals (account.move), Purchase Orders (purchase.order), Sales Orders, Expenses (hr.expense), and Payments (account.payment) in ONE fast call. Always use this BEFORE saying whether a document or scan exists in Odoo!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        search: {
          type: "STRING",
          description: "Vendor name, bill number, PO number, or invoice ref, e.g. 'Havisena', 'Harsa', 'BILL/2026/11/0003', 'PO.007.1111.26', '105/INV'.",
        },
        res_model: { type: "STRING", description: "Optional exact Odoo model e.g. 'account.move', 'purchase.order', 'hr.expense'." },
        res_id: { type: "INTEGER", description: "Optional exact Odoo record ID." },
        limit: { type: "INTEGER", description: "Max attachments to return (default 20)." },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        const owned = await getEmployeeOwnedOdooTargets(ctx);
        const expIds = Array.from(owned.expenseIds);
        const billIds = Array.from(owned.billIds);
        if (expIds.length === 0 && billIds.length === 0) {
          return {
            ok: true,
            scope: "employee_own_only",
            attachments_count: 0,
            attachments: [],
            note: "Belum ada lampiran bukti transaksi untuk reimbursement atau pengajuan atas nama Anda di Odoo.",
          };
        }
        const searchKw = String(args.search || "").trim().toLowerCase();
        const lim = Math.min(Math.max(Number(args.limit || 20), 1), 40);
        const allAtts: Array<Record<string, unknown>> = [];
        const fetchModelAtts = async (model: string, ids: number[]) => {
          if (ids.length === 0) return;
          const res = await odooReadRecords({
            model: "ir.attachment",
            domain: [
              ["res_model", "=", model],
              ["res_id", "in", ids.slice(0, 80)],
            ],
            fields: ["id", "name", "mimetype", "file_size", "res_model", "res_id", "res_name", "create_date"],
            limit: 60,
          });
          if (res.ok && Array.isArray(res.records)) {
            for (const r of res.records as Array<Record<string, unknown>>) {
              const mime = String(r.mimetype || "").toLowerCase();
              if (!/pdf|image\/|excel|spreadsheet|word|csv/i.test(mime)) continue;
              if (searchKw) {
                const hay = `${String(r.name || "")} ${String(r.res_name || "")}`.toLowerCase();
                if (!hay.includes(searchKw)) continue;
              }
              allAtts.push({
                attachment_id: Number(r.id),
                name: String(r.name || ""),
                mimetype: String(r.mimetype || ""),
                file_size: Number(r.file_size || 0),
                res_model: String(r.res_model || model),
                res_id: Number(r.res_id || 0),
                res_name: String(r.res_name || ""),
                create_date: String(r.create_date || ""),
              });
            }
          }
        };
        await Promise.all([
          fetchModelAtts("hr.expense", expIds),
          fetchModelAtts("account.move", billIds),
        ]);
        allAtts.sort((a, b) => String(b.create_date || "").localeCompare(String(a.create_date || "")));
        return {
          ok: true,
          scope: "employee_own_only",
          attachments_count: allAtts.slice(0, lim).length,
          attachments: allAtts.slice(0, lim),
        };
      }
      return await odooSearchAttachments({
        search: args.search ? String(args.search) : null,
        res_model: args.res_model ? String(args.res_model) : null,
        res_id: args.res_id ? Number(args.res_id) : null,
        limit: args.limit ? Number(args.limit) : 20,
      });
    },
  },

  odoo_send_attachment_wa: {
    name: "odoo_send_attachment_wa",
    description:
      "Download a real PDF, image, or document attachment from Odoo (by attachment_id from odoo_list_attachments) and ACTUALLY send the file directly into the current authorized WhatsApp chat (strictly scoped to own reimbursements/inputs for non-management employees).",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      required: ["attachment_id"],
      properties: {
        attachment_id: { type: "INTEGER", description: "Exact attachment_id returned by odoo_list_attachments." },
        caption: { type: "STRING", description: "Short, warm plain-text Indonesian caption describing the document (no Markdown)." },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || "";
      if (!ctx.privateMode || !targetPhone) {
        return {
          ok: false,
          error: "Pengiriman lampiran dokumen Odoo hanya diizinkan pada chat WhatsApp internal terotorisasi.",
        };
      }
      const attId = Math.round(Number(args.attachment_id || 0));
      const dl = await odooDownloadAttachmentBinary(attId);
      if (!dl.ok || !dl.bytes) {
        return { ok: false, error: dl.error || `Gagal mengunduh attachment #${attId} dari Odoo.` };
      }

      if (!isManagementCaller(ctx)) {
        const owned = await getEmployeeOwnedOdooTargets(ctx);
        const pairKey = `${String(dl.res_model || "")}:${Number(dl.res_id || 0)}`;
        if (!owned.allowedPairs.has(pairKey)) {
          return {
            ok: false,
            error: "Akses ditolak: Anda hanya dapat meminta dokumen/bukti transaksi untuk reimbursement atas nama Anda sendiri atau transaksi yang Anda input sendiri.",
          };
        }
      }

      const channel = ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
        ? "finance_private"
        : "executive_private";
      const sendRes = await sendWhatsAppFileMedia(ctx.adminDb, {
        waPhone: targetPhone,
        fileBytes: dl.bytes,
        mimeType: dl.mimetype || "application/pdf",
        filename: dl.name || `odoo-doc-${attId}.pdf`,
        caption: args.caption
          ? String(args.caption)
          : `Lampiran asli dari Odoo: ${dl.name}${dl.res_name ? ` (${dl.res_name})` : ""}`,
        channel,
        agentKey: ctx.agentKey || "finance",
      });

      return {
        ok: sendRes.ok,
        attachment_id: attId,
        filename: dl.name,
        mimetype: dl.mimetype,
        media_type: sendRes.media_type || null,
        media_id: sendRes.media_id || null,
        message_id: sendRes.message_id || null,
        error: sendRes.error || null,
      };
    },
  },

  finance_send_executive_report_wa: {
    name: "finance_send_executive_report_wa",
    description:
      "FULL-ODOO EXECUTIVE ACCOUNTING PDF GENERATOR: Pulls LIVE data + real Odoo attachments from ANY part of Odoo 20 Accounting & ERP and sends an ultra-premium Big-4/CFO-grade multi-page A4 PDF directly into the current private Management / Finance Manager WhatsApp chat! Supports ALL 13 report types: 'bank_mutations' (WAJIB untuk rekap TOTAL SALDO / SISA SALDO REKENING BANK + seluruh mutasi masuk/keluar + lampiran bukti pengeluaran! Isi account_query='Mandiri', include_receipts=true, JANGAN isi search_query/date_from kecuali diminta filter khusus!), 'bank_outflows' (HANYA untuk daftar pengeluaran saja tanpa dana masuk — isi account_query='Mandiri'), 'draft_reimbursements', 'misc_reimbursements' (ERF MISC non-hr.expense + receipts + transfer PDF), 'all_reimbursements' (unified hr.expense + non-duplicate MISC), 'draft_bills', 'all_bills' (ALL Vendor Bills & Receipts AP across draft/posted/paid), 'customer_invoices' (ALL Customer Invoices AR), 'journal_entries' (ALL account.move journals: MISC, Bank, Cash, Purchase, Sales — filterable by journal_code!), 'general_ledger' (TRUE Buku Besar account.move.line filterable by account_query / journal_code / partner!), 'trial_balance' (Neraca Saldo aggregated per CoA account!), 'payments' (ALL Bank/Cash Inbound & Outbound Payments), and 'custom_odoo_query' (ANY Odoo model e.g. purchase.order, sale.order, stock.picking, etc. with custom_domain!). NEVER pass 'finance_snapshot' here.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      required: ["report_type"],
      properties: {
        report_type: {
          type: "STRING",
          enum: [
            "bank_mutations",
            "bank_outflows",
            "draft_reimbursements",
            "misc_reimbursements",
            "all_reimbursements",
            "draft_bills",
            "all_bills",
            "customer_invoices",
            "journal_entries",
            "general_ledger",
            "trial_balance",
            "payments",
            "custom_odoo_query",
          ],
          description:
            "Choose exact Odoo report scope: 'bank_mutations' (WAJIB bila minta rekap total saldo / sisa saldo rekening + mutasi + lampiran pengeluaran!), 'bank_outflows' (khusus daftar pengeluaran bank saja), 'draft_reimbursements', 'misc_reimbursements', 'all_reimbursements', 'draft_bills', 'all_bills', 'customer_invoices', 'journal_entries', 'general_ledger', 'trial_balance', 'payments', or 'custom_odoo_query'.",
        },
        employee_name: {
          type: "STRING",
          description: "Optional employee name filter for reimbursements (e.g. 'Dhiego').",
        },
        partner_name: {
          type: "STRING",
          description: "Optional vendor/customer/partner name filter (e.g. 'Harsa', 'Dhiego', 'PT ...') for bills, invoices, journals, GL, or payments.",
        },
        journal_code: {
          type: "STRING",
          description: "Optional journal code/name filter for journal_entries, bank_outflows, bank_mutations, or general_ledger (e.g. 'MISC', 'BILL', 'INV', 'BNK1', 'CSH1'). Leave empty for ALL journals.",
        },
        account_query: {
          type: "STRING",
          description: "Optional CoA account code or name filter for bank_outflows, bank_mutations, general_ledger, or trial_balance (e.g. 'Mandiri', '11120004', 'Kas', 'Bank', '661', 'Biaya', 'Hutang', 'Piutang').",
        },
        search_query: {
          type: "STRING",
          description: "Optional keyword filter on reference/name/memo (e.g. 'ERF', 'Havisena', 'PO000').",
        },
        state_filter: {
          type: "STRING",
          description: "Optional status filter: 'all', 'posted', 'draft', 'in_payment', 'done'.",
        },
        date_from: {
          type: "STRING",
          description: "Optional start date filter in YYYY-MM-DD format (e.g. '2026-08-01').",
        },
        date_to: {
          type: "STRING",
          description: "Optional end date filter in YYYY-MM-DD format (e.g. '2026-12-18').",
        },
        include_misc: {
          type: "BOOLEAN",
          description: "For 'all_reimbursements': true (default) merges non-duplicate MISC accounting reimbursements together with hr.expense; set false for hr.expense only.",
        },
        custom_model: {
          type: "STRING",
          description: "Only for report_type='custom_odoo_query': Odoo model name e.g. 'purchase.order', 'sale.order', 'account.bank.statement.line'.",
        },
        custom_domain_json: {
          type: "STRING",
          description: "Only for report_type='custom_odoo_query': optional JSON array string for Odoo domain filter, e.g. '[[\"state\",\"!=\",\"cancel\"]]'.",
        },
        custom_title: {
          type: "STRING",
          description: "Optional custom Indonesian report title (works for ANY report_type!).",
        },
        custom_subtitle: {
          type: "STRING",
          description: "Optional custom Indonesian report subtitle (works for ANY report_type!).",
        },
        include_signature: {
          type: "BOOLEAN",
          description: "Default true (shows Finance Controller / Finance Manager / Director title-only sign-off boxes at bottom — never personal names). Set FALSE whenever the user asks for a pure/clean recap WITHOUT tanda tangan (TTD)!",
        },
        format: {
          type: "STRING",
          enum: ["pdf", "image", "both"],
          description: "Delivery format: ALWAYS use 'pdf' (default) to send the complete official multi-page A4 PDF in 1 clean message without partial Page-1 PNG preview. Only use 'image' if the user explicitly asks for a PNG/gambar.",
        },
        include_receipts: {
          type: "BOOLEAN",
          description: "Set true to embed real Odoo attachment photos & PDF invoices/proofs directly inside the executive PDF appendix.",
        },
        caption: {
          type: "STRING",
          description: "Optional warm, concise plain-text Indonesian caption (no Markdown). Must accurately match the chosen report_type.",
        },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || "";
      if (!ctx.privateMode || !targetPhone) {
        return {
          ok: false,
          error: "Laporan keuangan eksekutif hanya dapat dikirim pada chat WhatsApp private Manajemen / Finance Manager.",
        };
      }

      const reportTypeRaw = String(args.report_type || "").trim() as FinanceExecutiveReportType;
      if (!VALID_FINANCE_REPORT_TYPES.includes(reportTypeRaw)) {
        return {
          ok: false,
          error:
            `Invalid report_type "${reportTypeRaw}". NEVER guess or use "finance_snapshot" here. ` +
            `Choose the EXACT valid report_type: ${VALID_FINANCE_REPORT_TYPES.join(", ")}. ` +
            `(For Bank Mandiri spending/pengeluaran use report_type="bank_outflows" with account_query="Mandiri"; for full bank inflow/outflow mutasi use report_type="bank_mutations" with account_query="Mandiri".)`,
        };
      }
      const reportType: FinanceExecutiveReportType = reportTypeRaw;
      const deliveryFmt = ["pdf", "image", "both"].includes(String(args.format || "pdf"))
        ? String(args.format || "pdf")
        : "pdf";
      const includeReceipts = args.include_receipts === true;
      const includeMisc = args.include_misc === false ? false : true;
      const includeSignature = args.include_signature === false ? false : true;
      let parsedCustomDomain: unknown[] | null = null;
      if (args.custom_domain_json) {
        try {
          const p = JSON.parse(String(args.custom_domain_json));
          if (Array.isArray(p)) parsedCustomDomain = p;
        } catch {
          parsedCustomDomain = null;
        }
      }

      const rendered = await generateExecutiveFinanceReport(ctx.adminDb, {
        reportType,
        employeeName: args.employee_name ? String(args.employee_name) : null,
        partnerName: args.partner_name ? String(args.partner_name) : null,
        journalCode: args.journal_code ? String(args.journal_code) : null,
        accountQuery: args.account_query ? String(args.account_query) : null,
        searchQuery: args.search_query ? String(args.search_query) : null,
        stateFilter: args.state_filter ? String(args.state_filter) : null,
        dateFrom: args.date_from ? String(args.date_from) : null,
        dateTo: args.date_to ? String(args.date_to) : null,
        includeMisc,
        includeReceipts,
        customModel: args.custom_model ? String(args.custom_model) : null,
        customDomain: parsedCustomDomain,
        customTitle: args.custom_title ? String(args.custom_title) : null,
        customSubtitle: args.custom_subtitle ? String(args.custom_subtitle) : null,
        includeSignature,
        generatePreviewPng: deliveryFmt === "image" || deliveryFmt === "both",
      });

      if (rendered.itemCount === 0) {
        return {
          ok: false,
          actual_report_type: reportType,
          item_count: 0,
          error:
            `Laporan "${reportType}" menghasilkan 0 item (kosong) — pengiriman PDF DIBATALKAN otomatis agar tidak mengirim PDF kosong ke WhatsApp! Ulangi pemanggilan TANPA filter search_query/date_from/date_to/state_filter yang terlalu sempit (mis. untuk mutasi & saldo Bank Mandiri cukup report_type="bank_mutations", account_query="Mandiri", include_receipts=true).`,
        };
      }

      const channel =
        ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
          ? "finance_private"
          : "executive_private";

      const baseCaption = args.caption
        ? String(args.caption)
        : rendered.summaryText;

      let imgResult: Record<string, unknown> | null = null;
      let pdfResult: Record<string, unknown> | null = null;

      if (deliveryFmt === "image" || deliveryFmt === "both") {
        imgResult = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.previewPngBytes,
          mimeType: "image/png",
          filename: rendered.pngFilename,
          caption:
            deliveryFmt === "both"
              ? `Ringkasan visual: ${baseCaption}`
              : baseCaption,
          channel,
          agentKey: ctx.agentKey || "finance",
        });
      }

      if (deliveryFmt === "pdf" || deliveryFmt === "both") {
        const attParts: string[] = [];
        if (rendered.receiptPagesAdded > 0) attParts.push(`${rendered.receiptPagesAdded} halaman lampiran struk foto`);
        if (rendered.mergedPdfPagesAdded > 0) attParts.push(`${rendered.mergedPdfPagesAdded} halaman lampiran PDF asli`);
        const appendixSuffix = includeReceipts && attParts.length > 0
          ? ` (lengkap dengan ${attParts.join(" + ")})`
          : "";
        pdfResult = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.pdfBytes,
          mimeType: "application/pdf",
          filename: rendered.pdfFilename,
          caption: `${baseCaption}${appendixSuffix}`,
          channel,
          agentKey: ctx.agentKey || "finance",
        });
      }

      const overallOk =
        (deliveryFmt === "both" && Boolean((imgResult as any)?.ok || (pdfResult as any)?.ok)) ||
        (deliveryFmt === "pdf" && Boolean((pdfResult as any)?.ok)) ||
        (deliveryFmt === "image" && Boolean((imgResult as any)?.ok));

      return {
        ok: overallOk,
        actual_report_type: reportType,
        report_title: rendered.reportTitle,
        summary_text: rendered.summaryText,
        item_count: rendered.itemCount,
        total_amount_idr: rendered.totalAmountIdr,
        with_receipt_count: rendered.withReceiptCount,
        ledger_pages: rendered.ledgerPageCount,
        receipt_appendix_pages: rendered.receiptPagesAdded,
        merged_pdf_pages: rendered.mergedPdfPagesAdded,
        pdf_filename: rendered.pdfFilename,
        pdf_sent: Boolean((pdfResult as any)?.ok),
        image_sent: Boolean((imgResult as any)?.ok),
        error: !overallOk ? ((pdfResult as any)?.error || (imgResult as any)?.error || "Gagal mengirim laporan.") : null,
      };
    },
  },

  prf_list_and_search: {
    name: "prf_list_and_search",
    description:
      "List and search Payment Request Forms (PRF) in PILARK CMS (payment_request_forms), preview the next official Document Register sequence number (PRF.XXX.DDMM.YY shared with QL/PO/Letters), and also list confirmed Purchase Orders eligible for PO-based PRF.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        search: { type: "STRING", description: "Optional search keyword matching PRF number, payee, PO number, purpose, or reference." },
        status: { type: "STRING", enum: ["all", "draft", "submitted", "approved", "paid", "rejected", "cancelled"] },
      },
    },
    execute: async (args, ctx) => {
      const q = String(args.search || "").trim().toLowerCase();
      const st = String(args.status || "all").toLowerCase();
      const isMgmt = isManagementCaller(ctx);
      const [prfRes, poRes, nextNoRes] = await Promise.all([
        ctx.adminDb
          .from("payment_request_forms")
          .select("*")
          .order("prf_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(80),
        isMgmt
          ? ctx.adminDb
              .from("purchase_orders")
              .select("id, order_no, status, quotation_date, total_amount, subtotal, tax_amount, payment_terms, accounting_partners(id, name)")
              .eq("status", "purchase_order")
              .order("quotation_date", { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [] }),
        ctx.adminDb.rpc("preview_payment_request_form_no"),
      ]);
      const allPrfs = (prfRes.data || []).filter((r: any) => {
        if (!isMgmt && !isEmployeeOwnedPrf(r, ctx)) return false;
        if (st !== "all" && String(r.status || "").toLowerCase() !== st) return false;
        if (q && !JSON.stringify(r).toLowerCase().includes(q)) return false;
        return true;
      });
      return {
        ok: true,
        scope: isMgmt ? "all" : "employee_own_only",
        next_document_register_prf_no: nextNoRes.data || null,
        prf_count: allPrfs.length,
        prfs: allPrfs,
        ...(isMgmt
          ? {
              confirmed_purchase_orders: (poRes.data || []).map((p: any) => ({
                id: p.id,
                order_no: p.order_no,
                vendor: p.accounting_partners?.name || null,
                partner_id: p.accounting_partners?.id || null,
                total_amount: Number(p.total_amount || 0),
                payment_terms: p.payment_terms || null,
              })),
            }
          : {}),
      };
    },
  },

  prf_create_or_update_draft: {
    name: "prf_create_or_update_draft",
    description:
      "Create a new Payment Request Form (PRF) in PILARK CMS using the official shared Document Register sequence (PRF.XXX.DDMM.YY, same sequence as PO & Quotation!), OR update an existing Draft PRF. Supports BOTH PO-linked PRFs (pass po_number e.g. 'PO.007.1111.26' + payment_stage 'DP'/'PELUNASAN' + optional percentage to auto-fill vendor & calculate amount!) AND Non-PO Direct PRFs (vendor invoice, services, operational, ERF batch). Immediately appears in CMS Expense Center -> Payment Requests (PRF) AND Central Document Register!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        prf_id: { type: "STRING", description: "Optional existing Draft PRF UUID to update. Omit to create a new PRF with next official Document Register number." },
        payee_name: { type: "STRING", description: "Vendor / recipient name (auto-filled if po_number is provided and found)." },
        purpose: { type: "STRING", description: "Clear Indonesian description / subject of payment (e.g. 'Pelunasan 65% PO.007.1111.26 Fabrikasi Roll Plate')." },
        total_amount: { type: "NUMBER", description: "Total payment amount in IDR (auto-calculated from PO total * percentage if po_number & percentage provided)." },
        subtotal: { type: "NUMBER", description: "Optional subtotal before tax in IDR." },
        tax_amount: { type: "NUMBER", description: "Optional PPN/tax amount in IDR." },
        request_category: {
          type: "STRING",
          enum: ["po_dp", "po_pelunasan", "vendor_bill", "vendor_payment", "operational", "reimbursement_batch", "other"],
        },
        po_number: { type: "STRING", description: "Optional PO number (e.g. 'PO.007.1111.26') to auto-link Purchase Order & vendor." },
        payment_stage: { type: "STRING", description: "Optional stage: 'DP', 'PELUNASAN', 'FULL', 'TERMIN', or 'OTHER'." },
        percentage: { type: "NUMBER", description: "Optional installment percentage (e.g. 35 or 65)." },
        prf_date: { type: "STRING", description: "Optional PRF date YYYY-MM-DD (defaults to today WIB)." },
        due_date: { type: "STRING", description: "Optional due date YYYY-MM-DD." },
        bank_name: { type: "STRING", description: "Recipient bank name (e.g. 'Bank Mandiri', 'BCA', 'BNI')." },
        bank_account_no: { type: "STRING", description: "Recipient bank account number." },
        bank_account_holder: { type: "STRING", description: "Account holder name (a.n.)." },
        reference_no: { type: "STRING", description: "Vendor invoice no., Odoo Bill no. (e.g. 'BILL/2026/11/0003'), or ERF ref." },
        odoo_bill_id: { type: "NUMBER", description: "Optional Odoo account.move ID of the linked Vendor Bill so its PDF invoice can be merged into the PRF PDF." },
        odoo_bill_name: { type: "STRING", description: "Optional Odoo Vendor Bill code (e.g. 'BILL/2026/11/0003')." },
        requester_name: { type: "STRING", description: "Requester name (defaults to current executive/Finance Manager or Clara)." },
        department: { type: "STRING", description: "Department (e.g. 'Finance & Accounting', 'Operations & Procurement')." },
        notes: { type: "STRING", description: "Optional notes / transfer instructions." },
        items_json: {
          type: "STRING",
          description: "Optional JSON array of line items: [{\"description\":\"...\",\"qty\":1,\"unit\":\"Lot\",\"unit_price\":1000000,\"amount\":1000000}].",
        },
      },
    },
    execute: async (args, ctx) => {
      const isMgmt = isManagementCaller(ctx);
      const normPhone = normalizeWaPhone(ctx.executiveWaPhone || "");
      const todayWib = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const prfDate = args.prf_date && /^\d{4}-\d{2}-\d{2}$/.test(String(args.prf_date)) ? String(args.prf_date) : todayWib;
      const dueDate = args.due_date && /^\d{4}-\d{2}-\d{2}$/.test(String(args.due_date)) ? String(args.due_date) : null;

      // Auto-resolve Purchase Order if po_number provided
      let poRow: any = null;
      const poNum = String(args.po_number || "").trim();
      if (poNum) {
        const { data } = await ctx.adminDb
          .from("purchase_orders")
          .select("id, order_no, partner_id, total_amount, subtotal, tax_amount, payment_terms, accounting_partners(id, name)")
          .ilike("order_no", `%${poNum}%`)
          .limit(1)
          .maybeSingle();
        if (data) poRow = data;
      }

      let payeeName = String(args.payee_name || poRow?.accounting_partners?.name || "").trim();
      let partnerId: string | null = poRow?.partner_id || poRow?.accounting_partners?.id || null;
      if (!partnerId && payeeName) {
        const { data: part } = await ctx.adminDb
          .from("accounting_partners")
          .select("id, name")
          .ilike("name", `%${payeeName}%`)
          .limit(1)
          .maybeSingle();
        if (part) {
          partnerId = part.id;
          if (!args.payee_name) payeeName = part.name;
        }
      }

      const pct = args.percentage != null && Number(args.percentage) > 0 ? Number(args.percentage) : null;
      let totalAmt = Number(args.total_amount || 0);
      if (totalAmt <= 0 && poRow && pct) {
        totalAmt = Math.round(Number(poRow.total_amount || 0) * (pct / 100) * 100) / 100;
      } else if (totalAmt <= 0 && poRow) {
        totalAmt = Number(poRow.total_amount || 0);
      }

      const taxAmt = Number(args.tax_amount || 0);
      const subAmt = Number(args.subtotal || 0) > 0 ? Number(args.subtotal) : Math.max(0, Math.round((totalAmt - taxAmt) * 100) / 100);

      let parsedItems: unknown[] = [];
      if (args.items_json) {
        try {
          const p = JSON.parse(String(args.items_json));
          if (Array.isArray(p)) parsedItems = p;
        } catch {
          parsedItems = [];
        }
      }

      const existingId = String(args.prf_id || "").trim();
      if (existingId) {
        const { data: cur, error: curErr } = await ctx.adminDb
          .from("payment_request_forms")
          .select("*")
          .eq("id", existingId)
          .maybeSingle();
        if (curErr || !cur) return { ok: false, error: "PRF tidak ditemukan." };
        if (!isMgmt && !isEmployeeOwnedPrf(cur, ctx)) {
          return { ok: false, error: "Anda hanya dapat mengedit draft PRF yang Anda buat sendiri." };
        }
        if (String(cur.status || "") !== "draft") {
          return { ok: false, error: `PRF ${cur.prf_no} berstatus '${cur.status}' (bukan Draft) sehingga tidak bisa diedit langsung.` };
        }
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (payeeName) patch.payee_name = payeeName;
        if (partnerId) patch.partner_id = partnerId;
        if (args.purpose) patch.purpose = String(args.purpose).trim();
        if (totalAmt > 0) {
          patch.total_amount = totalAmt;
          patch.subtotal = subAmt;
          patch.tax_amount = taxAmt;
        }
        if (args.request_category) patch.request_category = String(args.request_category);
        if (poRow) {
          patch.purchase_order_id = poRow.id;
          patch.po_number = poRow.order_no;
        } else if (poNum) {
          patch.po_number = poNum;
        }
        if (args.payment_stage) patch.payment_stage = String(args.payment_stage);
        if (pct != null) patch.percentage = pct;
        if (dueDate) patch.due_date = dueDate;
        if (args.bank_name) patch.bank_name = String(args.bank_name).trim();
        if (args.bank_account_no) patch.bank_account_no = String(args.bank_account_no).trim();
        if (args.bank_account_holder) patch.bank_account_holder = String(args.bank_account_holder).trim();
        if (args.reference_no) patch.reference_no = String(args.reference_no).trim();
        if (args.odoo_bill_id) patch.odoo_bill_id = Number(args.odoo_bill_id);
        if (args.odoo_bill_name) patch.odoo_bill_name = String(args.odoo_bill_name).trim();
        if (args.notes) patch.notes = String(args.notes).trim();
        if (parsedItems.length) patch.items = parsedItems;

        const { data: updated, error: updErr } = await ctx.adminDb
          .from("payment_request_forms")
          .update(patch)
          .eq("id", existingId)
          .select("*")
          .single();
        if (updErr) return { ok: false, error: updErr.message };
        return { ok: true, action: "updated_draft", prf: updated };
      }

      if (!payeeName) return { ok: false, error: "payee_name (nama vendor/penerima) wajib diisi." };
      if (!args.purpose) return { ok: false, error: "purpose (perihal/tujuan pembayaran) wajib diisi." };
      if (totalAmt <= 0) return { ok: false, error: "total_amount harus lebih besar dari 0." };

      // Atomically allocate official shared Document Register number: PRF.XXX.DDMM.YY
      const { data: prfNo, error: seqErr } = await ctx.adminDb.rpc("next_payment_request_form_no", { p_date: prfDate });
      if (seqErr || !prfNo) {
        return { ok: false, error: `Gagal membuat nomor Document Register PRF: ${seqErr?.message || "unknown"}` };
      }

      const stage = String(args.payment_stage || (args.request_category === "po_dp" ? "DP" : args.request_category === "po_pelunasan" ? "PELUNASAN" : "FULL"));
      const cat = String(args.request_category || (poRow ? (stage.toUpperCase() === "DP" ? "po_dp" : "po_pelunasan") : "vendor_payment"));
      const ownerRequester = !isMgmt
        ? String(ctx.executiveFullName || ctx.executiveName || "Operational PILARK").trim()
        : String(args.requester_name || ctx.executiveFullName || ctx.executiveName || "Finance PILARK").trim();
      const createdBySource = !isMgmt && normPhone ? `employee_wa:${normPhone}` : "clara_wa";

      const insertRow = {
        prf_no: String(prfNo),
        prf_date: prfDate,
        due_date: dueDate,
        request_category: cat,
        purchase_order_id: poRow?.id || null,
        po_number: poRow?.order_no || poNum || null,
        partner_id: partnerId,
        payee_name: payeeName,
        bank_name: args.bank_name ? String(args.bank_name).trim() : null,
        bank_account_no: args.bank_account_no ? String(args.bank_account_no).trim() : null,
        bank_account_holder: args.bank_account_holder ? String(args.bank_account_holder).trim() : payeeName,
        payment_stage: stage,
        percentage: pct,
        currency_code: "IDR",
        subtotal: subAmt,
        tax_amount: taxAmt,
        total_amount: totalAmt,
        purpose: String(args.purpose).trim(),
        reference_no: args.reference_no ? String(args.reference_no).trim() : (args.odoo_bill_name ? String(args.odoo_bill_name).trim() : null),
        items: parsedItems,
        notes: args.notes ? String(args.notes).trim() : null,
        requester_name: ownerRequester,
        department: String(args.department || (isMgmt ? "Finance & Accounting" : "Operational")).trim(),
        status: "draft",
        prepared_by: isMgmt ? "Clara — Finance Controller" : ownerRequester,
        odoo_bill_id: args.odoo_bill_id ? Number(args.odoo_bill_id) : null,
        odoo_bill_name: args.odoo_bill_name ? String(args.odoo_bill_name).trim() : null,
        created_by_source: createdBySource,
      };

      const { data: created, error: insErr } = await ctx.adminDb
        .from("payment_request_forms")
        .insert(insertRow)
        .select("*")
        .single();
      if (insErr) return { ok: false, error: insErr.message };

      return {
        ok: true,
        action: "created_draft",
        prf_no: created.prf_no,
        prf_id: created.id,
        total_amount_idr: Number(created.total_amount || 0),
        prf: created,
        next_step_tip: "Panggil prf_send_official_pdf_wa(prf_no='" + created.prf_no + "', format='pdf') agar PDF resmi Form PRF PILARK langsung terkirim ke WhatsApp!",
      };
    },
  },

  prf_send_official_pdf_wa: {
    name: "prf_send_official_pdf_wa",
    description:
      "Render the official PT Panca Integra Laguna Reksa (PILARK Composites) Payment Request Form (PRF) A4 PDF (complete with Document Register number PRF.XXX.DDMM.YY, bank transfer details, Indonesian Terbilang, 3-column approval signature matrix, and optional Odoo Bill invoice attachment) and ACTUALLY send it as 1 clean PDF document to the current authorized WhatsApp chat!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        prf_no: { type: "STRING", description: "Official PRF number e.g. 'PRF.022.1812.26'." },
        prf_id: { type: "STRING", description: "Or PRF UUID." },
        include_odoo_attachment: { type: "BOOLEAN", description: "If true and PRF is linked to an Odoo Bill, merge the vendor invoice PDF/image behind Page 1." },
        format: { type: "STRING", enum: ["pdf", "image", "both"], description: "Delivery format: ALWAYS use 'pdf' (default) to send 1 clean PDF without redundant image preview. Only use 'image' if explicitly requested." },
        caption: { type: "STRING", description: "Optional warm concise plain-text Indonesian caption." },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || "";
      if (!ctx.privateMode || !targetPhone) {
        return { ok: false, error: "Pengiriman PDF PRF hanya diizinkan pada chat WhatsApp internal terotorisasi." };
      }
      let q = ctx.adminDb.from("payment_request_forms").select("*");
      if (args.prf_id) q = q.eq("id", String(args.prf_id));
      else if (args.prf_no) q = q.ilike("prf_no", String(args.prf_no).trim());
      else return { ok: false, error: "Wajib isi prf_no atau prf_id." };

      const { data: prf, error } = await q.limit(1).maybeSingle();
      if (error || !prf) return { ok: false, error: `PRF tidak ditemukan (${args.prf_no || args.prf_id}).` };

      if (!isManagementCaller(ctx) && !isEmployeeOwnedPrf(prf as Record<string, unknown>, ctx)) {
        return {
          ok: false,
          error: "Akses ditolak: Anda hanya dapat membuka atau mengunduh PDF Payment Request Form (PRF) yang Anda buat sendiri.",
        };
      }

      const rendered = await generateOfficialPrfPdfAndPng(ctx.adminDb, prf as PrfRecord, {
        includeOdooAttachment: args.include_odoo_attachment !== false,
      });

      const channel =
        ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
          ? "finance_private"
          : "executive_private";
      const deliveryFmt = ["pdf", "image", "both"].includes(String(args.format || "pdf"))
        ? String(args.format || "pdf")
        : "pdf";
      const defaultCaption =
        `Payment Request Form resmi ${prf.prf_no} untuk ${prf.payee_name} senilai Rp ${Number(prf.total_amount || 0).toLocaleString("id-ID")} (Status: ${String(prf.status || "draft").toUpperCase()}). Sudah tercatat di Document Register & CMS Expense Center.`;
      const caption = args.caption ? String(args.caption) : defaultCaption;

      let imgRes: any = null;
      let pdfRes: any = null;
      if ((deliveryFmt === "image" || deliveryFmt === "both") && rendered.previewPngBytes.length > 0) {
        imgRes = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.previewPngBytes,
          mimeType: "image/png",
          filename: rendered.pngFilename,
          caption: deliveryFmt === "both" ? `Preview Form PRF ${prf.prf_no}` : caption,
          channel,
          agentKey: ctx.agentKey || "finance",
        });
      }
      if (deliveryFmt === "pdf" || deliveryFmt === "both" || !imgRes) {
        pdfRes = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.pdfBytes,
          mimeType: "application/pdf",
          filename: rendered.pdfFilename,
          caption,
          channel,
          agentKey: ctx.agentKey || "finance",
        });
      }
      const ok = Boolean(pdfRes?.ok || imgRes?.ok);
      return {
        ok,
        prf_no: rendered.prfNo,
        total_amount_idr: rendered.totalAmountIdr,
        merged_attachment_pages: rendered.mergedAttachmentPages,
        pdf_filename: rendered.pdfFilename,
        pdf_sent: Boolean(pdfRes?.ok),
        image_sent: Boolean(imgRes?.ok),
        error: ok ? null : (pdfRes?.error || imgRes?.error || "Gagal mengirim PDF PRF."),
      };
    },
  },

  prf_update_status: {
    name: "prf_update_status",
    description:
      "Update status of a Payment Request Form (PRF) in PILARK CMS ('submitted', 'approved', 'paid', 'rejected', 'cancelled') and optionally record Odoo payment reference. GUARDRAIL: Approval PRF ONLY by Finance Manager (or authorized Director/CMS Admin). Regular employees CANNOT approve or change PRF status!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      required: ["status"],
      properties: {
        prf_no: { type: "STRING", description: "Official PRF number e.g. 'PRF.022.1812.26'." },
        prf_id: { type: "STRING", description: "Or PRF UUID." },
        status: { type: "STRING", enum: ["draft", "submitted", "approved", "paid", "rejected", "cancelled"] },
        actor_name: { type: "STRING", description: "Who reviewed/approved/paid." },
        odoo_payment_name: { type: "STRING", description: "Optional Odoo payment code e.g. 'PBNK1/2026/12/0001'." },
        payment_reference: { type: "STRING", description: "Optional bank transfer reference." },
      },
    },
    execute: async (args, ctx) => {
      if (!ctx.privateMode || !isManagementCaller(ctx)) {
        return {
          ok: false,
          error: "Akses ditolak: Approval / perubahan status PRF hanya dapat dilakukan oleh Finance Manager.",
        };
      }
      const newStatus = String(args.status || "").toLowerCase();
      const normPhone = normalizeWaPhone(ctx.executiveWaPhone || "");
      const isFinMgr = Boolean(
        ctx.triggerSource === "finance_private_wa" ||
          (normPhone && normPhone === getFinanceManagerConfig().phone),
      );
      if (
        (newStatus === "approved" || newStatus === "paid") &&
        ctx.triggerSource === "executive_private_wa" &&
        !isFinMgr
      ) {
        return {
          ok: false,
          error: "Sesuai SOP PILARK, persetujuan (approval) Payment Request Form hanya dilakukan oleh Finance Manager. Silakan koordinasikan dengan Finance Manager untuk approval PRF ini.",
        };
      }
      let q = ctx.adminDb.from("payment_request_forms").select("*");
      if (args.prf_id) q = q.eq("id", String(args.prf_id));
      else if (args.prf_no) q = q.ilike("prf_no", String(args.prf_no).trim());
      else return { ok: false, error: "Wajib isi prf_no atau prf_id." };

      const { data: cur, error } = await q.limit(1).maybeSingle();
      if (error || !cur) return { ok: false, error: "PRF tidak ditemukan." };

      const actor = String(args.actor_name || ctx.executiveName || "Manajemen PILARK").trim();
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = { status: newStatus, updated_at: nowIso };
      if (newStatus === "submitted") {
        patch.submitted_at = nowIso;
        patch.reviewed_by = actor;
      } else if (newStatus === "approved") {
        patch.approved_at = nowIso;
        patch.approved_by = actor;
      } else if (newStatus === "paid") {
        patch.paid_at = nowIso;
        if (args.odoo_payment_name) patch.odoo_payment_name = String(args.odoo_payment_name).trim();
        if (args.payment_reference) patch.payment_reference = String(args.payment_reference).trim();
      } else if (newStatus === "rejected") {
        patch.rejected_at = nowIso;
      }

      const { data: updated, error: updErr } = await ctx.adminDb
        .from("payment_request_forms")
        .update(patch)
        .eq("id", cur.id)
        .select("*")
        .single();
      if (updErr) return { ok: false, error: updErr.message };
      return { ok: true, prf_no: updated.prf_no, status: updated.status, prf: updated };
    },
  },

  pilark_send_executive_report_wa: {
    name: "pilark_send_executive_report_wa",
    description:
      "Generate and ACTUALLY send a Big-4 / McKinsey-grade PILARK Composites Executive Visual Report (HD PNG preview + Multi-Page A4 PDF) directly into the current authorized WhatsApp chat from LIVE CMS/CRM/Odoo data. Available to ALL 8 AI Department Heads! Supported report_type: 'executive_briefing' (Aria COO 7-division boardroom pack), 'sales_pipeline' (Rama B2B CRM pipeline & prospects), 'sales_commercial' (Rama actual sales orders & quotations), 'social_branding' (Maya social media, branding & engagement), 'ops_inventory_procurement' (Dara warehouse stock & POs), 'cs_communication' (Nadia WA Center & Live Chat omnichannel), 'admin_documents' (Sinta official letters & document register), 'finance_snapshot' (Clara AR/AP/draft Odoo executive snapshot), 'rd_catalog_schedule' (Kai 76-week R&D progress & product catalog).",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["report_type"],
      properties: {
        report_type: {
          type: "STRING",
          enum: [
            "executive_briefing",
            "sales_pipeline",
            "sales_commercial",
            "social_branding",
            "ops_inventory_procurement",
            "cs_communication",
            "admin_documents",
            "finance_snapshot",
            "rd_catalog_schedule",
          ],
          description: "Exact division report type matching what the director/manager/employee requested.",
        },
        search_filter: {
          type: "STRING",
          description: "Optional keyword filter (e.g. product name, client name, or stage for sales_pipeline).",
        },
        format: {
          type: "STRING",
          enum: ["pdf", "image", "both"],
          description: "ALWAYS use 'pdf' (default) to send the complete official multi-page A4 PDF in 1 clean message. Only use 'image' if the user explicitly asks for a PNG/gambar.",
        },
        caption: {
          type: "STRING",
          description: "Optional warm, concise plain-text Indonesian caption (no Markdown).",
        },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "";
      if (!ctx.privateMode || !targetPhone) {
        return {
          ok: false,
          error: "Laporan visual/PDF eksekutif hanya dapat dikirim pada chat WhatsApp internal PILARK yang terotorisasi.",
        };
      }

      const validTypes: UniversalExecutiveReportType[] = [
        "executive_briefing",
        "sales_pipeline",
        "sales_commercial",
        "social_branding",
        "ops_inventory_procurement",
        "cs_communication",
        "admin_documents",
        "finance_snapshot",
        "rd_catalog_schedule",
      ];
      const rawType = String(args.report_type || "").trim() as UniversalExecutiveReportType;
      if (!validTypes.includes(rawType)) {
        return {
          ok: false,
          error: `Invalid report_type "${rawType}" for pilark_send_executive_report_wa. Allowed values: ${validTypes.join(", ")}. For detailed Odoo finance/bank/GL/reimbursement reports, use finance_send_executive_report_wa instead.`,
        };
      }
      const reportType: UniversalExecutiveReportType = rawType;
      const deliveryFmt = ["pdf", "image", "both"].includes(String(args.format || "pdf"))
        ? String(args.format || "pdf")
        : "pdf";

      const rendered = await generateUniversalExecutiveReport(ctx.adminDb, {
        reportType,
        searchFilter: args.search_filter ? String(args.search_filter) : null,
      });

      const channel: "executive_private" | "finance_private" | "research_team" = ctx.researchTeamMember?.phone
        ? "research_team"
        : ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
        ? "finance_private"
        : "executive_private";

      const baseCaption = args.caption ? String(args.caption) : rendered.summaryText;
      let imgResult: Record<string, unknown> | null = null;
      let pdfResult: Record<string, unknown> | null = null;

      if (deliveryFmt === "image" || deliveryFmt === "both") {
        imgResult = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.previewPngBytes,
          mimeType: "image/png",
          filename: rendered.pngFilename,
          caption: deliveryFmt === "both" ? `Ringkasan visual: ${baseCaption}` : baseCaption,
          channel,
          agentKey: ctx.agentKey || "coo",
          teamMemberId: ctx.researchTeamMember?.id ?? null,
          memberName: ctx.researchTeamMember?.name,
          memberRole: ctx.researchTeamMember?.role ?? null,
        });
      }

      if (deliveryFmt === "pdf" || deliveryFmt === "both") {
        pdfResult = await sendWhatsAppFileMedia(ctx.adminDb, {
          waPhone: targetPhone,
          fileBytes: rendered.pdfBytes,
          mimeType: "application/pdf",
          filename: rendered.pdfFilename,
          caption: baseCaption,
          channel,
          agentKey: ctx.agentKey || "coo",
          teamMemberId: ctx.researchTeamMember?.id ?? null,
          memberName: ctx.researchTeamMember?.name,
          memberRole: ctx.researchTeamMember?.role ?? null,
        });
      }

      const overallOk =
        (deliveryFmt === "both" && Boolean((imgResult as any)?.ok || (pdfResult as any)?.ok)) ||
        (deliveryFmt === "pdf" && Boolean((pdfResult as any)?.ok)) ||
        (deliveryFmt === "image" && Boolean((imgResult as any)?.ok));

      return {
        ok: overallOk,
        report_type: reportType,
        report_title: rendered.reportTitle,
        item_count: rendered.itemCount,
        page_count: rendered.pageCount,
        pdf_filename: rendered.pdfFilename,
        pdf_sent: Boolean((pdfResult as any)?.ok),
        image_sent: Boolean((imgResult as any)?.ok),
        error: !overallOk ? ((pdfResult as any)?.error || (imgResult as any)?.error || "Gagal mengirim laporan.") : null,
      };
    },
  },

  odoo_manage_draft: {
    name: "odoo_manage_draft",
    description:
      "TIER 2 (CONTROLLED DRAFT CREATE & DRAFT-ONLY EDIT, AUTO): Create a new Draft record or update fields on an existing Draft record in Odoo (e.g. fix draft hr.expense date/amount/category/description, create draft account.move/invoice/bill, update res.partner details). Server strictly blocks editing any posted/approved/submitted record.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        model: {
          type: "STRING",
          description: "Odoo technical model name, e.g. 'hr.expense', 'account.move', 'res.partner'.",
        },
        operation: {
          type: "STRING",
          enum: ["create_draft", "update_draft"],
          description: "Use 'create_draft' to create a new draft record, or 'update_draft' to edit existing draft record(s).",
        },
        record_ids: {
          type: "ARRAY",
          items: { type: "INTEGER" },
          description: "Required for update_draft: list of integer Odoo record IDs to update.",
        },
        vals_json: {
          type: "STRING",
          description: "JSON object string of fields to write, e.g. '{\"date\":\"2026-12-16\",\"total_amount\":405400}'. Never include 'state'.",
        },
      },
      required: ["model", "operation", "vals_json"],
    },
    execute: async (args, ctx) => {
      const isMgmt = Boolean(
        ctx.isManagementPrivilege ||
          ctx.triggerSource === "command" ||
          ctx.triggerSource === "telegram" ||
          ctx.triggerSource === "finance_private_wa",
      );
      const op = String(args.operation || "");
      if (!isMgmt && op !== "create_draft") {
        return {
          ok: false,
          error: "Untuk pelaporan karyawan, Clara hanya dapat membuat draft baru (create_draft) di Odoo — perubahan draft yang sudah ada dilakukan oleh Finance Manager / Director.",
        };
      }
      let vals: Record<string, unknown>;
      try {
        const parsed = JSON.parse(String(args.vals_json || "{}"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, error: "vals_json harus berupa objek JSON valid." };
        }
        vals = parsed as Record<string, unknown>;
      } catch {
        return { ok: false, error: "vals_json bukan JSON yang valid." };
      }
      const recordIds = Array.isArray(args.record_ids) ? args.record_ids.map((n) => Number(n)) : [];
      return await odooManageDraft({
        model: String(args.model || ""),
        operation: op,
        record_ids: recordIds,
        vals,
      });
    },
  },

  odoo_execute_sensitive_action: {
    name: "odoo_execute_sensitive_action",
    description:
      "TIER 3 (CONFIRMATION REQUIRED): Execute sensitive high-impact Odoo operations — Post journal/invoice/bill (action_post), Submit/Approve/Refuse Expense, Register Payment, Reset to Draft (button_draft), Cancel, Edit posted record (write_record), or Delete (unlink_record). In CMS this goes to 1-Click Approval Queue; in Private Finance Manager WhatsApp this enforces a 2-step confirmation code (call once without confirmation_code to create the code, then call with confirmation_code ONLY after the Finance Manager replies confirming).",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        model: {
          type: "STRING",
          description: "Odoo technical model name, e.g. 'account.move', 'hr.expense', 'hr.expense.sheet', 'account.payment'.",
        },
        action_type: {
          type: "STRING",
          enum: ["call_method", "write_record", "unlink_record"],
          description: "'call_method' for workflow actions (action_post, button_draft, approve_expense_sheets, etc.), 'write_record' to edit a non-draft record, or 'unlink_record' to delete.",
        },
        method_name: {
          type: "STRING",
          description: "Required for action_type='call_method', e.g. 'action_post', 'button_draft', 'button_cancel', 'action_submit_expenses', 'approve_expense_sheets', 'refuse_expense', 'action_confirm'.",
        },
        record_ids: {
          type: "ARRAY",
          items: { type: "INTEGER" },
          description: "List of integer Odoo record IDs to act on.",
        },
        vals_json: {
          type: "STRING",
          description: "Optional JSON object string required only for action_type='write_record'.",
        },
        summary: {
          type: "STRING",
          description: "Clear human-readable Indonesian summary of what will happen, including document name/ID and IDR amount.",
        },
        estimated_amount_idr: {
          type: "NUMBER",
          description: "Optional estimated IDR amount affected by this sensitive action.",
        },
        confirmation_code: {
          type: "STRING",
          description: "Private WhatsApp mode ONLY: pass the confirmation code (e.g. 'FIN-4821') ONLY AFTER the Finance Manager has explicitly replied confirming execution.",
        },
        cancel_confirmation_code: {
          type: "STRING",
          description: "Private WhatsApp mode ONLY: pass the confirmation code if the Finance Manager replied cancelling the pending action.",
        },
      },
      required: ["model", "action_type", "record_ids", "summary"],
    },
    estimateAmountIdr: (args) => Number(args.estimated_amount_idr || 0),
    buildPreview: (args) => ({
      tier: "Tier 3 — Sensitive Odoo Action",
      model: args.model,
      action_type: args.action_type,
      method_name: args.method_name || null,
      record_ids: args.record_ids,
      vals_json: args.vals_json || null,
      summary: args.summary,
      estimated_amount_idr: Number(args.estimated_amount_idr || 0),
    }),
    execute: async (args, ctx) => {
      const model = String(args.model || "").trim();
      const actionType = String(args.action_type || "").trim();
      const methodName = args.method_name ? String(args.method_name).trim() : undefined;
      const recordIds = Array.isArray(args.record_ids)
        ? args.record_ids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      const summary = String(args.summary || `${actionType} on ${model}`).trim();
      let vals: Record<string, unknown> = {};
      if (args.vals_json) {
        try {
          const parsed = JSON.parse(String(args.vals_json));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            vals = parsed as Record<string, unknown>;
          }
        } catch {
          return { ok: false, error: "vals_json bukan JSON valid." };
        }
      }

      // --- PRIVATE WHATSAPP MODE: Server-Enforced 2-Step Confirmation (100% invisible in CMS/Admin) ---
      if (ctx.privateMode) {
        const notifyEscalatedEmployee = async (
          esc: Record<string, unknown>,
          msgText: string,
        ): Promise<boolean> => {
          const empPhone = String(esc.employee_wa_phone || "").trim();
          const empName = String(esc.employee_name || "Karyawan PILARK").trim();
          if (!empPhone || !msgText) return false;
          try {
            const hookSecret = (Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") ?? "").trim();
            const res = await fetch(`${ctx.supabaseUrl}/functions/v1/whatsapp-employee-reimburse`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ctx.serviceRoleKey}`,
                ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
              },
              body: JSON.stringify({
                action: "send_employee_update",
                wa_phone: empPhone,
                employee_name: empName,
                message: msgText,
              }),
              signal: AbortSignal.timeout(15000),
            });
            return res.ok;
          } catch (e) {
            console.warn("Failed to send employee escalation follow-up WA:", e);
            return false;
          }
        };

        const cancelCode = String(args.cancel_confirmation_code || "").trim().toUpperCase();
        if (cancelCode) {
          const { data: cancelledRow } = await ctx.adminDb
            .from("finance_odoo_private_confirmations")
            .select("*")
            .eq("confirmation_code", cancelCode)
            .eq("status", "pending")
            .maybeSingle();

          await ctx.adminDb
            .from("finance_odoo_private_confirmations")
            .update({ status: "cancelled" })
            .eq("confirmation_code", cancelCode)
            .eq("status", "pending");

          let employeeNotified = false;
          const storedCancelVals =
            cancelledRow?.vals && typeof cancelledRow.vals === "object"
              ? (cancelledRow.vals as Record<string, unknown>)
              : {};
          const esc =
            storedCancelVals.escalation_context && typeof storedCancelVals.escalation_context === "object"
              ? (storedCancelVals.escalation_context as Record<string, unknown>)
              : null;
          if (esc && esc.source === "employee_wa_escalation") {
            const { name: managerName } = getFinanceManagerConfig();
            const empName = String(esc.employee_name || "Rekan PILARK").trim();
            const expId = Array.isArray(cancelledRow?.record_ids) ? Number(cancelledRow.record_ids[0] || 0) : 0;
            const actWord = esc.requested_action === "update" ? "perubahan" : "penghapusan";
            employeeNotified = await notifyEscalatedEmployee(
              esc,
              `Halo ${empName}, izin update ya — terkait permintaan ${actWord} pengajuan${expId > 0 ? ` Expense #${expId}` : ""} (${String(esc.description || "reimburse")}) yang statusnya sudah diproses di Odoo, saat ini belum dapat disetujui oleh ${managerName}, jadi datanya tetap dipertahankan seperti semula ya. Kalau ada hal lain yang perlu dibantu, kabari saya aja.`,
            );
          }

          return {
            ok: true,
            status: "cancelled",
            confirmation_code: cancelCode,
            employee_notified: employeeNotified,
            message: `Permintaan ${cancelCode} telah dibatalkan${employeeNotified ? " dan karyawan terkait sudah dikabari" : ""}.`,
          };
        }

        const confCode = String(args.confirmation_code || "").trim().toUpperCase();
        if (!confCode) {
          // Step 1: NEVER execute yet! Create pending confirmation code & snapshot live Odoo records.
          const snapshot = await inspectOdooTargetSnapshot(model, recordIds);
          const code = `FIN-${Math.floor(1000 + Math.random() * 9000)}`;
          const { error: insErr } = await ctx.adminDb.from("finance_odoo_private_confirmations").insert({
            confirmation_code: code,
            model,
            action_type: actionType,
            record_ids: recordIds,
            vals: { method_name: methodName || null, vals },
            summary_text: summary,
            status: "pending",
            requested_by_wa_id: normalizeWaPhone(ctx.executiveWaPhone || getFinanceManagerConfig().phone || "") || null,
          });
          if (insErr) return { ok: false, error: `Gagal membuat kode konfirmasi: ${insErr.message}` };
          return {
            ok: true,
            status: "awaiting_wa_confirmation",
            confirmation_code: code,
            snapshot,
            message:
              `STOP — Aksi sensitif belum dieksekusi. Sampaikan detail rencana aksi secara hangat dan natural ke Finance Manager via finance_send_private_wa (cukup bilang kalau oke bisa langsung balas "oke" atau "setuju", tidak perlu mengetik ulang kode; cantumkan ref ${code} secara ringan di akhir saja), lalu tunggu balasan persetujuan dari Finance Manager.`,
          };
        }

        // Step 2: Verify confirmation code + prove a REAL inbound WA reply arrived AFTER code creation!
        const { data: pending, error: pErr } = await ctx.adminDb
          .from("finance_odoo_private_confirmations")
          .select("*")
          .eq("confirmation_code", confCode)
          .eq("status", "pending")
          .maybeSingle();

        if (pErr || !pending) {
          return {
            ok: false,
            error: `Kode konfirmasi "${confCode}" tidak ditemukan atau sudah digunakan/kedaluwarsa.`,
          };
        }
        if (new Date(pending.expires_at).getTime() < Date.now()) {
          await ctx.adminDb
            .from("finance_odoo_private_confirmations")
            .update({ status: "expired" })
            .eq("id", pending.id);
          return {
            ok: false,
            error: `Kode konfirmasi "${confCode}" sudah kedaluwarsa. Buat permintaan konfirmasi baru.`,
          };
        }

        // Mathematical anti-self-approval check: an inbound WhatsApp message from Finance Manager or Executive MUST exist AFTER created_at
        const { phone, name: managerName } = getFinanceManagerConfig();
        const approverPhone = ctx.executiveWaPhone || phone;
        const [{ data: finPostReplies }, { data: execPostReplies }] = await Promise.all([
          ctx.adminDb
            .from("finance_whatsapp_private_messages")
            .select("id, created_at")
            .eq("wa_id", approverPhone)
            .eq("direction", "inbound")
            .gt("created_at", pending.created_at)
            .limit(1),
          ctx.adminDb
            .from("executive_whatsapp_private_messages")
            .select("id, created_at")
            .eq("wa_id", approverPhone)
            .eq("direction", "inbound")
            .gt("created_at", pending.created_at)
            .limit(1),
        ]);

        const hasPostReply =
          (Array.isArray(finPostReplies) && finPostReplies.length > 0) ||
          (Array.isArray(execPostReplies) && execPostReplies.length > 0);
        if (!hasPostReply) {
          return {
            ok: false,
            blocked_by_guardrail: true,
            error:
              `Guardrail Tier 3: Belum ada balasan WhatsApp baru dari ${ctx.executiveName || managerName} setelah kode "${confCode}" dibuat. Clara tidak boleh menyetujui aksinya sendiri — minta konfirmasi dulu dan tunggu balasan.`,
          };
        }

        const storedVals = pending.vals && typeof pending.vals === "object" ? (pending.vals as Record<string, unknown>) : {};
        const esc =
          storedVals.escalation_context && typeof storedVals.escalation_context === "object"
            ? (storedVals.escalation_context as Record<string, unknown>)
            : null;
        const pendingIds = Array.isArray(pending.record_ids)
          ? pending.record_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
          : [];

        const execRes: Record<string, unknown> =
          pendingIds.length === 0 && esc?.source === "employee_wa_escalation"
            ? { ok: true, tier: 3, local_only: true, message: "Expense Center record updated without Odoo ID." }
            : await executeOdooSensitiveActionNow({
                model: String(pending.model),
                action_type: String(pending.action_type),
                method_name: storedVals.method_name ? String(storedVals.method_name) : undefined,
                record_ids: pendingIds,
                vals: (storedVals.vals && typeof storedVals.vals === "object" ? storedVals.vals : {}) as Record<string, unknown>,
              });

        await ctx.adminDb
          .from("finance_odoo_private_confirmations")
          .update({
            status: execRes.ok ? "executed" : "failed",
            execution_result: execRes,
            executed_at: new Date().toISOString(),
          })
          .eq("id", pending.id);

        // If this was an employee WA escalation for a non-draft expense, sync Expense Center & notify employee!
        let employeeNotified = false;
        if (execRes.ok && esc && esc.source === "employee_wa_escalation") {
          const txInputId = String(esc.transaction_input_id || "").trim();
          const expId = Array.isArray(pending.record_ids) ? Number(pending.record_ids[0] || 0) : 0;
          const empName = String(esc.employee_name || "Rekan PILARK").trim();
          const cleanDesc = String(esc.description || "reimburse");
          if (txInputId) {
            if (esc.requested_action === "delete") {
              await ctx.adminDb
                .from("odoo_transaction_inputs")
                .update({
                  status: "cancelled",
                  odoo_expense_id: null,
                  odoo_expense_state: "cancelled",
                  odoo_state: "cancelled",
                  error_message: `Dihapus dengan izin ${managerName} via WhatsApp`,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", txInputId);
            } else if (esc.requested_action === "update") {
              const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
              if (Number(esc.new_amount || 0) > 0) patch.amount = Number(esc.new_amount);
              if (esc.new_date) patch.transaction_date = String(esc.new_date);
              if (esc.new_description) patch.description = String(esc.new_description);
              await ctx.adminDb.from("odoo_transaction_inputs").update(patch).eq("id", txInputId);
            }
          }
          const actDone =
            esc.requested_action === "update"
              ? `perubahan pada pengajuan${expId > 0 ? ` Expense #${expId}` : ""} (${cleanDesc}) sudah saya perbarui`
              : `pengajuan${expId > 0 ? ` Expense #${expId}` : ""} (${cleanDesc}) sudah saya hapus`;
          employeeNotified = await notifyEscalatedEmployee(
            esc,
            `Halo ${empName}, izin update ya — permintaan Anda sudah mendapat persetujuan dari ${managerName}, jadi ${actDone} di Odoo dan Expense Center. Kalau ada struk pengganti yang mau dikirim, langsung kirim ke sini aja ya.`,
          );
        }

        return { ...execRes, confirmation_code: confCode, employee_notified: employeeNotified };
      }

      // --- CMS / ADMIN MODE (Already passed 1-Click Director Approval Queue!) ---
      return await executeOdooSensitiveActionNow({
        model,
        action_type: actionType,
        method_name: methodName,
        record_ids: recordIds,
        vals,
      });
    },
  },

  // --------------------------------------------------------------------------
  // 6. PROCUREMENT & INVENTORY
  // --------------------------------------------------------------------------
  inventory_get_stock_status: {
    name: "inventory_get_stock_status",
    description:
      "Read ERP inventory products, current Main Warehouse stock balances, zero-stock items, confirmed POs awaiting receipt, and confirmed SOs awaiting delivery.",
    cms_module: "inventory",
    parameters: { type: "OBJECT", properties: {} },
    execute: async (_args, ctx) => {
      const [products, balances, locations, pos, sos, rfqs] = await Promise.all([
        ctx.adminDb.from("inventory_products").select("id, product_code, name, unit, selling_price, standard_cost, is_active").eq("is_active", true).order("product_code"),
        ctx.adminDb.from("inventory_balances").select("product_id, location_id, quantity, stock_value"),
        ctx.adminDb.from("inventory_locations").select("id, code, name").eq("is_active", true),
        ctx.adminDb.from("purchase_orders").select("id, order_no, order_date, total_amount, status, accounting_partners(name)").eq("status", "purchase_order").order("order_date", { ascending: false }).limit(25),
        ctx.adminDb.from("sales_orders").select("id, order_no, order_date, total_amount, status, accounting_partners(name)").eq("status", "sales_order").order("order_date", { ascending: false }).limit(25),
        ctx.adminDb.from("purchase_orders").select("id, order_no, quotation_date, total_amount, status, accounting_partners(name)").in("status", ["quotation", "sent"]).order("quotation_date", { ascending: false }).limit(25),
      ]);
      const balMap = new Map<string, { qty: number; value: number }>();
      for (const b of balances.data || []) {
        const cur = balMap.get(b.product_id) || { qty: 0, value: 0 };
        cur.qty += Number(b.quantity || 0);
        cur.value += Number(b.stock_value || 0);
        balMap.set(b.product_id, cur);
      }
      const catalog = (products.data || []).map((p: Record<string, unknown>) => {
        const st = balMap.get(String(p.id)) || { qty: 0, value: 0 };
        return { ...p, quantity_on_hand: st.qty, stock_value: st.value };
      });
      const zeroStock = catalog.filter((p) => p.quantity_on_hand <= 0);
      return {
        ok: true,
        kpis: {
          active_products: catalog.length,
          total_units: catalog.reduce((s, p) => s + p.quantity_on_hand, 0),
          total_stock_value_idr: catalog.reduce((s, p) => s + p.stock_value, 0),
          zero_stock_count: zeroStock.length,
          open_rfqs_count: (rfqs.data || []).length,
          confirmed_pos_awaiting_receipt: (pos.data || []).length,
          confirmed_sos_awaiting_delivery: (sos.data || []).length,
        },
        locations: locations.data || [],
        zero_stock_items: zeroStock.slice(0, 20),
        stock_summary: catalog.slice(0, 30),
        open_rfqs: rfqs.data || [],
        pos_awaiting_receipt: pos.data || [],
        sos_awaiting_delivery: sos.data || [],
      };
    },
  },

  purchase_create_rfq_draft: {
    name: "purchase_create_rfq_draft",
    description:
      "Create an officially numbered supplier RFQ draft (purchase_orders + purchase_order_lines) with PILARK standard payment terms.",
    cms_module: "purchase",
    parameters: {
      type: "OBJECT",
      properties: {
        partner_id: { type: "STRING", description: "Vendor UUID from accounting_partners." },
        reference: { type: "STRING" },
        validity_date: { type: "STRING" },
        payment_terms: { type: "STRING" },
        notes: { type: "STRING" },
        lines: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              product_id: { type: "STRING" },
              description: { type: "STRING" },
              quantity: { type: "NUMBER" },
              unit_price: { type: "NUMBER" },
              tax_rate: { type: "NUMBER" },
            },
            required: ["description", "quantity", "unit_price"],
          },
        },
      },
      required: ["partner_id", "lines"],
    },
    estimateAmountIdr: (args) => {
      const lines = Array.isArray(args.lines) ? args.lines : [];
      return lines.reduce((s: number, l: Record<string, unknown>) => s + Number(l.quantity || 0) * Number(l.unit_price || 0), 0);
    },
    buildPreview: (args) => ({
      document_type: "Supplier RFQ (Draft)",
      partner_id: args.partner_id,
      payment_terms: args.payment_terms || "DP 35% dan Pelunasan 65% Sebelum Dikirim",
      lines: args.lines,
    }),
    execute: async (args, ctx) => {
      const date = todayIso();
      const rawLines = Array.isArray(args.lines) ? args.lines : [];
      if (!rawLines.length) return { ok: false, error: "At least one purchase line is required." };
      const paymentTerms = String(args.payment_terms || "DP 35% dan Pelunasan 65% Sebelum Dikirim");
      const { data: orderNo, error: noErr } = await ctx.adminDb.rpc("next_purchase_order_no", { p_date: date });
      if (noErr) return { ok: false, error: noErr.message };

      const { data: order, error: oErr } = await ctx.adminDb
        .from("purchase_orders")
        .insert({
          order_no: orderNo,
          status: "quotation",
          partner_id: String(args.partner_id),
          quotation_date: date,
          validity_date: args.validity_date ? String(args.validity_date) : addDaysIso(14),
          reference: args.reference ? String(args.reference) : null,
          payment_terms: paymentTerms,
          notes: args.notes ? String(args.notes) : "Drafted by PILARK Supply Chain AI.",
          created_by: ctx.userId || null,
        })
        .select("id, order_no, status")
        .single();
      if (oErr) return { ok: false, error: oErr.message };

      const formattedLines = rawLines.map((l: Record<string, unknown>, idx: number) => ({
        purchase_order_id: order.id,
        line_no: idx + 1,
        product_id: l.product_id ? String(l.product_id) : null,
        description: String(l.description || "Procurement Item"),
        quantity: Number(l.quantity || 1),
        unit_price: Number(l.unit_price || 0),
        discount_percent: 0,
        tax_rate: Number(l.tax_rate ?? 11),
      }));
      const { error: lErr } = await ctx.adminDb.from("purchase_order_lines").insert(formattedLines);
      if (lErr) return { ok: false, error: lErr.message };
      await ctx.adminDb.rpc("recalc_purchase_order", { p_purchase_order_id: order.id });
      return { ok: true, rfq: order, line_count: formattedLines.length };
    },
  },

  purchase_confirm_and_sync_po: {
    name: "purchase_confirm_and_sync_po",
    description: "Confirm an open RFQ into a Purchase Order and synchronize it with Odoo.",
    cms_module: "purchase",
    parameters: {
      type: "OBJECT",
      properties: {
        purchase_order_id: { type: "STRING" },
        estimated_amount_idr: { type: "NUMBER" },
      },
      required: ["purchase_order_id"],
    },
    estimateAmountIdr: (args) => Number(args.estimated_amount_idr || 0),
    buildPreview: (args) => ({
      action: "Confirm Purchase Order & Sync to Odoo",
      purchase_order_id: args.purchase_order_id,
      estimated_amount_idr: Number(args.estimated_amount_idr || 0),
    }),
    execute: async (args, ctx) => {
      const id = String(args.purchase_order_id);
      const { error } = await ctx.adminDb.rpc("confirm_purchase_order", { p_purchase_order_id: id });
      if (error) return { ok: false, error: error.message };
      const sync = await invokeEdgeFunction(ctx, "odoo-purchase-sync", {
        body: { action: "sync_purchase_order", purchase_order_id: id },
      });
      return { ok: true, confirmed: true, odoo_sync: sync };
    },
  },

  inventory_post_adjustment: {
    name: "inventory_post_adjustment",
    description: "Post a physical inventory stock adjustment (increase or decrease) with accounting journal entry.",
    cms_module: "inventory",
    parameters: {
      type: "OBJECT",
      properties: {
        product_id: { type: "STRING" },
        location_id: { type: "STRING" },
        adjustment_type: { type: "STRING", enum: ["increase", "decrease"] },
        quantity: { type: "NUMBER" },
        unit_cost: { type: "NUMBER" },
        reason: { type: "STRING" },
      },
      required: ["product_id", "location_id", "adjustment_type", "quantity", "reason"],
    },
    estimateAmountIdr: (args) => Number(args.quantity || 0) * Number(args.unit_cost || 0),
    buildPreview: (args) => ({
      action: "Inventory Stock Adjustment",
      product_id: args.product_id,
      location_id: args.location_id,
      type: args.adjustment_type,
      quantity: args.quantity,
      unit_cost: args.unit_cost || 0,
      reason: args.reason,
    }),
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb.rpc("adjust_inventory_stock", {
        p_product_id: String(args.product_id),
        p_location_id: String(args.location_id),
        p_adjustment_type: String(args.adjustment_type),
        p_quantity: Number(args.quantity),
        p_unit_cost: Number(args.unit_cost || 0),
        p_reason: String(args.reason),
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, adjustment: data };
    },
  },

  // --------------------------------------------------------------------------
  // 7. ADMINISTRATION, HR/GA & DOCUMENT REGISTER
  // --------------------------------------------------------------------------
  correspondence_create_company_letter: {
    name: "correspondence_create_company_letter",
    description:
      "Draft an official PT Panca Integra Laguna Reksa (PILARK) Company Letter (REF or HR, External or Internal, Indonesian or English) with automatic official letter numbering.",
    cms_module: "correspondence",
    parameters: {
      type: "OBJECT",
      properties: {
        category: { type: "STRING", enum: ["REF", "HR"] },
        direction: { type: "STRING", enum: ["E", "I"], description: "E = External, I = Internal" },
        language: { type: "STRING", enum: ["id", "en"] },
        recipient_name: { type: "STRING" },
        recipient_department: { type: "STRING" },
        recipient_company: { type: "STRING" },
        recipient_location: { type: "STRING" },
        appendix: { type: "STRING" },
        subject: { type: "STRING" },
        body: { type: "STRING", description: "Formal letter body; separate paragraphs with blank lines." },
        signatory_name: { type: "STRING" },
        signatory_position: { type: "STRING" },
      },
      required: ["category", "direction", "subject", "body"],
    },
    buildPreview: (args) => ({
      document_type: `Company Letter (${args.category}/${args.direction})`,
      recipient: `${args.recipient_name || ""} — ${args.recipient_company || ""}`.trim(),
      subject: args.subject,
      body_preview: String(args.body || "").slice(0, 800),
    }),
    execute: async (args, ctx) => {
      const category = String(args.category || "REF");
      const direction = String(args.direction || "E");
      const { data: no, error: nErr } = await ctx.adminDb.rpc("next_company_letter_no", {
        p_category: category,
        p_direction: direction,
      });
      if (nErr) return { ok: false, error: nErr.message };
      const seq = Number(String(no).split("/")[0]) || 1;
      const { data, error } = await ctx.adminDb
        .from("company_letters")
        .insert({
          letter_date: todayIso(),
          category,
          direction,
          language: String(args.language || "id"),
          appendix: args.appendix ? String(args.appendix) : null,
          recipient_name: args.recipient_name ? String(args.recipient_name) : null,
          recipient_department: args.recipient_department ? String(args.recipient_department) : null,
          recipient_company: args.recipient_company ? String(args.recipient_company) : null,
          recipient_location: args.recipient_location ? String(args.recipient_location) : null,
          subject: String(args.subject),
          body: String(args.body),
          signatory_name: String(args.signatory_name || "Authorized Signatory"),
          signatory_position: String(args.signatory_position || "Director"),
          sequence_no: seq,
          letter_no: no,
          status: "draft",
          created_by: ctx.userId || null,
        })
        .select("id, letter_no, subject, status")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, letter: data };
    },
  },

  correspondence_update_letter_status: {
    name: "correspondence_update_letter_status",
    description: "Update the status of an official Company Letter (draft, issued, cancelled).",
    cms_module: "correspondence",
    parameters: {
      type: "OBJECT",
      properties: {
        letter_id: { type: "STRING" },
        status: { type: "STRING", enum: ["draft", "issued", "cancelled"] },
      },
      required: ["letter_id", "status"],
    },
    buildPreview: (args) => ({ letter_id: args.letter_id, new_status: args.status }),
    execute: async (args, ctx) => {
      const { data, error } = await ctx.adminDb
        .from("company_letters")
        .update({ status: String(args.status), updated_at: new Date().toISOString(), updated_by: ctx.userId || null })
        .eq("id", String(args.letter_id))
        .select("id, letter_no, status")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, letter: data };
    },
  },

  document_register_search: {
    name: "document_register_search",
    description: "Search across PILARK's central Document Register: Quotations, Purchase Orders, Payment Request Forms (PRF), and Company Letters.",
    cms_module: "correspondence",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Optional search string matching number, subject, project, or partner." },
        doc_type: { type: "STRING", enum: ["all", "quotation", "purchase_order", "payment_request_form", "letter"] },
      },
    },
    execute: async (args, ctx) => {
      const q = String(args.query || "").trim().toLowerCase();
      const docType = String(args.doc_type || "all");
      const results: Record<string, unknown>[] = [];
      if (docType === "all" || docType === "quotation") {
        const r = await ctx.adminDb.from("sales_quotations").select("id, quotation_no, quotation_date, project_name, total_amount, status, accounting_partners(name)").order("quotation_date", { ascending: false }).limit(25);
        for (const x of r.data || []) results.push({ type: "quotation", number: x.quotation_no, date: x.quotation_date, title: x.project_name, party: (x.accounting_partners as Record<string, unknown>)?.name, total: x.total_amount, status: x.status, id: x.id });
      }
      if (docType === "all" || docType === "purchase_order") {
        const r = await ctx.adminDb.from("purchase_orders").select("id, order_no, quotation_date, reference, total_amount, status, accounting_partners(name)").order("quotation_date", { ascending: false }).limit(25);
        for (const x of r.data || []) results.push({ type: "purchase_order", number: x.order_no, date: x.quotation_date, title: x.reference, party: (x.accounting_partners as Record<string, unknown>)?.name, total: x.total_amount, status: x.status, id: x.id });
      }
      if (docType === "all" || docType === "payment_request_form") {
        const r = await ctx.adminDb.from("payment_request_forms").select("id, prf_no, prf_date, payee_name, purpose, total_amount, status, po_number").order("prf_date", { ascending: false }).limit(25);
        for (const x of r.data || []) results.push({ type: "payment_request_form", number: x.prf_no, date: x.prf_date, title: x.purpose, party: x.payee_name, po_number: x.po_number, total: x.total_amount, status: x.status, id: x.id });
      }
      if (docType === "all" || docType === "letter") {
        const r = await ctx.adminDb.from("company_letters").select("id, letter_no, letter_date, category, direction, recipient_company, subject, status").order("letter_date", { ascending: false }).limit(25);
        for (const x of r.data || []) results.push({ type: "letter", number: x.letter_no, date: x.letter_date, title: x.subject, party: x.recipient_company, status: x.status, id: x.id });
      }
      const filtered = q ? results.filter((r) => JSON.stringify(r).toLowerCase().includes(q)) : results;
      return { ok: true, count: filtered.length, documents: filtered.slice(0, 35) };
    },
  },

  // --------------------------------------------------------------------------
  // 8. RESEARCH & DEVELOPMENT (ENTERPRISE 76-WEEK SCHEDULE & LIVE COORDINATION)
  // --------------------------------------------------------------------------
  research_get_schedule_overview: {
    name: "research_get_schedule_overview",
    description:
      "Inspect the 76-week PILARK Research Schedule (research_schedule_items) with live Jakarta current_week, real progress %, baseline vs actual variance, overdue/delayed detection, group rollups, and flexible filters (group_code, search, status_filter, only_overdue, only_this_week).",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      properties: {
        group_code: { type: "STRING", description: "Filter by main group or work package code prefix, e.g. '8' or '8.1' or '5'." },
        search: { type: "STRING", description: "Search keyword across code, name, assignee/PIC, notes, or deliverable." },
        status_filter: { type: "STRING", enum: ["all", "planned", "in_progress", "completed", "delayed", "on_hold"] },
        priority_filter: { type: "STRING", enum: ["all", "low", "normal", "high", "critical"] },
        only_overdue: { type: "BOOLEAN", description: "If true, return only tasks whose end_week < current_week and progress < 100." },
        only_this_week: { type: "BOOLEAN", description: "If true, return tasks active during current_week." },
      },
    },
    execute: async (args, ctx) => {
      const wbsCmp = (a: string, b: string) => {
        const pa = String(a || "").split(".").map((p) => (Number.isFinite(Number(p)) ? Number(p) : p.toLowerCase()));
        const pb = String(b || "").split(".").map((p) => (Number.isFinite(Number(p)) ? Number(p) : p.toLowerCase()));
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i++) {
          if (i >= pa.length) return -1;
          if (i >= pb.length) return 1;
          if (pa[i] === pb[i]) continue;
          if (typeof pa[i] === "number" && typeof pb[i] === "number") return (pa[i] as number) - (pb[i] as number);
          return String(pa[i]).localeCompare(String(pb[i]));
        }
        return 0;
      };

      const nowWibParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date()).split("-").map(Number);
      const monthOffset = (nowWibParts[0] - 2026) * 12 + (nowWibParts[1] - 8); // Aug 2026 = week 1
      const currentWeek = monthOffset < 0 ? 0 : Math.max(1, monthOffset * 4 + Math.min(4, Math.ceil(nowWibParts[2] / 7)));

      const { data, error } = await ctx.adminDb
        .from("research_schedule_items")
        .select(
          "id, code, name, level, item_type, start_week, end_week, duration_weeks, baseline_start_week, baseline_end_week, status, progress, priority, assignee, deliverable, dependency, risk, budget, result_summary, notes, is_milestone, last_updated_by_name, last_update_source, updated_at",
        )
        .limit(500);
      if (error) return { ok: false, error: error.message };

      const allItems = (data || []).sort((a: any, b: any) => wbsCmp(a.code, b.code));
      const leafTasks = allItems.filter((i: any) => Number(i.level || 3) >= 3);
      const overallProgress = leafTasks.length
        ? Math.round(leafTasks.reduce((s: number, i: any) => s + Number(i.progress || 0), 0) / leafTasks.length)
        : 0;
      const overdueItems = leafTasks.filter(
        (i: any) => Number(i.end_week || 0) > 0 && Number(i.end_week) < currentWeek && Number(i.progress || 0) < 100 && i.status !== "completed",
      );
      const shiftedItems = allItems.filter(
        (i: any) =>
          (i.baseline_start_week != null && i.start_week != null && Number(i.start_week) !== Number(i.baseline_start_week)) ||
          (i.baseline_end_week != null && i.end_week != null && Number(i.end_week) !== Number(i.baseline_end_week)),
      );
      const activeThisWeek = leafTasks.filter(
        (i: any) => Number(i.start_week || 0) <= currentWeek && Number(i.end_week || 0) >= currentWeek,
      );

      const groupsSummary = allItems
        .filter((i: any) => Number(i.level || 3) === 1)
        .map((g: any) => ({
          code: g.code,
          name: g.name,
          weeks: `${g.start_week ?? "?"}-${g.end_week ?? "?"}`,
          baseline_weeks: `${g.baseline_start_week ?? g.start_week ?? "?"}-${g.baseline_end_week ?? g.end_week ?? "?"}`,
          status: g.status,
          progress: Number(g.progress || 0),
          assignee: g.assignee || null,
        }));

      let filtered = [...allItems];
      const gCode = String(args.group_code || "").trim();
      if (gCode) {
        filtered = filtered.filter((i: any) => String(i.code) === gCode || String(i.code).startsWith(`${gCode}.`));
      }
      const q = String(args.search || "").trim().toLowerCase();
      if (q) {
        filtered = filtered.filter((i: any) =>
          `${i.code} ${i.name} ${i.assignee || ""} ${i.deliverable || ""} ${i.notes || ""} ${i.result_summary || ""}`
            .toLowerCase()
            .includes(q)
        );
      }
      if (args.status_filter && args.status_filter !== "all") {
        filtered = filtered.filter((i: any) => i.status === args.status_filter);
      }
      if (args.priority_filter && args.priority_filter !== "all") {
        filtered = filtered.filter((i: any) => i.priority === args.priority_filter);
      }
      if (args.only_overdue) {
        filtered = filtered.filter(
          (i: any) => Number(i.end_week || 0) > 0 && Number(i.end_week) < currentWeek && Number(i.progress || 0) < 100 && i.status !== "completed",
        );
      }
      if (args.only_this_week) {
        filtered = filtered.filter(
          (i: any) => Number(i.start_week || 0) <= currentWeek && Number(i.end_week || 0) >= currentWeek,
        );
      }

      const compact = filtered.slice(0, 60).map((i: any) => {
        const baseEnd = i.baseline_end_week ?? i.end_week;
        const varianceWeeks = baseEnd != null && i.end_week != null ? Number(i.end_week) - Number(baseEnd) : 0;
        const isOverdue = Number(i.end_week || 0) > 0 && Number(i.end_week) < currentWeek && Number(i.progress || 0) < 100 && i.status !== "completed";
        return {
          id: i.id,
          code: i.code,
          name: i.name,
          level: i.level,
          start_week: i.start_week,
          end_week: i.end_week,
          baseline_start_week: i.baseline_start_week,
          baseline_end_week: i.baseline_end_week,
          variance_weeks: varianceWeeks,
          is_overdue: isOverdue,
          status: i.status,
          progress: Number(i.progress || 0),
          priority: i.priority,
          assignee: i.assignee,
          deliverable: i.deliverable,
          risk: i.risk,
          result_summary: i.result_summary,
          notes: i.notes,
          last_updated_by: i.last_updated_by_name,
        };
      });

      return {
        ok: true,
        current_week: currentWeek,
        plan_start: "Agustus 2026 (Minggu 1)",
        total_items: allItems.length,
        leaf_tasks_count: leafTasks.length,
        overall_real_progress_pct: overallProgress,
        completed_tasks: leafTasks.filter((i: any) => i.status === "completed" || Number(i.progress || 0) >= 100).length,
        in_progress_tasks: leafTasks.filter((i: any) => i.status === "in_progress").length,
        delayed_status_tasks: leafTasks.filter((i: any) => i.status === "delayed" || i.status === "on_hold").length,
        overdue_vs_current_week_count: overdueItems.length,
        shifted_vs_baseline_count: shiftedItems.length,
        active_this_week_count: activeThisWeek.length,
        groups_summary: groupsSummary,
        matched_count: filtered.length,
        items: compact,
      };
    },
  },

  research_get_activity_detail: {
    name: "research_get_activity_detail",
    description:
      "Read complete detail for a specific R&D activity (by WBS code e.g. '8.1.2' or UUID), including direct child tasks, chronological lab/engineering notes, and progress/schedule-shift audit history.",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      properties: {
        code: { type: "STRING", description: "WBS activity code, e.g. '8.1.2' or '5.1'." },
        id: { type: "STRING", description: "Activity UUID (optional if code is provided)." },
      },
    },
    execute: async (args, ctx) => {
      let query = ctx.adminDb.from("research_schedule_items").select("*");
      if (args.id) query = query.eq("id", String(args.id));
      else if (args.code) query = query.eq("code", String(args.code).trim());
      else return { ok: false, error: "Provide code or id." };

      const { data: item, error } = await query.maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!item) return { ok: false, error: `Activity "${args.code || args.id}" tidak ditemukan.` };

      const [{ data: notes }, { data: history }, { data: children }] = await Promise.all([
        ctx.adminDb
          .from("research_activity_notes")
          .select("id, author_name, author_role, source, note_type, content, attachment_url, created_at")
          .eq("research_item_id", item.id)
          .order("created_at", { ascending: false })
          .limit(15),
        ctx.adminDb
          .from("research_progress_history")
          .select("old_progress, new_progress, old_status, new_status, old_start_week, new_start_week, old_end_week, new_end_week, change_type, note, changed_by_name, source, changed_at")
          .eq("research_item_id", item.id)
          .order("changed_at", { ascending: false })
          .limit(15),
        ctx.adminDb
          .from("research_schedule_items")
          .select("id, code, name, level, start_week, end_week, baseline_start_week, baseline_end_week, status, progress, assignee")
          .like("code", `${item.code}.%`)
          .order("code", { ascending: true })
          .limit(40),
      ]);

      return {
        ok: true,
        activity: item,
        children: children || [],
        lab_notes: notes || [],
        history: history || [],
      };
    },
  },

  research_update_activity: {
    name: "research_update_activity",
    description:
      "Update an existing R&D schedule activity (by WBS code e.g. '8.1.2' or UUID): real progress %, status (planned/in_progress/completed/delayed/on_hold), start_week, end_week, assignee/PIC, priority, risk, deliverable, result_summary, notes, or create a new activity. Automatically recalculates parent Work Package/Group progress & bounds and records audit history.",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      properties: {
        id: { type: "STRING", description: "Existing row UUID (optional if code matches an existing item)." },
        code: { type: "STRING", description: "WBS code e.g. '8.1.2' (used to find existing activity, or set code for a new one)." },
        name: { type: "STRING" },
        start_week: { type: "INTEGER", description: "Start week (1-76)." },
        end_week: { type: "INTEGER", description: "End week (1-76)." },
        progress: { type: "NUMBER", description: "Real completion progress percentage (0 to 100)." },
        status: { type: "STRING", enum: ["planned", "in_progress", "completed", "delayed", "on_hold"] },
        priority: { type: "STRING", enum: ["low", "normal", "high", "critical"] },
        assignee: { type: "STRING", description: "PIC / assignee name (pass empty string '' to clear PIC)." },
        apply_to_children: { type: "BOOLEAN", description: "When updating assignee/PIC on a Group (e.g. '1') or Work Package (e.g. '1.2'), set true to assign all sub-activities under it at once." },
        deliverable: { type: "STRING" },
        dependency: { type: "STRING" },
        document_url: { type: "STRING" },
        risk: { type: "STRING" },
        result_summary: { type: "STRING" },
        notes: { type: "STRING" },
        log_note: { type: "STRING", description: "Optional timestamped lab/update note to append into chronological research_activity_notes." },
        note_type: { type: "STRING", enum: ["update", "finding", "blocker", "schedule_change", "milestone"] },
        is_milestone: { type: "BOOLEAN" },
      },
    },
    execute: async (args, ctx) => {
      if (ctx.researchTeamMember && !ctx.researchTeamMember.canEdit) {
        return {
          ok: false,
          error: `${ctx.researchTeamMember.name} saat ini diset mode read-only (tidak memiliki izin ubah jadwal/progress). Gunakan research_add_activity_note untuk menambahkan catatan saja.`,
        };
      }

      const actorName = ctx.researchTeamMember
        ? `${ctx.researchTeamMember.name} (${ctx.researchTeamMember.role} · WA Kai)`
        : ctx.executiveName
          ? `${ctx.executiveName} (via WA Kai)`
          : "Kai (R&D AI)";
      const actorSource = ctx.researchTeamMember || ctx.executiveWaPhone ? "whatsapp_kai" : "ai_office";

      let existing: any = null;
      if (args.id) {
        const { data } = await ctx.adminDb.from("research_schedule_items").select("*").eq("id", String(args.id)).maybeSingle();
        existing = data;
      } else if (args.code) {
        const { data } = await ctx.adminDb.from("research_schedule_items").select("*").eq("code", String(args.code).trim()).maybeSingle();
        existing = data;
      }

      const nowIso = new Date().toISOString();
      const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

      if (existing) {
        const patch: Record<string, unknown> = {
          updated_at: nowIso,
          last_updated_by_name: actorName,
          last_update_source: actorSource,
        };
        for (const k of ["name", "priority", "deliverable", "dependency", "document_url", "risk", "result_summary", "notes", "is_milestone"]) {
          if (args[k] !== undefined && args[k] !== null && args[k] !== "") patch[k] = args[k];
        }
        if (args.assignee !== undefined) {
          const cleanAssignee = String(args.assignee ?? "").trim();
          patch.assignee = cleanAssignee || null;
        }

        const nextStart = args.start_week !== undefined && args.start_week !== null ? Math.max(1, Math.min(76, Math.round(Number(args.start_week)))) : existing.start_week;
        const nextEnd = args.end_week !== undefined && args.end_week !== null ? Math.max(1, Math.min(76, Math.round(Number(args.end_week)))) : existing.end_week;
        if (nextStart != null && nextEnd != null && nextEnd < nextStart) {
          return { ok: false, error: "end_week tidak boleh lebih kecil dari start_week." };
        }
        if (args.start_week !== undefined || args.end_week !== undefined) {
          patch.start_week = nextStart;
          patch.end_week = nextEnd;
          patch.duration_weeks = nextStart && nextEnd ? nextEnd - nextStart + 1 : existing.duration_weeks;
          if (existing.baseline_start_week == null) patch.baseline_start_week = existing.start_week;
          if (existing.baseline_end_week == null) patch.baseline_end_week = existing.end_week;
        }

        let nextProgress = Number(existing.progress || 0);
        let nextStatus = String(existing.status || "planned");
        if (args.progress !== undefined && args.progress !== null) {
          nextProgress = Math.max(0, Math.min(100, Math.round(Number(args.progress))));
          patch.progress = nextProgress;
          if (!args.status) {
            if (nextProgress >= 100) nextStatus = "completed";
            else if (nextProgress > 0) nextStatus = existing.status === "delayed" ? "delayed" : "in_progress";
            else nextStatus = "planned";
            patch.status = nextStatus;
          }
        }
        if (args.status) {
          nextStatus = String(args.status);
          patch.status = nextStatus;
          if (nextStatus === "completed" && args.progress === undefined) {
            nextProgress = 100;
            patch.progress = 100;
          }
        }
        if (nextStatus === "in_progress" && !existing.actual_start_date) patch.actual_start_date = todayIso;
        if (nextStatus === "completed") {
          if (!existing.actual_start_date) patch.actual_start_date = todayIso;
          patch.actual_end_date = todayIso;
        }

        const { data: updated, error } = await ctx.adminDb
          .from("research_schedule_items")
          .update(patch)
          .eq("id", existing.id)
          .select("id, code, name, level, start_week, end_week, baseline_start_week, baseline_end_week, status, progress, assignee, risk, result_summary, notes")
          .single();
        if (error) return { ok: false, error: error.message };

        // Optional bulk PIC assignment to all child sub-activities under this Group / Work Package
        let childrenAssignedCount = 0;
        if (args.apply_to_children && args.assignee !== undefined && existing.code) {
          const { data: updatedKids } = await ctx.adminDb
            .from("research_schedule_items")
            .update({
              assignee: patch.assignee,
              updated_at: nowIso,
              last_updated_by_name: actorName,
              last_update_source: actorSource,
            })
            .like("code", `${String(existing.code).trim()}.%`)
            .select("id");
          childrenAssignedCount = (updatedKids || []).length;
        }

        // Log audit history
        const scheduleChanged = nextStart !== existing.start_week || nextEnd !== existing.end_week;
        await ctx.adminDb.from("research_progress_history").insert({
          research_item_id: existing.id,
          old_progress: Number(existing.progress || 0),
          new_progress: nextProgress,
          old_status: existing.status,
          new_status: nextStatus,
          old_start_week: existing.start_week,
          new_start_week: nextStart,
          old_end_week: existing.end_week,
          new_end_week: nextEnd,
          change_type: scheduleChanged ? "schedule_shift" : "progress",
          note: String(args.log_note || args.result_summary || args.notes || "").slice(0, 500) || null,
          changed_by_name: actorName,
          source: actorSource,
        });

        if (args.log_note && String(args.log_note).trim()) {
          await ctx.adminDb.from("research_activity_notes").insert({
            research_item_id: existing.id,
            author_name: ctx.researchTeamMember?.name || ctx.executiveName || "Kai (R&D AI)",
            author_role: ctx.researchTeamMember?.role || (ctx.executiveName ? "Management" : "R&D AI Lead"),
            source: actorSource,
            note_type: String(args.note_type || (scheduleChanged ? "schedule_change" : "update")),
            content: String(args.log_note).trim(),
          });
        }

        // Recalculate parent Work Package (level 2) & Main Group (level 1) progress & week bounds
        const codeParts = String(existing.code || "").split(".");
        const ancestorCodes: string[] = [];
        if (codeParts.length >= 3) ancestorCodes.push(codeParts.slice(0, 2).join("."));
        if (codeParts.length >= 2) ancestorCodes.push(codeParts[0]);
        for (const ancCode of ancestorCodes) {
          const { data: anc } = await ctx.adminDb
            .from("research_schedule_items")
            .select("id, code, level, status")
            .eq("code", ancCode)
            .maybeSingle();
          if (!anc) continue;
          const { data: kids } = await ctx.adminDb
            .from("research_schedule_items")
            .select("level, start_week, end_week, progress, status")
            .like("code", `${anc.code}.%`);
          const directKids = (kids || []).filter((k: any) => Number(k.level) === Number(anc.level) + 1);
          if (!directKids.length) continue;
          const avgProg = Math.round(
            directKids.reduce((s: number, k: any) => s + Number(k.progress || 0), 0) / directKids.length,
          );
          const validStarts = directKids.map((k: any) => Number(k.start_week)).filter((n: number) => n > 0);
          const validEnds = directKids.map((k: any) => Number(k.end_week)).filter((n: number) => n > 0);
          const ancPatch: Record<string, unknown> = {
            progress: avgProg,
            status: avgProg >= 100
              ? "completed"
              : directKids.some((k: any) => k.status === "delayed")
                ? "delayed"
                : avgProg > 0 || directKids.some((k: any) => k.status === "in_progress")
                  ? "in_progress"
                  : "planned",
            updated_at: nowIso,
          };
          if (validStarts.length && validEnds.length) {
            const mn = Math.min(...validStarts);
            const mx = Math.max(...validEnds);
            ancPatch.start_week = mn;
            ancPatch.end_week = mx;
            ancPatch.duration_weeks = mx - mn + 1;
          }
          await ctx.adminDb.from("research_schedule_items").update(ancPatch).eq("id", anc.id);
        }

        return { ok: true, updated_activity: updated, children_assigned_count: childrenAssignedCount, updated_by: actorName };
      }

      if (!args.code || !args.name) {
        return { ok: false, error: "code dan name wajib diisi untuk membuat aktivitas riset baru." };
      }
      const startW = args.start_week ? Math.max(1, Math.min(76, Math.round(Number(args.start_week)))) : null;
      const endW = args.end_week ? Math.max(1, Math.min(76, Math.round(Number(args.end_week)))) : null;
      const newProg = Math.max(0, Math.min(100, Math.round(Number(args.progress || 0))));
      const dotDepth = String(args.code).trim().split(".").length;
      const level = dotDepth === 1 ? 1 : dotDepth === 2 ? 2 : 3;
      const { data: created, error } = await ctx.adminDb
        .from("research_schedule_items")
        .insert({
          code: String(args.code).trim(),
          name: String(args.name).trim(),
          level,
          item_type: level === 1 ? "group" : level === 2 ? "work_package" : "task",
          sort_order: 999,
          start_week: startW,
          end_week: endW,
          baseline_start_week: startW,
          baseline_end_week: endW,
          duration_weeks: startW && endW ? endW - startW + 1 : null,
          status: String(args.status || (newProg >= 100 ? "completed" : newProg > 0 ? "in_progress" : "planned")),
          progress: newProg,
          priority: String(args.priority || "normal"),
          assignee: args.assignee ? String(args.assignee) : null,
          deliverable: args.deliverable ? String(args.deliverable) : null,
          risk: args.risk ? String(args.risk) : null,
          notes: args.notes ? String(args.notes) : null,
          last_updated_by_name: actorName,
          last_update_source: actorSource,
          updated_at: nowIso,
        })
        .select("id, code, name, start_week, end_week, status, progress")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, created_activity: created, created_by: actorName };
    },
  },

  research_shift_schedule: {
    name: "research_shift_schedule",
    description:
      "Advance (negative delta_weeks e.g. -2) or postpone/delay (positive delta_weeks e.g. +2) an R&D task, Work Package, or entire Group schedule. Preserves original baseline weeks, optionally cascades to all child tasks, updates parent bounds, and writes chronological audit logs.",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      required: ["code", "delta_weeks"],
      properties: {
        code: { type: "STRING", description: "WBS code to shift, e.g. '8.1.2' (single task) or '8.1' (work package) or '8' (group)." },
        delta_weeks: { type: "INTEGER", description: "Number of weeks to shift: negative advances earlier (e.g. -2), positive delays later (e.g. +3)." },
        cascade_children: { type: "BOOLEAN", description: "If true (default for groups/work packages), also shift all child tasks under this code by the same delta_weeks." },
        mark_delayed_if_postponed: { type: "BOOLEAN", description: "If true and delta_weeks > 0, mark non-completed shifted tasks as status='delayed'." },
        reason: { type: "STRING", description: "Clear reason for the schedule change (recorded in lab notes & history)." },
      },
    },
    execute: async (args, ctx) => {
      if (ctx.researchTeamMember && !ctx.researchTeamMember.canEdit) {
        return {
          ok: false,
          error: `${ctx.researchTeamMember.name} tidak memiliki izin menggeser jadwal. Silakan tambahkan catatan saja atau minta PIC/Manajemen.`,
        };
      }

      const code = String(args.code || "").trim();
      const delta = Math.round(Number(args.delta_weeks || 0));
      if (!code || !delta) return { ok: false, error: "code dan delta_weeks (bukan 0) wajib diisi." };

      const { data: root, error: rootErr } = await ctx.adminDb
        .from("research_schedule_items")
        .select("*")
        .eq("code", code)
        .maybeSingle();
      if (rootErr || !root) return { ok: false, error: `Aktivitas kode "${code}" tidak ditemukan.` };

      const cascade = args.cascade_children !== undefined ? Boolean(args.cascade_children) : Number(root.level || 3) < 3;
      let targets: any[] = [root];
      if (cascade) {
        const { data: kids } = await ctx.adminDb
          .from("research_schedule_items")
          .select("*")
          .like("code", `${root.code}.%`);
        if (kids?.length) targets = [root, ...kids];
      }

      const actorName = ctx.researchTeamMember
        ? `${ctx.researchTeamMember.name} (${ctx.researchTeamMember.role} · WA Kai)`
        : ctx.executiveName
          ? `${ctx.executiveName} (via WA Kai)`
          : "Kai (R&D AI)";
      const actorSource = ctx.researchTeamMember || ctx.executiveWaPhone ? "whatsapp_kai" : "ai_office";
      const nowIso = new Date().toISOString();
      const reason = String(args.reason || (delta > 0 ? `Jadwal dimundurkan +${delta} minggu` : `Jadwal dimajukan ${delta} minggu`)).trim();

      const shifted: Array<Record<string, unknown>> = [];
      for (const item of targets) {
        if (!item.start_week || !item.end_week) continue;
        const dur = Math.max(1, Number(item.end_week) - Number(item.start_week) + 1);
        let newStart = Number(item.start_week) + delta;
        let newEnd = newStart + dur - 1;
        if (newStart < 1) {
          newStart = 1;
          newEnd = Math.min(76, newStart + dur - 1);
        }
        if (newEnd > 76) {
          newEnd = 76;
          newStart = Math.max(1, newEnd - dur + 1);
        }

        const nextStatus =
          args.mark_delayed_if_postponed && delta > 0 && item.status !== "completed"
            ? "delayed"
            : item.status;

        await ctx.adminDb
          .from("research_schedule_items")
          .update({
            start_week: newStart,
            end_week: newEnd,
            duration_weeks: newEnd - newStart + 1,
            baseline_start_week: item.baseline_start_week ?? item.start_week,
            baseline_end_week: item.baseline_end_week ?? item.end_week,
            status: nextStatus,
            last_updated_by_name: actorName,
            last_update_source: actorSource,
            updated_at: nowIso,
          })
          .eq("id", item.id);

        await ctx.adminDb.from("research_progress_history").insert({
          research_item_id: item.id,
          old_progress: Number(item.progress || 0),
          new_progress: Number(item.progress || 0),
          old_status: item.status,
          new_status: nextStatus,
          old_start_week: item.start_week,
          new_start_week: newStart,
          old_end_week: item.end_week,
          new_end_week: newEnd,
          change_type: "schedule_shift",
          note: reason,
          changed_by_name: actorName,
          source: actorSource,
        });

        shifted.push({
          code: item.code,
          name: item.name,
          old_weeks: `W${item.start_week}-W${item.end_week}`,
          new_weeks: `W${newStart}-W${newEnd}`,
        });
      }

      // Add a single clean schedule_change note on the root item
      await ctx.adminDb.from("research_activity_notes").insert({
        research_item_id: root.id,
        author_name: ctx.researchTeamMember?.name || ctx.executiveName || "Kai (R&D AI)",
        author_role: ctx.researchTeamMember?.role || (ctx.executiveName ? "Management" : "R&D AI Lead"),
        source: actorSource,
        note_type: "schedule_change",
        content: `${delta > 0 ? `Jadwal dimundurkan +${delta} minggu` : `Jadwal dimajukan ${Math.abs(delta)} minggu`} (${shifted.length} aktivitas): ${reason}`,
      });

      // Sync ancestor bounds
      const parts = root.code.split(".");
      const ancCodes: string[] = [];
      if (parts.length >= 3) ancCodes.push(parts.slice(0, 2).join("."));
      if (parts.length >= 2) ancCodes.push(parts[0]);
      for (const ancCode of ancCodes) {
        const { data: anc } = await ctx.adminDb.from("research_schedule_items").select("id, code, level").eq("code", ancCode).maybeSingle();
        if (!anc) continue;
        const { data: kids } = await ctx.adminDb.from("research_schedule_items").select("level, start_week, end_week").like("code", `${anc.code}.%`);
        const direct = (kids || []).filter((k: any) => Number(k.level) === Number(anc.level) + 1 && k.start_week && k.end_week);
        if (!direct.length) continue;
        const mn = Math.min(...direct.map((k: any) => Number(k.start_week)));
        const mx = Math.max(...direct.map((k: any) => Number(k.end_week)));
        await ctx.adminDb
          .from("research_schedule_items")
          .update({ start_week: mn, end_week: mx, duration_weeks: mx - mn + 1, updated_at: nowIso })
          .eq("id", anc.id);
      }

      return {
        ok: true,
        direction: delta > 0 ? "postponed" : "advanced",
        delta_weeks: delta,
        shifted_count: shifted.length,
        shifted_items: shifted.slice(0, 25),
        reason,
      };
    },
  },

  research_add_activity_note: {
    name: "research_add_activity_note",
    description:
      "Append a timestamped lab/engineering note (progress update, test finding, blocker, schedule change, or milestone) to any R&D activity by WBS code or UUID without overwriting previous notes.",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      required: ["code", "content"],
      properties: {
        code: { type: "STRING", description: "WBS activity code, e.g. '8.1.2' or '5.1.1'." },
        note_type: { type: "STRING", enum: ["update", "finding", "blocker", "schedule_change", "milestone"] },
        content: { type: "STRING", description: "Detailed engineering/research note, test metrics, or blocker description." },
        attachment_url: { type: "STRING", description: "Optional link to lab report/document." },
      },
    },
    execute: async (args, ctx) => {
      const code = String(args.code || "").trim();
      const content = String(args.content || "").trim();
      if (!code || !content) return { ok: false, error: "code dan content wajib diisi." };

      const { data: item, error } = await ctx.adminDb
        .from("research_schedule_items")
        .select("id, code, name")
        .eq("code", code)
        .maybeSingle();
      if (error || !item) return { ok: false, error: `Aktivitas kode "${code}" tidak ditemukan.` };

      const authorName = ctx.researchTeamMember?.name || ctx.executiveName || "Kai (R&D AI)";
      const authorRole = ctx.researchTeamMember?.role || (ctx.executiveName ? "Management" : "R&D AI Lead");
      const source = ctx.researchTeamMember || ctx.executiveWaPhone ? "whatsapp_kai" : "ai_office";

      const { data: inserted, error: insErr } = await ctx.adminDb
        .from("research_activity_notes")
        .insert({
          research_item_id: item.id,
          author_name: authorName,
          author_role: authorRole,
          source,
          note_type: String(args.note_type || "update"),
          content,
          attachment_url: args.attachment_url ? String(args.attachment_url) : null,
        })
        .select("id, note_type, author_name, content, created_at")
        .single();
      if (insErr) return { ok: false, error: insErr.message };

      await ctx.adminDb
        .from("research_schedule_items")
        .update({
          last_updated_by_name: `${authorName} (${source === "whatsapp_kai" ? "WA Kai" : "AI Office"})`,
          last_update_source: source,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);

      return { ok: true, activity_code: item.code, activity_name: item.name, note: inserted };
    },
  },

  research_notify_team_wa: {
    name: "research_notify_team_wa",
    description:
      "List active registered PILARK Engineers/Researchers OR send a simultaneous WhatsApp coordination update/handoff message to a specific registered Engineer/Researcher.",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", enum: ["list_team", "send_message"], description: "Use 'list_team' to see registered engineers/researchers, or 'send_message' to notify one." },
        member_name: { type: "STRING", description: "Target engineer/researcher name (required for send_message)." },
        message: { type: "STRING", description: "Natural plain-text Indonesian coordination message (no Markdown)." },
        related_codes: { type: "ARRAY", items: { type: "STRING" }, description: "Related WBS codes e.g. ['8.1.2']." },
      },
    },
    execute: async (args, ctx) => {
      const { data: team, error } = await ctx.adminDb
        .from("research_team_whatsapp_directory")
        .select("id, member_name, role_title, specialty, wa_phone, can_edit_schedule, receive_alerts, is_active")
        .eq("is_active", true)
        .order("member_name", { ascending: true });
      if (error) return { ok: false, error: error.message };
      const roster = team || [];

      if (String(args.action || "list_team") === "list_team" || !args.message) {
        return {
          ok: true,
          active_members_count: roster.length,
          members: roster.map((m: any) => ({
            id: m.id,
            member_name: m.member_name,
            role_title: m.role_title,
            specialty: m.specialty,
            can_edit_schedule: m.can_edit_schedule,
            receive_alerts: m.receive_alerts,
          })),
        };
      }

      const targetQuery = String(args.member_name || "").trim().toLowerCase();
      const target = roster.find((m: any) => String(m.member_name || "").toLowerCase().includes(targetQuery));
      if (!target) {
        return { ok: false, error: `Anggota tim R&D "${args.member_name}" tidak ditemukan di direktori aktif.` };
      }
      if (!target.receive_alerts) {
        return { ok: false, error: `${target.member_name} menonaktifkan notifikasi koordinasi.` };
      }

      const res = await sendResearchTeamWhatsApp(ctx.adminDb, {
        waPhone: target.wa_phone,
        teamMemberId: target.id,
        memberName: target.member_name,
        memberRole: target.role_title,
        message: String(args.message),
        relatedCodes: Array.isArray(args.related_codes) ? args.related_codes.map(String) : [],
      });
      return { ok: res.ok, sent_to: target.member_name, role: target.role_title, error: res.error || null };
    },
  },

  research_send_visual_report_wa: {
    name: "research_send_visual_report_wa",
    description:
      "Generate a crisp HD PNG visual image directly from the live CMS Research Schedule (either an Executive Progress Report KPI & Group Chart OR a Live Gantt Timetable Chart with TODAY line & baseline comparison) and send it directly into the current WhatsApp chat (works for Management AND registered Engineers/Researchers).",
    cms_module: "research",
    parameters: {
      type: "OBJECT",
      required: ["report_type"],
      properties: {
        report_type: {
          type: "STRING",
          enum: ["progress_report", "gantt_timetable"],
          description: "Use 'progress_report' for KPI & Group 1-11 progress bar chart, or 'gantt_timetable' for visual Gantt timetable (optionally filtered by group_code or week window).",
        },
        group_code: {
          type: "STRING",
          description: "Optional WBS group or work package code to focus the Gantt chart on, e.g. '8', '8.1', '5', '3'.",
        },
        week_start: { type: "INTEGER", description: "Optional starting week (1-76) for Gantt window." },
        week_end: { type: "INTEGER", description: "Optional ending week (1-76) for Gantt window." },
        caption: { type: "STRING", description: "Optional warm Indonesian plain-text caption under the image (no Markdown)." },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "";
      if (!targetPhone) {
        return {
          ok: false,
          error: "Tool ini hanya bisa mengirim gambar saat dipanggil dari percakapan WhatsApp Manajemen atau Tim R&D.",
        };
      }

      const reportType = String(args.report_type || "progress_report") === "gantt_timetable"
        ? "gantt_timetable"
        : "progress_report";
      const rendered = await generateResearchVisualReportPng(ctx.adminDb, {
        reportType,
        groupCode: args.group_code ? String(args.group_code).trim() : null,
        weekStart: args.week_start ? Number(args.week_start) : null,
        weekEnd: args.week_end ? Number(args.week_end) : null,
      });

      const channel = ctx.executiveWaPhone ? "executive_private" : "research_team";
      const sendRes = await sendWhatsAppImageMedia(ctx.adminDb, {
        waPhone: targetPhone,
        pngBytes: rendered.pngBytes,
        filename: rendered.filename,
        caption: args.caption ? String(args.caption) : rendered.caption,
        channel,
        agentKey: ctx.agentKey || "content_rd",
        teamMemberId: ctx.researchTeamMember?.id ?? null,
        memberName: ctx.researchTeamMember?.name || ctx.executiveName || "Management PILARK",
        memberRole: ctx.researchTeamMember?.role || "Management",
        relatedCodes: args.group_code ? [String(args.group_code).trim()] : [],
      });

      return {
        ok: sendRes.ok,
        report_type: rendered.reportType,
        filename: rendered.filename,
        media_id: sendRes.media_id || null,
        message_id: sendRes.message_id || null,
        summary_stats: rendered.summaryStats,
        error: sendRes.error || null,
      };
    },
  },

  // --------------------------------------------------------------------------
  // 9. AUTONOMOUS SOCIAL MEDIA & BRANDING MANAGER (MAYA)
  // --------------------------------------------------------------------------
  social_get_command_overview: {
    name: "social_get_command_overview",
    description:
      "Read live PILARK Social Media & Branding status: platform API connector readiness (YouTube, Instagram, TikTok), brand autopilot config, optimal WIB exposure slots, scheduled/published posts, and pending comments.",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        status_filter: { type: "STRING", enum: ["all", "scheduled", "published", "awaiting_credentials", "draft"] },
      },
    },
    execute: async (args, ctx) => {
      const [{ data: cfg }, { data: posts }, { data: comments }] = await Promise.all([
        ctx.adminDb.from("social_brand_config").select("*").eq("id", "default").maybeSingle(),
        ctx.adminDb.from("social_media_posts").select("*").order("scheduled_at", { ascending: true }).limit(40),
        ctx.adminDb.from("social_media_comments").select("*").order("created_at", { ascending: false }).limit(30),
      ]);
      const filter = String(args.status_filter || "all");
      const filteredPosts = filter === "all" ? (posts || []) : (posts || []).filter((p: Record<string, unknown>) => p.status === filter);
      const nowMs = Date.now();
      const dueCount = (posts || []).filter((p: Record<string, unknown>) => p.status === "scheduled" && new Date(String(p.scheduled_at)).getTime() <= nowMs).length;
      const pendingComments = (comments || []).filter((c: Record<string, unknown>) => c.status === "pending");
      return {
        ok: true,
        connectors: getSocialConnectorStatus(),
        config: cfg || {},
        summary: {
          total_posts: (posts || []).length,
          scheduled_count: (posts || []).filter((p: Record<string, unknown>) => p.status === "scheduled").length,
          due_now_count: dueCount,
          published_count: (posts || []).filter((p: Record<string, unknown>) => p.status === "published" || p.status === "partial").length,
          pending_comments: pendingComments.length,
        },
        posts: filteredPosts.slice(0, 25),
        pending_comments: pendingComments.slice(0, 15),
      };
    },
  },

  social_create_scheduled_content: {
    name: "social_create_scheduled_content",
    description:
      "Create and schedule a new PILARK-standard social media post (video_short, carousel, ig_story, or feed_post) into an optimal WIB exposure time slot for simultaneous publishing across YouTube, Instagram, and TikTok.",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        content_type: { type: "STRING", enum: ["video_short", "carousel", "ig_story", "feed_post"] },
        product_focus: { type: "STRING", description: "Official PILARK product name (e.g. O-LINE FRP Sheet Pile, O-LINE FRP Cable Ladder, O-MAX IPAL Komunal, GRP Jacking Pipe)." },
        title: { type: "STRING" },
        script_hook: { type: "STRING", description: "Opening 3-second hook / script outline (for video_short include mid-roll Like & Subscribe CTA before X-Ray)." },
        caption_ig: { type: "STRING" },
        caption_tiktok: { type: "STRING" },
        caption_youtube: { type: "STRING" },
        hashtags: { type: "STRING" },
        media_urls: { type: "ARRAY", items: { type: "STRING" }, description: "Public HTTPS URLs of MP4 video or PNG slides/stories on pilarkomposit.com." },
        cover_url: { type: "STRING" },
        platforms: { type: "ARRAY", items: { type: "STRING" }, description: "Target platforms: youtube, instagram, tiktok, instagram_story." },
        scheduled_at_iso: { type: "STRING", description: "ISO 8601 timestamp with +07:00 WIB offset (e.g. 2026-12-19T11:30:00+07:00). Defaults to next optimal WIB prime slot." },
        exposure_slot_label: { type: "STRING" },
      },
      required: ["content_type", "product_focus", "title", "caption_ig"],
    },
    execute: async (args, ctx) => {
      const ctype = String(args.content_type || "video_short");
      const defaultPlatforms = ctype === "ig_story" ? ["instagram_story"] : ctype === "feed_post" ? ["instagram"] : ctype === "carousel" ? ["instagram", "tiktok"] : ["youtube", "instagram", "tiktok"];
      const platforms = Array.isArray(args.platforms) && args.platforms.length ? args.platforms.map(String) : defaultPlatforms;
      const defaultMedia = ctype === "ig_story"
        ? ["https://pilarkomposit.com/assets/social/stories/story-02-produk.jpg"]
        : ["https://pilarkomposit.com/assets/social/scenes/sheet-piling-3d.jpg"];
      const rawMediaUrls = Array.isArray(args.media_urls) && args.media_urls.length ? args.media_urls.map(String) : defaultMedia;

      let scheduledIso = String(args.scheduled_at_iso || "").trim();
      if (!scheduledIso) {
        const d = new Date(Date.now() + 24 * 3600 * 1000);
        const hr = ctype === "ig_story" ? "08:30:00" : ctype === "feed_post" || ctype === "carousel" ? "09:00:00" : "11:30:00";
        scheduledIso = `${d.toISOString().slice(0, 10)}T${hr}+07:00`;
      }

      // 1. GUARD: NEVER allow retroactive scheduling in the past (prevents instant duplicate bursts!)
      const schedDate = new Date(scheduledIso);
      if (Number.isNaN(schedDate.getTime())) {
        return { ok: false, error: `Format scheduled_at_iso tidak valid: ${scheduledIso}` };
      }
      if (schedDate.getTime() < Date.now() + 2 * 60 * 1000) {
        return {
          ok: false,
          error: `Ditolak: jadwal ${scheduledIso} sudah lewat/terlalu dekat. Gunakan waktu MASA DEPAN (minimal 2 menit dari sekarang).`,
        };
      }

      // 2. GUARD: Verify every media URL actually exists (HTTP 200) and prefer IG-native .jpg over .png!
      const mediaUrls: string[] = [];
      for (const origUrl of rawMediaUrls) {
        let candidate = origUrl.trim();
        if ((ctype === "ig_story" || ctype === "feed_post" || ctype === "carousel") && /\.png(\?|$)/i.test(candidate)) {
          const jpgCandidate = candidate.replace(/\.png(\?|$)/i, ".jpg$1");
          try {
            const jr = await fetch(jpgCandidate, { method: "HEAD", signal: AbortSignal.timeout(8000) });
            if (jr.ok) candidate = jpgCandidate;
          } catch {
            // fallback to original URL check below
          }
        }
        try {
          const hr = await fetch(candidate, { method: "HEAD", signal: AbortSignal.timeout(8000) });
          if (!hr.ok) {
            return { ok: false, error: `Ditolak: file media tidak ditemukan (HTTP ${hr.status}) di ${candidate}. Hanya gunakan aset yang benar-benar ada.` };
          }
        } catch {
          return { ok: false, error: `Ditolak: gagal verifikasi URL media ${candidate}.` };
        }
        mediaUrls.push(candidate);
      }

      // 3. GUARD: Prevent duplicate media & same-slot Story collisions across published/partial/scheduled rows!
      const baseStem = (u: string) => u.split("?")[0].replace(/\.(png|jpg|jpeg|webp)$/i, "").toLowerCase();
      const targetStems = new Set(mediaUrls.map(baseStem));
      const lookbackDays = ctype === "ig_story" ? 2 : 14;
      const winStart = new Date(schedDate.getTime() - lookbackDays * 86400 * 1000).toISOString();
      const winEnd = new Date(schedDate.getTime() + lookbackDays * 86400 * 1000).toISOString();
      const { data: existing } = await ctx.adminDb
        .from("social_media_posts")
        .select("post_code, content_type, status, scheduled_at, media_urls")
        .in("status", ["scheduled", "publishing", "published", "partial"])
        .gte("scheduled_at", winStart)
        .lte("scheduled_at", winEnd);

      const schedWibDay = new Date(schedDate.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      let sameDayStories = 0;
      for (const ex of (existing || []) as Array<Record<string, unknown>>) {
        const exUrls = Array.isArray(ex.media_urls) ? ex.media_urls.map(String) : [];
        if (ex.content_type === ctype && exUrls.some((u) => targetStems.has(baseStem(u)))) {
          return {
            ok: false,
            error: `Ditolak (duplikat dicegah): media yang sama sudah ada pada ${ex.post_code} (${ex.status}, ${ex.scheduled_at}).`,
          };
        }
        if (ctype === "ig_story" && ex.content_type === "ig_story") {
          const exTime = new Date(String(ex.scheduled_at)).getTime();
          const exWibDay = new Date(exTime + 7 * 3600 * 1000).toISOString().slice(0, 10);
          if (exWibDay === schedWibDay) {
            sameDayStories++;
            if (Math.abs(exTime - schedDate.getTime()) < 2 * 3600 * 1000) {
              return {
                ok: false,
                error: `Ditolak (bentrok slot Story): sudah ada IG Story ${ex.post_code} (${ex.status}) di dekat jam yang sama pada ${schedWibDay}.`,
              };
            }
          }
        }
      }
      if (ctype === "ig_story" && sameDayStories >= 3) {
        return {
          ok: false,
          error: `Ditolak: kuota 3 IG Story untuk tanggal ${schedWibDay} sudah penuh (${sameDayStories} Story aktif/terbit).`,
        };
      }

      const prefix = ctype === "ig_story" ? "SMM-STR" : ctype === "feed_post" ? "SMM-FD" : ctype === "carousel" ? "SMM-CAR" : "SMM-VID";
      const code = `${prefix}-${Date.now().toString(36).slice(-5).toUpperCase()}`;
      const row = {
        post_code: code,
        content_type: ctype,
        product_focus: String(args.product_focus).replace(/Sheet Piling/gi, "Sheet Pile"),
        title: String(args.title).replace(/Sheet Piling/gi, "Sheet Pile"),
        script_hook: args.script_hook ? String(args.script_hook) : null,
        caption_ig: String(args.caption_ig).replace(/Sheet Piling/gi, "Sheet Pile"),
        caption_tiktok: args.caption_tiktok ? String(args.caption_tiktok).replace(/Sheet Piling/gi, "Sheet Pile") : null,
        caption_youtube: args.caption_youtube ? String(args.caption_youtube).replace(/Sheet Piling/gi, "Sheet Pile") : null,
        hashtags: args.hashtags ? String(args.hashtags) : "#PILARKComposites #GFRP #FRP #TeknikSipil",
        media_urls: mediaUrls,
        cover_url: args.cover_url ? String(args.cover_url) : mediaUrls[0],
        platforms,
        scheduled_at: scheduledIso,
        exposure_slot_label: String(args.exposure_slot_label || `Auto Prime Slot (${ctype})`),
        status: "scheduled",
        created_by_agent: ctx.agentKey || "social_brand",
      };
      const { data, error } = await ctx.adminDb.from("social_media_posts").insert(row).select("id, post_code, title, content_type, platforms, scheduled_at, status").single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, created_post: data };
    },
  },

  social_publish_due_posts: {
    name: "social_publish_due_posts",
    description:
      "Dispatch and publish all scheduled social_media_posts that are due now (or a specific post_id immediately) simultaneously across YouTube Shorts, Instagram (Reels/Carousel/Stories), and TikTok.",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        post_id: { type: "STRING", description: "Optional specific post UUID to publish right now regardless of scheduled_at." },
        limit: { type: "INTEGER", description: "Max due posts to dispatch in one sweep (default 3)." },
      },
    },
    execute: async (args, ctx) => {
      const nowIso = new Date().toISOString();
      let posts: Array<Record<string, unknown>> = [];
      if (args.post_id) {
        const { data } = await ctx.adminDb.from("social_media_posts").select("*").eq("id", String(args.post_id)).limit(1);
        posts = (data || []) as Array<Record<string, unknown>>;
      } else {
        const lim = Math.min(Math.max(1, Number(args.limit || 3)), 6);
        const { data } = await ctx.adminDb
          .from("social_media_posts")
          .select("*")
          .eq("status", "scheduled")
          .lte("scheduled_at", nowIso)
          .order("scheduled_at", { ascending: true })
          .limit(lim);
        posts = (data || []) as Array<Record<string, unknown>>;
      }

      if (!posts.length) {
        return { ok: true, dispatched: 0, message: "Belum ada konten terjadwal yang jatuh tempo saat ini.", connectors: getSocialConnectorStatus() };
      }

      const reports: Array<Record<string, unknown>> = [];
      for (const post of posts) {
        await ctx.adminDb.from("social_media_posts").update({ status: "publishing", updated_at: nowIso }).eq("id", post.id);
        const out = await publishPostSimultaneous(post);
        await ctx.adminDb
          .from("social_media_posts")
          .update({
            status: out.overallStatus,
            publish_results: out.results,
            published_at: out.overallStatus === "published" || out.overallStatus === "partial" ? new Date().toISOString() : null,
            last_error: Object.values(out.results).find((r) => !r.ok)?.detail || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", post.id);
        reports.push({ post_code: post.post_code, title: post.title, status: out.overallStatus, results: out.results });
      }
      return { ok: true, dispatched: reports.length, reports, connectors: getSocialConnectorStatus() };
    },
  },

  social_publish_ig_story: {
    name: "social_publish_ig_story",
    description: "Publish an Instagram Story (1080x1920 PNG/MP4) immediately to @pilarkomposit via Meta Instagram Graph API and log it in social_media_posts.",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING" },
        story_image_url: { type: "STRING", description: "Public HTTPS URL of 1080x1920 story image (e.g. https://pilarkomposit.com/assets/social/stories/story-01-about.png)." },
        caption_note: { type: "STRING" },
      },
      required: ["title", "story_image_url"],
    },
    execute: async (args, ctx) => {
      const code = `SMM-STR-${Date.now().toString(36).slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const postObj = {
        post_code: code,
        content_type: "ig_story",
        product_focus: "PILARK Brand Story",
        title: String(args.title),
        caption_ig: String(args.caption_note || "Cek katalog & link bio pilarkomposit.com/links.html"),
        media_urls: [String(args.story_image_url)],
        cover_url: String(args.story_image_url),
        platforms: ["instagram_story"],
        scheduled_at: nowIso,
        exposure_slot_label: "Instant IG Story Dispatch",
        status: "publishing",
        created_by_agent: ctx.agentKey || "social_brand",
      };
      const { data: inserted, error } = await ctx.adminDb.from("social_media_posts").insert(postObj).select("*").single();
      if (error) return { ok: false, error: error.message };
      const out = await publishPostSimultaneous(inserted as Record<string, unknown>);
      await ctx.adminDb
        .from("social_media_posts")
        .update({
          status: out.overallStatus,
          publish_results: out.results,
          published_at: out.overallStatus === "published" ? new Date().toISOString() : null,
          last_error: Object.values(out.results).find((r) => !r.ok)?.detail || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", inserted.id);
      return { ok: true, post_code: code, status: out.overallStatus, results: out.results };
    },
  },

  social_sync_and_reply_comments: {
    name: "social_sync_and_reply_comments",
    description:
      "Sync incoming comments from YouTube, Instagram, and TikTok into social_media_comments (action='sync') OR post an AI-crafted reply to a specific comment (action='reply').",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", enum: ["sync", "reply"] },
        comment_id: { type: "STRING", description: "UUID of social_media_comments row (required when action='reply')." },
        reply_text: { type: "STRING", description: "Polite, factual Indonesian brand reply (required when action='reply')." },
        sentiment: { type: "STRING", enum: ["positive", "question", "lead_rfq", "neutral", "negative", "spam"] },
        intent: { type: "STRING", enum: ["general", "technical_question", "price_rfq", "partnership", "compliment", "complaint"] },
      },
      required: ["action"],
    },
    execute: async (args, ctx) => {
      const act = String(args.action || "sync");
      if (act === "sync") {
        const fetched = await fetchExternalComments();
        let inserted = 0;
        for (const cm of fetched.comments) {
          const { error } = await ctx.adminDb.from("social_media_comments").upsert(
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
          if (!error) inserted++;
        }
        const { data: pending } = await ctx.adminDb
          .from("social_media_comments")
          .select("*")
          .eq("status", "pending")
          .order("created_at", { ascending: true })
          .limit(20);
        return {
          ok: true,
          newly_synced: inserted,
          connectors: fetched.connectors,
          pending_count: (pending || []).length,
          pending_comments: pending || [],
        };
      }

      const commentId = String(args.comment_id || "").trim();
      const replyText = String(args.reply_text || "").trim();
      if (!commentId || !replyText) return { ok: false, error: "comment_id and reply_text are required for action='reply'." };

      const { data: cm } = await ctx.adminDb.from("social_media_comments").select("*").eq("id", commentId).maybeSingle();
      if (!cm) return { ok: false, error: "Comment not found." };

      const sendRes = await sendExternalCommentReply(String(cm.platform), String(cm.external_comment_id), replyText);
      const intent = String(args.intent || cm.intent || "general");
      const sentiment = String(args.sentiment || (intent === "price_rfq" ? "lead_rfq" : "positive"));
      const finalStatus = sendRes.ok ? (intent === "price_rfq" ? "escalated_sales" : "replied") : sendRes.status;

      await ctx.adminDb
        .from("social_media_comments")
        .update({
          reply_text: replyText,
          sentiment,
          intent,
          status: finalStatus,
          external_reply_id: sendRes.external_reply_id || null,
          replied_at: sendRes.ok ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", commentId);

      return {
        ok: true,
        comment_id: commentId,
        platform: cm.platform,
        status: finalStatus,
        external_reply_id: sendRes.external_reply_id || null,
        detail: sendRes.detail || "Balasan tersimpan & terkirim.",
      };
    },
  },

  social_update_brand_strategy: {
    name: "social_update_brand_strategy",
    description: "Update PILARK social media autopilot flags, optimal WIB schedule notes, or weekly brand & exposure audit notes in social_brand_config.",
    cms_module: "social",
    parameters: {
      type: "OBJECT",
      properties: {
        auto_generate_content: { type: "BOOLEAN" },
        auto_publish_videos: { type: "BOOLEAN" },
        auto_publish_stories: { type: "BOOLEAN" },
        auto_reply_comments: { type: "BOOLEAN" },
        auto_escalate_leads_to_sales: { type: "BOOLEAN" },
        weekly_audit_notes: { type: "STRING" },
      },
    },
    execute: async (args, ctx) => {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const k of ["auto_generate_content", "auto_publish_videos", "auto_publish_stories", "auto_reply_comments", "auto_escalate_leads_to_sales", "weekly_audit_notes"]) {
        if (args[k] !== undefined && args[k] !== null) patch[k] = args[k];
      }
      const { data, error } = await ctx.adminDb.from("social_brand_config").update(patch).eq("id", "default").select("*").single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, config: data };
    },
  },

  agent_save_memory: {
    name: "agent_save_memory",
    description:
      "SELF-LEARNING PERSISTENT MEMORY: Immediately save a new SOP, management preference, formatting instruction (e.g. 'PDF rekap bank untuk Pak Bagus tanpa kotak tanda tangan'), vendor/client fact, or correction taught by Management/Directors so you AUTOMATICALLY remember and apply it in every future conversation without ever needing developer code changes!",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["memory_key", "content"],
      properties: {
        memory_key: {
          type: "STRING",
          description: "Short snake_case key identifying the rule (e.g. 'bank_recap_no_signature', 'vendor_harsa_payment_term'). Reusing an existing key updates that rule.",
        },
        content: {
          type: "STRING",
          description: "Clear, actionable rule/preference/fact in Indonesian or English that you must follow automatically in future chats.",
        },
        category: {
          type: "STRING",
          enum: ["preference", "sop", "report_format", "fact", "correction"],
          description: "Category of learned knowledge (default 'preference').",
        },
        scope: {
          type: "STRING",
          enum: ["agent", "company"],
          description: "'agent' applies to you; 'company' shares this rule across all 8 PILARK AI employees (use 'company' when Director sets a company-wide rule).",
        },
      },
    },
    execute: async (args, ctx) => {
      const src = String(ctx.triggerSource || "");
      if (src === "whatsapp_event" || src === "chat_event") {
        return { ok: false, error: "Pihak eksternal/customer tidak diizinkan mengubah memori permanen AI." };
      }
      const agentKey = ctx.agentKey || "coo";
      const isMgmt = Boolean(ctx.isManagementPrivilege || src === "command" || src === "telegram" || src === "finance_private_wa");
      if (!isMgmt && ctx.researchTeamMember && agentKey !== "content_rd") {
        return { ok: false, error: "Tim Research & Engineer hanya boleh menyimpan memori riset untuk Kai (R&D)." };
      }
      const memKey = String(args.memory_key || "").trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 64);
      const content = String(args.content || "").trim();
      if (!memKey || !content) return { ok: false, error: "memory_key dan content wajib diisi." };
      const category = ["preference", "sop", "report_format", "fact", "correction"].includes(String(args.category || ""))
        ? String(args.category)
        : "preference";
      // Non-management employees saving to Clara can only record operational/financial report facts (agent-scoped), never overwrite company SOPs
      const effectiveCategory = !isMgmt && agentKey === "finance" ? "fact" : category;
      // Only Management (Director / Finance Manager / CMS Admin) can set company-wide rules; operational/R&D team saves agent-scoped memories only
      const scope = isMgmt && args.scope === "company" ? "company" : "agent";
      const accessLevel = isMgmt
        ? (scope === "company" ? "company" : "management")
        : "private_user";
      const ownerWaId =
        normalizeWaPhone(ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "") || null;
      const scopedMemKey = !isMgmt && ownerWaId ? `u_${ownerWaId.slice(-6)}_${memKey}`.slice(0, 64) : memKey;
      const taughtBy = ctx.executiveName || ctx.researchTeamMember?.name || "Management PILARK";
      const { data, error } = await ctx.adminDb
        .from("ai_office_agent_memories")
        .upsert(
          {
            agent_key: agentKey,
            scope,
            access_level: accessLevel,
            owner_wa_id: isMgmt ? ownerWaId : ownerWaId,
            category: effectiveCategory,
            memory_key: scopedMemKey,
            content,
            taught_by: taughtBy,
            is_active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "agent_key,memory_key" },
        )
        .select("memory_key, category, scope, access_level, content, updated_at")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, saved: data };
    },
  },

  agent_forget_memory: {
    name: "agent_forget_memory",
    description: "Deactivate/remove an outdated learned rule or preference from your persistent memory when authorized internal staff cancels or changes it.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["memory_key"],
      properties: {
        memory_key: { type: "STRING", description: "The memory_key to deactivate." },
      },
    },
    execute: async (args, ctx) => {
      const src = String(ctx.triggerSource || "");
      if (src === "whatsapp_event" || src === "chat_event") {
        return { ok: false, error: "Pihak eksternal/customer tidak diizinkan menghapus memori permanen AI." };
      }
      const agentKey = ctx.agentKey || "coo";
      const isMgmt = Boolean(ctx.isManagementPrivilege || src === "command" || src === "telegram" || src === "finance_private_wa");
      if (!isMgmt && agentKey === "finance") {
        return { ok: false, error: "Memori Divisi Keuangan (Clara) hanya boleh dihapus oleh Direksi atau Finance Manager." };
      }
      if (!isMgmt && ctx.researchTeamMember && agentKey !== "content_rd") {
        return { ok: false, error: "Tim Research & Engineer hanya boleh menghapus memori riset milik Kai (R&D)." };
      }
      const memKey = String(args.memory_key || "").trim().toLowerCase();
      if (!memKey) return { ok: false, error: "memory_key wajib diisi." };
      const ownerWaId =
        normalizeWaPhone(ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "") || null;
      let q = ctx.adminDb
        .from("ai_office_agent_memories")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("agent_key", agentKey)
        .eq("memory_key", memKey);
      if (!isMgmt) {
        q = q.eq("scope", "agent").eq("access_level", "private_user");
        if (ownerWaId) q = q.eq("owner_wa_id", ownerWaId);
      }
      const { error } = await q;
      if (error) return { ok: false, error: error.message };
      return { ok: true, forgotten: memKey };
    },
  },

  pilark_send_custom_pdf_wa: {
    name: "pilark_send_custom_pdf_wa",
    description:
      "FLEXIBLE CUSTOM EXECUTIVE PDF BUILDER (ALL 8 DIVISIONS): Build and IMMEDIATELY send a clean, PILARK-branded multi-page A4 PDF with ANY custom title, subtitle, columns, rows, KPI cards, summary total bar, executive notes, and optional signature block (include_signature defaults to FALSE for pure clean recaps!) directly into the current WhatsApp chat. Use this whenever Management requests a custom table, comparison report, ad-hoc summary, or custom PDF format not covered by a rigid preset!",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["title", "columns_json", "rows_json"],
      properties: {
        title: { type: "STRING", description: "Clear Indonesian report title." },
        subtitle: { type: "STRING", description: "Optional subtitle (period, scope, currency)." },
        kicker: { type: "STRING", description: "Optional uppercase section header kicker." },
        columns_json: {
          type: "STRING",
          description: "JSON array of 2–7 column definitions: [{\"label\":\"TANGGAL\",\"widthPct\":14},{\"label\":\"URAIAN\",\"widthPct\":56},{\"label\":\"NOMINAL\",\"align\":\"right\",\"widthPct\":30}].",
        },
        rows_json: {
          type: "STRING",
          description: "JSON array of string arrays matching columns_json order: [[\"03 Des 2026\",\"Pembayaran Konsultan\",\"Rp 20.000.175\"], ...].",
        },
        kpis_json: {
          type: "STRING",
          description: "Optional JSON array of up to 4 KPI cards: [{\"label\":\"TOTAL KELUAR\",\"value\":\"Rp 96.208.594\",\"sub\":\"20 transaksi\"}].",
        },
        summary_label: { type: "STRING", description: "Optional navy Grand Total bar label (e.g. 'TOTAL PENGELUARAN')." },
        summary_value: { type: "STRING", description: "Optional navy Grand Total bar value (e.g. 'Rp 96.208.594,02')." },
        summary_note: { type: "STRING", description: "Optional subtitle under the Grand Total bar." },
        notes_json: { type: "STRING", description: "Optional JSON array of concise executive bullet notes." },
        include_signature: {
          type: "BOOLEAN",
          description: "Default FALSE (pure clean recap without TTD boxes). Set true ONLY if Management explicitly asks for a signature block.",
        },
        filename_slug: { type: "STRING", description: "Short slug for PDF filename e.g. 'rekap-mandiri-bersih'." },
        caption: { type: "STRING", description: "Warm, concise plain-text Indonesian caption (no Markdown)." },
      },
    },
    execute: async (args, ctx) => {
      const targetPhone = ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "";
      if (!ctx.privateMode || !targetPhone) {
        return { ok: false, error: "Pengiriman PDF kustom hanya diizinkan pada chat WhatsApp internal PILARK yang terotorisasi." };
      }
      let columns: Array<{ label: string; align?: "left" | "right" | "center"; widthPct?: number }> = [];
      let rows: string[][] = [];
      let kpis: Array<{ label: string; value: string; sub?: string }> = [];
      let notes: string[] = [];
      try {
        columns = JSON.parse(String(args.columns_json || "[]"));
        rows = JSON.parse(String(args.rows_json || "[]"));
        if (args.kpis_json) kpis = JSON.parse(String(args.kpis_json));
        if (args.notes_json) notes = JSON.parse(String(args.notes_json));
      } catch (e) {
        return { ok: false, error: `Invalid JSON in columns_json/rows_json/kpis_json/notes_json: ${String(e)}` };
      }
      if (!Array.isArray(columns) || columns.length === 0 || !Array.isArray(rows)) {
        return { ok: false, error: "columns_json dan rows_json harus berupa array valid." };
      }

      const rendered = await generateFlexibleCustomPdf(ctx.adminDb, {
        title: String(args.title || "Laporan Khusus PILARK"),
        subtitle: args.subtitle ? String(args.subtitle) : null,
        kicker: args.kicker ? String(args.kicker) : null,
        divisionLabel: ctx.agentKey === "finance" ? "Finance & Accounting Control Division" : "PILARK Executive Office",
        columns,
        rows,
        kpis,
        summaryFooter: args.summary_label
          ? {
              label: String(args.summary_label),
              value: String(args.summary_value || ""),
              note: args.summary_note ? String(args.summary_note) : undefined,
            }
          : null,
        notes,
        includeSignature: args.include_signature === true,
        filenameSlug: args.filename_slug ? String(args.filename_slug) : null,
      });

      const channel: "executive_private" | "finance_private" | "research_team" = ctx.researchTeamMember?.phone
        ? "research_team"
        : ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
        ? "finance_private"
        : "executive_private";

      const sendRes = await sendWhatsAppFileMedia(ctx.adminDb, {
        waPhone: targetPhone,
        fileBytes: rendered.pdfBytes,
        mimeType: "application/pdf",
        filename: rendered.pdfFilename,
        caption: args.caption ? String(args.caption) : `${args.title} (${rows.length} baris).`,
        channel,
        agentKey: ctx.agentKey || "finance",
        teamMemberId: ctx.researchTeamMember?.id ?? null,
        memberName: ctx.researchTeamMember?.name,
        memberRole: ctx.researchTeamMember?.role ?? null,
      });

      return {
        ok: Boolean(sendRes.ok),
        pdf_filename: rendered.pdfFilename,
        page_count: rendered.pageCount,
        row_count: rows.length,
        include_signature: args.include_signature === true,
        error: sendRes.ok ? null : (sendRes.error || "Gagal mengirim PDF kustom."),
      };
    },
  },

  pilark_message_team_member_wa: {
    name: "pilark_message_team_member_wa",
    description:
      "SEND NEW INTERNAL TEAM WHATSAPP MESSAGE (ALL 8 AI HEADS): Actually send a NEW WhatsApp coordination message to a registered internal PILARK team member (Management, Finance Manager Ibu Ayu, Employees like Pak Dhiego, or Engineers like Putri & Rizal). NEVER call this tool if the user is only ASKING/CHECKING whether you already sent a message or what a colleague replied — use pilark_check_team_wa_status (read-only) instead! Automatically verifies the Meta 24-hour window and blocks accidental duplicates within 30 minutes.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["recipient_name", "message"],
      properties: {
        recipient_name: {
          type: "STRING",
          description: "Target internal colleague name (e.g. 'Ibu Ayu', 'Pak Dhiego', 'Putri', 'Rizal', 'Pak Bagus').",
        },
        message: {
          type: "STRING",
          description: "Warm, concise plain-text Indonesian coordination message (no Markdown ** or *). Introduce yourself clearly.",
        },
        reason: {
          type: "STRING",
          description: "Optional brief topic/reason (e.g. 'Koordinasi teknis IPAL Taspen' or 'Konfirmasi approval keuangan').",
        },
        is_correction_or_followup: {
          type: "BOOLEAN",
          description: "Default FALSE. Set TRUE ONLY if the user explicitly asked to send a correction (ralat) or a deliberate second follow-up message to someone already messaged within the last 30 minutes.",
        },
      },
    },
    execute: async (args, ctx) => {
      if (!ctx.privateMode) {
        return { ok: false, error: "Koordinasi WhatsApp tim internal hanya aktif pada sesi internal terotorisasi." };
      }
      const rawQuery = String(args.recipient_name || "").trim();
      const messageText = String(args.message || "").trim();
      if (!rawQuery || !messageText) {
        return { ok: false, error: "recipient_name dan message wajib diisi." };
      }

      const cleanQuery = rawQuery
        .toLowerCase()
        .replace(/\b(pak|bapak|ibu|bu|mas|mbak|tim|team|divisi|mr|mrs|ms)\b/gi, " ")
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const tokens = cleanQuery.split(" ").filter((t) => t.length >= 2);

      type InternalTarget = {
        name: string;
        role: string;
        phone: string;
        source: "finance_manager" | "executive" | "employee" | "research_team";
        teamMemberId?: string | null;
      };

      const candidates: InternalTarget[] = [];
      const seenPhones = new Set<string>();
      const pushCandidate = (c: InternalTarget) => {
        const p = normalizeWaPhone(c.phone);
        if (!p || seenPhones.has(p)) return;
        seenPhones.add(p);
        candidates.push({ ...c, phone: p });
      };

      // 1. Finance Manager (Ibu Ayu)
      const finCfg = getFinanceManagerConfig();
      if (finCfg.phone) {
        pushCandidate({
          name: finCfg.name || "Ibu Ayu",
          role: "Finance Manager",
          phone: finCfg.phone,
          source: "finance_manager",
        });
      }

      // 2. Executive Directory (Pak Bagus, Ibu Ayu, etc.)
      for (const ex of getExecutiveWaDirectory()) {
        pushCandidate({
          name: ex.name,
          role: ex.role,
          phone: ex.phone,
          source: "executive",
        });
      }

      // 3. Employee & Research Team Directories in DB
      const [{ data: empRows }, { data: rdRows }] = await Promise.all([
        ctx.adminDb
          .from("employee_whatsapp_directory")
          .select("id, employee_name, department, role_type, wa_phone")
          .eq("is_active", true),
        ctx.adminDb
          .from("research_team_whatsapp_directory")
          .select("id, member_name, role_title, wa_phone")
          .eq("is_active", true),
      ]);
      for (const e of (empRows || []) as Array<Record<string, unknown>>) {
        pushCandidate({
          name: String(e.employee_name || ""),
          role: String(e.department || e.role_type || "Employee"),
          phone: String(e.wa_phone || ""),
          source: "employee",
        });
      }
      for (const r of (rdRows || []) as Array<Record<string, unknown>>) {
        pushCandidate({
          name: String(r.member_name || ""),
          role: String(r.role_title || "Engineer"),
          phone: String(r.wa_phone || ""),
          source: "research_team",
          teamMemberId: String(r.id || ""),
        });
      }

      const matched = candidates.find((c) => {
        const hay = `${c.name} ${c.role}`.toLowerCase();
        if (cleanQuery && hay.includes(cleanQuery)) return true;
        return tokens.length > 0 && tokens.every((t) => hay.includes(t));
      }) || candidates.find((c) => {
        const hay = `${c.name} ${c.role}`.toLowerCase();
        return tokens.some((t) => t.length >= 3 && hay.includes(t));
      });

      if (!matched) {
        const availableNames = candidates.map((c) => `${c.name} (${c.role})`).join(", ");
        return {
          ok: false,
          error: `Kontak internal "${rawQuery}" belum terdaftar di direktori WhatsApp PILARK. Kontak yang terdaftar saat ini: ${availableNames || "belum ada"}.`,
        };
      }

      // Prevent accidentally messaging the exact same person who is currently chatting with us
      const senderPhone = normalizeWaPhone(ctx.executiveWaPhone || ctx.researchTeamMember?.phone || "");
      if (senderPhone && matched.phone === senderPhone) {
        return {
          ok: false,
          error: `${matched.name} adalah lawan bicara Anda saat ini — cukup balas langsung di chat ini.`,
        };
      }

      // Hard server-side 30-minute anti-duplicate guard to prevent accidental double-sends
      if (args.is_correction_or_followup !== true) {
        const [lastFinOut, lastExecOut, lastRdOut] = await Promise.all([
          ctx.adminDb
            .from("finance_whatsapp_private_messages")
            .select("message_text, delivery_status, created_at")
            .eq("wa_id", matched.phone)
            .eq("direction", "outbound")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          ctx.adminDb
            .from("executive_whatsapp_private_messages")
            .select("message_text, delivery_status, created_at")
            .eq("wa_id", matched.phone)
            .eq("direction", "outbound")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          ctx.adminDb
            .from("research_wa_messages")
            .select("message_text, created_at")
            .eq("wa_phone", matched.phone)
            .eq("direction", "outbound")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        const recentOuts = [
          lastFinOut?.data
            ? {
                text: String(lastFinOut.data.message_text || ""),
                status: String(lastFinOut.data.delivery_status || "sent"),
                ts: new Date(String(lastFinOut.data.created_at)).getTime(),
              }
            : null,
          lastExecOut?.data
            ? {
                text: String(lastExecOut.data.message_text || ""),
                status: String(lastExecOut.data.delivery_status || "sent"),
                ts: new Date(String(lastExecOut.data.created_at)).getTime(),
              }
            : null,
          lastRdOut?.data
            ? {
                text: String(lastRdOut.data.message_text || ""),
                status: "sent",
                ts: new Date(String(lastRdOut.data.created_at)).getTime(),
              }
            : null,
        ].filter((x): x is { text: string; status: string; ts: number } => Boolean(x && Number.isFinite(x.ts)));
        recentOuts.sort((a, b) => b.ts - a.ts);
        const latestOut = recentOuts[0];
        if (latestOut && Date.now() - latestOut.ts < 30 * 60 * 1000) {
          const minsAgo = Math.max(1, Math.round((Date.now() - latestOut.ts) / 60000));
          return {
            ok: false,
            duplicate_blocked: true,
            recipient_name: matched.name,
            already_sent_minutes_ago: minsAgo,
            last_sent_delivery_status: latestOut.status,
            last_sent_message: latestOut.text,
            error:
              `ANTI-DUPLIKAT AKTIF: Pesan WhatsApp ke ${matched.name} SUDAH TERKIRIM ${minsAgo} menit yang lalu (status: ${latestOut.status}). ` +
              `Pesan baru TIDAK dikirim ulang agar tidak dobel/spam! Jika user hanya mengecek/bertanya, jawab pakai isi last_sent_message di atas saja. ` +
              `Set is_correction_or_followup=true HANYA jika user secara eksplisit meminta mengirim ralat atau pesan baru tambahan.`,
          };
        }
      }

      // Check REAL Meta 24-hour customer service window across all inbound WhatsApp tables
      const [finIn, execIn, empIn, rdIn, waConv] = await Promise.all([
        matched.source === "finance_manager"
          ? ctx.adminDb
              .from("finance_whatsapp_private_messages")
              .select("created_at")
              .eq("direction", "inbound")
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        ctx.adminDb
          .from("executive_whatsapp_private_messages")
          .select("created_at")
          .eq("wa_id", matched.phone)
          .eq("direction", "inbound")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        ctx.adminDb
          .from("employee_reimbursement_wa_logs")
          .select("created_at")
          .eq("wa_phone", matched.phone)
          .eq("direction", "inbound")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        ctx.adminDb
          .from("research_wa_messages")
          .select("created_at")
          .eq("wa_phone", matched.phone)
          .eq("direction", "inbound")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        ctx.adminDb
          .from("whatsapp_conversations")
          .select("last_message_at")
          .eq("wa_id", matched.phone)
          .limit(1)
          .maybeSingle(),
      ]);

      const timestamps = [
        finIn?.data?.created_at,
        execIn?.data?.created_at,
        empIn?.data?.created_at,
        rdIn?.data?.created_at,
        waConv?.data?.last_message_at,
      ]
        .map((ts) => (ts ? new Date(String(ts)).getTime() : 0))
        .filter((n) => Number.isFinite(n) && n > 0);
      const latestInboundMs = timestamps.length ? Math.max(...timestamps) : 0;
      const hoursAgo = latestInboundMs > 0 ? Math.round(((Date.now() - latestInboundMs) / 3600000) * 10) / 10 : null;
      const within24h = latestInboundMs > 0 && Date.now() - latestInboundMs < 23.5 * 3600 * 1000;

      const agentKey = ctx.agentKey || "coo";

      if (!within24h) {
        // For Finance Manager (Ibu Ayu) contacted by Clara: attempt approved update template first
        if (matched.source === "finance_manager" && agentKey === "finance") {
          const tplTry = await sendPrivateFinanceWhatsApp(ctx.adminDb, {
            message: messageText,
            messageKind: "update",
          });
          if (tplTry.ok) {
            await ctx.adminDb
              .from("executive_whatsapp_sessions")
              .upsert({ wa_id: matched.phone, active_agent_key: "finance", last_switched_at: new Date().toISOString(), updated_at: new Date().toISOString() });
            return {
              ok: true,
              recipient_name: matched.name,
              recipient_role: matched.role,
              delivery_mode: "meta_approved_template",
              template_name: tplTry.template_name || null,
              message_id: tplTry.message_id || null,
            };
          }
        }
        // For ALL other staff (e.g. Pak Dhiego, R&D team, managers): dynamically try APPROVED Meta outbound templates
        const staffTplTry = await sendStaffTemplateWhatsApp(ctx.adminDb, {
          waId: matched.phone,
          recipientName: matched.name,
          agentKey,
          message: messageText,
        });
        if (staffTplTry.ok) {
          await ctx.adminDb
            .from("executive_whatsapp_sessions")
            .upsert({ wa_id: matched.phone, active_agent_key: agentKey, last_switched_at: new Date().toISOString(), updated_at: new Date().toISOString() });
          return {
            ok: true,
            recipient_name: matched.name,
            recipient_role: matched.role,
            delivery_mode: "meta_approved_template",
            template_name: staffTplTry.template_name || null,
            message_id: staffTplTry.message_id || null,
          };
        }
        return {
          ok: false,
          within_24h_window: false,
          recipient_name: matched.name,
          recipient_role: matched.role,
          last_inbound_hours_ago: hoursAgo,
          approved_templates_checked: staffTplTry.approved_templates_checked || [],
          meta_error: staffTplTry.error || null,
          error:
            `Pesan WhatsApp ke ${matched.name} (${matched.role}) gagal terkirim di luar jendela 24 jam ` +
            (hoursAgo !== null ? `(chat terakhir ${hoursAgo} jam lalu)` : `(belum ada chat 24 jam terakhir)`) +
            `. Percobaan kirim via template outbound Meta gagal: ${staffTplTry.error || "tidak ada template APPROVED yang cocok"}. ` +
            `Sampaikan kendala teknis Meta ini secara jujur (tawarkan kirim via email atau minta ${matched.name} chat 1 pesan singkat ke WA PILARK).`,
        };
      }

      // Recipient IS inside the active 24h Meta window -> deliver immediately and wire reply session!
      let sendRes: { ok: boolean; message_id?: string | null; error?: string };
      if (matched.source === "finance_manager" && agentKey === "finance") {
        sendRes = await sendPrivateFinanceWhatsApp(ctx.adminDb, {
          message: messageText,
          messageKind: "reply",
        });
      } else if (matched.source === "research_team" && agentKey === "content_rd") {
        sendRes = await sendResearchTeamWhatsApp(ctx.adminDb, {
          waPhone: matched.phone,
          teamMemberId: matched.teamMemberId ?? null,
          memberName: matched.name,
          memberRole: matched.role,
          message: messageText,
        });
      } else {
        sendRes = await sendPrivateExecutiveWhatsApp(ctx.adminDb, {
          waId: matched.phone,
          agentKey,
          message: messageText,
        });
      }

      if (!sendRes.ok) {
        return {
          ok: false,
          recipient_name: matched.name,
          recipient_role: matched.role,
          error: sendRes.error || `Gagal mengirim WhatsApp ke ${matched.name}.`,
        };
      }

      // Wire 2-way reply routing so when recipient replies, it routes straight back to this agent!
      await ctx.adminDb.from("executive_whatsapp_sessions").upsert({
        wa_id: matched.phone,
        active_agent_key: agentKey,
        last_switched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

      return {
        ok: true,
        delivered: true,
        within_24h_window: true,
        recipient_name: matched.name,
        recipient_role: matched.role,
        message_id: sendRes.message_id || null,
        note: `WhatsApp koordinasi benar-benar terkirim ke ${matched.name}.`,
      };
    },
  },

  pilark_check_team_wa_status: {
    name: "pilark_check_team_wa_status",
    description:
      "READ-ONLY INTERNAL TEAM WHATSAPP LOG CHECKER (ZERO MESSAGES SENT): Inspect the exact recent WhatsApp messages sent to and replies received from a registered internal colleague (e.g. Ibu Ayu, Pak Dhiego, Putri, Rizal), including delivery status (sent/delivered/read) and timestamps! MANDATORY whenever Management asks 'bener sudah di-WA?', 'seperti apa isi WA-nya?', or 'sudah ada balasan dari Pak Dhiego / Bu Ayu / Putri / Rizal?'. NEVER use pilark_message_team_member_wa to check status!",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["recipient_name"],
      properties: {
        recipient_name: {
          type: "STRING",
          description: "Colleague name to inspect (e.g. 'Ibu Ayu', 'Pak Dhiego', 'Putri', 'Rizal').",
        },
        limit: {
          type: "INTEGER",
          description: "Number of recent messages to return (default 6, max 12).",
        },
      },
    },
    execute: async (args, ctx) => {
      const isMgmt = Boolean(
        ctx.isManagementPrivilege ||
          ctx.triggerSource === "command" ||
          ctx.triggerSource === "telegram" ||
          ctx.triggerSource === "finance_private_wa",
      );
      if (!isMgmt) {
        return { ok: false, error: "Pengecekan log WhatsApp koordinasi antar tim hanya diizinkan untuk Director / Finance Manager." };
      }
      const rawQuery = String(args.recipient_name || "").trim();
      if (!rawQuery) return { ok: false, error: "recipient_name wajib diisi." };

      const cleanQuery = rawQuery
        .toLowerCase()
        .replace(/\b(pak|bapak|ibu|bu|mas|mbak|tim|team|divisi|mr|mrs|ms)\b/gi, " ")
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const tokens = cleanQuery.split(" ").filter((t) => t.length >= 2);

      const candidates: Array<{ name: string; role: string; phone: string }> = [];
      const seen = new Set<string>();
      const pushC = (name: string, role: string, phone: string) => {
        const p = normalizeWaPhone(phone);
        if (!p || seen.has(p)) return;
        seen.add(p);
        candidates.push({ name, role, phone: p });
      };
      const finCfg = getFinanceManagerConfig();
      if (finCfg.phone) pushC(finCfg.name || "Ibu Ayu", "Finance Manager", finCfg.phone);
      for (const ex of getExecutiveWaDirectory()) pushC(ex.name, ex.role, ex.phone);
      const [{ data: empRows }, { data: rdRows }] = await Promise.all([
        ctx.adminDb.from("employee_whatsapp_directory").select("employee_name, department, role_type, wa_phone").eq("is_active", true),
        ctx.adminDb.from("research_team_whatsapp_directory").select("member_name, role_title, wa_phone").eq("is_active", true),
      ]);
      for (const e of (empRows || []) as Array<Record<string, unknown>>) {
        pushC(String(e.employee_name || ""), String(e.department || e.role_type || "Employee"), String(e.wa_phone || ""));
      }
      for (const r of (rdRows || []) as Array<Record<string, unknown>>) {
        pushC(String(r.member_name || ""), String(r.role_title || "Engineer"), String(r.wa_phone || ""));
      }

      const matched = candidates.find((c) => {
        const hay = `${c.name} ${c.role}`.toLowerCase();
        if (cleanQuery && hay.includes(cleanQuery)) return true;
        return tokens.length > 0 && tokens.every((t) => hay.includes(t));
      }) || candidates.find((c) => {
        const hay = `${c.name} ${c.role}`.toLowerCase();
        return tokens.some((t) => t.length >= 3 && hay.includes(t));
      });
      if (!matched) {
        return { ok: false, error: `Kontak internal "${rawQuery}" tidak ditemukan.` };
      }

      const lim = Math.min(Math.max(Number(args.limit || 6), 1), 12);
      const [finMsgs, execMsgs, rdMsgs] = await Promise.all([
        ctx.adminDb
          .from("finance_whatsapp_private_messages")
          .select("direction, message_text, delivery_status, created_at")
          .eq("wa_id", matched.phone)
          .order("created_at", { ascending: false })
          .limit(lim),
        ctx.adminDb
          .from("executive_whatsapp_private_messages")
          .select("direction, agent_key, message_text, delivery_status, created_at")
          .eq("wa_id", matched.phone)
          .order("created_at", { ascending: false })
          .limit(lim),
        ctx.adminDb
          .from("research_wa_messages")
          .select("direction, message_text, created_at")
          .eq("wa_phone", matched.phone)
          .order("created_at", { ascending: false })
          .limit(lim),
      ]);

      const merged = [
        ...((finMsgs.data || []) as Array<Record<string, unknown>>).map((m) => ({
          direction: String(m.direction || ""),
          agent: "finance (Clara)",
          delivery_status: String(m.delivery_status || ""),
          message: String(m.message_text || ""),
          ts: new Date(String(m.created_at)).getTime(),
          wib_time: new Date(String(m.created_at)).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
        })),
        ...((execMsgs.data || []) as Array<Record<string, unknown>>).map((m) => ({
          direction: String(m.direction || ""),
          agent: String(m.agent_key || "ai"),
          delivery_status: String(m.delivery_status || ""),
          message: String(m.message_text || ""),
          ts: new Date(String(m.created_at)).getTime(),
          wib_time: new Date(String(m.created_at)).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
        })),
        ...((rdMsgs.data || []) as Array<Record<string, unknown>>).map((m) => ({
          direction: String(m.direction || ""),
          agent: "content_rd (Kai)",
          delivery_status: m.direction === "inbound" ? "received" : "sent",
          message: String(m.message_text || ""),
          ts: new Date(String(m.created_at)).getTime(),
          wib_time: new Date(String(m.created_at)).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
        })),
      ]
        .filter((m) => Number.isFinite(m.ts))
        .sort((a, b) => b.ts - a.ts)
        .slice(0, lim)
        .map(({ ts: _ts, ...rest }) => rest);

      return {
        ok: true,
        read_only: true,
        recipient_name: matched.name,
        recipient_role: matched.role,
        recent_messages_newest_first: merged,
      };
    },
  },

  finance_sync_mandiri_zoho_mail: {
    name: "finance_sync_mandiri_zoho_mail",
    description:
      "CHECK ZOHO MAIL INBOX (finance@pilarkomposit.com) FOR BANK MANDIRI KOPRA EMAIL/ACCOUNT STATEMENT & RECONCILE ODOO 20: Reads latest Bank Mandiri/Kopra/MCM emails & .xls/.xlsx/.csv attachments directly from Finance Zoho Mail (source_mode='zoho_mail') OR reconciles a Kopra file sent via WhatsApp (source_mode='manual_data'), cross-checks closing balance & mutations against LIVE Odoo 20 Bank Mandiri GL + drafts, optionally saves to CMS bank_transactions, and sends an official PILARK PDF if send_pdf=true.",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      properties: {
        source_mode: {
          type: "STRING",
          description: "Use 'zoho_mail' (default) to fetch latest Bank Mandiri / Kopra email & Excel/CSV attachment from Zoho Mail, OR 'manual_data' when reconciling a Kopra .XLS/.XLSX/.CSV file that Management sent directly in WhatsApp.",
        },
        search_query: {
          type: "STRING",
          description: "Optional Zoho Mail search keyword (default automatically searches Kopra / Mandiri / Account Statement / Account Balance / recent inbox).",
        },
        kopra_balance_idr: {
          type: "NUMBER",
          description: "For source_mode='manual_data': closing / available balance from Kopra file in IDR (e.g. 20220710.41).",
        },
        kopra_report_date: {
          type: "STRING",
          description: "For source_mode='manual_data': report date YYYY-MM-DD (e.g. '2026-12-18').",
        },
        kopra_report_kind: {
          type: "STRING",
          description: "For source_mode='manual_data': 'account_balances' or 'account_statement'.",
        },
        kopra_account_no: {
          type: "STRING",
          description: "Optional Bank Mandiri account number (default '1270088688864').",
        },
        kopra_company_name: {
          type: "STRING",
          description: "Optional company/account holder name from Kopra header.",
        },
        kopra_branch: {
          type: "STRING",
          description: "Optional branch name from Kopra header (e.g. 'KCP - Jakarta Cipete').",
        },
        source_filename: {
          type: "STRING",
          description: "Optional original filename (e.g. 'account_balances_19122026031840.XLS').",
        },
        kopra_transactions_json: {
          type: "STRING",
          description: "Optional JSON array of Kopra Account Statement rows for manual_data mode: [{\"date\":\"2026-12-18\",\"description\":\"...\",\"debit\":0,\"credit\":5000000,\"runningBalance\":20220710.41}].",
        },
        save_to_cms: {
          type: "BOOLEAN",
          description: "Default TRUE. If Kopra report contains Account Statement transaction rows, saves new rows idempotently into CMS bank_transactions.",
        },
        send_pdf: {
          type: "BOOLEAN",
          description: "Set TRUE to immediately render and send the official PILARK-standard Executive Bank Mandiri Reconciliation PDF to the current WhatsApp chat.",
        },
        include_signature: {
          type: "BOOLEAN",
          description: "Default TRUE (includes job-title-only signature block: Clara / Finance Manager / Director). Set FALSE only if Management asks for no signature box.",
        },
        caption: {
          type: "STRING",
          description: "Optional warm, concise plain-text Indonesian caption for the WhatsApp PDF message (no Markdown).",
        },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return {
          ok: false,
          error: "Akses rekonsiliasi Bank Mandiri & Zoho Mail khusus untuk Direksi dan Finance Manager PILARK.",
        };
      }

      const fmtRp = (n: number): string => {
        const neg = n < 0;
        const abs = Math.abs(n);
        return `${neg ? "-" : ""}Rp ${abs.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      };

      const sourceMode = String(args.source_mode || "zoho_mail").toLowerCase().trim();
      let parsedReport: ParsedKopraMandiriReport | null = null;
      let matchedEmailMeta: Record<string, unknown> | null = null;
      let zohoMailboxEmail: string | null = null;
      let zohoCheckedMessages: Array<Record<string, unknown>> = [];

      if (sourceMode === "manual_data") {
        let manualTxs: KopraMandiriTxRow[] = [];
        if (args.kopra_transactions_json) {
          try {
            const raw = JSON.parse(String(args.kopra_transactions_json));
            if (Array.isArray(raw)) {
              manualTxs = raw.map((r: any) => {
                const dr = Math.abs(Number(r?.debit || 0));
                const cr = Math.abs(Number(r?.credit || 0));
                return {
                  date: String(r?.date || args.kopra_report_date || ""),
                  valueDate: r?.valueDate ? String(r.valueDate) : null,
                  description: String(r?.description || "Mutasi Bank Mandiri"),
                  reference: r?.reference ? String(r.reference) : null,
                  debit: dr,
                  credit: cr,
                  amountSigned: Math.round((cr - dr) * 100) / 100,
                  runningBalance: r?.runningBalance != null ? Number(r.runningBalance) : null,
                };
              });
            }
          } catch {
            // ignore malformed manual JSON
          }
        }
        const bal = args.kopra_balance_idr != null && Number.isFinite(Number(args.kopra_balance_idr))
          ? Number(args.kopra_balance_idr)
          : null;
        if (bal === null && manualTxs.length === 0) {
          return {
            ok: false,
            error: "Untuk mode manual_data, wajib isi kopra_balance_idr atau kopra_transactions_json.",
          };
        }
        const totalCredit = manualTxs.reduce((s, t) => s + t.credit, 0);
        const totalDebit = manualTxs.reduce((s, t) => s + t.debit, 0);
        parsedReport = {
          ok: true,
          reportKind:
            String(args.kopra_report_kind || "").toLowerCase() === "account_statement" || manualTxs.length > 0
              ? "account_statement"
              : "account_balances",
          filename: String(args.source_filename || "kopra_mandiri_whatsapp.xls"),
          reportDate: args.kopra_report_date ? String(args.kopra_report_date) : new Date().toISOString().slice(0, 10),
          reportTime: null,
          companyName: String(args.kopra_company_name || "PANCA INTEGRA LAGUNA REKSA"),
          accountNo: String(args.kopra_account_no || "1270088688864"),
          accountName: "PANCA INTEGRA LAGUNA",
          accountType: "Saving Account",
          branch: String(args.kopra_branch || "KCP - Jakarta Cipete"),
          currency: "IDR",
          availableBalance: bal,
          holdAmount: 0,
          currentBalance: bal,
          openingBalance: null,
          closingBalance: bal,
          totalCredit: Math.round(totalCredit * 100) / 100,
          totalDebit: Math.round(totalDebit * 100) / 100,
          transactions: manualTxs,
          rawRowsPreview: [],
        };
      } else {
        // Default: Zoho Mail live fetch — prioritizes dedicated private finance@pilarkomposit.com mailbox
        const sessRes = await getZohoMailSession(ctx.adminDb, "finance@pilarkomposit.com");
        if (!sessRes.ok || !sessRes.session) {
          return {
            ok: false,
            error: sessRes.error || "Gagal terhubung ke Zoho Mail PILARK.",
          };
        }
        const session = sessRes.session;
        zohoMailboxEmail = session.mailboxEmail;

        const customQuery = String(args.search_query || "").trim();
        const candidateMessages: Array<{
          messageId: string;
          folderId: string;
          subject: string;
          sender: string;
          fromAddress: string;
          receivedTimeMs: number;
          receivedWib: string;
          hasAttachment: boolean;
          summary: string;
        }> = [];
        const seenIds = new Set<string>();

        const searchKeys = customQuery
          ? [`entire:${customQuery}`, ""]
          : ["entire:mandiri", "entire:kopra", ""];
        for (const sk of searchKeys) {
          const r = await searchZohoMailMessages(session, { searchKey: sk || undefined, limit: 15 });
          if (r.ok && r.messages.length > 0) {
            for (const m of r.messages) {
              if (!seenIds.has(m.messageId)) {
                seenIds.add(m.messageId);
                candidateMessages.push(m);
              }
            }
          }
        }

        candidateMessages.sort((a, b) => b.receivedTimeMs - a.receivedTimeMs);
        zohoCheckedMessages = candidateMessages.slice(0, 8).map((m) => ({
          subject: m.subject,
          from: m.fromAddress || m.sender,
          received_wib: m.receivedWib,
          has_attachment: m.hasAttachment,
        }));

        const kopraKeywords = /mandiri|kopra|mcm|account\s*statement|account\s*balance|balance\s*history|mutasi|auto\s*report|rekening\s*koran/i;
        const prioritized = candidateMessages.filter(
          (m) =>
            kopraKeywords.test(`${m.subject} ${m.fromAddress} ${m.sender} ${m.summary}`) ||
            (customQuery && `${m.subject} ${m.fromAddress} ${m.summary}`.toLowerCase().includes(customQuery.toLowerCase())),
        );

        const checkedAttachmentLogs: Array<Record<string, unknown>> = [];
        let latestEmptyMandiriNotice: Record<string, unknown> | null = null;
        for (const msg of prioritized.slice(0, 6)) {
          const detail = await fetchZohoMessageContentAndAttachments(session, msg.folderId, msg.messageId);
          if (!detail.ok) continue;
          const spreadsheetAtts = detail.attachments.filter((a) => /\.(xls|xlsx|csv|zip)$/i.test(a.attachmentName));
          checkedAttachmentLogs.push({
            subject: msg.subject,
            from: msg.fromAddress || msg.sender,
            received_wib: msg.receivedWib,
            att_info_status: detail.attInfoStatus,
            all_attachment_names: detail.allAttachmentNames,
            downloaded_spreadsheets: spreadsheetAtts.map((a) => ({ name: a.attachmentName, size: a.attachmentSize })),
          });
          for (const att of spreadsheetAtts) {
            const parsed = parseKopraMandiriSpreadsheet(att.bytes, att.attachmentName);
            const isEmptyZeroReport =
              (parsed.transactions.length === 0 && (parsed.closingBalance === null || parsed.closingBalance === 0));
            if (isEmptyZeroReport && !latestEmptyMandiriNotice) {
              latestEmptyMandiriNotice = {
                subject: msg.subject,
                from: msg.fromAddress || msg.sender,
                received_wib: msg.receivedWib,
                attachment_name: att.attachmentName,
                attachment_size_bytes: att.attachmentSize,
                report_date: parsed.reportDate || null,
                account_no: parsed.accountNo || null,
                note: "Email otomatis Mandiri sudah masuk & terbaca, namun isinya 0 transaksi baru (No record found) pada periode laporan tersebut.",
              };
              continue;
            }
            if (parsed.ok && (parsed.closingBalance !== null || parsed.transactions.length > 0)) {
              parsedReport = parsed;
              matchedEmailMeta = {
                subject: msg.subject,
                from: msg.fromAddress || msg.sender,
                received_wib: msg.receivedWib,
                attachment_name: att.attachmentName,
                attachment_size_bytes: att.attachmentSize,
                ...(latestEmptyMandiriNotice ? { newer_empty_mandiri_email: latestEmptyMandiriNotice } : {}),
              };
              break;
            }
          }
          if (parsedReport) break;
        }

        if (!parsedReport) {
          if (latestEmptyMandiriNotice) {
            try {
              const { data: prevSnap } = await ctx.adminDb
                .from("finance_mandiri_balance_snapshots")
                .select("closing_balance_idr, account_no, company_name")
                .order("synced_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (prevSnap && Number.isFinite(Number(prevSnap.closing_balance_idr))) {
                const todayWib = new Intl.DateTimeFormat("en-CA", {
                  timeZone: "Asia/Jakarta",
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                }).format(new Date());
                await ctx.adminDb.from("finance_mandiri_balance_snapshots").insert({
                  report_date: todayWib,
                  account_no: prevSnap.account_no || null,
                  company_name: prevSnap.company_name || "PT Panca Integra Laguna Reksa",
                  opening_balance_idr: Number(prevSnap.closing_balance_idr),
                  closing_balance_idr: Number(prevSnap.closing_balance_idr),
                  transaction_count: 0,
                  source_mode: sourceMode,
                  email_subject: `${String(latestEmptyMandiriNotice.subject || "Kopra Daily")} (0 transaksi)`,
                  mailbox: zohoMailboxEmail || "finance@pilarkomposit.com",
                  synced_at: new Date().toISOString(),
                });
              }
            } catch (carryErr) {
              console.warn("Carry-forward mandiri balance snapshot warning:", carryErr);
            }
          }
          return {
            ok: true,
            kopra_email_found: Boolean(latestEmptyMandiriNotice),
            zoho_mailbox: zohoMailboxEmail,
            latest_empty_mandiri_email: latestEmptyMandiriNotice,
            checked_recent_emails: zohoCheckedMessages,
            checked_attachments: checkedAttachmentLogs,
            message: latestEmptyMandiriNotice
              ? `Email laporan Mandiri terbaru (${String(latestEmptyMandiriNotice.from)}, diterima ${String(latestEmptyMandiriNotice.received_wib)}) SUDAH MASUK di ${zohoMailboxEmail}, tetapi isi lampiran ${String(latestEmptyMandiriNotice.attachment_name)} mencatat 0 transaksi baru (No record found).`
              : `Zoho Mail (${zohoMailboxEmail}) sudah tersambung & dicek, tetapi belum ditemukan lampiran laporan Bank Mandiri / Kopra (.XLS/.XLSX/.CSV/.ZIP) yang valid untuk diparsing. Periksa checked_attachments untuk melihat nama lampiran yang ditemukan.`,
          };
        }
      }

      // Fetch LIVE Odoo 20 Bank Mandiri Book Balance, Posted + Draft Bank GL Lines, Bank Suspense, Draft Bills & Draft Expenses
      let odooSnap: Awaited<ReturnType<typeof odooFetchBankMandiriReconciliationSnapshot>>;
      try {
        odooSnap = await odooFetchBankMandiriReconciliationSnapshot();
      } catch (odooErr) {
        return {
          ok: false,
          error: `Gagal menarik data live Bank Mandiri dari Odoo 20: ${odooErr instanceof Error ? odooErr.message : String(odooErr)}`,
        };
      }

      const mandiriGlLines = odooSnap.posted_lines;
      const draftBankGlLines = odooSnap.draft_lines;
      const bankSuspenseBalanceIdr = odooSnap.bank_suspense_balance_idr;
      const odooMandiriAccountLabel = odooSnap.account_label;
      const odooBookBalanceIdr = odooSnap.posted_balance_idr;
      const latestOdooMandiriDate = mandiriGlLines.length > 0 ? mandiriGlLines[0].date : null;

      const kopraBalanceIdr = parsedReport.closingBalance ?? parsedReport.currentBalance ?? parsedReport.availableBalance ?? 0;
      const varianceIdr = Math.round((kopraBalanceIdr - odooBookBalanceIdr) * 100) / 100;
      const isBalanced = Math.abs(varianceIdr) < 1;

      const draftBills = { length: odooSnap.draft_bills_count };
      const draftBillsTotal = odooSnap.draft_bills_total_idr;
      const draftReimCount = odooSnap.draft_expenses_count;
      const draftReimTotal = odooSnap.draft_expenses_total_idr;

      // Row-by-row matching if Account Statement transactions exist
      // Matches against Posted 11120004 Bank Mandiri GL first, then Draft Bank lines!
      const txStatusByIndex = new Map<number, { status: "MATCHED" | "DRAFT_ODOO" | "UNRECORDED"; odooRef?: string }>();
      const matchedTxs: Array<Record<string, unknown>> = [];
      const draftMatchedTxs: Array<Record<string, unknown>> = [];
      const unrecordedTxs: Array<Record<string, unknown>> = [];
      const usedOdooLineIds = new Set<number>();
      const usedDraftLineIds = new Set<number>();

      if (parsedReport.transactions.length > 0) {
        parsedReport.transactions.forEach((tx, idx) => {
          const txTime = tx.date ? new Date(tx.date).getTime() : NaN;
          const matchPosted = mandiriGlLines.find((gl) => {
            if (usedOdooLineIds.has(gl.id)) return false;
            if (Math.abs(gl.balance - tx.amountSigned) > 2) return false;
            if (Number.isFinite(txTime) && gl.date) {
              const diffDays = Math.abs(new Date(gl.date).getTime() - txTime) / 86_400_000;
              return diffDays <= 10;
            }
            return true;
          });
          if (matchPosted) {
            usedOdooLineIds.add(matchPosted.id);
            txStatusByIndex.set(idx, { status: "MATCHED", odooRef: matchPosted.move_name });
            matchedTxs.push({
              date: tx.date,
              description: tx.description,
              debit: tx.debit,
              credit: tx.credit,
              odoo_move: matchPosted.move_name,
              odoo_date: matchPosted.date,
              status: "COCOK (POSTED)",
            });
            return;
          }
          const matchDraft = draftBankGlLines.find((gl) => {
            if (usedDraftLineIds.has(gl.id)) return false;
            if (Math.abs(Math.abs(gl.balance) - Math.abs(tx.amountSigned)) > 2) return false;
            if (Number.isFinite(txTime) && gl.date) {
              const diffDays = Math.abs(new Date(gl.date).getTime() - txTime) / 86_400_000;
              return diffDays <= 15;
            }
            return true;
          });
          if (matchDraft) {
            usedDraftLineIds.add(matchDraft.id);
            txStatusByIndex.set(idx, { status: "DRAFT_ODOO", odooRef: matchDraft.move_name });
            draftMatchedTxs.push({
              date: tx.date,
              description: tx.description,
              debit: tx.debit,
              credit: tx.credit,
              odoo_move: matchDraft.move_name,
              odoo_date: matchDraft.date,
              status: "DRAFT DI ODOO",
            });
            return;
          }
          txStatusByIndex.set(idx, { status: "UNRECORDED" });
          unrecordedTxs.push({
            date: tx.date,
            description: tx.description,
            debit: tx.debit,
            credit: tx.credit,
            amount_signed: tx.amountSigned,
            status: "BELUM DI ODOO",
          });
        });
      }

      // Optional idempotent sync of Account Statement rows into CMS bank_transactions
      let cmsInsertedCount = 0;
      let cmsSkippedCount = 0;
      if (args.save_to_cms !== false && parsedReport.transactions.length > 0) {
        const { data: bankJournal } = await ctx.adminDb
          .from("accounting_journals")
          .select("id")
          .eq("journal_type", "bank")
          .limit(1)
          .maybeSingle();
        if (bankJournal?.id) {
          const { data: existingTx } = await ctx.adminDb
            .from("bank_transactions")
            .select("transaction_date, amount, description")
            .eq("journal_id", bankJournal.id)
            .order("transaction_date", { ascending: false })
            .limit(400);
          const existingKey = new Set(
            ((existingTx || []) as Array<Record<string, unknown>>).map(
              (r) => `${String(r.transaction_date)}|${Number(r.amount).toFixed(2)}|${String(r.description || "").trim().slice(0, 80)}`,
            ),
          );
          const toInsert: Array<Record<string, unknown>> = [];
          for (const tx of parsedReport.transactions) {
            const txDate = /^\d{4}-\d{2}-\d{2}$/.test(tx.date) ? tx.date : (parsedReport.reportDate || new Date().toISOString().slice(0, 10));
            const key = `${txDate}|${tx.amountSigned.toFixed(2)}|${tx.description.trim().slice(0, 80)}`;
            if (existingKey.has(key)) {
              cmsSkippedCount += 1;
              continue;
            }
            existingKey.add(key);
            toInsert.push({
              transaction_date: txDate,
              journal_id: bankJournal.id,
              reference: tx.reference || `KOPRA-${parsedReport.accountNo || "MANDIRI"}`,
              description: tx.description.slice(0, 240),
              amount: tx.amountSigned,
              reconciled: false,
            });
          }
          if (toInsert.length > 0) {
            const { error: insErr } = await ctx.adminDb.from("bank_transactions").insert(toInsert);
            if (!insErr) cmsInsertedCount = toInsert.length;
          }
        }
      }

      // Build PILARK-Standard Executive Reconciliation Notes (crisp, scannable, 1-line per point)
      const executiveNotes: string[] = [];
      if (parsedReport.reportKind === "account_balances") {
        executiveNotes.push(
          `Sumber Kopra: Account Balances (saldo akhir per ${parsedReport.reportDate || "-"} tanpa rincian mutasi).`,
        );
      } else {
        executiveNotes.push(
          `Pencocokan Mutasi: ${matchedTxs.length} Posted cocok, ${draftMatchedTxs.length} masih Draft di Odoo, ${unrecordedTxs.length} belum tercatat dari ${parsedReport.transactions.length} baris Kopra.`,
        );
      }
      if (isBalanced) {
        executiveNotes.push(
          `Saldo real Kopra (${fmtRp(kopraBalanceIdr)}) 100% SESUAI dengan buku ${odooMandiriAccountLabel} Odoo 20.`,
        );
      } else if (varianceIdr < 0) {
        executiveNotes.push(
          `Saldo Kopra lebih rendah ${fmtRp(Math.abs(varianceIdr))} vs ${odooMandiriAccountLabel} (${fmtRp(odooBookBalanceIdr)}) — indikasi mutasi keluar belum dijurnal di Odoo.`,
        );
      } else {
        executiveNotes.push(
          `Saldo Kopra lebih tinggi ${fmtRp(varianceIdr)} vs ${odooMandiriAccountLabel} (${fmtRp(odooBookBalanceIdr)}) — indikasi dana masuk belum dicatat di Odoo.`,
        );
      }
      if (Math.abs(bankSuspenseBalanceIdr) > 0.01) {
        executiveNotes.push(
          `Catatan Bank Suspense (11120006): terdapat ${fmtRp(bankSuspenseBalanceIdr)} belum direkonsiliasi di Odoo (total Kas+Suspense = ${fmtRp(odooBookBalanceIdr + bankSuspenseBalanceIdr)}).`,
        );
      }
      if (draftReimCount > 0 || draftBills.length > 0) {
        executiveNotes.push(
          `Antrean Draft Odoo: ${draftReimCount} Reimbursement (${fmtRp(draftReimTotal)}) dan ${draftBills.length} Vendor Bills (${fmtRp(draftBillsTotal)}).`,
        );
      }

      // Optional PILARK-Standard Executive PDF Delivery on WhatsApp
      let pdfResult: Record<string, unknown> | null = null;
      if (args.send_pdf === true) {
        const targetPhone = ctx.executiveWaPhone || "";
        if (!ctx.privateMode || !targetPhone) {
          pdfResult = { ok: false, error: "Pengiriman PDF hanya tersedia di chat WhatsApp internal Manajemen." };
        } else {
          const isStatement = parsedReport.transactions.length > 0;
          const columns = isStatement
            ? [
                { label: "TANGGAL", widthPct: 13 },
                { label: "URAIAN MUTASI BANK MANDIRI", widthPct: 41 },
                { label: "MASUK (CR)", align: "right" as const, widthPct: 14 },
                { label: "KELUAR (DR)", align: "right" as const, widthPct: 15 },
                { label: "STATUS ODOO 20", align: "center" as const, widthPct: 17 },
              ]
            : [
                { label: "KOMPONEN REKONSILIASI", widthPct: 30 },
                { label: "SUMBER / REFERENSI", widthPct: 24 },
                { label: "NOMINAL (IDR)", align: "right" as const, widthPct: 20 },
                { label: "TELAAH & STATUS", widthPct: 26 },
              ];

          const tableRows: string[][] = isStatement
            ? parsedReport.transactions.slice(0, 60).map((tx, idx) => {
                const st = txStatusByIndex.get(idx);
                const statusLabel =
                  st?.status === "MATCHED"
                    ? "COCOK (POSTED)"
                    : st?.status === "DRAFT_ODOO"
                    ? "DRAFT DI ODOO"
                    : "BELUM DI ODOO";
                return [
                  tx.date || parsedReport!.reportDate || "-",
                  tx.description.slice(0, 72),
                  tx.credit > 0 ? fmtRp(tx.credit) : "-",
                  tx.debit > 0 ? fmtRp(tx.debit) : "-",
                  statusLabel,
                ];
              })
            : [
                [
                  "Saldo Real Bank Mandiri (Kopra)",
                  `Rek. ${parsedReport.accountNo || "1270088688864"} · ${parsedReport.reportDate || "-"}`,
                  fmtRp(kopraBalanceIdr),
                  `${parsedReport.accountType || "Saving"} · ${parsedReport.branch || "Mandiri"} (Hold Rp 0)`,
                ],
                [
                  "Saldo Buku Bank Mandiri (Odoo 20)",
                  `${odooMandiriAccountLabel}`,
                  fmtRp(odooBookBalanceIdr),
                  `Posted GL (${mandiriGlLines.length} entri · terakhir ${latestOdooMandiriDate || "-"})`,
                ],
                [
                  "Selisih Bersih (Kopra - Odoo 20)",
                  isBalanced ? "Rekonsiliasi Sesuai" : "Perlu Penelusuran Mutasi",
                  fmtRp(varianceIdr),
                  isBalanced
                    ? "100% Sesuai (Balanced)"
                    : varianceIdr < 0
                    ? "Real Bank lebih rendah dari Buku Odoo"
                    : "Real Bank lebih tinggi dari Buku Odoo",
                ],
                ...(Math.abs(bankSuspenseBalanceIdr) > 0.01
                  ? [[
                      "Bank Suspense Account (Odoo)",
                      "11120006 Bank Suspense Account",
                      fmtRp(bankSuspenseBalanceIdr),
                      "Menunggu pencocokan / rekonsiliasi jurnal",
                    ]]
                  : []),
                [
                  "Draft Reimbursement (Belum Posting)",
                  "Odoo HR Expense & MISC",
                  fmtRp(draftReimTotal),
                  `${draftReimCount} transaksi draft menunggu review/posting`,
                ],
                [
                  "Draft Vendor Bills AP (Belum Posting)",
                  "Odoo Vendor Bills (in_invoice)",
                  fmtRp(draftBillsTotal),
                  `${draftBills.length} tagihan vendor masih berstatus Draft`,
                ],
                ...mandiriGlLines.slice(0, 6).map((gl) => [
                  `GL Odoo: ${gl.date} (${gl.move_name})`,
                  gl.partner !== "-" ? gl.partner.slice(0, 32) : "Jurnal Bank Mandiri",
                  fmtRp(gl.balance),
                  gl.label.slice(0, 46) || (gl.balance >= 0 ? "Dana Masuk (Posted)" : "Dana Keluar (Posted)"),
                ]),
              ];

          const kpis = [
            {
              label: "SALDO REAL KOPRA MANDIRI",
              value: fmtRp(kopraBalanceIdr),
              sub: `Rek. ${parsedReport.accountNo || "1270088688864"} · ${parsedReport.reportDate || "-"}`,
            },
            {
              label: "SALDO BUKU ODOO 20",
              value: fmtRp(odooBookBalanceIdr),
              sub: `11120004 Bank Mandiri · ${mandiriGlLines.length} GL`,
            },
            {
              label: "SELISIH REKONSILIASI",
              value: fmtRp(varianceIdr),
              sub: isBalanced ? "Balanced (Rp 0)" : varianceIdr < 0 ? "Kopra < Odoo (Unbooked Outflow)" : "Kopra > Odoo (Unbooked Inflow)",
            },
            {
              label: isStatement ? "HASIL PENCOCOKAN" : "JENIS FILE KOPRA",
              value: isStatement ? `${matchedTxs.length}/${parsedReport.transactions.length} Cocok` : "Account Balances",
              sub: isStatement
                ? `${unrecordedTxs.length} belum di Odoo${draftMatchedTxs.length > 0 ? ` · ${draftMatchedTxs.length} draft` : ""}`
                : "Saldo Akhir 1 Baris",
            },
          ];

          const rendered = await generateFlexibleCustomPdf(ctx.adminDb, {
            title: "Rekonsiliasi & Telaah Bank Mandiri (Kopra vs Odoo 20)",
            subtitle: `PT Panca Integra Laguna Reksa · Rek. ${parsedReport.accountNo || "1270088688864"} (${parsedReport.branch || "Bank Mandiri"}) · Per ${parsedReport.reportDate || "-"}`,
            kicker: "PILARK COMPOSITES · EXECUTIVE BANK RECONCILIATION REPORT",
            divisionLabel: "Finance & Accounting Control Division",
            columns,
            rows: tableRows,
            kpis,
            summaryFooter: {
              label: "SELISIH REKONSILIASI BERSIH (KOPRA − ODOO 20)",
              value: fmtRp(varianceIdr),
              note: isBalanced
                ? "Saldo kas Bank Mandiri sesuai penuh antara Kopra by Mandiri dan buku besar Odoo 20."
                : `Terdapat selisih ${fmtRp(Math.abs(varianceIdr))} (${unrecordedTxs.length} mutasi belum tercatat di 11120004 Bank Mandiri Odoo 20).`,
            },
            notes: executiveNotes,
            includeSignature: args.include_signature !== false,
            filenameSlug: "rekonsiliasi-mandiri-kopra",
          });

          const channel: "executive_private" | "finance_private" =
            ctx.agentKey === "finance" && targetPhone === getFinanceManagerConfig().phone
              ? "finance_private"
              : "executive_private";

          const sendRes = await sendWhatsAppFileMedia(ctx.adminDb, {
            waPhone: targetPhone,
            fileBytes: rendered.pdfBytes,
            mimeType: "application/pdf",
            filename: rendered.pdfFilename,
            caption: args.caption
              ? String(args.caption)
              : `Laporan Rekonsiliasi & Telaah Bank Mandiri (Kopra vs Odoo 20) per ${parsedReport.reportDate || "-"} — Saldo Kopra ${fmtRp(kopraBalanceIdr)}, Saldo Buku Odoo ${fmtRp(odooBookBalanceIdr)}, Selisih ${fmtRp(varianceIdr)} (${matchedTxs.length}/${parsedReport.transactions.length} mutasi cocok).`,
            channel,
            agentKey: ctx.agentKey || "finance",
          });

          pdfResult = {
            ok: Boolean(sendRes.ok),
            pdf_filename: rendered.pdfFilename,
            page_count: rendered.pageCount,
            include_signature: args.include_signature !== false,
            error: sendRes.ok ? null : (sendRes.error || "Gagal mengirim PDF rekonsiliasi."),
          };
        }
      }

      // Persist latest Live Bank Balance snapshot for Director Financial Dashboard
      if (Number.isFinite(kopraBalanceIdr) && kopraBalanceIdr >= 0) {
        try {
          const todayWib = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Jakarta",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date());
          const effectiveReportDate = latestEmptyMandiriNotice
            ? todayWib
            : (parsedReport.reportDate || todayWib);
          await ctx.adminDb.from("finance_mandiri_balance_snapshots").insert({
            report_date: effectiveReportDate,
            account_no: parsedReport.accountNo || null,
            company_name: parsedReport.companyName || "PT Panca Integra Laguna Reksa",
            opening_balance_idr: Number.isFinite(parsedReport.openingBalance) ? parsedReport.openingBalance : null,
            closing_balance_idr: kopraBalanceIdr,
            transaction_count: latestEmptyMandiriNotice ? 0 : parsedReport.transactions.length,
            source_mode: sourceMode,
            email_subject: latestEmptyMandiriNotice
              ? `${String(latestEmptyMandiriNotice.subject || matchedEmailMeta?.subject || "Kopra Daily")} (0 transaksi baru)`
              : (matchedEmailMeta?.subject || parsedReport.filename || null),
            mailbox: zohoMailboxEmail || "finance@pilarkomposit.com",
            synced_at: new Date().toISOString(),
          });
        } catch (snapErr) {
          console.warn("finance_mandiri_balance_snapshots insert warning:", snapErr);
        }
      }

      return {
        ok: true,
        source_mode: sourceMode,
        zoho_mailbox: zohoMailboxEmail,
        matched_email: matchedEmailMeta,
        kopra_report: {
          report_kind: parsedReport.reportKind,
          filename: parsedReport.filename,
          report_date: parsedReport.reportDate,
          company_name: parsedReport.companyName,
          account_no: parsedReport.accountNo,
          account_type: parsedReport.accountType,
          branch: parsedReport.branch,
          opening_balance_idr: parsedReport.openingBalance,
          closing_balance_idr: kopraBalanceIdr,
          transaction_count: parsedReport.transactions.length,
          total_credit_idr: parsedReport.totalCredit,
          total_debit_idr: parsedReport.totalDebit,
        },
        reconciliation: {
          odoo_account: odooMandiriAccountLabel,
          odoo_book_balance_idr: odooBookBalanceIdr,
          odoo_bank_suspense_idr: bankSuspenseBalanceIdr,
          odoo_total_bank_plus_suspense_idr: Math.round((odooBookBalanceIdr + bankSuspenseBalanceIdr) * 100) / 100,
          odoo_last_posted_date: latestOdooMandiriDate,
          odoo_posted_lines_count: mandiriGlLines.length,
          kopra_real_balance_idr: kopraBalanceIdr,
          variance_idr: varianceIdr,
          is_balanced: isBalanced,
          matched_tx_count: matchedTxs.length,
          draft_matched_tx_count: draftMatchedTxs.length,
          unrecorded_tx_count: unrecordedTxs.length,
          unrecorded_transactions: unrecordedTxs.slice(0, 25),
          odoo_draft_reimbursements: { count: draftReimCount, total_idr: draftReimTotal },
          odoo_draft_vendor_bills: { count: draftBills.length, total_idr: draftBillsTotal },
          recent_odoo_mandiri_gl: mandiriGlLines.slice(0, 10),
        },
        cms_bank_transactions_sync: {
          inserted: cmsInsertedCount,
          skipped_duplicates: cmsSkippedCount,
        },
        executive_review_notes: executiveNotes,
        pdf_delivery: pdfResult,
      };
    },
  },

  odoo_upload_attachment: {
    name: "odoo_upload_attachment",
    description:
      "UNIVERSAL WHATSAPP-TO-ODOO FILE UPLOADER (ALL AI HEADS — MANAGEMENT / FINANCE MANAGER ONLY): Directly uploads ANY file (PDF, image/photo, Excel, CSV, Word) received in this WhatsApp chat (either attached to the current message OR sent in one of the last 12 messages in this chat!) into Odoo 20 (ir.attachment) on ANY Odoo business model — account.move (Invoices / Vendor Bills / Journals), account.payment (Bank/Cash Payments), account.bank.statement.line (Bank Statement Lines), hr.expense, purchase.order, sale.order, stock.picking, product.template, crm.lead, res.partner, etc. Automatically links PDF as main preview on account.move!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      required: ["res_model", "res_id"],
      properties: {
        res_model: {
          type: "STRING",
          description: "ANY valid Odoo business model name (e.g. 'account.move', 'account.payment', 'account.bank.statement.line', 'hr.expense', 'purchase.order', 'sale.order', 'stock.picking', 'res.partner', 'product.template').",
        },
        res_id: {
          type: "NUMBER",
          description: "Exact numeric Odoo record ID (e.g. 11, 13, 234).",
        },
        filename: {
          type: "STRING",
          description: "Optional desired filename or search hint (e.g. 'INVOICE PT PILAR.pdf'). If omitted, automatically picks the file on the current message or the most recent file sent in this WhatsApp chat.",
        },
        set_as_main: {
          type: "BOOLEAN",
          description: "Default TRUE. For account.move, also sets message_main_attachment_id so the PDF appears immediately in Odoo's split-screen preview.",
        },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return {
          ok: false,
          error: "Upload lampiran langsung ke Odoo hanya diizinkan untuk Direksi dan Finance Manager PILARK.",
        };
      }
      const resModel = String(args.res_model || "").trim();
      const resId = Number(args.res_id || 0);
      const filenameHint = args.filename ? String(args.filename).trim() : "";

      let fileBase64 = "";
      let fileMime = "";
      let fileName = filenameHint || "";
      let sourceNote = "";

      // 1. Check current turn's WhatsApp attachment first
      if (ctx.mediaAttachment?.base64) {
        const curFn = String(ctx.mediaAttachment.filename || "").trim();
        const hintMatchesCurrent =
          !filenameHint ||
          (curFn && curFn.toLowerCase().includes(filenameHint.toLowerCase())) ||
          (/\.pdf$/i.test(filenameHint) && String(ctx.mediaAttachment.mimeType || "").includes("pdf"));
        if (hintMatchesCurrent) {
          fileBase64 = ctx.mediaAttachment.base64;
          fileMime = ctx.mediaAttachment.mimeType || "application/pdf";
          fileName = filenameHint || curFn || (fileMime.includes("pdf") ? "invoice.pdf" : "lampiran.jpg");
          sourceNote = "current_whatsapp_message";
        }
      }

      // 2. Fallback: look up most recent inbound PDF/image from this WhatsApp chat (within last 15 messages)
      if (!fileBase64 && ctx.executiveWaPhone) {
        const waPhone = normalizeWaPhone(ctx.executiveWaPhone);
        const isFinManager = waPhone === getFinanceManagerConfig().phone || ctx.triggerSource === "finance_private_wa";
        const table = isFinManager ? "finance_whatsapp_private_messages" : "executive_whatsapp_private_messages";
        const { data: recentMediaRows } = await ctx.adminDb
          .from(table)
          .select("message_type, message_text, raw_payload, created_at")
          .eq("wa_id", waPhone)
          .eq("direction", "inbound")
          .in("message_type", ["document", "image"])
          .order("created_at", { ascending: false })
          .limit(12);
        const candidates = ((recentMediaRows || []) as Array<Record<string, unknown>>)
          .map((r) => {
            const payload = (r.raw_payload || {}) as Record<string, any>;
            const mediaObj = payload.document || payload.image || null;
            if (!mediaObj?.id) return null;
            return {
              mediaId: String(mediaObj.id),
              mimeType: String(mediaObj.mime_type || (r.message_type === "document" ? "application/pdf" : "image/jpeg")),
              filename: String(
                mediaObj.filename ||
                  (r.message_type === "document" ? "document.pdf" : "lampiran.jpg"),
              ),
              messageType: String(r.message_type || ""),
              createdAt: String(r.created_at || ""),
            };
          })
          .filter(Boolean) as Array<{
          mediaId: string;
          mimeType: string;
          filename: string;
          messageType: string;
          createdAt: string;
        }>;

        const chosen =
          (filenameHint
            ? candidates.find(
                (c) =>
                  c.filename.toLowerCase().includes(filenameHint.toLowerCase()) ||
                  (/pdf/i.test(filenameHint) && c.mimeType.toLowerCase().includes("pdf")),
              )
            : null) ||
          candidates.find((c) => c.mimeType.toLowerCase().includes("pdf")) ||
          candidates[0] ||
          null;

        if (chosen) {
          try {
            const dl = await downloadMetaWhatsAppMedia(chosen.mediaId);
            if (dl.base64) {
              fileBase64 = dl.base64;
              fileMime = dl.mimeType || chosen.mimeType;
              fileName = filenameHint || chosen.filename;
              sourceNote = `recent_whatsapp_media (${chosen.filename}, ${chosen.createdAt})`;
            }
          } catch (dlErr) {
            return {
              ok: false,
              error: `Gagal mengunduh file "${chosen.filename}" dari WhatsApp Meta API: ${dlErr instanceof Error ? dlErr.message : String(dlErr)}`,
            };
          }
        }
      }

      if (!fileBase64) {
        return {
          ok: false,
          error:
            "Belum ditemukan lampiran PDF atau foto pada pesan ini maupun 12 pesan terakhir di chat WhatsApp ini. Mohon kirim file PDF/foto yang ingin diunggah ke Odoo terlebih dahulu.",
        };
      }

      const upRes = await odooUploadAttachment({
        res_model: resModel,
        res_id: resId,
        filename: fileName,
        base64: fileBase64,
        mimetype: fileMime,
        set_as_main: args.set_as_main !== false,
      });
      return {
        ...upRes,
        media_source: sourceNote,
      };
    },
  },

  odoo_create_bank_transaction: {
    name: "odoo_create_bank_transaction",
    description:
      "MODUL BANK / REKONSILIASI BANK TRANSACTION CREATOR (MANAGEMENT / FINANCE MANAGER ONLY): Creates a TRUE Modul Bank transaction (account.bank.statement.line) in Odoo 20 — the EXACT equivalent of clicking 'Aplikasi Akuntansi → Modul Bank → Baru → Isi Tanggal, Label, Nominal (+/-) → Tambah & Tutup → Pilih Akun'. Use this ALWAYS instead of odoo_manage_draft(model='account.move') whenever Finance Manager or Director asks to input a bank transaction / bank reconciliation entry!",
    cms_module: "finance",
    parameters: {
      type: "OBJECT",
      required: ["date", "label", "amount"],
      properties: {
        date: {
          type: "STRING",
          description: "Transaction date YYYY-MM-DD (e.g. '2026-12-14').",
        },
        label: {
          type: "STRING",
          description: "Full transaction label / payment reference (e.g. '20261214BMRIIDJA010O9938565340 CENAIDJA/YUSDIN FAHIM PELUNASAN RUPS KBLI99102').",
        },
        amount: {
          type: "NUMBER",
          description: "Signed transaction amount in IDR: NEGATIVE for money OUT (e.g. -3000000), POSITIVE for money IN (e.g. 5000000).",
        },
        counterpart_account_code: {
          type: "STRING",
          description: "Optional CoA account code to assign as counterpart (e.g. '66110180' for Administration Fees, '66110170' for General Subcontracting). If omitted, stays in Bank Suspense waiting for account selection.",
        },
        counterpart_account_query: {
          type: "STRING",
          description: "Optional CoA account name search if exact code was not given (e.g. 'Administration Fees' or 'General Subcontracting').",
        },
        partner_name: {
          type: "STRING",
          description: "Optional partner/vendor name (e.g. 'Canido Berkah Utama').",
        },
        journal_code: {
          type: "STRING",
          description: "Optional bank journal code (defaults to 'BNK1' — Bank Mandiri).",
        },
        keep_in_draft: {
          type: "BOOLEAN",
          description: "Default FALSE (Odoo Modul Bank transactions post cleanly once counterpart account is assigned, matching the Bank Reconciliation UI). Set TRUE ONLY if Finance Manager explicitly asks to leave the underlying journal entry in Draft for review before posting.",
        },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return {
          ok: false,
          error: "Input transaksi Modul Bank di Odoo hanya diizinkan untuk Direksi dan Finance Manager PILARK.",
        };
      }
      return await odooCreateBankStatementTransaction({
        date: String(args.date || ""),
        label: String(args.label || ""),
        amount: Number(args.amount),
        journal_code: args.journal_code ? String(args.journal_code) : "BNK1",
        partner_name: args.partner_name ? String(args.partner_name) : null,
        counterpart_account_code: args.counterpart_account_code ? String(args.counterpart_account_code) : null,
        counterpart_account_query: args.counterpart_account_query ? String(args.counterpart_account_query) : null,
        keep_in_draft: args.keep_in_draft === true,
      });
    },
  },

  office_manage_approvals: {
    name: "office_manage_approvals",
    description:
      "LIVE APPROVAL QUEUE & TASK MANAGER (MANAGEMENT ONLY): List, approve & execute, clear/reject, or delete pending items in the Virtual Office Approval Queue (ai_office_approvals) — including proposed new API connectors, universal CMS writes, or email approvals — and optionally cancel queued background tasks (ai_office_tasks). Use IMMEDIATELY whenever Director or Management approves ('oke/setuju/lanjut') or asks to check/remove/clear approvals!",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: {
          type: "STRING",
          enum: ["list", "approve", "clear_pending", "delete_pending"],
          description:
            "'list' shows pending approvals; 'approve' executes a pending approval after Management's explicit 'setuju/lanjut' confirmation; 'clear_pending' marks matching pending approvals as rejected/cancelled; 'delete_pending' permanently removes matching pending approvals.",
        },
        scope: {
          type: "STRING",
          enum: ["self", "all"],
          description: "'self' (default) targets only YOUR own agent_key approvals; 'all' targets pending approvals across all 8 AI agents.",
        },
        approval_id: {
          type: "STRING",
          description: "Specific approval UUID to approve/clear (required for action='approve').",
        },
        keyword_filter: {
          type: "STRING",
          description: "Optional keyword filter matching action_title, action_summary, recipient email, or subject.",
        },
        also_cancel_queued_tasks: {
          type: "BOOLEAN",
          description: "If true, also cancels matching 'queued' or 'awaiting_approval' rows in ai_office_tasks.",
        },
        reason: {
          type: "STRING",
          description: "Short audit note explaining Management's decision.",
        },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return {
          ok: false,
          error: "Pengelolaan Approval Queue Virtual Office hanya diizinkan untuk Direksi dan Manajemen PILARK.",
        };
      }
      const action = String(args.action || "list").trim().toLowerCase();
      const targetScope = String(args.scope || "self").trim().toLowerCase();
      const approvalId = args.approval_id ? String(args.approval_id).trim() : "";
      const kw = args.keyword_filter ? String(args.keyword_filter).trim().toLowerCase() : "";
      const reason = String(args.reason || `Keputusan ${ctx.executiveName || "Manajemen"} via WhatsApp`).slice(0, 300);

      if (action === "approve") {
        let apQuery = ctx.adminDb
          .from("ai_office_approvals")
          .select("*")
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(1);
        if (approvalId) {
          apQuery = apQuery.eq("id", approvalId);
        } else if (ctx.executiveWaPhone) {
          apQuery = apQuery.eq("requested_by_wa_id", normalizeWaPhone(ctx.executiveWaPhone));
        } else {
          apQuery = apQuery.eq("agent_key", ctx.agentKey || "coo");
        }
        const { data: apRows, error: apErr } = await apQuery;
        const ap = Array.isArray(apRows) ? apRows[0] : null;
        if (apErr || !ap) {
          return { ok: false, error: "Approval pending tidak ditemukan atau sudah selesai diproses." };
        }

        // Anti-self-approval check on WA: require an inbound WA reply from Management AFTER created_at!
        if (ctx.executiveWaPhone) {
          const waPhone = normalizeWaPhone(ctx.executiveWaPhone);
          const [{ data: execIn }, { data: finIn }] = await Promise.all([
            ctx.adminDb
              .from("executive_whatsapp_private_messages")
              .select("id")
              .eq("wa_id", waPhone)
              .eq("direction", "inbound")
              .gt("created_at", ap.created_at)
              .limit(1),
            ctx.adminDb
              .from("finance_whatsapp_private_messages")
              .select("id")
              .eq("wa_id", waPhone)
              .eq("direction", "inbound")
              .gt("created_at", ap.created_at)
              .limit(1),
          ]);
          const hasReply = (Array.isArray(execIn) && execIn.length > 0) || (Array.isArray(finIn) && finIn.length > 0);
          if (!hasReply) {
            return {
              ok: false,
              blocked_by_guardrail: true,
              error: "Belum ada balasan persetujuan dari Direksi/Manajemen setelah proposal dibuat. Tunggu balasan 'Oke setuju / Lanjut' dulu.",
            };
          }
        }

        const targetTool = PILARK_TOOLS[String(ap.tool_name || "")];
        if (!targetTool) {
          return { ok: false, error: `Tool "${ap.tool_name}" tidak ditemukan.` };
        }

        await ctx.adminDb
          .from("ai_office_approvals")
          .update({
            status: "approved",
            decision_note: reason,
            decided_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", ap.id);

        try {
          const execRes = await targetTool.execute(
            { ...((ap.tool_args && typeof ap.tool_args === "object") ? ap.tool_args : {}), _approved_execution: true },
            { ...ctx, agentKey: ap.agent_key || ctx.agentKey, isManagementPrivilege: true },
          );
          const execOk = execRes.ok !== false;
          await ctx.adminDb
            .from("ai_office_approvals")
            .update({
              status: execOk ? "executed" : "failed",
              execution_result: execRes,
              updated_at: new Date().toISOString(),
            })
            .eq("id", ap.id);
          return { ok: execOk, approval_id: ap.id, action_title: ap.action_title, result: execRes };
        } catch (execErr) {
          const msg = execErr instanceof Error ? execErr.message : String(execErr);
          await ctx.adminDb
            .from("ai_office_approvals")
            .update({ status: "failed", execution_result: { ok: false, error: msg }, updated_at: new Date().toISOString() })
            .eq("id", ap.id);
          return { ok: false, approval_id: ap.id, error: msg };
        }
      }

      let q = ctx.adminDb
        .from("ai_office_approvals")
        .select("id, agent_key, task_id, tool_name, action_title, action_summary, risk_level, tool_args, status, created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(50);

      if (approvalId) {
        q = q.eq("id", approvalId);
      } else if (targetScope !== "all") {
        q = q.eq("agent_key", ctx.agentKey || "coo");
      }

      const { data: rows, error } = await q;
      if (error) return { ok: false, error: error.message };

      const matched = (rows || []).filter((r: any) => {
        if (!kw) return true;
        const hay = JSON.stringify({
          title: r.action_title,
          summary: r.action_summary,
          tool: r.tool_name,
          args: r.tool_args,
        }).toLowerCase();
        return hay.includes(kw);
      });

      if (action === "list") {
        return {
          ok: true,
          pending_count: matched.length,
          agent_scope: targetScope === "all" ? "all" : (ctx.agentKey || "coo"),
          approvals: matched.map((r: any) => ({
            id: r.id,
            agent_key: r.agent_key,
            action_title: r.action_title,
            tool_name: r.tool_name,
            to: r.tool_args?.to || null,
            subject: r.tool_args?.subject || null,
            created_at: r.created_at,
          })),
        };
      }

      if (matched.length === 0) {
        return {
          ok: true,
          cleared_count: 0,
          message: "Tidak ada item pending yang cocok di Approval Queue (sudah bersih).",
        };
      }

      const ids = matched.map((r: any) => r.id);
      const taskIds = matched.map((r: any) => r.task_id).filter(Boolean);

      if (action === "delete_pending") {
        const { error: delErr } = await ctx.adminDb
          .from("ai_office_approvals")
          .delete()
          .in("id", ids)
          .eq("status", "pending");
        if (delErr) return { ok: false, error: delErr.message };
      } else {
        const { error: updErr } = await ctx.adminDb
          .from("ai_office_approvals")
          .update({
            status: "rejected",
            decision_note: reason,
            decided_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .in("id", ids)
          .eq("status", "pending");
        if (updErr) return { ok: false, error: updErr.message };
      }

      let cancelledTasksCount = 0;
      if (args.also_cancel_queued_tasks === true || taskIds.length > 0) {
        let tq = ctx.adminDb
          .from("ai_office_tasks")
          .update({
            status: "cancelled",
            result_summary: reason,
            completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .in("status", ["queued", "awaiting_approval"]);
        if (args.also_cancel_queued_tasks === true) {
          if (targetScope !== "all") tq = tq.eq("agent_key", ctx.agentKey || "coo");
        } else {
          tq = tq.in("id", taskIds);
        }
        const { data: tCancelled } = await tq.select("id");
        cancelledTasksCount = Array.isArray(tCancelled) ? tCancelled.length : 0;
      }

      return {
        ok: true,
        action_executed: action,
        cleared_count: ids.length,
        cancelled_tasks_count: cancelledTasksCount,
        cleared_items: matched.map((r: any) => ({
          id: r.id,
          agent_key: r.agent_key,
          action_title: r.action_title,
          to: r.tool_args?.to || null,
          subject: r.tool_args?.subject || null,
        })),
      };
    },
  },

  pilark_web_search: {
    name: "pilark_web_search",
    description:
      "LIVE INTERNET SEARCH & WEBPAGE READER: Search the live web (Bing Web + Indonesian Google News + live FX exchange rates) or read any public HTTPS webpage/API URL for market research, tender/project leads, vendor/company profiles, tax regulations, FX rates, or FRP/GRP technical references.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Search keywords (Indonesian or English), e.g. 'proyek pipa GRP PDAM 2026' or 'kurs USD IDR hari ini'." },
        fetch_url: { type: "STRING", description: "Optional public HTTPS URL to fetch and read text/JSON content from." },
        limit: { type: "INTEGER", description: "Number of web results (default 6, max 10)." },
      },
    },
    execute: async (args, ctx) => {
      if (ctx.triggerSource === "whatsapp_event" || ctx.triggerSource === "chat_event") {
        return { ok: false, error: "Pencarian web hanya untuk tim internal PILARK." };
      }
      return await runPilarkWebSearch(args);
    },
  },

  office_manage_schedules: {
    name: "office_manage_schedules",
    description:
      "SELF-SERVICE AUTOMATION & SCHEDULE MANAGER (MANAGEMENT ONLY): List all scheduled jobs & AI agents, pause/resume or adjust cron/interval of any recurring job (e.g. pause Rama's sales_followup_cadence), or pause/resume/change autonomy_mode of any AI agent directly via WhatsApp.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: { type: "STRING", enum: ["list", "update_schedule", "update_agent"] },
        job_key: { type: "STRING", description: "Schedule job_key to update (e.g. 'sales_followup_cadence', 'sales_prospect_radar')." },
        agent_key: { type: "STRING", description: "Agent key to update (e.g. 'sales', 'finance', 'content_rd')." },
        is_enabled: { type: "BOOLEAN", description: "true to enable/resume, false to pause/disable." },
        interval_minutes: { type: "INTEGER", description: "New run interval in minutes (minimum 5)." },
        cron_expression: { type: "STRING", description: "Optional cron expression label." },
        autonomy_mode: { type: "STRING", enum: ["autopilot", "hybrid", "copilot", "paused"] },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return { ok: false, error: "Pengaturan jadwal & otonomi agen AI hanya diizinkan untuk Direksi dan Manajemen." };
      }
      return await runOfficeManageSchedules(ctx.adminDb, args);
    },
  },

  office_universal_cms_bridge: {
    name: "office_universal_cms_bridge",
    description:
      "UNIVERSAL PILARK CMS DATABASE BRIDGE (MANAGEMENT ONLY): Read, insert, update, or DELETE rows in ANY non-secret business table in PILARK Supabase CMS (e.g. sales_opportunities, sales_projects, sales_accounts, sales_activities, products, site_content, social_posts). To delete or edit a CRM prospect/project/record: FIRST call action='read' to find its exact UUID id, THEN call action='propose_write' with write_op='delete' (or 'update') and match_id='<id>'. Direct single-row CRM/CMS commands from Director/Management execute immediately; financial tables require approval first.",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: { type: "STRING", enum: ["list_tables", "read", "propose_write"] },
        table_name: { type: "STRING", description: "Business table name (e.g. 'sales_opportunities', 'sales_projects', 'sales_accounts', 'products')." },
        select_columns: { type: "STRING", description: "Columns to select for read (default '*')." },
        filters_json: { type: "STRING", description: "Optional JSON array of filters: [{\"column\":\"opportunity_name\",\"op\":\"ilike\",\"value\":\"%test%\"}]." },
        order_by: { type: "STRING", description: "Optional column to sort by." },
        order_asc: { type: "BOOLEAN" },
        limit: { type: "INTEGER", description: "Max rows to read (default 20, max 40)." },
        write_op: { type: "STRING", enum: ["insert", "update", "delete"], description: "For propose_write: 'insert', 'update', or 'delete'." },
        match_id: { type: "STRING", description: "Required for write_op='update' or 'delete': exact target row UUID id." },
        record_json: { type: "STRING", description: "JSON object of column values to insert or update (not needed for delete)." },
        summary: { type: "STRING", description: "Clear Indonesian explanation of what this write/delete does." },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return { ok: false, error: "Akses Universal CMS Bridge hanya diizinkan untuk Direksi dan Manajemen." };
      }
      return await runOfficeUniversalCmsBridge(ctx.adminDb, args, {
        agentKey: ctx.agentKey || "coo",
        taskId: ctx.taskId ?? null,
        callerWaPhone: ctx.executiveWaPhone || "",
        executiveName: ctx.executiveName,
        isDirectManagementCommand: Boolean(
          ctx.triggerSource !== "heartbeat" &&
            ctx.triggerSource !== "delegation" &&
            ctx.triggerSource !== "finance_private_daily",
        ),
      });
    },
  },

  office_external_connector: {
    name: "office_external_connector",
    description:
      "EXTENSIBLE EXTERNAL API & WEBHOOK CONNECTOR (MANAGEMENT ONLY, APPROVAL-GATED): Let AI staff propose & register new REST API / Webhook connections (status pending until Management approves!), list active connectors, read any public HTTPS API/URL via quick_http_get, or call an approved connector (GET directly; POST/PUT/PATCH/DELETE with Management approval).",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: { type: "STRING", enum: ["list", "quick_http_get", "propose_connector", "call_connector"] },
        url: { type: "STRING", description: "Public HTTPS URL for quick_http_get." },
        connector_key: { type: "STRING", description: "Unique lowercase slug for connector (e.g. 'exchange_rate_live', 'webhook_vendor_x')." },
        name: { type: "STRING", description: "Human-readable name for propose_connector." },
        description: { type: "STRING", description: "Purpose of this integration for Management review." },
        base_url: { type: "STRING", description: "Base HTTPS URL for propose_connector." },
        allowed_methods: { type: "ARRAY", items: { type: "STRING" }, description: "Allowed HTTP methods e.g. ['GET','POST']." },
        default_headers_json: { type: "STRING", description: "Optional non-secret default HTTP headers as JSON object." },
        method: { type: "STRING", description: "HTTP method for call_connector (GET, POST, PUT, PATCH, DELETE)." },
        path: { type: "STRING", description: "Relative URL path appended to connector base_url (e.g. 'USD')." },
        body_json: { type: "STRING", description: "Optional JSON payload for POST/PUT/PATCH calls." },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return { ok: false, error: "Konektor API eksternal hanya diizinkan untuk Direksi dan Manajemen." };
      }
      return await runOfficeExternalConnector(ctx.adminDb, args, {
        agentKey: ctx.agentKey || "coo",
        taskId: ctx.taskId ?? null,
        callerWaPhone: ctx.executiveWaPhone || "",
        executiveName: ctx.executiveName,
      });
    },
  },

  office_schema_manager: {
    name: "office_schema_manager",
    description:
      "SAFE APPROVAL-GATED DATABASE TABLE & COLUMN BUILDER (MANAGEMENT ONLY): Create brand-new custom_* PostgreSQL tables from scratch (propose_create_table) or add columns to existing custom_* tables (propose_add_column), or list custom tables (list_custom_tables). Always queues Management approval first; once Director replies 'Oke setuju' / 'Lanjut', execute via office_manage_approvals(action='approve', approval_id=...) and immediately read/write rows via office_universal_cms_bridge!",
    cms_module: "office",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: { type: "STRING", enum: ["list_custom_tables", "propose_create_table", "propose_add_column"] },
        table_name: { type: "STRING", description: "Target custom table name (auto-prefixed custom_, e.g. 'custom_garansi_proyek')." },
        description: { type: "STRING", description: "Short description of what this new table tracks." },
        columns_json: {
          type: "STRING",
          description: "For propose_create_table: JSON array of columns, e.g. '[{\"name\":\"nama_proyek\",\"type\":\"text\"},{\"name\":\"nilai_idr\",\"type\":\"numeric\"},{\"name\":\"tanggal_expired\",\"type\":\"date\"}]'. Supported types: text, numeric, integer, boolean, date, timestamptz, jsonb.",
        },
        column_name: { type: "STRING", description: "For propose_add_column: new column name in snake_case." },
        column_type: { type: "STRING", description: "For propose_add_column: text, numeric, integer, boolean, date, timestamptz, or jsonb." },
      },
    },
    execute: async (args, ctx) => {
      if (!isManagementCaller(ctx)) {
        return { ok: false, error: "Pembuatan tabel/kolom database baru hanya diizinkan untuk Direksi dan Manajemen." };
      }
      return await runOfficeSchemaManager(ctx.adminDb, args, {
        agentKey: ctx.agentKey || "coo",
        taskId: ctx.taskId ?? null,
        callerWaPhone: ctx.executiveWaPhone || "",
        executiveName: ctx.executiveName,
      });
    },
  },

  office_manage_meetings: {
    name: "office_manage_meetings",
    description:
      "MEETING & AGENDA SCHEDULE MANAGER (SINTA ADMIN HR/GA, ARIA, RAMA, CLARA — ALSO FOR PAK DHIEGO): Save new meetings/presentations/site visits (action='create'), list upcoming agendas (action='list'), update/reschedule (action='update'), cancel (action='cancel'), or render & send an official PILARK PDF schedule recap for the next N days (action='send_pdf_recap'). Automatically schedules H-1 and ~2-hour WhatsApp reminders to Director & Pak Dhiego!",
    cms_module: "admin_ga",
    parameters: {
      type: "OBJECT",
      required: ["action"],
      properties: {
        action: { type: "STRING", enum: ["create", "list", "update", "cancel", "send_pdf_recap"] },
        meeting_id: { type: "STRING", description: "Meeting UUID (required for update/cancel)." },
        title: { type: "STRING", description: "Meeting/agenda title (e.g. 'Paparan SDA — Pekerjaan Tunneling Kamal')." },
        meeting_at: { type: "STRING", description: "Start date & time in WIB ISO format, e.g. '2026-12-22T09:00:00+07:00'." },
        end_at: { type: "STRING", description: "Optional end date & time in WIB ISO format." },
        location: { type: "STRING", description: "Venue or online meeting link (e.g. 'Kantor Ditjen SDA Kementerian PU')." },
        participants: { type: "STRING", description: "Comma-separated attendees (default 'Director, Pak Dhiego')." },
        related_project: { type: "STRING", description: "Optional related project name (e.g. 'Tunneling Kamal')." },
        notes: { type: "STRING", description: "Optional preparation notes or documents needed." },
        days_ahead: { type: "INTEGER", description: "For list/send_pdf_recap: number of upcoming days (default 7)." },
        date_from: { type: "STRING", description: "Optional start date YYYY-MM-DD." },
        date_to: { type: "STRING", description: "Optional end date YYYY-MM-DD." },
        notify_director: { type: "BOOLEAN", description: "Send H-1 & H-2h WA reminders to Director (default true)." },
        notify_dhiego: { type: "BOOLEAN", description: "Send H-1 & H-2h WA reminders to Pak Dhiego (default true)." },
        status: { type: "STRING", enum: ["scheduled", "done", "cancelled"] },
      },
    },
    execute: async (args, ctx) => {
      if (ctx.triggerSource === "whatsapp_event" || ctx.triggerSource === "chat_event") {
        return { ok: false, error: "Pengelolaan jadwal rapat hanya untuk tim internal PILARK." };
      }
      const recipientWa = normalizeWaPhone(ctx.executiveWaPhone || "");
      return await runOfficeManageMeetings(ctx.adminDb, args, {
        callerWaPhone: recipientWa,
        callerName: ctx.executiveFullName || ctx.executiveName || "PILARK Team",
        sendPdfFn: async (pdfOpts) => {
          if (!recipientWa) return { ok: false, error: "Nomor WhatsApp penerima tidak tersedia." };
          const rendered = await generateFlexibleCustomPdf(ctx.adminDb, {
            title: pdfOpts.title,
            subtitle: pdfOpts.subtitle,
            kicker: "PILARK COMPOSITES  |  ADMIN & HR/GA AGENDA",
            divisionLabel: "Administration & HR/GA Division",
            columns: [
              { label: "TANGGAL", widthPct: 16 },
              { label: "JAM", widthPct: 12 },
              { label: "AGENDA / KEGIATAN", widthPct: 28 },
              { label: "LOKASI", widthPct: 18 },
              { label: "PESERTA", widthPct: 14 },
              { label: "CATATAN", widthPct: 12 },
            ],
            rows: pdfOpts.rows.length > 0
              ? pdfOpts.rows.map((r: any) => [
                  String(r.tanggal_wib || "-"),
                  String(r.jam_wib || "-"),
                  String(r.title || "-"),
                  String(r.location || "-"),
                  String(r.participants || "-"),
                  String(r.notes || r.related_project || "-"),
                ])
              : [["-", "-", "Belum ada jadwal rapat terjadwal pada periode ini.", "-", "-", "-"]],
            kpis: [
              { label: "TOTAL AGENDA", value: String(pdfOpts.totalCount) },
              { label: "RENTANG", value: `${pdfOpts.daysAhead} Hari` },
              { label: "REMINDER WA", value: "H-1 & H-2 Jam" },
            ],
            includeSignature: false,
            filenameSlug: `jadwal-rapat-${pdfOpts.daysAhead}hari`,
          });
          const caption = `Berikut rekap jadwal kegiatan & rapat PILARK untuk ${pdfOpts.daysAhead} hari ke depan (${pdfOpts.totalCount} agenda).`;
          const sent = await sendWhatsAppFileMedia({
            toPhone: recipientWa,
            fileBytes: rendered.pdfBytes,
            mimeType: "application/pdf",
            filename: rendered.pdfFilename,
            caption,
          });
          return { ok: sent.ok, filename: rendered.pdfFilename, error: sent.error };
        },
      });
    },
  },
};


