// Measurements on an animated athlete, shared by the tests and the development scripts:
// joint angles against human ranges, distance of the hands to the ball, world points of limbs.
import { J } from '../rig.js';
import { qrot, qmulConjA } from '../math.js';

const V = new Float64Array(12);
const T = new Float64Array(8);
const DEG = 180 / Math.PI;

function hingeAngle(Q, upper, lower, uDir, lDir, hinge) {
  qrot(Q, upper * 4, uDir[0], uDir[1], uDir[2], V, 0);
  qrot(Q, lower * 4, lDir[0], lDir[1], lDir[2], V, 3);
  qrot(Q, upper * 4, hinge[0], hinge[1], hinge[2], V, 6);
  const dot = V[0] * V[3] + V[1] * V[4] + V[2] * V[5];
  const cx = V[1] * V[5] - V[2] * V[4], cy = V[2] * V[3] - V[0] * V[5], cz = V[0] * V[4] - V[1] * V[3];
  const ang = Math.acos(Math.max(-1, Math.min(1, dot))) * DEG;
  return cx * V[6] + cy * V[7] + cz * V[8] < 0 ? -ang : ang;
}

function relAngle(Q, a, b) {
  qmulConjA(Q, a * 4, Q, b * 4, T, 0);
  return 2 * Math.acos(Math.min(1, Math.abs(T[3]))) * DEG;
}

/**
 * Joint angles of the current pose, in degrees.
 * elbow / knee: flexion relative to the rest pose direction (negative = bent the wrong way);
 * the others: angle between the two bones' orientations relative to the rest pose.
 * @param {object} anim animator
 */
export function jointAngles(anim, out = {}) {
  const { rig, Q } = anim;
  for (const [n, side] of [['L', rig.L], ['R', rig.R]]) {
    out[`elbow${n}`] = hingeAngle(Q, side.U, side.L, side.upperDir, side.lowerDir, side.elbowHinge);
    out[`knee${n}`] = hingeAngle(Q, side.TH, side.CA, side.thighDir, side.calfDir, side.kneeHinge);
    out[`wrist${n}`] = relAngle(Q, side.L, side.H);
    out[`ankle${n}`] = relAngle(Q, side.CA, side.FO);
    out[`hip${n}`] = relAngle(Q, J.PELVIS, side.TH);
    // Direction of the upper arm in the frame of the rib cage: how far behind the back, how far across the chest.
    qrot(Q, side.U * 4, side.upperDir[0], side.upperDir[1], side.upperDir[2], V, 0);
    const c = J.SPINE3 * 4;
    T[4] = -Q[c]; T[5] = -Q[c + 1]; T[6] = -Q[c + 2]; T[7] = Q[c + 3];
    qrot(T, 4, V[0], V[1], V[2], V, 3);
    out[`armBack${n}`] = Math.asin(Math.max(-1, Math.min(1, -V[5]))) * DEG;
    out[`armAcross${n}`] = Math.asin(Math.max(-1, Math.min(1, -V[3] * side.sx))) * DEG;
    out[`clavicle${n}`] = relAngle(Q, J.SPINE3, side.CL);
  }
  out.waist = relAngle(Q, J.PELVIS, J.SPINE3);
  out.neck = relAngle(Q, J.SPINE3, J.HEAD);
  return out;
}

/** Human ranges for jointAngles (degrees): [min, max]. */
export const JOINT_LIMITS = Object.freeze({
  elbow: [-6, 158], knee: [-6, 160], wrist: [0, 95], ankle: [0, 75], hip: [0, 135], armBack: [-90, 68], armAcross: [-90, 78], clavicle: [0, 50], waist: [0, 80], neck: [0, 85],
});

/** World position of a model-space point of the animator. */
export function toWorld(anim, mx, my, mz, out, o = 0) {
  const w = anim.world;
  out[o] = w.x + mx * w.cos + mz * w.sin; out[o + 1] = w.y + my; out[o + 2] = w.z - mx * w.sin + mz * w.cos;
  return out;
}

/** Distance (m) between the palm of a hand (0 = throwing hand, 1 = the other) and the surface of the ball. */
export function palmToBall(anim, hand, ball) {
  anim.palmPoint(hand, V, 0);
  toWorld(anim, V[0], V[1], V[2], V, 3);
  return Math.abs(Math.hypot(V[3] - ball.x, V[4] - ball.y, V[5] - ball.z) - ball.radius);
}

/** World position of the middle of a hand ('L' | 'R') or of an ankle, for comparison with the simulation's colliders. */
export function limbPoint(anim, limb, out) {
  const rig = anim.rig;
  const side = limb.endsWith('L') ? rig.L : rig.R;
  if (limb.startsWith('foot')) {
    const a = side.FO * 3;
    return toWorld(anim, anim.P[a], anim.P[a + 1], anim.P[a + 2], out);
  }
  const f = side.fingerDir;
  const m = side.handLen * 0.85;
  qrot(anim.Q, side.H * 4, f[0] * m, f[1] * m, f[2] * m, V, 0);
  const h = side.H * 3;
  return toWorld(anim, anim.P[h] + V[0], anim.P[h + 1] + V[1], anim.P[h + 2] + V[2], out);
}
