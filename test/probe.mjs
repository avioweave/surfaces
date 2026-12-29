// Quick probe: open one view, report errors, screenshot.
//   BASE=<url of the demo folder> node test/probe.mjs <hashParams> <out.png> [--gpu]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [hash = 'view=gallery', out = 'test/out/probe.png'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const gpu = process.argv.includes('--gpu');
const args = gpu ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text().slice(0, 1500)); });
await page.goto((process.env.BASE || 'http://127.0.0.1:18751/docs/') + '#' + hash, { waitUntil: 'load' });
await page.waitForFunction(() => window.demo, null, { timeout: 240000 }).catch((e) => errors.push('timeout ' + e));
const info = await page.evaluate(() => { window.demo.pause(); window.demo.render(0.05); window.demo.render(0.05); return { gpu: window.demo.gpu(), info: window.demo.info(), px: window.demo.groundPixels() }; }).catch((e) => String(e));
console.log(JSON.stringify(info));
await page.screenshot({ path: out });
console.log(errors.join('\n') || 'no errors');
await browser.close();
