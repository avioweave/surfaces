// Surface materials for three.js: a MeshStandardMaterial whose map / normal / roughness / AO stages are replaced
// (onBeforeCompile) by a sampler over a texture array of baked surfaces. Ground is projected from world x / z, so
// any mesh works (terrain tiles need no UVs). Features: hex tiling (no visible repeats), a mid-scale variation
// sample, a far fade to each surface's exact average color, height-based blending between layers, three ways to
// say which layer goes where (constant weights, RGBA weight textures, or a class-index map such as AvioWeave
// Terrain's), partial snow cover and an external litter / leaf-cover input.
import * as THREE from 'three';
import { getSurface, TERRAIN_CLASSES } from './surfaces.js';
import { bakeSurface, QUALITY_SIZE } from './bake.js';
import { resolveSeason } from './phenology.js';
import { qualitySettings } from './tiers.js';
import { NOISE_GLSL, HEX_TILING_GLSL, HEIGHT_BLEND_GLSL } from './shaders/index.js';

export const MAX_LAYERS = 16;
const MAX_CLASSES = 32;
const TILING_MODE = { hex: 0, offset: 1, rows: 2, plain: 3 };

// ------------------------------------------------------------------ bake cache (CPU side, shared)
const bakeCache = new Map();
/** bakeSurface with a cache keyed by type + season + seed + size + leaves. */
export function cachedBake(type, opts) {
  const def = getSurface(type);
  const { day } = resolveSeason(opts.season ?? opts);
  const key = `${def.key}|${day}|${opts.seed | 0}|${opts.size}|${opts.leaves !== false}`;
  let b = bakeCache.get(key);
  if (!b) { b = bakeSurface(def, { dayOfYear: day, seed: opts.seed | 0, size: opts.size, leaves: opts.leaves }); bakeCache.set(key, b); }
  return b;
}
/** Drop every cached bake (frees CPU memory). */
export function clearBakeCache() { bakeCache.clear(); }

// GPU texture arrays shared between materials with the same layers (e.g. one material per terrain tile)
const texCache = new Map();
function acquireTextures(bakes, anisotropy) {
  const key = bakes.map((b) => `${b.key}|${b.day}|${b.seed}|${b.size}|${b.average.join(',')}`).join(';') + '|' + anisotropy;
  let e = texCache.get(key);
  if (!e) { e = { ...bakesToTextures(bakes, { anisotropy }), refs: 0, key }; texCache.set(key, e); }
  e.refs++;
  return e;
}
function releaseTextures(e) {
  if (!e || --e.refs > 0) return;
  e.albedo.dispose(); e.normal.dispose(); texCache.delete(e.key);
}

/** Two DataArrayTextures (albedo+height, sRGB; normal+roughness+AO, linear) from bakes of equal size. */
export function bakesToTextures(bakes, { anisotropy = 8 } = {}) {
  const N = bakes[0].size, L = bakes.length;
  const a = new Uint8Array(N * N * 4 * L), n = new Uint8Array(N * N * 4 * L);
  bakes.forEach((b, i) => {
    if (b.size !== N) throw new Error('every layer must be baked at the same size');
    a.set(b.albedoHeight, i * N * N * 4); n.set(b.normalRough, i * N * N * 4);
  });
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, N, N, L);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = anisotropy; t.needsUpdate = true;
    return t;
  };
  return { albedo: mk(a, true), normal: mk(n, false) };
}

/** A class-index texture (one byte per texel, e.g. AvioWeave Terrain's material PNG decoded) for classTexture. */
export function classTextureFromIndices(indices, width, height) {
  const t = new THREE.DataTexture(indices, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}

/** An RGBA weight texture from a Uint8Array (4 layers per texture) for weightTexture / weightTexture2. */
export function weightTextureFromArray(rgba, width, height) {
  const t = new THREE.DataTexture(rgba, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ shader
const PARS = /* glsl */`
#define S_MAXL ${MAX_LAYERS}
precision highp sampler2DArray;
uniform sampler2DArray sAlb;
uniform sampler2DArray sNrm;
uniform vec4 sL0[S_MAXL];   // tile m, tiling mode, rows, blend priority
uniform vec4 sL1[S_MAXL];   // average albedo (linear), unused
uniform vec4 sL2[S_MAXL];   // average roughness, average AO, litter acceptance, average height
uniform int sLayerCount;
uniform int sWMode;         // 0 constant, 1 weight textures, 2 class map
uniform vec4 sConst;
uniform sampler2D sW0;
uniform sampler2D sW1;
uniform sampler2D sCls;
uniform float sClassLayer[${MAX_CLASSES}];
uniform float sFallback;
uniform vec4 sBounds;       // x0, z0, x1, z1 (world) covered by the weight / class texture
uniform float sWarp;        // boundary wobble, meters
uniform float sRowAngle;
uniform float sSnow;
uniform float sBlendSharp;
uniform float sMacro;
uniform float sMid;
uniform float sDetail;
uniform float sHex;
uniform float sHexScale;
uniform vec3 sLitterColor;
uniform float sLitterDensity;
uniform sampler2D sLitterMap;
uniform float sLitterUseMap;
uniform vec4 sLitterBounds;
uniform vec2 sOrigin;
uniform vec3 sTier;         // near end, far fade start, far fade end (m from the camera)
uniform float sNormalTier;  // normal maps fade out beyond sTier.x * this
float sDist;
varying vec3 sWorld;

${NOISE_GLSL}
${HEX_TILING_GLSL}
${HEIGHT_BLEND_GLSL}
// sample one layer: albedo (linear), height, tangent normal, roughness, AO; detail fades to the average far away
void sSample(int i, vec2 uvW, vec2 dWx, vec2 dWy, float fp, out vec3 alb, out float h, out vec3 n, out float rough, out float ao, out float detail) {
  vec4 l0 = sL0[i];
  float tile = l0.x, mode = l0.y, rows = l0.z, L = float(i);
  vec3 avg = sL1[i].rgb;
  vec4 l2 = sL2[i];
  // detail tiers: texel footprint (fp, m per pixel) AND camera distance (sTier: near end, far start, far end)
  detail = sDetail * (1.0 - smoothstep(tile * 0.05, tile * 0.28, fp)) * (1.0 - smoothstep(sTier.y, sTier.z, sDist));
  vec2 uv = uvW / tile, dx = dWx / tile, dy = dWy / tile;
  if (mode > 1.5 && mode < 2.5) {
    float c = cos(sRowAngle), s = sin(sRowAngle);
    mat2 RR = mat2(c, s, -s, c);
    uv = RR * uv; dx = RR * dx; dy = RR * dy;
  }
  // mid-scale variation: the same texture 9.7x larger and turned, as a brightness modulation (breaks up repeats
  // seen from a few hundred meters); it mips down to the average far away
  vec2 mu = mat2(0.825, 0.565, -0.565, 0.825) * uv / 9.7;
  vec3 mid = textureGrad(sAlb, vec3(mu + 0.37, L), dx / 9.7, dy / 9.7).rgb;
  float midK = mix(1.0, clamp(awLum(mid) / max(awLum(avg), 1e-3), 0.6, 1.5), sMid);
  alb = avg; h = l2.w; n = vec3(0.0, 0.0, 1.0); rough = l2.x; ao = l2.y;
  if (detail > 0.003) {
    vec4 a, b;
    if (sHex < 0.5 || mode > 2.5) {
      a = textureGrad(sAlb, vec3(uv, L), dx, dy); b = textureGrad(sNrm, vec3(uv, L), dx, dy);
      n = vec3(b.xy * 2.0 - 1.0, 0.0);
    } else {
      vec3 w; vec2 v1, v2, v3;
      awTriGrid(uv * sHexScale, w, v1, v2, v3);
      mat2 R1, R2, R3;
      vec2 o1 = awHexTransform(mode, rows, v1, L, R1), o2 = awHexTransform(mode, rows, v2, L, R2), o3 = awHexTransform(mode, rows, v3, L, R3);
      vec4 a1 = awHexTap(sAlb, L, uv, dx, dy, R1, o1), a2 = awHexTap(sAlb, L, uv, dx, dy, R2, o2), a3 = awHexTap(sAlb, L, uv, dx, dy, R3, o3);
      vec4 b1 = awHexTap(sNrm, L, uv, dx, dy, R1, o1), b2 = awHexTap(sNrm, L, uv, dx, dy, R2, o2), b3 = awHexTap(sNrm, L, uv, dx, dy, R3, o3);
      vec3 W = awHexWeights(w, a1.a, a2.a, a3.a);   // height-sharpened: keeps detail crisp
      a = a1 * W.x + a2 * W.y + a3 * W.z;
      b = b1 * W.x + b2 * W.y + b3 * W.z;
      // normals were sampled in each tap's turned frame: turn them back
      vec2 n1 = transpose(R1) * (b1.xy * 2.0 - 1.0), n2 = transpose(R2) * (b2.xy * 2.0 - 1.0), n3 = transpose(R3) * (b3.xy * 2.0 - 1.0);
      n = vec3(n1 * W.x + n2 * W.y + n3 * W.z, 0.0);
    }
    if (mode > 1.5 && mode < 2.5) {
      float c = cos(sRowAngle), s = sin(sRowAngle);
      n.xy = transpose(mat2(c, s, -s, c)) * n.xy;
    }
    n.xy *= sL1[i].w * detail * (1.0 - smoothstep(sTier.x * sNormalTier, sTier.y, sDist));
    n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
    alb = mix(avg, a.rgb, detail);
    h = mix(l2.w, a.a, detail);
    rough = mix(l2.x, b.b, detail);
    ao = mix(l2.y, b.a, detail);
  }
  alb *= midK;
}
`;

const MAIN = /* glsl */`
vec3 sN_ = vec3(0.0, 0.0, 1.0);
float sRough_ = 1.0;
float sAO_ = 1.0;
{
  vec2 uvW = vec2(sWorld.x, -sWorld.z) + sOrigin;
  vec3 dpx = dFdx(sWorld), dpy = dFdy(sWorld);
  vec2 dWx = vec2(dpx.x, -dpx.z), dWy = vec2(dpy.x, -dpy.z);
  float fp = max(length(dWx), length(dWy));
  sDist = length(sWorld - cameraPosition);
  vec3 gN = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
  // which layers, with what weight
  int cid[8]; float cw[8]; int nc = 0;
  for (int k = 0; k < 8; k++) { cid[k] = 0; cw[k] = 0.0; }
  vec2 wp = sWorld.xz;
  if (sWMode > 0 && sWarp > 0.0) {
    // two octaves whose wavelength scales with sWarp (coarse wobble), plus two fixed-wavelength octaves
    // (~3 m, ~1.1 m) so turning sWarp up roughens edges locally instead of just coherently sliding the
    // whole boundary sideways -- a boundary needs irregularity at a few metres, not just displacement.
    wp += (vec2(awNoise(wp / (sWarp * 3.0)), awNoise(wp / (sWarp * 3.0) + 31.7)) - 0.5) * sWarp * 2.0
      + (vec2(awNoise(wp / sWarp + 7.3), awNoise(wp / sWarp + 19.1)) - 0.5) * sWarp
      + (vec2(awNoise(wp / 3.0 + 41.0), awNoise(wp / 3.0 + 53.0)) - 0.5) * min(sWarp, 3.0)
      + (vec2(awNoise(wp / 1.1 + 61.0), awNoise(wp / 1.1 + 73.0)) - 0.5) * min(sWarp, 1.2);
  }
  vec2 wuv = (wp - sBounds.xy) / (sBounds.zw - sBounds.xy);
  if (sWMode == 0) {
    for (int k = 0; k < 4; k++) if (k < sLayerCount) { cid[nc] = k; cw[nc] = sConst[k]; nc++; }
  } else if (sWMode == 1) {
    vec4 w0 = texture(sW0, wuv), w1 = sLayerCount > 4 ? texture(sW1, wuv) : vec4(0.0);
    for (int k = 0; k < 8; k++) if (k < sLayerCount) { cid[nc] = k; cw[nc] = k < 4 ? w0[k] : w1[k - 4]; nc++; }
  } else {
    ivec2 sz = textureSize(sCls, 0);
    vec2 tc = wuv * vec2(sz) - 0.5;
    vec2 f = fract(tc); ivec2 i0 = ivec2(floor(tc));
    for (int k = 0; k < 4; k++) {
      ivec2 o = ivec2(k & 1, k >> 1);
      ivec2 t = clamp(i0 + o, ivec2(0), sz - 1);
      int cls = int(texelFetch(sCls, t, 0).r * 255.0 + 0.5);
      float lf = sClassLayer[clamp(cls, 0, ${MAX_CLASSES - 1})];
      int layer = int(lf < -0.5 ? sFallback : lf);
      float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
      bool merged = false;
      for (int j = 0; j < 4; j++) if (j < nc && cid[j] == layer) { cw[j] += w; merged = true; }
      if (!merged) { cid[nc] = layer; cw[nc] = w; nc++; }
    }
  }
  // sample every layer with weight, then height-blend: rocks poke through grass, grass through sand
  vec3 A[8]; vec3 Nn[8]; float Hh[8]; float Rr[8]; float Ao[8]; float best = -1e3; float det = 0.0;
  for (int k = 0; k < 8; k++) {
    A[k] = vec3(0.0); Nn[k] = vec3(0.0, 0.0, 1.0); Hh[k] = 0.0; Rr[k] = 1.0; Ao[k] = 1.0;
    if (k >= nc || cw[k] < 0.004) { cw[k] = 0.0; continue; }
    float d;
    sSample(cid[k], uvW, dWx, dWy, fp, A[k], Hh[k], Nn[k], Rr[k], Ao[k], d);
    det = max(det, d);
    Hh[k] = awHeightBlendScore(cw[k], Hh[k], sL0[cid[k]].w);
    best = max(best, Hh[k]);
  }
  vec3 alb = vec3(0.0); vec3 nn = vec3(0.0); float rr = 0.0, ao = 0.0, hsum = 0.0, lit = 0.0, tot = 0.0;
  for (int k = 0; k < 8; k++) {
    if (cw[k] <= 0.0) continue;
    float w = awHeightBlendWeight(Hh[k], best, sBlendSharp);
    alb += A[k] * w; nn += Nn[k] * w; rr += Rr[k] * w; ao += Ao[k] * w; lit += sL2[cid[k]].z * w;
    hsum += (Hh[k] - cw[k]) / max(sL0[cid[k]].w, 1e-3) * w; tot += w;
  }
  tot = max(tot, 1e-5);
  alb /= tot; nn = normalize(nn); rr /= tot; ao /= tot; lit /= tot; float hgt = hsum / tot;
  // macro variation (60 m and 230 m): fields are never one flat color from the air
  float m1 = awNoise(sWorld.xz / 60.0), m2 = awNoise(sWorld.xz / 230.0 + 17.0);
  float mv = (m1 - 0.5) * 0.6 + (m2 - 0.5) * 0.8;
  alb *= 1.0 + sMacro * mv * vec3(0.9, 1.0, 0.7);
  // external litter / leaf cover (e.g. AvioWeave Trees' groundLitter): color + density, near = discrete patches,
  // far = the average coverage
  float ld = sLitterDensity;
  vec3 lc = sLitterColor;
  if (sLitterUseMap > 0.5) {
    vec4 lm = texture(sLitterMap, (sWorld.xz - sLitterBounds.xy) / (sLitterBounds.zw - sLitterBounds.xy));
    lc = lm.rgb; ld *= lm.a;
  }
  ld *= lit;
  if (ld > 0.002) {
    float ln = awNoise(uvW * 14.0) * 0.6 + awNoise(uvW * 37.0) * 0.4;
    float near = smoothstep(1.0 - ld - 0.12, 1.0 - ld + 0.12, ln * 0.8 + (1.0 - hgt) * 0.2);
    float lmask = mix(ld, near, det);
    float lv = 0.82 + 0.36 * awNoise(uvW * 23.0 + 5.0);
    alb = mix(alb, lc * mix(1.0, lv, det), lmask);
    rr = mix(rr, 0.75, lmask); nn = normalize(mix(nn, vec3(0.0, 0.0, 1.0), lmask * 0.5));
  }
  // partial snow: cavities and flat ground first, then everything; steep slopes shed it
  if (sSnow > 0.001) {
    float sn = awNoise(sWorld.xz * 0.7) * 0.6 + awNoise(sWorld.xz * 3.1) * 0.4;
    float flatG = smoothstep(0.55, 0.95, gN.y);
    float f = (1.0 - hgt) * 0.35 + mix(0.5, sn, det * 0.6 + 0.4) * 0.4 + flatG * 0.25;
    float th = 1.02 - sSnow * 1.04;   // cover grows about in proportion to sSnow
    float sm = smoothstep(th - 0.05, th + 0.05, f + (sn - 0.5) * 0.5) * (0.35 + 0.65 * flatG);
    if (sSnow > 0.95) sm = max(sm, flatG);
    alb = mix(alb, vec3(0.80, 0.83, 0.88) * (0.94 + 0.06 * sn), sm);
    rr = mix(rr, 0.6, sm); ao = mix(ao, 1.0, sm * 0.6);
    nn = normalize(mix(nn, vec3(0.0, 0.0, 1.0), sm * 0.75));
  }
  diffuseColor.rgb *= alb;
  sN_ = nn; sRough_ = rr; sAO_ = ao;
}
`;

function patchShader(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 sWorld;')
    .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
  {
    vec4 sWp = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      sWp = instanceMatrix * sWp;
    #endif
    sWorld = (modelMatrix * sWp).xyz;
  }`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PARS)
    .replace('#include <map_fragment>', MAIN)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness * sRough_, 0.03, 1.0);')
    .replace('#include <normal_fragment_maps>', `{
    vec3 gN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    vec3 sT = normalize(vec3(1.0, 0.0, 0.0) - gN * gN.x);
    vec3 sB = cross(gN, sT);
    vec3 wn = normalize(sT * sN_.x + sB * sN_.y + gN * sN_.z);
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  }`)
    .replace('#include <aomap_fragment>', `{
    float ambientOcclusion = sAO_;
    reflectedLight.indirectDiffuse *= ambientOcclusion;
    #if defined( USE_ENVMAP ) && defined( STANDARD )
      reflectedLight.indirectSpecular *= ambientOcclusion;
    #endif
  }`);
}

// ------------------------------------------------------------------ the material

/**
 * A ground material over 1..16 surface layers. Use createSurfaceMaterial / createSurfaceBlend /
 * createTerrainClassBlend rather than the constructor.
 */
export class SurfaceMaterial extends THREE.MeshStandardMaterial {
  constructor(options = {}) {
    super({ color: options.color ?? 0xffffff, roughness: 1, metalness: 0 });
    this.isSurfaceMaterial = true;
    this.surfaceOptions = { ...options };
    const quality = options.quality || 'medium';
    const q = qualitySettings(quality);
    this.quality = quality;
    this.size = options.size || q.size || QUALITY_SIZE[quality] || 256;
    this.season = resolveSeason(options.season ?? 'summer');
    const layers = (options.layers || []).map((l) => (typeof l === 'string' ? { type: l } : l));
    if (!layers.length) throw new Error('at least one layer');
    if (layers.length > MAX_LAYERS) throw new Error(`at most ${MAX_LAYERS} layers`);
    this.layers = layers;
    const u = this.surfaceUniforms = {
      sAlb: { value: null }, sNrm: { value: null },
      sL0: { value: Array.from({ length: MAX_LAYERS }, () => new THREE.Vector4(1, 0, 1, 0.5)) },
      sL1: { value: Array.from({ length: MAX_LAYERS }, () => new THREE.Vector4(0.2, 0.2, 0.2, 1)) },
      sL2: { value: Array.from({ length: MAX_LAYERS }, () => new THREE.Vector4(0.9, 0.8, 0, 0.5)) },
      sLayerCount: { value: layers.length },
      sWMode: { value: 0 }, sConst: { value: new THREE.Vector4(1, 0, 0, 0) },
      sW0: { value: BLACK }, sW1: { value: BLACK }, sCls: { value: ZERO_CLASS },
      sClassLayer: { value: new Array(MAX_CLASSES).fill(-1) }, sFallback: { value: 0 },
      sBounds: { value: new THREE.Vector4(0, 0, 1, 1) }, sWarp: { value: options.warp ?? 1.5 },
      sRowAngle: { value: options.rowAngle ?? 0 }, sSnow: { value: this.season.snow || options.snow || 0 },
      sBlendSharp: { value: options.blendSharpness ?? 0.18 }, sMacro: { value: options.macro ?? 0.35 },
      sMid: { value: options.mid ?? q.mid }, sDetail: { value: 1 },
      sHex: { value: (options.hex ?? q.hex) ? 1 : 0 },
      sTier: { value: new THREE.Vector3(...(options.tier || q.tier)) }, sNormalTier: { value: q.normalTier ?? 1 }, sHexScale: { value: options.hexScale ?? 0.55 },
      sLitterColor: { value: new THREE.Color(0x6e4a2a) }, sLitterDensity: { value: 0 },
      sLitterMap: { value: BLACK }, sLitterUseMap: { value: 0 }, sLitterBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      sOrigin: { value: new THREE.Vector2(...(options.origin || [0, 0])) },
    };
    if (options.weights) this.setWeights(options.weights);
    if (options.weightTexture) this.setWeightTextures(options.weightTexture, options.weightTexture2, options.bounds);
    if (options.classTexture) this.setClassMap(options.classTexture, options.classMap, options.bounds, options.fallbackLayer);
    if (options.litter) this.setLitter(options.litter);
    this.rebuild();
    this.onBeforeCompile = (shader) => patchShader(shader, u);
    this.customProgramCacheKey = () => 'avioweave-surfaces-1';
  }

  /** (Re)bake every layer for the current season and upload. Called by the constructor and setSeason. */
  rebuild() {
    const u = this.surfaceUniforms;
    const bakes = this.layers.map((l) => l.bake || cachedBake(l.type, {
      dayOfYear: resolveSeason(l.season ?? this.season.day).day, seed: l.seed ?? this.surfaceOptions.seed ?? 0,
      size: this.size, leaves: l.leaves ?? this.surfaceOptions.leaves,
    }));
    this.bakes = bakes;
    const old = this._tex;
    const tex = this._tex = acquireTextures(bakes, this.surfaceOptions.anisotropy ?? 8);
    u.sAlb.value = tex.albedo; u.sNrm.value = tex.normal;
    releaseTextures(old);
    const scaleAll = this.surfaceOptions.scale ?? 1;
    this.layers.forEach((l, i) => {
      const def = getSurface(l.type), b = bakes[i];
      u.sL0.value[i].set(def.tile * (l.scale ?? 1) * scaleAll, TILING_MODE[l.tiling || def.tiling] ?? 0, def.rows || 1, l.blend ?? def.blend);
      u.sL1.value[i].set(b.average[0], b.average[1], b.average[2], l.normalScale ?? 1);
      u.sL2.value[i].set(b.roughness, b.ao, l.litter ?? def.litter ?? 0.5, b.height);
    });
  }

  /** Season key, { date } or { dayOfYear }; rebakes. Snow cover follows the season unless set with setSnow later. */
  setSeason(season) {
    this.season = resolveSeason(season);
    this.surfaceUniforms.sSnow.value = this.season.snow || 0;
    this.layers = this.layers.map(({ bake, ...l }) => l);   // pre-baked layers are for one season only
    this.rebuild();
    return this;
  }

  /** Switch quality tier limits live (texture size changes need a new material). */
  setQuality(quality) {
    const q = qualitySettings(quality);
    const u = this.surfaceUniforms;
    u.sTier.value.set(...q.tier); u.sNormalTier.value = q.normalTier ?? 1; u.sMid.value = q.mid; u.sHex.value = q.hex ? 1 : 0;
    this.quality = quality;
    return this;
  }

  /** Partial snow cover 0..1 on every layer (cavities and flat ground first). */
  setSnow(v) { this.surfaceUniforms.sSnow.value = Math.max(0, Math.min(1, v)); return this; }
  /** Crop row / furrow direction, radians (0 = rows run north-south). */
  setRowAngle(a) { this.surfaceUniforms.sRowAngle.value = a; return this; }
  /** Constant weights for up to 4 layers. */
  setWeights(w) { this.surfaceUniforms.sWMode.value = 0; this.surfaceUniforms.sConst.value.set(w[0] ?? 1, w[1] ?? 0, w[2] ?? 0, w[3] ?? 0); return this; }

  /** RGBA weight textures (layers 0-3 and 4-7) covering bounds [x0, z0, x1, z1] in world x / z (row 0 at z0). */
  setWeightTextures(t0, t1, bounds) {
    const u = this.surfaceUniforms;
    u.sWMode.value = 1; u.sW0.value = t0; u.sW1.value = t1 || BLACK;
    if (bounds) u.sBounds.value.set(...bounds);
    return this;
  }

  /**
   * Class-index map: classTexture (R8, see classTextureFromIndices) covering bounds, and classMap = array or
   * object { classIndex: layerIndex } (unmapped classes draw `fallbackLayer`). Each pixel blends the 4 nearest
   * texels bilinearly (plus the warp wobble and the height blend), so class edges are soft and irregular.
   */
  setClassMap(classTexture, classMap = {}, bounds, fallbackLayer = 0) {
    const u = this.surfaceUniforms;
    u.sWMode.value = 2; u.sCls.value = classTexture;
    const arr = new Array(MAX_CLASSES).fill(-1);
    for (const [k, v] of Object.entries(classMap)) if (v != null && v >= 0) arr[+k] = v;
    u.sClassLayer.value = arr; u.sFallback.value = fallbackLayer;
    if (bounds) u.sBounds.value.set(...bounds);
    return this;
  }

  /**
   * External litter / leaf cover over the ground (AvioWeave Trees' groundLitter, or anything else):
   * { color (hex or THREE.Color, linear-ish albedo of the litter), density 0..1, map (RGBA texture: rgb color,
   * a density), bounds [x0, z0, x1, z1] for the map }. Each surface shows it by its `litter` acceptance
   * (forest floors 1, grass ~0.6, water edges ~0.3). Pass null to clear.
   */
  setLitter(l) {
    const u = this.surfaceUniforms;
    if (!l) { u.sLitterDensity.value = 0; u.sLitterUseMap.value = 0; return this; }
    if (l.color != null) u.sLitterColor.value.set(l.color);
    u.sLitterDensity.value = l.density ?? 1;
    u.sLitterUseMap.value = l.map ? 1 : 0;
    u.sLitterMap.value = l.map || BLACK;
    if (l.bounds) u.sLitterBounds.value.set(...l.bounds);
    return this;
  }

  /** The far / minimap color of layer i (linear RGB) in the current season. */
  averageColor(i = 0) { return this.bakes[i].average.slice(); }

  /**
   * A copy for another area (e.g. the next terrain tile) that shares the baked GPU textures: same layers and
   * options, its own class / weight texture and bounds. options as the constructor's (override any of them).
   */
  forArea(options = {}) {
    return new SurfaceMaterial({ ...this.surfaceOptions, layers: this.layers.map((l, i) => ({ ...l, bake: this.bakes[i] })),
      season: { dayOfYear: this.season.day, snow: this.surfaceUniforms.sSnow.value }, ...options });
  }

  dispose() {
    releaseTextures(this._tex);
    this._tex = null;
    super.dispose();
  }
}

const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
BLACK.needsUpdate = true;
const ZERO_CLASS = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
ZERO_CLASS.needsUpdate = true;

// ------------------------------------------------------------------ public constructors

/**
 * One surface. options: type (key), season (key | { date } | { dayOfYear }), seed, scale (x tile size),
 * quality ('low' 128 px, no hex | 'medium' 256 | 'high' 512), snow (0..1), rowAngle (radians, crop rows /
 * furrows), leaves (forest floor: false = bare duff, for an external leaf input), litter ({ color, density, map }),
 * color (tint), macro, mid, hex, anisotropy.
 */
export function createSurfaceMaterial({ type = 'pasture', ...options } = {}) {
  return new SurfaceMaterial({ ...options, layers: [{ type, scale: 1 }], weights: [1] });
}

/**
 * Several surfaces blended. options: layers ([{ type, seed?, scale?, blend? }] up to 16), and one of
 *  weights: [w0..w3] constant; weightTexture (+ weightTexture2): RGBA = layers 0-3 (4-7), with bounds;
 *  classTexture + classMap (+ fallbackLayer), with bounds. Plus everything createSurfaceMaterial takes, warp
 *  (boundary wobble m, default 1.5) and blendSharpness (height-blend depth, default 0.18).
 */
export function createSurfaceBlend(options = {}) {
  return new SurfaceMaterial(options);
}

/**
 * A blend driven by an AvioWeave Terrain class map (12 classes, palette order). Builds one layer per distinct
 * surface from TERRAIN_CLASSES (override with surfaces: { classIndex: 'surface-key' }); classes without a natural
 * surface (water, pavement, roofs) draw `fallback` (default 'pasture') underneath whatever covers them.
 */
export function createTerrainClassBlend({ classTexture, bounds, surfaces = {}, fallback = 'pasture', ...options } = {}) {
  const keys = [];
  const classMap = {};
  const layerOf = (k) => { let i = keys.indexOf(k); if (i < 0) { keys.push(k); i = keys.length - 1; } return i; };
  const fb = layerOf(fallback);
  for (const c of TERRAIN_CLASSES) {
    const s = surfaces[c.index] !== undefined ? surfaces[c.index] : c.surface;
    if (s) classMap[c.index] = layerOf(s);
  }
  return new SurfaceMaterial({ ...options, layers: keys.map((type) => ({ type })), classTexture, classMap, bounds, fallbackLayer: fb });
}
