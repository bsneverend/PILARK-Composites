// Shared helpers for PILARK WhatsApp Cloud API Edge Functions
import { encodeBase64 } from "https://deno.land/std@0.224.0/encoding/base64.ts";

export const WA_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export const DEFAULT_PHONE_NUMBER_ID = "1494170197116449";
export const DEFAULT_GRAPH_VERSION = "v26.0";

export function getWhatsAppConfig() {
  const apiToken = (Deno.env.get("WHATSAPP_ACCESS_TOKEN") ?? "").trim();
  const phoneId = (Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "").trim() || DEFAULT_PHONE_NUMBER_ID;
  const graphVersion = (Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "").trim() || DEFAULT_GRAPH_VERSION;
  const wabaId = (Deno.env.get("WHATSAPP_WABA_ID") ?? "").trim() || null;
  return { apiToken, phoneId, graphVersion, wabaId };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...WA_CORS_HEADERS, "Content-Type": "application/json" },
  });
}

export function normalizeWaPhone(input: unknown): string {
  const digits = String(input ?? "").replace(/\D+/g, "");
  if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 14) {
    return "62" + digits.slice(1);
  }
  return digits;
}

export function sanitizeWhatsAppText(raw: string): string {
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
    .replace(/^\s*\[(?:Clara|Aria|Bima|Rama|Sinta|Nadia|Kai|Mira|Dara|Maya|Galih|AI[^\]\n]{0,20})\]\s*:?\s*/i, "")
    .replace(/\s*\((?:RAMA|ARIA|NADIA|SINTA|BIMA|CLARA|GALIH|DARA|MAYA|KAI)\)\s*/gi, (m) =>
      m.startsWith(" ") && m.endsWith(" ") ? " " : "",
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function getFinanceManagerConfig() {
  const phone = normalizeWaPhone(Deno.env.get("FINANCE_MANAGER_WA_PHONE") ?? "");
  const name = (Deno.env.get("FINANCE_MANAGER_NAME") ?? "Finance Manager").trim() || "Finance Manager";
  const introTemplate = (Deno.env.get("WHATSAPP_FINANCE_INTRO_TEMPLATE") ?? "pilark_clara_intro").trim();
  const updateTemplate = (Deno.env.get("WHATSAPP_FINANCE_UPDATE_TEMPLATE") ?? "pilark_clara_update").trim();
  const templateLang = (Deno.env.get("WHATSAPP_FINANCE_TEMPLATE_LANG") ?? "id").trim();
  return { phone, name, introTemplate, updateTemplate, templateLang };
}

export function isFinanceManagerPhone(input: unknown): boolean {
  const { phone } = getFinanceManagerConfig();
  if (!phone) return false;
  return normalizeWaPhone(input) === phone;
}

export function toWhatsAppTemplateParam(raw: string, maxLen: number): string {
  const singleLine = String(raw ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\t+/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .trim();
  if (singleLine.length <= maxLen) return singleLine;
  return singleLine.slice(0, Math.max(1, maxLen - 1)).trimEnd() + "…";
}

export function buildClaraIntroText(managerName: string): string {
  return (
    `Halo ${managerName}, salam kenal ya Bu. Saya Clara, Finance Controller dari Divisi Finance & Accounting PILARK Composites. ` +
    `Sehari-hari saya akan bantu pantau kas/bank, AR/AP, Expense Center, dan draft Odoo, serta izin kirim update singkat tiap hari kerja jam 08:30 WIB. ` +
    `Kapan pun Ibu perlu cek data atau tindak lanjut transaksi, langsung chat saya aja ya Bu.`
  );
}

export async function sendPrivateFinanceWhatsApp(
  db: any,
  opts: {
    message?: string;
    messageKind: "intro" | "daily_report" | "reminder" | "reply";
    forceTemplate?: boolean;
  },
): Promise<{
  ok: boolean;
  delivered_via?: string;
  message_id?: string | null;
  template_name?: string | null;
  meta_code?: number | null;
  error?: string;
}> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  const { phone, name, introTemplate, updateTemplate, templateLang } = getFinanceManagerConfig();
  if (!apiToken || !phone) {
    return { ok: false, error: "Private Finance WhatsApp channel is not configured." };
  }

  const cleanMsg =
    opts.messageKind === "intro"
      ? buildClaraIntroText(name)
      : sanitizeWhatsAppText(String(opts.message ?? "")).slice(0, 3800);

  if (!cleanMsg) {
    return { ok: false, error: "Message text is required." };
  }

  // Check if Finance Manager has sent an inbound WhatsApp message within the last 24h (free Service Message window)
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recentIn } = await db
    .from("finance_whatsapp_private_messages")
    .select("id")
    .eq("wa_id", phone)
    .eq("direction", "inbound")
    .gte("created_at", since24h)
    .limit(1);

  const hasOpenWindow24h = Array.isArray(recentIn) && recentIn.length > 0;
  const useServiceMessage = hasOpenWindow24h && !opts.forceTemplate;

  let payload: Record<string, unknown>;
  let usedTemplate: string | null = null;
  let storedType = "text";

  if (useServiceMessage) {
    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "text",
      text: { preview_url: false, body: cleanMsg },
    };
  } else if (opts.messageKind === "intro") {
    usedTemplate = introTemplate;
    storedType = "template";
    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "template",
      template: {
        name: introTemplate,
        language: { code: templateLang },
        components: [
          {
            type: "body",
            parameters: [{ type: "text", text: toWhatsAppTemplateParam(name, 60) }],
          },
        ],
      },
    };
  } else {
    usedTemplate = updateTemplate;
    storedType = "template";
    const wibDateLabel = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date());
    const updateParams = updateTemplate === "pilark_clara_update" || /_v[2-9]$/.test(updateTemplate)
      ? [
          { type: "text", text: toWhatsAppTemplateParam(name, 60) },
          { type: "text", text: toWhatsAppTemplateParam(wibDateLabel, 40) },
          { type: "text", text: toWhatsAppTemplateParam(cleanMsg, 860) },
        ]
      : [
          { type: "text", text: toWhatsAppTemplateParam(name, 60) },
          { type: "text", text: toWhatsAppTemplateParam(cleanMsg, 900) },
        ];
    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "template",
      template: {
        name: updateTemplate,
        language: { code: templateLang },
        components: [
          {
            type: "body",
            parameters: updateParams,
          },
        ],
      },
    };
  }

  let graph: Response;
  let result: any = {};
  try {
    graph = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    result = await graph.json().catch(() => ({}));
  } catch (netErr) {
    return { ok: false, error: netErr instanceof Error ? netErr.message : String(netErr) };
  }

  if (!graph.ok) {
    const diag = diagnoseMetaError(result, "Meta rejected private Finance WhatsApp message");
    return {
      ok: false,
      template_name: usedTemplate,
      meta_code: diag.code,
      error: diag.user_message,
    };
  }

  const wamid = result?.messages?.[0]?.id ?? null;
  await db.from("finance_whatsapp_private_messages").insert({
    wa_id: phone,
    wa_message_id: wamid,
    direction: "outbound",
    message_kind: opts.messageKind,
    message_type: storedType,
    message_text: cleanMsg,
    template_name: usedTemplate,
    delivery_status: "sent",
    raw_payload: {
      delivered_via: usedTemplate ? "utility_template" : "service_24h",
      template_name: usedTemplate,
      message: result,
    },
  });

  return {
    ok: true,
    delivered_via: usedTemplate ? "utility_template" : "service_24h",
    message_id: wamid,
    template_name: usedTemplate,
  };
}

export const ALL_AI_AGENT_KEYS = [
  "coo",
  "finance",
  "sales",
  "cs",
  "ops",
  "admin_ga",
  "content_rd",
  "social_brand",
] as const;

export interface ExecutiveWaMember {
  phone: string;
  name: string;
  short_name: string;
  role: string;
  role_type: "director" | "employee";
  default_agent: string;
  allowed_agents: string[];
  odoo_employee_id: number | null;
  odoo_partner_id: number | null;
}

export function getExecutiveWaDirectory(): ExecutiveWaMember[] {
  const raw = (Deno.env.get("EXECUTIVE_WA_DIRECTORY") ?? "").trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: ExecutiveWaMember[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const phone = normalizeWaPhone((item as Record<string, unknown>).phone);
      if (!phone) continue;
      const name = String((item as Record<string, unknown>).name || "Management PILARK").trim();
      const shortName = String((item as Record<string, unknown>).short_name || name).trim();
      const role = String((item as Record<string, unknown>).role || "Management").trim();
      const roleType = String((item as Record<string, unknown>).role_type || "employee").toLowerCase() === "director"
        ? "director"
        : "employee";
      const defAgent = String((item as Record<string, unknown>).default_agent || "coo").trim().toLowerCase();
      const allowedRaw = Array.isArray((item as Record<string, unknown>).allowed_agents)
        ? (item as Record<string, unknown>).allowed_agents as unknown[]
        : [...ALL_AI_AGENT_KEYS];
      const allowed = allowedRaw
        .map((k) => String(k || "").trim().toLowerCase())
        .filter((k) => (ALL_AI_AGENT_KEYS as readonly string[]).includes(k));
      const odooEmpId = Number((item as Record<string, unknown>).odoo_employee_id || 0) || null;
      const odooPartnerId = Number((item as Record<string, unknown>).odoo_partner_id || 0) || null;
      out.push({
        phone,
        name,
        short_name: shortName,
        role,
        role_type: roleType,
        default_agent: allowed.includes(defAgent) ? defAgent : (allowed[0] || "coo"),
        allowed_agents: allowed.length ? allowed : [...ALL_AI_AGENT_KEYS],
        odoo_employee_id: odooEmpId,
        odoo_partner_id: odooPartnerId,
      });
    }
    return out;
  } catch (e) {
    console.warn("Failed to parse EXECUTIVE_WA_DIRECTORY secret:", e);
    return [];
  }
}

export function findExecutiveByPhone(input: unknown): ExecutiveWaMember | null {
  const norm = normalizeWaPhone(input);
  if (!norm) return null;
  return getExecutiveWaDirectory().find((m) => m.phone === norm) || null;
}

export function detectExplicitAgentMention(text: unknown): string | null {
  const s = String(text ?? "").toLowerCase();
  if (!s.trim()) return null;
  const rules: Array<[string, RegExp]> = [
    ["coo", /\b(aria|chief of staff|\bcoo\b)\b/i],
    ["finance", /\b(clara|klara)\b/i],
    ["sales", /\b(rama)\b/i],
    ["cs", /\b(nadia|nadya)\b/i],
    ["ops", /\b(dara)\b/i],
    ["admin_ga", /\b(sinta|shinta)\b/i],
    ["content_rd", /\b(kai)\b/i],
    ["social_brand", /\b(maya)\b/i],
  ];
  for (const [key, rx] of rules) {
    if (rx.test(s)) return key;
  }
  return null;
}

export function isLikelyReimbursementMessage(text: unknown): boolean {
  const s = String(text ?? "").trim();
  if (!s) return false;
  const explicitAgent = detectExplicitAgentMention(s);
  // If management explicitly calls a non-finance agent (e.g. "Halo Rama..."), it is NOT a personal reimbursement
  if (explicitAgent && explicitAgent !== "finance") return false;
  return /\b(reimburse\w*|reimburs\w*|reimbur\w*|rembes\w*|struk\b|bon\b|kwitansi|kuitansi|nota\b|klaim\s*(biaya|reimburse|struk)|receipt|hapus\s+(struk|expense|reimburse)|revisi\s+(struk|nominal|reimburse)|ganti\s+nominal|pisah\s+dp|bayar\s+dp)\b/i.test(
    s,
  );
}

const MEDIA_CLASSIFIER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
];

export async function downloadMetaWhatsAppMedia(
  mediaId: string,
): Promise<{ bytes: Uint8Array; base64: string; mimeType: string }> {
  const { apiToken, graphVersion } = getWhatsAppConfig();
  if (!apiToken) throw new Error("WHATSAPP_ACCESS_TOKEN missing");

  const metaRes = await fetch(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  const metaJson = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !metaJson?.url) {
    throw new Error(metaJson?.error?.message || `Could not fetch Meta media URL (${metaRes.status})`);
  }

  const binRes = await fetch(metaJson.url, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  if (!binRes.ok) {
    throw new Error(`Could not download Meta media binary (${binRes.status})`);
  }
  const ab = await binRes.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const mimeType = String(metaJson.mime_type || binRes.headers.get("content-type") || "image/jpeg")
    .split(";")[0]
    .trim();
  const base64 = bytes.length <= 6_000_000 ? encodeBase64(bytes) : "";
  return { bytes, base64, mimeType };
}

export async function classifyWhatsAppMediaForReimbursement(opts: {
  base64: string;
  mimeType: string;
  caption?: string | null;
  activeAgentKey?: string | null;
  filename?: string | null;
}): Promise<{ is_receipt: boolean; document_type: string; summary: string }> {
  const apiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  const caption = String(opts.caption || "").trim();
  const activeAgent = String(opts.activeAgentKey || "").trim();
  if (!apiKey) {
    return {
      is_receipt: false,
      document_type: "unknown",
      summary: caption || "Lampiran gambar/dokumen",
    };
  }

  const prompt =
    `You are an intelligent triage classifier for PILARK Composites management WhatsApp messages.\n` +
    `Determine whether this attached image/PDF is a PERSONAL/EMPLOYEE REIMBURSEMENT RECEIPT/BILL/PAYMENT PROOF, OR a general work/discussion image (e.g., screenshot of a project Gantt chart/WBS/schedule, dashboard, ERP/CMS screen, engineering/CAD drawing, product photo, factory photo, website UI, WhatsApp/chat screenshot, letter, slide, table, or non-receipt document).\n` +
    `Context:\n` +
    `- Currently active AI department in this WhatsApp chat: "${activeAgent || "unknown"}" (note: "content_rd"=Kai R&D/Gantt, "coo"=Aria, "sales"=Rama, "ops"=Dara, "admin_ga"=Sinta, "cs"=Nadia, "social_brand"=Maya, "finance"=Clara).\n` +
    (opts.filename ? `- Filename: "${opts.filename}"\n` : "") +
    (caption ? `- Sender WhatsApp caption: "${caption}"\n` : `- Sender WhatsApp caption: (empty)\n`) +
    `STRICT RULES:\n` +
    `1. Set "is_receipt": true ONLY if the image/PDF clearly depicts a real financial transaction receipt, store/restaurant bill, nota/bon/kwitansi, toll/parking/fuel/hotel/transport ticket, bank/QRIS/e-wallet payment proof, or purchase invoice with paid/payable amounts intended to be submitted as an expense claim.\n` +
    `2. Set "is_receipt": false for ANY app/web/CMS screenshot (Gantt chart, schedule, WBS, dashboard, table, report, chat, calendar), engineering diagram, product/site photo, marketing graphic, or if the caption is clearly asking a non-reimbursement question (e.g. "Ini apa? Kok dari Desember?").\n` +
    `3. If unsure, ALWAYS set "is_receipt": false.\n` +
    `Return ONLY valid JSON:\n` +
    `{\n` +
    `  "is_receipt": true | false,\n` +
    `  "document_type": "short label e.g. receipt | transfer_proof | gantt_screenshot | dashboard_screenshot | chat_screenshot | product_photo | drawing | document",\n` +
    `  "summary": "1 concise Indonesian sentence describing what is visible in the image/PDF (max 180 chars)"\n` +
    `}`;

  for (const model of MEDIA_CLASSIFIER_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: opts.mimeType, data: opts.base64 } },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
              ...(/^gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}),
            },
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!res.ok) continue;
      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!raw) continue;
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
      if (parsed && typeof parsed === "object") {
        return {
          is_receipt: Boolean((parsed as Record<string, unknown>).is_receipt === true),
          document_type: String((parsed as Record<string, unknown>).document_type || "unknown"),
          summary: String((parsed as Record<string, unknown>).summary || caption || "Lampiran gambar/dokumen").slice(0, 220),
        };
      }
    } catch {
      // Try next model
    }
  }

  return {
    is_receipt: false,
    document_type: "unknown",
    summary: caption || "Lampiran gambar/dokumen",
  };
}

export async function sendPrivateExecutiveWhatsApp(
  db: any,
  opts: {
    waId: string;
    agentKey: string;
    message: string;
  },
): Promise<{ ok: boolean; message_id?: string | null; meta_code?: number | null; error?: string }> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  const targetPhone = normalizeWaPhone(opts.waId);
  const cleanMsg = sanitizeWhatsAppText(String(opts.message ?? "")).slice(0, 3800);
  if (!apiToken || !phoneId || !targetPhone) {
    return { ok: false, error: "WhatsApp API atau nomor tujuan eksekutif tidak valid." };
  }
  if (!cleanMsg) {
    return { ok: false, error: "Pesan kosong." };
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: targetPhone,
    type: "text",
    text: { preview_url: false, body: cleanMsg },
  };

  let graph: Response;
  let result: any = {};
  try {
    graph = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    result = await graph.json().catch(() => ({}));
  } catch (netErr) {
    return { ok: false, error: netErr instanceof Error ? netErr.message : String(netErr) };
  }

  if (!graph.ok) {
    const diag = diagnoseMetaError(result, "Meta rejected private Executive WhatsApp message");
    return { ok: false, meta_code: diag.code, error: diag.user_message };
  }

  const wamid = result?.messages?.[0]?.id ?? null;
  await db.from("executive_whatsapp_private_messages").insert({
    wa_id: targetPhone,
    wa_message_id: wamid,
    direction: "outbound",
    agent_key: opts.agentKey,
    message_type: "text",
    message_text: cleanMsg,
    delivery_status: "sent",
    raw_payload: { delivered_via: "executive_private_24h", agent_key: opts.agentKey, message: result },
  });

  return { ok: true, message_id: wamid };
}

export async function sendStaffTemplateWhatsApp(
  db: any,
  opts: {
    waId: string;
    recipientName: string;
    agentKey: string;
    message: string;
  },
): Promise<{
  ok: boolean;
  message_id?: string | null;
  template_name?: string | null;
  meta_code?: number | null;
  error?: string;
  approved_templates_checked?: string[];
}> {
  const { apiToken, phoneId, graphVersion, wabaId } = getWhatsAppConfig();
  const targetPhone = normalizeWaPhone(opts.waId);
  const cleanMsg = sanitizeWhatsAppText(String(opts.message ?? "")).slice(0, 860);
  const nameParam = toWhatsAppTemplateParam(opts.recipientName || "Bapak/Ibu", 60);
  if (!apiToken || !phoneId || !targetPhone || !cleanMsg) {
    return { ok: false, error: "Konfigurasi WhatsApp API, nomor tujuan, atau isi pesan tidak valid." };
  }

  const wibDateLabel = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date());

  type CandidateTpl = { name: string; language: string; paramCount: number };
  const candidates: CandidateTpl[] = [];
  const checkedNames: string[] = [];

  if (wabaId) {
    try {
      const listRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=name,language,status,category,components&limit=50`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      if (listRes.ok) {
        const listJson = await listRes.json().catch(() => ({}));
        const allTpls: any[] = Array.isArray(listJson?.data) ? listJson.data : [];
        const approved = allTpls.filter((t) => String(t?.status || "").toUpperCase() === "APPROVED");
        for (const t of approved) {
          checkedNames.push(`${t.name}(${t.language})`);
          const bodyComp = (Array.isArray(t.components) ? t.components : []).find(
            (c: any) => String(c?.type || "").toUpperCase() === "BODY",
          );
          const bodyText = String(bodyComp?.text || "");
          const matches = bodyText.match(/\{\{\d+\}\}/g) || [];
          const uniqueParams = new Set(matches).size;
          if (uniqueParams === 2 || uniqueParams === 3) {
            candidates.push({
              name: String(t.name),
              language: String(t.language || "id"),
              paramCount: uniqueParams,
            });
          }
        }
        // Prefer utility/general templates first
        const priority = ["pilark_nadia_web_reply", "pilark_clara_update"];
        candidates.sort((a, b) => {
          const pa = priority.indexOf(a.name);
          const pb = priority.indexOf(b.name);
          if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
          return a.paramCount - b.paramCount;
        });
      }
    } catch (listErr) {
      console.warn("Could not list WABA templates:", listErr);
    }
  }

  // Always include known fallback templates if not already in candidates
  const knownFallbacks: CandidateTpl[] = [
    { name: (Deno.env.get("WHATSAPP_WEB_REPLY_TEMPLATE") ?? "pilark_nadia_web_reply").trim(), language: (Deno.env.get("WHATSAPP_WEB_REPLY_TEMPLATE_LANG") ?? "id").trim(), paramCount: 2 },
    { name: (Deno.env.get("WHATSAPP_FINANCE_UPDATE_TEMPLATE") ?? "pilark_clara_update").trim(), language: (Deno.env.get("WHATSAPP_FINANCE_TEMPLATE_LANG") ?? "id").trim(), paramCount: 3 },
  ];
  for (const fb of knownFallbacks) {
    if (fb.name && !candidates.some((c) => c.name === fb.name && c.language === fb.language)) {
      candidates.push(fb);
    }
  }

  let lastError = "Tidak ada template outbound Meta yang berstatus APPROVED untuk pengiriman di luar jendela 24 jam.";
  let lastCode: number | null = null;

  for (const tpl of candidates) {
    const params = tpl.paramCount === 3
      ? [
          { type: "text", text: nameParam },
          { type: "text", text: toWhatsAppTemplateParam(wibDateLabel, 40) },
          { type: "text", text: toWhatsAppTemplateParam(cleanMsg, 860) },
        ]
      : [
          { type: "text", text: nameParam },
          { type: "text", text: toWhatsAppTemplateParam(cleanMsg, 860) },
        ];

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: targetPhone,
      type: "template",
      template: {
        name: tpl.name,
        language: { code: tpl.language },
        components: [{ type: "body", parameters: params }],
      },
    };

    try {
      const graph = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await graph.json().catch(() => ({}));
      if (graph.ok) {
        const wamid = result?.messages?.[0]?.id ?? null;
        await db.from("executive_whatsapp_private_messages").insert({
          wa_id: targetPhone,
          wa_message_id: wamid,
          direction: "outbound",
          agent_key: opts.agentKey,
          message_type: "template",
          message_text: cleanMsg,
          delivery_status: "sent",
          raw_payload: {
            delivered_via: "meta_approved_template",
            template_name: tpl.name,
            template_language: tpl.language,
            agent_key: opts.agentKey,
            message: result,
          },
        });
        return {
          ok: true,
          message_id: wamid,
          template_name: tpl.name,
          approved_templates_checked: checkedNames,
        };
      }
      const diag = diagnoseMetaError(result, `Template ${tpl.name} ditolak Meta`);
      lastError = diag.user_message;
      lastCode = diag.code;
    } catch (netErr) {
      lastError = netErr instanceof Error ? netErr.message : String(netErr);
    }
  }

  return {
    ok: false,
    meta_code: lastCode,
    error: lastError,
    approved_templates_checked: checkedNames,
  };
}

export async function sendResearchTeamWhatsApp(
  db: any,
  opts: {
    waPhone: string;
    teamMemberId?: string | null;
    memberName: string;
    memberRole?: string | null;
    message: string;
    relatedCodes?: string[];
    actionsTaken?: Array<Record<string, unknown>>;
  },
): Promise<{ ok: boolean; message_id?: string | null; meta_code?: number | null; error?: string }> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  const targetPhone = normalizeWaPhone(opts.waPhone);
  const cleanMsg = sanitizeWhatsAppText(String(opts.message ?? "")).slice(0, 3800);
  if (!apiToken || !phoneId || !targetPhone) {
    return { ok: false, error: "WhatsApp API atau nomor tujuan tim R&D tidak valid." };
  }
  if (!cleanMsg) {
    return { ok: false, error: "Pesan kosong." };
  }

  let graph: Response;
  let result: any = {};
  try {
    graph = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: targetPhone,
        type: "text",
        text: { preview_url: false, body: cleanMsg },
      }),
    });
    result = await graph.json().catch(() => ({}));
  } catch (netErr) {
    return { ok: false, error: netErr instanceof Error ? netErr.message : String(netErr) };
  }

  if (!graph.ok) {
    const diag = diagnoseMetaError(result, "Meta rejected R&D team WhatsApp message");
    return { ok: false, meta_code: diag.code, error: diag.user_message };
  }

  const wamid = result?.messages?.[0]?.id ?? null;
  await db.from("research_wa_messages").insert({
    team_member_id: opts.teamMemberId ?? null,
    member_name: opts.memberName,
    member_role: opts.memberRole ?? null,
    wa_phone: targetPhone,
    wa_message_id: wamid,
    direction: "outbound",
    message_type: "text",
    message_text: cleanMsg,
    related_codes: Array.isArray(opts.relatedCodes) ? opts.relatedCodes : [],
    actions_taken: Array.isArray(opts.actionsTaken) ? opts.actionsTaken : [],
  });

  return { ok: true, message_id: wamid };
}

export async function sendWhatsAppImageMedia(
  db: any,
  opts: {
    waPhone: string;
    pngBytes: Uint8Array;
    filename: string;
    caption?: string;
    channel: "executive_private" | "finance_private" | "research_team";
    agentKey?: string;
    teamMemberId?: string | null;
    memberName?: string;
    memberRole?: string | null;
    relatedCodes?: string[];
  },
): Promise<{ ok: boolean; media_id?: string | null; message_id?: string | null; error?: string }> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  const targetPhone = normalizeWaPhone(opts.waPhone);
  if (!apiToken || !phoneId || !targetPhone) {
    return { ok: false, error: "WhatsApp API atau nomor tujuan tidak valid." };
  }

  // 1. Upload PNG directly to Meta WhatsApp Cloud API Media endpoint
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "image/png");
  form.append(
    "file",
    new Blob([opts.pngBytes], { type: "image/png" }),
    opts.filename || "pilark-research-report.png",
  );

  let uploadRes: Response;
  let uploadJson: any = {};
  try {
    uploadRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}` },
      body: form,
    });
    uploadJson = await uploadRes.json().catch(() => ({}));
  } catch (err) {
    return { ok: false, error: `Meta media upload network error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!uploadRes.ok || !uploadJson?.id) {
    const diag = diagnoseMetaError(uploadJson, "Meta media upload failed");
    return { ok: false, error: diag.user_message };
  }

  const mediaId = String(uploadJson.id);
  const cleanCaption = sanitizeWhatsAppText(String(opts.caption || "")).slice(0, 1000);

  // 2. Send image message via Meta Graph API
  let msgRes: Response;
  let msgJson: any = {};
  try {
    msgRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: targetPhone,
        type: "image",
        image: {
          id: mediaId,
          ...(cleanCaption ? { caption: cleanCaption } : {}),
        },
      }),
    });
    msgJson = await msgRes.json().catch(() => ({}));
  } catch (err) {
    return { ok: false, error: `Meta image send network error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!msgRes.ok) {
    const diag = diagnoseMetaError(msgJson, "Meta rejected WhatsApp image message");
    return { ok: false, media_id: mediaId, error: diag.user_message };
  }

  const wamid = msgJson?.messages?.[0]?.id ?? null;

  // 3. Log cleanly in the strictly isolated table for this channel
  if (opts.channel === "executive_private") {
    await db.from("executive_whatsapp_private_messages").insert({
      wa_id: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      agent_key: opts.agentKey || "content_rd",
      message_type: "image",
      message_text: cleanCaption || `[Gambar: ${opts.filename}]`,
      delivery_status: "sent",
      raw_payload: { delivered_via: "executive_private_image", media_id: mediaId, filename: opts.filename },
    });
  } else if (opts.channel === "finance_private") {
    await db.from("finance_whatsapp_private_messages").insert({
      wa_id: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      message_kind: "reply",
      message_type: "image",
      message_text: cleanCaption || `[Gambar: ${opts.filename}]`,
      delivery_status: "sent",
      raw_payload: { delivered_via: "finance_private_image", media_id: mediaId, filename: opts.filename },
    });
  } else {
    await db.from("research_wa_messages").insert({
      team_member_id: opts.teamMemberId ?? null,
      member_name: opts.memberName || "R&D Team",
      member_role: opts.memberRole ?? null,
      wa_phone: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      message_type: "image",
      message_text: cleanCaption || `[Gambar: ${opts.filename}]`,
      media_summary: opts.filename,
      related_codes: Array.isArray(opts.relatedCodes) ? opts.relatedCodes : [],
      actions_taken: [{ tool: "research_send_visual_report_wa", status: "executed", summary: opts.filename }],
    });
  }

  return { ok: true, media_id: mediaId, message_id: wamid };
}

export async function sendWhatsAppFileMedia(
  db: any,
  opts: {
    waPhone: string;
    fileBytes: Uint8Array;
    mimeType: string;
    filename: string;
    caption?: string;
    channel: "executive_private" | "finance_private" | "research_team";
    agentKey?: string;
    teamMemberId?: string | null;
    memberName?: string;
    memberRole?: string | null;
  },
): Promise<{ ok: boolean; media_id?: string | null; message_id?: string | null; media_type?: "image" | "document"; error?: string }> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  const targetPhone = normalizeWaPhone(opts.waPhone);
  if (!apiToken || !phoneId || !targetPhone) {
    return { ok: false, error: "WhatsApp API atau nomor tujuan tidak valid." };
  }

  const rawMime = String(opts.mimeType || "application/pdf").split(";")[0].trim().toLowerCase();
  const isImage = rawMime === "image/png" || rawMime === "image/jpeg" || rawMime === "image/webp";
  const uploadMime = isImage ? rawMime : (rawMime || "application/pdf");
  const safeFilename = String(opts.filename || (isImage ? "pilark-document.png" : "pilark-document.pdf")).trim();

  // 1. Upload file bytes to Meta WhatsApp Cloud API Media endpoint
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", uploadMime);
  form.append("file", new Blob([opts.fileBytes], { type: uploadMime }), safeFilename);

  let uploadRes: Response;
  let uploadJson: any = {};
  try {
    uploadRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}` },
      body: form,
    });
    uploadJson = await uploadRes.json().catch(() => ({}));
  } catch (err) {
    return { ok: false, error: `Meta media upload network error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!uploadRes.ok || !uploadJson?.id) {
    const diag = diagnoseMetaError(uploadJson, "Meta file upload failed");
    return { ok: false, error: diag.user_message };
  }

  const mediaId = String(uploadJson.id);
  const cleanCaption = sanitizeWhatsAppText(String(opts.caption || "")).slice(0, 1000);
  const waMsgType: "image" | "document" = isImage ? "image" : "document";

  const payload = isImage
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: targetPhone,
        type: "image",
        image: { id: mediaId, ...(cleanCaption ? { caption: cleanCaption } : {}) },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: targetPhone,
        type: "document",
        document: {
          id: mediaId,
          filename: safeFilename,
          ...(cleanCaption ? { caption: cleanCaption } : {}),
        },
      };

  let msgRes: Response;
  let msgJson: any = {};
  try {
    msgRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    msgJson = await msgRes.json().catch(() => ({}));
  } catch (err) {
    return { ok: false, error: `Meta file send network error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!msgRes.ok) {
    const diag = diagnoseMetaError(msgJson, "Meta rejected WhatsApp file message");
    return { ok: false, media_id: mediaId, error: diag.user_message };
  }

  const wamid = msgJson?.messages?.[0]?.id ?? null;

  if (opts.channel === "executive_private") {
    await db.from("executive_whatsapp_private_messages").insert({
      wa_id: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      agent_key: opts.agentKey || "finance",
      message_type: waMsgType,
      message_text: cleanCaption || `[Dokumen: ${safeFilename}]`,
      delivery_status: "sent",
      raw_payload: { delivered_via: `executive_private_${waMsgType}`, media_id: mediaId, filename: safeFilename },
    });
  } else if (opts.channel === "finance_private") {
    await db.from("finance_whatsapp_private_messages").insert({
      wa_id: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      message_kind: "reply",
      message_type: waMsgType,
      message_text: cleanCaption || `[Dokumen: ${safeFilename}]`,
      delivery_status: "sent",
      raw_payload: { delivered_via: `finance_private_${waMsgType}`, media_id: mediaId, filename: safeFilename },
    });
  } else {
    await db.from("research_wa_messages").insert({
      team_member_id: opts.teamMemberId ?? null,
      member_name: opts.memberName || "R&D Team",
      member_role: opts.memberRole ?? null,
      wa_phone: targetPhone,
      wa_message_id: wamid,
      direction: "outbound",
      message_type: waMsgType,
      message_text: cleanCaption || `[Dokumen: ${safeFilename}]`,
      media_summary: safeFilename,
    });
  }

  return { ok: true, media_id: mediaId, message_id: wamid, media_type: waMsgType };
}

export interface MetaErrorDiagnosis {
  code: number | null;
  subcode: number | null;
  type: string | null;
  fbtrace_id: string | null;
  raw_message: string;
  user_message: string;
  category:
    | "api_access_blocked"
    | "token_expired"
    | "permission_denied"
    | "window_expired"
    | "template_error"
    | "recipient_error"
    | "billing_or_limit"
    | "config_missing"
    | "unknown";
  action_steps: string[];
}

export function diagnoseMetaError(result: any, fallbackMessage = "Meta rejected the WhatsApp request."): MetaErrorDiagnosis {
  const err = result?.error ?? {};
  const code = typeof err.code === "number" ? err.code : null;
  const subcode = typeof err.error_subcode === "number" ? err.error_subcode : null;
  const type = err.type ? String(err.type) : null;
  const fbtrace_id = err.fbtrace_id ? String(err.fbtrace_id) : null;
  const raw_message = String(err.message || fallbackMessage);
  const details = err?.error_data?.details ? String(err.error_data.details) : "";

  if (code === 200 && subcode === 5258005) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "api_access_blocked",
      user_message:
        "Meta memblokir akses API pada Meta App / akun developer PILARK (Meta 200 / subcode 5258005 — API access blocked). Ini pembatasan dari sisi platform Meta, bukan bug kode aplikasi.",
      action_steps: [
        "Buka Meta for Developers (developers.facebook.com/apps) dengan akun Facebook admin dan selesaikan verifikasi / Confirm Account bila diminta.",
        "Periksa Meta Business Support Home (business.facebook.com/business-support-home) untuk melihat restriction / BlockAccess pada akun pribadi, Business Portfolio, atau WhatsApp Business Account.",
        "Pastikan Business Portfolio memiliki admin aktif, Business Verification tidak tertahan, dan metode pembayaran aktif di WhatsApp Manager.",
        "Jika sudah dibuka atau Anda mengganti System User token permanen, perbarui secret WHATSAPP_ACCESS_TOKEN di Supabase Edge Functions.",
      ],
    };
  }

  if (code === 200) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "api_access_blocked",
      user_message: `Akses Meta WhatsApp Cloud API diblokir (Meta 200${subcode ? " / " + subcode : ""}): ${raw_message}`,
      action_steps: [
        "Periksa status Meta App dan Business Support Home untuk pembatasan atau verifikasi akun yang tertunda.",
        "Pastikan System User memiliki Full Control pada App dan WhatsApp Business Account serta permission whatsapp_business_messaging.",
      ],
    };
  }

  if (code === 190) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "token_expired",
      user_message:
        "WHATSAPP_ACCESS_TOKEN sudah kedaluwarsa atau dicabut oleh Meta (Meta 190). Buat Permanent System User Token di Meta Business Settings lalu perbarui secret WHATSAPP_ACCESS_TOKEN di Supabase.",
      action_steps: [
        "Buka business.facebook.com → Settings → Users → System Users.",
        "Generate token baru dengan izin whatsapp_business_messaging dan whatsapp_business_management (expiration: Never).",
        "Update secret WHATSAPP_ACCESS_TOKEN di Supabase Edge Functions.",
      ],
    };
  }

  if (code === 10) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "permission_denied",
      user_message:
        "Token WhatsApp tidak memiliki izin mengirim pesan (Meta 10). Pastikan System User diberi akses penuh ke WhatsApp Business Account dan permission whatsapp_business_messaging.",
      action_steps: [
        "Periksa asset assignment System User pada WhatsApp Business Account di Meta Business Settings.",
        "Generate ulang token dengan scope whatsapp_business_messaging dan whatsapp_business_management.",
      ],
    };
  }

  if (code === 131047) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "window_expired",
      user_message:
        "Jendela layanan 24 jam sudah berakhir sejak pesan terakhir pelanggan (Meta 131047). Gunakan mode 'Template Message' yang disetujui Meta untuk menghubungi pelanggan kembali.",
      action_steps: [
        "Klik tab 'Template Message' di composer WhatsApp Center untuk mengirim template yang disetujui (mis. pilark_sales_intro atau hello_world).",
        "Setelah pelanggan membalas, jendela chat bebas 24 jam akan terbuka kembali secara otomatis.",
      ],
    };
  }

  if (code === 132000 || code === 132001 || code === 132005 || code === 132012) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "template_error",
      user_message:
        code === 132001
          ? "Template pesan tidak ditemukan atau belum disetujui pada bahasa tersebut (Meta 132001). Periksa nama template & kode bahasa di WhatsApp Manager."
          : `Parameter template WhatsApp tidak sesuai dengan template yang disetujui (Meta ${code}). ${details || raw_message}`,
      action_steps: [
        "Verifikasi nama template dan kode bahasa (mis. en_US atau id) di WhatsApp Manager → Message Templates.",
        "Pastikan jumlah variabel body sesuai dengan placeholder {{1}}, {{2}}, dst.",
      ],
    };
  }

  if (code === 131030) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "recipient_error",
      user_message:
        "Nomor tujuan belum masuk daftar nomor uji (Meta 131030). Meta App masih di Development Mode atau nomor perlu ditambahkan ke Allowed List.",
      action_steps: [
        "Tambahkan nomor tujuan di Meta Developer Console → WhatsApp → API Setup, atau alihkan App ke Live Mode.",
      ],
    };
  }

  if (code === 131026) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "recipient_error",
      user_message:
        "WhatsApp tidak dapat mengirim ke nomor ini (Meta 131026). Pastikan nomor aktif di WhatsApp dan menggunakan format internasional (mis. 62811...).",
      action_steps: [
        "Periksa format nomor internasional tanpa tanda '+' atau spasi di awal.",
      ],
    };
  }

  if (code === 131042 || code === 131048 || code === 131049 || code === 131056) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "billing_or_limit",
      user_message:
        code === 131042
          ? "Pengiriman gagal karena masalah metode pembayaran di WhatsApp Business Account (Meta 131042). Tambahkan/perbaiki kartu pembayaran di Meta Billing."
          : `Meta membatasi pengiriman pesan ini (Meta ${code}): ${details || raw_message}`,
      action_steps: [
        "Periksa Meta Business Settings → Billing & Payments dan kualitas nomor di WhatsApp Manager.",
      ],
    };
  }

  return {
    code,
    subcode,
    type,
    fbtrace_id,
    raw_message,
    category: "unknown",
    user_message: details ? `${raw_message} — ${details}` : raw_message,
    action_steps: [],
  };
}
