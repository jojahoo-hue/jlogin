// Goalkeeper AI: position on the ball-to-goal bisector, read of the shooter during the wind-up,
// reaction after the release, save by reach or dive (the collision with the limb really decides),
// then distribution of the ball.

import { ARM, STANCE, BALL_STATE, PHASE, COURT, goalDistance } from './contracts.js';
import { BODY, LIMB, ARM_REACH, LEG_REACH, worldToLocal, reachLow } from './body.js';
import { KIND, PLAN, GRAVITY, setArm, setStance, setAim, gauss, clamp, hyp, hyp3 } from './state.js';
import { predictAtX } from './ballphys.js';
import { moveTo, facePoint } from './motion.js';
import { orderPass } from './actions.js';
import { passReach } from './handling.js';
import { chase, laneClearance, ballInArea } from './team.js';

const _pr = { y: 0, z: 0, t: 0 };
const _loc = [0, 0, 0];
const DIVE_ACC = 13; // m/s2
const LIMB_SPEED = 4.5; // mean m/s of a reaching hand or foot (ease-in-out: the peak is half as much again)

function findShooter(M, p) {
  for (let i = (1 - p.team) * 7; i < (1 - p.team) * 7 + 7; i++) {
    const o = M.players[i];
    if (o.plan === PLAN.SHOT && o.hasBall && (o.arm === ARM.WINDUP || o.arm === ARM.THROW)) return o;
  }
  return null;
}

/** Launches the save towards the predicted point (y, z) on the plane x = planeX, reached in t seconds. */
export function commitSave(M, p, planeX, y, z, t, diveSpeed) {
  const sc = p.scale;
  y = Math.max(0.12, y);
  setAim(p, planeX, y, z);
  const a = worldToLocal(p, planeX, y, z, _loc);
  // The limb needs time to travel: a far target reached late is a ball missed.
  const low = reachLow(p); // (the limb the reach will use, see body.js)
  const rest = low ? LIMB.footRest : LIMB.handReady;
  const travel = hyp3(a[0] - rest[0], a[1] - rest[1], Math.abs(a[2]) - rest[2]) * sc;
  setArm(p, ARM.REACH, clamp(0.06 + travel / LIMB_SPEED, 0.1, 0.42));
  p.armHold = 0.75;
  const side = a[2] >= 0 ? 1 : -1;
  const oy = low ? BODY.hipY : BODY.shoulderY;
  const oz = side * (low ? BODY.hipHalf : BODY.shoulderHalf);
  const maxLen = (low ? LEG_REACH : ARM_REACH + 0.09) - 0.05;
  const dy = a[1] - oy;
  const dzl = a[2] - oz;
  let needLat = 0;
  let needUp = 0;
  if (hyp3(a[0], dy, dzl) > maxLen) {
    const upMax = oy + maxLen * 0.92;
    if (a[1] > upMax) needUp = (a[1] - upMax) * sc;
    const dyEff = Math.min(Math.abs(dy), maxLen * 0.92);
    const latReach = Math.sqrt(Math.max(0, maxLen * maxLen - dyEff * dyEff - a[0] * a[0]));
    needLat = Math.max(0, Math.abs(dzl) - latReach) * sc;
  }
  p.gkState = 2;
  p.gkT = 0;
  if (needLat < 0.06 && needUp <= 0) return;
  const tt = Math.max(0.08, t - 0.02);
  // The body needs time to get going: the mean speed over the dive is bounded by the push-off.
  const v = Math.min(clamp((needLat / tt) * 1.15, 1.0, diveSpeed), Math.max(1.0, 0.5 * DIVE_ACC * tt + 0.6));
  const rx = -Math.sin(p.facing) * side;
  const rz = Math.cos(p.facing) * side;
  const high = needUp > 0 || (y > 0.9 && needLat > 0.3);
  setStance(p, STANCE.DIVE, clamp(t + 0.14, 0.3, 0.55));
  p.vx = rx * v;
  p.vz = rz * v;
  p.vy = high ? clamp(needUp / tt + 0.5 * GRAVITY * tt + (needLat > 0.3 ? 1.2 : 0), 1.4, 2.9) : 0;
}

function distribute(M, p, dt) {
  const side = M.dir[p.team];
  const own = -side;
  p.gkT += dt;
  // Walk out of the goal mouth before throwing.
  moveTo(p, own * (COURT.halfLength - 2.2), clamp(p.z, -1.5, 1.5), 3, 0.3);
  facePoint(p, 0, 0);
  if (p.plan !== PLAN.NONE || p.arm === ARM.THROW) return;
  if (p.gkT < 0.4 || own * p.x > COURT.halfLength - 0.9) return;
  // Fast break: the most advanced team-mate with a free lane; otherwise the closest back.
  let best = -1;
  let bestV = -1e9;
  const B = M.brains[p.team];
  for (let i = p.team * 7 + 1; i < p.team * 7 + 7; i++) {
    const q = M.players[i];
    if (!q.onCourt || q.inArea) continue;
    const d = hyp(q.x - p.x, q.z - p.z);
    if (d < 4 || d > Math.min(30, passReach(M))) continue;
    const clr = laneClearance(M, p.team, p.x, p.z, q.x + q.vx * 0.5, q.z + q.vz * 0.5, 16);
    if (clr < 0.6) continue;
    const adv = side * q.x; // how far up the court
    let v = Math.min(clr, 3) * 0.3 - d * 0.03;
    if (B.breakT > 0) v += adv * 0.09;
    else v += q.role === 'CB' || q.role === 'LB' || q.role === 'RB' ? 0.5 : 0;
    v += M.rng() * 0.2;
    if (v > bestV) { bestV = v; best = i; }
  }
  if (best >= 0) orderPass(M, p, best);
  else if (p.gkT > 1.3) {
    // Nobody free: the nearest team-mate anyway.
    let bd = 1e9;
    for (let i = p.team * 7 + 1; i < p.team * 7 + 7; i++) {
      const q = M.players[i];
      const d = hyp(q.x - p.x, q.z - p.z);
      if (q.onCourt && d > 4 && d < bd) { bd = d; best = i; }
    }
    if (best >= 0) orderPass(M, p, best);
  }
}

/** One tick of goalkeeper AI. */
export function keeper(M, p, dt) {
  const team = p.team;
  const sk = M.skill[team];
  const own = -M.dir[team];
  const b = M.ball;
  const gx = own * COURT.halfLength;

  if (p.stance === STANCE.DOWN) {
    p.holdT = 0;
    p.gkT = 0;
    if (p.stanceT >= p.stanceDur) { setStance(p, p.hasBall || M.phase !== PHASE.PLAY ? STANCE.FREE : STANCE.GK_READY); p.gkState = 0; }
    return;
  }
  if (p.stance === STANCE.DIVE) {
    if (p.y <= 0 && p.vy <= 0 && p.stanceT >= p.stanceDur) {
      setStance(p, STANCE.DOWN, 0.75 + 0.2 * M.rng());
      if (p.arm === ARM.REACH) setArm(p, ARM.FREE);
      p.gkState = 0;
    }
    p.holdT = 0;
    p.gkT = 0;
    return;
  }
  if (p.hasBall) {
    if (p.gkState !== 5) { p.gkState = 5; p.gkT = 0; }
    if (p.stance !== STANCE.FREE) setStance(p, STANCE.FREE);
    if (M.phase === PHASE.PLAY) distribute(M, p, dt);
    return;
  }
  // A free ball in the goal area is the keeper's.
  if (M.brains[team].chaser === p.id && M.phase === PHASE.PLAY) {
    if (p.stance !== STANCE.FREE && p.stanceLock <= 0) { setStance(p, STANCE.FREE); p.stanceLock = 0.4; }
    chase(M, p);
    p.gkState = 0;
    return;
  }

  // Shot in flight towards this goal?
  const shotComing = b.state === BALL_STATE.FLIGHT && b.kind === KIND.SHOT && M.shot.team !== team && b.vx * own > 1;
  if (p.gkState === 2) {
    p.gkT += dt;
    if (p.gkT > 0.6 && !shotComing) { p.gkState = 0; p.gkShotId = -1; }
    facePoint(p, b.x, b.z);
    return;
  }
  const shooter = shotComing ? M.players[M.shot.shooter] : findShooter(M, p);
  if (shooter && p.gkShotId !== shooter.id) {
    // New shot: decide once whether the keeper reads it.
    p.gkShotId = shooter.id;
    p.gkT = 0;
    const gd = goalDistance(shooter.x, shooter.z, own);
    p.gkRead = M.rng() < sk.gkRead * (gd > 8 ? 1 : 0.6);
    const late = M.rng();
    p.gkDelay = sk.gkDelay * (0.9 + 0.2 * M.rng() + 0.4 * late * late * late) * (p.gkRead ? 0.25 : 1);
    p.gkState = 1;
  } else if (!shooter && p.gkState === 1) {
    p.gkState = 0;
    p.gkShotId = -1;
  }

  if (shotComing) {
    if (b.airT >= p.gkDelay) {
      const planeX = p.x - own * 0.22;
      const dirOk = (planeX - b.x) * own > 0.15;
      if (dirOk && predictAtX(b, planeX, _pr)) {
        const noise = sk.gkNoise * (p.gkRead ? 0.55 : 1);
        const y = _pr.y + gauss(M) * noise * 0.8;
        const z = _pr.z + gauss(M) * noise;
        const t = _pr.t;
        const zRaw = _pr.z;
        // Clearly wide or over: let it go.
        const wide = predictAtX(b, gx, _pr) && (Math.abs(_pr.z) > 1.85 || _pr.y > 2.45);
        if (wide) { p.gkState = 2; p.gkT = 0; } else if (t > 0.4) {
          // A shot from far away leaves time to step across before reaching for it.
          moveTo(p, p.x, clamp(zRaw, -1.4, 1.4), 3.4, 0.05);
        } else commitSave(M, p, planeX, y, z, t, sk.gkDive);
      } else { p.gkState = 2; p.gkT = 0; }
    }
    facePoint(p, b.x, b.z);
    return;
  }

  // Positioning.
  const B = M.brains[team];
  const threat = M.possession !== team;
  let fx = threat ? B.focusX : b.x;
  let fz = threat ? B.focusZ : b.z;
  if (shooter) { fx = shooter.x; fz = shooter.z; }
  const bd = hyp(fx - gx, fz);
  let depth;
  if (!threat && bd > 18) depth = 3.6;
  else depth = 0.85 + 0.55 * clamp((bd - 6) / 6, 0, 1);
  if (M.phase === PHASE.RESTART && M.restart.kind === 'sevenMetre' && M.restart.team !== team) depth = 2.4;
  let tx = gx + ((fx - gx) / (bd || 1)) * depth;
  let tz = clamp(((fz) / (bd || 1)) * depth, -1.25, 1.25);
  if (own * tx > COURT.halfLength - 0.35) tx = own * (COURT.halfLength - 0.35);
  if (shooter && p.gkRead && p.gkT > 0.12) tz = clamp(tz + clamp(shooter.tgtZ - tz, -0.4, 0.4), -1.3, 1.3);
  p.gkT += dt;
  moveTo(p, tx, tz, bd < 14 ? 3.4 : 2.4, 0.06);
  facePoint(p, fx, fz);
  const want = threat && bd < 17 ? STANCE.GK_READY : STANCE.FREE;
  if (p.stance !== want && p.stanceLock <= 0) { setStance(p, want); p.stanceLock = 0.8; }
  void ballInArea;
}
