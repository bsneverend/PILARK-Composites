(function () {
  const LIVE_STORAGE_KEY = "pilarkLiveChatSessionV1";
  const WA_STORAGE_KEY = "pilarkWaWebSessionV1";
  const WA_NUMBER = "6285607976800";
  const DEFAULT_SB_URL = "https://seelqcgjfuuwurslwtgf.supabase.co";
  const DEFAULT_SB_ANON = "sb_publishable_iFMv_9Lnt1q4YmW2Fys_lw_Xc4K-oMH";
  const WA_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.6 5.95L0 24l6.33-1.66a11.88 11.88 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.87 9.87 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.91-9.89 2.65 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.89-9.89 9.89Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';

  let activeTab = "whatsapp"; // "whatsapp" | "live"
  let liveSession = null;
  let waSession = null;
  let pollTimer = null;
  let lastLiveSig = "";
  let lastWaSig = "";

  const $ = (id) => document.getElementById(id);

  function getSbConfig() {
    const cfg = window.PILARK_SUPABASE_CONFIG || {};
    return {
      url: cfg.url || DEFAULT_SB_URL,
      anonKey: cfg.anonKey || DEFAULT_SB_ANON,
    };
  }

  async function callLiveRpc(fnName, params) {
    const { url, anonKey } = getSbConfig();
    const res = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify(params || {}),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    if (!res.ok) {
      throw new Error((data && (data.message || data.error || data.hint)) || `Request failed (${res.status})`);
    }
    return data;
  }

  async function callWaWeb(action, params) {
    const { url, anonKey } = getSbConfig();
    const res = await fetch(`${url}/functions/v1/whatsapp-web-chat`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(params || {}) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      throw new Error(data?.error || `WhatsApp web chat error (${res.status})`);
    }
    return data;
  }

  function loadJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
  }

  function saveJson(key, val) {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function esc(v) {
    return String(v || "").replace(/[&<>"']/g, (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[s],
    );
  }

  function cleanText(v) {
    return String(v || "")
      .replace(/\r\n/g, "\n")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\*{2,3}([^*\n]+?)\*{2,3}/g, "$1")
      .replace(/\*\*/g, "")
      .replace(/__([^_\n]+?)__/g, "$1")
      .replace(/(^|[\s([{"'])\*([^*\n]+?)\*(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
      .replace(/(^|[\s([{"'])_([^_\n]+?)_(?=[\s.,;:!?)\]}"']|$)/g, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/^[ \t]*[-*][ \t]+/gm, "• ")
      .replace(/\s*\((?:RAMA|ARIA|NADIA|SINTA|BIMA|CLARA|GALIH|DARA|MAYA|KAI)\)\s*/gi, (m) =>
        m.startsWith(" ") && m.endsWith(" ") ? " " : "",
      )
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ +([.,;:!?])/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function fmt(t) {
    try {
      return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(t));
    } catch {
      return "";
    }
  }

  function buildWaDeepLink(msg) {
    const text = String(msg || "").trim() || "Halo PILARK Composites, saya ingin konsultasi mengenai produk GFRP/FRP.";
    return `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(text)}`;
  }

  function updateExternalWaLinks(msg) {
    const href = buildWaDeepLink(msg);
    if ($("waPanelAppLink")) $("waPanelAppLink").href = href;
    if ($("waFooterAppLink")) $("waFooterAppLink").href = href;
  }

  function scrollBody(bodyId) {
    const scroller = $(bodyId);
    if (!scroller) return;
    const jump = () => { scroller.scrollTop = scroller.scrollHeight; };
    requestAnimationFrame(() => { jump(); requestAnimationFrame(jump); });
  }

  function ensureWidgetDom() {
    if (!$("whatsappFab")) {
      const fab = document.createElement("button");
      fab.id = "whatsappFab";
      fab.type = "button";
      fab.className = "whatsapp-fab";
      fab.setAttribute("aria-label", "Chat dengan PILARK Composites");
      fab.innerHTML = `${WA_SVG}<b>WhatsApp</b>`;
      document.body.appendChild(fab);
    }

    let panel = $("liveChatPanel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "liveChatPanel";
      panel.hidden = true;
      document.body.appendChild(panel);
    }

    panel.className = "live-chat-panel wa-chat-panel";
    panel.innerHTML = `
      <div id="pilarkChatHead" class="live-chat-head wa-chat-head">
        <div class="wa-head-brand">
          <div id="pilarkHeadAvatar" class="wa-head-avatar">${WA_SVG}<span class="wa-online-dot"></span></div>
          <div>
            <b>PILARK Composites</b>
            <small id="pilarkHeadSub">WhatsApp Center · +62 856-0797-6800</small>
          </div>
        </div>
        <div class="wa-head-actions">
          <a id="waPanelAppLink" class="wa-head-ext" href="${buildWaDeepLink()}" target="_blank" rel="noopener" title="Buka di aplikasi WhatsApp HP">App WA ↗</a>
          <button id="liveChatClose" class="wa-head-close" type="button" aria-label="Tutup chat">×</button>
        </div>
      </div>

      <div class="wa-channel-tabs" role="tablist" aria-label="Pilih saluran chat">
        <button id="tabWaChat" type="button" role="tab" class="wa-channel-tab active" aria-selected="true">${WA_SVG}<span>WhatsApp Chat</span></button>
        <button id="tabLiveChat" type="button" role="tab" class="wa-channel-tab" aria-selected="false"><span>💬</span><span>Live Chat</span></button>
      </div>

      <!-- PANE 1: WHATSAPP CHAT (routed directly to WhatsApp Center) -->
      <div id="paneWaChat" class="wa-pane">
        <div id="waChatBody" class="live-chat-body wa-chat-body">
          <div class="wa-welcome-bubble">
            <b>PILARK WhatsApp Center</b>
            <p id="waWelcomeText">Halo! 👋 Pesan di tab ini langsung masuk ke <strong>WhatsApp Center PILARK</strong> (+62 856-0797-6800). Ketik langsung dari web &amp; terima balasan di sini.</p>
            <small>Terhubung langsung ke WhatsApp Center</small>
          </div>
          <form id="waLeadForm" class="chat-lead wa-lead-card">
            <label>Nama / Perusahaan
              <input id="waVisitorName" maxlength="120" required placeholder="Contoh: Budi — PT Karya">
            </label>
            <label>Nomor WhatsApp Anda
              <input id="waVisitorPhone" type="tel" maxlength="20" required placeholder="Contoh: 081234567890">
            </label>
            <label>Pesan Anda
              <textarea id="waFirstMessage" rows="2" maxlength="4000" required placeholder="Tulis pertanyaan atau produk yang ingin ditanyakan…"></textarea>
            </label>
            <button type="submit" class="wa-start-btn">${WA_SVG}<span>Kirim ke WhatsApp Center →</span></button>
            <div id="waLeadStatus" class="chat-status"></div>
          </form>
          <div id="waChatMessages" class="chat-messages wa-msg-list"></div>
        </div>
        <form id="waChatComposer" class="chat-composer wa-chat-composer" hidden>
          <input id="waChatMessage" maxlength="4000" autocomplete="off" placeholder="Ketik pesan WhatsApp…">
          <button type="submit" aria-label="Kirim pesan WhatsApp">➤</button>
        </form>
        <div class="wa-chat-foot">
          <span>Masuk ke WhatsApp Center · </span>
          <a id="waFooterAppLink" href="${buildWaDeepLink()}" target="_blank" rel="noopener">Lanjut di App WA HP ↗</a>
        </div>
      </div>

      <!-- PANE 2: LIVE CHAT (routed directly to Admin Live Chat + AI Virtual Office 24/7) -->
      <div id="paneLiveChat" class="wa-pane" hidden>
        <div id="liveChatBody" class="live-chat-body live-pane-body">
          <div class="chat-intro">
            <div class="chat-avatar">P</div>
            <div>
              <b>PILARK Web Live Chat</b>
              <p id="chatWelcome">Halo! Silakan mulai percakapan langsung tanpa nomor WhatsApp — tim &amp; asisten 24/7 kami siap membantu.</p>
            </div>
          </div>
          <form id="chatLead" class="chat-lead">
            <label>Nama Anda
              <input id="chatName" maxlength="120" required placeholder="Masukkan nama Anda">
            </label>
            <label>Email <span>(opsional)</span>
              <input id="chatEmail" type="email" maxlength="180" placeholder="anda@perusahaan.com">
            </label>
            <label>Pesan Anda
              <textarea id="liveFirstMessage" rows="2" maxlength="4000" required placeholder="Tulis pesan Anda…"></textarea>
            </label>
            <button type="submit">Kirim Live Chat →</button>
            <div id="chatLeadStatus" class="chat-status"></div>
          </form>
          <div id="chatMessages" class="chat-messages"></div>
        </div>
        <form id="chatComposer" class="chat-composer" hidden>
          <input id="chatMessage" maxlength="4000" autocomplete="off" placeholder="Ketik balasan Live Chat…">
          <button type="submit" aria-label="Kirim Live Chat">↑</button>
        </form>
      </div>
    `;
  }

  function switchTab(tab, prefill) {
    activeTab = tab === "live" ? "live" : "whatsapp";
    const isWa = activeTab === "whatsapp";

    $("tabWaChat")?.classList.toggle("active", isWa);
    $("tabWaChat")?.setAttribute("aria-selected", String(isWa));
    $("tabLiveChat")?.classList.toggle("active", !isWa);
    $("tabLiveChat")?.setAttribute("aria-selected", String(!isWa));

    if ($("paneWaChat")) $("paneWaChat").hidden = !isWa;
    if ($("paneLiveChat")) $("paneLiveChat").hidden = isWa;

    const head = $("pilarkChatHead");
    const sub = $("pilarkHeadSub");
    const appLink = $("waPanelAppLink");
    if (head) head.classList.toggle("is-live-theme", !isWa);
    if (sub) {
      sub.textContent = isWa
        ? "WhatsApp Center · +62 856-0797-6800"
        : "Web Live Chat · Online 24/7";
    }
    if (appLink) appLink.hidden = !isWa;

    if (prefill) {
      const msg = String(prefill).trim();
      updateExternalWaLinks(msg);
      if (isWa) {
        if (waSession) {
          const inp = $("waChatMessage");
          if (inp && !inp.value.trim()) inp.value = msg;
        } else {
          const first = $("waFirstMessage");
          if (first) first.value = msg;
        }
      } else {
        if (liveSession) {
          const inp = $("chatMessage");
          if (inp && !inp.value.trim()) inp.value = msg;
        } else {
          const first = $("liveFirstMessage");
          if (first) first.value = msg;
        }
      }
    }

    if (isWa && waSession) {
      renderWaMessages();
      scrollBody("waChatBody");
    } else if (!isWa && liveSession) {
      renderLiveMessages();
      scrollBody("liveChatBody");
    }
  }

  function setOpen(isOpen, { tab, prefill } = {}) {
    const panel = $("liveChatPanel");
    const fab = $("whatsappFab");
    if (!panel) return;
    panel.hidden = !isOpen;
    if (fab) fab.hidden = isOpen;

    if (isOpen) {
      switchTab(tab || activeTab, prefill || "");
      setTimeout(() => {
        if (activeTab === "whatsapp") {
          (waSession ? $("waChatMessage") : $("waVisitorName"))?.focus();
        } else {
          (liveSession ? $("chatMessage") : $("chatName"))?.focus();
        }
      }, 60);
    }
  }

  async function renderWaMessages() {
    const box = $("waChatMessages");
    if (!box || !waSession) return;
    try {
      const res = await callWaWeb("messages", {
        conversation_id: waSession.conversation_id,
        session_token: waSession.session_token,
      });
      const rows = Array.isArray(res.messages) ? res.messages : [];
      const sig = JSON.stringify(rows);
      if (sig === lastWaSig) return;
      lastWaSig = sig;
      box.innerHTML = rows
        .map((m) => {
          // Inbound in WhatsApp Center = sent by website visitor (right side green bubble)
          const isVisitor = m.direction === "inbound";
          return (
            `<div class="chat-msg wa-bubble ${isVisitor ? "mine" : "theirs"}">` +
            `<div>${esc(cleanText(m.message_text) || `[${m.message_type || "media"}]`)}</div>` +
            `<small>${esc(fmt(m.created_at))}${isVisitor ? ' <span class="wa-ticks">✓✓</span>' : ""}</small>` +
            `</div>`
          );
        })
        .join("");
      scrollBody("waChatBody");
    } catch (err) {
      console.error("PILARK WhatsApp Web Chat load error:", err);
      if (String(err.message || "").includes("tidak valid")) {
        waSession = null;
        saveJson(WA_STORAGE_KEY, null);
        if ($("waLeadForm")) $("waLeadForm").hidden = false;
        if ($("waChatComposer")) $("waChatComposer").hidden = true;
      }
    }
  }

  async function renderLiveMessages() {
    const box = $("chatMessages");
    if (!box || !liveSession) return;
    try {
      const data = await callLiveRpc("chat_get_visitor_messages", {
        p_conversation_id: liveSession.id,
        p_visitor_token: liveSession.token,
      });
      const rows = Array.isArray(data) ? data : [];
      const sig = JSON.stringify(rows);
      if (sig === lastLiveSig) return;
      lastLiveSig = sig;
      box.innerHTML = rows
        .map(
          (m) =>
            `<div class="chat-msg ${m.sender_type === "visitor" ? "mine" : "theirs"}">` +
            `<div>${esc(cleanText(m.message))}</div>` +
            `<small>${esc(fmt(m.created_at))}</small>` +
            `</div>`,
        )
        .join("");
      scrollBody("liveChatBody");
    } catch (err) {
      console.error("PILARK Live Chat load error:", err);
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      if (waSession) renderWaMessages();
      if (liveSession) renderLiveMessages();
    }, 4000);
  }

  window.openPilarkWhatsAppChat = function (prefillMessage) {
    setOpen(true, { tab: "whatsapp", prefill: prefillMessage || "" });
  };
  window.openPilarkLiveChat = function (prefillMessage) {
    setOpen(true, { tab: "live", prefill: prefillMessage || "" });
  };

  function init() {
    ensureWidgetDom();

    $("whatsappFab")?.addEventListener("click", (e) => {
      e.preventDefault();
      setOpen(true, { tab: "whatsapp", prefill: $("whatsappFab")?.dataset.waMessage || "" });
    });

    $("liveChatOpen")?.addEventListener("click", (e) => {
      e.preventDefault();
      setOpen(true, { tab: "live" });
    });

    $("liveChatClose")?.addEventListener("click", () => setOpen(false));
    $("tabWaChat")?.addEventListener("click", () => switchTab("whatsapp"));
    $("tabLiveChat")?.addEventListener("click", () => switchTab("live"));

    // Intercept [data-wa-chat] and [data-live-chat] triggers anywhere on the page
    document.addEventListener("click", (e) => {
      const waTrigger = e.target.closest?.("[data-wa-chat]");
      if (waTrigger) {
        e.preventDefault();
        const modal = $("productModal");
        if (modal?.classList.contains("open")) {
          modal.classList.remove("open");
          document.body.classList.remove("lock");
        }
        setOpen(true, { tab: "whatsapp", prefill: waTrigger.getAttribute("data-wa-message") || "" });
        return;
      }
      const liveTrigger = e.target.closest?.("[data-live-chat]");
      if (liveTrigger) {
        e.preventDefault();
        setOpen(true, { tab: "live", prefill: liveTrigger.getAttribute("data-live-message") || "" });
      }
    });

    // TAB 1: WhatsApp Chat -> WhatsApp Center
    $("waLeadForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = ($("waVisitorName")?.value || "").trim();
      const phone = ($("waVisitorPhone")?.value || "").trim();
      const message = ($("waFirstMessage")?.value || "").trim();
      const status = $("waLeadStatus");
      if (!name) { if (status) status.textContent = "Masukkan nama Anda terlebih dahulu."; return; }
      if (!phone) { if (status) status.textContent = "Masukkan nomor WhatsApp Anda (mis. 0812xxxx)."; return; }
      if (!message) { if (status) status.textContent = "Tuliskan pesan Anda terlebih dahulu."; return; }
      if (status) status.textContent = "Mengirim ke WhatsApp Center…";
      const submit = e.currentTarget.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        updateExternalWaLinks(message);
        const res = await callWaWeb("start", { name, phone, message, page: location.href });
        waSession = {
          conversation_id: res.conversation_id,
          session_token: res.session_token,
          wa_id: res.wa_id,
          name,
        };
        saveJson(WA_STORAGE_KEY, waSession);
        $("waLeadForm").hidden = true;
        $("waChatComposer").hidden = false;
        if ($("waWelcomeText")) {
          $("waWelcomeText").textContent =
            `Terhubung ke WhatsApp Center (+${res.wa_id}). Pesan Anda sudah masuk dan balasan tim PILARK akan muncul langsung di sini.`;
        }
        if (status) status.textContent = "";
        lastWaSig = "";
        await renderWaMessages();
        startPolling();
      } catch (err) {
        console.error("PILARK WA Web start error:", err);
        if (status) status.textContent = err.message || "Gagal mengirim ke WhatsApp Center.";
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    $("waChatComposer")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = $("waChatMessage");
      const message = (input?.value || "").trim();
      if (!message || !waSession) return;
      input.disabled = true;
      try {
        updateExternalWaLinks(message);
        await callWaWeb("send", {
          conversation_id: waSession.conversation_id,
          session_token: waSession.session_token,
          message,
        });
        input.value = "";
        lastWaSig = "";
        await renderWaMessages();
      } catch (err) {
        console.error("PILARK WA Web send error:", err);
        alert(err.message || "Pesan WhatsApp tidak dapat dikirim.");
      } finally {
        input.disabled = false;
        input.focus();
      }
    });

    // TAB 2: Live Chat -> Admin Live Chat + AI Virtual Office
    $("chatLead")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = ($("chatName")?.value || "").trim();
      const email = ($("chatEmail")?.value || "").trim();
      const firstMsg = ($("liveFirstMessage")?.value || "").trim();
      const status = $("chatLeadStatus");
      if (!name) { if (status) status.textContent = "Masukkan nama Anda terlebih dahulu."; return; }
      if (!firstMsg) { if (status) status.textContent = "Tuliskan pesan Anda terlebih dahulu."; return; }
      if (status) status.textContent = "Memulai Live Chat…";
      const submit = e.currentTarget.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const started = await callLiveRpc("chat_start_conversation", {
          p_name: name,
          p_email: email || null,
          p_page: location.href,
        });
        const row = Array.isArray(started) ? started[0] : started;
        if (!row?.id || !row?.visitor_token) throw new Error("Tidak dapat memulai sesi Live Chat.");
        liveSession = { id: row.id, token: row.visitor_token, name, email };
        saveJson(LIVE_STORAGE_KEY, liveSession);
        await callLiveRpc("chat_send_visitor_message", {
          p_conversation_id: row.id,
          p_visitor_token: row.visitor_token,
          p_message: firstMsg,
        });
        $("chatLead").hidden = true;
        $("chatComposer").hidden = false;
        if ($("chatWelcome")) {
          $("chatWelcome").textContent = "Terhubung ke Live Chat PILARK. Balasan tim & asisten 24/7 akan muncul di sini.";
        }
        if (status) status.textContent = "";
        lastLiveSig = "";
        await renderLiveMessages();
        startPolling();
      } catch (err) {
        console.error("PILARK Live Chat start error:", err);
        if (status) status.textContent = err.message || "Gagal memulai Live Chat.";
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    $("chatComposer")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = $("chatMessage");
      const message = (input?.value || "").trim();
      if (!message || !liveSession) return;
      input.disabled = true;
      try {
        await callLiveRpc("chat_send_visitor_message", {
          p_conversation_id: liveSession.id,
          p_visitor_token: liveSession.token,
          p_message: message,
        });
        input.value = "";
        lastLiveSig = "";
        await renderLiveMessages();
      } catch (err) {
        console.error("PILARK Live Chat send error:", err);
        alert(err.message || "Pesan tidak dapat dikirim.");
      } finally {
        input.disabled = false;
        input.focus();
      }
    });

    // Restore any existing sessions
    waSession = loadJson(WA_STORAGE_KEY);
    if (waSession?.conversation_id && waSession?.session_token) {
      $("waLeadForm").hidden = true;
      $("waChatComposer").hidden = false;
      if ($("waWelcomeText")) {
        $("waWelcomeText").textContent =
          `Sesi WhatsApp Center aktif (+${waSession.wa_id || ""}). Lanjutkan percakapan Anda di bawah.`;
      }
      renderWaMessages();
    }

    liveSession = loadJson(LIVE_STORAGE_KEY);
    if (liveSession?.id && liveSession?.token) {
      $("chatLead").hidden = true;
      $("chatComposer").hidden = false;
      if ($("chatWelcome")) {
        $("chatWelcome").textContent = "Sesi Live Chat Anda masih aktif. Silakan lanjutkan percakapan di bawah.";
      }
      renderLiveMessages();
    }

    if (waSession || liveSession) startPolling();
    setOpen(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();