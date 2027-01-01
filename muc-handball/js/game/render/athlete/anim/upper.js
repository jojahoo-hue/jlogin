// The arm layer: carry, dribble, wind-up, throw, catch, block and reach, posed on top of the
// stance layer. Procedural (the library has no handball throw): the trunk winds and unwinds as a
// kinetic chain (pelvis first, rib cage after), the arms are placed with IK, and the hands are
// attached to the authoritative ball on a grip that slides smoothly around it.
//
// Everything is in model space (x = left, y = up, z = forward). `tx` is the model X of the
// throwing side (-1 for a right-hander), so lateral offsets written `tx * a` are on that side.
import { J, fkChain } from './rig.js';
import { armTo, handAim } from './pose.js';
import { qeuler, qaxis, qmul, qrot, qslerp, clamp, clamp01, smooth, easeOut, easeIn, lerp, sstep } from './math.js';
import { TIMING } from '../../../sim/contracts.js';
import { reachInfo, blockHand, limbEase, throwLine, overArmProgress, LIMB, BLOCK_RISE } from '../../../sim/body.js';

const E = new Float64Array(16);
const RI = { limb: 'handR', side: 1, k: 0, radius: 0.11, local: [0, 0, 0], x: 0, y: 0, z: 0 };
const BH = { x: 0, y: 0, z: 0 };
const TL = { yaw: 0, pitch: 0 };
// The reach of a catch, reference metres: above the shoulders (the simulation's own limit, handling.js
// checkCatches), in front of the body axis at least, and away from it at most (high ball, ball on the floor).
// Seconds a foot takes to leave its stride for the collider of a leg save.
const FOOT_GO = 0.1;
// Seconds a limb takes to come onto its collider when the simulation changes the limb in the middle of a reach.
const REACH_SWAP = 0.12;
// Bounds of the trunk of an over-arm thrower (radians): furthest the rib cage tips from the vertical, in the air and on
// the floor, and furthest the chest turns past square. (A handball thrower bends 30 to 45 degrees into the follow-through.)
const TRUNK_LEAN_AIR = 0.72, TRUNK_LEAN_FLOOR = 0.64, TRUNK_TURN = 0.74;
const CATCH_UP = 0.62;
const CATCH_FRONT = 0.16;
const CATCH_FAR = 0.78;
const CATCH_FAR_LOW = 0.95;

/**
 * Adds a rotation to the trunk of the current pose: the pelvis turns by (yawP, pitch * share, roll * share),
 * the rib cage by (yawC, pitch, roll), the two lumbar bones in between; neck, head and arms follow the rib cage.
 */
export function addTrunk(Q, yawP, yawC, pitch, roll, share) {
  const w = [0, 0.3, 0.64, 1];
  for (let j = 0; j < 4; j++) {
    const s = share + (1 - share) * w[j];
    qeuler(lerp(yawP, yawC, w[j]), pitch * s, roll * s, E, 0);
    qmul(E, 0, Q, j * 4, Q, j * 4);
  }
  for (let j = J.NECK; j <= J.HAND_R; j++) qmul(E, 0, Q, j * 4, Q, j * 4);
}

/** A soft limit: x is kept below `a`, and above it comes ever closer to `max` without passing it. */
const soften = (x, a, max) => (x <= a ? x : a + (max - a) * (1 - Math.exp(-(x - a) / (max - a))));

function norm3(a, o, x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  a[o] = x / l; a[o + 1] = y / l; a[o + 2] = z / l;
}

/**
 * @param {object} ctx shared animation context of one athlete (see animator.js)
 */
export function createUpper(ctx) {
  const { rig, Q, P, hip } = ctx;
  const k = rig.scale;
  const T = ctx.T, O = ctx.O, tx = ctx.tx;
  const pose = { Q, P, hip };
  const rel = new Float64Array(3); // wrist position at the release, model space
  const m = new Float64Array(12);
  let relValid = false;
  const LQ = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]); // how the trunk gives for the arm of an over-arm throw, scratch, identity
  const WR = new Float64Array(3); // where the wrist of an over-arm throw will be, scratch
  let leaned = false;
  let reachFrame = -9, reachLimb = -1, reachT = 1; // the limb of the reach in the last frame, time since it changed
  let blockFrame = -9, blockArmT = 0, blockT = 1; // the last frame of a block, its clock then, time since hands far from their colliders set out

  const refresh = () => fkChain(rig, Q, P, 1, J.HAND_R);
  /**
   * The trunk of a thrower has bounds, whatever the aim, the body and the ball ask of it: the chest is not turned
   * further past square to the way the body faces (the throwing shoulder in front of the other one) than `turn`,
   * and the rib cage is not
   * tipped further from the vertical than `lean` (radians; both limits are soft, they start to hold 0.2 rad
   * before). Without them a shot to a low corner across the body folded the trunk to the horizontal and turned
   * it side-on after the release: the head went down into whoever stood in front.
   */
  const boundTurn = (turn) => {
    const a = T.U * 3, b = O.U * 3;
    const past = Math.atan2(P[a + 2] - P[b + 2], tx * (P[a] - P[b]));
    if (past <= turn - 0.2) return;
    qaxis(0, 1, 0, tx * (past - soften(past, turn - 0.2, turn)), E, 0);
    for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(E, 0, Q, j * 4, Q, j * 4);
    refresh();
  };
  const boundLean = (lean) => {
    qrot(Q, J.SPINE3 * 4, 0, 1, 0, E, 4);
    const tip = Math.acos(clamp(E[5], -1, 1)), hl = Math.hypot(E[4], E[6]);
    if (tip <= lean - 0.2 || hl < 1e-4) return;
    qaxis(-E[6] / hl, 0, E[4] / hl, tip - soften(tip, lean - 0.2, lean), E, 0);
    for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(E, 0, Q, j * 4, Q, j * 4);
    refresh();
  };

  // The stride of a throw from the floor, see stride(). (places on the floor of the court; sp, acc: speed of the body and how it changes)
  const SD = { frame: -9, t: 0, on: 0, air: 0, down: false, back: false, sx: 0, sz: 0, lx: 0, lz: 0, rx: 0, rz: 0, sp: 0, acc: 0, spFrame: -9, w: 0, wFrame: -9, heel: 0, shift: 0 };
  const STEP = 0.17; // seconds the step takes
  // The bow of a throw from the floor, see the over-arm throw. (t: seconds since the front foot was due on the floor)
  const BW = { frame: -9, t: 0 };
  const FQ = new Float64Array(4);
  // A foot of the stride is turned as its place needs (the gait goes on underneath and would roll it through a step).
  const footTurn = (side, heel, w) => {
    qeuler(0, heel, 0, FQ, 0);
    qslerp(Q, side.FO * 4, FQ, 0, w, Q, side.FO * 4);
    FQ[0] = 0; FQ[1] = 0; FQ[2] = 0; FQ[3] = 1;
    qslerp(Q, side.BA * 4, FQ, 0, w, Q, side.BA * 4);
  };
  /**
   * A thrower on the floor throws over the leg opposite the throwing arm, the other foot behind on its toes
   * until the ball has left, then it comes through. (The gait gave a player who stops a standing place for
   * each foot, side by side.) One who brakes out of a run steps onto that foot, the last step of the run; one
   * who stands takes the other foot back instead, and so goes over no line: a 7 m throw is taken from the line.
   * The places are on the floor of the court and the body goes over them. Nothing of this for a body that
   * runs on: that is the run-up of a jump shot, or a player the user charges a shot with on the run.
   * @param {boolean} wind the arm is winding up
   * @param {number} f follow-through, 0..1
   * @returns {number} how much of the stride is there (0..1)
   */
  const stride = (wind, f) => {
    const p = ctx.p, dt = ctx.dt;
    const sp = ctx.speed;
    if (SD.spFrame === ctx.frame - 1 && dt > 0) SD.acc += ((sp - SD.sp) / dt - SD.acc) * 0.4; else SD.acc = 0;
    SD.sp = sp; SD.spFrame = ctx.frame;
    const cf = Math.cos(p.facing), sf = Math.sin(p.facing);
    const toW = (mx, mz, o) => { m[o] = p.x + mx * sf + mz * cf; m[o + 1] = p.z - mx * cf + mz * sf; };
    // (what is left of it once the feet are given back: the hips come up and the heel down in the time of a step)
    const after = () => {
      SD.w = SD.wFrame === ctx.frame - 1 ? Math.max(0, SD.w - dt / 0.22) : 0;
      if (SD.w <= 0) return 0;
      SD.wFrame = ctx.frame;
      const w = smooth(SD.w);
      ctx.hipDrop += 0.06 * k * w;
      footTurn(T, SD.heel, w);
      return w;
    };
    if (SD.frame !== ctx.frame - 1) {
      if (!wind || ctx.snap || !(sp < 1 || (SD.acc < -5 && sp < 3))) return after();
      SD.t = 0; SD.on = 0; SD.air = 0; SD.down = false; SD.back = sp < 0.6;
      // (the foot that steps, from where it is under the body; the other one, where it is on the floor)
      const go = SD.back ? T : O, stay = SD.back ? O : T;
      SD.sx = P[go.FO * 3]; SD.sz = P[go.FO * 3 + 2];
      toW(P[stay.FO * 3], P[stay.FO * 3 + 2], 0); SD.rx = m[0]; SD.rz = m[1];
    }
    SD.frame = ctx.frame;
    SD.t += dt;
    // (it is given up by a body that runs on after all)
    const keep = sp < 3 && !(sp > 1.2 && SD.acc > 3);
    SD.on = keep ? Math.min(1, SD.on + dt / 0.08) : Math.max(0, SD.on - dt / 0.1);
    if (SD.on <= 0) { SD.frame = -9; return 0; }
    const on = smooth(SD.on);
    // The feet are given back once the ball is well away: they stand where they are, and the one behind steps through.
    if (f > 0.3 && SD.down) { SD.frame = -9; SD.w = SD.on; SD.wFrame = ctx.frame; return after(); }
    const go = SD.back ? T : O, stay = SD.back ? O : T;
    const fg = go === rig.L ? 0 : 1;
    // Neither foot is asked to be further from its hip than the leg reaches: it is dragged along instead.
    const within = (side, o, up) => {
      const h = side.TH * 3;
      // (the hips as they will be: lower for the stride, and forwards with the weight, see the caller)
      const dx = m[o] - P[h], dz = m[o + 2] - P[h + 2] - SD.shift, dy = P[h + 1] - ctx.hipDrop - side.ankleY - up;
      const max = rig.legLen * 0.97;
      const fit = Math.sqrt(Math.max(0.01, max * max - dy * dy)), d = Math.hypot(dx, dz);
      if (d <= fit) return false;
      m[o] = P[h] + dx * (fit / d); m[o + 2] = P[h + 2] + SD.shift + dz * (fit / d);
      return true;
    };
    // (a stride is lower than standing)
    ctx.hipDrop += 0.06 * k * on;
    // The step: forwards under the hip of that side, or back.
    const st = smooth(SD.t / STEP);
    if (!SD.down) {
      m[0] = lerp(SD.sx, go.sx * (SD.back ? 0.14 : 0.1) * k, st); m[2] = lerp(SD.sz, (SD.back ? -0.36 : 0.4) * k, st);
      // (it comes down once it is there, and for one who brakes once the body is slow enough to be held by it)
      if (SD.t >= STEP && (SD.back || sp < 1.6 || !wind)) { SD.down = true; toW(m[0], m[2], 3); SD.lx = m[3]; SD.lz = m[4]; }
    }
    if (SD.down) {
      ctx.toModel(SD.lx, 0, SD.lz, m, 0);
      if (within(go, 0, SD.back ? Math.sin(SD.heel) * 0.12 * k : 0)) { toW(m[0], m[2], 3); SD.lx = m[3]; SD.lz = m[4]; }
    }
    SD.air = SD.down ? Math.max(0, SD.air - dt / 0.05) : Math.min(1, SD.air + dt / 0.05);
    ctx.footGoal(fg, m[0], go.ankleY + (SD.back ? 0.045 : 0.06) * k * smooth(SD.air), m[2], on, true);
    // The other foot: where it is, on the floor.
    ctx.toModel(SD.rx, 0, SD.rz, m, 3);
    if (within(stay, 3, SD.back ? 0 : Math.sin(SD.heel) * 0.12 * k)) { toW(m[3], m[5], 6); SD.rx = m[6]; SD.rz = m[7]; }
    ctx.footGoal(1 - fg, m[3], stay.ankleY, m[5], on, true);
    // The front foot is flat on the floor, the one behind is on its toes, the more the further behind the hips it is.
    const front = SD.back ? stay : go;
    footTurn(front, 0, on * (front === go ? smooth((SD.t - STEP * 0.5) / (STEP * 0.5)) : 1));
    SD.heel = 0.62 * smooth((P[T.TH * 3 + 2] - m[SD.back ? 2 : 5] - 0.12 * k) / (0.3 * k));
    footTurn(T, SD.heel, on);
    return on;
  };
  // Wrist target relative to a shoulder.
  const armRel = (side, dx, dy, dz, px, py, pz) => {
    const s = side.U * 3;
    armTo(rig, pose, side, P[s] + dx * k, P[s + 1] + dy * k, P[s + 2] + dz * k, P[s] + px, P[s + 1] + py, P[s + 2] + pz);
  };
  const attach = (i, on, cx, cy, cz, R, gx, gy, gz, fx, fy, fz) => {
    const a = ctx.att[i];
    a.on = on;
    if (!on) return;
    a.c[0] = cx; a.c[1] = cy; a.c[2] = cz; a.R = R;
    norm3(a.g, 0, gx, gy, gz);
    norm3(a.f, 0, fx, fy, fz);
  };
  const cp = new Float64Array(3); // where the hands go for a ball that is not held yet (catchPoint)
  const relV = new Float64Array(3);
  const fol = new Float64Array(3);
  // The arc of the hand after an over-arm release: direction of the wrist from the shoulder at the release, the
  // direction it moved in across that line, its distance from the shoulder and its speed across the line.
  const arc = new Float64Array(8);
  const relH = new Float64Array(4); // how the hand was turned at the release
  const relE = new Float64Array(3); // the side the elbow bends to at the release
  /** Start of a follow-through: the hand leaves the ball where it is and at the speed it has. */
  function releaseNow(clean = false) {
    if (relValid) return;
    for (let c = 0; c < 3; c++) { rel[c] = ctx.wristPrev[c]; relV[c] = ctx.wristVel[c]; }
    const v = Math.hypot(relV[0], relV[1], relV[2]);
    if (v > 14) { relV[0] *= 14 / v; relV[1] *= 14 / v; relV[2] *= 14 / v; }
    relValid = true;
    // (a hand that whips through lets go at once: the fading hold would keep it for three frames at the
    // place the ball left from)
    if (clean) ctx.att[0].w = 0;
  }
  /** Where the wrist is `tau` seconds after the release if nothing but its own braking acts on it. */
  function coast(tau, stop) {
    const t = Math.min(tau, stop);
    const d = t - (t * t) / (2 * stop);
    fol[0] = rel[0] + relV[0] * d; fol[1] = rel[1] + relV[1] * d; fol[2] = rel[2] + relV[2] * d;
  }
  /** Shoulder to wrist (m) of the throwing arm with the elbow bent by `bend` radians. */
  const armSpan = (bend) => Math.sqrt(T.upperLen * T.upperLen + T.lowerLen * T.lowerLen + 2 * T.upperLen * T.lowerLen * Math.cos(bend));
  const fingers = (i, curl, spread, thumb) => { const f = ctx.fingerGoal; f[i * 3] = curl; f[i * 3 + 1] = spread; f[i * 3 + 2] = thumb; };

  /**
   * The ball is authoritative: where it would be inside the rib cage or against a shoulder (a
   * sprinter leaning over the ball he carries), the trunk gives way, and the hips a little.
   */
  function clearBall(R, lateral = 0) {
    const bm = ctx.bm;
    const n = J.NECK * 3;
    for (let it = 0; it < 3; it++) {
      // Rib cage: a capsule from the pelvis to the base of the neck, wider than it is deep.
      const ax = P[n] - P[0], ay = P[n + 1] - P[1], az = P[n + 2] - P[2];
      const t = clamp(((bm[0] - P[0]) * ax + (bm[1] - P[1]) * ay + (bm[2] - P[2]) * az) / (ax * ax + ay * ay + az * az), 0, 1);
      let rx = ax * t, ry = ay * t, rz = az * t; // lever: from the pelvis to the point that must move
      let dx = (bm[0] - P[0] - rx) * 0.7, dy = bm[1] - P[1] - ry, dz = bm[2] - P[2] - rz;
      let d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let lack = 0.13 * k + R + 0.01 - d;
      // Shoulders: an arm cannot hold a ball that sits on its own shoulder joint.
      for (const sd of [T, O]) {
        const s = sd.U * 3;
        const ex = bm[0] - P[s], ey = bm[1] - P[s + 1], ez = bm[2] - P[s + 2];
        const e = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (0.26 * k - e > lack) {
          lack = 0.26 * k - e; d = e; dx = ex; dy = ey; dz = ez;
          rx = P[s] - P[0]; ry = P[s + 1] - P[1]; rz = P[s + 2] - P[2];
          if (lateral && sd === T) {
            // A ball that travels past the throwing shoulder (wind-up): the shoulder gives way inwards and
            // down the whole time, not backwards first and forwards a frame later.
            dx = dx / (e || 1) + tx * 1.6 * lateral; dy = dy / (e || 1) + 0.5 * lateral; dz /= e || 1;
            d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          }
        }
      }
      if (lack <= 0.002) return;
      const px = d > 1e-3 ? -dx / d : 0, py = d > 1e-3 ? -dy / d : 0, pz = d > 1e-3 ? -dz / d : -1;
      const cx = ry * pz - rz * py, cy = rz * px - rx * pz, cz = rx * py - ry * px;
      const cl = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (cl > 0.03 * k) {
        // cl is the lever arm of the push about the lumbar spine.
        qaxis(cx / cl, cy / cl, cz / cl, Math.min(0.45, (lack * 0.8) / Math.max(cl, 0.22 * k)), E, 0);
        for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(E, 0, Q, j * 4, Q, j * 4);
      }
      hip[0] += px * lack * 0.25; hip[2] += pz * lack * 0.25;
      P[0] += px * lack * 0.25; P[2] += pz * lack * 0.25;
      refresh();
    }
  }

  /** Trunk and hips reach for a point that the arms alone cannot get to (low, far or to the side). */
  function reachBody(cx, cy, cz, amount) {
    const sy = rig.shoulderY;
    const low = clamp01((sy - cy - 0.42 * k) / (0.8 * k)) * amount;
    const side = clamp(cx / (0.9 * k), -1, 1) * amount;
    const far = clamp01((cz - 0.45 * k) / (0.4 * k)) * amount;
    // A ball taken above the head: up on the toes (the arms alone are short of it).
    const up = clamp01((cy - sy - 0.25 * k) / (0.35 * k)) * amount;
    if (up > 0.01 && !ctx.air && up > ctx.rise) ctx.rise = up;
    if (low > 0.01 || Math.abs(side) > 0.01 || far > 0.01) {
      addTrunk(Q, side * 0.25, side * 0.35, low * 1.05 + far * 0.45, -side * 0.3, 0.45);
      ctx.hipDrop += low * 0.34 * k;
      hip[2] += (low * 0.1 - low * low * 0.22) * k;
      hip[0] += side * 0.08 * k;
    }
    return low;
  }

  /**
   * Where the hands go for a ball that is not in them yet: the aim, brought inside what a body standing
   * where the simulation has it can reach (the simulation itself takes no ball higher than 0.62 above the
   * shoulders, and takes it a forearm in front of the chest, never on the spine).
   * Writes the point to `cp`; returns 1 when the aim is within reach, falling to 0 the further out it is.
   */
  function catchPoint(am, holding) {
    const sy = rig.shoulderY;
    let x = am[0], y = clamp(am[1], ctx.ballR, sy + CATCH_UP * k), z = Math.max(am[2], CATCH_FRONT * k);
    // (a ball near the floor is taken by bending down to it, a stride away at most)
    const far = lerp(CATCH_FAR, CATCH_FAR_LOW, clamp01((sy - 0.5 * k - y) / (0.6 * k))) * k;
    const h = Math.hypot(x, z);
    if (h > far) { x *= far / h; z *= far / h; }
    cp[0] = x; cp[1] = y; cp[2] = z;
    if (holding) return 1;
    // (the aim is the ball's place on the player's own axis: up to CATCH_FRONT of the way out is not a miss)
    let dz = am[2] - z;
    if (dz < 0) dz = Math.min(0, dz + CATCH_FRONT * k);
    const out = Math.hypot(am[0] - x, am[1] - y, dz);
    return 1 - smooth((out - 0.12 * k) / (0.75 * k));
  }

  function evaluate() {
    const p = ctx.p;
    const arm = p.arm;
    const kind = p.throwKind;
    const bm = ctx.bm;
    const R = ctx.ballR;
    const holding = ctx.ballHeld;
    const air = ctx.air;
    if (arm !== 'throw') relValid = false;
    // Direction of the aim in model space (horizontal yaw, positive to the left) and its elevation.
    const am = ctx.aim;
    const aimYaw = Math.atan2(am[0], Math.max(0.3, am[2]));
    const aimDist = Math.hypot(am[0], am[2]) || 1;

    if (arm === 'carry') {
      if (!holding) return;
      // A ball just picked up is still low (the simulation brings it to the carry point in up to 0.45 s):
      // the body stays bent over it and straightens as the ball comes up.
      reachBody(bm[0], bm[1], bm[2], 1);
      addTrunk(Q, 0, 0, 0.06, 0, 0.3);
      refresh();
      clearBall(R);
      armTo(rig, pose, T, bm[0] + tx * (R + 0.03), bm[1] - 0.03, bm[2] - 0.1, P[T.U * 3] + tx * 0.4, P[T.U * 3 + 1] - 0.7, P[T.U * 3 + 2] - 0.5);
      armTo(rig, pose, O, bm[0] - tx * (R + 0.03), bm[1] - 0.03, bm[2] - 0.1, P[O.U * 3] - tx * 0.4, P[O.U * 3 + 1] - 0.7, P[O.U * 3 + 2] - 0.5);
      // Grip: hands on the sides of the ball, fingers forwards. A ball just taken above the shoulders or near
      // the floor is still held the way it was caught (fingers up behind it, or fingers down under it) and
      // the hands turn as it comes to the carry point.
      const hi = clamp01((bm[1] - P[T.U * 3 + 1] + 0.12 * k) / (0.3 * k));
      const lo = hi > 0 ? 0 : clamp01((hip[1] - 0.12 * k - bm[1]) / (0.3 * k));
      for (let i = 0; i < 2; i++) {
        const sg = i === 0 ? tx : -tx;
        attach(i, true, bm[0], bm[1], bm[2], R,
          sg * lerp(0.86, 0.72, Math.max(hi, lo)), lerp(lerp(-0.22, -0.12, hi), -0.55, lo), lerp(lerp(-0.42, -0.62, hi), 0, lo),
          -sg * lerp(0.3, 0.25, Math.max(hi, lo)), lerp(lerp(-0.12, 0.92, hi), -0.75, lo), lerp(lerp(0.93, 0.3, hi), 0.6, lo));
      }
      fingers(0, 0.3, 0.9, 0.2); fingers(1, 0.3, 0.9, 0.2);
      ctx.look(am[0], am[1], am[2], 0.5);
      return;
    }

    if (arm === 'dribble') {
      if (!holding) return;
      const ph = p.dribblePhase % 1;
      const s = 1 - Math.abs(1 - 2 * ph);
      const sp = clamp01(ctx.speed / 6);
      addTrunk(Q, 0, tx * 0.08, 0.1 + 0.05 * sp, -tx * 0.07, 0.3);
      refresh();
      const top = (LIMB.handReady[1] - 0.27) * k; // about hip height: the hand does not follow lower
      // On the way up the hand comes down to meet the ball (a gather may take it from 0.86 of the bounce on, and
      // at 2.5 times the speed: a hand that waited above was thrown 15 cm down onto the ball in one frame).
      const meet = ph > 0.5 ? smooth((ph - 0.58) / 0.2) : smooth((0.24 - ph) / 0.2);
      const hover = Math.max(bm[1] + R, top + ((1 - s) * 0.1 - 0.12 * meet) * k);
      armTo(rig, pose, T, bm[0] + tx * 0.02, hover + 0.05, bm[2] - 0.11 * k, P[T.U * 3] + tx * 0.5, P[T.U * 3 + 1] - 0.2, P[T.U * 3 + 2] - 0.8);
      handAim(pose, T, -tx * 0.1, -0.3, 0.95, -tx * 0.08, -0.93, 0.36);
      // The hand rides the ball near the top of its bounce, a little longer on the way down (the push).
      const on = ph < 0.5 ? s < 0.36 : s < 0.4;
      attach(0, on, bm[0], bm[1], bm[2], R, tx * 0.08, 0.93, -0.36, -tx * 0.1, -0.3, 0.95);
      ctx.att[0].soft = true; // the ball bounces: the hand meets it, it is not glued to it
      fingers(0, 0.18, 0.9, 0.1);
      ctx.look(am[0] * 0.3, rig.eyeY * 0.9, 6, 0.5);
      return;
    }

    if (arm === 'windup' || (arm === 'throw' && kind !== 'push')) {
      const side = kind === 'side';
      const tim = TIMING.throw[side ? 'side' : 'over'];
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      const tRel = tim.release * dur;
      const wind = arm === 'windup';
      const u = wind ? smooth(p.armT / TIMING.windup) : 1;
      const s = wind ? 0 : clamp01(p.armT / tRel); // 0..1 up to the release
      const f = wind ? 0 : clamp01((p.armT - tRel) / Math.max(0.05, dur - tRel)); // follow-through
      const hold = wind ? Math.max(0, p.armT - TIMING.windup) : 0;
      const sway = Math.sin(hold * 5.2) * 0.012 * clamp01(hold * 4);
      const sT = T.U * 3, sO = O.U * 3;
      const share = air ? 0.5 : 0.36;
      const g = smooth(f);
      // The tell: the body turns and tilts towards the chosen corner, more than the true angle.
      let tellYaw = clamp(aimYaw * 1.8, -0.5, 0.5);
      let ax = 0, ay = 0, az = 1; // line of the throw (model space)
      let pull = 0; // how far the other arm is pulled in to the chest
      if (side) {
        // Kinetic chain: the pelvis starts turning back first, the rib cage follows about 0.05 s later.
        const sP = easeIn(clamp01(s * 1.25)) * 0.6 + clamp01(s * 1.25) * 0.4;
        const sC = easeIn(clamp01((s - 0.14) / 0.86));
        const back = 0.62, fwd = 0.42;
        const yawP = tx * (back * 0.6 * u - (back * 0.6 + fwd * 0.5) * sP - 0.12 * easeOut(f)) + tellYaw * 0.4;
        const yawC = tx * (back * u - (back + fwd) * sC - 0.28 * easeOut(f)) + tellYaw;
        // (the weight goes onto the front leg)
        const fwdHip = 0.1 * sC + 0.05 * easeOut(f);
        if (!air) { hip[2] += fwdHip * k; P[2] += fwdHip * k; }
        addTrunk(Q, yawP, yawC, 0.1 * u + 0.12 * sC + 0.1 * easeOut(f), -tx * (0.24 * u - 0.1 * sC), share);
        refresh();
        if (holding) clearBall(R, 0);
        // Aim direction from the throwing shoulder.
        ax = am[0] - P[sT]; ay = am[1] - P[sT + 1]; az = am[2] - P[sT + 2];
        const al = Math.hypot(ax, ay, az) || 1;
        ax /= al; ay /= al; az /= al;
        pull = smooth(s * 1.3) * 0.85 + 0.15 * easeOut(f);
        if (holding) {
          // Throwing arm: coarse placement near the ball, the attachment below makes it exact.
          const e = wind ? u : 1;
          armTo(rig, pose, T, bm[0] + tx * 0.02, bm[1] + 0.02, bm[2] - (R + 0.05), P[sT] + tx * 0.6, P[sT + 1] - 0.5 - 0.3 * s, P[sT + 2] - 0.7 + 0.9 * s);
          attach(0, true, bm[0], bm[1], bm[2], R,
            lerp(tx * 0.86, tx * 0.3 - ax * 0.6 * s, e), lerp(-0.22, -0.1, e), lerp(-0.42, -0.95 + 0.2 * s, e),
            lerp(-tx * 0.3, tx * 0.95, e), lerp(-0.12, -0.25, e), lerp(0.93, 0.1 + 0.5 * s, e));
          fingers(0, 0.32, 0.95, 0.25);
          relValid = false;
        } else {
          // After the release: the arm whips through and across the body, the wrist snapped.
          releaseNow();
          // The hand keeps the speed it had at the release and brakes, then swings across the body.
          coast(Math.max(0, p.armT - tRel), 0.11);
          armTo(rig, pose, T, lerp(fol[0], -tx * 0.2 * k, g), lerp(fol[1], 0.96 * k, g), lerp(fol[2], 0.4 * k, g),
            P[sT] + tx * lerp(0.6, 0.35, g), P[sT + 1] + lerp(-0.8, -0.4, g), P[sT + 2] + lerp(0.2, 0, g));
          const snap = clamp01(f * 3);
          handAim(pose, T, ax * (1 - snap * 0.3), ay - 0.75 * snap, az, ax * 0.2, -snap * 0.8 - 0.1, -1 + snap * 0.6);
          fingers(0, 0.05 + 0.2 * g, 0.7, 0.05);
        }
      } else {
        // Over-arm. What makes it a throw and not a push is the order in which the body comes through: cocked,
        // the trunk is turned towards the throwing arm and arched, the elbow is high, out to the side and behind
        // the shoulders, the ball behind the head. Then the hips turn to the front, the rib cage after them,
        // and the ball stays behind (the simulation moves it slowly at first): the elbow leads and the forearm
        // is laid back. Only then does the forearm whip through, and the ball leaves in front of the head from
        // an arm that is inclined forwards, on a trunk that leans into the throw and away from the arm. The
        // clock is the time of the swing: tau = 0 at its start, 1 at the release, about 2 at the end.
        const tau = wind ? 0 : p.armT / tRel;
        const w = wind ? 0 : overArmProgress(s); // how far along its path the ball is
        throwLine(p, TL);
        // (the path of the ball turns about the shoulder with the aim: the shoulders turn with it, and a little more)
        const turn = clamp(tx * TL.yaw * 1.5, -0.6, 0.6);
        tellYaw = turn;
        const down = -clamp(TL.pitch, -0.45, 0.5); // > 0 for a ball thrown downwards
        const back = air ? 0.98 : 0.88;
        // How far the trunk comes through by the release depends on the arm of this body: the ball leaves from
        // the same place for everyone (the simulation says where), and a shoulder that has come as far forwards
        // and round under it as a short arm needs leaves a long arm no room: its elbow was still bent 40 to 50
        // degrees at the release, and the room was found in the last two frames by a lean of 10 to 15 degrees
        // a frame. A long-armed thrower comes through less and leans away from the arm more, from earlier on.
        // (arm lengths of the two rigs: 0.493 and 0.536 of the reference height)
        const long = clamp01(((T.upperLen + T.lowerLen) / k - 0.493) / 0.043);
        const fwd = lerp(0.42, 0.34, long);
        const sP = smooth(tau / 0.8);
        const sC = smooth((tau - 0.12) / 0.95);
        // (after the release the shoulders go on a little way with the arm and stop: the chest does not end side-on)
        const on = easeOut(f * 1.6);
        // From the floor the body does not wait for the arm. The ball is up and stays behind for a while (the
        // wind-up may be held, and the simulation moves the ball slowly at the start of the swing): in that
        // time the front foot lands, the hips begin to come round and go forwards over it, and the rib cage
        // stays back and arches under the ball. That is the bow; it is at its deepest when the elbow starts to
        // lead and is let go into the whip of the forearm. (The body used to stand still in the cocked pose
        // from the end of the wind-up to the middle of the swing: 0.2 s of one picture.)
        let pre = 0, bow = 0, load = 0;
        if (!air) {
          BW.t = wind ? Math.max(0, p.armT - 0.08) : BW.frame === ctx.frame - 1 ? BW.t + ctx.dt : 0;
          BW.frame = ctx.frame;
          pre = smooth(BW.t / 0.22);
          load = lerp(0.5 * pre, 1, smooth(tau / 0.45));
          bow = load * (1 - smooth((tau - 0.5) / 0.45));
        }
        // (the hips lead: they have begun to open before the swing starts)
        const sH = lerp(0.45 * pre, 1, sP);
        const yawP = tx * (back * 0.6 * u - (back * 0.6 + fwd * 0.5) * sH - 0.05 * on) + turn * 0.45;
        // (and the rib cage is taken a little way along by them)
        const yawC = tx * (back * u - (back + fwd) * lerp(0.1 * pre, 1, sC) - 0.1 * on) + turn;
        // The lean: arched back when cocked, through the vertical as the elbow leads, into the throw at the
        // release (and more for a ball thrown downwards). After the release the trunk goes on forwards at the
        // speed it has for a few hundredths of a second, as the arm comes down across the body, and then
        // comes back up: a thrower follows the ball with the eyes and lands (or stands) on the legs, he or she
        // does not bow. (It used to bend on to 38 degrees of its own, 55 with a low aim, on top of what the
        // jump gave: folded in two, the eyes on the floor.)
        const arch = (air ? 0.17 : 0.11) - 0.1 * Math.min(0, down);
        const full = lerp(0.6, 0.42, long) * (air ? 1 : 0.8) + 0.3 * down;
        const sL = smooth((Math.min(tau, 1) - 0.25) / 1.3);
        // (the bow is in the plane of the throw, not in that of a rib cage that is still turned away: the
        // shoulders stay back from the target, which for a turned chest is back and towards the throwing arm)
        const bowA = 0.26 * bow, bowYaw = yawC - turn;
        let pitch = lerp(-arch * u, full, sL) + sway - bowA * Math.cos(bowYaw);
        if (tau > 1) {
          // (on at the speed of the release, slower and slower, then back up)
          const x = tau - 1;
          pitch += (air ? 0.29 : 0.42) * (full + arch) * (x / 0.7) * Math.exp(1 - x / 0.7) - 0.12 * smooth((x - 0.35) / 0.9);
        }
        // (away from the throwing arm as it comes over the top)
        const off = tx * lerp(0.24, 0.56, long) * smooth((tau - 0.15) / 0.7) * (1 - 0.6 * g);
        const roll = off - bowA * Math.sin(bowYaw);
        // (while the chest is still turned away, leaning away from the arm is leaning forwards too: a long-armed
        // body, which leans away most, came out of its bow as soon as the swing began)
        pitch -= Math.max(0, off * Math.sin(bowYaw)) * bow;
        // On the floor the weight goes onto the front leg, and the thrower rises onto the balls of the feet
        // as the arm comes through.
        if (!air) {
          // (a thrower who stands goes forwards onto the front foot of the stride; one who walks is already going)
          const sw = stride(wind, f) * (1 - clamp01(ctx.speed / 1.2));
          // (the hips travel with the bow, from the landing of the front foot, whether the thrower walks or
          // stands: 13 cm by the release. No further: the ball leaves from a point the simulation fixes over the
          // place where it has the player, and a shoulder taken 20 cm forwards is under the ball, the elbow of a
          // long-armed body bent 56 degrees at the release)
          const fwdHip = 0.08 * load + 0.05 * sC + 0.05 * easeOut(f);
          hip[2] += fwdHip * k; P[2] += fwdHip * k; SD.shift = fwdHip * k;
          ctx.rise = smooth(clamp01(wind ? (p.armT - 0.06) / 0.2 : 1)) * (1 - g) * (1 - 0.45 * s);
        }
        addTrunk(Q, yawP, yawC, pitch, roll, share);
        refresh();
        // (square is square to the target: for a ball thrown across the body the chest goes round with the aim.
        // The turn is bounded before the arm is given its room below: bounded after, it took the shoulder of a
        // long-armed thrower back towards the ball and the elbow was bent 70 degrees at the release)
        const square = TRUNK_TURN - tx * clamp(aimYaw, -0.3, 0.3);
        boundTurn(square);
        // Sideways and forwards as the thrower turned to the aim sees them.
        const ct = Math.cos(turn), st = Math.sin(turn);
        const ox = tx * ct, oz = -tx * st; // out, on the side of the throwing arm
        const fx = st, fz = ct; // forwards
        // Line of the throw, from the ball while it is in the hand.
        ax = am[0] - (holding ? bm[0] : P[sT]); ay = am[1] - (holding ? bm[1] : P[sT + 1]); az = am[2] - (holding ? bm[2] : P[sT + 2]);
        const al = Math.hypot(ax, ay, az) || 1;
        ax /= al; ay /= al; az /= al;
        // Grip: from the side of the ball (carry) to under and behind it (cocked: the ball lies in the hand,
        // the wrist laid back), to straight behind it on the line of the throw (release).
        const e = wind ? u : 1;
        const gx = lerp(tx * 0.86, lerp(ox * 0.1 - fx * 0.82, -ax, w), e), gy = lerp(-0.22, lerp(-0.56, -ay, w), e), gz = lerp(-0.42, lerp(oz * 0.1 - fz * 0.82, -az, w), e);
        const hx = lerp(-tx * 0.3, lerp(ox * 0.12 - fx * 0.55, ox * 0.1 + fx * 0.25, w), e), hy = lerp(-0.12, lerp(0.8, 0.95, w), e), hz = lerp(0.93, lerp(oz * 0.12 - fz * 0.55, oz * 0.1 + fz * 0.25, w), e);
        const le = smooth(tau / 0.8);
        if (holding) {
          // The trunk is what makes the arm of a thrower: it leans (back and towards the arm when cocked, into
          // the throw and away from the arm at the release) as far as it takes for the elbow to have the bend
          // of each moment, on this body: near a right angle while the ball is behind the head and while the
          // elbow leads, nearly straight at the release. A short-armed body leans more, a long-armed one less.
          // (the elbow folds as the trunk arches under the ball: the bow is in the arm too)
          const bend = lerp(lerp(1.5, 1.66, Math.max(le, 0.7 * pre)), 0.32, smooth((w - 0.3) / 0.7));
          const far = armSpan(bend - 0.17), near = armSpan(bend + 0.2);
          // (where the wrist will be: the palm on the ball, the hand behind it)
          // (as the arm straightens the fingers lie along the forearm more than along the direction asked for,
          // see arms.js: the wrist is then nearer the shoulder, and a long arm was still bent at the release)
          const gl = Math.hypot(gx, gy, gz) || 1;
          const ux = gx / gl, uy = gy / gl, uz = gz / gl;
          let qx = hx, qy = hy, qz = hz;
          let dq = qx * ux + qy * uy + qz * uz;
          qx -= ux * dq; qy -= uy * dq; qz -= uz * dq;
          let ql = Math.hypot(qx, qy, qz) || 1;
          qx /= ql; qy /= ql; qz /= ql;
          const along = smooth((w - 0.3) / 0.7) * 0.62;
          if (along > 0) {
            let vx = bm[0] - P[sT], vy = bm[1] - P[sT + 1], vz = bm[2] - P[sT + 2];
            dq = vx * ux + vy * uy + vz * uz;
            vx -= ux * dq; vy -= uy * dq; vz -= uz * dq;
            const vl = Math.hypot(vx, vy, vz);
            if (vl > 0.1 * k) {
              qx = qx * (1 - along) + (vx / vl) * along; qy = qy * (1 - along) + (vy / vl) * along; qz = qz * (1 - along) + (vz / vl) * along;
              ql = Math.hypot(qx, qy, qz) || 1;
              qx /= ql; qy /= ql; qz /= ql;
            }
          }
          const wx = bm[0] + ux * (R + 0.017) - qx * 0.86 * T.handLen;
          const wy = bm[1] + uy * (R + 0.017) - qy * 0.86 * T.handLen;
          const wz = bm[2] + uz * (R + 0.017) - qz * 0.86 * T.handLen;
          WR[0] = wx; WR[1] = wy; WR[2] = wz;
          LQ[0] = LQ[1] = LQ[2] = 0; LQ[3] = 1;
          leaned = false;
          let total = 0;
          {
            // The shoulder girdle first: it takes the shoulder towards the ball or holds it back, as a thrower's
            // does, and the trunk has that much less to lean.
            let dx = wx - P[sT], dy = wy - P[sT + 1], dz = wz - P[sT + 2];
            const d = Math.hypot(dx, dy, dz) || 1;
            const miss = (d > far ? d - far : d < near ? d - near : 0) * e;
            if (Math.abs(miss) > 0.002 * k) {
              dx /= d; dy /= d; dz /= d;
              const c3 = T.CL * 3;
              const rx = P[sT] - P[c3], ry = P[sT + 1] - P[c3 + 1], rz = P[sT + 2] - P[c3 + 2];
              const nx = ry * dz - rz * dy, ny = rz * dx - rx * dz, nz = rx * dy - ry * dx;
              const nl = Math.hypot(nx, ny, nz);
              if (nl > 0.02 * k) {
                qaxis(nx / nl, ny / nl, nz / nl, clamp(miss / nl, -0.3, 0.3), E, 0);
                for (let j = T.CL; j <= T.H; j++) qmul(E, 0, Q, j * 4, Q, j * 4);
                refresh();
              }
            }
          }
          for (let it = 0; it < 3 && total < 0.45; it++) {
            let dx = wx - P[sT], dy = wy - P[sT + 1], dz = wz - P[sT + 2];
            const d = Math.hypot(dx, dy, dz) || 1;
            const miss = (d > far ? d - far : d < near ? d - near : 0) * e; // > 0: the shoulder must come nearer the ball
            if (Math.abs(miss) < 0.002 * k) break;
            dx /= d; dy /= d; dz /= d;
            // The turn about the base of the spine that takes the shoulder along the line to the wrist.
            const rx = P[sT] - P[3], ry = P[sT + 1] - P[4], rz = P[sT + 2] - P[5];
            const nx = ry * dz - rz * dy, ny = rz * dx - rx * dz, nz = rx * dy - ry * dx;
            const nl = Math.hypot(nx, ny, nz);
            if (nl < 0.05 * k) break;
            const ang = clamp(miss / nl, -0.2, 0.2);
            total += Math.abs(ang);
            qaxis(nx / nl, ny / nl, nz / nl, ang, LQ, 4);
            qmul(LQ, 4, LQ, 0, LQ, 0);
            for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(LQ, 4, Q, j * 4, Q, j * 4);
            leaned = true;
            refresh();
          }
          clearBall(R, 1);
        } else if (leaned) {
          // (after the release the trunk keeps what it gave and takes it back as it bends over)
          qslerp(LQ, 8, LQ, 0, 1 - smooth(f * 2.5), LQ, 4);
          for (let j = J.SPINE1; j <= J.HAND_R; j++) qmul(LQ, 4, Q, j * 4, Q, j * 4);
          refresh();
        }
        boundTurn(square);
        boundLean(air ? TRUNK_LEAN_AIR : TRUNK_LEAN_FLOOR);
        // (the other arm starts to come in as the front foot lands: it leads the turn of the shoulders)
        pull = lerp(0.35 * pre, 1, smooth(tau * 1.1)) * 0.85 + 0.15 * easeOut(f);
        if (holding) {
          // The elbow turns about the line from the shoulder to the wrist, and the pole says to which side (as the
          // thrower turned to the aim sees it: what the camera shows is the arm against the line of the throw).
          // Cocked, it is out to the side at the height of the shoulders, the forearm going up and back to the
          // ball; as the hips and the rib cage come round it goes forwards and up, ahead of the ball (the forearm
          // is laid back); as the forearm whips through it is outside and under the line of the arm.
          // (On the way up from the carry the elbow stays under the ball and comes up with it: an elbow that
          // went up first had the forearm come down onto the ball, and the hand lay on top of it from then on.)
          const ee = wind ? smooth((p.armT / TIMING.windup - 0.3) / 0.5) : 1;
          const wh = smooth((w - 0.3) / 0.7);
          const po = lerp(lerp(lerp(0.3, 1, ee), 0.6, le), 1, wh);
          const pu = lerp(lerp(lerp(-1, 0.05, ee), 0.5, le), -0.4, wh);
          const pf = lerp(lerp(-0.5, 1, le), 0.3, wh);
          // The wrist goes where the grip will put it (the attachment below makes it exact): placed further
          // away, the arm of a long-armed body was straight here, the elbow had no side, and it came up inside
          // with the hand on top of the ball.
          armTo(rig, pose, T, WR[0], WR[1], WR[2], P[sT] + ox * po + fx * pf, P[sT + 1] + pu, P[sT + 2] + oz * po + fz * pf);
          // (and the attachment keeps the elbow on that side when it moves the wrist, see arms.js)
          const at = ctx.att[0];
          at.pole = true; at.qx = ox * po + fx * pf; at.qy = pu; at.qz = oz * po + fz * pf;
          attach(0, true, bm[0], bm[1], bm[2], R, gx, gy, gz, hx, hy, hz);
          fingers(0, 0.32, 0.95, 0.25);
          relValid = false;
        } else {
          // After the release the hand goes on round the shoulder the way it was going, slower and slower, down
          // in front of the body and across it to the other hip: one arc, at the speed of the release at its
          // start and at rest at its end. The wrist is held on it: left to the filter against pops, an arm that
          // has just whipped through was behind its pose for the whole follow-through, and the forearm turned
          // out and back in on the way down. (It used to go straight on for 0.12 s, stop, and be taken to the
          // hip by a blend: the hand slowed down and sped up again.)
          const fresh = !relValid;
          releaseNow(true);
          if (fresh) {
            let rx = rel[0] - P[sT], ry = rel[1] - P[sT + 1], rz = rel[2] - P[sT + 2];
            const rl = Math.hypot(rx, ry, rz) || 1;
            rx /= rl; ry /= rl; rz /= rl;
            let vx = relV[0], vy = relV[1], vz = relV[2];
            let d = vx * rx + vy * ry + vz * rz;
            vx -= rx * d; vy -= ry * d; vz -= rz * d;
            let vl = Math.hypot(vx, vy, vz);
            if (vl < 3) {
              // (a hand that was hardly moving across its arm: forwards and down)
              vx = fx * 0.8; vy = -0.6; vz = fz * 0.8;
              d = vx * rx + vy * ry + vz * rz;
              vx -= rx * d; vy -= ry * d; vz -= rz * d;
              vl = Math.hypot(vx, vy, vz) || 1;
              arc[7] = 3;
            } else arc[7] = vl;
            arc[0] = rx; arc[1] = ry; arc[2] = rz; arc[3] = vx / vl; arc[4] = vy / vl; arc[5] = vz / vl; arc[6] = rl;
            for (let c = 0; c < 4; c++) relH[c] = ctx.handEnd[c];
            // (the elbow bends to arm x hinge; a straight arm has no elbow out of its line to tell)
            const hg = ctx.hingeEnd;
            norm3(relE, 0, ry * hg[2] - rz * hg[1], rz * hg[0] - rx * hg[2], rx * hg[1] - ry * hg[0]);
          }
          // (its end: low in front of the body, just past its middle: from there the arm comes back to its side
          // in a short way; from in front of the other hip, the elbow against the chest, it came back through
          // the ribs)
          const len = T.upperLen + T.lowerLen;
          let ex = P[0] - ox * 0.06 * k + fx * 0.3 * k - P[sT], ey = hip[1] - P[sT + 1], ez = P[2] - oz * 0.06 * k + fz * 0.3 * k - P[sT + 2];
          const el = Math.hypot(ex, ey, ez) || 1;
          ex /= el; ey /= el; ez /= el;
          const ang = clamp(Math.acos(clamp(arc[0] * ex + arc[1] * ey + arc[2] * ez, -1, 1)), 1.5, 2.5);
          // (the way along the arc: its first derivative is the speed of the release, its last one is nought)
          const q = 1 - Math.pow(1 - f, clamp((arc[7] * Math.max(0.05, dur - tRel)) / (arc[6] * ang), 1.4, 3.2));
          const ca = Math.cos(ang * q), sa = Math.sin(ang * q), b = q * q;
          let dx = (arc[0] * ca + arc[3] * sa) * (1 - b) + ex * b, dy = (arc[1] * ca + arc[4] * sa) * (1 - b) + ey * b, dz = (arc[2] * ca + arc[5] * sa) * (1 - b) + ez * b;
          const dl = Math.hypot(dx, dy, dz) || 1;
          // (nearly straight at first, as it was at the release, and bent a little at the end)
          const rad = lerp(0.985 * len, Math.min(el, 0.93 * len), smooth(q)) / dl;
          const wx = P[sT] + dx * rad, wy = P[sT + 1] + dy * rad, wz = P[sT + 2] + dz * rad;
          // The arm swings round the shoulder as one piece: the elbow keeps the side it bends to and the hand
          // the way it was turned on the ball (fingers up and the palm to the target at the release: forwards
          // and down in front of the body, down and back at the hip), and the wrist snaps over the ball as it
          // leaves. (A pole chosen anew here turned the straight arm about its own length by 100 degrees in
          // the frame after the release.)
          const cx = arc[1] * dz - arc[2] * dy, cy = arc[2] * dx - arc[0] * dz, cz = arc[0] * dy - arc[1] * dx;
          const cl = Math.hypot(cx, cy, cz);
          if (cl > 1e-6 * dl) qaxis(cx / cl, cy / cl, cz / cl, Math.atan2(cl, arc[0] * dx + arc[1] * dy + arc[2] * dz), E, 0);
          else { E[0] = 0; E[1] = 0; E[2] = 0; E[3] = 1; }
          qrot(E, 0, relE[0], relE[1], relE[2], E, 4);
          armTo(rig, pose, T, wx, wy, wz, P[sT] + E[4], P[sT + 1] + E[5], P[sT + 2] + E[6]);
          ctx.wristGoal(0, wx, wy, wz, 1, true);
          const h4 = T.H * 4;
          qmul(E, 0, relH, 0, Q, h4);
          const fd = T.fingerDir, pn = T.palmNormal;
          qrot(Q, h4, fd[0], fd[1], fd[2], E, 4);
          qrot(Q, h4, pn[0], pn[1], pn[2], E, 8);
          qaxis(E[5] * E[10] - E[6] * E[9], E[6] * E[8] - E[4] * E[10], E[4] * E[9] - E[5] * E[8], 0.7 * smooth(f * 3.5), E, 0);
          qmul(E, 0, Q, h4, Q, h4);
          fingers(0, 0.05 + 0.2 * g, 0.7, 0.05);
        }
      }
      // The other arm: off the ball early in the wind-up, pointing at the target, then pulled in to the chest.
      const lead = wind ? smooth((u - 0.15) / 0.55) : 1;
      if (lead > 0.02) {
        // Direction of the aim from the leading shoulder, exaggerated sideways for readability.
        let ox = am[0] - P[sO], oy = am[1] - 0.2 * k - P[sO + 1], oz = am[2] - P[sO + 2];
        const ol = Math.hypot(ox, oy, oz) || 1;
        ox = ox / ol + tellYaw * 0.25; oy /= ol; oz /= ol;
        const reach = (0.46 - 0.3 * pull) * k;
        let wx = P[sO] + ox * reach - tx * 0.02 * k * (1 - pull) + tx * 0.05 * k * pull;
        let wy = P[sO + 1] + oy * reach - (0.04 + 0.2 * pull) * k;
        let wz = P[sO + 2] + oz * reach - 0.02 * k * pull;
        if (lead < 1 && holding) {
          // The hand comes off the ball and swings out to the target in one movement.
          wx = lerp(bm[0] - tx * (R + 0.03), wx, lead); wy = lerp(bm[1] - 0.03, wy, lead); wz = lerp(bm[2] - 0.1, wz, lead);
        }
        armTo(rig, pose, O, wx, wy, wz, P[sO] - tx * lerp(0.4, 0.5, lead), P[sO + 1] - lerp(0.7, 0.9, lead), P[sO + 2] - lerp(0.5, 0.2 + 0.6 * pull, lead));
        if (lead > 0.5) handAim(pose, O, ox, oy - 0.1, oz, tx * 0.3, -0.9, 0.1);
        fingers(1, 0.15 + 0.4 * pull, 0.5, 0.2);
      } else if (holding) {
        armTo(rig, pose, O, bm[0] - tx * (R + 0.03), bm[1] - 0.03, bm[2] - 0.1, P[sO] - tx * 0.4, P[sO + 1] - 0.7, P[sO + 2] - 0.5);
        fingers(1, 0.3, 0.9, 0.2);
      }
      if (holding && wind && lead < 0.12) {
        // The second hand stays on the ball while its arm reaches it; it does not bend the trunk after it.
        attach(1, true, bm[0], bm[1], bm[2], R, -tx * 0.86, -0.22, -0.42, tx * 0.3, -0.12, 0.93);
        ctx.att[1].light = true;
      }
      // The eyes are on the target from the wind-up to the end of the follow-through.
      ctx.look(am[0], am[1], am[2], 1);
      ctx.lookLock = true;
      return;
    }

    if (arm === 'throw') {
      // Push pass: a quick wrist pass from the chest towards the aim.
      const tim = TIMING.throw.push;
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      const tRel = tim.release * dur;
      const s = clamp01(p.armT / tRel);
      const f = clamp01((p.armT - tRel) / Math.max(0.05, dur - tRel));
      const turn = clamp(aimYaw, -0.9, 0.9);
      addTrunk(Q, turn * 0.15 * s, turn * 0.45 * smooth(s) + tx * 0.12 * (1 - s) - tx * 0.1 * f, 0.05 + 0.08 * s, 0, 0.3);
      refresh();
      if (holding) clearBall(R);
      const sT = T.U * 3, sO = O.U * 3;
      let ax = am[0] - P[sT], ay = am[1] - P[sT + 1], az = am[2] - P[sT + 2];
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al; ay /= al; az /= al;
      if (holding) {
        armTo(rig, pose, T, bm[0] - ax * (R + 0.05), bm[1] - 0.02, bm[2] - az * (R + 0.05), P[sT] + tx * 0.5, P[sT + 1] - 0.6, P[sT + 2] - 0.5);
        const e = smooth(s * 2);
        attach(0, true, bm[0], bm[1], bm[2], R,
          lerp(tx * 0.86, -ax * 0.9 + tx * 0.15, e), lerp(-0.22, -0.2, e), lerp(-0.42, -az * 0.9, e),
          lerp(-tx * 0.3, ax * 0.2, e), lerp(-0.12, 0.85, e), lerp(0.93, 0.4, e));
        fingers(0, 0.3, 0.9, 0.2);
        relValid = false;
      } else {
        releaseNow();
        const g = smooth(f);
        // The arm follows the ball out towards the receiver, then drops.
        coast(Math.max(0, p.armT - tRel), 0.09);
        armTo(rig, pose, T, fol[0], fol[1] - 0.14 * k * g * g, fol[2] - 0.06 * k * g, P[sT] + tx * 0.5, P[sT + 1] - 0.7, P[sT + 2] - 0.2);
        handAim(pose, T, ax, ay - 0.5 * clamp01(f * 3), az, 0, -1, 0.2);
        fingers(0, 0.05, 0.6, 0);
      }
      const away = smooth(s * 2.5);
      armTo(rig, pose, O, P[sO] - tx * 0.04 * k, P[sO + 1] - 0.3 * k, P[sO + 2] + 0.2 * k, P[sO] - tx * 0.5, P[sO + 1] - 0.9, P[sO + 2] - 0.4);
      if (holding && away < 0.3) attach(1, true, bm[0], bm[1], bm[2], R, -tx * 0.86, -0.22, -0.42, tx * 0.3, -0.12, 0.93);
      ctx.look(am[0], am[1], am[2], 1);
      return;
    }

    if (arm === 'catch') {
      // Both hands behind the point where the ball arrives, palms towards the ball. The aim of the simulation
      // is a point of the ball's path, not a promise that a body can get its hands there: it may be 3 or 4 m
      // up (a lob that passes overhead) or many metres away (a receiver who waits for a ball that is still
      // rolling elsewhere). The hands only ever go to a place a standing body reaches (catchPoint); beyond
      // it they wait in front of the chest, and the feet stay on the floor.
      let near = catchPoint(am, holding);
      let cx = cp[0], cy = cp[1], cz = cp[2];
      // The arms get to the ball in the time the simulation asks for before it lets them take it: at once
      // for a pass at chest height (it may be taken after 0.07 s), 0.22 s with an ease-in-out for a ball
      // near the floor (the whole body bends down to it).
      const deep = clamp01((rig.shoulderY - 0.5 * k - cy) / (0.6 * k));
      const amount = lerp(easeOut(p.armT / 0.14), smooth(p.armT / 0.22), deep) * near;
      const low = reachBody(cx, cy, cz, amount);
      refresh();
      // Where the ball comes from.
      let dx = cx - bm[0], dy = cy - bm[1], dz = cz - bm[2];
      const dl = Math.hypot(dx, dy, dz);
      if (dl > 0.3 && !holding) { dx /= dl; dy /= dl; dz /= dl; } else { dx = 0; dy = 0; dz = -1; }
      const under = low > 0.25 ? 1 : clamp01((rig.shoulderY * 0.62 - cy) / (0.25 * k));
      let within = true;
      if (!holding) {
        // That place is one the body reaches, not always one two arms reach: as high as a hand goes and as far
        // out as a hand goes at once (a lob that passes overhead) is 0.9 m from the shoulders. Hands held on
        // a point their arms are short of have two places to be, at full stretch towards it or thrown out to
        // the side with the wrist at its limit, and went from one to the other in a frame (0.6 m) when the
        // point came nearer. The point is brought in to where both wrists get to, towards the shoulders:
        // the arms are raised at it all the same, and the hands are held on it only when it is the ball's.
        // (Where the wrists get to: the length of the arm, and what the shoulder girdle and the trunk give when a
        // hand is short, arms.js assist(): a lean of 0.6 rad at most, which is worth nothing straight overhead.)
        const span = 0.98 * rig.armLen;
        const mx = (P[T.U * 3] + P[O.U * 3]) / 2, my = (P[T.U * 3 + 1] + P[O.U * 3 + 1]) / 2, mz = (P[T.U * 3 + 2] + P[O.U * 3 + 2]) / 2;
        let moved = 0;
        for (let it = 0; it < 4; it++) {
          let lack = 0;
          for (let i = 0; i < 2; i++) {
            const sd = i === 0 ? T : O, sg = i === 0 ? tx : -tx, s3 = sd.U * 3;
            // (the wrist of a hand on the ball there, see the grip below and arms.js)
            norm3(m, 0, sg * 0.72 + dx * 0.62, lerp(-0.12, -0.55, under) + dy * 0.6, dz * 0.62);
            norm3(m, 3, -sg * 0.25, lerp(0.92, -0.75, under), lerp(0.3, 0.6, under));
            const hl = 0.55 * sd.handLen;
            const wx = cx + m[0] * (R + 0.01) - m[3] * hl, wy = cy + m[1] * (R + 0.01) - m[4] * hl, wz = cz + m[2] * (R + 0.01) - m[5] * hl;
            const ux = wx - P[s3], uy = wy - P[s3 + 1], uz = wz - P[s3 + 2];
            const ul = Math.hypot(ux, uy, uz) || 1;
            const rx = P[s3] - P[3], ry = P[s3 + 1] - P[4], rz = P[s3 + 2] - P[5];
            const lean = Math.hypot(ry * uz - rz * uy, rz * ux - rx * uz, rx * uy - ry * ux) / ul;
            // (all of it downwards, where the body bends to the ball as well; upwards the hands were short of it)
            const down = clamp01((0.3 - uy / ul) / 0.5);
            lack = Math.max(lack, ul - span - lerp(0.55, 0.8, down) * lean - lerp(0.03, 0.05, down) * k);
          }
          if (lack < 0.003 * k) break;
          const d = Math.hypot(cx - mx, cy - my, cz - mz);
          if (d < 0.1 * k) break;
          const step = Math.min(d - 0.1 * k, lack * 1.15);
          cx += ((mx - cx) / d) * step; cy += ((my - cy) / d) * step; cz += ((mz - cz) / d) * step;
          moved += step;
        }
        within = moved < 0.03 * k;
      }
      for (let i = 0; i < 2; i++) {
        const sd = i === 0 ? T : O;
        const sg = i === 0 ? tx : -tx;
        const s3 = sd.U * 3;
        // (out of reach: the hands wait in front of the chest, open towards the ball)
        const wx = lerp(sg * 0.17 * k, cx + sg * (R + 0.02) - dx * 0.05, near);
        const wy = lerp(P[s3 + 1] - 0.22 * k, cy - dy * 0.05 + 0.02 - 0.06 * under, near);
        const wz = lerp(P[s3 + 2] + 0.3 * k, cz - dz * 0.05 + 0.06, near);
        armTo(rig, pose, sd, wx, wy, wz, P[s3] + sg * 0.5, P[s3 + 1] - 0.8, P[s3 + 2] - 0.4);
        // High balls: the hands form a W behind the ball, fingers up. Low balls and pick-ups: fingers down, hands under.
        attach(i, near >= 1 && within, cx, cy, cz, R,
          sg * 0.72 + dx * 0.62, lerp(-0.12, -0.55, under) + dy * 0.6, dz * 0.62,
          -sg * 0.25, lerp(0.92, -0.75, under), lerp(0.3, 0.6, under));
        if (near < 1) handAim(pose, sd, sg * 0.3, 0.8, 0.5, -sg * 0.3, -0.3, 0.9);
        // (raised at a point the arms are short of: open towards the ball, as they would be on it)
        else if (!within) handAim(pose, sd, -sg * 0.25, lerp(0.92, -0.75, under), lerp(0.3, 0.6, under), -(sg * 0.72 + dx * 0.62), -(lerp(-0.12, -0.55, under) + dy * 0.6), -dz * 0.62);
        fingers(i, 0.08, 1, -0.1);
      }
      ctx.look(bm[0], bm[1], bm[2], 1);
      return;
    }

    if (arm === 'block') {
      addTrunk(Q, 0, 0, -0.06, 0, 0.4);
      // The blocking points are at full stretch above the head: the blocker goes up on the toes with the arms.
      if (!air) ctx.rise = limbEase(p.armT, BLOCK_RISE);
      refresh();
      // The colliders start from the ready position whenever the simulation starts a block, and it starts one
      // again at the take-off of a blocker whose arms are up already, or for a player whose arms were
      // anywhere (running): hands put on them in that frame came down 0.9 m and went up again, or jumped
      // there. Hands that are not where the colliders start take the time a limb takes to get onto them.
      const again = blockFrame !== ctx.frame - 1 || p.armT < blockArmT - 1e-6;
      blockFrame = ctx.frame; blockArmT = p.armT;
      let gw = 1;
      if (again && !ctx.snap) {
        let far = 0;
        for (const sg of [1, -1]) {
          blockHand(p, sg, BH);
          ctx.toModel(BH.x, BH.y, BH.z, m, 0);
          const sd = sg > 0 ? rig.R : rig.L, o = sd === T ? 0 : 3, hl = sd.handLen * 0.85;
          far = Math.max(far, Math.hypot(m[0] + sd.sx * 0.08 * hl - ctx.wristEnd[o], m[1] - 0.99 * hl - ctx.wristEnd[o + 1], m[2] - 0.08 * hl - ctx.wristEnd[o + 2]));
        }
        blockT = far > 0.2 * k ? 0 : REACH_SWAP;
      }
      if (blockT < REACH_SWAP) { blockT += ctx.dt; gw = smooth(blockT / REACH_SWAP); }
      for (const sg of [1, -1]) {
        // blockHand: side +1 is the right hand.
        blockHand(p, sg, BH);
        ctx.toModel(BH.x, BH.y, BH.z, m, 0);
        const sd = sg > 0 ? rig.R : rig.L;
        const s3 = sd.U * 3;
        const hl = sd.handLen * 0.85;
        const wx = m[0] + sd.sx * 0.08 * hl, wy = m[1] - 0.99 * hl, wz = m[2] - 0.08 * hl;
        armTo(rig, pose, sd, wx, wy, wz, P[s3] + sd.sx * 0.7, P[s3 + 1] + 0.1, P[s3 + 2] + 0.5);
        handAim(pose, sd, -sd.sx * 0.08, 0.99, 0.08, 0, -0.1, 1);
        // The simulation raises its colliders the way an arm moves (ease-in-out from the ready position):
        // the shown hands are on them from the first frame.
        ctx.handGoal(sd === T ? 0 : 1, m[0], m[1], m[2], gw);
      }
      fingers(0, -0.12, 1, -0.3); fingers(1, -0.12, 1, -0.3);
      ctx.look(bm[0], bm[1], bm[2], 1);
      return;
    }

    if (arm === 'reach') {
      reachInfo(p, RI);
      ctx.toModel(RI.x, RI.y, RI.z, m, 0);
      const isFoot = RI.limb.charCodeAt(0) === 102; // 'f'
      const sd = RI.side > 0 ? rig.R : rig.L;
      const od = RI.side > 0 ? rig.L : rig.R;
      const kk = RI.k;
      const posed = ctx.legs === 'pose'; // a dive: the stance layer already throws the body at the ball
      // The limb is exactly where the simulation has it from the first frame (the collider leaves the ready
      // position with an ease-in-out, as a limb does); at the very end of a dive the body is on the floor
      // and the hand comes down with it.
      let gw = 1;
      if (p.stance === 'dive' && p.stanceDur > 0) gw *= 1 - sstep(0.8, 1, p.stanceT / p.stanceDur);
      // The simulation chooses the limb from the side the ball is on, in every tick: when the ball crosses
      // the body during a reach its collider is on the other hand (or foot) at once. A limb is not: the new
      // one takes the time a limb takes to get there (it is short of its collider for those few frames).
      const limb = (isFoot ? 2 : 0) + (RI.side > 0 ? 1 : 0);
      if (reachFrame === ctx.frame - 1 && limb !== reachLimb && !ctx.snap) reachT = 0;
      reachFrame = ctx.frame; reachLimb = limb;
      if (reachT < REACH_SWAP) { reachT += ctx.dt; gw *= smooth(reachT / REACH_SWAP); }
      if (isFoot) {
        // Low save with the leg: the body sinks on the other leg, hands stay ready.
        // (the foot leaves the place its stride has it at, which is not the place the collider starts from)
        ctx.footGoal(sd === rig.L ? 0 : 1, m[0], m[1], m[2], gw * smooth(clamp01(p.armT / FOOT_GO)));
        const lat = clamp01(Math.abs(m[0]) / (0.9 * k));
        if (!posed) {
          addTrunk(Q, 0, 0, 0.1 * kk, sd.sx * 0.22 * kk * lat, 0.5);
          ctx.hipDrop += 0.3 * k * kk * lat;
          hip[0] += sd.sx * 0.22 * k * kk * lat;
        }
        refresh();
        for (const a of posed ? [] : [rig.L, rig.R]) {
          const low = a === sd ? 0.35 * kk : 0;
          armRel(a, a.sx * (0.24 + 0.1 * low), -0.2 - 0.55 * low, 0.2, a.sx * 0.6, -0.5, -0.3);
          handAim(pose, a, a.sx * 0.2, 0.6 - 1.5 * low, 0.6, 0, 0, 1);
        }
      } else {
        // Hand save or steal: the trunk follows the hand, the other arm balances.
        const lat = clamp(m[0] / (1.0 * k), -1, 1);
        const up = clamp((m[1] - rig.shoulderY) / (0.7 * k), -1, 1);
        if (!posed) {
          addTrunk(Q, lat * 0.12 * kk, lat * 0.3 * kk, -0.1 * kk * Math.max(0, up), -lat * 0.34 * kk, 0.45);
          hip[0] += lat * 0.1 * k * kk;
        }
        refresh();
        const s3 = sd.U * 3;
        let rx = m[0] - P[s3], ry = m[1] - P[s3 + 1], rz = m[2] - P[s3 + 2];
        const rl = Math.hypot(rx, ry, rz) || 1;
        rx /= rl; ry /= rl; rz /= rl;
        const hl = sd.handLen * 0.85;
        armTo(rig, pose, sd, m[0] - rx * hl, m[1] - ry * hl, m[2] - rz * hl, P[s3] + sd.sx * 0.3, P[s3 + 1] - 0.5, P[s3 + 2] - 0.6);
        handAim(pose, sd, rx, ry, rz, 0, -0.15, 1);
        // (while the turn of the hand still blends from the ready pose, the goal is the middle of the hand as it is turned)
        if (p.armT < 0.2) ctx.handGoal(sd === T ? 0 : 1, m[0], m[1], m[2], gw);
        else ctx.wristGoal(sd === T ? 0 : 1, m[0] - rx * hl, m[1] - ry * hl, m[2] - rz * hl, gw);
        // The other hand stays in the ready position, a little lower as a counterweight.
        const o3 = od.U * 3;
        if (!posed) armTo(rig, pose, od, od.sx * LIMB.handReady[2] * k, (LIMB.handReady[1] - 0.12 * kk) * k, LIMB.handReady[0] * k, P[o3] + od.sx * 0.6, P[o3 + 1] - 0.6, P[o3 + 2] - 0.4);
        if (!posed) handAim(pose, od, od.sx * 0.3, 0.7, 0.6, 0, 0, 1);
      }
      fingers(0, -0.1, 1, -0.3); fingers(1, -0.1, 1, -0.3);
      ctx.look(bm[0], bm[1], bm[2], 1);
    }
  }

  return { evaluate };
}
