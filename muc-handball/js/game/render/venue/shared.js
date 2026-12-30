// Shared constants and small helpers of the render pipeline and the venue.
import * as THREE from 'three';

/** Objects that must appear in the floor reflection enable this layer (athletes, ball, goals, boards). */
export const LAYER_REFLECT = 1;

/** Direction TOWARDS the sun: elevation about 17 degrees, 60 degrees to the right of the TV view axis. */
export const SUN_DIR = Object.freeze(new THREE.Vector3(0.83, 0.29, -0.48).normalize());

/** Height of the court terrace above the sea, metres. */
export const SEA_LEVEL = -2.4;

/**
 * Everything that differs between quality tiers. Budgets (main + shadow + reflection passes, venue
 * and ball only, athletes come on top): see `budget`.
 */
export const TIERS = Object.freeze({
  low: Object.freeze({
    hdr: false, maxPixelRatio: 1.5, shadow: [1024, 256], shadowRadius: 1.6, reflection: 0, bloom: false, dof: false,
    finish: false, env: 64, liveSky: false, anisotropy: 4, crowd: 96, palms: 7, yoles: 4, boats: 3, seaRipples: false,
    budget: { calls: 70, triangles: 70000 },
  }),
  medium: Object.freeze({
    hdr: true, maxPixelRatio: 1.5, shadow: [1536, 384], shadowRadius: 2.0, reflection: 0.4, bloom: false, dof: false,
    finish: true, env: 128, liveSky: true, anisotropy: 8, crowd: 170, palms: 10, yoles: 6, boats: 4, seaRipples: true,
    budget: { calls: 110, triangles: 130000 },
  }),
  high: Object.freeze({
    hdr: true, maxPixelRatio: 2, shadow: [2048, 512], shadowRadius: 2.5, reflection: 0.5, bloom: true, dof: true,
    finish: true, env: 256, liveSky: true, anisotropy: 16, crowd: 260, palms: 13, yoles: 8, boats: 5, seaRipples: true,
    budget: { calls: 120, triangles: 190000 },
  }),
  ultra: Object.freeze({
    hdr: true, maxPixelRatio: 2, shadow: [4096, 1024], shadowRadius: 3.5, reflection: 0.75, bloom: true, dof: true,
    finish: true, env: 256, liveSky: true, anisotropy: 16, crowd: 360, palms: 16, yoles: 10, boats: 6, seaRipples: true,
    budget: { calls: 125, triangles: 230000 },
  }),
});

/** Deterministic pseudo random generator (mulberry32), so that the venue is identical on every load. */
export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Canvas texture tagged sRGB (colour data) unless `data` is true.
 * @param {number} width
 * @param {number} height
 * @param {(g: CanvasRenderingContext2D, w: number, h: number) => void} draw
 * @param {{ data?: boolean, repeat?: boolean, anisotropy?: number }} [options]
 */
export function canvasTexture(width, height, draw, options = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  if (!options.data) texture.colorSpace = THREE.SRGBColorSpace;
  if (options.repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = options.anisotropy || 4;
  return texture;
}

/**
 * Merges indexed or non-indexed geometries that share position/normal (uv and color optional) into
 * one non-indexed geometry. Missing colours are filled with white, missing uvs with zero.
 * @param {THREE.BufferGeometry[]} list  consumed: every input geometry is disposed
 */
export function mergeGeometries(list) {
  let count = 0;
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    count += n.attributes.position.count;
    return n;
  });
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const color = new Float32Array(count * 3).fill(1);
  let o = 0;
  for (const g of flat) {
    const n = g.attributes.position.count;
    position.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) normal.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    if (g.attributes.color) color.set(g.attributes.color.array, o * 3);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return out;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _c = new THREE.Color();

/** Bakes a colour (linear-sRGB working space, from a CSS colour or hex) into a geometry's `color` attribute. */
export function paint(geometry, color, gain = 1) {
  _c.set(color);
  const n = geometry.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r * gain; a[i * 3 + 1] = _c.g * gain; a[i * 3 + 2] = _c.b * gain; }
  geometry.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geometry;
}

/** A box of the given size, centred at (x, y, z), optionally rotated (Euler XYZ) and painted. */
export function box(sx, sy, sz, x, y, z, color = null, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(_m);
  if (color !== null) paint(g, color);
  return g;
}

/** A thin box running from point a to point b (a beam, a tube, a rope). */
export function beam(ax, ay, az, bx, by, bz, thickness, color = null, depth = thickness) {
  const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const g = new THREE.BoxGeometry(thickness, d.length(), depth);
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  _m.compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(_m);
  if (color !== null) paint(g, color);
  return g;
}

/** Disposes every geometry, material and texture below an object. */
export function disposeTree(root) {
  const seen = new Set();
  root.traverse((o) => {
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (seen.has(m)) continue;
      seen.add(m);
      for (const v of Object.values(m)) if (v && v.isTexture && !seen.has(v)) { seen.add(v); v.dispose(); }
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u && u.value && u.value.isTexture && !u.value.isRenderTargetTexture && !seen.has(u.value)) { seen.add(u.value); u.value.dispose(); }
      m.dispose();
    }
    if (o.isLight && o.shadow && o.dispose) o.dispose();
  });
}
