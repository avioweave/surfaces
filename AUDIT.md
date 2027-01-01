# Audit: Lewis's 1km² blended-surface complaints

Scope: verify each of Lewis's five reported problems with the 1km² blended patch demo is *genuinely*
fixed (not just claimed in a commit message), fix what wasn't, and keep the live Pages demo honest.

Starting point: commit `6034b7a` ("Patch demo: vary grass by class, slope-gate crops, river-following
water, real wheel zoom, wider boundary wobble") already claimed to address all five items. Each was
independently re-verified against a running GPU-rendered instance of the demo (`test/browser-demo.mjs
--gpu`, `test/probe.mjs --gpu`, and custom camera probes), not taken on the commit message's word.

## 1. Grass-type variety (mowed lawn vs shaggy pasture) — VERIFIED FIXED
`docs/demo.js` calls `createGrassBlades` twice: once masked to pasture/meadow/meadowRocks/boulders
using the catalog's `pasture` blade type (`height 0.45m`, src/surfaces.js), once masked to `lawn` using
the catalog's `lawn` blade type (`height 0.07m`). Confirmed visually at walking height: the lawn patch
renders as short, flat, mowed-looking grass with no visible blade geometry at eye height; the pasture
area a few dozen meters away renders tall (~0.45m), dense, wind-shaped blades. Screenshots taken during
this audit (not committed, see Evidence below).

## 2. Hard, high-contrast zone edges — VERIFIED MOSTLY FIXED
`src/material.js`'s blend warp was widened from 1.6 to 6, plus two fixed-wavelength noise octaves were
added so edge roughening doesn't wash out as warp amplitude grows (previously a coherent shift, not
actual roughening). At walking/low-flight altitude (the range the 1.7m/40m camera presets use), class
boundaries (crop-field edges, pasture, meadow) are visibly irregular and mottled, not smooth geometric
lines — confirmed with fresh GPU screenshots at several vantage points. At extreme aerial distance
(600m, `patch-far` preset) boundaries read closer to pixelated/stairstepped because the 2m/texel class
map is a few screen pixels per texel at that range — this is a texture-resolution aliasing artifact at
an altitude well past the demo's intended "fly-over" range, not the original hard-edge bug; not
reworked further (see Out of scope).

## 3. Farm fields confined to level terrain — VERIFIED FIXED (re-confirmed numerically)
`makePatchData()`'s parcel land-use hash has no terrain awareness on its own; `parcelUse()` now gates it
by slope (crop needs slope ≤ 0.1, demotes to pasture up to 0.22, else meadow). Re-ran a standalone
replica of the exact height/parcel/slope math in `test/demo-patch.test.mjs` (now part of `npm test`):
of the classifier's cells, 55% of the **raw**, ungated crop-parcel hash falls on slope > 0.1, but
**0%** of the **final**, gated crop classification does. New regression test locks this in.

## 4. Mouse zoom in/out in the fly/patch demo — VERIFIED FIXED (functional check added)
The wheel handler dollies the camera along its forward vector; Shift+wheel keeps the old move-speed
adjustment. Wrote `test/wheel-check.mjs`, a Playwright script that dispatches real `wheel` events on
the canvas and asserts on `camera.position`: a plain wheel event moved the camera ~3 units toward the
view direction; an immediately following Shift+wheel event produced **zero** camera movement (distance
0.0). This is a functional check, not just a code read.

## 5. River / terrain z-fighting — FOUND A REAL GAP, FIXED DURING THIS AUDIT
The z-fighting itself (a single flat `size × size` water plane spanning the whole 1024m tile, crossing
hills far from the channel) was genuinely fixed by `buildRiverRibbon()`, which follows `riverX(z)` and
is bounded to the channel's width. Confirmed: a camera placed well away from the channel
(`[-450, -450]`) shows zero floating/z-fighting water plane.

**However**, the ribbon's height was computed as `min(height(left-bank), height(centerline),
height(right-bank)) - sink`. The channel cross-section is a parabola (V-shaped, deepest at the
centerline), so the centerline sample is *always* the minimum — the water plane ends up barely 0.15m
below the single deepest point of the channel, and the parabolic walls rise above it within about a
meter on either side. Net effect: the "river" was essentially invisible up close (confirmed with a
top-down GPU screenshot directly over the channel: pure ground color, no blue/teal anywhere), only
reading as a thin antialiased teal thread from far away where the sub-pixel strip blends with the
surrounding dirt. This wasn't a z-fighting bug, but it made the "river" fix hollow — no visible water,
which isn't what was asked for.

**Fix applied in this audit**: sample the two banks *inside* the channel width (`±9m`, short of the
channel's 13m edge) instead of the centerline, and take the min of those two. This sets the water
surface above most of the V-shaped bed (filling it, like a real river) while staying low enough that it
remains hidden under the real banks further out. Re-verified: top-down screenshot now shows a
continuous teal water surface filling the channel; eye-level screenshot shows a believable winding
river with banks; the away-from-channel screenshot is unchanged (still no floating plane/z-fight).

## Evidence
All verification screenshots were generated fresh during this audit via `test/browser-demo.mjs --gpu`
and ad-hoc Playwright probes positioning `window.demo.camera` directly (not committed — regenerate with
`node test/browser-demo.mjs <base> test/out --gpu --quick`, or `BASE=... node test/probe.mjs '<hash>'
out.png --gpu` for a single view). `test/demo-patch.test.mjs` and `test/wheel-check.mjs` are the two new
committed checks; everything else was confirmed by direct visual/functional inspection against a
running GPU-rendered page, not by reading code or trusting prior commit messages.

## Out of scope / not reworked further
- **Class-map texel aliasing at extreme altitude** (item 2, far-aerial case): the blend warp fix holds
  up well through the documented fly-over range (1.7m–40m). At the 600m `far` preset, boundaries show
  texture-resolution stairstepping rather than the original hard-edge bug. Fixing this would mean
  raising the class map resolution (currently 512×512 over 1024m) or driving warp amplitude from
  camera distance, which is a real performance/complexity tradeoff Lewis hasn't asked to make; flagging
  it rather than guessing at a budget.
- **River visual tuning beyond "visibly exists and fills its bed"**: the new fill width (±9m of a 13m
  channel) was chosen to look right in the sampled views, not derived from a physical model. No flow
  animation, foam/shoreline effects, or variable width by flow volume were attempted — out of scope
  for a z-fighting/visibility fix.
- **avioweave/sim wiring**: per the project's own docs (`docs/SIM-WIRING.md`), this repo deliberately
  does not touch the flight sim integration; none of Lewis's five complaints required it.
