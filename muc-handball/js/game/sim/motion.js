// Player motion: steering requests with acceleration and turn-rate limits, jumps, soft separation,
// the physical hold at the goal-area line, and the gait clock that counts the steps.

import { STANCE, ARM, EVT, PHASE, COURT, goalDistance, pointAtGoalDistance } from './contracts.js';
import { advanceGait, footStrikes } from './body.js';
import { GRAVITY, DT, PLAN, emit, setStance, angleDiff, hyp } from './state.js';
import { MOVE } from './tuning.js';

const HOLD_RADIUS = COURT.areaRadius + 0.12;
const GOAL_MOUTH = 1.25; // half width a goalkeeper has between the posts, behind the goal line
const _pt = { x: 0, z: 0 };

/** Clears the steering request at the start of a tick. */
export function resetSteer(p) {
  p.tvx = 0;
  p.tvz = 0;
  p.faceSet = false;
  p.speedCap = 0;
}

/** Asks the player to run to (x, z) and stop there. Returns the distance left. */
export function moveTo(p, x, z, speed, stopRadius = 0.1) {
  const dx = x - p.x;
  const dz = z - p.z;
  const d = hyp(dx, dz);
  if (d <= stopRadius) { p.tvx = 0; p.tvz = 0; return d; }
  const v = Math.min(speed, Math.sqrt(13 * d) + 0.2);
  p.tvx = (dx / d) * v;
  p.tvz = (dz / d) * v;
  return d;
}

/** Asks the player to turn towards the point (x, z); the turn rate is bounded in movePlayer. */
export function facePoint(p, x, z) {
  const dx = x - p.x;
  const dz = z - p.z;
  if (dx * dx + dz * dz < 1e-4) return;
  p.tface = Math.atan2(dz, dx);
  p.faceSet = true;
}

/** Asks the player to turn to the heading `a` (radians, atan2(z, x)). */
export function faceAngle(p, a) {
  p.tface = a;
  p.faceSet = true;
}

function land(M, p) {
  emit(M, EVT.LAND, { by: p.id });
  p.sinceLand = 0;
  p.areaR = 0;
  if (p.stance === STANCE.JUMP) {
    if (M.phase === PHASE.GOAL && !p.isGK && M.scoredBy === p.team) setStance(p, STANCE.CELEBRATE, 1.6);
    else setStance(p, p.isGK ? STANCE.GK_READY : p.arm === ARM.BLOCK || p.engage || (M.phase === PHASE.PLAY && !p.hasBall && M.possession === 1 - p.team) ? STANCE.DEFEND : STANCE.FREE);
  }
  if (!p.isGK && (goalDistance(p.x, p.z, 1) <= COURT.areaRadius || goalDistance(p.x, p.z, -1) <= COURT.areaRadius)) {
    p.inArea = true;
    if (p.hasBall) p.landedWithBall = true;
  } else if (!p.isGK && !p.hasBall && Math.abs(p.x) > 12) {
    // Landing just short of the line with momentum: the next step falls inside (legal after a shot).
    const side = p.x > 0 ? 1 : -1;
    if (goalDistance(p.x, p.z, side) < COURT.areaRadius + 0.7 && side * p.vx > 1.2) p.inArea = true;
  }
  p.vx *= 0.8;
  p.vz *= 0.8;
}

function turn(p, dt, speed) {
  const k = Math.min(1, speed / p.top);
  const rate = MOVE.turnRest + (MOVE.turnRun - MOVE.turnRest) * k;
  const d = angleDiff(p.tface, p.facing);
  const step = rate * dt;
  p.facing += d > step ? step : d < -step ? -step : d;
  if (p.facing > Math.PI) p.facing -= 2 * Math.PI;
  else if (p.facing < -Math.PI) p.facing += 2 * Math.PI;
}

/** Integrates one player for one tick (before separation and constraints). */
export function movePlayer(M, p, dt) {
  if (p.y > 0 || p.vy > 0) {
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.vy -= GRAVITY * dt;
    p.y += p.vy * dt;
    if (p.faceSet) {
      const d = angleDiff(p.tface, p.facing);
      const step = 3 * dt;
      p.facing += d > step ? step : d < -step ? -step : d;
    }
    if (p.y <= 0) { p.y = 0; p.vy = 0; land(M, p); }
    return;
  }
  const sp0 = hyp(p.vx, p.vz);
  if (p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) {
    const dec = (p.stance === STANCE.DOWN ? 9 : 2.5) * dt;
    const f = sp0 > dec ? (sp0 - dec) / sp0 : 0;
    p.vx *= f;
    p.vz *= f;
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    return;
  }
  let tvx = p.tvx;
  let tvz = p.tvz;
  if (p.planted) { tvx = 0; tvz = 0; }
  if (p.inArea && p.sinceLand > 0.3 && Math.abs(p.x) > 11) {
    // Nobody stays in the goal area: walk straight out.
    const side = p.x > 0 ? 1 : -1;
    const gx = side * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz) || 1;
    const vin = (tvx * gx + tvz * gz) / gl;
    if (vin > -2.6) { tvx -= ((vin + 2.6) * gx) / gl; tvz -= ((vin + 2.6) * gz) / gl; }
  }
  // Nobody runs into the goal-area line or a wall at full speed: brake in time, like a person.
  if (!p.isGK && !p.inArea && Math.abs(p.x) > 11 && !(p.plan === PLAN.SHOT && p.shotJump && p.arm === ARM.WINDUP && sp0 > 2.4)) {
    const side = p.x > 0 ? 1 : -1;
    const gx = side * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz);
    const room = gl - HOLD_RADIUS;
    if (gl > 1e-3 && room < 2.5) {
      const nx = gx / gl;
      const nz = gz / gl;
      const vin = tvx * nx + tvz * nz;
      const lim = Math.sqrt(2 * 7 * Math.max(0, room));
      if (vin > lim) { tvx -= (vin - lim) * nx; tvz -= (vin - lim) * nz; }
    }
  }
  const edgeZ = (p.hasBall ? 9.7 : 10.7) - Math.abs(p.z);
  if (edgeZ < 2 && tvz * p.z > 0) {
    const lim = Math.sqrt(2 * 7 * Math.max(0, edgeZ));
    if (Math.abs(tvz) > lim) tvz = Math.sign(tvz) * lim;
  }
  const edgeX = (p.isGK ? 19.9 : p.hasBall ? 19.7 : 19.9) - Math.abs(p.x);
  if (edgeX < 2 && tvx * p.x > 0 && !(p.isGK && Math.abs(p.z) < 1.3)) {
    const lim = Math.sqrt(2 * 7 * Math.max(0, edgeX));
    if (Math.abs(tvx) > lim) tvx = Math.sign(tvx) * lim;
  }
  let ts = hyp(tvx, tvz);
  if (!p.faceSet && ts > 1.0) { p.tface = Math.atan2(tvz, tvx); p.faceSet = true; }
  if (p.faceSet) turn(p, dt, sp0);
  let cap = p.top * (p.hasBall ? MOVE.ballFactor : 1);
  if (p.stance === STANCE.DEFEND || p.stance === STANCE.GK_READY) cap = Math.min(cap, MOVE.defendTop);
  if (p.speedCap > 0 && p.speedCap < cap) cap = p.speedCap;
  if (ts > 1e-3) {
    // Running forward is fast, side-steps and back-pedalling are slower.
    const c = (tvx * Math.cos(p.facing) + tvz * Math.sin(p.facing)) / ts;
    let f;
    if (c > 0.6) f = 1;
    else if (c > -0.2) f = MOVE.sideFactor + ((c + 0.2) / 0.8) * (1 - MOVE.sideFactor);
    else f = MOVE.backFactor + ((c + 1) / 0.8) * (MOVE.sideFactor - MOVE.backFactor);
    const lim = cap * f;
    if (ts > lim) { tvx *= lim / ts; tvz *= lim / ts; ts = lim; }
  }
  const dvx = tvx - p.vx;
  const dvz = tvz - p.vz;
  const dv = hyp(dvx, dvz);
  const acc = (p.planted ? MOVE.plantBrake : ts < sp0 ? MOVE.brake : MOVE.accel) * dt;
  if (dv <= acc) { p.vx = tvx; p.vz = tvz; } else { p.vx += (dvx / dv) * acc; p.vz += (dvz / dv) * acc; }
  p.x += p.vx * dt;
  p.z += p.vz * dt;
}

function holdOutside(p, side) {
  const d = goalDistance(p.x, p.z, side);
  if (d >= HOLD_RADIUS) return;
  pointAtGoalDistance(p.x, p.z, side, HOLD_RADIUS, _pt);
  let nx = _pt.x - p.x;
  let nz = _pt.z - p.z;
  const nl = hyp(nx, nz);
  p.x = _pt.x;
  p.z = _pt.z;
  if (nl > 1e-6) {
    nx /= nl; nz /= nl;
    const vn = p.vx * nx + p.vz * nz;
    if (vn < 0) { p.vx -= vn * nx; p.vz -= vn * nz; }
  }
}

/** Keeps a player where the rules and the venue allow. */
export function constrain(M, p) {
  if (!p.onCourt) return;
  if (p.isGK) {
    const side = -M.dir[p.team];
    // Behind the goal line the keeper is between the posts (fetching the ball in the net): the posts hold
    // him or her sideways BEFORE the depth limit is chosen, so that the way out is through the goal mouth.
    // (Tested the other way round, a drift of 1 cm past the post threw the keeper 0.5 m forward in one tick.)
    if (side * p.x > 20 && Math.abs(p.z) > GOAL_MOUTH) {
      if (p.vz * p.z > 0) p.vz = 0;
      p.z = Math.sign(p.z) * GOAL_MOUTH;
    }
    const inMouth = Math.abs(p.z) < 1.3;
    const maxX = inMouth ? 20.95 : 19.9;
    if (side * p.x > maxX) { p.x = side * maxX; if (side * p.vx > 0) p.vx = 0; }
    if (M.mode === 'match' && goalDistance(p.x, p.z, side) > 5.7) {
      pointAtGoalDistance(p.x, p.z, side, 5.7, _pt);
      p.x = _pt.x; p.z = _pt.z;
    }
    return;
  }
  const limZ = p.hasBall ? 9.7 : 10.7;
  // Behind the goal line there is room near the corners only (|z| > 7.7). Somebody who is out there comes
  // back over the goal line before moving towards the goal: the limit holds him or her sideways. (Choosing
  // the depth limit from z alone moved a player 0.4 m in one tick when he or she crossed z = 7.7.)
  if (!p.hasBall && Math.abs(p.x) > 19.9 && Math.abs(p.z) < 7.7 && Math.abs(p.z) > 7.7 - 0.25) {
    if (p.vz * p.z < 0) p.vz = 0;
    p.z = Math.sign(p.z) * 7.7;
  }
  const limX = p.hasBall ? 19.7 : Math.abs(p.z) < 7.7 ? 19.9 : 20.4;
  // A carrier who got the ball beyond his limit is not teleported back: he just cannot go further.
  if (p.z > limZ) { if (p.hasBall && p.z < limZ + 1.1) { if (p.vz > 0) { p.z -= p.vz * DT; p.vz = 0; } } else { p.z = limZ; if (p.vz > 0) p.vz = 0; } } else if (p.z < -limZ) {
    if (p.hasBall && p.z > -limZ - 1.1) { if (p.vz < 0) { p.z -= p.vz * DT; p.vz = 0; } } else { p.z = -limZ; if (p.vz < 0) p.vz = 0; }
  }
  // (0.8: somebody may pick the ball up as far as 20.4 m out, the limit of a player without the ball in the corners)
  if (p.x > limX) { if (p.hasBall && p.x < limX + 0.8) { if (p.vx > 0) { p.x -= p.vx * DT; p.vx = 0; } } else { p.x = limX; if (p.vx > 0) p.vx = 0; } } else if (p.x < -limX) {
    if (p.hasBall && p.x > -limX - 0.8) { if (p.vx < 0) { p.x -= p.vx * DT; p.vx = 0; } } else { p.x = -limX; if (p.vx < 0) p.vx = 0; }
  }
  if (p.y > 0) return;
  if (Math.abs(p.x) < 13.5) { p.inArea = false; return; }
  const side = p.x > 0 ? 1 : -1;
  if (p.inArea) {
    // Landed in the area after a jump: the momentum may carry on for a moment, then only outwards.
    const gd = goalDistance(p.x, p.z, side);
    if (gd > COURT.areaRadius + 0.05) { p.inArea = false; return; }
    p.sinceLand += DT;
    if (p.sinceLand > 0.45) {
      if (gd < p.areaR) { pointAtGoalDistance(p.x, p.z, side, p.areaR, _pt); p.x = _pt.x; p.z = _pt.z; } else p.areaR = gd;
    }
    return;
  }
  holdOutside(p, side);
}

/** Soft separation between bodies (everybody on the floor of the court). */
export function separate(M) {
  const ps = M.players;
  for (let i = 0; i < 13; i++) {
    const a = ps[i];
    if (!a.onCourt) continue;
    for (let j = i + 1; j < 14; j++) {
      const b = ps[j];
      if (!b.onCourt) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const min = 0.3 * (a.scale + b.scale);
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
      if (Math.abs(a.y - b.y) > 0.9) continue;
      const d = Math.sqrt(d2);
      let nx, nz;
      if (d < 1e-4) { nx = i & 1 ? 1 : -1; nz = 0; } else { nx = dx / d; nz = dz / d; }
      const air = a.y > 0 || b.y > 0;
      const push = (min - d) * (air ? 0.2 : 0.45);
      // A planted player (restart taker, set shooter) or a body on the floor is not moved.
      const fa = a.planted || a.stance === STANCE.DOWN ? 0 : 1;
      const fb = b.planted || b.stance === STANCE.DOWN ? 0 : 1;
      const tot = fa + fb || 1;
      a.x -= nx * push * (fa / tot) * 2 * 0.5;
      a.z -= nz * push * (fa / tot) * 2 * 0.5;
      b.x += nx * push * (fb / tot) * 2 * 0.5;
      b.z += nz * push * (fb / tot) * 2 * 0.5;
      if (air) continue;
      const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rel < 0) {
        const k = rel * 0.12;
        a.vx += nx * k * fa; a.vz += nz * k * fa;
        b.vx -= nx * k * fb; b.vz -= nz * k * fb;
      }
    }
  }
}

/** Advances the gait clock and counts the steps taken with the ball in hand. */
export function advanceSteps(M, p, dt) {
  if (p.y > 0 || p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) return;
  const sp = hyp(p.vx, p.vz);
  const prev = p.gaitPhase;
  let next = advanceGait(prev, sp, p.scale, dt);
  const n = footStrikes(prev, next);
  if (n > 0 && p.hasBall && p.arm !== ARM.DRIBBLE && M.phase === PHASE.PLAY) {
    if (p.planted) next = prev;
    else p.steps += n;
  }
  p.gaitPhase = next;
}
