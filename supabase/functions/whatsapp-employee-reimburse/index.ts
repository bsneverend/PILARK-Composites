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
  getWhatsAppConfig,
  jsonResponse,
  normalizeWaPhone,
  sanitizeWhatsAppText,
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

    const logId = String(body.log_id || "").trim();
    const employeeId = body.employee_id ? String(body.employee_id) : null;
    const employeeName = String(body.employee_name || "Karyawan PILARK").trim();
    const waPhone = normalizeWaPhone(body.wa_phone);
    const msgType = String(body.message_type || "text").trim();
    const mediaId = body.media_id ? String(body.media_id) : null;
    const rawFilename = String(body.filename || "").trim();
    const rawMime = String(body.mime_type || "").trim();
    const caption = String(body.caption_or_text || "").trim();

    if (!waPhone) return jsonResponse({ error: "wa_phone is required" }, 400);

    // Fetch latest employee directory mapping (Odoo employee/partner IDs & role)
    let emp: Record<string, any> = {
      id: employeeId,
      employee_name: employeeName,
      wa_phone: waPhone,
      role_type: "employee",
      odoo_employee_id: null,
      odoo_employee_name: null,
      odoo_partner_id: null,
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
            },
            processing_status: "draft_created",
            error_message: null,
          })
          .eq("id", logId);
      }

      const replyText =
        `Halo ${emp.employee_name}, terima kasih. Struk reimburse Anda sudah saya terima dan otomatis tercatat sebagai draft di Expense Center PILARK:\n\n` +
        `• Tanggal: ${txDate}\n` +
        `• Merchant: ${vendorName || "Perlu verifikasi"}\n` +
        `• Nominal: ${totalAmount > 0 ? formatIdr(totalAmount) : "Belum terbaca (akan dicek Finance)"}\n` +
        `• Referensi: ${refCode}\n` +
        `• Keterangan: ${extractedDesc || caption || "Reimbursement"}\n\n` +
        `Tim Finance & Accounting akan segera meninjau dan memproses pengajuan Anda. Jika ada tambahan keterangan atau koreksi nominal, silakan balas langsung di chat ini.\n\n` +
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
        mode: "receipt_draft_created",
        transaction_input_id: txRow.id,
        amount: totalAmount,
      });
    }

    // --- CASE B: Text-only message (follow-up note on recent draft OR instructions) ---
    const isShortGreeting = /^(halo|hai|hi|hello|p|tes|test|pagi|siang|sore|malam|clara|reimburse|reimbursement)[\s!?.]*$/i.test(caption);
    if (caption && !isShortGreeting) {
      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { data: recentDraftLog } = await db
        .from("employee_reimbursement_wa_logs")
        .select("id, transaction_input_id")
        .eq("wa_phone", waPhone)
        .eq("direction", "inbound")
        .eq("processing_status", "draft_created")
        .not("transaction_input_id", "is", null)
        .gte("created_at", fifteenMinAgo)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recentDraftLog?.transaction_input_id) {
        const { data: existingTx } = await db
          .from("odoo_transaction_inputs")
          .select("id, description, status")
          .eq("id", recentDraftLog.transaction_input_id)
          .maybeSingle();

        if (existingTx?.id && existingTx.status === "draft") {
          const updatedDesc = `${existingTx.description || ""} | Catatan karyawan: ${caption}`.slice(0, 600);
          await db
            .from("odoo_transaction_inputs")
            .update({ description: updatedDesc, updated_at: new Date().toISOString() })
            .eq("id", existingTx.id);

          if (logId) {
            await db
              .from("employee_reimbursement_wa_logs")
              .update({
                transaction_input_id: existingTx.id,
                processing_status: "note_attached",
              })
              .eq("id", logId);
          }

          const noteReply =
            `Baik ${emp.employee_name}, catatan tambahan Anda sudah saya lampirkan ke draft reimburse terbaru di Expense Center. Terima kasih!\n\n` +
            `Salam, Clara — Divisi Finance & Accounting PILARK`;
          const sendRes = await sendEmployeeWaText(waPhone, noteReply);
          await db.from("employee_reimbursement_wa_logs").insert({
            employee_id: emp.id || null,
            employee_name: emp.employee_name,
            wa_phone: waPhone,
            wa_message_id: sendRes.wamid,
            direction: "outbound",
            message_type: "text",
            caption_or_text: noteReply,
            transaction_input_id: existingTx.id,
            processing_status: sendRes.ok ? "replied" : "error",
            error_message: sendRes.ok ? null : sendRes.error || null,
          });
          return jsonResponse({ ok: true, mode: "note_attached", transaction_input_id: existingTx.id });
        }
      }
    }

    // Default guide reply when no receipt image/PDF is attached
    if (logId) {
      await db
        .from("employee_reimbursement_wa_logs")
        .update({ processing_status: "needs_receipt" })
        .eq("id", logId);
    }

    const guideReply =
      `Halo ${emp.employee_name}, saya Clara dari Divisi Finance & Accounting PILARK Composites.\n\n` +
      `Untuk mengajukan reimburse, silakan langsung kirimkan foto struk atau file PDF tagihan ke chat ini (boleh sertakan keterangan singkat di caption). Struk akan otomatis saya scan dan masukkan sebagai draft di Expense Center.\n\n` +
      `Terima kasih!`;
    const sendRes = await sendEmployeeWaText(waPhone, guideReply);
    await db.from("employee_reimbursement_wa_logs").insert({
      employee_id: emp.id || null,
      employee_name: emp.employee_name,
      wa_phone: waPhone,
      wa_message_id: sendRes.wamid,
      direction: "outbound",
      message_type: "text",
      caption_or_text: guideReply,
      processing_status: sendRes.ok ? "replied" : "error",
      error_message: sendRes.ok ? null : sendRes.error || null,
    });

    return jsonResponse({ ok: true, mode: "guide_sent" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("whatsapp-employee-reimburse error:", msg);
    return jsonResponse({ ok: false, error: msg }, 500);
  }
});
