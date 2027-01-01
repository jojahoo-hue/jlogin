// Player motion: steering requests with acceleration and turn-rate limits, jumps, soft separation,
// the physical hold at the goal-area line, and the gait clock that counts the steps.

import { STANCE, ARM, EVT, PHASE, RESTART, COURT, goalDistance, pointAtGoalDistance } from './contracts.js';
import { advanceGait, footStrikes } from './body.js';
import { GRAVITY, DT, PLAN, emit, setStance, setArm, angleDiff, hyp } from './state.js';
import { MOVE, RULES } from './tuning.js';

const HOLD_RADIUS = COURT.areaRadius + 0.12;
const CIRCLE = RULES.circle; // m, distance the opponents keep from a throw
const CIRCLE_SPEED = 3.6; // m/s, how fast somebody inside that circle wants out of it
const WALL_BRAKE = 20; // m/s2, the hardest stop of a running body (MOVE.plantBrake)
const CARRY_SOFT = 0.28; // m, how far past his or her limit the run may carry somebody with the ball (still inside the court)
const SEP_MAX = 0.1; // m, the most two bodies in contact are pushed apart in one tick (0.05 m each)
const KEEPER_RANGE = 5.7; // m from the goal, how far out a goalkeeper goes in a match
const GOAL_MOUTH = 1.25; // half width a goalkeeper has between the posts, behind the goal line
const AREA_EXIT = 0.72; // share of his or her top speed at which somebody who landed in a goal area runs out of it
const AREA_EXIT_MAX = 4.6; // m/s, the most of it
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
    // In a goal area. Legal for somebody who let the ball go in the air, provided he or she leaves at once
    // (movePlayer) and does not play the ball from there (handling.js). With the ball still in hand the ball
    // goes to the other side, even when it leaves the hand in this very tick: the foot was down first.
    p.inArea = true;
    if (p.hasBall && M.phase === PHASE.PLAY && M.mode === 'match') M.areaFault = p.id;
  } else if (!p.isGK && Math.abs(p.x) > 12 && goalDistance(p.x, p.z, p.x > 0 ? 1 : -1) < HOLD_RADIUS) {
    // Landed on the line or a hand's breadth outside it, closer than a body on the floor is held: he or she
    // steps out like somebody who landed inside (the hold would put the body on its circle in one tick).
    p.inArea = true;
  } else if (!p.isGK && !p.hasBall && Math.abs(p.x) > 12) {
    // Landing just short of the line with momentum: the next step falls inside (legal after a shot). Only in
    // front of the goal a team attacks: nobody is carried into the area he or she defends (a jump to block
    // comes down outside it, see actions.js blockJump).
    const side = p.x > 0 ? 1 : -1;
    if (side === M.dir[p.team] && goalDistance(p.x, p.z, side) < COURT.areaRadius + 0.7 && side * p.vx > 1.2) p.inArea = true;
  }
  // Arms that were up for a ball in the air come down: nobody catches with a foot in the area.
  if (p.inArea && p.arm === ARM.CATCH) setArm(p, ARM.FREE);
  p.vx *= 0.8;
  p.vz *= 0.8;
  // The step clock starts again with the landing: the foot a jumper comes down on (the one opposite the
  // throwing arm) strikes the floor now, the other one is at the start of its swing. (The clock stood still in
  // the air: with the phase of the take-off the foot that had just landed could be told to swing at once.)
  p.gaitPhase = p.hand === 'L' ? 0.5 : 0;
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
  if (M.phase === PHASE.RESTART && M.mode === 'match' && p.onCourt) {
    // Opponents keep 3 m from a throw. Nobody is slid out of that circle: whoever runs towards it brakes in
    // time and goes round it, whoever is inside steps out of it on his or her own legs, eyes on the thrower
    // (the user's player too, whatever the stick says).
    const R = M.restart;
    if (p.team !== R.team && !p.isGK && R.kind !== RESTART.GOALKEEPER_THROW && R.kind !== RESTART.SEVEN_METRE) {
      const dx = p.x - R.x;
      const dz = p.z - R.z;
      const d = hyp(dx, dz);
      const room = d - CIRCLE;
      if (room < 3.5) {
        // (somebody standing on the very spot leaves towards his or her own goal)
        const nx = d > 0.05 ? dx / d : -M.dir[p.team];
        const nz = d > 0.05 ? dz / d : 0;
        const out = tvx * nx + tvz * nz;
        const least = room > 0.1 ? -Math.sqrt(2 * 7 * (room - 0.1)) : Math.min(CIRCLE_SPEED, Math.sqrt(2 * 5 * (0.1 - room)));
        if (out < least) {
          const cut = least - out;
          tvx += cut * nx; tvz += cut * nz;
          // The way round: what could not go through the circle goes along its edge.
          const side = tvz * nx - tvx * nz;
          if (room > 0 && Math.abs(side) > 0.3) {
            const k = Math.min(cut, 2.5) * 0.7 * Math.sign(side);
            tvx += -nz * k; tvz += nx * k;
          }
          if (!p.faceSet && room < 0 && d > 0.3) { p.tface = Math.atan2(-dz, -dx); p.faceSet = true; }
        }
      }
    }
  }
  let leaving = false;
  if (p.inArea && Math.abs(p.x) > 11) {
    // Nobody stays in the goal area. Whoever landed in it (or lands so close to it that the run carries him or
    // her in) leaves at once and by the shortest way, straight away from the goal, whatever the plan or the
    // stick asked for: the legs first take the run of the landing out (MOVE.brake), then turn and run.
    const side = p.x > 0 ? 1 : -1;
    const gx = side * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz);
    if (gl > 1e-3) {
      const ox = -gx / gl;
      const oz = -gz / gl;
      const v = Math.min(p.top * AREA_EXIT, AREA_EXIT_MAX);
      tvx = ox * v;
      tvz = oz * v;
      // Not through the goalkeeper, nor into the back of whoever stands on the way out (the defenders are
      // on the line): a step to the side as well, towards the free side.
      const kid = M.dir[0] === -side ? 0 : 7;
      let sideV = 0;
      for (let i = 0; i < 14; i++) {
        const o = M.players[i];
        if (i === p.id || !o.onCourt || o.y > 0.3) continue;
        const rx = o.x - p.x;
        const rz = o.z - p.z;
        const ahead = rx * ox + rz * oz;
        const lat = rz * ox - rx * oz;
        const wide = i === kid ? 1.0 : 0.72;
        if (ahead < (i === kid ? -0.3 : 0.1) || ahead > 2 || Math.abs(lat) >= wide) continue;
        sideV += (lat > 0 ? -1 : 1) * (1 - Math.abs(lat) / wide) * (i === kid ? 3.4 : 2.6) * (ahead < 1 ? 1 : 2 - ahead);
      }
      if (sideV !== 0) {
        sideV = sideV > 2.8 ? 2.8 : sideV < -2.8 ? -2.8 : sideV;
        tvx += -oz * sideV;
        tvz += ox * sideV;
      }
      p.tface = Math.atan2(tvz, tvx);
      p.faceSet = true;
      leaving = true;
    }
  }
  // Nobody runs into the goal-area line or a wall at full speed: brake in time, like a person.
  // (Not the shooter who runs up to jump at the line. One who has let the ball go early throws from the floor:
  // he or she brakes like anybody, and jumps after all when the line is too near for that, see actions.js.)
  const jumper = p.plan === PLAN.SHOT && p.shotJump && !p.release && p.arm === ARM.WINDUP && sp0 > 2.4;
  if (!p.isGK && !p.inArea && Math.abs(p.x) > 11 && !jumper) {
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
  if (p.isGK && M.mode === 'match') {
    // A goalkeeper stays within KEEPER_RANGE of the goal: the same braking before that limit.
    const side = -M.dir[p.team];
    const gx = side * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz);
    const room = KEEPER_RANGE - gl;
    if (gl > 1e-3 && room < 2.5) {
      const nx = -gx / gl;
      const nz = -gz / gl;
      const vout = tvx * nx + tvz * nz;
      const lim = Math.sqrt(2 * 7 * Math.max(0, room));
      if (vout > lim) { tvx -= (vout - lim) * nx; tvz -= (vout - lim) * nz; }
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
  if (p.speedCap > 0 && p.speedCap < cap && !leaving) cap = p.speedCap;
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
  // (leaving a goal area against the run of the landing: the legs brake that run first)
  const acc = (p.planted ? MOVE.plantBrake : ts < sp0 || (leaving && p.vx * tvx + p.vz * tvz < 0) ? MOVE.brake : MOVE.accel) * dt;
  if (dv <= acc) { p.vx = tvx; p.vz = tvz; } else { p.vx += (dvx / dv) * acc; p.vz += (dvz / dv) * acc; }
  emergencyBrake(M, p, jumper);
  p.x += p.vx * dt;
  p.z += p.vz * dt;
}

/**
 * Nobody arrives at something he or she cannot cross (a wall, a line with the ball in hand, the goal-area
 * line, the limit of a goalkeeper's range) faster than a hard stop takes from there: the legs brake as hard
 * as they can, so that constrain() never has to stop a running body dead. (The steering above brakes in good
 * time when the player means to go there; this is for the one who is carried there: a turn that comes too
 * late, a ball caught on the run next to the side line, a push.)
 */
function emergencyBrake(M, p, jumper) {
  const soft = p.hasBall ? CARRY_SOFT : 0;
  const sz = p.z > 0 ? 1 : -1;
  const sx = p.x > 0 ? 1 : -1;
  let room = (p.hasBall ? 9.7 + soft : 10.7) - sz * p.z;
  let v = p.vz * sz;
  if (v > 0) { const lim = Math.sqrt(2 * WALL_BRAKE * Math.max(0, room)); if (v > lim) p.vz = sz * lim; }
  if (p.isGK) {
    const own = -M.dir[p.team];
    if (sx === own && !(Math.abs(p.z) < GOAL_MOUTH)) {
      room = 19.9 - sx * p.x;
      v = p.vx * sx;
      if (v > 0) { const lim = Math.sqrt(2 * WALL_BRAKE * Math.max(0, room)); if (v > lim) p.vx = sx * lim; }
    }
    if (M.mode !== 'match') return;
    const gx = own * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz);
    if (gl < 1e-3) return;
    const vout = -(p.vx * gx + p.vz * gz) / gl;
    const lim = Math.sqrt(2 * WALL_BRAKE * Math.max(0, KEEPER_RANGE - gl));
    if (vout > lim) { p.vx += ((vout - lim) * gx) / gl; p.vz += ((vout - lim) * gz) / gl; }
    return;
  }
  const free = Math.abs(p.z) < 7.7 ? 19.9 : 20.4;
  room = (p.hasBall ? Math.min(19.7 + soft, free) : free) - sx * p.x;
  v = p.vx * sx;
  if (v > 0) { const lim = Math.sqrt(2 * WALL_BRAKE * Math.max(0, room)); if (v > lim) p.vx = sx * lim; }
  if (p.inArea || jumper || Math.abs(p.x) < 11) return;
  const gx = sx * COURT.halfLength - p.x;
  const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
  const gl = hyp(gx, gz);
  if (gl < 1e-3) return;
  const vin = (p.vx * gx + p.vz * gz) / gl;
  const lim = Math.sqrt(2 * WALL_BRAKE * Math.max(0, gl - HOLD_RADIUS));
  if (vin > lim) { p.vx -= ((vin - lim) * gx) / gl; p.vz -= ((vin - lim) * gz) / gl; }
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
    // Behind the goal line the keeper is between the posts (fetching the ball in the net), and the way out is
    // through the goal mouth: coming from the net, the posts hold him or her sideways; coming from the court
    // beside the goal, the goal line does. (Which of the two is decided from where the keeper was a tick ago.
    // Decided from where he or she is now, a drift of 1 cm past a post threw the keeper 0.5 m forward in one tick.)
    if (side * p.x > 19.9 && Math.abs(p.z) > GOAL_MOUTH) {
      if (side * p.px > 19.9 && Math.abs(p.pz) <= GOAL_MOUTH + 1e-9) {
        if (p.vz * p.z > 0) p.vz = 0;
        p.z = Math.sign(p.z) * GOAL_MOUTH;
      } else {
        p.x = side * 19.9;
        if (side * p.vx > 0) p.vx = 0;
      }
    }
    if (side * p.x > 20.95) { p.x = side * 20.95; if (side * p.vx > 0) p.vx = 0; }
    if (M.mode === 'match') {
      const gd = goalDistance(p.x, p.z, side);
      if (gd > KEEPER_RANGE) {
        pointAtGoalDistance(p.x, p.z, side, KEEPER_RANGE, _pt);
        // (the limit takes the speed away from the goal with it)
        const nx = p.x - _pt.x;
        const nz = p.z - _pt.z;
        const nl = hyp(nx, nz);
        if (nl > 1e-6) {
          const vn = (p.vx * nx + p.vz * nz) / nl;
          if (vn > 0) { p.vx -= (vn * nx) / nl; p.vz -= (vn * nz) / nl; }
        }
        p.x = _pt.x; p.z = _pt.z;
      }
    }
    return;
  }
  const limZ = p.hasBall ? 9.7 : 10.7;
  // Behind the goal line there is room near the corners only (|z| > 7.7). Somebody who is out there comes
  // back over the goal line before moving towards the goal: the limit holds him or her sideways. (Choosing
  // the depth limit from z alone moved a player 0.4 m in one tick when he or she crossed z = 7.7.)
  // (From where he or she was a tick ago: somebody who comes over the goal line from the court, in a jump from
  // the corner for instance, is stopped by the goal line below, not thrown 20 cm sideways.)
  if (!p.hasBall && Math.abs(p.x) > 19.9 && Math.abs(p.z) < 7.7 && Math.abs(p.px) > 19.9 && Math.abs(p.pz) >= 7.7 - 1e-9) {
    if (p.vz * p.z < 0) p.vz = 0;
    p.z = Math.sign(p.z) * 7.7;
  }
  const limX = p.hasBall ? 19.7 : Math.abs(p.z) < 7.7 ? 19.9 : 20.4;
  // A carrier who got the ball beyond his limit is not teleported back: he just cannot go further.
  // (Nor is he stopped dead at the limit: the emergency brake of movePlayer has CARRY_SOFT to stop him in.)
  const softZ = limZ + CARRY_SOFT;
  if (p.z > limZ) { if (p.hasBall && p.z < limZ + 1.1) { if (p.vz > 0 && p.z > softZ) { p.z -= p.vz * DT; p.vz = 0; } } else { p.z = limZ; if (p.vz > 0) p.vz = 0; } } else if (p.z < -limZ) {
    if (p.hasBall && p.z > -limZ - 1.1) { if (p.vz < 0 && p.z < -softZ) { p.z -= p.vz * DT; p.vz = 0; } } else { p.z = -limZ; if (p.vz < 0) p.vz = 0; }
  }
  // (0.8: somebody may pick the ball up as far as 20.4 m out, the limit of a player without the ball in the corners)
  // (never further than somebody without the ball may be: the limit does not move when the ball leaves the hand)
  const softX = Math.min(limX + CARRY_SOFT, Math.abs(p.z) < 7.7 ? 19.9 : 20.4);
  if (p.x > limX) { if (p.hasBall && p.x < limX + 0.8) { if (p.vx > 0 && p.x > softX) { p.x -= p.vx * DT; p.vx = 0; } } else { p.x = limX; if (p.vx > 0) p.vx = 0; } } else if (p.x < -limX) {
    if (p.hasBall && p.x > -limX - 0.8) { if (p.vx < 0 && p.x < -softX) { p.x -= p.vx * DT; p.vx = 0; } } else { p.x = -limX; if (p.vx < 0) p.vx = 0; }
  }
  if (p.y > 0) {
    // In the air nobody is carried over the area of the goal he or she defends: a defender who jumps to block
    // comes down outside it (actions.js blockJump), and the bodies that push him or her in the air do not
    // change that (on the floor the hold does the same).
    const own = -M.dir[p.team];
    if (own * p.x > 13.5 && !p.inArea) holdOutside(p, own);
    return;
  }
  if (Math.abs(p.x) < 13.5) { p.inArea = false; return; }
  const side = p.x > 0 ? 1 : -1;
  if (p.inArea) {
    // Landed in the area after a jump: the momentum may carry on for a moment, then only outwards.
    const gd = goalDistance(p.x, p.z, side);
    // Out once past the circle where a body on the floor is held, so that the hold never has to move him or
    // her. (Not somebody who has just landed short of the line and is still carried towards it: the next
    // step falls inside, see land().)
    if (gd >= HOLD_RADIUS && !(p.sinceLand < 0.3 && side * p.vx > 1.2)) { p.inArea = false; return; }
    p.sinceLand += DT;
    // (0.7 s: the legs have turned the run round by then, see movePlayer. At 0.45 s a body still going
    // 3 m/s towards the goal was stopped dead.)
    if (p.sinceLand > 0.7) {
      if (gd < p.areaR) {
        pointAtGoalDistance(p.x, p.z, side, p.areaR, _pt);
        const nx = _pt.x - p.x;
        const nz = _pt.z - p.z;
        const nl = hyp(nx, nz);
        if (nl > 1e-6) {
          const vn = (p.vx * nx + p.vz * nz) / nl;
          if (vn < 0) { p.vx -= (vn * nx) / nl; p.vz -= (vn * nz) / nl; }
        }
        p.x = _pt.x; p.z = _pt.z;
      } else p.areaR = gd;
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
      // (never more than SEP_MAX in one tick: bodies that find themselves deep in each other, after a landing
      // for instance, come apart over a few ticks instead of being thrown apart in one)
      let push = Math.min((min - d) * (air ? 0.2 : 0.45), SEP_MAX);
      // A planted player (restart taker, set shooter) or a body on the floor is not moved.
      let fa = a.planted || a.stance === STANCE.DOWN ? 0 : 1;
      let fb = b.planted || b.stance === STANCE.DOWN ? 0 : 1;
      // Somebody on the way out of a goal area has the right of way: the court players standing on the line
      // give way to him or her, not the other way round. (Pushed back by the wall of defenders, a shooter who
      // had landed a hand's breadth inside the line slid along it for two metres before finding a way out.)
      // The one who gives way is moved no faster than any body in contact ever was: half of SEP_MAX in a tick.
      if (!air && fa === 1 && fb === 1 && a.inArea !== b.inArea && !a.isGK && !b.isGK) {
        if (a.inArea) fa = 0; else fb = 0;
        if (push > SEP_MAX * 0.5) push = SEP_MAX * 0.5;
      }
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
  // (the speed of the body, as the snapshot reports it: the feet step for the way really covered)
  const sp = hyp(p.bvx, p.bvz);
  const prev = p.gaitPhase;
  let next = advanceGait(prev, sp, p.scale, dt);
  const n = footStrikes(prev, next);
  if (n > 0 && p.hasBall && p.arm !== ARM.DRIBBLE && M.phase === PHASE.PLAY) {
    if (p.planted) next = prev;
    else p.steps += n;
  }
  p.gaitPhase = next;
}
