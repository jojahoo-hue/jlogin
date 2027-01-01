// What a player does with the ball: gather, wind-up, throw, jump shot, dribble. The orders
// (orderPass, orderShot...) are the same for the AI and for the human player; updateAction() and
// updateHeldBall() then drive the two animation layers exactly as the contract describes.

import { ARM, STANCE, THROW, TIMING, EVT, PHASE, BALL_STATE, COURT, goalDistance } from './contracts.js';
import { canGather, GATHER_RATE, advanceHeldBall, isReleaseTick, gathering } from './body.js';
import { PLAN, GRAVITY, emit, setArm, setStance, setAim, clamp, hyp, onAreaFloor } from './state.js';
import { JUMP, MOVE } from './tuning.js';
import { releaseBall } from './handling.js';

/** Orders a pass to a team-mate. Returns false when it cannot be started. */
export function orderPass(M, p, targetId) {
  if (!p.hasBall || p.arm === ARM.THROW || targetId < 0 || targetId === p.id) return false;
  const q = M.players[targetId];
  if (!q || !q.onCourt || q.team !== p.team) return false;
  p.plan = PLAN.PASS;
  p.planTarget = targetId;
  p.jumpNow = false;
  p.userAct = false; // user.js sets it again when a button press gave this order
  if (p.arm === ARM.DRIBBLE) p.pickup = true;
  return true;
}

/**
 * Starts a shot: gather, then wind-up (open ended while charging). The throw starts when
 * p.release becomes true. With `jump`, a running player takes off on the third step or at the
 * goal-area line; p.jumpNow forces the take-off as soon as the arm is cocked enough.
 */
export function orderShot(M, p, jump) {
  if (!p.hasBall || p.arm === ARM.THROW || p.plan === PLAN.SHOT) return false;
  p.plan = PLAN.SHOT;
  p.userAct = false;
  p.chargeT = 0;
  p.release = false;
  p.shotJump = !!jump;
  p.jumpNow = false;
  p.shotQuality = 1;
  if (p.arm === ARM.DRIBBLE) p.pickup = true;
  return true;
}

/** Sets where a shot goes: h, v in -1..1 across and up the goal mouth of the attacked goal. */
export function setShotAim(M, p, h, v) {
  const side = M.dir[p.team];
  p.shotH = clamp(h, -1, 1);
  p.shotV = clamp(v, -1, 1);
  p.tgtX = side * COURT.halfLength;
  p.tgtZ = p.shotH * 1.3;
  p.tgtY = 1.02 + p.shotV * (p.shotV >= 0 ? 0.76 : 0.8);
}

/** Starts bouncing the ball. Returns false when it would be a double dribble. */
export function startDribble(M, p) {
  if (!p.hasBall || p.arm !== ARM.CARRY || p.armT < 0.14) return false;
  if (p.gathered) return false;
  setArm(p, ARM.DRIBBLE);
  p.dribblePhase = 0;
  p.dribbled = true;
  p.steps = 0;
  p.planted = false;
  return true;
}

/** Leaves the floor with vertical speed `vy`; `dur` is the expected air time (stanceDur). */
export function takeOff(M, p, vy, dur) {
  setStance(p, STANCE.JUMP, dur);
  p.vy = vy;
  emit(M, EVT.JUMP, { by: p.id });
}

/**
 * A jump to block a shot. Nobody jumps from the floor of a goal area, and the jump comes down outside it:
 * whatever speed the body had towards the goal, it keeps no more of it than the room before the line allows
 * (a defender does not defend from inside the own area, not even by landing there). Returns false when the
 * player may not jump.
 */
export function blockJump(M, p) {
  if (p.y > 0 || p.inArea || onAreaFloor(p)) return false;
  if (!p.isGK && Math.abs(p.x) > 11) {
    const side = p.x > 0 ? 1 : -1;
    const gx = side * COURT.halfLength - p.x;
    const gz = (p.z > COURT.goalHalfWidth ? COURT.goalHalfWidth : p.z < -COURT.goalHalfWidth ? -COURT.goalHalfWidth : p.z) - p.z;
    const gl = hyp(gx, gz);
    if (gl > 1e-3) {
      const air = (2 * JUMP.blockVy) / GRAVITY;
      const lim = Math.max(0, gl - COURT.areaRadius - 0.2) / air;
      const vin = (p.vx * gx + p.vz * gz) / gl;
      if (vin > lim) { p.vx -= ((vin - lim) * gx) / gl; p.vz -= ((vin - lim) * gz) / gl; }
    }
  }
  takeOff(M, p, JUMP.blockVy, JUMP.blockDur);
  return true;
}

function beginPass(M, p) {
  const q = M.players[p.planTarget];
  if (!q || !q.onCourt) { p.plan = PLAN.NONE; return; }
  const d = hyp(q.x - p.x, q.z - p.z);
  setAim(p, q.x, q.y + 1.3 * q.scale, q.z);
  if (p.isGK || d > 9.5) setArm(p, ARM.WINDUP, 0, THROW.OVER);
  else setArm(p, ARM.THROW, TIMING.throw.push.dur, THROW.PUSH);
}

function startThrow(p) {
  const kind = p.throwKind === THROW.SIDE ? THROW.SIDE : THROW.OVER;
  setArm(p, ARM.THROW, TIMING.throw[kind].dur, kind);
}

function nearAreaLine(M, p) {
  const side = M.dir[p.team];
  const d = goalDistance(p.x, p.z, side);
  if (d > COURT.areaRadius + 0.5) return false;
  return side * p.vx > 0.8 || d < COURT.areaRadius + 0.2;
}

/**
 * A runner who has let the ball go early would throw from the floor. Too close to the goal-area line to
 * stop before it, the run carries him or her into a jump instead (nobody stops dead on a line).
 */
function cannotStop(M, p, sp) {
  const side = M.dir[p.team];
  const room = goalDistance(p.x, p.z, side) - COURT.areaRadius - 0.12;
  if (room > 2.5 || side * p.vx < 0.8) return false;
  return room < (sp * sp) / (2 * MOVE.brake) + 0.25;
}

/** Advances the clocks and the arm state machine of one player. */
export function updateAction(M, p, dt) {
  p.stanceT += dt;
  p.armT += dt;
  if (p.noCatchT > 0) p.noCatchT -= dt;
  if (p.stanceLock > 0) p.stanceLock -= dt;
  if (!p.hasBall) {
    p.planted = false;
    if (p.arm === ARM.THROW) {
      if (p.armT >= p.armDur) setArm(p, ARM.FREE);
    } else if (p.arm === ARM.CATCH || p.arm === ARM.REACH || p.arm === ARM.BLOCK) {
      p.armHold -= dt;
      if (p.armHold <= 0) setArm(p, ARM.FREE);
    } else if (p.arm !== ARM.FREE) setArm(p, ARM.FREE);
    return;
  }
  const grounded = p.y <= 0 && p.vy <= 0;
  const live = M.phase === PHASE.PLAY;
  if (p.arm !== ARM.DRIBBLE) p.holdT += dt;
  if (p.plan === PLAN.SHOT) p.chargeT += dt;
  if (p.arm === ARM.CARRY) {
    // A throw starts once the ball has come to the carry point (0.2 s after a gathered dribble or a
    // catch, up to 0.46 s after a pick-up from the floor): a body cannot go faster.
    if (p.armT >= 0.13 && !gathering(M.held, p)) {
      if (p.plan === PLAN.PASS) beginPass(M, p);
      else if (p.plan === PLAN.SHOT) {
        setArm(p, ARM.WINDUP, 0, p.shotV < -0.45 && grounded && !p.shotJump ? THROW.SIDE : THROW.OVER);
        setAim(p, p.tgtX, p.tgtY, p.tgtZ);
      }
    }
  } else if (p.arm === ARM.WINDUP) {
    if (p.plan === PLAN.PASS) {
      if (p.armT >= TIMING.windup) {
        const q = M.players[p.planTarget];
        setAim(p, q.x, q.y + 1.3 * q.scale, q.z);
        startThrow(p);
      }
    } else if (p.plan === PLAN.SHOT) {
      setAim(p, p.tgtX, p.tgtY, p.tgtZ);
      const sp = hyp(p.vx, p.vz);
      if (!grounded) {
        if (p.armT >= TIMING.windup && ((p.release && p.stanceT >= JUMP.throwAt - 0.03) || p.stanceT >= JUMP.autoAt)) {
          if (!p.release) p.shotQuality *= 2.2; // forced out late: worse aim
          startThrow(p);
        }
      } else if (p.shotJump && p.armT >= 0.08 && live
        && (p.jumpNow || (sp > 2.2 && (p.release ? cannotStop(M, p, sp) : p.steps >= 3 || nearAreaLine(M, p))))) {
        takeOff(M, p, JUMP.shotVy, JUMP.shotDur);
        p.vx *= JUMP.shotKeep;
        p.vz *= JUMP.shotKeep;
        p.jumpNow = false;
      } else if (p.release && !p.jumpNow && p.armT >= TIMING.windup) {
        startThrow(p);
      }
    } else {
      setArm(p, ARM.CARRY);
    }
  }
  // Three steps: dribble on if allowed, otherwise plant (or let the referee whistle).
  if (live && grounded && p.steps >= 3 && !p.planted && (p.arm === ARM.CARRY || p.arm === ARM.WINDUP)) {
    const moving = hyp(p.tvx, p.tvz) > 0.8;
    if (p.arm === ARM.CARRY && p.plan === PLAN.NONE && !p.gathered && moving) startDribble(M, p);
    else if (!(p.controlled && !M.userSkill.plant)) p.planted = true;
  }
}

/** Places the held ball (dribble bounce, gather, hand positions) and releases it on time. */
export function updateHeldBall(M, dt) {
  const b = M.ball;
  const p = M.players[b.holder];
  if (p.arm === ARM.DRIBBLE) {
    const sp = hyp(p.vx, p.vz);
    const want = clamp(0.56 - 0.022 * sp, 0.42, 0.56);
    p.dribblePeriod += clamp(want - p.dribblePeriod, -0.3 * dt, 0.3 * dt);
    const prev = p.dribblePhase;
    let ph = prev + ((p.pickup ? GATHER_RATE : 1) * dt) / p.dribblePeriod;
    if (prev < 0.5 && ph >= 0.5) emit(M, EVT.BOUNCE, { x: b.x, y: b.radius, z: b.z, speed: 3.5 });
    ph -= Math.floor(ph);
    p.dribblePhase = ph;
    if (p.pickup && canGather(p)) {
      setArm(p, ARM.CARRY);
      p.pickup = false;
      p.gathered = true;
      p.steps = 0;
      p.holdT = 0;
    }
  }
  b.px = b.x; b.py = b.y; b.pz = b.z;
  // body.js reads the velocity of a player as the snapshot gives it (the velocity of the body): the carry point
  // and the dribble move with the speed the body really has.
  const dvx = p.vx;
  const dvz = p.vz;
  p.vx = p.bvx; p.vz = p.bvz;
  advanceHeldBall(M.held, p, b.radius, dt, b);
  p.vx = dvx; p.vz = dvz;
  b.vx = p.bvx; b.vy = p.vy; b.vz = p.bvz;
  if (b.state !== BALL_STATE.HELD) b.state = BALL_STATE.HELD;
  b.lastTouch = p.id;
  if (isReleaseTick(p, dt)) releaseBall(M, p);
}
