# Wiring AvioWeave Sim to this library (not done yet)

AvioWeave Sim (github.com/avioweave/sim) draws ground today with `MeshLambertMaterial` per terrain tile: an aerial
photo texture when tiles have one (`web/js/terrain.js`, `buildMesh`), otherwise vertex colors from height and slope
(`groundColor` in `web/js/sitemode.js`: field / pasture / forest / rock tints). AvioWeave Terrain
(github.com/avioweave/terrain) replaces the photos with a 1-2 m class map (12 classes, palette PNG) plus a 4-8 m
color tint. This library supplies what each class looks like. Nothing below has been done in the sim; this page is
the plan for whoever wires it.

## 1. Vendor the library

Copy `src/` to `web/vendor/avioweave-surfaces/` (no build step). It imports only `three` (the sim already vendors
r187, the version this library is tested with). Optional: serve `src/bake-worker.js` too and bake in a module
worker (`bakeInWorker`) so season changes don't stall a frame (a 256 px layer takes ~0.1-0.3 s on the main thread).

## 2. One material per tile, shared textures

```js
import { createTerrainClassBlend, classTextureFromIndices } from '../vendor/avioweave-surfaces/index.js';

// once: the 12 terrain classes -> surfaces (TERRAIN_CLASSES), season from the sim clock, quality from settings
const proto = createTerrainClassBlend({
  classTexture: classTextureFromIndices(firstTileIndices, w, h), bounds: firstTileBox,
  season: { date: simDate },                        // simdate.js
  quality: settings.groundQuality,                  // 'low' | 'medium' | 'high' (one knob)
});
// per tile (in buildMesh, instead of MeshLambertMaterial): shares the baked GPU textures
const mat = proto.forArea({ classTexture: classTextureFromIndices(tile.classes, w, h), bounds: [e0, -n1, e1, -n0] });
```

- `bounds` are world x / z: the sim's x = east, z = -north, so a tile box `[e0, n0, e1, n1]` is
  `[e0, -n1, e1, -n0]`, and texel row 0 must be the tile's NORTH edge (z = -n1). The terrain PNGs are written
  north-up, so no flip is needed when decoding row by row.
- The class PNG is palette-indexed. Decoding it through a canvas gives palette colors, not indices: either ship
  the index map as an 8-bit grayscale PNG / raw `.u8` from the terrain pipeline, or map the 12 palette colors
  back to indices after `getImageData` (exact colors are in avt/classify.py `MATERIALS`).
- Ground is projected from world x / z, so the tiles need no UVs, and neighboring tiles line up without seams.
  The material only needs vertex normals (the sim's tiles have them).
- Classes without a natural surface (water, roads, lots, concrete, roofs) draw the `fallback` surface (default
  `pasture`) under whatever covers them. Pass `surfaces: { 5: 'mud' }` etc. to change any class's surface, or use
  `surfaceForClass(cls, { nlcd, nearBuilding, slope })` to pick lawn vs pasture vs meadow, pine needles, scree and
  outcrop per tile and build a custom class map (up to 32 classes, 16 layers).
- Color tint: the material multiplies `material.color` and, with `vertexColors: true`, the vertex colors (three's
  color stage runs after this library's albedo). Write vertex colors = `tint / getAverageColor(surface).linear`
  (clamped 0.6-1.6) to keep real-world variation from the terrain tint without losing the texture.

## 3. Seasons, snow, litter

- `material.setSeason({ date })` when the sim day changes (rebakes; cache keyed by day, so call it once per day,
  not per frame). The season keys match AvioWeave Trees (`bloom`, `spring`, `summer`, `fall`, `late-fall`,
  `winter`, `snow`).
- `material.setSnow(cover)` from `weather.js` (0..1, cheap: a uniform).
- AvioWeave Trees v0.3.0 (in progress) adds `groundLitter(area, date)`: seasonal leaf carpet, seeds, nuts and cones under the
  crowns. Feed it straight in: `material.setLitter({ map, bounds, density: 1 })` where `map` is an RGBA texture
  (rgb = litter color, a = density) over `bounds`, or `{ color, density }` for a single value. Each surface shows
  litter by its `litter` acceptance (forest floors 1, lawns 0.7, water edges 0.3). Ownership: this library draws
  the base forest floor (soil, duff, needle bed, moss); trees owns tree-specific litter. When trees supplies litter,
  bake the forest floor bare with `leaves: false` on that layer so the built-in generic leaves don't double up.

## 4. Rocks and grass

```js
import { scatterRocks, createGrassBlades, planRocks } from '../vendor/avioweave-surfaces/index.js';

// per tile, after its heights load: deterministic by world position (seedFromLocation), so any load order works
const boulders = scatterRocks({ area: [e0, -n1, e1, -n0], kind: 'boulder', density: 0.0025, seed: 1,
  ground: (x, z) => terrain.heightAt(x, -z), mask: (x, z) => classAt(x, z) === GRASS ? 0.4 : 0,
  quality: settings.groundQuality });
scene.add(boulders.mesh);                      // one BatchedMesh draw call per tile and kind
// every frame: boulders.update(camera)        // distance limit + near / far geometry, only after the camera moves

// one global grass field around the camera
const grass = createGrassBlades({ type: 'pasture', season: { date: simDate }, quality: settings.groundQuality,
  ground: (x, z) => terrain.heightAt(x, -z), mask: (x, z) => grassy(classAt(x, z)) ? 1 : 0 });
scene.add(grass.mesh);
// every frame: grass.update(camera, clockSeconds); it hides itself above ~0.45 x its radius
```

`planRocks` is pure, so a worker can plan a tile and hand the Float32Array to `scatterRocks({ plan })`.
Placement uses `seedFromLocation` on world cells: the same place always gets the same rocks and tufts, however the
tiles are split or ordered (tested in test/placement.test.mjs).

## 5. Detail tiers in the sim

One knob, `quality`, sets the texture size (128 / 256 / 512 px), the tier distances (`QUALITY[q].tier`: near /
far-start / far-end), normal-map range, grass radius and density, and rock draw distances. Past the far tier the
material costs no texture taps at all (average color + macro noise), which is what an aircraft at altitude sees.
Expect: walking = full detail and blades; pattern altitude = textures fading, no blades; cruise = averages.

## 6. Checks after wiring

- Compare a screenshot of a tile with the class map: every class should read as its surface up close, and the
  far color should match `docs/COLORS.md`.
- `node test/browser-demo.mjs --gpu` style probe on the sim: no console errors, no black pixels, frame time per
  tier at a walking, a 40 m and a 600 m camera.
