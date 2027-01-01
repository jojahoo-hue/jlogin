// The human player: turns an Input into the same orders the AI uses, chooses which player is
// controlled, and applies the assists of the easy levels.

import { ARM, STANCE, BALL_STATE, PHASE, EVT, COURT, goalDistance } from './contracts.js';
import { KIND, PLAN, USER_IDLE, emit, setArm, setStance, setAim, clamp, hyp, onAreaFloor, ballOnAreaFloor } from './state.js';
import { RULES, MOVE } from './tuning.js';
import { moveTo, facePoint } from './motion.js';
import { orderPass, orderShot, setShotAim, blockJump } from './actions.js';
import { bestPass, receive, chase, raiseCatch, segDist, _seg } from './team.js';
import { defend } from './defence.js';

/** Stores the input of this tick and detects the button edges. */
export function readInput(M, input) {
  const u = M.user;
  let mx = input && Number.isFinite(input.moveX) ? input.moveX : 0;
  let mz = input && Number.isFinite(input.moveZ) ? input.moveZ : 0;
  const len = hyp(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  if (len < 0.12) { mx = 0; mz = 0; }
  u.moveX = mx;
  u.moveZ = mz;
  const a = !!(input && input.a);
  const b = !!(input && input.b);
  u.pressA = a && !u.prevA;
  u.pressB = b && !u.prevB;
  u.relB = !b && u.prevB;
  u.a = a;
  u.b = b;
  u.prevA = a;
  u.prevB = b;
  u.aimH = input && Number.isFinite(input.aimH) ? clamp(input.aimH, -1, 1) : null;
  u.aimV = input && Number.isFinite(input.aimV) ? clamp(input.aimV, -1, 1) : null;
  if (b) u.bDownT += 1 / 60; else if (!u.relB) u.bDownT = 0;
  if (len >= 0.12 || a || b) u.idleT = 0; else u.idleT += 1 / 60;
}

function setControlled(M, id) {
  const u = M.user;
  if (u.id === id) return;
  if (u.id >= 0) {
    const old = M.players[u.id];
    old.controlled = false;
    old.engage = false;
  }
  u.id = id;
  u.switchT = 0;
  u.cand = -1;
  u.candT = 0;
  u.containing = false;
  if (id >= 0) M.players[id].controlled = true;
  emit(M, EVT.CONTROL, { id });
}

function closestTo(M, team, x, z, except) {
  let best = -1;
  let bd = 1e9;
  for (let i = team * 7 + 1; i < team * 7 + 7; i++) {
    const p = M.players[i];
    if (!p.onCourt || i === except) continue;
    const d = hyp(p.x - x, p.z - z);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Decides which player the user controls and in which context. */
export function updateControl(M, dt) {
  const u = M.user;
  const T = M.userTeam;
  if (T < 0 || M.mode !== 'match') return;
  const b = M.ball;
  u.switchT += dt;
  let ctx = 'none';
  let want = u.id;
  if (want >= 0 && !M.players[want].onCourt) want = -1;
  const R = M.restart;
  if (M.phase === PHASE.FULL_TIME) { ctx = 'none'; } else if (M.phase === PHASE.RESTART && R.team === T) {
    ctx = 'restart';
    want = R.takerId;
    if (M.players[want].isGK) { want = u.id >= 0 && M.players[u.id].onCourt ? u.id : closestTo(M, T, b.x, b.z, -1); ctx = 'none'; }
  } else if (b.holder >= 0 && M.players[b.holder].team === T) {
    ctx = 'attack';
    if (!M.players[b.holder].isGK) want = b.holder;
  } else if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS && b.to >= 0 && M.players[b.to].team === T) {
    ctx = 'attack';
    if (!M.players[b.to].isGK) want = b.to;
  } else if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.SHOT && M.shot.team === T) {
    ctx = 'attack';
  } else {
    ctx = M.possession === T && M.phase === PHASE.PLAY ? 'attack' : 'defence';
    // Target of interest: the ball, or where the pass is going.
    let fx = b.x;
    let fz = b.z;
    if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS) { fx = b.tx; fz = b.tz; }
    const near = closestTo(M, T, fx, fz, -1);
    if (want < 0) want = near;
    else if (u.pressA && ctx === 'defence') {
      want = near === want ? closestTo(M, T, fx, fz, want) : near;
    } else if (near !== want && near >= 0 && M.players[want].y <= 0 && !u.b) {
      // Automatic switch with hysteresis.
      const cur = M.players[want];
      const cand = M.players[near];
      const gain = hyp(cur.x - fx, cur.z - fz) - hyp(cand.x - fx, cand.z - fz);
      if (gain > 2.5 && u.switchT > 0.9) {
        if (u.cand !== near) { u.cand = near; u.candT = 0; }
        u.candT += dt;
        if (u.candT > 0.3) want = near;
      } else u.cand = -1;
    }
  }
  if (want < 0) want = closestTo(M, T, b.x, b.z, -1);
  if (want !== u.id) setControlled(M, want);
  u.context = ctx;
}

function stickTarget(M, p) {
  // Team-mate in the direction of the stick.
  const u = M.user;
  let best = -1;
  let bs = 0.35;
  for (let i = p.team * 7 + 1; i < p.team * 7 + 7; i++) {
    const q = M.players[i];
    if (i === p.id || !q.onCourt || q.inArea) continue; // (inArea: on the way out of a goal area, takes no ball)
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = hyp(dx, dz);
    if (d < 1.5) continue;
    const c = (dx * u.moveX + dz * u.moveZ) / (d * hyp(u.moveX, u.moveZ));
    const s = c - d * 0.012;
    if (s > bs) { bs = s; best = i; }
  }
  return best;
}

function updatePassTarget(M, p) {
  const u = M.user;
  if (u.moveX !== 0 || u.moveZ !== 0) {
    const t = stickTarget(M, p);
    if (t >= 0) { u.passTargetId = t; return; }
  }
  if ((M.tick & 15) === 0 || u.passTargetId < 0 || !M.players[u.passTargetId].onCourt || u.passTargetId === p.id) {
    let t = bestPass(M, p, -0.2, false);
    if (t < 0) t = bestPass(M, p, -9, false);
    u.passTargetId = t;
  }
}

function assistAim(M, p) {
  // Best free corner: away from the keeper, low.
  const gk = M.players[p.team === 0 ? 7 : 0];
  const h = gk.z > 0.05 ? -1 : gk.z < -0.05 ? 1 : (p.z > 0 ? -1 : 1);
  return h;
}

/** Reads the aim of the user (explicit aim or stick) into the shot target of p, with the aim assist. */
export function userAim(M, p) {
  const u = M.user;
  const side = M.dir[p.team];
  let h;
  let v;
  if (u.aimH !== null || u.aimV !== null) {
    h = u.aimH || 0;
    v = u.aimV || 0;
  } else {
    h = u.moveZ;
    v = -u.moveX * side;
    if (M.phase === PHASE.PLAY && v < 0) v *= 0.6; // running at the goal should not always mean a floor shot
  }
  const k = M.userSkill.aimAssist;
  if (k > 0 && Math.abs(h) < 0.3) {
    const best = assistAim(M, p);
    h = best * (k >= 1 ? 0.7 : 0.55);
    if (Math.abs(v) < 0.3) v = k >= 1 ? -0.55 : -0.4;
  }
  setShotAim(M, p, h, v);
  u.aimX = p.tgtX; u.aimY = p.tgtY; u.aimZ = p.tgtZ;
  u.aimOn = true;
}

function withBall(M, p, dt) {
  const u = M.user;
  const side = M.dir[p.team];
  const restart = M.phase === PHASE.RESTART;
  const canAct = M.phase === PHASE.PLAY || (restart && M.restart.ready);
  updatePassTarget(M, p);
  if (p.plan === PLAN.SHOT) {
    if (!p.release) userAim(M, p);
    if (p.y <= 0 && !restart) {
      // The run-up keeps its direction; the stick aims.
      p.tvx = u.runX; p.tvz = u.runZ;
    }
    facePoint(p, p.tgtX, p.tgtZ);
    if (u.pressA && p.arm !== ARM.THROW && u.passTargetId >= 0) {
      p.plan = PLAN.NONE;
      p.release = false;
      p.userAct = orderPass(M, p, u.passTargetId);
    } else if (!u.b && p.arm !== ARM.THROW) p.release = true;
    return;
  }
  if (p.plan === PLAN.PASS || p.arm === ARM.THROW) {
    p.tvx = p.vx * 0.6; p.tvz = p.vz * 0.6;
    return;
  }
  if (canAct && u.pressB) {
    if (orderShot(M, p, !restart)) {
      p.userAct = true; // ordered by the user's own press: it counts on his or her sheet
      const sp = hyp(p.vx, p.vz);
      // Lock the run-up: straight on, at the current pace.
      u.runX = sp > 1.5 ? (p.vx / sp) * p.top : 0;
      u.runZ = sp > 1.5 ? (p.vz / sp) * p.top : 0;
      userAim(M, p);
      return;
    }
  }
  if (canAct && u.pressA && u.passTargetId >= 0) { p.userAct = orderPass(M, p, u.passTargetId); return; }
  if (restart) {
    // Bring the ball to the spot, then wait for the user (or the 3 seconds).
    const R = M.restart;
    moveTo(p, R.x, R.z, 4.5, 0.1);
    if (R.ready) {
      p.tvx = 0; p.tvz = 0;
      if (u.moveX !== 0 || u.moveZ !== 0) facePoint(p, p.x + u.moveX, p.z + u.moveZ); else facePoint(p, side * 20, 0);
      if (R.timeLeft <= 0) autoPass(M, p);
    }
    return;
  }
  p.tvx = u.moveX * p.top;
  p.tvz = u.moveZ * p.top;
  if (u.moveX === 0 && u.moveZ === 0) facePoint(p, side * 20, 0);
  if (M.userSkill.autoPass && p.arm === ARM.CARRY && p.holdT > RULES.autoPassAt) autoPass(M, p);
}

function autoPass(M, p) {
  let t = bestPass(M, p, 0.2, false);
  if (t < 0) t = bestPass(M, p, -9, false);
  if (t >= 0) orderPass(M, p, t);
}

function inDefence(M, p, dt) {
  const u = M.user;
  const b = M.ball;
  const own = -M.dir[p.team];
  // Who to watch: the carrier, the receiver of the pass, or the ball.
  let tx = b.x;
  let tz = b.z;
  let carrier = null;
  if (b.holder >= 0 && M.players[b.holder].team !== p.team) { carrier = M.players[b.holder]; tx = carrier.x; tz = carrier.z; }
  if (p.y > 0) { facePoint(p, tx, tz); return; }
  // Tap B: jump and block. Hold B: contain.
  if (u.relB && u.bDownT < 0.24 && u.bDownT > 0 && !p.inArea) {
    // (not with a foot in a goal area: whoever landed there leaves first)
    u.bDownT = 0;
    u.containing = false;
    p.engage = false;
    // (arms that are up already stay up: starting the block again would bring them down to rise a second time)
    if (p.arm === ARM.FREE) setArm(p, ARM.BLOCK);
    if (p.arm === ARM.BLOCK) { p.armHold = 0.75; setAim(p, tx, 2.0, tz); }
    if (p.stance !== STANCE.DEFEND) setStance(p, STANCE.DEFEND);
    blockJump(M, p);
    return;
  }
  const idle = u.idleT > USER_IDLE && M.difficulty !== 'hard';
  if (u.b) {
    u.containing = true;
    p.engage = true;
    if (p.stance !== STANCE.DEFEND && p.stanceLock <= 0) { setStance(p, STANCE.DEFEND); p.stanceLock = 0.3; }
    facePoint(p, tx, tz);
    if (u.moveX !== 0 || u.moveZ !== 0) { p.tvx = u.moveX * MOVE.defendTop; p.tvz = u.moveZ * MOVE.defendTop; } else if (carrier && M.userSkill.aimAssist > 0) {
      // Assist: with the stick at rest, close down the carrier on the line to the goal.
      const gx = own * COURT.halfLength;
      const gl = hyp(carrier.x - gx, carrier.z) || 1;
      moveTo(p, carrier.x - ((carrier.x - gx) / gl) * 0.9, carrier.z - (carrier.z / gl) * 0.9, MOVE.defendTop, 0.1);
    }
    return;
  }
  u.containing = false;
  p.engage = false;
  if (idle) { defend(M, p, dt); return; }
  if (p.stance === STANCE.DEFEND && p.stanceLock <= 0 && p.stanceT > 0.45 && goalDistance(p.x, p.z, own) > 11) { setStance(p, STANCE.FREE); p.stanceLock = 0.3; }
  else if (p.stance === STANCE.FREE && p.stanceLock <= 0 && goalDistance(p.x, p.z, own) < 10 && goalDistance(tx, tz, own) < 14) { setStance(p, STANCE.DEFEND); p.stanceLock = 0.6; }
  p.tvx = u.moveX * p.top;
  p.tvz = u.moveZ * p.top;
  if (hyp(p.tvx, p.tvz) < 2.5 || p.stance === STANCE.DEFEND) facePoint(p, tx, tz);
  // Interception assist: a pass flying within reach is caught.
  if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS) {
    const d = segDist(p.x, p.z, b.x, b.z, b.tx, b.tz);
    if (d < 0.9 && _seg.t > 0 && _seg.t < 1 && hyp(b.x - p.x, b.z - p.z) < 3.2) raiseCatch(M, p);
  }
}

/** Drives the controlled player for one tick. */
export function userControl(M, p, dt) {
  const u = M.user;
  const b = M.ball;
  u.aimOn = false;
  if (M.phase === PHASE.INTRO || M.phase === PHASE.GOAL || M.phase === PHASE.HALF_TIME || M.phase === PHASE.FULL_TIME) return false;
  if (p.hasBall && M.phase === PHASE.RESTART && u.idleT > 1.5 && M.difficulty !== 'hard' && p.plan === PLAN.NONE) return false; // idle: the assist plays the throw
  if (p.hasBall) { withBall(M, p, dt); return true; }
  if (M.phase === PHASE.RESTART && M.restart.takerId === p.id) return false; // the AI fetches the ball
  if (p.stance === STANCE.DEFEND && u.context !== 'defence' && p.stanceLock <= 0 && p.stanceT > 0.3) setStance(p, STANCE.FREE);
  if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS && b.to === p.id) { receive(M, p); return true; }
  const free = b.state === BALL_STATE.LOOSE || (b.state === BALL_STATE.FLIGHT && b.kind === KIND.NONE);
  if (free && M.phase === PHASE.PLAY) {
    const d = hyp(b.x - p.x, b.z - p.z);
    // The goal area: the assist never goes for a ball that is the goalkeeper's, nor for any ball while the
    // player is on the way out of an area. The user can: pushing the stick at the ball there raises the arms,
    // and hands on the ball with a foot in the area are whistled ("Zone"), which is how the rule is learnt.
    const inside = p.inArea || onAreaFloor(p);
    if (u.moveX === 0 && u.moveZ === 0) {
      if (inside || ballOnAreaFloor(b)) return false;
      if (M.brains[p.team].chaser === p.id || d < 4) chase(M, p);
    } else {
      p.tvx = u.moveX * p.top;
      p.tvz = u.moveZ * p.top;
      if (d < 1.3 + 0.1 * hyp(p.vx, p.vz) && b.y < p.y + 2.2 * p.scale) {
        if (!inside) { facePoint(p, b.x, b.z); raiseCatch(M, p); } else if (u.moveX * (b.x - p.x) + u.moveZ * (b.z - p.z) > 0.35 * d) raiseCatch(M, p, true);
      }
    }
    return true;
  }
  if (u.context === 'defence' && M.phase === PHASE.PLAY) { inDefence(M, p, dt); return true; }
  if (M.phase === PHASE.RESTART) return false;
  // Attack without the ball (shot in flight, team-mate fetching the ball...).
  p.tvx = u.moveX * p.top;
  p.tvz = u.moveZ * p.top;
  if (u.moveX === 0 && u.moveZ === 0) return false;
  return true;
}

/** Fills the UserSnap part of a snapshot. */
export function userSnap(M) {
  const u = M.user;
  const out = { id: -1, context: 'none', charging: false, charge: 0, stepsUsed: 0, holdLeft: null, passTargetId: -1, aim: null };
  if (M.userTeam < 0) return out;
  if (M.mode !== 'match') {
    out.id = u.id; out.context = u.context; out.charging = u.charging; out.charge = clamp(u.charge, 0, 1);
    out.holdLeft = u.holdLeft;
    out.aim = u.aimOn ? { x: u.aimX, y: u.aimY, z: u.aimZ } : null;
    return out;
  }
  out.id = u.id;
  out.context = u.context;
  if (u.id < 0) return out;
  const p = M.players[u.id];
  if (p.hasBall) {
    out.charging = p.plan === PLAN.SHOT;
    out.charge = out.charging ? clamp(p.chargeT / 0.9, 0, 1) : 0;
    out.stepsUsed = p.arm === ARM.DRIBBLE ? 0 : Math.min(3, p.steps);
    if (M.phase === PHASE.PLAY && p.arm !== ARM.DRIBBLE) out.holdLeft = Math.max(0, RULES.holdLimit - p.holdT);
    else if (M.phase === PHASE.RESTART && M.restart.ready) out.holdLeft = Math.max(0, M.restart.timeLeft);
    out.passTargetId = u.passTargetId;
    if (out.charging) out.aim = { x: p.tgtX, y: p.tgtY, z: p.tgtZ };
  }
  return out;
}
