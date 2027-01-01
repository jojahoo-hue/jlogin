// From a roster entry (role, height, look) to the shape of an individual athlete: one weight per
// morph axis, skin and hair tints, hairstyle. Deterministic: the same entry gives the same person.

function rngFrom(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** '#rrggbb' -> linear RGB [r, g, b]. */
export function hexToLinear(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0;
  const f = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}

const ROLE_WEIGHT = { GK: 0.1, LW: -0.14, RW: -0.14, LB: 0.02, RB: 0.02, CB: -0.02, PV: 0.2 };
const MEAN_HEIGHT = { F: 1.73, M: 1.86 };
// Eyebrow shapes offered to each category (indices into the manifest's brows).
const BROWS_F = [0, 4, 0, 4, 0];
const BROWS_M = [2, 4, 2, 4, 0, 3];

/**
 * @param {object} entry roster entry from makeRoster
 * @param {'F'|'M'} category
 * @param {object} cat category entry of the manifest
 * @param {object} manifest
 * @returns {{weights: Float32Array, skinTint: number[], scalpRatio: number[], scalpAlpha: number, scalpFade: boolean, skinVariant: number,
 *            hairTint: number[], browTint: number[], browThin: number, eyeTint: number[], hairPart: string|null, hairParts: string[], browPart: string|null,
 *            seed: number, style: string}}
 */
export function describeLook(entry, category, cat, manifest) {
  const look = entry.look || {};
  const seed = (look.face ?? (entry.id * 7919 + 17)) >>> 0;
  const rng = rngFrom(seed * 2654435761 + 12345);
  const bell = () => (rng() + rng() + rng()) * (2 / 3) - 1; // -1..1, centred
  const weights = new Float32Array(cat.axes.length);
  const set = (c, v) => {
    if (v >= 0 || c.neg === undefined) weights[c.pos] += v;
    else weights[c.neg] += -v;
  };
  const skin = hexToLinear(look.skin || '#6f4630');
  const lum = 0.2126 * skin[0] + 0.7152 * skin[1] + 0.0722 * skin[2];
  const muscle = look.muscle ?? 0.6;
  const dh = (entry.height || MEAN_HEIGHT[category]) - MEAN_HEIGHT[category];
  for (const c of cat.controls) {
    let v = 0;
    if (c.kind === 'macro') {
      if (c.name === 'muscle') v = (muscle - 0.6) * (category === 'F' ? 0.5 : 0.6);
      else if (c.name === 'weight') v = clamp((ROLE_WEIGHT[entry.role] || 0) + bell() * 0.09, -0.3, 0.3);
      else if (c.name === 'mixed') v = clamp((lum - 0.05) * 1.6, 0, 0.5) + rng() * 0.12;
      else if (c.name === 'tall') v = clamp(((entry.height || MEAN_HEIGHT[category]) - cat.refHeight) / cat.tallGain, -0.12, 0.2);
    } else if (c.kind === 'body') {
      v = bell() * c.amp * 0.7;
      if (c.name === 'shoulders' && entry.role === 'PV') v += 0.2;
      if (c.name === 'legs') v = clamp(dh * 1.2, -0.25, 0.25) + bell() * 0.15;
    } else {
      v = clamp(bell() * 1.25, -1, 1) * c.amp;
      if (c.neg === undefined) v = Math.max(0, v); // one-sided face shapes are not run backwards
      // Wide-open eyes stare: the lids only vary towards a calmer eye.
      if (c.name === 'eye-open') v = Math.min(v, 0.08);
    }
    set(c, v);
  }
  // Skin: the texture variant whose own tone is nearest, tinted to the roster tone.
  const variants = cat.skin;
  const vlum = (v) => 0.2126 * v.mean[0] + 0.7152 * v.mean[1] + 0.0722 * v.mean[2];
  let variant = 0;
  if (variants.length > 1) variant = lum > Math.sqrt(vlum(variants[0]) * vlum(variants[1])) * 0.55 ? 1 : 0;
  const mean = variants[variant].mean;
  const skinTint = [0, 1, 2].map((k) => clamp(skin[k] / mean[k], 0.05, 16));
  const hair = hexToLinear(look.hairColor || '#14100e');
  const hm = (manifest.hair && manifest.hair.meanLinear) || 0.2;
  const hairTint = hair.map((c) => clamp((c * 1.15 + 0.004) / hm, 0, 4));
  const style = look.hair || 'short';
  // The hair of a style is one or several baked parts (a list; older bakes gave one name or null).
  const hairParts = [].concat((Object.prototype.hasOwnProperty.call(cat.hair, style) ? cat.hair[style] : cat.hair.short) || []);
  const hairPart = hairParts.length ? hairParts[0] : null;
  // Scalp: the skin under the hair takes the hair colour (stubble on shaved heads and fades).
  // How much of the scalp colour is hair: stubble on a shaved head, a dense crop without a hair mesh.
  const shaved = style === 'shaved';
  // Between locks the scalp is in their shade: nearly the hair colour.
  const cover = shaved ? 0.36 : hairParts.includes('hair_locks') ? 0.97 : hairPart ? 0.9 : 0.94;
  // A shaved scalp keeps most of the sheen of the skin: the scalp is applied at part strength
  // (scalpAlpha), with the colour ratio pushed so that the visible tint is the same.
  const scalpAlpha = shaved ? 0.5 : 1;
  // Colour of the scalp relative to the skin (the scalp of the textures is plain skin).
  const scalpRatio = [0, 1, 2].map((k) => {
    const ratio = ((1 - cover) * skin[k] + cover * (hair[k] * 1.3 + 0.003)) / Math.max(skin[k], 1e-4);
    return clamp(1 + (ratio - 1) / scalpAlpha, 0.01, 4);
  });
  const brows = cat.brows || [];
  // Eyebrow shapes (see BROWS in the bake tool): 0 thin arch, 1 straight and low, 2 thick, 3 full
  // arch, 4 thick tapered, 5 curved with a peak. The low one (1) reads as a frown on these faces and
  // is not used. On women the thick one (2) is a block, the full arch (3) ends in a hook and the
  // peaked one (5) reads as anger: they get the thin arch and the tapered one (thinned), in several
  // thicknesses.
  const pick = category === 'F' ? BROWS_F : BROWS_M;
  const r0 = rng();
  let browIndex = pick[Math.floor(r0 * pick.length)];
  if (Number.isInteger(look.brow)) browIndex = look.brow; // viewer override
  const browPart = brows.length ? brows[Math.min(browIndex, brows.length - 1)] : null;
  // Eyebrows: the hair colour, softened towards the skin on light faces.
  const browTint = hairTint.map((c, k) => c * 0.8 + 0.25 * skin[k] / hm);
  // New draws come after every older one: the faces of the earlier bakes stay the same.
  const browThin = (category === 'F' ? 0.05 + rng() * 0.2 + (browIndex === 4 ? 0.1 : 0) : 0.05 + rng() * 0.14);
  // The white of the eye is never white: ivory on a light face, darker and warmer on a dark one
  // (a bright white next to dark skin is what makes eyes stare).
  const light = Math.sqrt(clamp((lum - 0.02) / 0.3, 0, 1));
  const eyeTint = [0.6 + 0.4 * light, 0.55 + 0.42 * light, 0.49 + 0.44 * light];
  return { weights, skinTint, scalpRatio, scalpAlpha, scalpFade: style === 'fade', skinVariant: variant, hairTint, browTint, browThin, eyeTint, hairPart, hairParts, browPart, seed, style };
}
