// Near-camera grass blades: instanced tufts on world-quantized cells (seedFromLocation), thinned with distance and
// shrunk to nothing at the edge of the radius so moving never pops; a little wind in the vertex shader.
// Mass grass / turf only: individual flowers, weeds and ferns belong to avioweave/plants.
import * as THREE from 'three';
import { hash32, strSeed, seedFromLocation } from './noise.js';
import { getSurface } from './surfaces.js';
import { bladeColor } from './bake.js';
import { qualitySettings } from './tiers.js';

const BLADES_PER_TUFT = 6;
const STRIDE = 7;   // x, y, z, yaw, scale, tint, lean

/**
 * Plan tufts around a point (pure). options: center [x, z], radius m, density (tufts per m2 near the camera),
 * nearRadius (full density inside; beyond it density falls with 1/d^2 and tufts grow to compensate), seed,
 * ground(x, z) -> y, mask(x, z) -> 0..1. Returns a Float32Array of STRIDE records (x, y, z, yaw, scale, tint, lean).
 */
export function planGrass({ center = [0, 0], radius = 20, density = 50, nearRadius = radius * 0.25, seed = 0, ground = () => 0, mask = null, maxCount = 400000 } = {}) {
  const c = 1 / Math.sqrt(density);
  const [cx, cz] = center;
  const salt = hash32(strSeed('grass'), seed | 0);
  const i0 = Math.floor((cx - radius) / c), i1 = Math.ceil((cx + radius) / c);
  const j0 = Math.floor((cz - radius) / c), j1 = Math.ceil((cz + radius) / c);
  const out = [];
  const R2 = radius * radius, n2 = nearRadius * nearRadius;
  for (let j = j0; j < j1; j++) {
    const zc = (j + 0.5) * c - cz;
    if (Math.abs(zc) > radius + c) continue;
    for (let i = i0; i < i1; i++) {
      const xc = (i + 0.5) * c - cx;
      const d2c = xc * xc + zc * zc;
      if (d2c > R2) continue;
      const keep = d2c < n2 ? 1 : n2 / d2c;
      const h = seedFromLocation((i + 0.5) * c, (j + 0.5) * c, c, salt);
      // the keep test uses the cell's own hash, so a tuft that exists at one camera position has the same
      // position, size and color at every other position that keeps it
      const r = (k) => hash32(h, k) / 4294967296;
      if (r(1) > keep) continue;
      const x = (i + r(2)) * c, z = (j + r(3)) * c;
      const m = mask ? mask(x, z) : 1;
      if (r(4) > m) continue;
      // grow in gradually as the camera comes closer (keep rises past this cell's r(1)): no sudden pops
      const grow = Math.min(1, (keep - r(1)) / 0.2 + (keep >= 1 ? 1 : 0));
      out.push(x, ground(x, z), z, r(5) * Math.PI * 2, (0.7 + 0.6 * r(6)) * grow, r(7), r(8));
      if (out.length >= maxCount * STRIDE) return new Float32Array(out);   // safety cap (scan order: keep it above the real count)
    }
  }
  return new Float32Array(out);
}
planGrass.STRIDE = STRIDE;

/** One tuft: BLADES_PER_TUFT tapered, curved blades, unit height. uv.y = position along the blade (wind). */
export function tuftGeometry(seed = 1, { width = 0.045, segments = 3 } = {}) {
  const pos = [], nor = [], uv = [], col = [], idx = [];
  const r = (k) => hash32(seed, k) / 4294967296;
  for (let b = 0; b < BLADES_PER_TUFT; b++) {
    const a = r(b * 7) * Math.PI * 2, lean = 0.15 + r(b * 7 + 1) * 0.45, h = 0.6 + r(b * 7 + 2) * 0.4;
    const ox = (r(b * 7 + 3) - 0.5) * 0.12, oz = (r(b * 7 + 4) - 0.5) * 0.12;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;      // lean direction and blade width direction
    const w = width * (0.7 + r(b * 7 + 5) * 0.6);
    const base = pos.length / 3;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const bend = lean * t * t;                                         // curves over toward the tip
      const y = h * t * (1 - 0.25 * lean * t);
      const half = (w * (1 - t * 0.92)) / 2;
      const cxp = ox + dx * bend * h, czp = oz + dz * bend * h;
      pos.push(cxp - px * half, y, czp - pz * half, cxp + px * half, y, czp + pz * half);
      // normals mostly up so tufts shade like the ground they stand on
      nor.push(dx * 0.25, 0.95, dz * 0.25, dx * 0.25, 0.95, dz * 0.25);
      uv.push(0, t, 1, t);
      const k = 0.45 + 0.6 * t;
      col.push(k, k, k, k, k, k);
      if (s < segments) { const o = base + s * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * Grass blades for a grassy surface. options: type (surface key with `blades`, default 'lawn'), season, quality
 * (radius and density per QUALITY), height (m, default the surface's), density (blades per m2, default the
 * surface's), radius, ground(x, z) -> y, mask(x, z) -> 0..1 (where the grass layer is), seed, color (override,
 * linear RGB or hex), snow (0..1, blades sink into it), wind. Returns { mesh, update(camera, seconds),
 * setSeason(season), setSnow(v), stats, dispose() }.
 */
export function createGrassBlades(options = {}) {
  const def = getSurface(options.type || 'lawn');
  const q = qualitySettings(options.quality);
  const bl = def.blades || { height: 0.1, density: 400 };
  const radius = options.radius ?? q.blades.radius ?? 22;
  const height = options.height ?? bl.height;
  const bladeDensity = (options.density ?? bl.density) * (q.blades.density ?? 0.5);
  const tufts = Math.max(1, bladeDensity / BLADES_PER_TUFT);
  const geo = tuftGeometry(hash32(strSeed(def.key), 3), { width: Math.min(0.12, 0.035 / Math.max(0.05, height) * 0.25 + 0.03) });
  const uniforms = { gTime: { value: 0 }, gRadius: { value: radius }, gWind: { value: options.wind ?? 1 }, gSnow: { value: options.snow ?? 0 } };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float gTime;\nuniform float gRadius;\nuniform float gWind;\nuniform float gSnow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  {
    vec4 gw = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float gd = distance(gw.xyz, cameraPosition);
    transformed *= 1.0 - smoothstep(gRadius * 0.55, gRadius * 0.97, gd);   // shrink away at the edge: no popping
    transformed.y *= 1.0 - 0.75 * gSnow;                                     // buried by snow
    float t = uv.y;
    float ph = dot(gw.xz, vec2(0.37, 0.23)) + gTime * 1.9;
    float gust = 0.6 + 0.4 * sin(dot(gw.xz, vec2(0.05, 0.03)) + gTime * 0.45);
    transformed.x += sin(ph) * 0.12 * t * t * gWind * gust;
    transformed.z += cos(ph * 0.83) * 0.08 * t * t * gWind * gust;
  }`);
    // keep the up-facing normal on both sides of a blade (no back-face flip): blades shade like the ground
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
  };
  mat.customProgramCacheKey = () => 'avioweave-surfaces-grass-1';
  const maxCount = options.maxCount ?? 250000;
  const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
  mesh.name = 'avioweave-surfaces:grass:' + def.key;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
  const base = new THREE.Color();
  const setColor = (season) => {
    if (options.color != null) { Array.isArray(options.color) ? base.setRGB(...options.color) : base.set(options.color); return; }
    const a = bladeColor(def.key, season ?? options.season ?? 'summer');
    base.setRGB(a[0], a[1], a[2]);
  };
  setColor();
  const last = new THREE.Vector3(1e9, 0, 0);
  const stats = { tufts: 0, blades: 0, rebuildMs: 0, rebuilds: 0 };
  const m = new THREE.Matrix4(), qt = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  function rebuild(cam) {
    const t0 = performance.now();
    const plan = planGrass({ center: [cam.x, cam.z], radius, density: tufts, nearRadius: radius * 0.35, seed: options.seed, ground: options.ground, mask: options.mask, maxCount });
    const n = plan.length / STRIDE;
    for (let k = 0; k < n; k++) {
      const o = k * STRIDE;
      e.set((plan[o + 6] - 0.5) * 0.3, plan[o + 3], 0);
      qt.setFromEuler(e);
      const sc = plan[o + 4] * height;
      s.set(sc * 0.8 + 0.2 * height, sc, sc * 0.8 + 0.2 * height); p.set(plan[o], plan[o + 1], plan[o + 2]);
      mesh.setMatrixAt(k, m.compose(p, qt, s));
      const t = plan[o + 5];
      c.setRGB(base.r * (0.8 + 0.4 * t), base.g * (0.85 + 0.3 * t), base.b * (0.8 + 0.4 * (1 - t)));
      mesh.setColorAt(k, c);
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    stats.tufts = n; stats.blades = n * BLADES_PER_TUFT; stats.rebuildMs = performance.now() - t0; stats.rebuilds++;
  }
  return {
    mesh, stats, radius,
    update(camera, seconds = 0) {
      uniforms.gTime.value = seconds;
      const cp = camera.position;
      // only rebuild after moving 15% of the radius; from higher than ~0.45 x the radius blades are sub-pixel: hide
      const ground = options.ground ? options.ground(cp.x, cp.z) : 0;
      if (cp.y - ground > radius * 0.45) { mesh.visible = false; return stats; }
      mesh.visible = mesh.count > 0;
      if ((cp.x - last.x) ** 2 + (cp.z - last.z) ** 2 > (radius * 0.15) ** 2) { last.copy(cp); rebuild(cp); }
      return stats;
    },
    setSeason(season) { setColor(season); last.set(1e9, 0, 0); },
    /** Snow cover 0..1: blades sink into it. */
    setSnow(v) { uniforms.gSnow.value = Math.max(0, Math.min(1, v)); },
    dispose() { geo.dispose(); mat.dispose(); mesh.dispose(); },
  };
}
