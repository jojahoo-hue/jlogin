// Development and test helper (Node only): builds stand-in bodies with the real rest pose of a
// roster entry, decoded from the baked athlete files with the BODY module's pure decoders, and
// loads the motion library from disk. No three.js, no renderer.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePart, morphPositions, morphJoints } from '../../body/assets.js';
import { describeLook } from '../../body/look.js';
import { parseMotionLibrary } from '../../motion/library.js';

const ASSETS = new URL('../../../../../../assets/', import.meta.url);
const read = (rel) => {
  const b = fs.readFileSync(fileURLToPath(new URL(rel, ASSETS)));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

/** The motion library, parsed from assets/motion. */
export function loadLibrarySync() {
  const json = JSON.parse(fs.readFileSync(fileURLToPath(new URL('motion/motion.json', ASSETS)), 'utf8'));
  return parseMotionLibrary(json, read('motion/motion.bin'));
}

function fakeBone(name) {
  const q = { x: 0, y: 0, z: 0, w: 1, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } };
  const p = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  return { name, quaternion: q, position: p };
}

const cache = new Map();

/**
 * @param {'F'|'M'} category
 * @returns {(entry: object) => object} function building a stand-in body for a roster entry:
 *   { object3d, bones, rest, metrics, names, parents }
 */
export function createNodeBodyFactory(category = 'F') {
  let data = cache.get(category);
  if (!data) {
    const manifest = JSON.parse(fs.readFileSync(fileURLToPath(new URL('athletes/manifest.json', ASSETS)), 'utf8'));
    const cat = manifest.categories[category];
    const lvName = Object.keys(cat.levels).pop(); // the lightest level is enough for the measurements
    const lv = cat.levels[lvName];
    data = { manifest, cat, lv, rigBuf: read(`athletes/${cat.rig.file}`), lvBuf: read(`athletes/${lv.file}`), parts: {} };
    cache.set(category, data);
  }
  const { manifest, cat, lv, rigBuf, lvBuf } = data;
  const names = manifest.bones;
  const parents = manifest.parents;
  return function create(entry) {
    const look = describeLook(entry, category, cat, manifest);
    const joints = morphJoints(rigBuf, cat.rig, names.length, look.weights);
    const kitName = entry.role === 'GK' ? 'kit_gk' : 'kit_field';
    for (const n of ['skin', kitName]) if (!data.parts[n]) data.parts[n] = decodePart(lvBuf, lv.parts[n]);
    const sp = morphPositions(data.parts.skin, look.weights, new Float32Array(data.parts.skin.nv * 3));
    const kp = morphPositions(data.parts[kitName], look.weights, new Float32Array(data.parts[kitName].nv * 3));
    let top = -Infinity;
    let floor = Infinity;
    for (let i = 1; i < sp.length; i += 3) if (sp[i] > top) top = sp[i];
    for (let i = 1; i < kp.length; i += 3) if (kp[i] < floor) floor = kp[i];
    const a = names.indexOf('foot_l');
    const b = names.indexOf('foot_r');
    const height = entry.height || (category === 'M' ? 1.86 : 1.73);
    const xf = { scale: height / (top - floor), ox: (joints[a * 6] + joints[b * 6]) / 2, oy: floor, oz: (joints[a * 6 + 2] + joints[b * 6 + 2]) / 2 };
    const rest = {};
    const bones = {};
    for (let i = 0; i < names.length; i++) {
      const o = i * 6;
      const head = { x: (joints[o] - xf.ox) * xf.scale, y: (joints[o + 1] - xf.oy) * xf.scale, z: (joints[o + 2] - xf.oz) * xf.scale };
      const tail = { x: (joints[o + 3] - xf.ox) * xf.scale, y: (joints[o + 4] - xf.oy) * xf.scale, z: (joints[o + 5] - xf.oz) * xf.scale };
      if (i === 0) { head.x = 0; head.y = 0; head.z = 0; tail.x = 0; tail.y = 0.1; tail.z = 0; }
      rest[names[i]] = { head, tail, parent: parents[i] >= 0 ? names[parents[i]] : null };
      bones[names[i]] = fakeBone(names[i]);
    }
    const object3d = { position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }, rotation: { y: 0 } };
    return { object3d, bones, rest, names, parents, metrics: { height, eyeHeight: rest.head.head.y + (rest.head.tail.y - rest.head.head.y) * 0.3 } };
  };
}
