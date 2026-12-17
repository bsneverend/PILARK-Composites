(function () {
  const STORAGE_KEY = "pilarkLiveChatSessionV1";
  const WA_NUMBER = "6285607976800";
  const DEFAULT_SB_URL = "https://seelqcgjfuuwurslwtgf.supabase.co";
  const DEFAULT_SB_ANON = "sb_publishable_iFMv_9Lnt1q4YmW2Fys_lw_Xc4K-oMH";
  const WA_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.6 5.95L0 24l6.33-1.66a11.88 11.88 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.87 9.87 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.91-9.89 2.65 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.89-9.89 9.89Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';

  let session = null;
  let timer = null;
  let lastSignature = "";
  let pendingMessage = "";

  const $ = (id) => document.getElementById(id);

  function getSbConfig() {
    const cfg = window.PILARK_SUPABASE_CONFIG || {};
    return {
      url: cfg.url || DEFAULT_SB_URL,
      anonKey: cfg.anonKey || DEFAULT_SB_ANON,
    };
  }

  // Call PostgREST anon RPC directly so it works on every page (even without supabase-js
  // and even when an admin is signed in on the same browser).
  async function callRpc(fnName, params) {
    const { url, anonKey } = getSbConfig();
    const res = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params || {}),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = text;
    }
    if (!res.ok) {
      const msg = (data && (data.message || data.error || data.hint)) || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function getSession() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    } catch {
      return null;
    }
  }

  function saveSession(v) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
    } catch (_) {}
    session = v;
  }

  function esc(v) {
    return String(v || "").replace(/[&<>"']/g, (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[s],
    );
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
    const headLink = $("waPanelAppLink");
    const footLink = $("waFooterAppLink");
    if (headLink) headLink.href = href;
    if (footLink) footLink.href = href;
  }

  function scrollToLatest() {
    const body = $("chatMessages");
    const scroller = body?.closest(".live-chat-body");
    if (!scroller) return;
    const jump = () => {
      scroller.scrollTop = scroller.scrollHeight;
      scroller.scrollTo({ top: scroller.scrollHeight, left: 0, behavior: "auto" });
    };
    requestAnimationFrame(() => {
      jump();
      requestAnimationFrame(jump);
    });
  }

  function ensureWidgetDom() {
    // Ensure floating WhatsApp trigger button exists
    if (!$("whatsappFab")) {
      const fab = document.createElement("button");
      fab.id = "whatsappFab";
      fab.type = "button";
      fab.className = "whatsapp-fab";
      fab.setAttribute("aria-label", "Chat dengan PILARK Composites");
      fab.innerHTML = `${WA_SVG}<b>WhatsApp</b>`;
      document.body.appendChild(fab);
    }

    // Ensure WhatsApp-styled in-web chat panel exists (replace legacy panel if present)
    let panel = $("liveChatPanel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "liveChatPanel";
      panel.hidden = true;
      document.body.appendChild(panel);
    }

    panel.className = "live-chat-panel wa-chat-panel";
    panel.innerHTML = `
      <div class="live-chat-head wa-chat-head">
        <div class="wa-head-brand">
          <div class="wa-head-avatar">${WA_SVG}<span class="wa-online-dot"></span></div>
          <div>
            <b>PILARK Composites</b>
            <small>Online · Chat langsung dari web</small>
          </div>
        </div>
        <div class="wa-head-actions">
          <a id="waPanelAppLink" class="wa-head-ext" href="${buildWaDeepLink()}" target="_blank" rel="noopener" title="Buka di aplikasi WhatsApp">App WA ↗</a>
          <button id="liveChatClose" class="wa-head-close" type="button" aria-label="Tutup chat">×</button>
        </div>
      </div>
      <div class="live-chat-body wa-chat-body">
        <div class="wa-welcome-bubble">
          <b>PILARK Composites</b>
          <p id="chatWelcome">Halo! 👋 Silakan ketik pertanyaan atau kebutuhan proyek GFRP/FRP Anda langsung di sini — tim kami siap membantu.</p>
          <small>Balas cepat 24/7</small>
        </div>
        <form id="chatLead" class="chat-lead wa-lead-card">
          <label>Nama / Perusahaan
            <input id="chatName" maxlength="120" required placeholder="Contoh: Budi — PT Karya">
          </label>
          <label>No. WhatsApp / Email <span>(opsional, untuk follow-up)</span>
            <input id="chatEmail" maxlength="180" placeholder="Contoh: 0812xxxx atau email@perusahaan.com">
          </label>
          <label>Pesan Anda
            <textarea id="chatFirstMessage" rows="2" maxlength="4000" required placeholder="Tulis pesan atau produk yang ingin ditanyakan…"></textarea>
          </label>
          <button type="submit" class="wa-start-btn">${WA_SVG}<span>Kirim Pesan →</span></button>
          <div id="chatLeadStatus" class="chat-status"></div>
        </form>
        <div id="chatMessages" class="chat-messages wa-msg-list"></div>
      </div>
      <form id="chatComposer" class="chat-composer wa-chat-composer" hidden>
        <input id="chatMessage" maxlength="4000" autocomplete="off" placeholder="Ketik pesan Anda…">
        <button type="submit" aria-label="Kirim pesan">➤</button>
      </form>
      <div class="wa-chat-foot">
        <span>Ketik &amp; terima balasan langsung di sini · </span>
        <a id="waFooterAppLink" href="${buildWaDeepLink()}" target="_blank" rel="noopener">Buka di App WhatsApp ↗</a>
      </div>
    `;
  }

  function setOpen(isOpen, prefill) {
    const panel = $("liveChatPanel");
    const fab = $("whatsappFab");
    if (!panel) return;
    panel.hidden = !isOpen;
    if (fab) fab.hidden = isOpen;

    if (isOpen) {
      if (prefill) {
        pendingMessage = String(prefill).trim();
        updateExternalWaLinks(pendingMessage);
        if (session) {
          const msgInput = $("chatMessage");
          if (msgInput && !msgInput.value.trim()) msgInput.value = pendingMessage;
        } else {
          const firstInput = $("chatFirstMessage");
          if (firstInput) firstInput.value = pendingMessage;
        }
      }
      setTimeout(() => {
        if (session) {
          $("chatMessage")?.focus();
        } else {
          ($("chatName")?.value.trim() ? $("chatFirstMessage") : $("chatName"))?.focus();
        }
      }, 60);
      if (session) {
        render();
        scrollToLatest();
      }
    }
  }

  async function render() {
    const body = $("chatMessages");
    if (!body || !session) return;
    try {
      const data = await callRpc("chat_get_visitor_messages", {
        p_conversation_id: session.id,
        p_visitor_token: session.token,
      });
      const rows = Array.isArray(data) ? data : [];
      const sig = JSON.stringify(rows);
      if (sig === lastSignature) return;
      lastSignature = sig;
      body.innerHTML = rows
        .map((m) => {
          const isMine = m.sender_type === "visitor";
          return (
            `<div class="chat-msg wa-bubble ${isMine ? "mine" : "theirs"}">` +
            `<div>${esc(m.message)}</div>` +
            `<small>${esc(fmt(m.created_at))}${isMine ? ' <span class="wa-ticks">✓✓</span>' : ""}</small>` +
            `</div>`
          );
        })
        .join("");
      scrollToLatest();
    } catch (err) {
      console.error("PILARK Chat load error:", err);
    }
  }

  async function startAndSend(name, contact, firstMessage) {
    const started = await callRpc("chat_start_conversation", {
      p_name: name,
      p_email: contact || null,
      p_page: location.href,
    });
    const row = Array.isArray(started) ? started[0] : started;
    if (!row?.id || !row?.visitor_token) {
      throw new Error("Tidak dapat memulai sesi chat.");
    }
    saveSession({ id: row.id, token: row.visitor_token, name, email: contact || "" });

    if (firstMessage) {
      await callRpc("chat_send_visitor_message", {
        p_conversation_id: row.id,
        p_visitor_token: row.visitor_token,
        p_message: firstMessage,
      });
    }

    $("chatLead").hidden = true;
    $("chatComposer").hidden = false;
    const welcome = $("chatWelcome");
    if (welcome) {
      welcome.textContent =
        "Pesan Anda sudah masuk ke tim PILARK! Balasan akan muncul langsung di kotak chat ini.";
    }
    lastSignature = "";
    await render();
    scrollToLatest();
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!document.hidden) render();
    }, 4000);
  }

  window.openPilarkWhatsAppChat = function (prefillMessage) {
    setOpen(true, prefillMessage || "");
  };

  function init() {
    ensureWidgetDom();

    const fab = $("whatsappFab");
    const closeBtn = $("liveChatClose");
    const legacyOpen = $("liveChatOpen");

    fab?.addEventListener("click", (e) => {
      e.preventDefault();
      const preset = fab.dataset.waMessage || "";
      setOpen(true, preset);
    });

    legacyOpen?.addEventListener("click", (e) => {
      e.preventDefault();
      setOpen(true);
    });

    closeBtn?.addEventListener("click", () => setOpen(false));

    // Intercept any button/link marked with [data-wa-chat] so it opens the in-web chat widget
    document.addEventListener("click", (e) => {
      const trigger = e.target.closest?.("[data-wa-chat]");
      if (!trigger) return;
      e.preventDefault();
      const modal = $("productModal");
      if (modal?.classList.contains("open")) {
        modal.classList.remove("open");
        document.body.classList.remove("lock");
      }
      const msg = trigger.getAttribute("data-wa-message") || "";
      setOpen(true, msg);
    });

    $("chatLead")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = ($("chatName")?.value || "").trim();
      const contact = ($("chatEmail")?.value || "").trim();
      const firstMsg = ($("chatFirstMessage")?.value || "").trim();
      const status = $("chatLeadStatus");
      if (!name) {
        if (status) status.textContent = "Masukkan nama Anda terlebih dahulu.";
        return;
      }
      if (!firstMsg) {
        if (status) status.textContent = "Tuliskan pesan Anda terlebih dahulu.";
        return;
      }
      if (status) status.textContent = "Mengirim pesan…";
      const submit = e.currentTarget.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        updateExternalWaLinks(firstMsg);
        await startAndSend(name, contact, firstMsg);
        if (status) status.textContent = "";
      } catch (err) {
        console.error("PILARK Chat start error:", err);
        if (status) status.textContent = err.message || "Gagal mengirim pesan. Coba lagi.";
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    $("chatComposer")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = $("chatMessage");
      const message = (input?.value || "").trim();
      if (!message || !session) return;
      input.disabled = true;
      try {
        updateExternalWaLinks(message);
        await callRpc("chat_send_visitor_message", {
          p_conversation_id: session.id,
          p_visitor_token: session.token,
          p_message: message,
        });
        input.value = "";
        lastSignature = "";
        await render();
        scrollToLatest();
      } catch (err) {
        console.error("PILARK Chat send error:", err);
        alert(err.message || "Pesan tidak dapat dikirim.");
      } finally {
        input.disabled = false;
        input.focus();
      }
    });

    session = getSession();
    if (session?.id && session?.token) {
      $("chatLead").hidden = true;
      $("chatComposer").hidden = false;
      const welcome = $("chatWelcome");
      if (welcome) {
        welcome.textContent = "Selamat datang kembali! Percakapan Anda masih aktif — silakan lanjutkan chat di bawah.";
      }
      render();
      timer = setInterval(() => {
        if (!document.hidden) render();
      }, 4000);
    }

    setOpen(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();