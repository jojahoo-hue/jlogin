// Motion library loader: real human motion cut from the CMU motion capture database and baked by
// tools/mocap-bake into assets/motion/motion.json + motion.bin.
//
// Pure JavaScript (no DOM, no three.js): usable in Node tests with parseMotionLibrary().
//
// Conventions (see also `library.space` and `library.tpose`):
// - Character space: Y up, the character faces / travels towards +Z, its LEFT side is towards +X.
// - A pose holds, for every joint, the rotation (quaternion xyzw) that takes the joint from the
//   library's T-pose to its current orientation, expressed in character space (NOT relative to the
//   parent joint): bone direction now = rotate(q, joint.dir). To drive any humanoid body, compute
//   for each of its bones the model-space orientation it has when the body stands in the same
//   T-pose (legs vertical, feet flat pointing forward, arms horizontal, palms down), then
//   orientation now = q * orientationInTPose.
// - pose.hips is the position of the hips joint = the midpoint of the two hip joints, in HIP
//   HEIGHTS: 1 is the height of the hip joints above the floor in the T-pose (library.hipHeight
//   metres for the 1.80 m reference body). Multiply by the hip height of the target body.
// - Cycles are in place and loop seamlessly; their phase runs linearly in time with the LEFT foot
//   striking the floor at phase 0 and the RIGHT foot at phase 0.5 (the contract's gaitPhase).
//   clip.speed, clip.velocity ([x, z]) and clip.strideLength are in metres (per second) for the
//   reference body: scale them by bodyHipHeight / library.hipHeight.
// - clip.contacts = { L: [[start, end], ...], R: [...] }: intervals during which the ball of the
//   foot rests on the floor without moving (both ends included), in phase units (0..1, an interval
//   may run past 1 when it wraps) for cycles and in seconds for one-shots. In a cycle the planted
//   foot moves backwards at -clip.velocity, since the cycle is in place.
//   clip.events: named key instants of one-shots, in seconds: cock, plant, release (throws),
//   contact (catches), takeoff, apex, land (jumps), bottom, up.
// - One-shots keep the horizontal displacement of the hips (pose.hips x and z start at 0 and move
//   with the action: run-ups, jumps, slides); clip.travel = [x, z] is the net displacement in
//   metres for the reference body. Standing loops ('ready') are cycles with speed 0, and a 'pose'
//   is a single frame.
// - The trunk is hips > spine > chest > upperChest > neck > head. The clavicles carry no captured
//   motion (they follow the upper chest); the forearm twist is in the hand joint; toes are
//   computed by the bake (flat on the floor when the heel rises).
// - The library is right-handed (throws with the right arm). `mirror: true` gives the left-right
//   mirrored motion. A mirrored cycle is also shifted by half a period, so that the left foot
//   still strikes at phase 0; use clipContacts(clip, true) for the matching contact intervals.

const SQRT1_2 = Math.SQRT1_2;

/** Milliseconds without a single byte after which a download of the library is given up. */
export const MOTION_STALL_MS = 20000;

/**
 * Downloads one file of the library, with an end to the wait: the request is aborted when no byte has
 * arrived for `stallMs` (a slow download that keeps coming is left alone), or when `signal` aborts.
 * Every failure is an Error whose message names the file.
 */
async function fetchFile(url, stallMs, signal) {
  const name = String(url).replace(/[?#].*$/, '').split('/').pop();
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
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (!r.body || !r.body.getReader) return new Uint8Array(await r.arrayBuffer());
    const reader = r.body.getReader();
    const pieces = [];
    let size = 0;
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      size += value.byteLength;
    }
    const out = new Uint8Array(size);
    let o = 0;
    for (const piece of pieces) { out.set(piece, o); o += piece.byteLength; }
    return out;
  } catch (e) {
    const why = stalled ? `no data for ${Math.round(stallMs / 100) / 10} s` : e && e.name === 'AbortError' ? 'the download was cancelled' : (e && e.message) || String(e);
    const err = new Error(`Motion library: ${name} could not be loaded (${why}) from ${url}`);
    err.name = !stalled && e && e.name === 'AbortError' ? 'AbortError' : 'MotionLibraryError';
    err.file = name;
    err.stalled = stalled;
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', giveUp);
  }
}

/**
 * Fetches and parses the library. A download that stalls does not hold the caller for ever: it is
 * aborted after `stallMs` without a byte, and the promise rejects with an Error that names the file
 * (motion.json or motion.bin), so that the game can go on with what it has.
 * @param {string|URL} [baseUrl] URL of the assets/motion/ folder (default: resolved from this module;
 *   a relative string is resolved against the document, like fetch)
 * @param {object} [o]
 * @param {number} [o.stallMs] milliseconds without a byte before a file is given up (MOTION_STALL_MS)
 * @param {AbortSignal} [o.signal] the caller gives up (the Error then has name 'AbortError')
 * @returns {Promise<object>} library, see parseMotionLibrary
 */
export async function loadMotionLibrary(baseUrl, { stallMs = MOTION_STALL_MS, signal } = {}) {
  // A relative baseUrl is resolved like fetch() would (against the document), not against this module.
  const doc = typeof document !== 'undefined' && document.baseURI ? document.baseURI : import.meta.url;
  const base = baseUrl ? new URL(String(baseUrl).replace(/\/?$/, '/'), doc) : new URL('../../../../../assets/motion/', import.meta.url);
  // (when one of the two fails the other is not left running)
  const both = new AbortController();
  const giveUp = () => both.abort();
  if (signal) {
    if (signal.aborted) both.abort();
    else signal.addEventListener('abort', giveUp, { once: true });
  }
  try {
    const files = [fetchFile(new URL('motion.json', base), stallMs, both.signal), fetchFile(new URL('motion.bin', base), stallMs, both.signal)];
    let jsonBytes, bin;
    try {
      [jsonBytes, bin] = await Promise.all(files);
    } catch (e) {
      both.abort();
      for (const f of files) f.catch(() => {});
      throw e;
    }
    let json;
    try {
      json = JSON.parse(new TextDecoder().decode(jsonBytes));
    } catch (e) {
      throw new Error(`Motion library: motion.json is not valid JSON (${e.message}) from ${new URL('motion.json', base)}`);
    }
    return parseMotionLibrary(json, bin);
  } finally {
    if (signal) signal.removeEventListener('abort', giveUp);
  }
}

/**
 * Builds the library from its two files already in memory.
 * @param {object} json parsed motion.json
 * @param {ArrayBuffer|Uint8Array} arrayBuffer content of motion.bin
 * @returns {{version: number, hipHeight: number, space: string, tpose: string,
 *   joints: {name: string, parent: number, mirror: number, offset: number[], dir: number[], length: number}[],
 *   jointIndex: Object<string, number>, hinges: Object<string, number[]>,
 *   clips: Object<string, object>, clipNames: string[]}}
 *   Each clip: { name, kind: 'cycle'|'oneshot'|'pose', duration, frames, fps, speed, velocity, strideLength,
 *   contacts, events, source, note, travel }.
 */
export function parseMotionLibrary(json, arrayBuffer) {
  if (!json || json.version !== 1 || !Array.isArray(json.joints) || !Array.isArray(json.clips)) {
    throw new Error('Unsupported motion library');
  }
  const u8 = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const nj = json.joints.length;
  const joints = json.joints.map((j) => ({ name: j.name, parent: j.parent, mirror: j.mirror, offset: j.offset.slice(), dir: j.dir.slice(), length: j.length }));
  const jointIndex = {};
  joints.forEach((j, i) => { jointIndex[j.name] = i; });
  const mirrorMap = Int32Array.from(joints, (j) => j.mirror);
  const clips = {};
  const clipNames = [];
  for (const c of json.clips) {
    const n = c.frames;
    const size = n * (12 + nj * 6);
    if (c.offset < 0 || c.offset + size > u8.byteLength) throw new Error(`Motion clip ${c.name} is outside motion.bin`);
    const hips = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) hips[i] = view.getFloat32(c.offset + i * 4, true);
    const rot = new Float32Array(n * nj * 4);
    let o = c.offset + n * 12;
    for (let i = 0; i < n * nj; i++, o += 6) {
      const w0 = view.getUint16(o, true);
      const w1 = view.getUint16(o + 2, true);
      const w2 = view.getUint16(o + 4, true);
      const big = (w0 >> 15) | ((w1 >> 15) << 1);
      const a = ((w0 & 32767) / 32767 - 0.5) * 2 * SQRT1_2;
      const b = ((w1 & 32767) / 32767 - 0.5) * 2 * SQRT1_2;
      const d = ((w2 & 32767) / 32767 - 0.5) * 2 * SQRT1_2;
      const m = Math.sqrt(Math.max(0, 1 - a * a - b * b - d * d));
      const k = i * 4;
      if (big === 0) { rot[k] = m; rot[k + 1] = a; rot[k + 2] = b; rot[k + 3] = d; }
      else if (big === 1) { rot[k] = a; rot[k + 1] = m; rot[k + 2] = b; rot[k + 3] = d; }
      else if (big === 2) { rot[k] = a; rot[k + 1] = b; rot[k + 2] = m; rot[k + 3] = d; }
      else { rot[k] = a; rot[k + 1] = b; rot[k + 2] = d; rot[k + 3] = m; }
    }
    // Keep successive frames in the same hemisphere so that plain interpolation is safe.
    for (let f = 1; f < n; f++) {
      for (let j = 0; j < nj; j++) {
        const k = (f * nj + j) * 4;
        const p = k - nj * 4;
        if (rot[k] * rot[p] + rot[k + 1] * rot[p + 1] + rot[k + 2] * rot[p + 2] + rot[k + 3] * rot[p + 3] < 0) {
          rot[k] = -rot[k]; rot[k + 1] = -rot[k + 1]; rot[k + 2] = -rot[k + 2]; rot[k + 3] = -rot[k + 3];
        }
      }
    }
    clips[c.name] = {
      name: c.name, kind: c.kind, duration: c.duration, frames: n, fps: c.fps,
      speed: c.speed, velocity: c.velocity.slice(), strideLength: c.strideLength,
      contacts: { L: c.contacts.L.map((i) => i.slice()), R: c.contacts.R.map((i) => i.slice()) },
      events: { ...c.events }, source: { ...c.source }, note: c.note || '', travel: c.travel ? c.travel.slice() : [0, 0],
      jointCount: nj, hipsData: hips, rotData: rot, mirrorMap,
    };
    clipNames.push(c.name);
  }
  return {
    version: json.version, hipHeight: json.hipHeight, space: json.space, tpose: json.tpose,
    joints, jointIndex, hinges: json.hinges || {}, clips, clipNames,
  };
}

/**
 * Allocates a pose for samplePose.
 * @param {object} library
 * @returns {{rot: Float32Array, hips: number[]}} rot: 4 floats (xyzw) per joint; hips in hip heights
 */
export function createPose(library) {
  const rot = new Float32Array(library.joints.length * 4);
  for (let j = 0; j < library.joints.length; j++) rot[j * 4 + 3] = 1;
  return { rot, hips: [0, 1, 0] };
}

/**
 * Samples a clip.
 * @param {object} clip library.clips[name]
 * @param {number} time seconds from the start of the clip (a cycle wraps: phase = time / clip.duration)
 * @param {{rot: Float32Array, hips: number[]}} out pose to fill (see createPose)
 * @param {{loop?: boolean, mirror?: boolean}} [opts] loop defaults to true for cycles; mirror swaps left and right
 * @returns the pose `out`
 */
export function samplePose(clip, time, out, opts) {
  const loop = opts && opts.loop !== undefined ? !!opts.loop : clip.kind === 'cycle';
  const mirror = !!(opts && opts.mirror);
  const n = clip.frames;
  const nj = clip.jointCount;
  let f;
  if (clip.kind === 'cycle') {
    // n frames cover one period: frame n is frame 0 again.
    let ph = time / clip.duration + (mirror ? 0.5 : 0);
    if (loop) ph -= Math.floor(ph); else ph = ph < 0 ? 0 : ph > 1 ? 1 : ph;
    f = ph * n;
  } else {
    // The n frames span exactly clip.duration (clip.fps is informative).
    const last = clip.duration;
    let t = time;
    if (loop && last > 0) t -= Math.floor(t / last) * last;
    f = last > 0 ? ((t < 0 ? 0 : t > last ? last : t) / last) * (n - 1) : 0;
  }
  let i0 = Math.floor(f);
  let a = f - i0;
  let i1 = i0 + 1;
  if (clip.kind === 'cycle') { i0 %= n; i1 %= n; } else if (i1 > n - 1) { i1 = n - 1; if (i0 > n - 1) { i0 = n - 1; a = 0; } }
  const b = 1 - a;
  const R = clip.rotData;
  const H = clip.hipsData;
  const rot = out.rot;
  const map = clip.mirrorMap;
  for (let j = 0; j < nj; j++) {
    const s = (mirror ? map[j] : j) * 4;
    const p = i0 * nj * 4 + s;
    const q = i1 * nj * 4 + s;
    let x1 = R[q], y1 = R[q + 1], z1 = R[q + 2], w1 = R[q + 3];
    if (R[p] * x1 + R[p + 1] * y1 + R[p + 2] * z1 + R[p + 3] * w1 < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
    let x = R[p] * b + x1 * a;
    let y = R[p + 1] * b + y1 * a;
    let z = R[p + 2] * b + z1 * a;
    let w = R[p + 3] * b + w1 * a;
    const inv = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
    x *= inv; y *= inv; z *= inv; w *= inv;
    const k = j * 4;
    if (mirror) { rot[k] = x; rot[k + 1] = -y; rot[k + 2] = -z; rot[k + 3] = w; } else { rot[k] = x; rot[k + 1] = y; rot[k + 2] = z; rot[k + 3] = w; }
  }
  const hx = H[i0 * 3] * b + H[i1 * 3] * a;
  out.hips[0] = mirror ? -hx : hx;
  out.hips[1] = H[i0 * 3 + 1] * b + H[i1 * 3 + 1] * a;
  out.hips[2] = H[i0 * 3 + 2] * b + H[i1 * 3 + 2] * a;
  return out;
}

/**
 * Samples a cycle at a gait phase (0 = left foot strike, 0.5 = right foot strike).
 * @param {object} clip a clip of kind 'cycle'
 * @param {number} phase any real number, wrapped
 */
export function samplePhase(clip, phase, out, opts) {
  return samplePose(clip, (phase - Math.floor(phase)) * clip.duration, out, opts);
}

/**
 * Foot contact intervals of a clip, optionally for its mirrored version.
 * @returns {{L: number[][], R: number[][]}} phase units for cycles (start in [0, 1), end may exceed 1), seconds otherwise
 */
export function clipContacts(clip, mirror = false) {
  if (!mirror) return clip.contacts;
  const shift = (list) => (clip.kind !== 'cycle' ? list.map((i) => i.slice()) : list.map(([a, b]) => {
    const s = a + 0.5 - Math.floor(a + 0.5);
    return [Math.round(s * 1e4) / 1e4, Math.round((s + b - a) * 1e4) / 1e4];
  }).sort((p, q) => p[0] - q[0]));
  return { L: shift(clip.contacts.R), R: shift(clip.contacts.L) };
}

/**
 * Forward kinematics on the library's own skeleton: joint positions of a pose.
 * @param {object} library
 * @param {{rot: Float32Array, hips: number[]}} pose
 * @param {Float32Array} out 3 floats per joint
 * @param {number} [scale] metres per hip height (default: library.hipHeight, the 1.80 m reference body)
 * @param {Float32Array} [tips] optional, 3 floats per joint: the far end of each joint's bone
 * @returns out
 */
export function poseJointPositions(library, pose, out, scale = library.hipHeight, tips = null) {
  const joints = library.joints;
  const r = pose.rot;
  for (let j = 0; j < joints.length; j++) {
    const jt = joints[j];
    const k = j * 3;
    if (jt.parent < 0) {
      out[k] = pose.hips[0] * scale; out[k + 1] = pose.hips[1] * scale; out[k + 2] = pose.hips[2] * scale;
    } else {
      const p = jt.parent;
      rotate(r, p * 4, jt.offset[0], jt.offset[1], jt.offset[2], out, k);
      out[k] = out[p * 3] + out[k] * scale; out[k + 1] = out[p * 3 + 1] + out[k + 1] * scale; out[k + 2] = out[p * 3 + 2] + out[k + 2] * scale;
    }
    if (tips) {
      rotate(r, j * 4, jt.dir[0] * jt.length, jt.dir[1] * jt.length, jt.dir[2] * jt.length, tips, k);
      tips[k] = out[k] + tips[k] * scale; tips[k + 1] = out[k + 1] + tips[k + 1] * scale; tips[k + 2] = out[k + 2] + tips[k + 2] * scale;
    }
  }
  return out;
}

// out[o..o+2] = rotate(quaternion q[qi..qi+3], (x, y, z))
function rotate(q, qi, x, y, z, out, o) {
  const qx = q[qi], qy = q[qi + 1], qz = q[qi + 2], qw = q[qi + 3];
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + (qy * tz - qz * ty);
  out[o + 1] = y + qw * ty + (qz * tx - qx * tz);
  out[o + 2] = z + qw * tz + (qx * ty - qy * tx);
}
