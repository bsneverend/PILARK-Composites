// ============================================================================
// PILARK Digital / Virtual Office — Realistic 3D Corporate Office Simulation
// ============================================================================
// Grade-A modern corporate office for PT Panca Integra Laguna Reksa (PILARK)
// featuring:
//   - Realistic warm architectural interior (oak corridors, carpet zones,
//     panoramic city-view windows, PILARK wooden reception wall, glass meeting
//     room, document/printer hub, coffee pantry, composite product showcase)
//   - 7 articulated human-proportioned 3D employees in professional attire
//   - Autonomous corridor walking simulation: typing at dual monitors,
//     walking to colleagues' desks to coordinate, meeting at the conference
//     table, visiting the printer/document hub, and grabbing coffee
//   - Synced in real time with Supabase AI Virtual Office status & tasks
// ============================================================================

(function () {
  // Architectural workstation layout inside the 22m x 18m office floor (8 AI Employees)
  // sideDir (+1 or -1 in desk local X) defines the open corridor side used to step out of the desk without ever clipping it
  const DESK_LAYOUT = {
    coo:          { x: 0,    z: -5.4, rot: 0,            zone: "Executive Office",  accent: "#0284c7", chairZ: -0.68, standX: 1.95,  standZ: -3.9, sideDir: 1 },
    sales:        { x: -6.5, z: -2.0, rot: Math.PI / 2,  zone: "Sales & CRM",       accent: "#0369a1", chairZ: -0.64, standX: -5.1,  standZ: -0.35, sideDir: -1 },
    cs:           { x: 6.5,  z: -2.0, rot: -Math.PI / 2, zone: "Customer Care",     accent: "#0d9488", chairZ: -0.64, standX: 5.1,   standZ: -0.35, sideDir: 1 },
    finance:      { x: -6.5, z: 2.6,  rot: Math.PI / 2,  zone: "Finance & Odoo",    accent: "#6d28d9", chairZ: -0.64, standX: -5.1,  standZ: 0.95,  sideDir: 1 },
    ops:          { x: 6.5,  z: 2.6,  rot: -Math.PI / 2, zone: "Supply Chain",      accent: "#d97706", chairZ: -0.64, standX: 5.1,   standZ: 0.95,  sideDir: -1 },
    admin_ga:     { x: -5.2, z: 6.4,  rot: Math.PI,      zone: "Admin & HR/GA",     accent: "#2563eb", chairZ: -0.64, standX: -3.55, standZ: 5.05,  sideDir: -1 },
    content_rd:   { x: 5.2,  z: 6.4,  rot: Math.PI,      zone: "Brand & R&D",       accent: "#059669", chairZ: -0.64, standX: 3.55,  standZ: 5.05,  sideDir: 1 },
    social_brand: { x: -6.5, z: -5.6, rot: Math.PI / 2,  zone: "Social & Branding", accent: "#e11d48", chairZ: -0.64, standX: -5.0,  standZ: -3.8,  sideDir: -1, sideOffset: 1.8 },
  };

  // Realistic human corporate appearance profiles for the 8 PILARK AI employees
  const EMPLOYEE_PROFILES = {
    coo:          { gender: "f", skin: 0xf1c29b, hair: 0x1c1917, jacket: 0x0f2942, shirt: 0xffffff, pants: 0x1e293b, tie: 0x0284c7, hairStyle: "bun" },
    sales:        { gender: "m", skin: 0xe6b48a, hair: 0x1e1b18, jacket: 0x1e3a5f, shirt: 0xe0f2fe, pants: 0x1f2937, tie: 0x0369a1, hairStyle: "short" },
    cs:           { gender: "f", skin: 0xf3c8a4, hair: 0x2c1d14, jacket: 0x0f766e, shirt: 0xffffff, pants: 0x1e293b, tie: null,     hairStyle: "bob", headset: true },
    finance:      { gender: "f", skin: 0xf2c5a0, hair: 0x1f1712, jacket: 0x312e81, shirt: 0xf8fafc, pants: 0x1e293b, tie: null,     hairStyle: "bob", glasses: true },
    ops:          { gender: "f", skin: 0xdfac82, hair: 0x231810, jacket: 0x334155, shirt: 0xfff7ed, pants: 0x1e293b, tie: 0xd97706, hairStyle: "ponytail" },
    admin_ga:     { gender: "f", skin: 0xf0c49e, hair: 0x1f1916, jacket: 0x1d4ed8, shirt: 0xffffff, pants: 0x1e293b, tie: null,     hairStyle: "bob" },
    content_rd:   { gender: "m", skin: 0xe9bc95, hair: 0x271d16, jacket: 0x065f46, shirt: 0xf0fdf4, pants: 0x334155, tie: null,     hairStyle: "short", glasses: true },
    social_brand: { gender: "f", skin: 0xf2c59f, hair: 0x241712, jacket: 0x9f1239, shirt: 0xfff1f2, pants: 0x1e293b, tie: null,     hairStyle: "ponytail" },
  };

  // Shared office destinations — all placed cleanly OUTSIDE conference table, chairs, desks & cabinets
  const OFFICE_POINTS = {
    meeting_n:    { id: "meeting_n",    x: 0.0,   z: -1.95, faceX: 0,     faceZ: 1.0,  label: "Meeting Sync" },
    meeting_nw:   { id: "meeting_nw",   x: -2.95, z: -0.2,  faceX: 0,     faceZ: 0.4,  label: "Team Briefing" },
    meeting_w:    { id: "meeting_w",    x: -2.95, z: 1.0,   faceX: 0,     faceZ: 1.0,  label: "Team Briefing" },
    meeting_sw:   { id: "meeting_sw",   x: -2.95, z: 2.2,   faceX: 0,     faceZ: 1.6,  label: "Project Sync" },
    meeting_ne:   { id: "meeting_ne",   x: 2.95,  z: -0.2,  faceX: 0,     faceZ: 0.4,  label: "Operations Sync" },
    meeting_e:    { id: "meeting_e",    x: 2.95,  z: 1.0,   faceX: 0,     faceZ: 1.0,  label: "Team Briefing" },
    meeting_s:    { id: "meeting_s",    x: 0.0,   z: 3.95,  faceX: 0,     faceZ: 1.0,  label: "Reviewing Board" },
    printer:      { id: "printer",      x: -8.5,  z: 5.5,   faceX: -10.1, faceZ: 5.5,  label: "Document Hub" },
    pantry:       { id: "pantry",       x: 8.45,  z: -5.4,  faceX: 10.1,  faceZ: -5.4, label: "Coffee Break" },
    showcase:     { id: "showcase",     x: 0.0,   z: 6.75,  faceX: 0,     faceZ: 8.2,  label: "Checking Samples" },
    exec_visit:   { id: "exec_visit",   x: 1.9,   z: -3.45, faceX: 0,     faceZ: -5.4, label: "Reporting to COO" },
    exec_visit_w: { id: "exec_visit_w", x: -1.9,  z: -3.45, faceX: 0,     faceZ: -5.4, label: "Executive Sync" },
  };

  const CAMERA_PRESETS = {
    overview:   { theta: 0.44, phi: 0.94, radius: 19.5, tx: 0,    ty: 0.9, tz: 0.6 },
    executive:  { theta: 0.18, phi: 1.04, radius: 7.5,  tx: 0,    ty: 1.2, tz: -5.0 },
    commercial: { theta: -0.4, phi: 0.98, radius: 12.2, tx: 0,    ty: 1.0, tz: -1.6 },
    finance:    { theta: 0.78, phi: 1.02, radius: 9.8,  tx: -5.8, ty: 1.0, tz: 2.5 },
    operations: { theta: -0.78,phi: 1.02, radius: 9.8,  tx: 5.8,  ty: 1.0, tz: 2.5 },
    innovation: { theta: -0.15,phi: 1.02, radius: 10.6, tx: 0,    ty: 1.0, tz: 5.8 },
  };

  // Procedural Canvas Textures (zero external image files required!)
  function makeWoodTexture(THREE) {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#c8a982";
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) {
      g.fillStyle = y % 64 === 0 ? "#c3a27a" : "#cca983";
      g.fillRect(0, y, 256, 30);
      g.fillStyle = "rgba(92,64,36,0.16)";
      g.fillRect(0, y + 30, 256, 2);
      for (let s = 0; s < 5; s++) {
        g.fillStyle = "rgba(110,75,40,0.06)";
        g.fillRect(0, y + s * 6, 256, 2);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(7, 6);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeCarpetTexture(THREE) {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#cfd8e0";
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "rgba(100,116,139,0.22)";
    g.lineWidth = 2;
    g.strokeRect(1, 1, 126, 126);
    for (let i = 0; i < 240; i++) {
      g.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.12)" : "rgba(71,85,105,0.08)";
      g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeBrandWallTexture(THREE) {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 320;
    const g = c.getContext("2d");

    function paintPlaqueBase() {
      const grad = g.createLinearGradient(0, 0, 1024, 320);
      grad.addColorStop(0, "#081724");
      grad.addColorStop(0.5, "#0f263a");
      grad.addColorStop(1, "#081724");
      g.fillStyle = grad;
      g.fillRect(0, 0, 1024, 320);

      // Subtle architectural metallic top bevel & inner frame
      g.fillStyle = "rgba(125, 211, 252, 0.22)";
      g.fillRect(0, 0, 1024, 3);
      g.strokeStyle = "rgba(148, 218, 248, 0.16)";
      g.lineWidth = 2;
      g.strokeRect(18, 16, 988, 272);

      // Signature PILARK cyan architectural bottom accent strip
      const barGrad = g.createLinearGradient(0, 0, 1024, 0);
      barGrad.addColorStop(0, "#0284c7");
      barGrad.addColorStop(0.5, "#38bdf8");
      barGrad.addColorStop(1, "#0284c7");
      g.fillStyle = barGrad;
      g.fillRect(0, 300, 1024, 20);

      // Subtle executive subtitle
      g.fillStyle = "#8ed6f6";
      g.font = "700 22px Inter, 'Space Grotesk', sans-serif";
      g.textAlign = "center";
      g.fillText("D I G I T A L   H E A D Q U A R T E R S", 512, 266);
    }

    paintPlaqueBase();

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 8;

    // Load the official vector PILARK Composites logo onto the 3D headquarters plaque
    const logoImg = new Image();
    logoImg.crossOrigin = "anonymous";
    logoImg.onload = () => {
      paintPlaqueBase();
      const targetW = 740;
      const aspect = (logoImg.naturalWidth && logoImg.naturalHeight)
        ? logoImg.naturalWidth / logoImg.naturalHeight
        : 1125 / 240;
      const targetH = targetW / aspect;
      const x = (1024 - targetW) / 2;
      const y = 44 + (168 - targetH) / 2;
      g.drawImage(logoImg, x, y, targetW, targetH);
      tex.needsUpdate = true;
    };
    logoImg.onerror = () => {
      g.fillStyle = "#ffffff";
      g.font = "bold 92px 'Space Grotesk', Inter, sans-serif";
      g.textAlign = "center";
      g.fillText("PILARK", 512, 165);
      tex.needsUpdate = true;
    };
    logoImg.src = "/assets/pilark-logo-footer.svg";

    return tex;
  }

  function makeScreenTexture(THREE, accentHex, title) {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 160;
    const g = c.getContext("2d");
    g.fillStyle = "#f8fafc";
    g.fillRect(0, 0, 256, 160);
    g.fillStyle = "#0f172a";
    g.fillRect(0, 0, 256, 26);
    g.fillStyle = accentHex;
    g.fillRect(10, 8, 56, 10);
    g.fillStyle = "#e2e8f0";
    g.fillRect(12, 38, 96, 46);
    g.fillRect(118, 38, 126, 46);
    // Mini bar chart
    const bars = [26, 42, 34, 52, 46, 58];
    bars.forEach((h, idx) => {
      g.fillStyle = idx % 2 === 0 ? accentHex : "#0f172a";
      g.fillRect(16 + idx * 18, 148 - h, 11, h);
    });
    // Text rows
    g.fillStyle = "#cbd5e1";
    for (let r = 0; r < 4; r++) {
      g.fillRect(136, 98 + r * 13, 102 - (r % 2) * 24, 6);
    }
    if (title) {
      g.fillStyle = "#94a3b8";
      g.font = "bold 11px Inter, sans-serif";
      g.fillText(title, 76, 17);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeZoneSignTexture(THREE, title, subtitle, accentHex, iconType) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 148;
    const g = c.getContext("2d");

    // Sleek dark architectural plaque
    const bg = g.createLinearGradient(0, 0, 512, 148);
    bg.addColorStop(0, "#091826");
    bg.addColorStop(1, "#12293d");
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 148);

    // Thin top & left accent bar
    g.fillStyle = accentHex;
    g.fillRect(0, 0, 12, 148);
    g.fillStyle = "rgba(255,255,255,0.14)";
    g.strokeStyle = "rgba(148,218,248,0.28)";
    g.lineWidth = 3;
    g.strokeRect(4, 4, 504, 140);

    // Minimal crisp vector icon on left
    g.save();
    g.translate(64, 74);
    g.strokeStyle = accentHex;
    g.fillStyle = accentHex;
    g.lineWidth = 5;
    g.lineCap = "round";
    g.lineJoin = "round";
    if (iconType === "coffee") {
      // Espresso cup + steam waves
      g.strokeRect(-22, -6, 36, 30);
      g.beginPath();
      g.arc(14, 8, 9, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      g.beginPath();
      g.moveTo(-26, 28);
      g.lineTo(22, 28);
      g.stroke();
      g.beginPath();
      g.moveTo(-10, -16);
      g.quadraticCurveTo(-15, -24, -10, -32);
      g.moveTo(4, -16);
      g.quadraticCurveTo(-1, -24, 4, -32);
      g.stroke();
    } else if (iconType === "printer") {
      // Multifunction copier/printer silhouette
      g.strokeRect(-18, -28, 36, 18);
      g.strokeRect(-28, -10, 56, 26);
      g.fillStyle = "#ffffff";
      g.fillRect(-15, 6, 30, 22);
      g.strokeRect(-15, 6, 30, 22);
      g.fillStyle = accentHex;
      g.fillRect(14, -4, 7, 7);
    } else {
      // Composite pipe / sample icon
      g.beginPath();
      g.arc(-8, 0, 18, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(-8, 0, 8, 0, Math.PI * 2);
      g.stroke();
      g.strokeRect(12, -16, 16, 32);
    }
    g.restore();

    // Crisp typography
    g.fillStyle = "#ffffff";
    g.font = "800 34px Inter, 'Space Grotesk', sans-serif";
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.fillText(title, 114, 58);

    g.fillStyle = "#9ad3ee";
    g.font = "700 20px Inter, sans-serif";
    g.fillText(subtitle, 114, 102);

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  class PilarkVirtualOffice3D {
    constructor(containerId, hudLayerId, callbacks = {}) {
      this.container = document.getElementById(containerId);
      this.hudLayer = document.getElementById(hudLayerId);
      this.callbacks = callbacks;
      this.THREE = window.THREE;
      this.agents = [];
      this.approvals = [];
      this.agentNodes = new Map();
      this.pickables = [];
      this.selectedKey = null;
      this.autoOrbit = false; // Stable corporate architectural camera by default
      this.nightMode = false; // Bright natural corporate daylight by default!
      this.destroyed = false;
      this.clock = null;
      this.animFrame = null;

      const isNarrow = (this.container?.clientWidth || window.innerWidth) < 640;
      const startPreset = { ...CAMERA_PRESETS.overview, radius: isNarrow ? 25.0 : CAMERA_PRESETS.overview.radius };
      this.cam = { ...startPreset };
      this.targetCam = { ...startPreset };
      this.dragging = false;
      this.panning = false;
      this.dragMoved = false;
      this.lastX = 0;
      this.lastY = 0;
      this.activePointers = new Map();
      this.pinchStartDist = null;
      this.pinchStartRadius = null;

      if (!this.container || !this.THREE) {
        this.renderFallback("WebGL / Three.js belum dimuat.");
        return;
      }
      this.initScene();
      this.buildCorporateOffice();
      this.buildAllWorkstationsAndHumans();
      this.buildNavigationGrid();
      this.bindInteraction();
      this.applyLightingMode(false);
      this.seedInitialOfficeLife();
      this.animate();
    }

    renderFallback(message) {
      if (!this.container) return;
      this.container.innerHTML = `<div class="vo3d-fallback"><b>3D Virtual Office tidak tersedia di browser ini</b><span>${message}</span></div>`;
    }

    initScene() {
      const THREE = this.THREE;
      const w = Math.max(this.container.clientWidth || 960, 300);
      const h = Math.max(this.container.clientHeight || 540, 340);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0xdbeafe);
      this.scene.fog = new THREE.FogExp2(0xdbeafe, 0.011);

      this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 130);
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.08;

      this.container.innerHTML = "";
      this.container.appendChild(this.renderer.domElement);

      this.clock = new THREE.Clock();
      this.raycaster = new THREE.Raycaster();
      this.pointer = new THREE.Vector2();

      // Natural Architectural Daylight Lighting
      this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0xcbd5e1, 0.95);
      this.scene.add(this.hemiLight);

      this.sunLight = new THREE.DirectionalLight(0xfffbeb, 1.15);
      this.sunLight.position.set(12, 20, 11);
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.width = 2048;
      this.sunLight.shadow.mapSize.height = 2048;
      this.sunLight.shadow.camera.near = 2;
      this.sunLight.shadow.camera.far = 52;
      const d = 16;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
      this.scene.add(this.sunLight);

      this.officeFill = new THREE.PointLight(0xfff7ed, 0.65, 28, 1.4);
      this.officeFill.position.set(0, 5.2, 0.5);
      this.scene.add(this.officeFill);

      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }

    handleResize() {
      if (!this.container || !this.renderer || !this.camera) return;
      const w = Math.max(this.container.clientWidth, 280);
      const h = Math.max(this.container.clientHeight, 300);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    applyLightingMode(isNight) {
      const THREE = this.THREE;
      this.nightMode = Boolean(isNight);
      if (this.nightMode) {
        // Warm corporate evening overtime shift (realistic office lighting, NOT neon alien!)
        this.scene.background = new THREE.Color(0x0f172a);
        this.scene.fog.color.setHex(0x0f172a);
        this.hemiLight.intensity = 0.48;
        this.sunLight.intensity = 0.55;
        this.sunLight.color.setHex(0x93c5fd);
        this.officeFill.intensity = 1.45;
        this.officeFill.color.setHex(0xfef3c7);
      } else {
        // Crisp Jakarta morning/afternoon architectural daylight
        this.scene.background = new THREE.Color(0xdbeafe);
        this.scene.fog.color.setHex(0xdbeafe);
        this.hemiLight.intensity = 1.02;
        this.sunLight.intensity = 1.18;
        this.sunLight.color.setHex(0xfffbeb);
        this.officeFill.intensity = 0.58;
        this.officeFill.color.setHex(0xffffff);
      }
    }

    buildCorporateOffice() {
      const THREE = this.THREE;
      const woodTex = makeWoodTexture(THREE);
      const carpetTex = makeCarpetTexture(THREE);

      // 1. Main Warm Oak Hardwood Office Floor Slab
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(22.4, 0.4, 18.4),
        new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.55, metalness: 0.05 })
      );
      floor.position.set(0, -0.2, 0.6);
      floor.receiveShadow = true;
      this.scene.add(floor);

      // Concrete Architectural Slab Skirt
      const skirt = new THREE.Mesh(
        new THREE.BoxGeometry(22.6, 0.45, 18.6),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 })
      );
      skirt.position.set(0, -0.52, 0.6);
      this.scene.add(skirt);

      // 2. Acoustic Carpet Zones under Departments & Executive Suite
      const carpetMat = new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 0.88, metalness: 0.0 });
      const zones = [
        { x: 0,    z: -5.4, w: 7.4, d: 4.2 }, // Executive Suite
        { x: -6.5, z: 0.3,  w: 5.2, d: 8.6 }, // West Wing (Sales & Finance)
        { x: 6.5,  z: 0.3,  w: 5.2, d: 8.6 }, // East Wing (CS & Ops)
        { x: 0,    z: 1.0,  w: 5.8, d: 4.8 }, // Center Meeting Area
      ];
      zones.forEach((z) => {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(z.w, 0.03, z.d), carpetMat);
        pad.position.set(z.x, 0.015, z.z);
        pad.receiveShadow = true;
        this.scene.add(pad);
      });

      // 3. Architectural Back Wall + Panoramic Glass Windows + PILARK Brand Accent Wall
      const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78 });
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.35, metalness: 0.6 });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.24,
        roughness: 0.08,
        metalness: 0.1,
      });

      // Center solid brand wall behind ARIA Executive Office
      const brandWall = new THREE.Mesh(new THREE.BoxGeometry(7.2, 3.8, 0.22), wallMat);
      brandWall.position.set(0, 1.9, -8.35);
      brandWall.castShadow = true;
      brandWall.receiveShadow = true;
      this.scene.add(brandWall);

      // Warm Vertical Oak Slats flanking PILARK sign
      const slatMat = new THREE.MeshStandardMaterial({ color: 0xa67c52, roughness: 0.55 });
      for (let sx = -3.2; sx <= 3.2; sx += 0.28) {
        if (Math.abs(sx) < 1.85) continue;
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 3.6, 0.08), slatMat);
        slat.position.set(sx, 1.85, -8.21);
        this.scene.add(slat);
      }

      // PILARK COMPOSITES Illuminated Corporate Wall Plaque
      const brandPlaque = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 1.05, 0.08),
        new THREE.MeshStandardMaterial({ map: makeBrandWallTexture(THREE), roughness: 0.25 })
      );
      brandPlaque.position.set(0, 2.35, -8.2);
      this.scene.add(brandPlaque);

      // Left & Right Panoramic Floor-to-Ceiling Office Windows
      [-7.4, 7.4].forEach((wx) => {
        const winGlass = new THREE.Mesh(new THREE.BoxGeometry(7.4, 3.6, 0.08), glassMat);
        winGlass.position.set(wx, 1.9, -8.35);
        this.scene.add(winGlass);
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.16, 0.2), frameMat);
        topRail.position.set(wx, 3.74, -8.35);
        this.scene.add(topRail);
        const botRail = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.16, 0.2), frameMat);
        botRail.position.set(wx, 0.08, -8.35);
        this.scene.add(botRail);
      });

      // Left Architectural Low Wall (West Edge)
      const westWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.6, 17.8), wallMat);
      westWall.position.set(-11.1, 1.3, 0.6);
      westWall.receiveShadow = true;
      this.scene.add(westWall);

      // Subtle Glass Office Partitions (Executive Suite + Meeting Room Glass)
      const execGlassL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.5, 3.8), glassMat);
      execGlassL.position.set(-3.7, 1.25, -6.2);
      this.scene.add(execGlassL);
      const execGlassR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.5, 3.8), glassMat);
      execGlassR.position.set(3.7, 1.25, -6.2);
      this.scene.add(execGlassR);

      // 4. Central Executive Conference Table (where AI employees walk & meet!)
      const tableTop = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.1, 4.0),
        new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.32, metalness: 0.1 })
      );
      tableTop.position.set(0, 0.78, 1.0);
      tableTop.castShadow = true;
      tableTop.receiveShadow = true;
      this.scene.add(tableTop);

      const tableBase = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.74, 2.4),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.4 })
      );
      tableBase.position.set(0, 0.37, 1.0);
      tableBase.castShadow = true;
      this.scene.add(tableBase);

      // Conference Table Centerpiece (Laptop + Presentation Folders + Water Pitchers)
      const confScreen = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.04, 0.32),
        new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.5 })
      );
      confScreen.position.set(0.3, 0.85, 0.6);
      this.scene.add(confScreen);
      const confFolder = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.03, 0.28),
        new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.5 })
      );
      confFolder.position.set(-0.45, 0.84, 1.35);
      this.scene.add(confFolder);

      // 6 Leather Conference Chairs around Meeting Table
      const confChairCoords = [
        [-1.75, 0.0, Math.PI / 2], [-1.75, 1.0, Math.PI / 2], [-1.75, 2.0, Math.PI / 2],
        [1.75,  0.0, -Math.PI / 2], [1.75, 1.0, -Math.PI / 2], [1.75, 2.0, -Math.PI / 2],
      ];
      confChairCoords.forEach(([cx, cz, rot]) => {
        const ch = this.createOfficeChair(0x1e293b);
        ch.position.set(cx, 0, cz);
        ch.rotation.y = rot;
        this.scene.add(ch);
      });

      // 5. Executive Coffee Pantry & Barista Bar (North-East Corner, x ∈ [9.51, 10.69], z ∈ [-7.04, -3.76])
      {
        const pantryGroup = new THREE.Group();
        const walnutMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.55 });
        const matteDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.15 });
        const quartzMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22, metalness: 0.05 });
        const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.88 });
        const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a05b, roughness: 0.28, metalness: 0.78 });
        const ceramicWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 });

        // Lower Pantry Cabinet (z ∈ [-7.0, -4.52]) — leaves south end free for tall Water Dispenser!
        const cabBase = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.90, 2.48), walnutMat);
        cabBase.position.set(10.1, 0.45, -5.76);
        cabBase.castShadow = true;
        cabBase.receiveShadow = true;
        pantryGroup.add(cabBase);

        // Cabinet door panels + brushed brass handles facing West (-x)
        [-6.65, -6.05, -5.45, -4.85].forEach((dz, idx) => {
          const doorMat = idx === 0
            ? new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.26, metalness: 0.72 }) // Mini-fridge door!
            : matteDarkMat;
          const door = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.78, 0.54), doorMat);
          door.position.set(9.56, 0.46, dz);
          pantryGroup.add(door);

          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.24, 0.025), idx === 0 ? chromeMat : brassMat);
          handle.position.set(9.53, 0.52, dz + 0.19);
          pantryGroup.add(handle);
        });

        // White Quartz Countertop
        const counterTop = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.07, 2.56), quartzMat);
        counterTop.position.set(10.1, 0.935, -5.76);
        counterTop.castShadow = true;
        counterTop.receiveShadow = true;
        pantryGroup.add(counterTop);

        // Architectural Backsplash Feature Wall + Floating Oak Shelf + Signage
        const backsplash = new THREE.Mesh(
          new THREE.BoxGeometry(0.10, 1.48, 3.24),
          new THREE.MeshStandardMaterial({ color: 0x162433, roughness: 0.65 })
        );
        backsplash.position.set(10.63, 1.66, -5.4);
        backsplash.castShadow = true;
        pantryGroup.add(backsplash);

        // Warm Oak Floating Shelf above counter
        const upperShelf = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.055, 2.38), walnutMat);
        upperShelf.position.set(10.42, 1.70, -5.74);
        upperShelf.castShadow = true;
        pantryGroup.add(upperShelf);

        // Warm under-shelf LED accent strip
        const ledStrip = new THREE.Mesh(
          new THREE.BoxGeometry(0.04, 0.02, 2.26),
          new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xf59e0b, emissiveIntensity: 1.1 })
        );
        ledStrip.position.set(10.44, 1.665, -5.74);
        pantryGroup.add(ledStrip);

        // Coffee/Tea Canisters & Ceramic Jars on Floating Shelf
        [
          [-6.45, 0xb45309, 0.24],
          [-6.10, 0x0f766e, 0.20],
          [-5.75, 0x3f2305, 0.26],
          [-5.35, 0xf8fafc, 0.18],
          [-5.02, 0xf8fafc, 0.18],
        ].forEach(([jz, col, jh]) => {
          const jar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.08, 0.08, jh, 12),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.35 })
          );
          jar.position.set(10.42, 1.725 + jh / 2, jz);
          jar.castShadow = true;
          pantryGroup.add(jar);
          const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.084, 0.03, 12), walnutMat);
          lid.position.set(10.42, 1.725 + jh + 0.015, jz);
          pantryGroup.add(lid);
        });

        // Crisp 3D Architectural Plaque: COFFEE PANTRY
        const pantrySignTex = makeZoneSignTexture(THREE, "COFFEE PANTRY", "ESPRESSO BAR & LOUNGE", "#f59e0b", "coffee");
        const pantrySign = new THREE.Mesh(
          new THREE.PlaneGeometry(1.45, 0.42),
          new THREE.MeshStandardMaterial({ map: pantrySignTex, roughness: 0.35, emissiveMap: pantrySignTex, emissive: 0xffffff, emissiveIntensity: 0.16 })
        );
        pantrySign.position.set(10.57, 2.16, -5.4);
        pantrySign.rotation.y = -Math.PI / 2;
        pantryGroup.add(pantrySign);

        // Built-in Stainless Steel Sink & Curved Gooseneck Faucet (z = -6.32)
        const sinkRim = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.03, 0.62), chromeMat);
        sinkRim.position.set(10.05, 0.975, -6.32);
        pantryGroup.add(sinkRim);
        const sinkBasin = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, 0.035, 0.54),
          new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.25, metalness: 0.7 })
        );
        sinkBasin.position.set(10.05, 0.98, -6.32);
        pantryGroup.add(sinkBasin);
        const faucetStem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.30, 10), chromeMat);
        faucetStem.position.set(10.36, 1.12, -6.32);
        pantryGroup.add(faucetStem);
        const faucetNeck = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.03), chromeMat);
        faucetNeck.position.set(10.27, 1.26, -6.32);
        pantryGroup.add(faucetNeck);
        const faucetTip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.07, 8), chromeMat);
        faucetTip.position.set(10.19, 1.22, -6.32);
        pantryGroup.add(faucetTip);

        // Commercial Dual-Group Chrome & Matte-Black Espresso Machine (z = -5.22)
        const espBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.62), matteDarkMat);
        espBody.position.set(10.16, 1.19, -5.22);
        espBody.castShadow = true;
        pantryGroup.add(espBody);
        const espFront = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.56), chromeMat);
        espFront.position.set(9.92, 1.21, -5.22);
        pantryGroup.add(espFront);
        const espDrip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.56), chromeMat);
        espDrip.position.set(9.84, 0.995, -5.22);
        pantryGroup.add(espDrip);
        // Bean hopper on top with dark roasted coffee beans
        const hopper = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.05, 0.22, 12),
          new THREE.MeshStandardMaterial({ color: 0x3b1f0b, roughness: 0.3, transparent: true, opacity: 0.88 })
        );
        hopper.position.set(10.16, 1.52, -5.12);
        pantryGroup.add(hopper);
        // Glowing brew indicator LEDs
        const brewLed = new THREE.Mesh(
          new THREE.BoxGeometry(0.03, 0.04, 0.14),
          new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 1.4 })
        );
        brewLed.position.set(9.88, 1.34, -5.22);
        pantryGroup.add(brewLed);
        // Two white espresso mugs sitting on the drip tray
        [-5.34, -5.10].forEach((mz) => {
          const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.09, 10), ceramicWhite);
          mug.position.set(9.84, 1.065, mz);
          pantryGroup.add(mug);
        });

        // Stacked Coffee Mugs & Glass Coffee Carafe (z = -5.75)
        const carafe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.10, 0.20, 12),
          new THREE.MeshStandardMaterial({ color: 0x2c1507, roughness: 0.15, metalness: 0.1 })
        );
        carafe.position.set(9.92, 1.07, -5.78);
        pantryGroup.add(carafe);
        [0, 0.095].forEach((my) => {
          const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.09, 10), ceramicWhite);
          cup.position.set(9.82, 1.015 + my, -4.68);
          pantryGroup.add(cup);
        });

        // Tall Standing Office Water Dispenser with 19L Blue Gallon Jug (South end: z = -4.12)
        const dispBody = new THREE.Mesh(
          new THREE.BoxGeometry(0.46, 1.04, 0.46),
          new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.32 })
        );
        dispBody.position.set(10.06, 0.52, -4.12);
        dispBody.castShadow = true;
        pantryGroup.add(dispBody);
        const dispRecess = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.30), matteDarkMat);
        dispRecess.position.set(9.86, 0.80, -4.12);
        pantryGroup.add(dispRecess);
        // Hot (red) & Cold (blue) water taps
        const hotTap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0xef4444 }));
        hotTap.position.set(9.81, 0.89, -4.19);
        pantryGroup.add(hotTap);
        const coldTap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0x0284c7 }));
        coldTap.position.set(9.81, 0.89, -4.05);
        pantryGroup.add(coldTap);
        // Translucent Sky-Blue 19L Water Gallon Jug on top!
        const gallonMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          roughness: 0.12,
          metalness: 0.05,
          transparent: true,
          opacity: 0.72,
        });
        const gallonBody = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.44, 16), gallonMat);
        gallonBody.position.set(10.06, 1.30, -4.12);
        gallonBody.castShadow = true;
        pantryGroup.add(gallonBody);
        const gallonShoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.08, 0.10, 16), gallonMat);
        gallonShoulder.position.set(10.06, 1.06, -4.12);
        pantryGroup.add(gallonShoulder);

        this.scene.add(pantryGroup);
      }

      // 6. Enterprise Multifunction Printer & Document Hub (South-West Corner, x ∈ [-10.6, -9.6], z ∈ [4.6, 6.4])
      {
        const printGroup = new THREE.Group();
        const copierWhite = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38 });
        const copierSlate = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.2 });
        const copierTrim = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.45 });
        const paperWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
        const oakMat = new THREE.MeshStandardMaterial({ color: 0xb68d5c, roughness: 0.55 });

        // Standing Enterprise A3 Multifunction Photocopier / Laser Printer (z = 5.10)
        const baseUnit = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.76, 0.84), copierWhite);
        baseUnit.position.set(-10.12, 0.38, 5.10);
        baseUnit.castShadow = true;
        baseUnit.receiveShadow = true;
        printGroup.add(baseUnit);

        // 3 Stacked Front Paper Tray Drawers facing East (+x)
        [0.16, 0.38, 0.60].forEach((ty) => {
          const drawer = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.18, 0.72), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45 }));
          drawer.position.set(-9.73, ty, 5.10);
          printGroup.add(drawer);
          const grip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.24), copierTrim);
          grip.position.set(-9.70, ty + 0.03, 5.10);
          printGroup.add(grip);
        });

        // Recessed Dark Output Tray Bay + Freshly Printed White Paper Stack!
        const outputBay = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.24, 0.80), copierSlate);
        outputBay.position.set(-10.12, 0.88, 5.10);
        printGroup.add(outputBay);
        const printedStack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.46), paperWhite);
        printedStack.position.set(-9.88, 0.79, 5.06);
        printGroup.add(printedStack);
        // Folding side paper exit tray
        const sideExitTray = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 0.44), copierTrim);
        sideExitTray.position.set(-9.64, 0.80, 5.10);
        sideExitTray.rotation.z = -0.18;
        printGroup.add(sideExitTray);

        // Upper Scanner Bed & Automatic Document Feeder (ADF) Lid
        const scannerBed = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.14, 0.86), copierWhite);
        scannerBed.position.set(-10.12, 1.07, 5.10);
        scannerBed.castShadow = true;
        printGroup.add(scannerBed);
        const adfTop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.11, 0.74), copierSlate);
        adfTop.position.set(-10.16, 1.19, 5.10);
        adfTop.castShadow = true;
        printGroup.add(adfTop);
        const adfPaper = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.34), paperWhite);
        adfPaper.position.set(-10.02, 1.25, 5.10);
        printGroup.add(adfPaper);

        // Angled Glowing Cyan Touchscreen Control Panel (facing East +x!)
        const panelHousing = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.36), copierSlate);
        panelHousing.position.set(-9.68, 1.13, 4.86);
        panelHousing.rotation.z = -0.48;
        printGroup.add(panelHousing);
        const touchScreen = new THREE.Mesh(
          new THREE.BoxGeometry(0.11, 0.015, 0.24),
          new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 1.2 })
        );
        touchScreen.position.set(-9.67, 1.16, 4.88);
        touchScreen.rotation.z = -0.48;
        printGroup.add(touchScreen);
        const startBtn = new THREE.Mesh(
          new THREE.CylinderGeometry(0.022, 0.022, 0.02, 10),
          new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 0.9 })
        );
        startBtn.position.set(-9.67, 1.16, 4.72);
        startBtn.rotation.z = -0.48;
        printGroup.add(startBtn);

        // Adjacent Document Filing Credenza (z = 6.00) with Ring Binders & A4 Paper Reams
        const credenza = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.84, 0.76), copierSlate);
        credenza.position.set(-10.12, 0.42, 6.00);
        credenza.castShadow = true;
        printGroup.add(credenza);
        const credenzaTop = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.06, 0.80), oakMat);
        credenzaTop.position.set(-10.12, 0.87, 6.00);
        printGroup.add(credenzaTop);

        // Vertical Row of Colorful Corporate Ordner / Ring Binders
        const binderColors = [0x0284c7, 0x0369a1, 0x0f172a, 0xd97706, 0x059669, 0xe11d48];
        binderColors.forEach((col, bi) => {
          const binder = new THREE.Mesh(
            new THREE.BoxGeometry(0.28, 0.34, 0.065),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 })
          );
          binder.position.set(-10.22, 1.07, 5.74 + bi * 0.082);
          binder.castShadow = true;
          printGroup.add(binder);
        });

        // Two Stacked A4 Copy Paper Reams on Front of Credenza
        [0.935, 1.00].forEach((py, pi) => {
          const ream = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.34), paperWhite);
          ream.position.set(-9.88, py, 6.04);
          ream.rotation.y = pi * 0.06;
          ream.castShadow = true;
          printGroup.add(ream);
        });

        // Crisp 3D Wall Plaque on West Wall: PRINT & DOC HUB
        const printSignTex = makeZoneSignTexture(THREE, "PRINT & DOC HUB", "A3 COPIER · ARCHIVE", "#38bdf8", "printer");
        const printSign = new THREE.Mesh(
          new THREE.PlaneGeometry(1.45, 0.42),
          new THREE.MeshStandardMaterial({ map: printSignTex, roughness: 0.35, emissiveMap: printSignTex, emissive: 0xffffff, emissiveIntensity: 0.16 })
        );
        printSign.position.set(-10.97, 2.02, 5.5);
        printSign.rotation.y = Math.PI / 2;
        printGroup.add(printSign);

        this.scene.add(printGroup);
      }

      // 7. PILARK Composite Product Showcase Gallery (South Center, x ∈ [-1.6, 1.6], z ∈ [7.8, 8.6])
      {
        const showcaseGroup = new THREE.Group();
        const showcaseBase = new THREE.Mesh(
          new THREE.BoxGeometry(3.2, 0.84, 0.8),
          new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
        );
        showcaseBase.position.set(0, 0.42, 8.2);
        showcaseBase.castShadow = true;
        showcaseBase.receiveShadow = true;
        showcaseGroup.add(showcaseBase);

        // Dark architectural plinth & brushed top rim
        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(3.24, 0.10, 0.84),
          new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 })
        );
        plinth.position.set(0, 0.05, 8.2);
        showcaseGroup.add(plinth);
        const topTrim = new THREE.Mesh(
          new THREE.BoxGeometry(3.24, 0.05, 0.84),
          new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.35 })
        );
        topTrim.position.set(0, 0.865, 8.2);
        showcaseGroup.add(topTrim);

        // Front PILARK Composite Sample Gallery Plaque (facing North -z toward office)
        const galSignTex = makeZoneSignTexture(THREE, "PILARK COMPOSITES", "GRP PIPE · FRP GRATING · TANK", "#08a6e8", "sample");
        const galSign = new THREE.Mesh(
          new THREE.PlaneGeometry(1.5, 0.42),
          new THREE.MeshStandardMaterial({ map: galSignTex, roughness: 0.35 })
        );
        galSign.position.set(0, 0.46, 7.79);
        galSign.rotation.y = Math.PI;
        showcaseGroup.add(galSign);

        // Sample 1: Flanged PILARK Blue GRP Industrial Pipe
        const pipeMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.15 });
        const grpPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.86, 20), pipeMat);
        grpPipe.rotation.z = Math.PI / 2;
        grpPipe.position.set(-0.92, 1.07, 8.2);
        grpPipe.castShadow = true;
        showcaseGroup.add(grpPipe);
        [-1.33, -0.51].forEach((fx) => {
          const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.045, 20), pipeMat);
          flange.rotation.z = Math.PI / 2;
          flange.position.set(fx, 1.07, 8.2);
          showcaseGroup.add(flange);
        });

        // Sample 2: Cross-Hatched FRP Molded Grating Panel (with real grid bars!)
        const grateMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45 });
        for (let gx = -0.28; gx <= 0.29; gx += 0.14) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 0.52), grateMat);
          bar.position.set(0.05 + gx, 0.94, 8.2);
          showcaseGroup.add(bar);
        }
        for (let gz = -0.24; gz <= 0.25; gz += 0.12) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.09, 0.03), grateMat);
          bar.position.set(0.05, 0.94, 8.2 + gz);
          showcaseGroup.add(bar);
        }

        // Sample 3: Miniature Vertical FRP Chemical Storage Tank Model
        const tankMat = new THREE.MeshStandardMaterial({ color: 0xe0f2fe, roughness: 0.28, metalness: 0.12 });
        const tankCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.38, 18), tankMat);
        tankCyl.position.set(0.98, 1.09, 8.2);
        tankCyl.castShadow = true;
        showcaseGroup.add(tankCyl);
        const tankDome = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), tankMat);
        tankDome.position.set(0.98, 1.28, 8.2);
        showcaseGroup.add(tankDome);
        const tankBand = new THREE.Mesh(new THREE.CylinderGeometry(0.206, 0.206, 0.06, 18), pipeMat);
        tankBand.position.set(0.98, 1.12, 8.2);
        showcaseGroup.add(tankBand);

        this.scene.add(showcaseGroup);
      }

      // 8. Architectural Potted Indoor Plants (Ficus / Monstera)
      const plants = [
        [-10.1, -7.2], [10.1, -7.2], [-10.1, 8.4], [10.1, 8.4], [-3.8, -7.6], [3.8, -7.6],
      ];
      plants.forEach(([px, pz]) => {
        const pot = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.3, 0.62, 16),
          new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 })
        );
        pot.position.set(px, 0.31, pz);
        pot.castShadow = true;
        this.scene.add(pot);

        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.07, 0.65, 8),
          new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 })
        );
        trunk.position.set(px, 0.78, pz);
        this.scene.add(trunk);

        const foliageMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 });
        [[0, 1.25, 0, 0.46], [0.22, 1.08, 0.16, 0.32], [-0.2, 1.12, -0.14, 0.34]].forEach(([ox, oy, oz, r]) => {
          const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), foliageMat);
          leaf.position.set(px + ox, oy, pz + oz);
          leaf.castShadow = true;
          this.scene.add(leaf);
        });
      });
    }

    createOfficeChair(colorHex) {
      const THREE = this.THREE;
      const g = new THREE.Group();
      const fabric = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.75 });
      const metal = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.3, metalness: 0.7 });

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.06, 12), metal);
      base.position.y = 0.05;
      g.add(base);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.4, 8), metal);
      stem.position.y = 0.26;
      g.add(stem);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.09, 0.52), fabric);
      seat.position.y = 0.48;
      seat.castShadow = true;
      g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.08), fabric);
      back.position.set(0, 0.82, -0.23);
      back.castShadow = true;
      g.add(back);
      return g;
    }

    createHumanEmployee(agentKey, profile) {
      const THREE = this.THREE;
      const root = new THREE.Group();

      const skinMat = new THREE.MeshStandardMaterial({ color: profile.skin, roughness: 0.55 });
      const hairMat = new THREE.MeshStandardMaterial({ color: profile.hair, roughness: 0.75 });
      const jacketMat = new THREE.MeshStandardMaterial({ color: profile.jacket, roughness: 0.65 });
      const shirtMat = new THREE.MeshStandardMaterial({ color: profile.shirt, roughness: 0.6 });
      const pantsMat = new THREE.MeshStandardMaterial({ color: profile.pants, roughness: 0.7 });
      const shoeMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 });

      // Pelvis / Hips pivot (height ~0.88 when standing, ~0.56 when seated)
      const hips = new THREE.Group();
      hips.position.y = 0.88;
      root.add(hips);

      // Left & Right Articulated Legs (Hip -> Thigh + Lower Leg + Dress Shoe)
      const makeLeg = (xOff) => {
        const legPivot = new THREE.Group();
        legPivot.position.set(xOff, 0, 0);
        const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.44, 10), pantsMat);
        thigh.position.y = -0.22;
        thigh.castShadow = true;
        legPivot.add(thigh);

        const knee = new THREE.Group();
        knee.position.y = -0.44;
        const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.42, 10), pantsMat);
        shin.position.y = -0.21;
        shin.castShadow = true;
        knee.add(shin);

        const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.22), shoeMat);
        shoe.position.set(0, -0.42, 0.04);
        shoe.castShadow = true;
        knee.add(shoe);

        legPivot.add(knee);
        return { pivot: legPivot, knee };
      };
      const leftLeg = makeLeg(-0.11);
      const rightLeg = makeLeg(0.11);
      hips.add(leftLeg.pivot, rightLeg.pivot);

      // Torso (Business Blazer + Dress Shirt V-Collar + Optional Tie)
      const torsoGroup = new THREE.Group();
      hips.add(torsoGroup);

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.54, 0.22), jacketMat);
      torso.position.y = 0.28;
      torso.castShadow = true;
      torso.userData.agentKey = agentKey;
      torsoGroup.add(torso);
      this.pickables.push(torso);

      const shirtFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.03), shirtMat);
      shirtFront.position.set(0, 0.31, 0.112);
      torsoGroup.add(shirtFront);

      if (profile.tie) {
        const tie = new THREE.Mesh(
          new THREE.BoxGeometry(0.045, 0.32, 0.02),
          new THREE.MeshStandardMaterial({ color: profile.tie, roughness: 0.45 })
        );
        tie.position.set(0, 0.29, 0.128);
        torsoGroup.add(tie);
      }

      // Left & Right Articulated Arms (Shoulder -> Upper Arm + Forearm + Hand)
      const makeArm = (xOff) => {
        const shoulder = new THREE.Group();
        shoulder.position.set(xOff, 0.5, 0);
        const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.28, 10), jacketMat);
        upper.position.y = -0.14;
        upper.castShadow = true;
        shoulder.add(upper);

        const elbow = new THREE.Group();
        elbow.position.y = -0.28;
        const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.045, 0.26, 10), jacketMat);
        fore.position.y = -0.13;
        fore.castShadow = true;
        elbow.add(fore);

        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), skinMat);
        hand.position.y = -0.28;
        elbow.add(hand);

        shoulder.add(elbow);
        return { shoulder, elbow };
      };
      const leftArm = makeArm(-0.27);
      const rightArm = makeArm(0.27);
      torsoGroup.add(leftArm.shoulder, rightArm.shoulder);

      // Neck & Realistic Human Head + Hair + Facial Features
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 0.56, 0);
      torsoGroup.add(headGroup);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.065, 0.1, 10), skinMat);
      neck.position.y = 0.04;
      headGroup.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 20, 20), skinMat);
      head.position.y = 0.21;
      head.scale.set(0.95, 1.06, 0.98);
      head.castShadow = true;
      head.userData.agentKey = agentKey;
      headGroup.add(head);
      this.pickables.push(head);

      // Eyes (subtle, realistic)
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
      [-0.052, 0.052].forEach((ex) => {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), eyeMat);
        eye.position.set(ex, 0.22, 0.135);
        headGroup.add(eye);
      });

      // Hair Cap & Style
      const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.162, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
      hairCap.position.set(0, 0.23, -0.01);
      hairCap.castShadow = true;
      headGroup.add(hairCap);

      if (profile.hairStyle === "bun") {
        const bun = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), hairMat);
        bun.position.set(0, 0.27, -0.17);
        headGroup.add(bun);
      } else if (profile.hairStyle === "bob") {
        const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.22, 0.16), hairMat);
        backHair.position.set(0, 0.15, -0.07);
        headGroup.add(backHair);
      } else if (profile.hairStyle === "ponytail") {
        const pony = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.22, 10), hairMat);
        pony.rotation.x = 0.45;
        pony.position.set(0, 0.16, -0.18);
        headGroup.add(pony);
      }

      if (profile.glasses) {
        const frameM = new THREE.MeshBasicMaterial({ color: 0x0f172a });
        [-0.055, 0.055].forEach((gx) => {
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 6, 16), frameM);
          rim.position.set(gx, 0.22, 0.148);
          headGroup.add(rim);
        });
      }

      if (profile.headset) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.01, 6, 20, Math.PI), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
        band.position.set(0, 0.23, 0);
        headGroup.add(band);
      }

      // Generous invisible click hitbox on the human so you can click walking employees too!
      const hitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.85, 8), new THREE.MeshBasicMaterial({ visible: false }));
      hitbox.position.y = 0.95;
      hitbox.userData.agentKey = agentKey;
      root.add(hitbox);
      this.pickables.push(hitbox);

      return { root, hips, torsoGroup, headGroup, leftLeg, rightLeg, leftArm, rightArm };
    }

    buildAllWorkstationsAndHumans() {
      const THREE = this.THREE;
      const woodDeskMat = new THREE.MeshStandardMaterial({ color: 0xd6b892, roughness: 0.42 });
      const execDeskMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.3 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.65 });

      Object.entries(DESK_LAYOUT).forEach(([agentKey, cfg]) => {
        const deskGroup = new THREE.Group();
        deskGroup.position.set(cfg.x, 0, cfg.z);
        deskGroup.rotation.y = cfg.rot;

        const isExec = agentKey === "coo";
        const w = isExec ? 2.8 : 2.15;
        const d = isExec ? 1.15 : 0.95;

        // Real Corporate Desk Top & Steel Frame Legs
        const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), isExec ? execDeskMat : woodDeskMat);
        top.position.set(0, 0.76, 0.26);
        top.castShadow = true;
        top.receiveShadow = true;
        top.userData.agentKey = agentKey;
        deskGroup.add(top);
        this.pickables.push(top);

        // Modesty panel
        const modesty = new THREE.Mesh(new THREE.BoxGeometry(w - 0.16, 0.42, 0.05), new THREE.MeshStandardMaterial({ color: isExec ? 0x3f2716 : 0xe2e8f0, roughness: 0.6 }));
        modesty.position.set(0, 0.52, 0.26 + d / 2 - 0.08);
        deskGroup.add(modesty);

        [[-w / 2 + 0.08, 0.38, 0.26 - d / 2 + 0.08], [w / 2 - 0.08, 0.38, 0.26 - d / 2 + 0.08], [-w / 2 + 0.08, 0.38, 0.26 + d / 2 - 0.08], [w / 2 - 0.08, 0.38, 0.26 + d / 2 - 0.08]].forEach(([lx, ly, lz]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.76, 0.06), legMat);
          leg.position.set(lx, ly, lz);
          leg.castShadow = true;
          deskGroup.add(leg);
        });

        // Slim Office Dual Monitors with crisp Dashboard CanvasTexture
        const screenTex = makeScreenTexture(THREE, cfg.accent, agentKey.toUpperCase());
        const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.5 });
        const displayMat = new THREE.MeshStandardMaterial({ map: screenTex, emissiveMap: screenTex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.2 });

        [-0.36, 0.36].forEach((ox) => {
          const mon = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.39, 0.03), bezelMat);
          mon.position.set(ox, 1.09, 0.42);
          mon.rotation.y = ox < 0 ? 0.14 : -0.14;
          mon.castShadow = true;
          deskGroup.add(mon);

          const face = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.35), displayMat);
          face.position.set(ox, 1.09, 0.402);
          face.rotation.y = Math.PI + (ox < 0 ? 0.14 : -0.14);
          deskGroup.add(face);

          const stand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06), bezelMat);
          stand.position.set(ox, 0.88, 0.44);
          deskGroup.add(stand);
        });

        // Keyboard, Mouse, Coffee Mug & Document Stack
        const kb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.15), bezelMat);
        kb.position.set(0, 0.81, 0.02);
        deskGroup.add(kb);

        const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }));
        mug.position.set(0.72, 0.85, 0.04);
        deskGroup.add(mug);

        const papers = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.32), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 }));
        papers.position.set(-0.75, 0.82, 0.14);
        deskGroup.add(papers);

        if (agentKey === "social_brand") {
          // Studio Creator Ring Light on mini desk tripod for MAYA (Social Media & Branding AI)
          const rStand = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.42, 8), bezelMat);
          rStand.position.set(0.76, 1.01, 0.34);
          deskGroup.add(rStand);
          const rRing = new THREE.Mesh(
            new THREE.TorusGeometry(0.13, 0.016, 10, 24),
            new THREE.MeshStandardMaterial({ color: 0xfff1f2, emissive: 0xfb7185, emissiveIntensity: 0.9, roughness: 0.2 })
          );
          rRing.position.set(0.76, 1.32, 0.34);
          rRing.rotation.y = -0.35;
          deskGroup.add(rRing);
        }

        // Ergonomic Swivel Chair at Desk
        const chair = this.createOfficeChair(0x1e293b);
        chair.position.set(0, 0, cfg.chairZ);
        deskGroup.add(chair);

        this.scene.add(deskGroup);

        // Compute world seat & collision-free desk side-exit waypoints (so employees never walk through their desk or chair backrest)
        const yAxis = new THREE.Vector3(0, 1, 0);
        const localToWorld = (lx, lz) => {
          const v = new THREE.Vector3(lx, 0, lz).applyAxisAngle(yAxis, cfg.rot);
          return new THREE.Vector3(cfg.x + v.x, 0, cfg.z + v.z);
        };
        const seatWorld = localToWorld(0, cfg.chairZ);
        const sideDir = cfg.sideDir || 1;
        const sideOffset = cfg.sideOffset || (w / 2 + 0.56);
        const frontOffset = 0.26 + d / 2 + 0.56;
        const sideStepWorld = localToWorld(sideDir * sideOffset, cfg.chairZ);
        const sideFrontWorld = localToWorld(sideDir * sideOffset, frontOffset);

        const profile = EMPLOYEE_PROFILES[agentKey] || EMPLOYEE_PROFILES.sales;
        const human = this.createHumanEmployee(agentKey, profile);
        human.root.position.copy(seatWorld);
        human.root.rotation.y = cfg.rot;
        this.scene.add(human.root);

        this.agentNodes.set(agentKey, {
          agentKey,
          cfg,
          deskSize: { w, d },
          deskGroup,
          chair,
          human,
          seatWorld,
          sideStepWorld,
          sideFrontWorld,
          standWorld: sideFrontWorld.clone(),
          status: "active",
          pendingCount: 0,
          agentData: null,
          // Live Movement & Activity Simulation State Machine
          behavior: "sitting_typing", // sitting_typing | walking | collaborating
          actionLabel: "Working at Desk",
          destPoint: null,
          waypoints: [],
          targetFace: null,
          timer: 4 + Math.random() * 10,
          walkPhase: Math.random() * 6,
          pendingReturnToDesk: false,
        });
      });
    }

    // ------------------------------------------------------------------------
    // 2D A* Obstacle-Avoidance Navigation Grid (zero furniture/chair clipping)
    // ------------------------------------------------------------------------
    buildNavigationGrid() {
      const NAV = {
        minX: -10.4,
        maxX: 10.4,
        minZ: -7.8,
        maxZ: 8.2,
        cell: 0.4,
      };
      NAV.cols = Math.round((NAV.maxX - NAV.minX) / NAV.cell) + 1;
      NAV.rows = Math.round((NAV.maxZ - NAV.minZ) / NAV.cell) + 1;

      const obstacles = [];
      const addBox = (minX, maxX, minZ, maxZ, pad = 0.36, tag = "furniture") => {
        obstacles.push({
          minX: minX - pad,
          maxX: maxX + pad,
          minZ: minZ - pad,
          maxZ: maxZ + pad,
          rawMinX: minX,
          rawMaxX: maxX,
          rawMinZ: minZ,
          rawMaxZ: maxZ,
          tag,
        });
      };

      // 1. Central Executive Conference Table + all 6 surrounding leather chairs
      //    Table: x [-1.4, 1.4], z [-1.0, 3.0]; Chairs at x = ±1.75 (half-size ~0.36) -> [-2.12, 2.12] x [-1.05, 3.05]
      addBox(-2.12, 2.12, -1.05, 3.05, 0.38, "conference_table");

      // 2. Executive Suite Glass Partitions (x = ±3.7, z ∈ [-8.1, -4.3])
      addBox(-3.76, -3.64, -8.1, -4.3, 0.36, "exec_glass_l");
      addBox(3.64, 3.76, -8.1, -4.3, 0.36, "exec_glass_r");

      // 3. Coffee Pantry Counter (10.1, -5.4, 1.18 x 3.28)
      addBox(9.51, 10.69, -7.04, -3.76, 0.36, "pantry");

      // 4. Document & Multifunction Printer Hub (-10.1, 5.5, 1.0 x 1.8)
      addBox(-10.6, -9.6, 4.6, 6.4, 0.36, "printer");

      // 5. PILARK Composite Product Showcase Cabinet (0, 8.2, 3.2 x 0.8)
      addBox(-1.6, 1.6, 7.8, 8.6, 0.36, "showcase");

      // 6. Architectural Potted Indoor Plants
      [
        [-10.1, -7.2], [10.1, -7.2], [-10.1, 8.4], [10.1, 8.4], [-3.8, -7.6], [3.8, -7.6],
      ].forEach(([px, pz], idx) => {
        addBox(px - 0.38, px + 0.38, pz - 0.38, pz + 0.38, 0.32, `plant_${idx}`);
      });

      // 7. All 8 Employee Desks + Swivel Chairs (exact world-rotated bounding boxes)
      Object.entries(DESK_LAYOUT).forEach(([agentKey, cfg]) => {
        const isExec = agentKey === "coo";
        const w = isExec ? 2.8 : 2.15;
        const d = isExec ? 1.15 : 0.95;
        const localMinX = -w / 2;
        const localMaxX = w / 2;
        const localMinZ = cfg.chairZ - 0.28; // includes swivel chair backrest
        const localMaxZ = 0.26 + d / 2;      // includes desk front modesty panel
        const cos = Math.cos(cfg.rot);
        const sin = Math.sin(cfg.rot);
        const corners = [
          [localMinX, localMinZ],
          [localMaxX, localMinZ],
          [localMinX, localMaxZ],
          [localMaxX, localMaxZ],
        ].map(([lx, lz]) => [cfg.x + lx * cos + lz * sin, cfg.z - lx * sin + lz * cos]);
        const minX = Math.min(...corners.map((c) => c[0]));
        const maxX = Math.max(...corners.map((c) => c[0]));
        const minZ = Math.min(...corners.map((c) => c[1]));
        const maxZ = Math.max(...corners.map((c) => c[1]));
        addBox(minX, maxX, minZ, maxZ, 0.34, `desk_${agentKey}`);
      });

      // Bake binary walkability grid
      const blocked = new Uint8Array(NAV.cols * NAV.rows);
      for (let r = 0; r < NAV.rows; r++) {
        const wz = NAV.minZ + r * NAV.cell;
        for (let c = 0; c < NAV.cols; c++) {
          const wx = NAV.minX + c * NAV.cell;
          for (let i = 0; i < obstacles.length; i++) {
            const o = obstacles[i];
            if (wx >= o.minX && wx <= o.maxX && wz >= o.minZ && wz <= o.maxZ) {
              blocked[r * NAV.cols + c] = 1;
              break;
            }
          }
        }
      }

      this.nav = NAV;
      this.obstacles = obstacles;
      this.navBlocked = blocked;
    }

    isPointBlocked(x, z, useRaw = false) {
      if (!this.obstacles) return false;
      if (x < this.nav.minX - 0.3 || x > this.nav.maxX + 0.3 || z < this.nav.minZ - 0.3 || z > this.nav.maxZ + 0.3) {
        return true;
      }
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        if (useRaw) {
          if (x >= o.rawMinX && x <= o.rawMaxX && z >= o.rawMinZ && z <= o.rawMaxZ) return true;
        } else {
          if (x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ) return true;
        }
      }
      return false;
    }

    hasLineOfSight(x1, z1, x2, z2) {
      const dist = Math.hypot(x2 - x1, z2 - z1);
      if (dist < 0.05) return true;
      const steps = Math.max(2, Math.ceil(dist / 0.12));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (this.isPointBlocked(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, false)) {
          return false;
        }
      }
      return true;
    }

    worldToGrid(x, z) {
      const { minX, minZ, cell, cols, rows } = this.nav;
      const c = Math.max(0, Math.min(cols - 1, Math.round((x - minX) / cell)));
      const r = Math.max(0, Math.min(rows - 1, Math.round((z - minZ) / cell)));
      return { c, r };
    }

    gridToWorld(c, r) {
      return {
        x: this.nav.minX + c * this.nav.cell,
        z: this.nav.minZ + r * this.nav.cell,
      };
    }

    findNearestWalkableCell(c0, r0) {
      const { cols, rows } = this.nav;
      if (!this.navBlocked[r0 * cols + c0]) return { c: c0, r: r0 };
      let best = null;
      let bestDist = Infinity;
      for (let radius = 1; radius <= 8; radius++) {
        for (let dr = -radius; dr <= radius; dr++) {
          for (let dc = -radius; dc <= radius; dc++) {
            if (Math.abs(dr) !== radius && Math.abs(dc) !== radius) continue;
            const c = c0 + dc;
            const r = r0 + dr;
            if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
            if (!this.navBlocked[r * cols + c]) {
              const d = dc * dc + dr * dr;
              if (d < bestDist) {
                bestDist = d;
                best = { c, r };
              }
            }
          }
        }
        if (best) return best;
      }
      return { c: c0, r: r0 };
    }

    findGridPath(fromVec, toX, toZ) {
      const THREE = this.THREE;
      if (!this.nav) return [new THREE.Vector3(toX, 0, toZ)];

      // Fast path: straight unobstructed line of sight across open floor
      if (!this.isPointBlocked(fromVec.x, fromVec.z) && !this.isPointBlocked(toX, toZ) && this.hasLineOfSight(fromVec.x, fromVec.z, toX, toZ)) {
        return [new THREE.Vector3(toX, 0, toZ)];
      }

      const { cols, rows } = this.nav;
      const total = cols * rows;
      const startRaw = this.worldToGrid(fromVec.x, fromVec.z);
      const goalRaw = this.worldToGrid(toX, toZ);
      const start = this.findNearestWalkableCell(startRaw.c, startRaw.r);
      const goal = this.findNearestWalkableCell(goalRaw.c, goalRaw.r);
      const startIdx = start.r * cols + start.c;
      const goalIdx = goal.r * cols + goal.c;

      if (startIdx === goalIdx) {
        return [new THREE.Vector3(toX, 0, toZ)];
      }

      // 8-directional A* with corner-cutting prevention
      const gScore = new Float32Array(total);
      const fScore = new Float32Array(total);
      const cameFrom = new Int32Array(total);
      const closed = new Uint8Array(total);
      const inOpen = new Uint8Array(total);
      gScore.fill(Infinity);
      fScore.fill(Infinity);
      cameFrom.fill(-1);

      const heuristic = (c, r) => Math.hypot(c - goal.c, r - goal.r);
      gScore[startIdx] = 0;
      fScore[startIdx] = heuristic(start.c, start.r);
      const open = [startIdx];
      inOpen[startIdx] = 1;

      const dirs = [
        [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
        [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142],
      ];

      let found = false;
      while (open.length > 0) {
        let bestPos = 0;
        let bestF = fScore[open[0]];
        for (let i = 1; i < open.length; i++) {
          const f = fScore[open[i]];
          if (f < bestF) {
            bestF = f;
            bestPos = i;
          }
        }
        const curr = open[bestPos];
        open[bestPos] = open[open.length - 1];
        open.pop();
        inOpen[curr] = 0;

        if (curr === goalIdx) {
          found = true;
          break;
        }
        closed[curr] = 1;

        const cc = curr % cols;
        const cr = (curr - cc) / cols;

        for (let d = 0; d < dirs.length; d++) {
          const [dc, dr, cost] = dirs[d];
          const nc = cc + dc;
          const nr = cr + dr;
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
          const nIdx = nr * cols + nc;
          if (closed[nIdx] || this.navBlocked[nIdx]) continue;
          // Prevent squeezing diagonally through obstacle corners
          if (dc !== 0 && dr !== 0) {
            if (this.navBlocked[cr * cols + nc] || this.navBlocked[nr * cols + cc]) continue;
          }
          const tentativeG = gScore[curr] + cost;
          if (tentativeG < gScore[nIdx]) {
            cameFrom[nIdx] = curr;
            gScore[nIdx] = tentativeG;
            fScore[nIdx] = tentativeG + heuristic(nc, nr);
            if (!inOpen[nIdx]) {
              open.push(nIdx);
              inOpen[nIdx] = 1;
            }
          }
        }
      }

      if (!found) {
        const safeGoal = this.gridToWorld(goal.c, goal.r);
        return [new THREE.Vector3(safeGoal.x, 0, safeGoal.z)];
      }

      // Reconstruct world path
      const rawPts = [];
      let cur = goalIdx;
      while (cur !== -1) {
        const cc = cur % cols;
        const cr = (cur - cc) / cols;
        rawPts.push(this.gridToWorld(cc, cr));
        cur = cameFrom[cur];
      }
      rawPts.reverse();
      // Replace final cell center with exact requested target if it's walkable and visible
      if (!this.isPointBlocked(toX, toZ) && rawPts.length > 0) {
        const last = rawPts[rawPts.length - 1];
        if (this.hasLineOfSight(last.x, last.z, toX, toZ)) {
          rawPts[rawPts.length - 1] = { x: toX, z: toZ };
        }
      }

      // Line-of-sight string-pulling smoother (removes zig-zags while guaranteeing 0 obstacle intersection!)
      const smoothed = [];
      let anchor = { x: fromVec.x, z: fromVec.z };
      let i = 0;
      while (i < rawPts.length) {
        let furthest = i;
        for (let j = rawPts.length - 1; j > i; j--) {
          if (this.hasLineOfSight(anchor.x, anchor.z, rawPts[j].x, rawPts[j].z)) {
            furthest = j;
            break;
          }
        }
        const nextPt = rawPts[furthest];
        if (Math.hypot(nextPt.x - anchor.x, nextPt.z - anchor.z) > 0.08) {
          smoothed.push(new THREE.Vector3(nextPt.x, 0, nextPt.z));
          anchor = nextPt;
        }
        i = furthest + 1;
      }

      return smoothed.length > 0 ? smoothed : [new THREE.Vector3(toX, 0, toZ)];
    }

    isSpotOccupied(x, z, excludeAgentKey) {
      for (const [k, other] of this.agentNodes.entries()) {
        if (k === excludeAgentKey || other.behavior === "sitting_typing") continue;
        const target = other.destPoint || other.human.root.position;
        if (Math.hypot(target.x - x, target.z - z) < 0.85) return true;
      }
      return false;
    }

    resolveClearDestination(agentKey, destination) {
      let tx = destination.x;
      let tz = destination.z;
      // Ensure requested destination is never inside a blocked furniture footprint
      if (this.isPointBlocked(tx, tz)) {
        const cell = this.findNearestWalkableCell(...Object.values(this.worldToGrid(tx, tz)));
        const w = this.gridToWorld(cell.c, cell.r);
        tx = w.x;
        tz = w.z;
      }
      // If another employee already stands at or walks to this exact spot, step cleanly aside to a nearby walkable tile
      if (this.isSpotOccupied(tx, tz, agentKey)) {
        const offsets = [
          [0, 0.95], [0, -0.95], [0.95, 0], [-0.95, 0],
          [0.85, 0.85], [-0.85, 0.85], [0.85, -0.85], [-0.85, -0.85],
        ];
        for (const [ox, oz] of offsets) {
          const cx = tx + ox;
          const cz = tz + oz;
          if (!this.isPointBlocked(cx, cz) && !this.isSpotOccupied(cx, cz, agentKey)) {
            tx = cx;
            tz = cz;
            break;
          }
        }
      }
      return { x: tx, z: tz, faceX: destination.faceX ?? tx, faceZ: destination.faceZ ?? tz };
    }

    seedInitialOfficeLife() {
      // Immediately start 2 employees walking smoothly around the office so the
      // user sees lively realistic corporate movement the moment the 3D HQ opens!
      this.sendEmployeeTo("sales", OFFICE_POINTS.meeting_w, "Reviewing Sales Pipeline", 9);
      this.sendEmployeeTo("ops", OFFICE_POINTS.showcase, "Inspecting GRP Samples", 8);
      const adminNode = this.agentNodes.get("admin_ga");
      if (adminNode) adminNode.timer = 3.5;
      const finNode = this.agentNodes.get("finance");
      if (finNode) finNode.timer = 6.5;
    }

    sendEmployeeTo(agentKey, destination, label, dwellSeconds = 7) {
      const node = this.agentNodes.get(agentKey);
      if (!node || node.status === "paused") return;
      const THREE = this.THREE;
      const dest = this.resolveClearDestination(agentKey, destination);
      const curPos = node.human.root.position.clone();
      const path = [];
      let routeStart = curPos;

      // If seated (or currently inside own desk pocket), step smoothly sideways out of chair & around desk first!
      if (node.behavior === "sitting_typing" || this.isPointBlocked(curPos.x, curPos.z)) {
        const distToSeat = Math.hypot(curPos.x - node.seatWorld.x, curPos.z - node.seatWorld.z);
        const distToStep = Math.hypot(curPos.x - node.sideStepWorld.x, curPos.z - node.sideStepWorld.z);
        if (node.behavior === "sitting_typing" || distToSeat < distToStep + 0.5) {
          path.push(node.sideStepWorld.clone());
        }
        path.push(node.sideFrontWorld.clone());
        routeStart = node.sideFrontWorld.clone();
      }

      path.push(...this.findGridPath(routeStart, dest.x, dest.z));

      node.behavior = "walking";
      node.waypoints = path;
      node.destPoint = { x: dest.x, z: dest.z };
      node.actionLabel = label || destination.label || "Walking";
      node.targetFace = new THREE.Vector3(dest.faceX, 0, dest.faceZ);
      node.dwellDuration = dwellSeconds;
      node.pendingReturnToDesk = false;
      this.refreshBadgeText(agentKey);
    }

    sendEmployeeBackToDesk(agentKey) {
      const node = this.agentNodes.get(agentKey);
      if (!node) return;
      const curPos = node.human.root.position.clone();
      const path = [];

      // If already in own desk pocket near seat/sideStep, just finish stepping into seat without cutting through desk
      if (this.isPointBlocked(curPos.x, curPos.z)) {
        const distToSeat = Math.hypot(curPos.x - node.seatWorld.x, curPos.z - node.seatWorld.z);
        if (distToSeat > 0.45) {
          path.push(node.sideStepWorld.clone());
        }
        path.push(node.seatWorld.clone());
      } else {
        path.push(...this.findGridPath(curPos, node.sideFrontWorld.x, node.sideFrontWorld.z));
        path.push(node.sideStepWorld.clone());
        path.push(node.seatWorld.clone());
      }

      node.behavior = "walking";
      node.waypoints = path;
      node.destPoint = null;
      node.actionLabel = "Returning to Desk";
      node.pendingReturnToDesk = true;
      this.refreshBadgeText(agentKey);
    }

    pickNextAutonomousAction(node) {
      if (node.status === "paused") return;
      const key = node.agentKey;
      // Pick role-appropriate realistic corporate movement — all coordinates cleanly outside furniture!
      const optionsByRole = {
        coo: [
          { dest: OFFICE_POINTS.meeting_n, label: "Leading Briefing" },
          { dest: { x: -4.6, z: -2.0, faceX: -6.5, faceZ: -2.0 }, label: "Syncing with Sales" },
          { dest: { x: 4.6,  z: 2.6,  faceX: 6.5,  faceZ: 2.6 },  label: "Reviewing Supply Chain" },
          { dest: { x: -4.75, z: -5.2, faceX: -6.5, faceZ: -5.6 }, label: "Brand Review w/ MAYA" },
        ],
        sales: [
          { dest: OFFICE_POINTS.meeting_w, label: "Pipeline Review" },
          { dest: OFFICE_POINTS.exec_visit, label: "Reporting to COO" },
          { dest: OFFICE_POINTS.showcase, label: "Product Spec Check" },
          { dest: { x: 4.6, z: -2.0, faceX: 6.5, faceZ: -2.0 }, label: "Lead Handoff w/ CS" },
        ],
        cs: [
          { dest: { x: -4.6, z: -2.0, faceX: -6.5, faceZ: -2.0 }, label: "Handoff Hot Lead" },
          { dest: OFFICE_POINTS.pantry, label: "Coffee Break" },
          { dest: OFFICE_POINTS.meeting_e, label: "CS SLA Sync" },
          { dest: OFFICE_POINTS.meeting_ne, label: "Client Escalation Sync" },
        ],
        finance: [
          { dest: OFFICE_POINTS.printer, label: "Auditing Invoices" },
          { dest: OFFICE_POINTS.exec_visit, label: "Odoo Report to COO" },
          { dest: OFFICE_POINTS.meeting_sw, label: "Finance Sync" },
        ],
        ops: [
          { dest: OFFICE_POINTS.showcase, label: "Stock Inspection" },
          { dest: { x: -4.6, z: 2.6, faceX: -6.5, faceZ: 2.6 }, label: "PO Sync w/ Finance" },
          { dest: OFFICE_POINTS.meeting_e, label: "Warehouse Sync" },
        ],
        admin_ga: [
          { dest: OFFICE_POINTS.printer, label: "Filing Letters" },
          { dest: OFFICE_POINTS.exec_visit_w, label: "Delivering Letter" },
          { dest: OFFICE_POINTS.pantry, label: "Coffee Break" },
        ],
        content_rd: [
          { dest: OFFICE_POINTS.showcase, label: "Testing GFRP Sample" },
          { dest: OFFICE_POINTS.meeting_s, label: "R&D Gantt Review" },
          { dest: OFFICE_POINTS.pantry, label: "Coffee Break" },
        ],
        social_brand: [
          { dest: OFFICE_POINTS.showcase, label: "Shooting Product Visual" },
          { dest: OFFICE_POINTS.meeting_nw, label: "Campaign Creative Sync" },
          { dest: OFFICE_POINTS.exec_visit_w, label: "Brand Pitch to COO" },
          { dest: { x: 5.2, z: 4.6, faceX: 5.2, faceZ: 6.4 }, label: "Content Sync w/ R&D" },
          { dest: OFFICE_POINTS.pantry, label: "Coffee Break" },
        ],
      };
      const list = optionsByRole[key] || [{ dest: OFFICE_POINTS.meeting_s, label: "Team Sync" }];
      // Prefer destinations not currently occupied by another colleague
      const freeList = list.filter((opt) => !this.isSpotOccupied(opt.dest.x, opt.dest.z, key));
      const pool = freeList.length > 0 ? freeList : list;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      this.sendEmployeeTo(key, pick.dest, pick.label, 6 + Math.random() * 5);
    }

    syncData(agents = [], approvals = [], logs = []) {
      this.agents = agents;
      this.approvals = approvals;
      const pendingByAgent = new Map();
      for (const ap of approvals) {
        if (ap.status === "pending") {
          pendingByAgent.set(ap.agent_key, (pendingByAgent.get(ap.agent_key) || 0) + 1);
        }
      }

      for (const a of agents) {
        const node = this.agentNodes.get(a.agent_key);
        if (!node) continue;
        const prevStatus = node.status;
        const effectiveStatus = !a.is_enabled || a.autonomy_mode === "paused" ? "paused" : a.status || "active";
        node.status = effectiveStatus;
        node.pendingCount = pendingByAgent.get(a.agent_key) || 0;
        node.agentData = a;

        if (effectiveStatus === "paused" && node.behavior !== "sitting_typing") {
          this.sendEmployeeBackToDesk(a.agent_key);
        } else if (effectiveStatus === "working" && prevStatus !== "working") {
          // When a real task starts, employee briskly heads to Executive/Desk to execute!
          if (a.agent_key === "coo") {
            this.sendEmployeeTo("coo", OFFICE_POINTS.meeting_n, "Orchestrating Task", 8);
          } else {
            this.sendEmployeeTo(a.agent_key, OFFICE_POINTS.exec_visit, "Executing Live Task", 5);
          }
        }
      }

      this.buildHudBadges();
    }

    refreshBadgeText(agentKey) {
      const el = this.hudElements?.get(agentKey);
      const node = this.agentNodes.get(agentKey);
      if (!el || !node) return;
      const sub = el.querySelector("small");
      if (sub) sub.textContent = node.status === "paused" ? "Paused" : node.actionLabel || node.cfg.zone;
    }

    buildHudBadges() {
      if (!this.hudLayer) return;
      const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      this.hudLayer.innerHTML = "";
      this.hudElements = new Map();

      this.agentNodes.forEach((node, key) => {
        const a = node.agentData || { display_name: key.toUpperCase(), department: node.cfg.zone };
        const shortName = String(a.display_name || key).split("—")[0].trim();
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = `vo3d-hud-badge status-${node.status}${this.selectedKey === key ? " selected" : ""}`;
        badge.innerHTML = `
          <span class="vo3d-hud-dot"></span>
          <span class="vo3d-hud-text"><b>${esc(shortName)}</b><small>${esc(node.status === "paused" ? "Paused" : node.actionLabel || node.cfg.zone)}</small></span>
          ${node.pendingCount > 0 ? `<span class="vo3d-hud-alert">${node.pendingCount}</span>` : ""}
        `;
        badge.addEventListener("click", (e) => {
          e.stopPropagation();
          this.focusAgent(key);
        });
        this.hudLayer.appendChild(badge);
        this.hudElements.set(key, badge);
      });
    }

    setPreset(name) {
      const isNarrow = (this.container?.clientWidth || window.innerWidth) < 640;
      const base = CAMERA_PRESETS[name] || CAMERA_PRESETS.overview;
      const p = { ...base, radius: name === "overview" && isNarrow ? 25.0 : base.radius };
      if (name === "overview") this.selectedKey = null;
      this.targetCam = p;
      this.buildHudBadges();
    }

    focusAgent(agentKey) {
      const node = this.agentNodes.get(agentKey);
      if (!node) return;
      this.selectedKey = agentKey;
      this.autoOrbit = false;
      const pos = node.human.root.position;
      this.targetCam = {
        theta: Math.atan2(pos.x, pos.z + 2) * 0.4,
        phi: 1.04,
        radius: 6.2,
        tx: pos.x,
        ty: 1.15,
        tz: pos.z,
      };
      this.buildHudBadges();
      if (this.callbacks.onSelectAgent) {
        this.callbacks.onSelectAgent(agentKey);
      }
    }

    toggleAutoOrbit() {
      this.autoOrbit = !this.autoOrbit;
      return this.autoOrbit;
    }

    toggleLighting() {
      this.applyLightingMode(!this.nightMode);
      return this.nightMode;
    }

    bindInteraction() {
      const dom = this.renderer.domElement;

      const pinchDistance = () => {
        const pts = [...this.activePointers.values()];
        if (pts.length < 2) return 0;
        return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      };

      dom.addEventListener("pointerdown", (e) => {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        dom.setPointerCapture?.(e.pointerId);
        if (this.activePointers.size === 2) {
          this.dragging = false;
          this.dragMoved = true;
          this.pinchStartDist = pinchDistance();
          this.pinchStartRadius = this.targetCam.radius;
          return;
        }
        this.dragging = true;
        this.panning = e.button === 2 || e.shiftKey;
        this.dragMoved = false;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      });

      dom.addEventListener("pointermove", (e) => {
        if (this.activePointers.has(e.pointerId)) {
          this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }
        if (this.activePointers.size === 2 && this.pinchStartDist > 0) {
          const dist = pinchDistance();
          if (dist > 0) {
            this.targetCam.radius = Math.max(5.2, Math.min(29, this.pinchStartRadius * (this.pinchStartDist / dist)));
            this.autoOrbit = false;
          }
          return;
        }
        if (!this.dragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        if (Math.abs(dx) + Math.abs(dy) > 4) this.dragMoved = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.autoOrbit = false;

        if (this.panning) {
          const panSpeed = this.targetCam.radius * 0.0016;
          this.targetCam.tx -= dx * panSpeed * Math.cos(this.targetCam.theta);
          this.targetCam.tz -= dx * panSpeed * Math.sin(this.targetCam.theta) + dy * panSpeed;
        } else {
          this.targetCam.theta -= dx * 0.0075;
          this.targetCam.phi = Math.max(0.32, Math.min(1.42, this.targetCam.phi - dy * 0.0065));
        }
      });

      const endPointer = (e, allowClick) => {
        this.activePointers.delete(e.pointerId);
        if (this.activePointers.size < 2) {
          this.pinchStartDist = null;
          this.pinchStartRadius = null;
        }
        if (allowClick && !this.dragMoved && this.activePointers.size === 0) {
          const rect = dom.getBoundingClientRect();
          this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          this.raycaster.setFromCamera(this.pointer, this.camera);
          const hits = this.raycaster.intersectObjects(this.pickables, false);
          if (hits.length && hits[0].object.userData?.agentKey) {
            this.focusAgent(hits[0].object.userData.agentKey);
          }
        }
        if (this.activePointers.size === 0) {
          this.dragging = false;
          this.panning = false;
        }
      };

      dom.addEventListener("pointerup", (e) => endPointer(e, true));
      dom.addEventListener("pointercancel", (e) => endPointer(e, false));
      dom.addEventListener("contextmenu", (e) => e.preventDefault());
      dom.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          this.targetCam.radius = Math.max(5.2, Math.min(29, this.targetCam.radius + e.deltaY * 0.012));
        },
        { passive: false }
      );
    }

    updateEmployeeSimulation(dt, t) {
      let idx = 0;
      this.agentNodes.forEach((node) => {
        idx++;
        const h = node.human;
        const isPaused = node.status === "paused";
        const isWorking = node.status === "working";

        if (node.behavior === "walking" && node.waypoints.length > 0) {
          const target = node.waypoints[0];
          const pos = h.root.position;
          const dx = target.x - pos.x;
          const dz = target.z - pos.z;
          const dist = Math.hypot(dx, dz);
          const walkSpeed = isWorking ? 2.15 : 1.55;

          if (dist < 0.12) {
            pos.x = target.x;
            pos.z = target.z;
            node.waypoints.shift();
            if (node.waypoints.length === 0) {
              if (node.pendingReturnToDesk) {
                node.behavior = "sitting_typing";
                node.actionLabel = isWorking ? "Executing Task" : "Working at Desk";
                node.timer = 9 + Math.random() * 14;
                this.refreshBadgeText(node.agentKey);
              } else {
                node.behavior = "collaborating";
                node.timer = node.dwellDuration || 7;
              }
            }
          } else {
            const step = Math.min(dist, walkSpeed * dt);
            pos.x += (dx / dist) * step;
            pos.z += (dz / dist) * step;

            // Smooth turn toward walking direction
            const desiredRot = Math.atan2(dx, dz);
            let diff = desiredRot - h.root.rotation.y;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            h.root.rotation.y += diff * Math.min(1, dt * 8);

            // Realistic human walking stride & arm swing
            node.walkPhase += dt * (isWorking ? 11.5 : 8.5);
            const swing = Math.sin(node.walkPhase);
            h.hips.position.y = 0.88 + Math.abs(Math.cos(node.walkPhase)) * 0.035;
            h.leftLeg.pivot.rotation.x = swing * 0.55;
            h.rightLeg.pivot.rotation.x = -swing * 0.55;
            h.leftLeg.knee.rotation.x = Math.max(0, -swing * 0.45);
            h.rightLeg.knee.rotation.x = Math.max(0, swing * 0.45);
            h.leftArm.shoulder.rotation.x = -swing * 0.45;
            h.rightArm.shoulder.rotation.x = swing * 0.45;
            h.leftArm.elbow.rotation.x = -0.25;
            h.rightArm.elbow.rotation.x = -0.25;
            h.torsoGroup.rotation.x = 0.06;
            h.headGroup.rotation.y = Math.sin(t * 1.4 + idx) * 0.1;
          }
          return;
        }

        if (node.behavior === "collaborating") {
          // Standing, facing colleague/meeting table/printer with natural hand gestures
          if (node.targetFace) {
            const dx = node.targetFace.x - h.root.position.x;
            const dz = node.targetFace.z - h.root.position.z;
            if (Math.hypot(dx, dz) > 0.1) {
              const desiredRot = Math.atan2(dx, dz);
              let diff = desiredRot - h.root.rotation.y;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              h.root.rotation.y += diff * Math.min(1, dt * 6);
            }
          }
          h.hips.position.y = 0.88;
          h.leftLeg.pivot.rotation.x = 0;
          h.rightLeg.pivot.rotation.x = 0;
          h.leftLeg.knee.rotation.x = 0;
          h.rightLeg.knee.rotation.x = 0;
          h.torsoGroup.rotation.x = 0;
          // Conversational talking gestures
          h.leftArm.shoulder.rotation.x = -0.55 + Math.sin(t * 3.4 + idx) * 0.2;
          h.rightArm.shoulder.rotation.x = -0.45 + Math.cos(t * 2.9 + idx) * 0.22;
          h.leftArm.elbow.rotation.x = -0.75;
          h.rightArm.elbow.rotation.x = -0.65;
          h.headGroup.rotation.y = Math.sin(t * 1.8 + idx) * 0.18;
          h.headGroup.rotation.x = Math.sin(t * 2.5 + idx) * 0.06;

          node.timer -= dt;
          if (node.timer <= 0) {
            this.sendEmployeeBackToDesk(node.agentKey);
          }
          return;
        }

        // Default: sitting_typing at their corporate workstation
        h.root.position.x += (node.seatWorld.x - h.root.position.x) * Math.min(1, dt * 8);
        h.root.position.z += (node.seatWorld.z - h.root.position.z) * Math.min(1, dt * 8);
        let diff = node.cfg.rot - h.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        h.root.rotation.y += diff * Math.min(1, dt * 8);

        // Seated posture (hips lowered onto swivel chair, thighs forward, knees bent 90 deg)
        h.hips.position.y = 0.56;
        h.leftLeg.pivot.rotation.x = -1.42;
        h.rightLeg.pivot.rotation.x = -1.42;
        h.leftLeg.knee.rotation.x = 1.42;
        h.rightLeg.knee.rotation.x = 1.42;

        if (isPaused) {
          h.torsoGroup.rotation.x = -0.04;
          h.leftArm.shoulder.rotation.x = -0.25;
          h.rightArm.shoulder.rotation.x = -0.25;
          h.leftArm.elbow.rotation.x = -0.4;
          h.rightArm.elbow.rotation.x = -0.4;
          h.headGroup.rotation.y = 0;
          return;
        }

        // Energetic keyboard typing & glancing between dual monitors!
        const typeSpeed = isWorking ? 14 : 7.5;
        h.torsoGroup.rotation.x = 0.08 + Math.sin(t * 1.8 + idx) * 0.02;
        h.leftArm.shoulder.rotation.x = -0.68 + Math.sin(t * typeSpeed + idx) * 0.07;
        h.rightArm.shoulder.rotation.x = -0.68 + Math.cos(t * typeSpeed * 1.1 + idx) * 0.07;
        h.leftArm.elbow.rotation.x = -0.78 + Math.sin(t * typeSpeed + 1) * 0.1;
        h.rightArm.elbow.rotation.x = -0.78 + Math.cos(t * typeSpeed + 2) * 0.1;
        h.headGroup.rotation.y = Math.sin(t * (isWorking ? 1.4 : 0.65) + idx) * 0.24;
        h.headGroup.rotation.x = 0.08;

        // Periodically stand up and walk to collaborate around the office!
        node.timer -= dt;
        if (node.timer <= 0) {
          // Keep at most 3 people walking simultaneously so the office always feels natural & balanced
          const walkingCount = [...this.agentNodes.values()].filter((n) => n.behavior !== "sitting_typing").length;
          if (walkingCount < 3) {
            this.pickNextAutonomousAction(node);
          } else {
            node.timer = 5 + Math.random() * 6;
          }
        }
      });
    }

    updateHudPositions() {
      if (!this.hudElements || !this.container) return;
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      const tmp = new this.THREE.Vector3();

      this.agentNodes.forEach((node, key) => {
        const el = this.hudElements.get(key);
        if (!el) return;
        // Anchor directly above the moving employee's real 3D head!
        const headY = node.behavior === "sitting_typing" ? 1.72 : 2.02;
        tmp.set(node.human.root.position.x, headY, node.human.root.position.z);
        tmp.project(this.camera);
        if (tmp.z > 1) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          return;
        }
        const sx = (tmp.x * 0.5 + 0.5) * w;
        const sy = (-tmp.y * 0.5 + 0.5) * h;
        const visible = sx > -30 && sx < w + 30 && sy > -20 && sy < h + 20;
        el.style.opacity = visible ? "1" : "0";
        el.style.pointerEvents = visible ? "auto" : "none";
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      });
    }

    animate() {
      if (this.destroyed) return;
      this.animFrame = requestAnimationFrame(() => this.animate());
      const dt = Math.min(this.clock.getDelta(), 0.06);
      const t = this.clock.getElapsedTime();

      this.updateEmployeeSimulation(dt, t);

      // If tracking a clicked employee while they walk, gently keep them centered!
      if (this.selectedKey && !this.dragging) {
        const sel = this.agentNodes.get(this.selectedKey);
        if (sel) {
          this.targetCam.tx = sel.human.root.position.x;
          this.targetCam.tz = sel.human.root.position.z;
        }
      }

      if (this.autoOrbit && !this.dragging) {
        this.targetCam.theta += dt * 0.1;
      }

      const damp = 1 - Math.exp(-dt * 6.5);
      for (const k of ["theta", "phi", "radius", "tx", "ty", "tz"]) {
        this.cam[k] += (this.targetCam[k] - this.cam[k]) * damp;
      }

      const sinPhi = Math.sin(this.cam.phi);
      this.camera.position.set(
        this.cam.tx + this.cam.radius * sinPhi * Math.sin(this.cam.theta),
        this.cam.ty + this.cam.radius * Math.cos(this.cam.phi),
        this.cam.tz + this.cam.radius * sinPhi * Math.cos(this.cam.theta)
      );
      this.camera.lookAt(this.cam.tx, this.cam.ty, this.cam.tz);

      this.renderer.render(this.scene, this.camera);
      this.updateHudPositions();
    }
  }

  window.PilarkVirtualOffice3D = PilarkVirtualOffice3D;
})();
