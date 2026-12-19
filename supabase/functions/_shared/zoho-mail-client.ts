// ============================================================================
// PILARK AI Office — Zoho Mail API Reader (OAuth Refresh + Search + Attachments)
// ============================================================================
// Reads directly from connected `public.zoho_mail_oauth_tokens` mailbox
// (already authorized with ZohoMail.accounts.READ + ZohoMail.messages.READ).
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface ZohoMailMessageSummary {
  messageId: string;
  folderId: string;
  subject: string;
  sender: string;
  fromAddress: string;
  receivedTimeMs: number;
  receivedWib: string;
  hasAttachment: boolean;
  summary: string;
}

export interface ZohoMailAttachmentFile {
  attachmentId: string;
  attachmentName: string;
  attachmentSize: number;
  bytes: Uint8Array;
}

export interface ZohoMailSession {
  accessToken: string;
  apiBase: string;
  accountId: string;
  mailboxEmail: string;
}

function zohoMailBaseFromApiDomain(apiDomain?: string | null): string {
  const dom = String(apiDomain || "https://www.zohoapis.com").toLowerCase();
  if (dom.includes(".zohoapis.eu")) return "https://mail.zoho.eu";
  if (dom.includes(".zohoapis.in")) return "https://mail.zoho.in";
  if (dom.includes(".zohoapis.com.au")) return "https://mail.zoho.com.au";
  if (dom.includes(".zohoapis.jp")) return "https://mail.zoho.jp";
  return "https://mail.zoho.com";
}

function zohoAccountsBaseFromApiDomain(apiDomain?: string | null): string {
  const dom = String(apiDomain || "https://www.zohoapis.com").toLowerCase();
  if (dom.includes(".zohoapis.eu")) return "https://accounts.zoho.eu";
  if (dom.includes(".zohoapis.in")) return "https://accounts.zoho.in";
  if (dom.includes(".zohoapis.com.au")) return "https://accounts.zoho.com.au";
  if (dom.includes(".zohoapis.jp")) return "https://accounts.zoho.jp";
  return "https://accounts.zoho.com";
}

export async function getZohoMailSession(
  adminDb: SupabaseClient,
  preferredEmail?: string | null,
): Promise<{ ok: boolean; session?: ZohoMailSession; error?: string }> {
  const { data: allRows, error } = await adminDb
    .from("zoho_mail_oauth_tokens")
    .select("*")
    .order("id", { ascending: true })
    .limit(10);
  if (error || !allRows || allRows.length === 0) {
    return { ok: false, error: "Belum ada akun Zoho Mail yang terhubung di zoho_mail_oauth_tokens." };
  }
  const preferredNorm = preferredEmail ? preferredEmail.trim().toLowerCase() : "";
  const row = (
    (preferredNorm
      ? allRows.find((r: Record<string, unknown>) => String(r.mailbox_email || "").toLowerCase() === preferredNorm)
      : null) ||
    allRows.find((r: Record<string, unknown>) => /finance/i.test(String(r.mailbox_email || ""))) ||
    allRows[0]
  ) as Record<string, unknown>;
  const mailboxEmail = String(row.mailbox_email || "");
  const apiDomain = String(row.api_domain || "https://www.zohoapis.com");
  const mailBase = zohoMailBaseFromApiDomain(apiDomain);
  const accountsBase = zohoAccountsBaseFromApiDomain(apiDomain);

  let accessToken = String(row.access_token || "").trim();
  const expiresAtMs = row.access_token_expires_at ? new Date(String(row.access_token_expires_at)).getTime() : 0;
  const needsRefresh = !accessToken || !expiresAtMs || Date.now() > expiresAtMs - 120_000;

  if (needsRefresh) {
    const refreshToken = String(row.refresh_token || "").trim();
    const clientId = String(row.client_id || Deno.env.get("ZOHO_CLIENT_ID") || "").trim();
    const clientSecret = String(row.client_secret || Deno.env.get("ZOHO_CLIENT_SECRET") || "").trim();
    if (!refreshToken || !clientId || !clientSecret) {
      return { ok: false, error: "Kredensial refresh token Zoho Mail tidak lengkap." };
    }
    const form = new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    });
    const tokRes = await fetch(`${accountsBase}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tokJson = await tokRes.json().catch(() => ({}));
    if (!tokRes.ok || !tokJson?.access_token) {
      return {
        ok: false,
        error: `Gagal refresh token Zoho Mail: ${String(tokJson?.error || tokRes.status)}`,
      };
    }
    accessToken = String(tokJson.access_token);
    const expiresInSec = Number(tokJson.expires_in || 3600);
    const nextExpIso = new Date(Date.now() + expiresInSec * 1000).toISOString();
    await adminDb
      .from("zoho_mail_oauth_tokens")
      .update({
        access_token: accessToken,
        access_token_expires_at: nextExpIso,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
  }

  // Resolve Zoho Mail accountId
  const accRes = await fetch(`${mailBase}/api/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const accJson = await accRes.json().catch(() => ({}));
  const accounts = Array.isArray(accJson?.data) ? accJson.data : [];
  if (!accRes.ok || accounts.length === 0) {
    return {
      ok: false,
      error: `Gagal membaca akun Zoho Mail (${accRes.status}): ${String(accJson?.data?.moreInfo || accJson?.status?.description || "unknown")}`,
    };
  }
  const matchedAcc =
    accounts.find((a: any) =>
      String(a?.primaryEmailAddress || a?.mailboxAddress || "").toLowerCase() === mailboxEmail.toLowerCase(),
    ) || accounts[0];
  const accountId = String(matchedAcc?.accountId || "");
  if (!accountId) {
    return { ok: false, error: "accountId Zoho Mail tidak ditemukan." };
  }

  return {
    ok: true,
    session: {
      accessToken,
      apiBase: mailBase,
      accountId,
      mailboxEmail: String(matchedAcc?.primaryEmailAddress || mailboxEmail),
    },
  };
}

export async function searchZohoMailMessages(
  session: ZohoMailSession,
  opts: { searchKey?: string; limit?: number },
): Promise<{ ok: boolean; messages: ZohoMailMessageSummary[]; error?: string }> {
  const limit = Math.min(Math.max(Number(opts.limit || 15), 1), 30);
  const endpoint = opts.searchKey
    ? `${session.apiBase}/api/accounts/${encodeURIComponent(session.accountId)}/messages/search?searchKey=${encodeURIComponent(opts.searchKey)}&limit=${limit}`
    : `${session.apiBase}/api/accounts/${encodeURIComponent(session.accountId)}/messages/view?limit=${limit}&sortorder=false`;

  const res = await fetch(endpoint, {
    headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      messages: [],
      error: `Zoho Mail API error (${res.status}): ${String(json?.data?.moreInfo || json?.status?.description || "unknown")}`,
    };
  }
  const rawList = Array.isArray(json?.data) ? json.data : [];
  const messages: ZohoMailMessageSummary[] = rawList.map((m: any) => {
    const ms = Number(m?.receivedTime || m?.sentDateInGMT || 0);
    return {
      messageId: String(m?.messageId || ""),
      folderId: String(m?.folderId || ""),
      subject: String(m?.subject || "(Tanpa Subjek)"),
      sender: String(m?.sender || ""),
      fromAddress: String(m?.fromAddress || ""),
      receivedTimeMs: ms,
      receivedWib: ms > 0
        ? new Date(ms).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" })
        : "",
      hasAttachment: String(m?.hasAttachment || "0") === "1" || m?.hasAttachment === true,
      summary: String(m?.summary || "").slice(0, 300),
    };
  });
  return { ok: true, messages };
}

export async function fetchZohoMessageContentAndAttachments(
  session: ZohoMailSession,
  folderId: string,
  messageId: string,
): Promise<{
  ok: boolean;
  plainText: string;
  attachments: ZohoMailAttachmentFile[];
  allAttachmentNames: string[];
  attInfoStatus: number;
  error?: string;
}> {
  const baseMsgUrl = `${session.apiBase}/api/accounts/${encodeURIComponent(session.accountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}`;
  const [contentRes, attInfoRes] = await Promise.all([
    fetch(`${baseMsgUrl}/content`, {
      headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` },
    }),
    fetch(`${baseMsgUrl}/attachmentinfo?includeInline=true`, {
      headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` },
    }),
  ]);

  const contentJson = await contentRes.json().catch(() => ({}));
  const rawHtml = String(contentJson?.data?.content || "");
  const plainText = rawHtml
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 8000);

  const attJson = await attInfoRes.json().catch(() => ({}));
  const attList = Array.isArray(attJson?.data?.attachments)
    ? attJson.data.attachments
    : Array.isArray(attJson?.data)
    ? attJson.data
    : [];
  const allAttachmentNames: string[] = [];
  const attachments: ZohoMailAttachmentFile[] = [];

  for (const a of attList.slice(0, 8)) {
    const attId = String(a?.attachmentId || "");
    const attName = String(a?.attachmentName || a?.name || "attachment");
    const attSize = Number(a?.attachmentSize || a?.size || 0);
    allAttachmentNames.push(attName);
    if (!attId || attSize > 16 * 1024 * 1024) continue;
    // Download spreadsheet, zip archive, statement, or pdf attachments
    if (!/\.(xls|xlsx|csv|zip|txt|mt940|sta|pdf)$/i.test(attName)) continue;
    const binRes = await fetch(
      `${baseMsgUrl}/attachments/${encodeURIComponent(attId)}`,
      { headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` } },
    );
    if (!binRes.ok) continue;
    const buf = new Uint8Array(await binRes.arrayBuffer());
    attachments.push({
      attachmentId: attId,
      attachmentName: attName,
      attachmentSize: buf.byteLength,
      bytes: buf,
    });
  }

  return {
    ok: true,
    plainText,
    attachments,
    allAttachmentNames,
    attInfoStatus: attInfoRes.status,
  };
}
