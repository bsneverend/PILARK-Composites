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

  const TOOL_LABELS = {
    office_delegate_task: "Delegasi Lintas Divisi",
    office_publish_briefing: "Executive Briefing",
    cms_get_website_overview: "Website & Katalog",
    cms_update_site_content: "Edit Konten Web",
    cms_upsert_product: "Kelola Produk Web",
    chat_list_open_conversations: "Live Chat 24/7",
    chat_reply_visitor: "Balas Live Chat",
    chat_update_status: "Status Live Chat",
    whatsapp_list_conversations: "WhatsApp Center",
    whatsapp_send_reply: "Kirim WhatsApp",
    crm_get_pipeline_summary: "Sales Pipeline",
    crm_create_prospect: "Tambah Prospek",
    crm_schedule_activity: "Follow-up CRM",
    crm_run_ai_prospect_finder: "AI Prospect Finder",
    crm_run_ai_action_plan: "AI Sales Plan",
    crm_send_sales_email: "Zoho Sales Email",
    sales_create_quotation_draft: "Draft Quotation",
    sales_update_quotation_status: "Status Quotation",
    finance_get_odoo_director_snapshot: "Odoo Finance",
    finance_get_expense_inputs: "Expense & Bank",
    finance_create_expense_draft: "Draft Expense",
    finance_sync_expense_to_odoo: "Sync Odoo Expense",
    inventory_get_stock_status: "Stok Gudang",
    purchase_create_rfq_draft: "Draft RFQ Supplier",
    purchase_confirm_and_sync_po: "Konfirmasi PO Odoo",
    inventory_post_adjustment: "Adjustment Stok",
    correspondence_create_company_letter: "Draft Surat Resmi",
    correspondence_update_letter_status: "Terbitkan Surat",
    document_register_search: "Document Register",
    research_get_schedule_overview: "Jadwal R&D 76W",
    research_update_activity: "Update Riset R&D",
    social_get_command_overview: "Audit Sosmed & Brand",
    social_create_scheduled_content: "Buat & Jadwalkan Konten",
    social_publish_due_posts: "Auto-Publish YT/IG/TT",
    social_publish_ig_story: "Publish IG Story",
    social_sync_and_reply_comments: "Balas Komentar Sosmed",
    social_update_brand_strategy: "Strategi & Prime Slot",
  };
  const prettyTool = (name) => TOOL_LABELS[name] || String(name || "").replace(/_/g, " ");

  function stripMarkdown(raw) {
    return String(raw ?? "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/(?:^|\s)#{1,6}\s*/g, " ")
      .replace(/(?:^|\s)[-*_]{3,}(?:\s|$)/g, " ")
      .replace(/^\s*[*+-]\s+/gm, "• ")
      .replace(/\*{1,3}/g, "")
      .replace(/_{2,}/g, "")
      .replace(/`+/g, "")
      .replace(/\|/g, " · ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatInline(raw) {
    let s = esc(raw);
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__(.+?)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/`([^`]+)`/g, '<code class="vo-md-code">$1</code>');
    // Remove any stray unclosed markdown tokens
    s = s.replace(/\*{2,}/g, "").replace(/(?:^|\s)#{1,6}\s+/g, " ");
    return s;
  }

  function renderRichReport(markdown) {
    const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line) {
        i++;
        continue;
      }

      // Horizontal divider
      if (/^[-*_]{3,}$/.test(line)) {
        out.push('<hr class="vo-md-hr">');
        i++;
        continue;
      }

      // Heading (# / ## / ###)
      const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (hMatch) {
        const cleanTitle = hMatch[2].replace(/^\*\*(.+)\*\*$/, "$1").trim();
        out.push(`<h4 class="vo-md-h">${formatInline(cleanTitle)}</h4>`);
        i++;
        continue;
      }

      // Markdown Pipe Table
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseCells = (row) =>
          row
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const headers = parseCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|")) {
          rows.push(parseCells(lines[i].trim()));
          i++;
        }
        out.push(
          `<div class="accounting-table-wrap vo-md-table-wrap"><table class="accounting-table vo-md-table"><thead><tr>${headers
            .map((h) => `<th>${formatInline(h)}</th>`)
            .join("")}</tr></thead><tbody>${rows
            .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`
        );
        continue;
      }

      // Bullet or Numbered List (intelligently renders "**Label:** Value" as premium Key-Value cards!)
      if (/^([*+-]|\d+\.)\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^([*+-]|\d+\.)\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^([*+-]|\d+\.)\s+/, ""));
          i++;
        }
        const kvPairs = items.map((item) => {
          const kv = item.match(/^\*\*(.+?):?\*\*\s*:?\s+(.+)$/) || item.match(/^([^:]{2,34}):\s+(.+)$/);
          return kv ? { label: kv[1].replace(/:$/, "").trim(), value: kv[2].trim() } : null;
        });
        const allKv = kvPairs.every(Boolean);
        if (allKv && kvPairs.length >= 1) {
          out.push(
            `<div class="vo-kv-list">${kvPairs
              .map(
                (p) =>
                  `<div class="vo-kv-row"><span class="vo-kv-label">${formatInline(p.label)}</span><span class="vo-kv-val">${formatInline(p.value)}</span></div>`
              )
              .join("")}</div>`
          );
        } else {
          out.push(
            `<ul class="vo-md-list">${items.map((it) => `<li>${formatInline(it)}</li>`).join("")}</ul>`
          );
        }
        continue;
      }

      // Standalone bold section label line (e.g. **1. Sales & Pipeline**)
      const boldLine = line.match(/^\*\*(.+?)\*\*:?$/);
      if (boldLine && boldLine[1].length < 80) {
        out.push(`<h4 class="vo-md-h">${formatInline(boldLine[1])}</h4>`);
        i++;
        continue;
      }

      // Normal paragraph
      const para = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,6}\s|[-*_]{3,}$|[*+-]\s|\d+\.\s)/.test(lines[i].trim()) &&
        !(lines[i].includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1]))
      ) {
        para.push(lines[i].trim());
        i++;
      }
      out.push(`<p class="vo-md-p">${formatInline(para.join(" "))}</p>`);
    }

    return out.join("");
  }

  function renderKpiSnapshotStrip(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return "";
    const entries = Object.entries(snapshot).filter(([, v]) => v !== null && v !== undefined && typeof v !== "object");
    if (!entries.length) return "";
    const prettyKey = (k) =>
      String(k)
        .replace(/_/g, " ")
        .replace(/\bidr\b/gi, "")
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    const prettyVal = (k, v) => {
      if (typeof v === "number" && (/idr|value|pipeline|cash|revenue|profit|budget|amount|ar|ap/i.test(k) || v >= 1000000)) {
        return money(v);
      }
      return String(v);
    };
    return `<div class="vo-snap-grid">${entries
      .slice(0, 6)
      .map(([k, v]) => `<div class="vo-snap-item"><span>${esc(prettyKey(k))}</span><b>${esc(prettyVal(k, v))}</b></div>`)
      .join("")}</div>`;
  }


  // Fallback blueprint used ONLY when the SQL migration has not yet been applied
  const FALLBACK_AGENTS = [
    { agent_key: "coo", display_name: "ARIA — Chief of Staff", role_title: "Executive COO Orchestrator", department: "Executive Suite", desk_zone: "executive", avatar_code: "COO", accent_color: "#08a6e8", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Siap mengoordinasikan 6 departemen AI 24/7 & menyusun Executive Briefing.", allowed_tools: ["office_delegate_task", "office_publish_briefing", "crm_get_pipeline_summary", "finance_get_odoo_director_snapshot", "inventory_get_stock_status"] },
    { agent_key: "sales", display_name: "RAMA — Sales Director AI", role_title: "B2B Composite Sales & CRM Agent", department: "Sales & Commercial", desk_zone: "commercial", avatar_code: "SLS", accent_color: "#0284c7", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 30, last_activity_summary: "Memantau pipeline, prospek infrastruktur, follow-up D+3/D+7/D+14, Quotation & Zoho Mail.", allowed_tools: ["crm_get_pipeline_summary", "crm_create_prospect", "crm_run_ai_prospect_finder", "sales_create_quotation_draft", "crm_send_sales_email"] },
    { agent_key: "cs", display_name: "NADIA — Omnichannel Care AI", role_title: "24/7 Live Chat & WhatsApp Specialist", department: "Customer Communication", desk_zone: "commercial", avatar_code: "CS", accent_color: "#0d9488", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 5, last_activity_summary: "Siaga 24/7 membalas Website Live Chat, memantau WhatsApp Business & handoff lead ke Sales.", allowed_tools: ["chat_list_open_conversations", "chat_reply_visitor", "whatsapp_list_conversations", "whatsapp_send_reply", "crm_create_prospect"] },
    { agent_key: "finance", display_name: "CLARA — Finance Controller AI", role_title: "Odoo Accounting & Treasury Agent", department: "Finance & Accounting", desk_zone: "finance", avatar_code: "FIN", accent_color: "#7c3aed", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Mengaudit Kas/Bank, AR/AP, Laba Rugi Odoo, Expense Center & Bank Reconciliation.", allowed_tools: ["finance_get_odoo_director_snapshot", "finance_get_expense_inputs", "finance_create_expense_draft", "finance_sync_expense_to_odoo", "finance_send_private_wa", "odoo_read_records", "odoo_manage_draft", "odoo_execute_sensitive_action"] },
    { agent_key: "ops", display_name: "DARA — Supply Chain AI", role_title: "Procurement & Warehouse Agent", department: "Purchase & Inventory", desk_zone: "operations", avatar_code: "OPS", accent_color: "#ea580c", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 60, last_activity_summary: "Menjaga stok Main Warehouse, zero-stock alert, draft RFQ/PO & sinkronisasi Odoo.", allowed_tools: ["inventory_get_stock_status", "purchase_create_rfq_draft", "purchase_confirm_and_sync_po", "inventory_post_adjustment"] },
    { agent_key: "admin_ga", display_name: "SINTA — Corporate Admin AI", role_title: "HR/GA & Official Correspondence Agent", department: "Administration & HR/GA", desk_zone: "governance", avatar_code: "ADM", accent_color: "#2563eb", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 120, last_activity_summary: "Menyusun Surat Resmi Perusahaan (REF/HR, EN/ID) bernomor otomatis & audit Document Register.", allowed_tools: ["correspondence_create_company_letter", "correspondence_update_letter_status", "document_register_search"] },
    { agent_key: "content_rd", display_name: "KAI — Brand & R&D AI", role_title: "CMS Content, Product & 76-Week R&D Agent", department: "Content & Research", desk_zone: "innovation", avatar_code: "R&D", accent_color: "#059669", status: "active", autonomy_mode: "hybrid", is_enabled: true, heartbeat_minutes: 180, last_activity_summary: "Mengelola katalog produk website, copy CMS & memantau jadwal riset 76 minggu.", allowed_tools: ["cms_get_website_overview", "cms_update_site_content", "cms_upsert_product", "research_get_schedule_overview", "research_update_activity"] },
    { agent_key: "social_brand", display_name: "MAYA — Social Media & Branding AI", role_title: "Autonomous Social Media & Branding Manager", department: "Social Media & Branding", desk_zone: "innovation", avatar_code: "SMM", accent_color: "#e11d48", status: "active", autonomy_mode: "auto", is_enabled: true, heartbeat_minutes: 30, last_activity_summary: "Mengelola kalender konten prime-time WIB, auto-publish simultan YT/IG/TikTok, IG Story harian & auto-reply komentar.", allowed_tools: ["social_get_command_overview", "social_create_scheduled_content", "social_publish_due_posts", "social_publish_ig_story", "social_sync_and_reply_comments", "social_update_brand_strategy", "cms_get_website_overview", "crm_create_prospect"] },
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
    social_brand: [
      "Audit kalender konten 7 hari ke depan, status koneksi YT/IG/TikTok, dan rekomendasikan slot prime-time WIB terbaik",
      "Buat & jadwalkan 2 ide konten video 3D baru (lengkap hook, mid-roll Like & Subscribe, dan caption faktual) untuk minggu depan",
      "Jadwalkan 3 Instagram Story harian (08:30, 13:00, 17:00 WIB) untuk @pilarkomposit hari ini",
      "Cek & balas semua komentar baru di YouTube, Instagram, dan TikTok, lalu teruskan komentar RFQ ke Sales CRM (RAMA)",
      "Susun laporan audit branding & strategi exposure mingguan PILARK Composites ke Executive Briefing",
    ],
  };

  const RESTRICTED_OWNER_EMAILS = new Set([
    "admin@pilarkomposit.com",
    "bsneverend@gmail.com",
  ]);
  const RESTRICTED_TABS = new Set(["social", "policies"]);

  let state = {
    initialized: false,
    backendReady: true,
    canManage: false,
    userEmail: "",
    canViewRestrictedTabs: false,
    activeTab: "floor",
    selectedAgent: "coo",
    approvalFilter: "pending",
    taskFilter: "all",
    policyModuleFilter: "all",
    socialWeekFilter: "all",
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
    socialConfig: null,
    socialPosts: [],
    socialComments: [],
    socialConnectors: null,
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

  async function loadSocialConnectorStatus() {
    const c = client();
    if (!c) return;
    try {
      const { data, error } = await c.functions.invoke("ai-office-agent", {
        body: { action: "social_status" },
      });
      if (!error && data?.connectors) {
        state.socialConnectors = data.connectors;
        if (state.activeTab === "social") renderMayaAutopilot();
      }
    } catch (err) {
      console.warn("Unable to check social connector status:", err);
    }
  }

  function applyRestrictedTabVisibility() {
    const allow = Boolean(state.canViewRestrictedTabs);
    document.querySelectorAll("[data-vo-tab]").forEach((btn) => {
      if (RESTRICTED_TABS.has(btn.dataset.voTab)) {
        btn.hidden = !allow;
        btn.style.display = allow ? "" : "none";
      }
    });
    document.querySelectorAll("[data-vo-panel]").forEach((panel) => {
      if (RESTRICTED_TABS.has(panel.dataset.voPanel) && !allow) {
        panel.hidden = true;
      }
    });
    if (!allow && RESTRICTED_TABS.has(state.activeTab)) {
      showTab("floor");
    }
  }

  async function loadOverview() {
    const c = client();
    if (!c) return;
    try {
      const { data: userRes } = await c.auth.getUser();
      const email = String(userRes?.user?.email || "").trim().toLowerCase();
      state.userEmail = email;
      state.canViewRestrictedTabs = RESTRICTED_OWNER_EMAILS.has(email);
    } catch {
      state.userEmail = "";
      state.canViewRestrictedTabs = false;
    }
    applyRestrictedTabVisibility();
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
      state.socialConfig = data?.social_config || state.socialConfig;
      state.socialPosts = Array.isArray(data?.social_posts) ? data.social_posts : [];
      state.socialComments = Array.isArray(data?.social_comments) ? data.social_comments : [];
      if ($("voSetupNotice")) $("voSetupNotice").hidden = true;
    } catch (err) {
      console.warn("Virtual Office backend not yet migrated or unavailable:", err?.message || err);
      state.backendReady = false;
      state.agents = FALLBACK_AGENTS;
      if ($("voSetupNotice")) $("voSetupNotice").hidden = false;
    }
    renderAll();
    applyRestrictedTabVisibility();
    if (state.canViewRestrictedTabs && !state.socialConnectors) loadSocialConnectorStatus();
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
          <div class="vo-desk-summary">${esc(stripMarkdown(a.last_activity_summary) || "Standby 24/7 — siap menerima perintah & patroli otomatis.")}</div>
          <div class="vo-desk-tools">${tools.map((t) => `<span class="vo-tool-pill">${esc(prettyTool(t))}</span>`).join("")}</div>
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

    // Latest briefing preview on Floor (premium executive card, zero raw asterisks)
    const latestHost = $("voFloorLatestBriefing");
    if (latestHost) {
      const b = state.briefings[0];
      if (!b) {
        latestHost.innerHTML = `<div class="accounting-empty">Belum ada Executive Briefing. Klik <b>⚡ Run Executive Briefing</b> di atas agar ARIA (COO AI) menyusun laporan lintas departemen sekarang.</div>`;
      } else {
        latestHost.innerHTML = renderBriefingHtml(b, true);
        wireBriefingInteractiveButtons(latestHost);
      }
    }

    // Live activity feed preview on Floor
    const feedHost = $("voFloorLiveFeed");
    if (feedHost) renderActivityFeedInto(feedHost, state.logs.slice(0, 12));
  }

  function renderBriefingHtml(b, compact = false) {
    const actions = Array.isArray(b.action_items) ? b.action_items : [];
    const kpiHtml = renderKpiSnapshotStrip(b.kpi_snapshot);
    const bodyHtml = renderRichReport(b.summary_markdown || "");
    return `
      <div class="vo-exec-briefing">
        <div class="vo-exec-head">
          <div>
            <span class="vo-tool-pill">${esc(String(b.briefing_type || "on_demand").toUpperCase())} · ${esc(b.period_label || fmtTime(b.created_at))}</span>
            <h3 class="vo-exec-headline">${esc(stripMarkdown(b.headline))}</h3>
          </div>
          <small class="vo-exec-time">${esc(fmtTime(b.created_at))}</small>
        </div>
        ${kpiHtml}
        <div class="vo-md-doc ${compact ? "is-compact" : ""}">${bodyHtml}</div>
        ${compact ? `<button type="button" class="vo-mini-btn vo-expand-briefing-btn" data-open-briefing="${esc(b.id)}">📄 Baca Laporan Lengkap ↗</button>` : ""}
        ${
          actions.length
            ? `<div class="vo-action-checklist">
                <div class="vo-action-check-head"><b>Prioritas Tindak Lanjut Direktur</b><span>${actions.length} Aksi</span></div>
                <div class="vo-action-rows">
                  ${actions
                    .map(
                      (item, idx) => `
                    <div class="vo-action-row">
                      <span class="vo-priority-pill p${Math.min(idx + 1, 4)}">P${idx + 1}</span>
                      <span class="vo-action-text">${formatInline(stripMarkdown(item))}</span>
                      <button type="button" class="vo-delegate-btn" data-delegate-action="${esc(stripMarkdown(item))}">Delegasikan →</button>
                    </div>`
                    )
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </div>`;
  }

  function wireBriefingInteractiveButtons(root) {
    if (!root) return;
    root.querySelectorAll("[data-open-briefing]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = state.briefings.find((x) => String(x.id) === btn.dataset.openBriefing);
        if (!b) return;
        openReportModal({
          agentKey: "coo",
          agentName: "ARIA (COO)",
          eyebrow: `EXECUTIVE BRIEFING · ${String(b.briefing_type || "").toUpperCase()}`,
          title: stripMarkdown(b.headline),
          subtitle: `${b.period_label || ""} · ${fmtTime(b.created_at)}`,
          rawText: b.summary_markdown || "",
          html: `${renderKpiSnapshotStrip(b.kpi_snapshot)}<div class="vo-md-doc">${renderRichReport(b.summary_markdown || "")}</div>`,
        });
      });
    });
    root.querySelectorAll("[data-delegate-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const text = btn.dataset.delegateAction || "";
        state.selectedAgent = "coo";
        showTab("command");
        renderCommandRail();
        loadThreadMessages();
        const input = $("voCommandInput");
        if (input) {
          input.value = "Eksekusi dan delegasikan tindak lanjut berikut ke departemen terkait: " + text;
          input.focus();
        }
      });
    });
  }

  let reportModalContext = { agentKey: "coo", agentName: "ARIA", title: "", excerpt: "" };

  function openReportModal({ agentKey, agentName, eyebrow, title, subtitle, html, rawText }) {
    const modal = $("voReportModal");
    if (!modal) return;
    const resolvedKey = agentKey || "coo";
    const ag = state.agents.find((a) => a.agent_key === resolvedKey);
    const shortName = agentName || (ag?.display_name ? ag.display_name.split("—")[0].trim() : resolvedKey.toUpperCase());
    reportModalContext = {
      agentKey: resolvedKey,
      agentName: shortName,
      title: title || "Laporan Hasil Kerja AI",
      excerpt: stripMarkdown(rawText || "").slice(0, 420),
    };
    if ($("voReportModalEyebrow")) $("voReportModalEyebrow").textContent = eyebrow || "EXECUTIVE REPORT";
    if ($("voReportModalTitle")) $("voReportModalTitle").textContent = title || "Laporan Hasil Kerja AI";
    if ($("voReportModalSubtitle")) $("voReportModalSubtitle").textContent = subtitle || "";
    if ($("voReportModalBody")) $("voReportModalBody").innerHTML = html || "";
    if ($("voReportReplyTarget")) $("voReportReplyTarget").textContent = `💬 Balas / Tanggapi ${shortName} langsung`;
    if ($("voReportReplyInput")) {
      $("voReportReplyInput").value = "";
      $("voReportReplyInput").placeholder = `Balas laporan ${shortName} atau beri instruksi lanjutan…`;
    }
    modal.hidden = false;
  }

  function closeReportModal() {
    const modal = $("voReportModal");
    if (modal) modal.hidden = true;
  }

  async function dispatchReportReply(replyText) {
    const cleanReply = String(replyText || "").trim();
    if (!cleanReply) return;
    const { agentKey, title, excerpt } = reportModalContext;
    closeReportModal();
    state.selectedAgent = agentKey || "coo";
    showTab("command");
    renderCommandRail();
    await loadThreadMessages();
    const input = $("voCommandInput");
    if (input) {
      const ctxLine = excerpt ? `\n\n[Konteks laporan "${title}": ${excerpt}]` : `\n\n[Menanggapi laporan: "${title}"]`;
      input.value = `${cleanReply}${ctxLine}`;
      $("voCommandForm")?.requestSubmit();
    }
  }

  function renderTasksBoard() {
    const host = $("voTasksBoard");
    if (!host) return;
    const tasks = state.tasks.filter((t) => state.taskFilter === "all" || t.status === state.taskFilter);
    if (!tasks.length) {
      host.innerHTML = `<div class="accounting-empty">Belum ada tugas pada filter ini. Kirim perintah di Command Center atau jalankan patroli 24/7.</div>`;
      return;
    }

    const statusMeta = {
      completed:         { label: "Selesai",        cls: "done",     icon: "✓" },
      running:           { label: "Sedang Bekerja", cls: "running",  icon: "●" },
      queued:            { label: "Antrean",        cls: "queued",   icon: "◷" },
      awaiting_approval: { label: "Butuh Approval", cls: "approval", icon: "🛡" },
      failed:            { label: "Gagal",          cls: "failed",   icon: "✕" },
      cancelled:         { label: "Dibatalkan",     cls: "queued",   icon: "–" },
    };
    const triggerLabels = {
      heartbeat: "Patroli 24/7",
      command: "Perintah Direktur",
      chat_event: "Live Chat Reaktif",
      whatsapp_event: "WhatsApp",
      delegation: "Delegasi COO",
      telegram: "Telegram",
    };

    const rowsHtml = tasks
      .slice(0, 20)
      .map((t) => {
        const ag = state.agents.find((a) => a.agent_key === t.agent_key);
        const st = statusMeta[t.status] || statusMeta.queued;
        const cleanOutcome = stripMarkdown(t.result_summary || t.error_message || "Sedang memproses data CMS…");
        const toolCount = Array.isArray(t.tool_calls) ? t.tool_calls.length : 0;
        return `
        <article class="vo-wb-row" data-task-open="${esc(t.id)}">
          <div class="vo-wb-col-agent">
            <div class="vo-task-agent">
              <span class="vo-task-dot" style="background:${esc(ag?.accent_color || "#08a6e8")}">${esc(ag?.avatar_code || String(t.agent_key || "AI").toUpperCase())}</span>
              <div class="vo-task-agent-info">
                <b>${esc((ag?.display_name || t.agent_key || "AI").split("—")[0].trim())}</b>
                <small>${esc(ag?.department || t.agent_key)}</small>
              </div>
            </div>
            <span class="vo-task-status vo-wb-mobile-status ${st.cls}"><i>${st.icon}</i> ${st.label}</span>
          </div>

          <div class="vo-wb-col-task">
            <b class="vo-task-title">${esc(stripMarkdown(t.title))}</b>
            <div class="vo-task-tags">
              <span class="vo-tool-pill">${esc(triggerLabels[t.trigger_source] || t.trigger_source || "Task")}</span>
              ${toolCount ? `<span class="vo-tool-pill">${toolCount} CMS Tools</span>` : ""}
            </div>
          </div>

          <div class="vo-wb-col-outcome">
            <p class="vo-task-outcome">${esc(cleanOutcome.slice(0, 170))}${cleanOutcome.length > 170 ? "…" : ""}</p>
          </div>

          <div class="vo-wb-col-status">
            <span class="vo-task-status ${st.cls}"><i>${st.icon}</i> ${st.label}</span>
          </div>

          <div class="vo-wb-col-action">
            <small class="vo-wb-time">${esc(fmtTime(t.completed_at || t.created_at))}</small>
            <button type="button" class="vo-mini-btn vo-wb-report-btn" data-open-task-report="${esc(t.id)}">Laporan ↗</button>
          </div>
        </article>`;
      })
      .join("");

    host.innerHTML = `
      <div class="vo-wb-board">
        <div class="vo-wb-head" aria-hidden="true">
          <span>Karyawan AI</span>
          <span>Tugas &amp; Sumber</span>
          <span>Ringkasan Hasil Kerja</span>
          <span>Status</span>
          <span style="text-align:right">Waktu &amp; Detail</span>
        </div>
        <div class="vo-wb-body">${rowsHtml}</div>
      </div>`;

    host.querySelectorAll("[data-open-task-report]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = state.tasks.find((x) => String(x.id) === btn.dataset.openTaskReport);
        if (!t) return;
        const ag = state.agents.find((a) => a.agent_key === t.agent_key);
        const tools = Array.isArray(t.tool_calls) ? t.tool_calls : [];
        const toolsHtml = tools.length
          ? `<div class="vo-trace-bar" style="margin-bottom:14px">${tools
              .map((tc) => {
                const cls = tc.status === "queued_for_approval" ? "approval" : tc.status === "error" || tc.status === "blocked" ? "error" : "";
                const icon = tc.status === "queued_for_approval" ? "🛡" : tc.status === "error" ? "✕" : "✓";
                return `<span class="vo-trace-pill ${cls}">${icon} ${esc(prettyTool(tc.tool))}</span>`;
              })
              .join("")}</div>`
          : "";
        openReportModal({
          agentKey: t.agent_key || "coo",
          agentName: (ag?.display_name || t.agent_key || "AI").split("—")[0].trim(),
          eyebrow: `${(ag?.display_name || t.agent_key || "AI").toUpperCase()} · ${String(t.status || "").toUpperCase()}`,
          title: stripMarkdown(t.title),
          subtitle: `${triggerLabels[t.trigger_source] || t.trigger_source} · ${fmtTime(t.completed_at || t.created_at)}`,
          rawText: t.result_summary || t.error_message || "",
          html: `${toolsHtml}<div class="vo-md-doc">${renderRichReport(t.result_summary || t.error_message || "Belum ada hasil laporan.")}</div>`,
        });
      });
    });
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
          <div class="${m.sender_role === "agent" ? "vo-md-doc vo-md-chat" : ""}">${m.sender_role === "agent" ? renderRichReport(m.content) : esc(m.content)}</div>
          ${traceHtml}
        </article>`;
      })
      .join("");
    box.scrollTop = box.scrollHeight;
  }

  function renderApprovalPreview(a) {
    const args = a.tool_args && typeof a.tool_args === "object" ? a.tool_args : {};
    const prev = a.preview_payload && typeof a.preview_payload === "object" ? a.preview_payload : {};
    const merged = { ...prev, ...args };
    const tool = String(a.tool_name || "");
    const rawJson = JSON.stringify(prev && Object.keys(prev).length ? prev : args, null, 2);
    const rawToggle = `<details class="vo-ap-raw"><summary>Lihat parameter teknis (JSON)</summary><pre class="vo-preview-box">${esc(rawJson)}</pre></details>`;

    // 1. Zoho / Commercial Email Visual Preview
    if (tool === "crm_send_sales_email" || (merged.to && merged.subject)) {
      const to = String(merged.to || prev.to || "—");
      const cc = String(merged.cc || prev.cc || "").trim();
      const subject = String(merged.subject || prev.subject || "(Tanpa Subjek)");
      const bodyText = String(args.body || args.html_body || prev.body_preview || prev.body || "")
        .replace(/<[^>]+>/g, "")
        .replace(/\\n/g, "\n")
        .trim();
      return `
        <div class="vo-ap-email">
          <div class="vo-ap-email-bar">
            <span class="vo-ap-channel-tag mail">✉ Preview Email · Zoho Mail</span>
            <span class="vo-ap-ready-tag">Siap Dikirim Setelah Approve</span>
          </div>
          <div class="vo-ap-email-meta">
            <div><span>Dari</span><b>PT Panca Integra Laguna Reksa (PILARK Composites)</b></div>
            <div><span>Kepada</span><b>${esc(to)}</b></div>
            ${cc ? `<div><span>CC</span><b>${esc(cc)}</b></div>` : ""}
            <div><span>Subjek</span><b class="vo-ap-email-subj">${esc(subject)}</b></div>
          </div>
          <div class="vo-ap-email-body">${esc(bodyText || "(Isi email kosong)")}</div>
        </div>
        ${rawToggle}`;
    }

    // 2. WhatsApp Business Visual Chat Preview
    if (tool === "whatsapp_send_reply" || (merged.message && (merged.wa_id || merged.phone || merged.recipient || prev.channel === "WhatsApp Business"))) {
      const target = String(merged.customer_name || merged.recipient || merged.wa_id || merged.phone || merged.conversation_id || "Pelanggan WhatsApp");
      const msgText = String(args.message || prev.message || prev.body || "").replace(/\\n/g, "\n").trim();
      return `
        <div class="vo-ap-wa">
          <div class="vo-ap-wa-bar">
            <span class="vo-ap-channel-tag wa">💬 Preview WhatsApp Business</span>
            <b>Kepada: ${esc(target)}</b>
          </div>
          <div class="vo-ap-wa-canvas">
            <div class="vo-ap-wa-bubble">
              <div>${esc(msgText || "(Pesan kosong)")}</div>
              <small>PILARK Official · Menunggu persetujuan ✓✓</small>
            </div>
          </div>
        </div>
        ${rawToggle}`;
    }

    // 3. Official Company Letter Preview
    if (tool.includes("letter") || (merged.recipient_company && merged.body_text)) {
      const recipient = String(merged.recipient_company || merged.recipient_name || "—");
      const subject = String(merged.subject || "Surat Resmi Perusahaan");
      const bodyText = String(merged.body_text || merged.content || prev.summary || "").replace(/\\n/g, "\n").trim();
      return `
        <div class="vo-ap-email">
          <div class="vo-ap-email-bar">
            <span class="vo-ap-channel-tag doc">📄 Preview Surat Resmi Perusahaan</span>
            <span class="vo-ap-ready-tag">${esc(String(merged.category || "Korporasi").toUpperCase())}</span>
          </div>
          <div class="vo-ap-email-meta">
            <div><span>Penerima</span><b>${esc(recipient)}</b></div>
            <div><span>Perihal</span><b class="vo-ap-email-subj">${esc(subject)}</b></div>
            ${merged.letter_date ? `<div><span>Tanggal</span><b>${esc(String(merged.letter_date))}</b></div>` : ""}
          </div>
          ${bodyText ? `<div class="vo-ap-email-body">${esc(bodyText)}</div>` : ""}
        </div>
        ${rawToggle}`;
    }

    // 4. Structured Executive Spec Sheet for ERP / Purchase / Sales / Inventory / Website Publish
    const labelMap = {
      channel: "Kanal",
      partner_name: "Mitra / Vendor",
      vendor_name: "Vendor",
      customer_name: "Pelanggan",
      project_name: "Proyek",
      order_no: "No. Dokumen",
      quotation_no: "No. Quotation",
      total_amount: "Total Nilai",
      amount: "Nominal",
      estimated_amount_idr: "Estimasi Nilai",
      status: "Status Target",
      section: "Bagian Website",
      product_name: "Produk",
      product_code: "Kode Produk",
      quantity: "Kuantitas",
      adjustment_qty: "Penyesuaian Stok",
      reason: "Alasan",
      notes: "Catatan",
      summary: "Ringkasan",
      title: "Judul",
      description: "Deskripsi",
      reference: "Referensi",
      payment_terms: "Termin Pembayaran",
    };
    const skipKeys = new Set(["opportunity_id", "conversation_id", "partner_id", "product_id", "location_id", "id"]);
    const entries = Object.entries(merged).filter(([k, v]) => v != null && v !== "" && !skipKeys.has(k) && typeof v !== "object");
    const linesArr = Array.isArray(merged.lines) ? merged.lines : Array.isArray(merged.items) ? merged.items : [];

    const rowsHtml = entries
      .map(([k, v]) => {
        const label = labelMap[k] || k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        const isMoney = /amount|price|total|cost|idr|value/i.test(k) && !isNaN(Number(v));
        const valText = isMoney ? money(v) : String(v).replace(/\\n/g, "\n");
        return `<div class="vo-kv-row"><span class="vo-kv-label">${esc(label)}</span><span class="vo-kv-val">${esc(valText)}</span></div>`;
      })
      .join("");

    const linesHtml = linesArr.length
      ? `<div class="vo-md-table-wrap" style="margin-top:8px"><table class="vo-md-table"><thead><tr><th>Item</th><th>Qty</th><th>Harga Satuan</th></tr></thead><tbody>${linesArr
          .slice(0, 12)
          .map(
            (ln) =>
              `<tr><td>${esc(ln.description || ln.product_name || ln.name || "Item")}</td><td>${esc(ln.quantity ?? ln.qty ?? 1)}</td><td>${esc(money(ln.unit_price ?? ln.price ?? 0))}</td></tr>`
          )
          .join("")}</tbody></table></div>`
      : "";

    return `
      <div class="vo-ap-sheet">
        <div class="vo-ap-email-bar">
          <span class="vo-ap-channel-tag doc">📋 Preview Aksi · ${esc(prettyTool(tool))}</span>
          <span class="vo-ap-ready-tag">Perlu Persetujuan Direktur</span>
        </div>
        <div class="vo-kv-list" style="border:0;border-radius:0;background:transparent">${rowsHtml || `<div class="vo-kv-row"><span class="vo-kv-val">Siap dieksekusi sesuai parameter di bawah.</span></div>`}</div>
        ${linesHtml}
      </div>
      ${rawToggle}`;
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
        const ag = state.agents.find((x) => x.agent_key === a.agent_key);
        const agentShort = ag ? ag.display_name.split("—")[0].trim() : String(a.agent_key || "AI").toUpperCase();
        return `
        <article class="vo-approval-card ${esc(a.status)}">
          <div class="vo-approval-top">
            <div>
              <span class="vo-risk-badge ${esc(a.risk_level || "medium")}">${esc(a.risk_level || "medium")} risk</span>
              <span class="vo-tool-pill" style="margin-left:6px">${esc(agentShort)} · ${esc(String(a.agent_key || "").toUpperCase())}</span>
              <span class="vo-tool-pill" style="margin-left:4px">${esc(prettyTool(a.tool_name))}</span>
              <h3 style="margin-top:8px">${esc(a.action_title)}</h3>
              <p style="margin:4px 0 0;font-size:.82rem;color:var(--muted)">${esc(a.action_summary)}</p>
            </div>
            <div style="text-align:right">
              ${Number(a.estimated_amount_idr || 0) > 0 ? `<b style="display:block;font-size:1.05rem">${esc(money(a.estimated_amount_idr))}</b>` : ""}
              <small style="color:var(--muted);font-weight:700">${esc(String(a.status || "").toUpperCase())} · ${esc(fmtTime(a.created_at))}</small>
            </div>
          </div>
          ${renderApprovalPreview(a)}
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
            ${s.last_summary ? `<div style="font-size:.77rem;color:#3d5662;background:#f7fbfd;padding:9px 11px;border-radius:10px">${esc(stripMarkdown(s.last_summary))}</div>` : ""}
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
          .map((b) => `<article class="vo-briefing-card">${renderBriefingHtml(b, false)}</article>`)
          .join("") || `<div class="panel"><div class="accounting-empty">Belum ada arsip Executive Briefing.</div></div>`;
      wireBriefingInteractiveButtons(bHost);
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
    if ($("vo3dInspSummary")) $("vo3dInspSummary").textContent = stripMarkdown(a.last_activity_summary) || "Standby 24/7 — siap menerima instruksi operasional.";
    drawer.hidden = false;
  }

  function renderAll() {
    renderKpis();
    renderFloor();
    renderTasksBoard();
    renderCommandRail();
    renderApprovals();
    renderSchedulesAndPolicies();
    renderBriefingsAndLogs();
    ensure3D();
    if (state.activeTab === "social") renderMayaAutopilot();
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

  // ============================================================================
  // PILARK Social Media Studio (YouTube @PilarKomposit · IG @pilarkomposit · TikTok @pilark.composites)
  // ============================================================================
  const SOCIAL_PROGRESS_KEY = "pilark_social_progress_v1";
  const SOCIAL_CHANNELS = [
    {
      key: "yt",
      platform: "YouTube",
      handle: "@PilarKomposit",
      url: "https://www.youtube.com/@PilarKomposit",
      status: "Aktif · 9 Shorts · 3.1K+ views",
      bioLabel: "Pinned Comment Wajib (Semua Video)",
      bioText: "Butuh spesifikasi teknis, tabel beban, atau konsultasi proyek GFRP/FRP untuk proyek Anda? Cek katalog lengkap 2026 & kontak tim engineering kami di 👉 https://pilarkomposit.com/links.html atau email support@pilarkomposit.com.",
    },
    {
      key: "ig",
      platform: "Instagram",
      handle: "@pilarkomposit",
      url: "https://www.instagram.com/pilarkomposit/",
      status: "Business Account · Link-in-Bio Siap",
      bioLabel: "Bio Instagram Siap Tempel (≤ 150 karakter)",
      bioText: "PT Panca Integra Laguna Reksa 🇮🇩\nMaterial Komposit GFRP/FRP · TKDN · ISO 9001\nPipa GRP · Grating · Rebar · IPAL O-MAX\n📩 support@pilarkomposit.com 👇",
    },
    {
      key: "tt",
      platform: "TikTok",
      handle: "@pilark.composites",
      url: "https://www.tiktok.com/@pilark.composites",
      status: "Business Account · 4 Playlist Siap",
      bioLabel: "Bio TikTok Siap Tempel (≤ 80 karakter)",
      bioText: "Solusi Komposit GFRP/FRP 🇮🇩 | TKDN & ISO\n📩 support@pilarkomposit.com · Katalog 👇",
    },
  ];

  const SOCIAL_QUEUE = [
    {
      id: "ep01",
      week: 1,
      slot: "Minggu 1 · Sel 11:30 WIB",
      title: "Cara Pasang Pipa Tanpa Bongkar Jalan (GRP Jacking Pipe)",
      meta: "0:48 · 1.5K YT views · Video Pembuka #1",
      ytUrl: "https://www.youtube.com/shorts/5lNEcm9r69E",
      cover: "assets/social/covers/cover-01-grp-trenchless.png",
      igCaption: "Pernah lihat proyek pipa bawah tanah yang bikin jalanan macet total karena galian terbuka? Sekarang ada solusi Trenchless Technology dengan GRP Jacking Pipe! 🚧✨\n\nPipa didorong langsung dari bawah tanah (pipe jacking / microtunneling) tanpa membongkar permukaan jalan:\n✅ Minim gangguan lalu lintas & area padat kota\n✅ Material GRP tahan korosi hingga puluhan tahun\n✅ Ringan & presisi untuk proyek drainase, air limbah, hingga road crossing\n\nSimpan video ini untuk referensi proyek infrastruktur Anda. Butuh spesifikasi teknis atau konsultasi? Ketik \"GRP\" di komentar atau klik link di bio (pilarkomposit.com/links.html)! 👇\n\n#GRPJackingPipe #PipeJacking #Microtunneling #TrenchlessTechnology #TeknikSipil #InfrastrukturIndonesia #KontraktorSipil #PILARK #PILARKComposites",
      ttCaption: "Pasang pipa raksasa bawah tanah TANPA bongkar jalan? Ini cara kerja GRP Jacking Pipe dengan metode trenchless! 🔥 Jalanan mana di kotamu yang paling butuh teknologi ini? 👇 #pipejacking #tekniksipil #infrastruktur #pipagrp #pilark",
    },
    {
      id: "ep02",
      week: 1,
      slot: "Minggu 1 · Kam 11:30 WIB",
      title: "Kenapa Lantai Pabrik Banyak Lubangnya? (HI-GRID FRP Grating)",
      meta: "1:27 · 1.2K YT views · Hook Tinggi",
      ytUrl: "https://www.youtube.com/shorts/oeXYQR9wVWs",
      cover: "assets/social/covers/cover-02-frp-grating.png",
      igCaption: "Ternyata lubang-lubang di lantai walkway pabrik bukan cuma soal desain—tapi soal keselamatan kerja & daya tahan! 🏭⚙️\n\nMenggunakan HI-GRID FRP Grating dari PILARK Composites, lantai industri tetap:\n🔹 Anti-slip (air & cairan langsung turun, tidak menggenang)\n🔹 Tahan korosi kimia, garam, & area lembap\n🔹 Non-konduktif (aman di area kelistrikan) & minim perawatan\n\nCocok untuk pabrik kimia, power plant, water treatment, hingga area maritim. Cek tabel beban & katalog lengkap 2026 lewat link di bio!\n\n#FRPGrating #HIGRID #LantaiIndustri #KeselamatanKerja #K3Industri #MaterialKomposit #GFRP #EngineeringIndonesia #PILARK",
      ttCaption: "Baru tau kan kenapa lantai pabrik banyak lubangnya? 🤔 Beda sama grating besi yang gampang karatan, ini pakai HI-GRID FRP Grating dari PILARK! Ada yang kerja di pabrik pakai lantai ini? #frpgrating #pabrik #teknikindustri #engineering #pilark",
    },
    {
      id: "ep03",
      week: 1,
      slot: "Minggu 1 · Sab 11:30 WIB",
      title: "Sering Dicuri, Kenapa Tidak Pilih Tutup Manhole Komposit?",
      meta: "1:12 · Topik Relatable Anti-Curi",
      ytUrl: "https://www.youtube.com/shorts/ehaDaIWObu4",
      cover: "assets/social/covers/cover-03-manhole-anti-curi.png",
      igCaption: "Tutup manhole besi cor di jalanan sering jadi incaran pencuri besi tua—berbahaya bagi pengendara dan bikin biaya penggantian membengkak. 🚨\n\nSaatnya beralih ke Tutup Manhole Komposit (BMC / FRP) dari PILARK:\n✅ Anti-Theft — material non-logam, tidak bernilai jual sebagai besi rongsok\n✅ Kuat menahan beban lalu lintas (hingga kelas heavy duty)\n✅ Anti karat, tidak berisik saat dilindas kendaraan, & desain custom\n\nBagikan ke rekan pengelola kawasan, developer, atau dinas terkait! Info katalog & pemesanan ada di link bio. 👇\n\n#ManholeCover #TutupManhole #AntiCuri #InfrastrukturKota #DeveloperProperti #MaterialKomposit #HIGRID #PILARK",
      ttCaption: "Tutup got besi sering hilang dicuri? 💀 Kenalan sama Tutup Manhole Komposit PILARK—kuat dilindas truk, tapi gak laku dijual ke tukang loak! Setuju gak semua jalan pakai ini? 👇 #manholecover #infrastruktur #tekniksipil #komposit #pilark",
    },
    {
      id: "ep04",
      week: 2,
      slot: "Minggu 2 · Sel 11:30 WIB",
      title: "Ke Mana Perginya Air Limbah Gedung Bertingkat? (IPAL O-MAX)",
      meta: "1:29 · Edukasi 4 Kompartemen R1–R4",
      ytUrl: "https://www.youtube.com/shorts/5Gk_3wjECJA",
      cover: "assets/social/covers/cover-04-ipal-komunal.png",
      igCaption: "Pernah terpikir ke mana perginya air limbah dari ratusan toilet & wastafel di hotel, rumah sakit, atau gedung perkantoran? 🏢💧\n\nLewat animasi 3D ini, lihat bagaimana O-MAX FRP IPAL Komunal dari PILARK Composites mengolah limbah domestik lewat 4 kompartemen terintegrasi:\n🔹 R1 — Pengendapan Awal\n🔹 R2 — Anaerobic Biofilter\n🔹 R3 — Aerobic Biofilter (dengan sistem aerasi)\n🔹 R4 — Pengendapan Akhir & Proses Anoksik\n\nButuh desain kapasitas IPAL untuk proyek Anda? Hubungi tim engineering kami via link di bio atau support@pilarkomposit.com!\n\n#IPALKomunal #PengolahanAirLimbah #OMAX #BioSepticTank #TeknikLingkungan #MEP #ArsitekturIndonesia #GFRP #PILARK",
      ttCaption: "Ternyata begini perjalanan air limbah dari gedung bertingkat sebelum aman dibuang! 🏢💧 4 tahap di dalam O-MAX FRP IPAL Komunal PILARK. Anak Teknik Lingkungan & MEP wajib save! #ipalkomunal #tekniklingkungan #pengolahanlimbah #fiberglass #pilark",
    },
    {
      id: "ep05",
      week: 2,
      slot: "Minggu 2 · Kam 11:30 WIB",
      title: "Besi Ulir vs GFRP Rebar: 76% Lebih Ringan & Anti Karat",
      meta: "1:29 · Konten Perbandingan Saveable",
      ytUrl: "https://www.youtube.com/shorts/UcVX811f6ck",
      cover: "assets/social/covers/cover-05-gfrp-rebar.png",
      igCaption: "Diameter sama, tapi 76% lebih ringan dan tidak akan pernah berkarat? ⚡🏗️\n\nInilah perbedaan Besi Ulir konvensional vs GFRP Rebar untuk tulangan beton modern:\n✅ Tahan korosi (ideal untuk jembatan pesisir, pelabuhan, drainase, & struktur kimia)\n✅ Jauh lebih ringan → mobilisasi & pemasangan lebih cepat\n✅ Non-konduktif & non-magnetik (cocok untuk area MRI rumah sakit & gardu listrik)\n\nSave postingan ini untuk perbandingan material proyek Anda. Spesifikasi mekanikal lengkap ada di Katalog 2026 (link di bio)!\n\n#GFRPRebar #BesiBeton #TeknikSipil #KonstruksiModern #StrukturBeton #OLINE #MaterialKomposit #PILARK",
      ttCaption: "Diameter sama, tapi GFRP Rebar 76% lebih ringan dari besi ulir dan ANTI KARAT! 🤯 Menurut anak sipil, struktur apa yang paling cocok pakai GFRP Rebar? Komen di bawah! #gfrprebar #tekniksipil #konstruksi #besibeton #pilark",
    },
    {
      id: "ep06",
      week: 2,
      slot: "Minggu 2 · Sab 11:30 WIB",
      title: "Pipa Fiberglass Tahan Dorongan 306 Ton Gaya? (GRP Jacking Pipe)",
      meta: "1:25 · 201 YT views · Uji Kekuatan",
      ytUrl: "https://www.youtube.com/shorts/YcNkUR9Xo6Q",
      cover: "assets/social/covers/cover-06-grp-306-ton.png",
      igCaption: "Banyak yang mengira fiberglass itu rapuh. Faktanya, GRP Jacking Pipe dirancang khusus untuk menahan gaya dorong hidrolik hingga ratusan ton saat instalasi bawah tanah! 💪🔧\n\nKekuatan struktur dinding kompositnya memadukan serat kaca berkekuatan tarik tinggi dengan matriks resin khusus—tahan tekanan tanah, beban lalu lintas, sekaligus korosi gas H₂S di saluran air limbah.\n\nKonsultasikan kebutuhan diameter & kelas kekakuan (SN) proyek Anda bersama tim PILARK melalui link di bio.\n\n#GRPJackingPipe #PipaFiberglass #PipeJacking #TeknikSipilIndonesia #ProyekInfrastruktur #MaterialKomposit #PILARK",
      ttCaption: "Siapa bilang pipa fiberglass itu ringkih? 😳 Ini buktinya GRP Jacking Pipe sanggup nahan dorongan 306 TON gaya saat dipasang bawah tanah! #pipagrp #fiberglass #tekniksipil #engineering #pilark",
    },
    {
      id: "ep07",
      week: 3,
      slot: "Minggu 3 · Sel 11:30 WIB",
      title: "GRP vs RCP Jacking Pipe: 82% Lebih Ringan dari Beton",
      meta: "1:18 · Perbandingan Berat & Logistik",
      ytUrl: "https://www.youtube.com/shorts/DLwalJjFmiY",
      cover: "assets/social/covers/cover-07-grp-vs-rcp.png",
      igCaption: "Di lapangan, berat pipa menentukan ukuran crane, kecepatan instalasi, hingga biaya logistik proyek. 🚛🏗️\n\nDibandingkan pipa beton bertulang (RCP), GRP Jacking Pipe bisa hingga 82% lebih ringan dengan permukaan dalam super halus (aliran lebih lancar) dan tahan korosi limbah domestik maupun industri.\n\nBaca perbandingan lengkap GRP vs HDPE vs Beton di pilarkomposit.com/blog (link di bio).\n\n#GRPvsRCP #JackingPipe #PipaBeton #PipaGRP #KontraktorIndonesia #TeknikSipil #PILARK",
      ttCaption: "Pipa GRP vs Pipa Beton (RCP) — beratnya beda sampai 82%! 🤯 Kebayang kan bedanya biaya crane dan kecepatan pasang di proyek? #grpvsbeton #pipagrp #konstruksi #tekniksipil #pilark",
    },
    {
      id: "ep08",
      week: 3,
      slot: "Minggu 3 · Kam 11:30 WIB",
      title: "Bagaimana Serat Kaca Bisa Jadi Pipa? (Proses Filament Winding)",
      meta: "1:18 · How It's Made Manufaktur",
      ytUrl: "https://www.youtube.com/shorts/evN-si3vRY4",
      cover: "assets/social/covers/cover-08-filament-winding.png",
      igCaption: "Dari gulungan serat kaca tipis menjadi pipa infrastruktur bertekanan tinggi—inilah teknologi manufaktur Filament Winding! 🧵⚙️\n\nSerat kaca (glass fiber roving) direndam resin lalu dililit secara presisi pada mandrel berputar sesuai sudut dan ketebalan struktur yang dihitung secara engineering. Hasilnya: pipa komposit yang ringan, kuat, dan tahan korosi.\n\nPenasaran dengan proses manufaktur komposit lainnya? Tulis topik yang ingin kami bahas di komentar! 👇\n\n#FilamentWinding #ManufakturKomposit #Fiberglass #TeknikMesin #TeknikMaterial #HowItsMade #PILARK",
      ttCaption: "Begini caranya serat kaca tipis berubah jadi pipa infrastruktur super kuat lewat proses Filament Winding! ⚙️🔥 Next mau dibahas proses bikin produk komposit apa lagi? #filamentwinding #manufaktur #teknikmaterial #engineering #pilark",
    },
    {
      id: "ep09",
      week: 3,
      slot: "Minggu 3 · Sab 11:30 WIB",
      title: "Kok Sambungan Pipa Bisa Kedap Air? (GRP Jacking Pipe)",
      meta: "1:15 · Detail Kopling & Seal EPDM",
      ytUrl: "https://www.youtube.com/shorts/zlTwp6U8fSQ",
      cover: "assets/social/covers/cover-09-sambungan-kedap-air.png",
      igCaption: "Di saluran air limbah dan drainase bawah tanah, titik paling kritis bukan cuma badan pipanya—tapi sambungannya! 💧🔒\n\nSambungan GRP Jacking Pipe menggunakan kopling presisi dan seal elastomer EPDM yang dirancang tetap kedap air meski menahan tekanan tanah dan pergeseran minor di bawah permukaan.\n\nTonton seluruh seri edukasi 3D kami di YouTube @PilarKomposit & klik link di bio untuk katalog teknis 2026!\n\n#SambunganPipa #GRPJackingPipe #AntiBocor #Drainase #AirLimbah #TeknikSipil #PILARKComposites",
      ttCaption: "Kok sambungan pipa bawah tanah gak bocor padahal ditekan tanah berton-ton? 🔒💧 Ini rahasia desain kopling & seal kedap air pada GRP Jacking Pipe! #pipagrp #tekniksipil #infrastruktur #engineering #pilark",
    },
  ];

  const SOCIAL_ASSETS = [
    { label: "Avatar Light", sub: "1080×1080 · IG & TikTok", path: "assets/social/pilark-avatar-light-1080.png" },
    { label: "Avatar Dark", sub: "1080×1080 · Alternatif", path: "assets/social/pilark-avatar-dark-1080.png" },
    { label: "Highlight: About", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-about.png" },
    { label: "Highlight: Produk", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-produk.png" },
    { label: "Highlight: Sertifikasi", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-sertifikasi.png" },
    { label: "Highlight: Edukasi 3D", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-edukasi3d.png" },
    { label: "Highlight: Proyek", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-proyek.png" },
    { label: "Highlight: Katalog", sub: "1080×1080 · IG Story", path: "assets/social/highlights/highlight-katalog.png" },
    { label: "Pin Carousel #1", sub: "1080×1350 · About PILARK", path: "assets/social/carousels/pin-01-about-pilark-cover.png" },
    { label: "Pin Carousel #3", sub: "1080×1350 · 8 Keunggulan GFRP", path: "assets/social/carousels/pin-03-why-gfrp-8-benefits.png" },
  ];

  function loadSocialProgress() {
    try {
      return JSON.parse(localStorage.getItem(SOCIAL_PROGRESS_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function saveSocialProgress(map) {
    try {
      localStorage.setItem(SOCIAL_PROGRESS_KEY, JSON.stringify(map));
    } catch {}
  }

  async function copySocialText(text, label) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setStatus(`${label} berhasil disalin ke clipboard!`, "success");
    } catch {
      setStatus(`Gagal menyalin ${label}.`, "error");
    }
  }

  const SOCIAL_VIDEOS = [
    {
      id: "vid01",
      title: "Kenapa Turap Baja Cepat Keropos? O-LINE FRP Sheet Pile (3D HDR Sinematik)",
      meta: "MP4 1080×1920 · 62 dtk · 30fps 3D HDR GLSL Ocean + Mid-roll Like/Subscribe · VO + SFX (-15 LUFS)",
      file: "assets/social/videos/video-01-frp-sheet-pile.mp4",
      poster: "assets/social/covers/3d-01-frp-sheet-pile.jpg?v=20261219-reelcover",
      igCaption: "Pernah lihat dinding turap baja di pantai atau dermaga yang baru beberapa tahun sudah berkarat parah? 🌊🚧\n\nDi zona pasang surut, hantaman ombak, ion garam klorida & oksigen menggerogoti baja hingga menipis. Kenalan dengan O-LINE FRP Sheet Pile dari PILARK Composites:\n✅ Profil interlock presisi — rapat, kedap rembesan & kokoh menahan tanah (high section modulus)\n✅ Material komposit FRP tahan korosi air laut & anti UV karena menggunakan bahan yang aman terhadap paparan sinar UV\n✅ Jauh lebih ringan dibanding turap baja — mobilisasi praktis, pemasangan cepat & minim perawatan jangka panjang\n\nButuh spesifikasi & data teknis proyek tanggul/pelabuhan? Klik link di bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇\n\n#FRPSheetPile #SheetPile #TanggulPantai #TeknikSipil #SumberDayaAir #InfrastrukturMaritim #GFRP #PILARK #PILARKComposites",
      ttCaption: "Kenapa turap baja di pantai cepat keropos? 🌊 Lihat bedah 3D O-LINE FRP Sheet Pile PILARK—interlock presisi, jauh lebih ringan dari baja, anti karat air laut & anti UV dengan bahan aman paparan matahari! 👇 #frpsheetpile #sheetpile #tekniksipil #infrastruktur #pilark",
    },
    {
      id: "vid02",
      title: "Bahaya Tray Besi di Gardu & Pabrik! O-LINE FRP Cable Ladder (3D HDR Sinematik)",
      meta: "MP4 1080×1920 · 65 dtk · 30fps 3D HDR Dusk Substation · VO + SFX (-15 LUFS)",
      file: "assets/social/videos/video-02-frp-cable-tray.mp4",
      poster: "assets/social/covers/3d-02-frp-cable-tray.jpg?v=20261219-reelcover",
      igCaption: "Di gardu induk listrik, pembangkit & pabrik kimia, jalur kabel besi menyimpan 2 risiko besar: cepat berkarat akibat uap asam DAN bisa menghantarkan listrik! ⚡🏭\n\nUpgrade jalur kabel industri Anda ke O-LINE FRP Cable Ladder dari PILARK Composites:\n🔹 Tidak menghantarkan listrik (aman dari risiko setrum meski kabel terkelupas)\n🔹 Profil pultrusion serat kaca kontinu tahan uap asam + tahan rambat api\n🔹 Jauh lebih ringan dari baja — pemasangan cepat & beban penyangga lebih hemat\n\nCek tabel beban & katalog lengkap 2026 di link bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇\n\n#FRPCableTray #CableLadder #OLINE #TeknikElektro #MEP #PowerPlant #GarduInduk #K3Listrik #PILARK",
      ttCaption: "Kabel terkelupas kena tray besi bisa bikin seluruh rangka nyetrum! ⚡ Ini alasan gardu & pabrik modern pakai O-LINE FRP Cable Ladder PILARK—tidak menghantarkan listrik, anti-karat & ringan dipasang! 👇 #cabletray #teknikelektro #pabrik #engineering #pilark",
    },
    {
      id: "vid03",
      title: "Bedah Sambungan GRP Jacking Pipe: Steel Collar vs GRP Coupling & O-Ring (74 dtk)",
      meta: "MP4 1080×1920 · 74 dtk · 30fps Official PILARK-05 · Steel Collar, GRP Coupling, Spigot O-Ring & GRP vs RCP",
      file: "assets/social/videos/video-03-grp-jacking-pipe.mp4",
      poster: "assets/social/covers/3d-03-grp-jacking-pipe.jpg?v=20261219-reelcover",
      igCaption: "Apa yang menahan air di sambungan pipa bawah tanah tanpa bongkar jalan? 🚧💧\n\nTonton bedah detail sambungan Hero Model O-LINE GRP Jacking Pipe dari PILARK Composites (ISO 25780 / SNI 6378):\n✅ Pilihan selongsong rata (flush joint): Steel Collar (SS304/SS316/SS316Ti) atau GRP Coupling senada pipa\n✅ Sistem satu sambungan dua sisi: satu sisi direkatkan permanen, sisi spigot dilengkapi karet O-Ring EPDM kedap air\n✅ Permukaan dalam GRP super halus (Hazen-Williams C=150) dibandingkan beton bertulang RCP\n✅ Kuat tekan aksial 90 N/mm² · ID 300–1.500 mm · SN 32.000–200.000\n\n📘 Unduh Brosur & Datasheet GRP Jacking Pipe 2026 di link bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇\n\n#GRPJackingPipe #SteelCollar #GRPCoupling #Microtunneling #Trenchless #OLINE #ISO25780 #PILARKComposites",
      ttCaption: "Apa yang menahan air di sambungan GRP Jacking Pipe? 💧 Lihat bedah detail Steel Collar vs GRP Coupling, ujung spigot O-Ring kedap air & perbandingan permukaan dalam GRP vs beton RCP! 👇 #grpjackingpipe #microtunneling #tekniksipil #infrastruktur #pilark",
    },
    {
      id: "vid04",
      title: "Bedah 4 Ruang O-MAX IPAL Komunal FRP — Kedap Air & Tahan Gas H₂S",
      meta: "MP4 1080×1920 · 69 dtk · 30fps Full 3D HDR CBD Perkantoran + X-Ray Cutaway R1–R4 · VO Charon + SFX (-15 LUFS)",
      file: "assets/social/videos/video-04-ipal-komunal.mp4",
      poster: "assets/social/covers/3d-04-ipal-komunal.jpg?v=20261219-reelcover",
      igCaption: "Khawatir limbah cair gedung atau kawasan perkantoran merembes dan mencemari air tanah? 💧🏢\n\nTonton bedah 4 ruang O-MAX IPAL Komunal FRP dari PILARK Composites:\n✅ 4 Kompartemen bertingkat (R1 Pengendapan → R2 Media Bio-Ball Anaerob → R3 Filter Sarang Lebah → R4 Air Lebih Jernih)\n✅ Struktur komposit FRP monolitik — 100% kedap air, bebas retak & tahan korosi gas limbah H₂S puluhan tahun\n✅ Sistem modular rapi, pemasangan cepat untuk kawasan perkantoran, rumah sakit, hotel & gedung komersial (standar TKDN & ISO 9001)\n\n📘 Unduh Katalog 2026 & konsultasi kapasitas proyek di link bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com! 👇\n\n#IPALKomunal #OMAX #BioSepticTank #SanitasiModern #WastewaterTreatment #FRP #TKDN #TeknikSipil #PILARKComposites",
      ttCaption: "Lihat isi dalam tangki O-MAX IPAL Komunal FRP PILARK! 💧 4 ruang pengolahan biologis (Bio-Ball + Filter Sarang Lebah), monolitik kedap air & tahan gas H2S puluhan tahun. Simpan untuk referensi proyek! 👇 #ipalkomunal #omax #sanitasimodern #tekniksipil #pilarkcomposites",
    },
  ];

  const SOCIAL_CAROUSELS = {
    deck1: {
      title: "Carousel 1 (Pinned Kiri) — Kenalan dengan PILARK Composites",
      sub: "6 Slide PNG (1080×1350) · Cocok di-pin di posisi paling kiri Grid Instagram @pilarkomposit",
      dir: "assets/social/carousels/deck-01-about-pilark",
      caption: "Selamat datang di PILARK Composites (PT Panca Integra Laguna Reksa) 🇮🇩\n\nGeser untuk mengenal 3 lini ekosistem komposit kami (HI-GRID, O-LINE, O-MAX + GRP Jacking Pipe), 4 layanan total dari konsultasi hingga supervisi, serta standar sertifikasi TKDN & ISO 9001 yang telah dipercaya 20 sektor industri di Indonesia.\n\n📘 Download Katalog Produk 2026 (49 halaman) lewat link di bio: pilarkomposit.com/links.html\n📩 Konsultasi proyek: support@pilarkomposit.com\n\n#PILARKComposites #GFRP #FRP #MaterialKomposit #InfrastrukturIndonesia #TKDN #ISO9001 #TeknikSipil",
    },
    deck2: {
      title: "Carousel 2 (Pinned Kanan) — Kenapa Proyek Beralih ke GFRP?",
      sub: "6 Slide PNG (1080×1350) · Perbandingan data nyata Baja/Beton vs Komposit GFRP",
      dir: "assets/social/carousels/deck-02-why-gfrp",
      caption: "Kenapa semakin banyak kontraktor, konsultan & pemilik proyek beralih dari baja dan beton konvensional ke GFRP? ⚡🏗️\n\nSave postingan ini untuk referensi presentasi & tender proyek Anda! Katalog lengkap 2026 ada di link bio (pilarkomposit.com/links.html).\n\n#WhyGFRP #GFRPRebar #GRPJackingPipe #MaterialKomposit #TeknikSipil #KonstruksiModern #PILARK",
    },
    deck3: {
      title: "Carousel 3 — Cara Kerja IPAL Komunal O-MAX Gedung Bertingkat",
      sub: "6 Slide PNG (1080×1350) · Edukasi 4 Kompartemen Biofilter R1–R4 dengan tangki biru solid asli PILARK",
      dir: "assets/social/carousels/deck-03-ipal-omax",
      caption: "Pernah penasaran bagaimana air limbah dari ratusan toilet & wastafel di hotel, rumah sakit, dan gedung perkantoran diolah sebelum dibuang? 🏢💧\n\nGeser untuk melihat 4 kompartemen terintegrasi O-MAX FRP IPAL Komunal dari PILARK Composites:\n🔹 R1 — Pengendapan Awal\n🔹 R2 — Anaerobic Biofilter\n🔹 R3 — Aerobic Biofilter (Aerasi & Nitrifikasi)\n🔹 R4 — Pengendapan Akhir, Anoksik & Resirkulasi\n\nButuh desain kapasitas IPAL untuk proyek gedung Anda? Hubungi support@pilarkomposit.com atau klik link di bio!\n\n#IPALKomunal #OMAX #PengolahanAirLimbah #TeknikLingkungan #MEP #ArsitekturIndonesia #PILARK",
    },
    deck4: {
      title: "Carousel 4 — O-LINE FRP Sheet Pile vs Turap Baja",
      sub: "6 Slide PNG (1080×1350) · Solusi dinding penahan pantai, sungai & rawa anti korosi air laut",
      dir: "assets/social/carousels/deck-04-sheet-piling",
      caption: "Turap baja di area pantai, muara sungai, dan dermaga sering keropos karena zona splash air laut? 🌊🚧\n\nGeser untuk melihat keunggulan O-LINE FRP Sheet Pile PILARK:\n✅ Tahan korosi air laut & menggunakan material yang aman terhadap sinar UV\n✅ Ringan & mudah dimobilisasi ke area sempit/rawa\n✅ Profil interlocking pultrusion presisi & minim perawatan\n\nKetik \"SHEET PILE\" di komentar atau klik link bio (pilarkomposit.com/links.html) untuk spesifikasi teknisnya!\n\n#FRPSheetPile #SheetPile #InfrastrukturPantai #NormalisasiSungai #TeknikSipil #PILARKComposites",
    },
    deck5: {
      title: "Carousel 5 (Hero Model) — O-LINE GRP Jacking Pipe (ISO 25780)",
      sub: "6 Slide PNG (1080×1350 · Konsep A) · Pipa komposit filament winding tanpa bongkar jalan",
      dir: "assets/social/carousels/deck-05-grp-jacking-pipe",
      caption: "Pasang saluran pipa raksasa di bawah jalan raya, rel kereta & sungai TANPA bongkar jalan! 🚧✨\n\nGeser untuk mengenal Hero Model infrastruktur kami — O-LINE GRP Jacking Pipe dari PILARK Composites (ISO 25780 / SNI 6378):\n🔹 3 Konfigurasi Material: GRP, GRP + HDPE Liner, dan GRP + PVC Liner\n🔹 Sambungan kedap air: O-Ring EPDM ganda & Coupling SS304/SS316/SS316Ti/GRP\n🔹 Dinding dalam super halus (Hazen-Williams C = 150 / Manning n = 0.009)\n🔹 Kuat tekan aksial 90 N/mm² (Safety Factor 3.5) · ID 300–1.500 mm · SN 32.000–200.000\n\n📘 Unduh Brosur & Datasheet GRP Jacking Pipe 2026 di link bio (pilarkomposit.com/links.html) atau email support@pilarkomposit.com!\n\n#GRPJackingPipe #Microtunneling #Trenchless #OLINE #ISO25780 #SNI6378 #InfrastrukturIndonesia #PILARKComposites",
    },
  };

  const SOCIAL_STORIES = [
    { label: "01 · About", path: "assets/social/stories/story-01-about.png" },
    { label: "02 · Produk", path: "assets/social/stories/story-02-produk.png" },
    { label: "03 · Sertifikasi", path: "assets/social/stories/story-03-sertifikasi.png" },
    { label: "04 · Edukasi 3D", path: "assets/social/stories/story-04-edukasi3d.png" },
    { label: "05 · Proyek", path: "assets/social/stories/story-05-proyek.png" },
    { label: "06 · Katalog", path: "assets/social/stories/story-06-katalog.png" },
    { label: "07 · Hero Jacking Pipe", path: "assets/social/stories/story-07-jacking-pipe.png" },
  ];

  let activeCarouselKey = "deck1";
  const gmImgCache = {};

  function loadImgForCanvas(src) {
    return new Promise((resolve) => {
      if (gmImgCache[src] && gmImgCache[src].complete && gmImgCache[src].naturalWidth) {
        return resolve(gmImgCache[src]);
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        gmImgCache[src] = img;
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    for (const w of words) {
      const test = cur ? cur + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && cur) {
        lines.push(cur);
        cur = w;
        if (lines.length >= maxLines) break;
      } else {
        cur = test;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    lines.forEach((ln, idx) => ctx.fillText(ln, x, y + idx * lineHeight));
    return y + lines.length * lineHeight;
  }

  async function renderGraphicMaker() {
    const canvas = $("voGraphicCanvas");
    if (!canvas) return;
    const fmt = $("voGmFormat")?.value || "feed";
    const theme = $("voGmTheme")?.value || "dark";
    const imgSrc = $("voGmImage")?.value || "assets/social/scenes/sheet-piling-3d.jpg";
    const badge = $("voGmBadge")?.value || "PILARK COMPOSITES";
    const title = $("voGmTitle")?.value || "Solusi GFRP Anti Karat";
    const sub = $("voGmSub")?.value || "";
    const cta = $("voGmCta")?.value || "pilarkomposit.com/links.html";

    const W = 1080;
    const H = fmt === "story" ? 1920 : 1350;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const dark = theme === "dark";

    const grad = ctx.createLinearGradient(0, 0, W, H);
    if (dark) {
      grad.addColorStop(0, "#06131c");
      grad.addColorStop(0.55, "#0a293c");
      grad.addColorStop(1, "#046ba6");
    } else {
      grad.addColorStop(0, "#f8fdff");
      grad.addColorStop(1, "#e2f4fd");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Top bar accent
    const barG = ctx.createLinearGradient(0, 0, W, 0);
    barG.addColorStop(0, "#071017");
    barG.addColorStop(0.5, "#08a6e8");
    barG.addColorStop(1, "#73d7ff");
    ctx.fillStyle = barG;
    ctx.fillRect(0, 0, W, 12);

    const padX = 70;
    const topY = fmt === "story" ? 110 : 72;

    // PILARK Brand Header
    const logoImg = await loadImgForCanvas(dark ? "assets/pilark-logo-footer.svg" : "assets/pilark-logo.svg");
    if (logoImg && logoImg.naturalWidth) {
      const lh = 56;
      const lw = (logoImg.naturalWidth / logoImg.naturalHeight) * lh;
      ctx.drawImage(logoImg, padX, topY, Math.min(lw, 310), lh);
    } else {
      ctx.fillStyle = dark ? "#ffffff" : "#071017";
      ctx.font = "800 38px 'Space Grotesk', Inter, sans-serif";
      ctx.fillText("PILARK COMPOSITES", padX, topY + 42);
    }

    // Badge pill
    ctx.font = "800 22px Inter, sans-serif";
    const bTxt = badge.toUpperCase();
    const bW = Math.min(520, ctx.measureText(bTxt).width + 44);
    ctx.fillStyle = dark ? "rgba(255,255,255,0.12)" : "#071017";
    ctx.beginPath();
    ctx.roundRect(W - padX - bW, topY + 4, bW, 48, 24);
    ctx.fill();
    ctx.fillStyle = "#73d7ff";
    ctx.fillText(bTxt, W - padX - bW + 22, topY + 36);

    // Visual Photo Frame
    const imgY = topY + (fmt === "story" ? 130 : 104);
    const imgH = fmt === "story" ? 680 : 500;
    const imgW = W - padX * 2;
    const photo = await loadImgForCanvas(imgSrc);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(padX, imgY, imgW, imgH, 34);
    ctx.clip();
    ctx.fillStyle = "#eaf7fd";
    ctx.fillRect(padX, imgY, imgW, imgH);
    if (photo && photo.naturalWidth) {
      const scale = Math.max(imgW / photo.naturalWidth, imgH / photo.naturalHeight);
      const dw = photo.naturalWidth * scale;
      const dh = photo.naturalHeight * scale;
      ctx.drawImage(photo, padX + (imgW - dw) / 2, imgY + (imgH - dh) / 2, dw, dh);
    }
    ctx.restore();
    ctx.strokeStyle = dark ? "rgba(115,215,255,0.4)" : "#cce4f0";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(padX, imgY, imgW, imgH, 34);
    ctx.stroke();

    // Headline & Subtitle
    const textStartY = imgY + imgH + (fmt === "story" ? 105 : 88);
    ctx.fillStyle = dark ? "#ffffff" : "#071017";
    ctx.font = "700 66px 'Space Grotesk', Inter, sans-serif";
    const afterTitleY = wrapCanvasText(ctx, title, padX, textStartY, imgW, 76, 3);

    ctx.fillStyle = dark ? "#cde9f7" : "#445c69";
    ctx.font = "500 30px Inter, sans-serif";
    wrapCanvasText(ctx, sub, padX, afterTitleY + 26, imgW, 44, 4);

    // Bottom CTA Pill
    const ctaY = H - (fmt === "story" ? 190 : 145);
    ctx.fillStyle = dark ? "#ffffff" : "#071620";
    ctx.beginPath();
    ctx.roundRect(padX, ctaY, imgW, 82, 41);
    ctx.fill();
    ctx.fillStyle = dark ? "#071017" : "#ffffff";
    ctx.font = "700 28px 'Space Grotesk', Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(cta, W / 2, ctaY + 51);
    ctx.textAlign = "left";

    // Footer Handles
    ctx.fillStyle = dark ? "#9ad8f3" : "#047bc2";
    ctx.font = "700 21px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("@pilarkomposit · @pilark.composites · @PilarKomposit · support@pilarkomposit.com", W / 2, H - 36);
    ctx.textAlign = "left";
  }

  function renderCarouselDeck(key) {
    activeCarouselKey = key;
    const deck = SOCIAL_CAROUSELS[key] || SOCIAL_CAROUSELS.deck1;
    document.querySelectorAll("[data-vo-carousel]").forEach((b) => b.classList.toggle("active", b.dataset.voCarousel === key));
    const metaHost = $("voSocialCarouselMeta");
    if (metaHost) {
      metaHost.innerHTML = `<div><b>${esc(deck.title)}</b><small>${esc(deck.sub)}</small></div>
        <button type="button" class="vo-social-copy-btn" id="voCopyCarouselCaptionBtn">📋 Copy Caption Carousel</button>`;
      $("voCopyCarouselCaptionBtn")?.addEventListener("click", () => copySocialText(deck.caption, `Caption ${deck.title}`));
    }
    const gridHost = $("voSocialCarouselGrid");
    if (gridHost) {
      gridHost.innerHTML = [1, 2, 3, 4, 5, 6]
        .map((n) => {
          const p = `${deck.dir}/slide-0${n}.png?v=20261218-qa20`;
          return `<article class="vo-slide-card">
            <a href="${esc(p)}" target="_blank" rel="noopener"><img src="${esc(p)}" alt="Slide ${n}" loading="lazy"></a>
            <span>Slide ${n} / 6</span>
            <a class="vo-social-copy-btn" style="justify-content:center" href="${esc(p)}" download>⬇ PNG</a>
          </article>`;
        })
        .join("");
    }
  }

  function renderMayaAutopilot() {
    const maya = state.agents.find((a) => a.agent_key === "social_brand");
    const badge = $("voMayaLiveBadge");
    if (badge) {
      const mode = maya?.autonomy_mode || "auto";
      badge.textContent = maya?.status === "working" ? "⚡ MAYA Sedang Bekerja..." : `● MAYA Aktif 24/7 (${mode.toUpperCase()})`;
    }

    const cfg = state.socialConfig || {
      auto_generate_content: true,
      auto_publish_videos: true,
      auto_publish_stories: true,
      auto_reply_comments: true,
      auto_escalate_leads_to_sales: true,
    };

    const swHost = $("voMayaSwitches");
    if (swHost) {
      const toggles = [
        ["auto_generate_content", "✨", "Auto-Buat Konten"],
        ["auto_publish_videos", "🎬", "Auto-Publish Video & Carousel"],
        ["auto_publish_stories", "📱", "Auto-Publish IG Story (3×/hari)"],
        ["auto_reply_comments", "💬", "Auto-Reply Komentar YT/IG/TT"],
        ["auto_escalate_leads_to_sales", "🎯", "Lead Komentar → Sales CRM (RAMA)"],
      ];
      swHost.className = "vo-maya-switches";
      swHost.removeAttribute("style");
      swHost.innerHTML = toggles
        .map(([k, icon, label]) => {
          const on = cfg[k] !== false;
          return `<label class="vo-maya-switch ${on ? "is-on" : ""}">
            <span class="vo-maya-switch-label"><span class="vo-maya-switch-ico">${icon}</span><span>${esc(label)}</span></span>
            <input type="checkbox" class="vo-maya-switch-input" data-maya-toggle="${esc(k)}" ${on ? "checked" : ""} ${state.canManage ? "" : "disabled"}>
            <span class="vo-maya-switch-track" aria-hidden="true"></span>
          </label>`;
        })
        .join("");

      swHost.querySelectorAll("[data-maya-toggle]").forEach((cb) => {
        cb.addEventListener("change", async () => {
          const key = cb.dataset.mayaToggle;
          const val = cb.checked;
          if (!client()) return;
          const { error } = await client().from("social_brand_config").update({ [key]: val, updated_at: new Date().toISOString() }).eq("id", "default");
          if (error) {
            setStatus("Gagal update pengaturan MAYA: " + error.message, "error");
            cb.checked = !val;
            return;
          }
          state.socialConfig = { ...cfg, [key]: val };
          setStatus(`Autopilot MAYA (${key.replace(/_/g, " ")}) ${val ? "AKTIF" : "DIJEDA"}.`, "success");
          renderMayaAutopilot();
        });
      });
    }

    const connHost = $("voMayaConnectors");
    if (connHost) {
      const conn = state.socialConnectors || {
        youtube: { platform: "youtube", handle: "@PilarKomposit", connected: false, missing_secrets: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"], capabilities: ["YouTube Shorts", "Comment Auto-Reply"] },
        instagram: { platform: "instagram", handle: "@pilarkomposit", connected: false, missing_secrets: ["META_IG_ACCESS_TOKEN", "META_IG_USER_ID"], capabilities: ["Reels", "Carousel", "IG Stories", "Comments"] },
        tiktok: { platform: "tiktok", handle: "@pilark.composites", connected: false, oauth_ready: false, missing_secrets: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"], capabilities: ["TikTok Login Kit", "Direct Post Video", "Photo Mode"] },
      };
      const items = [
        { k: "youtube", name: "YouTube Data API v3", badge: "#dc2626", ...conn.youtube },
        { k: "instagram", name: "Instagram Graph API", badge: "#db2777", ...conn.instagram },
        { k: "tiktok", name: "TikTok Posting API v2", badge: "#0f172a", ...conn.tiktok },
      ];
      connHost.innerHTML =
        items
          .map((it) => {
            const isTt = it.k === "tiktok";
            const creatorLine =
              isTt && it.creator?.nickname
                ? `<div style="display:flex;align-items:center;gap:8px;margin-top:6px">
                    ${it.creator.avatar_url ? `<img src="${esc(it.creator.avatar_url)}" alt="" style="width:24px;height:24px;border-radius:999px;object-fit:cover;border:1px solid #cbd5e1">` : ""}
                    <span style="font-size:.73rem;font-weight:700;color:#0f172a">${esc(it.creator.nickname)} (${esc(it.handle)})</span>
                  </div>`
                : "";
            const ttActions = isTt
              ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
                  <button type="button" id="voTikTokConnectBtn" class="vo-social-copy-btn" style="background:#0f172a;color:#fff;border-color:#0f172a;font-size:.72rem;padding:5px 10px">${it.connected ? "↻ Reconnect TikTok" : "🎵 Connect TikTok (Login Kit)"}</button>
                  <button type="button" id="voTikTokStudioToggleBtn" class="vo-social-copy-btn" style="font-size:.72rem;padding:5px 10px">🎬 Direct Post Studio</button>
                </div>`
              : "";
            return `<div style="border:1px solid ${it.connected ? "#86efac" : "#fde68a"};background:${it.connected ? "#f0fdf4" : "#fffbeb"};border-radius:12px;padding:12px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <strong style="font-size:.82rem;color:#0f172a;line-height:1.25">${esc(it.name)}</strong>
                <span style="display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;flex-shrink:0;font-size:.66rem;font-weight:800;line-height:1;letter-spacing:.02em;padding:5px 9px;border-radius:999px;background:${it.connected ? "#16a34a" : "#d97706"};color:#fff">${it.connected ? "● LIVE CONNECTED" : it.oauth_ready ? "READY TO CONNECT" : "NEED API TOKEN"}</span>
              </div>
              <div style="font-size:.75rem;color:#475569;margin-top:5px"><b>${esc(it.handle)}</b> · ${(it.capabilities || []).join(" · ")}</div>
              ${creatorLine}
              ${
                it.connected
                  ? `<div style="font-size:.72rem;color:#15803d;margin-top:6px;font-weight:700">✓ Auto-publish &amp; sync berjalan otomatis sesuai jadwal WIB.</div>`
                  : it.oauth_ready
                    ? `<div style="font-size:.71rem;color:#0369a1;margin-top:6px;font-weight:700">✓ Client Key siap — klik "Connect TikTok" untuk otorisasi akun @pilark.composites.</div>`
                    : `<div style="font-size:.7rem;color:#92400e;margin-top:6px">Tambahkan secret Supabase: <code style="font-size:.68rem">${esc((it.missing_secrets || []).join(", "))}</code></div>`
              }
              ${ttActions}
            </div>`;
          })
          .join("") +
        `<div id="voTikTokStudioPanel" style="grid-column:1 / -1;border:1px solid #cbd5e1;background:#ffffff;border-radius:14px;padding:16px;display:${state.tiktokStudioOpen ? "block" : "none"}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">
            <div>
              <strong style="font-size:.9rem;color:#0f172a">🎵 TikTok Direct Post &amp; Inbox Studio (Manual / Tes Instan)</strong>
              <div id="voTtCreatorBanner" style="font-size:.75rem;color:#475569;margin-top:3px">Memuat info kreator TikTok...</div>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <button type="button" id="voTtRefreshCreatorBtn" class="vo-social-copy-btn" style="font-size:.72rem;padding:5px 10px">↻ Refresh Creator Info</button>
              <button type="button" id="voTtCloseStudioBtn" class="vo-social-copy-btn" style="font-size:.72rem;padding:5px 10px;color:#475569">✕ Tutup</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:minmax(210px,240px) 1fr;gap:16px;align-items:start">
            <div>
              <video id="voTtVideoPreview" controls playsinline muted style="width:100%;aspect-ratio:9/16;border-radius:12px;background:#020617;object-fit:cover;border:1px solid #cbd5e1" src="https://pilarkomposit.com/assets/social/videos/video-01-frp-sheet-pile.mp4"></video>
              <div style="font-size:.7rem;color:#64748b;margin-top:6px;text-align:center">Preview Video Master (1080×1920 · pilarkomposit.com)</div>
            </div>
            <form id="voTtDirectPostForm" style="display:flex;flex-direction:column;gap:10px">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <label style="font-size:.74rem;font-weight:700;color:#334155">Pilih Video PILARK
                  <select id="voTtVideoSelect" style="width:100%;margin-top:4px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:8px;font-size:.78rem">
                    <option value="https://pilarkomposit.com/assets/social/videos/video-01-frp-sheet-pile.mp4" data-caption="O-LINE FRP Sheet Pile PILARK Composites — Anti-Karat, Ringan & Material Aman Anti-UV untuk Tanggul Laut & Infrastruktur Indonesia! #PILARKComposites #FRPSheetPile #InfrastrukturIndonesia #TeknikSipil">O-LINE FRP Sheet Pile (3D HDR · 61s)</option>
                    <option value="https://pilarkomposit.com/assets/social/videos/video-02-frp-cable-tray.mp4" data-caption="O-LINE FRP Cable Ladder PILARK Composites — Tidak Menghantarkan Listrik (Aman Listrik) & Anti-Karat untuk Gardu Induk dan Industri! #PILARKComposites #FRPCableLadder #MEPIndonesia #ListrikIndustri">O-LINE FRP Cable Ladder (3D HDR · 64s)</option>
                    <option value="https://pilarkomposit.com/assets/social/videos/video-03-grp-jacking-pipe.mp4" data-caption="O-LINE GRP Jacking Pipe PILARK Composites (ISO 25780 / SNI 6378) — Pasang Pipa Bawah Tanah Tanpa Bongkar Jalan! Kuat Tekan 90 N/mm², ID 300–1.500 mm, SN 32.000–200.000! #PILARKComposites #GRPJackingPipe #Microtunneling #InfrastrukturIndonesia">O-LINE GRP Jacking Pipe (3D HDR · 74s ★ Hero)</option>
                    <option value="https://pilarkomposit.com/assets/social/videos/video-04-ipal-komunal.mp4" data-caption="Bedah 4 Ruang O-MAX IPAL Komunal FRP PILARK Composites — Sistem Bio-Ball &amp; Filter Sarang Lebah, Monolitik Kedap Air &amp; Tahan Gas H₂S Puluhan Tahun! #PILARKComposites #IPALKomunal #OMAX #SanitasiModern #TeknikSipil">O-MAX IPAL Komunal (Bedah 3D · 4 Ruang)</option>
                  </select>
                </label>
                <label style="font-size:.74rem;font-weight:700;color:#334155">Mode Posting (Scope)
                  <select id="voTtPostMode" style="width:100%;margin-top:4px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:8px;font-size:.78rem">
                    <option value="DIRECT_POST">Direct Post (video.publish)</option>
                    <option value="MEDIA_UPLOAD">Send to TikTok Draft Inbox (video.upload)</option>
                  </select>
                </label>
              </div>
              <label style="font-size:.74rem;font-weight:700;color:#334155">Caption / Title TikTok
                <textarea id="voTtCaption" rows="3" maxlength="2000" style="width:100%;margin-top:4px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:.78rem;resize:vertical">O-LINE FRP Sheet Pile PILARK Composites — Anti-Karat, Ringan &amp; Material Aman Anti-UV untuk Tanggul Laut &amp; Infrastruktur Indonesia! #PILARKComposites #FRPSheetPile #InfrastrukturIndonesia #TeknikSipil</textarea>
              </label>
              <label id="voTtPrivacyWrap" style="font-size:.74rem;font-weight:700;color:#334155">Who can watch this video (Privacy Level) *
                <select id="voTtPrivacy" required style="width:100%;margin-top:4px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:8px;font-size:.78rem">
                  <option value="">-- Select privacy level --</option>
                  <option value="SELF_ONLY">Only me (Private / Sandbox)</option>
                  <option value="MUTUAL_FOLLOW_FRIENDS">Friends (Mutual followers)</option>
                  <option value="PUBLIC_TO_EVERYONE">Everyone (Public)</option>
                </select>
              </label>
              <div id="voTtInteractWrap" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#f8fafc">
                <div style="font-size:.74rem;font-weight:700;color:#334155;margin-bottom:6px">Allow users to:</div>
                <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:.76rem;color:#0f172a">
                  <label style="display:inline-flex;align-items:center;gap:5px"><input type="checkbox" id="voTtAllowComment"> Comment</label>
                  <label style="display:inline-flex;align-items:center;gap:5px"><input type="checkbox" id="voTtAllowDuet"> Duet</label>
                  <label style="display:inline-flex;align-items:center;gap:5px"><input type="checkbox" id="voTtAllowStitch"> Stitch</label>
                </div>
              </div>
              <div id="voTtCommercialWrap" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#f8fafc">
                <label style="display:flex;align-items:center;gap:8px;font-size:.75rem;font-weight:700;color:#334155;cursor:pointer">
                  <input type="checkbox" id="voTtCommercialToggle"> Disclose video content (Commercial content)
                </label>
                <div id="voTtCommercialOpts" style="display:none;margin-top:8px;padding-left:18px;display:none;flex-direction:column;gap:5px;font-size:.74rem;color:#334155">
                  <label style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" id="voTtBrandOrganic"> Your brand — promoting yourself or your own business ("Promotional content")</label>
                  <label style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" id="voTtBrandContent"> Branded content — promoting another brand or third party ("Paid partnership")</label>
                  <div id="voTtCommercialNote" style="font-size:.71rem;color:#0369a1"></div>
                </div>
              </div>
              <div id="voTtDeclaration" style="font-size:.72rem;color:#475569;background:#f1f5f9;padding:8px 10px;border-radius:8px">
                By posting, you agree to TikTok's <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:underline">Music Usage Confirmation</a>.
              </div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <button type="submit" id="voTtSubmitBtn" class="vo-social-copy-btn" style="background:#e11d48;color:#fff;border-color:#e11d48;font-weight:800;padding:8px 16px">🚀 Publish to TikTok</button>
                <span id="voTtPublishResult" style="font-size:.75rem;font-weight:700;color:#334155"></span>
              </div>
            </form>
          </div>
        </div>`;

      bindTikTokStudioEvents();
    }

    const posts = state.socialPosts || [];
    const qBadge = $("voMayaQueueBadge");
    if (qBadge) {
      const schedN = posts.filter((p) => p.status === "scheduled" || p.status === "awaiting_credentials").length;
      const pubN = posts.filter((p) => p.status === "published" || p.status === "partial").length;
      qBadge.textContent = `${schedN} terjadwal · ${pubN} terbit`;
    }

    const pHost = $("voMayaPostsList");
    if (pHost) {
      if (!posts.length) {
        pHost.innerHTML = `<div style="font-size:.8rem;color:#64748b;padding:10px">Belum ada antrean terjadwal. Klik "Auto-Jadwalkan Story" atau instruksikan MAYA untuk membuat jadwal baru.</div>`;
      } else {
        pHost.innerHTML = posts
          .map((p) => {
            const plats = Array.isArray(p.platforms) ? p.platforms : [];
            const schedWib = p.scheduled_at
              ? new Date(p.scheduled_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " WIB"
              : "—";
            const stColor =
              p.status === "published" ? "#16a34a" : p.status === "partial" ? "#0284c7" : p.status === "awaiting_credentials" ? "#d97706" : p.status === "paused" ? "#64748b" : "#7c3aed";
            const typeIcon = p.content_type === "video_short" ? "🎬" : p.content_type === "ig_story" ? "📱" : "🖼";
            return `<div style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#f8fafc">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                <div>
                  <div style="font-size:.7rem;font-weight:800;color:#475569">${typeIcon} ${esc(p.post_code)} · ${esc(schedWib)}</div>
                  <div style="font-size:.82rem;font-weight:800;color:#0f172a;margin-top:2px">${esc(p.title)}</div>
                  <div style="font-size:.71rem;color:#64748b;margin-top:2px">${esc(p.exposure_slot_label || "")} · <b>${esc(plats.join(" + "))}</b></div>
                  ${p.last_error ? `<div style="font-size:.7rem;color:#b45309;margin-top:4px">ℹ ${esc(p.last_error)}</div>` : ""}
                </div>
                <span style="font-size:.68rem;font-weight:800;padding:2px 8px;border-radius:999px;background:${stColor};color:#fff;white-space:nowrap">${esc(p.status)}</span>
              </div>
              <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
                <button type="button" class="vo-social-copy-btn" data-maya-pub-now="${esc(p.id)}" style="font-size:.72rem;padding:4px 10px">▶ Publish Sekarang</button>
                <button type="button" class="vo-social-copy-btn" data-maya-pause-post="${esc(p.id)}" data-maya-cur-status="${esc(p.status)}" style="font-size:.72rem;padding:4px 10px">${p.status === "paused" ? "↻ Aktifkan" : "⏸ Jeda"}</button>
              </div>
            </div>`;
          })
          .join("");

        pHost.querySelectorAll("[data-maya-pub-now]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            btn.textContent = "⏳ Publishing...";
            try {
              const { data, error } = await client().functions.invoke("ai-office-agent", {
                body: { action: "social_publish_now", post_id: btn.dataset.mayaPubNow },
              });
              if (error) throw error;
              if (data?.connectors) state.socialConnectors = data.connectors;
              setStatus(`MAYA dispatch selesai: status "${data?.status}".`, data?.status === "published" ? "success" : "");
              await loadOverview();
            } catch (err) {
              setStatus("Gagal publish: " + (err?.message || err), "error");
            } finally {
              btn.disabled = false;
            }
          });
        });

        pHost.querySelectorAll("[data-maya-pause-post]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const nextStatus = btn.dataset.mayaCurStatus === "paused" ? "scheduled" : "paused";
            const { error } = await client().from("social_media_posts").update({ status: nextStatus, updated_at: new Date().toISOString() }).eq("id", btn.dataset.mayaPausePost);
            if (error) setStatus("Gagal ubah status: " + error.message, "error");
            else await loadOverview();
          });
        });
      }
    }

    const comments = state.socialComments || [];
    const cBadge = $("voMayaCommentBadge");
    if (cBadge) {
      const pend = comments.filter((c) => c.status === "pending").length;
      cBadge.textContent = `${pend} pending · ${comments.length} total`;
    }
    const cHost = $("voMayaCommentsList");
    if (cHost) {
      if (!comments.length) {
        cHost.innerHTML = `<div style="font-size:.8rem;color:#64748b;padding:10px">Belum ada komentar masuk. Coba ketik simulasi komentar di atas untuk melihat MAYA membalas otomatis &amp; meneruskan lead proyek ke Sales CRM!</div>`;
      } else {
        cHost.innerHTML = comments
          .map((cm) => {
            const pCol = cm.platform === "youtube" ? "#dc2626" : cm.platform === "instagram" ? "#db2777" : "#0f172a";
            return `<div style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#f8fafc">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <span style="font-size:.68rem;font-weight:800;padding:2px 7px;border-radius:999px;background:${pCol};color:#fff;text-transform:uppercase">${esc(cm.platform)}</span>
                <b style="font-size:.76rem;color:#0f172a;flex:1">${esc(cm.author_name)}</b>
                <span style="font-size:.68rem;font-weight:800;color:${cm.status === "escalated_sales" ? "#be123c" : "#059669"}">${esc(cm.status)}</span>
              </div>
              <div style="font-size:.78rem;color:#1e293b;margin-top:5px">"${esc(cm.comment_text)}"</div>
              ${
                cm.reply_text
                  ? `<div style="margin-top:6px;padding:7px 9px;border-radius:8px;background:#ecfdf5;border-left:3px solid #10b981;font-size:.75rem;color:#065f46"><b>MAYA Reply:</b> ${esc(cm.reply_text)}</div>`
                  : `<div style="font-size:.72rem;color:#d97706;margin-top:4px">⏳ Menunggu patroli auto-reply MAYA berikutnya...</div>`
              }
            </div>`;
          })
          .join("");
      }
    }
  }

  function renderSocialStudio() {
    renderMayaAutopilot();
    const chHost = $("voSocialChannels");
    if (chHost) {
      chHost.innerHTML = SOCIAL_CHANNELS.map(
        (ch) => `<article class="vo-social-ch-card">
          <div class="vo-social-ch-head">
            <span class="vo-social-ch-badge ${esc(ch.key)}">${esc(ch.platform)}</span>
            <small style="font-size:.72rem;color:#647885;font-weight:700">${esc(ch.status)}</small>
          </div>
          <div class="vo-social-ch-handle">${esc(ch.handle)}</div>
          <div style="font-size:.7rem;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:#047bc2">${esc(ch.bioLabel)}</div>
          <div class="vo-social-ch-bio">${esc(ch.bioText)}</div>
          <div class="vo-social-ch-actions">
            <button type="button" class="vo-social-copy-btn" data-social-copy-ch="${esc(ch.key)}">📋 Copy Bio / Copy</button>
            <a class="vo-social-link-btn" href="${esc(ch.url)}" target="_blank" rel="noopener">Buka ${esc(ch.platform)} ↗</a>
          </div>
        </article>`
      ).join("");
      chHost.querySelectorAll("[data-social-copy-ch]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const item = SOCIAL_CHANNELS.find((c) => c.key === btn.dataset.socialCopyCh);
          if (item) copySocialText(item.bioText, `Copy ${item.platform} (${item.handle})`);
        });
      });
    }

    const vHost = $("voSocialVideos");
    if (vHost) {
      const liveVideoPosts = (state.socialPosts || []).filter((p) => p.content_type === "video_short");
      const mergedVideos = [];
      const seenUrls = new Set();

      // 1. Always include live Supabase video posts first (auto-updates whenever MAYA adds new videos!)
      liveVideoPosts.forEach((p, idx) => {
        const urls = Array.isArray(p.media_urls) ? p.media_urls : [];
        const fileUrl = urls[0] || "";
        const normUrl = fileUrl.replace(/^https?:\/\/pilarkomposit\.com\//i, "");
        if (normUrl) seenUrls.add(normUrl);
        const matchMaster = SOCIAL_VIDEOS.find((m) => m.file === normUrl || fileUrl.endsWith(m.file));
        const schedWib = p.scheduled_at
          ? new Date(p.scheduled_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " WIB"
          : "Draft";
        mergedVideos.push({
          id: p.id || `live_${idx}`,
          code: p.post_code || `VID-${idx + 1}`,
          status: p.status || "scheduled",
          schedWib,
          title: p.title || matchMaster?.title || "Video PILARK",
          meta: matchMaster?.meta || `${p.exposure_slot_label || "Auto-generated by MAYA"} · ${(p.platforms || []).join(" + ")}`,
          file: fileUrl || matchMaster?.file || "",
          poster: p.cover_url || matchMaster?.poster || "assets/social/covers/3d-01-frp-sheet-pile.jpg",
          igCaption: p.caption_ig || matchMaster?.igCaption || "",
          ttCaption: p.caption_tiktok || matchMaster?.ttCaption || "",
        });
      });

      // 2. Ensure verified master 3D videos are always listed even if not duplicated
      SOCIAL_VIDEOS.forEach((m) => {
        if (!seenUrls.has(m.file)) {
          mergedVideos.push({ ...m, code: m.id.toUpperCase(), status: "ready", schedWib: "Master 3D HDR" });
        }
      });

      vHost.innerHTML = mergedVideos
        .map((v) => {
          const stColor = v.status === "published" ? "#16a34a" : v.status === "partial" ? "#0284c7" : v.status === "ready" ? "#0f172a" : "#7c3aed";
          const hasMp4 = Boolean(v.file && /\.mp4(\?|$)/i.test(v.file));
          const vPoster = v.poster ? `${v.poster}${v.poster.includes("?") ? "&" : "?"}v=20261218-qa20` : "";
          const vFile = v.file ? `${v.file}${v.file.includes("?") ? "&" : "?"}v=20261218-qa20` : "";
          return `<article class="vo-video-card">
            <div class="vo-video-player-wrap">
              ${
                hasMp4
                  ? `<video controls playsinline preload="metadata" poster="${esc(vPoster)}"><source src="${esc(vFile)}" type="video/mp4"></video>`
                  : `<div style="aspect-ratio:9/16;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;text-align:center;background:linear-gradient(160deg,#071620,#0c4a6e);color:#e0f2fe;gap:8px">
                      <span style="font-size:1.8rem">🎬</span>
                      <strong style="font-size:.82rem">Naskah &amp; Jadwal Siap</strong>
                      <small style="font-size:.72rem;opacity:.85">Menunggu file render MP4 3D HDR</small>
                    </div>`
              }
            </div>
            <div class="vo-video-body">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
                <span style="font-size:.68rem;font-weight:800;color:#7dd3fc">${esc(v.code)} · ${esc(v.schedWib)}</span>
                <span style="font-size:.64rem;font-weight:800;padding:2px 7px;border-radius:999px;background:${stColor};color:#fff;white-space:nowrap">${esc(v.status)}</span>
              </div>
              <h4>${esc(v.title)}</h4>
              <small>${esc(v.meta)}</small>
              <div class="vo-video-actions">
                ${hasMp4 ? `<a class="vo-btn-glow" style="padding:7px 12px;font-size:.74rem;text-decoration:none" href="${esc(v.file)}" download>⬇ Download MP4</a>` : ""}
                ${v.igCaption ? `<button type="button" class="vo-social-copy-btn" data-vid-copy-ig="${esc(v.id)}">📋 Caption IG</button>` : ""}
                ${v.ttCaption ? `<button type="button" class="vo-social-copy-btn" data-vid-copy-tt="${esc(v.id)}">📋 Caption TikTok</button>` : ""}
              </div>
            </div>
          </article>`;
        })
        .join("");
      vHost.querySelectorAll("[data-vid-copy-ig]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const v = mergedVideos.find((x) => String(x.id) === btn.dataset.vidCopyIg);
          if (v) copySocialText(v.igCaption, `Caption IG Reels (${v.code})`);
        });
      });
      vHost.querySelectorAll("[data-vid-copy-tt]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const v = mergedVideos.find((x) => String(x.id) === btn.dataset.vidCopyTt);
          if (v) copySocialText(v.ttCaption, `Caption TikTok (${v.code})`);
        });
      });
    }

    renderCarouselDeck(activeCarouselKey);

    const stHost = $("voSocialStories");
    if (stHost) {
      const liveStories = (state.socialPosts || []).filter((p) => p.content_type === "ig_story");
      const mergedStories = [];
      const seenSt = new Set();

      liveStories.forEach((p) => {
        const urls = Array.isArray(p.media_urls) ? p.media_urls : [];
        const mediaUrl = urls[0] || "";
        const norm = mediaUrl.replace(/^https?:\/\/pilarkomposit\.com\//i, "").split("?")[0];
        if (norm) seenSt.add(norm);
        const schedWib = p.scheduled_at
          ? new Date(p.scheduled_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " WIB"
          : "—";
        mergedStories.push({
          path: mediaUrl ? `${mediaUrl}${mediaUrl.includes("?") ? "&" : "?"}v=20261218-qa20` : "",
          label: `${p.post_code || "STR"} · ${p.title || "IG Story"}`,
          sub: `${schedWib} · ${p.status || "scheduled"}`,
          status: p.status || "scheduled",
          isVideo: /\.mp4(\?|$)/i.test(mediaUrl),
        });
      });

      SOCIAL_STORIES.forEach((s) => {
        if (!seenSt.has(s.path)) {
          mergedStories.push({
            path: `${s.path}?v=20261218-qa20`,
            label: s.label,
            sub: "Editorial 9:16 Ready",
            status: "ready",
            isVideo: false,
          });
        }
      });

      stHost.innerHTML = mergedStories
        .map((s) => {
          const stCol = s.status === "published" ? "#16a34a" : s.status === "scheduled" ? "#7c3aed" : "#0f172a";
          return `<article class="vo-story-card">
            ${
              s.isVideo
                ? `<video controls playsinline muted preload="metadata" style="width:100%;aspect-ratio:9/16;border-radius:10px;background:#020617;object-fit:cover"><source src="${esc(s.path)}" type="video/mp4"></video>`
                : `<a href="${esc(s.path)}" target="_blank" rel="noopener"><img src="${esc(s.path)}" alt="${esc(s.label)}" loading="lazy"></a>`
            }
            <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-top:4px">
              <span style="font-size:.66rem;color:#64748b;font-weight:700">${esc(s.sub)}</span>
              <span style="font-size:.62rem;font-weight:800;padding:2px 6px;border-radius:999px;background:${stCol};color:#fff;white-space:nowrap">${esc(s.status)}</span>
            </div>
            <b>${esc(s.label)}</b>
            <a class="vo-social-copy-btn" style="justify-content:center" href="${esc(s.path)}" download>⬇ ${s.isVideo ? "Video MP4" : "Story PNG"}</a>
          </article>`;
        })
        .join("");
    }

    renderGraphicMaker();

    const progress = loadSocialProgress();
    const totalTasks = SOCIAL_QUEUE.length * 3;
    let doneCount = 0;
    SOCIAL_QUEUE.forEach((item) => {
      if (progress[`${item.id}:yt`]) doneCount++;
      if (progress[`${item.id}:ig`]) doneCount++;
      if (progress[`${item.id}:tt`]) doneCount++;
    });
    const progEl = $("voSocialProgressLabel");
    if (progEl) progEl.textContent = `${doneCount} / ${totalTasks}`;

    const qHost = $("voSocialQueue");
    if (qHost) {
      const list = SOCIAL_QUEUE.filter((it) => state.socialWeekFilter === "all" || String(it.week) === String(state.socialWeekFilter));
      qHost.innerHTML = list
        .map((item) => {
          const ytDone = !!progress[`${item.id}:yt`];
          const igDone = !!progress[`${item.id}:ig`];
          const ttDone = !!progress[`${item.id}:tt`];
          return `<article class="vo-social-item">
            <div class="vo-social-thumb-row">
              <a class="vo-social-cover-thumb" href="${esc(item.cover)}" target="_blank" rel="noopener" title="Buka Cover 9:16">
                <img src="${esc(item.cover)}" alt="${esc(item.title)}" loading="lazy">
              </a>
              <div class="vo-social-item-meta">
                <span class="vo-social-slot">${esc(item.slot)}</span>
                <h4>${esc(item.title)}</h4>
                <small>${esc(item.meta)}</small>
                <a href="${esc(item.ytUrl)}" target="_blank" rel="noopener" style="font-size:.73rem;font-weight:800;color:#0284c7;text-decoration:none">Tonton di YouTube Shorts ↗</a>
              </div>
            </div>
            <div class="vo-social-checks">
              <label class="vo-social-check ${ytDone ? "done" : ""}"><input type="checkbox" data-social-check="${esc(item.id)}:yt" ${ytDone ? "checked" : ""}>YT Pin</label>
              <label class="vo-social-check ${igDone ? "done" : ""}"><input type="checkbox" data-social-check="${esc(item.id)}:ig" ${igDone ? "checked" : ""}>IG Reels</label>
              <label class="vo-social-check ${ttDone ? "done" : ""}"><input type="checkbox" data-social-check="${esc(item.id)}:tt" ${ttDone ? "checked" : ""}>TikTok</label>
            </div>
            <div class="vo-social-item-foot">
              <button type="button" class="vo-social-copy-btn" data-social-copy-ig="${esc(item.id)}">📋 Caption IG</button>
              <button type="button" class="vo-social-copy-btn" data-social-copy-tt="${esc(item.id)}">📋 Caption TikTok</button>
              <a class="vo-social-link-btn" href="${esc(item.cover)}" download>⬇ Cover PNG</a>
            </div>
          </article>`;
        })
        .join("");

      qHost.querySelectorAll("[data-social-check]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const map = loadSocialProgress();
          map[cb.dataset.socialCheck] = cb.checked;
          saveSocialProgress(map);
          renderSocialStudio();
        });
      });
      qHost.querySelectorAll("[data-social-copy-ig]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const it = SOCIAL_QUEUE.find((x) => x.id === btn.dataset.socialCopyIg);
          if (it) copySocialText(it.igCaption, `Caption Instagram (${it.id.toUpperCase()})`);
        });
      });
      qHost.querySelectorAll("[data-social-copy-tt]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const it = SOCIAL_QUEUE.find((x) => x.id === btn.dataset.socialCopyTt);
          if (it) copySocialText(it.ttCaption, `Caption TikTok (${it.id.toUpperCase()})`);
        });
      });
    }

    const aHost = $("voSocialAssets");
    if (aHost && !aHost.dataset.rendered) {
      aHost.dataset.rendered = "1";
      aHost.innerHTML = SOCIAL_ASSETS.map(
        (a) => `<article class="vo-asset-card">
          <a class="vo-asset-preview" href="${esc(a.path)}" target="_blank" rel="noopener">
            <img src="${esc(a.path)}" alt="${esc(a.label)}" loading="lazy">
          </a>
          <b>${esc(a.label)}</b>
          <small>${esc(a.sub)}</small>
          <a class="vo-social-copy-btn" style="justify-content:center" href="${esc(a.path)}" download>⬇ Download PNG</a>
        </article>`
      ).join("");
    }
  }

  function showTab(name) {
    if (RESTRICTED_TABS.has(name) && !state.canViewRestrictedTabs) {
      name = "floor";
    }
    state.activeTab = name;
    document.querySelectorAll("[data-vo-tab]").forEach((b) => b.classList.toggle("active", b.dataset.voTab === name));
    document.querySelectorAll("[data-vo-panel]").forEach((p) => {
      p.hidden = p.dataset.voPanel !== name;
    });
    if (name === "floor") ensure3D();
    if (name === "command") loadThreadMessages();
    if (name === "social") {
      renderSocialStudio();
      loadSocialConnectorStatus();
    }
  }

  function bindEvents() {
    document.querySelectorAll("[data-vo-tab]").forEach((btn) => {
      btn.addEventListener("click", () => showTab(btn.dataset.voTab));
    });
    $("voMayaRunPublishBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      setStatus("MAYA sedang memeriksa jadwal jatuh tempo & mengirim ke YT/IG/TikTok...", "");
      try {
        const { data, error } = await client().functions.invoke("ai-office-agent", {
          body: { action: "run_job", job_key: "social_autopublish_dispatcher" },
        });
        if (error) throw error;
        setStatus("MAYA selesai patroli publikasi multi-platform!", "success");
        await loadOverview();
      } catch (err) {
        setStatus("Gagal menjalankan publish dispatcher: " + (err?.message || err), "error");
      } finally {
        btn.disabled = false;
      }
    });
    $("voMayaRunStoryBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      setStatus("MAYA sedang menyusun & menjadwalkan 3 IG Story harian (08:30, 13:00, 17:00 WIB)...", "");
      try {
        const { error } = await client().functions.invoke("ai-office-agent", {
          body: { action: "run_job", job_key: "social_daily_story_planner" },
        });
        if (error) throw error;
        setStatus("Jadwal IG Story harian berhasil diperbarui oleh MAYA!", "success");
        await loadOverview();
      } catch (err) {
        setStatus("Gagal menjadwalkan IG Story: " + (err?.message || err), "error");
      } finally {
        btn.disabled = false;
      }
    });
    $("voMayaRunCommentBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      setStatus("MAYA sedang menyinkronkan & membalas komentar YouTube, Instagram, dan TikTok...", "");
      try {
        const { error } = await client().functions.invoke("ai-office-agent", {
          body: { action: "run_job", job_key: "social_comment_sweep" },
        });
        if (error) throw error;
        setStatus("Patroli komentar multi-platform oleh MAYA selesai!", "success");
        await loadOverview();
      } catch (err) {
        setStatus("Gagal patroli komentar: " + (err?.message || err), "error");
      } finally {
        btn.disabled = false;
      }
    });
    $("voMayaChatBtn")?.addEventListener("click", () => {
      state.selectedAgent = "social_brand";
      showTab("command");
      renderCommandRail();
      loadThreadMessages();
      $("voCommandInput")?.focus();
    });
    $("voMayaSimCommentForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const textEl = $("voMayaSimText");
      const commentText = textEl?.value.trim() || "";
      if (!commentText) {
        textEl?.focus();
        return;
      }
      const btn = e.currentTarget.querySelector("button[type=submit]");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "⏳ MAYA membalas...";
      }
      setStatus("MAYA sedang menganalisa komentar, menyusun balasan & cek potensi lead Sales...", "");
      try {
        const { data, error } = await client().functions.invoke("ai-office-agent", {
          body: {
            action: "social_simulate_comment",
            platform: $("voMayaSimPlatform")?.value || "instagram",
            author_name: $("voMayaSimAuthor")?.value || "Kontraktor Proyek",
            comment_text: commentText,
          },
        });
        if (error) throw error;
        if (textEl) textEl.value = "";
        setStatus("MAYA berhasil membalas komentar & mencatat di Inbox Sosial!", "success");
        await loadOverview();
      } catch (err) {
        setStatus("Gagal simulasi komentar: " + (err?.message || err), "error");
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Uji Auto-Reply MAYA";
        }
      }
    });
    document.querySelectorAll("[data-vo-carousel]").forEach((btn) => {
      btn.addEventListener("click", () => renderCarouselDeck(btn.dataset.voCarousel));
    });
    ["voGmFormat", "voGmTheme", "voGmImage", "voGmBadge", "voGmTitle", "voGmSub", "voGmCta"].forEach((id) => {
      $(id)?.addEventListener("input", () => renderGraphicMaker());
      $(id)?.addEventListener("change", () => renderGraphicMaker());
    });
    $("voGraphicForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await renderGraphicMaker();
      const canvas = $("voGraphicCanvas");
      if (!canvas) return;
      const slug = ($("voGmTitle")?.value || "pilark-post").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "pilark-post";
      const fmt = $("voGmFormat")?.value || "feed";
      const link = document.createElement("a");
      link.download = `pilark-${fmt}-${slug}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      setStatus(`Grafis ${link.download} berhasil di-download!`, "success");
    });
    document.querySelectorAll("[data-vo-social-week]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.socialWeekFilter = btn.dataset.voSocialWeek;
        document.querySelectorAll("[data-vo-social-week]").forEach((b) => b.classList.toggle("active", b === btn));
        renderSocialStudio();
      });
    });
    $("voSocialGenForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const topic = $("voSocialTopic")?.value || "GRP Jacking Pipe";
      const format = $("voSocialFormat")?.value || "Script Video Animasi 3D + Caption";
      const platform = $("voSocialPlatform")?.value || "YouTube Shorts, Instagram, dan TikTok";
      const prompt = `Sebagai Social Media & Branding Manager PILARK (MAYA), buatkan paket konten 100% faktual untuk topik "${topic}" dalam format "${format}" untuk ${platform}, lalu LANGSUNG jadwalkan ke kalender optimal WIB lewat tool social_create_scheduled_content!\nSertakan:\n1. Hook 3 detik pertama yang kuat\n2. Naskah visual 3D + cuplikan mid-roll Like & Subscribe sebelum bedah struktur\n3. Caption siap posting + hashtag relevan (Instagram @pilarkomposit, TikTok @pilark.composites, YouTube @PilarKomposit)\n4. CTA ke https://pilarkomposit.com/links.html dan support@pilarkomposit.com.`;
      state.selectedAgent = "social_brand";
      showTab("command");
      renderCommandRail();
      loadThreadMessages();
      const input = $("voCommandInput");
      if (input) {
        input.value = prompt;
        $("voCommandForm")?.requestSubmit();
      }
    });
    document.querySelectorAll("[data-vo-task-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.taskFilter = btn.dataset.voTaskFilter;
        document.querySelectorAll("[data-vo-task-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderTasksBoard();
      });
    });
    $("voReportModalClose")?.addEventListener("click", closeReportModal);
    document.querySelectorAll("[data-vo-report-close]").forEach((el) => el.addEventListener("click", closeReportModal));
    $("voReportReplyForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("voReportReplyInput");
      const val = input?.value.trim() || "";
      if (!val) {
        input?.focus();
        return;
      }
      dispatchReportReply(val);
    });
    document.querySelectorAll("[data-vo-report-quick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        dispatchReportReply(btn.dataset.voReportQuick || "");
      });
    });
    $("voReportOpenChatBtn")?.addEventListener("click", async () => {
      const { agentKey } = reportModalContext;
      closeReportModal();
      state.selectedAgent = agentKey || "coo";
      showTab("command");
      renderCommandRail();
      await loadThreadMessages();
      $("voCommandInput")?.focus();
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

  async function loadTikTokCreatorInfo() {
    const banner = $("voTtCreatorBanner");
    if (!banner || !client()) return;
    banner.textContent = "Memuat info kreator TikTok (creator_info/query)...";
    try {
      const { data, error } = await client().functions.invoke("ai-office-agent", {
        body: { action: "tiktok_creator_info" },
      });
      if (error) throw error;
      if (data?.connectors) state.socialConnectors = data.connectors;
      const info = data?.creator_info || {};
      if (!data?.ok) {
        banner.innerHTML = `<span style="color:#b45309">ℹ ${esc(data?.error || "Hubungkan akun TikTok dulu lewat tombol Connect TikTok.")}</span>`;
        return;
      }
      const nick = info.creator_nickname || data?.user?.display_name || "PILARK Composites";
      const uname = info.creator_username || data?.user?.username || "pilark.composites";
      const maxSec = info.max_video_post_duration_sec ? `${info.max_video_post_duration_sec}s max` : "";
      banner.innerHTML = `<span style="display:inline-flex;align-items:center;gap:8px;color:#15803d;font-weight:700">
        ${info.creator_avatar_url ? `<img src="${esc(info.creator_avatar_url)}" alt="" style="width:22px;height:22px;border-radius:999px;object-fit:cover">` : ""}
        <span>Posting as: ${esc(nick)} (@${esc(uname)}) ${maxSec ? `· ${esc(maxSec)}` : ""}</span>
      </span>`;

      const privSel = $("voTtPrivacy");
      if (privSel && Array.isArray(info.privacy_level_options) && info.privacy_level_options.length) {
        const labels = {
          PUBLIC_TO_EVERYONE: "Everyone (Public)",
          MUTUAL_FOLLOW_FRIENDS: "Friends (Mutual followers)",
          FOLLOWER_OF_CREATOR: "Followers",
          SELF_ONLY: "Only me (Private / Sandbox)",
        };
        privSel.innerHTML =
          `<option value="">-- Select privacy level --</option>` +
          info.privacy_level_options.map((p) => `<option value="${esc(p)}">${esc(labels[p] || p)}</option>`).join("");
      }
      const cCb = $("voTtAllowComment");
      const dCb = $("voTtAllowDuet");
      const sCb = $("voTtAllowStitch");
      if (cCb) { cCb.disabled = Boolean(info.comment_disabled); if (cCb.disabled) cCb.checked = false; }
      if (dCb) { dCb.disabled = Boolean(info.duet_disabled); if (dCb.disabled) dCb.checked = false; }
      if (sCb) { sCb.disabled = Boolean(info.stitch_disabled); if (sCb.disabled) sCb.checked = false; }
    } catch (err) {
      banner.innerHTML = `<span style="color:#b45309">ℹ ${esc(err?.message || err)}</span>`;
    }
  }

  function bindTikTokStudioEvents() {
    $("voTikTokConnectBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "⏳ Menghubungkan TikTok...";
      try {
        const redirectUri = `${window.location.origin}/admin.html`;
        const st = `pilark_tt_${Date.now()}`;
        const { data, error } = await client().functions.invoke("ai-office-agent", {
          body: { action: "tiktok_oauth_start", redirect_uri: redirectUri, state: st },
        });
        if (error) throw error;
        if (!data?.ok || !data?.authorize_url) {
          setStatus(data?.error || "Tambahkan TIKTOK_CLIENT_KEY & TIKTOK_CLIENT_SECRET di Supabase Secrets dulu.", "error");
          btn.disabled = false;
          btn.textContent = "🎵 Connect TikTok (Login Kit)";
          return;
        }
        window.location.href = data.authorize_url;
      } catch (err) {
        setStatus("Gagal memulai TikTok OAuth: " + (err?.message || err), "error");
        btn.disabled = false;
        btn.textContent = "🎵 Connect TikTok (Login Kit)";
      }
    });

    $("voTikTokStudioToggleBtn")?.addEventListener("click", () => {
      state.tiktokStudioOpen = !state.tiktokStudioOpen;
      const panel = $("voTikTokStudioPanel");
      if (panel) panel.style.display = state.tiktokStudioOpen ? "block" : "none";
      if (state.tiktokStudioOpen) loadTikTokCreatorInfo();
    });

    $("voTtCloseStudioBtn")?.addEventListener("click", () => {
      state.tiktokStudioOpen = false;
      const panel = $("voTikTokStudioPanel");
      if (panel) panel.style.display = "none";
    });

    $("voTtRefreshCreatorBtn")?.addEventListener("click", () => loadTikTokCreatorInfo());

    $("voTtVideoSelect")?.addEventListener("change", (e) => {
      const sel = e.currentTarget;
      const opt = sel.options[sel.selectedIndex];
      const vid = $("voTtVideoPreview");
      if (vid) vid.src = sel.value;
      const cap = $("voTtCaption");
      if (cap && opt?.dataset?.caption) cap.value = opt.dataset.caption;
    });

    $("voTtPostMode")?.addEventListener("change", (e) => {
      const isInbox = e.currentTarget.value === "MEDIA_UPLOAD";
      if ($("voTtPrivacyWrap")) $("voTtPrivacyWrap").style.display = isInbox ? "none" : "block";
      if ($("voTtInteractWrap")) $("voTtInteractWrap").style.display = isInbox ? "none" : "block";
      if ($("voTtCommercialWrap")) $("voTtCommercialWrap").style.display = isInbox ? "none" : "block";
      if ($("voTtPrivacy")) $("voTtPrivacy").required = !isInbox;
    });

    const updateCommercialUi = () => {
      const on = Boolean($("voTtCommercialToggle")?.checked);
      const opts = $("voTtCommercialOpts");
      const org = Boolean($("voTtBrandOrganic")?.checked);
      const branded = Boolean($("voTtBrandContent")?.checked);
      const note = $("voTtCommercialNote");
      const decl = $("voTtDeclaration");
      const priv = $("voTtPrivacy");
      if (opts) opts.style.display = on ? "flex" : "none";
      if (priv) {
        const selfOpt = Array.from(priv.options).find((o) => o.value === "SELF_ONLY");
        if (selfOpt) {
          selfOpt.disabled = on && branded;
          if (on && branded && priv.value === "SELF_ONLY") priv.value = "";
        }
      }
      if (note) {
        if (!on) note.textContent = "";
        else if (branded) note.textContent = "Your photo/video will be labeled as 'Paid partnership'. Branded content cannot be set to Private (Only me).";
        else if (org) note.textContent = "Your photo/video will be labeled as 'Promotional content'.";
        else note.textContent = "Select at least one option ('Your brand' or 'Branded content') to disclose commercial content.";
      }
      if (decl) {
        decl.innerHTML =
          on && branded
            ? `By posting, you agree to TikTok's <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:underline">Branded Content Policy</a> and <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:underline">Music Usage Confirmation</a>.`
            : `By posting, you agree to TikTok's <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:underline">Music Usage Confirmation</a>.`;
      }
    };
    $("voTtCommercialToggle")?.addEventListener("change", updateCommercialUi);
    $("voTtBrandOrganic")?.addEventListener("change", updateCommercialUi);
    $("voTtBrandContent")?.addEventListener("change", updateCommercialUi);

    $("voTtDirectPostForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const postMode = $("voTtPostMode")?.value || "DIRECT_POST";
      const privacy = $("voTtPrivacy")?.value || "";
      const commercialOn = Boolean($("voTtCommercialToggle")?.checked);
      const brandOrg = Boolean($("voTtBrandOrganic")?.checked);
      const brandContent = Boolean($("voTtBrandContent")?.checked);
      const outEl = $("voTtPublishResult");
      const btn = $("voTtSubmitBtn");

      if (postMode === "DIRECT_POST" && !privacy) {
        if (outEl) outEl.innerHTML = `<span style="color:#dc2626">⚠ Pilih Privacy Level terlebih dahulu.</span>`;
        return;
      }
      if (postMode === "DIRECT_POST" && commercialOn && !brandOrg && !brandContent) {
        if (outEl) outEl.innerHTML = `<span style="color:#dc2626">⚠ Pilih "Your brand" atau "Branded content" untuk konten komersial.</span>`;
        return;
      }

      if (btn) { btn.disabled = true; btn.textContent = "⏳ Mengirim ke TikTok..."; }
      if (outEl) outEl.innerHTML = `<span style="color:#0369a1">⏳ Initializing TikTok Content Posting API...</span>`;

      try {
        const { data, error } = await client().functions.invoke("ai-office-agent", {
          body: {
            action: "tiktok_direct_post",
            video_url: $("voTtVideoSelect")?.value,
            title: $("voTtCaption")?.value,
            privacy_level: privacy,
            post_mode: postMode,
            allow_comment: Boolean($("voTtAllowComment")?.checked),
            allow_duet: Boolean($("voTtAllowDuet")?.checked),
            allow_stitch: Boolean($("voTtAllowStitch")?.checked),
            brand_organic: commercialOn && brandOrg,
            brand_content: commercialOn && brandContent,
          },
        });
        if (error) throw error;
        if (!data?.ok) {
          if (outEl) outEl.innerHTML = `<span style="color:#dc2626">✖ ${esc(data?.detail || data?.error || "Gagal kirim ke TikTok")}</span>`;
          return;
        }
        const pubId = data.external_id || "";
        if (outEl) outEl.innerHTML = `<span style="color:#0369a1">⏳ Uploaded (ID: ${esc(pubId)}) — memeriksa status pemrosesan TikTok...</span>`;

        // Poll TikTok publish status up to 10 times so reviewers see live PROCESSING -> PUBLISH_COMPLETE
        for (let i = 0; i < 10 && pubId; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          const { data: st } = await client().functions.invoke("ai-office-agent", {
            body: { action: "tiktok_publish_status", publish_id: pubId },
          });
          if (!st?.ok) break;
          const s = String(st.status || "");
          if (s === "PUBLISH_COMPLETE" || s === "SEND_TO_USER_INBOX") {
            if (outEl) {
              outEl.innerHTML = `<span style="color:#16a34a">✅ ${esc(s)} — Video telah berhasil diterima TikTok!</span>`;
            }
            setStatus(`TikTok publish sukses: ${s}`, "success");
            break;
          }
          if (s === "FAILED") {
            if (outEl) outEl.innerHTML = `<span style="color:#dc2626">✖ FAILED: ${esc(st.fail_reason || "Unknown")}</span>`;
            break;
          }
          if (outEl) outEl.innerHTML = `<span style="color:#0369a1">⏳ TikTok Status: ${esc(s)}...</span>`;
        }
      } catch (err) {
        if (outEl) outEl.innerHTML = `<span style="color:#dc2626">✖ ${esc(err?.message || err)}</span>`;
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "🚀 Publish to TikTok"; }
      }
    });
  }

  async function handleTikTokOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const st = params.get("state") || "";
    const err = params.get("error");
    if (!st.startsWith("pilark_tt_") && !code) return;
    if (!st.startsWith("pilark_tt_")) return;

    // Clean OAuth parameters from URL bar cleanly
    window.history.replaceState({}, document.title, window.location.pathname);
    showTab("social");
    state.tiktokStudioOpen = true;

    if (err) {
      setStatus(`Otorisasi TikTok dibatalkan: ${params.get("error_description") || err}`, "error");
      return;
    }
    if (!code || !client()) return;

    setStatus("Menyelesaikan otorisasi TikTok Login Kit...", "");
    try {
      const { data, error } = await client().functions.invoke("ai-office-agent", {
        body: {
          action: "tiktok_oauth_exchange",
          code,
          redirect_uri: `${window.location.origin}/admin.html`,
        },
      });
      if (error) throw error;
      if (!data?.ok) {
        setStatus("Gagal menghubungkan TikTok: " + (data?.error || "Unknown error"), "error");
        return;
      }
      if (data.connectors) state.socialConnectors = data.connectors;
      setStatus(`✓ TikTok @${data.creator?.username || "pilark.composites"} berhasil terhubung via Login Kit!`, "success");
      renderMayaAutopilot();
      await loadTikTokCreatorInfo();
    } catch (ex) {
      setStatus("Gagal tukar token TikTok: " + (ex?.message || ex), "error");
    }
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
    await handleTikTokOAuthReturn();
    if (state.activeTab === "command") await loadThreadMessages();
    if (state.activeTab === "social") renderSocialStudio();
  };
})();
