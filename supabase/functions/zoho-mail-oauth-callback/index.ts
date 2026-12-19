// ============================================================================
// PILARK Composites — Zoho Mail OAuth Callback (Multi-Mailbox: Sales + Finance)
// ============================================================================
// • id = 1: sales@pilarkomposit.com (existing CMS Sales email integration)
// • id = 2: finance@pilarkomposit.com (dedicated private Clara Finance mailbox,
//           READ-ONLY ZohoMail.accounts.READ + ZohoMail.messages.READ)
// Supports secure single-use ticket redirect:
//   GET ?connect=finance&ticket=<state-ticket>
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const respondHtml = (title: string, bodyHtml: string, status = 200, ok = true) =>
  new Response(
    `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} · PILARK Composites</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#071625; color:#f4f7fb; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; box-sizing:border-box; }
    .card { max-width:460px; width:100%; background:#0d253e; border:1px solid ${ok ? "rgba(8,166,232,0.35)" : "rgba(248,113,113,0.4)"}; border-radius:18px; padding:28px 24px; box-shadow:0 24px 60px rgba(0,0,0,0.45); }
    .badge { display:inline-block; font-size:11px; letter-spacing:1.4px; text-transform:uppercase; font-weight:700; color:${ok ? "#38bdf8" : "#f87171"}; margin-bottom:10px; }
    h2 { margin:0 0 12px; font-size:21px; line-height:1.3; color:#ffffff; }
    p { margin:0 0 12px; font-size:14px; line-height:1.6; color:#cbd5e1; }
    .pill { display:inline-block; background:rgba(8,166,232,0.14); border:1px solid rgba(8,166,232,0.35); color:#7dd3fc; padding:5px 12px; border-radius:999px; font-weight:600; font-size:13px; margin:4px 0 14px; }
    .foot { margin-top:18px; padding-top:14px; border-top:1px solid rgba(255,255,255,0.1); font-size:12px; color:#94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">PILARK COMPOSITES · FINANCE CONTROL</div>
    <h2>${title}</h2>
    ${bodyHtml}
    <div class="foot">PT Panca Integra Laguna Reksa · Zoho Mail OAuth Bridge</div>
  </div>
</body>
</html>`,
    {
      status,
      headers: {
        ...cors,
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );

function mailBaseFromApiDomain(apiDomain?: string | null): string {
  const dom = String(apiDomain || "https://www.zohoapis.com").toLowerCase();
  if (dom.includes(".zohoapis.eu")) return "https://mail.zoho.eu";
  if (dom.includes(".zohoapis.in")) return "https://mail.zoho.in";
  if (dom.includes(".zohoapis.com.au")) return "https://mail.zoho.com.au";
  if (dom.includes(".zohoapis.jp")) return "https://mail.zoho.jp";
  return "https://mail.zoho.com";
}

function accountsBaseFromLocation(location?: string | null): string {
  const loc = String(location || "us").toLowerCase();
  if (loc === "eu") return "https://accounts.zoho.eu";
  if (loc === "in") return "https://accounts.zoho.in";
  if (loc === "au") return "https://accounts.zoho.com.au";
  if (loc === "jp") return "https://accounts.zoho.jp";
  return "https://accounts.zoho.com";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return respondHtml("Method Not Allowed", "<p>Hanya metode GET yang diizinkan.</p>", 405, false);

  const url = new URL(req.url);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const clientId = Deno.env.get("ZOHO_CLIENT_ID");
  const clientSecret = Deno.env.get("ZOHO_CLIENT_SECRET");
  const redirectUri = Deno.env.get("ZOHO_REDIRECT_URI");

  if (!supabaseUrl || !serviceKey || !clientId || !clientSecret || !redirectUri) {
    return respondHtml(
      "Konfigurasi Zoho Belum Lengkap",
      "<p>Secret Zoho OAuth belum lengkap di Supabase.</p>",
      500,
      false,
    );
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });
  const now = new Date().toISOString();

  // --------------------------------------------------------------------------
  // ROUTE A: One-Click Secure Start for finance@pilarkomposit.com (READ-ONLY)
  // GET ?connect=finance&ticket=<ticket_stored_in_zoho_mail_oauth_states>
  // --------------------------------------------------------------------------
  const connectTarget = (url.searchParams.get("connect") || "").toLowerCase().trim();
  const ticket = (url.searchParams.get("ticket") || "").trim();
  if (connectTarget === "finance" && ticket) {
    const ticketStateKey = `ticket_finance_${ticket}`;
    const { data: ticketRow } = await supabase
      .from("zoho_mail_oauth_states")
      .select("state,expires_at")
      .eq("state", ticketStateKey)
      .gt("expires_at", now)
      .maybeSingle();

    if (!ticketRow) {
      return respondHtml(
        "Link Otorisasi Sudah Kadaluarsa",
        "<p>Link koneksi khusus <b>finance@pilarkomposit.com</b> sudah digunakan atau melewati batas waktu. Silakan minta link baru dari sistem PILARK.</p>",
        400,
        false,
      );
    }

    // Create a fresh short-lived OAuth state prefixed with finance_
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const oauthState = `finance_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    const stateExpires = new Date(Date.now() + 20 * 60 * 1000).toISOString();
    const { error: insErr } = await supabase
      .from("zoho_mail_oauth_states")
      .insert({ state: oauthState, expires_at: stateExpires });
    if (insErr) {
      return respondHtml("Gagal Memulai Sesi OAuth", "<p>Silakan coba klik ulang link otorisasi.</p>", 500, false);
    }

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "ZohoMail.accounts.READ,ZohoMail.messages.READ",
      access_type: "offline",
      prompt: "consent",
      state: oauthState,
    });
    return Response.redirect(`https://accounts.zoho.com/oauth/v2/auth?${params.toString()}`, 302);
  }

  // --------------------------------------------------------------------------
  // ROUTE B: Standard Zoho OAuth Callback (?code=...&state=...)
  // --------------------------------------------------------------------------
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");
  const location = url.searchParams.get("location");

  if (oauthError) {
    return respondHtml(
      "Otorisasi Zoho Dibatalkan",
      "<p>Izin akses Zoho Mail belum disetujui. Bapak dapat menutup tab ini dan mencoba lagi kapan saja.</p>",
      400,
      false,
    );
  }
  if (!code || !state) {
    return respondHtml(
      "Parameter Otorisasi Tidak Lengkap",
      "<p>Kode otorisasi atau state tidak ditemukan. Silakan ulangi proses koneksi.</p>",
      400,
      false,
    );
  }

  const { data: stateRow, error: stateErr } = await supabase
    .from("zoho_mail_oauth_states")
    .select("state,expires_at")
    .eq("state", state)
    .gt("expires_at", now)
    .maybeSingle();

  if (stateErr || !stateRow) {
    return respondHtml(
      "Sesi Otorisasi Kadaluarsa",
      "<p>Sesi otorisasi sudah habis atau tidak valid. Silakan klik ulang link koneksi.</p>",
      400,
      false,
    );
  }
  await supabase.from("zoho_mail_oauth_states").delete().eq("state", state);

  const isFinanceFlow = state.startsWith("finance_");
  const accountsBase = accountsBaseFromLocation(location);
  const scopeStr = isFinanceFlow
    ? "ZohoMail.accounts.READ,ZohoMail.messages.READ"
    : "ZohoMail.accounts.READ,ZohoMail.messages.READ,ZohoMail.messages.CREATE";

  const form = new URLSearchParams({
    code,
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    scope: scopeStr,
  });

  const tokenResponse = await fetch(`${accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));

  const targetRowId = isFinanceFlow ? 2 : 1;
  const { data: previousToken } = await supabase
    .from("zoho_mail_oauth_tokens")
    .select("client_id,refresh_token")
    .eq("id", targetRowId)
    .maybeSingle();

  const effectiveRefreshToken =
    tokenData.refresh_token ||
    (previousToken?.client_id === clientId ? previousToken?.refresh_token : null);

  if (!tokenResponse.ok || tokenData.error || !tokenData.access_token || !effectiveRefreshToken) {
    console.error("Zoho token exchange failed", tokenData.error || "refresh_token_missing", tokenResponse.status);
    return respondHtml(
      "Otorisasi Zoho Gagal Diselesaikan",
      `<p>Zoho tidak mengembalikan token akses/refresh (${String(tokenData.error || tokenResponse.status)}). Silakan ulangi proses otorisasi.</p>`,
      400,
      false,
    );
  }

  const apiDomain = String(tokenData.api_domain || "https://www.zohoapis.com");
  let resolvedMailboxEmail = isFinanceFlow
    ? "finance@pilarkomposit.com"
    : (Deno.env.get("ZOHO_MAILBOX_EMAIL") || "sales@pilarkomposit.com").toLowerCase();

  // Verify actual Zoho mailbox identity via /api/accounts
  try {
    const mailBase = mailBaseFromApiDomain(apiDomain);
    const accRes = await fetch(`${mailBase}/api/accounts`, {
      headers: { Authorization: `Zoho-oauthtoken ${tokenData.access_token}` },
    });
    const accJson = await accRes.json().catch(() => ({}));
    const accounts = Array.isArray(accJson?.data) ? accJson.data : [];
    const primaryEmail = String(
      accounts[0]?.primaryEmailAddress || accounts[0]?.mailboxAddress || "",
    )
      .toLowerCase()
      .trim();

    if (isFinanceFlow && primaryEmail) {
      if (primaryEmail === "sales@pilarkomposit.com") {
        return respondHtml(
          "Akun Zoho Masih Login ke sales@pilarkomposit.com",
          `<p>Browser Bapak saat ini masih login ke <span class="pill">${primaryEmail}</span>.</p>
           <p>Agar inbox Finance terpisah 100% dari Sales, silakan <b>Sign Out dari Zoho</b> (atau buka link di tab <b>Incognito / Private</b>), lalu login menggunakan <b>finance@pilarkomposit.com</b> dan klik Accept.</p>`,
          400,
          false,
        );
      }
      resolvedMailboxEmail = primaryEmail;
    }
  } catch (accErr) {
    console.warn("Could not verify Zoho account email:", accErr);
  }

  const row = {
    id: targetRowId,
    mailbox_email: resolvedMailboxEmail,
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: effectiveRefreshToken,
    access_token: tokenData.access_token || null,
    access_token_expires_at: new Date(Date.now() + Number(tokenData.expires_in || 3600) * 1000).toISOString(),
    api_domain: apiDomain,
    scopes: String(tokenData.scope || scopeStr).split(/[ ,]+/).filter(Boolean),
    connected_at: now,
    updated_at: now,
  };

  const { error: saveErr } = await supabase
    .from("zoho_mail_oauth_tokens")
    .upsert(row, { onConflict: "id" });

  if (saveErr) {
    console.error("Zoho token storage failed", saveErr.message);
    return respondHtml(
      "Gagal Menyimpan Token Zoho",
      "<p>Otorisasi Zoho berhasil, tetapi penyimpanan token ke database gagal. Silakan hubungi admin sistem.</p>",
      500,
      false,
    );
  }

  if (isFinanceFlow) {
    // Also clean up any finance connect tickets once connected
    await supabase.from("zoho_mail_oauth_states").delete().like("state", "ticket_finance_%");
    return respondHtml(
      "Berhasil Tersambung ke Clara!",
      `<div class="pill">✅ ${resolvedMailboxEmail} (Read-Only)</div>
       <p>Inbox khusus Finance sudah terhubung secara <b>privat &amp; terpisah</b> dari <b>sales@pilarkomposit.com</b>.</p>
       <p>Besok pagi pukul <b>07:00 WIB</b> (atau kapan pun email Kopra by Mandiri masuk), Clara sudah bisa langsung membaca file mutasi <b>.XLS</b>, melakukan rekonsiliasi terhadap Odoo 20, dan menyusun PDF standar PILARK.</p>
       <p>Bapak dapat menutup halaman ini sekarang.</p>`,
      200,
      true,
    );
  }

  return Response.redirect("https://pilarkomposit.com/admin.html?zoho=connected", 302);
});
