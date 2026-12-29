// Bake one surface into two small tileable RGBA textures. Pure JS on typed arrays: no three.js, no DOM, so it runs in
// node (tests), in the page, or in a worker (see bake-worker.js).
//
//   albedoHeight: RGB = albedo (sRGB), A = height (0..255, the surface's own heightRange)
//   normalRough:  RG  = tangent-space normal x, y (OpenGL convention: +x = +u = east, +y = +v = north),
//                 B   = roughness, A = ambient occlusion
//
// Everything is drawn from seeded periodic noise and stamps that wrap at the edges, so the textures tile.

import { SURFACES, getSurface } from './surfaces.js';
import { resolveSeason, groundState } from './phenology.js';
import {
  hash32, mulberry32, strSeed, fbm, worley, blur, Layer, lin, mix3, mul3, vary, linearToSrgb, srgbToLinear, hexOf,
} from './noise.js';

export const QUALITY_SIZE = { low: 128, medium: 256, high: 512 };

// ------------------------------------------------------------------ shared palettes (sRGB hex -> linear)
const P = {
  soil: lin('#4a3a29'), soilDry: lin('#7d6448'), soilWet: lin('#3a2c20'), humus: lin('#33271c'),
  thatch: lin('#8c7b55'),
  lush: [lin('#4b7a22'), lin('#5a8a2a'), lin('#679a33'), lin('#43701e'), lin('#72a03c')],
  summer: [lin('#6b8a30'), lin('#7c9438'), lin('#5f7d2a'), lin('#8a9a45')],
  hay: [lin('#b5a85a'), lin('#a89a50'), lin('#c2b26a')],
  dormant: [lin('#a08c5f'), lin('#8f7d55'), lin('#b5a072'), lin('#9a8a66'), lin('#7f7050')],
  rock: [lin('#8a8a84'), lin('#a89878'), lin('#646860'), lin('#c8c2b4'), lin('#94786a'), lin('#77766e'), lin('#6e6a60'), lin('#9a958a')],
  greenstone: [lin('#6f736a'), lin('#7d7466'), lin('#9a988f'), lin('#5f645c'), lin('#868276')],
  lichen: [lin('#a9b090'), lin('#b8b8a0'), lin('#a99a68'), lin('#8e9a7a')],
  moss: lin('#4f6a26'), mossDry: lin('#6a6a3a'),
  fall: [lin('#8a5e36'), lin('#8e3a26'), lin('#b49438'), lin('#a8642c'), lin('#9c7a3a'), lin('#74502e'), lin('#9a5030'), lin('#7e6a48')],
  oldLeaf: [lin('#6e5236'), lin('#7d6040'), lin('#5a4430'), lin('#6b5e4e'), lin('#806a50'), lin('#4f3e2e')],
  twig: lin('#4a3a2c'),
};

const pick = (arr, r) => arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];

// grass blade color for greenness g (0 dormant .. 1 lush), summer dryness d, randoms r1..r3
function grassColor(g, d, r1, r2, r3, deadShare = 0.08) {
  if (r3 < deadShare) return vary(pick(P.dormant, r1), r2, r1, 0.12, 0.04);
  const t = Math.max(0, Math.min(1, g + (r1 - 0.5) * 0.45));
  let green = pick(P.lush, r2);
  if (d > 0) green = mix3(green, pick(P.summer, r1), Math.min(1, d * 1.6));
  if (d > 0.3) green = mix3(green, pick(P.hay, r2), (d - 0.3) * 0.9);
  return vary(mix3(pick(P.dormant, r2), green, t), r1, r3, 0.14, 0.05);
}

// ------------------------------------------------------------------ helpers used by several recipes

function baseGround(L, ctx, col, colB, { freq = 6, amp = 0.08, seed = 1 } = {}) {
  const { N } = ctx;
  const n1 = fbm(N, { freq, octaves: 5, seed: ctx.s(seed) });
  const n2 = fbm(N, { freq: freq * 2, octaves: 3, seed: ctx.s(seed + 1) });
  L.fill((p) => [n1[p] * amp, mix3(col, colB, Math.min(1, Math.max(0, n2[p] * 1.6 - 0.3))), 0.92]);
  return n1;
}

// many blades, coverage = total blade area / tile area
function blades(L, ctx, { coverage = 2, len = [0.03, 0.06], width = [0.003, 0.005], color, h0 = 0.1, h1 = [0.4, 1],
  density = null, lean = 1, dirX = 0, dirY = 0, ro = 0.8, seed = 7 } = {}) {
  const { N, m } = ctx;
  const r = mulberry32(ctx.s(seed));
  const avgL = m((len[0] + len[1]) / 2), avgW = Math.max(0.9, m((width[0] + width[1]) / 2));
  const count = Math.round((coverage * N * N) / (avgL * avgW));
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N;
    if (density && r() > density[(Math.floor(y) % N) * N + (Math.floor(x) % N)]) continue;
    const a = r() * Math.PI * 2;
    const l = m(len[0] + (len[1] - len[0]) * r()) * (0.35 + 0.65 * lean * r() + (1 - lean) * 0.3);
    const w = Math.max(0.8, m(width[0] + (width[1] - width[0]) * r()));
    const c = color(r(), r(), r(), x, y);
    const tip = h1[0] + (h1[1] - h1[0]) * r();
    L.stroke(x, y, Math.cos(a) + dirX, Math.sin(a) + dirY, l, w, w * 0.25, h0, tip, mul3(c, 0.55), mul3(c, 1.06), ro);
  }
}

function clover(L, ctx, count, h, { flowers = 0, seed = 11 } = {}) {
  const { m } = ctx;
  const r = mulberry32(ctx.s(seed));
  const N = ctx.N;
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N;
    const c = vary(lin('#4f8a2c'), r(), r(), 0.12, 0.04);
    const a0 = r() * 6.28, s = m(0.006 + r() * 0.005);
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k * Math.PI * 2) / 3;
      L.leaf(x + Math.cos(a) * s * 0.8, y + Math.sin(a) * s * 0.8, a, s * 1.6, s * 1.5, h + r() * 0.15, c, { dome: 0.05, vein: 0.85 });
    }
    if (r() < flowers) L.stone(x + s * 2, y, s * 0.9, h + 0.3, lin('#e8e4d8'), { seed: i, shade: 0.35, ro: 0.85 });
  }
}

function pebbles(L, ctx, count, [r0, r1], h, palette, { angular = 0.3, seed = 13, ro = 0.75 } = {}) {
  const { m, N } = ctx;
  const r = mulberry32(ctx.s(seed));
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N;
    const rad = Math.max(0.8, m(r0 + (r1 - r0) * r() * r()));
    L.stone(x, y, rad, h * (0.6 + 0.4 * r()), vary(pick(palette, r()), r(), r(), 0.15, 0.03),
      { angular, seed: ctx.s(seed * 1000 + i), ro });
  }
}

function twigs(L, ctx, count, h, { seed = 17, len = [0.04, 0.25], col = P.twig } = {}) {
  const { m, N } = ctx;
  const r = mulberry32(ctx.s(seed));
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N, a = r() * 6.28;
    const l = m(len[0] + (len[1] - len[0]) * r() * r());
    const w = Math.max(0.8, m(0.003 + r() * 0.006));
    const c = vary(col, r(), r(), 0.2, 0.05);
    L.stroke(x, y, Math.cos(a), Math.sin(a), l, w, w * 0.7, h, h + 0.05, c, mul3(c, 0.9), 0.8);
    if (r() < 0.5) {   // a side branch
      const t = 0.3 + r() * 0.4, b = a + (r() < 0.5 ? 0.6 : -0.6);
      L.stroke(x + Math.cos(a) * l * t, y + Math.sin(a) * l * t, Math.cos(b), Math.sin(b), l * 0.35, w * 0.7, w * 0.5, h + 0.02, h + 0.06, c, c, 0.8);
    }
  }
}

function leafLitter(L, ctx, count, palette, { h = [0.2, 0.6], size = [0.04, 0.1], seed = 19, dome = 0.06, fade = 0 } = {}) {
  const { m, N } = ctx;
  const r = mulberry32(ctx.s(seed));
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N, a = r() * 6.28;
    const l = m(size[0] + (size[1] - size[0]) * r());
    const shape = r() < 0.45 ? 2 : r() < 0.5 ? 1 : 0;
    let c = vary(pick(palette, r()), r(), r(), 0.18, 0.06);
    if (fade) c = mix3(c, pick(P.oldLeaf, r()), fade * r());
    L.leaf(x, y, a, l, l * (shape === 1 ? 0.45 : 0.75), h[0] + (h[1] - h[0]) * r(), c,
      { dome, shape, rnd: r(), vein: 0.82, edge: 0.8, ro: 0.7 });
  }
}

// ------------------------------------------------------------------ recipes: (layer, ctx) -> void

const RECIPES = {
  lawn(L, ctx) {
    const { st } = ctx;
    baseGround(L, ctx, P.soil, P.thatch, { freq: 8 });
    blades(L, ctx, {
      coverage: 3.2, len: [0.02, 0.05], width: [0.003, 0.005], h1: [0.35, 0.9],
      color: (a, b, c) => grassColor(st.green, st.dry * 0.4, a, b, c, 0.06),
    });
    if (st.green > 0.3) clover(L, ctx, Math.round(ctx.area * 25 * st.green), 0.5, { flowers: st.flowers * 0.35 });
  },

  pasture(L, ctx) {
    const { N, st } = ctx;
    baseGround(L, ctx, P.soil, P.thatch, { freq: 5 });
    const clump = fbm(N, { freq: 6, octaves: 3, seed: ctx.s(3) });
    const dens = clump.map((v) => Math.min(1, Math.max(0.12, (v - 0.25) * 2.4)));
    blades(L, ctx, {
      coverage: 3.2, len: [0.05, 0.13], width: [0.004, 0.008], density: dens, h1: [0.3, 1],
      color: (a, b, c) => grassColor(st.green * 0.95, st.dry * 0.55, a, b, c, 0.1 + st.dry * 0.15),
    });
    // dense darker fescue clumps
    blades(L, ctx, {
      coverage: 1.2, len: [0.08, 0.16], width: [0.005, 0.008], density: clump.map((v) => Math.max(0, (v - 0.55) * 3)), h1: [0.6, 1.1],
      color: (a, b, c) => mul3(grassColor(st.green, st.dry * 0.4, a, b, c, 0.12), 0.85), seed: 8,
    });
    if (st.green > 0.25) {
      clover(L, ctx, Math.round(ctx.area * 6 * st.green), 0.45, { flowers: st.flowers * 0.3 });
      // plantain rosettes: a few broad leaves lying flat
      const r = mulberry32(ctx.s(21));
      for (let i = 0; i < ctx.area * 1.5; i++) {
        const x = r() * N, y = r() * N, a0 = r() * 6.28;
        const c = vary(lin('#4d7a2c'), r(), r(), 0.1, 0.04);
        for (let k = 0; k < 6; k++) {
          const a = a0 + k * 1.05 + r() * 0.3, l = ctx.m(0.06 + r() * 0.05);
          L.leaf(x + Math.cos(a) * l * 0.45, y + Math.sin(a) * l * 0.45, a, l, l * 0.5, 0.35 + r() * 0.2, c, { shape: 1, dome: 0.04, vein: 0.8 });
        }
      }
    }
  },

  meadow(L, ctx) {
    const { N, st } = ctx;
    baseGround(L, ctx, P.soil, P.thatch, { freq: 4 });
    const lodge = fbm(N, { freq: 3, octaves: 2, seed: ctx.s(5) });
    const fallTint = Math.max(0, 1 - st.green * 1.4);   // golden fall / winter
    const color = (a, b, c) => {
      const g = grassColor(st.green * 0.85, st.dry * 0.6, a, b, c, 0.18);
      return fallTint > 0 ? mix3(g, vary(lin('#b39a55'), a, b, 0.15, 0.05), fallTint * 0.6) : g;
    };
    const clump = fbm(N, { freq: 7, octaves: 3, seed: ctx.s(4) });
    const tone = fbm(N, { freq: 3, octaves: 3, seed: ctx.s(6) });
    const dens = clump.map((v) => Math.min(1, Math.max(0.15, (v - 0.3) * 2.2)));
    blades(L, ctx, { coverage: 2.6, len: [0.12, 0.3], width: [0.004, 0.008], h1: [0.3, 1], density: dens, lean: 0.8,
      color: (a, b, c, x, y) => mul3(color(a, b, c), 0.78 + 0.4 * tone[(Math.floor(y) % N) * N + (Math.floor(x) % N)]) });
    // lodged (flattened) grass swirls in winter / late fall, in patches
    const lean = Math.max(0.15, 1 - st.green);
    blades(L, ctx, { coverage: 1.4 * lean + 0.4, len: [0.15, 0.35], width: [0.004, 0.007], h1: [0.5, 0.8], density: lodge,
      color: (a, b, c) => mul3(color(a, b, c), 0.92), dirX: 0.8, dirY: 0.3, seed: 9 });
    // seed heads (summer / fall)
    const r = mulberry32(ctx.s(23));
    const heads = Math.round(ctx.area * 120 * Math.max(0, 1 - Math.abs(st.day - 205) / 110));
    for (let i = 0; i < heads; i++) {
      L.leaf(r() * N, r() * N, r() * 6.28, ctx.m(0.02 + r() * 0.015), ctx.m(0.006), 1.05 + r() * 0.1,
        vary(lin('#b8a070'), r(), r(), 0.15, 0.05), { shape: 1, dome: 0.02 });
    }
    // wildflowers by time of year
    const fl = st.flowers;
    if (fl > 0.02) {
      const d = st.day;
      const palette = d < 150 ? [lin('#e6c829'), lin('#f0eee6'), lin('#c9a0d8')]            // buttercups, fleabane
        : d < 245 ? [lin('#f2f0e8'), lin('#e8d040'), lin('#8aa0e0'), lin('#d888a8')]          // daisy, black-eyed susan, chicory, clover
          : [lin('#e0b820'), lin('#d8b426'), lin('#b9a6e6'), lin('#f0ece2')];                   // goldenrod, asters
      const n = Math.round(ctx.area * 70 * fl);
      for (let i = 0; i < n; i++) {
        const x = r() * N, y = r() * N, c = vary(pick(palette, r()), r(), r(), 0.08, 0.02);
        const cl = d >= 245 && r() < 0.5 ? 6 : 1;                                             // goldenrod plumes: clusters
        for (let k = 0; k < cl; k++) {
          L.stone(x + (r() - 0.5) * ctx.m(0.05) * cl / 2, y + (r() - 0.5) * ctx.m(0.05) * cl / 2,
            Math.max(0.8, ctx.m(0.008 + r() * 0.008)), 1.2 + r() * 0.1, c, { seed: i * 7 + k, shade: 0.3, ro: 0.8, flat: 0.7 });
        }
      }
    }
  },

  'meadow-rocks'(L, ctx) {
    RECIPES.meadow(L, ctx);
    const r = mulberry32(ctx.s(31));
    const n = Math.round(ctx.area * 0.7);
    for (let i = 0; i < n; i++) {
      const x = r() * ctx.N, y = r() * ctx.N, rad = ctx.m(0.07 + r() * r() * 0.22);
      const c = vary(pick(P.greenstone, r()), r(), r(), 0.12, 0.03);
      L.stone(x, y, rad, 0.7 + r() * 0.6, c, { angular: 0.5, seed: ctx.s(500 + i), flat: 0.55, ro: 0.82 });
      lichenOn(L, ctx, x, y, rad, r);
    }
  },

  'field-boulders'(L, ctx) {
    RECIPES.pasture(L, ctx);
    const r = mulberry32(ctx.s(33));
    if (r() < 0.6) {   // an embedded flat rock now and then
      const x = r() * ctx.N, y = r() * ctx.N, rad = ctx.m(0.12 + r() * 0.15);
      L.stone(x, y, rad, 0.55, vary(pick(P.greenstone, r()), r(), r(), 0.1, 0.03), { angular: 0.4, flat: 0.85, seed: ctx.s(77), ro: 0.85 });
      lichenOn(L, ctx, x, y, rad, r);
    }
  },

  'crop-rows'(L, ctx) {
    const { N, st, m } = ctx;
    const cs = st.crop;
    const rows = ctx.def.rows || 4, sp = N / rows;
    const n = fbm(N, { freq: 8, octaves: 4, seed: ctx.s(3) });
    const clod = worley(N, Math.round(N / Math.max(3, m(0.05))), ctx.s(4));
    const wet = st.wet;
    // soil with low planting ridges along the rows (rows run along v = y)
    L.fill((p, x) => {
      const dx = ((x + 0.5) % sp) / sp - 0.5;
      const ridge = Math.cos(dx * Math.PI) ** 2;
      const cl = Math.max(0, 1 - clod.f1[p] / (clod.cellSize * 0.6)) * 0.1;
      const h = ridge * 0.12 + n[p] * 0.06 + cl;
      const c = mix3(mix3(P.soil, P.soilDry, (1 - wet) * (0.3 + ridge * 0.4)), P.soilWet, wet * 0.3);
      return [h, vary(c, n[p], 0.5, 0.2, 0.02), 0.93];
    });
    const r = mulberry32(ctx.s(41));
    // residue: old stalk and leaf pieces lying around
    const res = cs.residue;
    if (res > 0) {
      const k = Math.round(ctx.area * 220 * res);
      for (let i = 0; i < k; i++) {
        const x = r() * N, y = r() * N, a = r() * 6.28, l = m(0.04 + r() * 0.18), w = Math.max(0.8, m(0.006 + r() * 0.012));
        const c = vary(lin(r() < 0.3 ? '#8c7a5a' : '#b8a274'), r(), r(), 0.15, 0.04);
        L.stroke(x, y, Math.cos(a), Math.sin(a), l, w, w * 0.8, 0.2, 0.25, c, mul3(c, 0.9), 0.85);
      }
      // cut stalks in the rows
      if (cs.stage === 'stubble' || cs.stage === 'planted') {
        for (let k2 = 0; k2 < rows; k2++) for (let y = r() * 4; y < N; y += m(0.17) * (0.8 + r() * 0.4)) {
          L.stone((k2 + 0.5) * sp + (r() - 0.5) * 2, y, Math.max(0.9, m(0.012)), 0.45, vary(lin('#c4b088'), r(), r(), 0.1, 0.03), { seed: k2 * 999 + Math.floor(y), shade: 0.5 });
        }
      }
    }
    // plants: each a rosette of arching leaves, along the row every ~17 cm
    if (cs.cover > 0 && cs.stage !== 'stubble' && cs.stage !== 'planted') {
      const leafLen = m(0.05 + 0.5 * cs.height);
      const green = [lin('#3f7a26'), lin('#4d8a2a'), lin('#5c9632'), lin('#447a2a')];
      const dry = [lin('#c2aa78'), lin('#a89060'), lin('#b89a68'), lin('#8f7a52')];
      for (let k2 = 0; k2 < rows; k2++) {
        for (let y = r() * 3; y < N; y += m(0.17) * (0.85 + r() * 0.3)) {
          const x = (k2 + 0.5) * sp + (r() - 0.5) * m(0.03);
          const nl = 4 + Math.floor(cs.height * 8);
          const a0 = r() * 6.28;
          for (let l = 0; l < nl; l++) {
            // corn leaves alternate across the row (perpendicular-ish to the row)
            const a = (l % 2 ? 0 : Math.PI) + (r() - 0.5) * 1.2 + a0 * 0.1;
            const ll = leafLen * (0.5 + 0.5 * r());
            let c = vary(pick(green, r()), r(), r(), 0.12, 0.04);
            c = mix3(c, vary(pick(dry, r()), r(), r(), 0.12, 0.04), Math.min(1, cs.dry * (0.6 + r() * 0.6)));
            const w = Math.max(0.9, m(0.03 + 0.05 * cs.height) * (0.6 + r() * 0.4));
            L.stroke(x, y, Math.cos(a), Math.sin(a) + (r() - 0.5) * 0.6, ll, w, w * 0.3, 0.5 + cs.height * 0.6, 0.35 + cs.height * 0.9 * r(),
              mul3(c, 0.8), mul3(c, 1.05), 0.7);
          }
        }
      }
    }
  },

  'plowed-soil'(L, ctx) {
    const { N, st, m } = ctx;
    const rows = ctx.def.rows || 6, sp = N / rows;
    const n = fbm(N, { freq: 6, octaves: 5, seed: ctx.s(3) });
    const wob = fbm(N, { freq: 3, octaves: 2, seed: ctx.s(5) });
    const clod = worley(N, Math.round(N / Math.max(3, m(0.07))), ctx.s(4), { jitter: 1 });
    const wet = st.wet;
    L.fill((p, x) => {
      const dx = ((x + 0.5 + (wob[p] - 0.5) * sp * 0.25) % sp + sp) % sp / sp;
      const ridge = 0.5 + 0.5 * Math.sin(dx * Math.PI * 2);              // furrow profile
      const cl = Math.max(0, 1 - clod.f1[p] / (clod.cellSize * 0.65));
      const h = ridge * 0.55 + cl * 0.25 * (0.4 + ridge) + n[p] * 0.2;
      // ridge tops dry and lighter, furrow bottoms moist and dark
      let c = mix3(P.soilWet, P.soilDry, Math.min(1, ridge * 0.7 + cl * 0.2 + (1 - wet) * 0.25));
      c = vary(c, clod.id[p], n[p], 0.12, 0.03);
      return [h, c, 0.95 - (1 - ridge) * wet * 0.15];
    });
    const r = mulberry32(ctx.s(43));
    for (let i = 0; i < ctx.area * 25; i++) {           // a little straw residue
      const x = r() * N, y = r() * N, a = r() * 6.28, l = m(0.03 + r() * 0.08);
      const c = vary(lin('#a8946a'), r(), r(), 0.15, 0.04);
      L.stroke(x, y, Math.cos(a), Math.sin(a), l, 1, 0.8, 0.95, 1.0, c, c, 0.85);
    }
  },

  'dry-dirt'(L, ctx) {
    const { N, m } = ctx;
    const n = fbm(N, { freq: 5, octaves: 5, seed: ctx.s(3) });
    const wx = fbm(N, { freq: 4, octaves: 2, seed: ctx.s(6) }), wy = fbm(N, { freq: 4, octaves: 2, seed: ctx.s(7) });
    const cr = worley(N, Math.max(2, Math.round(ctx.def.tile / 0.3)), ctx.s(4), { warp: { x: wx, y: wy, amp: m(0.12) } });
    const grain = fbm(N, { freq: N / 4, octaves: 2, seed: ctx.s(8) });
    const patch = fbm(N, { freq: 3, octaves: 3, seed: ctx.s(9) });
    const base = lin('#9c7c58'), light = lin('#b8987a');
    L.fill((p) => {
      const edge = cr.f2[p] - cr.f1[p];
      const crack = Math.max(0, 1 - edge / 1.3) * Math.max(0, Math.min(1, (patch[p] - 0.5) * 5));
      const h = 0.3 + n[p] * 0.3 - crack * 0.3 + grain[p] * 0.12;
      const c = mul3(vary(mix3(base, light, n[p] * 0.8), grain[p], n[p], 0.1, 0.02), 1 - crack * 0.4);
      return [h, c, 0.95];
    });
    pebbles(L, ctx, Math.round(ctx.area * 160), [0.003, 0.018], 0.75, [lin('#8c8478'), lin('#a49a8a'), lin('#6f6a60'), lin('#b4a890')], { angular: 0.5 });
    blades(L, ctx, { coverage: 0.08, len: [0.03, 0.08], width: [0.002, 0.004], h1: [0.6, 0.9], density: n.map((v) => (v < 0.4 ? 1 : 0)),
      color: (a, b) => vary(pick(P.dormant, a), b, a, 0.1, 0.03), seed: 9 });
  },

  mud(L, ctx) {
    const { N, st, m } = ctx;
    const n = fbm(N, { freq: 4, octaves: 5, seed: ctx.s(3) });
    const f = fbm(N, { freq: 16, octaves: 3, seed: ctx.s(4) });
    const gr = fbm(N, { freq: N / 4, octaves: 2, seed: ctx.s(5) });
    const H = new Float32Array(N * N);
    for (let p = 0; p < N * N; p++) H[p] = n[p] * 0.75 + f[p] * 0.18 + gr[p] * 0.07;
    // hoof / boot prints: pressed crescents
    const r = mulberry32(ctx.s(45));
    for (let i = 0; i < ctx.area * 3; i++) {
      const cx = r() * N, cy = r() * N, rad = m(0.045 + r() * 0.02);
      for (let k = 0; k < 2; k++) {
        const ox = cx + (k ? m(0.025) : -m(0.025)), R = Math.ceil(rad);
        for (let j = -R; j <= R; j++) for (let ii = -R; ii <= R; ii++) {
          const d = Math.hypot(ii / 0.6, j) / rad;
          if (d < 1) H[L.idx(Math.round(ox + ii), Math.round(cy + j))] -= 0.12 * (1 - d * d);
        }
      }
    }
    const water = 0.34 + st.wet * 0.12;                      // puddle level: higher in the wet season
    L.fill((p) => {
      const h = H[p];
      if (h < water) {
        const depth = Math.min(1, (water - h) / 0.08);
        return [water, mix3(lin('#4a3c2e'), lin('#38332c'), depth), 0.06];
      }
      const dry = Math.min(1, (h - water) / 0.35);
      const c = vary(mix3(P.soilWet, lin('#5e4a36'), dry * (1 - st.wet * 0.5)), gr[p], f[p], 0.16, 0.03);
      return [h, c, 0.25 + dry * 0.55];
    });
    twigs(L, ctx, Math.round(ctx.area * 1.5), 0.5, { len: [0.03, 0.12] });
  },

  'forest-floor'(L, ctx) {
    const { N, st } = ctx;
    // the base this library owns: humus / duff, moss, twigs. The leaf carpet comes from the built-in litter below
    // (leaves: true, the default) or from an external litter input (AvioWeave Trees' groundLitter) at render time.
    const n = baseGround(L, ctx, P.humus, lin('#4a3626'), { freq: 5, amp: 0.15 });
    const moss = fbm(N, { freq: 5, octaves: 4, seed: ctx.s(9) });
    const mossCol = mix3(P.mossDry, P.moss, Math.max(0.3, st.green));
    // duff: decomposed, dark, small fragments
    leafLitter(L, ctx, Math.round(ctx.area * 900), [lin('#4a3828'), lin('#3e3024'), lin('#55412e')], { h: [0.1, 0.3], size: [0.015, 0.04], dome: 0.02, seed: 18 });
    twigs(L, ctx, Math.round(ctx.area * 22), 0.55);
    // moss cushions in patches
    for (let p = 0; p < N * N; p++) {
      const k = moss[p];
      if (k > 0.72) L.put(p, 0.5 + (k - 0.72) * 1.2 + n[p] * 0.05, vary(mul3(mossCol, 0.8), n[p], k, 0.25, 0.05), 0.95);
    }
    if (ctx.leaves) {
      // matted older leaves (all year), then the fresh fall layer on top
      leafLitter(L, ctx, Math.round(ctx.area * 260), P.oldLeaf, { h: [0.3, 0.7], fade: 0.3, seed: 19 });
      const fresh = st.fresh;
      if (fresh > 0.02) leafLitter(L, ctx, Math.round(ctx.area * 300 * fresh), P.fall, { h: [0.65, 1], fade: 1 - fresh, seed: 20, dome: 0.1 });
      // acorns and hickory nuts
      pebbles(L, ctx, Math.round(ctx.area * 6), [0.007, 0.012], 0.9, [lin('#7a5a32'), lin('#8a6a3a')], { angular: 0, seed: 22, ro: 0.5 });
    }
    // new green: seedlings and small plants in spring and summer
    if (st.under > 0.05) {
      const r = mulberry32(ctx.s(47));
      const k = Math.round(ctx.area * 9 * st.under);
      for (let i = 0; i < k; i++) {
        const x = r() * N, y = r() * N, a0 = r() * 6.28, nl = 3 + Math.floor(r() * 4);
        const c = vary(lin(r() < 0.5 ? '#44702a' : '#557a30'), r(), r(), 0.12, 0.04);
        for (let l = 0; l < nl; l++) {
          const a = a0 + (l * 6.28) / nl, len = ctx.m(0.025 + r() * 0.035);
          L.leaf(x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5, a, len, len * 0.6, 1.05 + r() * 0.1, c, { dome: 0.05, vein: 0.8 });
        }
      }
    }
  },

  'pine-needles'(L, ctx) {
    const { N, st } = ctx;
    baseGround(L, ctx, lin('#3e2c1e'), lin('#54402c'), { freq: 6, amp: 0.1 });
    const fresh = 0.3 + st.fresh * 0.7;
    const cols = [lin('#a0683a'), lin('#8a5a32'), lin('#6e4a2e'), lin('#b57a45'), lin('#7d5a3a')];
    blades(L, ctx, { coverage: 3, len: [0.05, 0.1], width: [0.0012, 0.0018], h0: 0.1, h1: [0.2, 0.9], lean: 1,
      color: (a, b, c) => mix3(vary(pick(cols, a), b, c, 0.18, 0.05), lin('#5e4630'), (1 - fresh) * c * 0.6), ro: 0.6 });
    twigs(L, ctx, Math.round(ctx.area * 10), 0.8);
    // cones: elongated, scaly
    const r = mulberry32(ctx.s(49));
    for (let i = 0; i < ctx.area * 1.2; i++) {
      const x = r() * N, y = r() * N, a = r() * 6.28, l = ctx.m(0.05 + r() * 0.03);
      for (let k = 0; k < 5; k++) {
        const t = k / 4 - 0.5;
        L.stone(x + Math.cos(a) * l * t, y + Math.sin(a) * l * t, Math.max(0.9, ctx.m(0.012) * (1 - Math.abs(t))), 1.2, vary(lin('#6a4a2e'), r(), r(), 0.15, 0.03), { seed: i * 5 + k, shade: 0.5, angular: 0.6 });
      }
    }
  },

  sand(L, ctx) {
    const { N, m, st } = ctx;
    const n = fbm(N, { freq: 3, octaves: 3, seed: ctx.s(3) });
    const g = fbm(N, { freq: Math.min(N / 2, 64), octaves: 2, seed: ctx.s(4) });
    const grain = fbm(N, { freq: N / 4, octaves: 2, seed: ctx.s(5) });
    const k = Math.max(2, Math.round(ctx.def.tile / 0.09));                 // ripple wavelength ~9 cm
    const base = lin('#c2ae8a'), gray = lin('#a89c84'), dark = lin('#6e6656');
    const wet = st.wet * 0.25;
    L.fill((p, x, y) => {
      const ph = ((y + n[p] * N * 0.18) / N) * k + g[p] * 0.6;
      const s = Math.sin(ph * Math.PI * 2);
      const rip = (0.5 + 0.5 * Math.sign(s) * Math.pow(Math.abs(s), 0.7)) * (0.35 + 0.65 * n[p]);   // ripples fade in patches
      const h = rip * 0.6 + n[p] * 0.25 + grain[p] * 0.15;
      let c = mix3(base, gray, n[p] * 0.7);
      c = mix3(c, dark, Math.max(0, 0.25 - rip) * 0.5 * (grain[p] > 0.55 ? 1 : 0.3));   // heavy minerals in troughs
      c = vary(c, grain[p], g[p], 0.08, 0.02);
      return [h, mul3(c, 1 - wet), 0.92 - wet * 0.3];
    });
    pebbles(L, ctx, Math.round(ctx.area * 12), [0.004, 0.015], 0.95, P.rock, { angular: 0.1, ro: 0.6 });
    void m;
  },

  'river-rocks'(L, ctx) {
    const { N, m } = ctx;
    baseGround(L, ctx, lin('#7a7260'), lin('#948a74'), { freq: 8, amp: 0.05 });
    const r = mulberry32(ctx.s(51));
    // three passes of rounded cobbles, big to small, jittered grid so they pack
    for (const [cell, rmin, rmax, h] of [[0.16, 0.45, 0.62, 1], [0.08, 0.35, 0.55, 0.65], [0.035, 0.3, 0.5, 0.4]]) {
      const C = Math.max(2, Math.round(ctx.def.tile / cell)), cs = N / C;
      const px0 = r() * cs, py0 = r() * cs;   // shift each pass's grid so gaps don't line up on the tile edge
      for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
        const x = px0 + (i + 0.5 + (r() - 0.5) * 0.7) * cs, y = py0 + (j + 0.5 + (r() - 0.5) * 0.7) * cs;
        const rad = cs * (rmin + (rmax - rmin) * r());
        let c = vary(pick(P.rock, r()), r(), r(), 0.16, 0.04);
        if (r() < 0.15) c = mix3(c, lin('#6a6a40'), 0.35);      // algae-stained
        L.stone(x, y, rad, h * (0.75 + 0.25 * r()), c, { angular: 0.08, seed: ctx.s(i * 977 + j * 31 + cell * 1e4), flat: 0.15, shade: 0.3, ro: 0.55 });
      }
    }
    void m;
  },

  gravel(L, ctx) {
    const { N } = ctx;
    baseGround(L, ctx, lin('#6e6a62'), lin('#85807a'), { freq: 8, amp: 0.05 });
    const r = mulberry32(ctx.s(53));
    const pal = [lin('#9a9892'), lin('#8a8780'), lin('#b5b2aa'), lin('#a8a49a'), lin('#7e7a72'), lin('#b0a490')];
    for (const [cell, h] of [[0.022, 1], [0.012, 0.7]]) {
      const C = Math.max(2, Math.round(ctx.def.tile / cell)), cs = N / C;
      const px0 = r() * cs, py0 = r() * cs;
      for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
        L.stone(px0 + (i + 0.5 + (r() - 0.5) * 0.8) * cs, py0 + (j + 0.5 + (r() - 0.5) * 0.8) * cs, Math.max(0.8, cs * (0.4 + r() * 0.3)), h * (0.7 + 0.3 * r()),
          vary(pick(pal, r()), r(), r(), 0.12, 0.03), { angular: 0.75, seed: ctx.s(i * 131 + j * 7 + h * 1000), flat: 0.5, shade: 0.2, ro: 0.85 });
      }
    }
  },

  scree(L, ctx) {
    const { N, st } = ctx;
    baseGround(L, ctx, lin('#3e3428'), lin('#4e4434'), { freq: 5, amp: 0.05 });
    if (st.fresh > 0.05) leafLitter(L, ctx, Math.round(ctx.area * 40 * st.fresh), P.fall, { h: [0.05, 0.15], seed: 20 });
    const r = mulberry32(ctx.s(55));
    for (const [cell, h] of [[0.4, 1], [0.18, 0.6], [0.08, 0.35]]) {
      const C = Math.max(2, Math.round(ctx.def.tile / cell)), cs = N / C;
      const px0 = r() * cs, py0 = r() * cs;
      for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
        if (r() < 0.12) continue;
        const x = px0 + (i + 0.5 + (r() - 0.5) * 0.8) * cs, y = py0 + (j + 0.5 + (r() - 0.5) * 0.8) * cs, rad = cs * (0.42 + r() * 0.22);
        L.stone(x, y, rad, h * (0.7 + 0.3 * r()), vary(pick(P.greenstone, r()), r(), r(), 0.14, 0.03),
          { angular: 0.85, seed: ctx.s(i * 313 + j * 17 + cell * 1e4), flat: 0.6, shade: 0.22, ro: 0.82 });
        if (cell > 0.1 && r() < 0.35) lichenOn(L, ctx, x, y, rad, r);
      }
    }
    void N;
  },

  outcrop(L, ctx) {
    const { N, st, m } = ctx;
    const n = fbm(N, { freq: 2, octaves: 6, seed: ctx.s(3) });
    const fine = fbm(N, { freq: 16, octaves: 3, seed: ctx.s(5) });
    const wx = fbm(N, { freq: 3, octaves: 3, seed: ctx.s(6) }), wy = fbm(N, { freq: 3, octaves: 3, seed: ctx.s(7) });
    const li = fbm(N, { freq: 6, octaves: 4, seed: ctx.s(8) });
    // two joint sets (near-perpendicular fracture planes, as in Blue Ridge greenstone), wobbly and broken up
    const k1 = Math.max(2, Math.round(ctx.def.tile / 1.4)), k2 = Math.max(2, Math.round(ctx.def.tile / 2.1));
    const bands = Math.max(2, Math.round(ctx.def.tile / 0.35));
    const crackGreen = mix3(P.mossDry, P.moss, st.green);
    const jw = m(0.02);
    const cr = new Float32Array(N * N);
    L.fill((p, x, y) => {
      const u = (x + (wx[p] - 0.5) * N * 0.12) / N, v = (y + (wy[p] - 0.5) * N * 0.12) / N;
      const d1 = Math.abs(((u * k1 + 0.5) % 1 + 1) % 1 - 0.5) * N / k1;               // px to joint set 1
      const d2 = Math.abs((((v + u * 0.25) * k2 + 0.5) % 1 + 1) % 1 - 0.5) * N / k2;   // px to joint set 2
      const open1 = li[p] > 0.38 ? 1 : 0, open2 = n[p] > 0.42 ? 1 : 0;                  // joints die out in places
      const crack = Math.max(open1 * Math.max(0, 1 - d1 / jw), open2 * Math.max(0, 1 - d2 / jw));
      cr[p] = crack;
      // blocks between joints are rounded off by weathering
      const edge = Math.min(open1 ? d1 : 1e3, open2 ? d2 : 1e3);
      const round = Math.min(1, edge / m(0.25));
      const strata = 0.5 + 0.5 * Math.sin(((y + wx[p] * N * 0.3) / N) * bands * Math.PI * 2);
      const h = 0.25 + n[p] * 0.4 + round * 0.2 + strata * 0.04 + fine[p] * 0.08 - crack * 0.3;
      let c = vary(mix3(lin('#77766e'), lin('#8e8a80'), strata * 0.35 + n[p] * 0.4), fine[p], li[p], 0.12, 0.03);
      c = mix3(c, lin('#55524c'), Math.max(0, 0.45 - n[p]) * 0.6 + (1 - round) * 0.15);   // dark weathering
      const lich = Math.max(0, (li[p] - 0.6) * 3.5) * (fine[p] > 0.45 ? 1 : 0.5);
      if (lich > 0) c = mix3(c, li[p] > 0.78 ? P.lichen[2] : P.lichen[0], Math.min(0.6, lich));
      if (crack > 0.25) c = mix3(lin('#2e2820'), crackGreen, n[p] * 0.8);
      return [h, c, 0.82 - lich * 0.05];
    });
    // grass tufts in the cracks
    const dens = cr.map((v) => (v > 0.1 ? 0.9 : 0));
    blades(L, ctx, { coverage: 0.3, len: [0.04, 0.12], width: [0.003, 0.006], density: dens, h1: [0.5, 0.75],
      color: (a, b, c) => grassColor(st.green, st.dry, a, b, c, 0.25), seed: 12 });
  },

  marsh(L, ctx) {
    const { N, st, m } = ctx;
    const n = fbm(N, { freq: 4, octaves: 4, seed: ctx.s(3) });
    const water = 0.42 + st.wet * 0.08;
    L.fill((p) => {
      const h = n[p] * 0.6;
      if (h < water * 0.6) return [water * 0.6, mix3(lin('#2a3032'), lin('#333a30'), n[p]), 0.05];   // standing water
      return [h, vary(lin('#3b3226'), n[p], 0.5, 0.15, 0.03), 0.4];
    });
    const r = mulberry32(ctx.s(57));
    const g = st.marsh;
    const sedge = (a, b, c) => mix3(vary(pick([lin('#a89462'), lin('#9a8a5c'), lin('#b8a070')], a), b, c, 0.15, 0.04),
      vary(pick([lin('#5a7a30'), lin('#4e6e2a'), lin('#6a8a3a')], b), a, c, 0.15, 0.04), Math.max(0, Math.min(1, g + (a - 0.5) * 0.3)));
    // tussocks: blades radiating from clump centers
    const k = Math.round(ctx.area * 9);
    for (let i = 0; i < k; i++) {
      const x = r() * N, y = r() * N, nb = 40 + Math.floor(r() * 50), big = r() < 0.25;   // big = cattail clump
      for (let b = 0; b < nb; b++) {
        const a = r() * 6.28, l = m((big ? 0.25 : 0.12) + r() * (big ? 0.35 : 0.18));
        const w = Math.max(0.9, m(big ? 0.012 : 0.004));
        const c = sedge(r(), r(), r());
        L.stroke(x + (r() - 0.5) * m(0.05), y + (r() - 0.5) * m(0.05), Math.cos(a), Math.sin(a), l, w, w * 0.3, 0.7, 0.75 + r() * 0.45, mul3(c, 0.6), mul3(c, 1.05), 0.75);
      }
      if (big && st.day > 160 && st.day < 340) {          // cattail heads
        for (let c2 = 0; c2 < 3; c2++) {
          const a = r() * 6.28;
          L.leaf(x + (r() - 0.5) * m(0.1), y + (r() - 0.5) * m(0.1), a, m(0.12), m(0.03), 1.4, vary(lin('#5a3a22'), r(), r(), 0.1, 0.02), { shape: 1, dome: 0.05, vein: 1 });
        }
      }
    }
  },

  snow(L, ctx) {
    const { N } = ctx;
    const n = fbm(N, { freq: 3, octaves: 6, seed: ctx.s(3) });
    const f = fbm(N, { freq: 24, octaves: 2, seed: ctx.s(4) });
    const white = lin('#eef1f5'), blue = lin('#c6d2e4');
    L.fill((p) => {
      const h = n[p] * 0.85 + f[p] * 0.15;
      return [h, mix3(blue, white, Math.min(1, 0.35 + h * 0.9)), 0.55 + f[p] * 0.25];
    });
    blades(L, ctx, { coverage: 0.015, len: [0.04, 0.1], width: [0.003, 0.005], h0: 0.9, h1: [1, 1.1], density: n.map((v) => (v < 0.45 ? 1 : 0)),
      color: (a, b) => vary(pick(P.dormant, a), b, a, 0.15, 0.03), seed: 9 });
  },
};

function lichenOn(L, ctx, x, y, rad, r) {
  const k = Math.floor(r() * 4);
  for (let i = 0; i < k; i++) {
    const a = r() * 6.28, d = r() * rad * 0.6;
    const px = Math.round(x + Math.cos(a) * d), py = Math.round(y + Math.sin(a) * d);
    const lr = Math.max(0.8, rad * (0.12 + r() * 0.2));
    const c = vary(pick(P.lichen, r()), r(), r(), 0.1, 0.03);
    const R = Math.ceil(lr);
    for (let j = -R; j <= R; j++) for (let ii = -R; ii <= R; ii++) {
      if (Math.hypot(ii, j) > lr) continue;
      const p = L.idx(px + ii, py + j);
      if (L.H[p] > 0.5) { L.R[p] = c[0]; L.G[p] = c[1]; L.B[p] = c[2]; }   // paint only on the stone top
    }
  }
}

// ------------------------------------------------------------------ bake

/**
 * Bake a surface. options: season (key) | date | dayOfYear, seed (integer variant, default 0), size (px, a power of
 * two; or quality: 'low' | 'medium' | 'high' = 128 / 256 / 512), leaves (forest-floor only: false = bare duff and
 * moss, for an external leaf-litter input).
 * Returns { key, size, day, seed, tile, albedoHeight, normalRough (Uint8Array RGBA, size*size*4), average
 * (linear RGB of the albedo, the color the surface has from altitude), averageHex, roughness, ao, height (means) }.
 */
export function bakeSurface(type, options = {}) {
  const def = getSurface(type);
  const opt = typeof options === 'string' ? { season: options } : options;
  const N = opt.size || QUALITY_SIZE[opt.quality || 'medium'] || 256;
  if (N & (N - 1)) throw new Error('size must be a power of two');
  const { day } = resolveSeason(opt.season != null || opt.date != null || opt.dayOfYear != null ? opt : 'summer');
  const seed = opt.seed | 0;
  const base = hash32(strSeed(def.key), seed);
  const ctx = {
    N, def, st: groundState(day), seed, leaves: opt.leaves !== false,
    m: (meters) => (meters * N) / def.tile,                     // meters -> pixels
    area: def.tile * def.tile,                                  // m2 per tile (counts are per m2 x area)
    s: (k) => hash32(base, k),
  };
  const L = new Layer(N);
  RECIPES[def.key](L, ctx);
  return finish(L, def, ctx, day, seed);
}

function finish(L, def, ctx, day, seed) {
  const N = L.N, NN = N * N;
  // height -> 0..1 (robust range: 0.5% .. 99.5%)
  const sorted = Float32Array.from(L.H).sort();
  const lo = sorted[Math.floor(NN * 0.005)], hi = sorted[Math.floor(NN * 0.995)];
  const H = new Float32Array(NN);
  for (let p = 0; p < NN; p++) H[p] = Math.max(0, Math.min(1, (L.H[p] - lo) / Math.max(1e-6, hi - lo)));
  // ambient occlusion from cavities: how far below the local average height a texel sits
  const avg = blur(N, H, Math.max(1, N / 48), 2);
  const avg2 = blur(N, H, Math.max(2, N / 12), 2);
  const AO = new Float32Array(NN);
  for (let p = 0; p < NN; p++) {
    const cav = Math.max(0, avg[p] - H[p]) * 1.6 + Math.max(0, avg2[p] - H[p]) * 0.8;
    AO[p] = Math.max(0.3, Math.min(1, 1 - cav));
  }
  // normals from height (meters), with wrap: texel size = tile / N
  const texel = def.tile / N;
  const k = (def.heightRange / texel) * def.normal * 0.5;
  const albedoHeight = new Uint8Array(NN * 4), normalRough = new Uint8Array(NN * 4);
  let sr = 0, sg = 0, sb = 0, sro = 0, sao = 0, sh = 0;
  const aoAlb = def.aoAlbedo ?? 0.55;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1 + N) % N) * N, yp = ((y + 1) % N) * N, yo = y * N;
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) % N, xp = (x + 1) % N, p = yo + x;
      // 3x3 Sobel
      const dx = (H[ym + xp] + 2 * H[yo + xp] + H[yp + xp] - H[ym + xm] - 2 * H[yo + xm] - H[yp + xm]) / 8;
      const dy = (H[yp + xm] + 2 * H[yp + x] + H[yp + xp] - H[ym + xm] - 2 * H[ym + x] - H[ym + xp]) / 8;
      let nx = -dx * k * 2, ny = -dy * k * 2;
      const len = Math.hypot(nx, ny, 1);
      nx /= len; ny /= len;
      const ao = AO[p];
      const shade = 1 - aoAlb * (1 - ao);              // part of the occlusion baked into the albedo (top-down look)
      const o = p * 4;
      albedoHeight[o] = Math.round(linearToSrgb(L.R[p] * shade) * 255);
      albedoHeight[o + 1] = Math.round(linearToSrgb(L.G[p] * shade) * 255);
      albedoHeight[o + 2] = Math.round(linearToSrgb(L.B[p] * shade) * 255);
      albedoHeight[o + 3] = Math.round(H[p] * 255);
      normalRough[o] = Math.round((nx * 0.5 + 0.5) * 255);
      normalRough[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalRough[o + 2] = Math.round(Math.max(0.03, Math.min(1, L.Ro[p])) * 255);
      normalRough[o + 3] = Math.round(ao * 255);
      sr += SRGB_LUT[albedoHeight[o]]; sg += SRGB_LUT[albedoHeight[o + 1]]; sb += SRGB_LUT[albedoHeight[o + 2]];
      sro += normalRough[o + 2]; sao += normalRough[o + 3]; sh += albedoHeight[o + 3];
    }
  }
  const average = [sr / NN, sg / NN, sb / NN];
  return {
    key: def.key, size: N, day, seed, tile: def.tile, albedoHeight, normalRough, average, averageHex: hexOf(average),
    roughness: sro / NN / 255, ao: sao / NN / 255, height: sh / NN / 255,
  };
}

const SRGB_LUT = new Float32Array(256).map((_, i) => srgbToLinear(i / 255));

// ------------------------------------------------------------------ average colors (far tiles, minimaps)

const avgCache = new Map();
/**
 * The color a surface has from altitude in a season: { linear: [r,g,b], srgb: [0..255 x3], hex, roughness }.
 * The material fades to exactly this (its own bake's mean) far away, so far tiles and minimaps match.
 * options: { seed, size (default 256, the medium-quality texture), leaves }.
 */
export function getAverageColor(type, season = 'summer', options = {}) {
  const def = getSurface(type);
  const size = options.size || 256;
  const s = typeof season === 'object' ? season : { season };
  const key = `${def.key}|${JSON.stringify(s)}|${options.seed | 0}|${size}|${options.leaves !== false}`;
  let v = avgCache.get(key);
  if (!v) {
    const b = bakeSurface(def, { ...s, seed: options.seed | 0, size, leaves: options.leaves });
    v = { linear: b.average, srgb: b.average.map((c) => Math.round(linearToSrgb(c) * 255)), hex: b.averageHex, roughness: b.roughness };
    avgCache.set(key, v);
  }
  return v;
}

/**
 * Color for 3D grass blades on a surface in a season (linear RGB): the surface's average lifted to blade-top
 * brightness and pulled toward the season's grass color, so blades match the ground they stand on.
 */
export function bladeColor(type, season = 'summer') {
  const def = getSurface(type);
  const s = typeof season === 'object' ? season : { season };
  const st = groundState(resolveSeason(s).day);
  const avg = getAverageColor(def.key, s).linear;
  let g = mix3(P.dormant[0], mix3(P.lush[1], P.summer[3], Math.min(1, st.dry * 1.2)), st.green);
  if (def.key === 'marsh') g = mix3(P.dormant[2], lin('#5a7a30'), st.marsh);
  return mix3(mul3(avg, 1.35), g, 0.55);
}

/** Every surface's average color for one season: { key: { linear, srgb, hex, roughness } }. */
export function averageColors(season = 'summer', options = {}) {
  const out = {};
  for (const s of SURFACES) out[s.key] = getAverageColor(s.key, season, options);
  return out;
}
