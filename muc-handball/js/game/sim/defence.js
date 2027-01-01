// Defence AI: a 6-0 block along the goal-area line that slides with the ball, the nearest
// defender stepping out on the ball carrier, blocks in the shot lane, interceptions.

import { ARM, STANCE, BALL_STATE, PHASE, COURT, goalDistance } from './contracts.js';
import { KIND, PLAN, setArm, setStance, setAim, clamp, hyp } from './state.js';
import { moveTo, facePoint } from './motion.js';
import { takeOff } from './actions.js';
import { arcOf, arcPoint, segDist, _seg, raiseCatch } from './team.js';
import { JUMP } from './tuning.js';

const SLOT_ARC = [-7.4, -4.4, -1.5, 1.5, 4.4, 7.4];
const _pt = { x: 0, z: 0 };

/** Per-team bookkeeping for the defending team: the lagged focus point and who steps out. */
export function updateDefenceBrain(M, team, dt) {
  const B = M.brains[team];
  const b = M.ball;
  const own = -M.dir[team];
  const sk = M.skill[team];
  let fx = b.x;
  let fz = b.z;
  let fid = b.holder;
  if (b.state === BALL_STATE.FLIGHT && b.kind === KIND.PASS && b.to >= 0) {
    // Anticipate the receiver while the ball travels.
    fx = b.x + (b.tx - b.x) * sk.antic;
    fz = b.z + (b.tz - b.z) * sk.antic;
    fid = b.to;
  }
  const k = Math.min(1, dt / sk.defLag);
  B.focusX += (fx - B.focusX) * k;
  B.focusZ += (fz - B.focusZ) * k;
  B.focusId = fid;
  B.lostT += dt;
  // Who steps out: the defender whose slot is the closest to the ball on the arc.
  const arc = clamp(arcOf(B.focusX, B.focusZ, own), -9, 9);
  B.focusArc = arc;
  B.focusDist = goalDistance(B.focusX, B.focusZ, own);
  let best = -1;
  let bestD = 1e9;
  for (let i = team * 7 + 1; i < team * 7 + 7; i++) {
    const p = M.players[i];
    if (!p.onCourt || (p.controlled && M.userTeam === team)) continue;
    let d = Math.abs(SLOT_ARC[p.slot] * M.dir[team] * 0.86 + 0.36 * arc - arc);
    if (i === B.outId) d -= 0.8; // hysteresis
    if (d < bestD) { bestD = d; best = i; }
  }
  B.outId = best;
}

function tryBlock(M, p, sk) {
  // A shooter winding up in front of this defender?
  let shooter = null;
  for (let i = (1 - p.team) * 7 + 1; i < (1 - p.team) * 7 + 7; i++) {
    const o = M.players[i];
    if (o.plan === PLAN.SHOT && o.hasBall && (o.arm === ARM.WINDUP || o.arm === ARM.THROW)) { shooter = o; break; }
  }
  if (!shooter) { p.blockT = -1; return false; }
  const own = -M.dir[p.team];
  const d = hyp(shooter.x - p.x, shooter.z - p.z);
  if (d > 4.2) { p.blockT = -1; return false; }
  const lat = segDist(p.x, p.z, shooter.x, shooter.z, own * COURT.halfLength, shooter.tgtZ);
  if (lat > 1.1 || _seg.t <= 0) { p.blockT = -1; return false; }
  if (p.blockT < 0) {
    p.blockT = 0;
    const bonus = p.controlled ? 0 : 0;
    p.wantBlock = M.rng() < sk.blockProb + bonus;
  }
  p.blockT += 1 / 60;
  if (p.blockT < sk.blockDelay) return false;
  // Arms up, in the lane, facing the shooter.
  if (p.arm !== ARM.BLOCK && p.arm === ARM.FREE) setArm(p, ARM.BLOCK);
  if (p.arm === ARM.BLOCK) {
    p.armHold = 0.45;
    setAim(p, shooter.x, shooter.y + 2.0 * shooter.scale, shooter.z);
  }
  facePoint(p, shooter.x, shooter.z);
  if (p.y <= 0 && p.stance !== STANCE.JUMP) {
    // Slide into the lane.
    const tx = shooter.x + (own * COURT.halfLength - shooter.x) * _seg.t;
    const tz = shooter.z + (shooter.tgtZ - shooter.z) * _seg.t;
    moveTo(p, tx, tz, 3.5, 0.1);
    const jumpCue = shooter.y > 0 ? shooter.stanceT > 0.06 : shooter.arm === ARM.THROW;
    if (p.wantBlock && jumpCue && p.arm === ARM.BLOCK) {
      takeOff(M, p, JUMP.blockVy, JUMP.blockDur);
      p.wantBlock = false;
    }
  }
  return true;
}

function tryIntercept(M, p, sk) {
  const b = M.ball;
  if (b.state !== BALL_STATE.FLIGHT || b.kind !== KIND.PASS || b.from < 0 || M.players[b.from].team === p.team) return false;
  const serial = b.from * 4096 + ((M.tick - Math.round(b.airT * 60)) & 4095);
  if (p.iceptSerial !== serial) {
    p.iceptSerial = serial;
    p.iceptGo = M.rng() < sk.iceptProb;
  }
  if (!p.iceptGo) return false;
  const d = segDist(p.x, p.z, b.x, b.z, b.tx, b.tz);
  const t = _seg.t;
  if (t <= 0.02 || t >= 0.98) return false;
  const len = hyp(b.tx - b.x, b.tz - b.z);
  const hs = hyp(b.vx, b.vz) || 1;
  const tb = (t * len) / hs;
  const react = sk.defLag * 0.6;
  if (b.airT < react) return false;
  if (d > 0.45 + Math.max(0, tb - 0.05) * 5.0) return false; // (5.0: a pass is announced a little longer since the gather, defenders step in earlier)
  const cx = b.x + (b.tx - b.x) * t;
  const cz = b.z + (b.tz - b.z) * t;
  moveTo(p, cx, cz, p.top, 0.05);
  facePoint(p, b.x, b.z);
  if (tb < 0.22 && d < 1.0) raiseCatch(M, p);
  return true;
}

/** AI of a court player whose team does not have the ball. */
export function defend(M, p, dt) {
  const team = p.team;
  const B = M.brains[team];
  const sk = M.skill[team];
  const own = -M.dir[team];
  const dist = B.focusDist;
  if (p.y > 0) return; // in the air (block jump)
  if (tryBlock(M, p, sk)) { p.engage = false; return; }
  // Counter-attack start: when the shot leaves, the wing away from it sprints up the court.
  if (M.shot.active && M.shot.team !== team && (p.slot === 0 || p.slot === 5) && M.phase === PHASE.PLAY) {
    const shooter = M.players[M.shot.shooter];
    if (shooter.z * p.z < 4) {
      const side = M.dir[team];
      moveTo(p, side * 8, Math.sign(p.z || 1) * 6, p.top, 0.5);
      p.engage = false;
      if (p.stance === STANCE.DEFEND) setStance(p, STANCE.FREE);
      return;
    }
  }
  if (tryIntercept(M, p, sk)) { p.engage = false; return; }
  let a = SLOT_ARC[p.slot] * M.dir[team] * 0.86 + 0.36 * B.focusArc;
  let r = 6.55;
  const out = p.id === B.outId && dist < 12.5;
  if (out) {
    r = clamp(dist - (1.5 - 0.7 * sk.stepOut), 6.55, 6.55 + 2.9 * sk.stepOut);
    a = B.focusArc;
  } else if (B.outId >= 0) {
    // Neighbours squeeze towards the ball to close the gap left behind.
    const o = M.players[B.outId];
    if (Math.abs(o.slot - p.slot) === 1 && dist < 12.5) { a += clamp(B.focusArc - a, -0.7, 0.7); r = 6.75; }
  }
  arcPoint(a, r, own, _pt);
  const d = hyp(_pt.x - p.x, _pt.z - p.z);
  const far = d > 3.2;
  // Just after losing the ball a team needs a moment to switch to defence.
  const late = B.lostT < sk.defLag * 1.5 + 0.5;
  moveTo(p, _pt.x, _pt.z, late ? 2.2 : far ? p.top * 0.92 : out ? p.top * 0.8 : p.top * 0.7, 0.12);
  if (!far) facePoint(p, B.focusX, B.focusZ);
  p.engage = out;
  const want = !far && dist < 15 ? STANCE.DEFEND : STANCE.FREE;
  if (p.stance !== want && p.stanceLock <= 0 && (p.stance === STANCE.FREE || p.stance === STANCE.DEFEND)) {
    setStance(p, want);
    p.stanceLock = 0.6;
  }
}
