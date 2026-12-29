// Seasonal state of the ground, for northern Virginia (Front Royal, about 200 m). Pure: no three.js, no DOM, so it
// runs in node and in workers.
//
// The season keys and their dates are the same as AvioWeave Trees' SEASONS (bloom Apr 12, spring May 10, summer
// Jul 9, fall Oct 22, late-fall Nov 10, winter Jan 15, snow = winter with snow), so one season string drives both
// libraries. Any day of the year works too: the curves below are interpolated.

export const SEASONS = {
  bloom: { day: 102, label: 'early spring (Apr 12)' },
  spring: { day: 130, label: 'spring (May 10)' },
  summer: { day: 190, label: 'summer (Jul 9)' },
  fall: { day: 295, label: 'fall (Oct 22)' },
  'late-fall': { day: 314, label: 'late fall (Nov 10)' },
  winter: { day: 15, label: 'winter, dormant (Jan 15)' },
  snow: { day: 15, label: 'winter with snow (Jan 15)', snow: 1 },
};

/** The four seasons the demo and the docs show by default. */
export const MAIN_SEASONS = ['spring', 'summer', 'fall', 'winter'];

export function dayOfYear(date) {
  const d = date instanceof Date ? date : new Date(String(date) + (String(date).length <= 10 ? 'T12:00:00' : ''));
  const start = Date.UTC(d.getFullYear(), 0, 1);
  const now = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.floor((now - start) / 86400000) + 1;
}

/**
 * Day of year and snow cover from any of: a season key, `{ season }`, `{ date }`, `{ dayOfYear }`.
 * Returns { day, snow, season } (season is the key when one was given, else null).
 */
export function resolveSeason(s) {
  if (s == null) s = 'summer';
  if (typeof s === 'string' || typeof s === 'number') s = typeof s === 'number' ? { dayOfYear: s } : { season: s };
  let day = 190, snow = 0, season = null;
  if (s.season != null) {
    const e = SEASONS[s.season];
    if (!e) throw new Error(`unknown season "${s.season}" (one of ${Object.keys(SEASONS).join(', ')})`);
    day = e.day; snow = e.snow || 0; season = s.season;
  } else if (s.date != null) day = dayOfYear(s.date);
  else if (s.dayOfYear != null) day = ((Math.round(s.dayOfYear) - 1) % 365 + 365) % 365 + 1;
  if (s.snow != null) snow = Math.max(0, Math.min(1, +s.snow));
  return { day, snow, season };
}

// piecewise-linear curve over the year, wrapping Dec 31 -> Jan 1. pts: [[day, value], ...] sorted by day.
function curve(pts, d) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const bd = i + 1 < n ? b[0] : b[0] + 365;
    const dd = d < a[0] && i === n - 1 ? d + 365 : d;
    if (dd >= a[0] && dd <= bd) return a[1] + (b[1] - a[1]) * ((dd - a[0]) / Math.max(1, bd - a[0]));
  }
  // before the first point: between the last and the first
  const a = pts[n - 1], b = pts[0];
  return a[1] + (b[1] - a[1]) * ((d + 365 - a[0]) / Math.max(1, b[0] + 365 - a[0]));
}

// Cool-season grass (tall fescue / bluegrass lawns and pastures): tan and dormant Dec-Feb, greens up late March,
// lush in May, a summer slump in July-August, a fall flush in September-October, browns through November.
const GREEN = [[15, 0.1], [55, 0.12], [80, 0.3], [102, 0.78], [130, 1], [165, 0.95], [190, 0.78], [225, 0.7],
  [265, 0.86], [295, 0.82], [314, 0.62], [335, 0.35], [355, 0.16]];
// Mowed hay: tall in late May, cut in June, regrowth, second cut August
const DRY = [[15, 0.15], [100, 0.05], [150, 0.1], [190, 0.35], [225, 0.42], [265, 0.2], [295, 0.18], [330, 0.4], [355, 0.3]];
// Wildflowers in meadows: spring ephemerals, summer daisies / chicory / Queen Anne's lace, goldenrod and asters in fall
const FLOWERS = [[15, 0], [95, 0], [120, 0.45], [150, 0.8], [190, 0.9], [225, 0.7], [260, 0.75], [290, 0.35], [310, 0], [355, 0]];
// Fresh leaf litter: leaves drop mid-October to late November (trees' drop dates), mat down over winter
const FRESH = [[15, 0.12], [80, 0.05], [160, 0], [270, 0], [290, 0.55], [310, 1], [330, 0.85], [355, 0.45]];
// New green on the forest floor (spring ephemerals, seedlings, ferns, Virginia creeper, poison ivy)
const UNDER = [[15, 0], [85, 0.05], [110, 0.45], [140, 0.75], [190, 0.85], [250, 0.7], [290, 0.35], [310, 0.05], [355, 0]];
// Ground wetness (winter and early spring are wetter: less evaporation, more rain-on-frozen ground)
const WET = [[15, 0.7], [60, 0.75], [100, 0.55], [150, 0.35], [200, 0.2], [240, 0.2], [290, 0.35], [330, 0.6]];

// Field corn: planted late April / early May, emerges, canopy closes about June 20, dries in September,
// harvested October, stubble until spring.
function cropState(d) {
  if (d < 112 || d >= 300) return { stage: 'stubble', cover: 0, height: 0, dry: 1, residue: 1 };
  if (d < 130) return { stage: 'planted', cover: 0, height: 0, dry: 0, residue: 0.5 };
  if (d < 172) {
    const t = (d - 130) / 42;
    return { stage: 'growing', cover: 0.08 + 0.72 * t * t, height: t, dry: 0, residue: 0.4 * (1 - t) };
  }
  if (d < 245) return { stage: 'mature', cover: 0.93, height: 1, dry: Math.max(0, (d - 225) / 60), residue: 0 };
  const t = (d - 245) / 55;
  return { stage: 'drying', cover: 0.9 - 0.2 * t, height: 1, dry: 0.35 + 0.65 * Math.min(1, t * 1.4), residue: 0 };
}

/**
 * Seasonal state of the ground on one day of the year (1-365).
 *  green: cool-season grass greenness 0..1 (0 = dormant tan); dry: hay / heat browning 0..1;
 *  flowers: meadow bloom 0..1; fresh: fresh fallen leaves 0..1; under: green forest-floor plants 0..1;
 *  wet: ground wetness 0..1; crop: { stage, cover, height, dry, residue }; marsh: marsh grass greenness.
 */
export function groundState(day) {
  const d = ((Math.round(day) - 1) % 365 + 365) % 365 + 1;
  const green = curve(GREEN, d);
  return {
    day: d,
    green,
    dry: curve(DRY, d),
    flowers: curve(FLOWERS, d),
    fresh: curve(FRESH, d),
    under: curve(UNDER, d),
    wet: curve(WET, d),
    crop: cropState(d),
    // sedges and cattails green up later than lawn grass and go tan sooner
    marsh: Math.max(0, Math.min(1, (green - 0.25) / 0.7)),
  };
}
