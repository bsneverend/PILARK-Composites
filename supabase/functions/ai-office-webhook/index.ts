// ============================================================================
// PILARK Virtual Office — Real-Time Reactive Webhook & Telegram Director Bot
// ============================================================================
// Supports two real-time 24/7 inbound channels:
//   1. Supabase Database Webhooks (table: chat_messages / whatsapp inbound)
//      Authenticated via x-ai-office-webhook-secret == AI_OFFICE_WEBHOOK_SECRET
//   2. Optional Telegram Director Bot Webhook
//      Commands: /status, /briefing, /approvals, /approve <id>, /reject <id>,
//      or any natural-language instruction routed straight to ARIA (COO Agent)!
//      Restricted strictly to TELEGRAM_DIRECTOR_CHAT_ID.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  createAdminClient,
  executeApprovedAction,
  notifyDirectorTelegram,
  runAgentTask,
} from "../_shared/ai-office-engine.ts";
import { PROACTIVE_JOB_PROMPTS } from "../_shared/ai-office-jobs.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ai-office-webhook-secret, x-telegram-bot-api-secret-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "POST required" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const adminDb = createAdminClient();

    // --- Channel A: Telegram Director Bot Webhook ---
    if (body?.message?.chat?.id && body?.message?.text) {
      const expectedTgSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
      if (expectedTgSecret && req.headers.get("x-telegram-bot-api-secret-token") !== expectedTgSecret) {
        return new Response("Forbidden", { status: 403 });
      }
      const allowedChatId = String(Deno.env.get("TELEGRAM_DIRECTOR_CHAT_ID") || "").trim();
      const incomingChatId = String(body.message.chat.id);
      if (!allowedChatId || incomingChatId !== allowedChatId) {
        return new Response(JSON.stringify({ ok: true, ignored: "unauthorized_chat" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const text = String(body.message.text).trim();
      if (text.startsWith("/status")) {
        const [{ data: agents }, { count: pendingApprovals }] = await Promise.all([
          adminDb.from("ai_office_agents").select("display_name, status, autonomy_mode"),
          adminDb.from("ai_office_approvals").select("*", { count: "exact", head: true }).eq("status", "pending"),
        ]);
        const lines = (agents || []).map((a: Record<string, unknown>) =>
          `• <b>${a.display_name}</b> — ${a.status} (${a.autonomy_mode})`
        );
        await notifyDirectorTelegram(
          `<b>🏢 PILARK Virtual Office Status</b>\nPending Approvals: <b>${pendingApprovals || 0}</b>\n\n${lines.join("\n")}`,
        );
        return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/approvals")) {
        const { data: pending } = await adminDb
          .from("ai_office_approvals")
          .select("id, agent_key, action_title, risk_level, estimated_amount_idr")
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(8);
        if (!pending?.length) {
          await notifyDirectorTelegram("✅ Tidak ada Approval yang menunggu saat ini.");
        } else {
          const list = pending.map((p: Record<string, unknown>) =>
            `• <b>${p.action_title}</b> (${String(p.agent_key).toUpperCase()} · ${String(p.risk_level).toUpperCase()})\n  <code>/approve ${p.id}</code>`
          );
          await notifyDirectorTelegram(`<b>🛡 Pending Approvals (${pending.length})</b>\n\n${list.join("\n\n")}`);
        }
        return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/approve ")) {
        const id = text.replace("/approve ", "").trim();
        const res = await executeApprovedAction(id, null, "Approved via Telegram Director Bot");
        await notifyDirectorTelegram(
          res.ok
            ? `✅ Approval <code>${id}</code> berhasil dieksekusi.`
            : `❌ Gagal mengeksekusi approval <code>${id}</code>: ${res.error || "Unknown error"}`,
        );
        return new Response(JSON.stringify(res), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (text.startsWith("/briefing")) {
        const res = await runAgentTask({
          agentKey: "coo",
          instruction: PROACTIVE_JOB_PROMPTS.coo_executive_briefing,
          taskTitle: "Telegram On-Demand Executive Briefing",
          triggerSource: "telegram",
          priority: "high",
        });
        await notifyDirectorTelegram(`<b>📊 PILARK Executive Briefing</b>\n\n${res.answer.slice(0, 3200)}`);
        return new Response(JSON.stringify({ ok: res.ok }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Default: route natural-language executive command straight to ARIA (COO)
      const res = await runAgentTask({
        agentKey: "coo",
        instruction: text,
        taskTitle: `Telegram Command: ${text.slice(0, 80)}`,
        triggerSource: "telegram",
        priority: "high",
      });
      await notifyDirectorTelegram(`<b>ARIA (COO AI)</b>\n\n${res.answer.slice(0, 3400)}`);
      return new Response(JSON.stringify({ ok: res.ok }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // --- Channel B: Supabase DB Webhook (Instant 24/7 Reactive Response) ---
    const webhookSecret = Deno.env.get("AI_OFFICE_WEBHOOK_SECRET");
    if (webhookSecret && req.headers.get("x-ai-office-webhook-secret") !== webhookSecret) {
      return new Response(JSON.stringify({ error: "Invalid webhook secret." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const channel = String(body?.channel || "");
    const table = String(body?.table || "");
    const record = (body?.record || {}) as Record<string, unknown>;

    if (channel === "finance_private_wa" && record.message_text) {
      const [{ data: recentPriv }, { data: pendingConfs }] = await Promise.all([
        adminDb
          .from("finance_whatsapp_private_messages")
          .select("direction, message_text, created_at")
          .in("message_kind", ["intro", "daily_report", "reminder", "reply"])
          .order("created_at", { ascending: false })
          .limit(12),
        adminDb
          .from("finance_odoo_private_confirmations")
          .select("confirmation_code, model, action_type, record_ids, summary_text, created_at")
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(5),
      ]);

      const history = (recentPriv || [])
        .reverse()
        .slice(0, -1)
        .filter((m: Record<string, unknown>) => Boolean(m.message_text))
        .map((m: Record<string, unknown>) => ({
          role: (m.direction === "inbound" ? "user" : "model") as "user" | "model",
          text: String(m.message_text),
        }));

      const managerName = (Deno.env.get("FINANCE_MANAGER_NAME") || "Finance Manager").trim();
      const isFirstChat = history.length === 0;
      const pendingNote = pendingConfs && pendingConfs.length > 0
        ? `\nPermintaan aksi sensitif Odoo yang sedang menunggu konfirmasi ${managerName}: ${JSON.stringify(pendingConfs)}. Jika ${managerName} baru saja membalas menyetujui (mis. "oke", "ya", "setuju", "lanjut", "jalanin"), langsung eksekusi pakai confirmation_code yang sesuai tanpa meminta ${managerName} mengetik ulang kodenya. Jika membatalkan, pakai cancel_confirmation_code.`
        : "";

      const res = await runAgentTask({
        agentKey: "finance",
        triggerSource: "finance_private_wa",
        priority: "urgent",
        privateMode: true,
        threadHistory: history,
        taskTitle: "Private Finance Manager WhatsApp Reply",
        instruction:
          `${managerName} (Finance Manager PILARK Composites) baru saja mengirim chat WhatsApp pribadi kepada Anda (Clara): "${String(record.message_text)}".\n` +
          `GAYA BICARA (WAJIB): Ngobrol dan balas persis seperti staf senior Finance manusia asli yang hangat, sopan, luwes, cekatan, dan akrab secara profesional dengan atasan/rekan kerjanya (panggil "${managerName}" atau "Ibu" secara natural). DILARANG keras terdengar seperti bot, sistem otomatis, atau template kaku; jangan pakai Markdown (**, *, _, #, backtick).\n` +
          (isFirstChat
            ? `Karena ini chat pertama dengan ${managerName}, buka dengan perkenalan singkat yang ramah dan natural (sampaikan nama Clara, peran sebagai Finance Controller di Divisi Finance & Accounting PILARK Composites yang siap bantu pantau Odoo, kas/bank, AR/AP, expense, serta bantu update/draft di Odoo kapan saja).\n`
            : "") +
          `Akses Odoo 3 Tingkat aktif: (1) odoo_read_records / finance_get_odoo_director_snapshot / finance_get_expense_inputs untuk cek live data Odoo, (2) odoo_manage_draft untuk buat/edit Draft, (3) odoo_execute_sensitive_action untuk aksi sensitif (Post/Approve/Pay/Cancel/Delete) yang wajib 2 langkah (buat ref FIN-XXXX dulu, jelaskan singkat dengan bahasa santai lalu cukup minta konfirmasi seperti "kalau oke balas setuju aja ya Bu").${pendingNote}\n` +
          `Kirim balasan 1 kali saja via finance_send_private_wa (message_kind="reply").`,
      });
      return new Response(JSON.stringify({ ok: res.ok, private: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (table === "chat_messages" && record.sender_type === "visitor" && record.conversation_id) {
      const res = await runAgentTask({
        agentKey: "cs",
        triggerSource: "chat_event",
        priority: "urgent",
        taskTitle: "Instant Live Chat Response",
        instruction: `Pengunjung website baru saja mengirim pesan Live Chat: "${String(record.message || "")}". Baca percakapan (chat_list_open_conversations) dan produk PILARK (cms_get_website_overview) bila perlu, lalu balas SEGERA 1 kali saja via chat_reply_visitor. Gaya balasan WAJIB ringkas, hangat, elegan, dan profesional B2B (2–4 kalimat fokus + 1 pertanyaan lanjutan), teks polos bersih TANPA format Markdown (dilarang keras memakai **, *, _, #, atau backtick), dan JANGAN menyebut kode agen internal seperti (RAMA) — cukup sebut "Tim Sales Engineering kami". Jika pengunjung menunjukkan minat proyek/pembelian, buat prospek CRM via crm_create_prospect.`,
        inputContext: { conversation_id: record.conversation_id, message_id: record.id },
      });
      return new Response(JSON.stringify({ ok: res.ok, task_id: res.taskId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (table === "whatsapp_messages" && record.direction === "inbound" && record.conversation_id) {
      const res = await runAgentTask({
        agentKey: "cs",
        triggerSource: "whatsapp_event",
        priority: "urgent",
        taskTitle: "Instant WhatsApp Center Response",
        instruction: `Pelanggan baru saja mengirim pesan WhatsApp pada conversation_id "${String(record.conversation_id)}": "${String(record.message_text || "")}". Baca riwayat percakapan (whatsapp_list_conversations dengan conversation_id tersebut) dan info produk PILARK (cms_get_website_overview) bila perlu, lalu balas SEGERA 1 kali saja via whatsapp_send_reply. Gaya balasan WAJIB ringkas, hangat, elegan, dan berkelas eksekutif B2B (2–4 kalimat fokus + 1 pertanyaan lanjutan), dalam teks polos bersih TANPA tanda bintang/Markdown apa pun (dilarang memakai **, *, _, #, atau backtick), dan JANGAN pernah menyebut kode agen internal seperti (RAMA) — cukup sebut "Tim Sales Engineering kami". Jika pelanggan meminta penawaran/proyek serius dan belum ada di CRM, catat prospek via crm_create_prospect.`,
        inputContext: { conversation_id: record.conversation_id, message_id: record.id },
      });
      return new Response(JSON.stringify({ ok: res.ok, task_id: res.taskId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, skipped: true, table }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
