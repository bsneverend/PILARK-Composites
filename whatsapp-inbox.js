(() => {
  const $ = (id) => document.getElementById(id);
  let conversations = [];
  let selected = null;
  let timer = null;
  let busy = false;
  let composerMode = "free"; // "free" | "template"
  let healthState = null;
  let healthChecking = false;

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const cleanText = (v) =>
    String(v ?? "")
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

  const client = () => window.PILARK_CMS?.client;

  const setStatus = (message, type = "") => {
    const el = $("waStatus");
    if (!el) return;
    el.textContent = message || "";
    el.className = "wa-status" + (type ? " " + type : "");
  };

  async function invoke(action, extra = {}) {
    const c = client();
    if (!c) throw new Error("Supabase CMS client is not ready.");
    const { data, error } = await c.functions.invoke("whatsapp-inbox", { body: { action, ...extra } });
    if (error) {
      let detail = error.message || "WhatsApp inbox request failed.";
      try {
        if (error.context && typeof error.context.json === "function") {
          const parsed = await error.context.json();
          if (parsed?.error) detail = parsed.error;
        }
      } catch (_) {}
      throw new Error(detail);
    }
    if (data?.error) throw new Error(data.error);
    return data || {};
  }

  function formatWindowBadge(convo) {
    if (!convo) return { open: false, label: "24h Window Unknown" };
    if (convo.window_open && convo.window_expires_at) {
      const msLeft = new Date(convo.window_expires_at).getTime() - Date.now();
      const hrsLeft = Math.max(1, Math.ceil(msLeft / (1000 * 60 * 60)));
      return { open: true, label: convo.web_chat_active ? `24h WA + Web · ~${hrsLeft}h` : `24h Open · ~${hrsLeft}h left` };
    }
    if (convo.web_chat_active) {
      return { open: true, label: "Web WA Active · Free Reply" };
    }
    if (!convo.last_inbound_at) {
      return { open: false, label: "No inbound yet · Template needed" };
    }
    return { open: false, label: "24h Expired · Use Template" };
  }

  function renderHealthUI() {
    const pill = $("waHealthPill");
    const banner = $("waHealthBanner");
    if (!healthState) {
      if (pill) {
        pill.textContent = healthChecking ? "Checking API…" : "API Status";
        pill.className = "wa-health-dot";
      }
      return;
    }

    if (healthState.ok) {
      const displayNum = healthState.phone?.display_phone_number || "";
      const verifiedName = healthState.phone?.verified_name || "PILARK WhatsApp";
      if (pill) {
        pill.textContent = displayNum ? `Connected` : "API OK";
        pill.title = `${verifiedName} ${displayNum} (${healthState.phone?.status || "CONNECTED"})`;
        pill.className = "wa-health-dot is-ok";
      }
      if (banner) {
        banner.hidden = true;
        banner.innerHTML = "";
      }
      populateTemplateSelect(healthState.templates || []);
      return;
    }

    const diag = healthState.diagnosis || {};
    const codeLabel = diag.code
      ? `Meta ${diag.code}${diag.subcode ? " / subcode " + diag.subcode : ""}`
      : "Config / Network Error";
    if (pill) {
      pill.textContent = diag.code ? `API Blocked (${diag.code})` : "API Error";
      pill.title = diag.user_message || diag.raw_message || "WhatsApp Cloud API issue";
      pill.className = "wa-health-dot is-err";
    }
    if (banner) {
      const stepsHtml =
        Array.isArray(diag.action_steps) && diag.action_steps.length
          ? `<ol class="wa-health-steps">${diag.action_steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`
          : "";
      const traceHtml = diag.fbtrace_id ? `<span class="wa-health-code">fbtrace_id: ${esc(diag.fbtrace_id)}</span>` : "";
      banner.className = "wa-health-banner";
      banner.hidden = false;
      banner.innerHTML = `
        <div class="wa-health-head">
          <div class="wa-health-title">⚠ WhatsApp Cloud API tidak dapat mengirim pesan</div>
          <div class="wa-health-meta">
            <span class="wa-health-code">${esc(codeLabel)}</span>
            ${traceHtml}
          </div>
        </div>
        <div>${esc(diag.user_message || diag.raw_message || "Meta Graph API menolak koneksi.")}</div>
        ${stepsHtml}
        <div class="wa-health-actions">
          <button type="button" id="waRetestApiBtn" class="wa-health-btn">↻ Cek Ulang Koneksi</button>
          <a class="wa-health-btn" href="https://developers.facebook.com/apps/" target="_blank" rel="noopener">Buka Meta Developers ↗</a>
          <a class="wa-health-btn" href="https://business.facebook.com/business-support-home/" target="_blank" rel="noopener">Business Support Home ↗</a>
        </div>
      `;
      const retestBtn = $("waRetestApiBtn");
      if (retestBtn) {
        retestBtn.addEventListener("click", () => checkHealth(true));
      }
    }
  }

  function prettyTplName(name) {
    return String(name || "")
      .replace(/^pilark_/, "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase()) || "Template";
  }

  let tplItemsCache = [];

  function ensureTemplatePickerUI() {
    const wrap = $("waTemplateFields");
    if (!wrap) return;
    if (!document.getElementById("waTplPickerBtn")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = "waTplPickerBtn";
      btn.className = "wa-tpl-picker-btn";
      btn.innerHTML =
        '<span class="wa-tpl-picker-left"><span class="wa-tpl-ico">✦</span><span id="waTplPickerLabel">Templates</span></span>' +
        '<span class="wa-tpl-picker-right"><span id="waTplPickerLangBadge" class="wa-tpl-lang-badge">English</span><span class="wa-tpl-chev">▾</span></span>';
      btn.addEventListener("click", openTemplatePickerModal);
      wrap.insertBefore(btn, wrap.firstChild);
      wrap.classList.add("is-picker-ready");
    }
    if (!document.getElementById("waTplModal")) {
      const modal = document.createElement("div");
      modal.id = "waTplModal";
      modal.className = "wa-tpl-modal";
      modal.hidden = true;
      modal.innerHTML =
        '<div class="wa-tpl-dialog" role="dialog" aria-modal="true" aria-label="Choose WhatsApp Template">' +
          '<div class="wa-tpl-head">' +
            '<div><b>Templates</b><small>Pilih pesan template &amp; bahasa</small></div>' +
            '<button type="button" id="waTplModalClose" class="wa-tpl-close" aria-label="Close">×</button>' +
          '</div>' +
          '<div class="wa-tpl-section">' +
            '<span class="wa-tpl-sec-label">Language / Bahasa</span>' +
            '<div class="wa-tpl-lang-toggle" role="radiogroup" aria-label="Template language">' +
              '<button type="button" class="wa-tpl-lang-btn" data-tpl-lang="en_US">English</button>' +
              '<button type="button" class="wa-tpl-lang-btn" data-tpl-lang="id">Indonesia</button>' +
            '</div>' +
          '</div>' +
          '<div class="wa-tpl-section">' +
            '<span class="wa-tpl-sec-label">Select Template</span>' +
            '<div id="waTplCards" class="wa-tpl-cards"></div>' +
          '</div>' +
        '</div>';
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.hidden = true;
      });
      modal.querySelector("#waTplModalClose")?.addEventListener("click", () => {
        modal.hidden = true;
      });
      modal.querySelectorAll("[data-tpl-lang]").forEach((lb) => {
        lb.addEventListener("click", () => {
          const langInput = $("waTemplateLang");
          if (langInput) langInput.value = lb.dataset.tplLang || "en_US";
          syncTemplatePickerDisplay();
          renderTemplatePickerCards();
        });
      });
    }
  }

  function syncTemplatePickerDisplay() {
    const name = ($("waTemplateName")?.value || "").trim() || "pilark_sales_intro";
    const lang = ($("waTemplateLang")?.value || "en_US").trim().toLowerCase();
    const isId = lang.startsWith("id");
    const lbl = $("waTplPickerLabel");
    const badge = $("waTplPickerLangBadge");
    if (lbl) lbl.textContent = prettyTplName(name);
    if (badge) badge.textContent = isId ? "Indonesia" : "English";
    const modal = $("waTplModal");
    if (modal) {
      modal.querySelectorAll("[data-tpl-lang]").forEach((lb) => {
        const match = isId ? lb.dataset.tplLang === "id" : lb.dataset.tplLang === "en_US";
        lb.classList.toggle("active", match);
      });
    }
  }

  function renderTemplatePickerCards() {
    const host = $("waTplCards");
    if (!host) return;
    const activeName = ($("waTemplateName")?.value || "").trim();
    const seenNames = new Set();
    const unique = [];
    for (const t of tplItemsCache) {
      if (!t.name || seenNames.has(t.name)) continue;
      seenNames.add(t.name);
      unique.push(t);
    }
    host.innerHTML = unique
      .map((t) => {
        const isAct = t.name === activeName;
        const sub = t.name === "pilark_sales_intro"
          ? "Perkenalan resmi sales & produk PILARK"
          : t.name === "hello_world"
          ? "Sapaan singkat pembuka percakapan"
          : (t.category ? `${t.category} · Approved Meta` : "Template resmi WhatsApp Business");
        return (
          '<button type="button" class="wa-tpl-card' + (isAct ? " active" : "") + '" data-tpl-name="' + esc(t.name) + '">' +
            '<div><b>' + esc(prettyTplName(t.name)) + '</b><small>' + esc(sub) + '</small></div>' +
            '<span class="wa-tpl-check">' + (isAct ? "✓" : "→") + '</span>' +
          '</button>'
        );
      })
      .join("");
    host.querySelectorAll("[data-tpl-name]").forEach((card) => {
      card.addEventListener("click", () => {
        const chosen = card.dataset.tplName || "";
        const nameInput = $("waTemplateName");
        if (nameInput) nameInput.value = chosen;
        syncTemplatePickerDisplay();
        const modal = $("waTplModal");
        if (modal) modal.hidden = true;
      });
    });
  }

  function openTemplatePickerModal() {
    ensureTemplatePickerUI();
    syncTemplatePickerDisplay();
    renderTemplatePickerCards();
    const modal = $("waTplModal");
    if (modal) modal.hidden = false;
  }

  function populateTemplateSelect(templates) {
    const sel = $("waTemplatePreset");
    if (!sel) return;
    const defaults = [
      { name: "pilark_sales_intro", language: "en_US", label: "Sales Intro" },
      { name: "hello_world", language: "en_US", label: "Hello World" },
    ];
    const seen = new Set();
    const items = [];
    for (const t of [...templates, ...defaults]) {
      const key = `${t.name}|${t.language}`;
      if (!t.name || seen.has(key)) continue;
      seen.add(key);
      items.push({
        name: t.name,
        language: t.language || "en_US",
        category: t.category || "",
        label: prettyTplName(t.name),
      });
    }
    tplItemsCache = items;
    const current = sel.value;
    sel.innerHTML =
      items.map((i) => `<option value="${esc(i.name)}|${esc(i.language)}">${esc(i.label)}</option>`).join("") +
      `<option value="__custom__">Custom template…</option>`;
    if (current && [...sel.options].some((o) => o.value === current)) {
      sel.value = current;
    }
    syncTemplatePresetInputs();
    ensureTemplatePickerUI();
    syncTemplatePickerDisplay();
  }

  function syncTemplatePresetInputs() {
    const sel = $("waTemplatePreset");
    const nameInput = $("waTemplateName");
    const langInput = $("waTemplateLang");
    if (!sel || !nameInput || !langInput) return;
    if (sel.value && sel.value !== "__custom__") {
      const [name, lang] = sel.value.split("|");
      nameInput.value = name || "";
      langInput.value = lang || "en_US";
    }
    syncTemplatePickerDisplay();
  }

  async function checkHealth(force = false) {
    if (!client() || healthChecking) return;
    if (healthState && !force) return;
    healthChecking = true;
    renderHealthUI();
    const retestBtn = $("waRetestApiBtn");
    if (retestBtn) {
      retestBtn.disabled = true;
      retestBtn.textContent = "Checking…";
    }
    try {
      healthState = await invoke("health");
    } catch (e) {
      healthState = {
        ok: false,
        diagnosis: {
          code: null,
          subcode: null,
          user_message: "Gagal memeriksa status WhatsApp Cloud API: " + (e.message || "Unknown error"),
          action_steps: [],
        },
      };
    } finally {
      healthChecking = false;
      renderHealthUI();
    }
  }

  function setComposerMode(mode) {
    composerMode = mode === "template" ? "template" : "free";
    const freeTab = $("waModeFreeBtn");
    const tplTab = $("waModeTemplateBtn");
    const freeBox = $("waFreeFields");
    const tplBox = $("waTemplateFields");
    const sendBtn = $("waSendBtn");
    if (freeTab) freeTab.classList.toggle("active", composerMode === "free");
    if (tplTab) tplTab.classList.toggle("active", composerMode === "template");
    if (freeBox) freeBox.hidden = composerMode !== "free";
    if (tplBox) tplBox.hidden = composerMode !== "template";
    if (sendBtn) sendBtn.textContent = composerMode === "template" ? "Send Template →" : "Send →";
  }

  function renderSelectedHeader() {
    if (!selected) return;
    $("waCustomerName").textContent = selected.customer_name || "WhatsApp customer";
    $("waCustomerNumber").textContent = "+" + selected.wa_id;
    const win = formatWindowBadge(selected);
    const badge = $("waWindowBadge");
    if (badge) {
      badge.textContent = win.label;
      badge.className = "wa-window-pill " + (win.open ? "open" : "expired");
    }
    const hint = $("waWindowHint");
    if (hint) {
      hint.textContent = win.open ? "" : "24h window expired — Meta requires Template Message to re-engage.";
      hint.hidden = win.open;
    }
  }

  async function loadConversations({ refreshMessages = true } = {}) {
    if (!client()) return;
    try {
      const data = await invoke("list");
      conversations = data.conversations || [];
      const list = $("waConversationList");
      if (!list) return;

      list.innerHTML =
        conversations
          .map((c) => {
            const preview = c.last_preview?.text
              ? (c.last_preview.direction === "outbound" ? "You: " : "") + cleanText(c.last_preview.text)
              : "";
            const winBadge = c.window_open
              ? '<span class="wa-conv-win open">24h Open</span>'
              : c.web_chat_active
                ? '<span class="wa-conv-win open">Web WA</span>'
                : '<span class="wa-conv-win expired">Template</span>';
            return (
              '<button type="button" class="wa-conversation-row ' +
              (selected?.id === c.id ? "active" : "") +
              '" data-wa-id="' +
              esc(c.id) +
              '">' +
              '<div class="wa-conv-top"><strong>' +
              esc(c.customer_name || "+" + c.wa_id) +
              "</strong>" +
              winBadge +
              "</div>" +
              "<span>+" +
              esc(c.wa_id) +
              "</span>" +
              (preview ? '<span class="wa-conv-preview">' + esc(preview) + "</span>" : "") +
              "<small>" +
              esc(c.last_message_at ? new Date(c.last_message_at).toLocaleString() : "No messages yet") +
              "</small></button>"
            );
          })
          .join("") ||
        '<div class="wa-empty"><b>No WhatsApp conversations yet</b><span>New incoming messages will appear here, or click "+ New" to start a chat.</span></div>';

      list.querySelectorAll("[data-wa-id]").forEach((b) =>
        b.addEventListener("click", () => selectConversation(b.dataset.waId)),
      );

      if (selected) {
        const fresh = conversations.find((c) => c.id === selected.id);
        if (fresh) {
          selected = fresh;
          renderSelectedHeader();
        } else {
          selected = null;
        }
      }
      if (selected && refreshMessages) await loadMessages();
    } catch (e) {
      console.error("WhatsApp inbox load failed", e);
      setStatus("Could not load WhatsApp inbox: " + (e.message || "Unknown error"), "error");
    }
  }

  function isMobileWhatsAppViewport() {
    return window.matchMedia("(max-width:900px)").matches;
  }

  function setMobileWhatsAppOpen(open) {
    const isOpen = !!open && isMobileWhatsAppViewport();
    document.querySelector(".admin-main")?.classList.toggle("mobile-wa-open", isOpen);
    document.body.classList.toggle("mobile-wa-open", isOpen);
  }

  async function selectConversation(id) {
    selected = conversations.find((c) => c.id === id) || null;
    if (!selected) return;
    $("waThreadEmpty").hidden = true;
    $("waThread").hidden = false;
    setStatus("");
    renderSelectedHeader();
    // Auto-select template mode only when both 24h Meta window and Web WA session are closed
    setComposerMode(selected.window_open || selected.web_chat_active ? "free" : "template");
    // Pre-fill first template variable with customer name if empty
    const var1 = $("waTemplateVar1");
    if (var1 && !var1.value.trim() && selected.customer_name) {
      var1.value = selected.customer_name;
    }
    setMobileWhatsAppOpen(true);
    // Highlight active row without triggering a duplicate messages fetch
    document.querySelectorAll("#waConversationList [data-wa-id]").forEach((el) => {
      el.classList.toggle("active", el.dataset.waId === selected.id);
    });
    await loadMessages();
  }

  async function loadMessages() {
    if (!selected) return;
    try {
      const data = await invoke("messages", { conversation_id: selected.id });
      const box = $("waMessages");
      if (!box) return;
      const wasBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 70;
      box.innerHTML =
        (data.messages || [])
          .map((m) => {
            const meta = m.raw_payload || {};
            const filename = meta.filename || meta?.document?.filename || meta?.message?.filename || "";
            const isMedia = ["image", "document", "video", "audio"].includes(m.message_type);
            const icon =
              m.message_type === "image"
                ? "🖼"
                : m.message_type === "video"
                  ? "🎬"
                  : m.message_type === "audio"
                    ? "🎵"
                    : "📎";
            const label =
              m.message_type === "image"
                ? "Photo"
                : m.message_type === "document"
                  ? "Document"
                  : m.message_type === "video"
                    ? "Video"
                    : m.message_type === "audio"
                      ? "Audio"
                      : "";
            const isFailed = String(m.delivery_status || "").toLowerCase() === "failed";
            const deliveryErr = meta.delivery_error || (Array.isArray(meta.errors) ? meta.errors[0] : null);
            const errText = deliveryErr
              ? `${deliveryErr.title || deliveryErr.message || "Delivery failed"}${deliveryErr.code ? " (Meta " + deliveryErr.code + ")" : ""}`
              : "";
            const tplTag =
              m.message_type === "template"
                ? `<div class="wa-message-tag">Template${meta.template_name ? ": " + esc(meta.template_name) : ""}</div>`
                : meta.auto_web_template
                  ? `<div class="wa-message-tag">Auto Utility Template → WA HP + Web</div>`
                  : "";

            return (
              '<article class="wa-message ' +
              (m.direction === "outbound" ? "outbound" : "inbound") +
              (isFailed ? " is-failed" : "") +
              '">' +
              tplTag +
              (isMedia
                ? '<div class="wa-message-attachment"><span class="wa-file-icon">' +
                  icon +
                  "</span><span>" +
                  esc(label) +
                  (filename ? " · " + esc(filename) : "") +
                  "</span></div>"
                : "") +
              (m.message_text ? "<p>" + esc(cleanText(m.message_text)) + "</p>" : "") +
              (errText ? '<div class="wa-message-error">⚠ ' + esc(errText) + "</div>" : "") +
              "<small>" +
              esc(new Date(m.created_at).toLocaleString()) +
              " · " +
              esc(m.delivery_status || m.direction) +
              "</small></article>"
            );
          })
          .join("") || '<div class="wa-empty">No messages in this conversation yet. Send a Template Message to start.</div>';

      if (wasBottom) box.scrollTop = box.scrollHeight;
    } catch (e) {
      console.error("WhatsApp message load failed", e);
      setStatus("Could not load messages: " + (e.message || "Unknown error"), "error");
    }
  }

  function applySendErrorDiagnosis(data) {
    if (data?.diagnosis && ["api_access_blocked", "token_expired", "permission_denied", "config_missing"].includes(data.diagnosis.category)) {
      healthState = {
        ok: false,
        configured: data.diagnosis.category !== "config_missing",
        diagnosis: data.diagnosis,
      };
      renderHealthUI();
    }
    if (data?.meta_code === 131047) {
      setComposerMode("template");
    }
  }

  async function send(e) {
    e.preventDefault();
    if (busy || !selected) return;

    const btn = $("waSendBtn");
    const c = client();
    if (!c) {
      setStatus("Supabase CMS client is not ready.", "error");
      return;
    }

    if (composerMode === "template") {
      const templateName = ($("waTemplateName")?.value || "").trim();
      const templateLanguage = ($("waTemplateLang")?.value || "en_US").trim() || "en_US";
      const vars = [$("waTemplateVar1")?.value, $("waTemplateVar2")?.value, $("waTemplateVar3")?.value]
        .map((v) => String(v ?? "").trim())
        .filter((v) => v.length > 0);
      if (!templateName) {
        setStatus("Masukkan nama template WhatsApp yang sudah disetujui Meta.", "error");
        return;
      }

      busy = true;
      btn.disabled = true;
      setStatus(`Sending template "${templateName}"…`);
      try {
        const { data, error } = await c.functions.invoke("whatsapp-send-message", {
          body: {
            conversation_id: selected.id,
            template_name: templateName,
            template_language: templateLanguage,
            template_variables: vars,
          },
        });
        await handleSendResult(data, error, "Template message accepted by Meta. Delivery status will update via webhook.");
      } catch (err) {
        console.error("WhatsApp template send failed", err);
        setStatus("Send failed: " + (err.message || "Unknown error"), "error");
      } finally {
        busy = false;
        btn.disabled = false;
      }
      return;
    }

    const input = $("waReply");
    const message = (input?.value || "").trim();
    const file = $("waFileInput")?.files?.[0] || null;
    if (!message && !file) {
      setStatus("Write a message or attach a file first.", "error");
      return;
    }
    if (file) {
      const isImage = ["image/jpeg", "image/png"].includes(file.type);
      const isDoc = [
        "application/pdf",
        "text/plain",
        "application/msword",
        "application/vnd.ms-excel",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ].includes(file.type);
      if (!isImage && !isDoc) {
        setStatus("Unsupported file. Please use JPG/PNG or PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, or TXT.", "error");
        return;
      }
      if (file.size > (isImage ? 5 : 100) * 1024 * 1024) {
        setStatus("File exceeds the " + (isImage ? "5 MB image" : "100 MB document") + " limit.", "error");
        return;
      }
    }

    busy = true;
    btn.disabled = true;
    setStatus(file ? "Uploading attachment and sending…" : "Sending message…");
    try {
      let data, error;
      if (file) {
        const form = new FormData();
        form.append("conversation_id", selected.id);
        form.append("caption", message);
        form.append("file", file, file.name);
        ({ data, error } = await c.functions.invoke("whatsapp-send-media", { body: form }));
      } else {
        ({ data, error } = await c.functions.invoke("whatsapp-send-message", {
          body: { conversation_id: selected.id, message },
        }));
      }
      const ok = await handleSendResult(
        data,
        error,
        file
          ? "Attachment accepted by Meta. Delivery status will update through webhooks."
          : "Message accepted by Meta. Delivery status will update through webhooks.",
      );
      if (ok) {
        if (input) input.value = "";
        if (file) {
          $("waFileInput").value = "";
          updateSelectedFile();
        }
      }
    } catch (err) {
      console.error("WhatsApp send failed", err);
      setStatus("Send failed: " + (err.message || "Check WhatsApp API configuration."), "error");
    } finally {
      busy = false;
      btn.disabled = false;
    }
  }

  async function handleSendResult(data, error, successMsg) {
    if (error) {
      let detail = error.message || "WhatsApp send request failed.";
      let body = null;
      try {
        const ctx = error.context;
        if (ctx && typeof ctx.json === "function") {
          body = await ctx.json();
          if (body?.error) {
            detail = body.meta_code
              ? `${body.error} (Meta ${body.meta_code}${body.meta_subcode ? "/" + body.meta_subcode : ""})`
              : body.error;
          } else if (body?.message) {
            detail = body.message;
          }
        }
      } catch (_) {}
      if (body) applySendErrorDiagnosis(body);
      throw new Error(detail);
    }
    if (data?.error || data?.success === false) {
      applySendErrorDiagnosis(data);
      const suffix = data.meta_code
        ? ` (Meta ${data.meta_code}${data.meta_subcode ? "/" + data.meta_subcode : ""})`
        : "";
      throw new Error((data.error || "Meta rejected the message.") + suffix);
    }
    setStatus(data?.warning || successMsg, "success");
    await loadConversations({ refreshMessages: true });
    return true;
  }

  async function createNewConversation(e) {
    e.preventDefault();
    const phoneInput = $("waNewPhone");
    const nameInput = $("waNewName");
    const submitBtn = $("waNewChatSubmit");
    const phone = (phoneInput?.value || "").trim();
    const name = (nameInput?.value || "").trim();
    if (!phone) {
      setStatus("Masukkan nomor WhatsApp pelanggan terlebih dahulu.", "error");
      return;
    }
    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await invoke("create_conversation", { wa_id: phone, customer_name: name });
      if (phoneInput) phoneInput.value = "";
      if (nameInput) nameInput.value = "";
      const form = $("waNewChatForm");
      if (form) form.hidden = true;
      await loadConversations({ refreshMessages: false });
      if (res.conversation?.id) {
        await selectConversation(res.conversation.id);
      }
      setStatus("Conversation ready. Send an approved Template Message to initiate contact.", "success");
    } catch (err) {
      setStatus("Could not start chat: " + (err.message || "Invalid phone number"), "error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function updateSelectedFile() {
    const input = $("waFileInput");
    const file = input?.files?.[0];
    const label = $("waSelectedFile");
    const clear = $("waClearFile");
    if (label) {
      label.textContent = file
        ? file.name +
          " (" +
          (file.size / 1024 / 1024 < 1
            ? (file.size / 1024).toFixed(0) + " KB"
            : (file.size / 1024 / 1024).toFixed(2) + " MB") +
          ")"
        : "No attachment selected";
    }
    if (clear) clear.hidden = !file;
  }

  function init() {
    const threadHead = document.querySelector("#waThread .wa-thread-head");
    if (threadHead && !$("waBackToList")) {
      const back = document.createElement("button");
      back.id = "waBackToList";
      back.type = "button";
      back.className = "wa-mobile-back";
      back.setAttribute("aria-label", "Back to conversations");
      back.textContent = "‹";
      back.addEventListener("click", () => setMobileWhatsAppOpen(false));
      threadHead.prepend(back);
    }

    window.addEventListener("resize", () => {
      if (!isMobileWhatsAppViewport()) {
        document.querySelector(".admin-main")?.classList.remove("mobile-wa-open");
        document.body.classList.remove("mobile-wa-open");
      }
    });

    window.addEventListener("pilark:refresh-view", (e) => {
      if (e.detail?.view !== "whatsapp") return;
      Promise.all([loadConversations(), checkHealth(true)])
        .then(() => e.detail?.done?.())
        .catch((err) => e.detail?.done?.(err));
    });

    if ($("waRefreshBtn")) $("waRefreshBtn").addEventListener("click", () => { loadConversations(); checkHealth(true); });
    if ($("waHealthPill")) $("waHealthPill").addEventListener("click", () => checkHealth(true));
    if ($("waComposer")) $("waComposer").addEventListener("submit", send);
    if ($("waAttachBtn")) $("waAttachBtn").addEventListener("click", () => $("waFileInput")?.click());
    if ($("waFileInput")) $("waFileInput").addEventListener("change", updateSelectedFile);
    if ($("waClearFile")) {
      $("waClearFile").addEventListener("click", () => {
        if ($("waFileInput")) $("waFileInput").value = "";
        updateSelectedFile();
      });
    }

    if ($("waModeFreeBtn")) $("waModeFreeBtn").addEventListener("click", () => setComposerMode("free"));
    if ($("waModeTemplateBtn")) $("waModeTemplateBtn").addEventListener("click", () => setComposerMode("template"));
    if ($("waTemplatePreset")) $("waTemplatePreset").addEventListener("change", syncTemplatePresetInputs);

    if ($("waNewChatBtn")) {
      $("waNewChatBtn").addEventListener("click", () => {
        const form = $("waNewChatForm");
        if (form) {
          form.hidden = !form.hidden;
          if (!form.hidden) $("waNewPhone")?.focus();
        }
      });
    }
    if ($("waNewChatCancel")) {
      $("waNewChatCancel").addEventListener("click", () => {
        const form = $("waNewChatForm");
        if (form) form.hidden = true;
      });
    }
    if ($("waNewChatForm")) $("waNewChatForm").addEventListener("submit", createNewConversation);

    document.querySelectorAll('[data-view="whatsapp"]').forEach((b) =>
      b.addEventListener("click", () => {
        loadConversations();
        checkHealth(false);
      }),
    );

    const view = $("view-whatsapp");
    if (view) {
      const observer = new MutationObserver(() => {
        if (view.classList.contains("active")) {
          loadConversations();
          checkHealth(false);
        }
      });
      observer.observe(view, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
    }

    populateTemplateSelect([]);
    setComposerMode("free");

    if (view?.classList.contains("active")) {
      loadConversations();
      checkHealth(false);
    }

    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!document.hidden && $("view-whatsapp")?.classList.contains("active")) {
        loadConversations();
      }
    }, 10000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();