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
//   6. pop filter and constraints again on what is shown (settle.js)
import { NB, PARENT, J, fk, fkChain } from './rig.js';
import { createLocomotion } from './locomotion.js';
import { createStances } from './stances.js';
import { createUpper } from './upper.js';
import { solveLimb } from './ik.js';
import { createArms } from './arms.js';
import { createSettle } from './settle.js';
import { qmul, qmulConjA, qmulConjB, qrot, qeuler, qnlerp, qslerp, spring, clamp, clamp01, smooth, smoother, lerp, damp } from './math.js';
import { stepCadence, advanceGait, heldBallTarget, GAIT_MIN_SPEED } from '../../../sim/body.js';
import { TIMING } from '../../../sim/contracts.js';

const TMP = new Float64Array(24);
const V = new Float64Array(16);
const ID = new Float64Array([0, 0, 0, 1]);
const HB = [0, 0, 0];
const AIR = { jump: 1, dive: 1, down: 1 };
// Furthest a hand on the ball or on a collider may take the hips of a standing or running body from
// where the stance puts them, horizontally (reference metres).
const HIP_REACH = 0.35;
// How fast the back foot of a body that rises onto the front leg is drawn in over the floor, on top of the
// speed of the body (m/s, reference).
const DRAG_SPEED = 3;
// A free foot whose place changes its speed by more than this in one frame of 1/60 s (m/s) has not moved: its place was
// changed. (A running foot changes its speed by 5 m/s in such a frame, and by twice that in a frame twice as long.)
const FOOT_JUMP = 7;
// Fastest travel of a free foot against its body at a stand, m/s (a runner's foot swings forward at about 1.5 times the speed of the run)
const FOOT_SWING = 4;
// The guard works on a body that stands or nearly so. (On a defender who ran at 4.6 m/s it took the quick steps for
// jumps and held a foot back: both feet were 27 cm up for two frames.) The speed is the one the body really has,
// from where it was a frame ago, and the foot is judged against the body as it really moved: the simulation
// can move a player without saying so in his velocity (a push, a line), and a foot that follows its body then
// has not jumped anywhere.
const FOOT_GUARD_SPEED = 2.5;

// Seconds over which the difference to the previous pose fades after a change of state.
function blendTime(from, to, isArm) {
  if (isArm) {
    if (to === 'throw') return 0.05;
    if (to === 'reach') return 0.12;
    if (to === 'block') return 0.2;
    if (to === 'catch') return 0.12;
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
  const loco = createLocomotion(sampler, rig, { seed: opts.seed || 0 });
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
  const feet = [0, 1].map(() => ({ pinned: false, wx: 0, wz: 0, yaw: 0, rel: 1, relDur: 0.12, ox: 0, oz: 0, lift: 0, x: 0, y: 0, z: 0, lwx: 0, lwz: 0, lwy: 0, oy: 0, oyT: 0, keep: 0, goal: false, hadGoal: false, solve: false, hold: false, force: false, gw: 0, gx: 0, gy: 0, gz: 0, tv: false, tx: 0, tz: 0, tvx: 0, tvz: 0 }));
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
  // Look-at: yaw, pitch (chest space) and weight, each with a velocity; how firmly the head is held on its target (0..1).
  const lookS = new Float64Array(6);
  let lockW = 0;
  // Safety net against pops (see smooth.js) and the constraints it must not undo.
  const mk = () => ({ on: false, live: false, w: 0, R: 0.09, c: new Float64Array(3), g: new Float64Array(3), f: new Float64Array(3), gs: new Float64Array(3), fs: new Float64Array(3), goal: false, gw: 0, gx: 0, gy: 0, gz: 0, px: 0, py: 0, pz: 0, soft: false, light: false, wasSoft: false, tw: 0, tw0: 0, twF: -1, twRaw: 0, rq: new Float64Array(4), rv: false, pole: false, qx: 0, qy: 0, qz: 0, late: false, aim: false });

  const ctx = {
    rig, Q, P, hip, base, T, O, tx: T.sx, seed,
    p: null, dt: 0, frame: 0, time: (seed * 1.618) % 7, phase: (seed * 0.37) % 1, period: 0,
    speed: 0, mvx: 0, mvz: 0, rawVx: 0, shuffle: false, air: false, snap: true, stanceChanged: false,
    ballHeld: false, live: false, ballR: 0.09, bm: new Float64Array(3), aim: new Float64Array(3),
    att: [mk(), mk()], fingerGoal: new Float64Array(6), hipDrop: 0, tiptoe: 0, rise: 0, need: new Float64Array(4), throwS: 0, throwF: 0, legs: 'gait',
    lookT: new Float64Array(3), lookW: 0, lookLock: false, wristPrev: new Float64Array(3), wristVel: new Float64Array(3), wristEnd: new Float64Array(6), handEnd: new Float64Array([0, 0, 0, 1]), hingeEnd: new Float64Array(3),
    look(x, y, z, w) { ctx.lookT[0] = x; ctx.lookT[1] = y; ctx.lookT[2] = z; ctx.lookW = w; },
    lookAhead(w) { ctx.lookT[0] = 0; ctx.lookT[1] = rig.eyeY; ctx.lookT[2] = 8; ctx.lookW = w; },
    toModel(wx, wy, wz, out, o) {
      const dx = wx - world.x, dz = wz - world.z;
      out[o] = dx * world.cos - dz * world.sin; out[o + 1] = wy - world.y; out[o + 2] = dx * world.sin + dz * world.cos;
    },
    /**
     * The wrist of hand i (0 = throwing hand, 1 = the other) must be at this model-space point. With `aim` the hand
     * is turned as the arm layer turned it, whatever the constraints do to the elbow (otherwise it turns with the forearm).
     */
    wristGoal(i, x, y, z, w, aim) { const a = ctx.att[i]; a.goal = true; a.point = false; a.aim = !!aim; a.gw = w; a.gx = x; a.gy = y; a.gz = z; },
    /** The middle of hand i must be at this model-space point (a collider of the simulation), however the hand is turned. */
    handGoal(i, x, y, z, w) { const a = ctx.att[i]; a.goal = true; a.point = true; a.gw = w; a.gx = x; a.gy = y; a.gz = z; },
    /**
     * The ankle of foot f (0 = left, 1 = right) must be at this model-space point. With `stays` the place is on
     * the floor and the foot is left standing there when the goal ends (the stride of a thrower): it steps
     * home from there as a standing foot does, it is not slid back.
     */
    footGoal(f, x, y, z, w, stays) { const ft = feet[f]; ft.goal = true; ft.stays = !!stays; ft.gw = w; ft.gx = x; ft.gy = y; ft.gz = z; },
  };
  const stances = createStances(ctx, sampler, loco);
  const upper = createUpper(ctx);
  const arms = createArms(ctx, hands);
  const constrainHands = arms.constrain;
  let started = false;
  let lastStance = '', lastArm = '', lastKind = '', lastLegs = 'gait';
  let lastArmT = 0;
  let landT = 9, landA = 0, fallVy = 0, lastHeld = false, lastDrop = 0;
  // Velocity of the root as it really moved over the last frame (world x, z), and its speed.
  let realVx = 0, realVz = 0, realSpeed = 0, lastX = 0, lastZ = 0;
  const upS = new Float64Array(2); // how upright the ball carrier runs

  const toModelX = (wx, wz) => (wx - world.x) * world.cos - (wz - world.z) * world.sin;
  const toModelZ = (wx, wz) => (wx - world.x) * world.sin + (wz - world.z) * world.cos;
  const toWorldX = (mx, mz) => world.x + mx * world.cos + mz * world.sin;
  const toWorldZ = (mx, mz) => world.z - mx * world.sin + mz * world.cos;

  function plantFeet(dt, speed, restyle) {
    const ball = base.ball;
    // (a change between running and side steps gives both feet new places at once, as a landing does)
    const fromAir = lastLegs !== 'gait' || restyle;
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
      // (back: the foot was not where the gait had it in the last frame)
      const back = fromAir || (ft.hadGoal && !ft.goal);
      if (back && !fromAir && ft.stood && started) {
        // The end of a thrower's stride: the foot stands where the stride had it.
        ft.pinned = true; ft.wx = ft.lwx; ft.wz = ft.lwz; ft.yaw = world.yaw; ft.rel = 1; ft.lift = 0; ft.force = false;
        ft.oy = ft.lwy - Math.max(ty, side.ballY - 0.004); ft.oyT = 0;
      } else if (back) {
        // Coming back to the floor (landing, end of a leg save): the foot moves to its place, it does not jump there.
        ft.pinned = false; ft.rel = 0; ft.relDur = 0.14; ft.lift = 0;
        ft.ox = ft.lwx - twx; ft.oz = ft.lwz - twz;
        // (and from the height it has: the gait may have this foot high in its swing at that moment)
        ft.oy = started ? ft.lwy - Math.max(ty, side.ballY - 0.004) : 0; ft.oyT = 0;
      }
      if (ft.pinned && want && speed < GAIT_MIN_SPEED) {
        // Standing: take a small step when the body has drifted or turned away from the planted foot.
        const other = feet[1 - f];
        const err = Math.hypot(ft.wx - twx, ft.wz - twz);
        // (the simulation keeps the facing in [-pi, pi]: a player who faces -X crosses the seam all the time)
        let turn = world.yaw - ft.yaw;
        turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
        if ((err > 0.14 * k || Math.abs(turn) > 0.6) && other.pinned && other.rel >= 1) { want = false; ft.lift = 0.045 * k; ft.relDur = 0.26; }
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
        if (started && !back && dt > 0 && ft.tv && speed < FOOT_GUARD_SPEED && realSpeed < FOOT_GUARD_SPEED) {
          // The place the gait gives a free foot can change at once (a runner who stops: the foot that swings is
          // given its standing place, 25 cm away, in one frame). The foot then goes there as a step does.
          const m1 = ft.rel < 1 ? 1 - smooth(Math.min(1, ft.rel + dt / ft.relDur)) : 0;
          const nx = twx + ft.ox * m1, nz = twz + ft.oz * m1;
          // (velocity of the foot under its body)
          const vx = (nx - ft.tx) / dt - realVx, vz = (nz - ft.tz) / dt - realVz;
          const jumped = Math.hypot(vx - ft.tvx, vz - ft.tvz) > FOOT_JUMP * Math.max(1, dt * 60);
          // Nor does a free foot travel faster under its body than a leg swings. (Under the body as it really
          // moves: judged against the velocity the simulation reported, the feet of a player it slid along at
          // 4.5 m/s were held back in every frame and never arrived. That was the flying pose.)
          const fast = Math.hypot(vx, vz) > FOOT_SWING + 1.7 * speed;
          if (jumped || fast) {
            ft.rel = 0; ft.ox = ft.tx - twx; ft.oz = ft.tz - twz;
            ft.relDur = clamp(Math.hypot(ft.ox, ft.oz) / 2.5, 0.1, 0.2);
            ft.lift = Math.max(ft.lift, 0.02 * k); ft.force = true;
          }
        }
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
      if (!started) { ft.pinned = want; ft.wx = twx; ft.wz = twz; ft.yaw = world.yaw; ft.rel = 1; wx = twx; wz = twz; }
      if (dt > 0) {
        // (A foot that was given a new place in this frame left from where it was shown: its velocity is known,
        // and the guard above holds in the next frame too. Without it a second change of place, a frame after
        // the first, went through: a foot 40 cm away in one frame when a defender's side steps became a run.)
        const px = back ? ft.lwx : ft.tx, pz = back ? ft.lwz : ft.tz;
        ft.tv = started && !ft.goal; ft.tvx = (wx - px) / dt - realVx; ft.tvz = (wz - pz) / dt - realVz;
      }
      ft.tx = wx; ft.tz = wz;
      ft.x = toModelX(wx, wz);
      ft.z = toModelZ(wx, wz);
      ft.y = Math.max(ty + lift, side.ballY - 0.004);
      if (ft.oy !== 0) {
        // (a foot that is planted at once still comes down onto its place, it is not put there)
        ft.oyT += dt / 0.13;
        if (ft.oyT >= 1) ft.oy = 0;
        else ft.y = Math.max(ft.y + ft.oy * (1 - smooth(ft.oyT)), side.ballY - 0.004);
      }
      // A leg save on the run: the body is on the other leg while a foot is out at the ball, that foot stays down.
      // It stays down until the foot of the save is back under the body, and then leaves the floor as a foot
      // does. (Let go in the frame the save ended, it was put at the height the stride had it at, half a metre
      // up in one frame, while the other foot was still out: a goalkeeper off the floor for a few frames.)
      const other = feet[1 - f];
      if (ft.goal) ft.keep = 0;
      else if (other.goal) ft.keep = Math.min(1, ft.keep + dt / 0.1); // (it comes down as the other foot goes out)
      else if (ft.keep > 0 && !(other.hadGoal || other.oy !== 0)) ft.keep = Math.max(0, ft.keep - dt / 0.14);
      if (ft.keep > 0) ft.y = lerp(ft.y, Math.min(ft.y, side.ballY + 0.02 * k), smooth(ft.keep));
    }
  }

  /** The back foot of a thrower follows on its toes: its place moves towards the body as far as the leg needs. */
  function dragBackFoot(drop) {
    const f = feet[0].z < feet[1].z ? 0 : 1;
    const ft = feet[f];
    const side = sides[f];
    if (ft.goal) return;
    const h = side.TH * 3;
    const dx = V[6 + f * 3] - P[h], dz = V[8 + f * 3] - P[h + 2], dy = P[h + 1] - drop - V[7 + f * 3];
    const max = rig.legLen * 0.985;
    const horiz = Math.hypot(dx, dz);
    const fit = Math.sqrt(Math.max(0, max * max - dy * dy));
    if (horiz <= fit || horiz < 1e-6) return;
    const kk = fit / horiz;
    let mx = dx * (kk - 1), mz = dz * (kk - 1);
    // A foot that is drawn in travels: at most the speed of the body and a quick gather step on top, never
    // the whole way in one frame. (A blocker on the move whose arms went up had the far foot taken 35 to
    // 47 cm under the hips at once, the frame the other foot stopped asking the hips to stay low.)
    const m = Math.hypot(mx, mz), most = (ctx.speed + DRAG_SPEED) * k * ctx.dt;
    if (m > most && !ctx.snap) { mx *= most / m; mz *= most / m; }
    V[6 + f * 3] += mx; V[8 + f * 3] += mz;
    ft.x += mx; ft.z += mz;
    if (ft.pinned) { ft.wx = toWorldX(ft.x, ft.z); ft.wz = toWorldZ(ft.x, ft.z); }
    ft.solve = true;
  }

  function solveLegs(gait, maxDrop) {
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
      // (hold: the place is game truth, a step on the floor or a collider, and is kept through the pop filter)
      ft.hold = gait || ft.goal;
      if (!gait) continue;
      // The pelvis comes down rather than letting the knee lock or the foot leave its place.
      const h = side.TH * 3;
      const dx = ax - P[h], dz = az - P[h + 2], dy = P[h + 1] - ay;
      const max = rig.legLen * 0.985;
      const horiz = dx * dx + dz * dz;
      if (!ft.goal && horiz + dy * dy > max * max) {
        let need = dy - Math.sqrt(Math.max(0, max * max - horiz));
        // A thrower who rises onto the front leg drags the back foot along instead of staying low.
        if (ctx.rise > 0 && ft.z < feet[1 - f].z) need *= 1 - ctx.rise;
        if (need > drop) drop = need;
      }
    }
    if (gait && ctx.rise > 0 && drop <= maxDrop) dragBackFoot(drop);
    if (drop > maxDrop) drop = maxDrop;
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
    lastDrop = drop;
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
      ft.lwx = toWorldX(P[o], P[o + 2]); ft.lwz = toWorldZ(P[o], P[o + 2]); ft.lwy = P[o + 1];
      ft.hadGoal = ft.goal; ft.stood = ft.goal && ft.stays;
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
    if (ctx.snap) { lookS[0] = yaw; lookS[1] = 0; lookS[2] = pitch; lookS[3] = 0; lookS[4] = w; lookS[5] = 0; lockW = 0; }
    // A thrower keeps the eyes on the target while the trunk whips round under the head (the chest turns 90
    // degrees in 0.15 s): there the head is held in space. (The spring below works in the frame of the rib
    // cage, which suits a body that turns slowly; in a throw the head lagged 45 degrees behind and looked at
    // the floor at the release.)
    lockW = ctx.lookLock ? Math.min(1, lockW + dt / 0.1) : Math.max(0, lockW - dt / 0.2);
    const hold = smooth(lockW);
    const sy = spring(lookS, 0, yaw, 0.07, dt), sp = spring(lookS, 2, pitch, 0.07, dt);
    yaw = lerp(sy, yaw, hold);
    pitch = lerp(sp, pitch, hold);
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
      // An arm whose hand is held on the ball before and after the change is placed by that constraint, not by
      // the layers: what it showed differs from what they ask by the work of the constraint, which is done
      // again on the new pose. (Adding it twice made the hand turn round the ball and back in two frames at
      // the start of a throw.)
      for (let i = 0; i < 2; i++) {
        const a = ctx.att[i];
        if (!(a.live && a.on && a.w >= 1 && !a.soft)) continue;
        for (const j of [hands[i].U, hands[i].L, hands[i].H]) { offQ[j * 4] = offQ[j * 4 + 1] = offQ[j * 4 + 2] = 0; offQ[j * 4 + 3] = 1; }
      }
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

  // How firmly a hand must be where the constraints put it (1: exactly, the ball or a collider is there).
  const settle = createSettle({ rig, Q, P, hip, local, feet, sides, hands, ctx, world, toLocal, fromLocal, toWorldX, toWorldZ });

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
    if (started && dt > 0) { realVx = (p.x - lastX) / dt; realVz = (p.z - lastZ) / dt; } else { realVx = p.vx; realVz = p.vz; }
    realSpeed = Math.hypot(realVx, realVz);
    lastX = p.x; lastZ = p.z;
    ctx.snap = !started;
    ctx.p = p; ctx.dt = dt; ctx.frame++;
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
    // (as in the simulation, the clock starts again at a landing on the foot opposite the throwing arm)
    else if (!air) ctx.phase = ctx.air && started ? (p.hand === 'L' ? 0.5 : 0) : advanceGait(ctx.phase, speed, k, dt);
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
    const restyle = shuffle !== ctx.shuffle && started;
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
    // Play is on: standing players are ready to receive; play stopped: they relax.
    ctx.live = !!ball && ball.state !== 'dead';
    // Progress of the throw (drives the legs of the jump shot).
    if (p.arm === 'throw') {
      const tim = TIMING.throw[p.throwKind] || TIMING.throw.over;
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      ctx.throwS = clamp01(p.armT / (tim.release * dur));
      ctx.throwF = clamp01((p.armT - tim.release * dur) / (dur * (1 - tim.release)));
    } else if (p.arm === 'windup' || st !== 'jump') { ctx.throwS = 0; ctx.throwF = 0; }
    ctx.stanceChanged = st !== lastStance;
    ctx.hipDrop = 0;
    for (const a of ctx.att) { a.on = false; a.goal = false; a.aim = false; a.soft = false; a.light = false; a.pole = false; }
    feet[0].goal = false; feet[1].goal = false;
    const fg = ctx.fingerGoal;
    const relaxed = 0.24 + 0.24 * clamp01(speed / 4);
    fg[0] = fg[3] = relaxed; fg[1] = fg[4] = 0.1; fg[2] = fg[5] = 0.3;
    // Eyes: on the ball when it is in front, otherwise ahead.
    if (ball && !held && ctx.bm[2] > -0.5) ctx.look(ctx.bm[0], ctx.bm[1], ctx.bm[2], opts.role === 'GK' ? 1 : 0.75);
    else ctx.lookAhead(0.6);
    ctx.lookLock = false;

    // 1. Stance layer.
    stances.evaluate(dt);
    const gait = ctx.legs === 'gait';
    if (gait) {
      // Lean into the acceleration (from the slow velocity filter, so bumps of one tick do not show).
      const ax = vel[5] * world.cos - vel[7] * world.sin;
      const az = vel[5] * world.sin + vel[7] * world.cos;
      const pitch = clamp(az * 0.022, -0.16, 0.2);
      const roll = clamp(-ax * 0.02, -0.16, 0.16);
      // A player with the ball runs more upright than a sprinter: head up, the ball in front of the chest.
      if (ctx.snap) { upS[0] = p.hasBall ? 1 : 0; upS[1] = 0; }
      const up = clamp01(spring(upS, 0, p.hasBall ? 1 : 0, 0.12, dt));
      qrot(Q, 0, 0, 1, 0, V, 0);
      const upright = up * clamp(Math.atan2(V[2], V[1]) - 0.16, 0, 0.6) * 0.7;
      // Breathing and a slow shift of the weight while standing.
      const still = 1 - base.move;
      const breath = 0.012 * Math.sin(ctx.time * 1.9 + seed);
      qeuler(0, pitch + breath - upright, roll, TMP, 0);
      for (let j = 0; j <= J.HAND_R; j++) qmul(TMP, 0, Q, j * 4, Q, j * 4);
      hip[2] += pitch * rig.hipHeight * 0.35 + still * 0.006 * k * Math.sin(ctx.time * 0.83 + seed * 2);
      hip[0] += -roll * rig.hipHeight * 0.35 + still * 0.012 * k * Math.sin(ctx.time * 0.61 + seed);
      if (st === 'gkReady') ctx.hipDrop += still * 0.012 * k * (1 + Math.sin(ctx.time * 8.5));
      // Landing: the hips go on down at the speed of the fall, the legs give (about 10 cm for a jump shot, in a
      // tenth of a second), then push back.
      if (lastLegs !== 'gait' && lastStance === 'jump') { landT = 0; landA = clamp(-fallVy / 3.2, 0.3, 1.2) * 0.11 * k; }
      // (a blocker comes down with the arms still up at full stretch: the legs give less, the hands stay on their points)
      if (landT < 0.7) { const u = landT / 0.1; ctx.hipDrop += landA * u * Math.exp(1 - u) * (p.arm === 'block' ? 0.3 : 1); landT += dt; }
    }
    // (the speed of the fall is the last one the body had in the air: the simulation may put it on the floor, at
    // rest, a tick before it says that the jump is over, and the legs then gave 2.5 cm, for any jump)
    if ((p.y || 0) > 0.005) fallVy = p.vy || 0; else if (st !== 'jump') fallVy = 0;
    fk(rig, Q, hip, P);

    // 2. Arm layer.
    ctx.rise = 0;
    upper.evaluate();
    hip[1] -= ctx.hipDrop;

    // 3. Inertialisation of the changes of state.
    if (st !== lastStance) change = blendTime(lastStance, st, false);
    // Release: the arm keeps its line. (Not in an over-arm throw, whose follow-through goes on from the place and
    // the speed the hand had: blending from the last pose held the whole body still for one frame, the hand
    // stopped dead behind the ball it had just thrown.)
    if (lastHeld && !held && change === 0 && !(p.arm === 'throw' && p.throwKind === 'over')) change = 0.07;
    // (The swing of an over-arm throw starts from the cocked pose of its wind-up, by construction: nothing to
    // blend. Blending held the whole body in the last pose of the wind-up for one frame, which shows now that
    // the body of a thrower on the floor moves through that moment.)
    const swing = lastArm === 'windup' && p.arm === 'throw' && p.throwKind === 'over' && lastKind === 'over' && lastArmT >= TIMING.windup;
    if ((p.arm !== lastArm && !swing) || (p.throwKind !== lastKind && (p.arm === 'windup' || p.arm === 'throw'))) {
      const b = blendTime(lastArm, p.arm, true);
      change = change > 0 ? Math.min(change, b) : b;
    }
    toLocal();
    inertialise(dt, change);
    fk(rig, Q, hip, P);

    // 4. Constraints.
    ctx.tiptoe = 0.07 * k * ctx.rise;
    const hx0 = hip[0], hy0 = hip[1], hz0 = hip[2];
    constrainHands(dt, 0);
    let lifted = 0;
    if (gait) {
      // The body is where the simulation has it, on its feet: a hand that must be somewhere may take the
      // hips a short way along (a lunge, a stretch), never away from the place, and whatever it lifted
      // them by the legs take back (solveLegs) as far as it takes for the feet to stay on the floor.
      const ox = hip[0] - hx0, oz = hip[2] - hz0;
      const o = Math.hypot(ox, oz), max = HIP_REACH * k;
      if (o > max) {
        const cx = ox * (max / o - 1), cz = oz * (max / o - 1);
        hip[0] += cx; hip[2] += cz;
        for (let j = 0; j < NB; j++) { P[j * 3] += cx; P[j * 3 + 2] += cz; }
      }
      lifted = Math.max(0, hip[1] - hy0);
      plantFeet(dt, speed, restyle);
    } else { feet[0].pinned = false; feet[1].pinned = false; }
    solveLegs(gait, 0.22 * k + lifted);
    ctx.need[3] = 0;
    constrainHands(dt, 1);
    if (gait && ctx.need[3] > 0.003) {
      // A hand cannot stay on the ball from where the hips are (they sank for a long stride, or the
      // ball is at arm's length): the hand wins, the hips go after it and the far foot gives a little.
      const m = 0.08 * k;
      const nx = clamp(ctx.need[0], -m, m), ny = clamp(ctx.need[1], -m, Math.max(0, lastDrop)), nz = clamp(ctx.need[2], -m, m);
      hip[0] += nx; hip[1] += ny; hip[2] += nz;
      for (let j = 0; j < NB; j++) { P[j * 3] += nx; P[j * 3 + 1] += ny; P[j * 3 + 2] += nz; }
      solveLegs(gait, ny > 0 ? 0 : 0.22 * k + Math.max(0, hip[1] - hy0));
      constrainHands(dt, 1);
    }
    applyLook(dt);
    toLocal();
    settle(dt);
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
    if (dt > 1e-6) for (let c = 0; c < 3; c++) ctx.wristVel[c] = (P[wr + c] - ctx.wristPrev[c]) / dt;
    ctx.wristPrev[0] = P[wr]; ctx.wristPrev[1] = P[wr + 1]; ctx.wristPrev[2] = P[wr + 2];
    // (and where both wrists end the frame, for a collider that starts somewhere else in the next one)
    for (let c = 0; c < 3; c++) { ctx.wristEnd[c] = P[T.H * 3 + c]; ctx.wristEnd[3 + c] = P[O.H * 3 + c]; }
    // (and how the throwing hand is turned and which way its elbow bends, for the follow-through of a throw: the
    // arm swings on as it is)
    for (let c = 0; c < 4; c++) ctx.handEnd[c] = Q[T.H * 4 + c];
    qrot(Q, T.U * 4, T.elbowHinge[0], T.elbowHinge[1], T.elbowHinge[2], ctx.hingeEnd, 0);
    arms.remember();
    lastStance = st; lastArm = p.arm; lastKind = p.throwKind; lastLegs = ctx.legs; lastHeld = held;
    lastArmT = p.armT;
    started = true;
  }

  /** Forgets every continuity state (after a teleport or when the athlete is re-used). */
  function reset() {
    started = false;
    offT = 1; offDur = 0;
    landT = 9;
    for (const f of feet) { f.pinned = false; f.rel = 1; f.goal = false; f.hadGoal = false; f.force = false; f.keep = 0; }
    for (const a of ctx.att) { a.live = false; a.w = 0; a.rv = false; }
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
