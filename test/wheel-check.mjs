// Functional wheel-zoom check: dispatch real wheel events on the canvas and verify the camera
// actually dollies (position changes), and that Shift+wheel does NOT move the camera (speed-only).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto((process.env.BASE || 'http://127.0.0.1:18751/docs/') + '#view=patch&quality=low', { waitUntil: 'load' });
await page.waitForFunction(() => window.demo, null, { timeout: 120000 });
await page.evaluate(() => { window.demo.look('mid'); window.demo.render(0.05); });
const before = await page.evaluate(() => window.demo.camera.position.toArray());
const speedBefore = await page.evaluate(() => window.demo.state);
await page.mouse.move(640, 360);
await page.mouse.wheel(0, -400); // scroll "up" -> zoom in
await page.evaluate(() => window.demo.render(0.05));
const afterZoomIn = await page.evaluate(() => window.demo.camera.position.toArray());
await page.keyboard.down('Shift');
const beforeShift = afterZoomIn;
await page.mouse.wheel(0, -400);
await page.evaluate(() => window.demo.render(0.05));
const afterShiftWheel = await page.evaluate(() => window.demo.camera.position.toArray());
await page.keyboard.up('Shift');
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
console.log(JSON.stringify({
  before, afterZoomIn, afterShiftWheel,
  dollyDistance: dist(before, afterZoomIn),
  shiftWheelMoveDistance: dist(beforeShift, afterShiftWheel),
}));
await browser.close();
