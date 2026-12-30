// Retargeting of the motion library onto a rig: sampling a clip gives model-space orientations of
// the 22 main bones and the position of the hip midpoint in metres for THIS body.
import { createPose, samplePose } from '../motion/library.js';
import { NB, LIB_JOINTS } from './rig.js';
import { qmul, qnlerp } from './math.js';

const OPTS = [
  { loop: false, mirror: false }, { loop: true, mirror: false },
  { loop: false, mirror: true }, { loop: true, mirror: true },
];

/** Checks once that the library has the joints this module expects, in the expected order. */
export function checkLibrary(library) {
  if (!library || !library.joints || library.joints.length !== NB) throw new Error('motion library: unexpected joint count');
  for (let j = 0; j < NB; j++) {
    if (library.joints[j].name !== LIB_JOINTS[j]) throw new Error(`motion library: joint ${j} is ${library.joints[j].name}, expected ${LIB_JOINTS[j]}`);
  }
  return library;
}

/** Bones whose T-pose orientation is not the rest orientation (the others are copied as they are). */
// Share of the rib cage's lean taken by the pelvis (the captured pelvis stays too upright for this body).
const PELVIS_FOLLOW = 0.35;
const RETARGETED = [7, 8, 9, 11, 12, 13, 14, 15, 18, 19];

/**
 * @param {object} library parsed motion library
 * @param {object} rig from createRig
 * @returns {{sample: Function, clip: Function}}
 */
export function createSampler(library, rig) {
  const pose = createPose(library);
  const rt = rig.rt;
  const hipHeight = rig.hipHeight;
  return {
    library,
    /** @returns the clip or throws (a missing clip is a programming error, not a runtime state). */
    clip(name) {
      const c = library.clips[name];
      if (!c) throw new Error(`motion library: clip ${name} missing`);
      return c;
    },
    /**
     * Samples a clip at `time` seconds onto this body.
     * @param {object} clip
     * @param {number} time seconds (cycles wrap)
     * @param {Float64Array} Q out, NB * 4 model-space orientations
     * @param {Float64Array} hip out, hip midpoint in metres (x, y, z), root motion included
     * @param {boolean} [mirror]
     * @param {boolean} [loop] defaults to true for cycles
     */
    sample(clip, time, Q, hip, mirror = false, loop = clip.kind === 'cycle') {
      samplePose(clip, time, pose, OPTS[(mirror ? 2 : 0) + (loop ? 1 : 0)]);
      const r = pose.rot;
      for (let i = 0; i < NB * 4; i++) Q[i] = r[i];
      for (let k = 0; k < RETARGETED.length; k++) {
        const j = RETARGETED[k] * 4;
        qmul(r, j, rt, j, Q, j);
      }
      // The two lumbar bones of the body are short: they share the bend between the pelvis and the
      // rib cage evenly (the captured lower-back joints fold sharply at the waist on this body).
      qnlerp(Q, 0, Q, 12, PELVIS_FOLLOW, Q, 0);
      qnlerp(Q, 0, Q, 12, 0.3, Q, 4);
      qnlerp(Q, 0, Q, 12, 0.68, Q, 8);
      hip[0] = pose.hips[0] * hipHeight; hip[1] = pose.hips[1] * hipHeight; hip[2] = pose.hips[2] * hipHeight;
    },
  };
}

/** acc += w * q for every bone (keeping the hemisphere of `ref`), hipAcc += w * hip. */
export function accumulate(accQ, accHip, Q, hip, w, refQ) {
  for (let j = 0; j < NB * 4; j += 4) {
    const s = refQ[j] * Q[j] + refQ[j + 1] * Q[j + 1] + refQ[j + 2] * Q[j + 2] + refQ[j + 3] * Q[j + 3] < 0 ? -w : w;
    accQ[j] += Q[j] * s; accQ[j + 1] += Q[j + 1] * s; accQ[j + 2] += Q[j + 2] * s; accQ[j + 3] += Q[j + 3] * s;
  }
  accHip[0] += hip[0] * w; accHip[1] += hip[1] * w; accHip[2] += hip[2] * w;
}

/** Normalises an accumulated pose. */
export function finishBlend(accQ, accHip, wsum) {
  for (let j = 0; j < NB * 4; j += 4) {
    const l = Math.sqrt(accQ[j] * accQ[j] + accQ[j + 1] * accQ[j + 1] + accQ[j + 2] * accQ[j + 2] + accQ[j + 3] * accQ[j + 3]) || 1;
    accQ[j] /= l; accQ[j + 1] /= l; accQ[j + 2] /= l; accQ[j + 3] /= l;
  }
  const k = wsum > 0 ? 1 / wsum : 1;
  accHip[0] *= k; accHip[1] *= k; accHip[2] *= k;
}

/** Q = nlerp(Q, B, w) for the bones listed in `bones` (indices), hemisphere-safe. */
export function blendBones(Q, B, w, bones) {
  if (w <= 0) return;
  for (let k = 0; k < bones.length; k++) {
    const j = bones[k] * 4;
    let bx = B[j], by = B[j + 1], bz = B[j + 2], bw = B[j + 3];
    if (Q[j] * bx + Q[j + 1] * by + Q[j + 2] * bz + Q[j + 3] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    const x = Q[j] + (bx - Q[j]) * w, y = Q[j + 1] + (by - Q[j + 1]) * w, z = Q[j + 2] + (bz - Q[j + 2]) * w, s = Q[j + 3] + (bw - Q[j + 3]) * w;
    const l = 1 / (Math.sqrt(x * x + y * y + z * z + s * s) || 1);
    Q[j] = x * l; Q[j + 1] = y * l; Q[j + 2] = z * l; Q[j + 3] = s * l;
  }
}
