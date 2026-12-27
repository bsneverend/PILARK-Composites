// ============================================================================
// PILARK Admin CMS & ERP — Live Real-Time Notification Center
// Aggregates real events from Supabase:
//   1. Live Chat (chat_messages / chat_conversations)
//   2. WhatsApp Center (whatsapp_messages / whatsapp_conversations)
//   3. Expense Center & PRF (employee_reimbursement_wa_logs, payment_request_forms)
//   4. Sales Prospects (sales_prospect_candidates, sales_opportunities)
//   5. Upcoming Meetings synced to the logged-in user's email
// ============================================================================
(function () {
  const SEEN_KEY = "pilark_notif_seen_at_v1";
  const POLL_MS = 25000;
  let allItems = [];
  let activeFilter = "all";
  let isOpen = false;
  let pollTimer = null;

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function getSeenAt() {
    try {
      const v = localStorage.getItem(SEEN_KEY);
      if (v) return Number(v) || 0;
    } catch (_) {}
    // Default first-visit window: show last 24h items as unread once
    return Date.now() - 24 * 3600 * 1000;
  }

  function setSeenAt(ts) {
    try {
      localStorage.setItem(SEEN_KEY, String(ts));
    } catch (_) {}
  }

  function relTime(iso) {
    if (!iso) return "";
    const d = new Date(iso).getTime();
    if (!Number.isFinite(d)) return "";
    const diff = Date.now() - d;
    if (diff < 0) {
      const mins = Math.round(Math.abs(diff) / 60000);
      if (mins < 60) return `${mins} mnt lagi`;
      const hrs = Math.round(mins / 60);
      if (hrs < 48) return `${hrs} jam lagi`;
      return new Date(d).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
    }
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return "Baru saja";
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m lalu`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}j lalu`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day}h lalu`;
    return new Date(d).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
  }

  function fmtIdr(val) {
    const n = Number(val || 0);
    if (!n) return "";
    return "Rp" + n.toLocaleString("id-ID");
  }

  function bellSvg() {
    return '<svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
  }

  function navigateToView(viewName) {
    const link = document.querySelector(`.sidebar .side-link[data-view="${viewName}"]`);
    if (link) link.click();
  }

  function buildUI() {
    if (document.getElementById("pilarkNotifPanel")) return;

    // 1. Desktop Bell Button inside .topbar (next to Refresh Data)
    const topbar = document.querySelector("#adminApp .topbar");
    const topbarAction = document.getElementById("topbarAction");
    if (topbar && topbarAction && !topbar.querySelector(".topbar-right-actions")) {
      const wrap = document.createElement("div");
      wrap.className = "topbar-right-actions";
      topbar.insertBefore(wrap, topbarAction);
      const deskBtn = document.createElement("button");
      deskBtn.type = "button";
      deskBtn.className = "pilark-notif-btn";
      deskBtn.setAttribute("aria-label", "Notifikasi");
      deskBtn.setAttribute("data-notif-trigger", "desktop");
      deskBtn.innerHTML = `${bellSvg()}<span class="pilark-notif-badge" data-notif-badge hidden>0</span>`;
      deskBtn.addEventListener("click", togglePanel);
      wrap.appendChild(deskBtn);
      wrap.appendChild(topbarAction);
    }

    // 2. Mobile Bell Button pinned top-right inside dark header (.sidebar)
    const sidebar = document.querySelector("#adminApp .sidebar");
    if (sidebar && !sidebar.querySelector(".mobile-notif-slot")) {
      const slot = document.createElement("div");
      slot.className = "mobile-notif-slot";
      const mobBtn = document.createElement("button");
      mobBtn.type = "button";
      mobBtn.className = "pilark-notif-btn";
      mobBtn.setAttribute("aria-label", "Notifikasi");
      mobBtn.setAttribute("data-notif-trigger", "mobile");
      mobBtn.innerHTML = `${bellSvg()}<span class="pilark-notif-badge" data-notif-badge hidden>0</span>`;
      mobBtn.addEventListener("click", togglePanel);
      slot.appendChild(mobBtn);
      sidebar.appendChild(slot);
    }

    // 3. Shared Backdrop + Notification Panel (Dropdown on desktop, Bottom Sheet on mobile)
    const backdrop = document.createElement("div");
    backdrop.id = "pilarkNotifBackdrop";
    backdrop.className = "pilark-notif-backdrop";
    backdrop.addEventListener("click", closePanel);

    const panel = document.createElement("aside");
    panel.id = "pilarkNotifPanel";
    panel.className = "pilark-notif-panel";
    panel.setAttribute("aria-label", "Pusat Notifikasi PILARK");
    panel.innerHTML = `
      <div class="pilark-notif-head">
        <div class="pilark-notif-title">
          <span class="pilark-notif-live-dot" aria-hidden="true"></span>
          <b>Notifications</b>
        </div>
        <div class="pilark-notif-head-btns">
          <button type="button" class="pilark-notif-mark-btn" id="pilarkNotifMarkRead">Tandai dibaca</button>
          <button type="button" class="pilark-notif-close" id="pilarkNotifCloseBtn" aria-label="Tutup">×</button>
        </div>
      </div>
      <div class="pilark-notif-filters" role="group" aria-label="Filter notifikasi">
        <button type="button" class="pilark-notif-pill active" data-nfilter="all">Semua</button>
        <button type="button" class="pilark-notif-pill" data-nfilter="chat">Chat / WA</button>
        <button type="button" class="pilark-notif-pill" data-nfilter="expense">Expense / PRF</button>
        <button type="button" class="pilark-notif-pill" data-nfilter="prospect">Prospek</button>
        <button type="button" class="pilark-notif-pill" data-nfilter="meeting">Meeting</button>
      </div>
      <div class="pilark-notif-list" id="pilarkNotifList">
        <div class="pilark-notif-empty">Memuat notifikasi live…</div>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(panel);

    panel.querySelector("#pilarkNotifCloseBtn")?.addEventListener("click", closePanel);
    panel.querySelector("#pilarkNotifMarkRead")?.addEventListener("click", () => {
      setSeenAt(Date.now());
      renderList();
      updateBadges();
    });
    panel.querySelectorAll("[data-nfilter]").forEach((pill) => {
      pill.addEventListener("click", () => {
        activeFilter = pill.dataset.nfilter || "all";
        panel.querySelectorAll("[data-nfilter]").forEach((p) => p.classList.toggle("active", p === pill));
        renderList();
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen) closePanel();
    });
  }

  function openPanel() {
    isOpen = true;
    document.getElementById("pilarkNotifBackdrop")?.classList.add("open");
    document.getElementById("pilarkNotifPanel")?.classList.add("open");
    fetchNotifications();
  }

  function closePanel() {
    isOpen = false;
    document.getElementById("pilarkNotifBackdrop")?.classList.remove("open");
    document.getElementById("pilarkNotifPanel")?.classList.remove("open");
  }

  function togglePanel() {
    if (isOpen) closePanel();
    else openPanel();
  }

  function updateBadges() {
    const seenAt = getSeenAt();
    const unread = allItems.filter((it) => {
      if (it.category === "meeting") return it.isUpcomingSoon;
      return it.ts > seenAt;
    }).length;

    document.querySelectorAll("[data-notif-badge]").forEach((el) => {
      el.hidden = unread <= 0;
      el.textContent = unread > 99 ? "99+" : String(unread);
    });
  }

  function renderList() {
    const listEl = document.getElementById("pilarkNotifList");
    if (!listEl) return;
    const seenAt = getSeenAt();
    const filtered = activeFilter === "all" ? allItems : allItems.filter((it) => it.category === activeFilter);

    if (!filtered.length) {
      listEl.innerHTML = `<div class="pilark-notif-empty">Belum ada notifikasi pada kategori ini.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((it) => {
        const isUnread = it.category === "meeting" ? it.isUpcomingSoon : it.ts > seenAt;
        return `
          <button type="button" class="pilark-notif-item${isUnread ? " is-unread" : ""}" data-nview="${esc(it.view)}">
            <span class="pilark-notif-ico cat-${esc(it.category)}" aria-hidden="true">${it.icon}</span>
            <span class="pilark-notif-body">
              <span class="pilark-notif-top">
                <b>${esc(it.title)}</b>
                <time>${esc(relTime(it.timeIso))}</time>
              </span>
              <p>${esc(it.detail)}</p>
              <span class="pilark-notif-tag">${esc(it.tag)}</span>
            </span>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-nview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const view = btn.dataset.nview;
        closePanel();
        if (view) navigateToView(view);
      });
    });
  }

  async function fetchNotifications() {
    const client = window.PILARK_CMS?.client;
    if (!client) return;
    let userEmail = "";
    try {
      const { data: { session } } = await client.auth.getSession();
      if (!session) return;
      userEmail = String(session.user?.email || "").trim().toLowerCase();
    } catch (_) {
      return;
    }

    const collected = [];
    const safeQuery = async (promise) => {
      try {
        const res = await promise;
        return res?.data || [];
      } catch (_) {
        return [];
      }
    };

    const [waRows, chatRows, reimbRows, prfRows, prospectRows, meetingRows] = await Promise.all([
      safeQuery(
        client
          .from("whatsapp_conversations")
          .select("id, contact_name, phone_number, last_message_preview, unread_count, updated_at")
          .order("updated_at", { ascending: false })
          .limit(8),
      ),
      safeQuery(
        client
          .from("chat_conversations")
          .select("id, visitor_name, visitor_email, status, updated_at")
          .order("updated_at", { ascending: false })
          .limit(6),
      ),
      safeQuery(
        client
          .from("employee_reimbursement_wa_logs")
          .select("id, employee_name, vendor_name, total_amount, status, created_at")
          .order("created_at", { ascending: false })
          .limit(6),
      ),
      safeQuery(
        client
          .from("payment_request_forms")
          .select("id, prf_number, requester_name, vendor_name, total_amount, status, created_at")
          .order("created_at", { ascending: false })
          .limit(6),
      ),
      safeQuery(
        client
          .from("sales_opportunities")
          .select("id, title, stage, expected_revenue, probability, updated_at")
          .order("updated_at", { ascending: false })
          .limit(6),
      ),
      safeQuery(
        client
          .from("company_meeting_schedules")
          .select("id, title, meeting_at, location, participants, attendee_emails, status")
          .eq("status", "scheduled")
          .gte("meeting_at", new Date(Date.now() - 2 * 3600 * 1000).toISOString())
          .order("meeting_at", { ascending: true })
          .limit(8),
      ),
    ]);

    for (const w of waRows) {
      const ts = new Date(w.updated_at || 0).getTime();
      collected.push({
        id: `wa-${w.id}`,
        category: "chat",
        icon: "💬",
        tag: w.unread_count > 0 ? `WhatsApp · ${w.unread_count} baru` : "WhatsApp Center",
        title: w.contact_name || w.phone_number || "WhatsApp Contact",
        detail: w.last_message_preview || "Pesan baru di WhatsApp Center.",
        timeIso: w.updated_at,
        ts,
        view: "whatsapp",
      });
    }

    for (const c of chatRows) {
      const ts = new Date(c.updated_at || 0).getTime();
      collected.push({
        id: `chat-${c.id}`,
        category: "chat",
        icon: "🌐",
        tag: `Live Chat · ${c.status || "open"}`,
        title: c.visitor_name || c.visitor_email || "Website Visitor",
        detail: c.visitor_email ? `Percakapan aktif dari ${c.visitor_email}` : "Percakapan baru di Live Chat website.",
        timeIso: c.updated_at,
        ts,
        view: "chat",
      });
    }

    for (const r of reimbRows) {
      const ts = new Date(r.created_at || 0).getTime();
      collected.push({
        id: `reimb-${r.id}`,
        category: "expense",
        icon: "🧾",
        tag: `Reimburse · ${r.status || "baru"}`,
        title: `${r.employee_name || "Karyawan"} ${fmtIdr(r.total_amount)}`.trim(),
        detail: r.vendor_name ? `Pengajuan reimburse ke ${r.vendor_name}` : "Pengajuan reimburse baru masuk.",
        timeIso: r.created_at,
        ts,
        view: "transaction-input",
      });
    }

    for (const p of prfRows) {
      const ts = new Date(p.created_at || 0).getTime();
      collected.push({
        id: `prf-${p.id}`,
        category: "expense",
        icon: "📑",
        tag: `PRF · ${p.status || "draft"}`,
        title: `${p.prf_number || "Payment Request"} ${fmtIdr(p.total_amount)}`.trim(),
        detail: `${p.requester_name || "Tim"} → ${p.vendor_name || "Vendor"}`,
        timeIso: p.created_at,
        ts,
        view: "transaction-input",
      });
    }

    for (const o of prospectRows) {
      const ts = new Date(o.updated_at || 0).getTime();
      collected.push({
        id: `opp-${o.id}`,
        category: "prospect",
        icon: "🎯",
        tag: `Prospek · ${o.stage || "Update"}`,
        title: o.title || "Prospek Penjualan",
        detail: [fmtIdr(o.expected_revenue), o.probability != null ? `Prob ${o.probability}%` : ""].filter(Boolean).join(" · ") || "Pembaruan prospek terbaru di Sales CRM.",
        timeIso: o.updated_at,
        ts,
        view: "sales",
      });
    }

    for (const m of meetingRows) {
      const emails = Array.isArray(m.attendee_emails) ? m.attendee_emails.map((e) => String(e || "").toLowerCase()) : [];
      const isMine = !userEmail || !emails.length || emails.includes(userEmail);
      if (!isMine) continue;
      const mTs = new Date(m.meeting_at || 0).getTime();
      const diff = mTs - Date.now();
      collected.push({
        id: `meet-${m.id}`,
        category: "meeting",
        icon: "📅",
        tag: "Jadwal Meeting",
        title: m.title || "Meeting PILARK",
        detail: [m.location, m.participants].filter(Boolean).join(" · ") || "Rapat terjadwal.",
        timeIso: m.meeting_at,
        ts: mTs,
        isUpcomingSoon: diff > -3600 * 1000 && diff < 24 * 3600 * 1000,
        view: "virtual-office",
      });
    }

    // Sort upcoming meetings first, then newest activity
    collected.sort((a, b) => {
      if (a.category === "meeting" && a.isUpcomingSoon && !(b.category === "meeting" && b.isUpcomingSoon)) return -1;
      if (b.category === "meeting" && b.isUpcomingSoon && !(a.category === "meeting" && a.isUpcomingSoon)) return 1;
      return (b.ts || 0) - (a.ts || 0);
    });

    allItems = collected.slice(0, 40);
    updateBadges();
    if (isOpen) renderList();
  }

  const VAPID_PUBLIC_KEY = "BGifiScmF3izPnYyXRUukatrSsRy5gP5UaqsI3u-YqxTxTqlUeYy4Gvtn4f3yU-PabKNuI2-8h0JEDkGVWcclKg";

  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function setFeedback(msg, kind) {
    const fb = document.getElementById("settingsPushFeedback");
    if (!fb) return;
    if (!msg) {
      fb.hidden = true;
      fb.textContent = "";
      fb.className = "notif-settings-feedback";
      return;
    }
    fb.hidden = false;
    fb.textContent = msg;
    fb.className = "notif-settings-feedback" + (kind ? ` is-${kind}` : "");
  }

  async function syncPushSettingsState() {
    const badge = document.getElementById("settingsPushStatusBadge");
    const txt = document.getElementById("settingsPushStatusText");
    const enableBtn = document.getElementById("settingsPushEnableBtn");
    const testBtn = document.getElementById("settingsPushTestBtn");
    if (!badge || !txt || !enableBtn || !testBtn) return;

    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      badge.textContent = "UNSUPPORTED";
      badge.className = "notif-status-pill is-denied";
      txt.textContent = "Browser atau perangkat ini belum mendukung Web Push notification.";
      enableBtn.disabled = true;
      testBtn.disabled = true;
      return;
    }

    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === "granted") {
        badge.textContent = "AKTIF";
        badge.className = "notif-status-pill is-enabled";
        txt.textContent = "Push notification aktif di perangkat ini. Anda akan menerima alert real-time.";
        enableBtn.textContent = "Matikan Notifikasi Push";
        enableBtn.classList.add("is-disable");
        enableBtn.dataset.mode = "disable";
        enableBtn.disabled = false;
        testBtn.disabled = false;
      } else if (Notification.permission === "denied") {
        badge.textContent = "DIBLOKIR";
        badge.className = "notif-status-pill is-denied";
        txt.textContent = "Izin notifikasi diblokir di pengaturan browser/HP. Aktifkan kembali dari Pengaturan perangkat.";
        enableBtn.textContent = "Cek Izin Notifikasi";
        enableBtn.classList.remove("is-disable");
        enableBtn.dataset.mode = "enable";
        enableBtn.disabled = false;
        testBtn.disabled = true;
      } else {
        badge.textContent = "NONAKTIF";
        badge.className = "notif-status-pill";
        txt.textContent = "Belum aktif di perangkat ini. Klik tombol di bawah untuk mengaktifkan Push Notification.";
        enableBtn.textContent = "Aktifkan Notifikasi Push";
        enableBtn.classList.remove("is-disable");
        enableBtn.dataset.mode = "enable";
        enableBtn.disabled = false;
        testBtn.disabled = true;
      }
    } catch (_) {
      badge.textContent = "ERROR";
      badge.className = "notif-status-pill is-denied";
      txt.textContent = "Gagal memeriksa status service worker / push notification.";
      testBtn.disabled = true;
    }
  }

  function withTimeout(promise, ms, msg) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(msg)), ms);
      Promise.resolve(promise).then(
        (v) => { clearTimeout(t); resolve(v); },
        (e) => { clearTimeout(t); reject(e); },
      );
    });
  }

  async function ensureServiceWorkerReady() {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      reg = await navigator.serviceWorker.register("/sw-admin.js", { scope: "/" });
    }
    return withTimeout(
      navigator.serviceWorker.ready,
      8000,
      "Service worker belum siap. Coba tutup & buka ulang aplikasi.",
    );
  }

  async function handleEnableToggle() {
    const enableBtn = document.getElementById("settingsPushEnableBtn");
    const client = window.PILARK_CMS?.client;
    if (!enableBtn || !client) return;

    if (enableBtn.dataset.mode === "disable") {
      enableBtn.disabled = true;
      enableBtn.textContent = "Menonaktifkan…";
      try {
        const { data: { session } } = await client.auth.getSession();
        const reg = await ensureServiceWorkerReady();
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe();
          if (session) {
            await client.from("push_subscriptions").update({ is_active: false, updated_at: new Date().toISOString() }).eq("endpoint", endpoint);
          }
        }
        setFeedback("Notifikasi push dinonaktifkan di perangkat ini.", "ok");
      } catch (err) {
        setFeedback("Gagal menonaktifkan push: " + (err?.message || "unknown"), "err");
      } finally {
        await syncPushSettingsState();
      }
      return;
    }

    // IMPORTANT for Android Chrome / Samsung Internet:
    // Request permission SYNCHRONOUSLY inside the user click gesture before any `await`!
    enableBtn.disabled = true;
    enableBtn.textContent = "Meminta izin…";
    let permPromise = null;
    if (Notification.permission === "default") {
      try {
        permPromise = Notification.requestPermission();
      } catch (err) {
        setFeedback("Browser menolak permintaan izin notifikasi.", "err");
        await syncPushSettingsState();
        return;
      }
    }

    try {
      const perm = permPromise
        ? await withTimeout(permPromise, 15000, "Dialog izin tidak merespons. Cek Pengaturan Aplikasi > Notifikasi di HP Anda.")
        : Notification.permission;

      if (perm !== "granted") {
        setFeedback("Izin notifikasi belum diberikan. Pastikan notifikasi browser/aplikasi diizinkan di Pengaturan HP.", "err");
        await syncPushSettingsState();
        return;
      }

      const { data: { session } } = await client.auth.getSession();
      if (!session) {
        setFeedback("Silakan login terlebih dahulu.", "err");
        return;
      }

      enableBtn.textContent = "Menghubungkan…";
      const reg = await ensureServiceWorkerReady();
      const sub = await withTimeout(
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        }),
        12000,
        "Gagal mendaftarkan perangkat ke layanan push (timeout). Pastikan koneksi internet stabil.",
      );
      const json = sub.toJSON();
      await client.from("push_subscriptions").upsert(
        {
          user_id: session.user.id,
          user_email: String(session.user.email || "").toLowerCase(),
          endpoint: json.endpoint,
          p256dh: json.keys?.p256dh || "",
          auth: json.keys?.auth || "",
          user_agent: navigator.userAgent.slice(0, 240),
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
      );
      setFeedback("✓ Push notification berhasil diaktifkan di perangkat ini!", "ok");
    } catch (err) {
      setFeedback("Gagal mengaktifkan push: " + (err?.message || "unknown"), "err");
    } finally {
      await syncPushSettingsState();
    }
  }

  async function handleTestPush() {
    const testBtn = document.getElementById("settingsPushTestBtn");
    const client = window.PILARK_CMS?.client;
    if (!testBtn || !client) return;

    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      setFeedback("Silakan login terlebih dahulu.", "err");
      return;
    }

    testBtn.disabled = true;
    testBtn.textContent = "Mengirim…";
    try {
      const fnUrl = (window.PILARK_SUPABASE_URL || "https://seelqcgjfuuwurslwtgf.supabase.co") + "/functions/v1/send-push";
      const res = await fetch(fnUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      });
      const out = await res.json().catch(() => ({}));
      if (out.ok) setFeedback("✓ Tes push berhasil dikirim ke perangkat Anda!", "ok");
      else setFeedback(out.error || "Gagal kirim tes push.", "err");
    } catch (_) {
      setFeedback("Gagal kirim tes push.", "err");
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = "Kirim Tes Push";
    }
  }

  function init() {
    buildUI();
    document.getElementById("settingsPushEnableBtn")?.addEventListener("click", handleEnableToggle);
    document.getElementById("settingsPushTestBtn")?.addEventListener("click", handleTestPush);
    document.querySelector('.sidebar .side-link[data-view="notifications"]')?.addEventListener("click", () => {
      syncPushSettingsState();
    });
    syncPushSettingsState();
    fetchNotifications();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") fetchNotifications();
    }, POLL_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") fetchNotifications();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
