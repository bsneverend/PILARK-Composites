// ============================================================================
// PILARK Admin CMS & ERP — VAPID Web Push Notification Sender Edge Function
// ============================================================================
// Endpoints (POST JSON):
//   - { action: "get_public_key" }
//   - { action: "test" }  (authenticated user tests push to own devices)
//   - { action: "broadcast", title, body, url?, tag?, target_emails? }
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "POST required" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const vapidPublicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
  const vapidPrivateKey = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
  const vapidSubject = (Deno.env.get("VAPID_SUBJECT") || "mailto:pilarkomposit@gmail.com").trim();

  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse({ error: "VAPID keys are not configured." }, 500);
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const action = String(body?.action || "test");
  if (action === "get_public_key") {
    return jsonResponse({ ok: true, publicKey: vapidPublicKey });
  }

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return jsonResponse({ error: "Missing Authorization header." }, 401);

  const adminDb = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Allow either service_role key (internal backend triggers) or authenticated CMS user
  const isServiceCall = token === serviceKey;
  let callerUser: any = null;
  if (!isServiceCall) {
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return jsonResponse({ error: "Invalid or expired session." }, 401);
    }
    callerUser = userRes.user;
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  let query = adminDb
    .from("push_subscriptions")
    .select("id, user_id, user_email, endpoint, p256dh, auth")
    .eq("is_active", true);

  if (action === "test" && callerUser) {
    query = query.eq("user_id", callerUser.id);
  } else if (Array.isArray(body?.target_emails) && body.target_emails.length > 0) {
    const lowerEmails = body.target_emails.map((e: unknown) => String(e || "").trim().toLowerCase()).filter(Boolean);
    query = query.in("user_email", lowerEmails);
  }

  const { data: subs, error: subErr } = await query;
  if (subErr) return jsonResponse({ error: subErr.message }, 500);
  if (!subs || subs.length === 0) {
    return jsonResponse({ ok: false, sent: 0, error: "Belum ada perangkat yang mengaktifkan push notification." });
  }

  const notificationPayload = JSON.stringify({
    title: action === "test" ? "PILARK Admin CMS" : String(body?.title || "PILARK Notification"),
    body: action === "test"
      ? "Notifikasi Push PWA aktif! Anda akan menerima info Chat, WA, Expense/PRF, Prospek & Meeting secara live."
      : String(body?.body || "Ada pembaruan terbaru di PILARK CMS."),
    url: String(body?.url || "/admin.html"),
    tag: String(body?.tag || (action === "test" ? "pilark-test" : `pilark-${Date.now()}`)),
    icon: "/apple-touch-icon.png",
    badge: "/favicon-32x32.png",
  });

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];

  for (const s of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: s.endpoint,
          keys: { p256dh: s.p256dh, auth: s.auth },
        },
        notificationPayload,
        { urgency: "high", TTL: 3600 },
      );
      sent++;
    } catch (err: any) {
      failed++;
      const code = Number(err?.statusCode || 0);
      if (code === 404 || code === 410) expiredIds.push(s.id);
    }
  }

  if (expiredIds.length > 0) {
    await adminDb.from("push_subscriptions").update({ is_active: false, updated_at: new Date().toISOString() }).in("id", expiredIds);
  }

  return jsonResponse({ ok: sent > 0, sent, failed, deactivated: expiredIds.length });
});
