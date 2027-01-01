// Geometry and skeleton assembly for one athlete: morph the baked parts with the athlete's axis
// weights, bring them to the roster height with the feet on the floor, compute smooth normals.
import * as THREE from 'three';
import { morphPositions } from './assets.js';
import { SCALP_RATIO_MAX } from './materials.js';

/**
 * Model transform of an athlete: p' = (p - origin) * scale puts the soles on y = 0, the ankles'
 * midpoint on the Y axis and the top of the skull at `height`.
 * @param {Float32Array} skinPos morphed skin positions (baked frame)
 * @param {Float32Array} kitPos morphed kit positions (shoes included)
 * @param {Float32Array} joints morphed joints (53 * 6)
 * @param {number[]} ankles bone indices of foot_l and foot_r
 * @param {number} height wanted standing height in metres
 */
export function modelTransform(skinPos, kitPos, joints, ankles, height) {
  let top = -Infinity;
  for (let i = 1; i < skinPos.length; i += 3) if (skinPos[i] > top) top = skinPos[i];
  let floor = Infinity;
  for (let i = 1; i < kitPos.length; i += 3) if (kitPos[i] < floor) floor = kitPos[i];
  const [a, b] = ankles;
  return {
    scale: height / (top - floor),
    ox: (joints[a * 6] + joints[b * 6]) / 2,
    oy: floor,
    oz: (joints[a * 6 + 2] + joints[b * 6 + 2]) / 2,
  };
}

/** Number of shell layers the runtime extrudes from a part (1 for ordinary parts). */
export function layersOf(part) {
  return part.hair && part.ext ? Math.max(1, part.hair.layers | 0) : 1;
}

/**
 * Builds one draw call from several parts.
 * @param {object[]} items { part, weights, tris?: number (triangle limit), color?: number[3],
 *   scalp?: { ratio: number[3], alpha?: number, fade?: [y0, y1] } (scalp colour relative to the skin,
 *   applied at strength alpha; with fade the hair thins out below y1 down to y0, model space), fade?: [y0, y1] (hair parts: same thinning),
 *   thin?: number (cards: 0..1, narrows the painted shape), uvFn? }
 * @param {object} xf model transform
 * @param {number} [colorScale] vertex colours are stored divided by this (the material colour multiplies it back)
 * @param {boolean} [hair] adds the attributes of the hair shader (hairFx, hairUv); shell parts are
 *   extruded into their layers
 * @returns {THREE.BufferGeometry}
 */
export function buildGeometry(items, xf, colorScale = 1, hair = false) {
  let nv = 0;
  let nt = 0;
  for (const it of items) {
    const layers = hair ? layersOf(it.part) : 1;
    nv += it.part.nv * layers;
    nt += (it.tris ?? it.part.index.length / 3) * layers;
  }
  const position = new Float32Array(nv * 3);
  const normal = new Int16Array(nv * 3);
  const uv = new Uint16Array(nv * 2);
  const skinIndex = new Uint8Array(nv * 4);
  const skinWeight = new Uint8Array(nv * 4);
  const hasColor = items.some((it) => it.color);
  const color = hasColor ? new Uint16Array(nv * 3).fill(65535) : null;
  const scalp = items.some((it) => it.scalp) ? new Uint16Array(nv * 4) : null;
  const hairFx = hair ? new Uint8Array(nv * 4) : null;
  const hairUv = hair ? new Uint16Array(nv * 2) : null;
  const index = nv > 65535 ? new Uint32Array(nt * 3) : new Uint16Array(nt * 3);
  let vo = 0;
  let io = 0;
  for (const it of items) {
    const p = it.part;
    const n = p.nv;
    const layers = hair ? layersOf(p) : 1;
    const total = n * layers;
    const pos = position.subarray(vo * 3, (vo + total) * 3);
    morphPositions(p, it.weights, pos.subarray(0, n * 3));
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (pos[i * 3] - xf.ox) * xf.scale;
      pos[i * 3 + 1] = (pos[i * 3 + 1] - xf.oy) * xf.scale;
      pos[i * 3 + 2] = (pos[i * 3 + 2] - xf.oz) * xf.scale;
    }
    if (hair && p.hair && p.ext) {
      // Shells: layer k stands at (k + 1) / layers of the extrusion vector; the lowest one last,
      // because it overwrites the base positions it is computed from.
      const es = p.extScale * xf.scale;
      for (let k = layers - 1; k >= 0; k--) {
        const t = ((k + 1) / layers) * es;
        for (let i = 0; i < n * 3; i++) pos[k * n * 3 + i] = pos[i] + p.ext[i] * t;
      }
    }
    // Smooth normals, shared across texture seams (weld = canonical vertex of each seam class).
    const acc = new Float32Array(total * 3);
    const idx = p.index;
    const weld = p.weld;
    for (let k = 0; k < layers; k++) {
      const lo = k * n;
      for (let t = 0; t < idx.length; t += 3) {
        const a = (lo + idx[t]) * 3, b = (lo + idx[t + 1]) * 3, c = (lo + idx[t + 2]) * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const j of [idx[t], idx[t + 1], idx[t + 2]]) {
          const w = (lo + weld[j]) * 3;
          acc[w] += nx; acc[w + 1] += ny; acc[w + 2] += nz;
        }
      }
    }
    for (let i = 0; i < total; i++) {
      const w = (i - (i % n) + weld[i % n]) * 3;
      const l = Math.hypot(acc[w], acc[w + 1], acc[w + 2]) || 1;
      const o = (vo + i) * 3;
      normal[o] = Math.round((acc[w] / l) * 32767);
      normal[o + 1] = Math.round((acc[w + 1] / l) * 32767);
      normal[o + 2] = Math.round((acc[w + 2] / l) * 32767);
    }
    for (let k = 0; k < layers; k++) {
      const lo = vo + k * n;
      if (it.uvFn) it.uvFn(p, uv, lo * 2);
      else uv.set(p.uv, lo * 2);
      skinIndex.set(p.si, lo * 4);
      skinWeight.set(p.sw, lo * 4);
      if (hairUv && p.huv) hairUv.set(p.huv, lo * 2);
      if (hairFx && p.hair) {
        // x: level of the layer (0 root .. 1 tip), y: thinning, z: mode, w: curl size.
        const h = p.ext ? Math.round(((k + 0.5) / layers) * (p.hair.hmax ?? 1) * 255) : 0;
        const mode = (p.hair.mode | 0) * 32;
        const curl = Math.round(Math.min(1, Math.max(0, p.hair.curl ?? 0)) * 255);
        const fade = it.fade;
        for (let i = 0; i < n; i++) {
          let thin = p.edge ? p.edge[i] : 0;
          if (fade) {
            const t = Math.min(1, Math.max(0, (pos[i * 3 + 1] - fade[0]) / (fade[1] - fade[0])));
            thin = Math.max(thin, Math.round((1 - t * t * (3 - 2 * t)) * 255));
          }
          const o = (lo + i) * 4;
          hairFx[o] = h; hairFx[o + 1] = thin; hairFx[o + 2] = mode; hairFx[o + 3] = curl;
        }
      } else if (hairFx && it.thin) {
        const thin = Math.round(Math.min(1, Math.max(0, it.thin)) * 255);
        for (let i = 0; i < n; i++) hairFx[(lo + i) * 4 + 1] = thin;
      }
    }
    if (color && it.color) {
      const c = it.color.map((x) => Math.round(Math.min(1, Math.max(0, x / colorScale)) * 65535));
      for (let i = 0; i < total; i++) color.set(c, (vo + i) * 3);
    }
    if (scalp && it.scalp) {
      const c = it.scalp.ratio.map((x) => Math.round(Math.min(1, Math.max(0, x / SCALP_RATIO_MAX)) * 65535));
      const fade = it.scalp.fade;
      const strength = it.scalp.alpha ?? 1;
      for (let i = 0; i < n; i++) {
        let a = strength;
        if (fade) {
          const t = Math.min(1, Math.max(0, (pos[i * 3 + 1] - fade[0]) / (fade[1] - fade[0])));
          a = strength * (0.2 + 0.8 * t * t * (3 - 2 * t));
        }
        scalp.set(c, (vo + i) * 4);
        scalp[(vo + i) * 4 + 3] = Math.round(a * 65535);
      }
    }
    // Outer layers first: they hide most of what lies under them.
    const count = (it.tris ?? idx.length / 3) * 3;
    for (let k = layers - 1; k >= 0; k--) {
      const lo = vo + k * n;
      for (let t = 0; t < count; t++) index[io + t] = idx[t] + lo;
      io += count;
    }
    vo += total;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true));
  if (color) g.setAttribute('color', new THREE.BufferAttribute(color, 3, true));
  if (scalp) g.setAttribute('scalp', new THREE.BufferAttribute(scalp, 4, true));
  if (hairFx) {
    g.setAttribute('hairFx', new THREE.BufferAttribute(hairFx, 4, true));
    g.setAttribute('hairUv', new THREE.BufferAttribute(hairUv, 2, true));
  }
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

/**
 * Bones in the rest pose. Every bone has an identity rest rotation: its local axes are the model
 * axes, so a rotation expressed in model space applies directly.
 * @param {Function} [addHelpers] (bones, rest) -> { list: THREE.Bone[], heads: THREE.Vector3[] }: extra bones
 *   appended to the skeleton after the game bones (see helpers.js)
 * @returns {{bones: Object<string, THREE.Bone>, list: THREE.Bone[], rest: object, skeleton: THREE.Skeleton, root: THREE.Bone, helpers: object|null}}
 */
export function buildSkeleton(names, parents, joints, xf, addHelpers) {
  const heads = [];
  const tails = [];
  for (let i = 0; i < names.length; i++) {
    const o = i * 6;
    heads.push(new THREE.Vector3((joints[o] - xf.ox) * xf.scale, (joints[o + 1] - xf.oy) * xf.scale, (joints[o + 2] - xf.oz) * xf.scale));
    tails.push(new THREE.Vector3((joints[o + 3] - xf.ox) * xf.scale, (joints[o + 4] - xf.oy) * xf.scale, (joints[o + 5] - xf.oz) * xf.scale));
  }
  heads[0].set(0, 0, 0);
  tails[0].set(0, 0.1, 0);
  const list = [];
  const bones = {};
  const rest = {};
  const inverses = [];
  for (let i = 0; i < names.length; i++) {
    const bone = new THREE.Bone();
    bone.name = names[i];
    const p = parents[i];
    if (p >= 0) {
      bone.position.copy(heads[i]).sub(heads[p]);
      list[p].add(bone);
    } else {
      bone.position.copy(heads[i]);
    }
    list.push(bone);
    bones[names[i]] = bone;
    rest[names[i]] = { head: heads[i], tail: tails[i], parent: p >= 0 ? names[p] : null };
    inverses.push(new THREE.Matrix4().makeTranslation(-heads[i].x, -heads[i].y, -heads[i].z));
  }
  const helpers = addHelpers ? addHelpers(bones, rest) : null;
  const all = list.slice();
  if (helpers) {
    helpers.list.forEach((bone, i) => {
      const h = helpers.heads[i];
      all.push(bone);
      inverses.push(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z));
    });
  }
  const skeleton = new THREE.Skeleton(all, inverses);
  return { bones, list, rest, skeleton, root: list[0], helpers };
}
