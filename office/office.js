// ============================================================================
// PILARK AI Digital Office — Standalone Full-Screen Spatial Controller
// Manages:
//   1. Real-time cursor proximity -> translucent-to-solid glass morphism
//   2. Click/tap-to-solid pinning & click-on-3D-stage to release back to glass
//   3. Floating workspace drawer synced seamlessly with virtual-office.js
//   4. Shared Supabase Auth session (auto-login if already logged into CMS)
// ============================================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const PROXIMITY_RADIUS = 165;

  const SHEET_TITLES = {
    floor: "AI Team & Work Board",
    command: "Command Center",
    social: "Social Media Studio · MAYA",
    approvals: "Hybrid Approval Queue",
    policies: "24/7 Automations & Policies",
    briefings: "Executive Briefings & Audit Log",
  };

  let sheetPinnedSolid = false;
  let currentDrawerTab = null;

  // ==========================================================================
  // 1. SPATIAL PROXIMITY + CLICK-TO-SOLID GLASS ENGINE
  // ==========================================================================
  function initGlassProximityEngine() {
    let pointerX = -9999;
    let pointerY = -9999;
    let rafPending = false;

    function updateProximity() {
      rafPending = false;
      const panels = document.querySelectorAll("[data-glass-panel]");
      for (const el of panels) {
        if (el.hidden || el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const dx = Math.max(rect.left - pointerX, 0, pointerX - rect.right);
        const dy = Math.max(rect.top - pointerY, 0, pointerY - rect.bottom);
        const dist = Math.hypot(dx, dy);

        if (dist <= 0.5) {
          el.style.setProperty("--prox", "1");
          el.classList.add("is-hovered");
        } else {
          el.classList.remove("is-hovered");
          if (dist < PROXIMITY_RADIUS) {
            const norm = 1 - dist / PROXIMITY_RADIUS;
            const eased = Math.pow(norm, 1.35);
            el.style.setProperty("--prox", eased.toFixed(3));
          } else {
            el.style.setProperty("--prox", "0");
          }
        }
      }
    }

    function scheduleUpdate(x, y) {
      pointerX = x;
      pointerY = y;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(updateProximity);
      }
    }

    window.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      scheduleUpdate(e.clientX, e.clientY);
    }, { passive: true });

    document.addEventListener("pointerleave", () => {
      scheduleUpdate(-9999, -9999);
    });

    // Click / Tap on any glass panel locks it SOLID for crisp reading & interaction
    document.addEventListener("pointerdown", (e) => {
      const hitPanel = e.target.closest?.("[data-glass-panel]");
      const sheet = $("officeWorkspaceSheet");
      if (hitPanel) {
        hitPanel.classList.add("is-solid");
        // Release other non-pinned panels back to translucent glass
        document.querySelectorAll("[data-glass-panel].is-solid").forEach((other) => {
          if (other === hitPanel) return;
          if (other === sheet && sheetPinnedSolid) return;
          if (other.dataset.glassSolidFocus === "true") return;
          other.classList.remove("is-solid");
        });
      } else {
        // Clicked on 3D office backdrop -> gracefully return non-pinned panels to translucent glass
        document.querySelectorAll("[data-glass-panel].is-solid").forEach((p) => {
          if (p === sheet && sheetPinnedSolid) return;
          if (p.dataset.glassSolidFocus === "true") return;
          p.classList.remove("is-solid");
        });
      }
    }, { passive: true });
  }

  // ==========================================================================
  // 2. FLOATING WORKSPACE SHEET & SPATIAL DOCK CONTROLLER
  // ==========================================================================
  function openWorkspaceTab(tabName) {
    if (tabName === "social" || tabName === "policies") {
      const dockBtn = document.querySelector(`[data-vo-tab="${tabName}"]`);
      if (dockBtn && (dockBtn.hidden || dockBtn.style.display === "none")) {
        tabName = "floor";
      }
    }
    const sheet = $("officeWorkspaceSheet");
    if (!sheet) return;
    currentDrawerTab = tabName;
    sheet.hidden = false;
    sheet.classList.add("is-solid");

    if ($("officeSheetTitle")) {
      $("officeSheetTitle").textContent = SHEET_TITLES[tabName] || "AI Virtual Office";
    }

    const stageBtn = $("office3dOnlyBtn");
    if (stageBtn) stageBtn.classList.remove("active");

    document.querySelectorAll("[data-vo-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.voTab === tabName);
    });
    document.querySelectorAll("[data-vo-panel]").forEach((p) => {
      p.hidden = p.dataset.voPanel !== tabName;
    });
  }

  function closeWorkspaceSheet() {
    const sheet = $("officeWorkspaceSheet");
    if (sheet) {
      sheet.hidden = true;
      if (!sheetPinnedSolid) sheet.classList.remove("is-solid");
    }
    currentDrawerTab = null;
    document.querySelectorAll("[data-vo-tab]").forEach((btn) => btn.classList.remove("active"));
    const stageBtn = $("office3dOnlyBtn");
    if (stageBtn) stageBtn.classList.add("active");
    window.dispatchEvent(new Event("resize"));
  }

  function bindSpatialControls() {
    // Dock buttons open the floating translucent-to-solid workspace sheet
    document.querySelectorAll("[data-office-drawer]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const tab = btn.dataset.officeDrawer;
        const sheet = $("officeWorkspaceSheet");
        if (sheet && !sheet.hidden && currentDrawerTab === tab) {
          e.stopImmediatePropagation();
          closeWorkspaceSheet();
          requestAnimationFrame(closeWorkspaceSheet);
          return;
        }
        openWorkspaceTab(tab);
      });
    });

    // "3D Stage" dock button closes workspace sheet for 100% pure full-screen 3D
    $("office3dOnlyBtn")?.addEventListener("click", closeWorkspaceSheet);
    $("officeCloseSheetBtn")?.addEventListener("click", closeWorkspaceSheet);

    // KPI pills in topbar jump straight to their matching panel
    document.querySelectorAll("[data-office-open]").forEach((pill) => {
      pill.addEventListener("click", () => {
        const tab = pill.dataset.officeOpen;
        const dockTab = document.querySelector(`[data-vo-tab="${tab}"]`);
        if (dockTab) {
          dockTab.click();
          if ($("officeWorkspaceSheet")?.hidden) openWorkspaceTab(tab);
        } else {
          openWorkspaceTab(tab);
        }
      });
    });

    // Pin Solid toggle on floating workspace sheet
    $("officePinSheetBtn")?.addEventListener("click", (e) => {
      sheetPinnedSolid = !sheetPinnedSolid;
      const btn = e.currentTarget;
      const sheet = $("officeWorkspaceSheet");
      btn.classList.toggle("active", sheetPinnedSolid);
      btn.setAttribute("aria-pressed", String(sheetPinnedSolid));
      btn.textContent = sheetPinnedSolid ? "📌 Terkunci Solid" : "📌 Solid";
      if (sheet) sheet.classList.toggle("is-solid", sheetPinnedSolid);
    });

    // Expand / Compact sheet width toggle
    $("officeWideSheetBtn")?.addEventListener("click", (e) => {
      const sheet = $("officeWorkspaceSheet");
      if (!sheet) return;
      const wide = sheet.classList.toggle("is-wide");
      e.currentTarget.classList.toggle("active", wide);
      e.currentTarget.setAttribute("aria-pressed", String(wide));
      e.currentTarget.textContent = wide ? "⤡ Normal" : "⤢ Lebar";
    });

    // Zen / Cinema mode toggle (whisper-thin HUD until approached)
    $("officeZenBtn")?.addEventListener("click", (e) => {
      const zen = document.body.classList.toggle("office-zen");
      e.currentTarget.classList.toggle("active", zen);
      e.currentTarget.setAttribute("aria-pressed", String(zen));
      if (zen) closeWorkspaceSheet();
    });

    // Native Browser Fullscreen toggle
    $("officeFullscreenBtn")?.addEventListener("click", async (e) => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
          e.currentTarget.classList.add("active");
        } else {
          await document.exitFullscreen();
          e.currentTarget.classList.remove("active");
        }
      } catch (err) {
        console.warn("Fullscreen unavailable:", err);
      }
    });

    // Sync programmatic tab jumps from virtual-office.js (e.g., 3D "Instruct Agent",
    // Report Modal "Buka Command Center", or "Delegate Action" -> auto-open sheet!)
    const triggerCommandOpen = () => {
      setTimeout(() => openWorkspaceTab("command"), 20);
    };
    $("vo3dInspCommand")?.addEventListener("click", triggerCommandOpen);
    $("voMayaChatBtn")?.addEventListener("click", triggerCommandOpen);
    $("voReportOpenChatBtn")?.addEventListener("click", triggerCommandOpen);
    $("voReportReplyForm")?.addEventListener("submit", triggerCommandOpen);
    document.querySelectorAll("[data-vo-report-quick]").forEach((btn) => {
      btn.addEventListener("click", triggerCommandOpen);
    });

    // Also catch delegated "[data-delegate-action]" button clicks inside briefings
    document.addEventListener("click", (e) => {
      if (e.target.closest?.("[data-delegate-action]") || e.target.closest?.("[data-desk-command]")) {
        triggerCommandOpen();
      }
    });

    // Keyboard shortcut: Esc closes report modal first, otherwise returns to pure 3D view
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const modal = $("voReportModal");
      if (modal && !modal.hidden) {
        modal.hidden = true;
        return;
      }
      const insp = $("vo3dInspector");
      if (insp && !insp.hidden) {
        insp.hidden = true;
      }
      if (!$("officeWorkspaceSheet")?.hidden) {
        closeWorkspaceSheet();
      }
    });
  }

  // ==========================================================================
  // 2B. DYNAMIC MOBILE HUD LAYOUT SYNC (Zero Topbar / Dock Overlap on iPhone)
  // ==========================================================================
  function initMobileHudLayoutSync() {
    const topbar = document.querySelector(".office-topbar");
    const dock = document.querySelector(".office-nav-dock");
    const update = () => {
      if (topbar && !topbar.hidden) {
        const r = topbar.getBoundingClientRect();
        if (r.height > 0) {
          document.documentElement.style.setProperty("--office-top-h", `${Math.ceil(r.bottom)}px`);
        }
      }
      if (dock && !dock.hidden) {
        const dr = dock.getBoundingClientRect();
        if (dr.height > 0) {
          document.documentElement.style.setProperty("--office-dock-bottom", `${Math.ceil(dr.bottom)}px`);
        }
      }
    };
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(update);
      if (topbar) ro.observe(topbar);
      if (dock) ro.observe(dock);
    }
    const scheduleUpdate = () => {
      requestAnimationFrame(update);
      setTimeout(update, 120);
      setTimeout(update, 360);
    };
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    window.addEventListener("orientationchange", scheduleUpdate, { passive: true });
    window.visualViewport?.addEventListener("resize", scheduleUpdate, { passive: true });
    scheduleUpdate();
  }

  // ==========================================================================
  // 3. UNIFIED PORTAL AUTH BRIDGE (Redirects to single /admin.html login page)
  // ==========================================================================
  const PORTAL_OFFICE_KEY = "pilark_office_entered_v1";
  const PORTAL_CMS_KEY = "pilark_cms_entered_v1";

  function redirectToUnifiedLogin() {
    sessionStorage.removeItem(PORTAL_OFFICE_KEY);
    window.location.replace("/admin.html?target=office");
  }

  async function verifyOfficeAccess(client) {
    try {
      const { data, error } = await client.rpc("cms_get_my_access");
      if (error) return true;
      const roles = Array.isArray(data?.roles) ? data.roles : [];
      const perms = Array.isArray(data?.permissions) ? data.permissions : [];
      if (roles.includes("admin") || perms.includes("*") || perms.includes("ai_office.view") || perms.includes("ai_office.manage")) {
        return true;
      }
      return false;
    } catch (_) {
      return true;
    }
  }

  async function enterSpatialOffice() {
    if ($("officeLoginOverlay")) $("officeLoginOverlay").hidden = true;
    if ($("officeApp")) $("officeApp").hidden = false;

    if (typeof window.initVirtualOffice === "function") {
      await window.initVirtualOffice();
    }

    closeWorkspaceSheet();
    initMobileHudLayoutSync();

    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    setTimeout(() => window.dispatchEvent(new Event("resize")), 260);
  }

  async function bootstrap() {
    initGlassProximityEngine();
    bindSpatialControls();

    const client = window.PILARK_CMS?.client;
    if (!client) {
      redirectToUnifiedLogin();
      return;
    }

    $("officeLogoutBtn")?.addEventListener("click", async () => {
      try {
        await client.auth.signOut();
      } catch (_) {}
      sessionStorage.removeItem(PORTAL_OFFICE_KEY);
      sessionStorage.removeItem(PORTAL_CMS_KEY);
      window.location.href = "/admin.html?target=office";
    });

    const params = new URLSearchParams(window.location.search);
    const directFromCms = params.get("direct") === "1";
    const enteredViaPortal = sessionStorage.getItem(PORTAL_OFFICE_KEY) === "1";
    // Consume one-time handoff flag immediately so refreshing /office/ returns to the unified portal selector
    sessionStorage.removeItem(PORTAL_OFFICE_KEY);

    try {
      const { data: { session } } = await client.auth.getSession();
      if (!session || (!directFromCms && !enteredViaPortal)) {
        redirectToUnifiedLogin();
        return;
      }
      const allowed = await verifyOfficeAccess(client);
      if (!allowed) {
        redirectToUnifiedLogin();
        return;
      }
      if (directFromCms && window.history?.replaceState) {
        window.history.replaceState({}, "", window.location.pathname);
      }
      await enterSpatialOffice();
    } catch (_) {
      redirectToUnifiedLogin();
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
