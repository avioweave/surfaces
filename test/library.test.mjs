// The library surface: catalog, terrain mapping, exports, docs, generic shader chunks, no network or DOM in src/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../src/index.js';

const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const wiring = fs.readFileSync(new URL('../docs/SIM-WIRING.md', import.meta.url), 'utf8');
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
const srcDir = new URL('../src/', import.meta.url);
const srcFiles = fs.readdirSync(srcDir, { recursive: true }).filter((f) => f.endsWith('.js'));

test('catalog: at least the 16 requested surface types, unique keys, sane fields', () => {
  const need = ['lawn', 'pasture', 'crop-rows', 'meadow', 'meadow-rocks', 'field-boulders', 'plowed-soil', 'dry-dirt', 'mud',
    'forest-floor', 'sand', 'river-rocks', 'gravel', 'scree', 'outcrop', 'marsh', 'snow'];
  for (const k of need) assert.ok(S.SURFACE_KEYS.includes(k), k);
  assert.equal(new Set(S.SURFACE_KEYS).size, S.SURFACES.length);
  for (const s of S.SURFACES) {
    assert.ok(s.tile > 0 && s.heightRange > 0 && s.blend >= 0 && s.litter >= 0 && s.litter <= 1, s.key);
    assert.ok(['hex', 'offset', 'rows'].includes(s.tiling), s.key);
    if (s.tiling === 'rows') assert.ok(s.rows >= 2, s.key);
    if (s.scatter) assert.ok(S.ROCK_KINDS[s.scatter.kind], s.key);
  }
  assert.throws(() => S.getSurface('lava'));
});

test('terrain mapping covers AvioWeave Terrain\'s 12 classes in palette order', () => {
  const names = ['shadow/unknown', 'grass/lawn', 'forest canopy', 'crop/field', 'bare soil', 'water', 'asphalt road',
    'asphalt lot', 'concrete', 'dark roof', 'light roof', 'gravel'];
  assert.deepEqual(S.TERRAIN_CLASSES.map((c) => c.name), names);
  S.TERRAIN_CLASSES.forEach((c, i) => {
    assert.equal(c.index, i);
    for (const k of [c.surface, ...(c.alternatives || []), ...(c.edge || [])]) if (k) assert.ok(S.SURFACE_KEYS.includes(k), k);
  });
  assert.equal(S.surfaceForClass(1), 'pasture');
  assert.equal(S.surfaceForClass(1, { nearBuilding: true }), 'lawn');
  assert.equal(S.surfaceForClass('forest canopy', { nlcd: 42 }), 'pine-needles');
  assert.equal(S.surfaceForClass(1, { slope: 1.2 }), 'outcrop');
  assert.equal(S.surfaceForClass(5), null);
  for (const v of Object.values(S.NLCD_SURFACES)) if (v) assert.ok(S.SURFACE_KEYS.includes(v), v);
});

test('one quality knob drives tiers: distances grow and features switch on with quality', () => {
  const [l, m, h] = ['low', 'medium', 'high'].map((q) => S.qualitySettings(q));
  assert.ok(l.size < m.size && m.size < h.size);
  assert.ok(l.tier[1] < m.tier[1] && m.tier[1] < h.tier[1]);
  assert.equal(l.blades.enabled, false);
  assert.ok(h.blades.radius > m.blades.radius && h.scatter.boulder > m.scatter.boulder);
  assert.equal(S.tierAt(1.7, 'medium'), 'near');
  assert.equal(S.tierAt(100, 'medium'), 'mid');
  assert.equal(S.tierAt(600, 'medium'), 'far');
  assert.deepEqual(S.DETAIL_TIERS, ['near', 'mid', 'far']);
});

test('generic shader chunks are standalone (no uniforms, no surface names) and used by the material', () => {
  for (const c of [S.NOISE_GLSL, S.HEX_TILING_GLSL, S.HEIGHT_BLEND_GLSL]) {
    assert.ok(!/\buniform\b|\bvarying\b|\bsL[0-9]\b/.test(c));
  }
  const mat = fs.readFileSync(new URL('material.js', srcDir), 'utf8');
  for (const f of ['awTriGrid', 'awHexTap', 'awHexWeights', 'awHeightBlendScore', 'awHeightBlendWeight', 'awNoise']) assert.ok(mat.includes(f), f);
});

test('src/ has no network, DOM or file access and no image files', () => {
  for (const f of srcFiles) {
    const t = fs.readFileSync(new URL(f, srcDir), 'utf8');
    assert.ok(!/\bfetch\(|XMLHttpRequest|document\.|localStorage|https?:\/\/|import\s.*node:/.test(t), f);
  }
  const all = fs.readdirSync(srcDir, { recursive: true });
  assert.ok(!all.some((f) => /\.(png|jpe?g|webp|ktx2?|basis)$/i.test(f)));
});

test('package, version, exports and docs agree', () => {
  assert.equal(S.VERSION, pkg.version);
  assert.equal(pkg.name, '@avioweave/surfaces');
  assert.equal(pkg.private, true);
  assert.equal(pkg.devDependencies.three, '0.187.0');
  for (const k of ['createSurfaceMaterial', 'createSurfaceBlend', 'createTerrainClassBlend', 'scatterRocks', 'planRocks',
    'createGrassBlades', 'getAverageColor', 'averageColors', 'bakeSurface', 'seedFromLocation', 'setLitter', 'QUALITY',
    'surfaceForClass', 'bakeInWorker', 'HEX_TILING_GLSL']) {
    assert.ok(readme.includes(k), `README documents ${k}`);
  }
  for (const s of S.SURFACES) assert.ok(readme.includes('`' + s.key + '`'), `README lists ${s.key}`);
  for (const w of ['groundLitter', 'createTerrainClassBlend', 'setLitter', 'seedFromLocation']) assert.ok(wiring.includes(w), `SIM-WIRING mentions ${w}`);
  assert.ok(readme.includes('avioweave/plants') && readme.includes('avioweave/materials'));
});
