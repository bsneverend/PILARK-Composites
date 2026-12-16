// ============================================================================
// PILARK Digital / Virtual Office — Interactive 3D Headquarters (Three.js)
// ============================================================================
// Renders a live 3D architectural office with 7 bespoke AI Department Desks,
// animated 3D AI agents, live data-packet beams, raycast click-to-focus,
// smooth damped camera orbit/zoom, Day/Night shift lighting, and crisp
// screen-projected HUD badges synced with real Supabase Virtual Office data.
// ============================================================================

(function () {
  const DESK_LAYOUT = {
    coo:        { x: 0,    z: -4.8, rot: 0,           zone: "Executive Suite",   color: 0x08a6e8, elevated: true },
    sales:      { x: -6.2, z: -1.4, rot: Math.PI / 6, zone: "Commercial Wing",   color: 0x0284c7, elevated: false },
    cs:         { x: 6.2,  z: -1.4, rot: -Math.PI / 6,zone: "Customer Care Pod", color: 0x0d9488, elevated: false },
    finance:    { x: -6.4, z: 3.4,  rot: Math.PI / 5, zone: "Finance & Odoo",    color: 0x7c3aed, elevated: false },
    ops:        { x: 6.4,  z: 3.4,  rot: -Math.PI / 5,zone: "Supply Chain Bay",  color: 0xea580c, elevated: false },
    admin_ga:   { x: -2.9, z: 6.2,  rot: Math.PI / 10,zone: "Corporate Admin",   color: 0x2563eb, elevated: false },
    content_rd: { x: 2.9,  z: 6.2,  rot: -Math.PI / 10,zone: "Brand & R&D Lab",  color: 0x059669, elevated: false },
  };

  const CAMERA_PRESETS = {
    overview:   { theta: 0.42, phi: 0.92, radius: 18.5, tx: 0,    ty: 0.6, tz: 0.9 },
    executive:  { theta: 0.12, phi: 1.02, radius: 7.4,  tx: 0,    ty: 1.1, tz: -4.6 },
    commercial: { theta: -0.5, phi: 0.98, radius: 11.5, tx: 0,    ty: 0.8, tz: -1.3 },
    finance:    { theta: 0.72, phi: 1.0,  radius: 10.2, tx: -5.4, ty: 0.9, tz: 3.2 },
    operations: { theta: -0.72,phi: 1.0,  radius: 10.2, tx: 5.4,  ty: 0.9, tz: 3.2 },
    innovation: { theta: -0.25,phi: 1.0,  radius: 9.8,  tx: 1.4,  ty: 0.9, tz: 5.8 },
  };

  class PilarkVirtualOffice3D {
    constructor(containerId, hudLayerId, callbacks = {}) {
      this.container = document.getElementById(containerId);
      this.hudLayer = document.getElementById(hudLayerId);
      this.callbacks = callbacks;
      this.THREE = window.THREE;
      this.agents = [];
      this.approvals = [];
      this.agentNodes = new Map();
      this.beams = [];
      this.pickables = [];
      this.selectedKey = null;
      this.autoOrbit = true;
      this.nightMode = true;
      this.destroyed = false;
      this.clock = null;
      this.animFrame = null;

      // Damped spherical camera state (pull back slightly on narrow iPhone portrait screens)
      const isNarrow = (this.container?.clientWidth || window.innerWidth) < 640;
      const startPreset = { ...CAMERA_PRESETS.overview, radius: isNarrow ? 23.5 : CAMERA_PRESETS.overview.radius };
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
      this.buildArchitecture();
      this.buildAllWorkstations();
      this.bindInteraction();
      this.applyLightingMode(this.nightMode);
      this.animate();
    }

    renderFallback(message) {
      if (!this.container) return;
      this.container.innerHTML = `<div class="vo3d-fallback"><b>3D Virtual Office tidak tersedia di browser ini</b><span>${message}</span></div>`;
    }

    initScene() {
      const THREE = this.THREE;
      const w = Math.max(this.container.clientWidth || 960, 320);
      const h = Math.max(this.container.clientHeight || 520, 360);

      this.scene = new THREE.Scene();
      this.scene.fog = new THREE.FogExp2(0x07131d, 0.022);

      this.camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 120);
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.18;

      this.container.innerHTML = "";
      this.container.appendChild(this.renderer.domElement);

      this.clock = new THREE.Clock();
      this.raycaster = new THREE.Raycaster();
      this.pointer = new THREE.Vector2();

      // Lighting rig
      this.hemiLight = new THREE.HemisphereLight(0x88d4ff, 0x0b1a24, 0.85);
      this.scene.add(this.hemiLight);

      this.dirLight = new THREE.DirectionalLight(0xe6f7ff, 1.15);
      this.dirLight.position.set(11, 18, 10);
      this.dirLight.castShadow = true;
      this.dirLight.shadow.mapSize.width = 2048;
      this.dirLight.shadow.mapSize.height = 2048;
      this.dirLight.shadow.camera.near = 2;
      this.dirLight.shadow.camera.far = 48;
      const d = 15;
      this.dirLight.shadow.camera.left = -d;
      this.dirLight.shadow.camera.right = d;
      this.dirLight.shadow.camera.top = d;
      this.dirLight.shadow.camera.bottom = -d;
      this.dirLight.shadow.bias = -0.0005;
      this.scene.add(this.dirLight);

      this.coreLight = new THREE.PointLight(0x08a6e8, 2.2, 20, 1.6);
      this.coreLight.position.set(0, 3.6, 0.8);
      this.scene.add(this.coreLight);

      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }

    handleResize() {
      if (!this.container || !this.renderer || !this.camera) return;
      const w = Math.max(this.container.clientWidth, 300);
      const h = Math.max(this.container.clientHeight, 320);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    applyLightingMode(isNight) {
      const THREE = this.THREE;
      this.nightMode = Boolean(isNight);
      if (this.nightMode) {
        this.scene.background = new THREE.Color(0x061019);
        this.scene.fog.color.setHex(0x061019);
        this.hemiLight.intensity = 0.72;
        this.dirLight.intensity = 1.05;
        this.coreLight.intensity = 2.4;
        if (this.floorMat) this.floorMat.color.setHex(0x0d1b26);
        if (this.podiumMat) this.podiumMat.color.setHex(0x112534);
      } else {
        this.scene.background = new THREE.Color(0xdceef6);
        this.scene.fog.color.setHex(0xdceef6);
        this.hemiLight.intensity = 1.25;
        this.dirLight.intensity = 1.35;
        this.coreLight.intensity = 1.0;
        if (this.floorMat) this.floorMat.color.setHex(0xeaf3f8);
        if (this.podiumMat) this.podiumMat.color.setHex(0xd6e8f2);
      }
    }

    buildArchitecture() {
      const THREE = this.THREE;

      // Main Architectural Floor Slab
      const floorGeo = new THREE.BoxGeometry(22, 0.4, 18.5);
      this.floorMat = new THREE.MeshStandardMaterial({ color: 0x0d1b26, roughness: 0.35, metalness: 0.22 });
      const floor = new THREE.Mesh(floorGeo, this.floorMat);
      floor.position.set(0, -0.2, 0.8);
      floor.receiveShadow = true;
      this.scene.add(floor);

      // Subtle Cyan Floor Blueprint Grid
      const grid = new THREE.GridHelper(21, 21, 0x08a6e8, 0x163244);
      grid.position.set(0, 0.015, 0.8);
      grid.material.opacity = 0.28;
      grid.material.transparent = true;
      this.scene.add(grid);

      // Outer Perimeter Glow Trim
      const trimGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(22.05, 0.42, 18.55));
      const trimMat = new THREE.LineBasicMaterial({ color: 0x08a6e8, transparent: true, opacity: 0.45 });
      const trim = new THREE.LineSegments(trimGeo, trimMat);
      trim.position.set(0, -0.2, 0.8);
      this.scene.add(trim);

      // Executive Raised Dais (North Zone for ARIA COO)
      this.podiumMat = new THREE.MeshStandardMaterial({ color: 0x112534, roughness: 0.3, metalness: 0.3 });
      const dais = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.28, 4.4), this.podiumMat);
      dais.position.set(0, 0.14, -4.8);
      dais.receiveShadow = true;
      dais.castShadow = true;
      this.scene.add(dais);

      const daisRim = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(7.24, 0.3, 4.44)),
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
      );
      daisRim.position.copy(dais.position);
      this.scene.add(daisRim);

      // Glass Architectural Back Wall & Side Partition Fins
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.14,
        roughness: 0.08,
        metalness: 0.1,
      });
      const mullionMat = new THREE.MeshStandardMaterial({ color: 0x1e3a4c, roughness: 0.3, metalness: 0.75 });

      const backGlass = new THREE.Mesh(new THREE.BoxGeometry(20.6, 3.8, 0.08), glassMat);
      backGlass.position.set(0, 1.9, -7.8);
      this.scene.add(backGlass);

      for (let x = -10.2; x <= 10.2; x += 3.4) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.9, 0.16), mullionMat);
        post.position.set(x, 1.95, -7.8);
        post.castShadow = true;
        this.scene.add(post);
      }
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(20.8, 0.16, 0.2), mullionMat);
      topBeam.position.set(0, 3.88, -7.8);
      this.scene.add(topBeam);

      // Subtle Glass Zone Dividers
      const divPositions = [
        { x: -3.2, z: 0.9, w: 0.06, d: 3.4 },
        { x: 3.2,  z: 0.9, w: 0.06, d: 3.4 },
      ];
      divPositions.forEach((p) => {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(p.w, 1.45, p.d), glassMat);
        panel.position.set(p.x, 0.73, p.z);
        this.scene.add(panel);
      });

      // Central PILARK Holographic Atrium Hub (AI Neural Core)
      const hubBase = new THREE.Mesh(
        new THREE.CylinderGeometry(1.55, 1.75, 0.22, 36),
        new THREE.MeshStandardMaterial({ color: 0x0f2535, roughness: 0.25, metalness: 0.55 })
      );
      hubBase.position.set(0, 0.11, 1.1);
      hubBase.receiveShadow = true;
      this.scene.add(hubBase);

      this.coreRingOuter = new THREE.Mesh(
        new THREE.TorusGeometry(1.38, 0.035, 16, 64),
        new THREE.MeshBasicMaterial({ color: 0x08a6e8 })
      );
      this.coreRingOuter.rotation.x = Math.PI / 2;
      this.coreRingOuter.position.set(0, 0.26, 1.1);
      this.scene.add(this.coreRingOuter);

      this.coreCrystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.55, 0),
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x08a6e8,
          emissiveIntensity: 0.85,
          roughness: 0.12,
          metalness: 0.6,
          wireframe: false,
        })
      );
      this.coreCrystal.position.set(0, 1.55, 1.1);
      this.scene.add(this.coreCrystal);

      this.coreWire = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.82, 0),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true, transparent: true, opacity: 0.35 })
      );
      this.coreWire.position.set(0, 1.55, 1.1);
      this.scene.add(this.coreWire);

      // Architectural Indoor Planters for Warm Corporate Realism
      const planterSpots = [
        [-9.6, -6.5], [9.6, -6.5], [-9.6, 8.2], [9.6, 8.2], [-3.8, -6.6], [3.8, -6.6],
      ];
      const potMat = new THREE.MeshStandardMaterial({ color: 0x1a2e3b, roughness: 0.5, metalness: 0.3 });
      const leafMat = new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.65 });
      planterSpots.forEach(([px, pz]) => {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.65, 14), potMat);
        pot.position.set(px, 0.33, pz);
        pot.castShadow = true;
        this.scene.add(pot);
        const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.52, 1), leafMat);
        bush.position.set(px, 0.95, pz);
        bush.castShadow = true;
        this.scene.add(bush);
      });

      // Floor Fiber Conduit Lines connecting Central Core to all 7 Desks
      Object.entries(DESK_LAYOUT).forEach(([, cfg]) => {
        const pts = [
          new THREE.Vector3(0, 0.04, 1.1),
          new THREE.Vector3(cfg.x * 0.45, 0.04, (cfg.z + 1.1) * 0.5),
          new THREE.Vector3(cfg.x, 0.04, cfg.z),
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({ color: cfg.color, transparent: true, opacity: 0.36 })
        );
        this.scene.add(line);
      });
    }

    buildAllWorkstations() {
      Object.entries(DESK_LAYOUT).forEach(([key, cfg]) => {
        const node = this.createWorkstation(key, cfg);
        this.agentNodes.set(key, node);
      });
    }

    createWorkstation(agentKey, cfg) {
      const THREE = this.THREE;
      const group = new THREE.Group();
      const baseY = cfg.elevated ? 0.28 : 0;
      group.position.set(cfg.x, baseY, cfg.z);
      group.rotation.y = cfg.rot;

      // Desk Zone Floor Pad / Halo
      const padRadius = cfg.elevated ? 2.15 : 1.72;
      const haloRing = new THREE.Mesh(
        new THREE.RingGeometry(padRadius - 0.08, padRadius, 40),
        new THREE.MeshBasicMaterial({ color: cfg.color, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      haloRing.rotation.x = -Math.PI / 2;
      haloRing.position.y = 0.025;
      group.add(haloRing);

      // Work Orbit Ring (animates rapidly when agent is working)
      const workRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.68, 0.025, 10, 36),
        new THREE.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: 0.35 })
      );
      workRing.rotation.x = Math.PI / 2;
      workRing.position.set(0, 1.92, -0.58);
      group.add(workRing);

      // Executive Desk Tabletop & Legs
      const deskW = cfg.elevated ? 3.2 : 2.35;
      const deskD = cfg.elevated ? 1.25 : 1.05;
      const deskMat = new THREE.MeshStandardMaterial({ color: 0x162936, roughness: 0.28, metalness: 0.45 });
      const legMat = new THREE.MeshStandardMaterial({ color: 0x0b161f, roughness: 0.4, metalness: 0.7 });

      const top = new THREE.Mesh(new THREE.BoxGeometry(deskW, 0.1, deskD), deskMat);
      top.position.set(0, 0.82, 0.28);
      top.castShadow = true;
      top.receiveShadow = true;
      top.userData.agentKey = agentKey;
      group.add(top);
      this.pickables.push(top);

      // Glowing Accent Edge on Desk Front
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(deskW - 0.15, 0.04, 0.04),
        new THREE.MeshBasicMaterial({ color: cfg.color })
      );
      strip.position.set(0, 0.82, 0.28 + deskD / 2 + 0.01);
      group.add(strip);

      const legOffsets = [
        [-deskW / 2 + 0.12, 0.41, 0.28 - deskD / 2 + 0.1],
        [deskW / 2 - 0.12,  0.41, 0.28 - deskD / 2 + 0.1],
        [-deskW / 2 + 0.12, 0.41, 0.28 + deskD / 2 - 0.1],
        [deskW / 2 - 0.12,  0.41, 0.28 + deskD / 2 - 0.1],
      ];
      legOffsets.forEach(([lx, ly, lz]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.82, 0.08), legMat);
        leg.position.set(lx, ly, lz);
        leg.castShadow = true;
        group.add(leg);
      });

      // Curved Dual/Triple Holographic Monitors
      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x0b2232,
        emissive: cfg.color,
        emissiveIntensity: 0.42,
        roughness: 0.15,
        metalness: 0.3,
      });
      const monitorCount = cfg.elevated ? 3 : 2;
      for (let i = 0; i < monitorCount; i++) {
        const offset = (i - (monitorCount - 1) / 2) * 0.78;
        const mon = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.44, 0.04), screenMat);
        mon.position.set(offset, 1.18, 0.45 - Math.abs(offset) * 0.12);
        mon.rotation.y = -offset * 0.26;
        mon.castShadow = true;
        mon.userData.agentKey = agentKey;
        group.add(mon);
        this.pickables.push(mon);
      }

      // Bespoke Department 3D Props on Desk
      if (agentKey === "content_rd" || agentKey === "ops") {
        // Miniature PILARK GRP Composite Pipe Sample on workstation
        const pipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.11, 0.52, 16, 1, true),
          new THREE.MeshStandardMaterial({ color: 0x08a6e8, roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide })
        );
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0.86, 0.98, 0.25);
        group.add(pipe);
      } else if (agentKey === "finance" || agentKey === "sales") {
        // Holographic Bar Chart Prop on Desk
        [0.16, 0.28, 0.22, 0.36].forEach((bh, idx) => {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(0.07, bh, 0.07),
            new THREE.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: 0.85 })
          );
          bar.position.set(-0.92 + idx * 0.11, 0.88 + bh / 2, 0.2);
          group.add(bar);
        });
      }

      // Ergonomic Chair
      const chairMat = new THREE.MeshStandardMaterial({ color: 0x101d27, roughness: 0.55 });
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.1, 0.64), chairMat);
      seat.position.set(0, 0.5, -0.58);
      group.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.72, 0.1), chairMat);
      back.position.set(0, 0.86, -0.88);
      group.add(back);

      // Stylized 3D Executive AI Agent Avatar (seated at workstation)
      const avatarGroup = new THREE.Group();
      avatarGroup.position.set(0, 0.56, -0.58);

      const torsoMat = new THREE.MeshStandardMaterial({ color: 0x1d3444, roughness: 0.35, metalness: 0.45 });
      const accentMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        emissive: cfg.color,
        emissiveIntensity: 0.48,
        roughness: 0.2,
        metalness: 0.5,
      });

      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.64, 16), torsoMat);
      torso.position.y = 0.34;
      torso.castShadow = true;
      torso.userData.agentKey = agentKey;
      avatarGroup.add(torso);
      this.pickables.push(torso);

      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.035, 10, 24), accentMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 0.65;
      avatarGroup.add(collar);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 20, 20), new THREE.MeshStandardMaterial({ color: 0xe2f1f8, roughness: 0.25, metalness: 0.2 }));
      head.position.y = 0.92;
      head.castShadow = true;
      head.userData.agentKey = agentKey;
      avatarGroup.add(head);
      this.pickables.push(head);

      // Glowing AI Visor
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.14), accentMat);
      visor.position.set(0, 0.94, 0.15);
      avatarGroup.add(visor);

      // Floating Status Gem above Agent
      const statusGem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.12, 0),
        new THREE.MeshBasicMaterial({ color: 0x22c55e })
      );
      statusGem.position.set(0, 1.48, 0);
      avatarGroup.add(statusGem);

      // Invisible generous click hitbox for effortless selection
      const hitbox = new THREE.Mesh(
        new THREE.CylinderGeometry(1.5, 1.5, 2.5, 12),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitbox.position.set(0, 1.2, 0);
      hitbox.userData.agentKey = agentKey;
      group.add(hitbox);
      this.pickables.push(hitbox);

      group.add(avatarGroup);
      this.scene.add(group);

      return {
        agentKey,
        cfg,
        group,
        avatarGroup,
        haloRing,
        workRing,
        screenMat,
        statusGem,
        anchorWorld: new THREE.Vector3(cfg.x, baseY + 2.45, cfg.z - 0.35),
        status: "active",
        pendingCount: 0,
      };
    }

    spawnDataBeam(fromKey, toKey = "coo", colorHex = 0x38bdf8) {
      const THREE = this.THREE;
      if (!this.scene) return;
      const src = fromKey === "core" ? new THREE.Vector3(0, 1.55, 1.1) : this.agentNodes.get(fromKey)?.anchorWorld?.clone();
      const dst = toKey === "core" ? new THREE.Vector3(0, 1.55, 1.1) : this.agentNodes.get(toKey)?.anchorWorld?.clone();
      if (!src || !dst) return;

      const mid = src.clone().lerp(dst, 0.5);
      mid.y += 2.2;
      const curve = new THREE.QuadraticBezierCurve3(src, mid, dst);
      const pts = curve.getPoints(28);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.75 })
      );
      const packet = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        new THREE.MeshBasicMaterial({ color: colorHex })
      );
      this.scene.add(line);
      this.scene.add(packet);
      this.beams.push({ curve, line, packet, progress: 0 });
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
        const effectiveStatus = !a.is_enabled || a.autonomy_mode === "paused" ? "paused" : a.status || "active";
        node.status = effectiveStatus;
        node.pendingCount = pendingByAgent.get(a.agent_key) || 0;
        node.agentData = a;

        if (effectiveStatus === "working") {
          node.statusGem.material.color.setHex(0x38bdf8);
          node.screenMat.emissiveIntensity = 0.85;
          node.haloRing.material.opacity = 0.95;
        } else if (effectiveStatus === "paused") {
          node.statusGem.material.color.setHex(0x64748b);
          node.screenMat.emissiveIntensity = 0.08;
          node.haloRing.material.opacity = 0.22;
        } else if (effectiveStatus === "error") {
          node.statusGem.material.color.setHex(0xef4444);
          node.screenMat.emissiveIntensity = 0.6;
        } else {
          node.statusGem.material.color.setHex(node.pendingCount > 0 ? 0xf59e0b : 0x22c55e);
          node.screenMat.emissiveIntensity = 0.42;
          node.haloRing.material.opacity = 0.68;
        }
      }

      // Pulse beams for recent activity logs
      if (logs.length && this.beams.length < 3) {
        const latest = logs[0];
        if (latest?.agent_key && this.agentNodes.has(latest.agent_key)) {
          this.spawnDataBeam(latest.agent_key, "core", this.agentNodes.get(latest.agent_key).cfg.color);
        }
      }

      this.buildHudBadges();
    }

    buildHudBadges() {
      if (!this.hudLayer) return;
      const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      this.hudLayer.innerHTML = "";
      this.hudElements = new Map();

      this.agentNodes.forEach((node, key) => {
        const a = node.agentData || { display_name: key.toUpperCase(), department: node.cfg.zone, autonomy_mode: "hybrid" };
        const shortName = String(a.display_name || key).split("—")[0].trim();
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = `vo3d-hud-badge status-${node.status}${this.selectedKey === key ? " selected" : ""}`;
        badge.innerHTML = `
          <span class="vo3d-hud-dot"></span>
          <span class="vo3d-hud-text"><b>${esc(shortName)}</b><small>${esc(a.department || node.cfg.zone)}</small></span>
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
      const p = CAMERA_PRESETS[name] || CAMERA_PRESETS.overview;
      this.autoOrbit = name === "overview";
      if (name === "overview") this.selectedKey = null;
      this.targetCam = { ...p };
      this.buildHudBadges();
    }

    focusAgent(agentKey) {
      const node = this.agentNodes.get(agentKey);
      if (!node) return;
      this.selectedKey = agentKey;
      this.autoOrbit = false;
      const { x, z } = node.cfg;
      const baseY = node.cfg.elevated ? 0.28 : 0;
      const angle = Math.atan2(x, z) * 0.35;
      this.targetCam = {
        theta: angle,
        phi: 1.02,
        radius: 6.4,
        tx: x,
        ty: baseY + 1.05,
        tz: z,
      };
      this.spawnDataBeam("core", agentKey, node.cfg.color);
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
        const dx = pts[0].x - pts[1].x;
        const dy = pts[0].y - pts[1].y;
        return Math.hypot(dx, dy);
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
            const scale = this.pinchStartDist / dist;
            this.targetCam.radius = Math.max(5.2, Math.min(28, this.pinchStartRadius * scale));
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
          this.targetCam.radius = Math.max(5.2, Math.min(28, this.targetCam.radius + e.deltaY * 0.012));
        },
        { passive: false }
      );
    }

    updateHudPositions() {
      if (!this.hudElements || !this.container) return;
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      const tmp = new this.THREE.Vector3();

      this.agentNodes.forEach((node, key) => {
        const el = this.hudElements.get(key);
        if (!el) return;
        tmp.copy(node.anchorWorld);
        tmp.project(this.camera);
        if (tmp.z > 1) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          return;
        }
        const sx = (tmp.x * 0.5 + 0.5) * w;
        const sy = (-tmp.y * 0.5 + 0.5) * h;
        const visible = sx > -40 && sx < w + 40 && sy > -20 && sy < h + 20;
        el.style.opacity = visible ? "1" : "0";
        el.style.pointerEvents = visible ? "auto" : "none";
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      });
    }

    animate() {
      if (this.destroyed) return;
      this.animFrame = requestAnimationFrame(() => this.animate());
      const dt = Math.min(this.clock.getDelta(), 0.08);
      const t = this.clock.getElapsedTime();

      if (this.autoOrbit && !this.dragging) {
        this.targetCam.theta += dt * 0.14;
      }

      // Smooth damped camera interpolation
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

      // Animate Central PILARK Neural Core
      if (this.coreCrystal) {
        this.coreCrystal.rotation.y = t * 0.65;
        this.coreCrystal.position.y = 1.55 + Math.sin(t * 1.8) * 0.12;
      }
      if (this.coreWire) {
        this.coreWire.rotation.y = -t * 0.35;
        this.coreWire.rotation.x = t * 0.22;
      }
      if (this.coreRingOuter) {
        this.coreRingOuter.scale.setScalar(1 + Math.sin(t * 2.2) * 0.03);
      }

      // Animate 7 AI Agents
      let idx = 0;
      this.agentNodes.forEach((node) => {
        idx++;
        const isWorking = node.status === "working";
        const isPaused = node.status === "paused";
        const bobSpeed = isWorking ? 5.5 : isPaused ? 0.5 : 1.9;
        const bobAmp = isWorking ? 0.05 : isPaused ? 0.008 : 0.024;
        node.avatarGroup.position.y = 0.56 + Math.sin(t * bobSpeed + idx) * bobAmp;
        node.avatarGroup.rotation.y = isPaused ? 0 : Math.sin(t * (isWorking ? 2.4 : 0.7) + idx) * 0.16;
        node.statusGem.rotation.y = t * (isWorking ? 4.5 : 1.6);
        node.workRing.rotation.z = t * (isWorking ? 3.2 : 0.45);
        node.workRing.material.opacity = isWorking ? 0.85 : isPaused ? 0.08 : 0.28;
      });

      // Occasional ambient 24/7 telemetry beam between Core and active agents
      if (Math.random() < dt * 0.55 && this.beams.length < 3) {
        const activeKeys = [...this.agentNodes.values()].filter((n) => n.status !== "paused").map((n) => n.agentKey);
        if (activeKeys.length) {
          const pick = activeKeys[Math.floor(Math.random() * activeKeys.length)];
          const toCore = Math.random() > 0.5;
          this.spawnDataBeam(toCore ? pick : "core", toCore ? "core" : pick, this.agentNodes.get(pick).cfg.color);
        }
      }

      // Advance Data Packet Beams
      for (let i = this.beams.length - 1; i >= 0; i--) {
        const b = this.beams[i];
        b.progress += dt * 0.85;
        if (b.progress >= 1) {
          this.scene.remove(b.line);
          this.scene.remove(b.packet);
          b.line.geometry.dispose();
          this.beams.splice(i, 1);
        } else {
          const pos = b.curve.getPoint(b.progress);
          b.packet.position.copy(pos);
          b.line.material.opacity = Math.sin(b.progress * Math.PI) * 0.8;
        }
      }

      this.renderer.render(this.scene, this.camera);
      this.updateHudPositions();
    }
  }

  window.PilarkVirtualOffice3D = PilarkVirtualOffice3D;
})();
