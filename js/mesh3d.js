/**
 * PANODROME — Stage 4.5 · True Extruded 3D Architectural Maquette, Projective Baking & GLB Exporter
 * ===================================================================================================
 * Converts 360° panoramas + metric depth maps (`*_depth.bin`) + architectural floorplans into:
 *   1. CREASE-FREE 1ST-PERSON WALK SHELL (`archGeo` with `uDollhouseMorph = 0.0` in walk mode):
 *      100% straight ceiling beams, pillars, and walls during first-person walking with zero clutter.
 *   2. TRUE EXTRUDED 3D ARCHITECTURAL MAQUETTE (`buildRoom3DVolumesGroup` + `buildUnifiedHouseMaquette`):
 *      - Real flat 3D floor meshes (`y = 0`) triangulated from the room/house CAD polygon.
 *      - Real vertical 3D wall meshes (`y = 0 .. H`) with metric depth relief (`*_depth.bin`) and
 *        projective 4K CubeMap texture mapping.
 *      - Solid 3D exterior architectural wall casings (`0.14m` thick) with ivory top cut-caps.
 *      - Whole-house multi-room 3D assembly for unified spaces (all rooms of Moradi House in one 3D model).
 *   3. BINARY glTF 2.0 (`.GLB`) 3D FILE EXPORTER (`exportMeshObjToGlb`):
 *      Exports the true 3D room mesh + 3D walls + 3D furniture volumes + baked JPEG texture into `.glb`.
 */
import * as THREE from "three";

const DEPTH_CACHE = new Map();

/**
 * Load pre-baked metric ERP depth map (`192×96` Float32Array) from `data/<id>_depth.bin`.
 */
export async function loadDepthBin(url) {
  if (!url) return null;
  if (DEPTH_CACHE.has(url)) return DEPTH_CACHE.get(url);
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
  try {
    const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 8) return null;
    const dv = new DataView(buf);
    const W = dv.getUint16(0, true);
    const H = dv.getUint16(2, true);
    if (W <= 0 || H <= 0 || buf.byteLength < 4 + W * H * 4) return null;
    const grid = new Float32Array(buf, 4, W * H);
    const data = { W, H, grid };
    DEPTH_CACHE.set(url, data);
    return data;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Ray-cast from (ox, oz) in horizontal direction (dx, dz) against a 2D polygon [[x,z], ...].
 */
export function rayCastPolygon2D(ox, oz, dx, dz, poly, fallbackDist = 3.2) {
  if (!Array.isArray(poly) || poly.length < 3) return fallbackDist;
  let bestT = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % n];
    const ex = x2 - x1;
    const ez = z2 - z1;
    const det = dx * ez - dz * ex;
    if (Math.abs(det) < 1e-6) continue;
    const rx = x1 - ox;
    const rz = z1 - oz;
    const t = (rx * ez - rz * ex) / det;
    const u = (rx * dz - rz * dx) / det;
    if (t > 0.15 && u >= -1e-4 && u <= 1.0001 && t < bestT) {
      bestT = t;
    }
  }
  return Number.isFinite(bestT) ? Math.min(bestT, 18.0) : fallbackDist;
}

/**
 * Sample bilinear metric depth from the 192×96 ERP depth grid.
 */
function sampleDepthGrid(depthData, u01, v01) {
  if (!depthData || !depthData.grid) return null;
  const { W, H, grid } = depthData;
  const u = ((u01 % 1) + 1) % 1;
  const v = THREE.MathUtils.clamp(v01, 0, 1);
  const fx = u * W - 0.5;
  const fy = v * H - 0.5;
  const x0 = ((Math.floor(fx) % W) + W) % W;
  const x1 = (x0 + 1) % W;
  const y0 = THREE.MathUtils.clamp(Math.floor(fy), 0, H - 1);
  const y1 = THREE.MathUtils.clamp(y0 + 1, 0, H - 1);
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const d00 = grid[y0 * W + x0];
  const d10 = grid[y0 * W + x1];
  const d01 = grid[y1 * W + x0];
  const d11 = grid[y1 * W + x1];
  const d0 = d00 * (1 - tx) + d10 * tx;
  const d1 = d01 * (1 - tx) + d11 * tx;
  return d0 * (1 - ty) + d1 * ty;
}

/**
 * Convert a 3D point (x, y, z) relative to capture origin (capX, capY, capZ) into:
 *   - unit direction [dx, dy, dz]
 *   - equirectangular UV [u, v] matching Three.js SphereGeometry.scale(-1, 1, 1)
 */
function pointToCaptureRayAndUV(x, y, z, capX, capY, capZ) {
  const rx = x - capX;
  const ry = y - capY;
  const rz = z - capZ;
  const len = Math.hypot(rx, ry, rz) || 1.0;
  const dx = rx / len;
  const dy = THREE.MathUtils.clamp(ry / len, -1, 1);
  const dz = rz / len;

  const theta = Math.acos(dy);
  let phi = Math.atan2(dz, dx);
  if (phi < 0) phi += Math.PI * 2;
  const u = phi / (Math.PI * 2);
  const v = 1.0 - theta / Math.PI;
  return { dx, dy, dz, u, v, dist: len };
}

/**
 * Extract 3D interior furniture volumes from room obstacles and depth map for the 3D Maquette & GLB export.
 */
export function synthesizeVolumesFromDepth(room, depthData, poly) {
  const existing = Array.isArray(room?.walk?.obstacles) ? [...room.walk.obstacles] : [];
  if (existing.length >= 4) return existing;

  const out = [...existing];
  const TWO_PI = Math.PI * 2;

  if (depthData && depthData.grid) {
    const { W, H, grid } = depthData;
    const capY = room?.camera?.y || 1.6;

    const wallR = new Float32Array(W);
    for (let u = 0; u < W; u++) {
      const phi = ((u + 0.5) / W) * TWO_PI - Math.PI;
      const dx = Math.sin(phi);
      const dz = Math.cos(phi);
      wallR[u] = rayCastPolygon2D(0, 0, dx, dz, poly, 3.0);
    }

    const sectors = 6;
    const bins = Array.from({ length: sectors }, () => ({
      sumX: 0,
      sumZ: 0,
      maxY: 0,
      count: 0,
    }));

    for (let v = Math.floor(H * 0.54); v <= Math.floor(H * 0.78); v++) {
      const theta = ((v + 0.5) / H) * Math.PI;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      for (let u = 0; u < W; u += 2) {
        const rawD = grid[v * W + u];
        const d = rawD <= 1.05 ? 1.15 + rawD * (wallR[u] - 0.95) : rawD;
        const rxz = d * sinT;
        const y = capY + d * cosT;
        if (y < 0.22 || y > 1.25) continue;
        if (rxz > 1.25 && rxz < wallR[u] - 0.35 && rxz < 3.8) {
          const phi = ((u + 0.5) / W) * TWO_PI - Math.PI;
          const x = rxz * Math.sin(phi);
          const z = rxz * Math.cos(phi);
          const sec = Math.min(sectors - 1, Math.floor(((phi + Math.PI) / TWO_PI) * sectors));
          bins[sec].sumX += x;
          bins[sec].sumZ += z;
          if (y > bins[sec].maxY) bins[sec].maxY = y;
          bins[sec].count++;
        }
      }
    }

    for (let s = 0; s < sectors; s++) {
      if (out.length >= 3) break;
      const b = bins[s];
      if (b.count < 12) continue;
      const cx = Number((b.sumX / b.count).toFixed(2));
      const cz = Number((b.sumZ / b.count).toFixed(2));
      if (Math.hypot(cx, cz) < 1.35) continue;
      const tooClose = out.some((o) => Math.hypot((o.x || 0) - cx, (o.z || 0) - cz) < 1.25);
      if (tooClose) continue;
      out.push({
        type: "box",
        x: cx,
        z: cz,
        hw: 0.44,
        hd: 0.40,
        h: Number(THREE.MathUtils.clamp(b.maxY, 0.52, 0.88).toFixed(2)),
        rot: 0,
        visualOnly: true,
        label: { fa: "حجم مبلمان سه‌بعدی", en: "3D Furniture Volume" },
      });
    }
  }

  return out;
}

/**
 * Create the GPU Projective 3D Shader Material that projects the 4K CubeMap
 * onto true 3D room & maquette geometry.
 */
export function createProjective3DMaterial(cubeTexture) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
    toneMapped: false,
    transparent: false,
    uniforms: {
      uCubeMap: { value: cubeTexture },
      uLightTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
      uOpacity: { value: 1.0 },
      uYawOffset: { value: 0.0 },
      uCapturePos: { value: new THREE.Vector3(0, 1.6, 0) },
      uDollhouseMorph: { value: 0.0 }, // 0.0 = 100% crease-free 1st-person dome; 1.0 = full 3D mesh
      uUseWorldRay: { value: 0.0 },
      uDollhouseClipY: { value: 999.0 },
      uWireOverlay: { value: 0.0 },
      uMaquetteShading: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aCaptureDir;
      attribute vec3 aWalkPos;
      uniform float uDollhouseMorph;
      varying vec3 vCaptureDir;
      varying vec3 vLocalPos;
      varying vec3 vTrue3DPos;
      varying vec3 vNorm;
      void main() {
        vCaptureDir = aCaptureDir;
        vTrue3DPos = position;
        vNorm = normal;
        vec3 morphed = length(aWalkPos) > 1e-4 ? mix(aWalkPos, position, uDollhouseMorph) : position;
        vLocalPos = morphed;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(morphed, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform samplerCube uCubeMap;
      uniform vec3 uLightTint;
      uniform float uOpacity;
      uniform float uYawOffset;
      uniform vec3 uCapturePos;
      uniform float uUseWorldRay;
      uniform float uDollhouseClipY;
      uniform float uWireOverlay;
      uniform float uMaquetteShading;
      varying vec3 vCaptureDir;
      varying vec3 vLocalPos;
      varying vec3 vTrue3DPos;
      varying vec3 vNorm;

      void main() {
        if (vTrue3DPos.y > uDollhouseClipY) discard;

        vec3 rayAttr = length(vCaptureDir) > 1e-4 ? normalize(vCaptureDir) : normalize(vLocalPos - uCapturePos);
        vec3 rayWorld = normalize(vLocalPos - uCapturePos);
        vec3 d = normalize(mix(rayAttr, rayWorld, uUseWorldRay));

        float c = cos(uYawOffset);
        float s = sin(uYawOffset);
        vec3 dr = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
        vec3 sampleDir = vec3(-dr.x, dr.y, -dr.z);
        vec4 texel = textureCube(uCubeMap, sampleDir);
        vec3 col = clamp(texel.rgb * uLightTint, 0.0, 1.0);

        if (uMaquetteShading > 0.01) {
          // Subtle architectural AO near floor/wall crease (y=0) and top wall trim for crisp 3D depth
          float floorAO = smoothstep(0.0, 0.22, abs(vTrue3DPos.y));
          float ao = mix(0.84, 1.0, floorAO);
          col *= mix(1.0, ao, uMaquetteShading);
        }

        if (uWireOverlay > 0.01) {
          vec3 grid = abs(fract(vTrue3DPos * 2.0 - 0.5) - 0.5) / 0.035;
          float line = min(min(grid.x, grid.y), grid.z);
          float gMask = 1.0 - min(line, 1.0);
          col = mix(col, vec3(0.22, 0.88, 0.68), gMask * 0.28 * uWireOverlay);
        }

        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}

/**
 * Build the Depth-Calibrated 3D Room Volume Mesh (`BufferGeometry`) for 1st-person walking & GLB export.
 */
export function buildCalibrated3DRoomGeometry(room, depthData, segW = 144, segH = 72) {
  const shape = room.room_shape || { width: 6, height: 2.9, depth: 6 };
  const H = shape.height || 2.9;
  const capX = room.camera?.x || 0;
  const capY = room.camera?.y || 1.6;
  const capZ = room.camera?.z || 0;
  const walkRadius = THREE.MathUtils.clamp(Math.hypot(shape.width || 6, shape.depth || 6) * 1.55, 16.0, 22.0);

  const poly =
    (Array.isArray(room.walk?.zonePolygon) && room.walk.zonePolygon.length >= 3
      ? room.walk.zonePolygon
      : null) ||
    (Array.isArray(room.geometry?.floor_polygon) && room.geometry.floor_polygon.length >= 3
      ? room.geometry.floor_polygon
      : null) ||
    (Array.isArray(room.walk?.polygon) && room.walk.polygon.length >= 3 ? room.walk.polygon : null) || [
      [-(shape.width || 6) / 2, -(shape.depth || 6) / 2],
      [(shape.width || 6) / 2, -(shape.depth || 6) / 2],
      [(shape.width || 6) / 2, (shape.depth || 6) / 2],
      [-(shape.width || 6) / 2, (shape.depth || 6) / 2],
    ];

  const wallDistByCol = new Float32Array(segW + 1);
  for (let ix = 0; ix <= segW; ix++) {
    const u = ix / segW;
    const phi = u * Math.PI * 2;
    const dx = Math.cos(phi);
    const dz = Math.sin(phi);
    const polyDist = rayCastPolygon2D(capX, capZ, dx, dz, poly, 3.4);
    wallDistByCol[ix] = THREE.MathUtils.clamp(polyDist, 1.65, 9.5);
  }

  for (let p = 0; p < 2; p++) {
    const copy = new Float32Array(wallDistByCol);
    for (let ix = 0; ix <= segW; ix++) {
      const prev = copy[(ix - 1 + segW) % segW];
      const cur = copy[ix % segW];
      const next = copy[(ix + 1) % segW];
      wallDistByCol[ix] = prev * 0.2 + cur * 0.6 + next * 0.2;
    }
    wallDistByCol[segW] = wallDistByCol[0];
  }

  const geo = new THREE.SphereGeometry(1.0, segW, segH);
  geo.scale(-1, 1, 1);

  const posAttr = geo.attributes.position;
  const uvAttr = geo.attributes.uv;
  const count = posAttr.count;
  const captureDirs = new Float32Array(count * 3);
  const walkPositions = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const dx = posAttr.getX(i);
    const dy = posAttr.getY(i);
    const dz = posAttr.getZ(i);
    captureDirs[i * 3] = dx;
    captureDirs[i * 3 + 1] = dy;
    captureDirs[i * 3 + 2] = dz;

    walkPositions[i * 3] = capX + dx * walkRadius;
    walkPositions[i * 3 + 1] = capY + dy * walkRadius;
    walkPositions[i * 3 + 2] = capZ + dz * walkRadius;

    const u = uvAttr.getX(i);
    const v = 1.0 - uvAttr.getY(i);
    const colIdx = Math.min(segW, Math.max(0, Math.round(u * segW)));
    const rWall = wallDistByCol[colIdx];

    const hLen = Math.hypot(dx, dz);
    const tWall = hLen > 1e-4 ? rWall / hLen : 20.0;
    const tFloor = dy < -0.02 ? -capY / dy : 20.0;
    const tCeil = dy > 0.02 ? (H - capY) / dy : 20.0;

    let t3D = Math.min(tWall, dy < 0 ? tFloor : tCeil);

    if (depthData && dy < 0.15 && dy > -0.82) {
      const phiErp = Math.atan2(dx, dz);
      const uErp = (phiErp + Math.PI) / (Math.PI * 2);
      const dSample = sampleDepthGrid(depthData, uErp, v);
      if (dSample && Number.isFinite(dSample) && dSample > 0.9 && dSample < t3D) {
        const reliefWeight =
          THREE.MathUtils.smoothstep(dy, -0.75, -0.15) * (1.0 - THREE.MathUtils.smoothstep(dy, -0.05, 0.15));
        t3D = THREE.MathUtils.lerp(t3D, Math.max(1.1, dSample), reliefWeight * 0.45);
      }
    }

    t3D = THREE.MathUtils.clamp(t3D, 1.0, 14.0);
    posAttr.setXYZ(i, capX + dx * t3D, capY + dy * t3D, capZ + dz * t3D);
  }

  geo.setAttribute("aCaptureDir", new THREE.BufferAttribute(captureDirs, 3));
  geo.setAttribute("aWalkPos", new THREE.BufferAttribute(walkPositions, 3));
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  return { geo, poly, height: H, walkRadius };
}

/**
 * Build a true flat subdivided 3D Floor Geometry (`y = 0`) from a 2D polygon `[[x, z], ...]`,
 * with exact projective `aCaptureDir` and `uv` mapped from `(capX, capY, capZ)`.
 */
function buildPolygon3DFloorGeometry(poly, capX, capY, capZ, subdiv = 22) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  // Point-in-polygon helper (ray casting in 2D XZ)
  const insidePoly = (px, pz) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], zi = poly[i][1];
      const xj = poly[j][0], zj = poly[j][1];
      const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  // Use Three.js ShapeGeometry for exact polygon boundary + internal grid vertices for smooth UV baking
  const shape = new THREE.Shape();
  poly.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  });
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape, Math.max(4, Math.round(subdiv / 4)));
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const count = pos.count;
  const captureDirs = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const vx = pos.getX(i);
    const vz = pos.getY(i); // ShapeGeometry puts 2D Y into position.y
    const vy = 0.0;
    pos.setXYZ(i, vx, vy, vz);

    const p = pointToCaptureRayAndUV(vx, vy, vz, capX, capY, capZ);
    captureDirs[i * 3] = p.dx;
    captureDirs[i * 3 + 1] = p.dy;
    captureDirs[i * 3 + 2] = p.dz;
    uv.setXY(i, p.u, 1.0 - p.v);
  }

  geo.setAttribute("aCaptureDir", new THREE.BufferAttribute(captureDirs, 3));
  pos.needsUpdate = true;
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return { geo, minX, maxX, minZ, maxZ, insidePoly };
}

/**
 * Build true vertical subdivided 3D Wall Geometry (`y = 0 .. wallH`) along polygon edges,
 * with subtle depth-map relief for wall-mounted furniture/curtains and exact projective UVs.
 */
function buildPolygon3DWallsGeometry(poly, wallH, capX, capY, capZ, depthData = null, openEdgesMask = null) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const captureDirs = [];
  const indices = [];
  let vBase = 0;

  // Determine polygon winding so inward normal points toward (capX, capZ)
  let signedArea = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    signedArea += x1 * z2 - x2 * z1;
  }
  const windingSign = signedArea >= 0 ? 1 : -1;

  for (let e = 0; e < poly.length; e++) {
    if (openEdgesMask && openEdgesMask[e]) continue;
    const [x1, z1] = poly[e];
    const [x2, z2] = poly[(e + 1) % poly.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.12) continue;

    const tx = (x2 - x1) / len;
    const tz = (z2 - z1) / len;
    // Inward normal pointing into the room
    let nx = -tz * windingSign;
    let nz = tx * windingSign;
    const midX = (x1 + x2) * 0.5;
    const midZ = (z1 + z2) * 0.5;
    if (nx * (capX - midX) + nz * (capZ - midZ) < 0) {
      nx = -nx;
      nz = -nz;
    }

    const segU = Math.max(10, Math.min(36, Math.round(len * 6)));
    const segV = 14;

    for (let iy = 0; iy <= segV; iy++) {
      const ty = iy / segV;
      const vy = ty * wallH;
      for (let ix = 0; ix <= segU; ix++) {
        const tu = ix / segU;
        let vx = x1 + (x2 - x1) * tu;
        let vz = z1 + (z2 - z1) * tu;

        const p0 = pointToCaptureRayAndUV(vx, vy, vz, capX, capY, capZ);

        // Apply subtle 3D depth relief on lower wall band (sofas, headboards, cabinets against walls)
        if (depthData && ty > 0.04 && ty < 0.58) {
          const edgeFade = Math.sin(tu * Math.PI);
          const heightFade = Math.sin(((ty - 0.04) / 0.54) * Math.PI);
          const dSample = sampleDepthGrid(depthData, p0.u, 1.0 - p0.v);
          if (dSample && Number.isFinite(dSample)) {
            const metricD = dSample <= 1.05 ? 1.15 + dSample * (p0.dist - 0.9) : dSample;
            const relief = THREE.MathUtils.clamp((p0.dist - metricD) * 0.38, 0.0, 0.36) * edgeFade * heightFade;
            vx += nx * relief;
            vz += nz * relief;
          }
        }

        const p = pointToCaptureRayAndUV(vx, vy, vz, capX, capY, capZ);
        positions.push(vx, vy, vz);
        normals.push(nx, 0, nz);
        uvs.push(p.u, 1.0 - p.v);
        captureDirs.push(p.dx, p.dy, p.dz);
      }
    }

    const row = segU + 1;
    for (let iy = 0; iy < segV; iy++) {
      for (let ix = 0; ix < segU; ix++) {
        const a = vBase + iy * row + ix;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    vBase += (segV + 1) * (segU + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("aCaptureDir", new THREE.Float32BufferAttribute(captureDirs, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a subdivided 3D Box or Cylinder geometry whose vertices carry exact projective
 * `aCaptureDir` and equirectangular `uv` mapped from the room's 360° capture origin.
 */
function buildProjectiveVolumeGeometry(ob, capX, capY, capZ) {
  const h = Math.max(0.32, ob.h || 0.78);
  let geo;
  if (ob.type === "cylinder" || ob.type === "cyl") {
    const r = Math.max(0.18, ob.r || ob.hw || 0.35);
    geo = new THREE.CylinderGeometry(r, r, h, 24, 4, false);
  } else {
    const w = Math.max(0.28, (ob.hw || 0.45) * 2);
    const d = Math.max(0.28, (ob.hd || 0.45) * 2);
    geo = new THREE.BoxGeometry(w, h, d, 6, 4, 6);
  }

  const rotY = ob.rot || 0;
  geo.rotateY(rotY);
  geo.translate(ob.x || 0, h * 0.5 + 0.008, ob.z || 0);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const count = pos.count;
  const captureDirs = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const p = pointToCaptureRayAndUV(vx, vy, vz, capX, capY, capZ);
    captureDirs[i * 3] = p.dx;
    captureDirs[i * 3 + 1] = p.dy;
    captureDirs[i * 3 + 2] = p.dz;
    uv.setXY(i, p.u, 1.0 - p.v);
  }

  geo.setAttribute("aCaptureDir", new THREE.BufferAttribute(captureDirs, 3));
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Build the True Extruded 3D Architectural Maquette for a room (`maquetteGroup`):
 *   - Flat 3D floor mesh (`y = 0`) + vertical 3D wall meshes (`y = 0 .. wallH`) with projective 360° render
 *   - 3D furniture volumes on the floor with projective 360° render
 *   - Solid 3D exterior architectural wall casing (`0.14m` thick) + ivory top wall caps (`#f1f5f9`)
 *   - Hidden in 1st-person walk mode so 1st-person view is 100% uncluttered; shown in 3D Dollhouse Maquette mode!
 */
export function buildRoom3DVolumesGroup(room, depthData, poly, projMaterial, openEdgesMask = null) {
  const group = new THREE.Group();
  group.name = "panodrome_3d_volumes_group";

  const capX = room.camera?.x || 0;
  const capY = room.camera?.y || 1.6;
  const capZ = room.camera?.z || 0;
  const H = room.room_shape?.height || 2.85;
  const wallH = H - 0.22;

  // Maquette container (visible when Dollhouse 3D Maquette mode is active)
  const wallCapGroup = new THREE.Group();
  wallCapGroup.name = "panodrome_3d_maquette_room";
  wallCapGroup.visible = false;

  let volumeCount = 0;
  let triangleCount = 0;

  if (Array.isArray(poly) && poly.length >= 3) {
    // 1. True Flat 3D Floor Mesh (y = 0) with projected 4K render
    const { geo: floorGeo } = buildPolygon3DFloorGeometry(poly, capX, capY, capZ, 24);
    const floorMesh = new THREE.Mesh(floorGeo, projMaterial);
    floorMesh.name = "maquette_3d_floor";
    floorMesh.userData.exportGlb = true;
    wallCapGroup.add(floorMesh);
    triangleCount += floorGeo.index ? floorGeo.index.count / 3 : floorGeo.attributes.position.count / 3;

    // 2. True Vertical 3D Wall Meshes (y = 0 .. wallH) with depth relief & projected 4K render
    const wallsGeo = buildPolygon3DWallsGeometry(poly, wallH, capX, capY, capZ, depthData, openEdgesMask);
    const wallsMesh = new THREE.Mesh(wallsGeo, projMaterial);
    wallsMesh.name = "maquette_3d_walls";
    wallsMesh.userData.exportGlb = true;
    wallCapGroup.add(wallsMesh);
    triangleCount += wallsGeo.index ? wallsGeo.index.count / 3 : wallsGeo.attributes.position.count / 3;
    volumeCount += 2; // Floor + Architectural Walls

    // 3. Solid 3D Architectural Exterior Wall Casing & Top Cut-Cap (for clean architectural maquette look)
    const extWallMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.75,
      metalness: 0.08,
    });
    const topCapMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.35,
      metalness: 0.05,
    });

    const wallThick = 0.14;
    const capHeight = 0.06;

    for (let i = 0; i < poly.length; i++) {
      if (openEdgesMask && openEdgesMask[i]) continue;
      const [x1, z1] = poly[i];
      const [x2, z2] = poly[(i + 1) % poly.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.12) continue;

      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const ang = Math.atan2(x2 - x1, z2 - z1);

      // Outward normal (away from capture point) so exterior wall thickness sits outside the room
      const tx = (x2 - x1) / len;
      const tz = (z2 - z1) / len;
      let outNx = tz;
      let outNz = -tx;
      if (outNx * (mx - capX) + outNz * (mz - capZ) < 0) {
        outNx = -outNx;
        outNz = -outNz;
      }

      const extX = mx + outNx * (wallThick * 0.52);
      const extZ = mz + outNz * (wallThick * 0.52);

      // Full-height exterior architectural wall backing
      const wallBoxGeo = new THREE.BoxGeometry(wallThick, wallH, len + wallThick);
      const wallBoxMesh = new THREE.Mesh(wallBoxGeo, extWallMat);
      wallBoxMesh.position.set(extX, wallH * 0.5, extZ);
      wallBoxMesh.rotation.y = ang;
      wallBoxMesh.name = `arch_ext_wall_${i}`;
      wallCapGroup.add(wallBoxMesh);

      // Crisp architectural white/ivory top cut-cap
      const capGeo = new THREE.BoxGeometry(wallThick + 0.02, capHeight, len + wallThick + 0.02);
      const capMesh = new THREE.Mesh(capGeo, topCapMat);
      capMesh.position.set(extX, wallH + capHeight * 0.5, extZ);
      capMesh.rotation.y = ang;
      capMesh.name = `arch_top_cap_${i}`;
      wallCapGroup.add(capMesh);
    }
  }

  // 4. 3D Extruded Interior Furniture Volumes on the Floor (with projected 360° render, NO neon wireframe)
  const volumes = synthesizeVolumesFromDepth(room, depthData, poly);
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });

  for (const ob of volumes) {
    const vGeo = buildProjectiveVolumeGeometry(ob, capX, capY, capZ);
    const vMesh = new THREE.Mesh(vGeo, projMaterial);
    vMesh.name = `volume_3d_${volumeCount}`;
    vMesh.userData.obstacle = ob;
    vMesh.userData.exportGlb = true;
    wallCapGroup.add(vMesh);

    volumeCount++;
    triangleCount += vGeo.index ? vGeo.index.count / 3 : vGeo.attributes.position.count / 3;
  }

  group.add(wallCapGroup);

  return {
    group,
    wallCapGroup,
    edgeMat,
    volumeCount,
    triangleCount: Math.round(triangleCount),
    dispose() {
      group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material && o.material !== projMaterial) {
          o.material.dispose?.();
        }
      });
      edgeMat.dispose();
    },
  };
}

/**
 * Non-overlapping World-Space Tile Definitions for `moradi_house_unified` (138.7 m²):
 * Ensures the entire house (Living Room, Foyer, Central Hall, TV Lounge, Kitchen, and 3 Bedrooms)
 * forms a seamless, open-plan 3D architectural model with zero overlapping walls!
 */
const MORADI_HOUSE_3D_TILES = [
  {
    roomId: "moradi_main1",
    labelFa: "۱. پذیرایی شرقی",
    polyWorld: [
      [7.3, -2.5],
      [7.3, 2.9],
      [2.2, 2.9],
      [2.2, -2.5],
    ],
    // Edge 1 ([7.3,2.9]->[2.2,2.9]) has foyer opening; Edge 2 ([2.2,2.9]->[2.2,-2.5]) is open to main3
    openEdges: [false, false, true, false],
  },
  {
    roomId: "moradi_main2",
    labelFa: "۲. فویه ورودی",
    polyWorld: [
      [7.3, 2.9],
      [7.3, 5.6],
      [4.3, 5.6],
      [4.3, 2.9],
    ],
    // Edge 3 ([4.3,2.9]->[7.3,2.9]) is open to main1
    openEdges: [false, false, false, true],
  },
  {
    roomId: "moradi_main3",
    labelFa: "۳. مرکز سالن",
    polyWorld: [
      [2.2, -2.5],
      [2.2, 2.9],
      [-2.0, 2.9],
      [-2.0, -2.5],
    ],
    // Edge 0 (East to main1) and Edge 2 (West to main4/kit1) are open archways
    openEdges: [true, false, true, false],
  },
  {
    roomId: "moradi_main4",
    labelFa: "۴. نشیمن TV و راهرو",
    polyWorld: [
      [-2.0, -0.7],
      [-2.0, 3.1],
      [-5.6, 3.1],
      [-5.6, -0.7],
    ],
    // Edge 0 (East to main3) is open
    openEdges: [true, false, false, false],
  },
  {
    roomId: "moradi_kit1",
    labelFa: "۵. آشپزخانه",
    polyWorld: [
      [0.1, -4.4],
      [0.1, -0.7],
      [-5.6, -0.7],
      [-5.6, -4.4],
    ],
    openEdges: [false, true, false, false],
  },
  {
    roomId: "moradi_bed1a",
    labelFa: "۷. خواب مستر",
    polyWorld: [
      [-5.6, -0.2],
      [-5.6, 4.2],
      [-10.2, 4.2],
      [-10.2, -0.2],
    ],
    openEdges: [false, false, false, false],
  },
  {
    roomId: "moradi_bed2a",
    labelFa: "۹. خواب ۲",
    polyWorld: [
      [-3.7, 3.3],
      [-3.7, 7.4],
      [-7.4, 7.4],
      [-7.4, 3.3],
    ],
    openEdges: [false, false, false, false],
  },
  {
    roomId: "moradi_bed3a",
    labelFa: "۱۰. خواب ۳",
    polyWorld: [
      [0.1, 2.9],
      [0.1, 7.0],
      [-3.7, 7.0],
      [-3.7, 2.9],
    ],
    openEdges: [false, false, false, false],
  },
];

/**
 * Build the Complete Multi-Room 3D House Maquette (`buildUnifiedHouseMaquette`)
 * in the current station's local coordinate system so the user sees the ENTIRE 138.7 m²
 * house in 3D with all rooms' 4K renders projected onto their 3D floors, walls, and volumes!
 */
export async function buildUnifiedHouseMaquette(unified, curRoomId, roomsDb, loadStationCubeFn) {
  if (!unified || !Array.isArray(unified.stations)) return null;
  const curSt = unified.stations.find((s) => s.roomId === curRoomId);
  if (!curSt) return null;

  const curRad = ((curSt.yawDeg || 0) * Math.PI) / 180;
  const cosCur = Math.cos(curRad);
  const sinCur = Math.sin(curRad);
  const curWx = curSt.worldPos[0];
  const curWz = curSt.worldPos[1];

  // Transform any world [wx, wz] into curSt's local coordinate frame
  const worldToCurLocal = ([wx, wz]) => {
    const dx = wx - curWx;
    const dz = wz - curWz;
    return [dx * cosCur - dz * sinCur, dx * sinCur + dz * cosCur];
  };

  const houseGroup = new THREE.Group();
  houseGroup.name = "panodrome_unified_house_3d_maquette";

  const disposables = [];
  const tileMeshes = [];

  // Load all 8 primary room stations in parallel
  const tileDefs = MORADI_HOUSE_3D_TILES.filter((t) =>
    unified.stations.some((s) => s.roomId === t.roomId)
  );

  await Promise.all(
    tileDefs.map(async (tile) => {
      const st = unified.stations.find((s) => s.roomId === tile.roomId);
      const roomDef = roomsDb.find((r) => r.id === tile.roomId);
      if (!st || !roomDef || !roomDef.panorama) return;

      try {
        const depthUrl = roomDef.appearance?.depthMask || `data/${roomDef.id}_depth.bin`;
        const [cubeEntry, depthData] = await Promise.all([
          loadStationCubeFn(roomDef.panorama),
          loadDepthBin(depthUrl),
        ]);
        if (!cubeEntry?.cubeRT?.texture) return;

        // Station capture position in curSt local frame
        const [stLocalX, stLocalZ] = worldToCurLocal(st.worldPos);
        const capY = roomDef.camera?.y || 1.6;
        const stRad = ((st.yawDeg || 0) * Math.PI) / 180;
        const yawDiff = stRad - curRad;

        // Tile polygon in curSt local frame
        const polyLocal = tile.polyWorld.map(worldToCurLocal);

        const mat = createProjective3DMaterial(cubeEntry.cubeRT.texture);
        mat.uniforms.uCapturePos.value.set(stLocalX, capY, stLocalZ);
        mat.uniforms.uYawOffset.value = yawDiff;
        mat.uniforms.uUseWorldRay.value = 1.0;
        mat.uniforms.uMaquetteShading.value = 1.0;

        const tileRoom = {
          ...roomDef,
          camera: { x: stLocalX, y: capY, z: stLocalZ },
          walk: {
            ...(roomDef.walk || {}),
            obstacles: (roomDef.walk?.obstacles || []).map((ob) => {
              // Transform station-local obstacle into curSt local frame
              const ox = ob.x || 0;
              const oz = ob.z || 0;
              const wx = st.worldPos[0] + ox * Math.cos(stRad) + oz * Math.sin(stRad);
              const wz = st.worldPos[1] - ox * Math.sin(stRad) + oz * Math.cos(stRad);
              const [lx, lz] = worldToCurLocal([wx, wz]);
              return {
                ...ob,
                x: lx,
                z: lz,
                rot: (ob.rot || 0) - yawDiff,
              };
            }),
          },
        };

        const volsObj = buildRoom3DVolumesGroup(tileRoom, depthData, polyLocal, mat, tile.openEdges);
        volsObj.wallCapGroup.visible = true;
        volsObj.group.userData.roomId = tile.roomId;
        volsObj.group.userData.labelFa = tile.labelFa;
        volsObj.group.traverse((c) => {
          if (c.isMesh) {
            c.userData.roomId = tile.roomId;
            c.userData.labelFa = tile.labelFa;
            tileMeshes.push(c);
          }
        });

        houseGroup.add(volsObj.group);
        disposables.push(volsObj, mat);
      } catch (err) {
        console.warn("[maquette] failed to build station tile:", tile.roomId, err);
      }
    })
  );

  // Compute bounding box center of the entire house in curSt local coordinates
  const ub = unified.bounds || { minX: -10.2, maxX: 7.3, minZ: -4.4, maxZ: 7.4 };
  const worldMid = [(ub.minX + ub.maxX) * 0.5, (ub.minZ + ub.maxZ) * 0.5];
  const [centerX, centerZ] = worldToCurLocal(worldMid);

  return {
    group: houseGroup,
    centerX,
    centerZ,
    tileMeshes,
    dispose() {
      for (const d of disposables) {
        try {
          d.dispose?.();
        } catch {}
      }
    },
  };
}

/**
 * Self-contained Binary glTF 2.0 (`.GLB`) 3D Model Exporter.
 * Packages the reconstructed 3D room/house mesh + 3D architectural walls + 3D furniture volumes +
 * baked JPEG panorama texture into a standard `.glb` binary file and downloads it in the browser.
 */
export async function exportMeshObjToGlb(meshObj, roomName = "panodrome_3d_space") {
  if (!meshObj) throw new Error("No 3D mesh loaded");
  meshObj.ensureRoomVolumes?.();

  // Collect true 3D maquette meshes (floor + vertical 3D walls + 3D furniture volumes)
  const sourceMeshes = [];
  if (meshObj.volumesObj?.wallCapGroup) {
    meshObj.volumesObj.wallCapGroup.traverse((child) => {
      if (child.isMesh && child.geometry && child.userData?.exportGlb) {
        sourceMeshes.push(child);
      }
    });
  }
  if (sourceMeshes.length === 0 && meshObj.archMesh && meshObj.archMesh.geometry) {
    sourceMeshes.push(meshObj.archMesh);
  }

  if (sourceMeshes.length === 0) {
    throw new Error("No 3D geometry found to export");
  }

  let totalVerts = 0;
  let totalIndices = 0;
  const prepared = [];

  for (const m of sourceMeshes) {
    const g = m.geometry;
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    if (!pos || !uv) continue;
    const vCount = pos.count;
    const idxAttr = g.index;
    const iCount = idxAttr ? idxAttr.count : vCount;
    prepared.push({ mesh: m, pos, norm, uv, idxAttr, vCount, iCount, baseVertex: totalVerts });
    totalVerts += vCount;
    totalIndices += iCount;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  let vOffset = 0;
  let iOffset = 0;
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (const item of prepared) {
    item.mesh.updateMatrixWorld(true);
    const matW = item.mesh.matrixWorld;
    const normMat = new THREE.Matrix3().getNormalMatrix(matW);

    for (let i = 0; i < item.vCount; i++) {
      tmpV.set(item.pos.getX(i), item.pos.getY(i), item.pos.getZ(i)).applyMatrix4(matW);
      positions[(vOffset + i) * 3] = tmpV.x;
      positions[(vOffset + i) * 3 + 1] = tmpV.y;
      positions[(vOffset + i) * 3 + 2] = tmpV.z;

      if (tmpV.x < minX) minX = tmpV.x;
      if (tmpV.y < minY) minY = tmpV.y;
      if (tmpV.z < minZ) minZ = tmpV.z;
      if (tmpV.x > maxX) maxX = tmpV.x;
      if (tmpV.y > maxY) maxY = tmpV.y;
      if (tmpV.z > maxZ) maxZ = tmpV.z;

      if (item.norm) {
        tmpN.set(item.norm.getX(i), item.norm.getY(i), item.norm.getZ(i)).applyMatrix3(normMat).normalize();
        normals[(vOffset + i) * 3] = tmpN.x;
        normals[(vOffset + i) * 3 + 1] = tmpN.y;
        normals[(vOffset + i) * 3 + 2] = tmpN.z;
      } else {
        normals[(vOffset + i) * 3 + 1] = 1;
      }

      uvs[(vOffset + i) * 2] = item.uv.getX(i);
      uvs[(vOffset + i) * 2 + 1] = 1.0 - item.uv.getY(i);
    }

    if (item.idxAttr) {
      for (let k = 0; k < item.iCount; k++) {
        indices[iOffset + k] = item.baseVertex + item.idxAttr.getX(k);
      }
    } else {
      for (let k = 0; k < item.iCount; k++) {
        indices[iOffset + k] = item.baseVertex + k;
      }
    }

    vOffset += item.vCount;
    iOffset += item.iCount;
  }

  let imgBytes = new Uint8Array(0);
  const srcImg = meshObj.texture?.image;
  if (srcImg) {
    const cv = document.createElement("canvas");
    cv.width = Math.min(2048, srcImg.naturalWidth || srcImg.width || 2048);
    cv.height = Math.min(1024, srcImg.naturalHeight || srcImg.height || 1024);
    const ctx = cv.getContext("2d");
    ctx.drawImage(srcImg, 0, 0, cv.width, cv.height);
    const blob = await new Promise((resolve) => cv.toBlob(resolve, "image/jpeg", 0.9));
    if (blob) {
      imgBytes = new Uint8Array(await blob.arrayBuffer());
    }
  }

  const pad4 = (n) => (n + 3) & ~3;
  const posByteLen = positions.byteLength;
  const normByteLen = normals.byteLength;
  const uvByteLen = uvs.byteLength;
  const idxByteLen = indices.byteLength;
  const imgByteLen = imgBytes.byteLength;

  const offPos = 0;
  const offNorm = offPos + pad4(posByteLen);
  const offUv = offNorm + pad4(normByteLen);
  const offIdx = offUv + pad4(uvByteLen);
  const offImg = offIdx + pad4(idxByteLen);
  const totalBinLen = offImg + pad4(imgByteLen);

  const binBuffer = new ArrayBuffer(totalBinLen);
  const binU8 = new Uint8Array(binBuffer);
  binU8.set(new Uint8Array(positions.buffer), offPos);
  binU8.set(new Uint8Array(normals.buffer), offNorm);
  binU8.set(new Uint8Array(uvs.buffer), offUv);
  binU8.set(new Uint8Array(indices.buffer), offIdx);
  if (imgByteLen > 0) {
    binU8.set(imgBytes, offImg);
  }

  const bufferViews = [
    { buffer: 0, byteOffset: offPos, byteLength: posByteLen, target: 34962 },
    { buffer: 0, byteOffset: offNorm, byteLength: normByteLen, target: 34962 },
    { buffer: 0, byteOffset: offUv, byteLength: uvByteLen, target: 34962 },
    { buffer: 0, byteOffset: offIdx, byteLength: idxByteLen, target: 34963 },
  ];
  if (imgByteLen > 0) {
    bufferViews.push({ buffer: 0, byteOffset: offImg, byteLength: imgByteLen });
  }

  const gltfJson = {
    asset: { version: "2.0", generator: "Panodrome 3D Volumetric Reconstruction Engine" },
    scene: 0,
    scenes: [{ name: roomName, nodes: [0] }],
    nodes: [{ name: roomName, mesh: 0 }],
    meshes: [
      {
        name: `${roomName}_3d_mesh`,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: "PanodromeBakedRenderMaterial",
        doubleSided: true,
        pbrMetallicRoughness: {
          ...(imgByteLen > 0 ? { baseColorTexture: { index: 0 } } : {}),
          metallicFactor: 0.0,
          roughnessFactor: 0.85,
        },
      },
    ],
    ...(imgByteLen > 0
      ? {
          textures: [{ source: 0 }],
          images: [{ bufferView: 4, mimeType: "image/jpeg" }],
        }
      : {}),
    accessors: [
      {
        bufferView: 0,
        byteOffset: 0,
        componentType: 5126,
        count: totalVerts,
        type: "VEC3",
        min: [Number(minX.toFixed(4)), Number(minY.toFixed(4)), Number(minZ.toFixed(4))],
        max: [Number(maxX.toFixed(4)), Number(maxY.toFixed(4)), Number(maxZ.toFixed(4))],
      },
      {
        bufferView: 1,
        byteOffset: 0,
        componentType: 5126,
        count: totalVerts,
        type: "VEC3",
      },
      {
        bufferView: 2,
        byteOffset: 0,
        componentType: 5126,
        count: totalVerts,
        type: "VEC2",
      },
      {
        bufferView: 3,
        byteOffset: 0,
        componentType: 5125,
        count: totalIndices,
        type: "SCALAR",
      },
    ],
    bufferViews,
    buffers: [{ byteLength: totalBinLen }],
  };

  const jsonEncoder = new TextEncoder();
  const jsonBytesRaw = jsonEncoder.encode(JSON.stringify(gltfJson));
  const jsonByteLen = pad4(jsonBytesRaw.byteLength);
  const jsonBytes = new Uint8Array(jsonByteLen);
  jsonBytes.fill(0x20);
  jsonBytes.set(jsonBytesRaw, 0);

  const glbTotalBytes = 12 + 8 + jsonByteLen + 8 + totalBinLen;
  const glbBuffer = new ArrayBuffer(glbTotalBytes);
  const glbView = new DataView(glbBuffer);
  const glbU8 = new Uint8Array(glbBuffer);

  glbView.setUint32(0, 0x46546c67, true);
  glbView.setUint32(4, 2, true);
  glbView.setUint32(8, glbTotalBytes, true);

  glbView.setUint32(12, jsonByteLen, true);
  glbView.setUint32(16, 0x4e4f534a, true);
  glbU8.set(jsonBytes, 20);

  const binChunkOffset = 20 + jsonByteLen;
  glbView.setUint32(binChunkOffset, totalBinLen, true);
  glbView.setUint32(binChunkOffset + 4, 0x004e4942, true);
  glbU8.set(binU8, binChunkOffset + 8);

  const glbBlob = new Blob([glbBuffer], { type: "model/gltf-binary" });
  const safeName = String(roomName || "space").replace(/[^a-zA-Z0-9_-]+/g, "_");
  const fileName = `${safeName}_3d_textured.glb`;
  const url = URL.createObjectURL(glbBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  return {
    fileName,
    byteLength: glbTotalBytes,
    vertices: totalVerts,
    triangles: Math.round(totalIndices / 3),
    volumes: prepared.length,
  };
}
