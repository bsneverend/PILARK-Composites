import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  WA_CORS_HEADERS,
  diagnoseMetaError,
  getFinanceManagerConfig,
  getWhatsAppConfig,
  isFinanceManagerPhone,
  jsonResponse,
  normalizeWaPhone,
  sendPrivateFinanceWhatsApp,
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

  const secretKeys = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const isServiceCall = token === service.trim() || secretKeys.includes(token);

  if (!isServiceCall) {
    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userData, error: authError } = await userClient.auth.getUser();
    if (authError || !userData.user) return jsonResponse({ error: "Invalid session" }, 401);
  }

  const db = createClient(url, service, { auth: { persistSession: false } });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "list");

    if (action === "ensure_finance_templates") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { apiToken, graphVersion, wabaId } = getWhatsAppConfig();
      const { introTemplate, updateTemplate, templateLang } = getFinanceManagerConfig();
      if (!apiToken || !wabaId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_WABA_ID belum diatur." }, 400);
      }

      const listRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=50`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const listJson = await listRes.json().catch(() => ({}));
      if (!listRes.ok) {
        return jsonResponse({ ok: false, error: "Gagal membaca template Meta.", raw: listJson });
      }
      const allTemplates = Array.isArray(listJson?.data) ? listJson.data : [];

      const specs = [
        {
          name: introTemplate,
          language: templateLang,
          category: "MARKETING",
          parameter_format: "POSITIONAL",
          components: [
            {
              type: "BODY",
              text:
                "Halo {{1}}, salam kenal ya Bu. Saya Clara, Finance Controller dari Divisi Finance & Accounting PILARK Composites. " +
                "Sehari-hari saya akan bantu pantau kas/bank, AR/AP, Expense Center, dan draft Odoo, serta izin kirim update singkat tiap hari kerja jam 08:30 WIB. " +
                "Kapan pun Ibu perlu cek data atau tindak lanjut transaksi, langsung chat saya aja ya Bu.",
              example: {
                body_text: [["Ibu Manager"]],
              },
            },
          ],
        },
        {
          name: updateTemplate,
          language: templateLang,
          category: "UTILITY",
          parameter_format: "POSITIONAL",
          components: [
            {
              type: "BODY",
              text:
                "Halo {{1}}, izin update singkat dari Clara (Finance PILARK) untuk {{2}}: {{3}}. " +
                "Kalau Ibu mau dibantu cek detail atau proses di Odoo, langsung chat saya aja ya Bu.",
              example: {
                body_text: [[
                  "Ibu Manager",
                  "18 Des 2026",
                  "Kas & Bank Rp33.817.210, ada 2 draft Expense Center yang siap dicek hari ini",
                ]],
              },
            },
          ],
        },
      ];

      const results: Record<string, unknown> = {};
      for (const spec of specs) {
        const existing = allTemplates.find(
          (t: any) => String(t.name || "") === spec.name && String(t.language || "") === spec.language,
        );
        if (existing) {
          results[spec.name] = { created: false, template: existing };
          continue;
        }
        const cr = await fetch(`https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(spec),
        });
        const cj = await cr.json().catch(() => ({}));
        results[spec.name] = { created: cr.ok, ok: cr.ok, template: cj };
      }

      return jsonResponse({ ok: true, results });
    }

    if (action === "delete_templates") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { apiToken, graphVersion, wabaId } = getWhatsAppConfig();
      if (!apiToken || !wabaId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_WABA_ID belum diatur." }, 400);
      }
      const names = Array.isArray(body.names)
        ? body.names.map((n: unknown) => String(n || "").trim()).filter(Boolean)
        : [];
      const deleted: Record<string, unknown> = {};
      for (const name of names) {
        const delRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?name=${encodeURIComponent(name)}`,
          { method: "DELETE", headers: { Authorization: `Bearer ${apiToken}` } },
        );
        const delJson = await delRes.json().catch(() => ({}));
        deleted[name] = { ok: delRes.ok, status: delRes.status, result: delJson };
      }
      const listRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason,components&limit=50`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const listJson = await listRes.json().catch(() => ({}));
      return jsonResponse({
        ok: true,
        deleted,
        remaining_templates: Array.isArray(listJson?.data) ? listJson.data : [],
      });
    }

    if (action === "get_business_profile") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { apiToken, phoneId, graphVersion, wabaId } = getWhatsAppConfig();
      if (!apiToken || !phoneId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_PHONE_NUMBER_ID belum diatur." }, 400);
      }

      const [profRes, phoneRes, tplRes] = await Promise.all([
        fetch(
          `https://graph.facebook.com/${graphVersion}/${phoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
          { headers: { Authorization: `Bearer ${apiToken}` } },
        ),
        fetch(
          `https://graph.facebook.com/${graphVersion}/${phoneId}?fields=id,display_phone_number,verified_name,quality_rating,status,code_verification_status,name_status,is_official_business_account,account_mode`,
          { headers: { Authorization: `Bearer ${apiToken}` } },
        ),
        wabaId
          ? fetch(
              `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=50`,
              { headers: { Authorization: `Bearer ${apiToken}` } },
            )
          : Promise.resolve(null),
      ]);

      const profJson = await profRes.json().catch(() => ({}));
      const phoneJson = await phoneRes.json().catch(() => ({}));
      const tplJson = tplRes ? await tplRes.json().catch(() => ({})) : {};

      return jsonResponse({
        ok: profRes.ok && phoneRes.ok,
        profile: Array.isArray(profJson?.data) ? profJson.data[0] || {} : profJson,
        phone: phoneJson,
        templates: Array.isArray(tplJson?.data) ? tplJson.data : [],
      });
    }

    if (action === "set_identity_change_check") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
      if (!apiToken || !phoneId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_PHONE_NUMBER_ID belum diatur." }, 400);
      }
      const enable = body.enable !== false;
      const setRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/settings`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          user_identity_change: {
            enable_identity_key_check: enable,
          },
        }),
      });
      const setJson = await setRes.json().catch(() => ({}));
      const getRes = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/settings`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      const getJson = await getRes.json().catch(() => ({}));
      return jsonResponse({
        ok: setRes.ok && Boolean(setJson?.success !== false),
        requested_enable: enable,
        update_result: setJson,
        current_settings: getJson,
      });
    }

    if (action === "adopt_finance_manager_identity") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { data: rows } = await adminDb
        .from("finance_manager_identity_monitor")
        .select("*")
        .limit(1);
      const cur = rows?.[0];
      if (!cur) return jsonResponse({ ok: false, error: "Belum ada record baseline Finance Manager." }, 404);
      const nextHash = String(body.new_hash || cur.last_seen_identity_key_hash || "").trim();
      if (!nextHash) return jsonResponse({ ok: false, error: "Belum ada hash baru untuk diadopsi." }, 400);
      const nowIso = new Date().toISOString();
      await adminDb
        .from("finance_manager_identity_monitor")
        .update({
          trusted_identity_key_hash: nextHash,
          status: "trusted",
          last_verified_at: nowIso,
          last_change_reason: "Re-verified & adopted by Director",
          updated_at: nowIso,
        })
        .eq("wa_id", cur.wa_id);
      await adminDb.from("finance_manager_identity_events").insert({
        wa_id: cur.wa_id,
        event_type: "baseline_reverified",
        previous_hash: cur.trusted_identity_key_hash,
        new_hash: nextHash,
        detail: "Director verified and adopted new WhatsApp identity key.",
      });
      return jsonResponse({ ok: true, status: "trusted" });
    }

    if (action === "update_business_profile") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const { apiToken, phoneId, graphVersion } = getWhatsAppConfig();
      if (!apiToken || !phoneId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_PHONE_NUMBER_ID belum diatur." }, 400);
      }

      // 1. Read current WhatsApp Business Profile
      const curRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${phoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const curJson = await curRes.json().catch(() => ({}));
      const currentProfile = Array.isArray(curJson?.data) ? curJson.data[0] || {} : {};

      let profileHandle: string | null = null;
      if (body.image_base64) {
        const appId = String(body.app_id || Deno.env.get("META_APP_ID") || "1785117466313714").trim();
        const mimeType = String(body.mime_type || "image/jpeg").trim();
        const rawB64 = String(body.image_base64).replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
        const binStr = atob(rawB64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

        // 2a. Start Meta Resumable Upload Session
        const sessRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(appId)}/uploads?file_length=${bytes.byteLength}&file_type=${encodeURIComponent(mimeType)}`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${apiToken}` },
          },
        );
        const sessJson = await sessRes.json().catch(() => ({}));
        if (!sessRes.ok || !sessJson?.id) {
          return jsonResponse({
            ok: false,
            step: "create_upload_session",
            error: sessJson?.error?.message || "Failed to start Meta upload session",
            raw: sessJson,
            current_profile: currentProfile,
          });
        }

        // 2b. Upload raw bytes to session to receive profile_picture_handle ("h")
        const upRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${sessJson.id}`,
          {
            method: "POST",
            headers: {
              Authorization: `OAuth ${apiToken}`,
              file_offset: "0",
              "Content-Type": mimeType,
            },
            body: bytes,
          },
        );
        const upJson = await upRes.json().catch(() => ({}));
        if (!upRes.ok || !upJson?.h) {
          return jsonResponse({
            ok: false,
            step: "upload_bytes",
            error: upJson?.error?.message || "Failed to upload avatar bytes to Meta",
            raw: upJson,
            current_profile: currentProfile,
          });
        }
        profileHandle = String(upJson.h);
      }

      // 3. Patch WhatsApp Business Profile (only fill optional text fields if currently empty unless explicitly passed)
      const updatePayload: Record<string, unknown> = {
        messaging_product: "whatsapp",
      };
      if (profileHandle) updatePayload.profile_picture_handle = profileHandle;
      if (body.about || !currentProfile.about) {
        updatePayload.about = String(body.about || "PILARK Composites — Industrial FRP, GRP & GFRP Solutions");
      }
      if (body.description || !currentProfile.description) {
        updatePayload.description = String(
          body.description ||
            "PT Panca Integra Laguna Reksa (PILARK Composites) — Solusi manufaktur & rekayasa material komposit FRP, GRP, dan GFRP untuk proyek industri & infrastruktur Indonesia.",
        );
      }
      if (body.address) {
        updatePayload.address = String(body.address);
      }
      if (body.email) {
        updatePayload.email = String(body.email);
      }
      if (body.websites || !Array.isArray(currentProfile.websites) || currentProfile.websites.length === 0) {
        updatePayload.websites = Array.isArray(body.websites) ? body.websites : ["https://pilarkomposit.com"];
      }
      if (body.vertical || !currentProfile.vertical) {
        updatePayload.vertical = String(body.vertical || "INDUS");
      }

      const patchRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${phoneId}/whatsapp_business_profile`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(updatePayload),
        },
      );
      const patchJson = await patchRes.json().catch(() => ({}));

      // 4. Re-read live profile to confirm profile_picture_url is live
      const verifyRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${phoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const verifyJson = await verifyRes.json().catch(() => ({}));
      const updatedProfile = Array.isArray(verifyJson?.data) ? verifyJson.data[0] || {} : {};

      return jsonResponse({
        ok: patchRes.ok,
        patch_result: patchJson,
        profile: updatedProfile,
      });
    }

    if (action === "send_finance_intro") {
      if (!isServiceCall) return jsonResponse({ error: "Forbidden" }, 403);
      const force = Boolean(body.force);
      if (!force) {
        const { data: existingIntro } = await db
          .from("finance_whatsapp_private_messages")
          .select("id, delivery_status, created_at")
          .eq("message_kind", "intro")
          .in("delivery_status", ["sent", "delivered", "read"])
          .limit(1);
        if (existingIntro && existingIntro.length > 0) {
          return jsonResponse({ ok: true, already_sent: true, intro: existingIntro[0] });
        }
      }
      const res = await sendPrivateFinanceWhatsApp(db, { messageKind: "intro" });
      return jsonResponse(res);
    }

    if (action === "ensure_web_reply_template") {
      const { apiToken, graphVersion, wabaId } = getWhatsAppConfig();
      if (!apiToken || !wabaId) {
        return jsonResponse({ ok: false, error: "WHATSAPP_ACCESS_TOKEN atau WHATSAPP_WABA_ID belum diatur." }, 400);
      }
      const tplName = String(body.name ?? Deno.env.get("WHATSAPP_WEB_REPLY_TEMPLATE") ?? "pilark_nadia_web_reply").trim();
      const tplLang = String(body.language ?? Deno.env.get("WHATSAPP_WEB_REPLY_TEMPLATE_LANG") ?? "id").trim();

      const listRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=50`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const listJson = await listRes.json().catch(() => ({}));
      if (!listRes.ok) {
        return jsonResponse({
          ok: false,
          error: "Gagal membaca daftar template dari Meta.",
          diagnosis: diagnoseMetaError(listJson, "Template list failed"),
          raw: listJson,
        });
      }

      const allTemplates = Array.isArray(listJson?.data) ? listJson.data : [];
      const existing = allTemplates.find(
        (t: any) => String(t.name || "") === tplName && String(t.language || "") === tplLang,
      );
      if (existing) {
        return jsonResponse({
          ok: true,
          created: false,
          template: existing,
          all_templates: allTemplates,
        });
      }

      const payload = {
        name: tplName,
        language: tplLang,
        category: "MARKETING",
        parameter_format: "POSITIONAL",
        components: [
          {
            type: "BODY",
            text:
              "Halo {{1}}, terima kasih banyak sudah menghubungi PILARK Composites melalui website kami.\n\n" +
              "Saya Nadia dari tim PILARK Composites, izin meneruskan tanggapan atas pertanyaan Anda langsung melalui WhatsApp agar komunikasi kita lebih cepat dan nyaman:\n\n" +
              "{{2}}\n\n" +
              "Jika masih ada hal yang ingin didiskusikan terkait spesifikasi produk, kebutuhan proyek, atau penawaran harga, silakan langsung chat saya kapan saja ya. Dengan senang hati saya bantu.",
            example: {
              body_text: [[
                "Budi Santoso",
                "Kami menyediakan FRP Grating Molded dan Pultruded serta GRP Jacking Pipe sesuai spesifikasi proyek Anda. Boleh diinfokan ukuran dan estimasi volumenya?",
              ]],
            },
          },
        ],
      };

      const createRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const createJson = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        return jsonResponse({
          ok: false,
          created: false,
          error: createJson?.error?.error_user_msg || createJson?.error?.message || "Gagal membuat template di Meta.",
          diagnosis: diagnoseMetaError(createJson, "Template creation failed"),
          raw: createJson,
          all_templates: allTemplates,
        });
      }

      return jsonResponse({
        ok: true,
        created: true,
        template: createJson,
        all_templates: allTemplates,
      });
    }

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
              .filter(
                (t: any) =>
                  String(t.status || "").toUpperCase() === "APPROVED" &&
                  !String(t.name || "").startsWith("pilark_finance_"),
              )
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

    if (action === "ensure_waba_subscription") {
      const { apiToken, graphVersion, wabaId } = getWhatsAppConfig();
      if (!apiToken || !wabaId) {
        return jsonResponse({ ok: false, error: "Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_WABA_ID" }, 400);
      }
      const beforeRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const beforeJson = await beforeRes.json().catch(() => ({}));

      const subRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`,
        { method: "POST", headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const subJson = await subRes.json().catch(() => ({}));

      const afterRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`,
        { headers: { Authorization: `Bearer ${apiToken}` } },
      );
      const afterJson = await afterRes.json().catch(() => ({}));

      return jsonResponse({
        ok: subRes.ok,
        waba_id: wabaId,
        before: beforeJson,
        subscribe_result: subJson,
        after: afterJson,
      }, subRes.ok ? 200 : 502);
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
      if (isFinanceManagerPhone(waId)) {
        return jsonResponse(
          { error: "Nomor ini merupakan kanal privat internal dan tidak ditampilkan di WhatsApp Center." },
          403,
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
      const { data: convoCheck } = await db
        .from("whatsapp_conversations")
        .select("wa_id")
        .eq("id", id)
        .maybeSingle();
      if (convoCheck?.wa_id && isFinanceManagerPhone(convoCheck.wa_id)) {
        return jsonResponse({ messages: [] });
      }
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

    const rows = (convos ?? []).filter((c) => !isFinanceManagerPhone(c.wa_id));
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
