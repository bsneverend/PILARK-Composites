import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  classifyWhatsAppMediaForReimbursement,
  detectExplicitAgentMention,
  downloadMetaWhatsAppMedia,
  findExecutiveByPhone,
  getExecutiveWaDirectory,
  isFinanceManagerPhone,
  isLikelyReimbursementMessage,
  normalizeWaPhone,
  sendPrivateExecutiveWhatsApp,
} from "../_shared/whatsapp.ts";

const VERIFY_TOKEN =
  Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "pilark-wa-hook-verify-2026-10-12-9f4c7b2e";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

async function notifyDirectorOfFinanceManagerIdentityChange(
  db: any,
  reason: string,
  detail: string,
): Promise<void> {
  const wibNow = new Date().toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const plainAlert =
    `Info Keamanan WhatsApp PILARK (${wibNow} WIB): Terdeteksi perubahan identitas/enkripsi WhatsApp pada akun Finance Manager (Ibu Ayu) — kemungkinan reinstall WA, pindah HP, atau perubahan perangkat (${reason}). ${detail} Mohon konfirmasi langsung ke beliau di luar WhatsApp sebelum lanjut kirim data keuangan sensitif.`;

  // 1. Discreet Telegram alert to Director (if configured)
  const tgToken = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
  const tgChat = (Deno.env.get("TELEGRAM_DIRECTOR_CHAT_ID") || "").trim();
  if (tgToken && tgChat) {
    await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: tgChat,
        text: `🔐 ${plainAlert}`,
      }),
    }).catch((e) => console.error("Director Telegram identity alert failed:", e));
  }

  // 2. Discreet private WhatsApp alert to Director (never sent to Finance Manager)
  const directors = getExecutiveWaDirectory().filter((m) => m.role_type === "director" && !isFinanceManagerPhone(m.phone));
  for (const dir of directors) {
    await sendPrivateExecutiveWhatsApp(db, {
      waId: dir.phone,
      agentKey: "coo",
      message: plainAlert,
    }).catch((e) => console.error("Director WA identity alert failed:", e));
  }
}

async function processFinanceManagerIdentitySignals(db: any, value: any): Promise<void> {
  // STRICTLY scoped to Finance Manager (Ibu Ayu) ONLY — ignores all other contacts/employees/customers
  const signals: Array<{
    waId: string;
    eventType: "hash_observed" | "user_changed_number" | "delivery_withheld_137000";
    hash: string | null;
    detail: string;
  }> = [];

  for (const c of value.contacts ?? []) {
    const wa = normalizeWaPhone(c?.wa_id);
    if (!wa || !isFinanceManagerPhone(wa)) continue;
    const h = String(c?.identity_key_hash || "").trim();
    if (h) {
      signals.push({
        waId: wa,
        eventType: "hash_observed",
        hash: h,
        detail: "Inbound contact webhook carried identity_key_hash.",
      });
    }
  }

  for (const m of value.messages ?? []) {
    const wa = normalizeWaPhone(m?.from);
    if (!wa || !isFinanceManagerPhone(wa)) continue;
    const msgHash = String(m?.identity?.hash || "").trim();
    if (msgHash) {
      signals.push({
        waId: wa,
        eventType: "hash_observed",
        hash: msgHash,
        detail: "Inbound message identity.hash observed.",
      });
    }
    if (String(m?.type || "") === "system") {
      const sysType = String(m?.system?.type || "");
      const sysBody = String(m?.system?.body || "Perubahan nomor/perangkat WhatsApp.");
      if (sysType === "user_changed_number" || sysType === "customer_changed_number" || /number|identity|security/i.test(sysType)) {
        signals.push({
          waId: wa,
          eventType: "user_changed_number",
          hash: null,
          detail: `Meta system event (${sysType}): ${sysBody}`,
        });
      }
    }
  }

  for (const s of value.statuses ?? []) {
    const wa = normalizeWaPhone(s?.recipient_id);
    if (!wa || !isFinanceManagerPhone(wa)) continue;
    const stHash = String(s?.recipient_identity_key_hash || "").trim();
    if (stHash) {
      signals.push({
        waId: wa,
        eventType: "hash_observed",
        hash: stHash,
        detail: `Status webhook (${String(s?.status || "")}) carried recipient_identity_key_hash.`,
      });
    }
    if (String(s?.status || "") === "failed" && Array.isArray(s?.errors) && s.errors.some((e: any) => Number(e?.code) === 137000)) {
      signals.push({
        waId: wa,
        eventType: "delivery_withheld_137000",
        hash: null,
        detail: "Meta withheld outbound delivery with error 137000 (Recipient Identity Key Mismatch).",
      });
    }
  }

  if (signals.length === 0) return;

  const nowIso = new Date().toISOString();
  for (const sig of signals) {
    const { data: existing } = await db
      .from("finance_manager_identity_monitor")
      .select("*")
      .eq("wa_id", sig.waId)
      .maybeSingle();

    if (sig.eventType === "hash_observed" && sig.hash) {
      if (!existing || !existing.trusted_identity_key_hash) {
        // Capture initial baseline trusted hash
        await db.from("finance_manager_identity_monitor").upsert({
          wa_id: sig.waId,
          contact_label: "Finance Manager",
          trusted_identity_key_hash: sig.hash,
          last_seen_identity_key_hash: sig.hash,
          status: "trusted",
          first_captured_at: existing?.first_captured_at || nowIso,
          last_verified_at: nowIso,
          updated_at: nowIso,
        });
        await db.from("finance_manager_identity_events").insert({
          wa_id: sig.waId,
          event_type: "baseline_captured",
          previous_hash: null,
          new_hash: sig.hash,
          detail: sig.detail,
        });
      } else if (existing.trusted_identity_key_hash === sig.hash) {
        await db
          .from("finance_manager_identity_monitor")
          .update({
            last_seen_identity_key_hash: sig.hash,
            last_verified_at: nowIso,
            updated_at: nowIso,
          })
          .eq("wa_id", sig.waId);
      } else {
        // MISMATCH DETECTED! Never overwrite trusted_identity_key_hash automatically!
        const alreadyAlertedThisHash = existing.last_seen_identity_key_hash === sig.hash && existing.status === "changed_alert";
        await db
          .from("finance_manager_identity_monitor")
          .update({
            last_seen_identity_key_hash: sig.hash,
            status: "changed_alert",
            change_count: Number(existing.change_count || 0) + (alreadyAlertedThisHash ? 0 : 1),
            last_changed_at: nowIso,
            last_change_reason: "WhatsApp identity_key_hash berubah (reinstall / pindah perangkat)",
            updated_at: nowIso,
          })
          .eq("wa_id", sig.waId);
        if (!alreadyAlertedThisHash) {
          await db.from("finance_manager_identity_events").insert({
            wa_id: sig.waId,
            event_type: "identity_key_changed",
            previous_hash: existing.trusted_identity_key_hash,
            new_hash: sig.hash,
            detail: sig.detail,
          });
          await notifyDirectorOfFinanceManagerIdentityChange(
            db,
            "Kunci enkripsi WhatsApp berubah",
            "Hash identitas perangkat berbeda dari baseline terpercaya sebelumnya.",
          );
        }
      }
    } else if (sig.eventType === "user_changed_number" || sig.eventType === "delivery_withheld_137000") {
      await db.from("finance_manager_identity_monitor").upsert({
        wa_id: sig.waId,
        contact_label: "Finance Manager",
        trusted_identity_key_hash: existing?.trusted_identity_key_hash ?? null,
        last_seen_identity_key_hash: existing?.last_seen_identity_key_hash ?? null,
        status: "changed_alert",
        change_count: Number(existing?.change_count || 0) + 1,
        first_captured_at: existing?.first_captured_at || nowIso,
        last_changed_at: nowIso,
        last_change_reason: sig.detail,
        updated_at: nowIso,
      });
      await db.from("finance_manager_identity_events").insert({
        wa_id: sig.waId,
        event_type: sig.eventType,
        previous_hash: existing?.trusted_identity_key_hash ?? null,
        new_hash: null,
        detail: sig.detail,
      });
      await notifyDirectorOfFinanceManagerIdentityChange(
        db,
        sig.eventType === "user_changed_number" ? "Perubahan nomor WhatsApp" : "Meta error 137000 (Identity Mismatch)",
        sig.detail,
      );
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token === VERIFY_TOKEN && challenge) {
      return new Response(challenge, {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "text/plain" },
      });
    }
    return new Response("Forbidden", { status: 403, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400, headers: corsHeaders });
  }

  if (payload?.object !== "whatsapp_business_account") {
    return new Response("Ignored", { status: 200, headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    console.error("Missing Supabase server environment configuration");
    return new Response("Server configuration error", { status: 500, headers: corsHeaders });
  }
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== "messages") continue;
        const value = change.value ?? {};
        const contacts = value.contacts ?? [];
        const contactByWaId = new Map(contacts.map((c: any) => [String(c.wa_id), c]));

        // Monitor WhatsApp identity/encryption changes EXCLUSIVELY for Finance Manager (Ibu Ayu)
        await processFinanceManagerIdentitySignals(db, value).catch((e) =>
          console.error("Finance Manager identity monitor error:", e),
        );

        for (const message of value.messages ?? []) {
          const waId = String(message.from ?? "");
          if (!waId) continue;

          const msgType = String(message.type ?? "unknown");
          if (msgType === "system") continue;
          const text =
            message.text?.body ??
            message.image?.caption ??
            message.document?.caption ??
            message.video?.caption ??
            message.button?.text ??
            message.interactive?.button_reply?.title ??
            message.interactive?.list_reply?.title ??
            (message.document?.filename ? `Document: ${message.document.filename}` : null);

          const mediaObj = message[msgType];
          const enrichedRaw = {
            ...message,
            filename: message.document?.filename ?? null,
            mime_type: mediaObj?.mime_type ?? null,
          };

          const normalizedSender = normalizeWaPhone(waId);
          const execMember = findExecutiveByPhone(normalizedSender);
          const isFinanceMgr = isFinanceManagerPhone(normalizedSender);

          // Helper to detect receipt photo/PDF attachment
          const isReceiptAttachment =
            Boolean(mediaObj?.id) &&
            (msgType === "image" ||
              (msgType === "document" &&
                (String(mediaObj?.mime_type || "").toLowerCase().startsWith("image/") ||
                  String(mediaObj?.mime_type || "").toLowerCase() === "application/pdf" ||
                  /\.(pdf|jpg|jpeg|png|webp)$/i.test(String(message.document?.filename || "")))));

          // Helper to dispatch any reimbursement message cleanly into Finance -> Expense Center
          const dispatchToExpenseCenter = async (empInfo: {
            id: string | null;
            employee_name: string;
            role_type?: string;
            odoo_employee_id?: number | null;
            odoo_partner_id?: number | null;
          }) => {
            const { data: reimbLog, error: reimbErr } = await db
              .from("employee_reimbursement_wa_logs")
              .upsert(
                {
                  employee_id: empInfo.id,
                  employee_name: empInfo.employee_name,
                  wa_phone: normalizedSender,
                  wa_message_id: message.id ?? null,
                  direction: "inbound",
                  message_type: msgType,
                  caption_or_text: text,
                  media_id: mediaObj?.id ?? null,
                  receipt_name: message.document?.filename ?? null,
                  mime_type: mediaObj?.mime_type ?? null,
                  processing_status: mediaObj?.id ? "processing" : "received",
                },
                { onConflict: "wa_message_id", ignoreDuplicates: true },
              )
              .select("id")
              .maybeSingle();
            if (reimbErr) throw reimbErr;

            if (reimbLog?.id) {
              const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
              const triggerReimb = fetch(`${supabaseUrl}/functions/v1/whatsapp-employee-reimburse`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : { Authorization: `Bearer ${serviceKey}` }),
                },
                body: JSON.stringify({
                  log_id: reimbLog.id,
                  employee_id: empInfo.id,
                  employee_name: empInfo.employee_name,
                  role_type: empInfo.role_type || "employee",
                  odoo_employee_id: empInfo.odoo_employee_id ?? null,
                  odoo_partner_id: empInfo.odoo_partner_id ?? null,
                  wa_phone: normalizedSender,
                  message_type: msgType,
                  media_id: mediaObj?.id ?? null,
                  filename: message.document?.filename ?? null,
                  mime_type: mediaObj?.mime_type ?? null,
                  caption_or_text: text || "",
                  quoted_wa_message_id: message.context?.id ?? null,
                }),
              }).catch((e) => console.error("Employee WA reimbursement trigger error:", e));
              (globalThis as any).EdgeRuntime?.waitUntil?.(triggerReimb);
            }
          };

          // --- PRIORITY 1: Real PILARK Management (Secret Backend Roster & Finance Manager) ---
          // Rule:
          //   • Real receipt photo/PDF (verified by caption OR Gemini Vision) OR reimbursement chat/quoted-reimburse
          //       -> Expense Center (visible in WA Reimburse History)
          //   • Non-receipt screenshots/photos/PDFs (e.g. Gantt schedule, dashboard, product photo, drawing) & all other chats
          //       -> 100% PRIVATE with the active/matching AI Employee (with full Gemini Vision!) — invisible in WhatsApp Center & Expense Center!
          if (execMember || isFinanceMgr) {
            const dispatchManagementExpense = async () => {
              const { data: regEmpRow } = await db
                .from("employee_whatsapp_directory")
                .select("id, employee_name, role_type, odoo_employee_id, odoo_partner_id")
                .eq("wa_phone", normalizedSender)
                .eq("is_active", true)
                .maybeSingle();

              await dispatchToExpenseCenter({
                id: regEmpRow?.id ?? null,
                employee_name:
                  regEmpRow?.employee_name ||
                  execMember?.name ||
                  (Deno.env.get("FINANCE_MANAGER_NAME") || "Management PILARK").trim(),
                role_type: regEmpRow?.role_type || execMember?.role_type || "employee",
                odoo_employee_id: regEmpRow?.odoo_employee_id ?? execMember?.odoo_employee_id ?? null,
                odoo_partner_id: regEmpRow?.odoo_partner_id ?? execMember?.odoo_partner_id ?? null,
              });
            };

            const dispatchManagementPrivate = async (mediaMeta?: {
              mediaId?: string | null;
              mimeType?: string | null;
              filename?: string | null;
              mediaSummary?: string | null;
              mediaBase64?: string | null;
            } | null) => {
              const effectiveText =
                (text && text.trim()) ||
                (mediaMeta?.mediaSummary ? `[Lampiran: ${mediaMeta.mediaSummary}]` : mediaMeta?.mediaId ? "[Lampiran gambar/dokumen]" : "");
              if (!effectiveText && !mediaMeta?.mediaId) return;

              // Determine whether Finance Manager is chatting with Clara (dedicated finance_private_wa) or another AI Employee
              let useDedicatedFinanceChannel = false;
              if (isFinanceMgr) {
                const explicitAgent = detectExplicitAgentMention(text);
                if (explicitAgent && explicitAgent !== "finance") {
                  useDedicatedFinanceChannel = false;
                } else if (explicitAgent === "finance") {
                  useDedicatedFinanceChannel = true;
                } else {
                  const [{ data: sessRow }, { data: pendingOdoo }] = await Promise.all([
                    db
                      .from("executive_whatsapp_sessions")
                      .select("active_agent_key")
                      .eq("wa_id", normalizedSender)
                      .maybeSingle(),
                    db
                      .from("finance_odoo_private_confirmations")
                      .select("id")
                      .eq("status", "pending")
                      .eq("requested_by_wa_id", normalizedSender)
                      .gt("expires_at", new Date().toISOString())
                      .limit(1),
                  ]);
                  const hasPendingOdoo = Array.isArray(pendingOdoo) && pendingOdoo.length > 0;
                  const activeKey = String(sessRow?.active_agent_key || "finance");
                  useDedicatedFinanceChannel = hasPendingOdoo || activeKey === "finance";
                }
              }

              const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";

              if (useDedicatedFinanceChannel) {
                await db
                  .from("executive_whatsapp_sessions")
                  .upsert({ wa_id: normalizedSender, active_agent_key: "finance", updated_at: new Date().toISOString() });

                const { data: privRow, error: privErr } = await db
                  .from("finance_whatsapp_private_messages")
                  .upsert(
                    {
                      wa_id: normalizedSender,
                      wa_message_id: message.id ?? null,
                      direction: "inbound",
                      message_kind: "reply",
                      message_type: msgType,
                      message_text: effectiveText,
                      delivery_status: "received",
                      raw_payload: enrichedRaw,
                    },
                    { onConflict: "wa_message_id", ignoreDuplicates: true },
                  )
                  .select("id")
                  .maybeSingle();
                if (privErr) throw privErr;

                if (privRow?.id) {
                  await fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
                    },
                    body: JSON.stringify({
                      channel: "finance_private_wa",
                      record: {
                        id: privRow.id,
                        message_text: effectiveText,
                        media_id: mediaMeta?.mediaId ?? null,
                        mime_type: mediaMeta?.mimeType ?? null,
                        filename: mediaMeta?.filename ?? null,
                        media_summary: mediaMeta?.mediaSummary ?? null,
                        media_base64: mediaMeta?.mediaBase64 ?? null,
                      },
                    }),
                  }).catch((e) => console.error("CLARA private WhatsApp trigger error:", e));
                }
                return;
              }

              // Strictly Private Executive Multi-Agent WhatsApp Channel (invisible in WhatsApp Center & Expense Center!)
              const { data: execRow, error: execErr } = await db
                .from("executive_whatsapp_private_messages")
                .upsert(
                  {
                    wa_id: normalizedSender,
                    wa_message_id: message.id ?? null,
                    direction: "inbound",
                    agent_key: null,
                    message_type: msgType,
                    message_text: effectiveText,
                    delivery_status: "received",
                    raw_payload: enrichedRaw,
                  },
                  { onConflict: "wa_message_id", ignoreDuplicates: true },
                )
                .select("id")
                .maybeSingle();
              if (execErr) throw execErr;

              if (execRow?.id) {
                await fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
                  },
                  body: JSON.stringify({
                    channel: "executive_private_wa",
                    record: {
                      id: execRow.id,
                      wa_id: normalizedSender,
                      message_text: effectiveText,
                      media_id: mediaMeta?.mediaId ?? null,
                      mime_type: mediaMeta?.mimeType ?? null,
                      filename: mediaMeta?.filename ?? null,
                      media_summary: mediaMeta?.mediaSummary ?? null,
                      media_base64: mediaMeta?.mediaBase64 ?? null,
                    },
                  }),
                }).catch((e) => console.error("Executive private multi-agent WhatsApp trigger error:", e));
              }
            };

            let isQuotedReimb = false;
            if (message.context?.id) {
              const { data: qReimb } = await db
                .from("employee_reimbursement_wa_logs")
                .select("id")
                .eq("wa_message_id", message.context.id)
                .eq("wa_phone", normalizedSender)
                .maybeSingle();
              if (qReimb?.id) isQuotedReimb = true;
            }

            // CRITICAL PRIVACY & ANTI-SPLIT-BRAIN RULE:
            // Directors (Pak Bagus) & Finance Manager (Ibu Ayu) review/audit employee reimbursements
            // inside their STRICTLY PRIVATE Clara channel — NEVER hijack their text messages into Expense Center!
            // Regular employees who also have AI-team access (role_type !== "director" && !isFinanceMgr, e.g. Dhiego)
            // STILL route all reimbursement-related chats & receipts to Expense Center so their history stays logged.
            const isDirectorOrFinanceMgr = isFinanceMgr || execMember?.role_type === "director";
            if (isQuotedReimb || (!isDirectorOrFinanceMgr && isLikelyReimbursementMessage(text))) {
              await dispatchManagementExpense();
              continue;
            }

            if (isReceiptAttachment && mediaObj?.id) {
              const explicitAgent = detectExplicitAgentMention(text);
              const lowerFn = String(message.document?.filename || "").toLowerCase();
              const lowerMime = String(mediaObj?.mime_type || "").toLowerCase();
              const isSpreadsheetDoc =
                /\.(xlsx|xls|csv)$/i.test(lowerFn) ||
                lowerMime.includes("spreadsheet") ||
                lowerMime.includes("excel") ||
                lowerMime.includes("csv");
              const financeMgrSelfClaim =
                !isDirectorOrFinanceMgr ||
                /\b(reimburse\s+saya|klaim\s+(?:reimburse\s+)?saya|pengajuan\s+saya|masuk(?:in|kan)\s+(?:ke\s+)?reimburse)\b/i.test(
                  String(text || ""),
                );
              if (isSpreadsheetDoc || (explicitAgent && explicitAgent !== "finance") || !financeMgrSelfClaim) {
                // Spreadsheet workbook, explicit non-finance agent, OR Director / Finance Manager sending a document for review/PR -> Private AI channel!
                const bgTask = dispatchManagementPrivate({
                  mediaId: String(mediaObj.id),
                  mimeType: mediaObj?.mime_type ?? null,
                  filename: message.document?.filename ?? null,
                }).catch((e) => console.error("Private media dispatch error:", e));
                (globalThis as any).EdgeRuntime?.waitUntil?.(bgTask);
                continue;
              }

              // Smart Gemini Vision triage in background so Meta webhook returns 200 OK immediately:
              // Real financial receipt/bill -> Expense Center; non-receipt screenshot/work image -> Private AI Agent with Vision!
              const triageTask = (async () => {
                try {
                  // Deduplicate in case Meta retries the same wamid
                  if (message.id) {
                    const [{ data: seenExec }, { data: seenFin }, { data: seenReimb }] = await Promise.all([
                      db.from("executive_whatsapp_private_messages").select("id").eq("wa_message_id", message.id).maybeSingle(),
                      db.from("finance_whatsapp_private_messages").select("id").eq("wa_message_id", message.id).maybeSingle(),
                      db.from("employee_reimbursement_wa_logs").select("id").eq("wa_message_id", message.id).maybeSingle(),
                    ]);
                    if (seenExec?.id || seenFin?.id || seenReimb?.id) return;
                  }

                  const { data: sessRow } = await db
                    .from("executive_whatsapp_sessions")
                    .select("active_agent_key")
                    .eq("wa_id", normalizedSender)
                    .maybeSingle();
                  const activeAgent = String(sessRow?.active_agent_key || execMember?.default_agent || "finance");

                  const dl = await downloadMetaWhatsAppMedia(String(mediaObj.id));
                  const cls = await classifyWhatsAppMediaForReimbursement({
                    base64: dl.base64,
                    mimeType: dl.mimeType,
                    caption: text,
                    activeAgentKey: activeAgent,
                    filename: message.document?.filename ?? null,
                  });

                  if (cls.is_receipt) {
                    await dispatchManagementExpense();
                  } else {
                    await dispatchManagementPrivate({
                      mediaId: String(mediaObj.id),
                      mimeType: dl.mimeType,
                      filename: message.document?.filename ?? null,
                      mediaSummary: cls.summary,
                      mediaBase64: dl.base64.length <= 5_000_000 ? dl.base64 : null,
                    });
                  }
                } catch (err) {
                  console.error("Management media Vision triage error (falling back to private AI):", err);
                  await dispatchManagementPrivate({
                    mediaId: String(mediaObj.id),
                    mimeType: mediaObj?.mime_type ?? null,
                    filename: message.document?.filename ?? null,
                  });
                }
              })();
              (globalThis as any).EdgeRuntime?.waitUntil?.(triageTask);
              continue;
            }

            // Text-only non-reimbursement management chat -> Private Channel
            const bgTextTask = dispatchManagementPrivate(null).catch((e) =>
              console.error("Private management text dispatch error:", e)
            );
            (globalThis as any).EdgeRuntime?.waitUntil?.(bgTextTask);
            continue;
          }

          // --- PRIORITY 2: Registered PILARK Engineers & Researchers (Simultaneous R&D Coordination with Kai) ---
          // Rule:
          //   • If they are ALSO in employee_whatsapp_directory AND send a real receipt / reimbursement chat -> Expense Center (Clara)
          //   • All other texts, lab photos, test screenshots, CAD/drawings, PDFs, progress/schedule updates -> Kai (R&D AI) via research_team_wa!
          const { data: rdMember } = await db
            .from("research_team_whatsapp_directory")
            .select("id, member_name, role_title, specialty, wa_phone, can_edit_schedule, receive_alerts, is_active")
            .eq("wa_phone", normalizedSender)
            .eq("is_active", true)
            .maybeSingle();

          if (rdMember?.id) {
            const dispatchToKaiRd = async (mediaMeta?: {
              mediaId?: string | null;
              mimeType?: string | null;
              filename?: string | null;
              mediaSummary?: string | null;
              mediaBase64?: string | null;
            } | null) => {
              const effectiveText =
                (text && text.trim()) ||
                (mediaMeta?.mediaSummary ? `[Lampiran: ${mediaMeta.mediaSummary}]` : mediaMeta?.mediaId ? "[Lampiran gambar/dokumen]" : "");
              if (!effectiveText && !mediaMeta?.mediaId) return;

              const { data: rdRow, error: rdErr } = await db
                .from("research_wa_messages")
                .upsert(
                  {
                    team_member_id: rdMember.id,
                    member_name: rdMember.member_name,
                    member_role: rdMember.role_title,
                    wa_phone: normalizedSender,
                    wa_message_id: message.id ?? null,
                    direction: "inbound",
                    message_type: msgType,
                    message_text: effectiveText,
                    media_summary: mediaMeta?.mediaSummary ?? null,
                  },
                  { onConflict: "wa_message_id", ignoreDuplicates: true },
                )
                .select("id")
                .maybeSingle();
              if (rdErr) throw rdErr;

              if (rdRow?.id) {
                const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
                await fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
                  },
                  body: JSON.stringify({
                    channel: "research_team_wa",
                    record: {
                      id: rdRow.id,
                      team_member_id: rdMember.id,
                      member_name: rdMember.member_name,
                      member_role: rdMember.role_title,
                      specialty: rdMember.specialty ?? null,
                      can_edit_schedule: Boolean(rdMember.can_edit_schedule),
                      wa_phone: normalizedSender,
                      message_text: effectiveText,
                      media_id: mediaMeta?.mediaId ?? null,
                      mime_type: mediaMeta?.mimeType ?? null,
                      filename: mediaMeta?.filename ?? null,
                      media_summary: mediaMeta?.mediaSummary ?? null,
                      media_base64: mediaMeta?.mediaBase64 ?? null,
                    },
                  }),
                }).catch((e) => console.error("Kai R&D Team WhatsApp trigger error:", e));
              }
            };

            const { data: dualRegEmp } = await db
              .from("employee_whatsapp_directory")
              .select("id, employee_name, role_type, odoo_employee_id, odoo_partner_id")
              .eq("wa_phone", normalizedSender)
              .eq("is_active", true)
              .maybeSingle();

            let isQuotedReimb = false;
            if (dualRegEmp?.id && message.context?.id) {
              const { data: qReimb } = await db
                .from("employee_reimbursement_wa_logs")
                .select("id")
                .eq("wa_message_id", message.context.id)
                .eq("wa_phone", normalizedSender)
                .maybeSingle();
              if (qReimb?.id) isQuotedReimb = true;
            }

            if (dualRegEmp?.id && (isQuotedReimb || isLikelyReimbursementMessage(text))) {
              await dispatchToExpenseCenter({
                id: dualRegEmp.id,
                employee_name: dualRegEmp.employee_name,
                role_type: dualRegEmp.role_type,
                odoo_employee_id: dualRegEmp.odoo_employee_id,
                odoo_partner_id: dualRegEmp.odoo_partner_id,
              });
              continue;
            }

            if (isReceiptAttachment && mediaObj?.id) {
              const rdMediaTask = (async () => {
                try {
                  if (message.id) {
                    const [{ data: seenRd }, { data: seenReimb }] = await Promise.all([
                      db.from("research_wa_messages").select("id").eq("wa_message_id", message.id).maybeSingle(),
                      db.from("employee_reimbursement_wa_logs").select("id").eq("wa_message_id", message.id).maybeSingle(),
                    ]);
                    if (seenRd?.id || seenReimb?.id) return;
                  }

                  const dl = await downloadMetaWhatsAppMedia(String(mediaObj.id));
                  if (dualRegEmp?.id) {
                    const cls = await classifyWhatsAppMediaForReimbursement({
                      base64: dl.base64,
                      mimeType: dl.mimeType,
                      caption: text,
                      activeAgentKey: "content_rd",
                      filename: message.document?.filename ?? null,
                    });
                    if (cls.is_receipt) {
                      await dispatchToExpenseCenter({
                        id: dualRegEmp.id,
                        employee_name: dualRegEmp.employee_name,
                        role_type: dualRegEmp.role_type,
                        odoo_employee_id: dualRegEmp.odoo_employee_id,
                        odoo_partner_id: dualRegEmp.odoo_partner_id,
                      });
                      return;
                    }
                    await dispatchToKaiRd({
                      mediaId: String(mediaObj.id),
                      mimeType: dl.mimeType,
                      filename: message.document?.filename ?? null,
                      mediaSummary: cls.summary,
                      mediaBase64: dl.base64.length <= 5_000_000 ? dl.base64 : null,
                    });
                    return;
                  }

                  await dispatchToKaiRd({
                    mediaId: String(mediaObj.id),
                    mimeType: dl.mimeType,
                    filename: message.document?.filename ?? null,
                    mediaBase64: dl.base64.length <= 5_000_000 ? dl.base64 : null,
                  });
                } catch (err) {
                  console.error("R&D team media dispatch error:", err);
                  await dispatchToKaiRd({
                    mediaId: String(mediaObj.id),
                    mimeType: mediaObj?.mime_type ?? null,
                    filename: message.document?.filename ?? null,
                  });
                }
              })();
              (globalThis as any).EdgeRuntime?.waitUntil?.(rdMediaTask);
              continue;
            }

            const rdTextTask = dispatchToKaiRd(null).catch((e) => console.error("R&D team text dispatch error:", e));
            (globalThis as any).EdgeRuntime?.waitUntil?.(rdTextTask);
            continue;
          }

          // --- PRIORITY 3: Regular Registered Employee WhatsApp Channel ---
          // • All receipts / reimbursement messages ALWAYS route to Finance -> Expense Center (WA Reimburse History).
          // • Replies to an active internal AI team coordination session (e.g. Rama/Clara/Aria contacted Pak Dhiego)
          //   OR explicit AI agent mentions route 2-way to that AI agent via executive_private_wa!
          const { data: regEmployee } = await db
            .from("employee_whatsapp_directory")
            .select("id, employee_name, wa_phone, role_type, odoo_employee_id, odoo_partner_id")
            .eq("wa_phone", normalizedSender)
            .eq("is_active", true)
            .maybeSingle();

          if (regEmployee?.id) {
            const dispatchEmployeeCoordination = async (mediaMeta?: {
              mediaId?: string | null;
              mimeType?: string | null;
              filename?: string | null;
              mediaSummary?: string | null;
              mediaBase64?: string | null;
            } | null) => {
              const effectiveText =
                (text && text.trim()) ||
                (mediaMeta?.mediaSummary ? `[Lampiran: ${mediaMeta.mediaSummary}]` : mediaMeta?.mediaId ? "[Lampiran gambar/dokumen]" : "");
              if (!effectiveText && !mediaMeta?.mediaId) return;

              const { data: execRow, error: execErr } = await db
                .from("executive_whatsapp_private_messages")
                .upsert(
                  {
                    wa_id: normalizedSender,
                    wa_message_id: message.id ?? null,
                    direction: "inbound",
                    agent_key: null,
                    message_type: msgType,
                    message_text: effectiveText,
                    delivery_status: "received",
                    raw_payload: enrichedRaw,
                  },
                  { onConflict: "wa_message_id", ignoreDuplicates: true },
                )
                .select("id")
                .maybeSingle();
              if (execErr) throw execErr;

              if (execRow?.id) {
                const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
                await fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
                  },
                  body: JSON.stringify({
                    channel: "executive_private_wa",
                    record: {
                      id: execRow.id,
                      wa_id: normalizedSender,
                      message_text: effectiveText,
                      media_id: mediaMeta?.mediaId ?? null,
                      mime_type: mediaMeta?.mimeType ?? null,
                      filename: mediaMeta?.filename ?? null,
                      media_summary: mediaMeta?.mediaSummary ?? null,
                      media_base64: mediaMeta?.mediaBase64 ?? null,
                    },
                  }),
                }).catch((e) => console.error("Employee AI coordination trigger error:", e));
              }
            };

            let isQuotedReimb = false;
            if (message.context?.id) {
              const { data: qReimb } = await db
                .from("employee_reimbursement_wa_logs")
                .select("id")
                .eq("wa_message_id", message.context.id)
                .eq("wa_phone", normalizedSender)
                .maybeSingle();
              if (qReimb?.id) isQuotedReimb = true;
            }

            if (isQuotedReimb || isLikelyReimbursementMessage(text)) {
              await dispatchToExpenseCenter({
                id: regEmployee.id,
                employee_name: regEmployee.employee_name,
                role_type: regEmployee.role_type,
                odoo_employee_id: regEmployee.odoo_employee_id,
                odoo_partner_id: regEmployee.odoo_partner_id,
              });
              continue;
            }

            const empExplicitAgent = detectExplicitAgentMention(text);
            const { data: empCoordSession } = await db
              .from("executive_whatsapp_sessions")
              .select("active_agent_key, updated_at")
              .eq("wa_id", normalizedSender)
              .maybeSingle();
            const empCoordRecent =
              Boolean(empCoordSession?.active_agent_key) &&
              Boolean(empCoordSession?.updated_at) &&
              Date.now() - new Date(String(empCoordSession.updated_at)).getTime() < 24 * 3600 * 1000;

            if (empExplicitAgent || empCoordRecent) {
              if (isReceiptAttachment && mediaObj?.id) {
                const empMediaTask = (async () => {
                  try {
                    if (message.id) {
                      const [{ data: seenExec }, { data: seenReimb }] = await Promise.all([
                        db.from("executive_whatsapp_private_messages").select("id").eq("wa_message_id", message.id).maybeSingle(),
                        db.from("employee_reimbursement_wa_logs").select("id").eq("wa_message_id", message.id).maybeSingle(),
                      ]);
                      if (seenExec?.id || seenReimb?.id) return;
                    }
                    const dl = await downloadMetaWhatsAppMedia(String(mediaObj.id));
                    const cls = await classifyWhatsAppMediaForReimbursement({
                      base64: dl.base64,
                      mimeType: dl.mimeType,
                      caption: text,
                      activeAgentKey: empExplicitAgent || String(empCoordSession?.active_agent_key || "sales"),
                      filename: message.document?.filename ?? null,
                    });
                    if (cls.is_receipt) {
                      await dispatchToExpenseCenter({
                        id: regEmployee.id,
                        employee_name: regEmployee.employee_name,
                        role_type: regEmployee.role_type,
                        odoo_employee_id: regEmployee.odoo_employee_id,
                        odoo_partner_id: regEmployee.odoo_partner_id,
                      });
                      return;
                    }
                    await dispatchEmployeeCoordination({
                      mediaId: String(mediaObj.id),
                      mimeType: dl.mimeType,
                      filename: message.document?.filename ?? null,
                      mediaSummary: cls.summary,
                      mediaBase64: dl.base64.length <= 5_000_000 ? dl.base64 : null,
                    });
                  } catch (err) {
                    console.error("Employee coordination media triage error:", err);
                    await dispatchEmployeeCoordination({
                      mediaId: String(mediaObj.id),
                      mimeType: mediaObj?.mime_type ?? null,
                      filename: message.document?.filename ?? null,
                    });
                  }
                })();
                (globalThis as any).EdgeRuntime?.waitUntil?.(empMediaTask);
                continue;
              }

              const empCoordTask = dispatchEmployeeCoordination(null).catch((e) =>
                console.error("Employee coordination text dispatch error:", e),
              );
              (globalThis as any).EdgeRuntime?.waitUntil?.(empCoordTask);
              continue;
            }

            await dispatchToExpenseCenter({
              id: regEmployee.id,
              employee_name: regEmployee.employee_name,
              role_type: regEmployee.role_type,
              odoo_employee_id: regEmployee.odoo_employee_id,
              odoo_partner_id: regEmployee.odoo_partner_id,
            });
            continue;
          }

          const contact: any = contactByWaId.get(waId);
          const customerName = contact?.profile?.name ?? null;
          const messageTs = new Date(
            Number(message.timestamp ?? Math.floor(Date.now() / 1000)) * 1000,
          ).toISOString();

          const convPayload: Record<string, unknown> = {
            wa_id: waId,
            last_message_at: messageTs,
            updated_at: new Date().toISOString(),
          };
          if (customerName) convPayload.customer_name = customerName;

          const { data: conversation, error: convError } = await db
            .from("whatsapp_conversations")
            .upsert(convPayload, { onConflict: "wa_id" })
            .select("id")
            .single();
          if (convError) throw convError;

          const { data: insertedRow, error: msgError } = await db.from("whatsapp_messages").upsert(
            {
              conversation_id: conversation.id,
              wa_message_id: message.id ?? null,
              direction: "inbound",
              message_type: msgType,
              message_text: text,
              media_id: mediaObj?.id ?? null,
              delivery_status: "received",
              raw_payload: enrichedRaw,
            },
            { onConflict: "wa_message_id", ignoreDuplicates: true },
          ).select("id").maybeSingle();
          if (msgError) throw msgError;

          // Wake up Nadia (AI Virtual Office CS) immediately for newly inserted inbound messages
          if (insertedRow?.id && text) {
            const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
            const notifyTask = fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
              },
              body: JSON.stringify({
                table: "whatsapp_messages",
                record: {
                  id: insertedRow.id,
                  conversation_id: conversation.id,
                  direction: "inbound",
                  message_text: text,
                },
              }),
            }).catch((e) => console.error("AI Office mobile WhatsApp trigger error:", e));
            (globalThis as any).EdgeRuntime?.waitUntil?.(notifyTask);
          }
        }

        for (const status of value.statuses ?? []) {
          const state = String(status.status ?? "");
          if (!status.id) continue;

          // Check private Executive & Finance Manager WhatsApp tables first
          if (isFinanceManagerPhone(status.recipient_id) || findExecutiveByPhone(status.recipient_id)) {
            const { data: existingPriv } = await db
              .from("finance_whatsapp_private_messages")
              .select("id, raw_payload")
              .eq("wa_message_id", status.id)
              .maybeSingle();
            if (existingPriv?.id) {
              const prevRaw =
                existingPriv.raw_payload && typeof existingPriv.raw_payload === "object"
                  ? existingPriv.raw_payload
                  : {};
              const mergedPayload = {
                ...prevRaw,
                status_update: status,
                delivery_error:
                  Array.isArray(status.errors) && status.errors.length
                    ? status.errors[0]
                    : prevRaw.delivery_error ?? null,
              };
              await db
                .from("finance_whatsapp_private_messages")
                .update({ delivery_status: state, raw_payload: mergedPayload })
                .eq("id", existingPriv.id);
              continue;
            }
            const { data: existingExec } = await db
              .from("executive_whatsapp_private_messages")
              .select("id, raw_payload")
              .eq("wa_message_id", status.id)
              .maybeSingle();
            if (existingExec?.id) {
              const prevRaw =
                existingExec.raw_payload && typeof existingExec.raw_payload === "object"
                  ? existingExec.raw_payload
                  : {};
              const mergedPayload = {
                ...prevRaw,
                status_update: status,
                delivery_error:
                  Array.isArray(status.errors) && status.errors.length
                    ? status.errors[0]
                    : prevRaw.delivery_error ?? null,
              };
              await db
                .from("executive_whatsapp_private_messages")
                .update({ delivery_status: state, raw_payload: mergedPayload })
                .eq("id", existingExec.id);
              continue;
            }
            continue;
          }

          // Preserve existing raw_payload (e.g. filename, mime_type) instead of overwriting it
          const { data: existingMsg } = await db
            .from("whatsapp_messages")
            .select("raw_payload")
            .eq("wa_message_id", status.id)
            .maybeSingle();

          const prevRaw =
            existingMsg?.raw_payload && typeof existingMsg.raw_payload === "object"
              ? existingMsg.raw_payload
              : {};

          const mergedPayload = {
            ...prevRaw,
            status_update: status,
            delivery_error: Array.isArray(status.errors) && status.errors.length ? status.errors[0] : prevRaw.delivery_error ?? null,
          };

          const { error: statusError } = await db
            .from("whatsapp_messages")
            .update({ delivery_status: state, raw_payload: mergedPayload })
            .eq("wa_message_id", status.id);
          if (statusError) throw statusError;
        }
      }
    }
    return new Response("EVENT_RECEIVED", { status: 200, headers: corsHeaders });
  } catch (error) {
    console.error("WhatsApp webhook processing failed:", error);
    return new Response("Webhook processing failed", { status: 500, headers: corsHeaders });
  }
});
