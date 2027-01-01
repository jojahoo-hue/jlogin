// Helpers shared by the AI modules: pass lanes, shot quality, arc coordinates around a goal,
// receiving a pass, chasing a free ball.

import { ARM, BALL_STATE, TIMING, COURT, goalDistance, inGoalArea } from './contracts.js';
import { DT, KIND, setArm, setAim, clamp, hyp, onAreaFloor, ballOnAreaFloor } from './state.js';
import { localToWorld, HOLD, handSign } from './body.js';
import { ballAhead } from './ballphys.js';
import { passReach, CATCH_RADIUS, CATCH_TOP } from './handling.js';
import { moveTo, facePoint } from './motion.js';

const _a = { x: 0, y: 0, z: 0 };
const _h = { x: 0, y: 0, z: 0 };
const RING = { LW: 0, LB: 1, CB: 2, RB: 3, RW: 4, PV: 2 };

/** Position of a role on the attacking ring (LW 0 .. RW 4); the pivot counts as the centre. */
export function ringIndex(p) {
  return RING[p.role] === undefined ? 2 : RING[p.role];
}

/** Arc coordinate of a point around the goal at x = side * 20 (0 in front, +-1.5 at the posts). */
export function arcOf(x, z, side, r = 6.5) {
  if (Math.abs(z) <= COURT.goalHalfWidth) return z;
  const dx = Math.max(0, COURT.halfLength - side * x);
  const phi = Math.atan2(Math.abs(z) - COURT.goalHalfWidth, dx);
  return Math.sign(z) * (COURT.goalHalfWidth + r * phi);
}

/** Point at arc coordinate `a` on the curve at distance r from the goal. */
export function arcPoint(a, r, side, out) {
  const aa = Math.abs(a);
  if (aa <= COURT.goalHalfWidth) {
    out.x = side * (COURT.halfLength - r);
    out.z = a;
    return out;
  }
  const phi = Math.min(Math.PI / 2, (aa - COURT.goalHalfWidth) / 6.5);
  out.x = side * (COURT.halfLength - r * Math.cos(phi));
  out.z = Math.sign(a) * (COURT.goalHalfWidth + r * Math.sin(phi));
  return out;
}

/** Distance from point (px, pz) to the segment a-b, and the parameter of the closest point (in _seg.t). */
export const _seg = { t: 0 };
/** Distance from (px, pz) to the segment a-b; the position along it (0..1) is left in _seg.t. */
export function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 1e-9 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  _seg.t = t;
  return hyp(px - ax - dx * t, pz - az - dz * t);
}

/**
 * How clear a pass lane is: the smallest distance between an opponent and the lane, less what
 * that opponent can cover while the ball travels. Negative means somebody is on the lane.
 */
export function laneClearance(M, team, x0, z0, x1, z1, speed) {
  const len = hyp(x1 - x0, z1 - z0);
  let best = 9;
  for (let i = 0; i < 14; i++) {
    const o = M.players[i];
    if (o.team === team || !o.onCourt) continue;
    const d = segDist(o.x, o.z, x0, z0, x1, z1);
    const t = _seg.t;
    if (t < 0.06) continue;
    const eff = d - 1.5 * ((t * len) / speed) - (o.stance === 'defend' ? 0.25 : 0);
    if (eff < best) best = eff;
  }
  return best;
}

/** Distance to the nearest opposing court player. */
export function pressure(M, p) {
  let best = 99;
  for (let i = 0; i < 14; i++) {
    const o = M.players[i];
    if (o.team === p.team || !o.onCourt || o.isGK) continue;
    const d = hyp(o.x - p.x, o.z - p.z);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Quality (0..1) of a shot taken by `team` from (x, z): distance, opening angle of the goal, and
 * defenders standing in the lane.
 */
export function shotQuality(M, team, x, z) {
  const side = M.dir[team];
  const d = goalDistance(x, z, side);
  if (d > 13.5) return 0;
  const gx = side * COURT.halfLength - x;
  const z1 = COURT.goalHalfWidth - z;
  const z2 = -COURT.goalHalfWidth - z;
  const c = (gx * gx + z1 * z2) / (hyp(gx, z1) * hyp(gx, z2) || 1);
  const width = Math.acos(c < -1 ? -1 : c > 1 ? 1 : c);
  const angleF = clamp(width / 0.3, 0, 1);
  const distF = d < 6.8 ? 0.95 : d < 9.5 ? 0.95 - (d - 6.8) * 0.17 : Math.max(0, 0.49 - (d - 9.5) * 0.13);
  let cover = 0;
  const len = hyp(gx, z);
  const ux = gx / (len || 1);
  const uz = -z / (len || 1);
  for (let i = 0; i < 14; i++) {
    const o = M.players[i];
    if (o.team === team || !o.onCourt || o.isGK) continue;
    const rx = o.x - x;
    const rz = o.z - z;
    const along = rx * ux + rz * uz;
    if (along < 0.2 || along > 4) continue;
    const lat = Math.abs(rx * uz - rz * ux);
    if (lat > 0.95) continue;
    const cv = (1 - lat / 0.95) * (along < 2.2 ? 1 : (4 - along) / 1.8);
    if (cv > cover) cover = cv;
  }
  return distF * (0.3 + 0.7 * angleF) * (1 - 0.62 * cover);
}

/**
 * Where the raised arms of p will take the ball: the point of its path where it comes within CATCH_RADIUS
 * of the catch point in front of the chest (HOLD.catch), which is where checkCatches takes it, and not
 * the point where it would reach the axis of the body. The height stays within what the arms can take.
 */
export function catchPoint(M, p, out) {
  const b = M.ball;
  localToWorld(p, HOLD.catch[0], HOLD.catch[1], HOLD.catch[2] * handSign(p), _h);
  // Motion of the ball as the hands see it (they travel with the body).
  const wx = b.vx - p.vx;
  const wz = b.vz - p.vz;
  const rx = b.x - _h.x;
  const rz = b.z - _h.z;
  const w2 = wx * wx + wz * wz;
  const c = rx * rx + rz * rz - CATCH_RADIUS * CATCH_RADIUS;
  const bq = rx * wx + rz * wz;
  let tau = 0;
  if (w2 > 0.25 && bq < 0) {
    // The closest approach; when the path enters the catch circle, the ball is taken in the tick of the
    // entry, at the point of that tick's travel which is closest to the hands (as checkCatches does).
    tau = -bq / w2;
    const disc = bq * bq - w2 * c;
    if (disc > 0) {
      const enter = c > 0 ? (-bq - Math.sqrt(disc)) / w2 : 0;
      const tickEnd = (Math.floor(enter / DT) + 1) * DT;
      if (tickEnd < tau) tau = tickEnd;
    }
  }
  ballAhead(b, tau > 0.4 ? 0.4 : tau, out);
  const top = p.y + CATCH_TOP * p.scale;
  if (out.y > top) out.y = top;
  return out;
}

const CATCH_AIM_SPEED = 6; // m/s the aim of raised arms travels when the point where the ball will be taken changes

/**
 * Raises the arms to catch: the aim follows the point where the ball will be taken.
 * A court player does not reach for a ball that lies or rolls in a goal area (it is the goalkeeper's), and
 * none with a foot in an area reaches for any ball, with one exception: `reach` says that the user steers
 * his or her player at the ball there. Those arms go up, and touching the ball is whistled (handling.js).
 */
export function raiseCatch(M, p, reach = false) {
  const fresh = p.arm !== ARM.CATCH;
  if (!p.isGK && M.mode === 'match') {
    const inside = onAreaFloor(p);
    if (inside ? !reach : p.inArea || ballOnAreaFloor(M.ball)) return;
  }
  if (fresh) {
    if (p.arm !== ARM.FREE || p.noCatchT > 0) return;
    setArm(p, ARM.CATCH);
  }
  p.armHold = 0.22;
  catchPoint(M, p, _a);
  if (!fresh) {
    // The point where the ball will be taken can change at once (a bounce, a ball that stops coming closer);
    // arms cannot. The aim goes to the new point as fast as hands travel, on top of the speed of the ball
    // (it follows a ball that flies by). The catch itself does not depend on it (see checkCatches).
    const b = M.ball;
    const dx = _a.x - p.aimX, dy = _a.y - p.aimY, dz = _a.z - p.aimZ;
    const d = Math.hypot(dx, dy, dz);
    const max = (Math.hypot(b.vx, b.vy, b.vz) + CATCH_AIM_SPEED) * DT;
    if (d > max) { const k = max / d; _a.x = p.aimX + dx * k; _a.y = p.aimY + dy * k; _a.z = p.aimZ + dz * k; }
  }
  setAim(p, _a.x, _a.y, _a.z);
}

/** The intended receiver of a pass in flight goes to meet the ball. */
export function receive(M, p) {
  const b = M.ball;
  let ux = b.x - b.tx;
  let uz = b.z - b.tz;
  const n = hyp(ux, uz) || 1;
  ux /= n; uz /= n;
  moveTo(p, b.tx - ux * 0.3, b.tz - uz * 0.3, p.top, 0.06);
  if (b.eta < 0.45) facePoint(p, b.x, b.z);
  // Arms go up a catch-lead before the ball arrives (measured on the ball itself, not on the plan).
  const hs = hyp(b.vx, b.vz);
  const gap = hyp(b.x - p.x, b.z - p.z) - 0.35;
  if (b.eta <= TIMING.catchLead + 0.04 || (hs > 1 && gap / hs <= TIMING.catchLead + 0.05)) raiseCatch(M, p);
}

/** Runs to a free ball and picks it up. */
export function chase(M, p) {
  const b = M.ball;
  const d0 = hyp(b.x - p.x, b.z - p.z);
  let t = clamp(d0 / (p.top * 0.85), 0, 1.3);
  ballAhead(b, t, _a);
  t = clamp(hyp(_a.x - p.x, _a.z - p.z) / (p.top * 0.85), 0, 1.3);
  ballAhead(b, t, _a);
  if (b.rest || b.rolling) { _a.x = b.x + b.vx * t * 0.7; _a.z = b.z + b.vz * t * 0.7; }
  _a.x = clamp(_a.x, -20.3, 20.3);
  _a.z = clamp(_a.z, -10.5, 10.5);
  moveTo(p, _a.x, _a.z, p.top, 0.2);
  if (d0 < 3) facePoint(p, b.x, b.z);
  // (a runner starts to reach a little earlier: bending down to a ball on the floor takes LOW_CATCH_LEAD)
  if (d0 < 1.25 + 0.1 * hyp(p.vx, p.vz) && b.y < p.y + 2.2 * p.scale) raiseCatch(M, p);
}

/** Time a player needs to reach the ball (rough). */
export function timeToBall(M, p) {
  const b = M.ball;
  const t = clamp(hyp(b.x - p.x, b.z - p.z) / p.top, 0, 1.5);
  return hyp(b.x + b.vx * t * 0.6 - p.x, b.z + b.vz * t * 0.6 - p.z) / p.top;
}

/** True when a free ball belongs to the goalkeeper of that goal (it lies in the goal area). */
export function ballInArea(M, side) {
  const b = M.ball;
  return side * b.x < COURT.halfLength + 1.2 && inGoalArea(clamp(b.x, -20, 20), b.z, side);
}

/** Picks, for each team, who chases a free ball. Called a few times per second. */
export function assignChasers(M) {
  const b = M.ball;
  const free = (b.state === BALL_STATE.LOOSE || (b.state === BALL_STATE.FLIGHT && b.kind === KIND.NONE));
  for (let team = 0; team < 2; team++) {
    const B = M.brains[team];
    if (!free) { B.chaser = -1; continue; }
    const own = -M.dir[team];
    if (ballInArea(M, own) && (b.y < 1.2 || b.rolling || b.rest)) { B.chaser = team * 7; continue; }
    if (ballInArea(M, -own) && (b.y < 1.2 || b.rolling || b.rest)) { B.chaser = -1; continue; }
    let best = -1;
    let bestT = 1e9;
    for (let i = team * 7 + 1; i < team * 7 + 7; i++) {
      const p = M.players[i];
      if (!p.onCourt || p.stance === 'jump' || p.noCatchT > 0.2 || p.inArea) continue; // (inArea: leaving a goal area, takes no ball)
      let t = timeToBall(M, p);
      if (i === B.chaser) t -= 0.3;
      if (t < bestT) { bestT = t; best = i; }
    }
    B.chaser = best;
  }
}

/** Best team-mate to pass to for the carrier p, or -1. `need` is the lane clearance wanted. */
export function bestPass(M, p, need, forward) {
  const B = M.brains[p.team];
  const side = M.dir[p.team];
  const myRing = ringIndex(p);
  const gdMe = goalDistance(p.x, p.z, side);
  let best = -1;
  let bestV = -1e9;
  for (let i = p.team * 7 + 1; i < p.team * 7 + 7; i++) {
    const q = M.players[i];
    if (i === p.id || !q.onCourt || q.inArea) continue;
    const d = hyp(q.x - p.x, q.z - p.z);
    if (d < 2.2 || d > (need < -5 ? 45 : Math.min(24, passReach(M)))) continue; // (need < -5: anybody at all; a pass too long comes down short)
    const speed = d > 9.5 ? 15 : 12;
    const clr = laneClearance(M, p.team, p.x, p.z, q.x + q.vx * 0.25, q.z + q.vz * 0.25, speed);
    if (clr < need) continue;
    const gd = goalDistance(q.x, q.z, side);
    let v = 0.75 * shotQuality(M, p.team, q.x, q.z) + 0.2 * Math.min(1, clr / 2);
    const ring = Math.abs(ringIndex(q) - myRing);
    if (q.role === 'PV' || p.role === 'PV') v += 0.02;
    else v += ring === 1 ? 0.24 : ring === 2 ? 0.02 : -0.2;
    if (q.id === B.lastPasser) v -= 0.28;
    if ((q.z - p.z) * side * B.drift > 0) v += 0.08;
    v += clamp((gdMe - gd) * (forward ? 0.07 : 0.015), -0.2, 0.9);
    if (d > 13) v -= (d - 13) * 0.04;
    if (pressure(M, q) < 1.3) v -= 0.18;
    v += M.rng() * 0.16;
    if (v > bestV) { bestV = v; best = i; }
  }
  B.passValue = bestV;
  return best;
}
