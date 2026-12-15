/**
 * PANODROME — Stage 3.3 · Live Single-Room CAD + Unified Whole-House Blueprint Radar
 * ====================================================================================
 * Supports two seamless CAD modes on the live radar canvas:
 *   1. "room" mode: High-precision orthogonal Manhattan floorplan of the current space
 *      with double walls, metric grid, wall length labels, doorway swing & obstacles.
 *   2. "unified" mode ("نقشه کلی کل خانه"): Renders the ENTIRE multi-360 stitched
 *      house (outer footprint, all room zones rotated by yawDeg, dashed sightline
 *      connections, numbered 360° station pins 1..N, and live world-space camera cone).
 *      Clicking any station pin on the Whole-House Map steps/cross-fades right to it!
 */
import * as THREE from "three";
import { i18n, faDigits } from "./i18n.js?v=20261119_1";

const MINI_SIZE = 176;
const PLAN_SIZE = 328;

export class Radar {
  constructor(camera) {
    this.camera = camera;
    this.canvas = document.getElementById("radar");
    this.wrap = document.getElementById("radar-wrap");
    this.label = document.getElementById("radar-label");
    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.visible = true;
    this.planMode = false;
    this.unifiedMode = false;
    this.unifiedSpace = null;
    this.onSelectStation = null;
    this._stationScreenPts = [];

    this.room = null;
    this.world = null;
    this.playerPos = new THREE.Vector2();
    this.playerZ = 0;
    this.yaw = 0;
    this._acc = 1.0;
    this._dpr = Math.min(devicePixelRatio || 1, 2);

    this._ensureModeTabs();
    this._resize();

    if (this.canvas) {
      addEventListener("resize", () => {
        this._resize();
        this.forceDraw();
      });
      this.canvas.style.cursor = "pointer";
      this.canvas.title = "کلیک روی ایستگاه برای جابه‌جایی · کلیک روی نقشه برای بزرگ‌نمایی CAD";
      this.canvas.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.unifiedMode && this.unifiedSpace && this._stationScreenPts.length) {
          const rect = this.canvas.getBoundingClientRect();
          const cx = (e.clientX - rect.left) * this._dpr;
          const cy = (e.clientY - rect.top) * this._dpr;
          const hitR = (this.planMode ? 18 : 13) * this._dpr;
          let best = null;
          let bestD = hitR;
          for (const st of this._stationScreenPts) {
            const d = Math.hypot(cx - st.sx, cy - st.sy);
            if (d < bestD) {
              bestD = d;
              best = st;
            }
          }
          if (best && this.onSelectStation && best.roomId !== this.room?.id) {
            this.onSelectStation(best.roomId);
            return;
          }
        }
        this.setPlanMode(!this.planMode);
      });
    }
  }

  _ensureModeTabs() {
    if (!this.wrap) return;
    let tabs = document.getElementById("radar-mode-tabs");
    if (!tabs) {
      tabs = document.createElement("div");
      tabs.id = "radar-mode-tabs";
      tabs.className = "radar-tabs hud-hidden";

      const btnRoom = document.createElement("button");
      btnRoom.type = "button";
      btnRoom.id = "radar-tab-room";
      btnRoom.className = "radar-tab active";
      btnRoom.textContent = "این فضا";
      btnRoom.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setUnifiedMode(false);
      });

      const btnHouse = document.createElement("button");
      btnHouse.type = "button";
      btnHouse.id = "radar-tab-house";
      btnHouse.className = "radar-tab";
      btnHouse.textContent = "کل خانه (۳۶۰)";
      btnHouse.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setUnifiedMode(true);
      });

      tabs.append(btnRoom, btnHouse);
      this.wrap.appendChild(tabs);
    }
    this._tabsEl = tabs;
    this._btnRoom = document.getElementById("radar-tab-room");
    this._btnHouse = document.getElementById("radar-tab-house");
  }

  _resize() {
    const s = this.planMode ? PLAN_SIZE : MINI_SIZE;
    if (!this.canvas) return;
    this.canvas.width = s * this._dpr;
    this.canvas.height = s * this._dpr;
    this.canvas.style.width = s + "px";
    this.canvas.style.height = s + "px";
  }

  setRoom(room, world, unifiedSpace = null, onSelectStation = null) {
    this.room = room;
    this.world = world;
    this.unifiedSpace = unifiedSpace;
    if (onSelectStation) this.onSelectStation = onSelectStation;
    this._acc = 1.0;

    if (this._tabsEl) {
      if (unifiedSpace && Array.isArray(unifiedSpace.stations) && unifiedSpace.stations.length > 1) {
        this._tabsEl.classList.remove("hud-hidden");
        if (this._btnHouse) {
          const n = unifiedSpace.stations.length;
          this._btnHouse.textContent =
            i18n.lang === "fa" ? `کل خانه (${faDigits(n)} نما)` : `Whole House (${n})`;
        }
      } else {
        this._tabsEl.classList.add("hud-hidden");
        this.unifiedMode = false;
      }
    }
    this._syncTabStyles();
    this._updateHeaderLabel();
    this.forceDraw();
  }

  _syncTabStyles() {
    this._btnRoom?.classList.toggle("active", !this.unifiedMode);
    this._btnHouse?.classList.toggle("active", this.unifiedMode);
  }

  setUnifiedMode(on, autoExpand = true) {
    const canUnify = Boolean(this.unifiedSpace && this.unifiedSpace.stations?.length > 1);
    const next = canUnify ? Boolean(on) : false;
    if (this.unifiedMode === next) return;
    this.unifiedMode = next;
    if (next && autoExpand && !this.planMode) {
      // Automatically expand CAD frame when user explicitly toggles the full unified house blueprint
      this.planMode = true;
      this.wrap?.classList.add("plan");
      this._resize();
    }
    this._syncTabStyles();
    this._updateHeaderLabel();
    this.forceDraw();
  }

  _updateHeaderLabel() {
    if (!this.label || !this.room) return;
    if (this.unifiedMode && this.unifiedSpace) {
      const area = this.unifiedSpace.totalAreaM2 || 100;
      const cnt = this.unifiedSpace.stations?.length || 1;
      const areaStr = i18n.lang === "fa" ? faDigits(area.toFixed(1)) : area.toFixed(1);
      const cntStr = i18n.lang === "fa" ? faDigits(cnt) : String(cnt);
      this.label.textContent =
        i18n.lang === "fa"
          ? `نقشه کلی · ${cntStr} زاویه · ${areaStr} m²`
          : `Whole House · ${cntStr} views · ${areaStr} m²`;
      return;
    }
    const geom = this.room.geometry;
    let displayArea = geom?.area_m2 || 0;
    const worldPoly = this.world?.polygon;
    if (Array.isArray(worldPoly) && worldPoly.length >= 3) {
      let polyArea = 0;
      for (let i = 0; i < worldPoly.length; i++) {
        const a = worldPoly[i], c = worldPoly[(i + 1) % worldPoly.length];
        polyArea += a[0] * c[1] - c[0] * a[1];
      }
      polyArea = Math.abs(polyArea) * 0.5;
      if (polyArea > 1) displayArea = polyArea;
    }
    if (displayArea > 0) {
      const areaStr = i18n.lang === "fa" ? faDigits(displayArea.toFixed(1)) : displayArea.toFixed(1);
      const planFa = geom?.plan_label?.fa || "پلان معماری";
      this.label.textContent =
        i18n.lang === "fa" ? `${planFa} · ${areaStr} m²` : `CAD Plan · ${areaStr} m²`;
    }
  }

  forceDraw() {
    if (!this.ctx || !this.room || !this.visible) return;
    this._draw();
  }

  setPlanMode(on) {
    if (this.planMode === on) return;
    this.planMode = on;
    this.wrap?.classList.toggle("plan", on);
    this._resize();
    this.forceDraw();
  }

  toggleVisible() {
    this.visible = !this.visible;
    this.wrap?.classList.toggle("collapsed", !this.visible);
    if (this.visible) this.forceDraw();
    return this.visible;
  }

  update(dt, playerPos, yaw) {
    if (!this.ctx || !this.room || !this.visible) return;
    this.playerPos.set(playerPos.x, playerPos.z !== undefined ? playerPos.z : playerPos.y);
    this.playerZ = playerPos.z !== undefined ? playerPos.z : playerPos.y;
    this.yaw = yaw;
    this._acc += dt;
    if (this._acc < 0.04) return;
    this._acc = 0;
    this._draw();
  }

  _draw() {
    if (this.unifiedMode && this.unifiedSpace) {
      this._drawUnifiedHouse();
      return;
    }
    this._drawSingleRoom();
  }

  _drawUnifiedHouse() {
    const ctx = this.ctx;
    const S = this.canvas.width;
    const dpr = this._dpr;
    const u = this.unifiedSpace;
    const b = u.bounds || { minX: -11, maxX: 7, minZ: -8, maxZ: 7 };

    const spanX = Math.max(6.0, b.maxX - b.minX + 1.6);
    const spanZ = Math.max(6.0, b.maxZ - b.minZ + 1.6);
    const midX = (b.minX + b.maxX) * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5;

    const pad = (this.planMode ? 28 : 16) * dpr;
    const s = Math.min((S - pad * 2) / spanX, (S - pad * 2) / spanZ);
    const cx = S / 2;
    const cy = S / 2;
    const X = (x) => cx + (x - midX) * s;
    const Y = (z) => cy + (z - midZ) * s;

    ctx.clearRect(0, 0, S, S);
    ctx.fillStyle = "rgba(8, 14, 22, 0.92)";
    ctx.fillRect(0, 0, S, S);

    // 1. Metric CAD grid (2m spacing)
    ctx.strokeStyle = "rgba(148, 163, 184, 0.11)";
    ctx.lineWidth = 0.8 * dpr;
    ctx.beginPath();
    for (let gx = Math.floor(b.minX) - 2; gx <= Math.ceil(b.maxX) + 2; gx += 2) {
      ctx.moveTo(X(gx), 0);
      ctx.lineTo(X(gx), S);
    }
    for (let gz = Math.floor(b.minZ) - 2; gz <= Math.ceil(b.maxZ) + 2; gz += 2) {
      ctx.moveTo(0, Y(gz));
      ctx.lineTo(S, Y(gz));
    }
    ctx.stroke();

    // 2. Outer Whole-House Architectural Footprint
    if (Array.isArray(u.outerPolygon) && u.outerPolygon.length >= 3) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < u.outerPolygon.length; i++) {
        const px = X(u.outerPolygon[i][0]);
        const py = Y(u.outerPolygon[i][1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = "rgba(16, 185, 129, 0.08)";
      ctx.fill();
      ctx.strokeStyle = "rgba(226, 232, 240, 0.88)";
      ctx.lineWidth = (this.planMode ? 4.2 : 2.6) * dpr;
      ctx.stroke();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.9)";
      ctx.lineWidth = (this.planMode ? 1.8 : 1.0) * dpr;
      ctx.stroke();
      ctx.restore();
    }

    // 3. Unified Architectural Room Zone Polygons (Living Room, Kitchen, Bedrooms — no artificial station squares)
    const stations = u.stations || [];
    const byId = new Map(stations.map((st) => [st.roomId, st]));
    const zones = Array.isArray(u.zones) && u.zones.length > 0 ? u.zones : null;

    if (zones) {
      for (const z of zones) {
        const isCurZone = Array.isArray(z.stations) && z.stations.includes(this.room?.id);
        const polyW = z.polygonWorld;
        if (Array.isArray(polyW) && polyW.length >= 3) {
          ctx.save();
          ctx.beginPath();
          for (let i = 0; i < polyW.length; i++) {
            const px = X(polyW[i][0]);
            const py = Y(polyW[i][1]);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = isCurZone ? "rgba(52, 211, 153, 0.16)" : "rgba(56, 189, 248, 0.05)";
          ctx.fill();
          ctx.strokeStyle = isCurZone ? "rgba(52, 211, 153, 0.78)" : "rgba(148, 163, 184, 0.32)";
          ctx.lineWidth = (isCurZone ? 1.8 : 1.1) * dpr;
          ctx.stroke();
          ctx.restore();
        }
      }
    } else {
      for (const st of stations) {
        const isCur = st.roomId === this.room?.id;
        const polyW = st.polygonWorld;
        if (Array.isArray(polyW) && polyW.length >= 3) {
          ctx.save();
          ctx.beginPath();
          for (let i = 0; i < polyW.length; i++) {
            const px = X(polyW[i][0]);
            const py = Y(polyW[i][1]);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = isCur ? "rgba(52, 211, 153, 0.22)" : "rgba(56, 189, 248, 0.06)";
          ctx.fill();
          ctx.strokeStyle = isCur ? "rgba(52, 211, 153, 0.9)" : "rgba(148, 163, 184, 0.35)";
          ctx.lineWidth = (isCur ? 1.8 : 1.0) * dpr;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 4. Connection Sightlines between overlapping 360 stations
    const drawnEdges = new Set();
    ctx.save();
    ctx.setLineDash([3 * dpr, 3 * dpr]);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.42)";
    ctx.lineWidth = 1.2 * dpr;
    for (const st of stations) {
      for (const nbId of st.neighbors || []) {
        const nb = byId.get(nbId);
        if (!nb) continue;
        const edgeKey = [st.roomId, nbId].sort().join("--");
        if (drawnEdges.has(edgeKey)) continue;
        drawnEdges.add(edgeKey);
        ctx.beginPath();
        ctx.moveTo(X(st.worldPos[0]), Y(st.worldPos[1]));
        ctx.lineTo(X(nb.worldPos[0]), Y(nb.worldPos[1]));
        ctx.stroke();
      }
    }
    ctx.restore();

    // 5. Player World Position & View Cone inside the Unified House
    const curStation = byId.get(this.room?.id) || stations[0];
    let worldPlayerX = this.playerPos.x;
    let worldPlayerZ = this.playerZ;
    let worldYaw = this.yaw;
    if (curStation) {
      const yawRad = ((curStation.yawDeg || 0) * Math.PI) / 180;
      const cosY = Math.cos(yawRad);
      const sinY = Math.sin(yawRad);
      const lx = this.playerPos.x;
      const lz = this.playerZ;
      // Unified rotY(yawRad) matching bake_real_rooms.mjs & main.js
      worldPlayerX = curStation.worldPos[0] + lx * cosY + lz * sinY;
      worldPlayerZ = curStation.worldPos[1] - lx * sinY + lz * cosY;
      worldYaw = this.yaw + yawRad;
    }

    const px = X(worldPlayerX);
    const py = Y(worldPlayerZ);
    const fx = -Math.sin(worldYaw);
    const fz = -Math.cos(worldYaw);
    const a0 = Math.atan2(fz, fx);
    const coneR = (this.planMode ? 24 : 16) * dpr;
    const g = ctx.createRadialGradient(px, py, 0, px, py, coneR);
    g.addColorStop(0, "rgba(52, 211, 153, 0.65)");
    g.addColorStop(1, "rgba(52, 211, 153, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, coneR, a0 - 0.5, a0 + 0.5);
    ctx.closePath();
    ctx.fill();

    // 6. Clickable 360 Station Nodes (1..N)
    this._stationScreenPts = [];
    const placedLabels = [];
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const sx = X(st.worldPos[0]);
      const sy = Y(st.worldPos[1]);
      const isCur = st.roomId === this.room?.id;
      this._stationScreenPts.push({ roomId: st.roomId, sx, sy });

      const r = (isCur ? 6.5 : 5.0) * dpr;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = isCur ? "#34d399" : "#1e293b";
      ctx.fill();
      ctx.strokeStyle = isCur ? "#ffffff" : "#fbbf24";
      ctx.lineWidth = 1.4 * dpr;
      ctx.stroke();

      ctx.fillStyle = isCur ? "#052e16" : "#f8fafc";
      ctx.font = `700 ${(isCur ? 7.5 : 6.8) * dpr}px Inter, Vazirmatn, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(st.index || i + 1), sx, sy + 0.5 * dpr);

      if (this.planMode && st.label?.fa) {
        const lbl = st.label.fa.split("(")[0].trim().slice(0, 12);
        let ly = sy + 11.5 * dpr;
        const collidesBelow = placedLabels.some(
          (p) => Math.abs(p.x - sx) < 42 * dpr && Math.abs(p.y - ly) < 13 * dpr
        );
        if (collidesBelow) ly = sy - 11.5 * dpr;
        placedLabels.push({ x: sx, y: ly });
        ctx.font = `${isCur ? "700" : "500"} ${7.2 * dpr}px Vazirmatn, Inter, sans-serif`;
        ctx.strokeStyle = "rgba(8, 14, 22, 0.92)";
        ctx.lineWidth = 2.6 * dpr;
        ctx.strokeText(lbl, sx, ly);
        ctx.fillStyle = isCur ? "#a7f3d0" : "rgba(226, 232, 240, 0.88)";
        ctx.fillText(lbl, sx, ly);
      }
    }

    // 7. Footer Total Unified Area
    const totalArea = u.totalAreaM2 || 110;
    ctx.fillStyle = "rgba(226, 236, 248, 0.9)";
    ctx.font = `600 ${(this.planMode ? 9.5 : 8.2) * dpr}px Vazirmatn, Inter, sans-serif`;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      i18n.lang === "fa"
        ? `کل خانه: ${faDigits(totalArea.toFixed(1))} m² · ${faDigits(stations.length)} ایستگاه ۳۶۰ (کلیک = انتقال)`
        : `Total: ${totalArea.toFixed(1)} m² · ${stations.length} 360° stations`,
      S - 7 * dpr,
      S - 6 * dpr
    );
  }

  _drawSingleRoom() {
    this._stationScreenPts = [];
    const ctx = this.ctx;
    const S = this.canvas.width;
    const dpr = this._dpr;
    const shape = this.room.room_shape || { width: 6, depth: 6 };
    const b = this.world?.bounds || {
      minX: -(shape.width || 6) / 2,
      maxX: (shape.width || 6) / 2,
      minZ: -(shape.depth || 6) / 2,
      maxZ: (shape.depth || 6) / 2,
    };

    const spanX = Math.max(4.5, b.maxX - b.minX + 0.8);
    const spanZ = Math.max(4.5, b.maxZ - b.minZ + 0.8);
    const midX = (b.minX + b.maxX) * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5;

    const pad = (this.planMode ? 36 : 20) * dpr;
    const s = Math.min((S - pad * 2) / spanX, (S - pad * 2) / spanZ);
    const cx = S / 2;
    const cy = S / 2;
    const X = (x) => cx + (x - midX) * s;
    const Y = (z) => cy + (z - midZ) * s;

    ctx.clearRect(0, 0, S, S);
    ctx.fillStyle = "rgba(9, 15, 24, 0.88)";
    ctx.fillRect(0, 0, S, S);

    const poly =
      (Array.isArray(this.world?.polygon) && this.world.polygon.length >= 3 ? this.world.polygon : null) ||
      this.room.geometry?.floor_polygon || [
        [b.minX, b.minZ],
        [b.maxX, b.minZ],
        [b.maxX, b.maxZ],
        [b.minX, b.maxZ],
      ];

    if (Array.isArray(poly) && poly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const px = X(poly[i][0]);
        const py = Y(poly[i][1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.fillStyle = "rgba(16, 185, 129, 0.09)";
      ctx.fill();

      ctx.clip();
      const gridStep = 1.0;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 0.8 * dpr;
      ctx.beginPath();
      for (let gx = Math.floor(b.minX) - 1; gx <= Math.ceil(b.maxX) + 1; gx += gridStep) {
        ctx.moveTo(X(gx), 0);
        ctx.lineTo(X(gx), S);
      }
      for (let gz = Math.floor(b.minZ) - 1; gz <= Math.ceil(b.maxZ) + 1; gz += gridStep) {
        ctx.moveTo(0, Y(gz));
        ctx.lineTo(S, Y(gz));
      }
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const px = X(poly[i][0]);
        const py = Y(poly[i][1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.lineJoin = "miter";
      ctx.strokeStyle = "rgba(226, 232, 240, 0.92)";
      ctx.lineWidth = (this.planMode ? 5.2 : 3.6) * dpr;
      ctx.stroke();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.92)";
      ctx.lineWidth = (this.planMode ? 2.4 : 1.5) * dpr;
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#34d399";
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const c = poly[(i + 1) % poly.length];
        const px = X(a[0]);
        const py = Y(a[1]);
        ctx.fillRect(px - 2.0 * dpr, py - 2.0 * dpr, 4.0 * dpr, 4.0 * dpr);

        const wallLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (wallLen >= (this.planMode ? 1.1 : 2.1)) {
          const mx = (X(a[0]) + X(c[0])) * 0.5;
          const my = (Y(a[1]) + Y(c[1])) * 0.5;
          const dx = c[0] - a[0];
          const dz = c[1] - a[1];
          let nx = -dz / (wallLen || 1);
          let nz = dx / (wallLen || 1);
          const midWX = (a[0] + c[0]) * 0.5;
          const midWZ = (a[1] + c[1]) * 0.5;
          if (nx * midWX + nz * midWZ < 0) {
            nx = -nx;
            nz = -nz;
          }
          const off = (this.planMode ? 12 : 9) * dpr;
          const tx = mx + nx * off;
          const ty = my + nz * off;

          const txt = i18n.lang === "fa" ? `${faDigits(wallLen.toFixed(1))}m` : `${wallLen.toFixed(1)}m`;
          ctx.font = `600 ${(this.planMode ? 9.0 : 7.6) * dpr}px Vazirmatn, Inter, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.strokeStyle = "rgba(9, 15, 24, 0.92)";
          ctx.lineWidth = 2.6 * dpr;
          ctx.strokeText(txt, tx, ty);
          ctx.fillStyle = "rgba(203, 213, 225, 0.95)";
          ctx.fillText(txt, tx, ty);
        }
      }
    }

    const p = this.room.portals && this.room.portals[0];
    if (p && p.is_doorway !== false && Array.isArray(p.position)) {
      const px = X(p.position[0]);
      const py = Y(p.position[2]);
      const doorR = (this.planMode ? 9 : 6) * dpr;
      ctx.save();
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.arc(px, py, doorR, 0, Math.PI * 0.65);
      ctx.stroke();
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(px, py, 3.2 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const o of this.world ? this.world.obstacles : []) {
      const isShowroom = Boolean(o.isShowroom);
      ctx.save();
      ctx.translate(X(o.x), Y(o.z));
      if (o.rot) ctx.rotate(o.rot);

      if (o.type === "cyl") {
        const r = Math.max((o.hw || 0.35) * s, 3 * dpr);
        ctx.fillStyle = isShowroom ? "rgba(52, 211, 153, 0.85)" : "rgba(125, 211, 252, 0.32)";
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isShowroom ? "#a7f3d0" : "rgba(186, 230, 253, 0.78)";
        ctx.lineWidth = 1.2 * dpr;
        ctx.stroke();
      } else {
        const ex = (o.hw || 0.45) * 2 * s;
        const ez = (o.hd || 0.45) * 2 * s;
        ctx.fillStyle = isShowroom ? "rgba(52, 211, 153, 0.82)" : "rgba(125, 211, 252, 0.28)";
        ctx.fillRect(-ex / 2, -ez / 2, ex, ez);
        ctx.strokeStyle = isShowroom ? "#a7f3d0" : "rgba(186, 230, 253, 0.82)";
        ctx.lineWidth = 1.2 * dpr;
        ctx.strokeRect(-ex / 2, -ez / 2, ex, ez);

        if (this.planMode && o.label) {
          ctx.fillStyle = "#f8fafc";
          ctx.font = `500 ${7.5 * dpr}px Vazirmatn, Inter, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const lbl = i18n.lang === "fa" ? o.label.fa : o.label.en;
          if (lbl) ctx.fillText(lbl.slice(0, 12), 0, 0);
        }
      }
      ctx.restore();
    }

    const px = X(this.playerPos.x);
    const py = Y(this.playerZ);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const cone = 0.48;
    const R = (this.planMode ? 30 : 21) * dpr;
    const a0 = Math.atan2(fz, fx);
    const g = ctx.createRadialGradient(px, py, 0, px, py, R);
    g.addColorStop(0, "rgba(52, 211, 153, 0.65)");
    g.addColorStop(1, "rgba(52, 211, 153, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, R, a0 - cone, a0 + cone);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#34d399";
    ctx.beginPath();
    ctx.arc(px, py, 4.0 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();

    let polyArea = 0;
    if (Array.isArray(poly) && poly.length >= 3) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length];
        polyArea += a[0] * c[1] - c[0] * a[1];
      }
      polyArea = Math.abs(polyArea) * 0.5;
    }
    const areaM2 = polyArea > 1 ? polyArea : (this.room.geometry?.area_m2 || Number(((b.maxX - b.minX) * (b.maxZ - b.minZ)).toFixed(1)));
    const wallCnt = Array.isArray(poly) && poly.length >= 3 ? poly.length : (this.room.geometry?.wall_count || 4);
    ctx.fillStyle = "rgba(226, 236, 248, 0.88)";
    ctx.font = `600 ${(this.planMode ? 10.0 : 8.8) * dpr}px Vazirmatn, Inter, sans-serif`;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    const footerText =
      i18n.lang === "fa"
        ? `مساحت: ${faDigits(areaM2.toFixed(1))} m² · ${faDigits(wallCnt)} دیوار`
        : `Area: ${areaM2.toFixed(1)} m² · ${wallCnt} walls`;
    ctx.fillText(footerText, S - 7 * dpr, S - 6 * dpr);
  }
}
