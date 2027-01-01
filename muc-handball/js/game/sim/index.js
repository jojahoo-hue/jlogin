// Deterministic handball simulation. Pure logic: no DOM, no three.js, no clock, no Math.random.
//
//   const match = createMatch({ mode: 'match', seed: 3, category: 'F', difficulty: 'easy' });
//   match.step(input);            // one tick of DT seconds
//   const snap = match.snapshot();
//   for (const e of match.drainEvents()) ...

import { ARM, STANCE, BALL_STATE, PHASE, RESTART, COURT, goalDistance, pointAtGoalDistance } from './contracts.js';
import { DT as STEP, KIND, PLAN, createState, setStance, clamp, hyp } from './state.js';
import { resetSteer, moveTo, facePoint, movePlayer, constrain, separate, advanceSteps } from './motion.js';
import { updateAction, updateHeldBall, orderPass, orderShot, setShotAim } from './actions.js';
import { stepBall } from './ballphys.js';
import { updateRules, kickoffSpot, placeKickoff } from './rules.js';
import { updateContacts } from './fouls.js';
import { holdReachSide } from './body.js';
import { receive, chase, raiseCatch, assignChasers, bestPass } from './team.js';
import { carrier, offBall, updateBreak, chooseAim } from './attack.js';
import { defend, updateDefenceBrain } from './defence.js';
import { keeper } from './keeper.js';
import { readInput, updateControl, userControl, userSnap } from './user.js';
import { setupPenalties, stepPenalties } from './penalties.js';

export const DT = STEP;

const _pt = { x: 0, z: 0 };
function placeIntro(M) {
  placeKickoff(M, 0);
  for (let i = 0; i < 14; i++) M.players[i].gaitPhase = (i * 0.37) % 1;
}

function takerControl(M, p, dt) {
  const R = M.restart;
  const b = M.ball;
  const side = M.dir[p.team];
  if (!p.hasBall) {
    if ((b.kind === KIND.TOSS || b.kind === KIND.PASS) && b.to === p.id) receive(M, p);
    else if (R.fetch) chase(M, p);
    else { const d = moveTo(p, R.x, R.z, p.top, 0.15); if (d < 4) facePoint(p, b.x, b.z); }
    return;
  }
  const dSpot = moveTo(p, R.x, R.z, p.top * 0.8, 0.1);
  if (p.plan === PLAN.NONE && dSpot < 1.2) facePoint(p, R.kind === RESTART.THROW_OFF ? p.x - side : side * 20, R.kind === RESTART.THROW_OFF ? p.z + 0.01 : 0);
  if (!R.ready) return;
  p.tvx = 0; p.tvz = 0;
  if (p.plan === PLAN.SHOT) {
    facePoint(p, p.tgtX, p.tgtZ);
    if (p.arm === ARM.WINDUP && p.armT > 0.35) p.release = true;
    return;
  }
  if (p.plan !== PLAN.NONE || p.arm === ARM.THROW) return;
  R.actT -= dt;
  if (R.actT > 0 && R.timeLeft > 0.3) return;
  if (R.kind === RESTART.SEVEN_METRE) {
    if (orderShot(M, p, false)) chooseAim(M, p);
    return;
  }
  let t = bestPass(M, p, R.timeLeft < 2.1 ? -0.3 : 0.4, R.kind === RESTART.GOALKEEPER_THROW);
  if (t < 0 && R.timeLeft < 1.6) t = bestPass(M, p, -9, false);
  if (t < 0 && R.timeLeft <= 0) {
    for (let i = p.team * 7 + 1; i < p.team * 7 + 7; i++) if (i !== p.id && M.players[i].onCourt) { t = i; break; }
  }
  if (t >= 0) orderPass(M, p, t); else R.actT = 0.2;
}

/** After a goal the keeper takes the ball out of the net and throws it back to the centre. */
function fetchControl(M, p) {
  const b = M.ball;
  const own = -M.dir[p.team];
  const takerId = M.phase === PHASE.RESTART ? M.restart.takerId : p.team * 7 + 3;
  if (p.stanceLock > 0) return;
  if (p.stance !== STANCE.FREE) setStance(p, STANCE.FREE);
  if (p.hasBall) {
    if (p.plan !== PLAN.NONE || p.arm === ARM.THROW) return;
    moveTo(p, own * (COURT.halfLength - 1.5), clamp(p.z, -1.1, 1.1), 3.6, 0.2);
    facePoint(p, 0, 0);
    const t = M.players[takerId];
    if (own * p.x < COURT.halfLength - 0.45 && p.armT > 0.15 && t.onCourt && !t.isGK && hyp(t.x, t.z) < 9) orderPass(M, p, takerId);
    return;
  }
  if (b.kind === KIND.PASS || own * b.x < 12) { M.fetcher = -1; return; }
  // Step into the goal mouth and pick the ball out of the net.
  const gx = own * clamp(own * b.x, 18, 20.5);
  const gz = clamp(b.z, -1.15, 1.15);
  moveTo(p, gx, gz, 4.2, 0.15);
  const d0 = hyp(b.x - p.x, b.z - p.z);
  if (d0 < 3) facePoint(p, b.x, b.z);
  if (d0 < 1.1 + 0.1 * hyp(p.vx, p.vz) && b.y < 1.6) raiseCatch(M, p);
}

function restartOthers(M, p, dt) {
  const R = M.restart;
  if (R.kind === RESTART.THROW_OFF) {
    if (p.team === R.team) {
      kickoffSpot(M, p, _pt);
      const d = moveTo(p, _pt.x, _pt.z, p.top * 0.85, 0.2);
      if (d < 1.5) facePoint(p, 0, 0);
    } else defend(M, p, dt);
    return;
  }
  if (p.team === R.team) {
    offBall(M, p, dt);
    // A throw far from the attack: the backs come and offer a short pass.
    const side0 = M.dir[R.team];
    const off = p.role === 'LB' ? -1 : p.role === 'RB' ? 1 : p.role === 'CB' ? 0 : 9;
    if (off !== 9 && COURT.halfLength - side0 * R.x > 15.5 && R.kind !== RESTART.SEVEN_METRE) {
      moveTo(p, R.x + side0 * (R.kind === RESTART.GOALKEEPER_THROW ? 8 : 6), clamp(R.z * 0.5 + off * 5 * side0, -9, 9), p.top * 0.8, 0.3);
      facePoint(p, R.x, R.z);
    }
  } else defend(M, p, dt);
  if (R.kind === RESTART.SEVEN_METRE || (R.kind === RESTART.FREE_THROW && p.team === R.team)) {
    // Everybody behind the free-throw line of the goal the throw is aimed at.
    const side = M.dir[R.team];
    const tx = p.x + p.tvx * 0.4;
    const tz = p.z + p.tvz * 0.4;
    const lim = COURT.freeThrowRadius + (R.kind === RESTART.SEVEN_METRE ? 0.6 : 0.25);
    if (goalDistance(tx, tz, side) < lim && goalDistance(R.x, R.z, side) < 11) {
      pointAtGoalDistance(p.x, p.z, side, lim + 0.2, _pt);
      // A wing in the corner would be pushed out over the side line: he or she slides along the line
      // towards the middle instead and stays on the court.
      const maxZ = COURT.halfWidth - 0.5;
      if (Math.abs(_pt.z) > maxZ) {
        const dz = maxZ - COURT.goalHalfWidth;
        _pt.z = Math.sign(_pt.z) * maxZ;
        _pt.x = side * (COURT.halfLength - Math.sqrt(Math.max(0, (lim + 0.2) * (lim + 0.2) - dz * dz)));
      }
      if (R.kind === RESTART.SEVEN_METRE && Math.abs(_pt.z) < 2.2) _pt.z = (p.z >= 0 ? 1 : -1) * 2.2 + _pt.z * 0.2;
      moveTo(p, _pt.x, _pt.z, p.top * 0.7, 0.15);
      facePoint(p, R.x, R.z);
    }
  }
  if (p.team === R.team && !R.ready) {
    // The spot of the throw is the thrower's. A team-mate who stands on it, or whose way goes over it, steps
    // aside: two players of the same team pushing at each other on the spot could hold the throw up for ever.
    const dx = p.x - R.x;
    const dz = p.z - R.z;
    const d = hyp(dx, dz);
    if (d < 1.4) {
      const t = M.players[R.takerId];
      // away from the spot, and not into the thrower who is coming to it
      let ax = d > 0.05 ? dx / d : -M.dir[p.team];
      let az = d > 0.05 ? dz / d : 0;
      const tx = t.x - R.x;
      const tz = t.z - R.z;
      const tl = hyp(tx, tz);
      if (tl > 0.3 && (ax * tx + az * tz) / tl > 0.3) {
        const s = ax * tz - az * tx > 0 ? 1 : -1; // turn away from the side the thrower comes from
        const rx = az * s;
        const rz = -ax * s;
        ax = rx; az = rz;
      }
      moveTo(p, R.x + ax * 1.8, R.z + az * 1.8, p.top * 0.6, 0.1);
    }
  }
}

function pauseControl(M, p, dt) {
  // Goal celebration, half-time: walk back towards the throw-off positions.
  if (M.phase === PHASE.FULL_TIME) return;
  if (M.phase === PHASE.HALF_TIME && !M.endsChanged) return; // the whistle has gone: everybody stops (no steering)
  const throwing = M.phase === PHASE.GOAL ? 1 - M.scoredBy : M.phase === PHASE.HALF_TIME ? 1 : 0;
  if (p.team === throwing || p.isGK || M.phase === PHASE.INTRO) {
    kickoffSpot(M, p, _pt);
    moveTo(p, _pt.x, _pt.z, p.stance === STANCE.CELEBRATE ? 3.4 : p.team === throwing && !p.isGK ? p.top * 0.8 : 4.2, 0.3);
  } else {
    const B = M.brains[p.team];
    B.focusDist = 30;
    defend(M, p, dt);
    p.speedCap = p.stance === STANCE.CELEBRATE ? 3.4 : 2.8;
  }
}

function aiControl(M, p, dt) {
  const b = M.ball;
  if (M.phase === PHASE.PLAY) {
    if (p.isGK) { keeper(M, p, dt); return; }
    let defending = false;
    if (p.hasBall) {
      carrier(M, p, dt);
      if (p.holdT > 2.3 && p.plan === PLAN.NONE && p.arm !== ARM.DRIBBLE) {
        const t = bestPass(M, p, -9, false);
        if (t >= 0) orderPass(M, p, t);
        else if (orderShot(M, p, false)) { setShotAim(M, p, 0, 0); p.release = true; }
      }
    } else if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS && b.to === p.id) receive(M, p);
    else if (M.brains[p.team].chaser === p.id) chase(M, p);
    else if (M.possession === p.team) offBall(M, p, dt);
    else { defend(M, p, dt); defending = true; }
    if (!defending) {
      p.engage = false;
      if (p.stance === STANCE.DEFEND && p.stanceLock <= 0 && p.y <= 0) { setStance(p, STANCE.FREE); p.stanceLock = 0.4; }
    }
    return;
  }
  if (p.id === M.fetcher && (M.phase === PHASE.RESTART || M.phase === PHASE.GOAL) && p.stance !== STANCE.DIVE && p.stance !== STANCE.DOWN) { fetchControl(M, p); return; }
  if (M.phase === PHASE.RESTART) {
    if (p.id === M.restart.takerId) { if (p.stance !== STANCE.FREE && p.y <= 0) setStance(p, STANCE.FREE); takerControl(M, p, dt); } else if (p.isGK) keeper(M, p, dt);
    else restartOthers(M, p, dt);
    return;
  }
  if (p.isGK && (p.stance === STANCE.DIVE || p.stance === STANCE.DOWN)) { keeper(M, p, dt); return; }
  if (b.kind === KIND.PASS && b.to === p.id && b.holder < 0) { receive(M, p); return; }
  if ((p.stance === STANCE.DEFEND || p.stance === STANCE.GK_READY) && M.phase !== PHASE.INTRO && p.stanceLock <= 0) setStance(p, STANCE.FREE);
  pauseControl(M, p, dt);
}

function think(M, dt) {
  updateBreak(M, 0, dt);
  updateBreak(M, 1, dt);
  updateDefenceBrain(M, 0, dt);
  updateDefenceBrain(M, 1, dt);
  if (M.tick % 6 === 0) assignChasers(M);
  if (M.possession >= 0 && M.phase === PHASE.PLAY) M.brains[M.possession].possT += dt;
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    resetSteer(p);
    if (!p.onCourt) {
      // Suspended: walk to the bench side.
      moveTo(p, -M.dir[p.team] * 5 - (i % 7) * 0.2, -10.7, 3, 0.3);
      continue;
    }
    if ((p.stance === STANCE.CELEBRATE || p.stance === STANCE.DEJECTED) && p.stanceDur > 0 && p.stanceT >= p.stanceDur) setStance(p, STANCE.FREE);
    if (p.controlled && M.userTeam === p.team && userControl(M, p, dt)) continue;
    aiControl(M, p, dt);
  }
}

function stepMatch(M, input) {
  const dt = STEP;
  readInput(M, input);
  if (M.mode === 'penalties') stepPenalties(M, dt);
  else {
    updateControl(M, dt);
    think(M, dt);
  }
  const ps = M.players;
  for (let i = 0; i < 14; i++) updateAction(M, ps[i], dt);
  for (let i = 0; i < 14; i++) { const p = ps[i]; p.px = p.x; p.pz = p.z; movePlayer(M, p, dt); }
  separate(M);
  for (let i = 0; i < 14; i++) {
    const p = ps[i];
    constrain(M, p);
    // What the body did in this tick, whoever moved it (its own legs, another body, a line it may not cross):
    // the velocity the snapshot reports is this one, so that nobody is ever seen to move without stepping.
    p.bvx = (p.x - p.px) / dt;
    p.bvz = (p.z - p.pz) / dt;
    advanceSteps(M, p, dt);
    if (p.arm === ARM.REACH) holdReachSide(p);
  }
  if (M.ball.holder >= 0) updateHeldBall(M, dt); else stepBall(M, dt);
  if (M.mode === 'match') {
    updateContacts(M, dt);
    updateRules(M, dt);
  }
  // (a reach that started in this tick notes its side with the body as the snapshot will show it)
  for (let i = 0; i < 14; i++) if (ps[i].arm === ARM.REACH) holdReachSide(ps[i]);
  M.tick++;
  M.time = M.tick * dt;
}

function snapPlayer(p) {
  return {
    id: p.id, team: p.team, role: p.role, number: p.number, height: p.height, hand: p.hand,
    x: p.x, y: p.y, z: p.z, vx: p.bvx, vy: p.vy, vz: p.bvz, facing: p.facing,
    stance: p.stance, stanceT: p.stanceT, stanceDur: p.stanceDur,
    arm: p.arm, armT: p.armT, armDur: p.armDur, throwKind: p.throwKind,
    aimX: p.aimX, aimY: p.aimY, aimZ: p.aimZ,
    dribblePhase: p.dribblePhase, gaitPhase: p.gaitPhase,
    hasBall: p.hasBall, controlled: p.controlled, onCourt: p.onCourt,
  };
}

function makeSnapshot(M) {
  const b = M.ball;
  const R = M.restart;
  const k = 1800 / M.halfSeconds;
  const pen = M.pen;
  return {
    tick: M.tick,
    time: M.time,
    match: {
      mode: M.mode,
      phase: M.phase,
      restart: M.phase === PHASE.RESTART ? { kind: R.kind, team: R.team, x: R.x, z: R.z, takerId: R.takerId, timeLeft: Math.max(0, R.timeLeft) } : null,
      half: M.half,
      clock: clamp(M.clockReal * k, 0, 1800),
      clockRunning: M.clockRunning,
      realTimeLeft: Math.max(0, M.halfSeconds - M.clockReal),
      score: [M.score[0], M.score[1]],
      dir: [M.dir[0], M.dir[1]],
      possession: M.possession,
      passiveWarning: M.passiveWarn,
      passesLeft: M.passesLeft === null ? null : Math.max(0, M.passesLeft),
      suspensions: M.suspensions.map((s) => ({ id: s.id, left: Math.max(0, s.left * k) })),
      teams: [{ name: M.teams[0].name, short: M.teams[0].short }, { name: M.teams[1].name, short: M.teams[1].short }],
      userTeam: M.userTeam,
      penalties: pen ? { round: pen.round, shooterTeam: pen.shooterTeam, results: [pen.results[0].slice(), pen.results[1].slice()], userRole: pen.userRole } : null,
    },
    ball: {
      x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, wx: b.wx, wy: b.wy, wz: b.wz,
      state: b.state, holder: b.holder, lastTouch: b.lastTouch, radius: b.radius,
    },
    players: M.players.map(snapPlayer),
    user: userSnap(M),
    stats: {
      teams: [{ ...M.stats.teams[0] }, { ...M.stats.teams[1] }],
      user: { ...M.stats.user },
    },
  };
}

/**
 * Creates a match.
 * @param {object} [options]
 * @param {'match'|'penalties'} [options.mode]
 * @param {number} [options.seed] same seed + same inputs = same match
 * @param {'F'|'M'} [options.category]
 * @param {'easy'|'normal'|'hard'} [options.difficulty]
 * @param {number} [options.halfSeconds] real seconds of play per half (default 120)
 * @param {number} [options.userTeam] 0 (default) or -1 for a match between two AI teams
 * @param {{name: string, short: string}[]} [options.teams]
 * @param {number} [options.penaltyRounds]
 * @returns {{step: function(object=): void, snapshot: function(): object, drainEvents: function(): object[],
 *            tick: number, time: number, roster: object[]}}
 */
export function createMatch(options = {}) {
  const M = createState(options);
  if (M.mode === 'penalties') setupPenalties(M); else placeIntro(M);
  return {
    /** Advances the simulation by exactly one tick of DT seconds. */
    step(input) { stepMatch(M, input); },
    /** Fresh plain-object snapshot (deep copy, safe to keep). */
    snapshot() { return makeSnapshot(M); },
    /** Events emitted since the previous call. */
    drainEvents() { const e = M.events; M.events = []; return e; },
    get tick() { return M.tick; },
    get time() { return M.time; },
    roster: M.roster,
    /** Internal state, for the tests and the 2D viewer only. */
    debug: M,
  };
}
