// Snapshot helpers of the presentation layer. Pure data: no DOM, no three.js (unit-tested in Node).
//
// - blendSnapshots(): what is shown is always interpolated between the two latest simulation ticks.
// - turnSnapshot() / turnEvent() / turnInput(): the 7 m mode is presented rotated by half a turn about
//   the vertical axis, so that the throws go to the goal at x = -20, where the sun is behind the
//   cameras (the simulation always throws at x = +20, straight into the sunset).

const TAU = Math.PI * 2;
const TELEPORT = 2.2; // metres in one tick: a repositioning, not a movement

/**
 * An event that the presentation adds to the simulation's own (js/game/session.js): the goalkeeper
 * has got a hand, a foot or the body to a shot, and nobody knows yet whether the ball stays out.
 * Same fields as the simulation's 'save' event, which the session hands on only once the ball is
 * kept out: a sound at most may answer a touch, never the word "save".
 */
export const KEEPER_TOUCH = 'keeperTouch';

function wrapAngle(a) {
  let x = a % TAU;
  if (x > Math.PI) x -= TAU;
  else if (x < -Math.PI) x += TAU;
  return x;
}

/** Interpolates two yaw angles along the shortest arc. */
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

/** Interpolates two cyclic phases in [0, 1) along the shortest way; the result stays in [0, 1). */
export function lerpPhase(a, b, t) {
  let d = b - a;
  if (d > 0.5) d -= 1;
  else if (d < -0.5) d += 1;
  let x = (a + d * t) % 1;
  if (x < 0) x += 1;
  return x >= 1 ? 0 : x;
}

/** Clock of an animation layer at the blended instant. */
function blendClock(sameState, ta, tb, t, dt) {
  if (sameState && tb >= ta) return ta + (tb - ta) * t;
  return Math.max(0, tb - (1 - t) * dt); // the state started inside this interval
}

function makePlayer() {
  return {
    id: 0, team: 0, role: 'CB', number: 0, height: 1.8, hand: 'R', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0,
    stance: 'free', stanceT: 0, stanceDur: 0, arm: 'free', armT: 0, armDur: 0, throwKind: 'over', aimX: 0, aimY: 0, aimZ: 0,
    dribblePhase: 0, gaitPhase: 0, hasBall: false, controlled: false, onCourt: true,
  };
}

/** A reusable snapshot that blendSnapshots() can write into. */
export function makeBlend() {
  const players = [];
  for (let i = 0; i < 14; i++) players.push(makePlayer());
  return {
    tick: 0, time: 0, match: null, user: null, stats: null, players,
    ball: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: 'dead', holder: -1, lastTouch: -1, radius: 0.09 },
  };
}

/**
 * Writes into `out` the state shown at `a + (b - a) * t`. Discrete fields (states, flags, score) are
 * those of `b`, the latest tick.
 * @param {object} a previous Snapshot
 * @param {object} b latest Snapshot
 * @param {number} t 0..1
 * @param {object} out from makeBlend()
 * @param {number} [dt] seconds between a and b
 * @returns {object} out
 */
export function blendSnapshots(a, b, t, out, dt = 1 / 60) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  out.tick = b.tick;
  out.time = a.time + (b.time - a.time) * k;
  out.match = b.match;
  out.user = b.user;
  out.stats = b.stats;
  for (let i = 0; i < 14; i++) {
    const p = a.players[i];
    const q = b.players[i];
    const o = out.players[i];
    Object.assign(o, q);
    const jump = Math.abs(q.x - p.x) + Math.abs(q.z - p.z) > TELEPORT;
    if (jump || k >= 1) continue;
    o.x = p.x + (q.x - p.x) * k;
    o.y = p.y + (q.y - p.y) * k;
    o.z = p.z + (q.z - p.z) * k;
    o.vx = p.vx + (q.vx - p.vx) * k;
    o.vy = p.vy + (q.vy - p.vy) * k;
    o.vz = p.vz + (q.vz - p.vz) * k;
    o.facing = lerpAngle(p.facing, q.facing, k);
    const sameStance = p.stance === q.stance;
    const sameArm = p.arm === q.arm;
    o.stanceT = blendClock(sameStance, p.stanceT, q.stanceT, k, dt);
    o.armT = blendClock(sameArm, p.armT, q.armT, k, dt);
    if (sameArm) {
      o.aimX = p.aimX + (q.aimX - p.aimX) * k;
      o.aimY = p.aimY + (q.aimY - p.aimY) * k;
      o.aimZ = p.aimZ + (q.aimZ - p.aimZ) * k;
    }
    o.dribblePhase = lerpPhase(p.dribblePhase, q.dribblePhase, k);
    if (Number.isFinite(p.gaitPhase) && Number.isFinite(q.gaitPhase)) o.gaitPhase = lerpPhase(p.gaitPhase, q.gaitPhase, k);
  }
  const e = a.ball;
  const f = b.ball;
  const ball = out.ball;
  Object.assign(ball, f);
  const far = Math.abs(f.x - e.x) + Math.abs(f.y - e.y) + Math.abs(f.z - e.z) > TELEPORT;
  if (!far && k < 1) {
    ball.x = e.x + (f.x - e.x) * k;
    ball.y = e.y + (f.y - e.y) * k;
    ball.z = e.z + (f.z - e.z) * k;
    ball.vx = e.vx + (f.vx - e.vx) * k;
    ball.vy = e.vy + (f.vy - e.vy) * k;
    ball.vz = e.vz + (f.vz - e.vz) * k;
  }
  return out;
}

/**
 * Rotates a snapshot by half a turn about the vertical axis, in place (snapshots are deep copies).
 * Applying it twice gives the original back.
 * @param {object} s Snapshot
 * @returns {object} s
 */
export function turnSnapshot(s) {
  for (const p of s.players) {
    p.x = -p.x; p.z = -p.z; p.vx = -p.vx; p.vz = -p.vz; p.aimX = -p.aimX; p.aimZ = -p.aimZ;
    p.facing = wrapAngle(p.facing + Math.PI);
  }
  const b = s.ball;
  b.x = -b.x; b.z = -b.z; b.vx = -b.vx; b.vz = -b.vz; b.wx = -b.wx; b.wz = -b.wz;
  const m = s.match;
  m.dir = [-m.dir[0], -m.dir[1]];
  if (m.restart) { m.restart.x = -m.restart.x; m.restart.z = -m.restart.z; }
  if (s.user && s.user.aim) { s.user.aim.x = -s.user.aim.x; s.user.aim.z = -s.user.aim.z; }
  return s;
}

/** Same rotation for an event (positions, velocities, side of the net), in place. */
export function turnEvent(e) {
  for (const k of ['x', 'z', 'vx', 'vz']) if (typeof e[k] === 'number') e[k] = -e[k];
  if (typeof e.side === 'number') e.side = -e.side;
  return e;
}

/**
 * Turns the screen stick into the simulation's world-axis input.
 * @param {{sx: number, sy: number, a: boolean, b: boolean}} pad sx screen right, sy screen down
 * @param {{rx: number, rz: number, fx: number, fz: number}} basis ground directions of screen right
 *        and screen up for the gameplay camera, in the presented world
 * @param {object} [options] turned: the presentation is rotated by half a turn; explicitAim: the
 *        stick also gives aimH / aimV (7 m mode: left-right on screen picks the side, up is high)
 * @param {object} [out]
 * @returns {{moveX: number, moveZ: number, a: boolean, b: boolean, aimH?: number, aimV?: number}}
 */
export function stickToInput(pad, basis, options = {}, out = { moveX: 0, moveZ: 0, a: false, b: false }) {
  const sign = options.turned ? -1 : 1;
  const up = -pad.sy;
  if (options.explicitAim) {
    // The 7 m cameras look along the court: only the sideways direction matters.
    const side = (basis.rz >= 0 ? 1 : -1) * sign;
    out.moveX = 0;
    out.moveZ = pad.sx * side;
    out.aimH = Math.max(-1, Math.min(1, pad.sx * side));
    out.aimV = Math.max(-1, Math.min(1, up));
  } else {
    out.moveX = (pad.sx * basis.rx + up * basis.fx) * sign;
    out.moveZ = (pad.sx * basis.rz + up * basis.fz) * sign;
    delete out.aimH;
    delete out.aimV;
  }
  out.a = !!pad.a;
  out.b = !!pad.b;
  return out;
}

/**
 * What the result screen needs, from the final snapshot.
 * @param {object} s Snapshot
 * @param {?{user: number, teams: number[]}} [conceded] saves that the statistics count for balls
 *        that ended in the goal (see session.js): they are taken off what is shown
 */
export function makeResult(s, conceded = null) {
  const m = s.match;
  const watched = m.userTeam < 0;
  let stats = s.stats;
  if (conceded && stats && (conceded.user > 0 || conceded.teams[0] > 0 || conceded.teams[1] > 0)) {
    // A ball that the goalkeeper touched and that went in all the same is a goal, not a save.
    stats = {
      teams: stats.teams.map((t, i) => ({ ...t, saves: Math.max(0, t.saves - conceded.teams[i]) })),
      user: { ...stats.user, saves: Math.max(0, stats.user.saves - conceded.user) },
    };
  }
  return {
    mode: m.mode,
    score: [m.score[0], m.score[1]],
    won: watched ? null : m.score[0] > m.score[1],
    watched,
    stats,
    penalties: m.penalties || null,
  };
}

const _quiet = { snap: {}, match: {}, penalties: {}, user: {} };

/**
 * What the HUD and the buttons are told. In the 7 m shoot-out the visitor has something to do only
 * for a moment of each throw, and is prompted ("it is your turn", the action button) only then:
 *   - as the thrower: from the ball in the hand at the line until it leaves the hand;
 *   - as the goalkeeper: from that same moment until the throw is decided (the dive is chosen
 *     during the wind-up or the flight).
 * During the walk to the line, and once the ball has gone or the throw is decided, nobody is
 * prompted: the copy that is returned has no role and the context 'none'. Everything else is the
 * snapshot itself.
 * @param {object} s Snapshot
 * @returns {object} s, or a copy without the user's role and context (reused from call to call:
 *          read it at once, do not keep it)
 */
export function promptSnapshot(s) {
  const m = s.match;
  const pen = m.penalties;
  const role = pen ? pen.userRole : '';
  if (role !== 'shooter' && role !== 'keeper') return s;
  const ball = s.ball;
  const inHand = m.phase === 'restart' && !!m.restart && ball.holder === m.restart.takerId;
  let live = inHand;
  if (!live && role === 'keeper') {
    // Team 0 throws first in every round: the current throw is decided when its result is written.
    const r = pen.results;
    const decided = pen.shooterTeam === 0 ? r[0].length > r[1].length : r[1].length >= r[0].length;
    // The ball thrown at the goal is in flight; on its way to the thrower before the whistle it is not.
    const thrown = m.phase === 'play' || (m.phase === 'restart' && ball.state === 'flight');
    live = thrown && !decided;
  }
  if (live) return s;
  const q = _quiet;
  q.penalties = Object.assign(q.penalties, pen);
  q.penalties.userRole = '';
  q.match = Object.assign(q.match, m);
  q.match.penalties = q.penalties;
  q.user = Object.assign(q.user, s.user);
  q.user.context = 'none';
  q.snap = Object.assign(q.snap, s);
  q.snap.match = q.match;
  q.snap.user = q.user;
  return q.snap;
}
