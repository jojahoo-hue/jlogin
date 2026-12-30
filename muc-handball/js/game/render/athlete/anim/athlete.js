// One athlete = a body (BODY module, or a stand-in with the same fields in the Node tests) + its
// animator. No three.js import here: bones are only written through quaternion.set / position.set.
import { createRig, MAIN, NB } from './rig.js';
import { createSampler } from './clips.js';
import { createAnimator } from './animator.js';
import { createHands, FINGER_CHANNELS } from './hands.js';

// One recorded pose: world placement (x, y, z, yaw), pelvis position, the local rotations of the
// 22 main bones, the finger channels of both hands, then the marker points (head, feet) in world space.
const O_PELVIS = 4;
const O_ROT = 7;
const O_FINGERS = O_ROT + NB * 4;
const O_POINTS = O_FINGERS + FINGER_CHANNELS * 2;
export const POSE_SIZE = O_POINTS + 9;

/**
 * Wraps a body (real or a stand-in with the same fields) into an athlete. The tests drive the
 * animation in Node on stand-in bones, without a renderer.
 * @param {object} body { object3d, bones, rest, metrics, setDetail?, dispose?, finalizePose? }
 * @param {object} library parsed motion library
 * @param {object} entry roster entry
 */
export function wrapBody(body, library, entry = {}) {
  const rig = createRig(body, library);
  const sampler = createSampler(library, rig);
  const anim = createAnimator(rig, sampler, { seed: entry.id || 0, hand: entry.hand === 'L' ? 'L' : 'R', role: entry.role || 'CB' });
  const hands = createHands(rig, body.bones);
  const bones = MAIN.map((n) => body.bones[n]);
  const object3d = body.object3d;
  const points = new Float64Array(9); // head marker, left foot, right foot (world)
  let detail = 1;

  function writePoints() {
    const w = anim.world;
    const P = anim.P;
    const put = (o, mx, my, mz) => {
      points[o] = w.x + mx * w.cos + mz * w.sin;
      points[o + 1] = w.y + my;
      points[o + 2] = w.z - mx * w.sin + mz * w.cos;
    };
    anim.headTop(points, 0);
    put(0, points[0], points[1], points[2]);
    put(3, P[17 * 3], P[17 * 3 + 1], P[17 * 3 + 2]);
    put(6, P[21 * 3], P[21 * 3 + 1], P[21 * 3 + 2]);
  }

  function writeBones(local, pelvis) {
    for (let j = 0; j < NB; j++) {
      const k = j * 4;
      bones[j].quaternion.set(local[k], local[k + 1], local[k + 2], local[k + 3]);
    }
    bones[0].position.set(pelvis[0], pelvis[1], pelvis[2]);
  }

  const scratch = new Float64Array(NB * 4 + 3);

  const athlete = {
    object3d,
    body,
    anim,
    /**
     * Applies a snapshot and advances the animation by dt seconds (dt >= 0).
     * @param {object} playerSnap PlayerSnap of this athlete
     * @param {object} ballSnap BallSnap
     * @param {number} dt
     */
    update(playerSnap, ballSnap, dt) {
      anim.update(playerSnap, ballSnap, dt);
      const w = anim.world;
      object3d.position.set(w.x, w.y, w.z);
      object3d.rotation.y = w.yaw;
      writeBones(anim.local, anim.pelvis);
      if (detail < 2) hands.apply(anim.fingers);
      writePoints();
      if (body.finalizePose) body.finalizePose();
    },
    /** World position just above the head (for markers). */
    headPosition(out) {
      return out.set(points[0], points[1], points[2]);
    },
    /** World positions of the balls of the feet (contact shadows, step sounds). */
    footPositions(outLeft, outRight) {
      outLeft.set(points[3], points[4], points[5]);
      outRight.set(points[6], points[7], points[8]);
    },
    /** 0 = close-up, 1 = gameplay, 2 = far. */
    setDetail(n) {
      detail = Math.max(0, Math.min(2, n | 0));
      if (body.setDetail) body.setDetail(detail);
    },
    /** Writes the current full pose (POSE_SIZE floats) at `offset` of `out`. */
    capturePose(out, offset = 0) {
      const w = anim.world;
      let o = offset;
      out[o] = w.x; out[o + 1] = w.y; out[o + 2] = w.z; out[o + 3] = w.yaw;
      out[o + O_PELVIS] = anim.pelvis[0]; out[o + O_PELVIS + 1] = anim.pelvis[1]; out[o + O_PELVIS + 2] = anim.pelvis[2];
      o = offset + O_ROT;
      for (let i = 0; i < NB * 4; i++) out[o + i] = anim.local[i];
      o = offset + O_FINGERS;
      for (let i = 0; i < FINGER_CHANNELS * 2; i++) out[o + i] = anim.fingers[i];
      o = offset + O_POINTS;
      for (let i = 0; i < 9; i++) out[o + i] = points[i];
    },
    /**
     * Shows a recorded pose, interpolated between two captures (replays, slow motion).
     * The animation state is not touched: update() resumes from where it was.
     */
    applyPose(bufA, offA, bufB, offB, alpha) {
      const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
      const b = 1 - a;
      const mix = (i) => bufA[offA + i] * b + bufB[offB + i] * a;
      let dy = bufB[offB + 3] - bufA[offA + 3];
      dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
      object3d.position.set(mix(0), mix(1), mix(2));
      object3d.rotation.y = bufA[offA + 3] + dy * a;
      for (let j = 0; j < NB; j++) {
        const i = O_ROT + j * 4;
        let bx = bufB[offB + i], by = bufB[offB + i + 1], bz = bufB[offB + i + 2], bw = bufB[offB + i + 3];
        const ax = bufA[offA + i], ay = bufA[offA + i + 1], az = bufA[offA + i + 2], aw = bufA[offA + i + 3];
        if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
        const x = ax * b + bx * a, y = ay * b + by * a, z = az * b + bz * a, w = aw * b + bw * a;
        const l = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
        scratch[j * 4] = x * l; scratch[j * 4 + 1] = y * l; scratch[j * 4 + 2] = z * l; scratch[j * 4 + 3] = w * l;
      }
      scratch[NB * 4] = mix(O_PELVIS); scratch[NB * 4 + 1] = mix(O_PELVIS + 1); scratch[NB * 4 + 2] = mix(O_PELVIS + 2);
      writeBones(scratch, scratch.subarray(NB * 4));
      if (detail < 2) {
        for (let i = 0; i < FINGER_CHANNELS * 2; i++) scratch[i] = mix(O_FINGERS + i);
        hands.apply(scratch);
      }
      for (let i = 0; i < 9; i++) points[i] = mix(O_POINTS + i);
      if (body.finalizePose) body.finalizePose();
    },
    /** Development: shows a raw library clip (see the studio viewer). */
    debugClip(name, t, mirror, travel) {
      anim.showClip(sampler.clip(name), t, mirror, travel);
      writeBones(anim.local, anim.pelvis);
      if (body.finalizePose) body.finalizePose();
    },
    dispose() {
      if (body.dispose) body.dispose();
    },
  };
  return athlete;
}
