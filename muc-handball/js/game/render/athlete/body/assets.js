// Loading and decoding of the baked athlete assets (assets/athletes/, written by tools/athlete-bake).
// Pure data: no three.js here, so the decoding can be unit-tested in Node.

/**
 * Typed-array view on one array of a level file.
 * @param {ArrayBuffer} buf
 * @param {number[]} ref [byteOffset, elementCount]
 * @param {Function} Type typed array constructor
 */
export function view(buf, ref, Type) {
  return new Type(buf, ref[0], ref[1]);
}

/**
 * Decodes one part of a level into plain typed arrays.
 * @param {ArrayBuffer} buf the level file
 * @param {object} p the part entry of the manifest
 * @returns {{nv: number, pos: Float32Array, uv: Uint16Array, si: Uint8Array, sw: Uint8Array, weld: Uint16Array,
 *            index: Uint16Array, groups: number[], zone: Uint8Array|null, hair: object|null, edge: Uint8Array|null,
 *            huv: Uint16Array|null, ext: Int16Array|null, extScale: number, morphs: object[]}}
 */
export function decodePart(buf, p) {
  const q = view(buf, p.pos, Uint16Array);
  const pos = new Float32Array(p.nv * 3);
  for (let i = 0; i < p.nv; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = p.posMin[k] + q[i * 3 + k] * p.posScale[k];
  }
  // Morph rows: dense [axis, bits, scale, offset] or sparse [axis, bits, scale, index offset, count, value offset].
  const morphs = p.morphs.map((m) => {
    const Type = m[1] === 8 ? Int8Array : Int16Array;
    return m.length === 4
      ? { axis: m[0], scale: m[2], dense: new Type(buf, m[3], p.nv * 3), idx: null, val: null }
      : { axis: m[0], scale: m[2], dense: null, idx: new Uint16Array(buf, m[3], m[4]), val: new Type(buf, m[5], m[4] * 3) };
  });
  return {
    nv: p.nv,
    pos,
    uv: view(buf, p.uv, Uint16Array),
    si: view(buf, p.si, Uint8Array),
    sw: view(buf, p.sw, Uint8Array),
    weld: view(buf, p.weld, Uint16Array),
    index: view(buf, p.index, Uint16Array),
    groups: p.groups,
    zone: p.zone ? view(buf, p.zone, Uint8Array) : null,
    // Hair parts: how the shader reads them (mode, curl size; shells: layers, hmax), thinning per
    // vertex, pattern coordinates, and for shells the extrusion vector of each vertex.
    hair: p.hair || null,
    edge: p.edge ? view(buf, p.edge, Uint8Array) : null,
    huv: p.huv ? view(buf, p.huv, Uint16Array) : null,
    ext: p.ext ? view(buf, p.ext, Int16Array) : null,
    extScale: p.extScale || 0,
    morphs,
  };
}

/**
 * Adds the weighted morph axes to the reference positions of a part.
 * @param {object} part decoded part
 * @param {Float32Array} weights one weight per axis
 * @param {Float32Array} out length nv * 3
 */
export function morphPositions(part, weights, out) {
  out.set(part.pos);
  for (const m of part.morphs) {
    const w = weights[m.axis];
    if (!w) continue;
    const k = w * m.scale;
    if (m.dense) {
      const d = m.dense;
      for (let i = 0; i < d.length; i++) out[i] += d[i] * k;
    } else {
      const idx = m.idx;
      const val = m.val;
      for (let i = 0; i < idx.length; i++) {
        const o = idx[i] * 3;
        out[o] += val[i * 3] * k;
        out[o + 1] += val[i * 3 + 1] * k;
        out[o + 2] += val[i * 3 + 2] * k;
      }
    }
  }
  return out;
}

/**
 * Rest joints (head and tail of each bone) for a set of axis weights.
 * @returns {Float32Array} 53 * 6 values: head xyz, tail xyz
 */
export function morphJoints(rigBuf, rig, nBones, weights) {
  const n = nBones * 6;
  const out = new Float32Array(n);
  out.set(new Float32Array(rigBuf, rig.ref[0], n));
  for (const [axis, off] of rig.deltas) {
    const w = weights[axis];
    if (!w) continue;
    const d = new Float32Array(rigBuf, off, n);
    for (let i = 0; i < n; i++) out[i] += d[i] * w;
  }
  return out;
}

async function fetchBuffer(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`athlete asset ${url}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

/**
 * Loads the manifest and the level files a quality tier needs.
 * @param {URL|string} base URL of assets/athletes/
 * @param {'F'|'M'} category
 * @param {string} quality
 * @returns {Promise<{manifest: object, cat: object, levels: Map<number, {parts: Object<string, object>}>, rigBuf: ArrayBuffer, detailLevels: number[]}>}
 */
export async function loadAthleteData(base, category, quality) {
  const res = await fetch(new URL('manifest.json', base));
  if (!res.ok) throw new Error(`athlete manifest: HTTP ${res.status}`);
  const manifest = await res.json();
  const cat = manifest.categories[category];
  if (!cat) throw new Error(`athlete assets: unknown category ${category}`);
  const detailLevels = manifest.tiers[quality] || manifest.tiers.medium;
  const wanted = [...new Set(detailLevels)];
  const [rigBuf, ...bufs] = await Promise.all([
    fetchBuffer(new URL(cat.rig.file, base)),
    ...wanted.map((lv) => fetchBuffer(new URL(cat.levels[lv].file, base))),
  ]);
  const levels = new Map();
  wanted.forEach((lv, i) => {
    const parts = {};
    for (const [name, entry] of Object.entries(cat.levels[lv].parts)) parts[name] = decodePart(bufs[i], entry);
    levels.set(lv, { parts });
  });
  return { manifest, cat, levels, rigBuf, detailLevels };
}
