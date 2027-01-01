// Arm constraints of the animator: hands on the authoritative ball, wrists on the limb points the
// simulation uses for its colliders, and what the rest of the body does to make that possible
// (shoulder girdle, trunk, hips), with the anatomy of elbow, forearm and wrist respected.
import { NB, J, fkChain } from './rig.js';
import { solveLimb, swivelLimb } from './ik.js';
import { qmul, qmulConjA, qmulConjB, qrot, qaxis, qalign, qnlerp, clamp, smooth, lerp, damp } from './math.js';

const TMP = new Float64Array(28);
const V = new Float64Array(16);
// Fastest turn of an elbow about the line from shoulder to wrist (radians per second).
const SWIVEL_RATE = 16;

/**
 * @param {object} ctx shared state of the animator (rig, Q, P, hip, att, ...)
 * @param {object[]} hands the two arm descriptions of the rig: throwing side first
 * @returns {{constrain: function(number, number): void, remember: function(): void}}
 */
export function createArms(ctx, hands) {
  const { rig, Q, P, hip } = ctx;
  const k = rig.scale;
  const elbowPrev = new Float64Array(6); // elbow relative to its shoulder at the end of the last frame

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
    if (!allowHip && measure() && over > 0 && over > ctx.need[3]) { ctx.need[0] = dx * over; ctx.need[1] = dy * over; ctx.need[2] = dz * over; ctx.need[3] = over; }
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

  function constrain(dt, pass) {
    const held = ctx.ballHeld;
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
        {
          // A ball held against the shoulder: the palm goes round to its far side, an elbow cannot fold flat.
          const s3 = side.U * 3;
          const cx = a.c[0] - P[s3], cy = a.c[1] - P[s3 + 1], cz = a.c[2] - P[s3 + 2];
          const cd = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
          const push = clamp((0.34 * k - cd) / (0.12 * k), 0, 1.6);
          if (push > 0) {
            gx += (cx / cd) * push; gy += (cy / cd) * push; gz += (cz / cd) * push;
            l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
            gx /= l; gy /= l; gz /= l;
          }
        }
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
        // (a hand marked light goes as far as its arm reaches, it does not pull the trunk along)
        if (!a.light) assist(side, wx, wy, wz, !a.soft && (pass === 0 || ctx.legs !== 'gait'));
        solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
        if (relieveShoulder(side)) solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
        TMP[4] = TMP[20]; TMP[5] = TMP[21]; TMP[6] = TMP[22]; TMP[7] = TMP[23];
        Q[side.H * 4] = TMP[4]; Q[side.H * 4 + 1] = TMP[5]; Q[side.H * 4 + 2] = TMP[6]; Q[side.H * 4 + 3] = TMP[7];
      } else if (a.goal) {
        if (pass === 0) { a.px = P[h]; a.py = P[h + 1]; a.pz = P[h + 2]; }
        const w = a.gw;
        let gx = a.gx, gy = a.gy, gz = a.gz;
        const hq = side.H * 4;
        if (a.point) {
          // The goal is for the middle of the hand: the wrist goes where the hand, turned as it is now (its
          // turn may still be blending), puts its middle on the point. The hand keeps that turn.
          const m = side.handLen * 0.85;
          qrot(Q, hq, side.fingerDir[0] * m, side.fingerDir[1] * m, side.fingerDir[2] * m, TMP, 24);
          gx -= TMP[24]; gy -= TMP[25]; gz -= TMP[26];
          TMP[20] = Q[hq]; TMP[21] = Q[hq + 1]; TMP[22] = Q[hq + 2]; TMP[23] = Q[hq + 3];
        }
        const wx = lerp(a.px, gx, w), wy = lerp(a.py, gy, w), wz = lerp(a.pz, gz, w);
        if (w > 0.5) assist(side, wx, wy, wz, pass === 0 || ctx.legs !== 'gait');
        solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
        if (a.point) { Q[hq] = TMP[20]; Q[hq + 1] = TMP[21]; Q[hq + 2] = TMP[22]; Q[hq + 3] = TMP[23]; }
      }
      if (pass === 1) {
        if (calmElbow(side, i, a)) {
          // The slowed elbow may be left too far behind the back: the rib cage turns with it.
          const hq = side.H * 4;
          const wx = P[h], wy = P[h + 1], wz = P[h + 2];
          TMP[20] = Q[hq]; TMP[21] = Q[hq + 1]; TMP[22] = Q[hq + 2]; TMP[23] = Q[hq + 3];
          if (relieveShoulder(side)) {
            solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
            if (a.on || a.w > 0) { Q[hq] = TMP[20]; Q[hq + 1] = TMP[21]; Q[hq + 2] = TMP[22]; Q[hq + 3] = TMP[23]; }
          }
        }
        settleWrist(side, a);
        a.live = a.on;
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
    // Captured elbows sometimes fold further than this body can (thicker arms): open them to 150 degrees.
    const u = side.upperDir;
    qrot(Q, side.U * 4, u[0], u[1], u[2], V, 3);
    qrot(Q, l, d[0], d[1], d[2], V, 0);
    const cosB = V[0] * V[3] + V[1] * V[4] + V[2] * V[5];
    if (cosB < -0.866) {
      const ax = V[4] * V[2] - V[5] * V[1], ay = V[5] * V[0] - V[3] * V[2], az = V[3] * V[1] - V[4] * V[0];
      const al = Math.sqrt(ax * ax + ay * ay + az * az);
      if (al > 1e-4) {
        qaxis(ax / al, ay / al, az / al, -(Math.acos(Math.max(-1, cosB)) - 2.618), TMP, 0);
        qmul(TMP, 0, Q, l, Q, l);
        qmul(TMP, 0, Q, h, Q, h);
        fkChain(rig, Q, P, side.H, side.H);
      }
    }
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
    // What remains between forearm and hand is limited to what a wrist bends. The side it bends to is
    // the one of the previous frame (near half a turn the shortest way flips from frame to frame).
    const max = 1.25;
    const r = a.rq;
    for (let round = 0; round < 2; round++) {
      qmulConjA(Q, l, Q, h, TMP, 0);
      if (!ctx.snap && a.rv && TMP[0] * r[0] + TMP[1] * r[1] + TMP[2] * r[2] + TMP[3] * r[3] < 0) { TMP[0] = -TMP[0]; TMP[1] = -TMP[1]; TMP[2] = -TMP[2]; TMP[3] = -TMP[3]; }
      if (TMP[3] < -0.76) { TMP[0] = -TMP[0]; TMP[1] = -TMP[1]; TMP[2] = -TMP[2]; TMP[3] = -TMP[3]; } // far past half a turn
      if (round === 0) { r[0] = TMP[0]; r[1] = TMP[1]; r[2] = TMP[2]; r[3] = TMP[3]; a.rv = true; }
      const vl = Math.sqrt(TMP[0] * TMP[0] + TMP[1] * TMP[1] + TMP[2] * TMP[2]);
      if (2 * Math.atan2(vl, TMP[3]) <= max || vl < 1e-6) break;
      qaxis(TMP[0] / vl, TMP[1] / vl, TMP[2] / vl, max, TMP, 0);
      qmul(Q, l, TMP, 0, TMP, 4);
      if (a.on && a.w >= 1) {
        // Keep the palm on the ball: the wrist moves with the corrected hand, the arm follows.
        qrot(TMP, 4, side.palm[0], side.palm[1], side.palm[2], V, 3);
        const pn = side.palmNormal;
        qrot(TMP, 4, -pn[0], -pn[1], -pn[2], V, 6); // where the palm now looks from
        const rr = a.R + 0.003;
        const wx = a.c[0] + V[6] * rr - V[3], wy = a.c[1] + V[7] * rr - V[4], wz = a.c[2] + V[8] * rr - V[5];
        solveLimb(Q, P, side.U, side.L, side.H, side.upperLen, side.lowerLen, side.elbowHinge, wx, wy, wz, 0.9995);
      }
      Q[h] = TMP[4]; Q[h + 1] = TMP[5]; Q[h + 2] = TMP[6]; Q[h + 3] = TMP[7];
    }
  }

  /**
   * The elbow does not jump around the line from shoulder to wrist: when a solve (or a change of
   * state) puts it far from where it was a frame ago, it travels there at a human speed.
   */
  function calmElbow(side, i, a) {
    if (ctx.snap) return false;
    const s = side.U * 3, e = side.L * 3, h = side.H * 3;
    let ax = P[h] - P[s], ay = P[h + 1] - P[s + 1], az = P[h + 2] - P[s + 2];
    const al = Math.sqrt(ax * ax + ay * ay + az * az);
    if (al < 0.05 * k) return false;
    ax /= al; ay /= al; az /= al;
    let ex = P[e] - P[s], ey = P[e + 1] - P[s + 1], ez = P[e + 2] - P[s + 2];
    let t = ex * ax + ey * ay + ez * az;
    ex -= ax * t; ey -= ay * t; ez -= az * t;
    let qx = elbowPrev[i * 3], qy = elbowPrev[i * 3 + 1], qz = elbowPrev[i * 3 + 2];
    t = qx * ax + qy * ay + qz * az;
    qx -= ax * t; qy -= ay * t; qz -= az * t;
    const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
    // A straight arm has no swivel to keep, and neither has an arm whose line has swung right round.
    if (el < 0.05 * k || ql < 0.09 * k) return false;
    const c = (ex * qx + ey * qy + ez * qz) / (el * ql);
    const sn = ((ey * qz - ez * qy) * ax + (ez * qx - ex * qz) * ay + (ex * qy - ey * qx) * az) / (el * ql);
    const ang = Math.abs(Math.atan2(sn, c));
    const max = SWIVEL_RATE * ctx.dt;
    if (ang <= max) return false;
    const free = !(a.on || a.w > 0);
    if (free) qmulConjA(Q, side.L * 4, Q, side.H * 4, TMP, 0);
    swivelLimb(Q, P, side.U, side.L, side.H, P[s] + qx, P[s + 1] + qy, P[s + 2] + qz, (ang - max) / ang);
    if (free) qmul(Q, side.L * 4, TMP, 0, Q, side.H * 4); // a free hand turns with its forearm
    return true;
  }

  /** Call once at the end of a frame. */
  function remember() {
    for (let i = 0; i < 2; i++) {
      const s = hands[i].U * 3, e = hands[i].L * 3;
      elbowPrev[i * 3] = P[e] - P[s]; elbowPrev[i * 3 + 1] = P[e + 1] - P[s + 1]; elbowPrev[i * 3 + 2] = P[e + 2] - P[s + 2];
    }
  }

  return { constrain, remember };
}
