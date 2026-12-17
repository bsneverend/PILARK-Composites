import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isFinanceManagerPhone, normalizeWaPhone } from "../_shared/whatsapp.ts";

const VERIFY_TOKEN =
  Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "pilark-wa-hook-verify-2026-10-12-9f4c7b2e";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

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

        for (const message of value.messages ?? []) {
          const waId = String(message.from ?? "");
          if (!waId) continue;

          const msgType = String(message.type ?? "unknown");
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

          // --- STRICT PRIVACY ISOLATION: Finance Manager private WhatsApp channel ---
          // Never write Finance Manager's number or transcripts into public CMS whatsapp_conversations / whatsapp_messages.
          if (isFinanceManagerPhone(waId)) {
            const { data: privRow, error: privErr } = await db
              .from("finance_whatsapp_private_messages")
              .upsert(
                {
                  wa_id: normalizeWaPhone(waId),
                  wa_message_id: message.id ?? null,
                  direction: "inbound",
                  message_kind: "reply",
                  message_type: msgType,
                  message_text: text,
                  delivery_status: "received",
                  raw_payload: enrichedRaw,
                },
                { onConflict: "wa_message_id", ignoreDuplicates: true },
              )
              .select("id")
              .maybeSingle();
            if (privErr) throw privErr;

            if (privRow?.id && text) {
              const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
              const notifyClara = fetch(`${supabaseUrl}/functions/v1/ai-office-webhook`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
                },
                body: JSON.stringify({
                  channel: "finance_private_wa",
                  record: {
                    id: privRow.id,
                    message_text: text,
                  },
                }),
              }).catch((e) => console.error("CLARA private WhatsApp trigger error:", e));
              (globalThis as any).EdgeRuntime?.waitUntil?.(notifyClara);
            }
            continue;
          }

          // --- PRIORITY 2: Registered Employee Reimbursement WhatsApp Channel ---
          // Routed exclusively into Finance -> Expense Center (WA Reimburse History), NOT customer WhatsApp Center!
          const normalizedSender = normalizeWaPhone(waId);
          const { data: regEmployee } = await db
            .from("employee_whatsapp_directory")
            .select("id, employee_name, wa_phone, role_type, odoo_employee_id, odoo_partner_id")
            .eq("wa_phone", normalizedSender)
            .eq("is_active", true)
            .maybeSingle();

          if (regEmployee?.id) {
            const { data: reimbLog, error: reimbErr } = await db
              .from("employee_reimbursement_wa_logs")
              .upsert(
                {
                  employee_id: regEmployee.id,
                  employee_name: regEmployee.employee_name,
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
                  employee_id: regEmployee.id,
                  employee_name: regEmployee.employee_name,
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

          // Check private Finance Manager WhatsApp table first
          if (isFinanceManagerPhone(status.recipient_id)) {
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
