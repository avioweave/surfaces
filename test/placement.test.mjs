// Placement: rocks and grass come from world-quantized location seeds, so revisiting a place, splitting an area
// into chunks or loading tiles in another order gives exactly the same props.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRocks, planGrass, seedFromLocation, rockGeometry, ROCK_KINDS } from '../src/index.js';

const S = planRocks.STRIDE;
const records = (plan, stride) => {
  const out = new Map();
  for (let k = 0; k < plan.length; k += stride) out.set(`${plan[k].toFixed(4)},${plan[k + 2].toFixed(4)}`, Array.from(plan.slice(k, k + stride)));
  return out;
};
const ground = (x, z) => 0.01 * x + 0.02 * z;

test('seedFromLocation is stable within a cell and differs between cells', () => {
  assert.equal(seedFromLocation(10.1, 20.2, 1, 5), seedFromLocation(10.9, 20.7, 1, 5));
  assert.notEqual(seedFromLocation(10.1, 20.2, 1, 5), seedFromLocation(11.1, 20.2, 1, 5));
  assert.notEqual(seedFromLocation(10.1, 20.2, 1, 5), seedFromLocation(10.1, 20.2, 1, 6));
  assert.equal(seedFromLocation(-0.5, -0.5, 1), seedFromLocation(-0.1, -0.9, 1));
});

test('rocks: two halves (in either order) give exactly the rocks of the whole area', () => {
  for (const kind of Object.keys(ROCK_KINDS)) {
    const density = kind === 'cobble' ? 1 : kind === 'rock' ? 0.1 : 0.004;
    const whole = records(planRocks({ area: [-120, -80, 120, 80], kind, density, seed: 7, ground }), S);
    const right = records(planRocks({ area: [0, -80, 120, 80], kind, density, seed: 7, ground }), S);
    const left = records(planRocks({ area: [-120, -80, 0, 80], kind, density, seed: 7, ground }), S);
    assert.equal(left.size + right.size, whole.size, kind);
    for (const [k, v] of [...right, ...left]) assert.deepEqual(v, whole.get(k), kind + ' ' + k);
    assert.ok(whole.size > 0, kind);
  }
});

test('rocks: density is about right, mask and seed are honored', () => {
  const area = [0, 0, 400, 400];
  const n = planRocks({ area, kind: 'boulder', density: 0.003, seed: 1, cluster: 0 }).length / S;
  assert.ok(n > 0.003 * 160000 * 0.75 && n < 0.003 * 160000 * 1.25, `boulders ${n}`);
  assert.equal(planRocks({ area, kind: 'rock', density: 0.1, mask: () => 0 }).length, 0);
  const a = planRocks({ area, kind: 'rock', density: 0.05, seed: 1 }), b = planRocks({ area, kind: 'rock', density: 0.05, seed: 2 });
  assert.notDeepEqual(Array.from(a.slice(0, 16)), Array.from(b.slice(0, 16)));
  // sizes in the kind's range, sunk into the ground
  for (let k = 0; k < a.length; k += S) {
    assert.ok(a[k + 3] >= ROCK_KINDS.rock.size[0] && a[k + 3] <= ROCK_KINDS.rock.size[1]);
    assert.ok(a[k + 1] < 0);
  }
});

test('grass: tufts near two camera positions agree where both are inside the full-density radius', () => {
  const G = planGrass.STRIDE;
  const p1 = records(planGrass({ center: [0, 0], radius: 20, density: 30, nearRadius: 8, ground, seed: 2 }), G);
  const p2 = records(planGrass({ center: [3, 2], radius: 20, density: 30, nearRadius: 8, ground, seed: 2 }), G);
  let shared = 0;
  for (const [k, v] of p1) {
    const [x, , z] = v;
    if (Math.hypot(x, z) < 7.5 && Math.hypot(x - 3, z - 2) < 7.5) { assert.deepEqual(p2.get(k), v, k); shared++; }
  }
  assert.ok(shared > 1000, `shared ${shared}`);
});

test('rock geometry: deterministic, near level has more triangles than far, unit size', () => {
  for (const kind of Object.keys(ROCK_KINDS)) {
    const a = rockGeometry(kind, 3, 0), b = rockGeometry(kind, 3, 0), f = rockGeometry(kind, 3, 1);
    assert.deepEqual(Array.from(a.attributes.position.array.slice(0, 30)), Array.from(b.attributes.position.array.slice(0, 30)));
    assert.ok(a.attributes.position.count > f.attributes.position.count);
    a.computeBoundingBox();
    const s = a.boundingBox.getSize(a.boundingBox.min.clone());
    assert.ok(Math.max(s.x, s.y, s.z) < 1.4 && Math.max(s.x, s.y, s.z) > 0.6, kind);
    assert.ok(a.attributes.color && a.attributes.normal);
  }
});
