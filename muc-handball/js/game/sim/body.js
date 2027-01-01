// Kinematic body model shared by the simulation (where is the ball in the hand, which limbs can
// stop a shot) and by the renderer (inverse kinematics targets). FROZEN FILE, see contracts.js.
//
// Everything is expressed for a reference body of 1.80 m in the player's LOCAL frame
// [f, u, r] = [forward, up, right], origin between the feet on the floor, then scaled by
// height / 1.80 and rotated by `facing`. For a left-hander the `r` axis is mirrored.

import { ARM, STANCE, THROW, TIMING } from './contracts.js';

export const REF_HEIGHT = 1.8;

export const BODY = Object.freeze({
  headY: 1.69, // centre of the head
  headRadius: 0.115,
  shoulderY: 1.47,
  shoulderHalf: 0.2, // half distance between the shoulder joints
  hipY: 0.94,
  hipHalf: 0.1,
  upperArm: 0.3,
  forearm: 0.26,
  palm: 0.1, // wrist to the centre of a held ball
  thigh: 0.45,
  shin: 0.43,
  ankle: 0.07,
  radius: 0.28, // collision radius on the floor plane
});

/** Shoulder joint to the centre of a held ball, arm straight. */
export const ARM_REACH = BODY.upperArm + BODY.forearm + BODY.palm;
/** Hip joint to the ball of the foot, leg straight. */
export const LEG_REACH = BODY.thigh + BODY.shin + 0.06;

/**
 * Where the centre of the ball is for each key hand position ([f, u, r], right-hander).
 *
 * Over-arm throw (the back-court shot): cocked, the ball is behind the head at about ear height, a forearm
 * behind the shoulder line (elbow high and out to the side, bent near a right angle, the trunk turned towards
 * the throwing arm); it is released in front of the head with the arm inclined forwards and outwards (not
 * straight above the shoulder), within the reach of a short-armed body. `release.over` is the point for a level
 * throw straight ahead: the real one moves with the aim, see overArmPoint(). On the way from the carry point to
 * the cocked point the ball goes round the outside of the shoulder (`via`), never through it. Side throw (hip
 * shot): the arm swings low and wide, the ball leaves beside the hip.
 */
export const HOLD = Object.freeze({
  carry: Object.freeze([0.24, 1.12, 0.14]),
  // Added to `carry` at running speed: a runner leans, the ball is held further forward and lower.
  carryRun: Object.freeze([0.12, -0.07, 0]),
  dribbleTop: Object.freeze([0.36, 0.95, 0.28]),
  catch: Object.freeze([0.32, 1.26, 0.04]),
  cocked: Object.freeze({
    over: Object.freeze([-0.4, 1.72, 0.3]),
    side: Object.freeze([-0.3, 1.1, 0.5]),
    push: Object.freeze([0.17, 1.3, 0.2]), // (in front of the chest of a runner who leans forward, not inside it)
  }),
  // Control point of the curve from the carry point to the cocked point (wind-up).
  via: Object.freeze({
    over: Object.freeze([0.02, 1.4, 0.66]),
    side: Object.freeze([0.0, 1.06, 0.52]),
  }),
  release: Object.freeze({
    over: Object.freeze([0.53, 1.85, 0.3]),
    side: Object.freeze([0.34, 1.04, 0.54]),
    push: Object.freeze([0.44, 1.38, 0.16]),
  }),
});

/** Resting and blocking hand positions, feet resting position ([f, u, |r|]). */
export const LIMB = Object.freeze({
  handReady: Object.freeze([0.3, 1.22, 0.4]), // goalkeeper ready, arms out, hands in front of the leaning shoulders
  handBlock: Object.freeze([0.1, 2.06, 0.17]), // arms raised to block
  forearmBlock: Object.freeze([0.08, 1.8, 0.19]),
  footRest: Object.freeze([0.0, 0.07, 0.14]),
  handRadius: 0.11,
  footRadius: 0.1,
});

export function bodyScale(p) {
  return p.height / REF_HEIGHT;
}

/** Local [f, u, r] (already in reference units) to world, for player p. */
export function localToWorld(p, f, u, r, out = { x: 0, y: 0, z: 0 }) {
  const s = p.height / REF_HEIGHT;
  const c = Math.cos(p.facing);
  const sn = Math.sin(p.facing);
  out.x = p.x + (f * c - r * sn) * s;
  out.y = p.y + u * s;
  out.z = p.z + (f * sn + r * c) * s;
  return out;
}

/** World point to local [f, u, r] in reference units, for player p. */
export function worldToLocal(p, x, y, z, out = [0, 0, 0]) {
  const s = p.height / REF_HEIGHT;
  const c = Math.cos(p.facing);
  const sn = Math.sin(p.facing);
  const dx = (x - p.x) / s;
  const dz = (z - p.z) / s;
  out[0] = dx * c + dz * sn;
  out[1] = (y - p.y) / s;
  out[2] = -dx * sn + dz * c;
  return out;
}

/** +1 when the throwing arm is the right one, -1 for a left-hander. */
export function handSign(p) {
  return p.hand === 'L' ? -1 : 1;
}

/** World position of a shoulder joint. side: +1 right, -1 left. */
export function shoulderWorld(p, side, out = { x: 0, y: 0, z: 0 }) {
  return localToWorld(p, 0, BODY.shoulderY, side * BODY.shoulderHalf, out);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v) => v * v * (3 - 2 * v);

function lerp3(a, b, t, out) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

// Quadratic curve from a to b, bent towards the control point c.
function curve3(a, c, b, t, out) {
  const wa = (1 - t) * (1 - t);
  const wc = 2 * t * (1 - t);
  const wb = t * t;
  out[0] = a[0] * wa + c[0] * wc + b[0] * wb;
  out[1] = a[1] * wa + c[1] * wc + b[1] * wb;
  out[2] = a[2] * wa + c[2] * wc + b[2] * wb;
  return out;
}

/** Ground speed from which the carry point starts to move forward, and the speed where it is fully there. */
const CARRY_RUN_FROM = 1.5;
const CARRY_RUN_FULL = 6;

/**
 * Where a carried ball is held ([f, u, r], right-hander, reference units): in front of the chest when
 * standing, further forward and lower when running (the trunk of a runner leans over it).
 */
export function carryPoint(p, out = [0, 0, 0]) {
  const vx = p.vx || 0;
  const vz = p.vz || 0;
  const e = smooth(clamp01((Math.sqrt(vx * vx + vz * vz) - CARRY_RUN_FROM) / (CARRY_RUN_FULL - CARRY_RUN_FROM)));
  out[0] = HOLD.carry[0] + HOLD.carryRun[0] * e;
  out[1] = HOLD.carry[1] + HOLD.carryRun[1] * e;
  out[2] = HOLD.carry[2] + HOLD.carryRun[2] * e;
  return out;
}

// Interpolates two hand positions along an arc around the shoulder (keeps the arm from
// passing through the head when it swings from the cocked position to the release point).
function arc3(a, b, t, out) {
  const sy = BODY.shoulderY;
  const sr = BODY.shoulderHalf;
  const ax = a[0], ay = a[1] - sy, az = a[2] - sr;
  const bx = b[0], by = b[1] - sy, bz = b[2] - sr;
  const la = Math.hypot(ax, ay, az) || 1e-6;
  const lb = Math.hypot(bx, by, bz) || 1e-6;
  let dot = (ax * bx + ay * by + az * bz) / (la * lb);
  dot = dot < -1 ? -1 : dot > 1 ? 1 : dot;
  const om = Math.acos(dot);
  let wa, wb;
  if (om < 1e-4) { wa = 1 - t; wb = t; } else {
    const so = Math.sin(om);
    wa = Math.sin((1 - t) * om) / so;
    wb = Math.sin(t * om) / so;
  }
  const len = la + (lb - la) * t;
  const dx = (ax / la) * wa + (bx / lb) * wb;
  const dy = (ay / la) * wa + (by / lb) * wb;
  const dz = (az / la) * wa + (bz / lb) * wb;
  const dl = Math.hypot(dx, dy, dz) || 1e-6;
  out[0] = (dx / dl) * len;
  out[1] = sy + (dy / dl) * len;
  out[2] = sr + (dz / dl) * len;
  return out;
}

/**
 * The forward swing of an over-arm throw, as the ball travels it in the hand.
 *
 * A thrown ball leaves at 60 to 90 km/h, and the hand that throws it has been moving that way and nearly that
 * fast: the ball is not pushed off a hand that stands still above the head. So the path is long (about 1.1 m,
 * from behind the head to in front of it), it is travelled slowly at first (the hips and the trunk turn, the
 * ball stays behind: the arm is laid back) and very fast at the end (the forearm whips through), and its last
 * part lies on the line of the throw, so that the ball leaves the hand in the direction it was moving in.
 * The release point depends on the aim: higher and further back for a ball thrown upwards, lower and further
 * forward for a ball thrown down, and the whole path turns about the shoulder with the aim, as the shoulders do.
 */
export const OVER_ARM = Object.freeze({
  // Progress along the path at the fraction t of the time to the release: start * t + (1 - start) * t ^ power.
  power: 3.4,
  start: 0.12,
  // The release point goes up (radians of the shoulder-to-ball line per radian of the throw's pitch).
  tiltPerPitch: 0.6,
  pitchMin: -0.45,
  pitchMax: 0.5,
  // The path turns with the aim up to this angle either side; what is left of the aim only bends its end.
  yawMax: 0.45,
  yawRest: 0.5,
  // Control points: where the ball heads for as it leaves the cocked point, and how far before the release
  // point it is on the line of the throw.
  lead: Object.freeze([0.16, 0.05, 0.03]),
  run: 0.34,
});

const SHOULDER_F = 0;
const SHOULDER_U = BODY.shoulderY;
const SHOULDER_R = BODY.shoulderHalf;

/**
 * Direction of a throw as the body of the thrower sees it: `yaw` (radians, positive towards the throwing arm)
 * and `pitch` (positive upwards) of the line from the release point of a level throw to the aim. A player
 * without an aim in front of him or her throws straight ahead.
 * @param {object} p PlayerSnap-like: x, y, z, facing, height, hand, aimX, aimY, aimZ
 */
export function throwLine(p, out = { yaw: 0, pitch: 0 }) {
  const a = worldToLocal(p, p.aimX, p.aimY, p.aimZ, throwLine._a);
  const rel = HOLD.release.over;
  const df = a[0] - rel[0];
  const du = a[1] - rel[1];
  const dr = a[2] * handSign(p) - rel[2];
  const h = Math.hypot(df, dr);
  if (!(h > 0.5)) { out.yaw = 0; out.pitch = 0; return out; }
  out.yaw = Math.atan2(dr, df);
  out.pitch = Math.atan2(du, h);
  return out;
}
throwLine._a = [0, 0, 0];

/**
 * Centre of the ball in the hand of an over-arm thrower, `w` (0..1) of the way from the cocked point to the
 * release point ([f, u, r], right-hander, reference units). overArmPoint(p, 0) is where the wind-up ends.
 */
export function overArmPoint(p, w, out = [0, 0, 0]) {
  const O = OVER_ARM;
  const line = throwLine(p, overArmPoint._l);
  const yaw = line.yaw < -O.yawMax ? -O.yawMax : line.yaw > O.yawMax ? O.yawMax : line.yaw;
  let rest = line.yaw - yaw;
  rest = rest < -O.yawRest ? -O.yawRest : rest > O.yawRest ? O.yawRest : rest;
  const pitch = line.pitch < O.pitchMin ? O.pitchMin : line.pitch > O.pitchMax ? O.pitchMax : line.pitch;
  // In the frame of the throw, from the shoulder: cocked point, release point, line of the throw.
  const c = HOLD.cocked.over;
  const r = HOLD.release.over;
  const c0 = c[0] - SHOULDER_F, c1 = c[1] - SHOULDER_U, c2 = c[2] - SHOULDER_R;
  const reach = Math.hypot(r[0] - SHOULDER_F, r[1] - SHOULDER_U);
  const tilt = Math.atan2(r[1] - SHOULDER_U, r[0] - SHOULDER_F) + O.tiltPerPitch * pitch;
  const r0 = reach * Math.cos(tilt), r1 = reach * Math.sin(tilt), r2 = r[2] - SHOULDER_R;
  const cp = Math.cos(pitch);
  const d0 = cp * Math.cos(rest), d1 = Math.sin(pitch), d2 = cp * Math.sin(rest);
  // Cubic curve: it leaves the cocked point forwards (the trunk turns, the ball comes with it) and arrives
  // at the release point along the line of the throw.
  const a = 1 - w;
  const k0 = a * a * a, k1 = 3 * a * a * w, k2 = 3 * a * w * w, k3 = w * w * w;
  const f = c0 * k0 + (c0 + O.lead[0]) * k1 + (r0 - d0 * O.run) * k2 + r0 * k3;
  const u = c1 * k0 + (c1 + O.lead[1]) * k1 + (r1 - d1 * O.run) * k2 + r1 * k3;
  const s = c2 * k0 + (c2 + O.lead[2]) * k1 + (r2 - d2 * O.run) * k2 + r2 * k3;
  // The whole path turns about the shoulder with the aim.
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  out[0] = SHOULDER_F + f * cy - s * sy;
  out[1] = SHOULDER_U + u;
  out[2] = SHOULDER_R + f * sy + s * cy;
  return out;
}
overArmPoint._l = { yaw: 0, pitch: 0 };

/** Progress (0..1) of the ball along the path of an over-arm swing at the fraction t of the time to the release. */
export function overArmProgress(t) {
  const u = clamp01(t);
  return OVER_ARM.start * u + (1 - OVER_ARM.start) * Math.pow(u, OVER_ARM.power);
}

/**
 * Target position of the centre of a held ball, in local reference units [f, u, r] with the
 * hand mirroring already applied. `exact` is true while the ball must follow the hand rigidly
 * (forward swing of a throw).
 * @param {object} p PlayerSnap-like: arm, armT, armDur, throwKind, hand, dribblePhase, vx, vz, height, and for
 *   an over-arm throw the aim and the place (aimX, aimY, aimZ, x, y, z, facing)
 * @param {number} ballRadius
 * @param {number[]} out
 * @returns {{pos: number[], exact: boolean}}
 */
export function heldBallTarget(p, ballRadius, out = [0, 0, 0]) {
  const kind = HOLD.cocked[p.throwKind] ? p.throwKind : THROW.OVER;
  let exact = false;
  switch (p.arm) {
    case ARM.DRIBBLE: {
      const top = HOLD.dribbleTop;
      const s = 1 - Math.abs(1 - 2 * (p.dribblePhase % 1)); // 0 in the hand, 1 on the floor
      const floorU = ballRadius / (p.height / REF_HEIGHT);
      const speed = Math.hypot(p.vx || 0, p.vz || 0);
      out[0] = top[0] + 0.12 * clamp01(speed / 6);
      out[1] = top[1] - (top[1] - floorU) * Math.pow(s, 1.6);
      out[2] = top[2];
      exact = s > 0.15; // away from the hand the ball follows its own bounce
      break;
    }
    case ARM.WINDUP: {
      // From the carry point round the outside of the shoulder (or of the hip) to the cocked point.
      const u = smooth(clamp01(p.armT / TIMING.windup));
      const cocked = kind === THROW.OVER ? overArmPoint(p, 0, heldBallTarget._k) : HOLD.cocked[kind];
      curve3(carryPoint(p, heldBallTarget._c), HOLD.via[kind] || cocked, cocked, u, out);
      break;
    }
    case ARM.THROW: {
      const tim = TIMING.throw[kind];
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      const u = clamp01(p.armT / (tim.release * dur));
      if (kind === THROW.PUSH) {
        // A push pass may start straight from the carry position.
        if (u < 0.4) lerp3(carryPoint(p, heldBallTarget._c), HOLD.cocked.push, smooth(u / 0.4), out);
        else lerp3(HOLD.cocked.push, HOLD.release.push, ((u - 0.4) / 0.6) ** 2, out);
        exact = u >= 0.4;
      } else if (kind === THROW.OVER) {
        overArmPoint(p, overArmProgress(u), out);
        exact = true;
      } else {
        arc3(HOLD.cocked[kind], HOLD.release[kind], u * u, out);
        exact = true;
      }
      break;
    }
    case ARM.CATCH:
      out[0] = HOLD.catch[0]; out[1] = HOLD.catch[1]; out[2] = HOLD.catch[2];
      break;
    default:
      carryPoint(p, out);
  }
  out[2] *= handSign(p);
  return { pos: out, exact };
}
heldBallTarget._c = [0, 0, 0];
heldBallTarget._k = [0, 0, 0];

/** Shortest and longest time (s) a ball taken in the hands needs to come to the carry point. */
export const GATHER_MIN = 0.13;
export const GATHER_MAX = 0.46;

/**
 * Time a body needs to bring a ball it has just taken (gathered dribble, catch, pick-up from the
 * floor) to the carry point, from the distance to cover (reference metres): 0.16 s for a pass
 * caught in front of the chest, 0.2 s for a gathered dribble, 0.45 s for a ball picked up from the
 * floor.
 */
export function gatherTime(dist) {
  const t = 0.1 + 0.33 * dist;
  return t < GATHER_MIN ? GATHER_MIN : t > GATHER_MAX ? GATHER_MAX : t;
}

/**
 * Keeps the held ball continuous: moves `state.local` towards heldBallTarget (or snaps to it while
 * the ball must follow the hand rigidly) and writes the world position. A ball that has just been
 * taken (arm CARRY after a dribble, a catch or a pick-up) is brought to the carry point with an
 * ease-in-out over `state.gather` seconds, the time a body needs; otherwise the ball follows its
 * target at a limited speed. The simulation calls it every tick for the player who holds the ball,
 * and waits for the end of the gather (`gathering()`) before it starts a throw.
 * @param {{local: number[], valid: boolean, gather: number}} state persistent per ball, reset valid=false when the holder changes
 * @param {object} p holder
 * @param {number} ballRadius
 * @param {number} dt
 * @param {{x: number, y: number, z: number}} out world position
 */
export function advanceHeldBall(state, p, ballRadius, dt, out = { x: 0, y: 0, z: 0 }) {
  const tmp = advanceHeldBall._tmp;
  const { pos, exact } = heldBallTarget(p, ballRadius, tmp);
  const dx = pos[0] - state.local[0];
  const dy = pos[1] - state.local[1];
  const dz = pos[2] - state.local[2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (p.arm === ARM.CARRY) {
    // A new carry (first tick, or another holder): how long the ball takes to come in.
    if (state.arm !== ARM.CARRY || state.holder !== p.id || p.armT < state.armT) state.gather = state.valid ? gatherTime(d) : 0;
  } else state.gather = 0;
  // A dribble may start before the ball is at the carry point (a ball caught above the head is still on its way
  // down): it is pushed down from where it is and meets its bounce on the way. (Put on its bounce at the first
  // tick it had to follow it, it went 0.8 m in one tick.)
  if (p.arm !== ARM.DRIBBLE) state.late = false;
  else if (state.arm !== ARM.DRIBBLE || state.holder !== p.id) state.late = state.valid;
  state.arm = p.arm;
  state.armT = p.armT;
  state.holder = p.id;
  if (!state.valid || (exact && !state.late)) {
    state.local[0] = pos[0]; state.local[1] = pos[1]; state.local[2] = pos[2];
    state.valid = true;
    state.late = false;
  } else if (p.arm === ARM.CARRY && p.armT - dt < state.gather) {
    // Gathering: the remaining way shrinks like a smoothstep of the carry clock.
    const a = smooth(clamp01((p.armT - dt) / state.gather));
    const b = smooth(clamp01(p.armT / state.gather));
    const k = a >= 1 ? 1 : (b - a) / (1 - a);
    state.local[0] += dx * k; state.local[1] += dy * k; state.local[2] += dz * k;
  } else {
    const maxStep = (exact ? 12.0 : 7.0) * dt; // reference metres per tick (exact: a ball late on its bounce, faster than the bounce)
    if (d <= maxStep || d < 1e-6) {
      state.local[0] = pos[0]; state.local[1] = pos[1]; state.local[2] = pos[2];
      state.late = false;
    } else {
      const k = maxStep / d;
      state.local[0] += dx * k; state.local[1] += dy * k; state.local[2] += dz * k;
    }
  }
  localToWorld(p, state.local[0], state.local[1], state.local[2], out);
  const minY = ballRadius;
  if (out.y < minY) out.y = minY;
  return out;
}
advanceHeldBall._tmp = [0, 0, 0];

/** True while the holder is still bringing the ball to the carry point (no throw can start yet). */
export function gathering(state, p) {
  return p.arm === ARM.CARRY && p.armT < state.gather;
}

/**
 * Gathering the ball. A dribbling player can only take the ball back in the hand(s) while it is
 * in the upper part of its bounce. When a pick-up is wanted (to pass, shoot or stop), the
 * simulation keeps the arm on DRIBBLE, advances dribblePhase GATHER_RATE times faster, and
 * switches to CARRY at the first tick where canGather(p) is true (worst case about 0.15 s).
 * A throw never starts straight from DRIBBLE: the sequence is DRIBBLE -> CARRY -> WINDUP/THROW.
 */
export const GATHER_RATE = 2.5;
export function canGather(p) {
  const ph = p.dribblePhase % 1;
  return ph <= 0.1 || ph >= 0.86;
}

/** Makes a fresh state object for advanceHeldBall. */
export function makeHeldState() {
  return { local: [HOLD.carry[0], HOLD.carry[1], HOLD.carry[2]], valid: false, gather: 0, arm: '', armT: 0, holder: -1, late: false };
}

/** Seconds the arms must have been reaching (arm CATCH) before they can take a ball near the floor. */
export const LOW_CATCH_LEAD = 0.22;

/**
 * How long a player must have been in arm CATCH before the ball can be taken at height `y` above
 * his or her feet (reference metres): `lead` for a ball at waist height or above, LOW_CATCH_LEAD for
 * a ball on the floor (the body has to bend down to it), in between below the waist.
 */
export function catchLeadAt(y, lead) {
  if (lead >= LOW_CATCH_LEAD) return lead;
  const low = clamp01((0.8 - y) / 0.5);
  return lead + (LOW_CATCH_LEAD - lead) * low;
}

/** True at the tick where a THROW action releases the ball (armT crossed the release time). */
export function isReleaseTick(p, dt) {
  if (p.arm !== ARM.THROW) return false;
  const tim = TIMING.throw[p.throwKind] || TIMING.throw.over;
  const dur = p.armDur > 0 ? p.armDur : tim.dur;
  const tRel = tim.release * dur;
  return p.armT >= tRel && p.armT - dt < tRel;
}

/** Seconds the arms need to rise into a block. */
export const BLOCK_RISE = 0.16;
/** How far forwards (reference metres) the path of a rising blocking hand bulges at mid-height. */
export const BLOCK_ARC = 0.1;

/**
 * Progress (0..1) of a reaching or blocking limb `t` seconds into a move of `dur` seconds: an
 * ease-in-out, because a limb has to be set in motion (the renderer shows the limb on the collider
 * from the first frame; with an ease-out the collider left at 17 m/s and the limb trailed behind).
 */
export function limbEase(t, dur) {
  return smooth(clamp01(dur > 0 ? t / dur : 1));
}

/**
 * True when a reach is made with a leg: a goalkeeper's save of a ball below 0.80 m (reference) above the
 * FLOOR. A court player always reaches with a hand: he or she may not play the ball with the foot, and a
 * defender who goes for a dribbled ball goes down for it with the arm. The height is the one above the floor,
 * not above the feet: it does not change while a keeper leaves the floor in a dive, so the limb does not either.
 */
export function reachLow(p) {
  return p.role === 'GK' && p.aimY / (p.height / REF_HEIGHT) < 0.8;
}

const REACH_MARGIN = 0.03; // reference metres

/**
 * Keeps a reach on the side it started on. reachInfo() takes the side from the aim as the body sees it in
 * that tick, and the body moves during a reach (a dive carries a keeper past the ball, a turn swings the aim
 * across the chest): the collider then jumped from one hand to the other in the middle of the reach. The
 * simulation calls this in every tick of a reach: the first call notes the side (p.reachSide, 0 = not yet),
 * the next ones move the aim the little it takes to stay on it (onto that side of the chest, where the trunk
 * is anyway). The latch lives in the aim, so everybody who reads a snapshot finds the same limb.
 */
export function holdReachSide(p) {
  const a = worldToLocal(p, p.aimX, p.aimY, p.aimZ, reachInfo._a);
  if (!p.reachSide) { p.reachSide = a[2] >= 0 ? 1 : -1; if (Math.abs(a[2]) >= REACH_MARGIN) return; }
  if (p.reachSide * a[2] >= REACH_MARGIN) return;
  localToWorld(p, a[0], a[1], p.reachSide * REACH_MARGIN, holdReachSide._w);
  p.aimX = holdReachSide._w.x; p.aimZ = holdReachSide._w.z;
}
holdReachSide._w = { x: 0, y: 0, z: 0 };

/**
 * Where the reaching limb currently is, for a player whose arm is REACH (goalkeeper save, steal).
 * The limb is chosen from the target: a hand, or for a goalkeeper's low save a foot (reachLow),
 * on the side of the target. It travels from its rest position to the target (clamped to what
 * the limb can reach from the shoulder or the hip) with an ease-in-out over armDur (limbEase).
 * @returns {{limb: string, side: number, k: number, radius: number, local: number[], x: number, y: number, z: number}}
 */
export function reachInfo(p, out = { limb: 'handR', side: 1, k: 0, radius: 0.11, local: [0, 0, 0], x: 0, y: 0, z: 0 }) {
  const a = worldToLocal(p, p.aimX, p.aimY, p.aimZ, reachInfo._a);
  const side = a[2] >= 0 ? 1 : -1;
  const low = reachLow(p);
  const rest = low ? LIMB.footRest : LIMB.handReady;
  const ox = 0;
  const oy = low ? BODY.hipY : BODY.shoulderY;
  const oz = side * (low ? BODY.hipHalf : BODY.shoulderHalf);
  const maxLen = low ? LEG_REACH : ARM_REACH + 0.09;
  let dx = a[0] - ox;
  let dy = a[1] - oy;
  let dz = a[2] - oz;
  const d = Math.hypot(dx, dy, dz);
  if (d > maxLen) { const k = maxLen / d; dx *= k; dy *= k; dz *= k; }
  let tx = ox + dx;
  let ty = oy + dy;
  const tz = oz + dz;
  if (low && ty < LIMB.footRest[1]) ty = LIMB.footRest[1];
  if (tx < -0.25) tx = -0.25; // limbs do not reach far behind the body
  const k = limbEase(p.armT, p.armDur);
  const l = out.local;
  l[0] = rest[0] + (tx - rest[0]) * k;
  l[1] = rest[1] + (ty - rest[1]) * k;
  l[2] = side * rest[2] + (tz - side * rest[2]) * k;
  out.limb = (low ? 'foot' : 'hand') + (side > 0 ? 'R' : 'L');
  out.side = side;
  out.k = k;
  out.radius = low ? LIMB.footRadius : LIMB.handRadius;
  localToWorld(p, l[0], l[1], l[2], out);
  return out;
}
reachInfo._a = [0, 0, 0];

/**
 * World position of a blocking hand (arm BLOCK). side: +1 right, -1 left.
 * The arms rise in BLOCK_RISE seconds, with an ease-in-out (limbEase).
 */
export function blockHand(p, side, out = { x: 0, y: 0, z: 0 }) {
  const k = limbEase(p.armT, BLOCK_RISE);
  const from = LIMB.handReady;
  const to = LIMB.handBlock;
  return localToWorld(
    p,
    // (the hands go up in front of the shoulders, not through them: a shallow arc forwards)
    from[0] + (to[0] - from[0]) * k + BLOCK_ARC * 4 * k * (1 - k),
    from[1] + (to[1] - from[1]) * k,
    side * (from[2] + (to[2] - from[2]) * k),
    out,
  );
}

/**
 * Spheres that can deflect the ball, in world coordinates: trunk, head, legs, and the limbs
 * involved in the current action (block, reach, goalkeeper ready).
 * @param {object} p PlayerSnap-like
 * @param {{x: number, y: number, z: number, r: number, part: string}[]} out reused array
 * @returns the array, its length set to the number of spheres
 */
export function bodyColliders(p, out = []) {
  const s = p.height / REF_HEIGHT;
  let n = 0;
  const add = (f, u, r, rad, part) => {
    const o = out[n] || (out[n] = { x: 0, y: 0, z: 0, r: 0, part: '' });
    localToWorld(p, f, u, r, o);
    o.r = rad * s;
    o.part = part;
    n++;
  };
  const lying = p.stance === STANCE.DOWN;
  if (lying) {
    // Rough shape of a body on the floor, along the right axis.
    add(0, 0.2, -0.45, 0.2, 'body');
    add(0, 0.2, 0, 0.2, 'body');
    add(0, 0.2, 0.45, 0.2, 'body');
    out.length = n;
    return out;
  }
  add(0, 0.74, 0, 0.17, 'body');
  add(0, 1.04, 0, 0.19, 'body');
  add(0, 1.34, 0, 0.2, 'body');
  add(0, BODY.headY, 0, BODY.headRadius, 'body');
  add(0, 0.46, 0.11, 0.09, 'foot');
  add(0, 0.46, -0.11, 0.09, 'foot');
  add(0, 0.18, 0.12, 0.08, 'foot');
  add(0, 0.18, -0.12, 0.08, 'foot');
  if (p.arm === ARM.BLOCK) {
    for (const side of [1, -1]) {
      const h = blockHand(p, side, bodyColliders._v);
      const o = out[n] || (out[n] = { x: 0, y: 0, z: 0, r: 0, part: '' });
      o.x = h.x; o.y = h.y; o.z = h.z; o.r = LIMB.handRadius * s; o.part = 'hand'; n++;
      const k = limbEase(p.armT, BLOCK_RISE);
      add(LIMB.forearmBlock[0], 1.3 + (LIMB.forearmBlock[1] - 1.3) * k, side * LIMB.forearmBlock[2], 0.08, 'hand');
    }
  } else if (p.arm === ARM.REACH) {
    const ri = reachInfo(p, bodyColliders._ri);
    const o = out[n] || (out[n] = { x: 0, y: 0, z: 0, r: 0, part: '' });
    o.x = ri.x; o.y = ri.y; o.z = ri.z; o.r = ri.radius * s; o.part = ri.limb.startsWith('foot') ? 'foot' : 'hand'; n++;
    // Middle of the limb (forearm or shin).
    const low = ri.limb.startsWith('foot');
    const oy = low ? BODY.hipY : BODY.shoulderY;
    const oz = ri.side * (low ? BODY.hipHalf : BODY.shoulderHalf);
    add((ri.local[0]) * 0.55, oy + (ri.local[1] - oy) * 0.55, oz + (ri.local[2] - oz) * 0.55, 0.075, o.part);
    // The other hand stays in the ready position.
    add(LIMB.handReady[0], LIMB.handReady[1], -ri.side * LIMB.handReady[2], LIMB.handRadius * 0.9, 'hand');
  } else if (p.stance === STANCE.GK_READY || p.stance === STANCE.DEFEND) {
    add(LIMB.handReady[0], LIMB.handReady[1], LIMB.handReady[2], LIMB.handRadius * 0.9, 'hand');
    add(LIMB.handReady[0], LIMB.handReady[1], -LIMB.handReady[2], LIMB.handRadius * 0.9, 'hand');
  }
  out.length = n;
  return out;
}
bodyColliders._v = { x: 0, y: 0, z: 0 };
bodyColliders._ri = { limb: 'handR', side: 1, k: 0, radius: 0.11, local: [0, 0, 0], x: 0, y: 0, z: 0 };

// ---------------------------------------------------------------------------------------------
// Gait clock shared by the simulation (3-step rule) and the renderer (foot planting).
// ---------------------------------------------------------------------------------------------

/** Below this ground speed (m/s) a player is standing: the gait clock stops. */
export const GAIT_MIN_SPEED = 0.25;

/**
 * Foot strikes per second at a given ground speed. About 2.1 when walking at 1.4 m/s (0.65 m steps),
 * 2.7 when jogging at 3 m/s, 4.1 at a 7.5 m/s sprint (1.8 m steps). Taller players step a bit slower.
 * @param {number} speed ground speed in m/s
 * @param {number} [scale] bodyScale(height)
 * @returns {number} steps per second, 0 when standing
 */
export function stepCadence(speed, scale = 1) {
  if (!(speed >= GAIT_MIN_SPEED)) return 0;
  return Math.min(4.3, 1.7 + 0.32 * speed) / Math.sqrt(scale);
}

/**
 * Advance a gait phase by dt. Returns the new phase in [0, 1).
 * Callers detect a foot strike when the phase crosses 0 (left foot) or 0.5 (right foot).
 */
export function advanceGait(phase, speed, scale, dt) {
  const next = phase + stepCadence(speed, scale) * 0.5 * dt;
  return next - Math.floor(next);
}

/** Number of foot strikes between two successive phases returned by advanceGait (0, 1, rarely 2). */
export function footStrikes(prevPhase, nextPhase) {
  if (prevPhase === nextPhase) return 0;
  const a = Math.floor(prevPhase * 2);
  let b = Math.floor(nextPhase * 2);
  if (nextPhase < prevPhase) b += 2;
  return b - a;
}
