import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  WA_CORS_HEADERS,
  diagnoseMetaError,
  getWhatsAppConfig,
  jsonResponse,
  normalizeWaPhone,
} from "../_shared/whatsapp.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: WA_CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
  if (!url || !anon) return jsonResponse({ error: "Supabase server configuration is incomplete." }, 503);

  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : auth.trim();
  if (!token) return jsonResponse({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser();
  if (authError || !userData.user) return jsonResponse({ error: "Invalid session." }, 401);
  if (!apiToken) {
    return jsonResponse({ error: "WhatsApp Cloud API is not configured: WHATSAPP_ACCESS_TOKEN is missing." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON request." }, 400);
  }

  const to = normalizeWaPhone(body.to);
  if (to.length < 8 || to.length > 15) {
    return jsonResponse({ error: "A valid international WhatsApp number is required." }, 400);
  }

  const templateName = String(body.template_name ?? "").trim();
  let messagePayload: Record<string, unknown>;
  let storedText = "";
  if (templateName) {
    const language = String(body.template_language ?? "en_US");
    const variables = Array.isArray(body.template_variables)
      ? body.template_variables.map((v) => String(v ?? "").trim())
      : [];
    if (variables.length !== 3 || variables.some((v) => !v)) {
      return jsonResponse(
        { error: "The PILARK sales template requires three non-empty variables: contact name, product, and project." },
        400,
      );
    }
    messagePayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: templateName,
        language: { code: language },
        components: [
          {
            type: "body",
            parameters: variables.map((text) => ({ type: "text", text })),
          },
        ],
      },
    };
    storedText = `[Template: ${templateName}] ${variables.join(" · ")}`;
  } else {
    const message = String(body.message ?? "").trim();
    if (!message || message.length > 4096) {
      return jsonResponse({ error: "Message must contain 1–4096 characters." }, 400);
    }
    messagePayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: message },
    };
    storedText = message;
  }

  const graph = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(messagePayload),
  });
  const result = await graph.json().catch(() => ({}));
  if (!graph.ok) {
    const diagnosis = diagnoseMetaError(result, "Meta rejected the message.");
    console.error("CRM WhatsApp send failed", graph.status, JSON.stringify({
      code: diagnosis.code,
      subcode: diagnosis.subcode,
      error: result?.error,
    }));
    return jsonResponse(
      {
        success: false,
        error: diagnosis.user_message,
        meta_code: diagnosis.code,
        meta_subcode: diagnosis.subcode,
        fbtrace_id: diagnosis.fbtrace_id,
        details: result?.error?.error_data?.details ?? null,
        diagnosis,
      },
      200,
    );
  }

  const wamid = result?.messages?.[0]?.id ?? null;

  // Also record into WhatsApp Center inbox so replies stay unified
  if (service) {
    try {
      const db = createClient(url, service, { auth: { persistSession: false } });
      const now = new Date().toISOString();
      const convPayload: Record<string, unknown> = {
        wa_id: to,
        last_message_at: now,
        updated_at: now,
      };
      const contactName = String(body.contact_name ?? "").trim();
      if (contactName) convPayload.customer_name = contactName;
      const { data: conv } = await db
        .from("whatsapp_conversations")
        .upsert(convPayload, { onConflict: "wa_id" })
        .select("id")
        .single();
      if (conv?.id) {
        await db.from("whatsapp_messages").insert({
          conversation_id: conv.id,
          wa_message_id: wamid,
          direction: "outbound",
          message_type: templateName ? "template" : "text",
          message_text: storedText,
          delivery_status: "sent",
          raw_payload: { message: result, source: "crm", template_name: templateName || null },
        });
      }
    } catch (syncErr) {
      console.error("CRM WhatsApp inbox sync failed", syncErr);
    }
  }

  return jsonResponse({
    success: true,
    message_id: wamid,
    recipient: to,
    delivery_status: "submitted",
    message_type: templateName ? "template" : "text",
    template_name: templateName || null,
    meta: result,
  });
});
