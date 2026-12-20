// ============================================================================
// PILARK Virtual Office — Real-Time Reactive Webhook & Telegram Director Bot
// ============================================================================
// Supports two real-time 24/7 inbound channels:
//   1. Supabase Database Webhooks (table: chat_messages / whatsapp inbound)
//      Authenticated via x-ai-office-webhook-secret == AI_OFFICE_WEBHOOK_SECRET
//   2. Optional Telegram Director Bot Webhook
//      Commands: /status, /briefing, /approvals, /approve <id>, /reject <id>,
//      or any natural-language instruction routed straight to ARIA (COO Agent)!
//      Restricted strictly to TELEGRAM_DIRECTOR_CHAT_ID.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  createAdminClient,
  executeApprovedAction,
  notifyDirectorTelegram,
  runAgentTask,
} from "../_shared/ai-office-engine.ts";
import { PROACTIVE_JOB_PROMPTS } from "../_shared/ai-office-jobs.ts";
import { generateResearchVisualReportPng } from "../_shared/research-visual-report.ts";
import { extractSpreadsheetSummaryFromBytes } from "../_shared/spreadsheet-parser.ts";
import {
  ALL_AI_AGENT_KEYS,
  detectExplicitAgentMention,
  downloadMetaWhatsAppMedia,
  findExecutiveByPhone,
  getFinanceManagerConfig,
  isFinanceManagerPhone,
  normalizeWaPhone,
  sendPrivateExecutiveWhatsApp,
  sendPrivateFinanceWhatsApp,
  sendResearchTeamWhatsApp,
} from "../_shared/whatsapp.ts";

const ROUTER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
];

const AGENT_LABELS: Record<string, { name: string; role: string; scope: string }> = {
  coo: { name: "Aria", role: "Chief of Staff (Executive Suite)", scope: "rangkuman lintas divisi, koordinasi seluruh tim, strategi & briefing eksekutif" },
  finance: { name: "Clara", role: "Finance Controller (Divisi Finance & Accounting)", scope: "Odoo Accounting, kas & bank, AR/AP, neraca/laba rugi, Expense Center, jurnal, tagihan" },
  sales: { name: "Rama", role: "Sales Director (Divisi Sales & CRM)", scope: "prospek B2B, pipeline CRM, quotation, sales order, follow-up klien, target penjualan" },
  cs: { name: "Nadia", role: "Customer Care Specialist (Divisi Customer Communication)", scope: "Live Chat website, WhatsApp Center customer, pertanyaan calon pembeli, SLA layanan" },
  ops: { name: "Dara", role: "Supply Chain Lead (Divisi Purchase & Inventory)", scope: "stok gudang, inventory, harga pokok/HPP, RFQ, Purchase Order, vendor & pengadaan" },
  admin_ga: { name: "Sinta", role: "Corporate Admin (Divisi Administration & HR/GA)", scope: "surat resmi perusahaan, penomoran surat, Document Register, administrasi & HR/GA" },
  content_rd: { name: "Kai", role: "Brand & R&D Lead (Divisi Content & Research)", scope: "konten website, katalog produk FRP/GRP/GFRP, jadwal R&D 76 minggu (Gantt schedule)" },
  social_brand: { name: "Maya", role: "Social Media & Branding Manager", scope: "Instagram, Facebook, LinkedIn, konten visual, kampanye branding & jadwal posting medsos" },
};

function isPureGroupGreeting(message: string): boolean {
  const s = message.trim().toLowerCase().replace(/[!?.,]+$/g, "");
  return /^(pagi|siang|sore|malam|halo|hai|hello|hi|assalamu'?alaikum|met\s+(pagi|siang|sore|malam)|selamat\s+(pagi|siang|sore|malam))(\s+(semua|semuanya|tim|team|teman-?teman|rekan-?rekan|guys|all))?$/i.test(s);
}

function isDismissingAgent(message: string): boolean {
  const s = message.trim().toLowerCase();
  return /\b(ga|gak|nggak|tidak|bukan|stop|udah|sudah)\b.{0,24}\b(ngomong|bicara|tanya|nanya|panggil|maksud|sama\s+kamu|sm\s+kamu|ke\s+kamu|bahas\s+.*lagi)\b/i.test(s) ||
    /\b(saya hanya menyapa|cuma menyapa|hanya menyapa|cuma sapa|bukan kamu|diem dulu)\b/i.test(s);
}

function sanitizeOutboundExecutiveText(text: string): string {
  return String(text || "")
    .replace(/^\s*\((?:pesan sebelumnya dari|previous message from)[^)]*\)\s*:?\s*/gi, "")
    .replace(/^\s*\[(?:aria|clara|klara|rama|nadia|nadya|dara|sinta|shinta|kai|maya)\s*:?\]\s*/gi, "")
    .trim();
}

function tryInstantFastPathRoute(message: string, currentAgent: string, allowedAgents: string[]): string | null {
  if (!allowedAgents.includes(currentAgent)) return null;
  const s = message.trim().toLowerCase();
  if (!s) return currentAgent;

  // 0. Group greetings ("Pagi semua", "Halo tim") -> coordinator (Aria) so a specialist doesn't hijack with stale domain talk
  if (isPureGroupGreeting(s) && /\b(semua|semuanya|tim|team|teman|rekan|guys|all)\b/i.test(s)) {
    return allowedAgents.includes("coo") ? "coo" : currentAgent;
  }

  // 1. Short conversational follow-ups / confirmations / reactions (no explicit agent name!)
  // MUST ALWAYS stay locked to currentAgent (e.g. "Ga bisa?", "Masih ada tuh", "Oke lanjut", "Coba kirim")!
  if (
    /^(oke|ok|ya|iya|sip|siap|lanjut|setuju|gas|batal|tidak|gak|ga|nggak|engga|belum|blm|masih|sudah|udh|makasih|terima kasih|thanks|halo|hai|pagi|siang|sore|malam|coba|cek|detail|kirim|ulang|revisi|betul|bener|mana|kenapa|kok|gimana|bagaimana)\b/i.test(s) &&
    s.length <= 48
  ) {
    return currentAgent;
  }

  // Detect clear, unambiguous cross-division keywords (NEVER match Indonesian words like "ga" = "tidak"!)
  const hasFinanceKw = /\b(odoo|mandiri|kopra|reimburse|reimbursement|prf|payment request|invoice|bill|jurnal|saldo|mutasi|kas|bank|neraca|ledger|rekon|rekonsiliasi|transfer|bukti bayar|struk|expense|utang|piutang)\b/i.test(s);
  const hasRdKw = /\b(gantt|wbs|timetable|jadwal riset|riset|research|pengujian|katalog|resin|frp|grp|gfrp|filament|pultrusion)\b/i.test(s);
  const hasSalesKw = /\b(prospek|crm|pipeline|quotation|penawaran|sales order|klien|deal|penjualan)\b/i.test(s);
  const hasOpsKw = /\b(stok|gudang|inventory|purchase order|rfq|supplier|pengadaan|hpp)\b/i.test(s);
  const hasSocialKw = /\b(instagram|tiktok|linkedin|medsos|social media|konten|branding|caption|carousel)\b/i.test(s);
  const hasAdminKw = /\b(surat resmi|nomor surat|document register|general affairs|hr\/ga|hrd|administrasi)\b/i.test(s);
  const hasCsKw = /\b(live chat|whatsapp center|komplain customer|chat customer|calon pembeli)\b/i.test(s);
  const kwHits = [
    hasFinanceKw ? "finance" : null,
    hasRdKw ? "content_rd" : null,
    hasSalesKw ? "sales" : null,
    hasOpsKw ? "ops" : null,
    hasSocialKw ? "social_brand" : null,
    hasAdminKw ? "admin_ga" : null,
    hasCsKw ? "cs" : null,
  ].filter(Boolean) as string[];

  // 2. Short message with NO clear cross-division keyword -> instant 0ms keep currentAgent!
  if (kwHits.length === 0 && s.length <= 40) {
    return currentAgent;
  }
  // 3. Message clearly matches currentAgent's own keywords -> instant 0ms keep currentAgent!
  if (kwHits.includes(currentAgent)) {
    return currentAgent;
  }
  // 4. Single unambiguous domain keyword match -> instant 0ms route without LLM!
  if (kwHits.length === 1 && allowedAgents.includes(kwHits[0])) {
    return kwHits[0];
  }
  return null;
}

async function routeExecutiveAgentWithGemini(opts: {
  message: string;
  currentAgent: string;
  allowedAgents: string[];
  recentDialogue: Array<{ who: string; text: string }>;
  mediaSummary?: string | null;
}): Promise<string> {
  const apiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  if (!apiKey || opts.allowedAgents.length <= 1) return opts.currentAgent;

  // 0ms deterministic fast-path when topic/follow-up is unambiguous (saves 1-3s on ~85% of messages!)
  if (!opts.mediaSummary) {
    const fast = tryInstantFastPathRoute(opts.message, opts.currentAgent, opts.allowedAgents);
    if (fast) return fast;
  }

  const rosterDesc = opts.allowedAgents
    .map((k) => {
      const m = AGENT_LABELS[k];
      return m ? `- "${k}" (${m.name} — ${m.role}): ${m.scope}` : `- "${k}"`;
    })
    .join("\n");

  const prompt =
    `Kamu adalah router internal pintar untuk manajemen PILARK Composites.\n` +
    `Tentukan karyawan AI mana yang paling tepat menjawab pesan WhatsApp terbaru dari manajemen.\n\n` +
    `Daftar karyawan AI yang tersedia:\n${rosterDesc}\n\n` +
    `Agent yang sedang aktif saat ini: "${opts.currentAgent}" (${AGENT_LABELS[opts.currentAgent]?.name || opts.currentAgent}).\n` +
    `Riwayat chat terakhir:\n${JSON.stringify(opts.recentDialogue.slice(-6))}\n\n` +
    `Pesan terbaru manajemen: "${opts.message}"\n` +
    (opts.mediaSummary ? `Ringkasan gambar/dokumen yang dilampirkan: "${opts.mediaSummary}"\n` : "") +
    `\nATURAN ROUTING:\n` +
    `1. Jika pesan adalah lanjutan alami dari obrolan sebelumnya (mis. "detailnya?", "lanjut", "oke", "berapa totalnya?", "siapa PIC-nya?", "ini apa?", "coba buatkan", atau screenshot terkait topik yang sedang dibahas), PERTAHANKAN agent aktif "${opts.currentAgent}".\n` +
    `2. Jika pesan atau isi gambarnya jelas membahas topik/divisi lain (mis. tiba-tiba tanya stok -> "ops", tanya prospek/quotation -> "sales", tanya kas/Odoo/AR/AP -> "finance", tanya konten IG/LinkedIn -> "social_brand", tanya R&D/jadwal/Gantt/website -> "content_rd", tanya surat resmi -> "admin_ga", tanya chat customer -> "cs", tanya rangkuman seluruh kantor -> "coo"), pindahkan ke agent spesialis tersebut.\n` +
    `3. Balas HANYA JSON valid: {"agent_key":"..."} dengan nilai salah satu dari ${JSON.stringify(opts.allowedAgents)}.`;

  for (const model of ROUTER_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
              ...(/^gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}),
            },
          }),
          signal: AbortSignal.timeout(7000),
        },
      );
      if (!res.ok) continue;
      const j = await res.json();
      const txt = j?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!txt) continue;
      const parsed = JSON.parse(txt.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
      const picked = String(parsed?.agent_key || "").trim().toLowerCase();
      if (opts.allowedAgents.includes(picked)) return picked;
    } catch {
      // Try next model
    }
  }
  return opts.currentAgent;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ai-office-webhook-secret, x-telegram-bot-api-secret-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "POST required" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const adminDb = createAdminClient();

    // --- Channel A: Telegram Director Bot Webhook ---
    if (body?.message?.chat?.id && body?.message?.text) {
      const expectedTgSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
      if (expectedTgSecret && req.headers.get("x-telegram-bot-api-secret-token") !== expectedTgSecret) {
        return new Response("Forbidden", { status: 403 });
      }
      const allowedChatId = String(Deno.env.get("TELEGRAM_DIRECTOR_CHAT_ID") || "").trim();
      const incomingChatId = String(body.message.chat.id);
      if (!allowedChatId || incomingChatId !== allowedChatId) {
        return new Response(JSON.stringify({ ok: true, ignored: "unauthorized_chat" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const text = String(body.message.text).trim();
      if (text.startsWith("/status")) {
        const [{ data: agents }, { count: pendingApprovals }] = await Promise.all([
          adminDb.from("ai_office_agents").select("display_name, status, autonomy_mode"),
          adminDb.from("ai_office_approvals").select("*", { count: "exact", head: true }).eq("status", "pending"),
        ]);
        const lines = (agents || []).map((a: Record<string, unknown>) =>
          `• <b>${a.display_name}</b> — ${a.status} (${a.autonomy_mode})`
        );
        await notifyDirectorTelegram(
          `<b>🏢 PILARK Virtual Office Status</b>\nPending Approvals: <b>${pendingApprovals || 0}</b>\n\n${lines.join("\n")}`,
        );
        return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/approvals")) {
        const { data: pending } = await adminDb
          .from("ai_office_approvals")
          .select("id, agent_key, action_title, risk_level, estimated_amount_idr")
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(8);
        if (!pending?.length) {
          await notifyDirectorTelegram("✅ Tidak ada Approval yang menunggu saat ini.");
        } else {
          const list = pending.map((p: Record<string, unknown>) =>
            `• <b>${p.action_title}</b> (${String(p.agent_key).toUpperCase()} · ${String(p.risk_level).toUpperCase()})\n  <code>/approve ${p.id}</code>`
          );
          await notifyDirectorTelegram(`<b>🛡 Pending Approvals (${pending.length})</b>\n\n${list.join("\n\n")}`);
        }
        return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/approve ")) {
        const id = text.replace("/approve ", "").trim();
        const res = await executeApprovedAction(id, null, "Approved via Telegram Director Bot");
        await notifyDirectorTelegram(
          res.ok
            ? `✅ Approval <code>${id}</code> berhasil dieksekusi.`
            : `❌ Gagal mengeksekusi approval <code>${id}</code>: ${res.error || "Unknown error"}`,
        );
        return new Response(JSON.stringify(res), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/briefing")) {
        const res = await runAgentTask({
          agentKey: "coo",
          instruction: PROACTIVE_JOB_PROMPTS.coo_executive_briefing,
          taskTitle: "Telegram On-Demand Executive Briefing",
          triggerSource: "telegram",
          priority: "high",
        });
        await notifyDirectorTelegram(`<b>📊 PILARK Executive Briefing</b>\n\n${res.answer.slice(0, 3200)}`);
        return new Response(JSON.stringify({ ok: res.ok }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Default: route natural-language executive command straight to ARIA (COO)
      const res = await runAgentTask({
        agentKey: "coo",
        instruction: text,
        taskTitle: `Telegram Command: ${text.slice(0, 80)}`,
        triggerSource: "telegram",
        priority: "high",
      });
      await notifyDirectorTelegram(`<b>ARIA (COO AI)</b>\n\n${res.answer.slice(0, 3400)}`);
      return new Response(JSON.stringify({ ok: res.ok }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // --- Channel B: Supabase DB Webhook & Authenticated CMS PRF PDF Renderer ---
    const webhookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET");
    const authToken = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
    const secretKeys = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const isValidServiceBearer = Boolean(authToken && (authToken === serviceRoleKey || secretKeys.includes(authToken)));

    if (String(body?.channel || "") === "render_prf_pdf") {
      let authorized = isValidServiceBearer;
      if (!authorized && authToken) {
        const { data: uData } = await adminDb.auth.getUser(authToken).catch(() => ({ data: { user: null } }));
        if (uData?.user?.id) authorized = true;
      }
      if (!authorized) {
        return new Response(JSON.stringify({ error: "Unauthorized." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { generateOfficialPrfPdfAndPng } = await import("../_shared/prf-pdf-generator.ts");
      let prfObj: any = null;
      if (isValidServiceBearer && body?.sample_prf && typeof body.sample_prf === "object") {
        prfObj = body.sample_prf;
      } else {
        let q = adminDb.from("payment_request_forms").select("*");
        if (body?.prf_id) q = q.eq("id", String(body.prf_id));
        else if (body?.prf_no) q = q.ilike("prf_no", String(body.prf_no).trim());
        else {
          return new Response(JSON.stringify({ error: "prf_id or prf_no required." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const { data: row } = await q.limit(1).maybeSingle();
        prfObj = row;
      }
      if (!prfObj) {
        return new Response(JSON.stringify({ error: "PRF not found." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const rendered = await generateOfficialPrfPdfAndPng(adminDb, prfObj, {
        includeOdooAttachment: body?.include_odoo_attachment !== false,
      });
      const wantPng = String(body?.output || "pdf").toLowerCase() === "png";
      return new Response(wantPng ? rendered.previewPngBytes : rendered.pdfBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": wantPng ? "image/png" : "application/pdf",
          "Content-Disposition": `inline; filename="${wantPng ? rendered.pngFilename : rendered.pdfFilename}"`,
          "X-Report-Filename": wantPng ? rendered.pngFilename : rendered.pdfFilename,
          "X-Prf-No": rendered.prfNo,
          "X-Total-Idr": String(rendered.totalAmountIdr),
          "X-Merged-Attachments": String(rendered.mergedAttachmentPages),
        },
      });
    }

    if (webhookSecret && req.headers.get("x-ai-office-webhook-secret") !== webhookSecret && !isValidServiceBearer) {
      return new Response(JSON.stringify({ error: "Invalid webhook secret." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const channel = String(body?.channel || "");
    const table = String(body?.table || "");
    const record = (body?.record || {}) as Record<string, unknown>;

    if (channel === "render_research_visual_preview") {
      const rendered = await generateResearchVisualReportPng(adminDb, {
        reportType: String(body?.report_type || "progress_report") === "gantt_timetable"
          ? "gantt_timetable"
          : "progress_report",
        groupCode: body?.group_code ? String(body.group_code) : null,
        weekStart: body?.week_start ? Number(body.week_start) : null,
        weekEnd: body?.week_end ? Number(body.week_end) : null,
      });
      return new Response(rendered.pngBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "image/png",
          "X-Report-Filename": rendered.filename,
        },
      });
    }

    if (channel === "render_finance_report_preview") {
      const { generateExecutiveFinanceReport, VALID_FINANCE_REPORT_TYPES } = await import("../_shared/finance-visual-report.ts");
      const rawType = String(body?.report_type || "").trim() as any;
      if (!VALID_FINANCE_REPORT_TYPES.includes(rawType)) {
        return new Response(
          JSON.stringify({ ok: false, error: `Invalid report_type: ${rawType}`, valid_types: VALID_FINANCE_REPORT_TYPES }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      const reportType = rawType;
      const wantPdf = String(body?.output || "png").toLowerCase() === "pdf";
      const rendered = await generateExecutiveFinanceReport(adminDb, {
        reportType,
        employeeName: body?.employee_name ? String(body.employee_name) : null,
        partnerName: body?.partner_name ? String(body.partner_name) : null,
        journalCode: body?.journal_code ? String(body.journal_code) : null,
        accountQuery: body?.account_query ? String(body.account_query) : null,
        searchQuery: body?.search_query ? String(body.search_query) : null,
        stateFilter: body?.state_filter ? String(body.state_filter) : null,
        dateFrom: body?.date_from ? String(body.date_from) : null,
        dateTo: body?.date_to ? String(body.date_to) : null,
        includeMisc: body?.include_misc === false ? false : true,
        includeReceipts: body?.include_receipts === true,
        customModel: body?.custom_model ? String(body.custom_model) : null,
        customDomain: Array.isArray(body?.custom_domain) ? body.custom_domain : null,
        customTitle: body?.custom_title ? String(body.custom_title) : null,
        customSubtitle: body?.custom_subtitle ? String(body.custom_subtitle) : null,
        includeSignature: body?.include_signature === false ? false : true,
        generatePreviewPng: !wantPdf,
      });
      return new Response(wantPdf ? rendered.pdfBytes : rendered.previewPngBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": wantPdf ? "application/pdf" : "image/png",
          "X-Report-Filename": wantPdf ? rendered.pdfFilename : rendered.pngFilename,
          "X-Item-Count": String(rendered.itemCount),
          "X-Total-Idr": String(rendered.totalAmountIdr),
          "X-Ledger-Pages": String(rendered.ledgerPageCount),
          "X-Receipt-Pages": String(rendered.receiptPagesAdded),
          "X-Merged-Pdf-Pages": String(rendered.mergedPdfPagesAdded),
        },
      });
    }

    if (channel === "render_custom_pdf_preview") {
      const { generateFlexibleCustomPdf } = await import("../_shared/finance-visual-report.ts");
      const rendered = await generateFlexibleCustomPdf(adminDb, {
        title: String(body?.title || "Laporan Khusus PILARK Composites"),
        subtitle: body?.subtitle ? String(body.subtitle) : null,
        kicker: body?.kicker ? String(body.kicker) : null,
        divisionLabel: body?.division_label ? String(body.division_label) : "Finance & Accounting Control Division",
        columns: Array.isArray(body?.columns) ? body.columns : [{ label: "ITEM" }, { label: "NILAI", align: "right" }],
        rows: Array.isArray(body?.rows) ? body.rows : [],
        kpis: Array.isArray(body?.kpis) ? body.kpis : [],
        summaryFooter: body?.summary_footer || null,
        notes: Array.isArray(body?.notes) ? body.notes : [],
        includeSignature: body?.include_signature !== false,
        filenameSlug: body?.filename_slug ? String(body.filename_slug) : "preview-custom",
      });
      return new Response(rendered.pdfBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/pdf",
          "X-Report-Filename": rendered.pdfFilename,
          "X-Page-Count": String(rendered.pageCount),
        },
      });
    }

    if (channel === "qa_agent_eval" && isValidServiceBearer) {
      const res = await runAgentTask({
        agentKey: String(body?.agent_key || "sales"),
        instruction: String(body?.instruction || ""),
        taskTitle: "QA Live Tool Verification",
        triggerSource: "command",
        priority: "urgent",
        privateMode: true,
        executiveIsManagement: true,
        executiveName: "Director",
      });
      return new Response(JSON.stringify(res), {
        status: res.ok ? 200 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (channel === "render_universal_report_preview") {
      const { generateUniversalExecutiveReport } = await import("../_shared/executive-visual-reports.ts");
      const rendered = await generateUniversalExecutiveReport(adminDb, {
        reportType: (body?.report_type || "executive_briefing") as any,
        searchFilter: body?.search_filter ? String(body.search_filter) : null,
      });
      const wantPdf = String(body?.output || "png").toLowerCase() === "pdf";
      return new Response(wantPdf ? rendered.pdfBytes : rendered.previewPngBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": wantPdf ? "application/pdf" : "image/png",
          "X-Report-Filename": wantPdf ? rendered.pdfFilename : rendered.pngFilename,
          "X-Item-Count": String(rendered.itemCount),
          "X-Page-Count": String(rendered.pageCount),
        },
      });
    }

    if (channel === "test_odoo_attachments") {
      const { odooSearchAttachments, odooDownloadAttachmentBinary, odooAuditReimbursements, odooAccountingOverview, odooReadRecords } = await import("../_shared/odoo-client.ts");
      if (isValidServiceBearer && body?.read_model) {
        const res = await odooReadRecords({
          model: String(body.read_model),
          domain: Array.isArray(body.domain) ? body.domain : [],
          fields: Array.isArray(body.fields) ? body.fields : undefined,
          limit: Number(body.limit || 20),
          order: body.order ? String(body.order) : "id desc",
        });
        return new Response(JSON.stringify(res), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (body?.accounting_overview) {
        const overview = await odooAccountingOverview({
          date_from: body?.date_from ? String(body.date_from) : null,
          date_to: body?.date_to ? String(body.date_to) : null,
        });
        return new Response(JSON.stringify(overview), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (body?.audit_reimbursements) {
        const audit = await odooAuditReimbursements({
          employee_name: body?.employee_name ? String(body.employee_name) : null,
          date_from: body?.date_from ? String(body.date_from) : null,
          date_to: body?.date_to ? String(body.date_to) : null,
        });
        return new Response(JSON.stringify(audit), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (body?.download_id) {
        try {
          const dl = await odooDownloadAttachmentBinary(Number(body.download_id));
          let metaTest: Record<string, unknown> | null = null;
          if (dl.ok && dl.bytes && body?.test_meta_upload) {
            const { getWhatsAppConfig } = await import("../_shared/whatsapp.ts");
            const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
            const form = new FormData();
            form.append("messaging_product", "whatsapp");
            form.append("type", dl.mimetype || "application/pdf");
            form.append("file", new Blob([dl.bytes], { type: dl.mimetype || "application/pdf" }), dl.name || "doc.pdf");
            const up = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/media`, {
              method: "POST",
              headers: { Authorization: `Bearer ${apiToken}` },
              body: form,
            });
            metaTest = { status: up.status, body: await up.json().catch(() => ({})) };
          }
          const headerHex = dl.bytes
            ? Array.from(dl.bytes.slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join(" ")
            : null;
          const headerAscii = dl.bytes
            ? new TextDecoder().decode(dl.bytes.slice(0, 12)).replace(/[^\x20-\x7e]/g, ".")
            : null;
          return new Response(
            JSON.stringify({
              ok: dl.ok,
              id: dl.id,
              name: dl.name,
              mimetype: dl.mimetype,
              byte_length: dl.bytes?.length || 0,
              header_hex: headerHex,
              header_ascii: headerAscii,
              res_model: dl.res_model,
              res_name: dl.res_name,
              error: dl.error || null,
              meta_upload: metaTest,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        } catch (err) {
          return new Response(
            JSON.stringify({ ok: false, thrown: err instanceof Error ? err.message : String(err) }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
      const found = await odooSearchAttachments({
        search: body?.search ? String(body.search) : null,
        res_model: body?.res_model ? String(body.res_model) : null,
        res_id: body?.res_id ? Number(body.res_id) : null,
      });
      return new Response(JSON.stringify(found), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (channel === "test_kopra_zoho" && isValidServiceBearer) {
      if (body?.reconcile_live) {
        const { PILARK_TOOLS } = await import("../_shared/ai-office-tools.ts");
        const out = await PILARK_TOOLS.finance_sync_mandiri_zoho_mail.execute(
          { source_mode: "zoho_mail", send_pdf: false, save_to_cms: false },
          {
            adminDb,
            supabaseUrl: Deno.env.get("SUPABASE_URL") || "",
            serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
            anonKey: Deno.env.get("SUPABASE_ANON_KEY") || "",
            agentKey: "finance",
            privateMode: true,
            isManagementPrivilege: true,
            triggerSource: "command",
          },
        );
        return new Response(JSON.stringify(out), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { getZohoMailSession, searchZohoMailMessages, fetchZohoMessageContentAndAttachments } = await import("../_shared/zoho-mail-client.ts");
      const { parseKopraMandiriSpreadsheet } = await import("../_shared/spreadsheet-parser.ts");
      const sessRes = await getZohoMailSession(adminDb, String(body?.mailbox || "finance@pilarkomposit.com"));
      if (!sessRes.ok || !sessRes.session) {
        return new Response(JSON.stringify({ ok: false, error: sessRes.error }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const session = sessRes.session;
      const listRes = await searchZohoMailMessages(session, { limit: 10 });
      const inspected: Array<Record<string, unknown>> = [];
      for (const m of (listRes.messages || []).slice(0, 4)) {
        const detail = await fetchZohoMessageContentAndAttachments(session, m.folderId, m.messageId);
        const parsedResults = detail.attachments
          .filter((a) => /\.(xls|xlsx|csv|zip)$/i.test(a.attachmentName))
          .map((a) => {
            const p = parseKopraMandiriSpreadsheet(a.bytes, a.attachmentName);
            const rawTextHead = a.attachmentName.toLowerCase().endsWith(".csv")
              ? new TextDecoder().decode(a.bytes.slice(0, 4000)).split(/\r?\n/).filter((l) => l.trim()).slice(0, 6)
              : [];
            return {
              attachment_name: a.attachmentName,
              size: a.attachmentSize,
              ok: p.ok,
              reportKind: p.reportKind,
              reportDate: p.reportDate,
              accountNo: p.accountNo,
              openingBalance: p.openingBalance,
              closingBalance: p.closingBalance,
              txCount: p.transactions.length,
              totalDebit: p.totalDebit,
              totalCredit: p.totalCredit,
              sampleTx: p.transactions.slice(0, 3),
              rawTextHead,
              error: p.error || null,
            };
          });
        inspected.push({
          subject: m.subject,
          from: m.fromAddress || m.sender,
          receivedWib: m.receivedWib,
          hasAttachment: m.hasAttachment,
          attInfoStatus: detail.attInfoStatus,
          allAttachmentNames: detail.allAttachmentNames,
          parsedResults,
        });
      }
      return new Response(JSON.stringify({ ok: true, mailbox: session.mailboxEmail, messages: inspected }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const resolveRecordMedia = async (): Promise<{
      mediaAttachment: { base64: string; mimeType: string; filename?: string | null } | null;
      spreadsheetText: string | null;
      spreadsheetBrief: string | null;
    }> => {
      const fn = record.filename ? String(record.filename) : null;
      const lowerFn = String(fn || "").toLowerCase();
      const lowerHintMime = String(record.mime_type || "").toLowerCase();
      const isSpreadsheet =
        /\.(xlsx|xls|csv)$/i.test(lowerFn) ||
        lowerHintMime.includes("spreadsheet") ||
        lowerHintMime.includes("excel") ||
        lowerHintMime.includes("csv");

      if (record.media_base64 && record.mime_type && !isSpreadsheet) {
        return {
          mediaAttachment: {
            base64: String(record.media_base64),
            mimeType: String(record.mime_type),
            filename: fn,
          },
          spreadsheetText: null,
          spreadsheetBrief: null,
        };
      }
      if (record.media_id) {
        try {
          const dl = await downloadMetaWhatsAppMedia(String(record.media_id));
          const dlMime = String(dl.mimeType || lowerHintMime).toLowerCase();
          const dlIsSheet =
            isSpreadsheet ||
            dlMime.includes("spreadsheet") ||
            dlMime.includes("excel") ||
            dlMime.includes("csv");
          if (dlIsSheet && dl.bytes.length <= 22_000_000) {
            const parsed = extractSpreadsheetSummaryFromBytes(dl.bytes, fn || "lampiran.xlsx", dlMime);
            const brief = parsed.summaryText.split("\nDETAIL BARIS PER SHEET:")[0].slice(0, 1500);
            return {
              mediaAttachment: null,
              spreadsheetText: parsed.summaryText,
              spreadsheetBrief: brief,
            };
          }
          if (dl.base64 && dl.base64.length <= 6_500_000) {
            return {
              mediaAttachment: {
                base64: dl.base64,
                mimeType: dl.mimeType,
                filename: fn,
              },
              spreadsheetText: null,
              spreadsheetBrief: null,
            };
          }
        } catch (err) {
          console.warn("Could not download WA media attachment for private AI agent:", err);
        }
      }
      return { mediaAttachment: null, spreadsheetText: null, spreadsheetBrief: null };
    };

    if (channel === "finance_private_wa" && (record.message_text || record.media_id)) {
      const finMgrPhone = getFinanceManagerConfig().phone;
      const [{ data: recentPriv }, { data: pendingConfs }, { data: pendingOfficeAps }, resolvedMedia] = await Promise.all([
        adminDb
          .from("finance_whatsapp_private_messages")
          .select("direction, message_text, created_at")
          .eq("wa_id", finMgrPhone)
          .in("message_kind", ["intro", "daily_report", "reminder", "reply"])
          .order("created_at", { ascending: false })
          .limit(12),
        adminDb
          .from("finance_odoo_private_confirmations")
          .select("confirmation_code, model, action_type, record_ids, summary_text, created_at")
          .eq("status", "pending")
          .eq("requested_by_wa_id", finMgrPhone)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(5),
        adminDb
          .from("ai_office_approvals")
          .select("id, agent_key, tool_name, action_title, action_summary, created_at")
          .eq("status", "pending")
          .eq("requested_by_wa_id", finMgrPhone)
          .order("created_at", { ascending: false })
          .limit(5),
        resolveRecordMedia(),
      ]);
      const { mediaAttachment, spreadsheetText, spreadsheetBrief } = resolvedMedia;
      if (spreadsheetBrief && record.id) {
        await adminDb
          .from("finance_whatsapp_private_messages")
          .update({ message_text: `${String(record.message_text || "[Lampiran Excel]")}\n${spreadsheetBrief}`.slice(0, 2000) })
          .eq("id", String(record.id));
      }

      const history = (recentPriv || [])
        .reverse()
        .slice(0, -1)
        .filter((m: Record<string, unknown>) => Boolean(m.message_text))
        .map((m: Record<string, unknown>) => ({
          role: (m.direction === "inbound" ? "user" : "model") as "user" | "model",
          text: String(m.message_text),
        }));

      const managerName = (Deno.env.get("FINANCE_MANAGER_NAME") || "Finance Manager").trim();
      const isFirstChat = history.length === 0;
      const pendingOdooPart = pendingConfs && pendingConfs.length > 0
        ? `\nPermintaan aksi sensitif Odoo yang sedang menunggu konfirmasi ${managerName}: ${JSON.stringify(pendingConfs)}. Jika ${managerName} baru saja membalas menyetujui (mis. "oke", "ya", "setuju", "lanjut", "jalanin"), langsung eksekusi pakai confirmation_code yang sesuai tanpa meminta ${managerName} mengetik ulang kodenya. Jika membatalkan, pakai cancel_confirmation_code.`
        : "";
      const pendingOfficePart = pendingOfficeAps && pendingOfficeAps.length > 0
        ? `\nPermintaan persetujuan koneksi/aksi AI Office yang sedang menunggu jawaban ${managerName}: ${JSON.stringify(pendingOfficeAps)}. Jika ${managerName} membalas menyetujui ("oke", "ya", "setuju", "lanjut", "aktifkan"), langsung eksekusi via office_manage_approvals(action="approve", approval_id="<id>").`
        : "";
      const pendingNote = `${pendingOdooPart}${pendingOfficePart}`;
      const mediaNote = spreadsheetText
        ? `\n\n${spreadsheetText}\n(WAJIB baca angka per sheet & total Excel di atas secara teliti, lalu bandingkan dengan hasil tool odoo_audit_reimbursements sebelum menjawab!)`
        : mediaAttachment
        ? `\n${managerName} melampirkan gambar/dokumen secara langsung pada pesan ini${mediaAttachment.filename ? ` (${mediaAttachment.filename})` : ""}. Amati seluruh teks, angka, tabel, tanggal, dan detail visual pada lampiran secara cermat sebelum menjawab.`
        : "";

      const res = await runAgentTask({
        agentKey: "finance",
        triggerSource: "finance_private_wa",
        priority: "urgent",
        privateMode: true,
        executiveWaPhone: getFinanceManagerConfig().phone || undefined,
        executiveName: managerName,
        threadHistory: history,
        mediaAttachment,
        taskTitle: "Private Finance Manager WhatsApp Reply",
        instruction:
          `${managerName} (Finance Manager PILARK Composites) baru saja mengirim chat WhatsApp pribadi kepada Anda (Clara): "${String(record.message_text || "[Lampiran gambar/dokumen]")}".${mediaNote}\n` +
          `GAYA BICARA (WAJIB): Ngobrol dan balas persis seperti staf senior Finance manusia asli yang hangat, sopan, luwes, cekatan, dan akrab secara profesional dengan atasan/rekan kerjanya (panggil "${managerName}" atau "Ibu" secara natural). DILARANG keras terdengar seperti bot, sistem otomatis, atau template kaku; jangan pakai Markdown (**, *, _, #, backtick).\n` +
          (isFirstChat
            ? `Karena ini chat pertama dengan ${managerName}, buka dengan perkenalan singkat yang ramah dan natural (sampaikan nama Clara, peran sebagai Finance Controller di Divisi Finance & Accounting PILARK Composites yang siap bantu pantau Odoo, kas/bank, AR/AP, expense, serta bantu update/draft di Odoo kapan saja).\n`
            : "") +
          `PENTING — KONTROL PENUH SELURUH ODOO 20 ACCOUNTING & ERP (ZERO BLIND SPOTS):\n` +
          `• Anda adalah Finance Controller yang MENGUASAI 100% ISI ODOO PILARK: seluruh Jurnal (MISC, BILL, INV, Bank, Cash), General Ledger / Buku Besar (account.move.line), Trial Balance / Neraca Saldo, Vendor Bills (AP), Customer Invoices (AR), Payments, Reimbursements (hr.expense & MISC), Purchase Order, Sales Order, dan seluruh lampiran dokumen (ir.attachment).\n` +
          `• Untuk pertanyaan gambaran umum Odoo, saldo kas/bank/CoA, daftar semua jurnal, atau posisi AR/AP/GL → WAJIB panggil odoo_accounting_overview terlebih dulu!\n` +
          `• Untuk SETIAP pertanyaan jumlah/total/status reimbursement atau perbandingan Excel vs Odoo → WAJIB panggil odoo_audit_reimbursements terlebih dulu (100% akurat lintas hr.expense DAN jurnal MISC tanpa double-count). DILARANG menjumlahkan manual dari baris odoo_read_records yang terpotong (is_truncated=true)!\n` +
          `• LAPORAN PDF EKSEKUTIF LINTAS SELURUH ODOO: Jika ${managerName} meminta daftar/rekap/PDF/laporan/lampiran dari bagian MANA PUN di Odoo, LANGSUNG eksekusi finance_send_executive_report_wa (format="pdf", include_receipts=true bila diminta lampiran bukti! JANGAN kirim ringkasan gambar halaman 1 kecuali diminta khusus gambar/PNG) dengan report_type yang PERSIS sesuai:\n` +
          `  - bank_mutations (WAJIB untuk rekap TOTAL SALDO / SISA SALDO REKENING + mutasi masuk/keluar + lampiran bukti pengeluaran! Isi account_query="Mandiri", include_receipts=true bila diminta lampiran, JANGAN isi search_query/date_from kecuali diminta filter khusus!) | bank_outflows (HANYA bila diminta khusus daftar pengeluaran saja tanpa dana masuk)\n` +
          `  - draft_reimbursements | misc_reimbursements (khusus MISC non-expense + bukti transfer) | all_reimbursements (gabungan hr.expense + MISC)\n` +
          `  - draft_bills | all_bills (semua Vendor Bills & Receipts AP) | customer_invoices (semua Customer Invoices AR)\n` +
          `  - journal_entries (semua jurnal MISC/Bank/Cash/dll, isi journal_code mis. "MISC") | general_ledger (Buku Besar account.move.line, isi account_query / journal_code) | trial_balance (Neraca Saldo per CoA) | payments (semua pembayaran kas/bank) | custom_odoo_query (tabel Odoo apa pun mis. purchase.order / sale.order).\n` +
          `  - DILARANG mengirim draft_reimbursements saat ditanya pengeluaran bank/rekening, dan JANGAN pernah passing "finance_snapshot" ke finance_send_executive_report_wa!\n` +
          `• REKONSILIASI BANK MANDIRI (KOPRA BY MANDIRI VIA ZOHO MAIL / FILE EXCEL WA): Anda BISA langsung membaca laporan Bank Mandiri Kopra (.xls/.xlsx/.csv) dari Zoho Mail khusus Finance (finance@pilarkomposit.com) ATAU dari file Kopra yang dikirim langsung di chat WhatsApp menggunakan tool finance_sync_mandiri_zoho_mail! Tool ini otomatis menelaah saldo real Kopra vs saldo buku Bank Mandiri di Odoo 20, mencocokkan mutasi baris per baris (jika format Account Statement), menyinkronkan mutasi ke CMS bank_transactions, dan LANGSUNG mencetak + mengirim Laporan Rekonsiliasi Eksekutif PDF standar PILARK (set send_pdf=true)! Jika menerima file Kopra langsung di WhatsApp, panggil finance_sync_mandiri_zoho_mail(source_mode="manual_data", send_pdf=true, ...) dengan angka saldo/mutasi hasil ekstraksi file agar laporan PDF rekonsiliasi standar PILARK langsung terkirim.\n` +
          `• PAYMENT REQUEST FORM (PRF) RESMI PILARK: Anda BISA langsung membantu membuat, mengedit Draft, mencari, dan mencetak PDF resmi Payment Request Form (PRF) di CMS (prf_list_and_search, prf_create_or_update_draft, prf_send_official_pdf_wa, prf_update_status)! Penomoran PRF otomatis mengikuti urutan resmi Document Register bersama PO & Quotation (format PRF.XXX.DDMM.YY), mendukung pembayaran berbasis PO (DP/Pelunasan) maupun Non-PO (tagihan/jasa/operasional), dan langsung muncul di CMS Expense Center & Document Register. Begitu Draft PRF dibuat, LANGSUNG kirim PDF resminya via prf_send_official_pdf_wa(format="pdf"). Untuk mengubah status ke Approved/Paid, tunggu persetujuan eksplisit dari ${managerName} atau Direksi.\n` +
          `• INPUT TRANSAKSI MODUL BANK / REKONSILIASI BANK (WAJIB PATUH — JANGAN MASUK ENTRI JURNAL BIASA!): Kapan pun ${managerName} meminta input transaksi di "Modul Bank" / "Aplikasi Akuntansi → Modul Bank → Baru → Tambah & Tutup → Pilih Akun" (atau jurnal rekonsiliasi bank), WAJIB gunakan tool odoo_create_bank_transaction (langsung membuat account.bank.statement.line di Modul Bank BNK1 dengan tanda minus '-' untuk uang keluar & otomatis memetakan akun lawan mis. 66110180 / 66110170)! DILARANG KERAS memakai odoo_manage_draft(model="account.move") untuk transaksi Modul Bank karena akan masuk ke Entri Jurnal biasa!\n` +
          `• DOKUMEN & LAMPIRAN SPESIFIK ODOO (DOWNLOAD & UPLOAD LANGSUNG): Jika ${managerName} meminta 1 dokumen/scan/PDF/faktur/PO/bukti bayar tertentu di Odoo, WAJIB panggil odoo_list_attachments lalu kirim file ASLINYA via odoo_send_attachment_wa. SEBALIKNYA, jika ${managerName} mengirim PDF/foto invoice/kwitansi/bukti transfer di WhatsApp (baik di pesan ini maupun beberapa pesan sebelumnya) dan meminta mengunggah/melampirkannya ke Draft Invoice, Vendor Bill, Jurnal (account.move), Bank Payment (account.payment), atau Expense di Odoo → LANGSUNG panggil odoo_upload_attachment(res_model, res_id, filename) agar file langsung terunggah ke ir.attachment Odoo!\n` +
          `• DILARANG MENUNDA ("Sebentar ya Bu saya cek dulu") atau mengaku sudah mengirim/mengunggah file jika tool belum benar-benar sukses (ok=true)!\n` +
          `Akses Odoo 3 Tingkat aktif: (1) odoo_accounting_overview / odoo_audit_reimbursements / finance_sync_mandiri_zoho_mail / odoo_create_bank_transaction / odoo_read_records / odoo_list_attachments / odoo_upload_attachment / finance_send_executive_report_wa / pilark_send_executive_report_wa / prf_list_and_search / prf_send_official_pdf_wa / finance_get_odoo_director_snapshot / finance_get_expense_inputs, (2) odoo_manage_draft & prf_create_or_update_draft untuk buat/edit Draft, (3) odoo_execute_sensitive_action & prf_update_status untuk aksi sensitif (Post/Approve/Pay/Cancel/Delete) wajib persetujuan eksplisit.${pendingNote}\n` +
          `Untuk balasan teks biasa, tulis jawaban langsung sebagai teks akhirmu (sistem otomatis mengirimkannya ke WhatsApp tanpa perlu memanggil tool pengiriman teks). Panggil tool pengiriman file/PDF (finance_send_executive_report_wa, prf_send_official_pdf_wa, pilark_send_custom_pdf_wa, atau odoo_send_attachment_wa) HANYA jika diminta mengirim dokumen/laporan.`,
      });

      const calledFinSend = (res.toolTrace || []).some(
        (t) =>
          (t.tool === "finance_send_private_wa" ||
            t.tool === "finance_send_executive_report_wa" ||
            t.tool === "prf_send_official_pdf_wa" ||
            t.tool === "pilark_send_executive_report_wa" ||
            t.tool === "pilark_send_custom_pdf_wa" ||
            t.tool === "odoo_send_attachment_wa") &&
          t.status === "executed",
      );
      if (!calledFinSend && res.answer && res.answer.trim()) {
        await sendPrivateFinanceWhatsApp(adminDb, {
          messageKind: "reply",
          message: res.answer.trim(),
        });
      }

      return new Response(JSON.stringify({ ok: res.ok, private: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (channel === "executive_private_wa" && (record.message_text || record.media_id) && record.wa_id) {
      const waId = normalizeWaPhone(record.wa_id);
      const msgText = String(record.message_text || "[Lampiran gambar/dokumen]").trim();
      const mediaSummary = record.media_summary ? String(record.media_summary).trim() : null;
      let execMember =
        findExecutiveByPhone(waId) ||
        (isFinanceManagerPhone(waId)
          ? {
              phone: waId,
              name: getFinanceManagerConfig().name,
              short_name: getFinanceManagerConfig().name,
              role: "Finance Manager",
              role_type: "employee" as const,
              default_agent: "finance",
              allowed_agents: [...ALL_AI_AGENT_KEYS],
              odoo_employee_id: null,
              odoo_partner_id: null,
            }
          : null);

      if (!execMember) {
        const { data: empRow } = await adminDb
          .from("employee_whatsapp_directory")
          .select("employee_name, department, role_type, odoo_employee_id, odoo_partner_id")
          .eq("wa_phone", waId)
          .eq("is_active", true)
          .maybeSingle();

        if (empRow?.employee_name) {
          const fullName = String(empRow.employee_name).trim();
          const firstName = fullName.split(/\s+/)[0] || fullName;
          execMember = {
            phone: waId,
            name: fullName,
            short_name: /^(pak|bu|ibu|mas|mba)\b/i.test(fullName) ? fullName : `Pak/Bu ${firstName}`,
            role: String(empRow.department || "Operational PILARK").trim(),
            role_type: "employee" as const,
            default_agent: "coo",
            allowed_agents: [...ALL_AI_AGENT_KEYS],
            odoo_employee_id: empRow.odoo_employee_id ?? null,
            odoo_partner_id: empRow.odoo_partner_id ?? null,
          };
        }
      }

      if (!execMember) {
        return new Response(JSON.stringify({ ok: false, error: "Unauthorized executive phone" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const isManagementPrivilege = Boolean(execMember.role_type === "director" || isFinanceManagerPhone(waId));

      const [{ data: sessRow }, { data: recentExec }, resolvedMedia] = await Promise.all([
        adminDb
          .from("executive_whatsapp_sessions")
          .select("active_agent_key")
          .eq("wa_id", waId)
          .maybeSingle(),
        adminDb
          .from("executive_whatsapp_private_messages")
          .select("id, direction, agent_key, message_text, created_at")
          .eq("wa_id", waId)
          .order("created_at", { ascending: false })
          .limit(12),
        resolveRecordMedia(),
      ]);
      const { mediaAttachment, spreadsheetText, spreadsheetBrief } = resolvedMedia;

      const previousAgent =
        sessRow?.active_agent_key && execMember.allowed_agents.includes(String(sessRow.active_agent_key))
          ? String(sessRow.active_agent_key)
          : execMember.default_agent;

      const ACTIVE_WINDOW_MS = 90 * 60 * 1000;
      const nowMs = Date.now();
      const priorRows = (recentExec || [])
        .reverse()
        .filter((m: Record<string, unknown>) => {
          if (String(m.id || "") === String(record.id || "") || !m.message_text) return false;
          const ts = Date.parse(String(m.created_at || ""));
          return Number.isFinite(ts) && nowMs - ts <= ACTIVE_WINDOW_MS;
        });

      const isPureGreeting = isPureGroupGreeting(msgText);
      const isDismissal = isDismissingAgent(msgText);
      const explicitMention = detectExplicitAgentMention(msgText);
      let targetAgent = previousAgent;
      if (isDismissal && !/\b(mau|panggil|tanya|nanya|sapa|hubungi|minta)\s+(aria|clara|klara|rama|nadia|nadya|dara|sinta|shinta|kai|maya)\b/i.test(msgText)) {
        // User is dismissing the active/mentioned agent (e.g. "Sudah rama, saya ga lagi ngomong sm kamu")
        targetAgent = execMember.allowed_agents.includes("coo") ? "coo" : previousAgent;
      } else if (explicitMention && execMember.allowed_agents.includes(explicitMention)) {
        targetAgent = explicitMention;
      } else if (isPureGreeting) {
        targetAgent =
          /\b(semua|semuanya|tim|team|teman|rekan|guys|all)\b/i.test(msgText) && execMember.allowed_agents.includes("coo")
            ? "coo"
            : priorRows.length === 0
            ? execMember.allowed_agents.includes("coo")
              ? "coo"
              : previousAgent
            : previousAgent;
      } else {
        targetAgent = await routeExecutiveAgentWithGemini({
          message: msgText,
          currentAgent: previousAgent,
          allowedAgents: execMember.allowed_agents,
          mediaSummary: spreadsheetBrief ? spreadsheetBrief.slice(0, 300) : mediaSummary,
          recentDialogue: priorRows.slice(-6).map((m: Record<string, unknown>) => ({
            who:
              m.direction === "inbound"
                ? execMember.short_name
                : AGENT_LABELS[String(m.agent_key || "")]?.name || "AI Staff",
            text: String(m.message_text || "").slice(0, 240),
          })),
        });
      }

      const switchedAgent = priorRows.length === 0 || targetAgent !== previousAgent;
      await Promise.all([
        adminDb.from("executive_whatsapp_sessions").upsert({
          wa_id: waId,
          active_agent_key: targetAgent,
          ...(switchedAgent ? { last_switched_at: new Date().toISOString() } : {}),
          updated_at: new Date().toISOString(),
        }),
        record.id
          ? adminDb
              .from("executive_whatsapp_private_messages")
              .update({
                agent_key: targetAgent,
                ...(spreadsheetBrief
                  ? { message_text: `${msgText}\n${spreadsheetBrief}`.slice(0, 2000) }
                  : {}),
              })
              .eq("id", String(record.id))
          : Promise.resolve(),
      ]);

      // Strictly isolate history to THIS targetAgent inside the active 90-minute window!
      // NEVER inject "(Pesan sebelumnya dari Rama): ..." into model turns (prevents parroting/leakage!).
      const history = priorRows
        .filter((m: Record<string, unknown>) => {
          const msgAgentKey = String(m.agent_key || "");
          return msgAgentKey === targetAgent;
        })
        .slice(-6)
        .map((m: Record<string, unknown>) => ({
          role: (m.direction === "inbound" ? "user" : "model") as "user" | "model",
          text: sanitizeOutboundExecutiveText(String(m.message_text || "")),
        }))
        .filter((h) => Boolean(h.text));

      const agentInfo = AGENT_LABELS[targetAgent] || { name: targetAgent.toUpperCase(), role: "PILARK AI Staff", scope: "" };
      const isSimpleSapa =
        isPureGreeting ||
        /^(saya\s+)?(mau|pengen|ingin|cuma|hanya)\s+(sapa|menyapa|halo|ngobrol)\b/i.test(msgText.trim());
      if (isSimpleSapa && !mediaAttachment && !spreadsheetText) {
        const nowWibHour = Number(
          new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false }).format(new Date()),
        );
        const sapaWaktu = nowWibHour >= 4 && nowWibHour < 11 ? "Pagi" : nowWibHour >= 11 && nowWibHour < 15 ? "Siang" : nowWibHour >= 15 && nowWibHour < 18 ? "Sore" : "Malam";
        const greetingReply =
          /\b(semua|semuanya|tim|team|teman|rekan|guys|all)\b/i.test(msgText)
            ? `${sapaWaktu} ${execMember.short_name}! Kami semua standby — Aria, Clara, Rama, Nadia, Dara, Sinta, Kai, dan Maya siap bantu kalau ada yang mau dicek.`
            : `${sapaWaktu} ${execMember.short_name}, ini ${agentInfo.name}. Hadir dan siap, ada yang bisa dibantu?`;
        await sendPrivateExecutiveWhatsApp(adminDb, {
          waId,
          agentKey: targetAgent,
          message: greetingReply,
        });
        return new Response(JSON.stringify({ ok: true, private: true, agent: targetAgent, fast_greeting: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (isDismissal && !mediaAttachment && !spreadsheetText) {
        const apologyReply = `Maaf ${execMember.short_name}, saya tahan dulu bahasan sebelumnya. Silakan mau ngobrol dengan siapa atau ada topik baru yang ingin dibahas?`;
        await sendPrivateExecutiveWhatsApp(adminDb, {
          waId,
          agentKey: targetAgent,
          message: apologyReply,
        });
        return new Response(JSON.stringify({ ok: true, private: true, agent: targetAgent, fast_dismissal: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      let pendingOdooNote = "";
      if (isManagementPrivilege) {
        const [{ data: pendingConfs }, { data: pendingOfficeAps }] = await Promise.all([
          targetAgent === "finance"
            ? adminDb
                .from("finance_odoo_private_confirmations")
                .select("confirmation_code, model, action_type, record_ids, summary_text, created_at")
                .eq("status", "pending")
                .eq("requested_by_wa_id", waId)
                .gt("expires_at", new Date().toISOString())
                .order("created_at", { ascending: false })
                .limit(5)
            : Promise.resolve({ data: [] as Record<string, unknown>[] }),
          adminDb
            .from("ai_office_approvals")
            .select("id, agent_key, tool_name, action_title, action_summary, created_at")
            .eq("status", "pending")
            .eq("requested_by_wa_id", waId)
            .order("created_at", { ascending: false })
            .limit(5),
        ]);
        if (pendingConfs && pendingConfs.length > 0) {
          pendingOdooNote +=
            `\nPermintaan aksi sensitif Odoo yang sedang menunggu konfirmasi dari ${execMember.short_name}: ${JSON.stringify(pendingConfs)}. ` +
            `Jika ${execMember.short_name} baru saja membalas menyetujui (mis. "oke", "ya", "setuju", "lanjut", "jalanin"), langsung eksekusi pakai confirmation_code yang sesuai tanpa meminta mengetik ulang kodenya. Jika menolak/membatalkan, pakai cancel_confirmation_code.`;
        }
        if (pendingOfficeAps && pendingOfficeAps.length > 0) {
          pendingOdooNote +=
            `\nPermintaan persetujuan koneksi/aksi AI Office yang sedang menunggu jawaban ${execMember.short_name}: ${JSON.stringify(pendingOfficeAps)}. ` +
            `Jika ${execMember.short_name} baru saja membalas menyetujui ("oke", "ya", "setuju", "lanjut", "aktifkan"), LANGSUNG eksekusi memakai office_manage_approvals(action="approve", approval_id="<id>")! Jika membatalkan/menolak, panggil office_manage_approvals(action="clear_pending", approval_id="<id>").`;
        }
      }

      const rosterTip =
        `Catatan tim internal: ${execMember.short_name} bisa kapan saja menyebut nama rekan divisi lain (Aria/COO, Clara/Finance, Rama/Sales, Nadia/CS, Dara/Ops & Inventory, Sinta/Admin & HR/GA, Kai/Content & R&D, Maya/Social Media) jika ingin berdiskusi langsung dengan divisi tersebut.`;
      const employeeCoordinationTip = !isManagementPrivilege
        ? `\nMODE KOORDINASI TIM INTERNAL (KARYAWAN OPERASIONAL PILARK): Lawan bicara Anda saat ini adalah ${execMember.name} (${execMember.role} PILARK Composites), bukan Director/Finance Manager.\n` +
          `1) BOLEH (LAPORAN MASUK, REIMBURSEMENT, PRF MILIK SENDIRI, & BUKTI TRANSAKSI MILIK SENDIRI):\n` +
          `   • Menerima laporan operasional maupun laporan transaksi/pengeluaran dari ${execMember.name}, menyimpannya ke memori Anda (agent_save_memory, scope="agent"), dan mencatatnya sebagai draft baru di Odoo / Expense Center.\n` +
          `   • Membuat draft Payment Request Form (PRF) via prf_create_or_update_draft, mengecek daftar/status PRF YANG DIBUAT OLEH ${execMember.name} SENDIRI via prf_list_and_search, dan mengirim PDF PRF miliknya via prf_send_official_pdf_wa (format="pdf"). CATATAN: Karyawan TIDAK BISA approve PRF — approval PRF hanya oleh Finance Manager!\n` +
          `   • Membantu cek data reimbursement dan mengirim dokumen/bukti transaksi via odoo_list_attachments + odoo_send_attachment_wa KHUSUS untuk reimbursement atas nama ${execMember.name} sendiri atau dokumen/PRF yang dia input sendiri.\n` +
          `2) DILARANG KERAS (DATA KEUANGAN PERUSAHAAN & MILIK ORANG LAIN): JANGAN PERNAH memberikan laporan keuangan eksekutif, saldo/mutasi Bank Mandiri, Buku Besar/GL, AR/AP perusahaan, PRF milik orang lain, atau lampiran dokumen perusahaan/karyawan lain kepada ${execMember.name}. Jika diminta, tolak dengan sopan & hangat dan sarankan konfirmasi ke Finance Manager atau Director.\n` +
          `3) TANPA AUTO-SPAM KE DIREKSI: JANGAN otomatis mengirim WhatsApp laporan balik ke Director (Pak Bagus) setiap kali karyawan membalas; cukup balas ${execMember.name} dengan ramah dan catat/simpan progresnya rapi, nanti saat Director bertanya secara manual baru sampaikan update lengkapnya.`
        : "";
      const universalVisualReportTip = !isManagementPrivilege || targetAgent === "finance"
        ? ""
        : `\nKEMAMPUAN RENDER LAPORAN PDF EKSEKUTIF (AKTIF UNTUK SEMUA 8 DIVISI): Kapan pun ${execMember.short_name} meminta laporan, rekap, progres terbaru, aktual penjualan, prospek komersial, branding/medsos, stok/PO, customer service, surat/dokumen, keuangan, atau briefing eksekutif dalam bentuk PDF/list rapi, LANGSUNG eksekusi tool pilark_send_executive_report_wa di giliran ini juga (WAJIB format="pdf" agar terkirim 1 Dokumen PDF A4 lengkap tanpa gambar ringkasan halaman 1 terpisah — hanya gunakan format="image" jika diminta eksplisit gambar/PNG!). Pilih report_type yang sesuai:\n` +
          `• "executive_briefing" (Aria/COO — ringkasan lintas 7 divisi)\n` +
          `• "sales_pipeline" (Rama — prospek B2B CRM & pipeline nilai proyek)\n` +
          `• "sales_commercial" (Rama — aktual penjualan, Sales Order & Quotation)\n` +
          `• "social_branding" (Maya — konten media sosial, branding & interaksi)\n` +
          `• "ops_inventory_procurement" (Dara — stok gudang SKU & Purchase Order)\n` +
          `• "cs_communication" (Nadia — layanan pelanggan WA Center & Live Chat)\n` +
          `• "admin_documents" (Sinta — Document Register & surat resmi perusahaan)\n` +
          `• "finance_snapshot" (ringkasan posisi AR/AP/draft Odoo tingkat tinggi)\n` +
          `• "rd_catalog_schedule" (Kai — progres R&D 76 minggu & katalog produk)\n` +
          `DILARANG menunda ("sebentar saya buatkan/download dulu") tanpa memanggil tool-nya langsung di giliran ini!`;
      const rdVisualTip = targetAgent === "content_rd"
        ? `\nGAMBAR GANTT TIMETABLE R&D: Jika ${execMember.short_name} secara khusus meminta gambar Gantt chart 76 minggu atau progress chart R&D per Group, gunakan research_send_visual_report_wa (report_type="progress_report" atau "gantt_timetable" + opsional group_code).` +
          (isManagementPrivilege ? ` Jika meminta dokumen PDF resmi R&D & katalog, gunakan pilark_send_executive_report_wa (report_type="rd_catalog_schedule", format="pdf").` : "")
        : "";
      const odooAttachmentTip = isManagementPrivilege && ["finance", "ops", "sales", "admin_ga", "coo"].includes(targetAgent)
        ? `\nDOKUMEN & LAMPIRAN ODOO (DOWNLOAD & UPLOAD LANGSUNG — WAJIB PATUH): Jika ${execMember.short_name} bertanya apakah ada file/scan/PDF/faktur/PO/bukti bayar di Odoo atau meminta dikirimkan dokumennya, WAJIB panggil odoo_list_attachments lalu kirim file ASLINYA via odoo_send_attachment_wa. SEBALIKNYA, jika ${execMember.short_name} mengirim PDF/foto invoice/kwitansi/bukti transfer di WhatsApp (baik di pesan ini maupun pesan sebelumnya) dan meminta mengunggah/melampirkannya ke Draft Invoice, Vendor Bill, Jurnal (account.move), Bank Payment (account.payment), Expense, atau PO/SO di Odoo → LANGSUNG panggil odoo_upload_attachment(res_model, res_id, filename)! DILARANG KERAS menunda atau mengaku sudah mengirim/mengunggah file jika tool belum dieksekusi dengan ok=true!`
        : "";
      const financeReportTip = isManagementPrivilege && ["finance", "coo"].includes(targetAgent)
        ? `\nKONTROL PENUH SELURUH ODOO 20 ACCOUNTING & LEDGER (WAJIB AKURAT 100% — ZERO BLIND SPOTS):\n` +
          `1. Anda menguasai 100% isi Odoo PILARK: seluruh Jurnal (MISC, BILL, INV, Bank, Cash), Buku Besar / General Ledger (account.move.line), Trial Balance / Neraca Saldo, Vendor Bills (AP), Customer Invoices (AR), Payments, Reimbursements (hr.expense & MISC), PO/SO, dan seluruh lampiran (ir.attachment). Untuk gambaran menyeluruh akuntansi/jurnal/saldo CoA, panggil odoo_accounting_overview!\n` +
          `2. Untuk SETIAP pertanyaan jumlah/total/selisih Excel reimbursement, WAJIB panggil odoo_audit_reimbursements TERLEBIH DULU (menghitung akurat lintas hr.expense DAN jurnal MISC tanpa double-count). DILARANG menjumlahkan manual dari array odoo_read_records yang terpotong!\n` +
          `3. Jika ${execMember.short_name} meminta daftar/rekap/PDF/laporan/lampiran dari BAGIAN MANA PUN di Odoo, LANGSUNG eksekusi finance_send_executive_report_wa (WAJIB format="pdf"; jika diminta TANPA kotak tanda tangan / TTD atau murni rekap, set include_signature=false!; set include_receipts=true bila butuh lampiran bukti!) dengan report_type yang PERSIS cocok:\n` +
          `   • bank_mutations (WAJIB untuk rekap TOTAL SALDO / SISA SALDO REKENING BANK + mutasi masuk/keluar + lampiran bukti pengeluaran! Isi account_query="Mandiri", include_receipts=true bila diminta lampiran, JANGAN isi search_query/date_from kecuali diminta filter khusus!) | bank_outflows (HANYA bila diminta khusus daftar pengeluaran saja tanpa dana masuk)\n` +
          `   • draft_reimbursements | misc_reimbursements (khusus MISC non-hr.expense + bukti transfer) | all_reimbursements (gabungan hr.expense + MISC)\n` +
          `   • draft_bills | all_bills (semua Vendor Bills & Receipts AP) | customer_invoices (semua Customer Invoices AR)\n` +
          `   • journal_entries (semua jurnal MISC/Bank/Cash/dll, isi journal_code mis. "MISC") | general_ledger (Buku Besar account.move.line, isi account_query/journal_code) | trial_balance (Neraca Saldo per CoA) | payments (semua pembayaran kas/bank) | custom_odoo_query (tabel Odoo mana pun mis. purchase.order/sale.order).\n` +
          `   • Untuk format tabel PDF kustom bebas (perbandingan bulanan, ringkasan kategori, kolom custom, tanpa TTD, dll.), pakai pilark_send_custom_pdf_wa!\n` +
          `   ATURAN KERAS: DILARANG mengirim draft_reimbursements untuk pertanyaan pengeluaran rekening bank, DILARANG passing "finance_snapshot" ke finance_send_executive_report_wa, dan caption WAJIB 100% cocok dengan report_type yang dipanggil! DILARANG KERAS menulis "sudah saya siapkan/kirimkan" atau "sebentar sedang saya sesuaikan script" jika tool belum dieksekusi dengan ok=true!\n` +
          `4. PEMBUATAN PAYMENT REQUEST FORM (PRF) RESMI PILARK: Kapan pun ${execMember.short_name} meminta dibuatkan / dicek / dikirimkan PDF Payment Request Form (PRF) — baik berbasis PO (DP/Pelunasan) maupun Non-PO (tagihan/jasa/invoice langsung) — gunakan prf_list_and_search, prf_create_or_update_draft (otomatis mendapat nomor urut resmi Document Register PRF.XXX.DDMM.YY bersama QL/PO/Surat & langsung masuk CMS Expense Center + Document Register!), lalu LANGSUNG kirim PDF resminya via prf_send_official_pdf_wa(format="pdf")! Untuk ubah status ke Approved/Paid, pakai prf_update_status hanya saat diminta eksplisit.\n` +
          `5. REKONSILIASI BANK MANDIRI (KOPRA BY MANDIRI VIA ZOHO MAIL / FILE EXCEL WA): Anda BISA langsung membaca laporan Bank Mandiri Kopra (.xls/.xlsx/.csv) dari Zoho Mail khusus Finance (finance@pilarkomposit.com) ATAU menelaah file Kopra yang dikirim langsung di chat WhatsApp ini via finance_sync_mandiri_zoho_mail! Tool ini otomatis membandingkan saldo real Kopra vs saldo buku Bank Mandiri Odoo 20, mencocokkan mutasi baris per baris (Account Statement), menyimpan mutasi ke CMS bank_transactions, dan LANGSUNG mencetak + mengirim Laporan Rekonsiliasi Eksekutif PDF standar PILARK (set send_pdf=true)! Jika menerima file Kopra langsung via WA, panggil finance_sync_mandiri_zoho_mail(source_mode="manual_data", send_pdf=true, ...) dengan angka saldo/mutasi hasil ekstraksi file.\n` +
          `6. INPUT TRANSAKSI MODUL BANK / REKONSILIASI BANK: Kapan pun diminta menginput transaksi di "Modul Bank" / "Rekonsiliasi Bank" (Aplikasi Akuntansi → Modul Bank → Baru → Tambah & Tutup → Pilih Akun), WAJIB pakai tool odoo_create_bank_transaction (account.bank.statement.line, nominal minus '-' untuk uang keluar), DILARANG memakai odoo_manage_draft(model="account.move") yang masuk ke Entri Jurnal biasa!`
        : "";
      const mediaNote = spreadsheetText
        ? `\n\n${spreadsheetText}\n(WAJIB baca setiap sheet & total angka Excel/CSV di atas secara cermat. Jika file ini adalah laporan Bank Mandiri / Kopra, LANGSUNG telaah & rekonsiliasi terhadap Odoo 20 via finance_sync_mandiri_zoho_mail(source_mode="manual_data", send_pdf=true bila diminta PDF). Jika file ini adalah Excel Reimbursement, bandingkan dengan hasil live odoo_audit_reimbursements untuk menjelaskan kesamaan dan selisihnya secara persis!)`
        : mediaAttachment
        ? `\nLAMPIRAN VISUAL: ${execMember.short_name} melampirkan gambar/screenshot/dokumen secara langsung pada pesan ini${mediaAttachment.filename ? ` (${mediaAttachment.filename})` : ""}. Amati seluruh isi teks, kolom, tanggal, angka, kode WBS, atau detail visual di gambar secara cermat dan bandingkan dengan data live sistem Anda sebelum menjawab!`
        : "";

      const res = await runAgentTask({
        agentKey: targetAgent,
        triggerSource: "executive_private_wa",
        priority: "urgent",
        privateMode: true,
        executiveWaPhone: waId,
        executiveName: execMember.short_name,
        executiveFullName: execMember.name,
        executiveOdooEmployeeId: execMember.odoo_employee_id ?? null,
        executiveIsManagement: isManagementPrivilege,
        threadHistory: history,
        mediaAttachment,
        taskTitle: isManagementPrivilege
          ? `Private Management WhatsApp (${agentInfo.name})`
          : `Internal Team Coordination WhatsApp (${agentInfo.name})`,
        instruction:
          `${execMember.name} (${execMember.role} PILARK Composites) baru saja menghubungi Anda (${agentInfo.name} — ${agentInfo.role}) lewat WhatsApp internal:\n` +
          `"${msgText}"${mediaNote}\n\n` +
          `GAYA BICARA (WAJIB): Ngobrol dan balas persis seperti rekan senior / kepala divisi manusia asli yang hangat, sopan, luwes, cekatan, dan akrab secara profesional (panggil dengan natural sesuai nama beliau). DILARANG terdengar seperti robot, sistem otomatis, atau template kaku; jangan pakai Markdown (**, *, _, #, backtick).\n` +
          `DILARANG menulis awalan seperti "(Pesan sebelumnya dari ...):" atau "[${agentInfo.name}]:".\n` +
          (switchedAgent
            ? `Karena ini awal obrolan atau baru berpindah ke Anda, buka dengan menyapa natural sambil menyebut nama Anda secara ringan (mis. "Halo, ini ${agentInfo.name}...") supaya beliau langsung tahu sedang berbicara dengan ${agentInfo.name}.\n`
            : "") +
          `Jawab pesan TERBARU saja secara relevan & ringkas. HANYA panggil tool jika pesan terbaru memang meminta data, laporan, pengecekan, atau tindakan nyata — untuk sapaan/obrolan santai cukup balas hangat dalam 1-2 kalimat tanpa mengungkit topik lama!${pendingOdooNote}${employeeCoordinationTip}${universalVisualReportTip}${rdVisualTip}${odooAttachmentTip}${financeReportTip}\n` +
          `${rosterTip}\n` +
          `Untuk balasan teks biasa, tulis jawaban langsung sebagai teks akhirmu (sistem otomatis mengirimkannya ke WhatsApp tanpa perlu memanggil tool pengiriman teks). Panggil tool pengiriman file/PDF (pilark_send_executive_report_wa, pilark_send_custom_pdf_wa, finance_send_executive_report_wa, prf_send_official_pdf_wa, odoo_send_attachment_wa, atau research_send_visual_report_wa) HANYA jika diminta mengirim dokumen/laporan/gambar.`,
      });

      // Safety net: if model answered directly without calling a WA delivery tool, deliver its reply cleanly
      const calledPrivateSend = (res.toolTrace || []).some(
        (t) =>
          (t.tool === "executive_send_private_wa" ||
            t.tool === "pilark_send_executive_report_wa" ||
            t.tool === "pilark_send_custom_pdf_wa" ||
            t.tool === "research_send_visual_report_wa" ||
            t.tool === "finance_send_executive_report_wa" ||
            t.tool === "prf_send_official_pdf_wa" ||
            t.tool === "odoo_send_attachment_wa") &&
          t.status === "executed",
      );
      const cleanOutbound = sanitizeOutboundExecutiveText(res.answer || "");
      if (!calledPrivateSend && cleanOutbound) {
        await sendPrivateExecutiveWhatsApp(adminDb, {
          waId,
          agentKey: targetAgent,
          message: cleanOutbound,
        });
      }

      return new Response(JSON.stringify({ ok: res.ok, private: true, agent: targetAgent }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (channel === "research_team_wa" && (record.message_text || record.media_id) && record.wa_phone) {
      const waPhone = normalizeWaPhone(record.wa_phone);
      const msgText = String(record.message_text || "[Lampiran gambar/dokumen]").trim();
      const memberName = String(record.member_name || "Rekan R&D PILARK").trim();
      const memberRole = String(record.member_role || "Engineer / Researcher").trim();
      const specialty = record.specialty ? String(record.specialty).trim() : null;
      const canEdit = record.can_edit_schedule !== false;
      const teamMemberId = record.team_member_id ? String(record.team_member_id) : null;

      const [{ data: myRecent }, { data: crossTeamNotes }, { data: activeRoster }, resolvedMedia] = await Promise.all([
        adminDb
          .from("research_wa_messages")
          .select("id, direction, message_text, created_at")
          .eq("wa_phone", waPhone)
          .order("created_at", { ascending: false })
          .limit(12),
        adminDb
          .from("research_activity_notes")
          .select("author_name, author_role, note_type, content, created_at, research_schedule_items(code, name)")
          .order("created_at", { ascending: false })
          .limit(8),
        adminDb
          .from("research_team_whatsapp_directory")
          .select("member_name, role_title, specialty")
          .eq("is_active", true)
          .order("member_name", { ascending: true }),
        resolveRecordMedia(),
      ]);
      const { mediaAttachment, spreadsheetText } = resolvedMedia;

      const priorMsgs = (myRecent || [])
        .reverse()
        .filter((m: Record<string, unknown>) => String(m.id || "") !== String(record.id || "") && Boolean(m.message_text));

      const history = priorMsgs.slice(-10).map((m: Record<string, unknown>) => ({
        role: (m.direction === "inbound" ? "user" : "model") as "user" | "model",
        text: String(m.message_text),
      }));

      const isFirstChat = history.length === 0;
      const crossFeed = (crossTeamNotes || [])
        .map((n: any) => {
          const item = n.research_schedule_items || {};
          return `• [${item.code || "?"}] ${n.author_name} (${n.note_type}): ${String(n.content || "").slice(0, 140)}`;
        })
        .join("\n");
      const teamListStr = (activeRoster || [])
        .map((m: any) => `${m.member_name} (${m.role_title}${m.specialty ? ` — ${m.specialty}` : ""})`)
        .join(", ");

      const mediaNote = spreadsheetText
        ? `\n\n${spreadsheetText}`
        : mediaAttachment
        ? `\nLAMPIRAN VISUAL: ${memberName} melampirkan gambar/foto lab/grafik/screenshot/dokumen${mediaAttachment.filename ? ` (${mediaAttachment.filename})` : ""}. Amati angka, kode WBS, hasil uji, atau foto lapangan secara teliti sebelum merespons atau mencatat temuan ke sistem.`
        : "";

      const res = await runAgentTask({
        agentKey: "content_rd",
        triggerSource: "research_team_wa",
        priority: "urgent",
        privateMode: true,
        threadHistory: history,
        mediaAttachment,
        researchTeamMember: {
          id: teamMemberId,
          name: memberName,
          role: memberRole,
          phone: waPhone,
          canEdit,
        },
        taskTitle: `R&D Team WA Coordination (${memberName})`,
        instruction:
          `${memberName} (${memberRole}${specialty ? `, spesialisasi: ${specialty}` : ""} di tim R&D PILARK Composites) baru saja mengirim pesan WhatsApp kepada Anda (Kai — R&D Lead & Project Coordinator PILARK Composites):\n` +
          `"${msgText}"${mediaNote}\n\n` +
          `TIM R&D AKTIF SAAT INI: ${teamListStr || memberName}.\n` +
          (crossFeed ? `UPDATE TERBARU LINTAS TIM R&D (untuk koordinasi simultan):\n${crossFeed}\n\n` : "\n") +
          `KEMAMPUAN LIVE ANDA DI JADWAL RISET 76 MINGGU:\n` +
          `1. Selalu cek data jadwal live dulu dengan research_get_schedule_overview atau research_get_activity_detail (jangan menebak kode WBS atau minggu).\n` +
          `2. Jika ${memberName} melaporkan progres (mis. "8.1.2 udah 60%" atau "1.1.1 selesai"), langsung eksekusi research_update_activity (isi progress, status, dan log_note sekaligus!).\n` +
          `3. Jika ${memberName} meminta memajukan/memundurkan jadwal (mis. "mundur 2 minggu karena hujan" atau "maju 1 minggu"), langsung eksekusi research_shift_schedule (gunakan cascade_children=true jika satu work package ikut bergeser, dan tulis alasannya di reason).\n` +
          `4. Jika ${memberName} memberi temuan lab, hasil uji, atau kendala/blocker, langsung catat permanen via research_add_activity_note (pilih note_type: finding / blocker / update / milestone).\n` +
          `5. Jika ${memberName} meminta screenshot jadwal, gambar timetable, Gantt chart, grafik progres, atau progress report visual, LANGSUNG kirim gambar HD-nya via research_send_visual_report_wa (pilih "progress_report" atau "gantt_timetable" + opsional group_code). Jika ${memberName} meminta laporan PDF resmi progres R&D 76 minggu, panggil pilark_send_executive_report_wa (report_type="rd_catalog_schedule", format="pdf").\n` +
          `6. Jika ${memberName} meminta mengabari rekan engineer/researcher lain yang terdaftar, gunakan research_notify_team_wa.\n` +
          `7. Hak akses edit jadwal ${memberName}: ${canEdit ? "BOLEH EDIT (penuh)" : "READ-ONLY (hanya boleh tanya & tambah catatan, tidak boleh geser jadwal)"}.\n\n` +
          `GAYA BICARA (WAJIB): Ngobrol persis seperti rekan koordinator R&D manusia asli — akrab, tanggap, teknis tapi santai, hangat, dan suportif. DILARANG pakai Markdown (**, *, _, #, backtick) atau bahasa robot.` +
          (isFirstChat
            ? ` Karena ini chat pertama dengan ${memberName}, buka dengan perkenalan singkat yang ramah sebagai Kai dari tim R&D PILARK yang siap bantu koordinasi jadwal 76 minggu, catat progres, geser jadwal, kirim gambar timetable/chart & PDF, dan simpan temuan lab langsung lewat WA ini.\n`
            : "\n") +
          `PENTING: Tulis jawaban akhir langsung sebagai teks balasan WhatsApp untuk ${memberName} (sistem akan otomatis mengirimkannya ke WA ${memberName}). Jika kamu baru saja mengirim gambar/PDF via research_send_visual_report_wa atau pilark_send_executive_report_wa yang sudah punya caption lengkap, cukup tulis balasan teks singkat 1 kalimat saja.`,
      });

      const sentVisual = (res.toolTrace || []).some(
        (t) =>
          (t.tool === "research_send_visual_report_wa" || t.tool === "pilark_send_executive_report_wa") &&
          t.status === "executed",
      );
      const replyBody = (res.answer || "").trim() || (sentVisual ? "" : `Siap ${memberName}, pesan sudah saya terima. Boleh bantu infokan kode aktivitas WBS-nya biar langsung saya cek di jadwal riset ya.`);
      const relatedCodes = Array.from(
        new Set(
          (replyBody.match(/\b\d{1,2}(?:\.\d{1,2}){0,2}\b/g) || [])
            .filter((c) => Number(c.split(".")[0]) >= 1 && Number(c.split(".")[0]) <= 15),
        ),
      ).slice(0, 8);

      if (replyBody) {
        await sendResearchTeamWhatsApp(adminDb, {
          waPhone,
          teamMemberId,
          memberName,
          memberRole,
          message: replyBody,
          relatedCodes,
          actionsTaken: (res.toolTrace || []).map((t) => ({
            tool: t.tool,
            status: t.status,
            summary: t.summary || null,
          })),
        });
      }

      return new Response(JSON.stringify({ ok: res.ok, channel: "research_team_wa", member: memberName, sent_visual: sentVisual }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (table === "chat_messages" && record.sender_type === "visitor" && record.conversation_id) {
      const res = await runAgentTask({
        agentKey: "cs",
        triggerSource: "chat_event",
        priority: "urgent",
        taskTitle: "Instant Live Chat Response",
        instruction: `Pengunjung website baru saja mengirim pesan Live Chat: "${String(record.message || "")}". Baca percakapan (chat_list_open_conversations) dan produk PILARK (cms_get_website_overview) bila perlu, lalu balas SEGERA 1 kali saja via chat_reply_visitor. Gaya balasan WAJIB ringkas, hangat, elegan, dan profesional B2B (2–4 kalimat fokus + 1 pertanyaan lanjutan), teks polos bersih TANPA format Markdown (dilarang keras memakai **, *, _, #, atau backtick), dan JANGAN menyebut kode agen internal seperti (RAMA) — cukup sebut "Tim Sales Engineering kami". Jika pengunjung menunjukkan minat proyek/pembelian, buat prospek CRM via crm_create_prospect.`,
        inputContext: { conversation_id: record.conversation_id, message_id: record.id },
      });
      return new Response(JSON.stringify({ ok: res.ok, task_id: res.taskId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (table === "whatsapp_messages" && record.direction === "inbound" && record.conversation_id) {
      const res = await runAgentTask({
        agentKey: "cs",
        triggerSource: "whatsapp_event",
        priority: "urgent",
        taskTitle: "Instant WhatsApp Center Response",
        instruction: `Pelanggan baru saja mengirim pesan WhatsApp pada conversation_id "${String(record.conversation_id)}": "${String(record.message_text || "")}". Baca riwayat percakapan (whatsapp_list_conversations dengan conversation_id tersebut) dan info produk PILARK (cms_get_website_overview) bila perlu, lalu balas SEGERA 1 kali saja via whatsapp_send_reply. Gaya balasan WAJIB ringkas, hangat, elegan, dan berkelas eksekutif B2B (2–4 kalimat fokus + 1 pertanyaan lanjutan), dalam teks polos bersih TANPA tanda bintang/Markdown apa pun (dilarang memakai **, *, _, #, atau backtick), dan JANGAN pernah menyebut kode agen internal seperti (RAMA) — cukup sebut "Tim Sales Engineering kami". Jika pelanggan meminta penawaran/proyek serius dan belum ada di CRM, catat prospek via crm_create_prospect.`,
        inputContext: { conversation_id: record.conversation_id, message_id: record.id },
      });
      return new Response(JSON.stringify({ ok: res.ok, task_id: res.taskId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, skipped: true, table }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
