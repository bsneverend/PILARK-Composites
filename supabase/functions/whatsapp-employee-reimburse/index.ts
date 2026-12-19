// ============================================================================
// PILARK Finance — WhatsApp Employee Reimbursement Auto-OCR & Expense Center Draft
// ============================================================================
// Triggered internally by whatsapp-webhook whenever an active employee registered
// in public.employee_whatsapp_directory sends a receipt photo/PDF or message
// to PILARK's official WhatsApp number.
//
// - Downloads receipt media from Meta Cloud API
// - Stores original receipt in Supabase Storage bucket "accounting-ai"
// - Extracts structured bill fields via Gemini Vision OCR
// - Auto-creates a Draft row in public.odoo_transaction_inputs (Expense Center)
// - Sends a clean plain-text confirmation reply as CLARA (Finance & Accounting)
// - Logs full audit trail exclusively in public.employee_reimbursement_wa_logs
//   (completely separated from customer WhatsApp Center)
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { encodeBase64 } from "https://deno.land/std@0.224.0/encoding/base64.ts";
import {
  WA_CORS_HEADERS,
  getFinanceManagerConfig,
  getWhatsAppConfig,
  jsonResponse,
  normalizeWaPhone,
  sanitizeWhatsAppText,
  sendPrivateFinanceWhatsApp,
} from "../_shared/whatsapp.ts";

const VISION_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3-flash-preview",
  "gemini-flash-latest",
];

function todayWibIso(): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date());
}

function formatIdr(n: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(n || 0));
}

function extFromMime(mime: string, fallbackName = ""): string {
  const m = String(mime || "").toLowerCase();
  if (m.includes("pdf")) return "pdf";
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("heic")) return "heic";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  const match = fallbackName.match(/\.([a-zA-Z0-9]{2,5})$/);
  return match ? match[1].toLowerCase() : "jpg";
}

function isSupportedReceipt(msgType: string, mimeType: string, filename: string): boolean {
  if (msgType === "image") return true;
  if (msgType === "document") {
    const m = String(mimeType || "").toLowerCase();
    const f = String(filename || "").toLowerCase();
    return (
      m.startsWith("image/") ||
      m === "application/pdf" ||
      /\.(pdf|jpg|jpeg|png|webp)$/.test(f)
    );
  }
  return false;
}

async function sendEmployeeWaText(
  waPhone: string,
  text: string,
): Promise<{ ok: boolean; wamid: string | null; error?: string }> {
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  if (!apiToken) return { ok: false, wamid: null, error: "WHATSAPP_ACCESS_TOKEN missing" };
  const clean = sanitizeWhatsAppText(text).slice(0, 3900);
  try {
    const res = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizeWaPhone(waPhone),
        type: "text",
        text: { preview_url: false, body: clean },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, wamid: null, error: data?.error?.message || `HTTP ${res.status}` };
    }
    return { ok: true, wamid: data?.messages?.[0]?.id ?? null };
  } catch (err) {
    return { ok: false, wamid: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function downloadMetaMedia(
  mediaId: string,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const { apiToken, graphVersion } = getWhatsAppConfig();
  if (!apiToken) throw new Error("WHATSAPP_ACCESS_TOKEN missing");

  const metaRes = await fetch(`https://graph.facebook.com/${graphVersion}/${mediaId}`, {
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
  const mimeType = String(metaJson.mime_type || binRes.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  return { bytes: new Uint8Array(ab), mimeType };
}

async function extractReceiptWithGemini(
  base64Data: string,
  mimeType: string,
  caption: string,
): Promise<Record<string, unknown>> {
  const apiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  if (!apiKey) {
    return {
      document_date: todayWibIso(),
      vendor_name: null,
      document_number: null,
      total_amount: 0,
      currency: "IDR",
      expense_category: "other",
      description: caption || "Reimbursement receipt (OCR key unavailable)",
      confidence: "low",
    };
  }

  const prompt =
    `You are an Indonesian corporate accounting receipt OCR engine for PILARK Composites.\n` +
    `Extract structured expense fields from the attached receipt image or PDF invoice.\n` +
    (caption ? `Employee WhatsApp caption: "${caption}"\n` : "") +
    `Return ONLY valid JSON with these exact keys:\n` +
    `{\n` +
    `  "is_financial_receipt": true | false (set false if the image is NOT a financial receipt/bill/invoice/payment proof, e.g. a dashboard/Gantt/app/chat screenshot, selfie, product photo, or document with no payment/expense transaction),\n` +
    `  "document_date": "YYYY-MM-DD or null if unreadable",\n` +
    `  "vendor_name": "merchant/store/provider name or null",\n` +
    `  "document_number": "receipt/invoice number or null",\n` +
    `  "total_amount": number (grand total paid in IDR as plain number without currency symbol or separators; 0 if unreadable),\n` +
    `  "currency": "IDR",\n` +
    `  "expense_category": "one of: meal, travel, hotel, fuel, office, utility, professional, other",\n` +
    `  "description": "concise Indonesian description of items/purpose combining receipt content and employee caption if relevant (max 180 chars)",\n` +
    `  "accounting_hint": "short accounting classification hint",\n` +
    `  "confidence": "high | medium | low"\n` +
    `}\n` +
    `Important: For Indonesian receipts, dots like 125.000 mean 125000 (one hundred twenty-five thousand), NOT 125.`;

  const errors: string[] = [];
  for (const model of VISION_MODELS) {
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
                  { inline_data: { mime_type: mimeType, data: base64Data } },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
            },
          }),
          signal: AbortSignal.timeout(25000),
        },
      );
      if (!res.ok) {
        const errSnippet = (await res.text().catch(() => "")).slice(0, 140);
        errors.push(`${model}:${res.status}`);
        console.warn(`Gemini OCR HTTP ${res.status} on ${model}:`, errSnippet);
        continue;
      }
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!rawText) {
        errors.push(`${model}:empty`);
        continue;
      }
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === "object") {
        return { ...(parsed as Record<string, unknown>), ocr_model: model };
      }
    } catch (err) {
      errors.push(`${model}:err`);
      console.warn(`Gemini OCR failed on ${model}:`, err);
    }
  }

  return {
    document_date: todayWibIso(),
    vendor_name: null,
    document_number: null,
    total_amount: 0,
    currency: "IDR",
    expense_category: "other",
    description: caption || "Struk reimburse via WhatsApp (perlu verifikasi manual)",
    confidence: "low",
    ocr_errors: errors,
  };
}

// ============================================================================
// ODOO 20 JSON-2 AUTO-DRAFT HELPER (hr.expense + ir.attachment)
// ============================================================================
async function odooRpc(model: string, method: string, body: Record<string, unknown>): Promise<any> {
  const base = (Deno.env.get("ODOO_URL") || "").replace(/\/$/, "");
  const key = (Deno.env.get("ODOO_API_KEY") || "").trim();
  const dbName = (Deno.env.get("ODOO_DB") || "").trim();
  if (!base || !key) throw new Error("Odoo integration is not configured.");
  const headers: Record<string, string> = {
    Authorization: "bearer " + key,
    "Content-Type": "application/json",
    "User-Agent": "PILARK-WA-Reimburse/1.0",
  };
  if (dbName) headers["X-Odoo-Database"] = dbName;
  const res = await fetch(`${base}/json/2/${model}/${method}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const txt = await res.text();
  let data: any;
  try {
    data = JSON.parse(txt);
  } catch {
    data = { raw: txt };
  }
  if (!res.ok) throw new Error(`Odoo ${res.status}: ${JSON.stringify(data).slice(0, 260)}`);
  return data;
}

function odooRecords(x: any): any[] {
  if (Array.isArray(x)) return x;
  if (Array.isArray(x?.result)) return x.result;
  if (Array.isArray(x?.data)) return x.data;
  if (Array.isArray(x?.records)) return x.records;
  if (x?.result && typeof x.result === "object") return [x.result];
  if (x && typeof x === "object" && !("error" in x)) return [x];
  return [];
}

async function odooSearchRead(
  model: string,
  domain: unknown[],
  fields: string[],
  limit = 100,
  order = "id asc",
): Promise<any[]> {
  const res = await odooRpc(model, "search_read", { domain, fields, limit, order });
  return odooRecords(res);
}

interface OdooExpenseMasters {
  products: Array<{ id: number; name: string; default_code?: string }>;
  expenseAccountId: number;
  employeePayableAccountId: number;
}

async function loadOdooExpenseMasters(): Promise<OdooExpenseMasters> {
  const [products, expAccs, empPayAccs] = await Promise.all([
    odooSearchRead("product.product", [["can_be_expensed", "=", true]], ["id", "name", "default_code"], 100, "id asc"),
    odooSearchRead("account.account", [["code", "=", "66110280"]], ["id", "code", "name"], 5, "id asc"),
    odooSearchRead("account.account", [["code", "=", "21100013"]], ["id", "code", "name"], 5, "id asc"),
  ]);
  const expenseAccountId = Number(expAccs[0]?.id || 0);
  const employeePayableAccountId = Number(empPayAccs[0]?.id || 0);
  if (!products.length) throw new Error("No expensable Odoo product categories found.");
  if (!expenseAccountId) throw new Error("Odoo account 66110280 not found.");
  if (!employeePayableAccountId) throw new Error("Odoo account 21100013 not found.");
  return {
    products: products.map((p: any) => ({
      id: Number(p.id),
      name: String(p.name || ""),
      default_code: p.default_code ? String(p.default_code) : undefined,
    })),
    expenseAccountId,
    employeePayableAccountId,
  };
}

function normStr(s: unknown): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9\s_-]/g, " ");
}

function pickOdooProduct(
  products: Array<{ id: number; name: string }>,
  extracted: Record<string, unknown>,
  description: string,
): { id: number; name: string } {
  const hay = normStr(
    `${extracted.expense_category || ""} ${extracted.accounting_hint || ""} ${extracted.vendor_name || ""} ${description || ""}`,
  );
  const groups: string[][] = [
    ["meal", "food", "dining", "restaurant", "resto", "cafe", "coffee", "bar", "lounge", "kitchen", "bistro", "pizza", "sate", "makan", "minum", "konsumsi", "jamuan", "catering", "entertainment", "beverage"],
    ["travel", "transport", "perjalanan", "transportasi", "taxi", "taksi", "grab", "gojek", "bluebird", "kereta", "whoosh", "tiket", "flight", "pesawat", "tol", "parkir", "fuel", "bensin", "bbm", "solar", "mileage"],
    ["hotel", "accommodation", "penginapan", "akomodasi", "mercure", "pullman", "volume hotel"],
    ["office", "supplies", "stationery", "atk", "print", "cetak", "snapy", "kertas", "perlengkapan", "communication", "telp", "internet"],
  ];

  for (const group of groups) {
    if (group.some((t) => hay.includes(t))) {
      const hit = products.find((p) => group.some((t) => normStr(p.name).includes(t)));
      if (hit) return hit;
    }
  }
  const other = products.find((p) => /other|misc|lain|general|expense/i.test(p.name));
  return other || products[0];
}

async function createOdooExpenseDraft(
  masters: OdooExpenseMasters,
  params: {
    employeeId: number;
    date: string;
    amount: number;
    name: string;
    description: string;
    extracted: Record<string, unknown>;
    attachmentBase64?: string | null;
    attachmentName?: string | null;
    attachmentMime?: string | null;
  },
): Promise<{
  ok: boolean;
  expense_id?: number;
  product_id?: number;
  product_name?: string;
  attachment_id?: number;
  attachment_error?: string | null;
  error?: string;
}> {
  if (!params.employeeId || params.amount <= 0) {
    return { ok: false, error: "Valid Odoo employee_id and positive amount are required." };
  }
  const empRows = odooRecords(
    await odooRpc("hr.employee", "read", {
      ids: [params.employeeId],
      fields: ["id", "name", "company_id", "work_contact_id"],
    }),
  );
  const emp = empRows[0];
  if (!emp) return { ok: false, error: `Odoo employee #${params.employeeId} not found.` };

  const product = pickOdooProduct(masters.products, params.extracted, params.description);

  // Align employee payable account to 21100013 Kewajiban Karyawan (PILARK accounting standard)
  const employeePartnerId = Array.isArray(emp.work_contact_id)
    ? Number(emp.work_contact_id[0])
    : Number(emp.work_contact_id || 0);
  if (employeePartnerId) {
    await odooRpc("res.partner", "write", {
      ids: [employeePartnerId],
      vals: { property_account_payable_id: masters.employeePayableAccountId },
    });
  }

  const vals: Record<string, unknown> = {
    name: String(params.name || params.description || "Expense").slice(0, 255),
    employee_id: params.employeeId,
    product_id: product.id,
    total_amount: params.amount,
    date: params.date,
    payment_mode: "own_account",
    account_id: masters.expenseAccountId,
    description: String(params.description || "").slice(0, 2000),
  };

  const created = await odooRpc("hr.expense", "create", { vals_list: [vals] });
  const expenseId = Array.isArray(created) ? Number(created[0]) : Number(created);
  if (!expenseId) return { ok: false, error: "Odoo did not return an expense ID." };

  let attachmentId = 0;
  let attachmentError: string | null = null;
  if (params.attachmentBase64) {
    try {
      const rawB64 = String(params.attachmentBase64).replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
      if (rawB64) {
        const a = await odooRpc("ir.attachment", "create", {
          vals_list: [
            {
              name: String(params.attachmentName || "Receipt.jpg").slice(0, 255),
              type: "binary",
              raw: rawB64,
              res_model: "hr.expense",
              res_id: expenseId,
              mimetype: String(params.attachmentMime || "image/jpeg").slice(0, 100),
            },
          ],
        });
        attachmentId = Array.isArray(a) ? Number(a[0]) : Number(a);
        if (attachmentId) {
          await odooRpc("hr.expense", "write", {
            ids: [expenseId],
            vals: { message_main_attachment_id: attachmentId },
          });
        }
      }
    } catch (e) {
      attachmentError = e instanceof Error ? e.message : String(e);
    }
  }

  return {
    ok: true,
    expense_id: expenseId,
    product_id: product.id,
    product_name: product.name,
    attachment_id: attachmentId || undefined,
    attachment_error: attachmentError,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: WA_CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const hookSecret = (Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") ?? "").trim();
  const secretKeys = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const reqSecret = (req.headers.get("x-ai-office-webhook-secret") ?? "").trim();
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authorized =
    (hookSecret && reqSecret === hookSecret) ||
    bearer === serviceKey.trim() ||
    secretKeys.includes(bearer);

  if (!authorized) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    const body = await req.json();
    const action = String(body.action || "").trim();

    if (action === "send_employee_update") {
      const waPhone = normalizeWaPhone(body.wa_phone);
      const messageText = sanitizeWhatsAppText(String(body.message || ""));
      if (!waPhone || !messageText) {
        return jsonResponse({ ok: false, error: "wa_phone and message are required" }, 400);
      }
      const { data: empRow } = await db
        .from("employee_whatsapp_directory")
        .select("id, employee_name, wa_phone")
        .eq("wa_phone", waPhone)
        .maybeSingle();

      const empName = String(body.employee_name || empRow?.employee_name || "Karyawan PILARK").trim();
      const sendRes = await sendEmployeeWaText(waPhone, messageText);
      await db.from("employee_reimbursement_wa_logs").insert({
        employee_id: empRow?.id || null,
        employee_name: empName,
        wa_phone: waPhone,
        wa_message_id: sendRes.wamid,
        direction: "outbound",
        message_type: "text",
        caption_or_text: messageText,
        processing_status: sendRes.ok ? "replied" : "error",
        error_message: sendRes.ok ? null : sendRes.error || "WA send failed",
      });
      return jsonResponse({ ok: sendRes.ok, wamid: sendRes.wamid, error: sendRes.error || null });
    }

    if (action === "sync_wa_drafts_to_odoo") {
      const limit = Math.min(Math.max(1, Number(body.limit || 30)), 50);
      const { data: pendingRows, error: qErr } = await db
        .from("odoo_transaction_inputs")
        .select("*")
        .is("odoo_expense_id", null)
        .gt("amount", 0)
        .filter("ai_extracted_data->>source", "eq", "whatsapp_reimburse")
        .order("created_at", { ascending: true })
        .limit(limit);
      if (qErr) return jsonResponse({ ok: false, error: qErr.message }, 500);

      if (!pendingRows || pendingRows.length === 0) {
        return jsonResponse({ ok: true, synced: 0, results: [] });
      }

      const masters = await loadOdooExpenseMasters();
      const results: Array<Record<string, unknown>> = [];

      for (const row of pendingRows) {
        try {
          const empId = Number(row.expense_employee_id || 0);
          if (!empId) {
            results.push({ id: row.id, ok: false, error: "expense_employee_id missing" });
            continue;
          }
          let attB64: string | null = null;
          let attMime = "image/jpeg";
          if (row.receipt_path) {
            const dl = await db.storage.from("accounting-ai").download(row.receipt_path);
            if (!dl.error && dl.data) {
              const ab = await dl.data.arrayBuffer();
              attB64 = encodeBase64(new Uint8Array(ab));
              attMime = dl.data.type || "image/jpeg";
            }
          }
          const extracted = row.ai_extracted_data && typeof row.ai_extracted_data === "object" ? row.ai_extracted_data : {};
          const odooRes = await createOdooExpenseDraft(masters, {
            employeeId: empId,
            date: String(row.transaction_date || todayWibIso()).slice(0, 10),
            amount: Number(row.amount || 0),
            name: String(row.description || "Reimbursement").replace(/^\[Via WA\]\s*/i, ""),
            description: String(row.description || "Reimbursement via WhatsApp"),
            extracted,
            attachmentBase64: attB64,
            attachmentName: row.receipt_name || "Receipt.jpg",
            attachmentMime: attMime,
          });
          if (!odooRes.ok || !odooRes.expense_id) {
            await db
              .from("odoo_transaction_inputs")
              .update({ error_message: odooRes.error || "Odoo sync failed", updated_at: new Date().toISOString() })
              .eq("id", row.id);
            results.push({ id: row.id, ok: false, error: odooRes.error });
            continue;
          }
          await db
            .from("odoo_transaction_inputs")
            .update({
              status: "draft",
              expense_product_id: odooRes.product_id || null,
              odoo_expense_id: odooRes.expense_id,
              odoo_expense_state: "draft",
              odoo_state: "draft",
              rule_code: `ODOO_EXPENSE_${String(row.beneficiary_role || "employee").toUpperCase()}`,
              error_message: odooRes.attachment_error || null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", row.id);
          results.push({
            id: row.id,
            ok: true,
            odoo_expense_id: odooRes.expense_id,
            product: odooRes.product_name,
            attachment_id: odooRes.attachment_id || null,
            amount: Number(row.amount || 0),
          });
        } catch (rowErr) {
          results.push({
            id: row.id,
            ok: false,
            error: rowErr instanceof Error ? rowErr.message : String(rowErr),
          });
        }
      }

      return jsonResponse({
        ok: true,
        total_processed: pendingRows.length,
        synced: results.filter((r) => r.ok).length,
        odoo_categories: masters.products,
        results,
      });
    }

    const logId = String(body.log_id || "").trim();
    const employeeId = body.employee_id ? String(body.employee_id) : null;
    const employeeName = String(body.employee_name || "Karyawan PILARK").trim();
    const waPhone = normalizeWaPhone(body.wa_phone);
    const msgType = String(body.message_type || "text").trim();
    const mediaId = body.media_id ? String(body.media_id) : null;
    const rawFilename = String(body.filename || "").trim();
    const rawMime = String(body.mime_type || "").trim();
    const caption = String(body.caption_or_text || "").trim();
    const quotedWaMessageId = body.quoted_wa_message_id ? String(body.quoted_wa_message_id).trim() : null;

    if (!waPhone) return jsonResponse({ error: "wa_phone is required" }, 400);

    // Fetch latest employee directory mapping (Odoo employee/partner IDs & role)
    let emp: Record<string, any> = {
      id: employeeId,
      employee_name: employeeName,
      wa_phone: waPhone,
      role_type: String(body.role_type || "employee").trim() === "director" ? "director" : "employee",
      odoo_employee_id: Number(body.odoo_employee_id || 0) || null,
      odoo_employee_name: null,
      odoo_partner_id: Number(body.odoo_partner_id || 0) || null,
      odoo_partner_name: null,
    };
    if (employeeId) {
      const { data: empRow } = await db
        .from("employee_whatsapp_directory")
        .select("*")
        .eq("id", employeeId)
        .maybeSingle();
      if (empRow) emp = empRow;
    }

    // --- CASE A: Receipt Photo or PDF Bill attached ---
    if (mediaId && isSupportedReceipt(msgType, rawMime, rawFilename)) {
      if (logId) {
        await db
          .from("employee_reimbursement_wa_logs")
          .update({ processing_status: "processing" })
          .eq("id", logId);
      }

      const { bytes, mimeType } = await downloadMetaMedia(mediaId);
      const ext = extFromMime(mimeType, rawFilename);
      const baseSafe = (rawFilename || `wa-struk-${Date.now()}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, "_");
      const receiptName = baseSafe.includes(".") ? baseSafe : `${baseSafe}.${ext}`;
      const receiptPath = `wa-reimburse/${waPhone}/${Date.now()}-${receiptName}`;

      const { error: upErr } = await db.storage
        .from("accounting-ai")
        .upload(receiptPath, bytes, { upsert: false, contentType: mimeType });
      if (upErr) throw new Error(`Storage upload failed: ${upErr.message}`);

      const b64 = encodeBase64(bytes);
      const extracted = await extractReceiptWithGemini(b64, mimeType, caption);

      const rawDate = String(extracted.document_date || "").trim();
      const txDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayWibIso();
      const vendorName = String(extracted.vendor_name || "").trim();
      const docNo = String(extracted.document_number || "").trim();
      const totalAmount = Math.max(0, Number(extracted.total_amount || 0) || 0);
      const extractedDesc = String(extracted.description || "").trim();
      const category = String(extracted.expense_category || "other").trim();
      const isFinancialReceipt = extracted.is_financial_receipt !== false;

      if (!isFinancialReceipt && totalAmount === 0) {
        if (logId) {
          await db
            .from("employee_reimbursement_wa_logs")
            .update({
              receipt_path: receiptPath,
              receipt_name: receiptName,
              mime_type: mimeType,
              extracted_data: extracted,
              processing_status: "non_receipt",
            })
            .eq("id", logId);
        }
        const politeReply =
          `Halo ${emp.employee_name}, gambar yang barusan dikirim sepertinya bukan struk/nota transaksi keuangan` +
          (extractedDesc ? ` (terbaca sebagai: ${extractedDesc})` : "") +
          `, jadi belum saya masukkan ke Expense Center ya. Kalau memang ingin diajukan reimburse, boleh kirim foto struk/bukti pembayarannya atau tulis nominal & keterangannya di sini.`;
        const sendRes = await sendEmployeeWaText(waPhone, politeReply);
        await db.from("employee_reimbursement_wa_logs").insert({
          employee_id: emp.id || null,
          employee_name: emp.employee_name,
          wa_phone: waPhone,
          wa_message_id: sendRes.wamid,
          direction: "outbound",
          message_type: "text",
          caption_or_text: politeReply,
          processing_status: sendRes.ok ? "replied" : "error",
          error_message: sendRes.ok ? null : sendRes.error || "WA send failed",
        });
        return jsonResponse({ ok: true, mode: "non_receipt_skipped" });
      }

      const roleType = String(emp.role_type || "employee");
      const beneficiaryRole = roleType === "director" ? "director" : "employee";

      const refCode = docNo || `WA-${txDate.replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
      const fullDescParts = [
        vendorName ? vendorName : null,
        extractedDesc || caption || "Reimbursement via WhatsApp",
      ].filter(Boolean);
      const fullDescription = `[Via WA] ${fullDescParts.join(" — ")}`.slice(0, 500);

      const { data: txRow, error: txErr } = await db
        .from("odoo_transaction_inputs")
        .insert({
          input_type: "reimbursement",
          status: "draft",
          transaction_date: txDate,
          reference: refCode,
          description: fullDescription,
          requester_name: emp.employee_name,
          submitted_by_name: emp.employee_name,
          submitted_by_role: roleType,
          beneficiary_role: beneficiaryRole,
          beneficiary_name: emp.odoo_partner_name || emp.employee_name,
          beneficiary_partner_id: emp.odoo_partner_id || null,
          partner_name: emp.odoo_partner_name || emp.employee_name,
          partner_id: emp.odoo_partner_id || null,
          expense_employee_id: emp.odoo_employee_id || null,
          amount: totalAmount,
          currency_code: "IDR",
          rule_code: `WA_REIMBURSEMENT_${beneficiaryRole.toUpperCase()}`,
          rule_explanation: `Diajukan via WhatsApp oleh ${emp.employee_name} dan di-scan otomatis oleh Clara (AI OCR).`,
          receipt_path: receiptPath,
          receipt_name: receiptName,
          ai_extracted_data: {
            source: "whatsapp_reimburse",
            wa_log_id: logId || null,
            wa_phone: waPhone,
            employee_directory_id: emp.id || null,
            caption: caption || null,
            ...extracted,
          },
        })
        .select("id")
        .single();
      if (txErr) throw new Error(`Expense Center insert failed: ${txErr.message}`);

      // Automatically push into Odoo Expenses as Draft (with original receipt attached!)
      let odooExpenseId: number | null = null;
      let odooProductName: string | null = null;
      let odooSyncError: string | null = null;
      if (Number(emp.odoo_employee_id || 0) > 0 && totalAmount > 0) {
        try {
          const masters = await loadOdooExpenseMasters();
          const odooRes = await createOdooExpenseDraft(masters, {
            employeeId: Number(emp.odoo_employee_id),
            date: txDate,
            amount: totalAmount,
            name: fullDescription.replace(/^\[Via WA\]\s*/i, ""),
            description: fullDescription,
            extracted,
            attachmentBase64: b64,
            attachmentName: receiptName,
            attachmentMime: mimeType,
          });
          if (odooRes.ok && odooRes.expense_id) {
            odooExpenseId = odooRes.expense_id;
            odooProductName = odooRes.product_name || null;
            await db
              .from("odoo_transaction_inputs")
              .update({
                status: "draft",
                expense_product_id: odooRes.product_id || null,
                odoo_expense_id: odooRes.expense_id,
                odoo_expense_state: "draft",
                odoo_state: "draft",
                rule_code: `ODOO_EXPENSE_${beneficiaryRole.toUpperCase()}`,
                error_message: odooRes.attachment_error || null,
                updated_at: new Date().toISOString(),
              })
              .eq("id", txRow.id);
          } else {
            odooSyncError = odooRes.error || "Odoo draft creation returned no ID";
            await db
              .from("odoo_transaction_inputs")
              .update({ error_message: odooSyncError, updated_at: new Date().toISOString() })
              .eq("id", txRow.id);
          }
        } catch (odooErr) {
          odooSyncError = odooErr instanceof Error ? odooErr.message : String(odooErr);
          console.warn("Auto Odoo Expense Draft creation failed (saved in Expense Center):", odooSyncError);
          await db
            .from("odoo_transaction_inputs")
            .update({ error_message: odooSyncError, updated_at: new Date().toISOString() })
            .eq("id", txRow.id);
        }
      }

      if (logId) {
        await db
          .from("employee_reimbursement_wa_logs")
          .update({
            receipt_path: receiptPath,
            receipt_name: receiptName,
            mime_type: mimeType,
            transaction_input_id: txRow.id,
            extracted_data: {
              ...extracted,
              reference: refCode,
              transaction_date: txDate,
              total_amount: totalAmount,
              expense_category: category,
              odoo_expense_id: odooExpenseId,
              odoo_product_name: odooProductName,
            },
            processing_status: "draft_created",
            error_message: odooSyncError,
          })
          .eq("id", logId);
      }

      const odooLine = odooExpenseId
        ? `• Status Odoo: Draft Expense #${odooExpenseId}${odooProductName ? ` (${odooProductName})` : ""}\n`
        : `• Status: Draft di Expense Center (menunggu review Finance)\n`;

      const replyText =
        `Halo ${emp.employee_name}, terima kasih. Struk reimburse Anda sudah saya terima dan otomatis tercatat sebagai draft di ${odooExpenseId ? "Odoo Expenses & Expense Center" : "Expense Center"} PILARK:\n\n` +
        `• Tanggal: ${txDate}\n` +
        `• Merchant: ${vendorName || "Perlu verifikasi"}\n` +
        `• Nominal: ${totalAmount > 0 ? formatIdr(totalAmount) : "Belum terbaca (akan dicek Finance)"}\n` +
        `• Referensi: ${refCode}\n` +
        odooLine +
        `• Keterangan: ${extractedDesc || caption || "Reimbursement"}\n\n` +
        `Tim Finance & Accounting akan segera meninjau dan memproses pengajuan Anda di Odoo. Jika ada tambahan keterangan atau koreksi nominal, silakan balas langsung di chat ini.\n\n` +
        `Salam, Clara — Divisi Finance & Accounting PILARK Composites`;

      const sendRes = await sendEmployeeWaText(waPhone, replyText);
      await db.from("employee_reimbursement_wa_logs").insert({
        employee_id: emp.id || null,
        employee_name: emp.employee_name,
        wa_phone: waPhone,
        wa_message_id: sendRes.wamid,
        direction: "outbound",
        message_type: "text",
        caption_or_text: replyText,
        transaction_input_id: txRow.id,
        processing_status: sendRes.ok ? "replied" : "error",
        error_message: sendRes.ok ? null : sendRes.error || "WA send failed",
      });

      return jsonResponse({
        ok: true,
        mode: odooExpenseId ? "odoo_draft_created" : "receipt_draft_created",
        transaction_input_id: txRow.id,
        odoo_expense_id: odooExpenseId,
        amount: totalAmount,
      });
    }

    // --- CASE B: Smart AI Employee Text Handler (quoted reply, delete own draft, edit own draft, status, Q&A) ---
    let quotedTxId: string | null = null;
    if (quotedWaMessageId) {
      const { data: qLog } = await db
        .from("employee_reimbursement_wa_logs")
        .select("transaction_input_id")
        .eq("wa_message_id", quotedWaMessageId)
        .eq("wa_phone", waPhone)
        .maybeSingle();
      if (qLog?.transaction_input_id) {
        quotedTxId = String(qLog.transaction_input_id);
      }
    }

    // Load this employee's recent WA reimbursement records (strictly scoped to this employee)
    const { data: empTxs } = await db
      .from("odoo_transaction_inputs")
      .select("id, transaction_date, reference, description, amount, status, odoo_expense_id, odoo_expense_state, created_at, ai_extracted_data")
      .eq("requester_name", emp.employee_name)
      .filter("ai_extracted_data->>source", "eq", "whatsapp_reimburse")
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .limit(10);

    const recentList = Array.isArray(empTxs) ? empTxs : [];
    const quotedTx = quotedTxId ? recentList.find((t: any) => t.id === quotedTxId) || null : null;

    // Load recent 8 WhatsApp messages between this employee and Clara for true multi-turn human memory
    const { data: recentChatRows } = await db
      .from("employee_reimbursement_wa_logs")
      .select("direction, caption_or_text, receipt_name, processing_status, created_at")
      .eq("wa_phone", waPhone)
      .order("created_at", { ascending: false })
      .limit(8);

    const recentDialogue = (recentChatRows || [])
      .reverse()
      .map((r: any) => ({
        from: r.direction === "inbound" ? emp.employee_name : "Clara",
        text: String(r.caption_or_text || (r.receipt_name ? `[File: ${r.receipt_name}]` : "")).slice(0, 260),
      }));

    // Ask Gemini 3.x to classify the employee's intent naturally with full conversation context
    const apiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    let aiDecision: Record<string, unknown> = {
      intent: "general_reply",
      target_transaction_id: quotedTx?.id || null,
      reply_text: null,
    };

    if (apiKey && caption) {
      const compactRecords = recentList.map((t: any, idx: number) => ({
        index: idx + 1,
        id: t.id,
        is_quoted: quotedTx?.id === t.id,
        date: t.transaction_date,
        amount: Number(t.amount || 0),
        reference: t.reference,
        description: String(t.description || "").slice(0, 140),
        status: t.odoo_expense_state || t.status,
        odoo_expense_id: t.odoo_expense_id,
      }));

      const intentPrompt =
        `Kamu adalah Clara, Finance Controller dari Divisi Finance & Accounting PT Panca Integra Laguna Reksa (PILARK Composites), sedang chat WhatsApp langsung dengan rekan kerja "${emp.employee_name}".\n` +
        `GAYA BICARA (WAJIB): Bicara persis seperti rekan kerja manusia asli di kantor — ramah, luwes, hangat, tanggap, tidak kaku, tidak seperti robot atau template. Pahami bahasa santai/singkatan/typo ("yg kmrn", "catetan", "hapus yg ini"). DILARANG memakai tanda bintang Markdown (** atau *) atau kalimat klise AI.\n` +
        `ATURAN HAPUS/UBAH: Kamu hanya boleh langsung menghapus/mengubah pengajuan jika di Odoo statusnya masih "draft". Jika sudah di-approve/diproses, kamu wajib minta izin dulu ke Finance Manager. PENTING: Tetap klasifikasikan permintaan hapus sebagai "delete_own_draft" dan permintaan ubah/revisi sebagai "update_own_draft" (berapa pun statusnya di daftar), karena server akan mengecek status live Odoo dan otomatis menghubungi Finance Manager bila sudah non-draft.\n\n` +
        `Riwayat chat terakhir:\n${JSON.stringify(recentDialogue)}\n\n` +
        `Pesan terbaru dari ${emp.employee_name}: "${caption}"\n` +
        (quotedTx
          ? `Karyawan ME-REPLY/QUOTE langsung pada struk ini: ${JSON.stringify(compactRecords.find((r) => r.is_quoted))}\n`
          : "") +
        `Daftar pengajuan reimburse terbaru milik ${emp.employee_name} (terbaru di atas): ${JSON.stringify(compactRecords)}\n\n` +
        `Tentukan maksud karyawan dan balas HANYA dalam JSON valid dengan key persis ini:\n` +
        `{\n` +
        `  "intent": "delete_own_draft | update_own_draft | check_status | general_reply",\n` +
        `  "target_transaction_id": "UUID persis dari daftar di atas (utamakan is_quoted=true bila di-reply, atau index 1 bila karyawan bilang 'yang terakhir'/'terbaru'), atau null",\n` +
        `  "new_amount": number atau null (hanya jika karyawan mengoreksi nominal),\n` +
        `  "new_date": "YYYY-MM-DD" atau null (hanya jika karyawan mengoreksi tanggal),\n` +
        `  "new_note": string atau null (catatan tambahan atau keterangan revisi bila update_own_draft),\n` +
        `  "reply_text": "Balasan WhatsApp natural seperti manusia sungguhan dalam Bahasa Indonesia (TANPA ** atau *), hangat, interaktif, ringkas, dan menjawab langsung pertanyaan/pesan karyawan"\n` +
        `}`;

      for (const model of VISION_MODELS) {
        try {
          const gRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: intentPrompt }] }],
                generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
              }),
              signal: AbortSignal.timeout(18000),
            },
          );
          if (!gRes.ok) continue;
          const gJson = await gRes.json();
          const txt = gJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          if (!txt) continue;
          const parsed = JSON.parse(txt.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
          if (parsed && typeof parsed === "object") {
            aiDecision = parsed as Record<string, unknown>;
            break;
          }
        } catch (e) {
          console.warn(`Employee intent classification failed on ${model}:`, e);
        }
      }
    }

    const intent = String(aiDecision.intent || "general_reply").trim();
    const targetId = String(quotedTx?.id || aiDecision.target_transaction_id || "").trim();
    const targetTx = targetId ? recentList.find((t: any) => t.id === targetId) || null : null;

    // Helper: Escalate non-draft (already approved/submitted/posted) delete or update request to Finance Manager via Private WA
    const escalateNonDraftToFinanceManager = async (opts: {
      requestedAction: "delete" | "update";
      odooId: number;
      liveState: string;
      tx: any;
      odooVals?: Record<string, unknown>;
      newAmount?: number;
      newDate?: string;
      newDescription?: string;
      noteText?: string;
    }) => {
      const { name: managerName, phone: managerPhone } = getFinanceManagerConfig();
      const cleanDesc = String(opts.tx.description || "Reimbursement").replace(/^\[Via WA\]\s*/i, "");
      const amountFmt = formatIdr(Number(opts.tx.amount || 0));
      const code = `FIN-${Math.floor(1000 + Math.random() * 9000)}`;
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const actionLabel = opts.requestedAction === "update" ? "ubah/koreksi" : "hapus";

      await db.from("finance_odoo_private_confirmations").insert({
        confirmation_code: code,
        requested_by_wa_id: managerPhone || null,
        model: "hr.expense",
        action_type: opts.requestedAction === "update" ? "write_record" : "unlink_record",
        record_ids: opts.odooId > 0 ? [opts.odooId] : [],
        vals: {
          method_name: null,
          vals: opts.odooVals || {},
          escalation_context: {
            source: "employee_wa_escalation",
            requested_action: opts.requestedAction,
            employee_name: emp.employee_name,
            employee_wa_phone: waPhone,
            transaction_input_id: opts.tx.id,
            current_odoo_state: opts.liveState,
            description: cleanDesc,
            amount: Number(opts.tx.amount || 0),
            employee_message: caption,
            new_amount: opts.newAmount ?? null,
            new_date: opts.newDate ?? null,
            new_description: opts.newDescription ?? null,
          },
        },
        summary_text: `Permintaan ${actionLabel} dari ${emp.employee_name} untuk Expense #${opts.odooId} (${cleanDesc}, ${amountFmt}) yang sudah berstatus "${opts.liveState}" di Odoo.`,
        status: "pending",
        expires_at: expiresAt,
      });

      const fmMsg =
        `Halo ${managerName}, izin minta persetujuan sebentar ya Bu.\n\n` +
        `${emp.employee_name} barusan chat saya minta ${actionLabel} pengajuan reimburse Expense #${opts.odooId} (${cleanDesc}, ${amountFmt}, tgl ${opts.tx.transaction_date}) dengan pesan: "${caption.slice(0, 220)}".\n` +
        (opts.requestedAction === "update" && opts.noteText
          ? `Usulan perubahannya: Nominal ${formatIdr(Number(opts.newAmount || opts.tx.amount || 0))}, Tanggal ${opts.newDate || opts.tx.transaction_date}, Catatan: ${opts.noteText}.\n`
          : "") +
        `Karena di Odoo statusnya sudah "${opts.liveState}" (bukan draft lagi), saya belum berani ${actionLabel} sendiri tanpa izin Ibu.\n\n` +
        `Kalau Ibu izinkan saya bantu ${actionLabel} di Odoo, cukup balas "oke" atau "setuju" aja ya Bu — atau balas "jangan" kalau tidak disetujui (ref: ${code}).`;

      const fmRes = await sendPrivateFinanceWhatsApp(db, {
        messageKind: "reminder",
        message: fmMsg,
      });

      const stateLabel =
        opts.liveState === "approved"
          ? "sudah di-approve"
          : opts.liveState === "done" || opts.liveState === "posted"
            ? "sudah diposting/diproses"
            : `sudah berstatus "${opts.liveState}"`;

      const empMsg = fmRes.ok
        ? `Halo ${emp.employee_name}, saya barusan cek di Odoo — pengajuan "${cleanDesc}" (${amountFmt}, Expense #${opts.odooId}) ${stateLabel} (bukan draft lagi), jadi saya tidak bisa langsung ${actionLabel} sendiri.\n\nSaya sudah langsung hubungi ${managerName} untuk minta izin terlebih dahulu ya. Begitu ada persetujuan, langsung saya proses di Odoo dan kabari lagi di sini.`
        : `Halo ${emp.employee_name}, saya barusan cek di Odoo — pengajuan "${cleanDesc}" (${amountFmt}, Expense #${opts.odooId}) ${stateLabel} (bukan draft lagi), jadi saya tidak bisa langsung ${actionLabel} sendiri.\n\nUntuk pengajuan yang sudah di-approve/diproses, harus ada izin dari ${managerName} terlebih dahulu. Boleh tolong koordinasi/konfirmasi ke ${managerName} ya — begitu beliau menyetujui ke saya, langsung saya bantu ${actionLabel} di Odoo.`;

      const sendRes = await sendEmployeeWaText(waPhone, empMsg);
      if (logId) {
        await db
          .from("employee_reimbursement_wa_logs")
          .update({ transaction_input_id: opts.tx.id, processing_status: "replied" })
          .eq("id", logId);
      }
      await db.from("employee_reimbursement_wa_logs").insert({
        employee_id: emp.id || null,
        employee_name: emp.employee_name,
        wa_phone: waPhone,
        wa_message_id: sendRes.wamid,
        direction: "outbound",
        message_type: "text",
        caption_or_text: empMsg,
        transaction_input_id: opts.tx.id,
        processing_status: sendRes.ok ? "replied" : "error",
        error_message: sendRes.ok ? null : sendRes.error || null,
      });

      return { ok: true, escalated: true, fm_notified: fmRes.ok, confirmation_code: code, liveState: opts.liveState };
    };

    // --- INTENT 1: DELETE / CANCEL OWN DRAFT ---
    if (intent === "delete_own_draft") {
      if (!targetTx) {
        const notFoundMsg =
          `Halo ${emp.employee_name}, saya belum ketemu draft struk yang dimaksud nih. Boleh tolong reply langsung di foto/PDF struk atau pesan konfirmasi yang mau dihapus ya, biar saya tidak salah hapus.`;
        const sendRes = await sendEmployeeWaText(waPhone, notFoundMsg);
        if (logId) await db.from("employee_reimbursement_wa_logs").update({ processing_status: "replied" }).eq("id", logId);
        await db.from("employee_reimbursement_wa_logs").insert({
          employee_id: emp.id || null,
          employee_name: emp.employee_name,
          wa_phone: waPhone,
          wa_message_id: sendRes.wamid,
          direction: "outbound",
          message_type: "text",
          caption_or_text: notFoundMsg,
          processing_status: sendRes.ok ? "replied" : "error",
          error_message: sendRes.ok ? null : sendRes.error || null,
        });
        return jsonResponse({ ok: true, mode: "delete_target_not_found" });
      }

      // Hard server guardrail: verify live Odoo state is STRICTLY 'draft' before deleting!
      const odooId = Number(targetTx.odoo_expense_id || 0);
      if (odooId > 0) {
        const liveRows = odooRecords(await odooRpc("hr.expense", "read", { ids: [odooId], fields: ["id", "state", "name"] }));
        const liveState = String(liveRows[0]?.state || "").toLowerCase();
        if (liveRows.length > 0 && liveState !== "draft") {
          const escRes = await escalateNonDraftToFinanceManager({
            requestedAction: "delete",
            odooId,
            liveState,
            tx: targetTx,
          });
          return jsonResponse({ ...escRes, mode: "delete_escalated_to_finance_manager" });
        }
        if (liveRows.length > 0) {
          await odooRpc("hr.expense", "unlink", { ids: [odooId] });
        }
      } else {
        const localState = String(targetTx.odoo_expense_state || targetTx.status || "draft").toLowerCase();
        if (!["draft", "error", "needs_review"].includes(localState)) {
          const escRes = await escalateNonDraftToFinanceManager({
            requestedAction: "delete",
            odooId: 0,
            liveState: localState,
            tx: targetTx,
          });
          return jsonResponse({ ...escRes, mode: "delete_escalated_to_finance_manager" });
        }
      }

      const { error: cancelErr } = await db
        .from("odoo_transaction_inputs")
        .update({
          status: "cancelled",
          odoo_expense_id: null,
          odoo_expense_state: "cancelled",
          odoo_state: "cancelled",
          error_message: "Dihapus oleh karyawan via WhatsApp",
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetTx.id);
      if (cancelErr) {
        console.error("Failed to mark odoo_transaction_inputs cancelled:", cancelErr.message);
        throw new Error(`Expense Center cancellation update failed: ${cancelErr.message}`);
      }

      if (logId) {
        await db
          .from("employee_reimbursement_wa_logs")
          .update({ transaction_input_id: targetTx.id, processing_status: "replied" })
          .eq("id", logId);
      }

      const cleanDesc = String(targetTx.description || "Struk reimburse").replace(/^\[Via WA\]\s*/i, "");
      const delReply =
        `Siap ${emp.employee_name}, karena statusnya masih draft, pengajuan ini sudah langsung saya hapus dari ${odooId > 0 ? `Odoo (Draft Expense #${odooId}) dan ` : ""}Expense Center ya:\n\n` +
        `• Tanggal: ${targetTx.transaction_date}\n` +
        `• Nominal: ${formatIdr(Number(targetTx.amount || 0))}\n` +
        `• Keterangan: ${cleanDesc}\n\n` +
        `Kalau mau kirim ulang struk penggantinya, langsung kirim ke sini aja ya.`;

      const sendRes = await sendEmployeeWaText(waPhone, delReply);
      await db.from("employee_reimbursement_wa_logs").insert({
        employee_id: emp.id || null,
        employee_name: emp.employee_name,
        wa_phone: waPhone,
        wa_message_id: sendRes.wamid,
        direction: "outbound",
        message_type: "text",
        caption_or_text: delReply,
        transaction_input_id: targetTx.id,
        processing_status: sendRes.ok ? "replied" : "error",
        error_message: sendRes.ok ? null : sendRes.error || null,
      });
      return jsonResponse({ ok: true, mode: "draft_deleted", transaction_input_id: targetTx.id, deleted_odoo_expense_id: odooId || null });
    }

    // --- INTENT 2: UPDATE / ADD NOTE TO OWN DRAFT ---
    if (intent === "update_own_draft" && targetTx) {
      const newAmount = aiDecision.new_amount != null && Number(aiDecision.new_amount) > 0 ? Number(aiDecision.new_amount) : Number(targetTx.amount || 0);
      const rawNewDate = String(aiDecision.new_date || "").trim();
      const newDate = /^\d{4}-\d{2}-\d{2}$/.test(rawNewDate) ? rawNewDate : String(targetTx.transaction_date);
      const noteText = String(aiDecision.new_note || caption).trim();
      const newDesc = `${String(targetTx.description || "")} | Catatan karyawan: ${noteText}`.slice(0, 600);

      const odooId = Number(targetTx.odoo_expense_id || 0);
      if (odooId > 0) {
        const liveRows = odooRecords(await odooRpc("hr.expense", "read", { ids: [odooId], fields: ["id", "state"] }));
        const liveState = String(liveRows[0]?.state || "").toLowerCase();
        if (liveRows.length > 0 && liveState !== "draft") {
          const escRes = await escalateNonDraftToFinanceManager({
            requestedAction: "update",
            odooId,
            liveState,
            tx: targetTx,
            odooVals: {
              total_amount: newAmount,
              date: newDate,
              name: newDesc.replace(/^\[Via WA\]\s*/i, "").slice(0, 255),
              description: newDesc,
            },
            newAmount,
            newDate,
            newDescription: newDesc,
            noteText,
          });
          return jsonResponse({ ...escRes, mode: "update_escalated_to_finance_manager" });
        }
      } else {
        const localState = String(targetTx.odoo_expense_state || targetTx.status || "draft").toLowerCase();
        if (!["draft", "error", "needs_review"].includes(localState)) {
          const escRes = await escalateNonDraftToFinanceManager({
            requestedAction: "update",
            odooId: 0,
            liveState: localState,
            tx: targetTx,
            newAmount,
            newDate,
            newDescription: newDesc,
            noteText,
          });
          return jsonResponse({ ...escRes, mode: "update_escalated_to_finance_manager" });
        }
      }

      await db
        .from("odoo_transaction_inputs")
        .update({
          amount: newAmount,
          transaction_date: newDate,
          description: newDesc,
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetTx.id);

      if (odooId > 0) {
        await odooRpc("hr.expense", "write", {
          ids: [odooId],
          vals: {
            total_amount: newAmount,
            date: newDate,
            name: newDesc.replace(/^\[Via WA\]\s*/i, "").slice(0, 255),
            description: newDesc,
          },
        });
      }

      if (logId) {
        await db
          .from("employee_reimbursement_wa_logs")
          .update({ transaction_input_id: targetTx.id, processing_status: "note_attached" })
          .eq("id", logId);
      }

      const updReply =
        `Oke ${emp.employee_name}, perubahan pada draft reimburse${odooId > 0 ? ` (Odoo Draft Expense #${odooId})` : ""} sudah saya update ya:\n\n` +
        `• Tanggal: ${newDate}\n` +
        `• Nominal: ${formatIdr(newAmount)}\n` +
        `• Catatan: ${noteText}\n\n` +
        `Kalau ada yang perlu direvisi lagi, kabari aja ya.`;
      const sendRes = await sendEmployeeWaText(waPhone, updReply);
      await db.from("employee_reimbursement_wa_logs").insert({
        employee_id: emp.id || null,
        employee_name: emp.employee_name,
        wa_phone: waPhone,
        wa_message_id: sendRes.wamid,
        direction: "outbound",
        message_type: "text",
        caption_or_text: updReply,
        transaction_input_id: targetTx.id,
        processing_status: sendRes.ok ? "replied" : "error",
        error_message: sendRes.ok ? null : sendRes.error || null,
      });
      return jsonResponse({ ok: true, mode: "draft_updated", transaction_input_id: targetTx.id });
    }

    // --- INTENT 3 & 4: CHECK STATUS OR NATURAL GENERAL REPLY ---
    if (logId) {
      await db
        .from("employee_reimbursement_wa_logs")
        .update({ processing_status: intent === "check_status" ? "replied" : "needs_receipt" })
        .eq("id", logId);
    }

    const fallbackGuide =
      `Halo ${emp.employee_name}, saya Clara dari Divisi Finance & Accounting PILARK Composites.\n\n` +
      `Anda dapat langsung mengirim foto struk atau PDF tagihan untuk otomatis tercatat ke Draft Odoo Expenses, atau membalas (reply) pada struk tertentu jika ingin mengubah keterangan/nominal maupun menghapus draft yang salah input.`;

    const finalReply = sanitizeWhatsAppText(String(aiDecision.reply_text || "")).trim() || fallbackGuide;
    const sendRes = await sendEmployeeWaText(waPhone, finalReply);
    await db.from("employee_reimbursement_wa_logs").insert({
      employee_id: emp.id || null,
      employee_name: emp.employee_name,
      wa_phone: waPhone,
      wa_message_id: sendRes.wamid,
      direction: "outbound",
      message_type: "text",
      caption_or_text: finalReply,
      processing_status: sendRes.ok ? "replied" : "error",
      error_message: sendRes.ok ? null : sendRes.error || null,
    });

    return jsonResponse({ ok: true, mode: intent || "general_reply" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("whatsapp-employee-reimburse error:", msg);
    return jsonResponse({ ok: false, error: msg }, 500);
  }
});
