// Ball physics: gravity, quadratic drag, floor, walls, goal frame (swept), nets, bodies (swept),
// and the launch solver used by every throw.

import { COURT, EVT, BALL_STATE } from './contracts.js';
import { bodyColliders } from './body.js';
import { GRAVITY, GOAL, KIND, emit, hyp, hyp3 } from './state.js';
import { checkCatches, onBodyContact } from './handling.js';

const E_FLOOR = 0.73;
const FLOOR_GRIP = 0.9;
const E_POST = 0.55;
const E_WALL = 0.5;
const E_BODY = 0.32;
const WALL_X = COURT.halfLength + COURT.runoffEnd;
const WALL_Z = COURT.halfWidth + COURT.runoffSide;
const NET_TOP = GOAL.barY + GOAL.half; // 2.08
const NET_SIDE = GOAL.postZ + GOAL.half; // 1.58
const NET_SLOPE = (COURT.goalDepthBottom - COURT.goalDepthTop) / NET_TOP;

const HIT = { NONE: 0, FLOOR: 1, WALL: 2, POST: 3, NET: 4, BODY: 5 };
/** A pass still in the air this long (s) after it was due at its receiver was missed. */
export const PASS_OVERDUE = -0.35;
const _cols = [];
let _n2x = 0;
let _n2y = 0;

/** One step of free flight (no collision). Shared by the real ball and by the solver. */
function flyStep(b, k, dt) {
  const sp = hyp3(b.vx, b.vy, b.vz);
  b.vx -= k * sp * b.vx * dt;
  b.vy -= (GRAVITY + k * sp * b.vy) * dt;
  b.vz -= k * sp * b.vz * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
}

const _s = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

/**
 * Finds the velocity of magnitude `speed` that sends the ball from (x0, y0, z0) through
 * (tx, ty, tz), drag included. Writes out.vx, out.vy, out.vz, out.T (flight time), out.speed.
 * @param {boolean} high use the lobbed solution
 */
export function solveLaunch(x0, y0, z0, tx, ty, tz, speed, k, high, out) {
  const dx = tx - x0;
  const dz = tz - z0;
  const h = Math.max(0.05, hyp(dx, dz));
  const ux = dx / h;
  const uz = dz / h;
  let aimY = ty;
  let T = h / speed;
  let vx = 0, vy = 0, vz = 0, s = speed;
  let prevAim = 0;
  let prevErr = 0;
  for (let it = 0; it < 9; it++) {
    const dy = aimY - y0;
    s = speed;
    let s2 = s * s;
    let disc = s2 * s2 - GRAVITY * (GRAVITY * h * h + 2 * dy * s2);
    if (disc < 0) {
      s2 = GRAVITY * (dy + hyp(dy, h)) * 1.03;
      s = Math.sqrt(s2);
      disc = Math.max(0, s2 * s2 - GRAVITY * (GRAVITY * h * h + 2 * dy * s2));
    }
    const root = Math.sqrt(disc);
    const th = Math.atan2(high ? s2 + root : s2 - root, GRAVITY * h);
    const ch = Math.cos(th);
    vx = s * ch * ux;
    vy = s * Math.sin(th);
    vz = s * ch * uz;
    _s.x = 0; _s.y = y0; _s.z = 0; _s.vx = s * ch; _s.vy = vy; _s.vz = 0;
    let yAt = NaN;
    let pd = 0;
    let py = y0;
    for (let i = 0; i < 400; i++) {
      py = _s.y;
      pd = _s.x;
      flyStep(_s, k, 1 / 60);
      if (_s.x >= h) {
        const f = (h - pd) / (_s.x - pd);
        yAt = py + (_s.y - py) * f;
        T = (i + f) / 60;
        break;
      }
      if (_s.vx < 0.2) break;
    }
    if (!(yAt === yAt)) break;
    const err = yAt - ty;
    if (Math.abs(err) < 0.004) break;
    // Secant step on the aim height (a plain correction converges badly on steep lobs).
    let next = aimY - err;
    if (it > 0 && Math.abs(err - prevErr) > 1e-4) {
      const sec = aimY - (err * (aimY - prevAim)) / (err - prevErr);
      if (Math.abs(sec - aimY) < 6) next = sec;
    }
    prevAim = aimY;
    prevErr = err;
    aimY = Math.min(next, ty + 0.4 * h + 1);
  }
  out.vx = vx;
  out.vy = vy;
  out.vz = vz;
  out.T = T;
  out.speed = s;
  return out;
}

/**
 * Where a ball in free flight crosses the plane x = planeX (floor bounces included).
 * Writes out.y, out.z, out.t; returns false when it never gets there within 2 s.
 */
export function predictAtX(b, planeX, out) {
  _s.x = b.x; _s.y = b.y; _s.z = b.z; _s.vx = b.vx; _s.vy = b.vy; _s.vz = b.vz;
  const dir = planeX > b.x ? 1 : -1;
  if (b.vx * dir <= 0.5) return false;
  for (let i = 0; i < 120; i++) {
    const px = _s.x, py = _s.y, pz = _s.z;
    flyStep(_s, b.drag, 1 / 60);
    if (_s.y < b.radius) { _s.y = b.radius; _s.vy = -_s.vy * E_FLOOR; _s.vx *= FLOOR_GRIP; _s.vz *= FLOOR_GRIP; }
    if ((_s.x - planeX) * dir >= 0) {
      const f = (planeX - px) / (_s.x - px);
      out.y = py + (_s.y - py) * f;
      out.z = pz + (_s.z - pz) * f;
      out.t = (i + f) / 60;
      return true;
    }
  }
  return false;
}

/** Position of a free ball after t seconds (no drag, floor clamp): cheap estimate for chasers. */
export function ballAhead(b, t, out) {
  out.x = b.x + b.vx * t;
  out.z = b.z + b.vz * t;
  const y = b.y + b.vy * t - 0.5 * GRAVITY * t * t;
  out.y = y < b.radius ? b.radius : y;
  return out;
}

// Earliest contact of a circle of radius R moving from (px, py) by (dx, dy) with a square of half
// size h centred on (cx, cy). Returns t in 0..1 (2 when there is none) and sets _n2x, _n2y.
function sweepSquare(px, py, dx, dy, cx, cy, h, R) {
  let best = 2;
  const lx = px - cx;
  const ly = py - cy;
  const e = h + R;
  const len = hyp(dx, dy);
  if (len < 1e-9) return 2;
  const tol = -0.012 / len;
  if (dx < 0) { const t = (e - lx) / dx; const y = ly + dy * t; if (t >= tol && t < best && t <= 1 && Math.abs(y) <= h) { best = t; _n2x = 1; _n2y = 0; } }
  if (dx > 0) { const t = (-e - lx) / dx; const y = ly + dy * t; if (t >= tol && t < best && t <= 1 && Math.abs(y) <= h) { best = t; _n2x = -1; _n2y = 0; } }
  if (dy < 0) { const t = (e - ly) / dy; const x = lx + dx * t; if (t >= tol && t < best && t <= 1 && Math.abs(x) <= h) { best = t; _n2x = 0; _n2y = 1; } }
  if (dy > 0) { const t = (-e - ly) / dy; const x = lx + dx * t; if (t >= tol && t < best && t <= 1 && Math.abs(x) <= h) { best = t; _n2x = 0; _n2y = -1; } }
  const a = dx * dx + dy * dy;
  for (let i = 0; i < 4; i++) {
    const qx = lx - (i & 1 ? h : -h);
    const qy = ly - (i & 2 ? h : -h);
    const bq = qx * dx + qy * dy;
    const cq = qx * qx + qy * qy - R * R;
    if (bq >= 0) continue;
    let t;
    if (cq <= 0) t = 0;
    else {
      const disc = bq * bq - a * cq;
      if (disc < 0) continue;
      t = (-bq - Math.sqrt(disc)) / a;
    }
    if (t < best && t <= 1) {
      const nx = qx + dx * t;
      const ny = qy + dy * t;
      const nl = hyp(nx, ny) || 1;
      best = t; _n2x = nx / nl; _n2y = ny / nl;
    }
  }
  return best < 0 ? 0 : best;
}

function reflect(b, nx, ny, nz, e, grip) {
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn >= 0) return;
  const tx = b.vx - vn * nx;
  const ty = b.vy - vn * ny;
  const tz = b.vz - vn * nz;
  b.vx = tx * grip - e * vn * nx;
  b.vy = ty * grip - e * vn * ny;
  b.vz = tz * grip - e * vn * nz;
}

function setRollSpin(b) {
  b.wx = b.vz / b.radius;
  b.wy *= 0.5;
  b.wz = -b.vx / b.radius;
}

/**
 * Advances a ball that nobody holds by dt, with every collision. May end the flight in a
 * player's hands (see handling.js).
 */
export function stepBall(M, dt) {
  const b = M.ball;
  const R = b.radius;
  b.px = b.x; b.py = b.y; b.pz = b.z;
  if (b.noHitT > 0) b.noHitT -= dt;
  b.airT += dt;
  if (b.eta > -1) b.eta -= dt;
  // A pass that nobody caught is a free ball: it is overdue (caught passes are taken within 0.1 s of their
  // time) or it runs on the floor. Without this nobody chases it and the receiver waits with the arms up.
  if (b.kind === KIND.PASS && b.state === BALL_STATE.FLIGHT && (b.eta < PASS_OVERDUE || b.rolling || b.rest)) {
    b.state = BALL_STATE.LOOSE;
    b.kind = KIND.NONE;
    b.to = -1;
  }
  if (b.rest) {
    checkCatches(M, b.x, b.y, b.z, b.x, b.y, b.z);
    return;
  }
  // Forces.
  const sp = hyp3(b.vx, b.vy, b.vz);
  if (b.rolling) {
    const dec = (0.5 + 0.22 * sp) * dt;
    if (sp <= dec + 0.05) {
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.rest = true;
      checkCatches(M, b.x, b.y, b.z, b.x, b.y, b.z);
      return;
    }
    const f = (sp - dec) / sp;
    b.vx *= f; b.vz *= f; b.vy = 0;
    setRollSpin(b);
  } else {
    b.vx -= b.drag * sp * b.vx * dt;
    b.vy -= (GRAVITY + b.drag * sp * b.vy) * dt;
    b.vz -= b.drag * sp * b.vz * dt;
  }
  if (checkCatches(M, b.x, b.y, b.z, b.x + b.vx * dt, b.y + b.vy * dt, b.z + b.vz * dt)) return;

  const toss = b.kind === KIND.TOSS;
  let remaining = dt;
  for (let iter = 0; iter < 4 && remaining > 1e-6; iter++) {
    const dx = b.vx * remaining;
    const dy = b.vy * remaining;
    const dz = b.vz * remaining;
    const x1 = b.x + dx;
    const y1 = b.y + dy;
    const z1 = b.z + dz;
    let tHit = 1.0000001;
    let type = HIT.NONE;
    let nx = 0, ny = 0, nz = 0;
    let who = null;
    let part = '';
    let netSide = 0;

    if (dy < 0 && y1 < R) {
      const t = (b.y - R) / -dy;
      if (t < tHit) { tHit = t < 0 ? 0 : t; type = HIT.FLOOR; nx = 0; ny = 1; nz = 0; }
    }
    if (x1 > WALL_X - R && dx > 0) { const t = (WALL_X - R - b.x) / dx; if (t < tHit) { tHit = t < 0 ? 0 : t; type = HIT.WALL; nx = -1; ny = 0; nz = 0; } }
    if (x1 < -WALL_X + R && dx < 0) { const t = (-WALL_X + R - b.x) / dx; if (t < tHit) { tHit = t < 0 ? 0 : t; type = HIT.WALL; nx = 1; ny = 0; nz = 0; } }
    if (z1 > WALL_Z - R && dz > 0) { const t = (WALL_Z - R - b.z) / dz; if (t < tHit) { tHit = t < 0 ? 0 : t; type = HIT.WALL; nx = 0; ny = 0; nz = -1; } }
    if (z1 < -WALL_Z + R && dz < 0) { const t = (-WALL_Z + R - b.z) / dz; if (t < tHit) { tHit = t < 0 ? 0 : t; type = HIT.WALL; nx = 0; ny = 0; nz = 1; } }

    // Goal frames and nets.
    const ax = Math.max(Math.abs(b.x), Math.abs(x1));
    if (!toss && ax > 19.6 && Math.min(Math.abs(b.z), Math.abs(z1)) < 2 && Math.min(b.y, y1) < 2.4) {
      const side = b.x > 0 ? 1 : -1;
      const cx = side * GOAL.postX;
      for (let k = -1; k <= 1; k += 2) {
        const t = sweepSquare(b.x, b.z, dx, dz, cx, k * GOAL.postZ, GOAL.half, R);
        if (t < tHit && b.y + dy * t <= NET_TOP) { tHit = t; type = HIT.POST; nx = _n2x; ny = 0; nz = _n2y; }
      }
      {
        const t = sweepSquare(b.x, b.y, dx, dy, cx, GOAL.barY, GOAL.half, R);
        if (t < tHit && Math.abs(b.z + dz * t) <= NET_SIDE) { tHit = t; type = HIT.POST; nx = _n2x; ny = _n2y; nz = 0; }
      }
      // Nets, in depth coordinates behind the goal line (d > 0 behind).
      const d0 = side * b.x - COURT.halfLength;
      const d1 = side * x1 - COURT.halfLength;
      if (d0 > -0.3 || d1 > -0.3) {
        // back net: d = depthBottom - slope * y
        const f0 = d0 - COURT.goalDepthBottom + NET_SLOPE * b.y;
        const f1 = d1 - COURT.goalDepthBottom + NET_SLOPE * y1;
        if ((f0 < 0) !== (f1 < 0)) {
          const t = f0 / (f0 - f1);
          const yy = b.y + dy * t;
          if (t < tHit && yy <= NET_TOP && Math.abs(b.z + dz * t) <= NET_SIDE) {
            const s = f0 < 0 ? -1 : 1; // normal towards the side the ball comes from
            const il = 1 / hyp(1, NET_SLOPE);
            tHit = t; type = HIT.NET; nx = s * side * il; ny = s * NET_SLOPE * il; nz = 0; netSide = side;
          }
        }
        // top net
        if ((b.y < NET_TOP) !== (y1 < NET_TOP)) {
          const t = (NET_TOP - b.y) / dy;
          const dd = d0 + (d1 - d0) * t;
          if (t < tHit && dd > 0.02 && dd <= COURT.goalDepthTop + 0.02 && Math.abs(b.z + dz * t) <= NET_SIDE) {
            tHit = t; type = HIT.NET; nx = 0; ny = b.y < NET_TOP ? -1 : 1; nz = 0; netSide = side;
          }
        }
        // side nets
        for (let k = -1; k <= 1; k += 2) {
          const zs = k * NET_SIDE;
          if ((b.z < zs) !== (z1 < zs)) {
            const t = (zs - b.z) / dz;
            const dd = d0 + (d1 - d0) * t;
            const yy = b.y + dy * t;
            if (t < tHit && yy <= NET_TOP && dd > 0.02 && dd <= COURT.goalDepthBottom - NET_SLOPE * yy) {
              tHit = t; type = HIT.NET; nx = 0; ny = 0; nz = b.z < zs ? -1 : 1; netSide = side;
            }
          }
        }
      }
    }

    // Bodies.
    if (!toss) {
      const mx = b.x + dx * 0.5;
      const mz = b.z + dz * 0.5;
      const reach = 1.25 + hyp(dx, dz) * 0.5;
      const lowY = Math.min(b.y, y1);
      const players = M.players;
      for (let i = 0; i < 14; i++) {
        const p = players[i];
        if (!p.onCourt || p.hasBall) continue;
        if (i === b.noHit && b.noHitT > 0) continue;
        const qx = p.x - mx;
        const qz = p.z - mz;
        if (qx * qx + qz * qz > reach * reach) continue;
        if (lowY > p.y + 2.5 * p.scale) continue;
        const cols = bodyColliders(p, _cols);
        const a = dx * dx + dy * dy + dz * dz;
        if (a < 1e-12) continue;
        for (let c = 0; c < cols.length; c++) {
          const s = cols[c];
          const rr = R + s.r;
          const ox = b.x - s.x;
          const oy = b.y - s.y;
          const oz = b.z - s.z;
          const bq = ox * dx + oy * dy + oz * dz;
          if (bq >= 0) continue;
          const cq = ox * ox + oy * oy + oz * oz - rr * rr;
          let t;
          if (cq <= 0) t = 0;
          else {
            const disc = bq * bq - a * cq;
            if (disc < 0) continue;
            t = (-bq - Math.sqrt(disc)) / a;
          }
          if (t < tHit) {
            tHit = t; type = HIT.BODY; who = p; part = s.part;
            const hx = ox + dx * t, hy = oy + dy * t, hz = oz + dz * t;
            const hl = hyp3(hx, hy, hz) || 1;
            nx = hx / hl; ny = hy / hl; nz = hz / hl;
          }
        }
      }
    }

    const tt = tHit > 1 ? 1 : tHit;
    b.x += dx * tt;
    b.y += dy * tt;
    b.z += dz * tt;
    remaining *= 1 - tt;
    if (type === HIT.NONE) break;

    const speed = hyp3(b.vx, b.vy, b.vz);
    if (type === HIT.FLOOR) {
      const vyIn = -b.vy;
      b.y = R;
      b.vy = vyIn * E_FLOOR;
      b.vx *= FLOOR_GRIP;
      b.vz *= FLOOR_GRIP;
      setRollSpin(b);
      if (vyIn > 1.0) emit(M, EVT.BOUNCE, { x: b.x, y: b.y, z: b.z, speed: vyIn });
      if (b.vy < 0.7) { b.vy = 0; b.rolling = true; remaining = 0; }
    } else if (type === HIT.WALL) {
      reflect(b, nx, ny, nz, E_WALL, 0.9);
    } else if (type === HIT.POST) {
      reflect(b, nx, ny, nz, E_POST, 0.92);
      if (speed > 1.5) emit(M, EVT.POST, { x: b.x, y: b.y, z: b.z, speed });
      onBodyContact(M, null, 'post', speed);
    } else if (type === HIT.NET) {
      if (speed > 2) emit(M, EVT.NET, { side: netSide, x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz });
      reflect(b, nx, ny, nz, 0.06, 0.3);
      b.x += nx * 0.004; b.y += ny * 0.004; b.z += nz * 0.004;
      b.wx *= 0.2; b.wy *= 0.2; b.wz *= 0.2;
    } else if (type === HIT.BODY) {
      // Relative to the moving body, then back to the world.
      b.vx -= who.vx; b.vy -= who.vy; b.vz -= who.vz;
      reflect(b, nx, ny, nz, part === 'hand' ? E_BODY * 0.8 : E_BODY, 0.8);
      b.vx += who.vx; b.vy += who.vy; b.vz += who.vz;
      b.noHit = who.id;
      b.noHitT = 0.1;
      b.wx *= 0.3; b.wy *= 0.3; b.wz *= 0.3;
      if (onBodyContact(M, who, part, speed)) return; // the ball was caught
    }
    if (b.rolling && b.vy > 0.3) b.rolling = false;
  }
  if (b.y < R) b.y = R;
}

/** Puts the ball in free flight with the given velocity. */
export function launchBall(b, vx, vy, vz) {
  b.vx = vx; b.vy = vy; b.vz = vz;
  b.rest = false;
  b.rolling = false;
  b.airT = 0;
}
