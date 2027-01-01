// AvioWeave Surfaces demo: gallery, season matrix, one surface to fly over, transitions and a 1 km2 blended patch.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  SURFACES, MAIN_SEASONS, SEASONS, createSurfaceMaterial, createSurfaceBlend, weightTextureFromArray, classTextureFromIndices,
  scatterRocks, createGrassBlades, getSurface, bakeInWorker, qualitySettings, tierAt, fbm,
} from '../src/index.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const gl2 = canvas.getContext('webgl2');
if (!gl2) { document.querySelector('.nogl').hidden = false; throw new Error('no WebGL 2'); }

const renderer = new THREE.WebGLRenderer({ canvas, context: gl2, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;

const SKY = new THREE.Color(0xa9c4dd);
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 800, 9000);
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 20000);
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0x6d6450, 1.35);
const sun = new THREE.DirectionalLight(0xfff2dc, 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(hemi, sun, sun.target);
const SUN_DIR = new THREE.Vector3(-0.45, 0.75, 0.35).normalize();

const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.49;

// ------------------------------------------------------------------ state
const SEASON_KEYS = [...MAIN_SEASONS, 'snow'];
const state = { view: 'gallery', surface: 'meadow-rocks', season: 'summer', preset: 'close', quality: 'medium', snow: 0, scatter: true, blades: true, litter: false };
let world = null;          // { group, materials, rocks, grass, ground, dispose, update }
let paused = false, clock = 0, last = performance.now();
const fps = { frames: 0, t0: performance.now(), value: 0 };

// fill controls
for (const s of SURFACES) $('surface').add(new Option(s.name, s.key));
for (const k of SEASON_KEYS) $('season').add(new Option(SEASONS[k].label, k));
readHash();

// ------------------------------------------------------------------ worker pool for bakes
const pool = [];
try {
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  for (let i = 0; i < n; i++) pool.push(new Worker(new URL('../src/bake-worker.js', import.meta.url), { type: 'module' }));
} catch { /* no module workers: bake on the main thread */ }
let rr = 0;
async function prebake(layers) {
  if (!pool.length) return layers;
  const size = qualitySettings(state.quality).size;
  return Promise.all(layers.map(async (l) => (l.bake ? l : {
    ...l, bake: await bakeInWorker(pool[rr++ % pool.length], l.type, { ...seasonOpt(l.season), size, seed: l.seed || 0, leaves: l.leaves }),
  })));
}
const seasonOpt = (s = state.season) => ({ season: s });

// ------------------------------------------------------------------ helpers
function plane(w, d, seg = 1) {
  const g = new THREE.PlaneGeometry(w, d, seg, seg);
  g.rotateX(-Math.PI / 2);
  return g;
}
function disposeWorld() {
  if (!world) return;
  scene.remove(world.group);
  world.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  for (const m of world.materials || []) m.dispose();
  for (const r of world.rocks || []) r.dispose();
  if (world.grass) world.grass.dispose();
  world = null;
}
const label = (text, pos) => ({ text, pos });

function litterOpt() { return state.litter ? { color: 0x7a4a26, density: 0.55 } : null; }
function snowOf() { return state.season === 'snow' ? 1 : state.snow; }

// ------------------------------------------------------------------ views
async function buildGallery(matrix) {
  const group = new THREE.Group(), materials = [], labels = [];
  const seasons = matrix ? MAIN_SEASONS : [state.season === 'snow' ? 'winter' : state.season];
  // 6 x 3 surfaces per season; the matrix puts the four seasons in a 2 x 2 arrangement of those blocks
  const P = matrix ? 4 : 7, gap = matrix ? 0.5 : 1, block = 6 * (P + gap) + (matrix ? 3 : 0), blockD = 3 * (P + gap) + (matrix ? 4 : 0);
  const quality = matrix ? 'low' : state.quality;
  const before = state.quality;
  if (matrix) state.quality = 'low';
  const jobs = [];
  seasons.forEach((season, si) => SURFACES.forEach((s, i) => jobs.push({ season, si, i, s })));
  const baked = await prebake(jobs.map((j) => ({ type: j.s.key, season: j.season })));
  state.quality = before;
  jobs.forEach((j, k) => {
    const bx = matrix ? (j.si % 2 - 0.5) * block : 0, bz = matrix ? (Math.floor(j.si / 2) - 0.5) * blockD : 0;
    const x = bx + ((j.i % 6) - 2.5) * (P + gap), z = bz + (Math.floor(j.i / 6) - 1) * (P + gap);
    const mat = createSurfaceBlend({ layers: [baked[k]], weights: [1], quality, snow: state.season === 'snow' ? 1 : state.snow, litter: litterOpt(), seed: 0 });
    materials.push(mat);
    const m = new THREE.Mesh(plane(P, P, 1), mat);
    m.position.set(x, 0, z);
    m.receiveShadow = true;
    group.add(m);
    if (!matrix) labels.push(label(j.s.name, new THREE.Vector3(x, 0, z + P / 2 + 0.25)));
    if (matrix && j.i === 0) labels.push(label(SEASONS[j.season].label, new THREE.Vector3(bx, 0, bz - 1.5 * (P + gap) - 1.2)));
  });
  const ground = new THREE.Mesh(plane(400, 400), new THREE.MeshLambertMaterial({ color: 0x2a3440 }));
  ground.position.y = -0.02;
  group.add(ground);
  if (matrix) camera.position.set(0, 52, 30); else camera.position.set(0, 31, 25);
  orbit.target.set(0, 0, matrix ? 1 : 1.5);
  orbit.enabled = true;
  return { group, materials, labels, ground: () => 0 };
}

async function buildSurface() {
  const def = getSurface(state.surface);
  const group = new THREE.Group();
  const [layer] = await prebake([{ type: def.key, season: state.season }]);
  const mat = createSurfaceBlend({ layers: [layer], weights: [1], quality: state.quality, snow: snowOf(), litter: litterOpt() });
  mat.setRowAngle(0.35);
  const groundH = (x, z) => 0.6 * Math.sin(x * 0.011) * Math.cos(z * 0.013) + 0.25 * Math.sin(x * 0.05 + z * 0.03);
  const g = plane(4000, 4000, 400);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, groundH(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  group.add(mesh);
  const rocks = [];
  const areaFor = (kind) => { const r = kind === 'cobble' ? 60 : kind === 'rock' ? 200 : 400; return [-r, -r, r, r]; };
  if (state.scatter) {
    if (def.scatter) rocks.push(scatterRocks({ area: areaFor(def.scatter.kind), kind: def.scatter.kind, density: def.scatter.density, seed: 1, ground: groundH, quality: state.quality }));
    if (def.key === 'scree') rocks.push(scatterRocks({ area: areaFor('boulder'), kind: 'boulder', density: 0.004, seed: 2, ground: groundH, quality: state.quality }));
    if (def.key === 'outcrop') rocks.push(scatterRocks({ area: areaFor('rock'), kind: 'rock', density: 0.03, seed: 3, ground: groundH, quality: state.quality }));
  }
  rocks.forEach((r) => { r.mesh.castShadow = true; r.mesh.receiveShadow = true; group.add(r.mesh); });
  let grass = null;
  if (state.blades && def.blades && qualitySettings(state.quality).blades.enabled) {
    grass = createGrassBlades({ type: def.key, season: state.season === 'snow' ? 'winter' : state.season, quality: state.quality, ground: groundH, seed: 1, snow: snowOf() });
    group.add(grass.mesh);
  }
  orbit.enabled = false;
  return { group, materials: [mat], rocks, grass, ground: groundH, fly: true };
}

// transitions: three 72 m strips driven by RGBA weight textures (8 layers)
async function buildBlend() {
  const types = ['lawn', 'dry-dirt', 'scree', 'sand', 'river-rocks', 'meadow', 'meadow-rocks', 'outcrop'];
  const layers = await prebake(types.map((type) => ({ type, season: state.season })));
  const W = 72, D = 60, res = 256;
  const bounds = [-W / 2, -D / 2, W / 2, D / 2];
  const w0 = new Uint8Array(res * res * 4), w1 = new Uint8Array(res * res * 4);
  const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const t = i / (res - 1), zf = j / (res - 1), o = (j * res + i) * 4;
    const wts = new Array(8).fill(0);
    const strip = zf < 1 / 3 ? 0 : zf < 2 / 3 ? 1 : 2;
    // each strip: A -> B -> C along x, with soft 12 m ramps
    const a = 1 - ramp(t, 0.25, 0.42), c = ramp(t, 0.58, 0.75), b = 1 - a - c;
    const set = [[0, 1, 2], [3, 4, -1], [5, 6, 7]][strip];
    wts[set[0]] += a; if (set[1] >= 0) wts[set[1]] += b; if (set[2] >= 0) wts[set[2]] += c; else wts[set[1]] += c;
    for (let k = 0; k < 4; k++) { w0[o + k] = Math.round(wts[k] * 255); w1[o + k] = Math.round(wts[k + 4] * 255); }
  }
  const mat = createSurfaceBlend({
    layers, quality: state.quality, snow: snowOf(), warp: 0.8,
    weightTexture: weightTextureFromArray(w0, res, res), weightTexture2: weightTextureFromArray(w1, res, res), bounds,
  });
  const group = new THREE.Group();
  // the middle strip dips toward the water; smooth across z so there is no step between strips
  const dip = (z) => { const t = Math.max(0, Math.min(1, (Math.abs(z) - 6) / 8)); return 1 - t * t * (3 - 2 * t); };
  const groundH = (x, z) => Math.min(0, (x - 8) * 0.04) * dip(z) + 0.05 * Math.sin(x * 0.3) * Math.cos(z * 0.21);
  const g = plane(W, D, 288);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, groundH(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  group.add(mesh);
  // water at the end of the sand -> river rocks strip
  const water = new THREE.Mesh(plane(30, 20), new THREE.MeshStandardMaterial({ color: 0x2c4a52, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.82 }));
  water.position.set(W / 2 - 12, -0.35, 0);
  group.add(water);
  const rocks = [];
  if (state.scatter) {
    const wAt = (types2) => (x, z) => {
      const i = Math.floor((x - bounds[0]) / W * res), j = Math.floor((z - bounds[1]) / D * res);
      if (i < 0 || j < 0 || i >= res || j >= res) return 0;
      const o = (j * res + i) * 4;
      return types2.reduce((s, k) => s + (k < 4 ? w0[o + k] : w1[o + k - 4]) / 255, 0);
    };
    rocks.push(scatterRocks({ area: bounds, kind: 'cobble', density: 3, seed: 1, ground: groundH, mask: wAt([4]), quality: state.quality }));
    rocks.push(scatterRocks({ area: bounds, kind: 'rock', density: 0.5, seed: 2, ground: groundH, mask: wAt([2, 6]), quality: state.quality }));
    rocks.push(scatterRocks({ area: bounds, kind: 'boulder', density: 0.02, seed: 3, ground: groundH, mask: wAt([7]), quality: state.quality }));
  }
  rocks.forEach((r) => { r.mesh.castShadow = true; group.add(r.mesh); });
  let grass = null;
  if (state.blades && qualitySettings(state.quality).blades.enabled) {
    const m = (x, z) => {
      const i = Math.floor((x - bounds[0]) / W * res), j = Math.floor((z - bounds[1]) / D * res);
      if (i < 0 || j < 0 || i >= res || j >= res) return 0;
      const o = (j * res + i) * 4;
      return (w0[o] + w1[o + 1] + w1[o + 2] * 0.8) / 255;
    };
    grass = createGrassBlades({ type: 'pasture', season: state.season === 'snow' ? 'winter' : state.season, quality: state.quality, ground: groundH, mask: m, seed: 2, snow: snowOf() });
    group.add(grass.mesh);
  }
  const labels = [
    label('lawn → dry dirt → scree', new THREE.Vector3(0, 0, -D / 2 + 2)),
    label('sand → river rocks → water', new THREE.Vector3(0, 0, -1)),
    label('meadow → meadow with rocks → outcrop', new THREE.Vector3(0, 0, D / 2 - 18)),
  ];
  orbit.enabled = false;
  return { group, materials: [mat, water.material], rocks, grass, labels, ground: groundH, fly: true, bounds };
}

// 1 km2 patch: a valley with a river, fields, woods, a farmstead, rocky ridges. A class map like AvioWeave Terrain's
// (2 m texels; classes 0-11 are terrain's, 12+ are extra natural surfaces) drives 16 surface layers.
const PATCH = { size: 1024, res: 512, seg: 256 };
const PATCH_LAYERS = ['pasture', 'forest-floor', 'crop-rows', 'plowed-soil', 'gravel', 'sand', 'river-rocks', 'outcrop', 'scree',
  'meadow', 'meadow-rocks', 'field-boulders', 'lawn', 'dry-dirt', 'marsh', 'mud'];
const CLS = { pasture: 1, forest: 2, crop: 3, soil: 4, water: 5, gravel: 11, sand: 12, riverRocks: 13, outcrop: 14, scree: 15,
  meadow: 16, meadowRocks: 17, boulders: 18, lawn: 19, dirt: 20, marsh: 21, mud: 22 };
const CLASS_LAYER = { 1: 0, 2: 1, 3: 2, 4: 3, 11: 4, 12: 5, 13: 6, 14: 7, 15: 8, 16: 9, 17: 10, 18: 11, 19: 12, 20: 13, 21: 14, 22: 15, 5: 15 };
let patchData = null;
function makePatchData() {
  if (patchData) return patchData;
  const { size, res } = PATCH, half = size / 2;
  const hN = 257, hs = size / (hN - 1);
  const n1 = fbm(256, { freq: 3, octaves: 5, seed: 11 }), n2 = fbm(256, { freq: 6, octaves: 3, seed: 12 });
  const riverX = (z) => 40 * Math.sin(z / 140) + 25 * Math.sin(z / 61 + 1) - 120;
  const roadZ = (x) => 180 + 30 * Math.sin(x / 200);
  const H = new Float32Array(hN * hN);
  for (let j = 0; j < hN; j++) for (let i = 0; i < hN; i++) {
    const x = -half + i * hs, z = -half + j * hs;
    const n = n1[(j % 256) * 256 + (i % 256)];
    const dr = Math.abs(x - riverX(z));
    let h = 4 + Math.max(0, n - 0.42) * 90 + n2[(j % 256) * 256 + (i % 256)] * 6;   // ridges where noise is high
    h += Math.max(0, (x - 200) / 9);                                                 // rising ground to the east
    const valley = Math.min(1, Math.max(0, (dr - 14) / 60));
    h = 1.2 + (h - 1.2) * valley * valley;                                           // flat valley floor near the river
    if (dr < 13) h = Math.min(h, -0.9 + (dr / 13) ** 2 * 2.1);                       // channel
    H[j * hN + i] = h;
  }
  const height = (x, z) => {
    const fx = Math.min(hN - 1.001, Math.max(0, (x + half) / hs)), fz = Math.min(hN - 1.001, Math.max(0, (z + half) / hs));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const a = H[j * hN + i], b = H[j * hN + i + 1], c = H[(j + 1) * hN + i], d = H[(j + 1) * hN + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  // parcels: jittered 128 m grid, each gets a use
  const uses = ['crop', 'pasture', 'pasture', 'meadow', 'boulders', 'soil', 'meadowRocks', 'crop', 'pasture', 'forest'];
  const parcel = (x, z) => {
    const cx = Math.floor((x + half + 20 * Math.sin(z / 50)) / 128), cz = Math.floor((z + half + 20 * Math.sin(x / 70)) / 128);
    const h = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
    return uses[Math.floor(h * uses.length)];
  };
  // row crops need the flattest ground to be plowable; hay/pasture tolerates more slope than that but still
  // shouldn't climb a real hillside. Thresholds sit well under the forest/scree/outcrop gates above (0.2/0.45/0.75).
  const CROP_SLOPE_MAX = 0.1, PASTURE_SLOPE_MAX = 0.22;
  const parcelUse = (x, z, slope) => {
    const use = parcel(x, z);
    if (use === 'crop' && slope > CROP_SLOPE_MAX) return slope > PASTURE_SLOPE_MAX ? 'meadow' : 'pasture';
    return use;
  };
  const cls = new Uint8Array(res * res);
  const ts = size / res;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = -half + (i + 0.5) * ts, z = -half + (j + 0.5) * ts;
    const h = height(x, z);
    const slope = Math.hypot(height(x + 2, z) - height(x - 2, z), height(x, z + 2) - height(x, z - 2)) / 4;
    const dr = Math.abs(x - riverX(z)), side = x - riverX(z);
    const nn = n2[(Math.floor(j / 2) % 256) * 256 + (Math.floor(i / 2) % 256)];
    let c;
    if (dr < 9.5) c = CLS.water;
    else if (dr < 14) c = (Math.sin(z / 37) > 0.2 && side > 0) ? CLS.riverRocks : (Math.sin(z / 37) < -0.4 ? CLS.sand : CLS.mud);
    else if (dr < 22 && Math.sin(z / 37) > 0.55) c = CLS.riverRocks;
    else if (dr < 40 && z > 250 && z < 420) c = CLS.marsh;
    else if (slope > 0.75) c = CLS.outcrop;
    else if (slope > 0.45) c = CLS.scree;
    else if (h > 30 || (slope > 0.2 && nn > 0.45)) c = CLS.forest;
    else if (Math.abs(z - roadZ(x)) < 3) c = CLS.gravel;
    else if (Math.hypot(x - 120, z - 140) < 32) c = CLS.lawn;
    else if (Math.abs(x - 60) < 1.8 && z > -300 && z < 180) c = CLS.dirt;                // farm track
    else if (dr < 26) c = CLS.meadow;
    else c = CLS[parcelUse(x, z, slope)];
    cls[j * res + i] = c;
  }
  const classAt = (x, z) => {
    const i = Math.floor((x + half) / ts), j = Math.floor((z + half) / ts);
    return i < 0 || j < 0 || i >= res || j >= res ? 0 : cls[j * res + i];
  };
  patchData = { H, hN, height, cls, classAt, riverX, bounds: [-half, -half, half, half] };
  return patchData;
}

// Water ribbon that tracks the winding channel (riverX(z)) instead of one flat plane spanning the
// whole patch -- avoids z-fighting with ground that rises well above the channel floor elsewhere,
// and actually looks like a river that follows its own path.
function buildRiverRibbon(pd, half) {
  const margin = 4, halfWidth = 13 + margin, step = 8, sink = 0.15, fillHalf = 9;
  const positions = [], indices = [];
  let row = 0;
  for (let z = -half; z <= half + step; z += step) {
    const zc = Math.min(half, z);
    const cx = pd.riverX(zc);
    const xl = cx - halfWidth, xr = cx + halfWidth;
    // The channel bed is a V/parabola (deepest at the centerline), so a plane level sampled at the
    // centerline sits only a hair above the single lowest point -- the water then barely clears the
    // channel floor and is effectively invisible except right on that ridge line. Sample the two banks
    // of the navigable width instead (excluding the centerline) so the surface sits above the bulk of
    // the bed and genuinely floods it, while staying low enough that it's still hidden under the real
    // banks further out (mesh extends past fillHalf to halfWidth so that meeting edge is natural).
    const y = Math.min(pd.height(cx - fillHalf, zc), pd.height(cx + fillHalf, zc)) - sink;
    positions.push(xl, y, zc, xr, y, zc);
    if (row > 0) {
      const a = (row - 1) * 2, b = a + 1, c = row * 2, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    row++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

async function buildPatch() {
  const pd = makePatchData();
  const { size, res, seg } = PATCH;
  const layers = await prebake(PATCH_LAYERS.map((type) => ({ type, season: state.season })));
  const mat = createSurfaceBlend({
    // warp bumped from 1.6 to 5 m: at this patch's 2 m/texel class map, the old value kept the soft/irregular
    // boundary (see setClassMap's doc comment) to a band a couple of meters wide -- fine walking through it, but
    // from a few dozen meters up (the default fly-over altitude) that band is sub-pixel, so edges read as hard,
    // high-contrast lines instead of the intended soft wobble. A wider warp keeps the wobble visible at altitude.
    layers, quality: state.quality, snow: snowOf(), litter: litterOpt(), warp: 6,
    classTexture: classTextureFromIndices(pd.cls, res, res), classMap: CLASS_LAYER, bounds: pd.bounds, fallbackLayer: 0,
  });
  mat.setRowAngle(0.5);
  const g = plane(size, size, seg);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, pd.height(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  group.add(mesh);
  // outside the patch: a plain far ring in the pasture's average color (what a far terrain tile would paint)
  const avg = mat.averageColor(0), sn = snowOf();
  const ring = new THREE.Mesh(plane(16000, 16000), new THREE.MeshLambertMaterial({ color: new THREE.Color().setRGB(avg[0] + (0.8 - avg[0]) * sn, avg[1] + (0.83 - avg[1]) * sn, avg[2] + (0.88 - avg[2]) * sn) }));
  ring.position.y = -0.6;
  group.add(ring);
  const water = new THREE.Mesh(buildRiverRibbon(pd, size / 2), new THREE.MeshStandardMaterial({ color: 0x2c4a52, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  group.add(water);
  const rocks = [];
  if (state.scatter) {
    const is = (...c) => (x, z) => (c.includes(pd.classAt(x, z)) ? 1 : 0);
    rocks.push(scatterRocks({ area: pd.bounds, kind: 'boulder', density: 0.004, seed: 1, ground: pd.height, mask: is(CLS.boulders, CLS.scree, CLS.outcrop), quality: state.quality }));
    rocks.push(scatterRocks({ area: pd.bounds, kind: 'rock', density: 0.12, seed: 2, ground: pd.height, mask: is(CLS.meadowRocks, CLS.scree), quality: state.quality }));
    rocks.push(scatterRocks({ area: pd.bounds, kind: 'cobble', density: 1.5, seed: 3, ground: pd.height, mask: is(CLS.riverRocks), quality: state.quality }));
  }
  rocks.forEach((r) => { r.mesh.castShadow = true; group.add(r.mesh); });
  let grass = null;
  if (state.blades && qualitySettings(state.quality).blades.enabled) {
    const pastureLike = [CLS.pasture, CLS.meadow, CLS.meadowRocks, CLS.boulders];
    const grassSeason = state.season === 'snow' ? 'winter' : state.season;
    const pastureGrass = createGrassBlades({ type: 'pasture', season: grassSeason, quality: state.quality, ground: pd.height,
      mask: (x, z) => (pastureLike.includes(pd.classAt(x, z)) ? 1 : 0), seed: 3, snow: snowOf() });
    const lawnGrass = createGrassBlades({ type: 'lawn', season: grassSeason, quality: state.quality, ground: pd.height,
      mask: (x, z) => (pd.classAt(x, z) === CLS.lawn ? 1 : 0), seed: 4, snow: snowOf() });
    group.add(pastureGrass.mesh, lawnGrass.mesh);
    grass = { mesh: { get visible() { return pastureGrass.mesh.visible || lawnGrass.mesh.visible; } },
      get stats() { return { blades: pastureGrass.stats.blades + lawnGrass.stats.blades }; },
      update: (cam, dt) => { pastureGrass.update(cam, dt); lawnGrass.update(cam, dt); },
      setSeason: (s) => { pastureGrass.setSeason(s); lawnGrass.setSeason(s); },
      setSnow: (v) => { pastureGrass.setSnow(v); lawnGrass.setSnow(v); },
      dispose: () => { pastureGrass.dispose(); lawnGrass.dispose(); } };
  }
  orbit.enabled = false;
  return { group, materials: [mat, water.material, ring.material], rocks, grass, ground: pd.height, fly: true, patch: true };
}

// ------------------------------------------------------------------ camera presets + fly controls
const fly = { yaw: 0, pitch: -0.2, keys: new Set(), speed: 6, drag: null };
const PRESETS = {
  close: { h: 1.7, pitch: -0.32, speed: 3 },
  mid: { h: 40, pitch: -0.45, speed: 25 },
  far: { h: 600, pitch: -0.55, speed: 160 },
};
function look(name, at) {
  state.preset = name;
  const p = PRESETS[name] || PRESETS.close;
  if (!world || !world.fly) return;
  const [x, z] = at || (world.patch ? [40, 60] : world.bounds ? [-20, 8] : [0, 0]);
  const yaw = world.patch ? -2.3 : world.bounds ? -Math.PI / 2 : 0.6;
  // back off along the view so the look-at point is ahead
  const back = name === 'far' ? 700 : name === 'mid' ? (world.bounds ? 40 : 70) : 4;
  fly.yaw = yaw; fly.pitch = p.pitch; fly.speed = p.speed;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const cx = x - fx * back, cz = z - fz * back;
  camera.position.set(cx, world.ground(cx, cz) + p.h, cz);
  applyFly();
}
function applyFly() {
  camera.rotation.order = 'YXZ';
  camera.rotation.set(fly.pitch, fly.yaw, 0);
}
canvas.addEventListener('pointerdown', (e) => { if (world?.fly) { fly.drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); } });
canvas.addEventListener('pointermove', (e) => {
  if (!fly.drag || !world?.fly) return;
  fly.yaw -= (e.clientX - fly.drag[0]) * 0.004;
  fly.pitch = Math.max(-1.5, Math.min(1.2, fly.pitch - (e.clientY - fly.drag[1]) * 0.004));
  fly.drag = [e.clientX, e.clientY];
  applyFly();
});
canvas.addEventListener('pointerup', () => { fly.drag = null; });
// wheel: dolly the camera forward/backward along its view direction (real zoom); Shift+wheel still
// adjusts fly move speed, since that control needs to live somewhere.
canvas.addEventListener('wheel', (e) => {
  if (!world?.fly) return;
  if (e.shiftKey) {
    fly.speed = Math.max(0.5, Math.min(2000, fly.speed * (e.deltaY > 0 ? 0.85 : 1.18)));
  } else {
    const f = new THREE.Vector3(-Math.sin(fly.yaw), -Math.sin(fly.pitch), -Math.cos(fly.yaw) * Math.cos(fly.pitch)).normalize();
    const dist = fly.speed * 0.12 * (e.deltaY > 0 ? -1 : 1);
    camera.position.addScaledVector(f, dist);
    const g = world.ground(camera.position.x, camera.position.z) + 0.4;
    if (camera.position.y < g) camera.position.y = g;
  }
  e.preventDefault();
}, { passive: false });
window.addEventListener('keydown', (e) => { if (e.target.tagName !== 'SELECT' && e.target.tagName !== 'INPUT') fly.keys.add(e.key.toLowerCase()); });
window.addEventListener('keyup', (e) => fly.keys.delete(e.key.toLowerCase()));
function stepFly(dt) {
  if (!world?.fly) return;
  const k = fly.keys;
  const v = fly.speed * (k.has('shift') ? 5 : 1) * dt;
  const f = new THREE.Vector3(-Math.sin(fly.yaw), 0, -Math.cos(fly.yaw)), r = new THREE.Vector3(-f.z, 0, f.x);
  if (k.has('w') || k.has('arrowup')) camera.position.addScaledVector(f, v);
  if (k.has('s') || k.has('arrowdown')) camera.position.addScaledVector(f, -v);
  if (k.has('d') || k.has('arrowright')) camera.position.addScaledVector(r, v);
  if (k.has('a') || k.has('arrowleft')) camera.position.addScaledVector(r, -v);
  if (k.has('e') || k.has('pageup')) camera.position.y += v;
  if (k.has('q') || k.has('pagedown')) camera.position.y -= v;
  const g = world.ground(camera.position.x, camera.position.z) + 0.4;
  if (camera.position.y < g) camera.position.y = g;
}

// ------------------------------------------------------------------ build / frame
let building = null;
async function rebuild() {
  const my = (building = Symbol('build'));
  $('busy').hidden = false;
  await new Promise((r) => setTimeout(r, 0));
  const t0 = performance.now();
  const next = await ({ gallery: () => buildGallery(false), matrix: () => buildGallery(true), surface: buildSurface, blend: buildBlend, patch: buildPatch }[state.view] || buildGallery)();
  if (my !== building) { next.group.traverse((o) => o.geometry?.dispose()); next.materials.forEach((m) => m.dispose()); return; }
  disposeWorld();
  world = next;
  world.buildMs = performance.now() - t0;
  scene.add(world.group);
  if (world.fly) look(state.preset);
  for (const l of $('bar').querySelectorAll('label[data-for]')) l.hidden = !l.dataset.for.split(' ').includes(state.view);
  $('help').textContent = world.fly ? 'Drag to look, W A S D to move, Q / E down / up, Shift faster, wheel to zoom, Shift+wheel = speed.' : 'Drag to orbit, wheel to zoom.';
  $('busy').hidden = true;
  writeHash();
  renderLabels(true);
}

function updateShadow() {
  const t = world?.fly ? camera.position : orbit.target;
  const agl = world?.fly ? camera.position.y - world.ground(t.x, t.z) : 20;
  sun.castShadow = agl < 120;
  const box = world?.fly ? Math.max(20, Math.min(120, agl * 2.5 + 20)) : 60;
  const c = sun.shadow.camera;
  if (c.right !== box) { c.left = -box; c.right = box; c.top = box; c.bottom = -box; c.near = 1; c.far = 600; c.updateProjectionMatrix(); }
  const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
  const center = new THREE.Vector3(t.x, 0, t.z).addScaledVector(fwd, world?.fly ? box * 0.6 : 0);
  center.y = world ? world.ground(center.x, center.z) : 0;
  sun.target.position.copy(center);
  sun.position.copy(center).addScaledVector(SUN_DIR, 300);
}

function render(dt = 1 / 60) {
  clock += dt;
  if (orbit.enabled) orbit.update(); else stepFly(dt);
  if (world) {
    for (const r of world.rocks || []) r.update(camera);
    if (world.grass) world.grass.update(camera, clock);
  }
  updateShadow();
  renderer.info.reset();
  renderer.render(scene, camera);
  renderLabels();
  const now = performance.now();
  fps.frames++;
  if (now - fps.t0 > 500) { fps.value = (fps.frames * 1000) / (now - fps.t0); fps.frames = 0; fps.t0 = now; writeStats(); }
}

function writeStats() {
  const i = renderer.info.render;
  const rk = (world?.rocks || []).reduce((s, r) => s + r.stats.visible, 0);
  const agl = world ? camera.position.y - world.ground(camera.position.x, camera.position.z) : 0;
  const lines = [`${fps.value.toFixed(0)} fps   ${i.calls} draws   ${(i.triangles / 1000).toFixed(0)}k tris`];
  if (world?.fly) lines.push(`tier ${tierAt(agl, state.quality)}  ${agl.toFixed(0)} m above ground`);
  if (rk) lines.push(`rocks ${rk}`);
  if (world?.grass?.mesh.visible) lines.push(`grass ${world.grass.stats.blades} blades`);
  $('stats').textContent = lines.join('\n');
}

const labelEls = [];
function renderLabels(rebuildEls) {
  const box = $('labels');
  const list = (world && world.labels) || [];
  if (rebuildEls) {
    box.textContent = '';
    labelEls.length = 0;
    for (const l of list) { const s = document.createElement('span'); s.textContent = l.text; box.appendChild(s); labelEls.push(s); }
  }
  const w = canvas.clientWidth, h = canvas.clientHeight, v = new THREE.Vector3();
  list.forEach((l, k) => {
    const el = labelEls[k];
    if (!el) return;
    v.copy(l.pos).project(camera);
    const ok = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    el.style.display = ok && l.text ? '' : 'none';
    el.style.left = ((v.x + 1) / 2 * w).toFixed(0) + 'px';
    el.style.top = ((1 - v.y) / 2 * h).toFixed(0) + 'px';
  });
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();

function loop() {
  if (!paused) {
    const now = performance.now();
    render(Math.min(0.1, (now - last) / 1000));
    last = now;
  }
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ controls + URL
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of ['view', 'surface', 'season', 'preset', 'quality']) if (p.get(k)) state[k] = p.get(k);
  if (p.get('snow')) state.snow = +p.get('snow');
  for (const k of ['scatter', 'blades', 'litter']) if (p.get(k)) state[k] = p.get(k) === '1';
  syncControls();
}
function writeHash() {
  const p = new URLSearchParams({ view: state.view, surface: state.surface, season: state.season, preset: state.preset, quality: state.quality,
    snow: state.snow, scatter: state.scatter ? 1 : 0, blades: state.blades ? 1 : 0, litter: state.litter ? 1 : 0 });
  history.replaceState(null, '', '#' + p);
}
function syncControls() {
  for (const k of ['view', 'surface', 'season', 'preset', 'quality']) $(k).value = state[k];
  $('snow').value = state.snow;
  for (const k of ['scatter', 'blades', 'litter']) $(k).checked = state[k];
}
for (const k of ['view', 'surface', 'season', 'quality']) $(k).addEventListener('change', () => { state[k] = $(k).value; rebuild(); });
$('preset').addEventListener('change', () => { look($('preset').value); writeHash(); });
for (const k of ['scatter', 'blades']) $(k).addEventListener('change', () => { state[k] = $(k).checked; rebuild(); });
$('litter').addEventListener('change', () => { state.litter = $('litter').checked; for (const m of world?.materials || []) m.setLitter?.(litterOpt()); writeHash(); });
$('snow').addEventListener('input', () => { state.snow = +$('snow').value; for (const m of world?.materials || []) m.setSnow?.(snowOf()); world?.grass?.setSnow(snowOf()); writeHash(); });
$('link').addEventListener('click', () => { writeHash(); navigator.clipboard?.writeText(location.href); });

// ------------------------------------------------------------------ test hooks
function groundPixels() {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const sky = [SKY.r, SKY.g, SKY.b].map((c) => Math.round(Math.pow(c, 1 / 2.2) * 255));
  let n = 0, dark = 0, nan = 0;
  const colors = new Set();
  for (let i = 0; i < px.length; i += 4 * 7) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    if (Math.abs(r - sky[0]) + Math.abs(g - sky[1]) + Math.abs(b - sky[2]) > 24) { n++; colors.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)); }
    if (r + g + b < 12) dark++;
  }
  const total = px.length / 4 / 7;
  return { share: n / total, colors: colors.size, black: dark / total, nan };
}
const demoApi = {
  surfaces: SURFACES.map((s) => s.key), seasons: SEASON_KEYS,
  pause() { paused = true; }, resume() { paused = false; last = performance.now(); },
  async set(s) { Object.assign(state, s); syncControls(); await rebuild(); return true; },
  look(name, at) { look(name, at); },
  render(dt) { render(dt); },
  info() { const i = renderer.info.render; return { calls: i.calls, triangles: i.triangles, buildMs: world?.buildMs, rocks: (world?.rocks || []).map((r) => r.stats.visible), blades: world?.grass?.mesh.visible ? world.grass.stats.blades : 0 }; },
  groundPixels,
  // time n frames with a GPU sync each frame (gl.finish): ms per frame
  perf(n = 60) {
    const gl = renderer.getContext();
    render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const t0 = performance.now();
    let calls = 0, tris = 0;
    const px = new Uint8Array(4);
    // readPixels of one pixel waits for the GPU to finish the frame (gl.finish alone does not block on ANGLE / Vulkan)
    for (let i = 0; i < n; i++) { render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); calls = renderer.info.render.calls; tris = renderer.info.render.triangles; }
    const ms = (performance.now() - t0) / n;
    // GPU time per frame from timer queries when the browser exposes them (no readback latency in it)
    let gpuMs = null;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (ext) {
      const qs = [];
      for (let i = 0; i < Math.min(n, 30); i++) {
        const q = gl.createQuery();
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q); render(1 / 60); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(q);
      }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sum = 0, k = 0;
      for (const q of qs) {
        for (let t = 0; t < 200 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); t++) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)) { sum += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; k++; }
        gl.deleteQuery(q);
      }
      if (k) gpuMs = sum / k;
    }
    return { ms, fps: 1000 / ms, gpuMs, calls, triangles: tris };
  },
  gpu() {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  },
  camera, state,
};

await rebuild();
window.demo = demoApi;
setTimeout(() => { last = performance.now(); loop(); }, 300);
