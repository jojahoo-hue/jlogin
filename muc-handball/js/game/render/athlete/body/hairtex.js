// The tiling pattern the hair shader reads (generated here: nothing to download, nothing to license).
//   R  curl height: a field of small clumps; a shell layer shows the texels higher than its level
//   G  tone: one random shade per clump, with fine grain
//   B  strands: thin streaks running along v (combed hair)
//   A  plait: two rows of slanted bumps (braids, and the twist of locks)
import * as THREE from 'three';

export const HAIR_PATTERN_SIZE = 256;
const CELLS = 20; // clumps per side of the tile
const PLAITS = 8; // plait crossings per tile, along v

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tiling value noise: a random lattice of w x h values, read with smooth interpolation. */
function lattice(rng, w, h) {
  const v = new Float32Array(w * h);
  for (let i = 0; i < v.length; i++) v[i] = rng();
  return (x, y) => {
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const x0 = ((Math.floor(x) % w) + w) % w;
    const y0 = ((Math.floor(y) % h) + h) % h;
    const x1 = (x0 + 1) % w;
    const y1 = (y0 + 1) % h;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = v[y0 * w + x0] + (v[y0 * w + x1] - v[y0 * w + x0]) * sx;
    const b = v[y1 * w + x0] + (v[y1 * w + x1] - v[y1 * w + x0]) * sx;
    return a + (b - a) * sy;
  };
}

/**
 * Pixels of the pattern (RGBA, row 0 first). Deterministic.
 * @param {number} [size]
 * @returns {Uint8Array}
 */
export function hairPatternPixels(size = HAIR_PATTERN_SIZE) {
  const rng = rngFrom(20240611);
  const out = new Uint8Array(size * size * 4);
  // Clump centres: one per cell of a jittered grid, with its own shade and size.
  const px = new Float32Array(CELLS * CELLS);
  const py = new Float32Array(CELLS * CELLS);
  const shade = new Float32Array(CELLS * CELLS);
  const reach = new Float32Array(CELLS * CELLS);
  for (let i = 0; i < CELLS * CELLS; i++) {
    px[i] = (i % CELLS) + 0.15 + 0.7 * rng();
    py[i] = Math.floor(i / CELLS) + 0.15 + 0.7 * rng();
    shade[i] = rng();
    reach[i] = 0.78 + 0.34 * rng();
  }
  const warpX = lattice(rng, 32, 32);
  const warpY = lattice(rng, 32, 32);
  const grain = lattice(rng, 128, 128);
  const fine = lattice(rng, 128, 4);
  const mid = lattice(rng, 64, 3);
  const wide = lattice(rng, 16, 2);
  const k = CELLS / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      // Curls.
      const cx = (x + 0.5) * k + (warpX(x / 8, y / 8) - 0.5) * 0.5;
      const cy = (y + 0.5) * k + (warpY(x / 8, y / 8) - 0.5) * 0.5;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      let best = 9;
      let bi = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const jx = (((ix + dx) % CELLS) + CELLS) % CELLS;
          const jy = (((iy + dy) % CELLS) + CELLS) % CELLS;
          const i = jy * CELLS + jx;
          const ex = px[i] + (ix + dx - jx) - cx;
          const ey = py[i] + (iy + dy - jy) - cy;
          const d = Math.hypot(ex, ey) / reach[i];
          if (d < best) { best = d; bi = i; }
        }
      }
      const g = grain(x / 2, y / 2);
      const height = Math.max(0, 1 - best / 0.74) * 0.86 + g * 0.14;
      out[o] = Math.round(Math.min(1, height) * 255);
      out[o + 1] = Math.round(Math.min(1, 0.25 + 0.5 * shade[bi] + 0.25 * g) * 255);
      // Strands: columns of the tile, each a little uneven along its length.
      const s = 0.45 * fine(x / 2, y / 64) + 0.35 * mid(x / 4, y / 85.333) + 0.2 * wide(x / 16, y / 128);
      out[o + 2] = Math.round(Math.min(1, Math.max(0, (s - 0.5) * 1.8 + 0.5)) * 255);
      // Plait: bumps slanting towards the middle, the two rows half a period apart.
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size * PLAITS;
      const left = u < 0.5;
      const phase = v + (left ? 0 : 0.5) + Math.abs(u - 0.5) * 1.5;
      const bump = 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
      const groove = 1 - 0.55 * Math.exp(-(((u - 0.5) / 0.06) ** 2));
      const side = Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.5;
      out[o + 3] = Math.round(Math.min(1, (0.12 + 0.88 * bump ** 0.7) * groove * (0.55 + 0.45 * side) * (0.9 + 0.2 * g)) * 255);
    }
  }
  return out;
}

/** The pattern as a repeating texture with mipmaps (linear data, not colour). */
export function createHairPattern(anisotropy = 1) {
  const tex = new THREE.DataTexture(hairPatternPixels(), HAIR_PATTERN_SIZE, HAIR_PATTERN_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
