// Attack AI: a 3-3 shape (wings in the corners, three backs around the 9 m, the pivot on the 6 m
// line), ball circulation with engagement runs, drives into gaps, shots, fast breaks.

import { ARM, STANCE, COURT, goalDistance, pointAtGoalDistance } from './contracts.js';
import { PLAN, clamp, hyp } from './state.js';
import { moveTo, facePoint } from './motion.js';
import { orderPass, orderShot, setShotAim, startDribble } from './actions.js';
import { shotQuality, bestPass, pressure, arcOf, arcPoint, ringIndex, segDist } from './team.js';

const MODE = { NEW: 0, LOOK: 1, DRIVE: 2, HOLD: 3, ADVANCE: 4, SHOOT: 5 };
const _pt = { x: 0, z: 0 };

// Base spots: g = distance from the attacked goal line, s = lateral (negative = attacker's left).
const SPOT = {
  LW: [1.9, -8.6], LB: [10.4, -5.4], CB: [11.2, 0], RB: [10.4, 5.4], RW: [1.9, 8.6], PV: [6.7, 0],
};
const SLOT_ROLES = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV'];

function nearestDefenderAhead(M, p, side) {
  let best = 99;
  for (let i = 0; i < 14; i++) {
    const o = M.players[i];
    if (o.team === p.team || !o.onCourt || o.isGK) continue;
    const dx = o.x - p.x;
    const dz = o.z - p.z;
    if (dx * side < -0.2) continue;
    const d = hyp(dx, dz);
    if (d < best) best = d;
  }
  return best;
}

/** Picks where the AI shooter aims: the part of the goal mouth farthest from the keeper. */
export function chooseAim(M, p) {
  const side = M.dir[p.team];
  const gk = M.players[p.team === 0 ? 7 : 0];
  let bestH = 0, bestV = 0, bestS = -1e9;
  for (let i = 0; i < 6; i++) {
    const h = i < 2 ? -0.82 : i < 4 ? 0.82 : (i === 4 ? -0.25 : 0.25);
    const v = i === 4 || i === 5 ? -0.95 : i & 1 ? 0.88 : -0.9;
    // Shooting from an angle: the far post is open, the near post is the keeper's.
    const far = Math.abs(p.z) > 3 ? (h * p.z < 0 ? 0.25 : -0.15) : 0;
    const s = Math.abs(h * 1.3 - gk.z) + (v < 0 ? 0.25 : 0.12) + far + M.rng() * 0.9 - (i > 3 ? 0.5 : 0);
    if (s > bestS) { bestS = s; bestH = h; bestV = v; }
  }
  setShotAim(M, p, bestH, bestV);
  return side;
}

function beginShot(M, p, gd, side) {
  const B = M.brains[p.team];
  const wing = p.role === 'LW' || p.role === 'RW';
  const close = gd < 7.9;
  const setShot = !close && !wing && M.rng() < 0.14;
  if (!orderShot(M, p, !setShot)) return false;
  chooseAim(M, p);
  p.aiMode = MODE.SHOOT;
  p.aiFlag = setShot ? 1 : close || wing || B.breakT > 0 ? 2 : 3; // 1 set shot, 2 run to the line and jump, 3 jump from distance
  p.aiT = setShot ? 0.3 + M.rng() * 0.25 : 0.14 + M.rng() * 0.12;
  // Run-up target: towards the goal; wings cut inside to open the angle.
  if (wing) { p.aiX = side * (COURT.halfLength - 3.2); p.aiZ = Math.sign(p.z) * 2.2; }
  else { p.aiX = side * COURT.halfLength; p.aiZ = clamp(p.z * 0.35, -1.2, 1.2); }
  return true;
}

function shooting(M, p, dt) {
  const airborne = p.y > 0;
  if (!airborne) {
    const speed = p.aiFlag === 1 ? 1.2 : p.aiFlag === 3 ? p.top * 0.7 : p.top;
    moveTo(p, p.aiX, p.aiZ, speed, 0.3);
  }
  facePoint(p, p.tgtX, p.tgtZ);
  p.aiT -= dt;
  if (airborne) { p.release = true; return; }
  if (p.arm !== ARM.WINDUP) return;
  if (p.aiFlag === 1) { if (p.aiT <= 0) p.release = true; return; }
  if (p.aiFlag === 3 && p.aiT <= 0) { p.jumpNow = true; return; }
  // Running to the line: if the run died (planted, blocked), jump or throw from where we are.
  if (p.planted || (p.chargeT > 0.9 && hyp(p.vx, p.vz) < 2.2)) p.jumpNow = true;
}

function findGap(M, p, side, out) {
  const base = Math.atan2(-p.z * 0.5, side * COURT.halfLength - p.x);
  let bestS = -1e9;
  let found = false;
  for (let k = 0; k < 5; k++) {
    const a = base + (k === 0 ? 0 : (k & 1 ? 1 : -1) * (k < 3 ? 0.45 : 0.85));
    let tx = p.x + Math.cos(a) * 3.2;
    let tz = p.z + Math.sin(a) * 3.2;
    if (Math.abs(tz) > 9 || side * tx > 19.5) continue;
    if (goalDistance(tx, tz, side) < 6.6) { pointAtGoalDistance(tx, tz, side, 6.6, _pt); tx = _pt.x; tz = _pt.z; }
    if (hyp(tx - p.x, tz - p.z) < 1.4) continue;
    let clr = 9;
    for (let i = 0; i < 14; i++) {
      const o = M.players[i];
      if (o.team === p.team || !o.onCourt || o.isGK) continue;
      const d = segDist(o.x, o.z, p.x, p.z, tx, tz);
      if (d < clr) clr = d;
    }
    const s = clr - Math.abs(a - base) * 0.5 + M.rng() * 0.3;
    if (clr > 1.2 && s > bestS) { bestS = s; out.x = tx; out.z = tz; found = true; }
  }
  return found;
}

function decide(M, p, gd, side, forced) {
  const B = M.brains[p.team];
  const sk = M.skill[p.team];
  // Quality of a jump shot released about a metre closer to the goal.
  const lead = gd > 7 ? 1.1 : 0.4;
  const gl = hyp(side * 20 - p.x, p.z) || 1;
  const q = shotQuality(M, p.team, p.x + ((side * 20 - p.x) / gl) * lead, p.z - (p.z / gl) * lead);
  const wingQ = (p.role === 'LW' || p.role === 'RW') && nearestDefenderAhead(M, p, side) < 1.7 ? 0.35 : 1;
  const urgency = clamp((B.possT - 6.5) / 8, 0, 1) + (M.passiveWarn ? 0.4 : 0) + (B.breakT > 0 ? 0.4 : 0);
  const thr = sk.shootThr - 0.36 * urgency + (M.rng() - 0.5) * 0.12;
  const must = forced || (M.passesLeft !== null && M.passesLeft <= 1) || B.possT > 15;
  if (gd < 12.5 && (q * wingQ > thr || (must && q > 0.04))) {
    if (beginShot(M, p, gd, side)) return;
  }
  if (!p.gathered && gd > 7.4 && M.rng() < (must ? 0.9 : 0.42) && findGap(M, p, side, _pt)) {
    p.aiMode = MODE.DRIVE;
    p.aiX = _pt.x; p.aiZ = _pt.z;
    p.aiT = 0.55 + M.rng() * 0.5;
    return;
  }
  const target = bestPass(M, p, must ? sk.laneNeed * 0.5 : sk.laneNeed, gd > 14);
  if (target >= 0 && orderPass(M, p, target)) {
    const t = M.players[target];
    if (t.z !== p.z) B.drift = (t.z - p.z) * side > 0 ? 1 : -1;
    // Crossing: now and then the passer follows the pass and swaps places with the receiver.
    if (!p.isGK && p.role !== 'PV' && t.role !== 'PV' && Math.abs(ringIndex(t) - ringIndex(p)) === 1
      && ringIndex(t) > 0 && ringIndex(t) < 4 && ringIndex(p) > 0 && ringIndex(p) < 4 && M.rng() < 0.22) {
      const a = B.slotOf[p.id % 7];
      B.slotOf[p.id % 7] = B.slotOf[t.id % 7];
      B.slotOf[t.id % 7] = a;
    }
    return;
  }
  if (must && gd < 13 && beginShot(M, p, gd, side)) return;
  p.aiMode = MODE.HOLD;
  p.aiT = 0.25 + M.rng() * 0.2;
  p.aiFlag++;
}

/** AI of the player who has the ball (court players; the goalkeeper has its own). */
export function carrier(M, p, dt) {
  const B = M.brains[p.team];
  const side = M.dir[p.team];
  const sk = M.skill[p.team];
  const gd = goalDistance(p.x, p.z, side);
  if (p.plan === PLAN.SHOT) { shooting(M, p, dt); return; }
  if (p.plan === PLAN.PASS || p.arm === ARM.THROW) {
    p.tvx = p.vx * 0.5; p.tvz = p.vz * 0.5;
    const t = M.players[p.planTarget];
    if (t) facePoint(p, t.x, t.z);
    return;
  }
  if (p.aiMode === MODE.SHOOT) p.aiMode = MODE.NEW;
  p.aiT -= dt;
  if (p.aiMode === MODE.NEW) {
    p.aiFlag = 0;
    if (gd > 13.8 || B.breakT > 0) { p.aiMode = MODE.ADVANCE; p.aiT = 0.25; } else {
      p.aiMode = MODE.LOOK;
      p.aiT = sk.think * (0.55 + 0.9 * M.rng());
      // Fix a defender: a couple of steps towards the goal.
      const gl = hyp(side * 20 - p.x, p.z) || 1;
      const adv = gd > 9.2 ? 1.6 : 0.5;
      p.aiX = p.x + ((side * 20 - p.x) / gl) * adv;
      p.aiZ = p.z - (p.z / gl) * adv;
    }
  }
  const press = nearestDefenderAhead(M, p, side);
  switch (p.aiMode) {
    case MODE.ADVANCE: {
      const lane = clamp(p.z * 0.75, -6, 6);
      moveTo(p, side * (COURT.halfLength - 10.5), lane, B.breakT > 0 ? p.top : p.top * 0.8, 0.5);
      if (p.arm === ARM.CARRY && !p.gathered && hyp(p.vx, p.vz) > 1.5) startDribble(M, p);
      if (B.breakT > 0 && gd < 9.5 && (press > 2.2 || gd < 8)) { if (beginShot(M, p, gd, side)) return; }
      if (p.aiT <= 0) {
        p.aiT = 0.3;
        if (gd < 13.8 && B.breakT <= 0) { p.aiMode = MODE.LOOK; p.aiT = 0.1; p.aiX = p.x; p.aiZ = p.z; break; }
        // Pass forward when somebody is clearly better placed.
        const t = bestPass(M, p, sk.laneNeed + 0.3, true);
        if (t >= 0) {
          const q = M.players[t];
          const ahead = gd - goalDistance(q.x, q.z, side);
          if (ahead > (B.breakT > 0 ? 4 : 2.5) || press < 2.5) orderPass(M, p, t);
        } else if (press < 1.6) decide(M, p, gd, side, false);
      }
      break;
    }
    case MODE.LOOK:
      moveTo(p, p.aiX, p.aiZ, 3.2, 0.15);
      facePoint(p, side * 20, 0);
      if (p.aiT <= 0 || press < 1.15) decide(M, p, gd, side, false);
      break;
    case MODE.DRIVE: {
      moveTo(p, p.aiX, p.aiZ, p.top, 0.3);
      if (p.arm === ARM.CARRY && !p.gathered) startDribble(M, p);
      const done = hyp(p.aiX - p.x, p.aiZ - p.z) < 0.6;
      if (p.aiT <= 0 || done || press < 1.2) {
        p.aiFlag += 2;
        decide(M, p, gd, side, press < 1.2 && gd < 8.5);
        if (p.aiMode === MODE.DRIVE && (done || press < 1.2)) { p.aiMode = MODE.HOLD; p.aiT = 0.2; }
      }
      break;
    }
    default: // HOLD
      p.tvx = 0; p.tvz = 0;
      facePoint(p, side * 20, 0);
      if (p.aiT <= 0) decide(M, p, gd, side, p.aiFlag > 4 || p.holdT > 1.8);
  }
}

/** Where an attacker without the ball wants to be. */
export function offBall(M, p, dt) {
  const B = M.brains[p.team];
  const side = M.dir[p.team];
  const b = M.ball;
  const role = SLOT_ROLES[B.slotOf[p.id % 7]] || p.role;
  const spot = SPOT[role] || SPOT.CB;
  let g = spot[0];
  let s = spot[1];
  const sBall = b.z * side;
  const sigma = clamp(sBall / 7, -1, 1);
  const holderId = b.holder >= 0 ? b.holder : b.to;
  const holder = holderId >= 0 ? M.players[holderId] : null;
  const ballG = COURT.halfLength - side * b.x;
  if (role === 'PV') {
    // On the 6 m line, on the ball side, moving between the central defenders.
    const a = clamp(0.42 * arcOf(b.x, b.z, side), -3.6, 3.6) + 1.0 * Math.sin(M.time * 0.9 + p.id);
    arcPoint(a, 6.75, side, _pt);
    if (B.breakT > 0 || ballG > 17) { _pt.x = side * (COURT.halfLength - Math.min(7.2, Math.max(7, ballG - 6))); }
    const d = moveTo(p, _pt.x, _pt.z, d0(p, _pt) > 3 ? p.top : p.top * 0.6, 0.2);
    if (d < 2.5) facePoint(p, b.x, b.z);
    return;
  }
  const wing = role === 'LW' || role === 'RW';
  if (B.breakT > 0) {
    // Fast break: wings sprint wide then cut to the 6 m, backs follow as a second wave.
    if (wing) { g = 6.9; s = Math.sign(s) * 5.2; } else { g = 9.6; s = s * 0.7; }
  } else if (wing) {
    if (s * sigma < 0) g = 2.7; // far wing comes up a little
    else if (holder && holder.team === p.team && Math.abs(ringIndex(holder) - ringIndex(p)) === 1) g = 2.5;
  } else {
    s += 0.9 * sigma;
    if (s * sigma < -0.3) g += 0.7;
    // Engagement run: the back next to the ball attacks the line to receive at speed.
    if (holder && holder.team === p.team && holder.id !== p.id && !holder.isGK
      && Math.abs(ringIndex(holder) - ringIndex(p)) === 1 && ballG < 15) {
      g -= 1.5;
      s -= Math.sign(s - sBall) * 0.5;
    }
  }
  const x = side * (COURT.halfLength - g);
  const z = clamp(s * side, -9.3, 9.3);
  const dist = hyp(x - p.x, z - p.z);
  moveTo(p, x, z, dist > 3.5 ? p.top : p.top * 0.62, 0.25);
  if (dist < 2.5 || (hyp(p.tvx, p.tvz) < 2.4)) facePoint(p, b.x, b.z);
}

function d0(p, pt) {
  return hyp(pt.x - p.x, pt.z - p.z);
}

/** Starts or ends the fast break of a team that just won the ball. */
export function updateBreak(M, team, dt) {
  const B = M.brains[team];
  const side = M.dir[team];
  if (B.justGained) {
    B.justGained = false;
    const b = M.ball;
    // Opponents already back behind the ball, close to their goal.
    let back = 0;
    for (let i = (1 - team) * 7 + 1; i < (1 - team) * 7 + 7; i++) {
      const o = M.players[i];
      if (o.onCourt && goalDistance(o.x, o.z, side) < 10.5) back++;
    }
    if (side * b.x < 2 && back < 4) { B.breakT = 6; M.ext.fastBreaks++; }
  }
  if (B.breakT > 0) {
    B.breakT -= dt;
    let set = 0;
    for (let i = (1 - team) * 7 + 1; i < (1 - team) * 7 + 7; i++) {
      const o = M.players[i];
      if (o.onCourt && goalDistance(o.x, o.z, side) < 9.5 && o.stance === STANCE.DEFEND) set++;
    }
    if (set >= 5) B.breakT = 0;
  }
}
