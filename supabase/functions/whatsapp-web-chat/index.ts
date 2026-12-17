import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { WA_CORS_HEADERS, jsonResponse, normalizeWaPhone } from "../_shared/whatsapp.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: WA_CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) {
    return jsonResponse({ error: "Server configuration incomplete." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON request." }, 400);
  }

  const action = String(body.action ?? "").trim();
  const db = createClient(url, service, { auth: { persistSession: false } });

  try {
    if (action === "start") {
      const name = String(body.name ?? "").trim();
      const waId = normalizeWaPhone(body.phone ?? body.wa_id);
      const message = String(body.message ?? "").trim();
      const page = String(body.page ?? "").trim().slice(0, 1000) || null;

      if (!name || name.length > 120) {
        return jsonResponse({ error: "Nama wajib diisi (maks. 120 karakter)." }, 400);
      }
      if (waId.length < 9 || waId.length > 15) {
        return jsonResponse(
          { error: "Masukkan nomor WhatsApp yang valid (contoh: 0812xxxx atau 62812xxxx)." },
          400,
        );
      }
      if (!message || message.length > 4000) {
        return jsonResponse({ error: "Pesan wajib diisi (1–4000 karakter)." }, 400);
      }

      const now = new Date().toISOString();
      const sessionToken = crypto.randomUUID();

      const { data: existingConv } = await db
        .from("whatsapp_conversations")
        .select("id,wa_id,customer_name")
        .eq("wa_id", waId)
        .maybeSingle();

      let conversationId: string;
      if (existingConv?.id) {
        conversationId = existingConv.id;
        const updatePayload: Record<string, unknown> = {
          last_message_at: now,
          updated_at: now,
          status: "open",
        };
        if (!existingConv.customer_name && name) updatePayload.customer_name = name;
        await db.from("whatsapp_conversations").update(updatePayload).eq("id", conversationId);
      } else {
        const { data: createdConv, error: createErr } = await db
          .from("whatsapp_conversations")
          .insert({
            wa_id: waId,
            customer_name: name,
            status: "open",
            last_message_at: now,
            updated_at: now,
          })
          .select("id")
          .single();
        if (createErr || !createdConv) throw createErr || new Error("Could not create WhatsApp conversation.");
        conversationId = createdConv.id;
      }

      const { data: insertedMsg, error: msgErr } = await db
        .from("whatsapp_messages")
        .insert({
          conversation_id: conversationId,
          wa_message_id: `web.${crypto.randomUUID()}`,
          direction: "inbound",
          message_type: "text",
          message_text: message,
          delivery_status: "web_received",
          raw_payload: {
            source: "web_widget",
            web_session_token: sessionToken,
            session_started_at: now,
            visitor_name: name,
            page,
          },
        })
        .select("id,created_at")
        .single();
      if (msgErr) throw msgErr;

      // Wake up Nadia (AI Virtual Office CS) immediately in the background
      const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
      const notifyTask = fetch(`${url}/functions/v1/ai-office-webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
        },
        body: JSON.stringify({
          table: "whatsapp_messages",
          record: {
            id: insertedMsg?.id ?? null,
            conversation_id: conversationId,
            direction: "inbound",
            message_text: message,
          },
        }),
      }).catch((e) => console.error("AI Office WhatsApp trigger error:", e));
      (globalThis as any).EdgeRuntime?.waitUntil?.(notifyTask);

      return jsonResponse({
        ok: true,
        conversation_id: conversationId,
        session_token: sessionToken,
        wa_id: waId,
        started_at: insertedMsg?.created_at || now,
      });
    }

    if (action === "send") {
      const conversationId = String(body.conversation_id ?? "").trim();
      const sessionToken = String(body.session_token ?? "").trim();
      const message = String(body.message ?? "").trim();
      if (!conversationId || !sessionToken) {
        return jsonResponse({ error: "Sesi WhatsApp web tidak valid." }, 401);
      }
      if (!message || message.length > 4000) {
        return jsonResponse({ error: "Pesan tidak boleh kosong (maks. 4000 karakter)." }, 400);
      }

      // Verify ownership of this web session token
      const { data: sessionAnchor, error: anchorErr } = await db
        .from("whatsapp_messages")
        .select("id,created_at")
        .eq("conversation_id", conversationId)
        .filter("raw_payload->>web_session_token", "eq", sessionToken)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (anchorErr || !sessionAnchor) {
        return jsonResponse({ error: "Sesi WhatsApp web tidak ditemukan atau sudah berakhir." }, 403);
      }

      const now = new Date().toISOString();
      const { data: inserted, error: insertErr } = await db
        .from("whatsapp_messages")
        .insert({
          conversation_id: conversationId,
          wa_message_id: `web.${crypto.randomUUID()}`,
          direction: "inbound",
          message_type: "text",
          message_text: message,
          delivery_status: "web_received",
          raw_payload: {
            source: "web_widget",
            web_session_token: sessionToken,
          },
        })
        .select("id,created_at")
        .single();
      if (insertErr) throw insertErr;

      await db
        .from("whatsapp_conversations")
        .update({ last_message_at: now, updated_at: now, status: "open" })
        .eq("id", conversationId);

      // Wake up Nadia (AI Virtual Office CS) immediately in the background
      const hookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET") || "";
      const notifyTask = fetch(`${url}/functions/v1/ai-office-webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(hookSecret ? { "x-ai-office-webhook-secret": hookSecret } : {}),
        },
        body: JSON.stringify({
          table: "whatsapp_messages",
          record: {
            id: inserted?.id ?? null,
            conversation_id: conversationId,
            direction: "inbound",
            message_text: message,
          },
        }),
      }).catch((e) => console.error("AI Office WhatsApp trigger error:", e));
      (globalThis as any).EdgeRuntime?.waitUntil?.(notifyTask);

      return jsonResponse({ ok: true, id: inserted?.id ?? null, created_at: inserted?.created_at ?? now });
    }

    if (action === "messages") {
      const conversationId = String(body.conversation_id ?? "").trim();
      const sessionToken = String(body.session_token ?? "").trim();
      if (!conversationId || !sessionToken) {
        return jsonResponse({ error: "Sesi WhatsApp web tidak valid." }, 401);
      }

      // Only expose messages created at or after this visitor's own web session started
      const { data: sessionAnchor, error: anchorErr } = await db
        .from("whatsapp_messages")
        .select("id,created_at")
        .eq("conversation_id", conversationId)
        .filter("raw_payload->>web_session_token", "eq", sessionToken)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (anchorErr || !sessionAnchor) {
        return jsonResponse({ error: "Sesi WhatsApp web tidak valid." }, 403);
      }

      const { data: msgs, error: listErr } = await db
        .from("whatsapp_messages")
        .select("id,direction,message_type,message_text,delivery_status,created_at")
        .eq("conversation_id", conversationId)
        .gte("created_at", sessionAnchor.created_at)
        .order("created_at", { ascending: true })
        .limit(200);
      if (listErr) throw listErr;

      return jsonResponse({ ok: true, messages: msgs ?? [] });
    }

    return jsonResponse({ error: "Unknown action." }, 400);
  } catch (err) {
    console.error("whatsapp-web-chat error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Gagal memproses WhatsApp web chat." },
      500,
    );
  }
});
