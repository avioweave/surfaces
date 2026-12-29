// The surface catalog: every ground type this library draws, its real-world scale, how it tiles, what it scatters,
// and which AvioWeave Terrain material class (and NLCD land-cover class) it stands in for. Pure data.

/**
 * Fields:
 *  key, name, group; tile: texture repeat size in meters; heightRange: meters from the lowest to the highest texel
 *  (drives the normal map); normal: normal strength 0..1; blend: height-blend priority (rocks > grass > sand);
 *  tiling: 'hex' (hex-tiling with random rotation), 'offset' (hex-tiling, random offset only, keeps a direction),
 *  'rows' (offsets only along the rows and by whole rows across, so crop rows stay continuous; `rows` per tile);
 *  scatter: default 3D props { kind, density per m2 }; blades: default near-camera grass blades { height m };
 *  terrain: AvioWeave Terrain class name(s) this surface draws; seasonal: changes with the season;
 *  litter: how much an external litter / leaf-cover input (e.g. AvioWeave Trees' groundLitter) shows on it, 0..1.
 */
export const SURFACES = [
  { key: 'lawn', litter: 0.7, name: 'Mowed lawn', group: 'grass', tile: 1.5, heightRange: 0.04, normal: 0.5, blend: 0.45, tiling: 'hex',
    blades: { height: 0.07, density: 600 }, terrain: ['grass/lawn'], seasonal: true,
    about: 'Short mowed cool-season grass with clover; dormant tan in winter.' },
  { key: 'pasture', litter: 0.6, name: 'Pasture / hay field', group: 'grass', tile: 3, heightRange: 0.08, normal: 0.5, blend: 0.5, tiling: 'hex',
    blades: { height: 0.16, density: 600 }, terrain: ['grass/lawn', 'crop/field'], seasonal: true,
    about: 'Grazed or hay grass in clumps with plantain and clover, bare spots; yellows when cut in summer.' },
  { key: 'crop-rows', litter: 0.3, name: 'Crop rows (corn)', group: 'field', tile: 3.04, heightRange: 0.25, normal: 0.6, blend: 0.55,
    tiling: 'rows', rows: 4, terrain: ['crop/field'], seasonal: true,
    about: 'Field corn in 76 cm (30 in) rows: planted soil in spring, a closed canopy in summer, dry in fall, stubble in winter. Row direction is a material option.' },
  { key: 'meadow', litter: 0.5, name: 'Meadow / tall grass', group: 'grass', tile: 3, heightRange: 0.2, normal: 0.55, blend: 0.55, tiling: 'hex',
    blades: { height: 0.45, density: 500 }, terrain: ['grass/lawn'], seasonal: true,
    about: 'Unmowed tall grass with wildflowers (spring buttercups, summer daisies and chicory, fall goldenrod and asters).' },
  { key: 'meadow-rocks', litter: 0.5, name: 'Meadow with scattered rocks', group: 'grass', tile: 4, heightRange: 0.22, normal: 0.6, blend: 0.65,
    tiling: 'hex', blades: { height: 0.4, density: 450 }, scatter: { kind: 'rock', density: 0.06 }, terrain: ['grass/lawn'], seasonal: true,
    about: 'Tall grass with small rocks poking through, plus optional 3D rocks.' },
  { key: 'field-boulders', litter: 0.6, name: 'Field with occasional boulders', group: 'grass', tile: 3, heightRange: 0.08, normal: 0.5, blend: 0.55,
    tiling: 'hex', blades: { height: 0.16, density: 550 }, scatter: { kind: 'boulder', density: 0.0025 }, terrain: ['grass/lawn'], seasonal: true,
    about: 'Pasture grass with an embedded flat rock now and then; the boulders themselves are 3D scatter.' },
  { key: 'plowed-soil', litter: 0.4, name: 'Bare earth / plowed soil', group: 'soil', tile: 3, heightRange: 0.16, normal: 0.7, blend: 0.4,
    tiling: 'rows', rows: 6, terrain: ['bare soil'], seasonal: true,
    about: 'Freshly turned furrows with clods and a little crop residue; ridge tops dry lighter.' },
  { key: 'dry-dirt', litter: 0.6, name: 'Dry dirt', group: 'soil', tile: 2, heightRange: 0.02, normal: 0.6, blend: 0.3, tiling: 'hex',
    terrain: ['bare soil'], seasonal: false,
    about: 'Packed dry dirt with cracks, pebbles and a few dead grass tufts (farm lanes, worn ground).' },
  { key: 'mud', litter: 0.4, name: 'Mud', group: 'soil', tile: 2.5, heightRange: 0.05, normal: 0.6, blend: 0.2, tiling: 'hex',
    terrain: ['bare soil'], seasonal: true,
    about: 'Wet dark soil with standing puddles (glossy) and hoof prints; wetter in winter.' },
  { key: 'forest-floor', litter: 1, name: 'Forest floor (leaf litter)', group: 'forest', tile: 2, heightRange: 0.04, normal: 0.55, blend: 0.45,
    tiling: 'hex', terrain: ['forest canopy', 'shadow/unknown'], seasonal: true,
    about: 'Hardwood leaf litter, twigs, acorns and moss: fresh red / orange / yellow leaves in fall, matted brown in winter, green seedlings in spring and summer.' },
  { key: 'pine-needles', litter: 1, name: 'Forest floor (pine needles)', group: 'forest', tile: 1.5, heightRange: 0.025, normal: 0.5, blend: 0.4,
    tiling: 'hex', terrain: ['forest canopy'], seasonal: true,
    about: 'Rusty pine needle mat with cones and twigs (pine and red cedar stands).' },
  { key: 'sand', litter: 0.3, name: 'Sand (beach / river bar)', group: 'water edge', tile: 2, heightRange: 0.015, normal: 0.6, blend: 0.2,
    tiling: 'offset', terrain: [], seasonal: false,
    about: 'Grayish-tan river sand with wind or current ripples and darker mineral grains in the troughs.' },
  { key: 'river-rocks', litter: 0.3, name: 'River rocks / cobbles', group: 'water edge', tile: 1.5, heightRange: 0.12, normal: 0.75, blend: 0.8,
    tiling: 'hex', scatter: { kind: 'cobble', density: 1.5 }, terrain: [], seasonal: false,
    about: 'Rounded cobbles of limestone, sandstone, greenstone and quartzite in silt, as on Shenandoah gravel bars.' },
  { key: 'gravel', litter: 0.5, name: 'Gravel', group: 'soil', tile: 0.8, heightRange: 0.02, normal: 0.7, blend: 0.6, tiling: 'hex',
    terrain: ['gravel'], seasonal: false,
    about: 'Crushed gray limestone (driveways, farm lanes, rail beds).' },
  { key: 'scree', litter: 0.6, name: 'Scree / talus', group: 'rock', tile: 3, heightRange: 0.3, normal: 0.8, blend: 0.9, tiling: 'hex',
    scatter: { kind: 'rock', density: 0.4 }, terrain: [], seasonal: false,
    about: 'Loose angular greenstone and granite blocks with lichen, below cliffs and on steep ridges.' },
  { key: 'outcrop', litter: 0.5, name: 'Rocky outcrop', group: 'rock', tile: 6, heightRange: 0.5, normal: 0.8, blend: 1, tiling: 'hex',
    terrain: [], seasonal: true,
    about: 'Weathered bedrock with layering, cracks, lichen and moss; grass in the cracks follows the season.' },
  { key: 'marsh', litter: 0.2, name: 'Wetland / marsh', group: 'water edge', tile: 3, heightRange: 0.15, normal: 0.55, blend: 0.35, tiling: 'hex',
    blades: { height: 0.6, density: 300 }, terrain: [], seasonal: true,
    about: 'Sedge and cattail tussocks over standing water and mud; green in summer, tan in winter.' },
  { key: 'snow', litter: 0.15, name: 'Snow cover', group: 'winter', tile: 3, heightRange: 0.04, normal: 0.4, blend: 0.7, tiling: 'hex',
    terrain: [], seasonal: false,
    about: 'Full snow cover with soft drifts and a few dead grass tips poking through. Any surface can also take partial snow (the `snow` option).' },
];

export const SURFACE_KEYS = SURFACES.map((s) => s.key);

/** Surface definition by key (or the definition itself). Throws on an unknown key. */
export function getSurface(type) {
  if (type && typeof type === 'object') return type;
  const s = SURFACES.find((x) => x.key === type);
  if (!s) throw new Error(`unknown surface "${type}" (one of ${SURFACE_KEYS.join(', ')})`);
  return s;
}

/**
 * AvioWeave Terrain's 12 material classes (palette index order, avt/classify.py) and the surface each one draws
 * with. `surface: null` = not a natural surface (water, pavement, roofs): another layer draws those, and `edge`
 * lists the surfaces that suit its border. `alternatives` are surfaces a renderer may pick instead from other data
 * (NLCD land cover, OSM tags, slope, distance to buildings): see surfaceForClass and docs/SIM-WIRING.md.
 */
export const TERRAIN_CLASSES = [
  { index: 0, name: 'shadow/unknown', surface: 'forest-floor', alternatives: ['pasture'],
    note: 'Mostly canopy gaps and tree shadows in forest; take the neighbors\' surface where they are not forest.' },
  { index: 1, name: 'grass/lawn', surface: 'pasture', alternatives: ['lawn', 'meadow', 'meadow-rocks', 'field-boulders'],
    note: 'Lawn near buildings and roads, pasture in the open, meadow where NLCD says grassland / shrub.' },
  { index: 2, name: 'forest canopy', surface: 'forest-floor', alternatives: ['pine-needles'],
    note: 'The ground under the trees (AvioWeave Trees draws the canopy); pine needles under evergreen NLCD 42.' },
  { index: 3, name: 'crop/field', surface: 'crop-rows', alternatives: ['plowed-soil', 'pasture'],
    note: 'Row crops; plowed soil in spring before emergence, hay fields (NLCD 81) as pasture.' },
  { index: 4, name: 'bare soil', surface: 'plowed-soil', alternatives: ['dry-dirt', 'mud', 'sand'],
    note: 'Plowed soil inside fields, dry dirt on lanes and worn ground, sand on river bars next to water.' },
  { index: 5, name: 'water', surface: null, edge: ['sand', 'river-rocks', 'mud', 'marsh'],
    note: 'A water shader draws the water; these surfaces make the banks and shallow beds.' },
  { index: 6, name: 'asphalt road', surface: null, note: 'Pavement, not a natural surface.' },
  { index: 7, name: 'asphalt lot', surface: null, note: 'Pavement, not a natural surface.' },
  { index: 8, name: 'concrete', surface: null, note: 'Pavement, not a natural surface.' },
  { index: 9, name: 'dark roof', surface: null, note: 'Buildings draw roofs.' },
  { index: 10, name: 'light roof', surface: null, note: 'Buildings draw roofs.' },
  { index: 11, name: 'gravel', surface: 'gravel', alternatives: ['dry-dirt'], note: 'Gravel lanes, lots and rail beds.' },
];

/** NLCD 2021 land-cover codes -> surface (the terrain pipeline already reads NLCD; a finer second opinion). */
export const NLCD_SURFACES = {
  11: null, 21: 'lawn', 22: 'lawn', 23: 'lawn', 24: null, 31: 'scree', 41: 'forest-floor', 42: 'pine-needles',
  43: 'forest-floor', 52: 'meadow', 71: 'meadow', 81: 'pasture', 82: 'crop-rows', 90: 'forest-floor', 95: 'marsh',
};

/**
 * Surface for a terrain class index (or name). Options: `{ nlcd, nearBuilding, slope }` refine the choice:
 * slope (rise/run) above 0.9 on natural ground gives outcrop, above 0.6 scree.
 */
export function surfaceForClass(cls, { nlcd = null, nearBuilding = false, slope = 0 } = {}) {
  const c = typeof cls === 'number' ? TERRAIN_CLASSES[cls] : TERRAIN_CLASSES.find((t) => t.name === cls);
  if (!c) throw new Error(`unknown terrain class ${cls}`);
  if (!c.surface) return null;
  if (slope > 0.9) return 'outcrop';
  if (slope > 0.6 && c.index !== 3) return 'scree';
  if (c.index === 1) {
    if (nearBuilding) return 'lawn';
    if (nlcd === 71 || nlcd === 52) return 'meadow';
    if (nlcd === 95) return 'marsh';
  }
  if (c.index === 2 && nlcd === 42) return 'pine-needles';
  if (c.index === 3 && nlcd === 81) return 'pasture';
  return c.surface;
}
