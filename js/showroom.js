/**
 * PANODROME — Phase 6+ · 3D Virtual Furniture Showroom, Direct 3D Floor Dragging,
 * 3D Laser Tape Measure, Custom .GLB Loader, Day/Sunset/Night Studio Lighting & BOM
 */
import * as THREE from "three";
import { GLTFLoader } from "../vendor/GLTFLoader-0.160.0.js";

export const SHOWROOM_CATALOG = [
  {
    sku: "sofa_orsa",
    brand: "اُرسا دیزاین (Orsa Studio)",
    name: { fa: "مبل راحتی ۳ نفره اُرسا", en: "Orsa 3-Seater Bouclé Sofa" },
    category: "living",
    dims: { w: 2.1, d: 0.92, h: 0.78 },
    priceToman: 48500000,
    defaultColor: "#dfd9ce",
    swatches: [
      { name: "کرم بوکله", hex: "#dfd9ce" },
      { name: "سبز زیتونی", hex: "#5a6b58" },
      { name: "خاکستری سنگی", hex: "#64686e" },
      { name: "قهوه‌ای کنیاکی", hex: "#8b5738" },
    ],
  },
  {
    sku: "armchair_nord",
    brand: "نوردیک هوم (Nordic Home)",
    name: { fa: "صندلی لاونج نوردیک", en: "Nordic Lounge Armchair" },
    category: "living",
    dims: { w: 0.82, d: 0.82, h: 0.76 },
    priceToman: 19800000,
    defaultColor: "#c27d48",
    swatches: [
      { name: "چرم عسلی", hex: "#c27d48" },
      { name: "کرم روشن", hex: "#e5dfd3" },
      { name: "سرمه‌ای تیره", hex: "#2f3e52" },
      { name: "ذغالی", hex: "#383b40" },
    ],
  },
  {
    sku: "table_travertine",
    brand: "آرک استون (Ark Stone)",
    name: { fa: "میز جلو مبلی تراورتن آرک", en: "Ark Travertine Coffee Table" },
    category: "living",
    dims: { w: 1.2, d: 0.68, h: 0.40 },
    priceToman: 24500000,
    defaultColor: "#d8cbb8",
    swatches: [
      { name: "تراورتن کرم", hex: "#d8cbb8" },
      { name: "مرمر سفید", hex: "#eceae4" },
      { name: "سنگ لاشتر تیره", hex: "#3d4043" },
      { name: "چوب گردو", hex: "#6e4c30" },
    ],
  },
  {
    sku: "dining_choob",
    brand: "چوبینه (Choobineh)",
    name: { fa: "میز ناهارخوری ۴ نفره بلوط", en: "Choobineh Oak Dining Table" },
    category: "dining",
    dims: { w: 1.5, d: 0.88, h: 0.76 },
    priceToman: 36000000,
    defaultColor: "#9c7044",
    swatches: [
      { name: "بلوط طبیعی", hex: "#9c7044" },
      { name: "گردوی تیره", hex: "#593b22" },
      { name: "اش روشن", hex: "#cdb493" },
      { name: "مشکی مات", hex: "#2a2c30" },
    ],
  },
  {
    sku: "lamp_lumen",
    brand: "لومن لایت (Lumen Light)",
    name: { fa: "آباژور ایستاده برنجی لومن", en: "Lumen Brass Floor Lamp" },
    category: "lighting",
    dims: { w: 0.44, d: 0.44, h: 1.62 },
    priceToman: 11200000,
    defaultColor: "#d4af37",
    swatches: [
      { name: "برنجی مات", hex: "#d4af37" },
      { name: "مشکی معماری", hex: "#26292e" },
      { name: "نقره‌ای کروم", hex: "#b8bec6" },
    ],
  },
  {
    sku: "shelf_arch",
    brand: "مدولار فرم (Modular Form)",
    name: { fa: "کتابخانه و شلف مدرن", en: "Modular Architectural Bookshelf" },
    category: "storage",
    dims: { w: 1.25, d: 0.38, h: 1.75 },
    priceToman: 22000000,
    defaultColor: "#7c5836",
    swatches: [
      { name: "چوب فندق", hex: "#7c5836" },
      { name: "سفید مینیمال", hex: "#e6e8eb" },
      { name: "خاکستری گرافیت", hex: "#3d4147" },
    ],
  },
  {
    sku: "wall_partition",
    brand: "استودیو معماری پیش‌ساخت",
    name: { fa: "دیوار پارتیشن (بررسی نقشه قبل ساخت)", en: "Pre-Construction Partition Wall" },
    category: "architecture",
    dims: { w: 1.8, d: 0.18, h: 2.35 },
    priceToman: 14500000,
    defaultColor: "#e2ded5",
    swatches: [
      { name: "گچ سفید معماری", hex: "#e2ded5" },
      { name: "بتن اکسپوز", hex: "#8c9196" },
      { name: "آجر مدرن", hex: "#9e523b" },
      { name: "پارتیشن چوبی", hex: "#8b633c" },
    ],
  },
];

function buildContactShadow(w, d) {
  const shadowGeo = new THREE.PlaneGeometry(w * 1.04, d * 1.04);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05070a,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.008;
  return shadowMesh;
}

function buildProceduralFurniture(spec, colorHex) {
  const root = new THREE.Group();
  const primaryMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || spec.defaultColor),
    roughness: spec.sku === "lamp_lumen" ? 0.32 : 0.72,
    metalness: spec.sku === "lamp_lumen" ? 0.75 : 0.08,
  });
  const accentPillowMat = new THREE.MeshStandardMaterial({
    color: 0xb08968,
    roughness: 0.78,
    metalness: 0.04,
  });
  const woodLegMat = new THREE.MeshStandardMaterial({
    color: 0x3b2a1d,
    roughness: 0.65,
    metalness: 0.1,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc8a456,
    roughness: 0.35,
    metalness: 0.8,
  });

  const { w, d, h } = spec.dims;
  root.add(buildContactShadow(w, d));

  if (spec.sku === "sofa_orsa") {
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, d), primaryMat);
    base.position.set(0, 0.18, 0);
    root.add(base);
    const cw = (w - 0.32) / 3;
    for (let i = 0; i < 3; i++) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.02, 0.16, d - 0.14), primaryMat);
      seat.position.set(-w / 2 + 0.16 + cw * (i + 0.5), 0.36, 0.05);
      root.add(seat);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.24, 0.18), primaryMat);
    back.position.set(0, 0.24 + (h - 0.24) / 2, -d / 2 + 0.09);
    root.add(back);
    for (const sx of [-1, 1]) {
      const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.28, 0.10), accentPillowMat);
      pillow.position.set(sx * (w / 2 - 0.32), 0.54, -d / 2 + 0.24);
      pillow.rotation.z = sx * 0.12;
      root.add(pillow);
    }
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, d), primaryMat);
      arm.position.set(s * (w / 2 - 0.08), 0.30, 0);
      root.add(arm);
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.02, 0.08, 10), woodLegMat);
        leg.position.set(sx * (w / 2 - 0.12), 0.04, sz * (d / 2 - 0.10));
        root.add(leg);
      }
    }
  } else if (spec.sku === "armchair_nord") {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(w - 0.14, 0.16, d - 0.12), primaryMat);
    seat.position.set(0, 0.34, 0.03);
    root.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w - 0.14, 0.42, 0.14), primaryMat);
    back.position.set(0, 0.56, -d / 2 + 0.12);
    back.rotation.x = -0.14;
    root.add(back);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, d - 0.08), woodLegMat);
      arm.position.set(sx * (w / 2 - 0.04), 0.50, 0);
      root.add(arm);
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.018, 0.48, 10), woodLegMat);
        leg.position.set(sx * (w / 2 - 0.04), 0.24, sz * (d / 2 - 0.10));
        root.add(leg);
      }
    }
  } else if (spec.sku === "table_travertine") {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), primaryMat);
    top.position.set(0, h - 0.03, 0);
    root.add(top);
    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, h - 0.06, 20), primaryMat);
      pillar.position.set(sx * (w * 0.28), (h - 0.06) / 2, 0);
      root.add(pillar);
    }
  } else if (spec.sku === "dining_choob") {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), primaryMat);
    top.position.set(0, h - 0.025, 0);
    root.add(top);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.024, h - 0.05, 12), primaryMat);
        leg.position.set(sx * (w / 2 - 0.10), (h - 0.05) / 2, sz * (d / 2 - 0.10));
        root.add(leg);
      }
    }
  } else if (spec.sku === "lamp_lumen") {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.04, 24), primaryMat);
    base.position.set(0, 0.02, 0);
    root.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, h - 0.24, 14), primaryMat);
    pole.position.set(0, (h - 0.24) / 2 + 0.04, 0);
    root.add(pole);
    const shadeMat = new THREE.MeshStandardMaterial({
      color: 0xfff6e5,
      emissive: 0xffd28a,
      emissiveIntensity: 0.85,
      roughness: 0.4,
      side: THREE.DoubleSide,
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.28, 24, 1, true), shadeMat);
    shade.position.set(0, h - 0.14, 0);
    root.add(shade);
    // Warm architectural point light inside the lampshade
    const bulb = new THREE.PointLight(0xffcf87, 1.4, 4.8, 1.6);
    bulb.position.set(0, h - 0.18, 0);
    root.add(bulb);
    root.userData.lampLight = bulb;
  } else if (spec.sku === "shelf_arch") {
    const levels = 5;
    for (let i = 0; i < levels; i++) {
      const sy = 0.08 + (i / (levels - 1)) * (h - 0.12);
      const board = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), primaryMat);
      board.position.set(0, sy, 0);
      root.add(board);
    }
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.035, h, d), primaryMat);
      side.position.set(sx * (w / 2 - 0.018), h / 2, 0);
      root.add(side);
    }
  } else if (spec.sku === "wall_partition") {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), primaryMat);
    wall.position.set(0, h / 2, 0);
    root.add(wall);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.01, 0.08, d + 0.015), brassMat);
    trim.position.set(0, 0.04, 0);
    root.add(trim);
  }

  root.userData.primaryMat = primaryMat;
  return root;
}

function buildFootprintBadge(spec, selected) {
  const { w, d } = spec.dims;
  const g = new THREE.Group();
  const pts = [
    new THREE.Vector3(-w / 2, 0.015, -d / 2),
    new THREE.Vector3(w / 2, 0.015, -d / 2),
    new THREE.Vector3(w / 2, 0.015, d / 2),
    new THREE.Vector3(-w / 2, 0.015, d / 2),
    new THREE.Vector3(-w / 2, 0.015, -d / 2),
  ];
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineBasicMaterial({
    color: selected ? 0x34d399 : 0x94a3b8,
    transparent: true,
    opacity: selected ? 0.95 : 0.45,
  });
  g.add(new THREE.Line(lineGeo, lineMat));
  g.userData.lineMat = lineMat;
  return g;
}

export class ShowroomManager {
  constructor(scene, onStateChange) {
    this.scene = scene;
    this.onStateChange = onStateChange;
    this.group = new THREE.Group();
    this.group.name = "ShowroomFurnitureGroup";
    this.scene.add(this.group);

    // Studio lighting rig (supports Day 6500K / Sunset 4000K / Night 2700K moods)
    this.lights = new THREE.Group();
    this.hemiLight = new THREE.HemisphereLight(0xfff8ed, 0x26323f, 1.35);
    this.dirLight1 = new THREE.DirectionalLight(0xfff2dd, 1.45);
    this.dirLight1.position.set(2.5, 4.2, 2.0);
    this.dirLight2 = new THREE.DirectionalLight(0xcbe3ff, 0.75);
    this.dirLight2.position.set(-2.5, 3.0, -2.2);
    this.lights.add(this.hemiLight, this.dirLight1, this.dirLight2);
    this.scene.add(this.lights);
    this.lightingMood = "day";

    // 3D Architectural Laser Tape Measure visuals
    this.measureGroup = new THREE.Group();
    this.measureGroup.name = "ShowroomLaserTapeGroup";
    this.scene.add(this.measureGroup);
    this.measureMode = false;
    this.measurePts = [];
    this.measureDistM = null;

    this.roomId = null;
    this.world = null;
    this.radar = null;
    this.baseObstacles = [];
    this.items = [];
    this.selectedId = null;
  }

  setRoom(room, world, radar) {
    this.roomId = room.id;
    this.world = world;
    if (radar) this.radar = radar;
    this.baseObstacles = Array.isArray(world?.obstacles) ? [...world.obstacles] : [];
    this._clearMeshes();
    this.clearMeasure(false);
    this.items = [];
    this.selectedId = null;

    // Restore saved items for this room from localStorage (procedural catalog items)
    try {
      const raw = localStorage.getItem(`panodrome_showroom_${room.id}`);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved)) {
          for (const it of saved) {
            this._instantiateItem(it.sku, it.x, it.z, it.rot || 0, it.color, it.id);
          }
        }
      }
    } catch {}

    if (this.items.length > 0) {
      this.selectItem(this.items[this.items.length - 1].id);
    } else {
      this._syncObstacles();
      this._emitState();
    }
  }

  setLightingMood(mood, meshObj) {
    if (mood !== "day" && mood !== "sunset" && mood !== "night") return;
    this.lightingMood = mood;
    if (mood === "day") {
      this.hemiLight.color.setHex(0xfff8ed);
      this.hemiLight.groundColor.setHex(0x26323f);
      this.hemiLight.intensity = 1.35;
      this.dirLight1.color.setHex(0xfff2dd);
      this.dirLight1.intensity = 1.45;
      this.dirLight2.intensity = 0.75;
    } else if (mood === "sunset") {
      this.hemiLight.color.setHex(0xffcca3);
      this.hemiLight.groundColor.setHex(0x2d1f1b);
      this.hemiLight.intensity = 1.15;
      this.dirLight1.color.setHex(0xff9e5e);
      this.dirLight1.intensity = 1.65;
      this.dirLight2.intensity = 0.45;
    } else {
      this.hemiLight.color.setHex(0x6d88b8);
      this.hemiLight.groundColor.setHex(0x0f141c);
      this.hemiLight.intensity = 0.65;
      this.dirLight1.color.setHex(0xffcfa3);
      this.dirLight1.intensity = 0.65;
      this.dirLight2.intensity = 0.35;
    }
    // Boost floor lamps in sunset/night mood
    for (const it of this.items) {
      const lamp = it.mesh?.userData?.lampLight;
      if (lamp) {
        lamp.intensity = mood === "night" ? 2.8 : mood === "sunset" ? 2.1 : 1.2;
      }
    }
    meshObj?.setLightingMood?.(mood);
    this._emitState();
  }

  toggleMeasureMode(active) {
    this.measureMode = typeof active === "boolean" ? active : !this.measureMode;
    if (!this.measureMode && this.measurePts.length === 1) {
      this.clearMeasure(false);
    }
    this._emitState();
  }

  clearMeasure(emit = true) {
    this.measurePts = [];
    this.measureDistM = null;
    while (this.measureGroup.children.length > 0) {
      const ch = this.measureGroup.children.pop();
      this.measureGroup.remove(ch);
    }
    if (emit) this._emitState();
  }

  addMeasurePoint(pt) {
    const p = new THREE.Vector3(Number(pt.x.toFixed(2)), 0.025, Number(pt.z.toFixed(2)));
    if (this.measurePts.length >= 2) {
      this.clearMeasure(false);
    }
    this.measurePts.push(p);

    // Draw glowing emerald anchor dot
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
    dot.position.copy(p);
    this.measureGroup.add(dot);

    // Ring around anchor dot
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.11, 24),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, 0.022, p.z);
    this.measureGroup.add(ring);

    if (this.measurePts.length === 2) {
      const [a, b] = this.measurePts;
      this.measureDistM = Number(Math.hypot(b.x - a.x, b.z - a.z).toFixed(2));
      const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0x34d399, linewidth: 2 });
      this.measureGroup.add(new THREE.Line(lineGeo, lineMat));
    }

    this._emitState();
    return this.measureDistM;
  }

  addItem(sku, camera, controls) {
    const spec = SHOWROOM_CATALOG.find((s) => s.sku === sku);
    if (!spec) return null;

    const { tx, tz, facePlayerRot } = this._computeSpawnTransform(spec.sku, camera, controls);
    const id = `sr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const item = this._instantiateItem(
      sku,
      tx,
      tz,
      facePlayerRot,
      spec.defaultColor,
      id
    );
    this.selectItem(id);
    this._persist();
    this._syncObstacles();
    this._emitState();
    return item;
  }

  async addCustomGlbItem(nameFa, brand, priceToman, dataUrl, camera, controls) {
    if (!dataUrl) return null;
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(dataUrl);
    const model = gltf.scene || gltf.scenes[0];
    if (!model) return null;

    // Compute raw bounding box and normalize if needed so millimeter/centimeter CAD exports fit room scale
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    let scale = 1.0;
    if (maxDim > 3.2) scale = 1.6 / maxDim;
    else if (maxDim < 0.25) scale = 1.0 / maxDim;
    model.scale.multiplyScalar(scale);

    // Recompute scaled bounds and place bottom at y = 0, centered in X/Z
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = new THREE.Vector3();
    const scaledSize = new THREE.Vector3();
    scaledBox.getCenter(center);
    scaledBox.getSize(scaledSize);

    model.position.x -= center.x;
    model.position.z -= center.z;
    model.position.y -= scaledBox.min.y;

    const w = Number(Math.max(0.35, scaledSize.x).toFixed(2));
    const d = Number(Math.max(0.35, scaledSize.z).toFixed(2));
    const h = Number(Math.max(0.35, scaledSize.y).toFixed(2));

    const customSpec = {
      sku: `custom_glb_${Date.now().toString(36)}`,
      brand: brand || "مدل اختصاصی GLB",
      name: { fa: nameFa || "مبلمان سه‌بعدی اختصاصی", en: nameFa || "Custom 3D Furniture" },
      category: "custom",
      dims: { w, d, h },
      priceToman: Number(priceToman) || 28000000,
      defaultColor: "#d8cbb8",
      swatches: [
        { name: "رنگ اصلی مدل", hex: "#d8cbb8" },
        { name: "کرم روشن", hex: "#dfd9ce" },
        { name: "سبز زیتونی", hex: "#5a6b58" },
        { name: "خاکستری تیره", hex: "#3d4147" },
      ],
      isCustomGlb: true,
    };

    const { tx, tz, facePlayerRot } = this._computeSpawnTransform("custom", camera, controls);
    const id = `sr_glb_${Date.now().toString(36)}`;

    const root = new THREE.Group();
    root.add(buildContactShadow(w, d));
    root.add(model);

    const itemGroup = new THREE.Group();
    itemGroup.position.set(tx, 0, tz);
    itemGroup.rotation.y = facePlayerRot;
    const footprint = buildFootprintBadge(customSpec, true);
    itemGroup.add(root, footprint);
    this.group.add(itemGroup);

    const record = {
      id,
      sku: customSpec.sku,
      x: tx,
      z: tz,
      rot: facePlayerRot,
      color: customSpec.defaultColor,
      spec: customSpec,
      group: itemGroup,
      mesh: root,
      footprint,
    };
    this.items.push(record);
    this.selectItem(id);
    this._syncObstacles();
    this._emitState();
    return record;
  }

  _computeSpawnTransform(sku, camera, controls) {
    const p = controls ? controls.effectivePos() : new THREE.Vector3(camera.position.x, 0, camera.position.z);
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);

    const count = this.items.length;
    const dist = sku === "table_travertine" ? 2.05 : 2.55;
    const lateral = count === 0 ? 0 : ((count % 2 === 1 ? 1 : -1) * Math.min(0.65, count * 0.28));

    let tx = p.x + fwd.x * dist + right.x * lateral;
    let tz = p.z + fwd.z * dist + right.z * lateral;

    if (this.world?.bounds) {
      const b = this.world.bounds;
      tx = THREE.MathUtils.clamp(tx, b.minX + 0.25, b.maxX - 0.25);
      tz = THREE.MathUtils.clamp(tz, b.minZ + 0.25, b.maxZ - 0.25);
    }

    const facePlayerRot = Math.atan2(-fwd.x, -fwd.z);
    if (controls && controls.pitch > -0.22) {
      controls.pitch = -0.24;
    }

    return {
      tx: Number(tx.toFixed(2)),
      tz: Number(tz.toFixed(2)),
      facePlayerRot: Number(facePlayerRot.toFixed(2)),
    };
  }

  selectItem(id) {
    this.selectedId = id;
    for (const it of this.items) {
      const sel = it.id === id;
      if (it.footprint?.userData?.lineMat) {
        it.footprint.userData.lineMat.color.setHex(sel ? 0x34d399 : 0x94a3b8);
        it.footprint.userData.lineMat.opacity = sel ? 0.95 : 0.45;
      }
    }
    this._emitState();
  }

  /** Direct 3D Floor Dragging: move an item to world floor coordinates (x, z). */
  moveItemTo(id, x, z) {
    const it = this.items.find((item) => item.id === id);
    if (!it) return;
    let nx = x;
    let nz = z;
    if (this.world?.bounds) {
      const b = this.world.bounds;
      nx = THREE.MathUtils.clamp(nx, b.minX + 0.2, b.maxX - 0.2);
      nz = THREE.MathUtils.clamp(nz, b.minZ + 0.2, b.maxZ - 0.2);
    }
    it.x = Number(nx.toFixed(2));
    it.z = Number(nz.toFixed(2));
    it.group.position.set(it.x, 0, it.z);
    this._persist();
    this._syncObstacles();
    this._emitState();
  }

  moveSelected(forwardStep, rightStep, camera) {
    const it = this.items.find((x) => x.id === this.selectedId);
    if (!it) return;

    const fwd = new THREE.Vector3(0, 0, -1);
    if (camera) {
      camera.getWorldDirection(fwd);
      fwd.y = 0;
      if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
      fwd.normalize();
    }
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);

    this.moveItemTo(
      it.id,
      it.x + fwd.x * forwardStep + right.x * rightStep,
      it.z + fwd.z * forwardStep + right.z * rightStep
    );
  }

  snapSelectedToView(camera, controls) {
    const it = this.items.find((x) => x.id === this.selectedId);
    if (!it || !camera) return;
    const p = controls ? controls.effectivePos() : new THREE.Vector3(camera.position.x, 0, camera.position.z);
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();

    const dist = 2.15;
    it.rot = Number(Math.atan2(-fwd.x, -fwd.z).toFixed(2));
    it.group.rotation.y = it.rot;
    if (controls && controls.pitch > -0.16) controls.pitch = -0.18;
    this.moveItemTo(it.id, p.x + fwd.x * dist, p.z + fwd.z * dist);
  }

  rotateSelected(deltaRad) {
    const it = this.items.find((x) => x.id === this.selectedId);
    if (!it) return;
    it.rot = Number((it.rot + deltaRad).toFixed(3));
    it.group.rotation.y = it.rot;
    this._persist();
    this._syncObstacles();
    this._emitState();
  }

  recolorSelected(colorHex) {
    const it = this.items.find((x) => x.id === this.selectedId);
    if (!it || !colorHex) return;
    it.color = colorHex;
    if (it.mesh?.userData?.primaryMat) {
      it.mesh.userData.primaryMat.color.set(colorHex);
    } else {
      it.mesh?.traverse?.((ch) => {
        if (ch.isMesh && ch.material && ch.material.color && ch.geometry?.type !== "PlaneGeometry") {
          ch.material.color.set(colorHex);
        }
      });
    }
    this._persist();
    this._emitState();
  }

  deleteSelected() {
    if (!this.selectedId) return;
    const idx = this.items.findIndex((x) => x.id === this.selectedId);
    if (idx < 0) return;
    const [removed] = this.items.splice(idx, 1);
    this.group.remove(removed.group);
    this.selectedId = this.items[this.items.length - 1]?.id || null;
    this.selectItem(this.selectedId);
    this._persist();
    this._syncObstacles();
    this._emitState();
  }

  clearRoom() {
    this._clearMeshes();
    this.items = [];
    this.selectedId = null;
    this._persist();
    this._syncObstacles();
    this._emitState();
  }

  raycast(raycaster) {
    if (!this.items.length) return null;
    const hitTargets = [];
    for (const it of this.items) {
      it.mesh.traverse((ch) => {
        if (ch.isMesh) {
          ch.userData.showroomItemId = it.id;
          hitTargets.push(ch);
        }
      });
    }
    const hits = raycaster.intersectObjects(hitTargets, false);
    if (!hits.length) return null;
    const id = hits[0].object.userData.showroomItemId;
    return this.items.find((x) => x.id === id) || null;
  }

  /** Compute shortest free clearance (in metres) from an item to nearest wall or obstacle. */
  _computeClearanceM(it) {
    if (!it || !this.world) return 1.2;
    const itemR = Math.min(it.spec.dims.w, it.spec.dims.d) * 0.5;
    let minClear = 9.9;

    if (this.world.bounds) {
      const b = this.world.bounds;
      const dWall = Math.min(
        Math.abs(it.x - b.minX),
        Math.abs(b.maxX - it.x),
        Math.abs(it.z - b.minZ),
        Math.abs(b.maxZ - it.z)
      ) - itemR;
      minClear = Math.min(minClear, Math.max(0.05, dWall));
    }

    for (const other of this.items) {
      if (other.id === it.id) continue;
      const otherR = Math.min(other.spec.dims.w, other.spec.dims.d) * 0.5;
      const d = Math.hypot(it.x - other.x, it.z - other.z) - itemR - otherR;
      minClear = Math.min(minClear, Math.max(0.05, d));
    }

    for (const ob of this.baseObstacles) {
      const obR = Math.min(ob.hw || 0.35, ob.hd || 0.35);
      const d = Math.hypot(it.x - ob.x, it.z - ob.z) - itemR - obR;
      minClear = Math.min(minClear, Math.max(0.05, d));
    }

    return Number(Math.min(5.0, minClear).toFixed(2));
  }

  _instantiateItem(sku, x, z, rot, color, id) {
    const spec = SHOWROOM_CATALOG.find((s) => s.sku === sku);
    if (!spec) return null;

    const itemGroup = new THREE.Group();
    itemGroup.position.set(x, 0, z);
    itemGroup.rotation.y = rot || 0;

    const mesh = buildProceduralFurniture(spec, color || spec.defaultColor);
    const footprint = buildFootprintBadge(spec, false);
    itemGroup.add(mesh, footprint);
    this.group.add(itemGroup);

    const record = {
      id: id || `sr_${Date.now()}`,
      sku,
      x,
      z,
      rot: rot || 0,
      color: color || spec.defaultColor,
      spec,
      group: itemGroup,
      mesh,
      footprint,
    };
    this.items.push(record);
    return record;
  }

  _syncObstacles() {
    if (!this.world) return;
    const dynamicObs = this.items.map((it) => ({
      type: "box",
      x: it.x,
      z: it.z,
      hw: Number((it.spec.dims.w / 2).toFixed(2)),
      hd: Number((it.spec.dims.d / 2).toFixed(2)),
      h: it.spec.dims.h,
      rot: -it.rot,
      label: it.spec.name,
      isShowroom: true,
      showroomId: it.id,
    }));
    this.world.obstacles = [...this.baseObstacles, ...dynamicObs];
    this.radar?.forceDraw?.();
  }

  _persist() {
    if (!this.roomId) return;
    try {
      const serial = this.items
        .filter((it) => !it.spec.isCustomGlb)
        .map((it) => ({
          id: it.id,
          sku: it.sku,
          x: it.x,
          z: it.z,
          rot: it.rot,
          color: it.color,
        }));
      localStorage.setItem(`panodrome_showroom_${this.roomId}`, JSON.stringify(serial));
    } catch {}
  }

  _clearMeshes() {
    while (this.group.children.length > 0) {
      const ch = this.group.children.pop();
      this.group.remove(ch);
    }
  }

  getStatePayload() {
    const totalPriceToman = this.items.reduce((sum, it) => sum + (it.spec.priceToman || 0), 0);
    return {
      catalog: SHOWROOM_CATALOG,
      selectedId: this.selectedId,
      lightingMood: this.lightingMood,
      measureMode: this.measureMode,
      measureDistM: this.measureDistM,
      measurePtsCount: this.measurePts.length,
      totalPriceToman,
      items: this.items.map((it) => ({
        id: it.id,
        sku: it.sku,
        name: it.spec.name,
        brand: it.spec.brand,
        dims: it.spec.dims,
        priceToman: it.spec.priceToman || 0,
        swatches: it.spec.swatches,
        x: it.x,
        z: it.z,
        rot: it.rot,
        color: it.color,
        clearanceM: this._computeClearanceM(it),
      })),
    };
  }

  _emitState() {
    const payload = this.getStatePayload();
    if (this.onStateChange) this.onStateChange(payload);
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "panodrome:showroomState", ...payload }, "*");
      }
    } catch {}
  }
}
