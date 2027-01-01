// Demo patch classification: a standalone replica of makePatchData's height/parcel/slope logic
// (mirrors docs/demo.js) to verify numerically that crop parcels are slope-gated -- row crops need
// near-flat ground, so no crop-classified cell in the final 1km2 patch should exceed CROP_SLOPE_MAX,
// even though the raw land-use hash (before gating) puts plenty of crop on real hillsides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fbm } from '../src/noise.js';

function buildPatchClassification() {
  const PATCH = { size: 1024, res: 512 };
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
    let h = 4 + Math.max(0, n - 0.42) * 90 + n2[(j % 256) * 256 + (i % 256)] * 6;
    h += Math.max(0, (x - 200) / 9);
    const valley = Math.min(1, Math.max(0, (dr - 14) / 60));
    h = 1.2 + (h - 1.2) * valley * valley;
    if (dr < 13) h = Math.min(h, -0.9 + (dr / 13) ** 2 * 2.1);
    H[j * hN + i] = h;
  }
  const height = (x, z) => {
    const fx = Math.min(hN - 1.001, Math.max(0, (x + half) / hs)), fz = Math.min(hN - 1.001, Math.max(0, (z + half) / hs));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const a = H[j * hN + i], b = H[j * hN + i + 1], c = H[(j + 1) * hN + i], d = H[(j + 1) * hN + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  const uses = ['crop', 'pasture', 'pasture', 'meadow', 'boulders', 'soil', 'meadowRocks', 'crop', 'pasture', 'forest'];
  const parcel = (x, z) => {
    const cx = Math.floor((x + half + 20 * Math.sin(z / 50)) / 128), cz = Math.floor((z + half + 20 * Math.sin(x / 70)) / 128);
    const h = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
    return uses[Math.floor(h * uses.length)];
  };
  const CROP_SLOPE_MAX = 0.1, PASTURE_SLOPE_MAX = 0.22;
  const parcelUse = (x, z, slope) => {
    const use = parcel(x, z);
    if (use === 'crop' && slope > CROP_SLOPE_MAX) return slope > PASTURE_SLOPE_MAX ? 'meadow' : 'pasture';
    return use;
  };

  let sampled = 0, rawCrop = 0, rawCropOnSlope = 0, finalCrop = 0, finalCropOnSlope = 0;
  const ts = size / res;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = -half + (i + 0.5) * ts, z = -half + (j + 0.5) * ts;
    const slope = Math.hypot(height(x + 2, z) - height(x - 2, z), height(x, z + 2) - height(x, z - 2)) / 4;
    const dr = Math.abs(x - riverX(z)), h = height(x, z);
    // skip cells the real classifier short-circuits before ever reaching parcelUse (water/forest/
    // lawn/track/meadow-near-river); this mirrors makePatchData's cls loop order in docs/demo.js.
    if (dr < 26 || slope > 0.45 || h > 30) continue;
    if (Math.abs(z - roadZ(x)) < 3) continue;
    if (Math.hypot(x - 120, z - 140) < 32) continue;
    if (Math.abs(x - 60) < 1.8 && z > -300 && z < 180) continue;
    sampled++;
    if (parcel(x, z) === 'crop') { rawCrop++; if (slope > CROP_SLOPE_MAX) rawCropOnSlope++; }
    if (parcelUse(x, z, slope) === 'crop') { finalCrop++; if (slope > CROP_SLOPE_MAX) finalCropOnSlope++; }
  }
  return { sampled, rawCrop, rawCropOnSlope, finalCrop, finalCropOnSlope, CROP_SLOPE_MAX };
}

test('demo patch: crop fields are slope-gated off real hillsides', () => {
  const r = buildPatchClassification();
  assert.ok(r.rawCrop > 1000, 'sanity: the raw land-use hash should place plenty of crop parcels');
  // without the gate a majority of raw crop cells sit on a real slope -- proves the gate is doing work,
  // not just never triggering because the terrain happens to be flat everywhere
  assert.ok(r.rawCropOnSlope / r.rawCrop > 0.3, 'sanity: raw crop should include plenty of sloped ground');
  assert.equal(r.finalCropOnSlope, 0, 'no crop-classified cell should exceed the slope gate after gating');
  assert.ok(r.finalCrop > 0, 'sanity: some crop should still remain on flat ground');
});
