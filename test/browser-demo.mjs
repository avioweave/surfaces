// Headless browser check, screenshots and frame-time numbers for the demo.
//   NODE_PATH=<dir with playwright> node test/browser-demo.mjs [baseUrl] [outDir] [--gpu] [--quick]
// Serve the repo root first (python3 -m http.server 18751 --bind 127.0.0.1). Checks: no console errors; every
// surface draws in every season (close camera); gallery / matrix / transitions / patch views draw; perf for each
// quality tier on the 1 km2 patch from a walking, a mid and an aerial camera (frame time with a GPU sync per frame,
// so SwiftShader numbers mean nothing: use --gpu). Writes <outDir>/perf.json and screenshots.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const pos = args.filter((a) => !a.startsWith('--'));
const base = (pos[0] || 'http://127.0.0.1:18751').replace(/\/$/, '');
const out = pos[1] || path.resolve('test/out');
const gpu = args.includes('--gpu'), quick = args.includes('--quick'), perfOnly = args.includes('--perf');
fs.mkdirSync(out, { recursive: true });

const launchArgs = gpu
  ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
  if (m.type() === 'warning' && /THREE|shader|WebGL: INVALID/i.test(m.text()) && !/GPU stall/.test(m.text())) errors.push('warning: ' + m.text());
});
await page.goto(base + '/docs/#view=gallery', { waitUntil: 'load' });
await page.waitForFunction(() => window.demo, null, { timeout: 600000 });
await page.evaluate(() => window.demo.pause());
const meta = await page.evaluate(() => ({ gpu: window.demo.gpu(), surfaces: window.demo.surfaces, seasons: window.demo.seasons }));
console.log('renderer:', meta.gpu);

const fails = [];
const set = (s, preset) => page.evaluate(async ([s, preset]) => {
  await window.demo.set({ snow: 0, litter: false, scatter: true, blades: true, ...s });
  if (preset) window.demo.look(preset);
  window.demo.render(0.05); window.demo.render(0.05);
  return { ...window.demo.info(), px: window.demo.groundPixels() };
}, [s, preset || null]);
const check = (name, info, minShare = 0.2) => {
  if (info.px.share < minShare || info.px.colors < 25 || info.px.black > 0.03) fails.push(`${name}: share ${info.px.share.toFixed(3)} colors ${info.px.colors} black ${info.px.black.toFixed(3)}`);
};
const shot = async (name, s, preset) => {
  const info = await set(s, preset);
  // screenshots without the controls and readouts (README images)
  await page.evaluate(() => { for (const id of ['stats', 'help', 'bar']) document.getElementById(id).style.visibility = 'hidden'; });
  await page.screenshot({ path: path.join(out, name + '.png') });
  await page.evaluate(() => { for (const id of ['stats', 'help', 'bar']) document.getElementById(id).style.visibility = ''; });
  console.log(name.padEnd(28), info.calls, 'calls', info.triangles, 'tris', 'colors', info.px.colors, 'rocks', info.rocks.join('/'), 'blades', info.blades);
  check(name, info, 0.1);
  return info;
};

// every surface x season, close camera, medium quality
if (!perfOnly) {
const seasons = quick ? ['summer'] : meta.seasons;
let n = 0;
const t0 = Date.now();
for (const surface of meta.surfaces) for (const season of seasons) {
  const info = await set({ view: 'surface', surface, season, quality: 'medium', preset: 'close' }, 'close');
  if (season === 'snow') { if (info.px.share < 0.4 || info.px.colors < 4) fails.push(`${surface} snow: blank`); } else check(`${surface} ${season}`, info, 0.4);
  n++;
}
console.log(`surface x season: ${n} renders in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

for (const season of ['spring', 'summer', 'fall', 'winter']) await shot('gallery-' + season, { view: 'gallery', season, quality: 'medium' });
await shot('matrix', { view: 'matrix' });
await shot('surface-meadow-rocks-close', { view: 'surface', surface: 'meadow-rocks', season: 'summer', quality: 'high', preset: 'close' }, 'close');
await shot('surface-field-boulders-mid', { view: 'surface', surface: 'field-boulders', season: 'fall', quality: 'high', preset: 'mid' }, 'mid');
await shot('surface-forest-floor-fall', { view: 'surface', surface: 'forest-floor', season: 'fall', quality: 'high', preset: 'close' }, 'close');
await shot('surface-forest-floor-litter', { view: 'surface', surface: 'forest-floor', season: 'summer', quality: 'high', preset: 'close', litter: true }, 'close');
await shot('surface-river-rocks-close', { view: 'surface', surface: 'river-rocks', season: 'summer', quality: 'high', preset: 'close' }, 'close');
await shot('surface-crop-rows-mid', { view: 'surface', surface: 'crop-rows', season: 'summer', quality: 'high', preset: 'mid' }, 'mid');
await shot('surface-lawn-snow', { view: 'surface', surface: 'lawn', season: 'winter', quality: 'high', preset: 'close', snow: 0.5 }, 'close');
await shot('blend-summer', { view: 'blend', season: 'summer', quality: 'high', preset: 'mid' }, 'mid');
await shot('blend-close', { view: 'blend', season: 'summer', quality: 'high', preset: 'close' }, 'close');
await shot('patch-close', { view: 'patch', season: 'summer', quality: 'high', preset: 'close' }, 'close');
await shot('patch-mid-fall', { view: 'patch', season: 'fall', quality: 'high', preset: 'mid' }, 'mid');
await shot('patch-far', { view: 'patch', season: 'summer', quality: 'high', preset: 'far' }, 'far');
await shot('patch-far-winter-snow', { view: 'patch', season: 'snow', quality: 'high', preset: 'far' }, 'far');
}

// perf: quality tier x camera on the 1 km2 patch (summer, rocks + blades on). Baseline: the near-empty gallery
// frame, i.e. the cost of the sync readback itself.
const perf = { renderer: meta.gpu, viewport: '1280x720', runs: [] };
await set({ view: 'gallery', season: 'summer', quality: 'low' });
perf.baseline = await page.evaluate((frames) => window.demo.perf(frames), gpu ? 120 : 3);
console.log(`perf baseline (19 quads) ${perf.baseline.ms.toFixed(2)} ms  gpu ${perf.baseline.gpuMs == null ? '-' : perf.baseline.gpuMs.toFixed(2)} ms`);
for (const quality of ['low', 'medium', 'high']) {
  await set({ view: 'patch', season: 'summer', quality, preset: 'close' }, 'close');
  for (const preset of ['close', 'mid', 'far']) {
    const r = await page.evaluate(([preset, frames]) => { window.demo.look(preset); for (let i = 0; i < 4; i++) window.demo.render(0.05); return { ...window.demo.perf(frames), ...window.demo.info() }; }, [preset, gpu ? 120 : 3]);
    const pass = { close: 'walking (1.7 m)', mid: 'low flight (40 m)', far: 'aerial (600 m)' }[preset];
    perf.runs.push({ quality, camera: pass, ms: +r.ms.toFixed(2), gpuMs: r.gpuMs == null ? null : +r.gpuMs.toFixed(2), fps: +r.fps.toFixed(0), calls: r.calls, triangles: r.triangles, rocks: r.rocks.reduce((a, b) => a + b, 0), blades: r.blades });
    console.log(`perf ${quality.padEnd(6)} ${pass.padEnd(18)} ${r.ms.toFixed(2)} ms  gpu ${r.gpuMs == null ? '-' : r.gpuMs.toFixed(2)} ms  ${r.fps.toFixed(0)} fps  ${r.calls} calls  ${(r.triangles / 1000).toFixed(0)}k tris  blades ${r.blades}`);
  }
}
fs.writeFileSync(path.join(out, 'perf.json'), JSON.stringify(perf, null, 2) + '\n');

console.log('errors:', errors.length ? errors.slice(0, 20) : 'none');
console.log('fails:', fails.length ? fails : 'none');
await browser.close();
process.exit(errors.length || fails.length ? 1 : 0);
