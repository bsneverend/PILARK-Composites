// ============================================================================
// PILARK Digital / Virtual Office — 24/7 Agentic AI Frontend Controller
// ============================================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const client = () => window.PILARK_CMS?.client;
  const money = (v) => "Rp" + Number(v || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });
  const fmtTime = (iso) => {
    if (!iso) return "Standby";
    try {
      return new Date(iso).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    } catch {
      return String(iso);
    }
  };

  // Fallback blueprint used ONLY when the SQL migration has not yet been applied
  const FALLBACK_AGENTS = [
    { agent_key: "coo", display_name: "ARIA — Chief of Staff", role_title: "Executive COO Orchestrator", department: "Executive Suite", desk_zone: "executive", avatar_code: "COO", accent_color: "#08a6e8", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Siap mengoordinasikan 6 departemen AI 24/7 & menyusun Executive Briefing.", allowed_tools: ["office_delegate_task", "office_publish_briefing", "crm_get_pipeline_summary", "finance_get_odoo_director_snapshot", "inventory_get_stock_status"] },
    { agent_key: "sales", display_name: "RAMA — Sales Director AI", role_title: "B2B Composite Sales & CRM Agent", department: "Sales & Commercial", desk_zone: "commercial", avatar_code: "SLS", accent_color: "#0284c7", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 30, last_activity_summary: "Memantau pipeline, prospek infrastruktur, follow-up D+3/D+7/D+14, Quotation & Zoho Mail.", allowed_tools: ["crm_get_pipeline_summary", "crm_create_prospect", "crm_run_ai_prospect_finder", "sales_create_quotation_draft", "crm_send_sales_email"] },
    { agent_key: "cs", display_name: "NADIA — Omnichannel Care AI", role_title: "24/7 Live Chat & WhatsApp Specialist", department: "Customer Communication", desk_zone: "commercial", avatar_code: "CS", accent_color: "#0d9488", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 5, last_activity_summary: "Siaga 24/7 membalas Website Live Chat, memantau WhatsApp Business & handoff lead ke Sales.", allowed_tools: ["chat_list_open_conversations", "chat_reply_visitor", "whatsapp_list_conversations", "whatsapp_send_reply", "crm_create_prospect"] },
    { agent_key: "finance", display_name: "BIMA — Finance Controller AI", role_title: "Odoo Accounting & Treasury Agent", department: "Finance & Accounting", desk_zone: "finance", avatar_code: "FIN", accent_color: "#7c3aed", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Mengaudit Kas/Bank, AR/AP, Laba Rugi Odoo, Expense Center & Bank Reconciliation.", allowed_tools: ["finance_get_odoo_director_snapshot", "finance_get_expense_inputs", "finance_create_expense_draft", "finance_sync_expense_to_odoo"] },
    { agent_key: "ops", display_name: "DARA — Supply Chain AI", role_title: "Procurement & Warehouse Agent", department: "Purchase & Inventory", desk_zone: "operations", avatar_code: "OPS", accent_color: "#ea580c", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Menjaga stok Main Warehouse, zero-stock alert, draft RFQ/PO & sinkronisasi Odoo.", allowed_tools: ["inventory_get_stock_status", "purchase_create_rfq_draft", "purchase_confirm_and_sync_po", "inventory_post_adjustment"] },
    { agent_key: "admin_ga", display_name: "SINTA — Corporate Admin AI", role_title: "HR/GA & Official Correspondence Agent", department: "Administration & HR/GA", desk_zone: "governance", avatar_code: "ADM", accent_color: "#2563eb", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 120, last_activity_summary: "Menyusun Surat Resmi Perusahaan (REF/HR, EN/ID) bernomor otomatis & audit Document Register.", allowed_tools: ["correspondence_create_company_letter", "correspondence_update_letter_status", "document_register_search"] },
    { agent_key: "content_rd", display_name: "KAI — Brand & R&D AI", role_title: "CMS Content, Product & 76-Week R&D Agent", department: "Content & Research", desk_zone: "innovation", avatar_code: "R&D", accent_color: "#059669", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 180, last_activity_summary: "Mengelola katalog produk website, copy CMS & memantau jadwal riset 76 minggu.", allowed_tools: ["cms_get_website_overview", "cms_update_site_content", "cms_upsert_product", "research_get_schedule_overview", "research_update_activity"] },
  ];

  const QUICK_PROMPTS = {
    coo: [
      "Susun Executive Briefing 24/7 lengkap lintas semua departemen PILARK hari ini",
      "Audit seluruh bottleneck operasional (Live Chat, Sales overdue, stok 0, keuangan Odoo)",
      "Delegasikan ke Sales & Ops: cek prospek HOT dan pastikan stok produk terkait siap",
    ],
    sales: [
      "Ringkas seluruh Sales Pipeline, aktivitas jatuh tempo, dan quotation terbuka hari ini",
      "Cari 5 prospek proyek infrastruktur GRP Jacking Pipe & FRP Sheet Pile di Indonesia",
      "Jadwalkan follow-up D+3 untuk semua opportunity aktif yang belum punya jadwal",
    ],
    cs: [
      "Periksa seluruh Website Live Chat yang belum dibalas dan segera balas secara profesional",
      "Cek inbox WhatsApp Business dan rangkum pertanyaan pelanggan terbaru",
      "Evaluasi percakapan Live Chat hari ini dan daftarkan prospek potensial ke Sales CRM",
    ],
    finance: [
      "Tarik snapshot Odoo Director Dashboard bulan ini (Kas, AR, AP, Revenue, Expenses, Net Profit)",
      "Periksa Expense Center dan transaksi bank yang belum direkonsiliasi",
      "Identifikasi draft entries atau invoice/bill yang perlu perhatian manajemen",
    ],
    ops: [
      "Audit stok Main Warehouse, tampilkan seluruh produk zero-stock, PO receipts & SO deliveries",
      "Periksa seluruh RFQ terbuka dan rekomendasikan prioritas pengadaan minggu ini",
    ],
    admin_ga: [
      "Audit Document Register (Quotation, PO, dan Surat Perusahaan) yang masih berstatus Draft",
      "Buatkan draft Surat Resmi Pengantar Company Profile & Katalog PILARK (Bahasa Indonesia)",
    ],
    content_rd: [
      "Audit jadwal R&D 76 minggu, soroti paket kerja prioritas critical/high & risikonya",
      "Review katalog produk dan copy website PILARK saat ini, usulkan perbaikan SEO B2B",
    ],
  };

  let state = {
    initialized: false,
    backendReady: true,
    canManage: false,
    activeTab: "floor",
    selectedAgent: "coo",
    approvalFilter: "pending",
    policyModuleFilter: "all",
    sendingCommand: false,
    summary: { open_chats: 0, pending_approvals: 0, active_tasks: 0, completed_24h: 0 },
    agents: [],
    approvals: [],
    tasks: [],
    logs: [],
    schedules: [],
    policies: [],
    briefings: [],
    messages: [],
    realtimeChannel: null,
    clockTimer: null,
  };

  function setStatus(msg, type = "") {
    const el = $("voStatusToast");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "vo-status-toast " + type;
  }

  function updateSidebarApprovalBadge() {
    const count = state.approvals.filter((a) => a.status === "pending").length;
    const sideBadge = $("voApprovalNavBadge");
    if (sideBadge) {
      sideBadge.textContent = String(count);
      sideBadge.hidden = count === 0;
    }
    const tabBadge = $("voTabApprovalBadge");
    if (tabBadge) {
      tabBadge.textContent = String(count);
      tabBadge.hidden = count === 0;
    }
  }

  function startJakartaClock() {
    const tick = () => {
      const el = $("voJakartaClock");
      if (!el) return;
      el.textContent =
        new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " WIB";
    };
    tick();
    if (state.clockTimer) clearInterval(state.clockTimer);
    state.clockTimer = setInterval(tick, 1000);
  }

  async function loadOverview() {
    const c = client();
    if (!c) return;
    try {
      const { data, error } = await c.rpc("ai_office_get_overview");
      if (error) throw error;
      state.backendReady = true;
      state.canManage = Boolean(data?.can_manage);
      state.summary = data?.summary || state.summary;
      state.agents = Array.isArray(data?.agents) && data.agents.length ? data.agents : FALLBACK_AGENTS;
      state.approvals = Array.isArray(data?.approvals) ? data.approvals : [];
      state.tasks = Array.isArray(data?.tasks) ? data.tasks : [];
      state.logs = Array.isArray(data?.logs) ? data.logs : [];
      state.schedules = Array.isArray(data?.schedules) ? data.schedules : [];
      state.policies = Array.isArray(data?.policies) ? data.policies : [];
      state.briefings = Array.isArray(data?.briefings) ? data.briefings : [];
      if ($("voSetupNotice")) $("voSetupNotice").hidden = true;
    } catch (err) {
      console.warn("Virtual Office backend not yet migrated or unavailable:", err?.message || err);
      state.backendReady = false;
      state.agents = FALLBACK_AGENTS;
      if ($("voSetupNotice")) $("voSetupNotice").hidden = false;
    }
    renderAll();
  }

  async function loadThreadMessages() {
    const c = client();
    if (!c || !state.backendReady) {
      state.messages = [];
      renderCommandMessages();
      return;
    }
    const threadKey = state.selectedAgent === "coo" ? "executive" : "agent:" + state.selectedAgent;
    const { data, error } = await c
      .from("ai_office_messages")
      .select("*")
      .eq("thread_key", threadKey)
      .order("created_at", { ascending: true })
      .limit(50);
    if (!error) state.messages = data || [];
    renderCommandMessages();
  }

  function subscribeRealtime() {
    const c = client();
    if (!c || state.realtimeChannel || !state.backendReady) return;
    try {
      state.realtimeChannel = c
        .channel("pilark-virtual-office-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "ai_office_agents" }, () => loadOverview())
        .on("postgres_changes", { event: "*", schema: "public", table: "ai_office_approvals" }, () => loadOverview())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "ai_office_activity_logs" }, () => loadOverview())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "ai_office_messages" }, () => loadThreadMessages())
        .subscribe();
    } catch (err) {
      console.warn("Realtime subscription skipped:", err);
    }
  }

  function renderKpis() {
    const onlineCount = state.agents.filter((a) => a.is_enabled && a.autonomy_mode !== "paused").length;
    const pendingCount = state.approvals.filter((a) => a.status === "pending").length;
    if ($("voKpiAgents")) $("voKpiAgents").textContent = `${onlineCount} / ${state.agents.length}`;
    if ($("voKpiApprovals")) $("voKpiApprovals").textContent = String(pendingCount);
    if ($("voKpiTasks")) $("voKpiTasks").textContent = `${state.summary.completed_24h || 0} / ${state.summary.active_tasks || 0}`;
    if ($("voKpiChats")) $("voKpiChats").textContent = String(state.summary.open_chats || 0);
    const apCard = $("voKpiApprovalsCard");
    if (apCard) apCard.classList.toggle("alert-kpi", pendingCount > 0);
    updateSidebarApprovalBadge();
  }

  function renderFloor() {
    const grid = $("voFloorGrid");
    if (!grid) return;
    grid.innerHTML = state.agents
      .map((a) => {
        const isExec = a.agent_key === "coo";
        const tools = (Array.isArray(a.allowed_tools) ? a.allowed_tools : []).slice(0, isExec ? 8 : 4);
        const statusClass = !a.is_enabled || a.autonomy_mode === "paused" ? "paused" : a.status || "active";
        const statusLabel = statusClass === "working" ? "Working" : statusClass === "paused" ? "Paused" : statusClass === "error" ? "Error" : "Online 24/7";
        return `
        <article class="vo-desk-card ${isExec ? "executive" : ""}" style="--agent-accent:${esc(a.accent_color || "#08a6e8")}">
          <div class="vo-desk-head">
            <div class="vo-desk-identity">
              <div class="vo-avatar">${esc(a.avatar_code || "AI")}</div>
              <div class="vo-desk-title">
                <h3>${esc(a.display_name)}</h3>
                <span>${esc(a.role_title)} · ${esc(a.department)}</span>
              </div>
            </div>
            <span class="vo-status-chip ${esc(statusClass)}"><i></i>${esc(statusLabel)}</span>
          </div>
          <div class="vo-desk-summary">${esc(a.last_activity_summary || "Standby 24/7 — siap menerima perintah & patroli otomatis.")}</div>
          <div class="vo-desk-tools">${tools.map((t) => `<span class="vo-tool-pill">${esc(t)}</span>`).join("")}</div>
          <div class="vo-desk-footer">
            <select class="vo-mode-select" data-agent-mode="${esc(a.agent_key)}" ${!state.canManage || !state.backendReady ? "disabled" : ""} aria-label="Autonomy mode for ${esc(a.display_name)}">
              <option value="hybrid" ${a.autonomy_mode === "hybrid" ? "selected" : ""}>🛡 Hybrid Smart</option>
              <option value="auto" ${a.autonomy_mode === "auto" ? "selected" : ""}>⚡ Full Auto</option>
              <option value="copilot" ${a.autonomy_mode === "copilot" ? "selected" : ""}>👤 Co-Pilot</option>
              <option value="paused" ${a.autonomy_mode === "paused" ? "selected" : ""}>⏸ Paused</option>
            </select>
            <div class="vo-desk-btns">
              <small style="color:var(--muted);font-size:.7rem;font-weight:700">⏱ ${esc(a.heartbeat_minutes)}m · ${esc(fmtTime(a.last_heartbeat_at))}</small>
              <button type="button" class="vo-mini-btn primary" data-instruct-agent="${esc(a.agent_key)}">Command →</button>
            </div>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll("[data-instruct-agent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedAgent = btn.dataset.instructAgent;
        showTab("command");
        renderCommandRail();
        loadThreadMessages();
        $("voCommandInput")?.focus();
      });
    });

    grid.querySelectorAll("[data-agent-mode]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const key = sel.dataset.agentMode;
        const mode = sel.value;
        try {
          setStatus(`Updating ${key.toUpperCase()} autonomy mode to ${mode}…`);
          const { error } = await client()
            .from("ai_office_agents")
            .update({
              autonomy_mode: mode,
              is_enabled: mode !== "paused",
              status: mode === "paused" ? "paused" : "active",
              updated_at: new Date().toISOString(),
            })
            .eq("agent_key", key);
          if (error) throw error;
          setStatus(`${key.toUpperCase()} updated to ${mode.toUpperCase()}.`, "success");
          await loadOverview();
        } catch (err) {
          setStatus("Failed to update agent mode: " + (err?.message || err), "error");
        }
      });
    });

    // Latest briefing preview on Floor
    const latestHost = $("voFloorLatestBriefing");
    if (latestHost) {
      const b = state.briefings[0];
      if (!b) {
        latestHost.innerHTML = `<div class="accounting-empty">Belum ada Executive Briefing. Klik <b>⚡ Run Executive Briefing</b> di atas agar ARIA (COO AI) menyusun laporan lintas departemen sekarang.</div>`;
      } else {
        latestHost.innerHTML = `
          <div style="display:grid;gap:10px">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center">
              <b>${esc(b.headline)}</b>
              <small style="color:var(--muted);font-weight:700">${esc(fmtTime(b.created_at))}</small>
            </div>
            <div class="vo-briefing-body">${esc(String(b.summary_markdown || "").slice(0, 700))}${String(b.summary_markdown || "").length > 700 ? "…" : ""}</div>
            ${Array.isArray(b.action_items) && b.action_items.length ? `<div class="vo-briefing-actions"><b>Top Director Actions</b><ul>${b.action_items.slice(0, 4).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
          </div>`;
      }
    }

    // Live activity feed preview on Floor
    const feedHost = $("voFloorLiveFeed");
    if (feedHost) renderActivityFeedInto(feedHost, state.logs.slice(0, 12));
  }

  function renderActivityFeedInto(container, logs) {
    if (!logs.length) {
      container.innerHTML = `<div class="accounting-empty">Belum ada aktivitas agen tercatat. Kirim perintah di Command Center atau jalankan patroli 24/7.</div>`;
      return;
    }
    container.innerHTML = logs
      .map(
        (l) => `
      <div class="vo-feed-item">
        <span class="vo-feed-dot ${esc(l.severity || "info")}"></span>
        <div class="vo-feed-body">
          <b>[${esc(String(l.agent_key || "").toUpperCase())}] ${esc(l.title)}</b>
          ${l.detail ? `<p>${esc(l.detail)}</p>` : ""}
          <small>${esc(l.cms_module || "office")} · ${esc(l.event_type)} · ${esc(fmtTime(l.created_at))}</small>
        </div>
      </div>`
      )
      .join("");
  }

  function renderCommandRail() {
    const list = $("voAgentRailList");
    if (!list) return;
    list.innerHTML = state.agents
      .map(
        (a) => `
      <button type="button" class="vo-agent-btn ${state.selectedAgent === a.agent_key ? "active" : ""}" data-select-agent="${esc(a.agent_key)}" style="--agent-accent:${esc(a.accent_color || "#08a6e8")}">
        <div class="vo-avatar">${esc(a.avatar_code || "AI")}</div>
        <div>
          <b>${esc(a.display_name.split("—")[0].trim())}</b>
          <small>${esc(a.department)}</small>
        </div>
      </button>`
      )
      .join("");
    list.querySelectorAll("[data-select-agent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedAgent = btn.dataset.selectAgent;
        renderCommandRail();
        loadThreadMessages();
      });
    });

    const current = state.agents.find((a) => a.agent_key === state.selectedAgent) || state.agents[0];
    if (current) {
      if ($("voActiveAgentName")) $("voActiveAgentName").textContent = current.display_name;
      if ($("voActiveAgentMeta")) $("voActiveAgentMeta").textContent = `${current.role_title} · Mode: ${String(current.autonomy_mode || "hybrid").toUpperCase()}`;
    }

    const promptsBox = $("voQuickPrompts");
    if (promptsBox) {
      const prompts = QUICK_PROMPTS[state.selectedAgent] || QUICK_PROMPTS.coo;
      promptsBox.innerHTML = prompts
        .map((p) => `<button type="button" class="vo-prompt-chip" data-quick-prompt="${esc(p)}">✦ ${esc(p)}</button>`)
        .join("");
      promptsBox.querySelectorAll("[data-quick-prompt]").forEach((b) => {
        b.addEventListener("click", () => {
          const input = $("voCommandInput");
          if (input) {
            input.value = b.dataset.quickPrompt;
            input.focus();
          }
        });
      });
    }
  }

  function renderCommandMessages() {
    const box = $("voCommandMessages");
    if (!box) return;
    const current = state.agents.find((a) => a.agent_key === state.selectedAgent);
    if (!state.messages.length) {
      box.innerHTML = `<div class="accounting-empty" style="margin:auto;text-align:center;max-width:460px"><b>${esc(current?.display_name || "PILARK AI")} siap menerima instruksi</b><br>Ketik perintah bisnis apa saja — agen akan membaca data live CMS/ERP, mengeksekusi tugas rutin otomatis, dan memasukkan aksi kritikal ke Approval Queue.</div>`;
      return;
    }
    box.innerHTML = state.messages
      .map((m) => {
        const trace = Array.isArray(m.metadata?.tool_trace) ? m.metadata.tool_trace : [];
        const traceHtml = trace.length
          ? `<div class="vo-trace-bar">${trace
              .map((t) => {
                const cls = t.status === "queued_for_approval" ? "approval" : t.status === "error" || t.status === "blocked" ? "error" : "";
                const icon = t.status === "queued_for_approval" ? "🛡 Approval:" : t.status === "error" ? "✕" : "✓";
                return `<span class="vo-trace-pill ${cls}">${icon} ${esc(t.tool)}</span>`;
              })
              .join("")}</div>`
          : "";
        return `
        <article class="vo-msg ${esc(m.sender_role)}">
          <div class="vo-msg-meta">
            <span>${m.sender_role === "director" ? "Management / Director" : esc(current?.display_name || m.agent_key || "AI Agent")}</span>
            <span>${esc(fmtTime(m.created_at))}</span>
          </div>
          <div>${esc(m.content)}</div>
          ${traceHtml}
        </article>`;
      })
      .join("");
    box.scrollTop = box.scrollHeight;
  }

  function renderApprovals() {
    const host = $("voApprovalsList");
    if (!host) return;
    const filtered = state.approvals.filter((a) => state.approvalFilter === "all" || a.status === state.approvalFilter);
    if (!filtered.length) {
      host.innerHTML = `<div class="panel"><div class="accounting-empty">Tidak ada item di Approval Queue (${esc(state.approvalFilter)}).</div></div>`;
      return;
    }
    host.innerHTML = filtered
      .map((a) => {
        const isPending = a.status === "pending";
        const preview = JSON.stringify(a.preview_payload || a.tool_args || {}, null, 2);
        return `
        <article class="vo-approval-card ${esc(a.status)}">
          <div class="vo-approval-top">
            <div>
              <span class="vo-risk-badge ${esc(a.risk_level || "medium")}">${esc(a.risk_level || "medium")} risk</span>
              <span class="vo-tool-pill" style="margin-left:6px">${esc(String(a.agent_key || "").toUpperCase())}</span>
              <span class="vo-tool-pill" style="margin-left:4px">${esc(a.tool_name)}</span>
              <h3 style="margin-top:8px">${esc(a.action_title)}</h3>
              <p style="margin:4px 0 0;font-size:.82rem;color:var(--muted)">${esc(a.action_summary)}</p>
            </div>
            <div style="text-align:right">
              ${Number(a.estimated_amount_idr || 0) > 0 ? `<b style="display:block;font-size:1.05rem">${esc(money(a.estimated_amount_idr))}</b>` : ""}
              <small style="color:var(--muted);font-weight:700">${esc(String(a.status || "").toUpperCase())} · ${esc(fmtTime(a.created_at))}</small>
            </div>
          </div>
          <pre class="vo-preview-box">${esc(preview)}</pre>
          ${
            isPending
              ? `<div class="vo-approval-actions">
                  <input type="text" data-approval-note="${esc(a.id)}" placeholder="Catatan persetujuan / penolakan (opsional)…">
                  <button type="button" class="vo-approve-btn" data-approve-id="${esc(a.id)}">✓ Approve &amp; Execute</button>
                  <button type="button" class="vo-reject-btn" data-reject-id="${esc(a.id)}">✕ Reject</button>
                </div>`
              : `<div style="font-size:.78rem;color:var(--muted);font-weight:700">Status: <b>${esc(a.status)}</b>${a.decision_note ? " · Note: " + esc(a.decision_note) : ""}${a.decided_at ? " · " + esc(fmtTime(a.decided_at)) : ""}</div>`
          }
        </article>`;
      })
      .join("");

    host.querySelectorAll("[data-approve-id]").forEach((btn) => {
      btn.addEventListener("click", () => decideApproval(btn.dataset.approveId, "approve", btn));
    });
    host.querySelectorAll("[data-reject-id]").forEach((btn) => {
      btn.addEventListener("click", () => decideApproval(btn.dataset.rejectId, "reject", btn));
    });
  }

  function renderSchedulesAndPolicies() {
    const schedGrid = $("voSchedulesGrid");
    if (schedGrid) {
      if (!state.schedules.length) {
        schedGrid.innerHTML = `<div class="accounting-empty">Jalankan migrasi database Virtual Office untuk mengaktifkan 8 jadwal patroli 24/7.</div>`;
      } else {
        schedGrid.innerHTML = state.schedules
          .map(
            (s) => `
          <article class="vo-schedule-card">
            <div class="vo-schedule-head">
              <div>
                <h3>${esc(s.name)}</h3>
                <p>${esc(s.description)}</p>
              </div>
              <span class="vo-status-chip ${s.is_enabled ? "active" : "paused"}"><i></i>${s.is_enabled ? "24/7 Active" : "Paused"}</span>
            </div>
            <div class="vo-schedule-meta">
              <span class="vo-tool-pill">${esc(String(s.agent_key || "").toUpperCase())}</span>
              <span class="vo-cron-tag">${esc(s.cron_expression)}</span>
              <span>Every ${esc(s.interval_minutes)} min</span>
              <span>Last: ${esc(fmtTime(s.last_run_at))}</span>
            </div>
            ${s.last_summary ? `<div style="font-size:.77rem;color:#3d5662;background:#f7fbfd;padding:9px 11px;border-radius:10px">${esc(s.last_summary)}</div>` : ""}
            <div class="vo-schedule-actions">
              <button type="button" class="vo-mini-btn" data-toggle-schedule="${esc(s.job_key)}" data-next-enabled="${!s.is_enabled}" ${!state.canManage ? "disabled" : ""}>${s.is_enabled ? "Pause Schedule" : "Enable 24/7"}</button>
              <button type="button" class="vo-mini-btn primary" data-run-job="${esc(s.job_key)}">▶ Run Now</button>
            </div>
          </article>`
          )
          .join("");

        schedGrid.querySelectorAll("[data-toggle-schedule]").forEach((b) => {
          b.addEventListener("click", async () => {
            const jobKey = b.dataset.toggleSchedule;
            const nextEnabled = b.dataset.nextEnabled === "true";
            try {
              const { error } = await client()
                .from("ai_office_schedules")
                .update({ is_enabled: nextEnabled, updated_at: new Date().toISOString() })
                .eq("job_key", jobKey);
              if (error) throw error;
              setStatus(`Schedule ${jobKey} ${nextEnabled ? "enabled" : "paused"}.`, "success");
              await loadOverview();
            } catch (err) {
              setStatus("Failed updating schedule: " + (err?.message || err), "error");
            }
          });
        });

        schedGrid.querySelectorAll("[data-run-job]").forEach((b) => {
          b.addEventListener("click", () => runProactiveJob(b.dataset.runJob, b));
        });
      }
    }

    const polBody = $("voPoliciesBody");
    if (polBody) {
      const filtered = state.policies.filter((p) => state.policyModuleFilter === "all" || p.cms_module === state.policyModuleFilter);
      polBody.innerHTML =
        filtered
          .map(
            (p) => `
          <tr>
            <td><b>${esc(p.label)}</b><br><small style="color:var(--muted)">${esc(p.tool_name)}</small></td>
            <td><span class="vo-tool-pill">${esc(p.cms_module)}</span></td>
            <td><b>${esc(String(p.agent_key || "").toUpperCase())}</b></td>
            <td><span class="vo-risk-badge ${esc(p.risk_level)}">${esc(p.risk_level)}</span></td>
            <td>
              <select class="vo-policy-select ${esc(p.execution_policy)}" data-policy-tool="${esc(p.tool_name)}" ${!state.canManage ? "disabled" : ""}>
                <option value="auto" ${p.execution_policy === "auto" ? "selected" : ""}>⚡ Auto 24/7</option>
                <option value="require_approval" ${p.execution_policy === "require_approval" ? "selected" : ""}>🛡 Require Approval</option>
                <option value="disabled" ${p.execution_policy === "disabled" ? "selected" : ""}>⛔ Disabled</option>
              </select>
            </td>
          </tr>`
          )
          .join("") || `<tr><td colspan="5" class="accounting-empty">Belum ada kebijakan dimuat.</td></tr>`;

      polBody.querySelectorAll("[data-policy-tool]").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const toolName = sel.dataset.policyTool;
          const execution_policy = sel.value;
          try {
            const { error } = await client()
              .from("ai_office_policies")
              .update({ execution_policy, updated_at: new Date().toISOString() })
              .eq("tool_name", toolName);
            if (error) throw error;
            sel.className = "vo-policy-select " + execution_policy;
            setStatus(`Policy ${toolName} updated to ${execution_policy}.`, "success");
          } catch (err) {
            setStatus("Policy update failed: " + (err?.message || err), "error");
          }
        });
      });
    }
  }

  function renderBriefingsAndLogs() {
    const bHost = $("voBriefingsList");
    if (bHost) {
      bHost.innerHTML =
        state.briefings
          .map(
            (b) => `
        <article class="vo-briefing-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <span class="vo-tool-pill">${esc(String(b.briefing_type || "on_demand").toUpperCase())} · ${esc(b.period_label || "")}</span>
              <h3 style="margin-top:8px">${esc(b.headline)}</h3>
            </div>
            <small style="color:var(--muted);font-weight:700">${esc(fmtTime(b.created_at))}</small>
          </div>
          <div class="vo-briefing-body">${esc(b.summary_markdown)}</div>
          ${Array.isArray(b.action_items) && b.action_items.length ? `<div class="vo-briefing-actions"><b>Priority Action Items</b><ul>${b.action_items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
        </article>`
          )
          .join("") || `<div class="panel"><div class="accounting-empty">Belum ada arsip Executive Briefing.</div></div>`;
    }
    const fullFeed = $("voFullActivityFeed");
    if (fullFeed) renderActivityFeedInto(fullFeed, state.logs);
  }

  let office3d = null;
  let inspectedAgentKey = null;

  function ensure3D() {
    if (!office3d && window.PilarkVirtualOffice3D && $("vo3dCanvasHost") && $("vo3dHudLayer")) {
      office3d = new window.PilarkVirtualOffice3D("vo3dCanvasHost", "vo3dHudLayer", {
        onSelectAgent: (agentKey) => open3DInspector(agentKey),
      });
    }
    if (office3d) {
      office3d.syncData(state.agents, state.approvals, state.logs);
      requestAnimationFrame(() => office3d.handleResize());
    }
  }

  function open3DInspector(agentKey) {
    const a = state.agents.find((x) => x.agent_key === agentKey);
    const drawer = $("vo3dInspector");
    if (!a || !drawer) return;
    inspectedAgentKey = agentKey;
    const statusLabel = !a.is_enabled || a.autonomy_mode === "paused" ? "Paused" : a.status === "working" ? "Working" : "Online 24/7";
    if ($("vo3dInspName")) $("vo3dInspName").textContent = a.display_name;
    if ($("vo3dInspMeta")) $("vo3dInspMeta").textContent = `${a.department} · ${statusLabel} · Mode: ${String(a.autonomy_mode || "hybrid").toUpperCase()}`;
    if ($("vo3dInspSummary")) $("vo3dInspSummary").textContent = a.last_activity_summary || "Standby 24/7 — siap menerima instruksi operasional.";
    drawer.hidden = false;
  }

  function renderAll() {
    renderKpis();
    renderFloor();
    renderCommandRail();
    renderApprovals();
    renderSchedulesAndPolicies();
    renderBriefingsAndLogs();
    ensure3D();
    if (inspectedAgentKey && $("vo3dInspector") && !$("vo3dInspector").hidden) {
      open3DInspector(inspectedAgentKey);
    }
  }

  async function sendCommand(e) {
    e.preventDefault();
    if (state.sendingCommand) return;
    const input = $("voCommandInput");
    const msg = input?.value.trim() || "";
    if (!msg) return;
    if (!state.backendReady) {
      setStatus("Backend Virtual Office belum di-deploy ke Supabase. Ikuti panduan setup pada banner kuning di atas.", "error");
      return;
    }

    state.sendingCommand = true;
    const btn = $("voCommandSendBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Agent Working…";
    }
    setStatus(`Mengirim instruksi ke ${state.selectedAgent.toUpperCase()}…`);

    // Optimistic render of Director message
    state.messages.push({ sender_role: "director", agent_key: state.selectedAgent, content: msg, created_at: new Date().toISOString() });
    renderCommandMessages();
    input.value = "";

    try {
      const threadKey = state.selectedAgent === "coo" ? "executive" : "agent:" + state.selectedAgent;
      const { data, error } = await client().functions.invoke("ai-office-agent", {
        body: { action: "command", agent_key: state.selectedAgent, thread_key: threadKey, message: msg },
      });
      if (error) throw error;
      if (data?.error && !data?.answer) throw new Error(data.error);
      setStatus(
        data?.approvalsCreated?.length
          ? `${data.agentName || "Agent"} selesai — ${data.approvalsCreated.length} aksi menunggu persetujuan di Approval Queue.`
          : `${data?.agentName || "Agent"} selesai mengeksekusi tugas.`,
        "success"
      );
      await Promise.all([loadOverview(), loadThreadMessages()]);
    } catch (err) {
      setStatus("Command failed: " + (err?.message || "Pastikan Edge Function ai-office-agent & GEMINI_API_KEY sudah aktif."), "error");
      state.messages.push({
        sender_role: "agent",
        agent_key: state.selectedAgent,
        content: "Gagal menghubungi Edge Function ai-office-agent: " + (err?.message || String(err)),
        created_at: new Date().toISOString(),
      });
      renderCommandMessages();
    } finally {
      state.sendingCommand = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Send Command →";
      }
    }
  }

  async function decideApproval(approvalId, action, btn) {
    const noteEl = document.querySelector(`[data-approval-note="${approvalId}"]`);
    const note = noteEl?.value.trim() || "";
    if (btn) btn.disabled = true;
    setStatus(action === "approve" ? "Executing approved CMS action…" : "Rejecting action…");
    try {
      const { data, error } = await client().functions.invoke("ai-office-agent", {
        body: { action, approval_id: approvalId, note },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setStatus(action === "approve" ? "Action approved and executed live!" : "Action rejected and logged.", "success");
      await loadOverview();
    } catch (err) {
      setStatus("Decision failed: " + (err?.message || err), "error");
      if (btn) btn.disabled = false;
    }
  }

  async function runProactiveJob(jobKey, btn) {
    if (!state.backendReady) {
      setStatus("Deploy migrasi SQL & Edge Functions Virtual Office terlebih dahulu.", "error");
      return;
    }
    const orig = btn?.textContent;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Running…";
    }
    setStatus(`Running 24/7 routine "${jobKey}"…`);
    try {
      const { data, error } = await client().functions.invoke("ai-office-agent", {
        body: { action: "run_job", job_key: jobKey },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setStatus(`Routine "${jobKey}" completed successfully.`, "success");
      await loadOverview();
    } catch (err) {
      setStatus("Routine failed: " + (err?.message || err), "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  function showTab(name) {
    state.activeTab = name;
    document.querySelectorAll("[data-vo-tab]").forEach((b) => b.classList.toggle("active", b.dataset.voTab === name));
    document.querySelectorAll("[data-vo-panel]").forEach((p) => {
      p.hidden = p.dataset.voPanel !== name;
    });
    if (name === "floor") ensure3D();
    if (name === "command") loadThreadMessages();
  }

  function bindEvents() {
    document.querySelectorAll("[data-vo-tab]").forEach((btn) => {
      btn.addEventListener("click", () => showTab(btn.dataset.voTab));
    });
    document.querySelectorAll("[data-vo3d-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = btn.dataset.vo3dPreset;
        document.querySelectorAll("[data-vo3d-preset]").forEach((b) => b.classList.toggle("active", b === btn));
        if (preset === "overview" && $("vo3dInspector")) $("vo3dInspector").hidden = true;
        office3d?.setPreset(preset);
        const orbitBtn = $("vo3dOrbitToggle");
        if (orbitBtn && office3d) orbitBtn.classList.toggle("active", office3d.autoOrbit);
      });
    });
    $("vo3dOrbitToggle")?.addEventListener("click", (e) => {
      if (!office3d) return;
      const active = office3d.toggleAutoOrbit();
      e.currentTarget.classList.toggle("active", active);
    });
    $("vo3dLightToggle")?.addEventListener("click", (e) => {
      if (!office3d) return;
      const isNight = office3d.toggleLighting();
      e.currentTarget.textContent = isNight ? "☀ Day Shift" : "☾ Evening Shift";
    });
    $("vo3dInspClose")?.addEventListener("click", () => {
      if ($("vo3dInspector")) $("vo3dInspector").hidden = true;
    });
    $("vo3dInspReset")?.addEventListener("click", () => {
      if ($("vo3dInspector")) $("vo3dInspector").hidden = true;
      office3d?.setPreset("overview");
      document.querySelectorAll("[data-vo3d-preset]").forEach((b) => b.classList.toggle("active", b.dataset.vo3dPreset === "overview"));
    });
    $("vo3dInspCommand")?.addEventListener("click", () => {
      if (!inspectedAgentKey) return;
      state.selectedAgent = inspectedAgentKey;
      showTab("command");
      renderCommandRail();
      loadThreadMessages();
      $("voCommandInput")?.focus();
    });

    document.querySelectorAll("[data-vo-approval-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.approvalFilter = btn.dataset.voApprovalFilter;
        document.querySelectorAll("[data-vo-approval-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderApprovals();
      });
    });
    $("voPolicyModuleFilter")?.addEventListener("change", (e) => {
      state.policyModuleFilter = e.target.value;
      renderSchedulesAndPolicies();
    });
    $("voCommandForm")?.addEventListener("submit", sendCommand);
    $("voCommandInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        $("voCommandForm")?.requestSubmit();
      }
    });
    $("voRunBriefingBtn")?.addEventListener("click", (e) => runProactiveJob("coo_executive_briefing", e.currentTarget));
    $("voRunCsSweepBtn")?.addEventListener("click", (e) => runProactiveJob("cs_inbox_sweep", e.currentTarget));
    $("voRefreshBtn")?.addEventListener("click", () => loadOverview());

    window.addEventListener("pilark:refresh-view", (e) => {
      if (e.detail?.view !== "virtual-office") return;
      loadOverview()
        .then(() => e.detail?.done?.())
        .catch((err) => e.detail?.done?.(err));
    });
  }

  window.initVirtualOffice = async function () {
    if (!state.initialized) {
      state.initialized = true;
      bindEvents();
      startJakartaClock();
    }
    await loadOverview();
    ensure3D();
    subscribeRealtime();
    if (state.activeTab === "command") await loadThreadMessages();
  };
})();
