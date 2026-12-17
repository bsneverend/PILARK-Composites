// Shared helpers for PILARK WhatsApp Cloud API Edge Functions

export const WA_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export const DEFAULT_PHONE_NUMBER_ID = "1494170197116449";
export const DEFAULT_GRAPH_VERSION = "v26.0";

export function getWhatsAppConfig() {
  const apiToken = (Deno.env.get("WHATSAPP_ACCESS_TOKEN") ?? "").trim();
  const phoneId = (Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "").trim() || DEFAULT_PHONE_NUMBER_ID;
  const graphVersion = (Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "").trim() || DEFAULT_GRAPH_VERSION;
  const wabaId = (Deno.env.get("WHATSAPP_WABA_ID") ?? "").trim() || null;
  return { apiToken, phoneId, graphVersion, wabaId };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...WA_CORS_HEADERS, "Content-Type": "application/json" },
  });
}

export function normalizeWaPhone(input: unknown): string {
  const digits = String(input ?? "").replace(/\D+/g, "");
  if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 14) {
    return "62" + digits.slice(1);
  }
  return digits;
}

export function sanitizeWhatsAppText(raw: string): string {
  return String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*{2,3}([^*\n]+?)\*{2,3}/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/(^|[\s([{"'])\*([^*\n]+?)\*(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
    .replace(/(^|[\s([{"'])_([^_\n]+?)_(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^[ \t]*[-*][ \t]+/gm, "• ")
    .replace(/\s*\((?:RAMA|ARIA|NADIA|SINTA|BIMA|GALIH|DARA)\)\s*/gi, (m) =>
      m.startsWith(" ") && m.endsWith(" ") ? " " : "",
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface MetaErrorDiagnosis {
  code: number | null;
  subcode: number | null;
  type: string | null;
  fbtrace_id: string | null;
  raw_message: string;
  user_message: string;
  category:
    | "api_access_blocked"
    | "token_expired"
    | "permission_denied"
    | "window_expired"
    | "template_error"
    | "recipient_error"
    | "billing_or_limit"
    | "config_missing"
    | "unknown";
  action_steps: string[];
}

export function diagnoseMetaError(result: any, fallbackMessage = "Meta rejected the WhatsApp request."): MetaErrorDiagnosis {
  const err = result?.error ?? {};
  const code = typeof err.code === "number" ? err.code : null;
  const subcode = typeof err.error_subcode === "number" ? err.error_subcode : null;
  const type = err.type ? String(err.type) : null;
  const fbtrace_id = err.fbtrace_id ? String(err.fbtrace_id) : null;
  const raw_message = String(err.message || fallbackMessage);
  const details = err?.error_data?.details ? String(err.error_data.details) : "";

  if (code === 200 && subcode === 5258005) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "api_access_blocked",
      user_message:
        "Meta memblokir akses API pada Meta App / akun developer PILARK (Meta 200 / subcode 5258005 — API access blocked). Ini pembatasan dari sisi platform Meta, bukan bug kode aplikasi.",
      action_steps: [
        "Buka Meta for Developers (developers.facebook.com/apps) dengan akun Facebook admin dan selesaikan verifikasi / Confirm Account bila diminta.",
        "Periksa Meta Business Support Home (business.facebook.com/business-support-home) untuk melihat restriction / BlockAccess pada akun pribadi, Business Portfolio, atau WhatsApp Business Account.",
        "Pastikan Business Portfolio memiliki admin aktif, Business Verification tidak tertahan, dan metode pembayaran aktif di WhatsApp Manager.",
        "Jika sudah dibuka atau Anda mengganti System User token permanen, perbarui secret WHATSAPP_ACCESS_TOKEN di Supabase Edge Functions.",
      ],
    };
  }

  if (code === 200) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "api_access_blocked",
      user_message: `Akses Meta WhatsApp Cloud API diblokir (Meta 200${subcode ? " / " + subcode : ""}): ${raw_message}`,
      action_steps: [
        "Periksa status Meta App dan Business Support Home untuk pembatasan atau verifikasi akun yang tertunda.",
        "Pastikan System User memiliki Full Control pada App dan WhatsApp Business Account serta permission whatsapp_business_messaging.",
      ],
    };
  }

  if (code === 190) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "token_expired",
      user_message:
        "WHATSAPP_ACCESS_TOKEN sudah kedaluwarsa atau dicabut oleh Meta (Meta 190). Buat Permanent System User Token di Meta Business Settings lalu perbarui secret WHATSAPP_ACCESS_TOKEN di Supabase.",
      action_steps: [
        "Buka business.facebook.com → Settings → Users → System Users.",
        "Generate token baru dengan izin whatsapp_business_messaging dan whatsapp_business_management (expiration: Never).",
        "Update secret WHATSAPP_ACCESS_TOKEN di Supabase Edge Functions.",
      ],
    };
  }

  if (code === 10) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "permission_denied",
      user_message:
        "Token WhatsApp tidak memiliki izin mengirim pesan (Meta 10). Pastikan System User diberi akses penuh ke WhatsApp Business Account dan permission whatsapp_business_messaging.",
      action_steps: [
        "Periksa asset assignment System User pada WhatsApp Business Account di Meta Business Settings.",
        "Generate ulang token dengan scope whatsapp_business_messaging dan whatsapp_business_management.",
      ],
    };
  }

  if (code === 131047) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "window_expired",
      user_message:
        "Jendela layanan 24 jam sudah berakhir sejak pesan terakhir pelanggan (Meta 131047). Gunakan mode 'Template Message' yang disetujui Meta untuk menghubungi pelanggan kembali.",
      action_steps: [
        "Klik tab 'Template Message' di composer WhatsApp Center untuk mengirim template yang disetujui (mis. pilark_sales_intro atau hello_world).",
        "Setelah pelanggan membalas, jendela chat bebas 24 jam akan terbuka kembali secara otomatis.",
      ],
    };
  }

  if (code === 132000 || code === 132001 || code === 132005 || code === 132012) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "template_error",
      user_message:
        code === 132001
          ? "Template pesan tidak ditemukan atau belum disetujui pada bahasa tersebut (Meta 132001). Periksa nama template & kode bahasa di WhatsApp Manager."
          : `Parameter template WhatsApp tidak sesuai dengan template yang disetujui (Meta ${code}). ${details || raw_message}`,
      action_steps: [
        "Verifikasi nama template dan kode bahasa (mis. en_US atau id) di WhatsApp Manager → Message Templates.",
        "Pastikan jumlah variabel body sesuai dengan placeholder {{1}}, {{2}}, dst.",
      ],
    };
  }

  if (code === 131030) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "recipient_error",
      user_message:
        "Nomor tujuan belum masuk daftar nomor uji (Meta 131030). Meta App masih di Development Mode atau nomor perlu ditambahkan ke Allowed List.",
      action_steps: [
        "Tambahkan nomor tujuan di Meta Developer Console → WhatsApp → API Setup, atau alihkan App ke Live Mode.",
      ],
    };
  }

  if (code === 131026) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "recipient_error",
      user_message:
        "WhatsApp tidak dapat mengirim ke nomor ini (Meta 131026). Pastikan nomor aktif di WhatsApp dan menggunakan format internasional (mis. 62811...).",
      action_steps: [
        "Periksa format nomor internasional tanpa tanda '+' atau spasi di awal.",
      ],
    };
  }

  if (code === 131042 || code === 131048 || code === 131049 || code === 131056) {
    return {
      code,
      subcode,
      type,
      fbtrace_id,
      raw_message,
      category: "billing_or_limit",
      user_message:
        code === 131042
          ? "Pengiriman gagal karena masalah metode pembayaran di WhatsApp Business Account (Meta 131042). Tambahkan/perbaiki kartu pembayaran di Meta Billing."
          : `Meta membatasi pengiriman pesan ini (Meta ${code}): ${details || raw_message}`,
      action_steps: [
        "Periksa Meta Business Settings → Billing & Payments dan kualitas nomor di WhatsApp Manager.",
      ],
    };
  }

  return {
    code,
    subcode,
    type,
    fbtrace_id,
    raw_message,
    category: "unknown",
    user_message: details ? `${raw_message} — ${details}` : raw_message,
    action_steps: [],
  };
}
