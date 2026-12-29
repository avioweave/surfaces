// Seeded rock / boulder / cobble scatter. Placement (planRocks) is pure and keyed to world cells, so the same place
// always gets the same rocks whatever area or chunk you ask for; the three.js side draws them with one BatchedMesh
// (one draw call, per-instance frustum culling) with near / far geometry levels and a distance limit per quality.
import * as THREE from 'three';
import { hash32, strSeed, lin, seedFromLocation } from './noise.js';
import { qualitySettings } from './tiers.js';

/** Rock kinds: size range (m, longest axis), how deep they sit in the ground, shape, palette. */
export const ROCK_KINDS = {
  cobble: { size: [0.06, 0.24], embed: 0.35, angular: 0.15, squash: 0.55, palette: ['#8a8a84', '#a89878', '#646860', '#c8c2b4', '#94786a', '#77766e'], lichen: 0 },
  rock: { size: [0.15, 0.6], embed: 0.3, angular: 0.75, squash: 0.65, palette: ['#6f736a', '#7d7466', '#9a988f', '#5f645c', '#868276'], lichen: 0.25 },
  boulder: { size: [0.9, 2.8], embed: 0.32, angular: 0.55, squash: 0.62, palette: ['#77766e', '#6f736a', '#86827a', '#5f645c', '#8e8a80'], lichen: 0.45 },
};
const VARIANTS = 6;
const STRIDE = 8;   // x, y, z, scale, yaw, tilt, variant, tint

/**
 * Plan rocks in an area (pure; node and workers). options: area [x0, z0, x1, z1] (world x / z), kind, density
 * (rocks per m2), seed, ground(x, z) -> y, mask(x, z) -> 0..1 (e.g. how much of a rocky layer is there),
 * cluster (0..1, default 0.6: rocks bunch into groups via 35 m noise). Returns a Float32Array of STRIDE-sized
 * records: x, y, z, scale, yaw, tilt, variant, tint. Cells are world-quantized (seedFromLocation), so planning
 * two halves gives exactly the rocks of the whole.
 */
export function planRocks({ area, kind = 'rock', density = 0.05, seed = 0, ground = () => 0, mask = null, cluster = 0.6, maxCount = 200000 } = {}) {
  const K = ROCK_KINDS[kind];
  if (!K) throw new Error(`unknown rock kind "${kind}" (one of ${Object.keys(ROCK_KINDS).join(', ')})`);
  if (!(density > 0)) return new Float32Array(0);
  const salt = hash32(strSeed(kind), seed | 0);
  // one candidate per cell; a cell holds ~2 rocks' worth of area so clusters can fill up
  const c = Math.sqrt(2 / density);
  const [x0, z0, x1, z1] = area;
  const i0 = Math.floor(x0 / c), i1 = Math.ceil(x1 / c), j0 = Math.floor(z0 / c), j1 = Math.ceil(z1 / c);
  const out = [];
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    for (let s = 0; s < 2; s++) {
      const h = hash32(seedFromLocation(i * c + c * 0.5, j * c + c * 0.5, c, salt), s);
      const r = (k) => hash32(h, k) / 4294967296;
      const x = (i + r(1)) * c, z = (j + r(2)) * c;
      if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
      let p = 1;
      if (cluster > 0) p *= 1 - cluster + cluster * 2 * clusterNoise(x, z, salt);
      if (mask) p *= Math.max(0, Math.min(1, mask(x, z)));
      if (r(3) >= p) continue;
      const t = r(4);
      const size = K.size[0] + (K.size[1] - K.size[0]) * t * t;      // mostly small, a few big
      out.push(x, ground(x, z) - size * K.embed * K.squash, z, size, r(5) * Math.PI * 2, (r(6) - 0.5) * 0.35,
        Math.floor(r(7) * VARIANTS), r(8));
      if (out.length >= maxCount * STRIDE) throw new Error(`planRocks: more than maxCount (${maxCount}) rocks; plan a smaller area or raise maxCount`);
    }
  }
  return new Float32Array(out);
}
planRocks.STRIDE = STRIDE;

// smooth 0..1 noise at ~35 m (world-anchored)
function clusterNoise(x, z, salt) {
  const fx = x / 35, fz = z / 35, ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const v = (a, b) => hash32(ix + a, iz + b, salt, 99) / 4294967296;
  return (v(0, 0) * (1 - sx) + v(1, 0) * sx) * (1 - sz) + (v(0, 1) * (1 - sx) + v(1, 1) * sx) * sz;
}

/**
 * One rock geometry (non-indexed, with normals and vertex colors), unit size along its longest axis, sitting
 * with y = 0 at its widest. kind, variant (0..5), lod (0 near, 1 far).
 */
export function rockGeometry(kind = 'rock', variant = 0, lod = 0) {
  const K = ROCK_KINDS[kind];
  const seed = hash32(strSeed(kind), variant, 7);
  const r = (k) => hash32(seed, k) / 4294967296;
  const detail = lod === 0 ? (kind === 'boulder' ? 3 : 2) : (kind === 'boulder' ? 1 : 0);
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position;
  // cutting planes (angular rocks) and bumps, as functions of direction, so shared corners stay welded
  const planes = [];
  const np = 5 + Math.floor(r(1) * 5);
  for (let k = 0; k < np; k++) {
    const th = r(10 + k) * Math.PI * 2, ph = Math.acos(2 * r(30 + k) - 1);
    planes.push([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th), 0.62 + r(50 + k) * 0.3]);
  }
  const bumps = [];
  for (let k = 0; k < 6; k++) {
    const th = r(70 + k) * Math.PI * 2, ph = Math.acos(2 * r(80 + k) - 1);
    bumps.push([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th), (r(90 + k) - 0.4) * 0.25]);
  }
  const sx = 1, sy = K.squash * (0.8 + r(2) * 0.4), sz = 0.65 + r(3) * 0.3;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let rad = 1;
    for (const b of bumps) rad += b[3] * Math.max(0, v.x * b[0] + v.y * b[1] + v.z * b[2]) ** 2;
    if (K.angular > 0) {
      let cut = 1e9;
      for (const pl of planes) { const d = v.x * pl[0] + v.y * pl[1] + v.z * pl[2]; if (d > 0.05) cut = Math.min(cut, pl[3] / d); }
      rad = Math.min(rad, rad * (1 - K.angular) + K.angular * Math.min(rad, cut));
    }
    let y = v.y * rad * sy;
    if (y < -0.25 * sy) y = -0.25 * sy - (y + 0.25 * sy) * 0.15;       // flat-ish underside
    pos.setXYZ(i, v.x * rad * sx * 0.5, y * 0.5, v.z * rad * sz * 0.5);
  }
  if (kind === 'cobble') {
    // smooth normals: from the ellipsoid
    const nor = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.getX(i) / (sx * sx), pos.getY(i) / (sy * sy), pos.getZ(i) / (sz * sz)).normalize();
      nor[i * 3] = v.x; nor[i * 3 + 1] = v.y; nor[i * 3 + 2] = v.z;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  } else g.computeVertexNormals();
  // vertex colors: base, darker underside, lichen / moss on top for rocks and boulders
  const base = lin(K.palette[variant % K.palette.length]);
  const lichen = lin('#a3a88a'), moss = lin('#5a6a32');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = noise3(x * 6 + variant, y * 6, z * 6);
    let c = base.map((b) => b * (0.82 + 0.36 * n));
    const top = Math.max(0, g.attributes.normal.getY(i));
    if (K.lichen > 0) {
      const l = Math.max(0, noise3(x * 3, y * 3 + 9, z * 3) - (1 - K.lichen)) * 2.5 * top;
      c = c.map((b, k) => b + ((n > 0.55 ? lichen : moss)[k] - b) * Math.min(0.7, l));
    }
    const under = Math.max(0, Math.min(1, (0.05 - y) * 6));
    c = c.map((b) => b * (1 - under * 0.45));
    col.set(c, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  g.computeBoundingSphere();
  return g;
}

function noise3(x, y, z) {
  return (Math.sin(x * 1.7 + Math.sin(y * 2.3)) * Math.cos(z * 1.9 + Math.sin(x * 1.1)) * 0.5 + 0.5) * 0.7
    + (Math.sin(x * 5.1 + y * 3.7 + z * 4.3) * 0.5 + 0.5) * 0.3;
}

let rockMaterial = null;
/** The shared rock material (vertex colors, rough, faceted look from flat normals). */
export function getRockMaterial() {
  if (!rockMaterial) rockMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  return rockMaterial;
}

/**
 * Scatter rocks as one BatchedMesh. options: everything planRocks takes (area, kind, density, seed, ground,
 * mask, cluster), or `plan` (a planRocks result, e.g. from a worker), plus quality ('low' | 'medium' | 'high':
 * draw distance per kind and near / far levels), maxDistance (m, overrides the quality's), material.
 * Returns { mesh, count, update(camera), dispose() }. Call update(camera) every frame (it only does work after
 * the camera moved a few meters): it hides rocks beyond the distance and swaps near / far geometry.
 */
export function scatterRocks(options = {}) {
  const kind = options.kind || 'rock';
  const plan = options.plan || planRocks({ ...options, kind });
  const n = plan.length / STRIDE;
  const q = qualitySettings(options.quality);
  const maxDist = options.maxDistance ?? q.scatter[kind] ?? 200;
  const nearDist = Math.min(maxDist, (q.tier[0] || 50) * (kind === 'boulder' ? 3 : kind === 'cobble' ? 0.4 : 1));
  const geos = [];
  for (let v = 0; v < VARIANTS; v++) geos.push(rockGeometry(kind, v, 0), rockGeometry(kind, v, 1));
  let vtx = 0;
  for (const g of geos) vtx += g.attributes.position.count;
  const mesh = new THREE.BatchedMesh(Math.max(1, n), vtx, 0, options.material || getRockMaterial());
  mesh.name = 'avioweave-surfaces:rocks:' + kind;
  const ids = geos.map((g) => mesh.addGeometry(g));
  mesh.perObjectFrustumCulled = true;
  mesh.sortObjects = false;
  const m = new THREE.Matrix4(), qt = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const color = new THREE.Color();
  const inst = new Int32Array(n), lod = new Int8Array(n).fill(-1);
  for (let k = 0; k < n; k++) {
    const o = k * STRIDE;
    const id = mesh.addInstance(ids[plan[o + 6] * 2]);
    inst[k] = id;
    e.set(plan[o + 5], plan[o + 4], plan[o + 5] * 0.6);
    qt.setFromEuler(e);
    const sc = plan[o + 3];
    s.set(sc, sc, sc); p.set(plan[o], plan[o + 1], plan[o + 2]);
    mesh.setMatrixAt(id, m.compose(p, qt, s));
    const t = 0.85 + plan[o + 7] * 0.3;
    mesh.setColorAt(id, color.setRGB(t, t, t * (0.96 + plan[o + 7] * 0.06)));
    mesh.setVisibleAt(id, false);
  }
  const last = new THREE.Vector3(1e9, 0, 0);
  const stats = { visible: 0, near: 0, far: 0 };
  function update(camera) {
    const c = camera.position;
    if (c.distanceToSquared(last) < 9) return stats;
    last.copy(c);
    stats.visible = 0; stats.near = 0; stats.far = 0;
    const md2 = maxDist * maxDist, nd2 = nearDist * nearDist;
    for (let k = 0; k < n; k++) {
      const o = k * STRIDE;
      const dx = plan[o] - c.x, dy = plan[o + 1] - c.y, dz = plan[o + 2] - c.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      // big rocks stay visible farther (scale-aware limit)
      const lim = md2 * Math.min(1.5, 0.5 + plan[o + 3] / ROCK_KINDS[kind].size[1]);
      const want = d2 > lim ? -1 : d2 > nd2 ? 1 : 0;
      if (want !== lod[k]) {
        if (want < 0) mesh.setVisibleAt(inst[k], false);
        else {
          if (lod[k] < 0) mesh.setVisibleAt(inst[k], true);
          mesh.setGeometryIdAt(inst[k], ids[plan[o + 6] * 2 + want]);
        }
        lod[k] = want;
      }
      if (want >= 0) { stats.visible++; if (want === 0) stats.near++; else stats.far++; }
    }
    return stats;
  }
  return {
    mesh, count: n, plan, stats, update,
    dispose() { mesh.dispose(); geos.forEach((g) => g.dispose()); },
  };
}

