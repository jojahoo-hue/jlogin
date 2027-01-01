// Ball handling: who has the ball and how it changes hands (catch, pick-up, release, steal, toss),
// and what a contact between the ball and a body means (save, block, deflection).

import { ARM, STANCE, BALL_STATE, EVT, PHASE, THROW, COURT, inGoalArea, pointAtGoalDistance } from './contracts.js';
import { worldToLocal, localToWorld, HOLD, BODY, handSign, catchLeadAt } from './body.js';
import { KIND, PLAN, emit, setArm, gauss, clamp, countCause, hyp, hyp3, userActive, onAreaFloor, ballOnAreaFloor } from './state.js';
import { solveLaunch, launchBall } from './ballphys.js';

/** A ball passing within this horizontal distance (m) of the catch point of raised arms is taken. */
export const CATCH_RADIUS = 0.42;
/** Highest ball the arms can take, above the feet (reference metres). */
export const CATCH_TOP = BODY.shoulderY + 0.62;
const _c = { x: 0, y: 0, z: 0 };
const _l = { vx: 0, vy: 0, vz: 0, T: 0, speed: 0 };
const _pt = { x: 0, z: 0 };

/** Gives the possession to a team. `cause` names a turnover (null when it is not one). */
export function setPossession(M, team, cause) {
  if (M.possession === team) return;
  const prev = M.possession;
  M.possession = team;
  emit(M, EVT.POSSESSION, { team });
  const B = M.brains[team];
  B.possT = 0; B.passes = 0; B.lastPasser = -1; B.breakT = 0; B.shotsThis = 0;
  B.justGained = M.phase === PHASE.PLAY;
  if (prev >= 0 && prev !== team) M.brains[prev].lostT = 0;
  for (let i = 0; i < 7; i++) B.slotOf[i] = i;
  M.passiveWarn = false;
  M.passesLeft = null;
  M.passiveT = 0;
  M.ext.possessions++;
  if (prev >= 0 && cause) {
    M.stats.teams[prev].turnovers++;
    countCause(M, cause);
  }
}

/** Closes the book on the shot in progress (statistics by zone). */
export function resolveShot(M, outcome) {
  const sh = M.shot;
  if (!sh.active) return;
  sh.active = false;
  const o = outcome || (sh.savedBy >= 0 ? 'save' : sh.blocked ? 'block' : sh.post ? 'post' : 'wide');
  const z = M.ext.zones[sh.zone] || (M.ext.zones[sh.zone] = { goal: 0, save: 0, block: 0, post: 0, wide: 0 });
  z[o]++;
  if (o === 'wide') M.ext.wides++;
  else if (o === 'goal' || o === 'save') M.ext.shotsOnTarget++;
}

/** The player takes hold of the ball where it is (the ball stays continuous). */
export function takeBall(M, p) {
  const b = M.ball;
  const live = M.phase === PHASE.PLAY && b.state !== BALL_STATE.DEAD;
  const wasPass = b.kind === KIND.PASS && b.to === p.id;
  const lead = p.arm === ARM.CATCH ? p.armT : 0;
  if (live && M.possession !== p.team) {
    let cause = b.cause || 'lostBall';
    if (b.kind === KIND.PASS && b.state === BALL_STATE.FLIGHT) {
      cause = 'intercept';
      emit(M, EVT.INTERCEPT, { by: p.id });
      if (p.controlled && userActive(M)) M.stats.user.steals++;
    }
    setPossession(M, p.team, cause === 'shot' ? null : cause);
  }
  b.state = BALL_STATE.HELD;
  b.holder = p.id;
  b.lastTouch = p.id;
  b.kind = KIND.NONE;
  b.to = -1;
  b.rest = false;
  b.rolling = false;
  b.cause = '';
  b.vx = p.vx; b.vy = 0; b.vz = p.vz;
  p.hasBall = true;
  worldToLocal(p, b.x, b.y, b.z, M.held.local);
  M.held.valid = true;
  M.held.arm = ''; // a new gather: advanceHeldBall brings the ball in from where it is
  setArm(p, ARM.CARRY);
  p.steps = 0; p.holdT = 0; p.dribbled = false; p.gathered = false; p.pickup = false;
  p.plan = PLAN.NONE; p.planted = false; p.release = false; p.jumpNow = false; p.chargeT = 0;
  p.contactT = 0; p.aiMode = 0; p.aiT = 0; p.userAct = false;
  resolveShot(M);
  emit(M, EVT.CATCH, { by: p.id, pass: wasPass, lead });
}

/** Last-resort hand-over used when a restart could not deliver the ball (should never happen). */
export function forceGive(M, p) {
  const b = M.ball;
  if (b.holder >= 0 && b.holder !== p.id) {
    const h = M.players[b.holder];
    h.hasBall = false;
    setArm(h, ARM.FREE);
  }
  localToWorld(p, HOLD.carry[0], HOLD.carry[1], HOLD.carry[2] * handSign(p), _c);
  b.x = _c.x; b.y = _c.y; b.z = _c.z;
  M.ext.forced++;
  takeBall(M, p);
}

/** The holder lets go of the ball (whistle against him or her): it drops at the feet. */
export function dropBall(M, p) {
  const b = M.ball;
  if (!p.hasBall) return;
  p.hasBall = false;
  M.held.valid = false;
  setArm(p, ARM.FREE);
  p.plan = PLAN.NONE; p.pickup = false; p.release = false;
  b.holder = -1;
  b.state = BALL_STATE.DEAD;
  b.kind = KIND.NONE;
  b.to = -1;
  b.noHit = p.id; b.noHitT = 0.4;
  launchBall(b, p.vx * 0.3, 0, p.vz * 0.3);
}

/** The ball is knocked out of the holder's hands. */
export function knockLoose(M, p, vx, vy, vz, cause) {
  const b = M.ball;
  if (!p.hasBall) return;
  p.hasBall = false;
  M.held.valid = false;
  setArm(p, ARM.FREE);
  p.plan = PLAN.NONE; p.pickup = false; p.release = false; p.jumpNow = false;
  p.noCatchT = 0.7;
  b.holder = -1;
  b.state = BALL_STATE.LOOSE;
  b.kind = KIND.NONE;
  b.to = -1;
  b.cause = cause;
  b.noHit = p.id; b.noHitT = 0.3;
  launchBall(b, vx, vy, vz);
}

/** Lobs a dead ball to a player (the ball comes back from outside the play). */
/** The hardest pass, as a share of the speed of a shot (a pass has to be caught by a running team-mate). */
export const LONG_PASS_EFFORT = 0.9;

/**
 * How far (m) a player of this category passes on a flat line (under about 28 degrees, top of the flight
 * under 7 m) at the speed of his or her hardest pass: 22.0 m for the women, 27.8 m for the men. Measured with
 * solveLaunch and the drag of the ball; beyond it only a lob gets there.
 */
export function passReach(M) {
  return 1.6 * (M.cat.shot * LONG_PASS_EFFORT) - 7.5;
}

/** Speed (m/s) a pass over d metres needs to fly under about 28 degrees (fitted on solveLaunch, drag included). */
export function flatPassSpeed(d) {
  return (d + 7) / 1.6;
}

/** Speed of a dead-ball lob over a distance d. */
export function tossSpeed(d) {
  return clamp(6.5 + 0.62 * d, 7.5, 19);
}

/** Lobs a dead ball to player `q`, or to the spot (x, z) where `q` is about to stand. */
export function tossBall(M, q, x, z) {
  const b = M.ball;
  if (x === undefined) localToWorld(q, HOLD.catch[0], HOLD.catch[1], HOLD.catch[2] * handSign(q), _c);
  else {
    // Aimed at the hands of somebody standing at (x, z) and facing the ball.
    const n = hyp(b.x - x, b.z - z) || 1;
    _c.x = x + ((b.x - x) / n) * HOLD.catch[0] * q.scale;
    _c.z = z + ((b.z - z) / n) * HOLD.catch[0] * q.scale;
    _c.y = HOLD.catch[1] * q.scale;
  }
  const d = hyp(_c.x - b.x, _c.z - b.z);
  const speed = tossSpeed(d);
  solveLaunch(b.x, b.y, b.z, _c.x, _c.y, _c.z, speed, b.drag, false, _l);
  b.state = BALL_STATE.DEAD;
  b.holder = -1;
  b.kind = KIND.TOSS;
  b.to = q.id;
  b.tx = _c.x; b.ty = _c.y; b.tz = _c.z;
  b.eta = _l.T;
  launchBall(b, _l.vx, _l.vy, _l.vz);
  b.wx = 0; b.wy = 0; b.wz = 6;
  M.ext.tosses++;
}

function nearestOpponentDist(M, p) {
  let best = 99;
  for (let i = 0; i < 14; i++) {
    const o = M.players[i];
    if (o.team === p.team || !o.onCourt || o.isGK) continue;
    const d = hyp(o.x - p.x, o.z - p.z);
    if (d < best) best = d;
  }
  return best;
}

/** Called at the release tick of a throw: computes the launch and frees the ball. */
export function releaseBall(M, p) {
  const b = M.ball;
  const isShot = p.plan === PLAN.SHOT;
  const airborne = p.y > 0.02;
  let tx, ty, tz, speed;
  let q = null;
  if (isShot) {
    const side = M.dir[p.team];
    const dist = hyp(side * COURT.halfLength - b.x, p.tgtZ - b.z);
    const charge = clamp(p.chargeT / 0.9, 0, 1);
    const user = p.controlled && M.userTeam === p.team;
    let sigma = user ? M.userSkill.shotErr : M.skill[p.team].shotErr;
    sigma *= p.shotQuality * (1 + 0.3 * charge) * (airborne ? 1.1 : 1);
    if (nearestOpponentDist(M, p) < 1.1) sigma *= 1.35;
    tx = side * (COURT.halfLength + 0.3);
    tz = p.tgtZ + gauss(M) * sigma * dist;
    ty = Math.max(b.radius + 0.03, p.tgtY + gauss(M) * sigma * dist * 0.7);
    const roleF = p.role === 'LW' || p.role === 'RW' ? 0.94 : p.role === 'PV' ? 0.96 : 1;
    speed = M.cat.shot * (0.84 + 0.16 * charge) * roleF * (airborne ? 0.94 : 1) * (p.throwKind === THROW.SIDE ? 0.93 : 1);
    speed *= 0.97 + 0.06 * M.rng();
  } else {
    q = M.players[p.planTarget];
    const d = hyp(q.x - p.x, q.z - p.z);
    const over = p.throwKind === THROW.OVER;
    speed = over ? clamp(9 + 0.5 * d, 12.5, M.cat.longPass + (d > 20 ? 2 : 0)) : clamp(7.5 + 0.7 * d, 8.5, M.cat.pass + 1);
    const t0 = d / speed;
    let qx = q.x + q.vx * t0 * 0.85;
    let qz = q.z + q.vz * t0 * 0.85;
    if (M.fetcher === p.id && M.phase !== PHASE.PLAY) { qx = 0; qz = 0; } // back to the centre spot
    qx = clamp(qx, -19.2, 19.2);
    qz = clamp(qz, -9.5, 9.5);
    // Nobody throws further than passReach on a flat line: a pass aimed beyond it comes down short.
    let far = hyp(qx - b.x, qz - b.z);
    const reach = passReach(M);
    if (far > reach) { qx = b.x + ((qx - b.x) * reach) / far; qz = b.z + ((qz - b.z) * reach) / far; far = reach; }
    // An over-arm pass is thrown as hard as a flat line to the point it is aimed at needs (the lead of a
    // runner included), up to LONG_PASS_EFFORT of the speed of a shot. With the drag of this ball a slower one cannot get
    // there flat, and the launch solver then falls back on the least-energy lob: 51 degrees, 10 to 13 m up
    // (higher than the roof of a hall) and faster than the speed asked for. flatPassSpeed is measured.
    if (over) speed = Math.max(speed, Math.min(flatPassSpeed(far), M.cat.shot * LONG_PASS_EFFORT));
    if (!q.isGK) {
      const sd = qx > 0 ? 1 : -1;
      if (inGoalArea(qx, qz, sd)) { pointAtGoalDistance(qx, qz, sd, 6.5, _pt); qx = _pt.x; qz = _pt.z; }
    }
    const ux = (b.x - qx) / (d || 1);
    const uz = (b.z - qz) / (d || 1);
    const user = p.controlled && M.userTeam === p.team;
    const sigma = (user ? M.userSkill.passErr : M.skill[p.team].passErr) * (nearestOpponentDist(M, p) < 1.0 ? 1.5 : 1);
    const lat = gauss(M) * sigma * d;
    tx = qx + ux * 0.3 - uz * lat;
    tz = qz + uz * 0.3 + ux * lat;
    ty = Math.max(0.5, HOLD.catch[1] * q.scale + gauss(M) * sigma * d * 0.6);
  }
  solveLaunch(b.x, b.y, b.z, tx, ty, tz, speed, b.drag, false, _l);
  p.hasBall = false;
  M.held.valid = false;
  const live = M.phase === PHASE.PLAY || (M.phase === PHASE.RESTART && M.restart.ready && M.restart.takerId === p.id) || M.mode !== 'match';
  b.state = live ? BALL_STATE.FLIGHT : BALL_STATE.DEAD;
  b.holder = -1;
  b.lastTouch = p.id;
  b.kind = isShot ? KIND.SHOT : KIND.PASS;
  b.from = p.id;
  b.to = isShot ? -1 : q.id;
  b.tx = tx; b.ty = ty; b.tz = tz;
  b.eta = _l.T;
  b.noHit = p.id; b.noHitT = 0.25;
  b.cause = isShot ? 'shot' : '';
  b.speed0 = _l.speed;
  launchBall(b, _l.vx, _l.vy, _l.vz);
  // Backspin around the horizontal axis perpendicular to the flight.
  const hv = hyp(_l.vx, _l.vz) || 1;
  const spin = isShot ? 26 : 12;
  b.wx = (-_l.vz / hv) * spin; b.wy = 0; b.wz = (_l.vx / hv) * spin;
  p.noCatchT = 0.45;
  p.plan = PLAN.NONE; p.pickup = false; p.release = false; p.jumpNow = false;
  // The personal sheet of the user counts what his or her own button press ordered, not what the automatic
  // pass, the idle assist or the 3-second rule threw for the controlled player.
  const byUser = p.userAct && p.controlled && M.userTeam === p.team;
  p.userAct = false;
  const kind = isShot ? 'shot' : p.isGK ? 'gkThrow' : 'pass';
  emit(M, EVT.RELEASE, { by: p.id, kind, x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, speed: _l.speed });
  if (!live) return;
  const B = M.brains[p.team];
  if (isShot) {
    const sh = M.shot;
    sh.active = true; sh.team = p.team; sh.shooter = p.id; sh.speed = _l.speed; sh.t = 0; sh.jump = airborne;
    const gdz = hyp(M.dir[p.team] * COURT.halfLength - p.x, Math.max(0, Math.abs(p.z) - COURT.goalHalfWidth));
    sh.zone = B.breakT > 0 ? 'fastBreak' : Math.abs(p.z) > 4.2 && gdz < 8.5 ? 'wing' : gdz < 7.6 ? 'six' : 'nine';
    sh.savedBy = -1; sh.byUser = byUser; sh.post = false; sh.blocked = false; sh.fastBreak = B.breakT > 0;
    M.lastShotSpeed = _l.speed;
    M.stats.teams[p.team].shots++;
    if (airborne) M.ext.jumpShots++; else M.ext.setShots++;
    if (byUser) M.stats.user.shots++;
    B.shotsThis++;
    M.passiveT = 0;
  } else {
    M.ext.passes++;
    B.passes++;
    B.lastPasser = p.id;
    if (byUser) M.stats.user.passes++;
    if (M.passesLeft !== null && M.phase === PHASE.PLAY) M.passesLeft--;
  }
}

/**
 * Tests whether a player whose arms are in CATCH takes the ball moving from (x0, y0, z0) to
 * (x1, y1, z1) during this tick. Returns true when the ball ended in somebody's hands.
 *
 * The goal area: only the goalkeeper plays the ball there. A ball lying or rolling on its floor cannot be
 * taken by a court player, wherever he or she stands. A court player with a foot in the area (after a
 * landing) takes no ball at all, on the floor or in the air; if his or her hands get to a live ball anyway
 * (the arms of an AI player never go up there, see team.js raiseCatch; a user can reach for it), it is not a
 * catch but a fault: M.areaFault, whistled by rules.js in the same tick.
 */
export function checkCatches(M, x0, y0, z0, x1, y1, z1) {
  const b = M.ball;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const a = dx * dx + dz * dz;
  let best = null;
  let bestT = 2;
  const dead = b.state === BALL_STATE.DEAD;
  const rules = M.mode === 'match';
  const keepers = rules && ballOnAreaFloor(b);
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    if (p.arm !== ARM.CATCH || p.hasBall || p.noCatchT > 0 || !p.onCourt) continue;
    if (rules && !p.isGK) {
      // (p.inArea: on the way out of an area, or about to be carried into it by the run of a landing)
      if (onAreaFloor(p)) { if (dead || M.phase !== PHASE.PLAY) continue; } else if (p.inArea || keepers) continue;
    }
    // The arms need a moment to get to the ball, longer when it is near the floor (the body bends down).
    if (p.armT < catchLeadAt((y0 - p.y) / p.scale, b.kind === KIND.PASS && b.to === i ? 0.07 : 0.13)) continue;
    if (b.kind === KIND.SHOT) continue;
    if (b.kind === KIND.TOSS && b.to !== i) continue;
    if (dead && M.restart.takerId !== i && b.to !== i && M.fetcher !== i) continue;
    if (i === b.noHit && b.noHitT > 0) continue;
    localToWorld(p, HOLD.catch[0], HOLD.catch[1], HOLD.catch[2] * handSign(p), _c);
    let t = a > 1e-9 ? ((_c.x - x0) * dx + (_c.z - z0) * dz) / a : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const hx = x0 + dx * t;
    const hz = z0 + dz * t;
    const hy = y0 + (y1 - y0) * t;
    const ex = hx - _c.x;
    const ez = hz - _c.z;
    if (ex * ex + ez * ez > CATCH_RADIUS * CATCH_RADIUS) continue;
    if (hy > p.y + CATCH_TOP * p.scale) continue; // too high for the arms
    const score = t - (b.to === i ? 0.5 : 0);
    if (score < bestT) { bestT = score; best = p; }
  }
  if (!best) return false;
  const p = best;
  if (rules && onAreaFloor(p)) {
    // Hands on the ball with a foot in the goal area: the whistle, and the ball goes on its way.
    M.areaFault = p.id;
    b.lastTouch = p.id;
    p.noCatchT = 0.5;
    setArm(p, ARM.FREE);
    return false;
  }
  localToWorld(p, HOLD.catch[0], HOLD.catch[1], HOLD.catch[2] * handSign(p), _c);
  let t = a > 1e-9 ? ((_c.x - x0) * dx + (_c.z - z0) * dz) / a : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const rel = hyp3(b.vx - p.vx, b.vy, b.vz - p.vz);
  let fumble = 0;
  if (!dead) {
    if (b.kind === KIND.PASS && b.to !== p.id) fumble = p.team === M.players[b.from].team ? 0.1 : 0.25;
    else fumble = 0.012 + Math.max(0, rel - 15) * 0.02;
    if (b.kind !== KIND.PASS && rel > 5) fumble += 0.06;
  }
  if (fumble > 0 && M.rng() < fumble) {
    emit(M, EVT.FUMBLE, { by: p.id });
    b.vx = b.vx * 0.3 + p.vx + (M.rng() - 0.5) * 2;
    b.vy = b.vy * 0.2 + 1.2;
    b.vz = b.vz * 0.3 + p.vz + (M.rng() - 0.5) * 2;
    b.lastTouch = p.id;
    if (b.state === BALL_STATE.FLIGHT) { b.state = BALL_STATE.LOOSE; b.cause = b.kind === KIND.PASS && p.team !== M.players[b.from].team ? 'deflect' : 'fumble'; }
    b.kind = KIND.NONE;
    b.to = -1;
    b.rest = false;
    p.noCatchT = 0.5;
    setArm(p, ARM.FREE);
    return false;
  }
  b.x = x0 + dx * t;
  b.y = Math.max(b.radius, y0 + (y1 - y0) * t);
  b.z = z0 + dz * t;
  takeBall(M, p);
  return true;
}

/**
 * The ball touched a body (p) or the goal frame (p === null). Returns true when the ball ended in
 * the player's hands (a goalkeeper holding a shot).
 */
export function onBodyContact(M, p, part, speed) {
  const b = M.ball;
  const sh = M.shot;
  if (p === null) {
    if (sh.active && !sh.post) { sh.post = true; M.ext.posts++; }
    if (b.state === BALL_STATE.FLIGHT) b.state = BALL_STATE.LOOSE;
    b.kind = KIND.NONE;
    b.to = -1;
    return false;
  }
  if (b.state === BALL_STATE.DEAD || M.phase !== PHASE.PLAY) return false;
  const wasShot = b.kind === KIND.SHOT;
  const wasPass = b.kind === KIND.PASS;
  const fromTeam = b.from >= 0 ? M.players[b.from].team : -1;
  b.lastTouch = p.id;
  b.kind = KIND.NONE;
  b.to = -1;
  if (b.state === BALL_STATE.FLIGHT) b.state = BALL_STATE.LOOSE;
  if (wasShot && sh.active && p.team !== sh.team) {
    if (p.isGK) {
      const held = part !== 'foot' && speed < 27 && M.rng() < 0.2;
      emit(M, EVT.SAVE, { by: p.id, x: b.x, y: b.y, z: b.z, limb: part === 'foot' ? 'foot' : part === 'hand' ? 'hand' : 'body', held });
      if (sh.savedBy < 0) {
        sh.savedBy = p.id;
        M.stats.teams[p.team].saves++;
        if (p.controlled && (userActive(M) || p.arm === ARM.REACH || p.stance === STANCE.DIVE)) M.stats.user.saves++;
      }
      if (held) {
        takeBall(M, p);
        return true;
      }
    } else if (!sh.blocked) {
      sh.blocked = true;
      emit(M, EVT.BLOCK, { by: p.id, x: b.x, y: b.y, z: b.z });
      M.ext.blocks++;
      if (p.controlled && userActive(M)) M.stats.user.blocks++; // (a block jump ordered with B is always within USER_IDLE of the press)
    }
  } else if (wasPass && p.team !== fromTeam) {
    b.cause = 'deflect';
  }
  return false;
}
