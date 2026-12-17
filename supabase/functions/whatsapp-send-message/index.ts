import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  WA_CORS_HEADERS,
  diagnoseMetaError,
  getWhatsAppConfig,
  jsonResponse,
  sanitizeWhatsAppText,
} from "../_shared/whatsapp.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: WA_CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();

  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return jsonResponse({ error: "Authentication required" }, 401);

  // Allow either an authenticated CMS admin JWT or internal AI Virtual Office service_role call
  if (token !== service) {
    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userData, error: authError } = await userClient.auth.getUser();
    if (authError || !userData.user) return jsonResponse({ success: false, error: "Invalid session" }, 401);
  }

  if (!apiToken) {
    return jsonResponse(
      {
        success: false,
        error: "WhatsApp is not fully configured. Add WHATSAPP_ACCESS_TOKEN to Supabase Edge Function secrets.",
        diagnosis: {
          code: null,
          subcode: null,
          type: null,
          fbtrace_id: null,
          raw_message: "WHATSAPP_ACCESS_TOKEN missing",
          user_message: "WHATSAPP_ACCESS_TOKEN belum diatur di Supabase Edge Function secrets.",
          category: "config_missing",
          action_steps: ["Tambahkan WHATSAPP_ACCESS_TOKEN di Supabase Edge Functions → Secrets."],
        },
      },
      200,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  const conversationId = String(body.conversation_id ?? "");
  const templateName = String(body.template_name ?? "").trim();
  const message = sanitizeWhatsAppText(String(body.message ?? ""));

  if (!conversationId) {
    return jsonResponse({ error: "conversation_id is required" }, 400);
  }

  if (!templateName && (!message || message.length > 4096)) {
    return jsonResponse({ error: "conversation_id and a message of 1–4096 characters are required" }, 400);
  }

  const db = createClient(url, service, { auth: { persistSession: false } });
  const { data: conversation, error: conversationError } = await db
    .from("whatsapp_conversations")
    .select("id,wa_id")
    .eq("id", conversationId)
    .single();
  if (conversationError || !conversation) return jsonResponse({ error: "Conversation not found" }, 404);

  let payload: Record<string, unknown>;
  let storedType = "text";
  let storedText = message;

  if (templateName) {
    const language = String(body.template_language ?? "en_US").trim() || "en_US";
    const rawVars = Array.isArray(body.template_variables)
      ? body.template_variables.map((v) => String(v ?? "").trim()).filter((v) => v.length > 0)
      : [];

    const templateObj: Record<string, unknown> = {
      name: templateName,
      language: { code: language },
    };
    if (rawVars.length > 0) {
      templateObj.components = [
        {
          type: "body",
          parameters: rawVars.map((text) => ({ type: "text", text })),
        },
      ];
    }

    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: conversation.wa_id,
      type: "template",
      template: templateObj,
    };
    storedType = "template";
    storedText =
      message ||
      `[Template: ${templateName} (${language})]` + (rawVars.length ? ` — ${rawVars.join(" · ")}` : "");
  } else {
    // Check if this conversation has an active website WhatsApp Chat session WITHOUT a real mobile Meta 24h inbound.
    // Meta cannot deliver free-form text to mobile WA outside the 24h mobile window (causes async failed webhook 131047/131026),
    // so deliver cleanly to the visitor's live Website WhatsApp Chat window instead.
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentInbounds } = await db
      .from("whatsapp_messages")
      .select("raw_payload")
      .eq("conversation_id", conversation.id)
      .eq("direction", "inbound")
      .gte("created_at", since24h)
      .order("created_at", { ascending: false })
      .limit(20);

    const hasMetaInbound24h = (recentInbounds ?? []).some(
      (m: any) => !(m.raw_payload && typeof m.raw_payload === "object" && m.raw_payload.source === "web_widget"),
    );
    const hasWebInbound24h = (recentInbounds ?? []).some(
      (m: any) => m.raw_payload && typeof m.raw_payload === "object" && m.raw_payload.source === "web_widget",
    );

    if (hasWebInbound24h && !hasMetaInbound24h) {
      const now = new Date().toISOString();
      const { error: saveErr } = await db.from("whatsapp_messages").insert({
        conversation_id: conversation.id,
        wa_message_id: `web.reply.${crypto.randomUUID()}`,
        direction: "outbound",
        message_type: "text",
        message_text: message,
        delivery_status: "web_delivered",
        raw_payload: {
          delivered_via: "web_widget",
        },
      });
      if (saveErr) {
        console.error("Could not store web_delivered WhatsApp reply", saveErr);
        return jsonResponse({ success: false, error: "Could not save reply." }, 500);
      }
      await db
        .from("whatsapp_conversations")
        .update({ last_message_at: now, updated_at: now })
        .eq("id", conversation.id);
      return jsonResponse({
        success: true,
        delivered_via: "web_widget",
        message_type: "text",
        warning:
          "Balasan terkirim langsung ke jendela WhatsApp Chat di Website pengunjung. (Gunakan Template Message jika ingin mengirim notifikasi ke WA HP pelanggan.)",
      });
    }

    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: conversation.wa_id,
      type: "text",
      text: { preview_url: false, body: message },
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
  } catch (networkError) {
    console.error("WhatsApp Graph API request failed", networkError);
    return jsonResponse(
      {
        success: false,
        error: "Could not reach Meta WhatsApp Cloud API.",
        details: networkError instanceof Error ? networkError.message : String(networkError),
      },
      200,
    );
  }

  if (!graph.ok) {
    console.error("WhatsApp send failed", graph.status, JSON.stringify(result));
    const diagnosis = diagnoseMetaError(result, "Meta rejected the message");

    // If this conversation has an active website WhatsApp Chat session (within 24h)
    // and Meta cannot deliver free-form text to mobile WA (e.g. 131047 24h window, 131026 not on WA, 131030),
    // still deliver the reply directly to the visitor's Website WhatsApp Chat window!
    const webFallbackCodes = new Set([131047, 131026, 131030, 131042]);
    if (!templateName && (diagnosis.code === null || webFallbackCodes.has(diagnosis.code))) {
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: webMsg } = await db
        .from("whatsapp_messages")
        .select("id")
        .eq("conversation_id", conversation.id)
        .eq("direction", "inbound")
        .filter("raw_payload->>source", "eq", "web_widget")
        .gte("created_at", since24h)
        .limit(1)
        .maybeSingle();

      if (webMsg?.id) {
        const now = new Date().toISOString();
        const { error: saveErr } = await db.from("whatsapp_messages").insert({
          conversation_id: conversation.id,
          wa_message_id: `web.reply.${crypto.randomUUID()}`,
          direction: "outbound",
          message_type: "text",
          message_text: message,
          delivery_status: "web_delivered",
          raw_payload: {
            delivered_via: "web_widget",
            meta_code: diagnosis.code,
            meta_note: diagnosis.raw_message,
          },
        });
        if (!saveErr) {
          await db
            .from("whatsapp_conversations")
            .update({ last_message_at: now, updated_at: now })
            .eq("id", conversation.id);
          return jsonResponse({
            success: true,
            delivered_via: "web_widget",
            message_type: "text",
            warning:
              "Balasan terkirim ke jendela WhatsApp Chat di Website pengunjung. (Catatan: Meta belum mengizinkan kirim teks bebas ke WA HP sebelum pelanggan chat dari HP — gunakan Template Message bila perlu.)",
          });
        }
      }
    }

    return jsonResponse(
      {
        success: false,
        error: diagnosis.user_message,
        raw_error: diagnosis.raw_message,
        meta_code: diagnosis.code,
        meta_subcode: diagnosis.subcode,
        details: result?.error?.error_data?.details ?? null,
        fbtrace_id: diagnosis.fbtrace_id,
        diagnosis,
      },
      200,
    );
  }

  const wamid = result?.messages?.[0]?.id ?? null;
  const now = new Date().toISOString();
  const { error: saveError } = await db.from("whatsapp_messages").insert({
    conversation_id: conversation.id,
    wa_message_id: wamid,
    direction: "outbound",
    message_type: storedType,
    message_text: storedText,
    delivery_status: "sent",
    raw_payload: templateName
      ? { message: result, template_name: templateName, template_language: body.template_language ?? "en_US" }
      : result,
  });
  if (saveError) console.error("Could not store outgoing WhatsApp message", saveError);
  await db
    .from("whatsapp_conversations")
    .update({ last_message_at: now, updated_at: now })
    .eq("id", conversation.id);

  return jsonResponse({
    success: true,
    message_id: wamid,
    message_type: storedType,
    warning: saveError ? "Message sent but local history save failed" : null,
  });
});
