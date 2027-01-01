// The referee: clock and phases, goals, ball out of bounds, restarts (who takes them, how the ball
// gets there, when play resumes), violations, passive play, suspensions.

import {
  ARM, STANCE, BALL_STATE, PHASE, RESTART, EVT, COURT, goalDistance, inGoalArea, inFreeThrowZone, pointAtGoalDistance,
} from './contracts.js';
import { KIND, PLAN, GOAL, emit, setArm, setStance, clamp, hyp, onAreaFloor } from './state.js';
import { RULES } from './tuning.js';
import { setPossession, dropBall, tossBall, tossSpeed, forceGive, resolveShot } from './handling.js';

const _pt = { x: 0, z: 0 };
const KICK = { LW: [0.9, -8.8], LB: [1.6, -5.5], CB: [0.5, 0], RB: [1.6, 5.5], RW: [0.9, 8.8], PV: [3.2, 1.8] };

/** Where a player stands for a throw-off (own half, the keeper in the goal). */
export function kickoffSpot(M, p, out) {
  const d = M.dir[p.team];
  if (p.isGK) { out.x = -d * 19; out.z = 0; return out; }
  const k = KICK[p.role] || KICK.CB;
  out.x = -d * k[0];
  out.z = k[1] * d;
  return out;
}

/**
 * Puts everybody where a half begins, for a throw-off by `throwing`: that team a few steps behind its
 * throw-off spots, the other one in front of its goal area, the keepers in their goals, the ball on the
 * centre spot. Used before the first whistle and when the teams have changed ends.
 */
export function placeKickoff(M, throwing) {
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    const d = M.dir[p.team];
    if (!p.onCourt) { p.x = -d * 5 - (i % 7) * 0.2; p.z = -10.7; continue; } // suspended: by the bench
    kickoffSpot(M, p, _pt);
    if (p.team === throwing || p.isGK) { p.x = _pt.x - d * (p.isGK ? 0.5 : 2.5); p.z = _pt.z; } else {
      // The other team starts near its own 9 m and walks into its defence.
      p.x = -d * 10; p.z = (p.slot - 2.5) * 2.4 * d;
    }
    p.facing = d > 0 ? 0 : Math.PI;
  }
  const b = M.ball;
  b.x = 0; b.z = 0; b.y = b.radius; b.px = 0; b.py = b.radius; b.pz = 0;
  b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
  b.rest = true; b.rolling = false; b.kind = KIND.NONE; b.to = -1; b.noHitT = 0;
  M.brains[0].focusX = 0; M.brains[1].focusX = 0;
}

/**
 * Half-time, a moment after the whistle: the teams change ends. Nobody walks 30 m in the few seconds of
 * the pause, so this is a cut (the half-time card is on the screen): everybody stands ready for the
 * second half on the new side, as before the first whistle.
 */
const CUT_MIN = 3; // m, the least anybody on the court is moved by the change of ends
const _cutX = new Array(14).fill(0);
const _cutZ = new Array(14).fill(0);

function changeEnds(M) {
  M.endsChanged = true;
  M.dir[0] = -M.dir[0];
  M.dir[1] = -M.dir[1];
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    p.y = 0; p.vx = 0; p.vy = 0; p.vz = 0; p.bvx = 0; p.bvz = 0;
    if (p.hasBall) dropBall(M, p); // (somebody caught the ball after the whistle: it goes back to the centre spot)
    if (p.stance !== STANCE.FREE) setStance(p, STANCE.FREE);
    if (p.arm !== ARM.FREE) setArm(p, ARM.FREE);
    p.inArea = false; p.sinceLand = 9; p.areaR = 0; p.stanceLock = 0; p.noCatchT = 0; p.armHold = 0;
    p.engage = false; p.gkState = 0; p.blockT = -1; p.aiMode = 0;
  }
  for (let i = 0; i < 14; i++) { _cutX[i] = M.players[i].x; _cutZ[i] = M.players[i].z; }
  placeKickoff(M, 1);
  // A cut for everybody: the layers that draw the match blend a small move (under 2.2 m) and cut a large
  // one. Somebody who happens to stand near the new place is put further back and walks up with the others.
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    if (!p.onCourt || p.isGK || hyp(p.x - _cutX[i], p.z - _cutZ[i]) >= CUT_MIN) continue;
    // The place nearest to the new one that is CUT_MIN away from the old one, in the own half and out of the area.
    const tx = p.x; const tz = p.z;
    const a0 = Math.atan2(tz - _cutZ[i], tx - _cutX[i]);
    let best = 1e9;
    for (let k = 0; k < 16; k++) {
      const a = a0 + (k * Math.PI) / 8;
      const x = _cutX[i] + Math.cos(a) * (CUT_MIN + 0.05);
      const z = _cutZ[i] + Math.sin(a) * (CUT_MIN + 0.05);
      const own = -M.dir[p.team] * x;
      if (own < 0.6 || own > 12.5 || Math.abs(z) > 9.3) continue;
      // (not on top of somebody else: two bodies put closer than they can stand push each other away at once)
      let free = true;
      for (let j = 0; j < 14 && free; j++) if (j !== i && M.players[j].onCourt && hyp(x - M.players[j].x, z - M.players[j].z) < 0.9) free = false;
      if (!free) continue;
      const d = hyp(x - tx, z - tz);
      if (d < best) { best = d; p.x = x; p.z = z; }
    }
  }
  M.brains[0].focusZ = 0; M.brains[1].focusZ = 0;
}

function setPhase(M, phase) {
  M.phase = phase;
  M.phaseT = 0;
  emit(M, EVT.PHASE, { phase });
}

function nearestCourtPlayer(M, team, x, z) {
  let best = -1;
  let bd = 1e9;
  for (let i = team * 7 + 1; i < team * 7 + 7; i++) {
    const p = M.players[i];
    if (!p.onCourt) continue;
    const d = hyp(p.x + p.vx * 0.6 - x, p.z + p.vz * 0.6 - z) + (p.y > 0 ? 2 : 0);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Moves a free-throw spot out of the goal areas and back to the 9 m line when needed. */
export function freeThrowSpot(M, team, x, z, out) {
  const side = M.dir[team];
  out.x = clamp(x, -19.5, 19.5);
  out.z = clamp(z, -9.6, 9.6);
  if (inGoalArea(out.x, out.z, side) || inFreeThrowZone(out.x, out.z, side)) {
    pointAtGoalDistance(out.x, out.z, side, COURT.freeThrowRadius + 0.1, out);
  } else if (goalDistance(out.x, out.z, -side) < COURT.areaRadius + 0.4) {
    pointAtGoalDistance(out.x, out.z, -side, COURT.areaRadius + 0.5, out);
  }
  out.z = clamp(out.z, -9.6, 9.6);
  return out;
}

/**
 * Stops the play and prepares a throw.
 * @param {object} [opts] { taker, cause (turnover name), whistle }
 */
export function startRestart(M, kind, team, x, z, opts = {}) {
  const R = M.restart;
  const b = M.ball;
  let taker = opts.taker !== undefined ? opts.taker : -1;
  if (taker >= 0 && (!M.players[taker].onCourt || M.players[taker].team !== team)) taker = -1;
  if (kind === RESTART.GOALKEEPER_THROW) {
    taker = team * 7;
    const own = -M.dir[team];
    x = own * clamp(own * M.players[taker].x - 1.2, 16.5, COURT.halfLength - 1.6);
    z = clamp(M.players[taker].z, -3, 3);
  } else if (kind === RESTART.THROW_OFF) {
    taker = M.players[team * 7 + 3].onCourt ? team * 7 + 3 : nearestCourtPlayer(M, team, 0, 0);
    x = 0; z = 0;
  } else if (kind === RESTART.SEVEN_METRE) {
    x = M.dir[team] * (COURT.halfLength - COURT.sevenMetre - 0.15);
    z = 0;
    if (taker < 0) taker = M.players[team * 7 + 3].onCourt ? team * 7 + 3 : nearestCourtPlayer(M, team, x, z);
  } else if (taker < 0) {
    taker = nearestCourtPlayer(M, team, x, z);
  }
  if (taker < 0) taker = team * 7; // nobody left on court: the goalkeeper
  R.active = true; R.kind = kind; R.team = team; R.x = x; R.z = z; R.takerId = taker;
  R.timeLeft = RULES.restartLimit; R.prepT = 0; R.ready = false; R.fetch = false; R.moved = false; R.actT = 0.35 + 0.5 * M.rng();
  M.areaFault = -1;
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    p.plan = PLAN.NONE; p.pickup = false; p.release = false; p.jumpNow = false; p.planted = false;
    p.aiMode = 0; p.contactT = 0; p.engage = false; p.steps = 0; p.holdT = 0;
    if (p.hasBall) {
      if (i === M.fetcher && kind === RESTART.THROW_OFF) continue;
      if (i !== taker) dropBall(M, p);
      else if (p.arm !== ARM.CARRY) setArm(p, ARM.CARRY);
    } else if (p.arm === ARM.WINDUP || p.arm === ARM.CARRY || p.arm === ARM.DRIBBLE) setArm(p, ARM.FREE);
  }
  if (b.holder < 0) {
    b.state = BALL_STATE.DEAD;
    // The keeper's throw back to the centre after a goal stays on its way.
    if (!(kind === RESTART.THROW_OFF && b.kind === KIND.PASS && b.to === taker)) { b.kind = KIND.NONE; b.to = -1; }
  }
  resolveShot(M);
  if (kind !== RESTART.THROW_OFF) M.fetcher = -1;
  M.clockRunning = false;
  setPossession(M, team, opts.cause || null);
  if (M.phase !== PHASE.RESTART) setPhase(M, PHASE.RESTART); else M.phaseT = 0;
  if (opts.whistle !== false) emit(M, EVT.WHISTLE, { kind: 'stop' });
  emit(M, EVT.RESTART, { kind, team, x, z });
  if (kind === RESTART.THROW_IN) M.ext.throwIns++;
  else if (kind === RESTART.GOALKEEPER_THROW) M.ext.gkThrows++;
}

function resumePlay(M) {
  M.restart.active = false;
  M.clockRunning = true;
  setPhase(M, PHASE.PLAY);
}

function teamInOwnHalf(M, team) {
  const d = M.dir[team];
  for (let i = team * 7 + 1; i < team * 7 + 7; i++) {
    const p = M.players[i];
    if (p.onCourt && i !== M.restart.takerId && d * p.x > 0.6) return false;
  }
  return true;
}

/** True while an opponent of the thrower still stands well inside the 3 m circle of a throw. */
function circleBusy(M) {
  const R = M.restart;
  if (R.kind === RESTART.GOALKEEPER_THROW || R.kind === RESTART.SEVEN_METRE) return false;
  const lim = RULES.circle - 0.12;
  for (let i = (1 - R.team) * 7 + 1; i < (1 - R.team) * 7 + 7; i++) {
    const p = M.players[i];
    if (p.onCourt && hyp(p.x - R.x, p.z - R.z) < lim) return true;
  }
  return false;
}

function updateRestart(M, dt) {
  const R = M.restart;
  const b = M.ball;
  const taker = M.players[R.takerId];
  R.prepT += dt;
  if (!R.ready) {
    if (!taker.hasBall) {
      const incoming = (b.kind === KIND.TOSS || b.kind === KIND.PASS) && b.to === taker.id;
      if (M.fetcher >= 0 && R.prepT > (b.holder === M.fetcher ? 3.2 : 1.5)) {
        // The keeper did not bring the ball back in time: a ball comes from the side.
        const f = M.players[M.fetcher];
        if (f.hasBall && !incoming) dropBall(M, f);
        M.fetcher = -1;
      }
      if (incoming) {
        if (b.rest || b.rolling || b.eta < -0.35) { b.kind = KIND.NONE; b.to = -1; }
      } else if (M.fetcher >= 0) {
        // wait for the keeper
      } else if (b.holder < 0) {
        const near = hyp(b.x - taker.x, b.z - taker.z) < 3.5 && Math.abs(b.x) < 20.2 && Math.abs(b.z) < 10.3
          && (taker.isGK || !inGoalArea(clamp(b.x, -20, 20), b.z, b.x > 0 ? 1 : -1));
        R.fetch = near && R.prepT < 2.4 && b.y < 1.2;
        if (R.fetch) {
          // the taker picks the ball up
        } else if (R.prepT > 0.3 && (b.airT > 0.25 || b.rest || b.rolling)) {
          // The ball is thrown to the spot so that it arrives just after the taker.
          const dT = hyp(taker.x - R.x, taker.z - R.z);
          const dB = hyp(b.x - R.x, b.z - R.z);
          if (dT / (taker.top * 0.75) + 0.3 < dB / tossSpeed(dB) || dT < 0.6) { R.fetch = false; tossBall(M, taker, R.x, R.z); }
          else if (R.prepT > 5.6) { R.fetch = false; tossBall(M, taker); }
        }
      }
      if (R.prepT > 6.8) forceGive(M, taker);
    } else {
      if (R.kind === RESTART.GOALKEEPER_THROW && !R.moved) {
        // The throw is taken from where the keeper has the ball, a step inside the area.
        R.moved = true;
        const own = -M.dir[R.team];
        R.x = own * Math.min(COURT.halfLength - 1.6, own * taker.x);
        R.z = clamp(taker.z, -4, 4);
      }
      // (A thrower who is held up a step from the spot, by bodies in the way, throws from where he or she stands:
      // a throw is never kept waiting for that. Seen once in a thousand matches, and then for two minutes.)
      if (R.prepT > 4.5 && taker.y <= 0 && R.kind !== RESTART.GOALKEEPER_THROW) {
        const off = hyp(taker.x - R.x, taker.z - R.z);
        if (off >= 0.3 && off < 1.6 && !inGoalArea(taker.x, taker.z, taker.x > 0 ? 1 : -1)) { R.x = taker.x; R.z = taker.z; }
      }
      const atSpot = hyp(taker.x - R.x, taker.z - R.z) < 0.3 && hyp(taker.vx, taker.vz) < 0.6 && taker.y <= 0;
      let ok = R.prepT > 0.5;
      M.fetcher = -1;
      if (R.kind === RESTART.THROW_OFF) ok = R.prepT > 0.5 && (teamInOwnHalf(M, R.team) || R.prepT > 2.6);
      else if (R.kind === RESTART.SEVEN_METRE) ok = R.prepT > 2.0;
      // The opponents are 3 m away before the throw is given: the referee waits for them (not for ever).
      if (ok && R.prepT < RULES.circleWait && circleBusy(M)) ok = false;
      if (atSpot && ok) {
        R.ready = true;
        R.timeLeft = RULES.restartLimit;
        if (R.prepT > 2) R.actT = Math.min(R.actT, 0.22);
        M.clockRunning = true;
        if (R.kind === RESTART.THROW_OFF || R.kind === RESTART.SEVEN_METRE) emit(M, EVT.WHISTLE, { kind: 'start' });
      }
    }
  } else {
    R.timeLeft -= dt;
    if (!taker.hasBall) resumePlay(M);
  }
}

function celebrate(M, team) {
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    if (!p.onCourt || p.y > 0 || p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) continue;
    if (p.team === team) { if (!p.isGK) setStance(p, STANCE.CELEBRATE, RULES.goalPause); } else if (p.isGK) { setStance(p, STANCE.DEJECTED, 0.55); p.stanceLock = 0.55; } else if ((i % 3) === 0) setStance(p, STANCE.DEJECTED, RULES.goalPause);
  }
}

function scoreGoal(M, side) {
  const team = M.dir[0] === side ? 0 : 1;
  const sh = M.shot;
  const b = M.ball;
  M.score[team]++;
  M.stats.teams[team].goals++;
  let scorer = -1;
  if (sh.active && sh.team === team) scorer = sh.shooter;
  else if (b.lastTouch >= 0 && M.players[b.lastTouch].team === team) scorer = b.lastTouch;
  if (sh.active && sh.savedBy >= 0) M.stats.teams[M.players[sh.savedBy].team].saves--;
  if (sh.active && sh.byUser && sh.team === team) M.stats.user.goals++;
  if (sh.active && sh.fastBreak) M.ext.fastBreakGoals = (M.ext.fastBreakGoals || 0) + 1;
  resolveShot(M, 'goal');
  b.state = BALL_STATE.DEAD;
  b.kind = KIND.NONE;
  M.clockRunning = false;
  M.scoredBy = team;
  M.fetcher = (1 - team) * 7;
  emit(M, EVT.WHISTLE, { kind: 'goal' });
  emit(M, EVT.GOAL, { team, scorer, score: [M.score[0], M.score[1]], speedKmh: Math.round(M.lastShotSpeed * 3.6) });
  setPhase(M, PHASE.GOAL);
  celebrate(M, team);
  M.possession = -1;
}

function checkBallOut(M) {
  const b = M.ball;
  if (b.holder >= 0) return;
  const R = b.radius;
  const side = b.x > 0 ? 1 : -1;
  const lim = COURT.halfLength + R;
  // (A ball let go from a hand that was already beyond the outer goal line, by somebody shooting from the very
  // corner, never crosses that line: it is out as soon as it is free beside or above the goal and not coming
  // back. It used to lie behind the goal line for the rest of the attack, with nobody allowed to fetch it.)
  const beyond = side * b.x >= lim && side * b.px >= lim && side * b.vx >= 0 && (Math.abs(b.z) > GOAL.postZ + R || b.y > GOAL.barY + R)
    && b.kind !== KIND.TOSS;
  if (beyond || (side * b.x >= lim && side * b.px < lim)) {
    const t = beyond ? 1 : (lim - side * b.px) / (side * (b.x - b.px) || 1);
    const zc = b.pz + (b.z - b.pz) * t;
    const yc = b.py + (b.y - b.py) * t;
    if (!beyond && Math.abs(zc) < GOAL.postZ && yc < GOAL.barY) {
      if (!M.finalSignal) scoreGoal(M, side);
      return;
    }
    // Over the outer goal line.
    emit(M, EVT.OUT, { x: b.x, z: b.z, kind: 'end' });
    const defending = M.dir[0] === side ? 1 : 0;
    const last = b.lastTouch >= 0 ? M.players[b.lastTouch] : null;
    const sh = M.shot;
    if (last && last.team === defending && !last.isGK) {
      startRestart(M, RESTART.THROW_IN, 1 - defending, side * 19.6, Math.sign(b.z || 1) * 9.7, { cause: null });
    } else {
      startRestart(M, RESTART.GOALKEEPER_THROW, defending, 0, 0, { cause: M.possession === defending ? null : sh.active || b.cause === 'shot' ? null : 'out' });
    }
    return;
  }
  if (Math.abs(b.z) > COURT.halfWidth + R && Math.abs(b.pz) <= COURT.halfWidth + R) {
    emit(M, EVT.OUT, { x: b.x, z: b.z, kind: 'side' });
    const last = b.lastTouch >= 0 ? M.players[b.lastTouch] : null;
    const team = last ? 1 - last.team : 0;
    startRestart(M, RESTART.THROW_IN, team, clamp(b.x, -19.4, 19.4), Math.sign(b.z) * 9.7, { cause: M.possession === team ? null : 'out' });
  }
}

/** Whistles a violation by player p (steps, three seconds, goal area, passive play...). */
export function violation(M, kind, p) {
  const other = 1 - p.team;
  emit(M, EVT.VIOLATION, { kind, by: p.id, team: p.team });
  if (kind === 'goalArea' && (p.x > 0 ? 1 : -1) === M.dir[p.team]) {
    // An attacker in the area of the goal he or she attacks: the ball is the goalkeeper's.
    startRestart(M, RESTART.GOALKEEPER_THROW, other, 0, 0, { cause: kind });
    return;
  }
  // (A defender who plays the ball with a foot in the own area: free throw for the attack, on the 9 m line.)
  freeThrowSpot(M, other, p.x, p.z, _pt);
  startRestart(M, RESTART.FREE_THROW, other, _pt.x, _pt.z, { cause: kind });
}

function checkViolations(M, dt) {
  const b = M.ball;
  // The goal area. A court player who touches its floor with the ball in hand (landing in it before the ball
  // has left the hand, or carried in by the run), or who plays the ball while standing in it (areaFault, set
  // where it happens: motion.js land, handling.js checkCatches), gives the ball to the other side.
  if (M.areaFault >= 0) {
    const f = M.players[M.areaFault];
    M.areaFault = -1;
    violation(M, 'goalArea', f);
    return;
  }
  if (b.holder >= 0) {
    const h = M.players[b.holder];
    if (onAreaFloor(h)) { violation(M, 'goalArea', h); return; }
    if (h.steps > 3) { violation(M, 'steps', h); return; }
    if (h.arm !== ARM.DRIBBLE && h.holdT > RULES.holdLimit && h.arm !== ARM.THROW) { violation(M, 'threeSeconds', h); return; }
  }
  // Passive play.
  if (M.possession >= 0) {
    M.passiveT += dt;
    if (!M.passiveWarn && M.passiveT > RULES.passiveWarn) {
      M.passiveWarn = true;
      M.passesLeft = RULES.passivePasses;
      M.passiveT = 0;
      emit(M, EVT.PASSIVE_WARNING, { team: M.possession });
    } else if (M.passiveWarn && (M.passesLeft < 0 || M.passiveT > 9) && b.kind !== KIND.SHOT) {
      const holder = b.holder >= 0 ? M.players[b.holder] : b.lastTouch >= 0 ? M.players[b.lastTouch] : null;
      if (holder && holder.team === M.possession) violation(M, 'passive', holder);
    }
  }
}

function endHalf(M) {
  const b = M.ball;
  M.clockRunning = false;
  M.finalSignal = true;
  M.restart.active = false;
  emit(M, EVT.WHISTLE, { kind: 'end' });
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    p.plan = PLAN.NONE; p.pickup = false; p.release = false; p.jumpNow = false; p.engage = false; p.planted = false;
    if (p.hasBall) dropBall(M, p);
    else if (p.arm === ARM.WINDUP || p.arm === ARM.CARRY || p.arm === ARM.DRIBBLE) setArm(p, ARM.FREE);
  }
  if (b.holder < 0) { b.state = BALL_STATE.DEAD; b.kind = KIND.NONE; b.to = -1; }
  resolveShot(M);
  M.fetcher = -1;
  M.possession = -1;
  if (M.half === 1) {
    M.endsChanged = false; // the teams change ends during the pause (changeEnds)
    emit(M, EVT.HALF_TIME, { score: [M.score[0], M.score[1]] });
    setPhase(M, PHASE.HALF_TIME);
  } else {
    setPhase(M, PHASE.FULL_TIME);
    const w = M.score[0] === M.score[1] ? -1 : M.score[0] > M.score[1] ? 0 : 1;
    for (let i = 0; i < 14; i++) {
      const p = M.players[i];
      if (!p.onCourt || w < 0) continue;
      setStance(p, p.team === w ? STANCE.CELEBRATE : STANCE.DEJECTED, 0);
    }
    emit(M, EVT.FULL_TIME, { score: [M.score[0], M.score[1]], stats: JSON.parse(JSON.stringify(M.stats)) });
  }
}

function updateSuspensions(M, dt) {
  const list = M.suspensions;
  for (let i = list.length - 1; i >= 0; i--) {
    list[i].left -= dt;
    if (list[i].left <= 0) {
      const p = M.players[list[i].id];
      p.onCourt = true;
      list.splice(i, 1);
    }
  }
}

/** Sends a player off for two minutes of displayed time. */
export function suspend(M, p) {
  if (!p.onCourt || p.isGK) return;
  p.onCourt = false;
  p.engage = false;
  setStance(p, STANCE.FREE);
  setArm(p, ARM.FREE);
  M.suspensions.push({ id: p.id, left: (RULES.suspension * M.halfSeconds) / 1800 });
  M.ext.suspensions++;
}

/** One tick of refereeing, after the players and the ball have moved. */
export function updateRules(M, dt) {
  M.phaseT += dt;
  switch (M.phase) {
    case PHASE.INTRO:
      if (M.phaseT >= 1.8) startRestart(M, RESTART.THROW_OFF, 0, 0, 0, { whistle: false });
      break;
    case PHASE.PLAY: {
      const sh = M.shot;
      if (sh.active) { sh.t += dt; if (sh.t > 2.5) resolveShot(M); }
      checkBallOut(M);
      if (M.phase === PHASE.PLAY) checkViolations(M, dt);
      break;
    }
    case PHASE.RESTART:
      updateRestart(M, dt);
      break;
    case PHASE.GOAL:
      if (M.phaseT >= RULES.goalPause) {
        for (let i = 0; i < 14; i++) {
          const p = M.players[i];
          if (p.stance === STANCE.CELEBRATE || p.stance === STANCE.DEJECTED) setStance(p, STANCE.FREE);
        }
        startRestart(M, RESTART.THROW_OFF, 1 - M.scoredBy, 0, 0, { whistle: false });
      }
      break;
    case PHASE.HALF_TIME:
      if (!M.endsChanged && M.phaseT >= RULES.halfCut) changeEnds(M);
      if (M.phaseT >= RULES.halfPause) {
        M.half = 2;
        M.clockReal = 0;
        M.finalSignal = false;
        M.passiveWarn = false; M.passesLeft = null; M.passiveT = 0;
        startRestart(M, RESTART.THROW_OFF, 1, 0, 0, { whistle: false });
      }
      break;
    default:
  }
  if (M.clockRunning) {
    M.clockReal += dt;
    updateSuspensions(M, dt);
    if (M.clockReal >= M.halfSeconds) { M.clockReal = M.halfSeconds; endHalf(M); }
  }
}
