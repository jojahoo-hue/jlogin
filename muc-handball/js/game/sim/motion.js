// Player motion: steering requests with acceleration and turn-rate limits, jumps, soft separation,
// the physical hold at the goal-area line, and the gait clock that counts the steps.

import { STANCE, ARM, EVT, PHASE, COURT, goalDistance, pointAtGoalDistance } from './contracts.js';
import { advanceGait, footStrikes } from './body.js';
import { GRAVITY, emit, setStance, angleDiff } from './state.js';
import { MOVE } from './tuning.js';

const HOLD_RADIUS = COURT.areaRadius + 0.12;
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
  const d = Math.hypot(dx, dz);
  if (d <= stopRadius) { p.tvx = 0; p.tvz = 0; return d; }
  const v = Math.min(speed, Math.sqrt(13 * d) + 0.2);
  p.tvx = (dx / d) * v;
  p.tvz = (dz / d) * v;
  return d;
}

export function facePoint(p, x, z) {
  const dx = x - p.x;
  const dz = z - p.z;
  if (dx * dx + dz * dz < 1e-4) return;
  p.tface = Math.atan2(dz, dx);
  p.faceSet = true;
}

export function faceAngle(p, a) {
  p.tface = a;
  p.faceSet = true;
}

function land(M, p) {
  emit(M, EVT.LAND, { by: p.id });
  if (p.stance === STANCE.JUMP) setStance(p, p.isGK ? STANCE.GK_READY : STANCE.FREE);
  if (!p.isGK && (goalDistance(p.x, p.z, 1) <= COURT.areaRadius || goalDistance(p.x, p.z, -1) <= COURT.areaRadius)) {
    p.inArea = true;
    if (p.hasBall) p.landedWithBall = true;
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
  const sp0 = Math.hypot(p.vx, p.vz);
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
  let ts = Math.hypot(tvx, tvz);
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
  const dv = Math.hypot(dvx, dvz);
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
  const nl = Math.hypot(nx, nz);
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
    const inMouth = Math.abs(p.z) < 1.3;
    const maxX = inMouth ? 20.95 : 19.9;
    if (side * p.x > maxX) { p.x = side * maxX; if (side * p.vx > 0) p.vx = 0; }
    if (side * p.x > 20 && Math.abs(p.z) > 1.3) p.z = Math.sign(p.z) * 1.3;
    if (M.mode === 'match' && goalDistance(p.x, p.z, side) > 5.7) {
      pointAtGoalDistance(p.x, p.z, side, 5.7, _pt);
      p.x = _pt.x; p.z = _pt.z;
    }
    return;
  }
  const limZ = p.hasBall ? 9.7 : 10.7;
  const limX = p.hasBall ? 19.7 : Math.abs(p.z) < 7.7 ? 19.9 : 20.4;
  if (p.z > limZ) { p.z = limZ; if (p.vz > 0) p.vz = 0; } else if (p.z < -limZ) { p.z = -limZ; if (p.vz < 0) p.vz = 0; }
  if (p.x > limX) { p.x = limX; if (p.vx > 0) p.vx = 0; } else if (p.x < -limX) { p.x = -limX; if (p.vx < 0) p.vx = 0; }
  if (p.y > 0) return;
  if (Math.abs(p.x) < 13.5) { p.inArea = false; return; }
  const side = p.x > 0 ? 1 : -1;
  if (p.inArea) {
    if (goalDistance(p.x, p.z, side) > COURT.areaRadius + 0.05) p.inArea = false;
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
        const k = rel * 0.35;
        a.vx += nx * k * fa; a.vz += nz * k * fa;
        b.vx -= nx * k * fb; b.vz -= nz * k * fb;
      }
    }
  }
}

/** Advances the gait clock and counts the steps taken with the ball in hand. */
export function advanceSteps(M, p, dt) {
  if (p.y > 0 || p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) return;
  const sp = Math.hypot(p.vx, p.vz);
  const prev = p.gaitPhase;
  let next = advanceGait(prev, sp, p.scale, dt);
  const n = footStrikes(prev, next);
  if (n > 0 && p.hasBall && p.arm !== ARM.DRIBBLE && M.phase === PHASE.PLAY) {
    if (p.planted) next = prev;
    else p.steps += n;
  }
  p.gaitPhase = next;
}
