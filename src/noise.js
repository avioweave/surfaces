// Seeded, tileable (periodic) noise and stamping helpers on square typed-array images. Pure: no three.js, no DOM.
// Every generator wraps at the image edge, so baked textures tile without seams.

/** 32-bit integer hash of any number of integers (deterministic, platform independent). */
export function hash32(...v) {
  let h = 0x9e3779b9 ^ v.length;
  for (let i = 0; i < v.length; i++) {
    let k = Math.imul(v[i] | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * A stable seed for a place: hash of the world position quantized to `cell` meters (plus a salt for the feature
 * and the caller's seed). Everything placed in the world (rocks, boulders, grass tufts) derives its randomness from
 * this, so a spot looks the same on every visit whatever order tiles or chunks load in.
 */
export function seedFromLocation(x, z, cell = 1, salt = 0) {
  return hash32(Math.floor(x / cell), Math.floor(z / cell), Math.round(cell * 1000), salt | 0);
}

/** Hash to [0, 1). */
export const hash01 = (...v) => hash32(...v) / 4294967296;

/** Small fast seeded PRNG (returns a function giving [0, 1)). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed from a string (surface key etc.). */
export function strSeed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Periodic value noise, `freq` lattice cells across the N x N image (freq an integer, so it wraps).
 * Adds amp * noise (0..1) into `out` (a Float32Array N*N), returns out.
 */
export function valueNoise(N, freq, seed, out = new Float32Array(N * N), amp = 1) {
  freq = Math.max(1, Math.round(freq));
  const lat = new Float32Array(freq * freq);
  for (let i = 0; i < lat.length; i++) lat[i] = hash01(seed, i, freq);
  const ix0 = new Int32Array(N), ix1 = new Int32Array(N), tx = new Float32Array(N);
  for (let x = 0; x < N; x++) {
    const f = (x * freq) / N, i = Math.floor(f);
    ix0[x] = i % freq; ix1[x] = (i + 1) % freq; tx[x] = smooth(f - i);
  }
  for (let y = 0; y < N; y++) {
    const r0 = ix0[y] * freq, r1 = ix1[y] * freq, ty = tx[y];
    const o = y * N;
    for (let x = 0; x < N; x++) {
      const a = lat[r0 + ix0[x]], b = lat[r0 + ix1[x]], c = lat[r1 + ix0[x]], d = lat[r1 + ix1[x]];
      const t = tx[x];
      const top = a + (b - a) * t, bot = c + (d - c) * t;
      out[o + x] += amp * (top + (bot - top) * ty);
    }
  }
  return out;
}

/** Periodic fractal value noise in 0..1: octaves of valueNoise at freq, freq*2, ... */
export function fbm(N, { freq = 4, octaves = 4, gain = 0.5, seed = 1 } = {}) {
  const out = new Float32Array(N * N);
  let amp = 1, sum = 0, f = freq;
  for (let o = 0; o < octaves && f <= N; o++) {
    valueNoise(N, f, hash32(seed, o), out, amp);
    sum += amp; amp *= gain; f *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

/**
 * Periodic Worley (cellular) noise with `cells` x `cells` jittered feature points.
 * Returns { f1, f2 } distances in pixels, `id` (0..1 random per feature) and the nearest feature's position
 * (`px`, `py`, unwrapped near the pixel). Optional domain warp: warp = { x: Float32Array, y: Float32Array, amp }.
 */
export function worley(N, cells, seed, { jitter = 0.9, warp = null } = {}) {
  const C = Math.max(1, Math.round(cells));
  const cs = N / C;
  const fx = new Float32Array(C * C), fy = new Float32Array(C * C), fid = new Float32Array(C * C);
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
    const k = j * C + i;
    fx[k] = (i + 0.5 + (hash01(seed, k, 1) - 0.5) * jitter) * cs;
    fy[k] = (j + 0.5 + (hash01(seed, k, 2) - 0.5) * jitter) * cs;
    fid[k] = hash01(seed, k, 3);
  }
  const f1 = new Float32Array(N * N), f2 = new Float32Array(N * N), id = new Float32Array(N * N);
  const px = new Float32Array(N * N), py = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const p = y * N + x;
    let sx = x + 0.5, sy = y + 0.5;
    if (warp) { sx += (warp.x[p] - 0.5) * warp.amp; sy += (warp.y[p] - 0.5) * warp.amp; }
    const ci = Math.floor(sx / cs), cj = Math.floor(sy / cs);
    let d1 = 1e9, d2 = 1e9, best = 0, bx = 0, by = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = ci + di, jj = cj + dj;
      const wi = ((ii % C) + C) % C, wj = ((jj % C) + C) % C;
      const k = wj * C + wi;
      const qx = fx[k] + (ii - wi) * cs, qy = fy[k] + (jj - wj) * cs;
      const d = Math.hypot(qx - sx, qy - sy);
      if (d < d1) { d2 = d1; d1 = d; best = k; bx = qx; by = qy; } else if (d < d2) d2 = d;
    }
    f1[p] = d1; f2[p] = d2; id[p] = fid[best]; px[p] = bx; py[p] = by;
  }
  return { f1, f2, id, px, py, cellSize: cs };
}

/** Periodic box blur (radius r px, `passes` times; 3 passes approximate a Gaussian). Returns a new array. */
export function blur(N, src, r, passes = 2) {
  let a = Float32Array.from(src), b = new Float32Array(N * N);
  r = Math.max(1, Math.round(r));
  const w = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < N; y++) {           // horizontal
      const o = y * N;
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[o + ((k % N) + N) % N];
      for (let x = 0; x < N; x++) {
        b[o + x] = s / w;
        s += a[o + (x + r + 1) % N] - a[o + ((x - r) % N + N) % N];
      }
    }
    for (let x = 0; x < N; x++) {           // vertical
      let s = 0;
      for (let k = -r; k <= r; k++) s += b[(((k % N) + N) % N) * N + x];
      for (let y = 0; y < N; y++) {
        a[y * N + x] = s / w;
        s += b[((y + r + 1) % N) * N + x] - b[(((y - r) % N + N) % N) * N + x];
      }
    }
  }
  return a;
}

/**
 * A layered "canvas" for top-down ground textures: height H (any units, higher = on top), linear albedo R/G/B,
 * roughness Ro. Stamps write a pixel only where they end up higher than what is already there (a z-buffer),
 * so blades, leaves and stones overlap naturally. All coordinates wrap.
 */
export class Layer {
  constructor(N) {
    this.N = N;
    this.H = new Float32Array(N * N);
    this.R = new Float32Array(N * N);
    this.G = new Float32Array(N * N);
    this.B = new Float32Array(N * N);
    this.Ro = new Float32Array(N * N).fill(0.9);
  }

  idx(x, y) { const N = this.N; return (((y % N) + N) % N) * N + (((x % N) + N) % N); }

  /** Fill every pixel from a function (p, x, y) -> [h, [r,g,b], rough]. */
  fill(fn) {
    const N = this.N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x;
      const [h, c, ro] = fn(p, x, y);
      this.H[p] = h; this.R[p] = c[0]; this.G[p] = c[1]; this.B[p] = c[2]; if (ro != null) this.Ro[p] = ro;
    }
  }

  put(p, h, c, ro) {
    if (h <= this.H[p]) return false;
    this.H[p] = h; this.R[p] = c[0]; this.G[p] = c[1]; this.B[p] = c[2]; if (ro != null) this.Ro[p] = ro;
    return true;
  }

  /**
   * A tapered stroke from (x, y) along (dx, dy) of length len px: grass blades, needles, twigs, stubble.
   * Height rises from h0 at the base to h1 at the tip; width from w0 to w1 px; color c0 -> c1 along the stroke.
   */
  stroke(x, y, dx, dy, len, w0, w1, h0, h1, c0, c1 = c0, ro = null) {
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L;
    const steps = Math.max(2, Math.ceil(len * 1.5));
    const c = [0, 0, 0];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = x + ux * len * t, cy = y + uy * len * t;
      const r = (w0 + (w1 - w0) * t) * 0.5;
      const h = h0 + (h1 - h0) * t;
      c[0] = c0[0] + (c1[0] - c0[0]) * t; c[1] = c0[1] + (c1[1] - c0[1]) * t; c[2] = c0[2] + (c1[2] - c0[2]) * t;
      const ri = Math.ceil(r);
      for (let j = -ri; j <= ri; j++) for (let i = -ri; i <= ri; i++) {
        const px = Math.round(cx) + i, py = Math.round(cy) + j;
        const d = Math.hypot(px - cx, py - cy);
        if (d > r + 0.35) continue;
        // rounded cross-section: the middle of a blade sits a little higher than its edges
        const hh = h + (r > 0.6 ? 0.25 * (1 - d / (r + 0.35)) * (h1 - h0 + 0.02) : 0);
        this.put(this.idx(px, py), hh, c, ro);
      }
    }
  }

  /**
   * A leaf: pointed ellipse `len` x `wid` px at angle `a`, domed (and optionally curled) above `h`.
   * shape: 0 = ovate (oak/maple-ish blob), 1 = lanceolate (willow / beech-ish), 2 = lobed (maple / oak).
   */
  leaf(x, y, a, len, wid, h, color, { dome = 0.08, shape = 0, vein = 0.75, edge = 0.85, ro = 0.75, rnd = 0.5 } = {}) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const R = Math.ceil(Math.max(len, wid) * 0.6) + 1;
    const c = [0, 0, 0];
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const u = (i * ca + j * sa) / len, v = (-i * sa + j * ca) / (wid * 0.5);   // u in -0.5..0.5 along
      if (u < -0.5 || u > 0.5) continue;
      const t = u + 0.5;
      let half = Math.pow(Math.max(0, Math.sin(Math.PI * t)), shape === 1 ? 1.2 : 0.65);
      if (shape === 2) half *= 0.72 + 0.28 * Math.abs(Math.cos(t * Math.PI * (3 + rnd * 2)));
      const av = Math.abs(v);
      if (av > half) continue;
      const e = av / Math.max(1e-3, half);
      const hh = h + dome * (1 - e * e) + dome * 0.5 * Math.sin(t * Math.PI) * (rnd - 0.5);
      let k = 1;
      if (av < 0.09 && t > 0.05) k = vein;           // midrib
      if (e > 0.82) k *= edge;                         // darker, curled edges
      c[0] = color[0] * k; c[1] = color[1] * k; c[2] = color[2] * k;
      this.put(this.idx(Math.round(x) + i, Math.round(y) + j), hh, c, ro);
    }
  }

  /**
   * A stone: irregular dome of radius r px (outline wobbled by a few harmonics), top height h.
   * angular: 0 rounded (river cobble) .. 1 faceted (gravel / scree).
   */
  stone(x, y, r, h, color, { angular = 0, ro = 0.8, seed = 1, flat = 0.4, shade = 0.25 } = {}) {
    const harm = [hash01(seed, 1), hash01(seed, 2), hash01(seed, 3), hash01(seed, 4), hash01(seed, 5)];
    const facets = 4 + Math.floor(harm[4] * 4);
    const R = Math.ceil(r * 1.35) + 1;
    const c = [0, 0, 0];
    const fa = harm[3] * Math.PI * 2;
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const ang = Math.atan2(j, i);
      let rr = r * (1 + 0.12 * Math.sin(2 * ang + harm[0] * 6.28) + 0.07 * Math.sin(3 * ang + harm[1] * 6.28)
        + 0.04 * Math.sin(5 * ang + harm[2] * 6.28));
      if (angular > 0) {
        // polygon outline: distance to the nearest facet edge
        const seg = (Math.PI * 2) / facets;
        const local = ((ang - fa) % seg + seg) % seg - seg / 2;
        rr = rr * (1 - angular) + angular * rr * Math.cos(seg / 2) / Math.cos(local);
      }
      const d = Math.hypot(i, j) / rr;
      if (d >= 1) continue;
      // rounded: dome; angular: flatter top with a sharper fall-off and a tilted facet
      const dome = Math.sqrt(1 - d * d);
      const top = flat + (1 - flat) * dome;
      const tilt = angular * 0.25 * ((i * Math.cos(fa) + j * Math.sin(fa)) / (r + 1e-3));
      const hh = h * Math.max(0.05, top * (1 - angular * 0.3) + tilt + angular * 0.3 * (d < 0.85 ? 1 : (1 - d) / 0.15));
      // simple baked light: top-left lighter, the rim darker (stones read as round from far)
      const k = 1 - shade * d * d + 0.06 * (-i - j) / (r + 1e-3);
      c[0] = color[0] * k; c[1] = color[1] * k; c[2] = color[2] * k;
      this.put(this.idx(Math.round(x) + i, Math.round(y) + j), hh, c, ro);
    }
  }
}

// ---------------------------------------------------------------- color helpers

/** sRGB hex ('#a1b2c3' or 0xa1b2c3) -> linear [r, g, b]. */
export function lin(hex) {
  const v = typeof hex === 'number' ? hex : parseInt(String(hex).replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => srgbToLinear(c / 255));
}
export function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
export function linearToSrgb(c) {
  c = Math.max(0, Math.min(1, c));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
export const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
/** Vary a color: brightness by +-amt and a little hue/saturation jitter, from randoms r1, r2 in 0..1. */
export function vary(c, r1, r2, amt = 0.15, hue = 0.06) {
  const k = 1 + (r1 - 0.5) * 2 * amt;
  const h = (r2 - 0.5) * 2 * hue;
  return [c[0] * k * (1 + h), c[1] * k, c[2] * k * (1 - h)];
}
export function hexOf(rgbLinear) {
  return '#' + rgbLinear.map((c) => Math.round(linearToSrgb(c) * 255).toString(16).padStart(2, '0')).join('');
}
