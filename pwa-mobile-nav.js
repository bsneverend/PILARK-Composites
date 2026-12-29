// ============================================================================
// PILARK Admin CMS & ERP — PWA Registration & Mobile Bottom Tab Bar Controller
// Desktop browsers (> 900px) remain 100% unchanged.
// ============================================================================
(function () {
  // 1. Autonomous PWA Service Worker + Auto-Update (toast + silent reload on menu switch)
  let swReg = null;
  let pendingAppUpdate = false;
  let reloadingForUpdate = false;
  let lastSwCheckAt = 0;

  function showUpdateBanner() {
    if (document.getElementById("pwaUpdateToast")) return;
    const toast = document.createElement("div");
    toast.id = "pwaUpdateToast";
    toast.className = "pwa-update-toast";
    toast.innerHTML =
      '<span>✦ Update baru tersedia</span>' +
      '<button type="button" id="pwaUpdateNowBtn">Muat Ulang</button>';
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    document.getElementById("pwaUpdateNowBtn")?.addEventListener("click", () => {
      if (reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });
  }

  function isUserTyping() {
    const ae = document.activeElement;
    return !!(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
  }

  function checkAppUpdate(force = false) {
    if (!swReg || typeof swReg.update !== "function") return;
    const now = Date.now();
    if (!force && now - lastSwCheckAt < 45000) return;
    lastSwCheckAt = now;
    swReg.update().catch(() => {});
  }

  function triggerActiveViewRefresh(viewName) {
    const v = viewName || getActiveViewName();
    try {
      window.dispatchEvent(new CustomEvent("pilark:refresh-view", { detail: { view: v, source: "pwa-auto" } }));
    } catch (_) {}
  }

  if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloadingForUpdate) return;
      pendingAppUpdate = true;
      showUpdateBanner();
    });

    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw-admin.js", { scope: "/" })
        .then((reg) => {
          swReg = reg;
          reg.addEventListener("updatefound", () => {
            const nw = reg.installing;
            if (!nw) return;
            nw.addEventListener("statechange", () => {
              if (nw.state === "installed" && navigator.serviceWorker.controller) {
                pendingAppUpdate = true;
                showUpdateBanner();
              }
            });
          });
          setTimeout(() => checkAppUpdate(true), 4000);
        })
        .catch((err) => {
          console.warn("PILARK SW registration skipped:", err);
        });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        resetIosViewport();
        checkAppUpdate(false);
        triggerActiveViewRefresh();
      }
    });
  }

  // Instant, autonomous iOS PWA viewport snap-back the moment keyboard closes
  function snapIosViewportToTop(force = false) {
    if (!force && isUserTyping()) return;
    try {
      // iOS WebKit ignores scrollTo(0,0) when scrollY===0 even if visualViewport.offsetTop>0;
      // nudging to 1 then 0 forces UIScrollView to snap visualViewport back to bottom.
      window.scrollTo(0, 1);
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch (_) {}
  }

  function resetIosViewport() {
    snapIosViewportToTop(false);
  }

  if (window.visualViewport) {
    let kbdWasOpen = false;
    const onViewportChange = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const diff = window.innerHeight - vv.height;
      if (diff > 120) {
        kbdWasOpen = true;
      } else if (kbdWasOpen && diff < 60) {
        kbdWasOpen = false;
        // Keyboard just closed (including via iOS ✓ button) — snap back instantly
        snapIosViewportToTop(true);
        requestAnimationFrame(() => snapIosViewportToTop(true));
        setTimeout(() => snapIosViewportToTop(true), 80);
        setTimeout(() => snapIosViewportToTop(true), 220);
      }
    };
    window.visualViewport.addEventListener("resize", onViewportChange);
    window.visualViewport.addEventListener("scroll", () => {
      const vv = window.visualViewport;
      if (!vv) return;
      if (window.innerHeight - vv.height < 60 && (window.scrollY > 0 || vv.offsetTop > 0) && !isUserTyping()) {
        snapIosViewportToTop(true);
      }
    });
  }

  document.addEventListener("focusout", (e) => {
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
      snapIosViewportToTop(true);
      requestAnimationFrame(() => snapIosViewportToTop(false));
      setTimeout(resetIosViewport, 80);
      setTimeout(resetIosViewport, 220);
      setTimeout(resetIosViewport, 420);
    }
  });

  // Auto-resize multi-line chat textareas (Live Chat & WhatsApp Center) up to 132px
  function autoResizeChatTextarea(el) {
    if (!el) return;
    el.style.height = "44px";
    const next = Math.min(Math.max(el.scrollHeight, 44), 132);
    el.style.height = next + "px";
  }
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t && (t.id === "adminChatReply" || t.id === "waReply")) {
      autoResizeChatTextarea(t);
    }
  });
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f && (f.id === "adminChatComposer" || f.id === "waComposer")) {
      setTimeout(() => {
        const ta = f.querySelector("#adminChatReply, #waReply");
        if (ta && !ta.value) ta.style.height = "44px";
      }, 60);
    }
  });

  const PRIMARY_TABS = [
    {
      key: "virtual-office",
      label: "AI HQ",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><circle cx="19" cy="5" r="1.4"/></svg>',
      badgeSources: ["voApprovalNavBadge"],
    },
    {
      key: "whatsapp",
      label: "Chats",
      icon: '<svg viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
      badgeSources: ["whatsappUnreadBadge", "chatUnreadBadge"],
    },
    {
      key: "odoo-director-dashboard",
      label: "Finance",
      icon: '<svg viewBox="0 0 24 24"><line x1="12" y1="2" x2="12" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
      matchViews: ["odoo-director-dashboard", "general-ledger", "transaction-input", "sales", "purchase", "inventory"],
    },
    {
      key: "research-schedule",
      label: "R&D",
      icon: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="3"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    },
  ];

  function getActiveViewName() {
    const activeLink = document.querySelector(".sidebar .side-link.active");
    if (activeLink?.dataset?.view) return activeLink.dataset.view;
    const activeView = document.querySelector(".admin-main .view.active");
    if (activeView?.id?.startsWith("view-")) return activeView.id.slice(5);
    return "virtual-office";
  }

  function clickSidebarView(viewName) {
    if (pendingAppUpdate && !isUserTyping() && !reloadingForUpdate) {
      reloadingForUpdate = true;
      window.location.reload();
      return true;
    }
    const btn = document.querySelector(`.sidebar .side-link[data-view="${viewName}"]`);
    if (btn) {
      btn.click();
      setTimeout(() => {
        triggerActiveViewRefresh(viewName);
        checkAppUpdate(false);
      }, 120);
      return true;
    }
    return false;
  }

  function sumBadges(ids) {
    if (!Array.isArray(ids)) return 0;
    let total = 0;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      const n = parseInt((el.textContent || "").trim(), 10);
      if (Number.isFinite(n) && n > 0) total += n;
    }
    return total;
  }

  function buildMobilePwaNav() {
    const adminApp = document.getElementById("adminApp");
    if (!adminApp || document.getElementById("pwaBottomNav")) return;

    // Bottom Navigation Bar
    const nav = document.createElement("nav");
    nav.id = "pwaBottomNav";
    nav.className = "pwa-bottom-nav";
    nav.setAttribute("aria-label", "Navigasi Mobile PILARK CMS");

    PRIMARY_TABS.forEach((tab) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pwa-tab-btn";
      b.dataset.pwaTab = tab.key;
      b.innerHTML = `${tab.icon}<span class="pwa-tab-lbl">${tab.label}</span><span class="pwa-tab-badge" hidden>0</span>`;
      b.addEventListener("click", () => {
        closeSheet();
        clickSidebarView(tab.key);
        setTimeout(syncState, 40);
      });
      nav.appendChild(b);
    });

    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.id = "pwaMenuTabBtn";
    menuBtn.className = "pwa-tab-btn";
    menuBtn.innerHTML = '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/></svg><span class="pwa-tab-lbl">Menu</span>';
    menuBtn.addEventListener("click", () => {
      if (sheet.classList.contains("open")) closeSheet();
      else openSheet();
    });
    nav.appendChild(menuBtn);

    // Bottom Sheet Backdrop & Drawer ("All Menus")
    const backdrop = document.createElement("div");
    backdrop.id = "pwaMenuBackdrop";
    backdrop.className = "pwa-menu-backdrop";
    backdrop.addEventListener("click", closeSheet);

    const sheet = document.createElement("aside");
    sheet.id = "pwaMenuSheet";
    sheet.className = "pwa-menu-sheet";
    sheet.setAttribute("aria-label", "Semua Menu PILARK CMS");
    sheet.innerHTML = `
      <div class="pwa-sheet-grab"></div>
      <div class="pwa-sheet-head">
        <b>PILARK CMS Menu</b>
        <button type="button" class="pwa-sheet-close" id="pwaSheetCloseBtn" aria-label="Tutup menu">×</button>
      </div>
      <div class="pwa-sheet-scroll" id="pwaSheetScroll"></div>
    `;

    adminApp.appendChild(nav);
    adminApp.appendChild(backdrop);
    adminApp.appendChild(sheet);

    sheet.querySelector("#pwaSheetCloseBtn")?.addEventListener("click", closeSheet);

    // Populate "All Menus" dynamically from real sidebar so RBAC permissions are always 100% respected
    function renderSheetItems() {
      const container = sheet.querySelector("#pwaSheetScroll");
      if (!container) return;
      container.innerHTML = "";
      const activeView = getActiveViewName();

      document.querySelectorAll(".sidebar .sidebar-menu-group").forEach((groupEl) => {
        const links = Array.from(groupEl.querySelectorAll(".side-link")).filter(
          (l) => !l.hidden && l.style.display !== "none",
        );
        if (!links.length) return;
        const titleText = (groupEl.querySelector(".sidebar-parent span")?.textContent || "").trim();

        const wrap = document.createElement("div");
        wrap.className = "pwa-sheet-group";
        wrap.innerHTML = `<div class="pwa-sheet-group-title">${titleText}</div>`;
        const grid = document.createElement("div");
        grid.className = "pwa-sheet-grid";

        links.forEach((link) => {
          const viewKey = link.dataset.view || "";
          const badgeEl = link.querySelector(".chat-unread-badge");
          const badgeVal = badgeEl && !badgeEl.hidden ? parseInt((badgeEl.textContent || "").trim(), 10) : 0;
          // Clone label without badge digits
          const clone = link.cloneNode(true);
          clone.querySelectorAll(".chat-unread-badge").forEach((n) => n.remove());
          const label = (clone.textContent || "").trim();

          const item = document.createElement("button");
          item.type = "button";
          item.className = "pwa-sheet-item" + (viewKey === activeView ? " active" : "");
          item.innerHTML = `<span>${label}</span>${badgeVal > 0 ? `<span class="pwa-item-badge">${badgeVal}</span>` : ""}`;
          item.addEventListener("click", () => {
            closeSheet();
            link.click();
            setTimeout(syncState, 40);
          });
          grid.appendChild(item);
        });

        wrap.appendChild(grid);
        container.appendChild(wrap);
      });

      // Footer actions (View Website & Logout)
      const footer = document.createElement("div");
      footer.className = "pwa-sheet-footer";
      const siteLink = document.createElement("a");
      siteLink.href = "index.html";
      siteLink.target = "_blank";
      siteLink.rel = "noopener";
      siteLink.className = "pwa-sheet-item is-site";
      siteLink.textContent = "View Website ↗";
      footer.appendChild(siteLink);

      const logoutBtn = document.createElement("button");
      logoutBtn.type = "button";
      logoutBtn.className = "pwa-sheet-item is-logout";
      logoutBtn.textContent = "Logout";
      logoutBtn.addEventListener("click", () => {
        closeSheet();
        document.getElementById("logoutBtn")?.click();
      });
      footer.appendChild(logoutBtn);
      container.appendChild(footer);
    }

    function openSheet() {
      renderSheetItems();
      backdrop.classList.add("open");
      sheet.classList.add("open");
      menuBtn.classList.add("active");
    }

    function closeSheet() {
      backdrop.classList.remove("open");
      sheet.classList.remove("open");
      menuBtn.classList.remove("active");
    }

    function syncState() {
      const activeView = getActiveViewName();
      PRIMARY_TABS.forEach((tab) => {
        const btn = nav.querySelector(`[data-pwa-tab="${tab.key}"]`);
        if (!btn) return;
        const matchList = tab.matchViews || [tab.key];
        const isActive = matchList.includes(activeView);
        btn.classList.toggle("active", isActive);

        const badge = btn.querySelector(".pwa-tab-badge");
        if (badge && tab.badgeSources) {
          const cnt = sumBadges(tab.badgeSources);
          badge.hidden = cnt <= 0;
          badge.textContent = cnt > 99 ? "99+" : String(cnt);
        }
      });
    }

    // Observe sidebar active view & unread badge changes live
    const sidebar = document.querySelector(".sidebar");
    if (sidebar && typeof MutationObserver === "function") {
      const obs = new MutationObserver(syncState);
      obs.observe(sidebar, { subtree: true, attributes: true, childList: true, characterData: true });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && sheet.classList.contains("open")) closeSheet();
    });

    syncState();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", buildMobilePwaNav);
  } else {
    buildMobilePwaNav();
  }
})();
