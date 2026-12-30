// Procedural posing toolkit: writes model-space orientations into a pose (Q, hip) from targets
// expressed in model space (x = left, y = up, z = forward), using the rig's measured frames.
// Used wherever the motion library has nothing suitable.
import { NB, J, fk } from './rig.js';
import { solveLimb } from './ik.js';
import { qalign, qcopy, qeuler, qmul, qnlerp, qrot, qset } from './math.js';

const T = new Float64Array(16);
const V = new Float64Array(9);

/** A blank pose: every bone in its rest orientation. */
export function createPoseBuffer() {
  const Q = new Float64Array(NB * 4);
  for (let j = 0; j < NB; j++) Q[j * 4 + 3] = 1;
  return { Q, hip: new Float64Array(3), P: new Float64Array(NB * 3) };
}

export function resetPose(rig, pose) {
  const Q = pose.Q;
  for (let j = 0; j < NB; j++) qset(Q, j * 4, 0, 0, 0, 1);
  pose.hip[0] = 0; pose.hip[1] = rig.hipMid[1]; pose.hip[2] = 0;
}

/**
 * Bends the trunk: the total yaw / pitch / roll (radians, see qeuler) is shared between the pelvis
 * (share `pelvisShare`) and the three spine bones; neck, head, clavicles and arms follow the chest.
 */
export function setTrunk(pose, yaw, pitch, roll, pelvisShare = 0.3) {
  const Q = pose.Q;
  const steps = [pelvisShare, pelvisShare + (1 - pelvisShare) * 0.3, pelvisShare + (1 - pelvisShare) * 0.62, 1];
  for (let j = 0; j < 4; j++) qeuler(yaw * steps[j], pitch * steps[j], roll * steps[j], Q, j * 4);
  for (let j = J.NECK; j <= J.HAND_R; j++) qcopy(Q, 12, Q, j * 4);
}

/** Rotates the whole upper body above the pelvis (spine, neck, head, arms) by q (model space). */
export function rotateUpper(Q, q, qi, from = J.SPINE1) {
  for (let j = from; j <= J.HAND_R; j++) qmul(q, qi, Q, j * 4, Q, j * 4);
}

/**
 * Puts a wrist at (wx, wy, wz) with the elbow turned towards the pole point. Needs pose.P up to date
 * for the shoulder (call fk first). The hand keeps following the forearm.
 */
export function armTo(rig, pose, side, wx, wy, wz, px, py, pz) {
  const { Q, P } = pose;
  // Start from a clearly bent arm in the plane of the pole so that the solver has a bend axis.
  const s = side.U * 3;
  let dx = wx - P[s], dy = wy - P[s + 1], dz = wz - P[s + 2];
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  let ex = px - P[s], ey = py - P[s + 1], ez = pz - P[s + 2];
  const t = ex * dx + ey * dy + ez * dz;
  ex -= dx * t; ey -= dy * t; ez -= dz * t;
  const el = Math.hypot(ex, ey, ez) || 1;
  ex /= el; ey /= el; ez /= el;
  // Upper arm half-way between the target direction and the pole, forearm mirrored about it.
  const ux = dx * 0.8 + ex * 0.6, uy = dy * 0.8 + ey * 0.6, uz = dz * 0.8 + ez * 0.6;
  const lx = dx * 0.8 - ex * 0.6, ly = dy * 0.8 - ey * 0.6, lz = dz * 0.8 - ez * 0.6;
  // Hinge = u x l direction.
  const hx = uy * lz - uz * ly, hy = uz * lx - ux * lz, hz = ux * ly - uy * lx;
  const u = side.upperDir, l = side.lowerDir, h = side.elbowHinge;
  qalign(u[0], u[1], u[2], h[0], h[1], h[2], ux, uy, uz, hx, hy, hz, Q, side.U * 4);
  qalign(l[0], l[1], l[2], h[0], h[1], h[2], lx, ly, lz, hx, hy, hz, Q, side.L * 4);
  const e = side.L * 3, w = side.H * 3;
  P[e] = P[s] + ux * side.upperLen; P[e + 1] = P[s + 1] + uy * side.upperLen; P[e + 2] = P[s + 2] + uz * side.upperLen;
  P[w] = P[e] + lx * side.lowerLen; P[w + 1] = P[e + 1] + ly * side.lowerLen; P[w + 2] = P[e + 2] + lz * side.lowerLen;
  solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.985);
  qcopy(Q, side.L * 4, Q, side.H * 4);
}

/** Hand orientation: fingers along (fx, fy, fz), palm facing (nx, ny, nz). */
export function handAim(pose, side, fx, fy, fz, nx, ny, nz) {
  const f = side.fingerDir, n = side.palmNormal;
  qalign(f[0], f[1], f[2], n[0], n[1], n[2], fx, fy, fz, nx, ny, nz, pose.Q, side.H * 4);
}

/**
 * Puts an ankle at (ax, ay, az) with the knee towards the pole point; the foot gets the yaw/pitch given
 * (radians: yaw about Y, positive = toes to the left; pitch positive = toes down).
 */
export function legTo(rig, pose, side, ax, ay, az, px, py, pz, footYaw = 0, footPitch = 0) {
  const { Q, P } = pose;
  const s = side.TH * 3;
  let dx = ax - P[s], dy = ay - P[s + 1], dz = az - P[s + 2];
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  let ex = px - P[s], ey = py - P[s + 1], ez = pz - P[s + 2];
  const t = ex * dx + ey * dy + ez * dz;
  ex -= dx * t; ey -= dy * t; ez -= dz * t;
  const el = Math.hypot(ex, ey, ez) || 1;
  ex /= el; ey /= el; ez /= el;
  const ux = dx * 0.8 + ex * 0.6, uy = dy * 0.8 + ey * 0.6, uz = dz * 0.8 + ez * 0.6;
  const lx = dx * 0.8 - ex * 0.6, ly = dy * 0.8 - ey * 0.6, lz = dz * 0.8 - ez * 0.6;
  const hx = uy * lz - uz * ly, hy = uz * lx - ux * lz, hz = ux * ly - uy * lx;
  const u = side.thighDir, l = side.calfDir, h = side.kneeHinge;
  qalign(u[0], u[1], u[2], h[0], h[1], h[2], ux, uy, uz, hx, hy, hz, Q, side.TH * 4);
  qalign(l[0], l[1], l[2], h[0], h[1], h[2], lx, ly, lz, hx, hy, hz, Q, side.CA * 4);
  const e = side.CA * 3, w = side.FO * 3;
  P[e] = P[s] + ux * side.thighLen; P[e + 1] = P[s + 1] + uy * side.thighLen; P[e + 2] = P[s + 2] + uz * side.thighLen;
  P[w] = P[e] + lx * side.calfLen; P[w + 1] = P[e + 1] + ly * side.calfLen; P[w + 2] = P[e + 2] + lz * side.calfLen;
  solveLimb(Q, P, side.TH, side.CA, side.FO, side.thighLen, side.calfLen, side.kneeHinge, ax, ay, az, 0.99);
  qeuler(footYaw, footPitch, 0, Q, side.FO * 4);
  qcopy(Q, side.FO * 4, Q, side.BA * 4);
}

/** Recomputes pose.P from pose.Q and pose.hip. */
export function poseFk(rig, pose) {
  fk(rig, pose.Q, pose.hip, pose.P);
}

/** Model-space point of a bone-local offset. */
export function boneP(pose, j, x, y, z, out, o) {
  qrot(pose.Q, j * 4, x, y, z, out, o);
  out[o] += pose.P[j * 3]; out[o + 1] += pose.P[j * 3 + 1]; out[o + 2] += pose.P[j * 3 + 2];
}

/** Q = nlerp(A, B, w) for all bones, hips lerped. dst may alias A. */
export function mixPose(dst, A, B, w) {
  for (let j = 0; j < NB * 4; j += 4) qnlerp(A.Q, j, B.Q, j, w, dst.Q, j);
  dst.hip[0] = A.hip[0] + (B.hip[0] - A.hip[0]) * w;
  dst.hip[1] = A.hip[1] + (B.hip[1] - A.hip[1]) * w;
  dst.hip[2] = A.hip[2] + (B.hip[2] - A.hip[2]) * w;
}

export function copyPose(dst, src) {
  dst.Q.set(src.Q);
  dst.hip[0] = src.hip[0]; dst.hip[1] = src.hip[1]; dst.hip[2] = src.hip[2];
}

/**
 * A standing pose built for this body. Nobody stands like the bind pose: the knees are a little
 * bent, one foot is ahead of the other, the trunk leans, the arms hang loose or are ready.
 * @param {object} rig
 * @param {{crouch?: number, lean?: number, stagger?: number, arms?: 'hang'|'ready'|'hips', tilt?: number}} o
 *   crouch: metres the hips come down (1.80 m body); lean: forward lean of the trunk (radians);
 *   stagger: +1 left foot ahead, -1 right foot ahead; tilt: sideways shift of the weight (-1..1)
 * @returns pose buffer
 */
export function makeStance(rig, o = {}) {
  const pose = createPoseBuffer();
  resetPose(rig, pose);
  const k = rig.scale;
  const crouch = (o.crouch ?? 0.02) * k;
  const lean = o.lean ?? 0.05;
  const st = o.stagger ?? 1;
  const tilt = o.tilt ?? 0;
  const arms = o.arms || 'hang';
  setTrunk(pose, 0.05 * st, lean, -0.03 * tilt, 0.35);
  // The head stays level.
  qeuler(0.02 * st, lean * 0.25, 0, pose.Q, J.NECK * 4);
  qeuler(0, 0, 0, pose.Q, J.HEAD * 4);
  pose.hip[0] = 0.02 * k * tilt; pose.hip[1] = rig.hipMid[1] - crouch; pose.hip[2] = -lean * 0.12 * k;
  poseFk(rig, pose);
  const P = pose.P;
  for (const side of [rig.L, rig.R]) {
    const sx = side.sx;
    const ahead = sx * st; // +1: this foot is the front one
    const h = side.TH * 3;
    const wide = Math.abs(side.footX) + (0.012 + crouch * 0.35) * k;
    legTo(rig, pose, side, sx * wide, side.ankleY, (0.05 * ahead + 0.01) * k + crouch * 0.1,
      P[h] + sx * 0.22, P[h + 1] - 0.3, P[h + 2] + 1, sx * (0.14 + 0.05 * ahead), 0);
  }
  for (const side of [rig.L, rig.R]) {
    const s = side.U * 3;
    const sx = side.sx;
    const fore = sx * st > 0 ? 1 : 0; // a little asymmetry between the two arms
    if (arms === 'ready') {
      // Ready to receive: elbows bent, open hands in front of the waist.
      armTo(rig, pose, side, P[s] + sx * 0.02 * k, P[s + 1] - (0.3 - 0.03 * fore) * k, P[s + 2] + (0.25 + 0.03 * fore) * k, P[s] + sx * 0.7, P[s + 1] - 0.8, P[s + 2] - 0.5);
      handAim(pose, side, -sx * 0.25, 0.3, 0.92, -sx * 0.9, -0.3, -0.1);
    } else if (arms === 'hips') {
      // Hands on the hips, elbows out.
      const hp = side.TH * 3;
      armTo(rig, pose, side, P[hp] + sx * 0.1 * k, P[hp + 1] + 0.1 * k, P[hp + 2] + 0.03 * k, P[s] + sx * 1, P[s + 1] - 0.4, P[s + 2] - 0.5);
      handAim(pose, side, -sx * 0.25, -0.75, 0.6, -sx, 0.1, -0.2);
    } else {
      // Hanging loose: elbows slightly bent, hands a little in front of the thighs.
      armTo(rig, pose, side, P[s] + sx * (0.075 + 0.01 * fore) * k, P[s + 1] - rig.armLen * (0.93 - 0.012 * fore), P[s + 2] + (0.1 + 0.03 * fore) * k, P[s] + sx * 0.5, P[s + 1] - 0.3, P[s + 2] - 1);
      handAim(pose, side, sx * 0.03, -0.95, 0.3, -sx, -0.05, 0.12);
    }
  }
  poseFk(rig, pose);
  return pose;
}

