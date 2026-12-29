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

/** Where the centre of the ball is for each key hand position ([f, u, r], right-hander). */
export const HOLD = Object.freeze({
  carry: Object.freeze([0.24, 1.12, 0.14]),
  dribbleTop: Object.freeze([0.36, 0.95, 0.28]),
  catch: Object.freeze([0.32, 1.26, 0.04]),
  cocked: Object.freeze({
    over: Object.freeze([-0.18, 1.86, 0.3]),
    side: Object.freeze([-0.22, 1.18, 0.44]),
    push: Object.freeze([0.1, 1.3, 0.22]),
  }),
  release: Object.freeze({
    over: Object.freeze([0.34, 2.0, 0.24]),
    side: Object.freeze([0.4, 1.12, 0.42]),
    push: Object.freeze([0.44, 1.38, 0.16]),
  }),
});

/** Resting and blocking hand positions, feet resting position ([f, u, |r|]). */
export const LIMB = Object.freeze({
  handReady: Object.freeze([0.18, 1.22, 0.42]), // goalkeeper ready, arms out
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
 * Target position of the centre of a held ball, in local reference units [f, u, r] with the
 * hand mirroring already applied. `exact` is true while the ball must follow the hand rigidly
 * (forward swing of a throw).
 * @param {object} p PlayerSnap-like: arm, armT, armDur, throwKind, hand, dribblePhase, vx, vz, height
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
      const u = smooth(clamp01(p.armT / TIMING.windup));
      lerp3(HOLD.carry, HOLD.cocked[kind], u, out);
      break;
    }
    case ARM.THROW: {
      const tim = TIMING.throw[kind];
      const dur = p.armDur > 0 ? p.armDur : tim.dur;
      const u = clamp01(p.armT / (tim.release * dur));
      if (kind === THROW.PUSH) {
        // A push pass may start straight from the carry position.
        if (u < 0.4) lerp3(HOLD.carry, HOLD.cocked.push, smooth(u / 0.4), out);
        else lerp3(HOLD.cocked.push, HOLD.release.push, ((u - 0.4) / 0.6) ** 2, out);
        exact = u >= 0.4;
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
      out[0] = HOLD.carry[0]; out[1] = HOLD.carry[1]; out[2] = HOLD.carry[2];
  }
  out[2] *= handSign(p);
  return { pos: out, exact };
}

/**
 * Keeps the held ball continuous: moves `state.local` towards heldBallTarget at a limited speed
 * (or snaps to it while the ball must follow the hand rigidly) and writes the world position.
 * The simulation calls it every tick for the player who holds the ball.
 * @param {{local: number[], valid: boolean}} state persistent per ball, reset valid=false when the holder changes
 * @param {object} p holder
 * @param {number} ballRadius
 * @param {number} dt
 * @param {{x: number, y: number, z: number}} out world position
 */
export function advanceHeldBall(state, p, ballRadius, dt, out = { x: 0, y: 0, z: 0 }) {
  const tmp = advanceHeldBall._tmp;
  const { pos, exact } = heldBallTarget(p, ballRadius, tmp);
  if (!state.valid || exact) {
    state.local[0] = pos[0]; state.local[1] = pos[1]; state.local[2] = pos[2];
    state.valid = true;
  } else {
    const maxStep = 7.0 * dt; // reference metres per tick
    const dx = pos[0] - state.local[0];
    const dy = pos[1] - state.local[1];
    const dz = pos[2] - state.local[2];
    const d = Math.hypot(dx, dy, dz);
    if (d <= maxStep || d < 1e-6) {
      state.local[0] = pos[0]; state.local[1] = pos[1]; state.local[2] = pos[2];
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
  return { local: [HOLD.carry[0], HOLD.carry[1], HOLD.carry[2]], valid: false };
}

/** True at the tick where a THROW action releases the ball (armT crossed the release time). */
export function isReleaseTick(p, dt) {
  if (p.arm !== ARM.THROW) return false;
  const tim = TIMING.throw[p.throwKind] || TIMING.throw.over;
  const dur = p.armDur > 0 ? p.armDur : tim.dur;
  const tRel = tim.release * dur;
  return p.armT >= tRel && p.armT - dt < tRel;
}

const easeOut = (v) => 1 - (1 - v) ** 3;

/**
 * Where the reaching limb currently is, for a player whose arm is REACH (goalkeeper save, steal).
 * The limb is chosen from the target: below 0.80 m (reference) a foot goes, otherwise a hand,
 * on the side of the target. It travels from its rest position to the target (clamped to what
 * the limb can reach from the shoulder or the hip) with an ease-out over armDur.
 * @returns {{limb: string, side: number, k: number, radius: number, local: number[], x: number, y: number, z: number}}
 */
export function reachInfo(p, out = { limb: 'handR', side: 1, k: 0, radius: 0.11, local: [0, 0, 0], x: 0, y: 0, z: 0 }) {
  const a = worldToLocal(p, p.aimX, p.aimY, p.aimZ, reachInfo._a);
  const side = a[2] >= 0 ? 1 : -1;
  const low = a[1] < 0.8;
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
  const k = easeOut(clamp01(p.armDur > 0 ? p.armT / p.armDur : 1));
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
 * The arms rise in about 0.16 s.
 */
export function blockHand(p, side, out = { x: 0, y: 0, z: 0 }) {
  const k = easeOut(clamp01(p.armT / 0.16));
  const from = LIMB.handReady;
  const to = LIMB.handBlock;
  return localToWorld(
    p,
    from[0] + (to[0] - from[0]) * k,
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
      const k = clamp01(p.armT / 0.16);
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
