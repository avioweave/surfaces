// Generic GLSL noise helpers (standalone: no uniforms, no three.js). Candidates for avioweave/materials.
//   awHash2(p)  -> vec2 in [0,1) for a lattice point (p wrapped at 4096, so large world coordinates stay stable)
//   awNoise(x)  -> smooth value noise in [0,1]
//   awLum(c)    -> Rec. 709 luminance of a linear color
export const NOISE_GLSL = /* glsl */`
vec2 awHash2(vec2 p) {
  p = mod(p, 4096.0);
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float awNoise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = awHash2(i).x, b = awHash2(i + vec2(1.0, 0.0)).x, c = awHash2(i + vec2(0.0, 1.0)).x, d = awHash2(i + vec2(1.0, 1.0)).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float awLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;
