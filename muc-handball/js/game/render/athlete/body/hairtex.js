// The two tiling patterns the hair shader reads (generated here: nothing to download, nothing to
// license).
//   curls  R  height of a field of small coiled clumps (a dome each); a shell layer shows the texels
//             higher than its level
//          G  tone: one random shade per clump, with fine grain
//          BA slope of the height along u and v (see CURL_SLOPE): the shader lights each clump with it
//   lines  R  strands: streaks running along v (combed hair), shade of each strand
//          G  the same streaks without their finest part: locks of strands (highlight shift, wisps)
//          B  plait: two rows of slanted bumps (cornrows, braids)
//          A  fine grain
import * as THREE from 'three';

export const HAIR_PATTERN_SIZE = 256;
/** Clumps per side of the curl tile. */
export const CURL_CELLS = 10;
/** Stored slope = 0.5 + CURL_SLOPE * (height difference between two neighbouring texels). */
export const CURL_SLOPE = 3;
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

const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);

/**
 * Pixels of the curl pattern (RGBA, row 0 first). Deterministic.
 * @param {number} [size]
 * @returns {Uint8Array}
 */
export function curlPatternPixels(size = HAIR_PATTERN_SIZE) {
  const rng = rngFrom(20240611);
  const n = CURL_CELLS;
  const out = new Uint8Array(size * size * 4);
  // Clump centres: one per cell of a jittered grid, with its own shade, size and coil.
  const px = new Float32Array(n * n);
  const py = new Float32Array(n * n);
  const shade = new Float32Array(n * n);
  const reach = new Float32Array(n * n);
  const turn = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    px[i] = (i % n) + 0.08 + 0.84 * rng();
    py[i] = Math.floor(i / n) + 0.08 + 0.84 * rng();
    shade[i] = rng();
    reach[i] = 0.72 + 0.5 * rng();
    turn[i] = rng() * Math.PI * 2 * (rng() < 0.5 ? 1 : -1);
  }
  const warpX = lattice(rng, 8, 8);
  const warpY = lattice(rng, 8, 8);
  const grain = lattice(rng, 128, 128);
  const k = n / size;
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // The grid of the clumps is bent out of shape: no rows, no columns.
      const cx = (x + 0.5) * k + (warpX(x / 32, y / 32) - 0.5) * 1.5;
      const cy = (y + 0.5) * k + (warpY(x / 32, y / 32) - 0.5) * 1.5;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      let best = 9;
      let bi = 0;
      let bx = 0;
      let by = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const jx = (((ix + dx) % n) + n) % n;
          const jy = (((iy + dy) % n) + n) % n;
          const i = jy * n + jx;
          const ex = px[i] + (ix + dx - jx) - cx;
          const ey = py[i] + (iy + dy - jy) - cy;
          const d = Math.hypot(ex, ey) / reach[i];
          if (d < best) { best = d; bi = i; bx = ex; by = ey; }
        }
      }
      // A dome (its upper levels keep some area: no layer is reduced to dots), wound into a coil.
      const d = best / 0.7;
      const dome = Math.max(0, 1 - d * d);
      const coil = 0.5 + 0.5 * Math.cos(Math.atan2(by, bx) * Math.sign(turn[bi]) + d * 5.5 + turn[bi]);
      const g = grain(x / 2, y / 2);
      height[y * size + x] = dome * (0.8 + 0.2 * coil * Math.min(1, d * 2.2)) * 0.96 + g * 0.04;
      tone[y * size + x] = 0.25 + 0.5 * shade[bi] + 0.25 * g;
    }
  }
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      out[o] = byte(height[y * size + x]);
      out[o + 1] = byte(tone[y * size + x]);
      out[o + 2] = byte(0.5 + CURL_SLOPE * (at(x + 1, y) - at(x - 1, y)) / 2);
      out[o + 3] = byte(0.5 + CURL_SLOPE * (at(x, y + 1) - at(x, y - 1)) / 2);
    }
  }
  return out;
}

/**
 * Pixels of the line pattern (RGBA, row 0 first). Deterministic.
 * @param {number} [size]
 * @returns {Uint8Array}
 */
export function linePatternPixels(size = HAIR_PATTERN_SIZE) {
  const rng = rngFrom(977731);
  const out = new Uint8Array(size * size * 4);
  const grain = lattice(rng, 128, 128);
  const fine = lattice(rng, 128, 4);
  const mid = lattice(rng, 48, 3);
  const wide = lattice(rng, 16, 2);
  const stretch = (v, gain) => (v - 0.5) * gain + 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const g = grain(x / 2, y / 2);
      // Strands: columns of the tile, each a little uneven along its length.
      const f = fine(u * 128, v * 4);
      const m = mid(u * 48, v * 3);
      const w = wide(u * 16, v * 2);
      out[o] = byte(stretch(0.3 * f + 0.4 * m + 0.3 * w, 2.0));
      out[o + 1] = byte(stretch(0.45 * m + 0.55 * w, 1.8));
      // Plait: bumps slanting towards the middle, the two rows half a period apart.
      const left = u < 0.5;
      const phase = v * PLAITS + (left ? 0 : 0.5) + Math.abs(u - 0.5) * 1.5;
      const bump = 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
      const groove = 1 - 0.55 * Math.exp(-(((u - 0.5) / 0.06) ** 2));
      const side = Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.5;
      out[o + 2] = byte((0.12 + 0.88 * bump ** 0.7) * groove * (0.55 + 0.45 * side));
      out[o + 3] = byte(g);
    }
  }
  return out;
}

function patternTexture(pixels, anisotropy) {
  const tex = new THREE.DataTexture(pixels, HAIR_PATTERN_SIZE, HAIR_PATTERN_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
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

/**
 * The patterns as repeating textures with mipmaps (linear data, not colour).
 * @param {number} [anisotropy]
 * @returns {{curls: THREE.DataTexture, lines: THREE.DataTexture, dispose: Function}}
 */
export function createHairPattern(anisotropy = 1) {
  const curls = patternTexture(curlPatternPixels(), anisotropy);
  const lines = patternTexture(linePatternPixels(), anisotropy);
  return { curls, lines, dispose() { curls.dispose(); lines.dispose(); } };
}
