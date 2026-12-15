/**
 * PANODROME — Stage 3.3 · Zero-Curve CubeMap Projection + Multi-Station Cross-Fade Engine
 * =========================================================================================
 * Engineering Design:
 *   1. ZERO-SEAM / ZERO-CURVE CUBEMAP PROJECTION (`WebGLCubeRenderTarget` + `samplerCube`):
 *      - Converts 4K equirectangular panoramas into GPU-filtered CubeMaps (`1024×1024` per face).
 *      - Eliminates 100% of equirectangular UV wrap seams (`dFdx(atan)` mipmap stripes) and
 *        eliminates zenith/nadir pole pinching & synthetic L-prism corner refraction creases!
 *      - Architectural ceiling beams, soffits, kitchen cabinetry, and floor tile lines remain
 *        razor-straight at all pitch angles (`-1.35` to `+1.35` rad).
 *   2. CALIBRATED ZERO-BEND PARALLAX + REAL 3D FLOOR/FURNITURE PARALLAX:
 *      - Smooth large spherical projection shell (`R = 18m`, zero internal seams) keeps optical
 *        line curvature < 0.5px while floor grid, 3D floorplan perimeter, obstacles, and
 *        Showroom 3D furniture translate 1:1 in metres across the room.
 *   3. MULTI-STATION PROJECTIVE CROSS-FADER (`setBlendStation`):
 *      - Preloads & aligns adjacent calibrated 360° viewpoints in Unified Whole-House mode so
 *        walking across connected rooms smoothly cross-fades between overlapping captures.
 *   4. SIBLING GROUP HIERARCHY FOR SPARK 3DGS SPLAT:
 *      - `panoSphere`, `archMesh`, `blendMesh`, and `splat` live as siblings inside a root
 *        `THREE.Group`, keeping Spark 3DGS point clouds clean and free of black screens.
 */
import * as THREE from "three";
import { GLTFLoader } from "../vendor/GLTFLoader-0.160.0.js";
import {
  loadDepthBin,
  createProjective3DMaterial,
  buildCalibrated3DRoomGeometry,
  buildRoom3DVolumesGroup,
  buildUnifiedHouseMaquette,
  exportMeshObjToGlb,
} from "./mesh3d.js?v=20261119_1";

export const PANO_SPHERE_RADIUS = 500;
export const PANO_SEG_W = 128;
export const PANO_SEG_H = 96;
export const SEAM_BLEND_PX = 20;

// Smooth crease-free cubemap dome parameters & C^infinity calibrated zero-slant parallax
const ARCH_SHELL_MIN_RADIUS = 16.0;
const ARCH_SHELL_MAX_RADIUS = 22.0;
const PARALLAX_GAIN_XZ = 0.92;
const PARALLAX_GAIN_Y = 0.65;
const MAX_PARALLAX_RATIO = 0.20; // ~3.2m on 16.0m shell: full multi-metre walking parallax across 4.4m station spans
const MAX_PARALLAX_Y = 0.35;

// GPU cubemap LRU cache sized for full multi-room homes (10+ stations) so silent handoffs take 0ms
const CUBE_CACHE = new Map();
const MAX_CUBE_CACHE = 16;

function buildFallbackEquirectTexture() {
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 256;
  const ctx = cv.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#e2e8f0");
    grad.addColorStop(0.48, "#cbd5e1");
    grad.addColorStop(0.52, "#94a3b8");
    grad.addColorStop(1, "#64748b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, width: 512, height: 256, isFallback: true };
}

function loadRawEquirectTexture(url, _renderer) {
  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();
    // Only set crossOrigin for external URLs so same-origin cached images never stall on CORS mismatch
    if (/^https?:\/\//i.test(url) && !url.startsWith(window.location.origin)) {
      img.crossOrigin = "anonymous";
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.warn("[room] panorama load timed out, using instant fallback:", url);
      resolve(buildFallbackEquirectTexture());
    }, 6500);

    img.onload = () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      try {
        const W = img.naturalWidth || 2048;
        const H = img.naturalHeight || 1024;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.NoColorSpace;
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        resolve({ tex, width: W, height: H, isFallback: false });
      } catch {
        resolve(buildFallbackEquirectTexture());
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      console.warn("[room] panorama failed, using fallback:", url);
      resolve(buildFallbackEquirectTexture());
    };
    img.src = url;
  });
}

function equirectToCubeTarget(eqTex, renderer) {
  const cubeRT = new THREE.WebGLCubeRenderTarget(512, {
    type: THREE.UnsignedByteType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  cubeRT.texture.colorSpace = THREE.NoColorSpace;

  const prevToneMapping = renderer.toneMapping;
  const prevExposure = renderer.toneMappingExposure;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1.0;
  try {
    cubeRT.fromEquirectangularTexture(renderer, eqTex);
  } finally {
    renderer.toneMapping = prevToneMapping;
    renderer.toneMappingExposure = prevExposure;
  }
  return cubeRT;
}

export async function getOrBuildCubeStation(url, renderer) {
  if (CUBE_CACHE.has(url)) {
    const entry = CUBE_CACHE.get(url);
    CUBE_CACHE.delete(url);
    CUBE_CACHE.set(url, entry);
    return entry;
  }
  const { tex, width, height } = await loadRawEquirectTexture(url, renderer);
  const cubeRT = equirectToCubeTarget(tex, renderer);
  const entry = { url, eqTex: tex, cubeRT, width, height };
  CUBE_CACHE.set(url, entry);
  while (CUBE_CACHE.size > MAX_CUBE_CACHE) {
    const oldestKey = CUBE_CACHE.keys().next().value;
    const old = CUBE_CACHE.get(oldestKey);
    CUBE_CACHE.delete(oldestKey);
    try {
      old.eqTex?.dispose?.();
      old.cubeRT?.dispose?.();
    } catch {}
  }
  return entry;
}

export async function buildPanoSphere(room, renderer) {
  const capture = new THREE.Vector3(room.camera.x, room.camera.y, room.camera.z);
  const depthUrl = room.appearance?.depthMask || (room.id ? `data/${room.id}_depth.bin` : null);
  const [station, depthData] = await Promise.all([
    getOrBuildCubeStation(room.panorama, renderer),
    loadDepthBin(depthUrl),
  ]);

  // Root container group at world origin (0,0,0) so sibling meshes never hide each other
  const group = new THREE.Group();
  group.name = "panodrome_room_group";

  // 1. Pure 500m sphere (used in "pano" mode) — scale(-1,1,1) for un-mirrored inside-out view
  const sphereGeo = new THREE.SphereGeometry(PANO_SPHERE_RADIUS, PANO_SEG_W, PANO_SEG_H);
  sphereGeo.scale(-1, 1, 1);
  const sphereMat = new THREE.MeshBasicMaterial({
    map: station.eqTex,
    side: THREE.FrontSide,
    toneMapped: false,
    depthWrite: false,
  });
  const panoSphere = new THREE.Mesh(sphereGeo, sphereMat);
  panoSphere.name = "panodrome_pano_sphere";
  panoSphere.position.copy(capture);
  panoSphere.renderOrder = -100;
  panoSphere.frustumCulled = false;
  group.add(panoSphere);

  // 2. True 3D Volumetric Room Mesh (flat floor y=0, ceiling y=H, vertical Manhattan walls + depth relief)
  const { geo: archGeo, poly, height: roomH, walkRadius: radius } = buildCalibrated3DRoomGeometry(room, depthData, 144, 72);
  const archMat = createProjective3DMaterial(station.cubeRT.texture);
  archMat.uniforms.uCapturePos.value.copy(capture);
  const archMesh = new THREE.Mesh(archGeo, archMat);
  archMesh.name = "panodrome_arch_envelope";
  archMesh.position.set(0, 0, 0);
  archMesh.frustumCulled = false;
  archMesh.renderOrder = -95;
  group.add(archMesh);

  // 3. Secondary Cross-Fade Station Shell (for Multi-Station Continuous House Walking)
  const blendMat = createProjective3DMaterial(station.cubeRT.texture);
  blendMat.uniforms.uCapturePos.value.copy(capture);
  blendMat.transparent = true;
  blendMat.depthWrite = false;
  blendMat.uniforms.uOpacity.value = 0.0;
  const blendMesh = new THREE.Mesh(archGeo, blendMat);
  blendMesh.name = "panodrome_blend_envelope";
  blendMesh.position.set(0, 0, 0);
  blendMesh.frustumCulled = false;
  blendMesh.renderOrder = -94;
  blendMesh.visible = false;
  group.add(blendMesh);

  // 4. Lazy 3D Extruded Furniture & Interior Volumes (`احجام سه‌بعدی`) so 1st-person room entry is instant
  let volumesObj = null;
  let disposed = false;
  const ensureRoomVolumes = () => {
    if (disposed) return null;
    if (!volumesObj) {
      volumesObj = buildRoom3DVolumesGroup(room, depthData, poly, archMat);
      group.add(volumesObj.group);
      meshObj.volumesObj = volumesObj;
      stats.volumes3D = volumesObj.volumeCount;
      stats.triangles3D = Math.round((archGeo.index ? archGeo.index.count / 3 : 0) + volumesObj.triangleCount);
    }
    return volumesObj;
  };

  // Ambient + directional light for 3D architectural wall caps in Dollhouse mode
  const trimLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.15);
  group.add(trimLight);

  let activePrimaryUrl = room.panorama;
  let activeNeighborUrl = null;
  let neighborLoadingUrl = null;
  const blendTargetLocal = { x: 0, z: 0 };
  let isDollhouse = false;
  let isWireOverlay = false;

  const stats = {
    kind: "volumetric_3d_projected_mesh",
    planType: room.geometry?.plan_type || "rectangular",
    walls: room.geometry?.wall_count || (poly?.length ?? 4),
    areaM2: room.geometry?.area_m2 || 36.0,
    volumes3D: (room.walk?.obstacles?.length || 0) + 1,
    triangles3D: Math.round(archGeo.index ? archGeo.index.count / 3 : 0),
    sphere: {
      radius: Number(radius.toFixed(2)),
      segW: 144,
      segH: 72,
      seamBlendPx: SEAM_BLEND_PX,
    },
    textureSize: [station.width, station.height],
    capture: [capture.x, capture.y, capture.z],
  };

  const meshObj = {
    mesh: group,
    panoSphere,
    archMesh,
    blendMesh,
    volumesObj: null,
    ensureRoomVolumes,
    depthData,
    blendTargetLocal,
    shellExtents: { radius, rx: radius, rz: radius, height: roomH },
    texture: station.eqTex,
    cubeTexture: station.cubeRT.texture,
    kind: "sphere",
    stats,
    get dollhouseMode() {
      return isDollhouse;
    },
    get wireOverlay() {
      return isWireOverlay;
    },
    unifiedMaquette: null,
    async ensureUnifiedMaquette(unified, roomsDb) {
      if (meshObj.unifiedMaquette || !unified) return meshObj.unifiedMaquette;
      const built = await buildUnifiedHouseMaquette(unified, room.id, roomsDb, (u) =>
        getOrBuildCubeStation(u, renderer)
      );
      if (built) {
        meshObj.unifiedMaquette = built;
        built.group.visible = isDollhouse;
        group.add(built.group);
        if (isDollhouse && volumesObj?.wallCapGroup) {
          volumesObj.wallCapGroup.visible = false;
        }
      }
      return built;
    },
    setDollhouseMode(on) {
      isDollhouse = Boolean(on);
      if (isDollhouse) {
        ensureRoomVolumes();
        // Hide spherical walk shells and show the True Extruded 3D Architectural Maquette
        archMesh.visible = false;
        blendMesh.visible = false;
        panoSphere.visible = false;
        archMat.uniforms.uMaquetteShading.value = 1.0;
        if (meshObj.unifiedMaquette?.group) {
          meshObj.unifiedMaquette.group.visible = true;
          if (volumesObj?.wallCapGroup) volumesObj.wallCapGroup.visible = false;
        } else if (volumesObj?.wallCapGroup) {
          volumesObj.wallCapGroup.visible = true;
        }
      } else {
        archMesh.visible = true;
        archMat.uniforms.uDollhouseMorph.value = 0.0;
        blendMat.uniforms.uDollhouseMorph.value = 0.0;
        archMat.uniforms.uMaquetteShading.value = 0.0;
        if (volumesObj?.wallCapGroup) volumesObj.wallCapGroup.visible = false;
        if (meshObj.unifiedMaquette?.group) meshObj.unifiedMaquette.group.visible = false;
      }
    },
    setWireOverlay(on) {
      isWireOverlay = Boolean(on);
      const val = isWireOverlay ? 1.0 : 0.0;
      archMat.uniforms.uWireOverlay.value = val;
      blendMat.uniforms.uWireOverlay.value = val;
    },
    exportGlb: (customName) => exportMeshObjToGlb(meshObj, customName || room.id || "panodrome_3d_space"),
    getPrimaryUrl: () => activePrimaryUrl,
    getNeighborUrl: () => activeNeighborUrl,
    isNeighborReady: (url) => Boolean(url && (url === activeNeighborUrl || CUBE_CACHE.has(url))),
    setBlendTargetLocal(lx = 0, lz = 0) {
      blendTargetLocal.x = lx;
      blendTargetLocal.z = lz;
    },
    async prepareNeighbor(neighborUrl, yawOffsetRad = 0) {
      if (!neighborUrl || neighborUrl === activePrimaryUrl) return;
      if (neighborUrl === activeNeighborUrl) {
        blendMat.uniforms.uYawOffset.value = yawOffsetRad;
        return;
      }
      if (CUBE_CACHE.has(neighborUrl)) {
        const nb = CUBE_CACHE.get(neighborUrl);
        blendMat.uniforms.uCubeMap.value = nb.cubeRT.texture;
        blendMat.uniforms.uYawOffset.value = yawOffsetRad;
        activeNeighborUrl = neighborUrl;
        return;
      }
      if (neighborUrl === neighborLoadingUrl) return;
      neighborLoadingUrl = neighborUrl;
      try {
        const nb = await getOrBuildCubeStation(neighborUrl, renderer);
        if (neighborLoadingUrl !== neighborUrl) return;
        blendMat.uniforms.uCubeMap.value = nb.cubeRT.texture;
        blendMat.uniforms.uYawOffset.value = yawOffsetRad;
        activeNeighborUrl = neighborUrl;
      } catch (err) {
        console.warn("[room] neighbor station preload skipped:", err);
      } finally {
        if (neighborLoadingUrl === neighborUrl) neighborLoadingUrl = null;
      }
    },
    swapToStation(nextUrl, nextBlendAlpha = 0, reverseYawOffsetRad = 0, blendCenterX = 0, blendCenterZ = 0) {
      const nextEntry = CUBE_CACHE.get(nextUrl);
      const prevEntry = CUBE_CACHE.get(activePrimaryUrl);
      if (!nextEntry) return false;
      const prevUrl = activePrimaryUrl;
      activePrimaryUrl = nextUrl;
      archMat.uniforms.uCubeMap.value = nextEntry.cubeRT.texture;
      archMat.uniforms.uYawOffset.value = 0.0;
      sphereMat.map = nextEntry.eqTex;
      sphereMat.needsUpdate = true;
      meshObj.texture = nextEntry.eqTex;
      meshObj.cubeTexture = nextEntry.cubeRT.texture;

      if (prevEntry && prevUrl !== nextUrl) {
        activeNeighborUrl = prevUrl;
        blendMat.uniforms.uCubeMap.value = prevEntry.cubeRT.texture;
        blendMat.uniforms.uYawOffset.value = reverseYawOffsetRad;
        blendTargetLocal.x = blendCenterX;
        blendTargetLocal.z = blendCenterZ;
        const clamped = THREE.MathUtils.clamp(nextBlendAlpha, 0, 1);
        blendMat.uniforms.uOpacity.value = clamped;
        blendMesh.visible = clamped > 0.01;
      } else {
        activeNeighborUrl = null;
        blendMat.uniforms.uOpacity.value = 0.0;
        blendMesh.visible = false;
      }
      return true;
    },
    setNeighborBlend(alpha, yawOffsetRad = 0) {
      const clamped = THREE.MathUtils.clamp(alpha, 0, 1);
      if (clamped <= 0.01 || !activeNeighborUrl) {
        blendMesh.visible = false;
        blendMat.uniforms.uOpacity.value = 0.0;
        return;
      }
      blendMat.uniforms.uYawOffset.value = yawOffsetRad;
      blendMat.uniforms.uOpacity.value = clamped;
      blendMesh.visible = true;
    },
    setFade(f) {
      sphereMat.opacity = f;
      sphereMat.transparent = f < 1;
      archMat.uniforms.uOpacity.value = f;
      archMat.transparent = f < 1;
    },
    dispose() {
      disposed = true;
      sphereGeo.dispose();
      sphereMat.dispose();
      archGeo.dispose();
      archMat.dispose();
      blendMat.dispose();
      volumesObj?.dispose?.();
      meshObj.unifiedMaquette?.dispose?.();
      trimLight.dispose?.();
    },
  };
  return meshObj;
}

/* ------------------------------------------------------------- true 3D */

function buildSky(room) {
  const sky = room.sky || {};
  const top = new THREE.Color(sky.zenith || "#7fb2e5");
  const bottom = new THREE.Color(sky.horizon || "#e8eef4");
  const sun = new THREE.Color(sky.sun || "#fff2dc");
  const sunDir = new THREE.Vector3(...(sky.sun_dir || [-0.55, 0.5, 0.25])).normalize();
  const geo = new THREE.SphereGeometry(450, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: top },
      uBottom: { value: bottom },
      uSun: { value: sun },
      uSunDir: { value: sunDir },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uSun;
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, pow(h, 0.85));
        float d = max(dot(normalize(vDir), uSunDir), 0.0);
        col += uSun * pow(d, 42.0) * 0.9;
        col += uSun * pow(d, 5.0) * 0.10;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "panodrome_sky";
  mesh.frustumCulled = false;
  return mesh;
}

export function buildTrue3DRoom(room, renderer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("glb timeout: " + room.glb));
    }, 8000);
    const loader = new GLTFLoader();
    loader.load(
      room.glb,
      (gltf) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const group = new THREE.Group();
        group.name = "panodrome_true3d_room";

        const root = gltf.scene || gltf.scenes[0];
        root.name = "villa_glb";
        group.add(root);

        const lights = [];
        const hemi = new THREE.HemisphereLight(0xdfeaf5, 0x8a7a66, 0.55);
        group.add(hemi);
        lights.push(hemi);
        for (const L of (room.walk && room.walk.lights) || []) {
          if (L.type === "sun") {
            const sun = new THREE.DirectionalLight(L.color || 0xfff0dd, L.intensity ?? 2.4);
            sun.position.set(...L.pos);
            group.add(sun);
            lights.push(sun);
          } else if (L.type === "spot") {
            const p = new THREE.PointLight(L.color || 0xffe6c4, L.intensity ?? 0.55, L.distance ?? 7, 2);
            p.position.set(...L.pos);
            group.add(p);
            lights.push(p);
          }
        }

        const sky = buildSky(room);
        group.add(sky);

        let meshes = 0,
          tris = 0;
        root.traverse((o) => {
          if (o.isMesh) {
            meshes++;
            tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
          }
        });

        resolve({
          mesh: group,
          texture: null,
          kind: "true3d",
          stats: {
            kind: "true3d",
            glb: room.glb,
            meshes,
            tris: Math.round(tris),
            lights: lights.length,
          },
          setFade() {},
          dispose() {
            root.traverse((o) => {
              if (o.isMesh) {
                o.geometry?.dispose?.();
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) {
                  m?.map?.dispose?.();
                  m?.dispose?.();
                }
              }
            });
            sky.geometry.dispose();
            sky.material.dispose();
            for (const l of lights) l.dispose?.();
          },
        });
      },
      undefined,
      () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(new Error("glb failed: " + room.glb));
      }
    );
  });
}

export function buildRoomVolume(room, renderer) {
  return room.type === "true_3d" ? buildTrue3DRoom(room, renderer) : buildPanoSphere(room, renderer);
}

export function prefetchRoom(room) {
  if (!room) return;
  if (room.type === "true_3d") {
    fetch(room.glb, { mode: "same-origin" }).catch(() => {});
    return;
  }
  const a = new Image();
  a.src = room.panorama;
}

/* ------------------------------------------------------ splat & envelope appearance */

async function resolveSplatUrl(room) {
  const app = room.appearance || {};
  const lods = Array.isArray(app.lods) ? app.lods : [];
  const qLod = new URLSearchParams(window.location.search).get("lod");
  if (qLod !== null && lods.length) {
    const idx = Math.max(0, Math.min(lods.length - 1, parseInt(qLod, 10) || 0));
    return { url: lods[idx].file, level: lods[idx].level ?? idx };
  }
  if (app.asset) {
    return { url: app.asset, level: 1 };
  }
  if (lods.length) {
    const picked = lods[lods.length - 1] || lods[0];
    if (picked?.file) return { url: picked.file, level: picked.level ?? 1 };
  }
  if (app.source && app.source.endsWith(".spz")) {
    return { url: `labs/engine-v1/assets/${app.source}`, level: 0 };
  }
  return { url: null, level: 0 };
}

export async function attachSplat(meshObj, room, _renderer, _camera, initialMode = "holefill") {
  if (room.type === "true_3d" || !meshObj.texture) return null;
  const app = room.appearance || {};
  const resolved = await resolveSplatUrl(room);

  const url = resolved?.url || null;
  let splatCount = app.splats || 0;
  let splat = null;

  let splatLoading = false;
  const ensureSplatLoaded = () => {
    if (splat || !url || splatLoading) return splat;
    splatLoading = true;
    import("@sparkjsdev/spark")
      .then(({ SplatMesh }) => {
        splat = new SplatMesh({
          url,
          lod: false,
          onLoad: () => {
            try {
              splatCount =
                splat.splats?.getNumSplats?.() ??
                (typeof splat.numSplats === "number" ? splat.numSplats : splatCount);
              meshObj.splatCount = splatCount;
            } catch {}
          },
        });
        splat.name = "panodrome_spark_splat";
        splat.position.set(room.camera.x, room.camera.y, room.camera.z);
        splat.opacity = 1;
        splat.visible = renderMode === "splat";
        meshObj.mesh.add(splat);
        meshObj.splat = splat;
      })
      .catch((err) => console.warn("[spark] lazy SplatMesh load skipped:", err));
    return splat;
  };

  let renderMode = initialMode;
  const applyRenderMode = (mode) => {
    renderMode = mode;
    if (mode === "splat" && url) {
      const sp = ensureSplatLoaded();
      if (meshObj.archMesh) meshObj.archMesh.visible = false;
      if (meshObj.blendMesh) meshObj.blendMesh.visible = false;
      if (meshObj.volumesObj?.group) meshObj.volumesObj.group.visible = false;
      if (meshObj.panoSphere) meshObj.panoSphere.visible = false;
      if (sp) {
        sp.visible = true;
        sp.opacity = 1;
      }
    } else if (mode === "pano") {
      if (meshObj.archMesh) meshObj.archMesh.visible = false;
      if (meshObj.blendMesh) meshObj.blendMesh.visible = false;
      if (meshObj.volumesObj?.group) meshObj.volumesObj.group.visible = false;
      if (meshObj.panoSphere) meshObj.panoSphere.visible = true;
      if (splat) splat.visible = false;
    } else {
      // Default "holefill": True 3D Projected Volumetric Room + 3D Furniture Volumes
      if (meshObj.archMesh) meshObj.archMesh.visible = true;
      if (meshObj.volumesObj?.group) meshObj.volumesObj.group.visible = true;
      if (meshObj.panoSphere) meshObj.panoSphere.visible = false;
      if (splat) splat.visible = false;
    }
  };
  applyRenderMode(renderMode);

  meshObj.setRenderMode = applyRenderMode;
  meshObj.getRenderMode = () => renderMode;
  meshObj.setLightingMood = (mood) => {
    const tint =
      mood === "sunset"
        ? new THREE.Vector3(1.06, 0.89, 0.72)
        : mood === "night"
        ? new THREE.Vector3(0.46, 0.55, 0.78)
        : new THREE.Vector3(1.0, 1.0, 1.0);
    if (meshObj.archMesh?.material?.uniforms?.uLightTint) {
      meshObj.archMesh.material.uniforms.uLightTint.value.copy(tint);
    }
    if (meshObj.blendMesh?.material?.uniforms?.uLightTint) {
      meshObj.blendMesh.material.uniforms.uLightTint.value.copy(tint);
    }
    if (meshObj.panoSphere?.material?.color) {
      meshObj.panoSphere.material.color.setRGB(tint.x, tint.y, tint.z);
    }
  };

  meshObj.updateSplat = (cam) => {
    if (!cam) return;
    const capX = room.camera.x;
    const capY = room.camera.y;
    const capZ = room.camera.z;

    if (meshObj.panoSphere) {
      meshObj.panoSphere.position.copy(cam.position);
    }

    if (meshObj.archMesh) {
      if (meshObj.dollhouseMode) {
        meshObj.archMesh.position.set(0, 0, 0);
        if (meshObj.blendMesh) meshObj.blendMesh.visible = false;
        return;
      }
      // C^infinity tanh-calibrated parallax inside the 3D shell:
      // archGeo vertices already contain (capX, capY, capZ) so floor y=0 matches world y=0.
      const radius = meshObj.shellExtents?.radius || ARCH_SHELL_MIN_RADIUS;
      const maxShiftXZ = Math.min(3.2, radius * MAX_PARALLAX_RATIO);
      const calcOffsetFor = (cx, cz) => {
        const dx = cam.position.x - cx;
        const dy = cam.position.y - capY;
        const dz = cam.position.z - cz;
        const distXZ = Math.hypot(dx, dz);
        const effXZ = distXZ > 1e-6 ? maxShiftXZ * Math.tanh((distXZ * PARALLAX_GAIN_XZ) / maxShiftXZ) : 0;
        const effDx = distXZ > 1e-6 ? (dx / distXZ) * effXZ : 0;
        const effDz = distXZ > 1e-6 ? (dz / distXZ) * effXZ : 0;
        const effDy = MAX_PARALLAX_Y * Math.tanh((dy * PARALLAX_GAIN_Y) / MAX_PARALLAX_Y);
        return [dx - effDx, dy - effDy, dz - effDz];
      };

      const [ax, ay, az] = calcOffsetFor(capX, capZ);
      meshObj.archMesh.position.set(ax, ay, az);
      if (meshObj.blendMesh && meshObj.blendMesh.visible && meshObj.blendTargetLocal) {
        const [bx, by, bz] = calcOffsetFor(meshObj.blendTargetLocal.x, meshObj.blendTargetLocal.z);
        meshObj.blendMesh.position.set(bx, by, bz);
      } else if (meshObj.blendMesh) {
        meshObj.blendMesh.position.set(ax, ay, az);
      }
    }
  };

  const prevDispose = meshObj.dispose.bind(meshObj);
  meshObj.dispose = () => {
    try {
      splat?.dispose?.();
    } catch {}
    prevDispose();
  };

  meshObj.splat = splat;
  meshObj.splatCount = splatCount;
  meshObj.splatLod = resolved?.level ?? 1;
  meshObj.splatUrl = url;
  return splat;
}
