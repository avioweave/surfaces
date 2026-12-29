// Generic stochastic (hex) tiling for any sampler2DArray layer (standalone; needs NOISE_GLSL for awHash2).
// After Mikkelsen 2022, "Practical Real-Time Hex-Tiling" (JCGT 11(2)): three taps per pixel on a triangle grid,
// each with a random offset (and rotation), blended with height-sharpened barycentric weights, so a small tile
// never shows a repeat. Candidates for avioweave/materials.
//
//   awTriGrid(uv, w, v1, v2, v3)             barycentric weights + the three vertex ids of uv's triangle
//   awHexTap(tex, L, mode, rows, uv, dx, dy, vid, seed, out a, out R)
//       mode 0: random rotation + offset; 1: offset only (keeps a direction, e.g. ripples);
//       2: rows (offset along v, and across only by whole rows; `rows` per tile) so crop rows stay continuous.
//       R is the tap's rotation: turn tangent normals sampled from it back with transpose(R).
//   awHexWeights(w, h1, h2, h3)              final tap weights from barycentrics and tap heights (0..1)
export const HEX_TILING_GLSL = /* glsl */`
void awTriGrid(vec2 uv, out vec3 w, out vec2 v1, out vec2 v2, out vec2 v3) {
  uv *= 3.4641016;
  vec2 sk = vec2(uv.x, -0.57735027 * uv.x + 1.15470054 * uv.y);
  vec2 base = floor(sk);
  vec3 t = vec3(fract(sk), 0.0);
  t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  v1 = base + vec2(s, s); v2 = base + vec2(s, 1.0 - s); v3 = base + vec2(1.0 - s, s);
}
vec2 awHexTransform(float mode, float rows, vec2 vid, float seed, out mat2 R) {
  vec2 r = awHash2(vid + seed * 17.0);
  vec2 off = r;
  R = mat2(1.0);
  if (mode < 0.5) { float an = r.x * 6.2831853 + r.y * 3.1; float c = cos(an), s = sin(an); R = mat2(c, s, -s, c); }
  else if (mode > 1.5) off = vec2(floor(r.x * rows) / max(rows, 1.0), r.y);
  return off;
}
vec4 awHexTap(sampler2DArray tex, float L, vec2 uv, vec2 dx, vec2 dy, mat2 R, vec2 off) {
  return textureGrad(tex, vec3(R * uv + off, L), R * dx, R * dy);
}
vec3 awHexWeights(vec3 w, float h1, float h2, float h3) {
  vec3 W = w * (vec3(h1, h2, h3) * 0.7 + 0.3);
  W = W * W; W = W * W;
  return W / max(W.x + W.y + W.z, 1e-6);
}
`;
