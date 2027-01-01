// The arm layer: carry, dribble, wind-up, throw, catch, block and reach, posed on top of the
// stance layer. Procedural (the library has no handball throw): the trunk winds and unwinds as a
// kinetic chain (pelvis first, rib cage after), the arms are placed with IK, and the hands are
// attached to the authoritative ball on a grip that slides smoothly around it.
//
// Everything is in model space (x = left, y = up, z = forward). `tx` is the model X of the
// throwing side (-1 for a right-hander), so lateral offsets written `tx * a` are on that side.
import { J, fkChain } from './rig.js';
import { armTo, handAim } from './pose.js';
import { qeuler, qaxis, qmul, clamp, clamp01, smooth, easeOut, easeIn, lerp, sstep } from './math.js';
import { TIMING } from '../../../sim/contracts.js';
import { reachInfo, blockHand, limbEase, LIMB, BLOCK_RISE } from '../../../sim/body.js';

const E = new Float64Array(16);
const RI = { limb: 'handR', side: 1, k: 0, radius: 0.11, local: [0, 0, 0], x: 0, y: 0, z: 0 };
const BH = { x: 0, y: 0, z: 0 };
// The reach of a catch, reference metres: above the shoulders (the simulation's own limit, handling.js
// checkCatches), in front of the body axis at least, and away from it at most (high ball, ball on the floor).
// Seconds a foot takes to leave its stride for the collider of a leg save.
const FOOT_GO = 0.1;
// Seconds a limb takes to come onto its collider when the simulation changes the limb in the middle of a reach.
const REACH_SWAP = 0.12;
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
  let reachFrame = -9, reachLimb = -1, reachT = 1; // the limb of the reach in the last frame, time since it changed

  const refresh = () => fkChain(rig, Q, P, 1, J.HAND_R);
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
  const lean = new Float64Array(2); // pitch and roll of the trunk that carry the throwing shoulder
  const cp = new Float64Array(3); // where the hands go for a ball that is not held yet (catchPoint)
  const relV = new Float64Array(3);
  const fol = new Float64Array(3);
  /** Start of a follow-through: the hand leaves the ball where it is and at the speed it has. */
  function releaseNow() {
    if (relValid) return;
    for (let c = 0; c < 3; c++) { rel[c] = ctx.wristPrev[c]; relV[c] = ctx.wristVel[c]; }
    const v = Math.hypot(relV[0], relV[1], relV[2]);
    if (v > 14) { relV[0] *= 14 / v; relV[1] *= 14 / v; relV[2] *= 14 / v; }
    relValid = true;
  }
  /** Where the wrist is `tau` seconds after the release if nothing but its own braking acts on it. */
  function coast(tau, stop) {
    const t = Math.min(tau, stop);
    const d = t - (t * t) / (2 * stop);
    fol[0] = rel[0] + relV[0] * d; fol[1] = rel[1] + relV[1] * d; fol[2] = rel[2] + relV[2] * d;
  }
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
      // The tell: the body turns and tilts towards the chosen corner, more than the true angle.
      const tellYaw = clamp(aimYaw * 1.8, -0.5, 0.5);
      const high = clamp((am[1] - 1.1 * k) / (0.9 * k), -1, 1);
      // Kinetic chain: the pelvis starts turning back first, the rib cage follows about 0.05 s later.
      const sP = easeIn(clamp01(s * 1.25)) * 0.6 + clamp01(s * 1.25) * 0.4;
      const sC = easeIn(clamp01((s - 0.14) / 0.86));
      const back = side ? 0.62 : 0.8;
      const fwd = side ? 0.42 : 0.38;
      const yawP = tx * (back * 0.6 * u - (back * 0.6 + fwd * 0.5) * sP - 0.12 * easeOut(f)) + tellYaw * 0.4;
      const yawC = tx * (back * u - (back + fwd) * sC - 0.28 * easeOut(f)) + tellYaw;
      const sway = Math.sin(hold * 5.2) * 0.012 * clamp01(hold * 4);
      const sT = T.U * 3, sO = O.U * 3;
      const share = air ? 0.5 : 0.36;
      // (the weight goes onto the front leg; over-arm the hips stay back under a trunk that leans into the throw)
      const fwdHip = (side ? 0.1 * sC : 0.03 * sC) + 0.05 * easeOut(f);
      if (!air) { hip[2] += fwdHip * k; P[2] += fwdHip * k; }
      if (side) {
        addTrunk(Q, yawP, yawC, 0.1 * u + 0.12 * sC + 0.1 * easeOut(f), -tx * (0.24 * u - 0.1 * sC), share);
      } else {
        // Over-arm: the trunk turns as styled above, and leans so that the throwing shoulder sits where a
        // thrower's does under the authoritative ball: when cocked the ball is behind the shoulder and a
        // forearm outside it (elbow high, bent near a right angle); at the release it is well in front of the
        // shoulder and further out (the arm inclined forwards and outwards, the trunk leaning away from it).
        addTrunk(Q, yawP, yawC, 0, 0, share);
        refresh();
        // On the floor the thrower rises onto the balls of the feet as the arm comes through: tall at the release.
        if (!air) { ctx.rise = smooth(clamp01(wind ? (p.armT - 0.06) / 0.2 : 1)) * (1 - smooth(f)) * (1 - 0.45 * s); }
        if (holding) {
          const lever = Math.max(0.3 * k, P[sT + 1] - hip[1]);
          const dz = bm[2] - lerp(-0.1, 0.1, s) * k - P[sT + 2];
          const dx = bm[0] - tx * lerp(0.2, 0.34, s) * k - P[sT];
          lean[0] = clamp(dz / lever, -0.4, 0.55) * u;
          lean[1] = clamp(-dx / lever * 0.8, -0.3, 0.3) * u;
        }
        const g = smooth(f);
        addTrunk(Q, 0, 0, lean[0] - 0.05 * high * u * (1 - s) + sway + (air ? 0.2 : 0.12) * g, lean[1] * (1 - 0.5 * g), share);
      }
      refresh();
      if (holding) clearBall(R, side ? 0 : 1);
      // Aim direction from the throwing shoulder (model space).
      let ax = am[0] - P[sT], ay = am[1] - P[sT + 1], az = am[2] - P[sT + 2];
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al; ay /= al; az /= al;
      if (holding) {
        // Throwing arm: coarse placement near the ball, the attachment below makes it exact.
        const e = wind ? u : 1;
        if (side) {
          armTo(rig, pose, T, bm[0] + tx * 0.02, bm[1] + 0.02, bm[2] - (R + 0.05), P[sT] + tx * 0.6, P[sT + 1] - 0.5 - 0.3 * s, P[sT + 2] - 0.7 + 0.9 * s);
          attach(0, true, bm[0], bm[1], bm[2], R,
            lerp(tx * 0.86, tx * 0.3 - ax * 0.6 * s, e), lerp(-0.22, -0.1, e), lerp(-0.42, -0.95 + 0.2 * s, e),
            lerp(-tx * 0.3, tx * 0.95, e), lerp(-0.12, -0.25, e), lerp(0.93, 0.1 + 0.5 * s, e));
        } else {
          armTo(rig, pose, T, bm[0] + tx * 0.03, bm[1] - (R + 0.04) * (1 - s), bm[2] - (R + 0.05), P[sT] + tx * (1 - 0.5 * s), P[sT + 1] + 0.05 + 0.4 * s, P[sT + 2] - 0.45 + 1.0 * s);
          // Grip: from the side of the ball (carry) to under and behind it (cocked), to behind it (release).
          attach(0, true, bm[0], bm[1], bm[2], R,
            lerp(tx * 0.86, tx * 0.12 - ax * 0.75 * s, e), lerp(-0.22, -0.5 + 0.38 * s - ay * 0.5 * s, e), lerp(-0.42, -0.86 - 0.1 * s, e),
            lerp(-tx * 0.3, tx * 0.12, e), lerp(-0.12, 0.8, e), lerp(0.93, -0.55 + 0.75 * s, e));
        }
        fingers(0, 0.32, 0.95, 0.25);
        relValid = false;
      } else {
        // After the release: the arm whips through and across the body, the wrist snapped.
        releaseNow();
        const g = smooth(f);
        // The hand keeps the speed it had at the release and brakes, then swings down across the body.
        coast(Math.max(0, p.armT - tRel), 0.11);
        const ex = side ? -tx * 0.2 * k : -tx * 0.16 * k;
        const ey = side ? 0.96 * k : 1.0 * k;
        const ez = side ? 0.4 * k : 0.36 * k;
        armTo(rig, pose, T, lerp(fol[0], ex, g), lerp(fol[1], ey, g), lerp(fol[2], ez, g),
          P[sT] + tx * lerp(side ? 0.6 : 0.4, 0.35, g), P[sT + 1] + lerp(side ? -0.8 : 0.35, -0.4, g), P[sT + 2] + lerp(side ? 0.2 : 0.5, 0, g));
        const snap = clamp01(f * 3);
        handAim(pose, T, ax * (1 - snap * 0.3), ay - 0.75 * snap, az, ax * 0.2, -snap * 0.8 - 0.1, -1 + snap * 0.6);
        fingers(0, 0.05 + 0.2 * g, 0.7, 0.05);
      }
      // The other arm: off the ball early in the wind-up, pointing at the target, then pulled in to the chest.
      const lead = wind ? smooth((u - 0.15) / 0.55) : 1;
      const pull = smooth(s * 1.3) * 0.85 + 0.15 * easeOut(f);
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
      ctx.look(am[0], am[1], am[2], 1);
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
      const near = catchPoint(am, holding);
      const cx = cp[0], cy = cp[1], cz = cp[2];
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
        attach(i, near >= 1, cx, cy, cz, R,
          sg * 0.72 + dx * 0.62, lerp(-0.12, -0.55, under) + dy * 0.6, dz * 0.62,
          -sg * 0.25, lerp(0.92, -0.75, under), lerp(0.3, 0.6, under));
        if (near < 1) handAim(pose, sd, sg * 0.3, 0.8, 0.5, -sg * 0.3, -0.3, 0.9);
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
        ctx.handGoal(sd === T ? 0 : 1, m[0], m[1], m[2], 1);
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
