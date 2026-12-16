import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  WA_CORS_HEADERS,
  diagnoseMetaError,
  getWhatsAppConfig,
  jsonResponse,
} from "../_shared/whatsapp.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: WA_CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return jsonResponse({ error: "Authentication required" }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser();
  if (authError || !userData.user) return jsonResponse({ success: false, error: "Invalid session" }, 401);

  if (!apiToken) {
    return jsonResponse(
      {
        success: false,
        error: "WhatsApp access token is not configured in Supabase secrets.",
      },
      200,
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonResponse({ success: false, error: "Expected multipart form data." }, 400);
  }

  const conversationId = String(form.get("conversation_id") ?? "");
  const caption = String(form.get("caption") ?? "").trim();
  const file = form.get("file");
  if (!conversationId || !(file instanceof File)) {
    return jsonResponse({ success: false, error: "Conversation and attachment are required." }, 400);
  }

  const mime = (file.type || "application/octet-stream").toLowerCase();
  const isImage = ["image/jpeg", "image/png"].includes(mime);
  const isDocument = [
    "application/pdf",
    "text/plain",
    "application/msword",
    "application/vnd.ms-excel",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ].includes(mime);
  const limit = isImage ? 5 * 1024 * 1024 : isDocument ? 100 * 1024 * 1024 : 0;
  if (!limit) {
    return jsonResponse(
      {
        success: false,
        error: "Unsupported file type. Use JPG/PNG images or PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, or TXT documents.",
      },
      200,
    );
  }
  if (file.size <= 0 || file.size > limit) {
    return jsonResponse(
      {
        success: false,
        error: `File size must be between 1 byte and ${isImage ? "5 MB for images" : "100 MB for documents"}.`,
      },
      200,
    );
  }

  const db = createClient(url, service, { auth: { persistSession: false } });
  const { data: conversation, error: conversationError } = await db
    .from("whatsapp_conversations")
    .select("id,wa_id")
    .eq("id", conversationId)
    .single();
  if (conversationError || !conversation) {
    return jsonResponse({ success: false, error: "Conversation not found." }, 404);
  }

  const upload = new FormData();
  upload.append("messaging_product", "whatsapp");
  upload.append("file", file, file.name);
  upload.append("type", mime);

  let uploaded: Response;
  let mediaResult: any = {};
  try {
    uploaded = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}` },
      body: upload,
    });
    mediaResult = await uploaded.json().catch(() => ({}));
  } catch (networkErr) {
    console.error("WhatsApp media upload network error", networkErr);
    return jsonResponse(
      {
        success: false,
        error: "Could not reach Meta WhatsApp Cloud API while uploading attachment.",
        details: networkErr instanceof Error ? networkErr.message : String(networkErr),
      },
      200,
    );
  }

  if (!uploaded.ok || !mediaResult.id) {
    console.error("WhatsApp media upload failed", uploaded.status, JSON.stringify(mediaResult));
    const diagnosis = diagnoseMetaError(mediaResult, "Meta could not upload this attachment.");
    return jsonResponse(
      {
        success: false,
        error: diagnosis.user_message,
        raw_error: diagnosis.raw_message,
        meta_code: diagnosis.code,
        meta_subcode: diagnosis.subcode,
        fbtrace_id: diagnosis.fbtrace_id,
        diagnosis,
      },
      200,
    );
  }

  const type = isImage ? "image" : "document";
  const mediaObject: Record<string, string> = { id: String(mediaResult.id) };
  if (caption) mediaObject.caption = caption;
  if (type === "document") mediaObject.filename = file.name;

  let sent: Response;
  let sentResult: any = {};
  try {
    sent = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: conversation.wa_id,
        type,
        [type]: mediaObject,
      }),
    });
    sentResult = await sent.json().catch(() => ({}));
  } catch (networkErr) {
    console.error("WhatsApp media send network error", networkErr);
    return jsonResponse(
      {
        success: false,
        error: "Could not reach Meta WhatsApp Cloud API while sending attachment.",
        details: networkErr instanceof Error ? networkErr.message : String(networkErr),
      },
      200,
    );
  }

  if (!sent.ok) {
    console.error("WhatsApp media send failed", sent.status, JSON.stringify(sentResult));
    const diagnosis = diagnoseMetaError(sentResult, "Meta rejected the attachment message.");
    return jsonResponse(
      {
        success: false,
        error: diagnosis.user_message,
        raw_error: diagnosis.raw_message,
        meta_code: diagnosis.code,
        meta_subcode: diagnosis.subcode,
        fbtrace_id: diagnosis.fbtrace_id,
        diagnosis,
      },
      200,
    );
  }

  const wamid = sentResult?.messages?.[0]?.id ?? null;
  const text = caption || (type === "image" ? "Photo: " : "Document: ") + file.name;
  const { error: saveError } = await db.from("whatsapp_messages").insert({
    conversation_id: conversation.id,
    wa_message_id: wamid,
    direction: "outbound",
    message_type: type,
    message_text: text,
    media_id: String(mediaResult.id),
    delivery_status: "sent",
    raw_payload: {
      message: sentResult,
      filename: file.name,
      mime_type: mime,
      file_size: file.size,
    },
  });
  if (saveError) console.error("WhatsApp attachment sent but history save failed", saveError);
  const now = new Date().toISOString();
  await db
    .from("whatsapp_conversations")
    .update({ last_message_at: now, updated_at: now })
    .eq("id", conversation.id);

  return jsonResponse({
    success: true,
    message_id: wamid,
    media_id: mediaResult.id,
    message_type: type,
    filename: file.name,
    warning: saveError ? "Sent, but local history save failed." : null,
  });
});
