/**
 * PANODROME — Stage 2.0 · main (ZERO-WARP ARCHITECTURE)
 * ============================================================================
 * Owner law 2026-11-03:
 *   · LAW 1 — the 10 360° pano rooms render on a pure SphereGeometry(500,
 *     128, 96) (room.js) — ZERO vertex displacement, forever.  The camera
 *     lives in a 0.08 m micro-parallax sphere around the capture point
 *     (controls.js "micro" mode); walking is a Matterport-style optical
 *     step-glide (FOV 72° ↔ 52°) over a VIRTUAL position that travels the
 *     real collision world.
 *   · LAW 2 — depth cues come from REAL 3D overlays inside the sphere: floor
 *     grid, footstep target ring, 3D glass furniture proxies (hotspots).
 *   · LAW 3 — Room #1 is a TRUE-3D .glb villa (modern_3d_villa) with full
 *     multi-metre 6DoF walking and exact Box3 furniture collision
 *     (controls.js "free" mode, fov LOCKED at 72°).
 *   · LAW 4 — honest verification: numeric straightness gates + screenshots
 *     (scripts/zerowarp_e2e.sh); no rubber judges.
 */
import * as THREE from "three";
import { i18n } from "./i18n.js?v=20261119_1";
import { attachSplat, buildRoomVolume, prefetchRoom } from "./room.js?v=20261119_1";
import { WalkingControls, FOV_BASE } from "./controls.js?v=20261214_3";
import { WalkWorld, WalkFX } from "./collider.js?v=20261119_1";
import { Waypoint, computeRoutes, projectToScreen, WALK_IN_DIST } from "./portals.js?v=20261119_1";
import { AudioEngine } from "./audio.js?v=20261119_1";
import { HUD } from "./hud.js?v=20261119_1";
import { Radar } from "./radar.js?v=20261119_1";
import { ShowroomManager } from "./showroom.js?v=20261119_1";
import { loadPspCollection } from "./psp.js?v=20261214_1";

const state = {
  db: null,
  pspStatus: null,
  unifiedSpaces: [],
  activeUnified: null,
  continuousWalk: false,
  roomIdx: -1,
  room: null,
  meshObj: null,
  waypoint: null,
  world: null,
  fx: null,
  started: false,
  transitioning: false,
  mode: "architect",
  renderMode: "holefill",
  radarVisible: true,
  walkInArmedAt: 0,
  unifiedRadarInitialized: false,
  dollhouseMode: false,
  wireOverlay: false,
};

const dollhouseOrbit = {
  yaw: 0.72,
  pitch: -0.68,
  dist: 9.8,
  dragging: false,
  lastX: 0,
  lastY: 0,
};

let renderer, scene, camera, spark, controls, hud, audio, radar, showroom;
let dbReadyPromise = null;
let isSoftwareGl = false;
let frozen = false;
let softwareTimer = 0;
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let hoveredWaypoint = false;
let hoveredProxy = null;
let draggingShowroomItem = null;
const dragFloorHit = new THREE.Vector3();
const isTouch = matchMedia("(pointer: coarse)").matches;

function detectSoftwareGl() {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

main().catch((err) => {
  console.error("[panodrome] fatal startup error:", err);
  const lt = document.getElementById("load-text");
  const ld = document.getElementById("loading");
  if (lt) lt.textContent = "خطا در راه‌اندازی موتور سه‌بعدی: " + (err?.message || String(err));
  if (ld) ld.classList.remove("hud-hidden");
});

async function main() {
  const qParams = new URLSearchParams(window.location.search);
  const isEmbed = qParams.get("embed") === "1";
  const isAutostart = qParams.get("autostart") === "1" || isEmbed;
  if (isEmbed) {
    document.body.classList.add("embed-mode");
  }
  const qRender = qParams.get("render");
  if (qRender === "holefill" || qRender === "splat" || qRender === "pano") {
    state.renderMode = qRender;
  }

  isSoftwareGl = detectSoftwareGl();
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: "high-performance",
      preserveDrawingBuffer: isSoftwareGl,
    });
  } catch (e) {
    document.getElementById("webgl-error").classList.remove("hud-hidden");
    return;
  }
  const sceneEl = document.getElementById("scene");
  const initW = Math.max(1, innerWidth || sceneEl?.clientWidth || 800);
  const initH = Math.max(1, innerHeight || sceneEl?.clientHeight || 600);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(initW, initH);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;   // true-3D lights only —
  renderer.toneMappingExposure = 1.05;                   // the pano is toneMapped:false
  sceneEl.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1016);
  camera = new THREE.PerspectiveCamera(FOV_BASE, initW / initH, 0.05, 1200);
  camera.rotation.order = "YXZ";
  if (typeof ResizeObserver !== "undefined" && sceneEl) {
    new ResizeObserver(() => onResize()).observe(sceneEl);
  }
  if (state.renderMode === "splat") {
    import("@sparkjsdev/spark")
      .then(({ SparkRenderer }) => {
        spark = new SparkRenderer({ renderer });
        spark.visible = state.renderMode === "splat";
        scene.add(spark);
      })
      .catch((err) => console.warn("[spark] renderer optional fallback:", err));
  }

  hud = new HUD();
  audio = new AudioEngine();
  radar = new Radar(camera);
  showroom = new ShowroomManager(scene);

  const qLang = qParams.get("lang");
  const saved = safeStorageGet("panodrome_lang");
  const initialLang = qLang === "fa" || qLang === "en" ? qLang : (isEmbed ? "fa" : (saved === "en" ? "en" : "fa"));
  i18n.setLang(initialLang);

  controls = new WalkingControls(camera, renderer.domElement);
  controls.onClick = (x, y) => handleClick(x, y);
  controls.onDouble = (x, y) => handleDouble(x, y);
  controls.onStep = (material) => audio.step(material);
  controls.onBump = (bump) => handleBump(bump);

  hud.bindJoystick((v) => { controls.joy.x = v.x; controls.joy.y = v.y; });
  hud.setMuted(audio.muted);
  audio.onMuteChange = (m) => hud.setMuted(m);
  hud.onSoundToggle(() => audio.setMuted(!audio.muted));

  // Bind Enter button IMMEDIATELY before network fetch so clicking "ورود به پانودروم" never misses
  hud.initIntro(null, () => onEnter());

  if (isAutostart) {
    hud.hideIntro();
    hud.showLoading(true);
    hud.setLoadProgress(0.08);
  }

  const fetchJsonWithTimeout = async (url, ms = 5000) => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!r.ok) throw new Error(url + " " + r.status);
      return await r.json();
    } finally {
      if (t) clearTimeout(t);
    }
  };

  dbReadyPromise = (async () => {
    const [dbJson, uJson] = await Promise.all([
      fetchJsonWithTimeout("data/rooms_db.json?v=20261119_1", 6000),
      fetchJsonWithTimeout("data/unified_spaces.json?v=20261119_1", 4500).catch(() => null),
    ]);
    // PSP is an additive sidecar: attach contract metadata, but never replace
    // the proven runtime room fields or block startup if the sidecar is unavailable.
    const pspResult = await loadPspCollection(dbJson, fetchJsonWithTimeout).catch((err) => {
      console.warn("[psp] sidecar unavailable; continuing with legacy runtime data:", err);
      return {
        db: dbJson,
        status: { loaded: false, attached: 0, reason: err?.message || String(err) },
      };
    });
    state.db = pspResult.db;
    state.pspStatus = pspResult.status;
    if (state.pspStatus.loaded) {
      console.info("[psp] sidecar attached:", state.pspStatus);
    }
    if (uJson && Array.isArray(uJson.unifiedSpaces)) {
      state.unifiedSpaces = uJson.unifiedSpaces;
    }
    const qRoom = qParams.get("room");
    const moradiDefaultIdx = state.db.rooms.findIndex((r) => r.id === "moradi_main1");
    const fallbackIdx = moradiDefaultIdx >= 0 ? moradiDefaultIdx : 0;
    const foundIdx = qRoom ? state.db.rooms.findIndex((r) => r.id === qRoom) : -1;
    state.initialRoomIdx = foundIdx >= 0 ? foundIdx : fallbackIdx;
    if (state.db.rooms[state.initialRoomIdx]?.preview) {
      hud.initIntro(state.db.rooms[state.initialRoomIdx].preview, () => onEnter());
    }
    return state.db;
  })();

  try {
    await dbReadyPromise;
  } catch (e) {
    hud.hideIntro();
    hud.el.loadText.textContent = "خطا در دریافت اطلاعات صحنه‌ها (rooms_db.json). لطفاً صفحه را رفرش کنید.";
    hud.showLoading(true);
    return;
  }

  hud.onLangToggle(() => {
    const next = i18n.lang === "en" ? "fa" : "en";
    safeStorageSet("panodrome_lang", next);
    i18n.setLang(next);
    if (state.room) hud.setRoom(state.room, state.roomIdx, state.db.rooms.length);
  });
  hud.onViewButton(() => {
    if (controls.moved) {
      controls.resetView();          // "بازگشت به مرکز فضا"
    } else {
      toggleFullscreen();
    }
  });
  hud.onNavigate((dir) => {
    const n = state.db.rooms.length;
    navigateTo((state.roomIdx + dir + n) % n);
  });
  hud.onModeChange((mode) => {
    if (mode === state.mode) return;
    state.mode = mode;
    hud.setMode(mode);
    retargetWaypoint();
  });
  hud.onWaypointChip(() => state.waypoint && warpThrough(state.waypoint));
  hud.onRadarToggle(() => {
    state.radarVisible = radar.toggleVisible();
    hud.el.btnRadar.classList.toggle("on", state.radarVisible);
  });
  hud.el.btnRadar.classList.toggle("on", true);

  renderer.domElement.addEventListener("pointerdown", onPointerDownCapture, { capture: true });
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("wheel", onWheelDollhouse, { passive: false });
  addEventListener("pointerup", onPointerUpGlobal);
  addEventListener("pointercancel", onPointerUpGlobal);
  addEventListener("resize", onResize);

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "panodrome:setRenderMode" && (msg.renderMode === "holefill" || msg.renderMode === "splat" || msg.renderMode === "pano")) {
      state.renderMode = msg.renderMode;
      if (msg.renderMode === "splat" && !spark) {
        import("@sparkjsdev/spark")
          .then(({ SparkRenderer }) => {
            if (!spark) {
              spark = new SparkRenderer({ renderer });
              scene.add(spark);
            }
            spark.visible = state.renderMode === "splat";
          })
          .catch(() => {});
      } else if (spark) {
        spark.visible = msg.renderMode === "splat";
      }
      state.meshObj?.setRenderMode?.(msg.renderMode);
    } else if (msg.type === "panodrome:setRoom" && typeof msg.roomId === "string") {
      window.__panodrome?.gotoRoom?.(msg.roomId);
    } else if (msg.type === "panodrome:setPortalTarget" && typeof msg.targetId === "string") {
      const ti = state.db.rooms.findIndex((r) => r.id === msg.targetId);
      if (ti >= 0 && state.waypoint && state.room) {
        state.room.portals[0].target_id = msg.targetId;
        state.waypoint.retarget(state.db.rooms[ti]);
        prefetchRoom(state.db.rooms[ti]);
      }
    } else if (msg.type === "panodrome:resetView") {
      controls?.resetView?.();
    } else if (msg.type === "panodrome:key" && typeof msg.code === "string") {
      if (msg.down) {
        controls?.keys.add(msg.code);
        if (controls && (msg.code === "KeyW" || msg.code === "KeyS" || msg.code === "KeyA" || msg.code === "KeyD" || msg.code.startsWith("Arrow"))) {
          controls.walkTarget = null;
        }
      } else {
        controls?.keys.delete(msg.code);
      }
    } else if (msg.type === "panodrome:clearKeys") {
      controls?.keys.clear();
    } else if (msg.type === "panodrome:showroomAdd" && typeof msg.sku === "string") {
      const added = showroom?.addItem(msg.sku, camera, controls);
      if (added) {
        hud.showBump(`افزوده شد: ${added.spec.name.fa}`);
      }
    } else if (msg.type === "panodrome:showroomSelect") {
      showroom?.selectItem(msg.itemId || null);
    } else if (msg.type === "panodrome:showroomMove") {
      showroom?.moveSelected(Number(msg.forward) || 0, Number(msg.right) || 0, camera);
    } else if (msg.type === "panodrome:showroomSnapToView") {
      showroom?.snapSelectedToView(camera, controls);
    } else if (msg.type === "panodrome:showroomRotate") {
      showroom?.rotateSelected(Number(msg.deltaRad) || 0);
    } else if (msg.type === "panodrome:showroomColor" && typeof msg.color === "string") {
      showroom?.recolorSelected(msg.color);
    } else if (msg.type === "panodrome:showroomDelete") {
      showroom?.deleteSelected();
    } else if (msg.type === "panodrome:showroomClear") {
      showroom?.clearRoom();
    } else if (msg.type === "panodrome:showroomGetState") {
      showroom?._emitState();
    } else if (msg.type === "panodrome:showroomSetLighting" && typeof msg.mood === "string") {
      showroom?.setLightingMood(msg.mood, state.meshObj);
    } else if (msg.type === "panodrome:showroomToggleMeasure") {
      showroom?.toggleMeasureMode(msg.active);
      if (showroom?.measureMode) {
        hud.showBump("متر لیزری فعال شد: روی دو نقطه از کف اتاق کلیک کنید", 2400);
      }
    } else if (msg.type === "panodrome:showroomClearMeasure") {
      showroom?.clearMeasure();
    } else if (msg.type === "panodrome:setPlanMode") {
      const next = typeof msg.active === "boolean" ? msg.active : !radar?.planMode;
      radar?.setPlanMode(next);
      state.fx?.setPlanVisible?.(next);
    } else if (msg.type === "panodrome:setUnifiedMap") {
      const next = typeof msg.active === "boolean" ? msg.active : !radar?.unifiedMode;
      radar?.setUnifiedMode(next, true);
    } else if (msg.type === "panodrome:setContinuousWalk") {
      state.continuousWalk = Boolean(msg.active);
    } else if (msg.type === "panodrome:gotoStation" && typeof msg.roomId === "string") {
      window.__panodrome?.gotoRoom?.(msg.roomId);
    } else if (msg.type === "panodrome:setDollhouse") {
      setDollhouseMode(typeof msg.active === "boolean" ? msg.active : !state.dollhouseMode);
    } else if (msg.type === "panodrome:setWireOverlay") {
      setWireOverlay(typeof msg.active === "boolean" ? msg.active : !state.wireOverlay);
    } else if (msg.type === "panodrome:exportGlb") {
      Promise.resolve(state.meshObj?.exportGlb?.(state.room?.id || "panodrome_3d_space"))
        .then((info) => {
          if (info && typeof info.triangles === "number") {
            hud.showBump(
              `فایل سه‌بعدی ${info.fileName} ساخته شد (${info.triangles.toLocaleString("fa-IR")} مثلث · ${info.volumes} حجم)`,
              3200
            );
            try {
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "panodrome:glbExported", ...info }, "*");
              }
            } catch {}
          } else {
            hud.showBump("فایل سه‌بعدی این صحنه از قبل به صورت GLB بارگذاری شده است");
          }
        })
        .catch((err) => {
          console.warn("[glb-export] error:", err);
          hud.showBump("خطا در ساخت فایل سه‌بعدی GLB");
        });
    } else if (msg.type === "panodrome:showroomAddCustomGlb" && typeof msg.dataUrl === "string") {
      showroom
        ?.addCustomGlbItem(msg.name, msg.brand, msg.priceToman, msg.dataUrl, camera, controls)
        .then((added) => {
          if (added) hud.showBump(`مدل سه‌بعدی افزوده شد: ${added.spec.name.fa}`);
        })
        .catch((err) => {
          console.warn("[showroom] custom GLB load error:", err);
          hud.showBump("خطا در بارگذاری فایل GLB");
        });
    }
  });

  if (isAutostart) {
    onEnter(state.initialRoomIdx);
  }

  function afterDraw(cb) {
    const gl = renderer.getContext();
    if (!gl || !gl.fenceSync) {
      softwareTimer = setTimeout(cb, 16);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    let polls = 0;
    const poll = () => {
      if (frozen) {
        try { gl.deleteSync(sync); } catch {}
        return;
      }
      polls++;
      const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (st === gl.UNSIGNALED && polls < 6) {
        softwareTimer = setTimeout(poll, 4);
      } else {
        try { gl.deleteSync(sync); } catch {}
        softwareTimer = setTimeout(cb, 16);
      }
    };
    softwareTimer = setTimeout(poll, 4);
  }

  function softwareLoop() {
    if (frozen) return;
    tick();
    afterDraw(softwareLoop);
  }

  if (isSoftwareGl) {
    softwareLoop();
  } else {
    renderer.setAnimationLoop(tick);
  }

  // test/debug hook (safe no-op in production)
  window.__panodrome = {
    state,
    camera,
    freeze(on = true) {
      frozen = !!on;
      clearTimeout(softwareTimer);
      if (frozen) {
        renderer.setAnimationLoop(null);
        tick();
      } else {
        clock.getDelta();
        if (isSoftwareGl) softwareLoop();
        else renderer.setAnimationLoop(tick);
      }
    },
    snap(fmt = "png") {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL("image/" + fmt, 0.92);
    },
    get controls() { return controls; },
    get hud() { return hud; },
    get world() { return state.world; },
    get audio() { return audio; },
    get showroom() { return showroom; },
    rooms: () => state.db.rooms,
    fov: () => Math.round(camera.fov * 100) / 100,
    fovMust: () => controls.fovMust,
    fovStats: () => ({
      cur: Math.round(camera.fov * 100) / 100,
      base: controls.fovMust,
      minSeen: Math.round(controls.minFovSeen * 100) / 100,
      maxSeen: Math.round(controls.maxFovSeen * 100) / 100,
    }),
    mode: () => controls.mode,
    pos: () => [camera.position.x, camera.position.y, camera.position.z].map((v) => Math.round(v * 1000) / 1000),
    virtualPos: () => [controls.pos.x, controls.pos.z].map((v) => Math.round(v * 1000) / 1000),
    offsetFromOrigin: () => Math.round(controls.cameraOffset() * 10000) / 10000,
    maxOffsetSeen: () => Math.round(controls.maxOffsetSeen * 10000) / 10000,
    movedFromStart: () => Math.hypot(controls.pos.x - controls.start.x, controls.pos.z - controls.start.z),
    travelled: () => Math.round(controls.travelled * 100) / 100,
    roomStats: () => {
      if (!state.meshObj) return null;
      const s = { ...state.meshObj.stats };
      s.kind = state.meshObj.kind;
      s.textureUrl = state.room ? (state.room.panorama || state.room.glb) : null;
      s.obstacles = state.room?.walk?.obstacles?.length ?? 0;
      s.halos = state.fx?.halos?.count ?? 0;
      s.proxies = state.fx?.proxies?.count ?? 0;
      return s;
    },
    halos: () => (state.fx && state.fx.halos ? state.fx.halos.count : 0),
    proxies: () => (state.fx && state.fx.proxies ? state.fx.proxies.count : 0),
    textureSize: () => (state.meshObj ? state.meshObj.stats.textureSize : null),
    waypointScreen: () => {
      if (!state.waypoint) return null;
      const p = projectToScreen(state.waypoint.group.position, camera);
      return {
        ...p,
        dist: Math.round(camera.position.distanceTo(state.waypoint.group.position) * 100) / 100,
        walkDist: Math.round(state.waypoint.playerDist(controls.effectivePos()) * 100) / 100,
        target: state.waypoint.targetRoom.id,
        x: Math.round(p.x), y: Math.round(p.y),
      };
    },
    walkTo: (x, z) => {
      const t = new THREE.Vector3(x, 0, z);
      const used = controls.walkTo(t) || t;
      state.fx?.showTarget(used);
    },
    setMode: (m) => { state.mode = m; hud.setMode(m); retargetWaypoint(); },
    setDollhouseMode: (on) => setDollhouseMode(on),
    setWireOverlay: (on) => setWireOverlay(on),
    exportGlb: (name) => state.meshObj?.exportGlb?.(name || state.room?.id),
    resetView: () => {
      if (state.dollhouseMode) setDollhouseMode(false);
      controls.resetView();
    },
    warpNext: () => state.waypoint && warpThrough(state.waypoint),
    // deterministic room jump for E2E (nav-next clicks are swallowed mid-warp)
    gotoRoom: async (id) => {
      const i = state.db.rooms.findIndex((r) => r.id === id);
      if (i < 0 || i === state.roomIdx) return state.room?.id ?? null;
      if (state.transitioning) { await new Promise((r) => setTimeout(r, 300)); }
      await navigateTo(i);
      for (let k = 0; k < 60 && state.transitioning; k++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      return state.room?.id ?? null;
    },
    radar,
    radarPixels: () => {
      const cv = document.getElementById("radar");
      if (!cv) return 0;
      const ctx = cv.getContext("2d");
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) { if (d[i] > 8) n++; }
      return n;
    },
    uiBounds: () => {
      const vw = innerWidth, vh = innerHeight;
      const ids = [
        "room-pill", "room-badge", "btn-sound", "btn-lang", "btn-view", "mode-bar",
        "btn-radar", "radar-wrap",
        "mode-architect", "mode-style", "mode-room_type", "mode-random",
        "nav-capsule", "bump-toast", "joystick", "wp-chip", "btn-enter",
      ];
      const out = [];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        const cs = getComputedStyle(el);
        const hidden = el.classList.contains("hud-hidden") || cs.display === "none" || parseFloat(cs.opacity || "1") < 0.02;
        if (hidden) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        out.push({
          id,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          inside: r.x >= 8 && r.y >= 8 && r.x + r.width <= vw - 8 && r.y + r.height <= vh - 8,
        });
      }
      return out;
    },
  };
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.();
}

async function onEnter(startIdx) {
  if (state.started) return;
  state.started = true;
  try { audio.unlock(); } catch {}      // user gesture → warm acoustic engine (ignore iframe autoplay guard)
  hud.setMuted(audio.muted);
  hud.hideIntro();
  hud.showLoading(true);
  hud.setLoadProgress(0.15);
  if (hud.el.loadText) hud.el.loadText.textContent = "در حال بارگذاری تصویر و هندسه سه‌بعدی فضا…";

  const watchdog = setTimeout(() => {
    hud.setLoadProgress(1);
    hud.showLoading(false);
    hud.showHud();
    if (controls) controls.enabled = !state.dollhouseMode;
  }, 8500);

  try {
    if (!state.db && dbReadyPromise) {
      await dbReadyPromise;
    }
    const targetIdx =
      typeof startIdx === "number" && startIdx >= 0
        ? startIdx
        : typeof state.initialRoomIdx === "number" && state.initialRoomIdx >= 0
        ? state.initialRoomIdx
        : 0;
    await loadRoom(targetIdx);
    clearTimeout(watchdog);
    hud.setLoadProgress(1);
    hud.showLoading(false);
    hud.showHud();
    // a soft step in — the player arrives in the space
    controls.enabled = !state.dollhouseMode;
  } catch (err) {
    console.error("[panodrome] failed to load room:", err);
    // Automatic fallback to moradi_main1 if the requested room asset had a transient error
    const fallbackIdx = state.db?.rooms?.findIndex((r) => r.id === "moradi_main1") ?? -1;
    if (fallbackIdx >= 0 && startIdx !== fallbackIdx) {
      try {
        await loadRoom(fallbackIdx);
        clearTimeout(watchdog);
        hud.setLoadProgress(1);
        hud.showLoading(false);
        hud.showHud();
        controls.enabled = !state.dollhouseMode;
        return;
      } catch (err2) {
        console.error("[panodrome] fallback load also failed:", err2);
      }
    }
    clearTimeout(watchdog);
    state.started = false;
    hud.el.loadText.textContent = "خطا در بارگذاری صحنه: " + (err?.message || String(err));
    hud.showLoading(true);
  }
}

/* ------------------------------------------------------------- room lifecycle */

function routeFor(idx) {
  const room = state.db.rooms[idx];
  const explicit = room?.portals?.[0]?.target_id;
  if (explicit) {
    const ti = state.db.rooms.findIndex((r) => r.id === explicit);
    if (ti >= 0) return { target: ti, reason: "doorway" };
  }
  return computeRoutes(state.db.rooms, idx, state.mode);
}

function retargetWaypoint() {
  if (!state.waypoint || state.roomIdx < 0) return;
  const { target } = routeFor(state.roomIdx);
  state.waypoint.retarget(state.db.rooms[target]);
  if (hoveredWaypoint) {
    const p = projectToScreen(state.waypoint.group.position, camera);
    hud.showWaypointChip(state.waypoint.targetRoom, p.x, p.y);
  }
  prefetchRoom(state.db.rooms[target]);
}

function isRealDoorwayTransition(curRoom, targetRoom, portal) {
  if (!curRoom || !targetRoom || !portal) return false;
  if (portal.is_doorway === false) return false;
  if (portal.is_doorway === true || portal.origin === "authored_doorway") return true;
  if (curRoom.unified_space_id && targetRoom.unified_space_id === curRoom.unified_space_id) {
    return Boolean(curRoom.room_type && targetRoom.room_type && curRoom.room_type !== targetRoom.room_type);
  }
  return portal.origin === "vlm_verified_doorway" || portal.origin === "authored_doorway";
}

function zoneForRoom(unified, roomId) {
  if (!unified || !Array.isArray(unified.zones)) return null;
  return unified.zones.find((z) => Array.isArray(z.stations) && z.stations.includes(roomId)) || null;
}

function buildZoneWalkRoom(room, unified) {
  const zone = zoneForRoom(unified, room?.id);
  const curSt = unified?.stations?.find((s) => s.roomId === room?.id);
  const houseWorldPoly =
    Array.isArray(unified?.outerPolygon) && unified.outerPolygon.length >= 3
      ? unified.outerPolygon
      : zone?.polygonWorld;
  if (!curSt || !Array.isArray(houseWorldPoly) || houseWorldPoly.length < 3) {
    return room;
  }
  const rad = ((curSt.yawDeg || 0) * Math.PI) / 180;
  const cosY = Math.cos(rad);
  const sinY = Math.sin(rad);
  const sx = curSt.worldPos[0];
  const sz = curSt.worldPos[1];
  const toLocal = ([wx, wz]) => {
    const dx = wx - sx;
    const dz = wz - sz;
    return [
      Number((dx * cosY - dz * sinY).toFixed(3)),
      Number((dx * sinY + dz * cosY).toFixed(3)),
    ];
  };
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  const localPoly = houseWorldPoly.map((pt) => {
    const [lx, lz] = toLocal(pt);
    if (lx < minX) minX = lx;
    if (lx > maxX) maxX = lx;
    if (lz < minZ) minZ = lz;
    if (lz > maxZ) maxZ = lz;
    return [lx, lz];
  });
  const zoneLocalPoly =
    Array.isArray(zone?.polygonWorld) && zone.polygonWorld.length >= 3
      ? zone.polygonWorld.map(toLocal)
      : localPoly;
  return {
    ...room,
    room_shape: {
      width: Number((maxX - minX).toFixed(2)),
      height: room.room_shape?.height || 2.9,
      depth: Number((maxZ - minZ).toFixed(2)),
    },
    walk: {
      ...(room.walk || { player_radius: 0.28, obstacles: [] }),
      bounds: {
        minX: Number(minX.toFixed(2)),
        maxX: Number(maxX.toFixed(2)),
        minZ: Number(minZ.toFixed(2)),
        maxZ: Number(maxZ.toFixed(2)),
      },
      polygon: localPoly,
      zonePolygon: zoneLocalPoly,
    },
  };
}

function rebuildActiveWaypoint(idx, room) {
  if (state.waypoint) {
    scene.remove(state.waypoint.group);
    state.waypoint.dispose();
    state.waypoint = null;
  }
  const { target } = routeFor(idx);
  const targetRoom = state.db.rooms[target];
  const wp = new Waypoint(room.portals[0], targetRoom);
  wp.group.visible = isRealDoorwayTransition(room, targetRoom, room.portals?.[0]);
  scene.add(wp.group);
  state.waypoint = wp;
  hoveredWaypoint = false;
  return target;
}

async function loadRoom(idx, preservedView = null) {
  const room = state.db.rooms[idx];
  hud.hideWaypointChip();

  // build FIRST — the swap below is atomic, so state.room / world / waypoint
  // can never disagree (no walking in the previous room's collision world)
  hud.setLoadProgress(0.28);
  if (hud.el.loadText) hud.el.loadText.textContent = `در حال ساخت فضای سه‌بعدی (${room.title?.fa || room.id})…`;
  const meshObj = await buildRoomVolume(room, renderer);
  hud.setLoadProgress(0.72);
  // Pre-position camera at capture origin before attaching splat & 3D Architectural Envelope
  camera.position.set(room.camera.x, room.camera.y, room.camera.z);
  camera.updateMatrixWorld();
  if (room.type !== "true_3d") {
    try { await attachSplat(meshObj, room, renderer, camera, state.renderMode); }
    catch (err) { console.warn("[splat] falling back to photo shell:", err); }
  }
  hud.setLoadProgress(0.88);

  if (state.meshObj) {
    scene.remove(state.meshObj.mesh);
    state.meshObj.dispose();
    state.meshObj = null;
  }
  if (state.waypoint) {
    scene.remove(state.waypoint.group);
    state.waypoint.dispose();
    state.waypoint = null;
  }
  if (state.fx) {
    state.fx.dispose(scene);
    state.fx = null;
  }

  state.meshObj = meshObj;
  scene.add(meshObj.mesh);
  state.roomIdx = idx;
  state.room = room;

  // Match current room to its Unified Whole-House Blueprint (if any)
  const unified = room.unified_space_id
    ? state.unifiedSpaces.find((u) => u.id === room.unified_space_id) || null
    : null;
  state.activeUnified = unified;

  // Preload immediate neighbor CubeMap and warm HTTP image cache for all stations in the house
  if (unified && meshObj.prepareNeighbor) {
    const zone = zoneForRoom(unified, room.id);
    const curSt = unified.stations?.find((s) => s.roomId === room.id);
    const priorityIds = Array.from(
      new Set([
        ...(zone ? zone.stations.filter((id) => id !== room.id) : []),
        ...(curSt?.neighbors || []),
      ])
    );
    if (priorityIds.length && curSt) {
      const firstId = priorityIds[0];
      const firstRoom = state.db.rooms.find((r) => r.id === firstId);
      const firstSt = unified.stations.find((s) => s.roomId === firstId);
      if (firstRoom?.panorama && firstSt) {
        const yawDiff = (((firstSt.yawDeg || 0) - (curSt.yawDeg || 0)) * Math.PI) / 180;
        meshObj.prepareNeighbor(firstRoom.panorama, yawDiff);
      }
      setTimeout(() => {
        for (const st of unified.stations) {
          if (st.roomId === room.id) continue;
          const nr = state.db.rooms.find((r) => r.id === st.roomId);
          if (nr) prefetchRoom(nr);
        }
      }, 2800);
    }
  }

  // Physics world & 3D floorplan cover the FULL 138.7 m² house (zero artificial box walls)
  const walkRoom = buildZoneWalkRoom(room, unified);
  state.world = new WalkWorld(walkRoom);
  state.fx = new WalkFX(scene, walkRoom);

  const shouldDefaultUnified = Boolean(unified && !state.unifiedRadarInitialized);
  if (unified) state.unifiedRadarInitialized = true;
  const keepUnifiedMode = unified ? (shouldDefaultUnified ? true : Boolean(radar.unifiedMode)) : false;

  radar.setRoom(room, state.world, unified, (targetRoomId) => {
    const ti = state.db.rooms.findIndex((r) => r.id === targetRoomId);
    if (ti >= 0) navigateTo(ti);
  });
  radar.setUnifiedMode(keepUnifiedMode, false);
  if (!keepUnifiedMode) radar.setPlanMode(false);
  state.fx.setPlanVisible(Boolean(radar.planMode && !keepUnifiedMode));
  showroom.setRoom(room, state.world, radar);
  showroom.setLightingMood(showroom.lightingMood, state.meshObj);
  camera.aspect = innerWidth / innerHeight;
  controls.setWorld(state.world);
  controls.setRoom(room, preservedView);

  // Only show doorway ring on actual doors (never mid-room viewpoint hops)
  const target = rebuildActiveWaypoint(idx, room);

  // natural 24mm rectilinear architectural FOV matched to live viewport aspect
  camera.fov = controls.fov;
  camera.updateProjectionMatrix();
  audio.setRoom(room.audio || { ambient: "room_tone", reverb: 0.25 });
  hud.setRoom(room, idx, state.db.rooms.length);
  state.walkInArmedAt = performance.now() + 2000;   // doorway walk-in arming delay prevents ping-pong
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: "panodrome:roomChanged",
          roomId: room.id,
          unifiedSpace: unified,
        },
        "*"
      );
    }
  } catch {}

  state.meshObj?.setWireOverlay?.(state.wireOverlay);
  state.meshObj?.setDollhouseMode?.(state.dollhouseMode);
  if (state.dollhouseMode) {
    controls.enabled = false;
    state.fx?.setPlanVisible?.(false);
    if (state.waypoint?.group) state.waypoint.group.visible = false;
    if (unified && state.meshObj?.ensureUnifiedMaquette) {
      state.meshObj.ensureUnifiedMaquette(unified, state.db.rooms).then(() => {
        state.meshObj?.setDollhouseMode?.(state.dollhouseMode);
        applyDollhouseCameraPose();
      });
    }
    applyDollhouseCameraPose();
  }

  hud.setLoadProgress(1);
  // Lazily warm single-room 3D volumes in background after first-person frame renders
  setTimeout(() => {
    try {
      if (state.meshObj === meshObj) meshObj.ensureRoomVolumes?.();
    } catch {}
  }, 180);
  setTimeout(() => prefetchRoom(state.db.rooms[target]), 1500);
}

function applyDollhouseCameraPose() {
  if (!camera || !state.room) return;
  const um = state.meshObj?.unifiedMaquette;
  const cx = um ? um.centerX : (state.room.camera?.x || 0);
  const cz = um ? um.centerZ : (state.room.camera?.z || 0);
  const cy = (state.room.room_shape?.height || 2.8) * 0.35;
  const cosP = Math.cos(dollhouseOrbit.pitch);
  const sinP = Math.sin(dollhouseOrbit.pitch);
  const ex = cx + Math.sin(dollhouseOrbit.yaw) * cosP * dollhouseOrbit.dist;
  const ez = cz + Math.cos(dollhouseOrbit.yaw) * cosP * dollhouseOrbit.dist;
  const ey = Math.max(2.0, cy - sinP * dollhouseOrbit.dist);
  camera.position.set(ex, ey, ez);
  camera.lookAt(cx, cy * 0.55, cz);
  camera.fov = 52;
  camera.updateProjectionMatrix();
}

function setDollhouseMode(on) {
  state.dollhouseMode = Boolean(on);
  state.meshObj?.setDollhouseMode?.(state.dollhouseMode);
  if (state.dollhouseMode) {
    controls.enabled = false;
    controls.walkTarget = null;
    controls.keys.clear();
    state.fx?.setPlanVisible?.(false);
    if (state.waypoint?.group) state.waypoint.group.visible = false;
    dollhouseOrbit.dist = state.activeUnified ? 17.5 : 8.5;
    dollhouseOrbit.pitch = state.activeUnified ? -0.78 : -0.68;
    if (state.activeUnified && state.meshObj?.ensureUnifiedMaquette) {
      state.meshObj.ensureUnifiedMaquette(state.activeUnified, state.db.rooms).then(() => {
        if (state.dollhouseMode) {
          state.meshObj?.setDollhouseMode?.(true);
          applyDollhouseCameraPose();
        }
      });
    }
    applyDollhouseCameraPose();
    hud.showBump(
      "ماکت سه‌بعدی فضا: با ماوس بچرخانید · با اسکرول زوم کنید · دبل‌کلیک روی هر اتاق = ورود به داخل آن",
      3200
    );
  } else {
    controls.enabled = true;
    state.fx?.setPlanVisible?.(Boolean(radar.planMode && !radar.unifiedMode));
    if (state.waypoint?.group && state.room) {
      const { target } = routeFor(state.roomIdx);
      state.waypoint.group.visible = isRealDoorwayTransition(
        state.room,
        state.db.rooms[target],
        state.room.portals?.[0]
      );
    }
    camera.fov = controls.fov;
    camera.updateProjectionMatrix();
    camera.position.set(controls.pos.x, controls.pos.y, controls.pos.z);
    camera.rotation.order = "YXZ";
    camera.rotation.y = controls.yaw;
    camera.rotation.x = controls.pitch;
  }
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: "panodrome:dollhouseChanged",
          dollhouseMode: state.dollhouseMode,
          wireOverlay: state.wireOverlay,
        },
        "*"
      );
    }
  } catch {}
  return state.dollhouseMode;
}

function setWireOverlay(on) {
  state.wireOverlay = Boolean(on);
  state.meshObj?.setWireOverlay?.(state.wireOverlay);
  if (state.wireOverlay) {
    state.fx?.setPlanVisible?.(true);
    hud.showBump("شبکه مش سه‌بعدی و احجام استخراج‌شده از عمق تصویر فعال شد", 2400);
  } else if (!state.dollhouseMode) {
    state.fx?.setPlanVisible?.(Boolean(radar.planMode && !radar.unifiedMode));
  }
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: "panodrome:dollhouseChanged",
          dollhouseMode: state.dollhouseMode,
          wireOverlay: state.wireOverlay,
        },
        "*"
      );
    }
  } catch {}
  return state.wireOverlay;
}

function silentSwapStation(curSt, bestSt, bestIdx, bestRoom, dCur, dBest) {
  if (!state.meshObj?.swapToStation) return false;
  const curRad = ((curSt.yawDeg || 0) * Math.PI) / 180;
  const nbRad = ((bestSt.yawDeg || 0) * Math.PI) / 180;
  const yawDiff = nbRad - curRad;

  const cosOld = Math.cos(curRad);
  const sinOld = Math.sin(curRad);
  const cosNew = Math.cos(nbRad);
  const sinNew = Math.sin(nbRad);
  const oldSx = curSt.worldPos[0];
  const oldSz = curSt.worldPos[1];
  const newSx = bestSt.worldPos[0];
  const newSz = bestSt.worldPos[1];

  const oldToNewPos = (lx, lz) => {
    const wx = oldSx + lx * cosOld + lz * sinOld;
    const wz = oldSz - lx * sinOld + lz * cosOld;
    const dx = wx - newSx;
    const dz = wz - newSz;
    return [dx * cosNew - dz * sinNew, dx * sinNew + dz * cosNew];
  };

  const cosD = Math.cos(-yawDiff);
  const sinD = Math.sin(-yawDiff);
  const oldToNewVec = (vx, vz) => [
    vx * cosD + vz * sinD,
    -vx * sinD + vz * cosD,
  ];

  const oldOriginInNew = oldToNewPos(0, 0);
  const revRatio = dBest / Math.max(1e-4, dCur + dBest);
  const revT = THREE.MathUtils.clamp((revRatio - 0.40) / 0.20, 0, 1);
  const reverseAlpha = revT * revT * (3 - 2 * revT);

  if (!state.meshObj.swapToStation(bestRoom.panorama, reverseAlpha, -yawDiff, oldOriginInNew[0], oldOriginInNew[1])) {
    return false;
  }

  state.roomIdx = bestIdx;
  state.room = bestRoom;

  const walkRoom = buildZoneWalkRoom(bestRoom, state.activeUnified);
  state.world = new WalkWorld(walkRoom);
  if (state.fx) {
    state.fx.dispose(scene);
    state.fx = null;
  }
  state.fx = new WalkFX(scene, walkRoom);
  state.fx.setPlanVisible(Boolean(radar.planMode && !radar.unifiedMode));

  const newYaw = controls.yaw - yawDiff;
  controls.rebaseFrame(bestRoom, state.world, oldToNewPos, oldToNewVec, newYaw);

  rebuildActiveWaypoint(bestIdx, bestRoom);
  radar.setRoom(bestRoom, state.world, state.activeUnified);
  hud.setRoom(bestRoom, bestIdx, state.db.rooms.length);
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: "panodrome:roomChanged",
          roomId: bestRoom.id,
          unifiedSpace: state.activeUnified,
        },
        "*"
      );
    }
  } catch {}
  return true;
}

/* ------------------------------------------------------------- warp */

function warpThrough(waypoint) {
  if (state.transitioning) return;
  const dir = waypoint.doorPos().sub(camera.position);
  navigateTo(state.db.rooms.indexOf(waypoint.targetRoom), dir);
}

async function navigateTo(idx, dirWorld) {
  if (state.transitioning || idx === state.roomIdx || idx < 0) return;
  state.transitioning = true;
  controls.enabled = false;
  controls.walkTarget = null;
  controls.vel.set(0, 0);
  controls.boost.set(0, 0);
  hud.hideWaypointChip();
  audio.warp();

  const dir = (dirWorld || new THREE.Vector3()).clone();
  dir.y = 0;
  if (dir.lengthSq() < 1e-6) camera.getWorldDirection(dir).setY(0);
  dir.normalize();

  const targetRoom = state.db.rooms[idx];
  const curSt = state.activeUnified?.stations?.find((s) => s.roomId === state.room?.id);
  const nbSt = state.activeUnified?.stations?.find((s) => s.roomId === targetRoom?.id);
  const sameUnifiedSpace = Boolean(
    state.activeUnified &&
    targetRoom?.unified_space_id === state.activeUnified.id &&
    curSt &&
    nbSt
  );
  const yawDiff = sameUnifiedSpace ? (((nbSt.yawDeg || 0) - (curSt.yawDeg || 0)) * Math.PI) / 180 : 0;
  const targetInSameUnified = Boolean(
    sameUnifiedSpace &&
    targetRoom?.panorama &&
    state.meshObj?.prepareNeighbor &&
    state.renderMode === "holefill"
  );

  const preservedYaw = controls.yaw;
  const preservedPitch = controls.pitch;
  const preservedView = sameUnifiedSpace
    ? { yaw: preservedYaw - yawDiff, pitch: preservedPitch }
    : null;

  const start = controls.pos.clone();
  const end = start.clone().addScaledVector(dir, 0.55);

  if (targetInSameUnified) {
    // Seamless CubeMap projective cross-fade between stations in the same house (no black flash, exact heading kept)
    await state.meshObj.prepareNeighbor(targetRoom.panorama, yawDiff);

    const blendState = { alpha: 0 };
    const tl = gsap.timeline({
      onComplete: async () => {
        await loadRoom(idx, preservedView);
        controls.enabled = true;
        state.transitioning = false;
        renderer.render(scene, camera);
      },
    });
    tl.to(controls.pos, { x: end.x, z: end.z, duration: 0.48, ease: "power2.inOut" }, 0);
    tl.to(
      blendState,
      {
        alpha: 1,
        duration: 0.48,
        ease: "power2.inOut",
        onUpdate: () => state.meshObj?.setNeighborBlend?.(blendState.alpha, yawDiff),
      },
      0
    );
    return;
  }

  const tl = gsap.timeline({
    onComplete: async () => {
      await loadRoom(idx, preservedView);
      gsap.to("#fade", { opacity: 0, duration: 0.8, ease: "power2.out" });
      controls.enabled = true;
      state.transitioning = false;
      renderer.render(scene, camera);
    },
  });
  tl.to(controls.pos, { x: end.x, z: end.z, duration: 0.55, ease: "power2.in" }, 0);
  tl.to("#fade", { opacity: 1, duration: 0.4, ease: "power1.in" }, 0.15);
}

/* ------------------------------------------------------------- collisions */

function handleBump(bump) {
  if (!bump) return;
  const label = bump.label[i18n.lang] || bump.label.en;
  hud.showBump(`${i18n.t.bump_prefix} ${label}`);
  audio.bump();
  if (state.fx && state.fx.halos && bump.ob) {
    state.fx.halos.flash(bump.ob);       // glass halo flash
    state.fx.proxies?.flash(bump.ob);    // 3D glass proxy flash
  }
  // ripple at the obstacle's screen position
  const hitX = camera.position.x + bump.nx * 1.2;
  const hitZ = camera.position.z + bump.nz * 1.2;
  const p = projectToScreen(new THREE.Vector3(hitX, 1.0, hitZ), camera);
  if (!p.behind) hud.ripple(p.x, p.y);
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "panodrome:bump", label, kind: bump.ob ? "furniture" : "wall" }, "*");
    }
  } catch {}
}

/* ------------------------------------------------------------- pointer logic */

function onPointerDownCapture(e) {
  if (!state.started || state.transitioning || e.button !== 0) return;
  if (showroom && !showroom.measureMode) {
    pointerNdc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, camera);
    const srHit = showroom.raycast(raycaster);
    if (srHit) {
      showroom.selectItem(srHit.id);
      draggingShowroomItem = srHit;
      renderer.domElement.style.cursor = "grabbing";
      // Stop propagation so controls.js doesn't rotate the camera while dragging furniture on the floor!
      e.stopImmediatePropagation();
      return;
    }
  }
  if (state.dollhouseMode) {
    dollhouseOrbit.dragging = true;
    dollhouseOrbit.lastX = e.clientX;
    dollhouseOrbit.lastY = e.clientY;
    renderer.domElement.style.cursor = "grabbing";
  }
}

function onPointerUpGlobal() {
  if (draggingShowroomItem) {
    draggingShowroomItem = null;
    renderer.domElement.style.cursor = "";
  }
  if (dollhouseOrbit.dragging) {
    dollhouseOrbit.dragging = false;
    renderer.domElement.style.cursor = state.dollhouseMode ? "grab" : "";
  }
}

function onWheelDollhouse(e) {
  if (!state.dollhouseMode) return;
  e.preventDefault();
  dollhouseOrbit.dist = THREE.MathUtils.clamp(dollhouseOrbit.dist + e.deltaY * 0.008, 4.2, 22.0);
  applyDollhouseCameraPose();
}

function onPointerMove(e) {
  if (!state.started || state.transitioning) return;
  if (draggingShowroomItem && showroom) {
    pointerNdc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, camera);
    if (raycaster.ray.intersectPlane(floorPlane, dragFloorHit)) {
      showroom.moveItemTo(draggingShowroomItem.id, dragFloorHit.x, dragFloorHit.z);
    }
    return;
  }
  if (state.dollhouseMode && dollhouseOrbit.dragging) {
    const dx = e.clientX - dollhouseOrbit.lastX;
    const dy = e.clientY - dollhouseOrbit.lastY;
    dollhouseOrbit.lastX = e.clientX;
    dollhouseOrbit.lastY = e.clientY;
    dollhouseOrbit.yaw -= dx * 0.0065;
    dollhouseOrbit.pitch = THREE.MathUtils.clamp(dollhouseOrbit.pitch - dy * 0.0055, -1.32, -0.22);
    applyDollhouseCameraPose();
    return;
  }
  if (isTouch) return;
  const hit = raycastWaypoint(e.clientX, e.clientY);
  let srHover = null;
  if (!hit && showroom) {
    pointerNdc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, camera);
    srHover = showroom.raycast(raycaster);
  }
  const proxy = hit || srHover ? null : raycastProxy(e.clientX, e.clientY);
  const cursor = showroom?.measureMode ? "crosshair" : srHover ? "grab" : hit || proxy ? "pointer" : "";
  renderer.domElement.style.cursor = cursor;
  if (hit !== hoveredWaypoint) {
    hoveredWaypoint = hit;
    if (hit) {
      const p = projectToScreen(state.waypoint.group.position, camera);
      hud.showWaypointChip(state.waypoint.targetRoom, p.x, p.y);
    } else if (!proxy) {
      hud.hideWaypointChip();
    }
  }
  hoveredProxy = proxy;
  if (hoveredWaypoint && state.waypoint) {
    const p = projectToScreen(state.waypoint.group.position, camera);
    hud.placeWaypointChip(p.x, p.y);
  }
}

function raycastWaypoint(px, py) {
  if (!state.waypoint || !state.waypoint.group.visible) return false;
  pointerNdc.set((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointerNdc, camera);
  return raycaster.intersectObject(state.waypoint.collider, false).length > 0;
}

/** Raycast the 3D glass furniture proxies (LAW 2 interactive hotspots). */
function raycastProxy(px, py) {
  const meshes = state.fx?.proxies?.meshes;
  if (!meshes || !meshes.length) return null;
  pointerNdc.set((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObjects(meshes, false);
  return hits.length ? hits[0].object.userData.obstacle : null;
}

function handleClick(x, y) {
  if (!state.started || state.transitioning) return;
  if (raycastWaypoint(x, y)) {
    // desktop: hover already previewed the chip — click travels.
    // touch: first tap previews, the second tap (ring or chip) travels.
    if (!isTouch || hud.chipOpen) warpThrough(state.waypoint);
    else {
      const p = projectToScreen(state.waypoint.group.position, camera);
      hud.showWaypointChip(state.waypoint.targetRoom, p.x, p.y);
    }
    return;
  }
  // 3D Architectural Laser Tape Measure mode: click two points on the floor
  if (showroom && showroom.measureMode) {
    pointerNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, camera);
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(floorPlane, hit)) {
      const dist = showroom.addMeasurePoint(hit);
      if (dist !== null) {
        hud.showBump(`فاصله دقیق لیزری: ${dist} متر`, 2600);
      } else {
        hud.showBump("نقطه اول ثبت شد — اکنون روی نقطه دوم کلیک کنید", 2000);
      }
      return;
    }
  }
  // Check if user clicked a placed 3D Showroom furniture piece
  if (showroom) {
    pointerNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, camera);
    const srHit = showroom.raycast(raycaster);
    if (srHit) {
      showroom.selectItem(srHit.id);
      const label = srHit.spec.name[i18n.lang] || srHit.spec.name.fa;
      hud.showBump(`${label} (${srHit.spec.dims.w}×${srHit.spec.dims.d}m)`);
      return;
    }
  }
  const proxy = raycastProxy(x, y);
  if (proxy) {
    // hotspot: single tap surfaces the furniture label (glass flash + ripple)
    const label = proxy.label[i18n.lang] || proxy.label.en;
    hud.showBump(label);
    state.fx?.proxies?.flash(proxy);
    const p = projectToScreen(new THREE.Vector3(proxy.x, (proxy.h ?? 0.8) * 0.6, proxy.z), camera);
    if (!p.behind) hud.ripple(p.x, p.y);
    return;
  }
  hud.hideWaypointChip();
}

function handleDouble(x, y) {
  if (!state.started || state.transitioning) return;
  if (raycastWaypoint(x, y)) { warpThrough(state.waypoint); return; }

  // LAW 2: double-tap a 3D glass furniture proxy → glide up to that piece
  const proxy = raycastProxy(x, y);
  if (proxy) {
    const vpos = controls.effectivePos();
    const dx = proxy.x - vpos.x, dz = proxy.z - vpos.z;
    const d = Math.hypot(dx, dz) || 1e-6;
    const stand = (proxy.type === "box"
      ? Math.max(Math.abs((proxy.hw ?? 0.5) / Math.max(Math.abs(dx / d), 0.35)),
                 Math.abs((proxy.hd ?? 0.5) / Math.max(Math.abs(dz / d), 0.35)))
      : (proxy.r ?? 0.5)) + 0.55;
    const t = new THREE.Vector3(proxy.x - (dx / d) * stand, 0, proxy.z - (dz / d) * stand);
    controls.lookToward(t.clone().sub(vpos));
    controls.walkTo(t);
    state.fx.showTarget(t);
    return;
  }

  // walk TO the tapped floor point — or in Dollhouse 3D Maquette mode, enter the clicked room!
  pointerNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointerNdc, camera);

  if (state.dollhouseMode && state.meshObj?.unifiedMaquette?.tileMeshes?.length) {
    const hits = raycaster.intersectObjects(state.meshObj.unifiedMaquette.tileMeshes, false);
    if (hits.length > 0) {
      const hitRoomId = hits[0].object?.userData?.roomId;
      const pt = hits[0].point;
      setDollhouseMode(false);
      if (hitRoomId && hitRoomId !== state.room?.id) {
        window.__panodrome?.gotoRoom?.(hitRoomId);
      } else if (pt) {
        controls.pos.x = pt.x;
        controls.pos.z = pt.z;
        controls.walkTarget = null;
      }
      return;
    }
  }

  const hit = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(floorPlane, hit)) {
    // clamp the destination into the walkable area
    const b = state.world?.bounds;
    if (b) {
      hit.x = THREE.MathUtils.clamp(hit.x, b.minX, b.maxX);
      hit.z = THREE.MathUtils.clamp(hit.z, b.minZ, b.maxZ);
    }
    if (state.dollhouseMode) {
      controls.pos.x = hit.x;
      controls.pos.z = hit.z;
      controls.walkTarget = null;
      setDollhouseMode(false);
      state.fx?.showTarget(hit);
      return;
    }
    const dir = hit.clone().sub(camera.position);
    dir.y = 0;
    if (dir.lengthSq() > 1e-6) {
      dir.normalize();
      controls.lookToward(dir);
    }
    controls.walkTo(hit);
    state.fx.showTarget(hit);
  }
}

/* ------------------------------------------------------------- loop */

function tick() {
  const rawDt = Math.min(clock.getDelta(), 0.25);
  const t = clock.elapsedTime;
  const subSteps = Math.max(1, Math.ceil(rawDt / 0.04));
  const dt = rawDt / subSteps;

  if (state.dollhouseMode) {
    applyDollhouseCameraPose();
  } else {
    for (let s = 0; s < subSteps; s++) {
      controls.update(dt);
    }
  }

  if (state.fx) {
    state.fx.update(rawDt, controls.effectivePos(), camera.position, controls.speed);
  }

  // Seamless in-room multi-station CubeMap blending & zero-pause handoff across unified continuous zones
  if (
    state.started &&
    !state.transitioning &&
    state.activeUnified &&
    state.room?.type !== "true_3d" &&
    state.renderMode === "holefill" &&
    state.meshObj?.prepareNeighbor
  ) {
    const zone = zoneForRoom(state.activeUnified, state.room.id);
    const curSt = state.activeUnified.stations?.find((s) => s.roomId === state.room.id);
    const candidateIds = curSt
      ? Array.from(new Set([...(zone?.stations || []), ...(curSt.neighbors || [])])).filter(
          (sid) => sid !== curSt.roomId
        )
      : [];
    if (curSt && candidateIds.length > 0) {
      const p = controls.effectivePos();
      const curRad = ((curSt.yawDeg || 0) * Math.PI) / 180;
      const cosY = Math.cos(curRad);
      const sinY = Math.sin(curRad);
      const wx = curSt.worldPos[0] + p.x * cosY + p.z * sinY;
      const wz = curSt.worldPos[1] - p.x * sinY + p.z * cosY;
      const dCur = Math.hypot(wx - curSt.worldPos[0], wz - curSt.worldPos[1]);

      let bestSt = null;
      let dBest = Infinity;
      for (const sid of candidateIds) {
        const st = state.activeUnified.stations.find((s) => s.roomId === sid);
        if (!st) continue;
        const dn = Math.hypot(wx - st.worldPos[0], wz - st.worldPos[1]);
        if (dn < dBest) {
          dBest = dn;
          bestSt = st;
        }
      }

      if (bestSt) {
        const bestIdx = state.db.rooms.findIndex((r) => r.id === bestSt.roomId);
        const bestRoom = bestIdx >= 0 ? state.db.rooms[bestIdx] : null;
        if (bestRoom?.panorama) {
          const nbRad = ((bestSt.yawDeg || 0) * Math.PI) / 180;
          const yawDiff = nbRad - curRad;
          const dxW = bestSt.worldPos[0] - curSt.worldPos[0];
          const dzW = bestSt.worldPos[1] - curSt.worldPos[1];
          const nbLocalX = dxW * cosY - dzW * sinY;
          const nbLocalZ = dxW * sinY + dzW * cosY;

          const ratio = dCur / Math.max(1e-4, dCur + dBest);
          const blendT = THREE.MathUtils.clamp((ratio - 0.40) / 0.20, 0, 1);
          const alpha = blendT * blendT * (3 - 2 * blendT);

          state.meshObj.prepareNeighbor(bestRoom.panorama, yawDiff);
          if (state.meshObj.isNeighborReady?.(bestRoom.panorama)) {
            state.meshObj.setBlendTargetLocal?.(nbLocalX, nbLocalZ);
            state.meshObj.setNeighborBlend(alpha, yawDiff);

            if (dBest < dCur * 0.86 && dCur > 0.90) {
              silentSwapStation(curSt, bestSt, bestIdx, bestRoom, dCur, dBest);
            }
          }
        }
      }
    }
  }

  if (state.waypoint && !state.transitioning) {
    state.waypoint.update(t, dt, camera, hoveredWaypoint);

    // Auto-transition ONLY when reaching and walking directly INTO an actual doorway.
    if (
      state.started &&
      performance.now() > state.walkInArmedAt &&
      isRealDoorwayTransition(state.room, state.waypoint.targetRoom, state.waypoint.def)
    ) {
      const p = controls.effectivePos();
      const doorPos = state.waypoint.group.position;
      let tx = doorPos.x;
      let tz = doorPos.z;
      const pad = state.world?.playerR ?? 0.28;
      if (state.world && !state.world.insideWalkable(tx, tz, pad)) {
        const ox = state.room?.camera?.x || 0;
        const oz = state.room?.camera?.z || 0;
        let lo = 0.0;
        let hi = 1.0;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) * 0.5;
          if (state.world.insideWalkable(ox + (tx - ox) * mid, oz + (tz - oz) * mid, pad)) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        const tEdge = Math.max(0.2, lo);
        tx = ox + (tx - ox) * tEdge;
        tz = oz + (tz - oz) * tEdge;
      }
      const dxDoor = tx - p.x;
      const dzDoor = tz - p.z;
      const d = Math.hypot(dxDoor, dzDoor);
      const targetDist = Math.hypot(tx - (state.room?.camera?.x || 0), tz - (state.room?.camera?.z || 0));
      const minWalkGate = Math.min(1.15, Math.max(0.65, targetDist * 0.50));
      const moveVec = controls.wishVel && controls.wishVel.lengthSq() > 0.04 ? controls.wishVel : controls.vel;
      const moveSpd = moveVec.length();
      const dirDot = d > 1e-4 && moveSpd > 1e-4
        ? (moveVec.x * dxDoor + moveVec.y * dzDoor) / (moveSpd * d)
        : (moveSpd > 0.28 ? 1 : 0);
      if (d < WALK_IN_DIST && controls.travelled > minWalkGate && moveSpd > 0.28 && dirDot > 0.45) {
        warpThrough(state.waypoint);
      }
    }
  }

  hud.setMoved(controls.moved);
  if (state.started && state.room) radar.update(dt, controls.effectivePos(), controls.yaw);
  if (state.meshObj && state.meshObj.updateSplat) {
    state.meshObj.updateSplat(camera, performance.now());
  }
  renderer.render(scene, camera);
}

function onResize() {
  const sceneEl = document.getElementById("scene");
  const w = Math.max(1, innerWidth || sceneEl?.clientWidth || 800);
  const h = Math.max(1, innerHeight || sceneEl?.clientHeight || 600);
  if (!camera || !renderer) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
