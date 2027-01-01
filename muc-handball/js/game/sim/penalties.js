// 7 m shoot-out: each round team 0 throws at the goal x = +20 against the keeper of team 1, then
// team 1 throws against the keeper of team 0. With a human on team 0 the user is the shooter of
// the first throw and the goalkeeper of the second one. Five rounds, then sudden death.

import { ARM, STANCE, BALL_STATE, PHASE, RESTART, EVT, COURT } from './contracts.js';
import { KIND, PLAN, GOAL, emit, setArm, setStance, clamp, hyp } from './state.js';
import { resetSteer, moveTo, facePoint } from './motion.js';
import { orderShot } from './actions.js';
import { tossBall, forceGive, dropBall } from './handling.js';
import { receive } from './team.js';
import { chooseAim } from './attack.js';
import { keeper, commitSave } from './keeper.js';
import { predictAtX } from './ballphys.js';
import { userAim } from './user.js';

const ST = { INTRO: 0, SETUP: 1, READY: 2, FLIGHT: 3, RESULT: 4, DONE: 5 };
const SPOT_X = COURT.halfLength - COURT.sevenMetre - 0.15;
const ORDER = [3, 2, 4, 6, 1, 5]; // CB, LB, RB, PV, LW, RW
const LIMIT = 3; // seconds to throw after the whistle
// A user in goal who presses B after the whistle but before the shooter moves has chosen a side early: the
// choice is kept this long (s) and becomes a dive when the ball leaves the hand. The shooters start their
// wind-up 0.5 to 1.3 s after the whistle, so a press at the whistle is still good; an older one is forgotten.
const KEEPER_GRACE = 1.5;
const _pr = { t: 0, y: 0, z: 0 };

/** Prepares the state of a shoot-out (called once by createMatch). */
export function setupPenalties(M) {
  M.pen = {
    round: 1, shooterTeam: 0, results: [[], []], userRole: M.userTeam === 0 ? 'shooter' : M.userTeam === 1 ? 'keeper' : 'none',
    state: ST.INTRO, t: 0, shooter: 3, keeper: 7, rounds: M.penaltyRounds, actT: 0, tossT: 0, scored: false, count: [0, 0],
    pending: false, pendT: 0, saveY: 1, saveZ: 0,
  };
  // Everybody waits near the centre line, the two keepers by the goal.
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    waitSpot(M, p, p);
    p.facing = 0;
    p.gaitPhase = (i * 0.37) % 1;
  }
  const b = M.ball;
  b.x = SPOT_X + 1.5; b.y = b.radius; b.z = -3.5; b.rest = true; b.state = BALL_STATE.DEAD;
  M.phase = PHASE.INTRO;
  beginThrow(M);
  M.pen.state = ST.INTRO;
}

function waitSpot(M, p, out) {
  if (p.isGK) { out.x = COURT.halfLength - 2.2; out.z = p.team === 0 ? -5.2 : 5.2; return out; }
  const k = (p.id % 7) - 1; // 0..5
  out.x = 4.2 + (k % 2) * 0.9;
  out.z = (p.team === 0 ? -1 : 1) * (1.2 + k * 1.05);
  return out;
}

function beginThrow(M) {
  const pen = M.pen;
  const T = pen.shooterTeam;
  // The throwing team attacks the goal at x = +20; the other keeper defends it.
  M.dir[T] = 1;
  M.dir[1 - T] = -1;
  pen.shooter = T * 7 + ORDER[pen.count[T] % ORDER.length];
  pen.keeper = (1 - T) * 7;
  pen.state = ST.SETUP;
  pen.t = 0;
  pen.tossT = 0;
  pen.scored = false;
  pen.pending = false;
  pen.actT = 0.5 + 0.8 * M.rng();
  pen.userRole = M.userTeam < 0 ? 'none' : T === M.userTeam ? 'shooter' : 'keeper';
  const R = M.restart;
  R.active = true; R.kind = RESTART.SEVEN_METRE; R.team = T; R.x = SPOT_X; R.z = 0; R.takerId = pen.shooter;
  R.timeLeft = LIMIT; R.ready = false; R.prepT = 0;
  M.possession = T;
  M.shot.active = false;
  const u = M.user;
  const want = M.userTeam < 0 ? -1 : pen.userRole === 'shooter' ? pen.shooter : M.userTeam * 7;
  if (u.id !== want) {
    if (u.id >= 0) M.players[u.id].controlled = false;
    u.id = want;
    if (want >= 0) M.players[want].controlled = true;
    emit(M, EVT.CONTROL, { id: want });
  }
  u.context = M.userTeam < 0 ? 'none' : pen.userRole;
  u.charging = false; u.charge = 0; u.holdLeft = null; u.aimOn = false;
  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    p.plan = PLAN.NONE; p.release = false; p.planted = false; p.gkState = 0; p.gkShotId = -1;
    if (p.hasBall && i !== pen.shooter) dropBall(M, p);
    if ((p.stance === STANCE.CELEBRATE || p.stance === STANCE.DEJECTED) && p.y <= 0) setStance(p, STANCE.FREE);
  }
  if (M.phase !== PHASE.RESTART) { M.phase = PHASE.RESTART; M.phaseT = 0; emit(M, EVT.PHASE, { phase: PHASE.RESTART }); }
  emit(M, EVT.RESTART, { kind: RESTART.SEVEN_METRE, team: T, x: SPOT_X, z: 0 });
}

function setPhase(M, phase) {
  if (M.phase === phase) return;
  M.phase = phase;
  M.phaseT = 0;
  emit(M, EVT.PHASE, { phase });
}

function finishThrow(M, scored) {
  const pen = M.pen;
  const T = pen.shooterTeam;
  pen.scored = scored;
  pen.results[T].push(scored);
  pen.count[T]++;
  pen.state = ST.RESULT;
  pen.t = 0;
  const b = M.ball;
  const shooter = M.players[pen.shooter];
  const gk = M.players[pen.keeper];
  if (scored) {
    M.score[T]++;
    M.stats.teams[T].goals++;
    if (shooter.controlled && M.shot.byUser && M.shot.shooter === shooter.id) M.stats.user.goals++;
    emit(M, EVT.WHISTLE, { kind: 'goal' });
    emit(M, EVT.GOAL, { team: T, scorer: pen.shooter, score: [M.score[0], M.score[1]], speedKmh: Math.round(M.lastShotSpeed * 3.6) });
    setPhase(M, PHASE.GOAL);
    M.scoredBy = T;
  }
  emit(M, EVT.PENALTY_RESULT, { team: T, scored, round: pen.round });
  if (b.holder < 0) { b.state = BALL_STATE.DEAD; b.kind = KIND.NONE; b.to = -1; }
  M.shot.active = false;
  M.user.charging = false; M.user.charge = 0; M.user.holdLeft = null; M.user.aimOn = false;
  if (shooter.y <= 0) setStance(shooter, scored ? STANCE.CELEBRATE : STANCE.DEJECTED, 1.5);
  if (gk.y <= 0 && gk.stance !== STANCE.DIVE && gk.stance !== STANCE.DOWN && !gk.hasBall) setStance(gk, scored ? STANCE.DEJECTED : STANCE.CELEBRATE, 1.5);
}

/** True when the shoot-out is decided after the throw that was just recorded. */
function decided(M) {
  const pen = M.pen;
  const a = M.score[0];
  const c = M.score[1];
  const n0 = pen.count[0];
  const n1 = pen.count[1];
  const N = pen.rounds;
  if (n0 <= N && n1 <= N && !(n0 === N && n1 === N)) {
    // Regular series: over as soon as one team cannot be caught any more.
    return a > c + (N - n1) || c > a + (N - n0);
  }
  return n0 === n1 && a !== c;
}

function nextThrow(M) {
  const pen = M.pen;
  if (decided(M)) {
    pen.state = ST.DONE;
    M.restart.active = false;
    setPhase(M, PHASE.FULL_TIME);
    const w = M.score[0] > M.score[1] ? 0 : 1;
    for (let i = 0; i < 14; i++) {
      const p = M.players[i];
      if (p.hasBall) dropBall(M, p);
      if (p.y <= 0 && p.stance !== STANCE.DIVE && p.stance !== STANCE.DOWN) setStance(p, p.team === w ? STANCE.CELEBRATE : STANCE.DEJECTED, 0);
    }
    if (M.ball.holder < 0) M.ball.state = BALL_STATE.DEAD;
    M.user.context = 'none';
    emit(M, EVT.WHISTLE, { kind: 'end' });
    emit(M, EVT.FULL_TIME, { score: [M.score[0], M.score[1]], stats: JSON.parse(JSON.stringify(M.stats)) });
    return;
  }
  if (pen.shooterTeam === 0) pen.shooterTeam = 1; else { pen.shooterTeam = 0; pen.round++; }
  beginThrow(M);
}

/**
 * Where the camera of this mode stands (game/camera.js, penalty): behind the 7 m line, PENALTY_VIEW.x from the
 * centre line, PENALTY_VIEW.z to the side of the team that is NOT throwing (z > 0 while team 0 throws), looking
 * at the goal. The simulation keeps out of its foreground whoever has nothing to do there: see bystander().
 */
export const PENALTY_VIEW = Object.freeze({ x: 6.2, z: 2.9 });
const WALK_LANE = 5.0; // m from the long axis: the lane the throwers walk back along, outside the picture
const STAY = 0.6; // s a thrower stays on the 7 m line after the throw (joy or disappointment are seen from there)
// m/s, the jog off the line: the thrower is out of the picture before the next throw is prepared (2 s after the
// result), when the camera changes to the other side, which is the side he or she is leaving by.
const LEAVE_SPEED = 4.4;

function bystander(M, p) {
  const pen = M.pen;
  waitSpot(M, p, _spot);
  if (!p.isGK && p.x > PENALTY_VIEW.x + 0.6) {
    // Coming back from the 7 m line. Not straight at the waiting place: that way leads under the lens, and a
    // thrower who celebrates filled the bottom of the picture. He or she stays on the line for a moment, then
    // steps out of the picture sideways, towards the side his or her own team waits on (the camera stands on
    // the other one), and walks back along that side.
    const zs = p.team === 0 ? -1 : 1;
    if (p.id === pen.shooter && pen.state === ST.RESULT && pen.t < STAY) { facePoint(p, COURT.halfLength, 0); return; }
    if (zs * p.z < WALK_LANE - 0.7) moveTo(p, p.x, zs * WALK_LANE, LEAVE_SPEED, 0.1);
    else moveTo(p, PENALTY_VIEW.x, zs * WALK_LANE, 3.2, 0.1);
    if (pen.state < ST.RESULT && (p.stance === STANCE.GK_READY || p.stance === STANCE.DEFEND) && p.stanceLock <= 0) setStance(p, STANCE.FREE);
    return;
  }
  const d = moveTo(p, _spot.x, _spot.z, 3.2, 0.25);
  if (d < 1) facePoint(p, COURT.halfLength, 0);
  if (pen.state < ST.RESULT && (p.stance === STANCE.GK_READY || p.stance === STANCE.DEFEND) && p.stanceLock <= 0) setStance(p, STANCE.FREE);
}
const _spot = { x: 0, z: 0 };

const TELL = { easy: 0.66, normal: 0.52, hard: 0.38 };

function shooterControl(M, p, dt) {
  const pen = M.pen;
  const b = M.ball;
  const u = M.user;
  const R = M.restart;
  if (pen.state === ST.SETUP) {
    if (p.stance !== STANCE.FREE && p.y <= 0) setStance(p, STANCE.FREE);
    if (!p.hasBall && b.kind === KIND.TOSS && b.to === p.id) { receive(M, p); return; }
    const d = moveTo(p, SPOT_X, 0, 3.6, 0.08);
    facePoint(p, COURT.halfLength, 0);
    if (!p.hasBall && d < 0.3 && b.holder < 0) {
      pen.tossT += dt;
      if (b.kind !== KIND.TOSS && pen.tossT > 0.15) tossBall(M, p);
      if (pen.tossT > 2.6) forceGive(M, p);
    }
    return;
  }
  if (pen.state !== ST.READY || !p.hasBall) {
    // After the throw: watch the ball.
    if (p.y <= 0) { p.tvx = 0; p.tvz = 0; }
    return;
  }
  p.planted = true;
  const user = p.controlled && M.userTeam === p.team;
  if (user) {
    u.holdLeft = Math.max(0, R.timeLeft);
    if (p.plan !== PLAN.SHOT) {
      userAim(M, p);
      facePoint(p, p.tgtX, p.tgtZ);
      if ((u.b || R.timeLeft <= 0.25) && orderShot(M, p, false)) p.userAct = u.b; // a throw that goes by itself is not the user's
    } else {
      if (!p.release) userAim(M, p);
      if (u.b) p.userAct = true;
      facePoint(p, p.tgtX, p.tgtZ);
      u.charging = p.arm !== ARM.THROW;
      u.charge = clamp(p.chargeT / 0.9, 0, 1);
      if ((!u.b || R.timeLeft <= 0) && p.arm !== ARM.THROW) p.release = true;
    }
    return;
  }
  if (p.plan === PLAN.SHOT) {
    facePoint(p, p.tgtX, p.tgtZ);
    // Against a user in goal the wind-up is a tell: the body and the arm point at the chosen
    // corner for a readable moment, shorter on the harder levels.
    const keeper = M.players[pen.keeper];
    const tell = keeper.controlled ? TELL[M.difficulty] : 0.34;
    if (p.arm === ARM.WINDUP && p.armT > tell) p.release = true;
    return;
  }
  facePoint(p, COURT.halfLength, 0);
  pen.actT -= dt;
  if (pen.actT <= 0 || R.timeLeft < 0.8) { if (orderShot(M, p, false)) chooseAim(M, p); }
}

function userKeeper(M, p, dt) {
  const u = M.user;
  const b = M.ball;
  const pen = M.pen;
  const shooter = M.players[pen.shooter];
  if (p.stance === STANCE.DOWN) {
    if (p.stanceT >= p.stanceDur && pen.state !== ST.FLIGHT) { setStance(p, STANCE.GK_READY); p.gkState = 0; }
    return;
  }
  if (p.stance === STANCE.DIVE) {
    if (p.y <= 0 && p.vy <= 0 && p.stanceT >= p.stanceDur) {
      setStance(p, STANCE.DOWN, 0.9);
      if (p.arm === ARM.REACH) setArm(p, ARM.FREE);
    }
    return;
  }
  facePoint(p, shooter.x, shooter.z);
  if (p.gkState === 2) {
    p.gkT += dt;
    if (p.gkT > 0.8) p.gkState = 0;
    return;
  }
  if (p.stance !== STANCE.GK_READY && p.stanceLock <= 0 && p.y <= 0) { setStance(p, STANCE.GK_READY); p.stanceLock = 0.5; }
  const lineX = COURT.halfLength - 1.0;
  p.tvx = clamp((lineX - p.x) * 5, -3, 3);
  const wantZ = clamp(p.z + u.moveZ * 0.8, -1.25, 1.25);
  p.tvz = clamp((wantZ - p.z) * 6, -3.4, 3.4);
  if (pen.state === ST.SETUP) { pen.pending = false; return; }
  const planeX = p.x - 0.22;
  const flying = b.state === BALL_STATE.FLIGHT && b.kind === KIND.SHOT && b.vx > 1;
  if (u.pressB) {
    // B: commit a save towards the aim (explicit aim, or the stick).
    pen.saveZ = u.aimH !== null ? u.aimH * 1.5 : p.z + u.moveZ * 1.35;
    pen.saveY = 1.02 + (u.aimV !== null ? u.aimV : -u.moveX) * 0.8;
    // A side chosen before the ball is thrown (while the shooter winds up, or a moment earlier) is kept in
    // the legs: the keeper leaps as the ball leaves the hand. A dive launched at once would be over before
    // the ball arrives, and the keeper would watch it go in from the floor.
    if (!flying && shooter.hasBall) { pen.pending = true; pen.pendT = 0; return; }
    pen.pending = false;
  } else {
    if (pen.pending && !flying && shooter.plan !== PLAN.SHOT) {
      // Chosen before the wind-up: good for KEEPER_GRACE seconds.
      pen.pendT += dt;
      if (pen.pendT > KEEPER_GRACE) pen.pending = false;
    }
    if (!(pen.pending && flying)) return;
  }
  pen.pending = false;
  let z = pen.saveZ;
  let y = pen.saveY;
  let t = 0.26;
  if (flying && (planeX - b.x) > 0.15 && predictAtX(b, planeX, _pr)) {
    // Assist: the commit is pulled towards the real trajectory (a stick cannot aim to the
    // centimetre; choosing the right side and height is the user's part).
    const k = M.userSkill.aimAssist >= 1 ? 0.85 : M.userSkill.aimAssist > 0 ? 0.7 : 0.5;
    z += (_pr.z - z) * k;
    y += (_pr.y - y) * k;
    t = clamp(_pr.t, 0.08, 0.5);
  }
  commitSave(M, p, planeX, clamp(y, 0.12, 2.2), clamp(z, -1.75, 1.75), t, 4.4);
}

function keeperControl(M, p, dt) {
  const pen = M.pen;
  const shooter = M.players[pen.shooter];
  if (pen.state === ST.SETUP && p.stance !== STANCE.DIVE && p.stance !== STANCE.DOWN) {
    // Walk onto the line.
    if (p.hasBall) dropBall(M, p);
    const d = moveTo(p, COURT.halfLength - 1.0, 0, 3.4, 0.1);
    if (d < 2) facePoint(p, shooter.x, shooter.z);
    if (d < 1.2 && p.stance !== STANCE.GK_READY && p.stanceLock <= 0) { setStance(p, STANCE.GK_READY); p.stanceLock = 0.5; }
    else if (d >= 1.2 && p.stance !== STANCE.FREE && p.stanceLock <= 0 && p.y <= 0) setStance(p, STANCE.FREE);
    return;
  }
  if (p.hasBall) return;
  if (p.controlled && M.userTeam === p.team) { userKeeper(M, p, dt); return; }
  if (pen.state === ST.RESULT) {
    if (p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) keeper(M, p, dt);
    return;
  }
  const B = M.brains[p.team];
  B.focusX = shooter.x; B.focusZ = shooter.z;
  keeper(M, p, dt);
}

/** One tick of the shoot-out, in place of the match AI and of the referee. */
export function stepPenalties(M, dt) {
  const pen = M.pen;
  const b = M.ball;
  const R = M.restart;
  M.phaseT += dt;
  pen.t += dt;
  const u = M.user;
  u.aimOn = false;
  const shooter = M.players[pen.shooter];
  const gk = M.players[pen.keeper];

  switch (pen.state) {
    case ST.INTRO:
      if (pen.t > 1.0) { pen.state = ST.SETUP; pen.t = 0; setPhase(M, PHASE.RESTART); }
      break;
    case ST.SETUP: {
      R.prepT = pen.t;
      const ready = shooter.hasBall && hyp(shooter.x - SPOT_X, shooter.z) < 0.2 && hyp(shooter.vx, shooter.vz) < 0.4
        && hyp(gk.x - (COURT.halfLength - 1.0), gk.z) < 0.5 && gk.stance === STANCE.GK_READY && shooter.arm === ARM.CARRY && shooter.armT > 0.3;
      if ((ready && pen.t > 1.2) || pen.t > 9) {
        if (!shooter.hasBall) forceGive(M, shooter);
        pen.state = ST.READY;
        pen.t = 0;
        R.ready = true;
        R.timeLeft = LIMIT;
        emit(M, EVT.WHISTLE, { kind: 'start' });
      }
      break;
    }
    case ST.READY:
      R.timeLeft -= dt;
      if (!shooter.hasBall) {
        pen.state = ST.FLIGHT;
        pen.t = 0;
        setPhase(M, PHASE.PLAY);
      } else if (R.timeLeft < -1.5) {
        // Should not happen: the throw is forced before that.
        dropBall(M, shooter);
        finishThrow(M, false);
      }
      break;
    case ST.FLIGHT: {
      const lim = COURT.halfLength + b.radius;
      if (b.holder >= 0) { finishThrow(M, false); break; }
      if (b.x >= lim && b.px < lim) {
        const k = (lim - b.px) / (b.x - b.px || 1);
        const zc = b.pz + (b.z - b.pz) * k;
        const yc = b.py + (b.y - b.py) * k;
        finishThrow(M, Math.abs(zc) < GOAL.postZ && yc < GOAL.barY);
        break;
      }
      if (pen.t > 1.5 || (pen.t > 0.5 && b.vx < 0.5 && b.x < COURT.halfLength - 0.2)) finishThrow(M, false);
      break;
    }
    case ST.RESULT:
      if (pen.t > 2.0) nextThrow(M);
      break;
    default:
  }

  for (let i = 0; i < 14; i++) {
    const p = M.players[i];
    resetSteer(p);
    if (pen.state === ST.DONE) continue;
    if (i === pen.shooter && pen.state <= ST.FLIGHT) shooterControl(M, p, dt);
    else if (i === pen.keeper) keeperControl(M, p, dt);
    else if (p.stance === STANCE.DIVE || p.stance === STANCE.DOWN) keeper(M, p, dt);
    else bystander(M, p);
  }
}
