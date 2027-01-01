// Two-bone inverse kinematics in model space. The solver starts from the pose the motion gives
// (so the swivel of the elbow or knee is the captured one), changes the bend to match the distance
// to the target, then swings the whole limb onto the target.
import { qaxis, qfromTo, qmul, qrot, clamp } from './math.js';

const S = new Float64Array(8);
const V = new Float64Array(9);

/**
 * @param {Float64Array} Q model-space orientations (4 per bone), updated for the two limb bones
 * @param {Float64Array} P model-space joint positions (3 per bone), updated for the middle and end joints
 * @param {number} iu upper bone (its head, P[iu], does not move)
 * @param {number} il lower bone
 * @param {number} ie end bone (hand or foot): only its position is updated
 * @param {number} lu length of the upper bone
 * @param {number} ll length of the lower bone
 * @param {number[]} hinge anatomical hinge axis in the rest frame of the upper bone
 * @param {number} tx target of the end joint
 * @param {number} ty
 * @param {number} tz
 * @param {number} [maxStretch] fraction of the full length the limb may reach (keeps a little bend)
 * @returns {number} distance left between the end joint and the target (0 when reached)
 */
export function solveLimb(Q, P, iu, il, ie, lu, ll, hinge, tx, ty, tz, maxStretch = 0.995) {
  const su = iu * 3, sl = il * 3, se = ie * 3;
  const sx = P[su], sy = P[su + 1], sz = P[su + 2];
  let ux = P[sl] - sx, uy = P[sl + 1] - sy, uz = P[sl + 2] - sz;
  let k = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1);
  ux *= k; uy *= k; uz *= k;
  let lx = P[se] - P[sl], ly = P[se + 1] - P[sl + 1], lz = P[se + 2] - P[sl + 2];
  k = 1 / (Math.sqrt(lx * lx + ly * ly + lz * lz) || 1);
  lx *= k; ly *= k; lz *= k;
  let dx = tx - sx, dy = ty - sy, dz = tz - sz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
  // Never folded beyond about 150 degrees, never quite straight.
  const dc = clamp(d, Math.sqrt(lu * lu + ll * ll - 1.732 * lu * ll), (lu + ll) * maxStretch);
  dx /= d; dy /= d; dz /= d;
  const bendWant = Math.PI - Math.acos(clamp((lu * lu + ll * ll - dc * dc) / (2 * lu * ll), -1, 1));
  let bendNow = Math.acos(clamp(ux * lx + uy * ly + uz * lz, -1, 1));
  // Bend axis: the geometric one when the limb is clearly bent, the anatomical hinge otherwise.
  let nx = uy * lz - uz * ly, ny = uz * lx - ux * lz, nz = ux * ly - uy * lx;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  qrot(Q, iu * 4, hinge[0], hinge[1], hinge[2], V, 0);
  const along = nx * V[0] + ny * V[1] + nz * V[2];
  if (nl < 0.12 || along < 0) {
    // Nearly straight, or bent the wrong way: the lower bone is laid along the upper one and bent again about
    // the hinge. (Turned about the hinge from where it was, a small bend about any other axis stayed, and
    // showed as an elbow bent five degrees the wrong way whenever the upper arm was turned about its length.)
    qfromTo(lx, ly, lz, ux, uy, uz, S, 0);
    qmul(S, 0, Q, il * 4, Q, il * 4);
    lx = ux; ly = uy; lz = uz;
    bendNow = 0;
    nx = V[0]; ny = V[1]; nz = V[2];
  } else {
    nx /= nl; ny /= nl; nz /= nl;
  }
  qaxis(nx, ny, nz, bendWant - bendNow, S, 0);
  qmul(S, 0, Q, il * 4, Q, il * 4);
  qrot(S, 0, lx, ly, lz, V, 3);
  lx = V[3]; ly = V[4]; lz = V[5];
  // Swing the limb so that the end joint lies on the line to the target.
  let wx = ux * lu + lx * ll, wy = uy * lu + ly * ll, wz = uz * lu + lz * ll;
  k = 1 / (Math.sqrt(wx * wx + wy * wy + wz * wz) || 1);
  wx *= k; wy *= k; wz *= k;
  qfromTo(wx, wy, wz, dx, dy, dz, S, 4);
  qmul(S, 4, Q, iu * 4, Q, iu * 4);
  qmul(S, 4, Q, il * 4, Q, il * 4);
  qrot(S, 4, ux, uy, uz, V, 0);
  P[sl] = sx + V[0] * lu; P[sl + 1] = sy + V[1] * lu; P[sl + 2] = sz + V[2] * lu;
  qrot(S, 4, lx, ly, lz, V, 3);
  P[se] = P[sl] + V[3] * ll; P[se + 1] = P[sl + 1] + V[4] * ll; P[se + 2] = P[sl + 2] + V[5] * ll;
  return d - dc > 0 ? d - dc : 0;
}

/**
 * Turns the limb about the line root -> end so that its middle joint (elbow, knee) moves towards
 * the pole point, by `weight` (0..1) of the angle needed. The end joint does not move.
 */
export function swivelLimb(Q, P, iu, il, ie, px, py, pz, weight) {
  if (weight <= 0) return;
  const su = iu * 3, sl = il * 3, se = ie * 3;
  const sx = P[su], sy = P[su + 1], sz = P[su + 2];
  let ax = P[se] - sx, ay = P[se + 1] - sy, az = P[se + 2] - sz;
  const al = Math.sqrt(ax * ax + ay * ay + az * az);
  if (al < 1e-6) return;
  ax /= al; ay /= al; az /= al;
  // Middle joint and pole, both perpendicular to the axis.
  let ex = P[sl] - sx, ey = P[sl + 1] - sy, ez = P[sl + 2] - sz;
  let t = ex * ax + ey * ay + ez * az;
  ex -= ax * t; ey -= ay * t; ez -= az * t;
  let qx = px - sx, qy = py - sy, qz = pz - sz;
  t = qx * ax + qy * ay + qz * az;
  qx -= ax * t; qy -= ay * t; qz -= az * t;
  const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
  if (el < 1e-4 || ql < 1e-4) return;
  const c = (ex * qx + ey * qy + ez * qz) / (el * ql);
  const s = ((ey * qz - ez * qy) * ax + (ez * qx - ex * qz) * ay + (ex * qy - ey * qx) * az) / (el * ql);
  const ang = Math.atan2(s, c) * weight;
  if (Math.abs(ang) < 1e-5) return;
  qaxis(ax, ay, az, ang, S, 0);
  qmul(S, 0, Q, iu * 4, Q, iu * 4);
  qmul(S, 0, Q, il * 4, Q, il * 4);
  qrot(S, 0, P[sl] - sx, P[sl + 1] - sy, P[sl + 2] - sz, V, 0);
  P[sl] = sx + V[0]; P[sl + 1] = sy + V[1]; P[sl + 2] = sz + V[2];
}
