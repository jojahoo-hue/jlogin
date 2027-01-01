// Last stage of a frame: the pop filter (smooth.js) and, after it, the hard constraints again.
// The layers above decide the pose; the filter makes sure no joint starts or stops faster than a body can
// (the simulation changes states in one tick); then feet go back on their targets, hands on the ball
// and on the colliders, on the pose that is really shown.
import { NB, J, fk } from './rig.js';
import { solveLimb, swivelLimb } from './ik.js';
import { createSmoother } from './smooth.js';
import { qmul, qmulConjA, qmulConjB, qrot, qaxis, qnlerp, qslerp, smooth, lerp } from './math.js';

const TMP = new Float64Array(24);
const V = new Float64Array(16);
const ID = new Float64Array([0, 0, 0, 1]);

/**
 * @param {object} env state of the animator, shared by reference: rig, Q, P, hip, local (pose buffers),
 *   feet, sides, hands, ctx, world, and the functions toLocal, fromLocal, toWorldX, toWorldZ
 * @returns {(dt: number) => void} settle(dt), to call once per frame after the constraints
 */
export function createSettle(env) {
  const { rig, Q, P, hip, local, feet, sides, hands, ctx, world, toLocal, fromLocal, toWorldX, toWorldZ } = env;
  const popFilter = createSmoother(NB);
  const target = new Float64Array(NB * 4);
  const keep = new Float64Array(2 * 11 + 2 * 7 + 2 * 3); // feet, hands, elbows (relative to the shoulder)
  const keepHip = new Float64Array(3);
  const lagging = new Uint8Array(2);
  const dirty = new Uint8Array(NB); // bones decided after the pop filter in this frame
  /** How firmly a hand is held where the arm layer put it (on the ball, on a collider). */
  const hardness = (a) => (a.on || a.w > 0 ? smooth((a.w - 0.4) / 0.6) : a.goal ? smooth((a.gw - 0.5) / 0.5) : 0);

  /**
   * 6. Safety net: no bone changes its angular velocity faster than a joint can. The filter works on
   * the local rotations; the limbs that hold game truth (a hand on the ball or on a collider point,
   * a foot on its place on the floor) are then solved again from the filtered trunk.
   */
  /**
   * Brings an elbow or a knee that is bent the wrong way back to straight.
   * @returns {boolean} true when the limb was corrected
   */
  function unbend(up, lo, end, toe, uDir, lDir, hinge) {
    qrot(Q, up * 4, uDir[0], uDir[1], uDir[2], V, 0);
    qrot(Q, lo * 4, lDir[0], lDir[1], lDir[2], V, 3);
    qrot(Q, up * 4, hinge[0], hinge[1], hinge[2], V, 6);
    const cx = V[1] * V[5] - V[2] * V[4], cy = V[2] * V[3] - V[0] * V[5], cz = V[0] * V[4] - V[1] * V[3];
    if (cx * V[6] + cy * V[7] + cz * V[8] >= 0) return false;
    const sl = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (sl < 0.035) return false; // within two degrees of straight
    const dot = V[0] * V[3] + V[1] * V[4] + V[2] * V[5];
    if (dot < 0.1) return false; // folded and turned out of its plane: not an overshoot, leave it
    // Rotation that lays the lower bone along the upper one (axis: lower x upper = -(upper x lower)).
    qaxis(-cx / sl, -cy / sl, -cz / sl, Math.atan2(sl, dot), TMP, 0);
    qmul(TMP, 0, Q, lo * 4, Q, lo * 4);
    qmul(TMP, 0, Q, end * 4, Q, end * 4);
    if (toe >= 0) qmul(TMP, 0, Q, toe * 4, Q, toe * 4);
    return true;
  }

  /** Feet back on their targets and hands back on their balls after the pop filter moved the body. */
  function resolveLimbs() {
    let lag = 0;
    for (let f = 0; f < 2; f++) {
      const ft = feet[f];
      if (!ft.solve) continue;
      const side = sides[f], o = f * 11;
      solveLimb(Q, P, side.TH, side.CA, side.FO, side.thighLen, side.calfLen, side.kneeHinge, keep[o], keep[o + 1], keep[o + 2], 0.997);
      for (let c = 0; c < 4; c++) { Q[side.FO * 4 + c] = keep[o + 3 + c]; Q[side.BA * 4 + c] = keep[o + 7 + c]; }
      const b = side.BA * 3, a = side.FO * 3;
      qrot(Q, side.FO * 4, side.ballFromAnkle[0], side.ballFromAnkle[1], side.ballFromAnkle[2], V, 0);
      P[b] = P[a] + V[0]; P[b + 1] = P[a + 1] + V[1]; P[b + 2] = P[a + 2] + V[2];
      ft.lwx = toWorldX(P[b], P[b + 2]); ft.lwz = toWorldZ(P[b], P[b + 2]); ft.lwy = P[b + 1];
    }
    for (let i = 0; i < 2; i++) {
      const a = ctx.att[i];
      const hw = hardness(a);
      if (hw <= 0) continue;
      const side = hands[i], o = 22 + i * 7, h = side.H * 3;
      solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge,
        lerp(P[h], keep[o], hw), lerp(P[h + 1], keep[o + 1], hw), lerp(P[h + 2], keep[o + 2], hw), 0.9995);
      // An arm whose elbow the arm layer places (an over-arm throw) keeps the side the constraints gave it,
      // which calmElbow has already limited to the speed of an arm. Left to the filter, whose offset starts
      // to fade again in every frame for a limb solved after it, the elbow of a hand on the ball follows with
      // a delay of a third of a second: longer than the swing of a throw, which was made with the elbow where
      // the carry had left it.
      if (a.pole && hw > 0.9) {
        const e = 36 + i * 3, s3 = side.U * 3;
        swivelLimb(Q, P, side.U, side.L, side.H, P[s3] + keep[e], P[s3 + 1] + keep[e + 1], P[s3 + 2] + keep[e + 2], 1);
      }
      qnlerp(Q, side.H * 4, keep, o + 3, hw, Q, side.H * 4);
      // The forearm turns with the hand as it did in the pose of the arm layer (pronation, supination):
      // the wrist keeps the bend it had there, whatever the filter did to the forearm.
      const l = side.L * 4, d = side.lowerDir;
      qmulConjB(Q, side.H * 4, target, side.H * 4, TMP, 0);
      qrot(TMP, 0, d[0], d[1], d[2], V, 0);
      qrot(Q, l, d[0], d[1], d[2], V, 3);
      const cx = V[1] * V[5] - V[2] * V[4], cy = V[2] * V[3] - V[0] * V[5], cz = V[0] * V[4] - V[1] * V[3];
      const sl = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (sl > 1e-6) {
        qaxis(cx / sl, cy / sl, cz / sl, Math.atan2(sl, V[0] * V[3] + V[1] * V[4] + V[2] * V[5]), TMP, 4);
        qmul(TMP, 4, TMP, 0, TMP, 0);
      }
      qnlerp(Q, l, TMP, 0, hw, Q, l);
      if (a.on && hw > 0.9) lagging[i] = 1;
      if (a.on && hw > 0.9) lag = Math.max(lag, Math.hypot(P[h] - keep[o], P[h + 1] - keep[o + 1], P[h + 2] - keep[o + 2]));
    }
    return lag;
  }

  /**
   * Last stage of a frame: no joint starts or stops faster than a body can (see smooth.js), then the
   * hard constraints are solved again on the pose that is shown.
   */
  function settle(dt) {
    if (ctx.snap) popFilter.reset();
    target.set(local);
    keepHip[0] = hip[0]; keepHip[1] = hip[1]; keepHip[2] = hip[2];
    for (let f = 0; f < 2; f++) {
      const side = sides[f], o = f * 11, a = side.FO * 3;
      keep[o] = P[a]; keep[o + 1] = P[a + 1]; keep[o + 2] = P[a + 2];
      for (let c = 0; c < 4; c++) { keep[o + 3 + c] = Q[side.FO * 4 + c]; keep[o + 7 + c] = Q[side.BA * 4 + c]; }
    }
    for (let i = 0; i < 2; i++) {
      const side = hands[i], o = 22 + i * 7, h = side.H * 3;
      keep[o] = P[h]; keep[o + 1] = P[h + 1]; keep[o + 2] = P[h + 2];
      for (let c = 0; c < 4; c++) keep[o + 3 + c] = Q[side.H * 4 + c];
      const e = 36 + i * 3, el = side.L * 3, s3 = side.U * 3;
      keep[e] = P[el] - P[s3]; keep[e + 1] = P[el + 1] - P[s3 + 1]; keep[e + 2] = P[el + 2] - P[s3 + 2];
    }
    if (!popFilter.apply(local, hip, dt)) return;
    fromLocal();
    fk(rig, Q, hip, P);
    // A limb that was stretching fast does not carry on past straight.
    dirty.fill(0);
    let moved = false, hipMoved = false;
    for (let i = 0; i < 2; i++) {
      const side = sides[i];
      if (unbend(side.U, side.L, side.H, -1, side.upperDir, side.lowerDir, side.elbowHinge)) { dirty[side.L] = 1; moved = true; }
      if (unbend(side.TH, side.CA, side.FO, side.BA, side.thighDir, side.calfDir, side.kneeHinge)) { dirty[side.CA] = 1; moved = true; }
    }
    if (moved) fk(rig, Q, hip, P);
    // Limbs that are not placed by the leg solver (dive, lying) still do not go through the floor. That
    // includes a foot of a posed leg which the layers above had to lift off the floor: its place is not game
    // truth, it is lifted again from where the filtered leg has it. (Put back where the unfiltered pose had it,
    // the foot of a diving keeper came down 17 cm in the frame the body met the floor.)
    const floor = -world.y;
    let lifted = 0;
    for (let f = 0; f < 2; f++) {
      const ft = feet[f];
      if (ft.solve && !ft.hold) ft.solve = false;
      if (ft.solve) continue;
      const side = sides[f], o = f * 11, a = side.FO * 3;
      qrot(Q, side.FO * 4, side.ballFromAnkle[0], side.ballFromAnkle[1], side.ballFromAnkle[2], V, 0);
      qrot(Q, side.FO * 4, side.heelFromAnkle[0], side.heelFromAnkle[1], side.heelFromAnkle[2], V, 3);
      const low = P[a + 1] + Math.min(V[1] - side.ballY, V[4], -side.ankleY * 0.6);
      if (low >= floor) continue;
      keep[o] = P[a]; keep[o + 1] = P[a + 1] + floor - low; keep[o + 2] = P[a + 2];
      for (let c = 0; c < 4; c++) { keep[o + 3 + c] = Q[side.FO * 4 + c]; keep[o + 7 + c] = Q[side.BA * 4 + c]; }
      ft.solve = true; lifted |= 1 << f;
    }
    lagging[0] = lagging[1] = 0;
    const lag = resolveLimbs();
    // (in an over-arm or side-arm throw the palm stays on the ball to a few millimetres: the ball moves at
    // 10 m/s by the end of the swing and a hand left 2 cm behind it showed as a gap under the palm in the frame
    // of the release. Not in a push pass, whose ball is slow: there the tight hold took the hips of a passer who
    // was straightening up 8 cm in one frame, all the way to where the filter had not yet let them go.)
    const slack = ctx.p.arm === 'throw' && ctx.p.throwKind !== 'push' ? 0.004 : 0.022;
    if (lag > slack + 0.003) {
      // A hand cannot stay on its ball from where the filtered body is: the ball wins, the body goes
      // as much of the way to where the layers above wanted it as it takes, in this frame.
      const m = 1 - slack / lag;
      toLocal();
      // (the trunk and the arm that holds the ball; the rest of the body keeps its own pace)
      for (let j = 0; j <= J.SPINE3; j++) { qnlerp(local, j * 4, target, j * 4, m, local, j * 4); dirty[j] = 1; }
      for (let i = 0; i < 2; i++) {
        if (!lagging[i]) continue;
        const side = hands[i];
        qnlerp(local, side.CL * 4, target, side.CL * 4, m, local, side.CL * 4);
        dirty[side.CL] = 1;
      }
      hipMoved = true;
      hip[0] = lerp(hip[0], keepHip[0], m); hip[1] = lerp(hip[1], keepHip[1], m); hip[2] = lerp(hip[2], keepHip[2], m);
      fromLocal();
      fk(rig, Q, hip, P);
      resolveLimbs();
    }
    // A wrist bends about 90 degrees, not more.
    for (let i = 0; i < 2; i++) {
      const side = hands[i];
      qmulConjA(Q, side.L * 4, Q, side.H * 4, TMP, 0);
      const bend = 2 * Math.acos(Math.min(1, Math.abs(TMP[3])));
      if (bend <= 1.6) continue;
      qslerp(TMP, 0, ID, 0, 1 - 1.6 / bend, TMP, 0);
      qmul(Q, side.L * 4, TMP, 0, Q, side.H * 4);
      dirty[side.H] = 1;
    }
    toLocal();
    for (let f = 0; f < 2; f++) {
      if (!feet[f].solve) continue;
      const side = sides[f];
      dirty[side.TH] = dirty[side.CA] = dirty[side.FO] = dirty[side.BA] = 1;
    }
    for (let i = 0; i < 2; i++) {
      if (hardness(ctx.att[i]) <= 0) continue;
      const side = hands[i];
      dirty[side.U] = dirty[side.L] = dirty[side.H] = 1;
    }
    for (let j = 0; j < NB; j++) if (dirty[j]) popFilter.adopt(j, local, target, dt);
    if (hipMoved) popFilter.adoptHip(hip, keepHip, dt);
    for (let f = 0; f < 2; f++) if (lifted & (1 << f)) feet[f].solve = false;
  }

  return settle;
}
