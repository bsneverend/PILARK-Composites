// ============================================================================
// PILARK Virtual Office — Interactive Agent Command & Approval Edge Function
// ============================================================================
// Endpoints (POST JSON):
//   - { action: "command", agent_key: "coo"|"sales"|..., thread_key, message }
//   - { action: "approve", approval_id, note? }
//   - { action: "reject",  approval_id, note? }
//   - { action: "run_job", job_key }
//   - { action: "process_task", task_id }
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createAdminClient,
  executeApprovedAction,
  getEnvConfig,
  runAgentTask,
} from "../_shared/ai-office-engine.ts";
import { PROACTIVE_JOB_PROMPTS } from "../_shared/ai-office-jobs.ts";
import {
  buildTikTokAuthorizeUrl,
  exchangeTikTokOAuthCode,
  fetchTikTokCreatorInfo,
  fetchTikTokPublishStatus,
  getSocialConnectorStatusAsync,
  publishPostSimultaneous,
  publishToTikTok,
} from "../_shared/social-connectors.ts";
import { sendResearchTeamWhatsApp } from "../_shared/whatsapp.ts";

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

async function authenticateCmsUser(req: Request) {
  const { supabaseUrl, anonKey } = getEnvConfig();
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { error: "Missing Authorization bearer token." };

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userRes, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userRes?.user) return { error: "Invalid or expired CMS session." };

  const { data: access, error: accErr } = await userClient.rpc("cms_get_my_access");
  if (accErr) return { error: `Unable to verify permissions: ${accErr.message}` };

  const permissions: string[] = Array.isArray(access?.permissions) ? access.permissions : [];
  if (!permissions.includes("ai_office.view")) {
    return { error: "Your account does not have permission to access PILARK AI Virtual Office." };
  }

  return {
    user: userRes.user,
    token,
    permissions,
    canManage: permissions.includes("ai_office.manage"),
  };
}

function canApproveForAgent(permissions: string[], agentKey: string): boolean {
  if (permissions.includes("ai_office.manage")) return true;
  if (agentKey === "sales" && permissions.includes("sales.manage")) return true;
  if (agentKey === "cs" && permissions.includes("chat.manage")) return true;
  if (agentKey === "finance" && permissions.includes("accounting.manage")) return true;
  if (agentKey === "ops" && (permissions.includes("purchase.manage") || permissions.includes("inventory.manage"))) return true;
  if (agentKey === "admin_ga" && permissions.includes("sales.manage")) return true;
  if (agentKey === "content_rd" && (permissions.includes("cms.content") || permissions.includes("cms.products") || permissions.includes("research.manage"))) return true;
  if (agentKey === "social_brand" && (permissions.includes("cms.content") || permissions.includes("cms.products"))) return true;
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "POST required" }, 405);

  const auth = await authenticateCmsUser(req);
  if ("error" in auth) return jsonResponse({ error: auth.error }, 401);

  try {
    const body = await req.json();
    const action = String(body?.action || "command");
    const adminDb = createAdminClient();

    if (action === "command") {
      const agentKey = String(body?.agent_key || "coo").trim();
      const message = String(body?.message || "").trim();
      const threadKey = String(body?.thread_key || (agentKey === "coo" ? "executive" : `agent:${agentKey}`));
      if (!message) return jsonResponse({ error: "Command message is required." }, 400);

      // Save Director message
      await adminDb.from("ai_office_messages").insert({
        thread_key: threadKey,
        sender_role: "director",
        agent_key: agentKey,
        content: message,
        created_by: auth.user.id,
      });

      // Load recent conversation history for context
      const { data: recentMsgs } = await adminDb
        .from("ai_office_messages")
        .select("sender_role, content")
        .eq("thread_key", threadKey)
        .order("created_at", { ascending: false })
        .limit(10);

      const history = (recentMsgs || [])
        .reverse()
        .slice(0, -1)
        .map((m: Record<string, unknown>) => ({
          role: (m.sender_role === "director" ? "user" : "model") as "user" | "model",
          text: String(m.content || ""),
        }));

      const result = await runAgentTask({
        agentKey,
        instruction: message,
        taskTitle: message.slice(0, 120),
        triggerSource: "command",
        priority: "high",
        threadHistory: history,
        userJwt: auth.token,
        userId: auth.user.id,
      });

      // Save agent response into Command Center thread
      await adminDb.from("ai_office_messages").insert({
        thread_key: threadKey,
        sender_role: "agent",
        agent_key: agentKey,
        content: result.answer,
        metadata: {
          task_id: result.taskId,
          tool_trace: result.toolTrace,
          approvals_created: result.approvalsCreated,
          ok: result.ok,
        },
      });

      return jsonResponse(result, result.ok ? 200 : 502);
    }

    if (action === "approve") {
      const approvalId = String(body?.approval_id || "").trim();
      const note = body?.note ? String(body.note).slice(0, 500) : null;
      if (!approvalId) return jsonResponse({ error: "approval_id is required." }, 400);

      const { data: ap } = await adminDb.from("ai_office_approvals").select("agent_key").eq("id", approvalId).maybeSingle();
      if (!ap) return jsonResponse({ error: "Approval not found." }, 404);
      if (!canApproveForAgent(auth.permissions, ap.agent_key)) {
        return jsonResponse({ error: "You do not have permission to approve actions for this department." }, 403);
      }

      const out = await executeApprovedAction(approvalId, auth.user.id, note, auth.token);
      return jsonResponse(out, out.ok ? 200 : 400);
    }

    if (action === "reject") {
      const approvalId = String(body?.approval_id || "").trim();
      const note = body?.note ? String(body.note).slice(0, 500) : "Rejected by reviewer";
      if (!approvalId) return jsonResponse({ error: "approval_id is required." }, 400);

      const { data: ap } = await adminDb.from("ai_office_approvals").select("agent_key, action_title, task_id").eq("id", approvalId).maybeSingle();
      if (!ap) return jsonResponse({ error: "Approval not found." }, 404);
      if (!canApproveForAgent(auth.permissions, ap.agent_key)) {
        return jsonResponse({ error: "You do not have permission to reject actions for this department." }, 403);
      }

      const { error } = await adminDb
        .from("ai_office_approvals")
        .update({
          status: "rejected",
          decision_note: note,
          decided_by: auth.user.id,
          decided_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", approvalId)
        .eq("status", "pending");

      if (error) return jsonResponse({ error: error.message }, 400);

      await adminDb.from("ai_office_activity_logs").insert({
        agent_key: ap.agent_key,
        task_id: ap.task_id || null,
        event_type: "approval_decided",
        severity: "info",
        title: `Rejected: ${ap.action_title}`,
        detail: note,
        payload: { approval_id: approvalId, decision: "rejected" },
      });

      return jsonResponse({ ok: true, approval_id: approvalId, status: "rejected" });
    }

    if (action === "run_job") {
      const jobKey = String(body?.job_key || "").trim();
      const { data: job } = await adminDb.from("ai_office_schedules").select("*").eq("job_key", jobKey).maybeSingle();
      if (!job) return jsonResponse({ error: `Unknown schedule job: ${jobKey}` }, 404);

      const prompt = PROACTIVE_JOB_PROMPTS[jobKey] || `Run scheduled proactive check "${job.name}" and report findings.`;
      const result = await runAgentTask({
        agentKey: job.agent_key,
        instruction: prompt,
        taskTitle: `Manual Run: ${job.name}`,
        triggerSource: "heartbeat",
        priority: "high",
        userJwt: auth.token,
        userId: auth.user.id,
      });

      await adminDb
        .from("ai_office_schedules")
        .update({
          last_run_at: new Date().toISOString(),
          last_status: result.ok ? "completed" : "error",
          last_summary: result.answer.slice(0, 300),
          updated_at: new Date().toISOString(),
        })
        .eq("job_key", jobKey);

      return jsonResponse({ ok: result.ok, job_key: jobKey, result });
    }

    if (action === "process_task") {
      const taskId = String(body?.task_id || "").trim();
      const { data: task } = await adminDb.from("ai_office_tasks").select("*").eq("id", taskId).maybeSingle();
      if (!task) return jsonResponse({ error: "Task not found." }, 404);

      const result = await runAgentTask({
        agentKey: task.agent_key,
        instruction: task.instruction,
        taskTitle: task.title,
        triggerSource: task.trigger_source,
        priority: task.priority,
        existingTaskId: task.id,
        inputContext: (task.input_context || {}) as Record<string, unknown>,
        userJwt: auth.token,
        userId: auth.user.id,
      });
      return jsonResponse(result, result.ok ? 200 : 502);
    }

    if (action === "social_status") {
      const connectors = await getSocialConnectorStatusAsync(adminDb);
      return jsonResponse({ ok: true, connectors });
    }

    if (action === "tiktok_oauth_start") {
      const redirectUri = String(body?.redirect_uri || "https://pilarkomposit.com/admin.html").trim();
      const state = String(body?.state || `pilark_tt_${Date.now()}`).trim();
      const built = buildTikTokAuthorizeUrl(redirectUri, state);
      if (!built.ok) return jsonResponse({ ok: false, error: built.error }, 400);
      return jsonResponse({ ok: true, authorize_url: built.url, state, redirect_uri: redirectUri });
    }

    if (action === "tiktok_oauth_exchange") {
      if (!canApproveForAgent(auth.permissions, "social_brand")) {
        return jsonResponse({ error: "Permission required to connect TikTok." }, 403);
      }
      const code = String(body?.code || "").trim();
      const redirectUri = String(body?.redirect_uri || "https://pilarkomposit.com/admin.html").trim();
      if (!code) return jsonResponse({ error: "OAuth code is required." }, 400);

      const out = await exchangeTikTokOAuthCode(adminDb, code, redirectUri);
      const connectors = await getSocialConnectorStatusAsync(adminDb);
      if (out.ok) {
        await adminDb.from("ai_office_activity_logs").insert({
          agent_key: "social_brand",
          event_type: "tool_executed",
          cms_module: "social",
          severity: "success",
          title: `TikTok Connected: @${out.creator?.username || "pilark.composites"}`,
          detail: `Login Kit OAuth berhasil terhubung & token auto-refresh aktif.`,
          payload: { creator: out.creator },
        });
      }
      return jsonResponse({ ...out, connectors }, out.ok ? 200 : 400);
    }

    if (action === "tiktok_creator_info") {
      const out = await fetchTikTokCreatorInfo(adminDb);
      const connectors = await getSocialConnectorStatusAsync(adminDb);
      return jsonResponse({ ...out, connectors }, out.ok ? 200 : 400);
    }

    if (action === "tiktok_direct_post") {
      if (!canApproveForAgent(auth.permissions, "social_brand")) {
        return jsonResponse({ error: "Permission required to publish to TikTok." }, 403);
      }
      const videoUrl = String(body?.video_url || "").trim();
      const title = String(body?.title || "PILARK Composites").trim().slice(0, 2000);
      const privacyLevel = String(body?.privacy_level || "").trim();
      const postMode = body?.post_mode === "MEDIA_UPLOAD" ? "MEDIA_UPLOAD" : "DIRECT_POST";
      if (!videoUrl) return jsonResponse({ error: "video_url is required." }, 400);
      if (postMode === "DIRECT_POST" && !privacyLevel) {
        return jsonResponse({ error: "Pilih Privacy Level terlebih dahulu sesuai aturan TikTok." }, 400);
      }

      const out = await publishToTikTok(
        {
          content_type: "video_short",
          title,
          caption_tiktok: title,
          media_urls: [videoUrl],
        },
        adminDb,
        {
          title,
          privacy_level: privacyLevel || "SELF_ONLY",
          disable_comment: body?.allow_comment !== true,
          disable_duet: body?.allow_duet !== true,
          disable_stitch: body?.allow_stitch !== true,
          brand_organic_toggle: body?.brand_organic === true,
          brand_content_toggle: body?.brand_content === true,
          post_mode: postMode,
        },
      );

      await adminDb.from("ai_office_activity_logs").insert({
        agent_key: "social_brand",
        event_type: "tool_executed",
        cms_module: "social",
        severity: out.ok ? "success" : "warning",
        title: `TikTok Direct Post: ${out.status}`,
        detail: `${title.slice(0, 80)} → ${out.detail || out.status}`,
        payload: out,
      });

      return jsonResponse(out, out.ok ? 200 : 400);
    }

    if (action === "tiktok_publish_status") {
      const publishId = String(body?.publish_id || "").trim();
      if (!publishId) return jsonResponse({ error: "publish_id is required." }, 400);
      const out = await fetchTikTokPublishStatus(adminDb, publishId);
      return jsonResponse(out, out.ok ? 200 : 400);
    }

    if (action === "social_publish_now") {
      if (!canApproveForAgent(auth.permissions, "social_brand")) {
        return jsonResponse({ error: "Permission required to publish social posts." }, 403);
      }
      const postId = String(body?.post_id || "").trim();
      if (!postId) return jsonResponse({ error: "post_id is required." }, 400);
      const { data: post } = await adminDb.from("social_media_posts").select("*").eq("id", postId).maybeSingle();
      if (!post) return jsonResponse({ error: "Post not found." }, 404);

      const out = await publishPostSimultaneous(post as Record<string, unknown>, adminDb);
      await adminDb
        .from("social_media_posts")
        .update({
          status: out.overallStatus,
          publish_results: out.results,
          published_at: out.overallStatus === "published" || out.overallStatus === "partial" ? new Date().toISOString() : null,
          last_error: Object.values(out.results).find((r) => !r.ok)?.detail || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", postId);

      await adminDb.from("ai_office_activity_logs").insert({
        agent_key: "social_brand",
        event_type: "tool_executed",
        cms_module: "social",
        severity: out.overallStatus === "published" ? "success" : "warning",
        title: `MAYA Publish [${post.post_code}]: ${out.overallStatus}`,
        detail: `${post.title} → ${Object.entries(out.results).map(([k, v]) => `${k}:${v.status}`).join(", ")}`,
        payload: out.results,
      });
      const connectors = await getSocialConnectorStatusAsync(adminDb);
      return jsonResponse({ ok: true, post_id: postId, status: out.overallStatus, results: out.results, connectors });
    }

    if (action === "social_simulate_comment") {
      const platform = ["youtube", "instagram", "tiktok"].includes(String(body?.platform)) ? String(body.platform) : "instagram";
      const authorName = String(body?.author_name || "Kontraktor Proyek").trim().slice(0, 80);
      const commentText = String(body?.comment_text || "").trim().slice(0, 600);
      const postTitle = String(body?.post_title || "O-LINE FRP Sheet Pile (3D HDR)").trim().slice(0, 120);
      if (!commentText) return jsonResponse({ error: "comment_text is required." }, 400);

      const extId = `sim_${Date.now()}`;
      const { data: inserted, error: insErr } = await adminDb
        .from("social_media_comments")
        .insert({
          platform,
          external_comment_id: extId,
          post_title: postTitle,
          author_name: authorName,
          author_handle: `@${authorName.toLowerCase().replace(/[^a-z0-9]+/g, "")}`,
          comment_text: commentText,
          status: "pending",
        })
        .select("*")
        .single();
      if (insErr) return jsonResponse({ error: insErr.message }, 400);

      const prompt = `Ada komentar baru di ${platform.toUpperCase()} pada konten "${postTitle}" dari ${authorName}: "${commentText}" (comment_id="${inserted.id}").
1. Analisa niat komentar ini (pertanyaan teknis, pujian, atau prospek harga/proyek RFQ).
2. WAJIB balas komentar lewat social_sync_and_reply_comments (action="reply", comment_id="${inserted.id}") dengan bahasa Indonesia ramah, profesional, dan 100% faktual produk PILARK Composites (arahkan konsultasi detail ke support@pilarkomposit.com atau pilarkomposit.com/links.html).
3. Jika komentar menunjukkan minat beli/harga/tender proyek, daftarkan prospek baru ke Sales CRM lewat crm_create_prospect agar RAMA segera menindaklanjuti.`;

      const result = await runAgentTask({
        agentKey: "social_brand",
        instruction: prompt,
        taskTitle: `Auto-Reply ${platform.toUpperCase()}: ${authorName}`,
        triggerSource: "command",
        priority: "high",
        userJwt: auth.token,
        userId: auth.user.id,
      });

      const { data: updated } = await adminDb.from("social_media_comments").select("*").eq("id", inserted.id).maybeSingle();
      return jsonResponse({ ok: result.ok, comment: updated, answer: result.answer, toolTrace: result.toolTrace });
    }

    if (action === "research_ask_pic_wa") {
      if (!auth.canManage && !auth.permissions.includes("research.manage")) {
        return jsonResponse({ error: "Insufficient permissions for Research Schedule coordination." }, 403);
      }
      const { data: team, error: teamErr } = await adminDb
        .from("research_team_whatsapp_directory")
        .select("id, member_name, role_title, wa_phone, receive_alerts, is_active")
        .eq("is_active", true)
        .order("member_name", { ascending: true });
      if (teamErr) return jsonResponse({ error: teamErr.message }, 400);

      const activeTargets = (team || []).filter((m: any) => m.receive_alerts !== false && m.wa_phone);
      if (!activeTargets.length) {
        return jsonResponse({ error: "Belum ada anggota Tim R&D aktif yang menerima notifikasi WA di direktori." }, 400);
      }

      const { data: groups } = await adminDb
        .from("research_schedule_items")
        .select("code, name, assignee")
        .eq("level", 1)
        .order("sort_order", { ascending: true });

      const groupLines = (groups || [])
        .map((g: any) => `${g.code}. ${g.name}${g.assignee ? ` (PIC saat ini: ${g.assignee})` : " (belum ada PIC)"}`)
        .join("\n");

      const customNote = String(body?.custom_note || "").trim();
      const results: Array<{ member_name: string; ok: boolean; error?: string | null }> = [];
      for (const m of activeTargets) {
        const msg =
          `Halo ${m.member_name}, Kai dari tim R&D PILARK nih. Untuk merapikan kolom PIC di jadwal riset 76 minggu kita, boleh bantu konfirmasi grup atau sub-tugas mana saja yang menjadi tanggung jawab ${m.member_name} (atau rekan tim lainnya)?` +
          (customNote ? `\n\nCatatan tambahan: ${customNote}` : "") +
          `\n\nDaftar Grup Riset (WBS 1-11):\n${groupLines}\n\n` +
          `Cukup balas langsung di chat WhatsApp ini ya (contoh: "Saya pegang Group 1 dan 2" atau sebutkan kode WBS-nya), nanti Kai langsung update otomatis kolom PIC-nya di jadwal riset. Terima kasih!`;

        const sent = await sendResearchTeamWhatsApp(adminDb, {
          waPhone: m.wa_phone,
          teamMemberId: m.id,
          memberName: m.member_name,
          memberRole: m.role_title,
          message: msg,
          relatedCodes: (groups || []).map((g: any) => String(g.code)),
        });
        results.push({ member_name: m.member_name, ok: sent.ok, error: sent.error || null });
      }

      const sentCount = results.filter((r) => r.ok).length;
      await adminDb.from("ai_office_activity_logs").insert({
        agent_key: "content_rd",
        event_type: "tool_executed",
        cms_module: "research",
        severity: sentCount > 0 ? "success" : "warning",
        title: `Kai WA PIC Confirmation (${sentCount}/${results.length} terkirim)`,
        detail: results.map((r) => `${r.member_name}: ${r.ok ? "terkirim" : r.error}`).join(" · "),
        payload: { results },
      });

      return jsonResponse({ ok: sentCount > 0, sent_count: sentCount, total: results.length, results });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
