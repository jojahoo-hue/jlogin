// The animator of one athlete: turns a player snapshot (and the ball) into a full-body pose.
// Pure maths on flat arrays (no three.js): the public athlete wrapper copies the result to the bones.
//
// Pipeline of update():
//   1. base pose from the stance layer (locomotion from the gait clock, or jump / dive / floor / reactions)
//   2. upper-body pose from the arm layer (carry, dribble, wind-up, throw, catch, block, reach)
//   3. inertialisation: state changes never pop, the difference to the previous output decays
//   4. constraints: planted feet stay where they struck the floor, hands go to the authoritative ball
//      and to the limb positions the simulation uses for its colliders
//   5. head and eyes, fingers
import { NB, PARENT, J, fk, fkChain } from './rig.js';
import { createLocomotion } from './locomotion.js';
import { createStances } from './stances.js';
import { createUpper } from './upper.js';
import { solveLimb } from './ik.js';
import { qmul, qmulConjA, qmulConjB, qrot, qeuler, qaxis, qalign, qnlerp, qslerp, spring, clamp, clamp01, smooth, smoother, lerp, damp } from './math.js';
import { stepCadence, advanceGait, heldBallTarget, GAIT_MIN_SPEED } from '../../../sim/body.js';
import { TIMING } from '../../../sim/contracts.js';

const TMP = new Float64Array(24);
const V = new Float64Array(16);
const ID = new Float64Array([0, 0, 0, 1]);
const HB = [0, 0, 0];
const AIR = { jump: 1, dive: 1, down: 1 };

// Seconds over which the difference to the previous pose fades after a change of state.
function blendTime(from, to, isArm) {
  if (isArm) {
    if (to === 'throw') return 0.05;
    if (to === 'reach') return 0.07;
    if (to === 'block' || to === 'catch') return 0.09;
    if (from === 'throw') return 0.24;
    if (from === 'catch' || from === 'dribble') return 0.1;
    return 0.14;
  }
  if (to === 'jump' || to === 'dive') return 0.1;
  if (from === 'dive') return 0.12;
  if (from === 'down') return 0.32;
  if (from === 'jump') return 0.16;
  return 0.24;
}

/**
 * @param {object} rig from createRig
 * @param {object} sampler from createSampler
 * @param {{seed?: number, hand?: 'L'|'R', role?: string}} [opts]
 */
export function createAnimator(rig, sampler, opts = {}) {
  const loco = createLocomotion(sampler, rig);
  const k = rig.scale;
  const Q = new Float64Array(NB * 4); // model-space orientations
  const P = new Float64Array(NB * 3); // model-space joint positions
  const hip = new Float64Array(3); // midpoint of the hip joints
  const local = new Float64Array(NB * 4); // local rotations (result)
  const pelvis = new Float64Array(3); // position of the pelvis bone (result)
  const fingers = new Float64Array(6); // per hand (left, right): curl, spread, thumb
  for (let j = 0; j < NB; j++) { Q[j * 4 + 3] = 1; local[j * 4 + 3] = 1; }
  const base = { Q, hip, ball: new Float64Array(6), contactLen: [1, 1], move: 0, phase: 0 };
  const world = { x: 0, y: 0, z: 0, yaw: 0, cos: 1, sin: 0 };
  const vel = new Float64Array(8); // springs: vx, vz (fast), vx, vz (slow, its rate is the acceleration)
  const feet = [0, 1].map(() => ({ pinned: false, wx: 0, wz: 0, yaw: 0, rel: 1, relDur: 0.12, ox: 0, oz: 0, lift: 0, x: 0, y: 0, z: 0, lwx: 0, lwz: 0, goal: false, hadGoal: false, solve: false, force: false, gw: 0, gx: 0, gy: 0, gz: 0 }));
  const sides = [rig.L, rig.R];
  const T = opts.hand === 'L' ? rig.L : rig.R; // throwing side
  const O = T === rig.L ? rig.R : rig.L;
  const hands = [T, O];
  const seed = opts.seed || 0;
  // Inertialisation.
  const prevLocal = new Float64Array(NB * 4);
  const prevHip = new Float64Array(3);
  const offQ = new Float64Array(NB * 4);
  const offHip = new Float64Array(3);
  let offT = 1, offDur = 0;
  // Look-at: yaw, pitch (chest space) and weight, each with a velocity.
  const lookS = new Float64Array(6);
  const mk = () => ({ on: false, live: false, w: 0, R: 0.09, c: new Float64Array(3), g: new Float64Array(3), f: new Float64Array(3), gs: new Float64Array(3), fs: new Float64Array(3), goal: false, gw: 0, gx: 0, gy: 0, gz: 0, px: 0, py: 0, pz: 0, soft: false, wasSoft: false, tw: 0, twRaw: 0 });

  const ctx = {
    rig, Q, P, hip, base, T, O, tx: T.sx, seed,
    p: null, dt: 0, time: (seed * 1.618) % 7, phase: (seed * 0.37) % 1, period: 0,
    speed: 0, mvx: 0, mvz: 0, rawVx: 0, shuffle: false, air: false, snap: true, stanceChanged: false,
    ballHeld: false, ballR: 0.09, bm: new Float64Array(3), aim: new Float64Array(3),
    att: [mk(), mk()], fingerGoal: new Float64Array(6), hipDrop: 0, tiptoe: 0, throwS: 0, throwF: 0, legs: 'gait',
    lookT: new Float64Array(3), lookW: 0, wristPrev: new Float64Array(3),
    look(x, y, z, w) { ctx.lookT[0] = x; ctx.lookT[1] = y; ctx.lookT[2] = z; ctx.lookW = w; },
    lookAhead(w) { ctx.lookT[0] = 0; ctx.lookT[1] = rig.eyeY; ctx.lookT[2] = 8; ctx.lookW = w; },
    toModel(wx, wy, wz, out, o) {
      const dx = wx - world.x, dz = wz - world.z;
      out[o] = dx * world.cos - dz * world.sin; out[o + 1] = wy - world.y; out[o + 2] = dx * world.sin + dz * world.cos;
    },
    /** The wrist of hand i (0 = throwing hand, 1 = the other) must be at this model-space point. */
    wristGoal(i, x, y, z, w) { const a = ctx.att[i]; a.goal = true; a.gw = w; a.gx = x; a.gy = y; a.gz = z; },
    /** The ankle of foot f (0 = left, 1 = right) must be at this model-space point. */
    footGoal(f, x, y, z, w) { const ft = feet[f]; ft.goal = true; ft.gw = w; ft.gx = x; ft.gy = y; ft.gz = z; },
  };
  const stances = createStances(ctx, sampler, loco);
  const upper = createUpper(ctx);
  let started = false;
  let lastStance = '', lastArm = '', lastKind = '', lastLegs = 'gait';
  let landT = 9, landA = 0, lastVy = 0, lastHeld = false;

  const toModelX = (wx, wz) => (wx - world.x) * world.cos - (wz - world.z) * world.sin;
  const toModelZ = (wx, wz) => (wx - world.x) * world.sin + (wz - world.z) * world.cos;
  const toWorldX = (mx, mz) => world.x + mx * world.cos + mz * world.sin;
  const toWorldZ = (mx, mz) => world.z - mx * world.sin + mz * world.cos;

  function plantFeet(dt, speed) {
    const ball = base.ball;
    const fromAir = lastLegs !== 'gait';
    for (let f = 0; f < 2; f++) {
      const ft = feet[f];
      const side = sides[f];
      let ph = base.phase - (f === 0 ? 0 : 0.5);
      ph -= Math.floor(ph);
      const inContact = ph < base.contactLen[f];
      const tx = ball[f * 3], ty = ball[f * 3 + 1], tz = ball[f * 3 + 2];
      const twx = toWorldX(tx, tz), twz = toWorldZ(tx, tz);
      let want = speed < GAIT_MIN_SPEED ? true : inContact;
      if (ft.goal) want = false;
      if (fromAir || (ft.hadGoal && !ft.goal)) {
        // Coming back to the floor (landing, end of a leg save): the foot moves to its place, it does not jump there.
        ft.pinned = false; ft.rel = 0; ft.relDur = 0.14; ft.lift = 0;
        ft.ox = ft.lwx - twx; ft.oz = ft.lwz - twz;
      }
      if (ft.pinned && want && speed < GAIT_MIN_SPEED) {
        // Standing: take a small step when the body has drifted or turned away from the planted foot.
        const other = feet[1 - f];
        const err = Math.hypot(ft.wx - twx, ft.wz - twz);
        if ((err > 0.14 * k || Math.abs(world.yaw - ft.yaw) > 0.6) && other.pinned && other.rel >= 1) { want = false; ft.lift = 0.045 * k; ft.relDur = 0.26; }
      }
      if (ft.pinned && want) {
        // A planted foot left too far from the hips (first step after standing, sudden turn): step now.
        const h = side.TH * 3;
        if (Math.hypot(toModelX(ft.wx, ft.wz) - P[h], toModelZ(ft.wx, ft.wz) - P[h + 2]) > 0.66 * rig.legLen) { want = false; ft.force = true; ft.lift = 0.03 * k; ft.relDur = 0.13; }
      }
      if (ft.pinned && !want) {
        ft.pinned = false;
        ft.rel = 0;
        ft.ox = ft.wx - twx; ft.oz = ft.wz - twz;
        if (speed >= GAIT_MIN_SPEED && !ft.force) { ft.lift = 0; ft.relDur = 0.1; }
      }
      let wx = twx, wz = twz, lift = 0;
      if (!ft.pinned) {
        if (ft.rel < 1) {
          ft.rel = Math.min(1, ft.rel + dt / ft.relDur);
          const m = 1 - smooth(ft.rel);
          wx += ft.ox * m; wz += ft.oz * m;
          lift = ft.lift * Math.sin(Math.PI * ft.rel);
        }
        if (ft.rel >= 1) ft.force = false;
        if (want && (ft.rel >= 1 || (speed >= GAIT_MIN_SPEED && !ft.force))) {
          ft.pinned = true; ft.wx = wx; ft.wz = wz; ft.yaw = world.yaw; ft.rel = 1;
        }
      }
      if (ft.pinned) { wx = ft.wx; wz = ft.wz; }
      if (!started) { ft.pinned = true; ft.wx = twx; ft.wz = twz; ft.yaw = world.yaw; ft.rel = 1; wx = twx; wz = twz; }
      ft.x = toModelX(wx, wz);
      ft.z = toModelZ(wx, wz);
      ft.y = Math.max(ty + lift, side.ballY - 0.004);
    }
  }

  function solveLegs(gait) {
    // Ankle targets from the ball-of-foot targets and the foot orientation of the pose.
    let drop = 0;
    const floor = -world.y;
    for (let f = 0; f < 2; f++) {
      const ft = feet[f];
      const side = sides[f];
      const a = side.FO * 3;
      qrot(Q, side.FO * 4, side.ballFromAnkle[0], side.ballFromAnkle[1], side.ballFromAnkle[2], V, 0);
      let ax, ay, az;
      let solve = gait;
      if (gait) { ax = ft.x - V[0]; ay = ft.y - V[1]; az = ft.z - V[2]; } else { ax = P[a]; ay = P[a + 1]; az = P[a + 2]; }
      if (ft.goal) {
        const w = ft.gw;
        ax = lerp(ax, ft.gx, w); ay = lerp(ay, Math.max(ft.gy, floor + side.ankleY * 0.8), w); az = lerp(az, ft.gz, w);
        solve = true;
      }
      // Neither the ball of the foot nor the heel goes through the floor.
      qrot(Q, side.FO * 4, side.heelFromAnkle[0], side.heelFromAnkle[1], side.heelFromAnkle[2], V, 3);
      const low = Math.min(V[1] - side.ballY, V[4]);
      if (ay + low < floor) { ay = floor - low; solve = true; }
      V[6 + f * 3] = ax; V[7 + f * 3] = ay; V[8 + f * 3] = az;
      ft.solve = solve;
      if (!gait) continue;
      // The pelvis comes down rather than letting the knee lock or the foot leave its place.
      const h = side.TH * 3;
      const dx = ax - P[h], dz = az - P[h + 2], dy = P[h + 1] - ay;
      const max = rig.legLen * 0.985;
      const horiz = dx * dx + dz * dz;
      if (!ft.goal && horiz + dy * dy > max * max) {
        const need = dy - Math.sqrt(Math.max(0, max * max - horiz));
        if (need > drop) drop = need;
      }
    }
    if (drop > 0 && ctx.tiptoe > 0) {
      // Stretching up for a high ball: the heels leave the floor before the reach gives in.
      const lift = Math.min(drop, ctx.tiptoe, 0.07 * k);
      qeuler(0, Math.asin(clamp(lift / (0.13 * k), 0, 0.9)), 0, TMP, 0);
      for (let f = 0; f < 2; f++) {
        const side = sides[f];
        if (feet[f].goal) continue;
        qmul(TMP, 0, Q, side.FO * 4, Q, side.FO * 4);
        qrot(Q, side.FO * 4, side.ballFromAnkle[0], side.ballFromAnkle[1], side.ballFromAnkle[2], V, 0);
        V[6 + f * 3] = feet[f].x - V[0]; V[7 + f * 3] = feet[f].y - V[1]; V[8 + f * 3] = feet[f].z - V[2];
      }
      drop -= lift;
    }
    drop = Math.min(drop, 0.22 * k);
    if (drop > 0) {
      hip[1] -= drop;
      for (let j = 0; j < NB; j++) P[j * 3 + 1] -= drop;
    }
    for (let f = 0; f < 2; f++) {
      const side = sides[f];
      const ft = feet[f];
      if (ft.solve) solveLimb(Q, P, side.TH, side.CA, side.FO, side.thighLen, side.calfLen, side.kneeHinge, V[6 + f * 3], V[7 + f * 3], V[8 + f * 3], 0.997);
      // An ankle does not fold flat: beyond its range the foot rolls with the shin.
      qmulConjA(Q, side.CA * 4, Q, side.FO * 4, TMP, 0);
      const bend = 2 * Math.acos(Math.min(1, Math.abs(TMP[3])));
      if (bend > 1.05) {
        qslerp(TMP, 0, ID, 0, 1 - 1.05 / bend, TMP, 0);
        qmul(Q, side.CA * 4, TMP, 0, Q, side.FO * 4);
        qmul(Q, side.CA * 4, TMP, 0, Q, side.BA * 4);
      }
      // Ball joint position follows the foot.
      const o = side.BA * 3, a = side.FO * 3;
      qrot(Q, side.FO * 4, side.ballFromAnkle[0], side.ballFromAnkle[1], side.ballFromAnkle[2], V, 0);
      P[o] = P[a] + V[0]; P[o + 1] = P[a + 1] + V[1]; P[o + 2] = P[a + 2] + V[2];
      ft.lwx = toWorldX(P[o], P[o + 2]); ft.lwz = toWorldZ(P[o], P[o + 2]);
      ft.hadGoal = ft.goal;
    }
  }

  /**
   * A wrist target the arm cannot reach from where the shoulder is: the shoulder girdle rises towards
   * it, then the trunk leans, then (first pass only) the whole body stretches up on the toes.
   */
  function assist(side, tx, ty, tz, allowHip) {
    const max = (side.upperLen + side.lowerLen) * 0.992;
    // Too close is a problem as well: an elbow does not fold flat, the shoulder has to give way.
    const min = Math.sqrt(side.upperLen * side.upperLen + side.lowerLen * side.lowerLen - 1.732 * side.upperLen * side.lowerLen) + 0.003;
    const s = side.U * 3;
    let dx = 0, dy = 0, dz = 0, over = 0;
    const measure = () => {
      dx = tx - P[s]; dy = ty - P[s + 1]; dz = tz - P[s + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= d; dy /= d; dz /= d;
      over = d > max ? d - max : d < min ? d - min : 0;
      return Math.abs(over) > 4e-4;
    };
    if (!measure()) return;
    const c = side.CL * 3;
    let rx = P[s] - P[c], ry = P[s + 1] - P[c + 1], rz = P[s + 2] - P[c + 2];
    let ax = ry * dz - rz * dy, ay = rz * dx - rx * dz, az = rx * dy - ry * dx;
    let al = Math.sqrt(ax * ax + ay * ay + az * az);
    if (al > 0.01) {
      qaxis(ax / al, ay / al, az / al, clamp(over / al, -0.36, 0.36), TMP, 0);
      for (let j = side.CL; j <= side.H; j++) qmul(TMP, 0, Q, j * 4, Q, j * 4);
      fkChain(rig, Q, P, side.U, side.H);
    }
    let total = 0;
    for (let it = 0; it < 3 && total < 0.6; it++) {
      if (!measure()) return;
      rx = P[s] - P[3]; ry = P[s + 1] - P[4]; rz = P[s + 2] - P[5];
      ax = ry * dz - rz * dy; ay = rz * dx - rx * dz; az = rx * dy - ry * dx;
      al = Math.sqrt(ax * ax + ay * ay + az * az);
      if (al < 0.05) break;
      const ang = clamp((over / al) * 1.03, -0.3, 0.3);
      total += Math.abs(ang);
      qaxis(ax / al, ay / al, az / al, ang, TMP, 0);
      for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(TMP, 0, Q, j * 4, Q, j * 4);
      fkChain(rig, Q, P, J.SPINE2, J.HAND_R);
    }
    if (allowHip && measure() && over > 0) {
      const m = Math.min(over, 0.3 * k);
      hip[0] += dx * m; hip[1] += dy * m; hip[2] += dz * m;
      for (let j = 0; j < NB; j++) { P[j * 3] += dx * m; P[j * 3 + 1] += dy * m; P[j * 3 + 2] += dz * m; }
      if (dy > 0) ctx.tiptoe += dy * m;
    }
  }

  /**
   * A shoulder does not let the upper arm point far behind the back: the rib cage turns towards
   * the arm instead (the caller solves the arm again afterwards).
   */
  function relieveShoulder(side) {
    const c = J.SPINE3 * 4;
    const d = side.upperDir;
    qrot(Q, side.U * 4, d[0], d[1], d[2], V, 0);
    qrot(Q, c, 0, 0, 1, V, 3); // forward of the rib cage
    const back = Math.asin(clamp(-(V[0] * V[3] + V[1] * V[4] + V[2] * V[5]), -1, 1));
    const over = back - 0.85;
    if (over <= 0.01) return false;
    qrot(Q, c, 0, 1, 0, V, 6);
    qaxis(V[6], V[7], V[8], side.sx * Math.min(0.6, over * 1.1), TMP, 0);
    for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(TMP, 0, Q, j * 4, Q, j * 4);
    fkChain(rig, Q, P, J.SPINE2, J.HAND_R);
    return true;
  }

  function constrainHands(dt, pass) {
    const held = ctx.ballHeld;
    {
      // Second pass: the throwing hand last, so that nothing moves it off the ball afterwards.
      for (let n = 0; n < 2; n++) {
        const i = pass === 0 ? n : 1 - n;
        const a = ctx.att[i];
        const side = hands[i];
        const h = side.H * 3;
        if (a.on || a.w > 0) {
          if (pass === 0 && !a.on) {
            // Letting go: the hold fades (quickly after a throw, more softly when dribbling).
            a.w = ctx.snap ? 0 : Math.max(0, a.w - dt / (i === 1 ? 0.14 : a.wasSoft ? 0.1 : 0.05));
          } else if (pass === 0) {
            a.wasSoft = a.soft;
            // The grip slides around the ball instead of jumping from one hold to the next.
            if (!a.live && !ctx.snap) {
              // First contact: start from the way the hand is turned now, then roll onto the wanted grip.
              const fd0 = side.fingerDir, pn0 = side.palmNormal;
              qrot(Q, side.H * 4, -pn0[0], -pn0[1], -pn0[2], a.gs, 0);
              qrot(Q, side.H * 4, fd0[0], fd0[1], fd0[2], a.fs, 0);
            } else {
              const m = ctx.snap ? 1 : 1 - damp(0.045, dt);
              for (let c = 0; c < 3; c++) { a.gs[c] += (a.g[c] - a.gs[c]) * m; a.fs[c] += (a.f[c] - a.fs[c]) * m; }
            }
            // The throwing hand is on a held ball at once; the helping hand joins it in a few frames.
            a.w = ctx.snap || (held && !a.soft && i === 0) ? 1 : Math.min(1, a.w + dt / 0.08);
          }
          let gx = a.gs[0], gy = a.gs[1], gz = a.gs[2];
          let l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
          gx /= l; gy /= l; gz /= l;
          let fx = a.fs[0], fy = a.fs[1], fz = a.fs[2];
          let d = fx * gx + fy * gy + fz * gz;
          fx -= gx * d; fy -= gy * d; fz -= gz * d;
          l = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
          fx /= l; fy /= l; fz /= l;
          // The fingers lie on the ball along the line of the forearm as far as the wanted grip allows:
          // the hand wraps the ball from where the arm comes, the wrist is not broken to obey a direction.
          const e = side.L * 3;
          let ux = P[h] - P[e], uy = P[h + 1] - P[e + 1], uz = P[h + 2] - P[e + 2];
          d = ux * gx + uy * gy + uz * gz;
          ux -= gx * d; uy -= gy * d; uz -= gz * d;
          l = Math.sqrt(ux * ux + uy * uy + uz * uz);
          if (l > 0.3 * side.lowerLen) {
            const b = 0.62 / l;
            fx = fx * 0.38 + ux * b; fy = fy * 0.38 + uy * b; fz = fz * 0.38 + uz * b;
            l = Math.sqrt(fx * fx + fy * fy + fz * fz);
            if (l > 0.05) { fx /= l; fy /= l; fz /= l; } else { fx = ux * b / 0.62; fy = uy * b / 0.62; fz = uz * b / 0.62; }
          }
          const fd = side.fingerDir, pn = side.palmNormal;
          qalign(fd[0], fd[1], fd[2], pn[0], pn[1], pn[2], fx, fy, fz, -gx, -gy, -gz, TMP, 4);
          qrot(TMP, 4, side.palm[0], side.palm[1], side.palm[2], V, 0);
          let wx = a.c[0] + gx * (a.R + 0.003) - V[0], wy = a.c[1] + gy * (a.R + 0.003) - V[1], wz = a.c[2] + gz * (a.R + 0.003) - V[2];
          if (a.w < 1) {
            const w = smooth(a.w);
            if (pass === 0) { a.px = P[h]; a.py = P[h + 1]; a.pz = P[h + 2]; }
            wx = lerp(a.px, wx, w); wy = lerp(a.py, wy, w); wz = lerp(a.pz, wz, w);
            qnlerp(Q, side.H * 4, TMP, 4, w, TMP, 4);
          }
          TMP[20] = TMP[4]; TMP[21] = TMP[5]; TMP[22] = TMP[6]; TMP[23] = TMP[7];
          assist(side, wx, wy, wz, !a.soft && (pass === 0 || ctx.legs !== 'gait'));
          solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
          if (relieveShoulder(side)) solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
          TMP[4] = TMP[20]; TMP[5] = TMP[21]; TMP[6] = TMP[22]; TMP[7] = TMP[23];
          Q[side.H * 4] = TMP[4]; Q[side.H * 4 + 1] = TMP[5]; Q[side.H * 4 + 2] = TMP[6]; Q[side.H * 4 + 3] = TMP[7];
        } else if (a.goal) {
          if (pass === 0) { a.px = P[h]; a.py = P[h + 1]; a.pz = P[h + 2]; }
          const w = a.gw;
          const wx = lerp(a.px, a.gx, w), wy = lerp(a.py, a.gy, w), wz = lerp(a.pz, a.gz, w);
          if (w > 0.5) assist(side, wx, wy, wz, pass === 0 || ctx.legs !== 'gait');
          solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
        }
        if (pass === 1) {
          settleWrist(side, a);
          a.live = a.on;
        }
      }
    }
  }

  /**
   * Wrist anatomy: the turn of the hand about the forearm axis is made by the forearm (pronation,
   * supination), and what is left at the wrist is limited to what a wrist can bend.
   */
  function settleWrist(side, a) {
    const l = side.L * 4, h = side.H * 4;
    const d = side.lowerDir;
    qrot(Q, l, d[0], d[1], d[2], V, 0);
    qmulConjB(Q, h, Q, l, TMP, 0); // model-space rotation from the forearm frame to the hand frame
    const pr = TMP[0] * V[0] + TMP[1] * V[1] + TMP[2] * V[2];
    let tw = 2 * Math.atan2(pr, TMP[3]);
    if (tw > Math.PI) tw -= 2 * Math.PI; else if (tw < -Math.PI) tw += 2 * Math.PI;
    // Near half a turn the side is ambiguous: stay on the side of the previous frame, and never flip at once.
    if (tw - a.twRaw > Math.PI && tw - 2 * Math.PI > -3.9) tw -= 2 * Math.PI;
    else if (tw - a.twRaw < -Math.PI && tw + 2 * Math.PI < 3.9) tw += 2 * Math.PI;
    a.twRaw = tw;
    const want = clamp(tw * 0.9, -1.35, 1.35);
    a.tw = ctx.snap ? want : a.tw + (want - a.tw) * (1 - damp(0.035, ctx.dt));
    tw = a.tw;
    if (Math.abs(tw) > 1e-3) {
      qaxis(V[0], V[1], V[2], tw, TMP, 4);
      qmul(TMP, 4, Q, l, Q, l);
    }
    // What remains between forearm and hand.
    for (let round = 0; round < 2; round++) {
    qmulConjA(Q, l, Q, h, TMP, 0);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(TMP[3])));
    const max = 1.25;
    if (ang <= max) break;
    {
      qslerp(TMP, 0, ID, 0, 1 - max / ang, TMP, 0);
      qmul(Q, l, TMP, 0, TMP, 4);
      if (a.on && a.w >= 1) {
        // Keep the palm on the ball: the wrist moves with the corrected hand, the arm follows.
        qrot(TMP, 4, side.palm[0], side.palm[1], side.palm[2], V, 3);
        const pn = side.palmNormal;
        qrot(TMP, 4, -pn[0], -pn[1], -pn[2], V, 6); // where the palm now looks from
        const r = a.R + 0.003;
        const wx = a.c[0] + V[6] * r - V[3], wy = a.c[1] + V[7] * r - V[4], wz = a.c[2] + V[8] * r - V[5];
        solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
      }
      Q[h] = TMP[4]; Q[h + 1] = TMP[5]; Q[h + 2] = TMP[6]; Q[h + 3] = TMP[7];
    }
    }
  }

  function applyLook(dt) {
    // Gaze direction in the frame of the rib cage, limited to what a neck does.
    const h = J.HEAD * 3;
    const c = J.SPINE3 * 4;
    const dx = ctx.lookT[0] - P[h], dy = ctx.lookT[1] - (P[h + 1] + rig.eyeFromHead[1]), dz = ctx.lookT[2] - P[h + 2];
    TMP[8] = -Q[c]; TMP[9] = -Q[c + 1]; TMP[10] = -Q[c + 2]; TMP[11] = Q[c + 3];
    qrot(TMP, 8, dx, dy, dz, V, 0);
    let yaw = Math.atan2(V[0], V[2]);
    let pitch = -Math.atan2(V[1], Math.hypot(V[0], V[2]));
    let w = ctx.lookW;
    if (Math.abs(yaw) > 2.2) { yaw = 0; pitch = 0; w *= 0.5; } // behind: do not try
    yaw = clamp(yaw, -1.2, 1.2);
    pitch = clamp(pitch, -0.7, 0.75);
    if (ctx.snap) { lookS[0] = yaw; lookS[1] = 0; lookS[2] = pitch; lookS[3] = 0; lookS[4] = w; lookS[5] = 0; }
    yaw = spring(lookS, 0, yaw, 0.07, dt);
    pitch = spring(lookS, 2, pitch, 0.07, dt);
    w = clamp01(spring(lookS, 4, w, 0.08, dt));
    if (w < 0.004) return;
    qeuler(yaw, pitch, 0, TMP, 12);
    qmul(Q, c, TMP, 12, TMP, 12); // wanted head orientation
    qnlerp(Q, c, TMP, 12, 0.42, TMP, 16); // the neck does part of it
    qnlerp(Q, J.NECK * 4, TMP, 16, w, Q, J.NECK * 4);
    qnlerp(Q, J.HEAD * 4, TMP, 12, w, Q, J.HEAD * 4);
    fkChain(rig, Q, P, J.HEAD, J.HEAD);
  }

  function toLocal() {
    local[0] = Q[0]; local[1] = Q[1]; local[2] = Q[2]; local[3] = Q[3];
    for (let j = 1; j < NB; j++) qmulConjA(Q, PARENT[j] * 4, Q, j * 4, local, j * 4);
  }

  function fromLocal() {
    Q[0] = local[0]; Q[1] = local[1]; Q[2] = local[2]; Q[3] = local[3];
    for (let j = 1; j < NB; j++) qmul(Q, PARENT[j] * 4, local, j * 4, Q, j * 4);
  }

  function inertialise(dt, change) {
    if (change > 0 && started) {
      // New difference between what was shown and what the layers now ask for.
      for (let j = 0; j < NB; j++) qmulConjB(prevLocal, j * 4, local, j * 4, offQ, j * 4);
      offHip[0] = prevHip[0] - hip[0]; offHip[1] = prevHip[1] - hip[1]; offHip[2] = prevHip[2] - hip[2];
      offT = 0; offDur = change;
    } else {
      offT += dt;
    }
    if (offT >= offDur) return;
    const w = 1 - smoother(offT / offDur);
    for (let j = 0; j < NB; j++) {
      qslerp(ID, 0, offQ, j * 4, w, TMP, 0);
      qmul(TMP, 0, local, j * 4, local, j * 4);
    }
    hip[0] += offHip[0] * w; hip[1] += offHip[1] * w; hip[2] += offHip[2] * w;
    fromLocal();
  }

  /**
   * Applies a snapshot and advances the animation.
   * @param {object} p PlayerSnap
   * @param {object} ball BallSnap (may be null)
   * @param {number} dt seconds, >= 0
   */
  function update(p, ball, dt) {
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    if (started && Math.hypot(p.x - world.x, p.z - world.z) > 2.5) reset();
    ctx.snap = !started;
    ctx.p = p; ctx.dt = dt;
    ctx.time += dt;
    world.x = p.x; world.y = p.y > 0 ? p.y : 0; world.z = p.z;
    world.yaw = Math.PI / 2 - p.facing;
    world.cos = Math.cos(world.yaw); world.sin = Math.sin(world.yaw);
    const speed = Math.hypot(p.vx, p.vz);
    const st = p.stance;
    if (!started) { vel[0] = vel[4] = p.vx; vel[2] = vel[6] = p.vz; vel[1] = vel[3] = vel[5] = vel[7] = 0; }
    spring(vel, 0, p.vx, 0.04, dt); spring(vel, 2, p.vz, 0.04, dt);
    spring(vel, 4, p.vx, 0.14, dt); spring(vel, 6, p.vz, 0.14, dt);
    const air = AIR[st] === 1 || world.y > 1e-4;
    // Gait clock: the simulation's when it is in the snapshot, otherwise the same clock integrated here.
    if (typeof p.gaitPhase === 'number' && p.gaitPhase === p.gaitPhase) ctx.phase = p.gaitPhase;
    else if (!air) ctx.phase = advanceGait(ctx.phase, speed, k, dt);
    const cadence = stepCadence(speed, k);
    ctx.period = cadence > 0 ? 2 / cadence : 0;
    ctx.speed = speed; ctx.air = air;
    // Ground velocity in model space (x = left, z = forward).
    ctx.mvx = vel[0] * world.cos - vel[2] * world.sin;
    ctx.mvz = vel[0] * world.sin + vel[2] * world.cos;
    ctx.rawVx = p.vx * world.cos - p.vz * world.sin;
    // Mostly sideways: shuffle steps (with some hysteresis, and a short blend when the style changes).
    const sideways = Math.abs(ctx.mvx) / (Math.hypot(ctx.mvx, ctx.mvz) + 1e-6);
    const shuffle = speed > 0.3 && sideways > (ctx.shuffle ? 0.6 : 0.78);
    let change = 0;
    if (shuffle !== ctx.shuffle) { ctx.shuffle = shuffle; change = 0.18; }
    ctx.toModel(p.aimX, p.aimY, p.aimZ, ctx.aim, 0);
    // The ball: is it in this player's hands (also true at the tick of the release)?
    let held = false;
    if (ball) {
      ctx.ballR = ball.radius || 0.09;
      ctx.toModel(ball.x, ball.y, ball.z, ctx.bm, 0);
      held = !!p.hasBall && (ball.holder === p.id || ball.holder === undefined);
      if (!held && p.arm === 'throw') {
        heldBallTarget(p, ctx.ballR, HB);
        const ks = (p.height || rig.height) / 1.8;
        const dx = ctx.bm[0] + HB[2] * ks, dy = ctx.bm[1] - HB[1] * ks, dz = ctx.bm[2] - HB[0] * ks;
        held = dx * dx + dy * dy + dz * dz < 0.05 * 0.05;
      }
    }
    ctx.ballHeld = held;
    // Progress of the throw (drives the legs of the jump shot).
    if (p.arm === 'throw') {
      const tim = TIMING.throw[p.throwKind] || TIMING.throw.over;
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      ctx.throwS = clamp01(p.armT / (tim.release * dur));
      ctx.throwF = clamp01((p.armT - tim.release * dur) / (dur * (1 - tim.release)));
    } else if (p.arm === 'windup' || st !== 'jump') { ctx.throwS = 0; ctx.throwF = 0; }
    ctx.stanceChanged = st !== lastStance;
    ctx.hipDrop = 0;
    for (const a of ctx.att) { a.on = false; a.goal = false; a.soft = false; }
    feet[0].goal = false; feet[1].goal = false;
    const fg = ctx.fingerGoal;
    const relaxed = 0.24 + 0.24 * clamp01(speed / 4);
    fg[0] = fg[3] = relaxed; fg[1] = fg[4] = 0.1; fg[2] = fg[5] = 0.3;
    // Eyes: on the ball when it is in front, otherwise ahead.
    if (ball && !held && ctx.bm[2] > -0.5) ctx.look(ctx.bm[0], ctx.bm[1], ctx.bm[2], opts.role === 'GK' ? 1 : 0.75);
    else ctx.lookAhead(0.6);

    // 1. Stance layer.
    stances.evaluate(dt);
    const gait = ctx.legs === 'gait';
    if (gait) {
      // Lean into the acceleration (from the slow velocity filter, so bumps of one tick do not show).
      const ax = vel[5] * world.cos - vel[7] * world.sin;
      const az = vel[5] * world.sin + vel[7] * world.cos;
      const pitch = clamp(az * 0.022, -0.16, 0.2);
      const roll = clamp(-ax * 0.02, -0.16, 0.16);
      // Breathing and a slow shift of the weight while standing.
      const still = 1 - base.move;
      const breath = 0.012 * Math.sin(ctx.time * 1.9 + seed);
      qeuler(0, pitch + breath, roll, TMP, 0);
      for (let j = 0; j <= J.HAND_R; j++) qmul(TMP, 0, Q, j * 4, Q, j * 4);
      hip[2] += pitch * rig.hipHeight * 0.35 + still * 0.006 * k * Math.sin(ctx.time * 0.83 + seed * 2);
      hip[0] += -roll * rig.hipHeight * 0.35 + still * 0.012 * k * Math.sin(ctx.time * 0.61 + seed);
      if (st === 'gkReady') ctx.hipDrop += still * 0.012 * k * (1 + Math.sin(ctx.time * 8.5));
      // Landing: the legs give, then push back.
      if (lastLegs !== 'gait' && lastStance === 'jump') { landT = 0; landA = clamp(-lastVy / 3.2, 0.3, 1.2) * 0.085 * k; }
      if (landT < 0.6) { const u = landT / 0.075; ctx.hipDrop += landA * u * Math.exp(1 - u); landT += dt; }
    }
    lastVy = p.vy || 0;
    fk(rig, Q, hip, P);

    // 2. Arm layer.
    upper.evaluate();
    hip[1] -= ctx.hipDrop;

    // 3. Inertialisation of the changes of state.
    if (st !== lastStance) change = blendTime(lastStance, st, false);
    if (lastHeld && !held && change === 0) change = 0.07; // release: the arm keeps its line
    if (p.arm !== lastArm || (p.throwKind !== lastKind && (p.arm === 'windup' || p.arm === 'throw'))) {
      const b = blendTime(lastArm, p.arm, true);
      change = change > 0 ? Math.min(change, b) : b;
    }
    toLocal();
    inertialise(dt, change);
    fk(rig, Q, hip, P);

    // 4. Constraints.
    ctx.tiptoe = 0;
    constrainHands(dt, 0);
    if (gait) plantFeet(dt, speed);
    else { feet[0].pinned = false; feet[1].pinned = false; }
    solveLegs(gait);
    constrainHands(dt, 1);
    applyLook(dt);
    toLocal();
    pelvis[0] = P[0]; pelvis[1] = P[1]; pelvis[2] = P[2];

    // 5. Fingers, in left / right order.
    const m = ctx.snap ? 1 : 1 - damp(0.04, dt);
    for (let i = 0; i < 2; i++) {
      const o = hands[i] === rig.L ? 0 : 3;
      for (let c = 0; c < 3; c++) fingers[o + c] += (fg[i * 3 + c] - fingers[o + c]) * m;
    }

    prevLocal.set(local);
    prevHip[0] = hip[0]; prevHip[1] = hip[1]; prevHip[2] = hip[2];
    const wr = T.H * 3;
    ctx.wristPrev[0] = P[wr]; ctx.wristPrev[1] = P[wr + 1]; ctx.wristPrev[2] = P[wr + 2];
    lastStance = st; lastArm = p.arm; lastKind = p.throwKind; lastLegs = ctx.legs; lastHeld = held;
    started = true;
  }

  /** Forgets every continuity state (after a teleport or when the athlete is re-used). */
  function reset() {
    started = false;
    offT = 1; offDur = 0;
    landT = 9;
    for (const f of feet) { f.pinned = false; f.rel = 1; f.goal = false; f.hadGoal = false; f.force = false; }
    for (const a of ctx.att) { a.live = false; a.w = 0; }
    lastStance = ''; lastArm = ''; lastKind = ''; lastLegs = 'gait';
  }

  return {
    rig, Q, P, hip, local, pelvis, world, feet, fingers, ctx,
    update,
    reset,
    /** Model-space point just above the head. */
    headTop(out, o) {
      qrot(Q, J.HEAD * 4, 0, rig.height - rig.headY + 0.14, 0, out, o);
      out[o] += P[J.HEAD * 3]; out[o + 1] += P[J.HEAD * 3 + 1]; out[o + 2] += P[J.HEAD * 3 + 2];
    },
    /** Model-space contact point of the palm of a hand (0 = throwing hand, 1 = the other). */
    palmPoint(i, out, o) {
      const side = hands[i];
      qrot(Q, side.H * 4, side.palm[0], side.palm[1], side.palm[2], out, o);
      out[o] += P[side.H * 3]; out[o + 1] += P[side.H * 3 + 1]; out[o + 2] += P[side.H * 3 + 2];
    },
    get phase() { return ctx.phase; },
    /** Development: shows a raw library clip on this body (no control layer at all). */
    showClip(clip, t, mirror = false, travel = false) {
      sampler.sample(clip, t, Q, hip, mirror);
      if (!travel) { hip[0] = 0; hip[2] = 0; }
      fk(rig, Q, hip, P);
      toLocal();
      pelvis[0] = P[0]; pelvis[1] = P[1]; pelvis[2] = P[2];
    },
  };
}
