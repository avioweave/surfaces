// AvioWeave Surfaces: procedural, tileable natural ground materials for three.js.
export const VERSION = '0.1.0';

export { SURFACES, SURFACE_KEYS, getSurface, TERRAIN_CLASSES, NLCD_SURFACES, surfaceForClass } from './surfaces.js';
export { SEASONS, MAIN_SEASONS, resolveSeason, groundState, dayOfYear } from './phenology.js';
export { bakeSurface, getAverageColor, averageColors, bladeColor, QUALITY_SIZE } from './bake.js';
export { QUALITY, DETAIL_TIERS, qualitySettings, tierAt } from './tiers.js';
export {
  hash32, hash01, mulberry32, seedFromLocation, fbm, worley, valueNoise, blur, lin, linearToSrgb, srgbToLinear, hexOf,
} from './noise.js';
export {
  SurfaceMaterial, createSurfaceMaterial, createSurfaceBlend, createTerrainClassBlend, bakesToTextures,
  classTextureFromIndices, weightTextureFromArray, cachedBake, clearBakeCache, MAX_LAYERS,
} from './material.js';
export { ROCK_KINDS, planRocks, rockGeometry, scatterRocks, getRockMaterial } from './rocks.js';
export { planGrass, tuftGeometry, createGrassBlades } from './grass.js';
export { bakeInWorker } from './bake-worker.js';
export { NOISE_GLSL, HEX_TILING_GLSL, HEIGHT_BLEND_GLSL } from './shaders/index.js';
