// Bakes: deterministic, tileable (opposite edges match like neighboring texels), seasonal, average colors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { bakeSurface, getAverageColor, SURFACES, MAIN_SEASONS, srgbToLinear, groundState, resolveSeason, SEASONS } from '../src/index.js';

const sha = (b) => crypto.createHash('sha256').update(b.albedoHeight).update(b.normalRough).digest('hex');

test('same type + season + seed + size = the same bytes; another seed differs', () => {
  for (const key of ['meadow-rocks', 'river-rocks', 'crop-rows', 'forest-floor']) {
    const a = bakeSurface(key, { season: 'fall', seed: 3, size: 64 });
    const b = bakeSurface(key, { season: 'fall', seed: 3, size: 64 });
    const c = bakeSurface(key, { season: 'fall', seed: 4, size: 64 });
    assert.equal(sha(a), sha(b), key);
    assert.notEqual(sha(a), sha(c), key + ' seed');
  }
});

// Seam check: the difference across the wrap (last column -> first column) must look like the difference between
// any two neighboring interior columns. A seam shows up as a much bigger jump at the wrap.
function seamRatio(b, buf, channels) {
  const N = b.size;
  const at = (x, y, c) => buf[(y * N + x) * 4 + c];
  // dir 0: across columns (x wrap), dir 1: across rows (y wrap). Compare the wrap jump with the mean jump between
  // neighboring interior texels in the same direction, and with the pair half a tile in (same phase for rows).
  const ratio = (dir) => {
    const d = (k, j, c) => (dir ? Math.abs(at(j, k - 1, c) - at(j, k, c)) : Math.abs(at(k - 1, j, c) - at(k, j, c)));
    const w = (j, c) => (dir ? Math.abs(at(j, N - 1, c) - at(j, 0, c)) : Math.abs(at(N - 1, j, c) - at(0, j, c)));
    let wrap = 0, inner = 0, innerN = 0, half = 0;
    for (const c of channels) for (let j = 0; j < N; j++) {
      wrap += w(j, c); half += d(N / 2, j, c);
      for (let k = 1; k < N; k += 3) { inner += d(k, j, c); innerN++; }
    }
    const n = N * channels.length;
    return wrap / n / Math.max(inner / innerN, half / n, 1e-3);
  };
  return { x: ratio(0), y: ratio(1) };
}

test('every surface tiles: opposite edges differ no more than neighboring texels (albedo, height, normal)', () => {
  for (const s of SURFACES) {
    for (const season of ['summer', 'winter']) {
      const b = bakeSurface(s.key, { season, size: 256 });
      for (const [name, buf, ch] of [['albedo', b.albedoHeight, [0, 1, 2]], ['height', b.albedoHeight, [3]], ['normal', b.normalRough, [0, 1]]]) {
        const r = seamRatio(b, buf, ch);
        assert.ok(r.x < 1.8 && r.y < 1.8, `${s.key} ${season} ${name}: wrap/inner x ${r.x.toFixed(2)} y ${r.y.toFixed(2)}`);
      }
    }
  }
});

test('the reported average is the mean of the baked albedo, and stable across texture sizes', () => {
  for (const s of SURFACES) {
    const b = bakeSurface(s.key, { season: 'summer', size: 64 });
    let r = 0;
    for (let p = 0; p < 64 * 64; p++) r += srgbToLinear(b.albedoHeight[p * 4] / 255);
    assert.ok(Math.abs(r / 4096 - b.average[0]) < 1e-6, s.key);
    // medium (256) vs high (512) materials fade to nearly the same far color
    const a256 = getAverageColor(s.key, 'summer', { size: 256 }).linear, a512 = getAverageColor(s.key, 'summer', { size: 512 }).linear;
    const d = Math.max(...a256.map((v, i) => Math.abs(v - a512[i]) / Math.max(0.02, a512[i])));
    assert.ok(d < 0.25, `${s.key}: 256 vs 512 px average differ by ${(d * 100).toFixed(0)}%`);
  }
});

test('seasons: grass is green in summer and tan in winter; fresh leaves color the fall forest floor', () => {
  const gr = (key, season) => { const a = getAverageColor(key, season).linear; return a[1] / a[0]; };
  for (const key of ['lawn', 'pasture', 'meadow']) {
    assert.ok(gr(key, 'summer') > (key === 'meadow' ? 1.0 : 1.15), `${key} summer green ${gr(key, 'summer')}`);
    assert.ok(gr(key, 'winter') < gr(key, 'summer') * 0.85, `${key} winter browner`);
  }
  const ff = (s) => getAverageColor('forest-floor', s).linear;
  assert.ok(ff('fall')[0] / ff('fall')[2] > ff('summer')[0] / ff('summer')[2], 'fall litter warmer');
  // corn: canopy in summer, stubble in winter
  assert.ok(gr('crop-rows', 'summer') > 1.4 && gr('crop-rows', 'winter') < 1.1);
});

test('season keys and dates match AvioWeave Trees (bloom, spring, summer, fall, late-fall, winter, snow)', () => {
  assert.deepEqual(Object.keys(SEASONS), ['bloom', 'spring', 'summer', 'fall', 'late-fall', 'winter', 'snow']);
  assert.equal(resolveSeason('fall').day, 295);         // Oct 22
  assert.equal(resolveSeason({ date: '2026-10-22' }).day, 295);
  assert.equal(resolveSeason('snow').snow, 1);
  assert.deepEqual(MAIN_SEASONS, ['spring', 'summer', 'fall', 'winter']);
  const w = groundState(15), s = groundState(130);
  assert.ok(w.green < 0.2 && s.green > 0.95);
  assert.throws(() => resolveSeason('monsoon'));
});

test('forest floor without built-in leaves (for an external litter input) is darker duff, not leaf colored', () => {
  const a = bakeSurface('forest-floor', { season: 'fall', size: 64 }), b = bakeSurface('forest-floor', { season: 'fall', size: 64, leaves: false });
  assert.ok(b.average[0] < a.average[0], 'no fresh fall leaves');
});

test('bakes are reasonably fast (256 px)', () => {
  const t0 = performance.now();
  bakeSurface('meadow', { season: 'summer', size: 256 });
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `${ms} ms`);
});
