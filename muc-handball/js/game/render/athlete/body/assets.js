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

/** A download gives up when no byte has arrived for this long (milliseconds). */
export const STALL_MS = 30000;

/** Name of the manifest the game reads for a category (one category per file, see tools/athlete-bake/manifest.py). */
export function manifestName(category) {
  return `manifest-${String(category).toLowerCase()}.json`;
}

/**
 * Which levels of a tier the match waits for, and which arrive afterwards.
 * @param {number[]} detailLevels level of setDetail(0), (1), (2)
 * @returns {{first: number[], later: number[]}} `first`: the levels of detail 1 and 2 (what a match
 *   shows); `later`: the close-up level, when it is not one of those
 */
export function planLevels(detailLevels) {
  const first = [...new Set(detailLevels.slice(1))];
  const later = first.includes(detailLevels[0]) ? [] : [detailLevels[0]];
  return { first, later };
}

function assetError(url, why, cause) {
  const e = new Error(`athlete asset ${url}: ${why}`);
  if (cause) e.cause = cause;
  return e;
}

/**
 * Downloads one file, with an end to the wait: the request is aborted when no byte has arrived
 * for `stallMs` (a slow download that keeps coming is left alone), or when `signal` aborts.
 * Every failure is an Error whose message names the file.
 * @param {URL|string} url
 * @param {object} [o]
 * @param {number} [o.stallMs]
 * @param {AbortSignal} [o.signal] the caller gives up (the Error then has name 'AbortError')
 * @param {function(number): void} [o.onBytes] called with the size of each piece as it arrives
 * @param {string} [o.priority] fetch priority hint ('low' for what nobody waits for)
 * @returns {Promise<ArrayBuffer>}
 */
export async function fetchBytes(url, { stallMs = STALL_MS, signal, onBytes, priority } = {}) {
  const ctl = new AbortController();
  let stalled = false;
  let timer = 0;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { stalled = true; ctl.abort(); }, stallMs);
  };
  const giveUp = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', giveUp, { once: true });
  }
  try {
    arm();
    const init = { signal: ctl.signal };
    if (priority) init.priority = priority;
    const r = await fetch(url, init);
    if (!r.ok) throw assetError(url, `HTTP ${r.status}`);
    if (!r.body || !r.body.getReader) {
      const whole = await r.arrayBuffer();
      if (onBytes) onBytes(whole.byteLength);
      return whole;
    }
    const reader = r.body.getReader();
    const pieces = [];
    let size = 0;
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      size += value.byteLength;
      if (onBytes) onBytes(value.byteLength);
    }
    const out = new Uint8Array(size);
    let o = 0;
    for (const p of pieces) { out.set(p, o); o += p.byteLength; }
    return out.buffer;
  } catch (e) {
    if (stalled) throw assetError(url, `nothing received for ${Math.round(stallMs / 1000)} s, given up`, e);
    if (ctl.signal.aborted) {
      const a = assetError(url, 'download cancelled', e);
      a.name = 'AbortError';
      throw a;
    }
    if (e && typeof e.message === 'string' && e.message.startsWith('athlete asset ')) throw e;
    throw assetError(url, (e && e.message) || String(e), e);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', giveUp);
  }
}

/**
 * Loads the manifest of a category and the level files its match needs. The close-up level of
 * the tier (detail 0) is not waited for: `loadLater()` fetches it when the caller is ready.
 * @param {URL|string} base URL of assets/athletes/
 * @param {'F'|'M'} category
 * @param {string} quality
 * @param {object} [o]
 * @param {number} [o.stallMs] see fetchBytes
 * @param {AbortSignal} [o.signal]
 * @param {function(number): void} [o.onBytes] bytes as they arrive (manifest, rig, levels of the match)
 * @param {function(object): void} [o.onManifest] called with { manifest, cat, firstBytes } as soon as the manifest
 *   is read, before the level files are in (the caller can start its own downloads at once)
 * @returns {Promise<{manifest: object, cat: object, levels: Map<number, {parts: Object<string, object>}>, rigBuf: ArrayBuffer,
 *   detailLevels: number[], firstLevels: number[], laterLevels: number[], firstBytes: number, loadLater: function(object=): Promise<void>}>}
 *   `levels` holds the levels of `firstLevels`; loadLater({ stallMs, signal, onBytes, priority })
 *   adds those of `laterLevels`. `firstBytes`: size of the rig and of the first levels (0 when the
 *   manifest does not list sizes).
 */
export async function loadAthleteData(base, category, quality, { stallMs, signal, onBytes, onManifest } = {}) {
  const net = { stallMs, signal, onBytes };
  const text = new TextDecoder().decode(await fetchBytes(new URL(manifestName(category), base), net));
  let manifest;
  try { manifest = JSON.parse(text); } catch (e) { throw assetError(new URL(manifestName(category), base), 'not a readable manifest', e); }
  const cat = manifest.categories && manifest.categories[category];
  if (!cat) throw new Error(`athlete assets: unknown category ${category}`);
  const detailLevels = manifest.tiers[quality] || manifest.tiers.medium;
  const { first, later } = planLevels(detailLevels);
  const sizes = manifest.bytes || {};
  const firstBytes = [cat.rig.file, ...first.map((lv) => cat.levels[lv].file)].reduce((a, f) => a + (sizes[f] || 0), 0);
  if (onManifest) onManifest({ manifest, cat, firstBytes });
  const levels = new Map();
  const decode = (lv, buf) => {
    const parts = {};
    for (const [name, entry] of Object.entries(cat.levels[lv].parts)) parts[name] = decodePart(buf, entry);
    levels.set(lv, { parts });
  };
  const [rigBuf, ...bufs] = await Promise.all([
    fetchBytes(new URL(cat.rig.file, base), net),
    ...first.map((lv) => fetchBytes(new URL(cat.levels[lv].file, base), net)),
  ]);
  first.forEach((lv, i) => decode(lv, bufs[i]));
  let laterJob = null;
  const loadLater = (o = {}) => {
    if (!laterJob) {
      laterJob = Promise.all(later.map((lv) => fetchBytes(new URL(cat.levels[lv].file, base), o).then((buf) => decode(lv, buf)))).then(() => {});
    }
    return laterJob;
  };
  return { manifest, cat, levels, rigBuf, detailLevels, firstLevels: first, laterLevels: later, firstBytes, loadLater };
}
