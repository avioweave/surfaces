<a href="https://avioweave.github.io/"><img src="https://avioweave.github.io/brand/avioweave-icon-rounded.svg" width="32" alt="AvioWeave"></a>

# AvioWeave Surfaces

<img src="icon.svg" width="72" height="72" alt="icon" align="right">


Procedural, tileable natural ground for three.js: mowed lawn, pasture, corn rows, meadow, meadow with rocks, fields
with boulders, plowed soil, dry dirt, mud, forest floor (leaf litter or pine needles), sand, river rocks, gravel,
scree, rocky outcrop, marsh and snow, each through a Virginia year (spring green-up, summer, fall, dormant winter,
snow). Every texture is drawn in code from seeded noise: the library downloads nothing and uses no photos.

AvioWeave Surfaces. Part of the AvioWeave family of browser-based flight simulator projects. AvioWeave is a
collection of open-source libraries that connects physical flight simulator hardware to web browsers, enabling
cross-platform cockpit integration without manufacturer-specific desktop software. This library draws what each
[AvioWeave Terrain](https://github.com/avioweave/terrain) ground class looks like, from a walking eye height up to
cruise altitude.

**See the family together:** [AvioWeave Sim](https://github.com/avioweave/sim) is a browser sim where you drive and fly a real county (Warren County, Virginia). Live demo: https://avioweave.github.io/sim/
All AvioWeave libraries: https://github.com/avioweave (site: https://avioweave.github.io/)

**Live demo:** https://avioweave.github.io/surfaces/ (any browser with WebGL 2): every surface in every season, one
surface to walk or fly over, transitions, and a 1 km2 blended valley with rocks and grass blades.

Plain JavaScript modules, no build step. [three.js](https://threejs.org/) is the only dependency (a peer
dependency; tested with r187, the same as AvioWeave Trees). Same surface + season + seed = the same texture, and the
same place = the same rocks and grass tufts, every time.

![Walking through the blended valley in summer: pasture with grass blades, a dirt track, wooded and rocky hills](docs/screenshots/patch-walking.jpg)

| | |
| --- | --- |
| ![The valley from 40 m in fall](docs/screenshots/patch-40m-fall.jpg) | ![The valley from 600 m](docs/screenshots/patch-600m.jpg) |
| The 1 km2 valley from 40 m in fall: textures, no blades | From 600 m: average colors only, no texture taps |
| ![Every surface in summer](docs/screenshots/gallery-summer.jpg) | ![Every surface in every season](docs/screenshots/matrix-seasons.jpg) |
| All 18 surfaces, Jul 9 | Spring, summer, fall, winter (low quality) |
| ![Meadow with rocks at eye height](docs/screenshots/meadow-rocks.jpg) | ![Forest floor in fall](docs/screenshots/forest-floor-fall.jpg) |
| Meadow with scattered rocks: grass blades and 3D rocks hiding in it | Hardwood leaf litter, Oct 22 |
| ![River rocks](docs/screenshots/river-rocks.jpg) | ![Sand to meadow transition](docs/screenshots/transitions.jpg) |
| River cobbles: baked texture plus 3D cobbles near the camera | Transitions: rippled sand, river rocks, meadow |
| ![Lawn half covered in snow](docs/screenshots/lawn-half-snow.jpg) | |
| A dormant lawn with 50% snow cover; blades sink into it | |

## Quick start

```html
<script type="importmap">{ "imports": { "three": "https://unpkg.com/three@0.187.0/build/three.module.js" } }</script>
<script type="module">
import * as THREE from 'three';
import { createSurfaceMaterial, scatterRocks, createGrassBlades } from './src/index.js';

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xd6e6ff, 0x6d6450, 1.35), new THREE.DirectionalLight(0xfff2dc, 2.1));
// any mesh: ground is projected from world x / z, so no UVs are needed
const ground = new THREE.PlaneGeometry(1000, 1000, 100, 100).rotateX(-Math.PI / 2);
const material = createSurfaceMaterial({ type: 'meadow-rocks', season: 'fall', seed: 1, quality: 'medium' });
scene.add(new THREE.Mesh(ground, material));
// 3D rocks and near-camera grass (call .update(camera, seconds) every frame)
const rocks = scatterRocks({ area: [-200, -200, 200, 200], kind: 'rock', density: 0.06, seed: 1 });
const grass = createGrassBlades({ type: 'meadow', season: 'fall' });
scene.add(rocks.mesh, grass.mesh);
</script>
```

With npm (not published): add this repository as a dependency; the package name is `@avioweave/surfaces`.

## API

Everything is exported from `src/index.js`. Coordinates: +y up, world x / z (the sim's x = east, z = -north).

### Materials

* **`createSurfaceMaterial({ type, season, seed, scale, quality, ... })`** → `SurfaceMaterial` (a
  `MeshStandardMaterial`) for one surface. `type` a key below; `season` a key (`bloom`, `spring`, `summer`, `fall`,
  `late-fall`, `winter`, `snow`: the same keys and dates as AvioWeave Trees), `{ date }` or `{ dayOfYear }`; `seed`
  an integer variant; `scale` multiplies the tile size; `quality` `'low' | 'medium' | 'high'`. Also `snow` (0..1),
  `rowAngle` (radians: crop rows and furrows), `leaves` (forest floor: `false` = bare duff for an external leaf
  input), `litter`, `color` (tint), `macro`, `mid`, `hex`, `anisotropy`.
* **`createSurfaceBlend({ layers, weights | weightTexture | classTexture, bounds, ... })`**: up to 16 surfaces.
  `layers: [{ type, seed?, scale?, blend? }]`, and one of: `weights: [w0..w3]` (constant), `weightTexture` (+
  `weightTexture2`) RGBA = layers 0-3 (4-7) over `bounds: [x0, z0, x1, z1]`, or `classTexture` + `classMap` (`{
  classIndex: layerIndex }`, up to 32 classes, `fallbackLayer`) over `bounds`. Each pixel blends the 4 nearest class
  texels, wobbled by `warp` (m, default 1.5) and **height-blended** (`blendSharpness`, default 0.18) so rocks poke
  through grass and grass through sand instead of a soft cross-fade.
* **`createTerrainClassBlend({ classTexture, bounds, surfaces, fallback, ... })`**: a blend straight from an
  AvioWeave Terrain class map (12 classes, palette order), one layer per distinct surface.
* `SurfaceMaterial` methods: `setSeason(season)` (rebakes; cached per day), `setSnow(cover)`, `setRowAngle(rad)`,
  `setWeights([...])`, `setWeightTextures(t0, t1, bounds)`, `setClassMap(tex, map, bounds, fallback)`,
  **`setLitter({ color, density, map, bounds })`** (an external litter / leaf-cover input such as AvioWeave Trees'
  `groundLitter`; each surface shows it by its `litter` acceptance), `setQuality(q)` (tier distances),
  `averageColor(i)`, `forArea({ classTexture, bounds })` (a copy for another tile that shares the GPU textures),
  `dispose()`.
* Helpers: `classTextureFromIndices(u8, w, h)`, `weightTextureFromArray(rgba, w, h)`, `bakesToTextures`,
  `cachedBake`, `clearBakeCache`, `MAX_LAYERS` (16).

### Colors, bakes, seasons

* **`getAverageColor(type, season, { seed, size })`** → `{ linear, srgb, hex, roughness }`: the color the surface has
  from altitude (the mean of its bake). The material fades to exactly this far away, so far tiles and minimaps match.
  **`averageColors(season)`** for every surface; table in [docs/COLORS.md](docs/COLORS.md). `bladeColor(type, season)`.
* **`bakeSurface(type, { season | date | dayOfYear, seed, size | quality, leaves })`** → `{ albedoHeight,
  normalRough, average, roughness, ao, ... }`: two RGBA byte arrays (albedo sRGB + height; normal xy + roughness +
  AO). Pure JS, no three.js or DOM: runs in node and workers. **`bakeInWorker(worker, type, options)`** with a module
  worker on `src/bake-worker.js`.
* `SEASONS`, `MAIN_SEASONS`, `resolveSeason`, `groundState(day)` (grass greenness, hay dryness, flowers, fresh leaf
  litter, understory, wetness, corn stage), `dayOfYear`.

### Detail tiers (one knob)

`quality` (`'low' | 'medium' | 'high'`) is the single budget setting. **`QUALITY[q]`** holds what it controls:
texture size (128 / 256 / 512 px), hex tiling and mid-scale variation on or off, tier distances `tier: [near end, far
start, far end]` (medium: 50 / 500 / 1400 m), how far normal maps reach, grass-blade radius and density, rock draw
distance per kind. `DETAIL_TIERS`, `qualitySettings(q)`, `tierAt(distance, q)`.

| Tier | Who sees it | What is drawn |
| --- | --- | --- |
| near | someone walking (0 - 50 m at medium) | full texture detail with normal maps, hex tiling, grass blades, cobbles, rocks |
| mid | low flight / pattern altitude | hex-tiled texture with a mid-scale variation sample, normal maps fading out, rocks and boulders |
| far | aircraft at altitude (past 500 m, fully by 1400 m at medium) | each surface's exact average color plus 60 m / 230 m macro variation; no texture taps, boulders only |

The shader also fades detail by texel footprint (meters per pixel against the tile size), so a steep look-down
keeps texture while a grazing view does not shimmer.

### Rocks and grass

* **`scatterRocks({ area, kind, density, seed, ground, mask, cluster, quality, plan })`** → `{ mesh, count,
  update(camera), dispose() }`: one `BatchedMesh` (one draw call, per-rock frustum culling) with near / far geometry
  and a distance limit per quality. `kind` `cobble | rock | boulder` (`ROCK_KINDS`); `ground(x, z)` → y; `mask(x, z)`
  → 0..1. **`planRocks(options)`** is the pure placement (worker-friendly; `Float32Array`), `rockGeometry(kind,
  variant, lod)`, `getRockMaterial()`.
* **`createGrassBlades({ type, season, quality, height, density, radius, ground, mask, seed, snow })`** → `{ mesh,
  update(camera, seconds), setSeason, setSnow, stats, dispose() }`: instanced tufts around the camera, thinned with
  distance, shrunk to nothing at the edge (no popping), a little wind; hidden above about half the radius.
  `planGrass`, `tuftGeometry`.
* **`seedFromLocation(x, z, cell, salt)`**: every placed thing takes its randomness from a hash of its quantized
  world position, so a place looks the same on every visit whatever order tiles load in (tested).

### Shader chunks (generic)

`NOISE_GLSL` (hash, value noise), **`HEX_TILING_GLSL`** (Mikkelsen-style hex tiling for any `sampler2DArray`, with
offset-only and row-preserving modes) and `HEIGHT_BLEND_GLSL` are standalone strings with no surface-specific
uniforms, ready to move to the shared avioweave/materials library.

## Surfaces and the terrain classes

| Key | Surface | Tile | Draws AvioWeave Terrain class | Notes |
| --- | --- | --- | --- | --- |
| `lawn` | Mowed lawn | 1.5 m | grass/lawn (near buildings) | clover; dormant tan in winter; blades |
| `pasture` | Pasture / hay field | 3 m | **grass/lawn** (default), crop/field (hay, NLCD 81) | clumps, plantain, bare spots; blades |
| `crop-rows` | Crop rows (corn) | 3.04 m | **crop/field** | 76 cm rows; planted, canopy, dry, stubble; `rowAngle` |
| `meadow` | Meadow / tall grass | 3 m | grass/lawn (NLCD 71 / 52) | wildflowers by season; blades |
| `meadow-rocks` | Meadow with scattered rocks | 4 m | grass/lawn | rocks in the texture + 3D rocks |
| `field-boulders` | Field with occasional boulders | 3 m | grass/lawn | 3D boulders |
| `plowed-soil` | Bare earth / plowed soil | 3 m | **bare soil** | furrows (`rowAngle`), clods |
| `dry-dirt` | Dry dirt | 2 m | bare soil (lanes, worn ground) | cracks, pebbles |
| `mud` | Mud | 2.5 m | bare soil (wet), water edge | glossy puddles, hoof prints |
| `forest-floor` | Forest floor (leaf litter) | 2 m | **forest canopy**, **shadow/unknown** | duff, moss, twigs; built-in leaves optional |
| `pine-needles` | Forest floor (pine needles) | 1.5 m | forest canopy (NLCD 42) | needles, cones |
| `sand` | Sand (beach / river bar) | 2 m | water edge, bare soil by water | ripples |
| `river-rocks` | River rocks / cobbles | 1.5 m | water edge | 3D cobbles |
| `gravel` | Gravel | 0.8 m | **gravel** | crushed limestone |
| `scree` | Scree / talus | 3 m | (slope > 0.6, NLCD 31) | 3D rocks |
| `outcrop` | Rocky outcrop | 6 m | (slope > 0.9) | joints, lichen, grass in cracks |
| `marsh` | Wetland / marsh | 3 m | water edge (NLCD 95) | sedge tussocks, cattails, standing water |
| `snow` | Snow cover | 3 m | - | full cover; any surface also takes partial `snow` |

Terrain's 12 classes in palette order and their default surfaces (`TERRAIN_CLASSES`, `surfaceForClass`):
0 shadow/unknown → forest-floor, 1 grass/lawn → pasture, 2 forest canopy → forest-floor, 3 crop/field → crop-rows,
4 bare soil → plowed-soil, 5 water → none (edges: sand, river-rocks, mud, marsh), 6-10 asphalt road, asphalt lot,
concrete, dark roof, light roof → none (not natural ground), 11 gravel → gravel. `surfaceForClass(cls, { nlcd,
nearBuilding, slope })` refines it (lawn near buildings, meadow for NLCD grassland, pine needles under evergreens,
scree / outcrop on steep slopes) and `NLCD_SURFACES` maps NLCD codes. Details and far colors per season:
[docs/COLORS.md](docs/COLORS.md); sim plan: [docs/SIM-WIRING.md](docs/SIM-WIRING.md).

## What belongs where

* **Here:** ground materials (soil, duff, needle bed, moss, grass turf, sand, rock ground), mass grass blades,
  ground rocks / boulders / cobbles.
* **[avioweave/trees](https://github.com/avioweave/trees):** trees and tree-specific litter (seeds, nuts, cones,
  the seasonal leaf carpet under crowns, via `groundLitter`, in progress). Feed it into `setLitter`.
* **avioweave/plants** (starting): individual flowers, weeds, ferns and clumping wild plants as 3D objects. The
  wildflower specks baked into the meadow texture stay here, as ground color.
* **avioweave/materials** (starting): the shared shader / material library. The generic chunks above are kept
  standalone so they can move there.

## Tests and numbers

* `npm test` (node, no browser): deterministic bakes; every surface tiles (the jump across the texture edge is no
  bigger than between neighboring texels, in albedo, height and normal; this caught stone grids lining up on the
  tile edge); averages match the bake and agree between 256 and 512 px; seasons (green summer, tan winter, warm fall
  litter, corn canopy vs stubble); season keys match Trees; rocks and grass placement is identical however an area
  is split; rock geometry; terrain class mapping; exports and docs.
* `node test/browser-demo.mjs [url] [outDir] --gpu` (serve the repo root first, e.g. `python3 -m http.server 18751
  --bind 127.0.0.1`; needs playwright on NODE_PATH): every surface x 5 seasons rendered (non-blank, no black
  pixels), gallery, matrix, transitions, patch at walking / 40 m / 600 m, no console errors, screenshots, and frame
  times per quality and camera into `perf.json`. Also passes on SwiftShader (slow; frame times meaningless there).

Frame time on the 1 km2 blended patch (16 surface layers from a 2 m class map, 257 x 257 grid, rocks and blades on),
1280 x 720, RTX 3080 Ti (shared with other jobs), headless Chrome on Vulkan. Each frame ends with a 1-pixel
readback to wait for the GPU, which alone costs about 3.5 ms (a near-empty frame measures 3.3 ms), so the real
frame cost is the number minus that:

| Quality | Camera | ms / frame | fps | draw calls | triangles | rocks drawn | grass blades |
| --- | --- | --- | --- | --- | --- | --- | --- |
| low | walking (1.7 m) | 4.8 | 211 | 4 | 132k | 220 | 0 |
| low | low flight (40 m) | 6.2 | 163 | 4 | 132k | 234 | 0 |
| low | aerial (600 m) | 5.8 | 171 | 3 | 131k | 0 | 0 |
| medium | walking (1.7 m) | 6.0 | 167 | 5 | 1587k | 290 | 242484 |
| medium | low flight (40 m) | 6.0 | 167 | 4 | 132k | 290 | 0 |
| medium | aerial (600 m) | 5.7 | 175 | 4 | 145k | 278 | 0 |
| high | walking (1.7 m) | 6.6 | 151 | 6 | 4461k | 326 | 721386 |
| high | low flight (40 m) | 6.5 | 155 | 5 | 132k | 298 | 0 |
| high | aerial (600 m) | 5.7 | 175 | 4 | 146k | 290 | 0 |

## Known issues

* Looks procedural up close in places: the outcrop's joints are too straight and regular, dry-dirt cracks read as
  scribbles, mud is blurry, and scree / river rocks are a little too uniformly packed. Crop rows from above in July
  are one green carpet (true to life, but the rows hardly show).
* Grass blades are simple tapered strips with up-facing normals: fine in the near tier, but they don't
  self-shadow, and at `high` they cost millions of triangles (hidden above ~16 m).
* Rocks are low-poly faceted shapes with vertex colors only (no texture); boulders don't get the ground's snow or
  litter.
* Ground is projected from world x / z only: steep cliffs stretch the texture (no triplanar yet).
* Class boundaries come from 2 m texels; the warp and height blend soften them, but from a few hundred meters the
  edges still look pixel-stepped in places.
* Snow is a cover mask on the ground and a sinking factor for blades; there is no snow depth or drift geometry.
* Baking happens on the CPU: about 0.1-0.3 s per 256 px layer (use the worker); 512 px is ~4x that.
* The demo valley's ridges show bare forest floor because the demo draws no trees (AvioWeave Trees does that).
* `perf()` numbers include the readback sync; no GPU timer queries were available in headless Chrome.

## Credits

Everything is procedural and original to this repository: no photos, no third-party textures. Hex tiling follows
Morten S. Mikkelsen, "Practical Real-Time Hex-Tiling", Journal of Computer Graphics Techniques 11(2), 2022 (the
method, reimplemented). Season dates follow AvioWeave Trees (USA-NPN phenology for Virginia). three.js (MIT) is
vendored in `docs/vendor/` for the demo.

## License

MIT, see [LICENSE](LICENSE).
