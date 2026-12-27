// ============================================================================
// PILARK AI Virtual Office — Universal Extensible Tools & Live Web Search
// ============================================================================
// 1. pilarkWebSearch          : Real-time Bing Web + Google News ID + FX + URL Reader
// 2. officeManageSchedules    : Self-service cron/schedule & agent autonomy control
// 3. officeUniversalCmsBridge : Read ANY PILARK CMS business table + approval-gated writes
// 4. officeExternalConnector  : Propose, approve, register & call external REST APIs/Webhooks
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { normalizeWaPhone } from "./whatsapp.ts";
import {
  buildGoogleCalendarUrl,
  buildIcsDownloadUrl,
  DEFAULT_ORGANIZER_EMAIL,
  resolveParticipantEmails,
} from "./calendar-invite.ts";

const BLOCKED_TABLE_PATTERNS = [
  /oauth/i,
  /token/i,
  /secret/i,
  /password/i,
  /credential/i,
  /vault/i,
  /^pg_/i,
  /^auth\./i,
  /^storage\./i,
  /^supabase_/i,
  /private_messages$/i,
  /confirmations$/i,
];

const KNOWN_BUSINESS_TABLES = [
  "sales_accounts",
  "sales_projects",
  "sales_opportunities",
  "sales_prospect_candidates",
  "sales_project_contacts",
  "sales_quotations",
  "sales_quotation_lines",
  "sales_orders",
  "sales_activities",
  "purchase_orders",
  "purchase_order_lines",
  "inventory_products",
  "inventory_balances",
  "inventory_locations",
  "accounting_partners",
  "bank_transactions",
  "odoo_transaction_inputs",
  "payment_request_forms",
  "company_letters",
  "research_schedule_items",
  "research_activity_notes",
  "research_progress_history",
  "research_team_whatsapp_directory",
  "employee_whatsapp_directory",
  "social_posts",
  "social_accounts",
  "site_content",
  "products",
  "ai_office_agents",
  "ai_office_schedules",
  "ai_office_approvals",
  "ai_office_tasks",
  "ai_office_agent_memories",
  "ai_office_custom_connectors",
];

const DIRECT_MANAGEMENT_OPERATIONAL_TABLES = new Set([
  "sales_accounts",
  "sales_projects",
  "sales_opportunities",
  "sales_prospect_candidates",
  "sales_project_contacts",
  "sales_activities",
  "products",
  "site_content",
  "social_posts",
  "research_schedule_items",
  "research_activity_notes",
]);

function decodeHtmlEntities(s: string): string {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssItems(xml: string, limit: number): Array<{ title: string; url: string; snippet: string; published_at: string | null }> {
  const items: Array<{ title: string; url: string; snippet: string; published_at: string | null }> = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const blk of blocks) {
    if (items.length >= limit) break;
    const t = blk.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const l = blk.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "";
    const d = blk.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || "";
    const p = blk.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const title = decodeHtmlEntities(t);
    const url = decodeHtmlEntities(l);
    if (!title) continue;
    items.push({
      title: title.slice(0, 180),
      url: url.slice(0, 400),
      snippet: decodeHtmlEntities(d).slice(0, 280),
      published_at: p ? decodeHtmlEntities(p).slice(0, 48) : null,
    });
  }
  return items;
}

export function isSafePublicHttpsUrl(rawUrl: string): { ok: boolean; url?: URL; error?: string } {
  let u: URL;
  try {
    u = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, error: "URL tidak valid." };
  }
  if (u.protocol !== "https:") {
    return { ok: false, error: "Hanya URL HTTPS publik yang diizinkan demi keamanan." };
  }
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.includes("metadata.google") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith(".supabase.co") ||
    host === "api.supabase.com"
  ) {
    return { ok: false, error: `Host "${host}" diblokir oleh kebijakan keamanan jaringan internal.` };
  }
  return { ok: true, url: u };
}

export async function runPilarkWebSearch(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = String(args.query || "").trim();
  const fetchUrl = args.fetch_url ? String(args.fetch_url).trim() : "";
  const limit = Math.max(1, Math.min(10, Number(args.limit || 6)));

  if (!query && !fetchUrl) {
    return { ok: false, error: "Isi minimal 'query' (kata kunci pencarian) atau 'fetch_url' (alamat halaman HTTPS)." };
  }

  const out: Record<string, unknown> = { ok: true, query: query || null };

  // Optional direct webpage/API reader
  if (fetchUrl) {
    const check = isSafePublicHttpsUrl(fetchUrl);
    if (!check.ok || !check.url) {
      out.fetch_error = check.error;
    } else {
      try {
        const res = await fetch(check.url.toString(), {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; PILARKResearchBot/1.0)" },
          signal: AbortSignal.timeout(8000),
        });
        const ct = String(res.headers.get("content-type") || "").toLowerCase();
        const raw = await res.text();
        out.fetched_url = check.url.toString();
        out.fetched_status = res.status;
        if (ct.includes("application/json")) {
          out.fetched_content = raw.slice(0, 4500);
        } else {
          const cleaned = raw
            .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
            .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          out.fetched_content = decodeHtmlEntities(cleaned).slice(0, 4500);
        }
      } catch (e) {
        out.fetch_error = e instanceof Error ? e.message : String(e);
      }
    }
  }

  if (query) {
    const wantsFx = /\b(kurs|exchange rate|usd|eur|sgd|cny|yuan|dolar|dollar|valas|rupiah)\b/i.test(query);
    const [bingRes, newsRes, fxRes] = await Promise.all([
      fetch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; PILARKResearchBot/1.0)" },
        signal: AbortSignal.timeout(7000),
      })
        .then(async (r) => (r.ok ? parseRssItems(await r.text(), limit) : []))
        .catch(() => []),
      fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; PILARKResearchBot/1.0)" },
        signal: AbortSignal.timeout(7000),
      })
        .then(async (r) => (r.ok ? parseRssItems(await r.text(), Math.min(limit, 5)) : []))
        .catch(() => []),
      wantsFx
        ? fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(5000) })
            .then(async (r) => {
              if (!r.ok) return null;
              const j = await r.json();
              const rates = j?.rates || {};
              const idr = Number(rates.IDR || 0);
              if (!idr) return null;
              return {
                source: "open.er-api.com (live)",
                updated_utc: j.time_last_update_utc || null,
                USD_to_IDR: Math.round(idr * 100) / 100,
                EUR_to_IDR: rates.EUR ? Math.round((idr / Number(rates.EUR)) * 100) / 100 : null,
                SGD_to_IDR: rates.SGD ? Math.round((idr / Number(rates.SGD)) * 100) / 100 : null,
                CNY_to_IDR: rates.CNY ? Math.round((idr / Number(rates.CNY)) * 100) / 100 : null,
              };
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    out.web_results = bingRes;
    out.news_results_id = newsRes;
    if (fxRes) out.live_fx_rates = fxRes;
    out.total_results = bingRes.length + newsRes.length;
  }

  return out;
}

export async function runOfficeManageSchedules(
  adminDb: SupabaseClient,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const action = String(args.action || "list").trim().toLowerCase();

  if (action === "list") {
    const [{ data: schedules, error: sErr }, { data: agents, error: aErr }] = await Promise.all([
      adminDb
        .from("ai_office_schedules")
        .select("job_key, agent_key, name, cron_expression, interval_minutes, is_enabled, last_run_at, last_status, last_summary")
        .order("agent_key")
        .order("job_key"),
      adminDb
        .from("ai_office_agents")
        .select("agent_key, display_name, status, autonomy_mode, is_enabled, heartbeat_minutes, last_heartbeat_at")
        .order("agent_key"),
    ]);
    if (sErr) return { ok: false, error: sErr.message };
    if (aErr) return { ok: false, error: aErr.message };
    return {
      ok: true,
      schedules: schedules || [],
      agents: agents || [],
      clara_finance_routine_note:
        "Laporan pagi rutin Clara ke Finance Manager aktif setiap hari kerja (Senin–Jumat) pukul 08:30 WIB + pengingat kerja setiap 4 jam (10:00–17:00 WIB) bila ada draft/pending. Sabtu & Minggu standby.",
    };
  }

  if (action === "update_schedule") {
    const jobKey = String(args.job_key || "").trim();
    if (!jobKey) return { ok: false, error: "job_key wajib diisi untuk update_schedule (panggil action='list' dulu bila belum tahu)." };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof args.is_enabled === "boolean") patch.is_enabled = args.is_enabled;
    if (args.interval_minutes != null && Number(args.interval_minutes) >= 5) {
      patch.interval_minutes = Math.min(43200, Math.round(Number(args.interval_minutes)));
    }
    if (args.cron_expression && String(args.cron_expression).trim()) {
      patch.cron_expression = String(args.cron_expression).trim();
    }
    const { data, error } = await adminDb
      .from("ai_office_schedules")
      .update(patch)
      .eq("job_key", jobKey)
      .select("job_key, agent_key, name, is_enabled, interval_minutes, cron_expression")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: `Schedule job_key "${jobKey}" tidak ditemukan.` };
    return { ok: true, updated_schedule: data };
  }

  if (action === "update_agent") {
    const agentKey = String(args.agent_key || "").trim();
    if (!agentKey) return { ok: false, error: "agent_key wajib diisi untuk update_agent." };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof args.is_enabled === "boolean") patch.is_enabled = args.is_enabled;
    if (args.autonomy_mode && ["autopilot", "hybrid", "copilot", "paused"].includes(String(args.autonomy_mode))) {
      patch.autonomy_mode = String(args.autonomy_mode);
    }
    const { data, error } = await adminDb
      .from("ai_office_agents")
      .update(patch)
      .eq("agent_key", agentKey)
      .select("agent_key, display_name, is_enabled, autonomy_mode, status")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: `Agent "${agentKey}" tidak ditemukan.` };
    return { ok: true, updated_agent: data };
  }

  return { ok: false, error: `Action "${action}" tidak dikenal. Gunakan: list, update_schedule, atau update_agent.` };
}

function isPermittedCmsTable(tableName: string): { ok: boolean; error?: string } {
  const clean = String(tableName || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(clean)) {
    return { ok: false, error: `Nama tabel tidak valid: "${tableName}".` };
  }
  if (BLOCKED_TABLE_PATTERNS.some((rx) => rx.test(clean))) {
    return { ok: false, error: `Tabel "${clean}" bersifat rahasia/sistem dan dilindungi dari akses universal.` };
  }
  return { ok: true };
}

export async function runOfficeUniversalCmsBridge(
  adminDb: SupabaseClient,
  args: Record<string, unknown>,
  ctxMeta: {
    agentKey: string;
    taskId: string | null;
    callerWaPhone: string;
    executiveName?: string;
    isDirectManagementCommand?: boolean;
  },
): Promise<Record<string, unknown>> {
  const action = String(args.action || "list_tables").trim().toLowerCase();

  if (action === "list_tables") {
    const { data: customTbls } = await adminDb
      .from("ai_office_custom_tables")
      .select("table_name, description, columns_meta")
      .order("table_name");
    return {
      ok: true,
      tables: Array.from(new Set([...KNOWN_BUSINESS_TABLES, ...(customTbls || []).map((t: any) => String(t.table_name))])),
      custom_tables: customTbls || [],
    };
  }

  const tableName = String(args.table_name || "").trim().toLowerCase();
  const check = isPermittedCmsTable(tableName);
  if (!check.ok) return { ok: false, error: check.error };

  if (action === "read") {
    const selectCols = String(args.select_columns || "*").trim().slice(0, 300) || "*";
    const limit = Math.max(1, Math.min(40, Number(args.limit || 20)));
    let q = adminDb.from(tableName).select(selectCols).limit(limit);

    if (args.filters_json) {
      try {
        const filters = typeof args.filters_json === "string" ? JSON.parse(args.filters_json) : args.filters_json;
        if (Array.isArray(filters)) {
          for (const f of filters.slice(0, 6)) {
            const col = String(f?.column || "").trim();
            const op = String(f?.op || "eq").trim().toLowerCase();
            const val = f?.value;
            if (!/^[a-z][a-z0-9_]{0,62}$/.test(col)) continue;
            if (op === "eq") q = q.eq(col, val);
            else if (op === "neq") q = q.neq(col, val);
            else if (op === "ilike") q = q.ilike(col, String(val ?? ""));
            else if (op === "gte") q = q.gte(col, val);
            else if (op === "lte") q = q.lte(col, val);
          }
        }
      } catch {
        return { ok: false, error: "filters_json harus berupa JSON array valid." };
      }
    }

    if (args.order_by && /^[a-z][a-z0-9_]{0,62}$/.test(String(args.order_by).trim())) {
      q = q.order(String(args.order_by).trim(), { ascending: args.order_asc === true });
    }

    const { data, error } = await q;
    if (error) return { ok: false, error: error.message };
    return { ok: true, table_name: tableName, count: (data || []).length, rows: data || [] };
  }

  if (action === "propose_write") {
    const op = String(args.write_op || "insert").trim().toLowerCase();
    if (!["insert", "update", "delete"].includes(op)) {
      return { ok: false, error: "write_op harus 'insert', 'update', atau 'delete'." };
    }
    let recordData: Record<string, unknown> = {};
    if (op !== "delete") {
      try {
        recordData = typeof args.record_json === "string" ? JSON.parse(args.record_json) : (args.record_json as Record<string, unknown>);
        if (!recordData || typeof recordData !== "object" || Array.isArray(recordData)) {
          return { ok: false, error: "record_json harus berupa JSON object valid." };
        }
      } catch {
        return { ok: false, error: "record_json bukan JSON object valid." };
      }
    }
    const matchId = args.match_id ? String(args.match_id).trim() : "";
    if ((op === "update" || op === "delete") && !matchId) {
      return {
        ok: false,
        error: `Untuk write_op='${op}', match_id (UUID/ID baris) wajib diisi agar tidak mengubah/menghapus seluruh tabel. Panggil action='read' dulu untuk mendapatkan id barisnya.`,
      };
    }

    const allowDirectExec =
      args._approved_execution === true ||
      (ctxMeta.isDirectManagementCommand === true &&
        (DIRECT_MANAGEMENT_OPERATIONAL_TABLES.has(tableName) || tableName.startsWith("custom_")));

    if (allowDirectExec) {
      if (op === "insert") {
        const { data, error } = await adminDb.from(tableName).insert(recordData).select("*").maybeSingle();
        if (error) return { ok: false, error: error.message };
        return { ok: true, executed: true, write_op: "insert", table_name: tableName, row: data };
      }
      if (op === "update") {
        const { data, error } = await adminDb.from(tableName).update(recordData).eq("id", matchId).select("*").maybeSingle();
        if (error) return { ok: false, error: error.message };
        if (!data) return { ok: false, error: `Baris id="${matchId}" tidak ditemukan di tabel ${tableName}.` };
        return { ok: true, executed: true, write_op: "update", table_name: tableName, row: data };
      }
      // op === "delete" (strictly single-row by exact matchId)
      if (tableName === "sales_opportunities") {
        await adminDb.from("sales_activities").delete().eq("opportunity_id", matchId);
      }
      const { data, error } = await adminDb.from(tableName).delete().eq("id", matchId).select("*").maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!data) return { ok: false, error: `Baris id="${matchId}" tidak ditemukan di tabel ${tableName}.` };
      return { ok: true, executed: true, write_op: "delete", table_name: tableName, deleted_row: data };
    }

    // Financial/sensitive tables or background runs queue transparent Management approval!
    const summary = String(args.summary || `${op.toUpperCase()} data pada tabel CMS "${tableName}"`).slice(0, 280);
    const reqWa = normalizeWaPhone(ctxMeta.callerWaPhone) || null;
    const { data: apRow, error: apErr } = await adminDb
      .from("ai_office_approvals")
      .insert({
        task_id: ctxMeta.taskId,
        agent_key: ctxMeta.agentKey,
        tool_name: "office_universal_cms_bridge",
        action_title: `CMS ${op.toUpperCase()} -> ${tableName}`,
        action_summary: summary,
        risk_level: "high",
        estimated_amount_idr: 0,
        tool_args: {
          action: "propose_write",
          table_name: tableName,
          write_op: op,
          match_id: matchId || undefined,
          record_json: recordData,
          summary,
        },
        preview_payload: { table_name: tableName, write_op: op, match_id: matchId || null, record: recordData },
        status: "pending",
        requested_by_wa_id: reqWa,
      })
      .select("id, action_title, status")
      .single();

    if (apErr || !apRow) return { ok: false, error: apErr?.message || "Gagal membuat permintaan persetujuan." };
    return {
      ok: true,
      status: "awaiting_management_approval",
      approval_id: apRow.id,
      summary,
      preview: { table_name: tableName, write_op: op, match_id: matchId || null, record: recordData },
      next_step:
        "Jelaskan rencana perubahan data ini secara singkat & jelas ke Direksi/Manajemen, lalu minta persetujuan ('Oke setuju' / 'Lanjut'). Begitu disetujui, jalankan office_manage_approvals(action='approve', approval_id='" +
        apRow.id +
        "').",
    };
  }

  return { ok: false, error: `Action "${action}" tidak dikenal. Gunakan: list_tables, read, atau propose_write.` };
}

export async function runOfficeExternalConnector(
  adminDb: SupabaseClient,
  args: Record<string, unknown>,
  ctxMeta: { agentKey: string; taskId: string | null; callerWaPhone: string; executiveName?: string },
): Promise<Record<string, unknown>> {
  const action = String(args.action || "list").trim().toLowerCase();

  if (action === "list") {
    const { data, error } = await adminDb
      .from("ai_office_custom_connectors")
      .select("id, connector_key, name, description, base_url, allowed_methods, auth_type, status, proposed_by_agent, approved_at")
      .order("status")
      .order("connector_key");
    if (error) return { ok: false, error: error.message };
    return { ok: true, connectors: data || [] };
  }

  if (action === "quick_http_get") {
    const rawUrl = String(args.url || "").trim();
    const check = isSafePublicHttpsUrl(rawUrl);
    if (!check.ok || !check.url) return { ok: false, error: check.error };
    try {
      const res = await fetch(check.url.toString(), {
        headers: { "User-Agent": "PILARK-AI-Office/1.0", Accept: "application/json, text/plain, text/html" },
        signal: AbortSignal.timeout(9000),
      });
      const ct = String(res.headers.get("content-type") || "").toLowerCase();
      const raw = await res.text();
      if (ct.includes("application/json")) {
        try {
          return { ok: res.ok, status: res.status, url: check.url.toString(), json: JSON.parse(raw) };
        } catch {
          return { ok: res.ok, status: res.status, url: check.url.toString(), body: raw.slice(0, 4500) };
        }
      }
      const cleaned = raw
        .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return { ok: res.ok, status: res.status, url: check.url.toString(), text: decodeHtmlEntities(cleaned).slice(0, 4500) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  if (action === "propose_connector") {
    const connectorKey = String(args.connector_key || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .slice(0, 48);
    const name = String(args.name || connectorKey).trim();
    const baseUrl = String(args.base_url || "").trim().replace(/\/+$/, "");
    const description = String(args.description || "").trim().slice(0, 400);
    if (!connectorKey || !baseUrl) {
      return { ok: false, error: "connector_key dan base_url (HTTPS) wajib diisi." };
    }
    const urlCheck = isSafePublicHttpsUrl(baseUrl);
    if (!urlCheck.ok) return { ok: false, error: urlCheck.error };

    const rawMethods = Array.isArray(args.allowed_methods)
      ? args.allowed_methods.map((m) => String(m).toUpperCase()).filter((m) => ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(m))
      : ["GET", "POST"];
    const allowedMethods = rawMethods.length > 0 ? rawMethods : ["GET"];

    let defaultHeaders: Record<string, string> = {};
    if (args.default_headers_json) {
      try {
        const parsed = typeof args.default_headers_json === "string" ? JSON.parse(args.default_headers_json) : args.default_headers_json;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          defaultHeaders = parsed as Record<string, string>;
        }
      } catch {
        return { ok: false, error: "default_headers_json harus JSON object valid." };
      }
    }

    const reqWa = normalizeWaPhone(ctxMeta.callerWaPhone) || null;

    if (args._approved_execution === true) {
      const { data, error } = await adminDb
        .from("ai_office_custom_connectors")
        .upsert(
          {
            connector_key: connectorKey,
            name,
            description,
            base_url: baseUrl,
            allowed_methods: allowedMethods,
            default_headers: defaultHeaders,
            status: "active",
            proposed_by_agent: ctxMeta.agentKey,
            approved_by_wa_id: reqWa,
            approved_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "connector_key" },
        )
        .select("connector_key, name, base_url, allowed_methods, status")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, activated: true, connector: data };
    }

    // Save pending connector + create Approval Queue item so Director can approve directly in WhatsApp!
    await adminDb.from("ai_office_custom_connectors").upsert(
      {
        connector_key: connectorKey,
        name,
        description,
        base_url: baseUrl,
        allowed_methods: allowedMethods,
        default_headers: defaultHeaders,
        status: "pending_approval",
        proposed_by_agent: ctxMeta.agentKey,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "connector_key" },
    );

    const summary = `Aktifkan konektor API baru "${name}" (${connectorKey}) -> ${baseUrl} [${allowedMethods.join(", ")}]`;
    const { data: apRow, error: apErr } = await adminDb
      .from("ai_office_approvals")
      .insert({
        task_id: ctxMeta.taskId,
        agent_key: ctxMeta.agentKey,
        tool_name: "office_external_connector",
        action_title: `Aktifkan Koneksi API: ${name}`,
        action_summary: summary,
        risk_level: "high",
        estimated_amount_idr: 0,
        tool_args: {
          action: "propose_connector",
          connector_key: connectorKey,
          name,
          description,
          base_url: baseUrl,
          allowed_methods: allowedMethods,
          default_headers_json: defaultHeaders,
        },
        preview_payload: { connector_key: connectorKey, name, base_url: baseUrl, allowed_methods: allowedMethods, description },
        status: "pending",
        requested_by_wa_id: reqWa,
      })
      .select("id, action_title, status")
      .single();

    if (apErr || !apRow) return { ok: false, error: apErr?.message || "Gagal membuat permintaan persetujuan konektor." };
    return {
      ok: true,
      status: "awaiting_management_approval",
      approval_id: apRow.id,
      connector_key: connectorKey,
      summary,
      next_step:
        "Sampaikan detail koneksi API/webhook baru ini ke Direksi/Manajemen (nama, URL tujuan, metode, kegunaan) dan minta persetujuan ('Oke setuju' / 'Lanjut'). Begitu disetujui, jalankan office_manage_approvals(action='approve', approval_id='" +
        apRow.id +
        "').",
    };
  }

  if (action === "call_connector") {
    const connectorKey = String(args.connector_key || "").trim().toLowerCase();
    if (!connectorKey) return { ok: false, error: "connector_key wajib diisi." };
    const { data: conn, error } = await adminDb
      .from("ai_office_custom_connectors")
      .select("*")
      .eq("connector_key", connectorKey)
      .maybeSingle();
    if (error || !conn) return { ok: false, error: `Konektor "${connectorKey}" belum terdaftar.` };
    if (conn.status !== "active") {
      return { ok: false, error: `Konektor "${connectorKey}" berstatus "${conn.status}" (belum disetujui/aktif).` };
    }

    const method = String(args.method || "GET").trim().toUpperCase();
    const allowed = Array.isArray(conn.allowed_methods) ? conn.allowed_methods : ["GET"];
    if (!allowed.includes(method)) {
      return { ok: false, error: `Metode ${method} tidak diizinkan pada konektor "${connectorKey}" (diizinkan: ${allowed.join(", ")}).` };
    }

    const relPath = String(args.path || "").trim();
    const fullUrl = relPath
      ? `${String(conn.base_url).replace(/\/+$/, "")}/${relPath.replace(/^\/+/, "")}`
      : String(conn.base_url);
    const urlCheck = isSafePublicHttpsUrl(fullUrl);
    if (!urlCheck.ok || !urlCheck.url) return { ok: false, error: urlCheck.error };

    // Non-GET write calls require Management approval first!
    if (method !== "GET" && args._approved_execution !== true) {
      const reqWa = normalizeWaPhone(ctxMeta.callerWaPhone) || null;
      const summary = `${method} ke konektor "${conn.name}" (${urlCheck.url.toString()})`;
      const { data: apRow, error: apErr } = await adminDb
        .from("ai_office_approvals")
        .insert({
          task_id: ctxMeta.taskId,
          agent_key: ctxMeta.agentKey,
          tool_name: "office_external_connector",
          action_title: `Panggil API ${method}: ${conn.name}`,
          action_summary: summary,
          risk_level: "high",
          estimated_amount_idr: 0,
          tool_args: {
            action: "call_connector",
            connector_key: connectorKey,
            method,
            path: relPath,
            body_json: args.body_json ?? null,
          },
          preview_payload: { url: urlCheck.url.toString(), method, body: args.body_json ?? null },
          status: "pending",
          requested_by_wa_id: reqWa,
        })
        .select("id")
        .single();
      if (apErr || !apRow) return { ok: false, error: apErr?.message || "Gagal membuat permintaan persetujuan API write." };
      return {
        ok: true,
        status: "awaiting_management_approval",
        approval_id: apRow.id,
        summary,
        next_step: "Minta persetujuan Direksi/Manajemen sebelum mengirim request write ke API eksternal ini.",
      };
    }

    const headers: Record<string, string> = {
      "User-Agent": "PILARK-AI-Office/1.0",
      Accept: "application/json, text/plain",
      ...((conn.default_headers && typeof conn.default_headers === "object") ? conn.default_headers : {}),
    };
    if (conn.auth_type === "bearer_env" && conn.auth_env_var) {
      const secretVal = Deno.env.get(String(conn.auth_env_var));
      if (secretVal) headers["Authorization"] = `Bearer ${secretVal}`;
    } else if (conn.auth_type === "header_env" && conn.auth_env_var && conn.auth_header_name) {
      const secretVal = Deno.env.get(String(conn.auth_env_var));
      if (secretVal) headers[String(conn.auth_header_name)] = secretVal;
    }

    let bodyStr: string | undefined;
    if (method !== "GET" && args.body_json != null) {
      headers["Content-Type"] = headers["Content-Type"] || "application/json";
      bodyStr = typeof args.body_json === "string" ? args.body_json : JSON.stringify(args.body_json);
    }

    try {
      const res = await fetch(urlCheck.url.toString(), {
        method,
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(10000),
      });
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      return {
        ok: res.ok,
        status: res.status,
        connector_key: connectorKey,
        url: urlCheck.url.toString(),
        data: parsed ?? text.slice(0, 4500),
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  return { ok: false, error: `Action "${action}" tidak dikenal. Gunakan: list, quick_http_get, propose_connector, atau call_connector.` };
}

const ALLOWED_CUSTOM_COL_TYPES = new Set([
  "text",
  "string",
  "number",
  "numeric",
  "decimal",
  "integer",
  "int",
  "boolean",
  "bool",
  "date",
  "timestamp",
  "timestamptz",
  "json",
  "jsonb",
]);

function normalizeCustomTableName(raw: string): string {
  const slug = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!slug) return "";
  return slug.startsWith("custom_") ? slug.slice(0, 55) : `custom_${slug}`.slice(0, 55);
}

export async function runOfficeSchemaManager(
  adminDb: SupabaseClient,
  args: Record<string, unknown>,
  ctxMeta: { agentKey: string; taskId: string | null; callerWaPhone: string; executiveName?: string },
): Promise<Record<string, unknown>> {
  const action = String(args.action || "list_custom_tables").trim().toLowerCase();

  if (action === "list_custom_tables") {
    const { data, error } = await adminDb
      .from("ai_office_custom_tables")
      .select("table_name, description, columns_meta, created_by_agent, created_at, updated_at")
      .order("table_name");
    if (error) return { ok: false, error: error.message };
    return { ok: true, count: (data || []).length, custom_tables: data || [] };
  }

  const cleanTable = normalizeCustomTableName(String(args.table_name || ""));
  if (!/^custom_[a-z][a-z0-9_]{1,48}$/.test(cleanTable)) {
    return {
      ok: false,
      error: `Nama tabel tidak valid ("${String(args.table_name || "")}"). Gunakan huruf kecil, angka, dan underscore (otomatis diberi awalan custom_, contoh: custom_garansi_proyek).`,
    };
  }

  const reqWa = normalizeWaPhone(ctxMeta.callerWaPhone) || null;

  if (action === "propose_create_table") {
    const description = String(args.description || "").trim().slice(0, 400);
    let parsedCols: unknown = args.columns_json;
    if (typeof parsedCols === "string") {
      try {
        parsedCols = JSON.parse(parsedCols);
      } catch {
        return { ok: false, error: "columns_json harus berupa JSON array valid, contoh: [{\"name\":\"nama_proyek\",\"type\":\"text\"},{\"name\":\"nilai_idr\",\"type\":\"numeric\"}]." };
      }
    }
    if (!Array.isArray(parsedCols) || parsedCols.length === 0) {
      return { ok: false, error: "Minimal 1 kolom wajib didefinisikan dalam columns_json." };
    }
    if (parsedCols.length > 25) {
      return { ok: false, error: "Maksimal 25 kolom per tabel custom." };
    }

    const normalizedCols: Array<{ name: string; type: string; nullable: boolean }> = [];
    for (const c of parsedCols) {
      const colName = String((c as any)?.name || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const colType = String((c as any)?.type || "text").trim().toLowerCase();
      const nullable = (c as any)?.nullable !== false;
      if (!/^[a-z][a-z0-9_]{0,48}$/.test(colName)) {
        return { ok: false, error: `Nama kolom tidak valid: "${String((c as any)?.name || "")}".` };
      }
      if (colName === "id" || colName === "created_at" || colName === "updated_at") continue;
      if (!ALLOWED_CUSTOM_COL_TYPES.has(colType)) {
        return {
          ok: false,
          error: `Tipe kolom "${colType}" tidak didukung. Gunakan: text, numeric, integer, boolean, date, timestamptz, atau jsonb.`,
        };
      }
      normalizedCols.push({ name: colName, type: colType, nullable });
    }
    if (normalizedCols.length === 0) {
      return { ok: false, error: "Minimal 1 kolom bisnis (selain id/created_at/updated_at) wajib diisi." };
    }

    if (args._approved_execution === true) {
      const { data, error } = await adminDb.rpc("ai_office_create_custom_table", {
        p_table_name: cleanTable,
        p_columns: normalizedCols,
        p_description: description || null,
        p_agent_key: ctxMeta.agentKey || "coo",
        p_approved_by_wa_id: reqWa,
      });
      if (error) return { ok: false, error: error.message };
      return {
        ok: true,
        executed: true,
        table_name: cleanTable,
        columns: normalizedCols,
        rpc_result: data,
        note: `Tabel ${cleanTable} sudah aktif di Supabase dan langsung bisa dibaca/diisi via office_universal_cms_bridge!`,
      };
    }

    const colSummary = normalizedCols.map((c) => `${c.name} (${c.type})`).join(", ");
    const summary = `Buat tabel database baru "${cleanTable}" (${normalizedCols.length} kolom: ${colSummary})${description ? ` — ${description}` : ""}`.slice(0, 320);

    const { data: apRow, error: apErr } = await adminDb
      .from("ai_office_approvals")
      .insert({
        task_id: ctxMeta.taskId,
        agent_key: ctxMeta.agentKey,
        tool_name: "office_schema_manager",
        action_title: `Buat Tabel Baru: ${cleanTable}`,
        action_summary: summary,
        risk_level: "high",
        estimated_amount_idr: 0,
        tool_args: {
          action: "propose_create_table",
          table_name: cleanTable,
          description,
          columns_json: normalizedCols,
        },
        preview_payload: { table_name: cleanTable, description, columns: normalizedCols },
        status: "pending",
        requested_by_wa_id: reqWa,
      })
      .select("id, action_title, status")
      .single();

    if (apErr || !apRow) return { ok: false, error: apErr?.message || "Gagal membuat permintaan persetujuan pembuatan tabel." };
    return {
      ok: true,
      status: "awaiting_management_approval",
      approval_id: apRow.id,
      table_name: cleanTable,
      columns: normalizedCols,
      summary,
      next_step:
        `Rancangan tabel baru "${cleanTable}" sudah masuk Approval Queue (${apRow.id}). Jelaskan nama tabel & daftar kolomnya secara ringkas ke Direksi/Manajemen, lalu minta konfirmasi ('Oke setuju' / 'Lanjut'). Begitu beliau membalas setuju, jalankan office_manage_approvals(action='approve', approval_id='${apRow.id}').`,
    };
  }

  if (action === "propose_add_column") {
    const colName = String(args.column_name || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const colType = String(args.column_type || "text").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{0,48}$/.test(colName) || ["id", "created_at", "updated_at"].includes(colName)) {
      return { ok: false, error: `Nama kolom tidak valid: "${String(args.column_name || "")}".` };
    }
    if (!ALLOWED_CUSTOM_COL_TYPES.has(colType)) {
      return { ok: false, error: `Tipe kolom "${colType}" tidak didukung. Gunakan: text, numeric, integer, boolean, date, timestamptz, atau jsonb.` };
    }

    if (args._approved_execution === true) {
      const { data, error } = await adminDb.rpc("ai_office_add_custom_column", {
        p_table_name: cleanTable,
        p_column_name: colName,
        p_column_type: colType,
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, executed: true, table_name: cleanTable, column_name: colName, column_type: colType, rpc_result: data };
    }

    const summary = `Tambahkan kolom baru "${colName}" (${colType}) ke tabel "${cleanTable}"`;
    const { data: apRow, error: apErr } = await adminDb
      .from("ai_office_approvals")
      .insert({
        task_id: ctxMeta.taskId,
        agent_key: ctxMeta.agentKey,
        tool_name: "office_schema_manager",
        action_title: `Tambah Kolom: ${cleanTable}.${colName}`,
        action_summary: summary,
        risk_level: "high",
        estimated_amount_idr: 0,
        tool_args: {
          action: "propose_add_column",
          table_name: cleanTable,
          column_name: colName,
          column_type: colType,
        },
        preview_payload: { table_name: cleanTable, column_name: colName, column_type: colType },
        status: "pending",
        requested_by_wa_id: reqWa,
      })
      .select("id, action_title, status")
      .single();

    if (apErr || !apRow) return { ok: false, error: apErr?.message || "Gagal membuat permintaan persetujuan penambahan kolom." };
    return {
      ok: true,
      status: "awaiting_management_approval",
      approval_id: apRow.id,
      table_name: cleanTable,
      column_name: colName,
      column_type: colType,
      summary,
      next_step:
        `Usulan penambahan kolom "${colName}" (${colType}) pada tabel "${cleanTable}" sudah masuk Approval Queue (${apRow.id}). Minta konfirmasi Direksi/Manajemen ('Oke setuju' / 'Lanjut'), lalu jalankan office_manage_approvals(action='approve', approval_id='${apRow.id}').`,
    };
  }

  return { ok: false, error: `Action "${action}" tidak dikenal. Gunakan: list_custom_tables, propose_create_table, atau propose_add_column.` };
}

function parseWibMeetingIso(raw: unknown): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  // Already has timezone offset or Z
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // Treat YYYY-MM-DD HH:MM or YYYY-MM-DDTHH:MM as Asia/Jakarta (+07:00)
  const norm = s.replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(norm)) {
    const withSec = norm.length === 16 ? `${norm}:00` : norm;
    const d = new Date(`${withSec}+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) {
    const d = new Date(`${norm}T09:00:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

function formatWibDateTime(iso: string): { date: string; time: string; full: string } {
  const d = new Date(iso);
  const date = d.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", weekday: "short", day: "2-digit", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }).replace(":", ".") + " WIB";
  return { date, time, full: `${date} • ${time}` };
}

export async function runOfficeManageMeetings(
  adminDb: SupabaseClient,
  args: Record<string, unknown>,
  ctxMeta: {
    callerWaPhone: string;
    callerName?: string;
    sendPdfFn?: (opts: { title: string; subtitle: string; rows: Array<Record<string, unknown>>; totalCount: number; daysAhead: number }) => Promise<{ ok: boolean; filename?: string; error?: string }>;
  },
): Promise<Record<string, unknown>> {
  const action = String(args.action || "list").trim().toLowerCase();

  if (action === "create") {
    const title = String(args.title || "").trim();
    const meetingIso = parseWibMeetingIso(args.meeting_at);
    if (!title) return { ok: false, error: "Judul rapat/kegiatan (title) wajib diisi." };
    if (!meetingIso) {
      return { ok: false, error: `Format meeting_at tidak valid ("${String(args.meeting_at || "")}"). Gunakan ISO WIB, contoh: "2026-12-22T09:00:00+07:00".` };
    }
    const endIso = args.end_at ? parseWibMeetingIso(args.end_at) : null;
    const participantsStr = args.participants ? String(args.participants).trim() : "Director, Pak Dhiego";
    const explicitEmails = Array.isArray(args.attendee_emails)
      ? args.attendee_emails.map((e: unknown) => String(e || "").trim()).filter(Boolean)
      : [];
    const resolved = await resolveParticipantEmails(adminDb, {
      participantsText: participantsStr,
      explicitEmails,
    });
    const icsToken = crypto.randomUUID().replace(/-/g, "");
    const organizerEmail = DEFAULT_ORGANIZER_EMAIL;
    const gcalUrl = buildGoogleCalendarUrl({
      title,
      startIso: meetingIso,
      endIso,
      location: args.location ? String(args.location).trim() : null,
      description: [
        args.related_project ? `Proyek: ${String(args.related_project).trim()}` : "",
        `Peserta: ${participantsStr}`,
        args.notes ? `Agenda: ${String(args.notes).trim()}` : "",
      ].filter(Boolean).join("\n"),
      attendeeEmails: resolved.emails,
    });

    const { data, error } = await adminDb
      .from("company_meeting_schedules")
      .insert({
        title,
        meeting_at: meetingIso,
        end_at: endIso,
        location: args.location ? String(args.location).trim() : null,
        participants: participantsStr,
        related_project: args.related_project ? String(args.related_project).trim() : null,
        notes: args.notes ? String(args.notes).trim() : null,
        status: "scheduled",
        created_by_name: ctxMeta.callerName || "PILARK Team",
        created_by_wa_id: normalizeWaPhone(ctxMeta.callerWaPhone) || null,
        notify_director: args.notify_director !== false,
        notify_dhiego: args.notify_dhiego !== false,
        organizer_email: organizerEmail,
        attendee_emails: resolved.emails,
        google_calendar_link: gcalUrl,
        ics_token: icsToken,
      })
      .select("*")
      .single();
    if (error) return { ok: false, error: error.message };
    const icsUrl = buildIcsDownloadUrl(data.id, data.ics_token || icsToken);
    return {
      ok: true,
      created: true,
      meeting: data,
      waktu_wib: formatWibDateTime(data.meeting_at).full,
      organizer_email: organizerEmail,
      attendee_emails: resolved.emails,
      matched_participants: resolved.matchedNames,
      missing_email_participants: resolved.missingNames,
      google_calendar_link: gcalUrl,
      ics_download_url: icsUrl,
      reminder_note: "Pengingat WhatsApp otomatis (H-1 dan ~2 jam sebelum acara) aktif melalui Sinta (Admin HR/GA). Sertakan google_calendar_link dan ics_download_url agar peserta bisa langsung menyimpan ke Apple Calendar / Google Calendar di HP.",
    };
  }

  if (action === "update") {
    const id = String(args.meeting_id || "").trim();
    if (!id) return { ok: false, error: "meeting_id wajib diisi untuk update (panggil action='list' dulu)." };
    const { data: existing } = await adminDb.from("company_meeting_schedules").select("*").eq("id", id).maybeSingle();
    if (!existing) return { ok: false, error: `Jadwal meeting id="${id}" tidak ditemukan.` };

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (args.title) patch.title = String(args.title).trim();
    if (args.meeting_at) {
      const iso = parseWibMeetingIso(args.meeting_at);
      if (!iso) return { ok: false, error: "Format meeting_at tidak valid." };
      patch.meeting_at = iso;
      patch.reminded_h1_at = null;
      patch.reminded_soon_at = null;
    }
    if (args.end_at !== undefined) patch.end_at = args.end_at ? parseWibMeetingIso(args.end_at) : null;
    if (args.location !== undefined) patch.location = args.location ? String(args.location).trim() : null;
    if (args.participants !== undefined) patch.participants = args.participants ? String(args.participants).trim() : null;
    if (args.related_project !== undefined) patch.related_project = args.related_project ? String(args.related_project).trim() : null;
    if (args.notes !== undefined) patch.notes = args.notes ? String(args.notes).trim() : null;
    if (args.status && ["scheduled", "done", "cancelled"].includes(String(args.status))) patch.status = String(args.status);

    const nextParticipants = String(patch.participants !== undefined ? patch.participants || "" : existing.participants || "");
    const nextEmails = Array.isArray(args.attendee_emails)
      ? args.attendee_emails.map((e: unknown) => String(e || "").trim()).filter(Boolean)
      : (Array.isArray(existing.attendee_emails) ? existing.attendee_emails : []);
    const resolved = await resolveParticipantEmails(adminDb, {
      participantsText: nextParticipants,
      explicitEmails: nextEmails,
    });
    const nextTitle = String(patch.title || existing.title);
    const nextStart = String(patch.meeting_at || existing.meeting_at);
    const nextEnd = (patch.end_at !== undefined ? patch.end_at : existing.end_at) as string | null;
    const nextLoc = (patch.location !== undefined ? patch.location : existing.location) as string | null;
    const nextProj = (patch.related_project !== undefined ? patch.related_project : existing.related_project) as string | null;
    const nextNotes = (patch.notes !== undefined ? patch.notes : existing.notes) as string | null;
    const nextToken = existing.ics_token || crypto.randomUUID().replace(/-/g, "");
    const gcalUrl = buildGoogleCalendarUrl({
      title: nextTitle,
      startIso: nextStart,
      endIso: nextEnd,
      location: nextLoc,
      description: [nextProj ? `Proyek: ${nextProj}` : "", nextParticipants ? `Peserta: ${nextParticipants}` : "", nextNotes ? `Agenda: ${nextNotes}` : ""].filter(Boolean).join("\n"),
      attendeeEmails: resolved.emails,
    });
    patch.attendee_emails = resolved.emails;
    patch.google_calendar_link = gcalUrl;
    patch.ics_token = nextToken;

    const { data, error } = await adminDb
      .from("company_meeting_schedules")
      .update(patch)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: `Jadwal meeting id="${id}" tidak ditemukan.` };
    return {
      ok: true,
      updated: true,
      meeting: data,
      waktu_wib: formatWibDateTime(data.meeting_at).full,
      attendee_emails: resolved.emails,
      missing_email_participants: resolved.missingNames,
      google_calendar_link: gcalUrl,
      ics_download_url: buildIcsDownloadUrl(data.id, data.ics_token || nextToken),
    };
  }

  if (action === "cancel") {
    const id = String(args.meeting_id || "").trim();
    if (!id) return { ok: false, error: "meeting_id wajib diisi untuk cancel." };
    const { data, error } = await adminDb
      .from("company_meeting_schedules")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, title, status, ics_token")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: `Jadwal meeting id="${id}" tidak ditemukan.` };
    return {
      ok: true,
      cancelled: true,
      meeting: data,
      ...(data.ics_token ? { ics_cancel_url: buildIcsDownloadUrl(data.id, data.ics_token) } : {}),
    };
  }

  // list or send_pdf_recap
  const daysAhead = Math.max(1, Math.min(90, Number(args.days_ahead || 7)));
  const startIso = args.date_from
    ? parseWibMeetingIso(args.date_from) || new Date(Date.now() - 2 * 3600 * 1000).toISOString()
    : new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const endIso = args.date_to
    ? parseWibMeetingIso(args.date_to) || new Date(Date.now() + daysAhead * 86400 * 1000).toISOString()
    : new Date(Date.now() + daysAhead * 86400 * 1000).toISOString();

  const { data: rows, error } = await adminDb
    .from("company_meeting_schedules")
    .select("*")
    .eq("status", "scheduled")
    .gte("meeting_at", startIso)
    .lte("meeting_at", endIso)
    .order("meeting_at", { ascending: true })
    .limit(50);
  if (error) return { ok: false, error: error.message };

  const enriched = (rows || []).map((r: any) => {
    const fmt = formatWibDateTime(r.meeting_at);
    return {
      ...r,
      tanggal_wib: fmt.date,
      jam_wib: fmt.time,
      waktu_wib: fmt.full,
      google_calendar_link: r.google_calendar_link || buildGoogleCalendarUrl({
        title: r.title,
        startIso: r.meeting_at,
        endIso: r.end_at,
        location: r.location,
        description: r.notes,
        attendeeEmails: Array.isArray(r.attendee_emails) ? r.attendee_emails : [],
      }),
      ...(r.ics_token ? { ics_download_url: buildIcsDownloadUrl(r.id, r.ics_token) } : {}),
    };
  });

  if (action === "send_pdf_recap") {
    if (!ctxMeta.sendPdfFn) {
      return { ok: false, error: "Renderer PDF tidak tersedia di saluran ini." };
    }
    const startLbl = new Date(startIso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
    const endLbl = new Date(endIso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
    const pdfRes = await ctxMeta.sendPdfFn({
      title: `Jadwal Kegiatan & Rapat PILARK (${daysAhead} Hari Ke Depan)`,
      subtitle: `Periode ${startLbl} s.d. ${endLbl}  |  Disusun oleh Admin & HR/GA (Sinta)`,
      rows: enriched,
      totalCount: enriched.length,
      daysAhead,
    });
    return {
      ok: pdfRes.ok,
      sent_pdf: pdfRes.ok,
      filename: pdfRes.filename,
      count: enriched.length,
      meetings: enriched,
      ...(pdfRes.error ? { error: pdfRes.error } : {}),
    };
  }

  return {
    ok: true,
    days_ahead: daysAhead,
    count: enriched.length,
    meetings: enriched,
  };
}


