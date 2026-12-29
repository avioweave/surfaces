// Detail tiers and the single quality knob. Every distance-dependent feature reads its limits from here, so one
// setting (quality: 'low' | 'medium' | 'high') trades detail for speed everywhere.
//
// Tiers (distance from the camera):
//   near  (0 .. tier[0] m, someone walking): full texture detail, normal maps, grass blades, cobbles, rocks.
//   mid   (tier[0] .. tier[1] m, low flight / pattern altitude): hex-tiled textures with the mid-scale
//         variation, normal maps fading out, rocks and boulders only.
//   far   (beyond tier[1], fading until tier[2]; aircraft at altitude): each surface's exact average color plus
//         60 m / 230 m macro variation. No texture taps, no scatter except boulders out to their own limit.
// Inside the shader the texture detail also fades by texel footprint (meters per pixel vs. the tile size), so a
// steep look-down from 300 m still gets texture while a grazing view at 300 m does not shimmer.

export const DETAIL_TIERS = ['near', 'mid', 'far'];

export const QUALITY = {
  low: {
    size: 128, hex: false, mid: 0, tier: [30, 250, 700], normalTier: 0.5,
    blades: { enabled: false, radius: 0, density: 0 },
    scatter: { cobble: 0, rock: 60, boulder: 500 },
  },
  medium: {
    size: 256, hex: true, mid: 0.45, tier: [50, 500, 1400], normalTier: 1,
    blades: { enabled: true, radius: 22, density: 0.7 },
    scatter: { cobble: 18, rock: 120, boulder: 1200 },
  },
  high: {
    size: 512, hex: true, mid: 0.45, tier: [80, 900, 2500], normalTier: 1.5,
    blades: { enabled: true, radius: 35, density: 0.85 },
    scatter: { cobble: 30, rock: 220, boulder: 2200 },
  },
};

/** Settings for a quality key (or a settings object, returned as is). Unknown keys fall back to 'medium'. */
export function qualitySettings(q = 'medium') {
  if (q && typeof q === 'object') return q;
  return QUALITY[q] || QUALITY.medium;
}

/** Which tier a distance (m) falls in for a quality. */
export function tierAt(distance, quality = 'medium') {
  const t = qualitySettings(quality).tier;
  return distance < t[0] ? 'near' : distance < t[1] ? 'mid' : 'far';
}
