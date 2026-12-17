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

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return jsonResponse({ error: "Authentication required" }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser();
  if (authError || !userData.user) return jsonResponse({ error: "Invalid session" }, 401);

  const db = createClient(url, service, { auth: { persistSession: false } });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "list");

    if (action === "health") {
      const { apiToken, phoneId, graphVersion, wabaId } = getWhatsAppConfig();
      if (!apiToken) {
        return jsonResponse({
          ok: false,
          configured: false,
          phone_id: phoneId,
          graph_version: graphVersion,
          diagnosis: {
            code: null,
            subcode: null,
            type: null,
            fbtrace_id: null,
            raw_message: "WHATSAPP_ACCESS_TOKEN is missing",
            user_message: "Secret WHATSAPP_ACCESS_TOKEN belum diatur di Supabase Edge Functions.",
            category: "config_missing",
            action_steps: [
              "Buka Supabase Dashboard → Edge Functions → Secrets dan tambahkan WHATSAPP_ACCESS_TOKEN.",
            ],
          },
        });
      }

      const fields =
        "id,display_phone_number,verified_name,quality_rating,status,code_verification_status,name_status";
      let graphRes: Response;
      let graphJson: any = {};
      try {
        graphRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${phoneId}?fields=${encodeURIComponent(fields)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${apiToken}` },
          },
        );
        graphJson = await graphRes.json().catch(() => ({}));
      } catch (networkErr) {
        return jsonResponse({
          ok: false,
          configured: true,
          phone_id: phoneId,
          graph_version: graphVersion,
          diagnosis: {
            code: null,
            subcode: null,
            type: "NetworkError",
            fbtrace_id: null,
            raw_message: networkErr instanceof Error ? networkErr.message : String(networkErr),
            user_message: "Tidak dapat menghubungi server Meta Graph API.",
            category: "unknown",
            action_steps: ["Coba lagi beberapa saat lagi."],
          },
        });
      }

      if (!graphRes.ok) {
        const diagnosis = diagnoseMetaError(graphJson, "Meta Graph API health check failed.");
        return jsonResponse({
          ok: false,
          configured: true,
          http_status: graphRes.status,
          phone_id: phoneId,
          graph_version: graphVersion,
          waba_id: wabaId,
          diagnosis,
        });
      }

      // Optionally fetch approved templates if WABA ID is configured
      let templates: Array<{ name: string; language: string; status: string; category: string }> = [];
      if (wabaId) {
        try {
          const tplRes = await fetch(
            `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=name,language,status,category&limit=50`,
            { headers: { Authorization: `Bearer ${apiToken}` } },
          );
          const tplJson = await tplRes.json().catch(() => ({}));
          if (tplRes.ok && Array.isArray(tplJson?.data)) {
            templates = tplJson.data
              .filter((t: any) => String(t.status || "").toUpperCase() === "APPROVED")
              .map((t: any) => ({
                name: String(t.name || ""),
                language: String(t.language || "en_US"),
                status: String(t.status || ""),
                category: String(t.category || ""),
              }));
          }
        } catch {
          // Non-fatal; template list is optional
        }
      }

      return jsonResponse({
        ok: true,
        configured: true,
        phone_id: phoneId,
        graph_version: graphVersion,
        phone: {
          id: graphJson.id ?? phoneId,
          display_phone_number: graphJson.display_phone_number ?? null,
          verified_name: graphJson.verified_name ?? null,
          quality_rating: graphJson.quality_rating ?? null,
          status: graphJson.status ?? null,
          code_verification_status: graphJson.code_verification_status ?? null,
          name_status: graphJson.name_status ?? null,
        },
        templates,
      });
    }

    if (action === "create_conversation") {
      const waId = normalizeWaPhone(body.wa_id ?? body.phone);
      const customerName = String(body.customer_name ?? "").trim() || null;
      if (waId.length < 8 || waId.length > 15) {
        return jsonResponse(
          { error: "Masukkan nomor WhatsApp internasional yang valid (8–15 digit, contoh: 62811230893)." },
          400,
        );
      }
      const { data: existing } = await db
        .from("whatsapp_conversations")
        .select("id,wa_id,customer_name,status,last_message_at,created_at,updated_at")
        .eq("wa_id", waId)
        .maybeSingle();

      if (existing) {
        if (customerName && !existing.customer_name) {
          const { data: updated } = await db
            .from("whatsapp_conversations")
            .update({ customer_name: customerName, updated_at: new Date().toISOString() })
            .eq("id", existing.id)
            .select("id,wa_id,customer_name,status,last_message_at,created_at,updated_at")
            .single();
          return jsonResponse({ conversation: updated ?? existing, created: false });
        }
        return jsonResponse({ conversation: existing, created: false });
      }

      const now = new Date().toISOString();
      const { data: created, error: createErr } = await db
        .from("whatsapp_conversations")
        .insert({
          wa_id: waId,
          customer_name: customerName,
          status: "open",
          last_message_at: now,
          updated_at: now,
        })
        .select("id,wa_id,customer_name,status,last_message_at,created_at,updated_at")
        .single();
      if (createErr) throw createErr;
      return jsonResponse({ conversation: created, created: true });
    }

    if (action === "messages") {
      const id = String(body.conversation_id ?? "");
      if (!id) return jsonResponse({ error: "conversation_id required" }, 400);
      const { data, error } = await db
        .from("whatsapp_messages")
        .select(
          "id,conversation_id,wa_message_id,direction,message_type,message_text,media_id,delivery_status,raw_payload,created_at",
        )
        .eq("conversation_id", id)
        .order("created_at", { ascending: true })
        .limit(500);
      if (error) throw error;
      return jsonResponse({ messages: data ?? [] });
    }

    // Default action: "list"
    const { data: convos, error } = await db
      .from("whatsapp_conversations")
      .select("id,wa_id,customer_name,status,last_message_at,created_at,updated_at")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(200);
    if (error) throw error;

    const rows = convos ?? [];
    const ids = rows.map((c) => c.id);
    const lastMetaInboundMap = new Map<string, string>();
    const lastWebInboundMap = new Map<string, string>();
    const lastPreviewMap = new Map<string, { text: string | null; direction: string; type: string; status: string | null }>();

    if (ids.length > 0) {
      const { data: recentMsgs } = await db
        .from("whatsapp_messages")
        .select("conversation_id,direction,message_type,message_text,delivery_status,raw_payload,created_at")
        .in("conversation_id", ids)
        .order("created_at", { ascending: false })
        .limit(500);

      for (const m of recentMsgs ?? []) {
        if (!lastPreviewMap.has(m.conversation_id)) {
          lastPreviewMap.set(m.conversation_id, {
            text: m.message_text,
            direction: m.direction,
            type: m.message_type,
            status: m.delivery_status,
          });
        }
        if (m.direction === "inbound") {
          const isWeb = m.raw_payload && typeof m.raw_payload === "object" && (m.raw_payload as any).source === "web_widget";
          if (isWeb) {
            if (!lastWebInboundMap.has(m.conversation_id)) {
              lastWebInboundMap.set(m.conversation_id, m.created_at);
            }
          } else if (!lastMetaInboundMap.has(m.conversation_id)) {
            lastMetaInboundMap.set(m.conversation_id, m.created_at);
          }
        }
      }
    }

    const enriched = rows.map((c) => {
      const lastMetaInbound = lastMetaInboundMap.get(c.id) ?? null;
      const lastWebInbound = lastWebInboundMap.get(c.id) ?? null;
      const preview = lastPreviewMap.get(c.id) ?? null;
      const windowExpiresAt = lastMetaInbound
        ? new Date(new Date(lastMetaInbound).getTime() + 24 * 60 * 60 * 1000).toISOString()
        : null;
      const windowOpen = windowExpiresAt ? new Date(windowExpiresAt).getTime() > Date.now() : false;
      const webChatActive = lastWebInbound
        ? new Date(lastWebInbound).getTime() + 24 * 60 * 60 * 1000 > Date.now()
        : false;
      return {
        ...c,
        last_inbound_at: lastMetaInbound || lastWebInbound,
        last_web_inbound_at: lastWebInbound,
        window_expires_at: windowExpiresAt,
        window_open: windowOpen,
        web_chat_active: webChatActive,
        last_preview: preview,
      };
    });

    return jsonResponse({ conversations: enriched });
  } catch (e) {
    console.error("whatsapp-inbox error", e);
    return jsonResponse({ error: "Unable to load WhatsApp inbox" }, 500);
  }
});
