// Generic height-based layer blending (standalone). Candidates for avioweave/materials.
// Each layer has a weight w (from a splat / class map) and a height h (0..1 from its texture) scaled by a priority:
// the layer whose w + h*priority is highest wins, others fade in within `depth`. So rocks poke through grass and
// grass through sand along a boundary instead of a soft cross-fade.
//   float s = awHeightBlendScore(w, h, priority);  best = max(best, s) over layers;
//   float k = awHeightBlendWeight(s, best, depth); normalize the k's.
export const HEIGHT_BLEND_GLSL = /* glsl */`
float awHeightBlendScore(float w, float h, float priority) { return w + h * priority; }
float awHeightBlendWeight(float score, float best, float depth) { return max(score - best + depth, 0.0); }
`;
