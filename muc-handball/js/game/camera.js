// Camera director: decides where the one camera of the game stands, what it looks at and how wide.
// It drives any object shaped like a THREE.PerspectiveCamera (position.set, lookAt, fov,
// updateProjectionMatrix) and imports no renderer, so its rules are unit-tested in Node. Its one
// import is a constant of the simulation: where the camera of the 7 m throws stands, which the
// simulation needs too (it keeps that place clear of players), written once.
//
// Modes: menu (slow drift over the court), intro (three cuts: the bay, the court from the floor, the
// broadcast platform), broadcast (the gameplay camera: damped follow that looks ahead of the attack),
// penalty (behind the thrower, for both roles), replay (a position chosen by rules, long lens on
// the ball), result (slow arc around the winners, then one of them beside the invitation card), fixed
// (debug and posters).

import { PENALTY_VIEW } from './sim/penalties.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
/** Frame-rate independent damping factor for a time constant tau (seconds). */
const damp = (dt, tau) => (dt <= 0 ? 0 : 1 - Math.exp(-dt / tau));

/** A replay camera never aims at the ground closer than this (metres): it would film its own feet. */
const REPLAY_NEAR = 5.5;
/** Widest lens of a replay camera, degrees (the venue shows its goal anchors at 58). */
const REPLAY_WIDE = 60;
/**
 * A replay shows people standing, from its first picture to its last: a replay camera never looks
 * down on its subject from more than REPLAY_STEEP degrees above the horizontal. The subject is the
 * ball at every moment (and whoever holds it), and the shooter up to the release. Two guards:
 * replay() never points the lens down more steeply than that, and the seat judge measures the sight
 * lines over the whole replay (`steep`), so that the chooser refuses a seat that breaks the bound: a
 * seat over the run-up (the shooter seems to lie on the floor) as well as a seat over the goal (the
 * replay ends on the net seen from above).
 */
export const REPLAY_STEEP = 35;
const TAN_STEEP = Math.tan(REPLAY_STEEP * DEG);
const CRANE_SLOPE = Math.tan((REPLAY_STEEP - 5) * DEG);
/**
 * Two replays in a row are not filmed from the same place when another place shows the shot nearly
 * as well: within `score` of the best seat, and hiding the shooter on no more than `hidden` more of
 * the pictures up to the release (the raised twins of a seat are the same place).
 */
export const REPLAY_NEARLY = Object.freeze({ score: 0.2, hidden: 0.05 });
/** Where a seat stands, whatever its height: 'behindGoalTop' and 'behindGoalHigh' are 'behindGoal'. */
export const seatPlace = (name) => String(name || '').replace(/(High|Top)$/, '');
/** Widest lens of the broadcast camera, degrees, and how near the edge of the picture the ball may come (1 = the edge). */
const BROADCAST_WIDE = 60;
const BROADCAST_EDGE = 0.93;

/** Durations of the intro cuts, seconds. */
export const INTRO = Object.freeze({ bay: 2.4, floor: 1.8, settle: 1.3 }); // 5.5 s in all: the line-up is a glance, not a wait
export const INTRO_TOTAL = INTRO.bay + INTRO.floor + INTRO.settle;
/** Which cut of the intro is shown `t` seconds into it. */
const introPart = (t) => (t < INTRO.bay ? 0 : t < INTRO.bay + INTRO.floor ? 1 : 2);

/**
 * Normalised device coordinates of a world point for a camera at `pos` looking at `look`.
 * @returns {{x: number, y: number, depth: number}} x and y in -1..1 inside the frame; depth < 0 behind
 */
export function project(pos, look, fovDeg, aspect, point, out = { x: 0, y: 0, depth: 0 }) {
  let fx = look.x - pos.x;
  let fy = look.y - pos.y;
  let fz = look.z - pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  // right = forward x up(0,1,0); up2 = right x forward
  let rx = -fz;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const ux = -rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy;
  const px = point.x - pos.x;
  const py = point.y - pos.y;
  const pz = point.z - pos.z;
  const depth = px * fx + py * fy + pz * fz;
  const t = Math.tan(fovDeg * DEG / 2);
  const d = Math.max(1e-6, Math.abs(depth));
  out.x = (px * rx + pz * rz) / (d * t * aspect);
  out.y = (px * ux + py * uy + pz * uz) / (d * t);
  out.depth = depth;
  return out;
}

/** Angle in degrees between the view direction pos -> look and the direction towards the sun. */
export function sunAngle(pos, look, sun) {
  const fx = look.x - pos.x;
  const fy = look.y - pos.y;
  const fz = look.z - pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  const sl = Math.hypot(sun.x, sun.y, sun.z) || 1;
  return Math.acos(clamp((fx * sun.x + fy * sun.y + fz * sun.z) / (fl * sl), -1, 1)) / DEG;
}

/** Distance from point (px, pz) to the segment a -> b on the ground, and where along it (0..1). */
function segmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
  return { d: Math.hypot(px - ax - dx * t, pz - az - dz * t), t };
}

/**
 * The seats a goal replay can be filmed from. `base` is what a seat is worth when nothing speaks
 * against it: the seats that film the shot from the side, as television does (the broadcast
 * platform first, then the two side lines), come before the corners and the cranes behind the
 * attack. Most seats have a raised twin that looks over the bodies in between (the lower one is
 * preferred when its view is clear). The three seats behind the goal come last: the anchor stands
 * 3.5 m behind the goal line, in front of the ball-stop net, so the ball ends in the net right
 * under them and the replay would end looking down on it (the chooser refuses them for that, see
 * REPLAY_STEEP; they are kept for a venue whose anchor stands further back).
 * @param {object} o
 * @param {object} o.anchors venue.anchors
 * @param {number} o.side +1 | -1: the goal at x = side * 20
 * @param {{x: number, z: number}} o.shooter where the shot was released
 * @param {number} [o.runUp] how far from the goal line the ball and the shooter are at the most
 *        during the replay up to the release (metres; default: where the shot was released). The
 *        cranes above the attack stand behind that point: a shooter who ran up from under the seat
 *        would be filmed from straight above.
 * @returns {{name: string, at: {x: number, y: number, z: number}, target: object, base: number}[]}
 */
export function replaySeats({ anchors, side, shooter, runUp = 0 }) {
  const A = anchors;
  const goal = { x: side * 20, y: 1.2, z: 0 };
  const mid = { x: (shooter.x + goal.x) / 2, y: 1.3, z: shooter.z / 2 };
  const on = { x: shooter.x, y: 1.4, z: shooter.z };
  // Lateral offset of the low cameras: on the side of the court the shooter is not on.
  const lat = shooter.z > 0 ? -1 : 1;
  const raised = (p, y) => (p ? { x: p.x, y, z: p.z } : null);
  const behind = side > 0 ? A.goalRight : A.goalLeft;
  const stand = side > 0 ? A.cornerNW : A.cornerNE;
  const sea = side > 0 ? A.cornerSW : A.cornerSE;
  const along = clamp(shooter.x - side * 1.5, -17, 17);
  const back = clamp(shooter.x - side * 3, -16, 16); // a little behind the shooter: the throw comes towards the lens
  // 9 m behind the release, and far enough behind the start of the run-up to look at it (a ball on
  // the floor included) from less than REPLAY_STEEP above.
  const start = side * Math.min(side * shooter.x, 20 - (runUp || 20 - side * shooter.x));
  const crane = (y) => ({ x: side * clamp(Math.min(side * shooter.x - 9, side * start - y / CRANE_SLOPE), -16, 12), y, z: clamp(shooter.z * 0.55, -5, 5) });
  return [
    { name: 'platform', at: A.tv ? { x: clamp(shooter.x * 0.6, -10, 10), y: A.tv.y, z: A.tv.z } : null, target: mid, base: 1.0 }, // the broadcast camera, zoomed in
    { name: 'touchLineHigh', at: { x: back, y: A.tvLow.y + 1.1, z: A.tvLow.z }, target: mid, base: 0.95 },
    { name: 'seaLineHigh', at: A.reverse ? { x: back, y: A.reverse.y + 1.4, z: A.reverse.z } : null, target: mid, base: 0.95 },
    { name: 'touchLine', at: { x: clamp(mid.x, -14, 14), y: A.tvLow.y, z: A.tvLow.z }, target: mid, base: 0.94 },
    { name: 'seaLine', at: A.reverse ? { x: back, y: A.reverse.y, z: A.reverse.z } : null, target: mid, base: 0.94 },
    { name: 'highSide', at: { x: along, y: 3.2, z: clamp(shooter.z - lat * 8.5, -11.3, 11.3) }, target: mid, base: 0.92 },
    { name: 'cornerStand', at: stand, target: mid, base: 0.9 },
    { name: 'cornerStandHigh', at: raised(stand, 4.8), target: mid, base: 0.9 },
    { name: 'lowSide', at: { x: along, y: 1.25, z: clamp(shooter.z + lat * 7.5, -11, 11) }, target: mid, base: 0.88 },
    { name: 'cornerSea', at: sea, target: mid, base: 0.87 },
    { name: 'cornerSeaHigh', at: raised(sea, 4.6), target: mid, base: 0.87 },
    { name: 'behindAttack', at: crane(3.1), target: goal, base: 0.85 },
    { name: 'behindAttackHigh', at: crane(4.2), target: goal, base: 0.84 },
    { name: 'behindGoal', at: behind, target: on, base: 0.8 },
    { name: 'behindGoalHigh', at: raised(behind, 4.7), target: on, base: 0.8 },
    { name: 'behindGoalTop', at: raised(behind, 5.9), target: on, base: 0.78 }, // under the roof trusses
  ].filter((c) => c.at);
}

/** Half the width of a body as the seat judge sees it: trunk, shoulders, arms held out (metres). */
const BODY_RADIUS = 0.3;
/** What a picture with backs along its bottom edge all the way to the release costs a seat (a hidden shooter costs 2.2). */
const EDGE_WEIGHT = 0.8;
/** What breaking the bound of REPLAY_STEEP costs a seat: more than everything else a seat can lose together. */
const REFUSED = 10;
const _scratchCamera = { position: { set() {} }, lookAt() {}, fov: 40, updateProjectionMatrix() {} };
const _pa = { x: 0, y: 0, depth: 0 };
const _pb = { x: 0, y: 0, depth: 0 };
const _pc = { x: 0, y: 0, depth: 0 };
const _pt = { x: 0, y: 0, z: 0 };

/** True when the picture point (px, py) lies on the body whose axis runs from a to b (both projected), r wide. */
function covers(px, py, a, b, r, aspect) {
  const ax = a.x * aspect;
  const bx = b.x * aspect;
  const dx = bx - ax;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-9;
  const t = clamp(((px * aspect - ax) * dx + (py - a.y) * dy) / l2, 0, 1);
  return Math.hypot(px * aspect - ax - dx * t, py - a.y - dy * t) < r;
}

/**
 * What a replay filmed from a seat will show, picture by picture: the replay camera itself is run
 * over the whole replay (same lens, same damping), and every body is drawn as an upright capsule.
 * @param {object} o
 * @param {{x: number, y: number, z: number}} o.at the seat
 * @param {{dt: number, time: number, ball: object, players: object[]}[]} o.shots the pictures of the replay (replay.js, replayShots)
 * @param {number} o.shooterId index of the shooter in players
 * @param {'R'|'L'} [o.shooterHand] throwing hand
 * @param {number} o.releaseTime tape time of the release
 * @param {object} o.anchors venue.anchors @param {object} o.sun direction towards the sun
 * @param {number} [o.aspect] width / height of the picture @param {number} [o.viewHeight] CSS pixels
 * @returns {{shots: number, before: number, hidden: number, hiddenShare: number, opening: number, bulk: number, giant: number, edge: number, steep: number, axis: number, ballHidden: number, ballOut: number, sunDeg: number}}
 *   before: pictures up to the release; hidden: how many of them do not show the shooter (head, or two
 *   of head / chest / hips / throwing arm, behind somebody or outside the picture); hiddenShare: the
 *   same as a share, the wind-up counting double; opening: the share hidden in the first second;
 *   bulk: how much bodies larger than the shooter fill the foreground, per picture; giant: the share
 *   of the pictures in which such a body is taller than the picture itself; edge: how much
 *   of the pictures up to the release has backs along its bottom edge (bodies in front of the shooter
 *   that the edge cuts above the knees, with a tenth of the picture's height or more showing: one
 *   such body counts for half a picture, two or more for a whole one); steep: from how high the
 *   subject is seen, at most over the whole replay (degrees above the horizontal, see REPLAY_STEEP:
 *   the ball on every picture, the shooter's chest up to the release); axis: how steeply the lens
 *   points down, at most; ballHidden: share
 *   of the pictures after the release where a body hides the ball; ballOut: pictures without the ball
 *   (it passes too near the seat); sunDeg: closest the lens comes to the sun
 */
export function judgeReplaySeat({ at, shots, shooterId, shooterHand = 'R', releaseTime, anchors, sun, aspect = 16 / 9, viewHeight = 720 }) {
  const d = createDirector({ camera: _scratchCamera, anchors, sun });
  d.setViewport(aspect * viewHeight, viewHeight);
  d.setMode('replay', { at });
  const out = { shots: shots.length, before: 0, hidden: 0, hiddenShare: 0, opening: 0, bulk: 0, giant: 0, edge: 0, steep: 0, axis: 0, ballHidden: 0, ballOut: 0, sunDeg: 180 };
  let weight = 0;
  let weighted = 0;
  let early = 0;
  let earlyHidden = 0;
  let after = 0;
  let afterHidden = 0;
  const hand = shooterHand === 'L' ? -1 : 1;
  const start = shots.length ? shots[0].time : 0;
  const pts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // x, y, depth of head, chest, hips, arm, ball
  for (const shot of shots) {
    d.update(shot.dt, { subject: shot.ball, ball: shot.ball });
    const pos = d.position;
    const look = d.target;
    const fov = d.fov;
    const tan = Math.tan(fov * DEG / 2);
    out.sunDeg = Math.min(out.sunDeg, sunAngle(pos, look, sun));
    out.axis = Math.max(out.axis, Math.atan2(pos.y - look.y, Math.hypot(look.x - pos.x, look.z - pos.z)) / DEG);
    const sh = shot.players[shooterId];
    const before = sh && shot.time <= releaseTime + 0.05;
    out.steep = Math.max(out.steep, Math.atan2(pos.y - shot.ball.y, Math.hypot(shot.ball.x - pos.x, shot.ball.z - pos.z)) / DEG);
    if (before) out.steep = Math.max(out.steep, Math.atan2(pos.y - sh.y - 1.2, Math.hypot(sh.x - pos.x, sh.z - pos.z)) / DEG);
    const flying = shot.time > releaseTime + 0.05;
    let count = 0; // points to test in this picture
    let share = 0.4;
    if (sh) {
      const h = 1.78;
      const rx = -Math.sin(sh.facing) * hand;
      const rz = Math.cos(sh.facing) * hand;
      const spots = [[0, 0.93 * h, 0], [0, 0.72 * h, 0], [0, 0.52 * h, 0], [0.3, 0.9 * h, 0.3]];
      for (let k = 0; k < 4; k++) {
        _pt.x = sh.x + rx * spots[k][0]; _pt.y = sh.y + spots[k][1]; _pt.z = sh.z + rz * spots[k][2];
        project(pos, look, fov, aspect, _pt, _pc);
        pts[k * 3] = _pc.x; pts[k * 3 + 1] = _pc.y; pts[k * 3 + 2] = _pc.depth;
      }
      share = h / (2 * Math.max(1, pts[5]) * tan);
      count = 4;
    }
    project(pos, look, fov, aspect, shot.ball, _pc);
    pts[12] = _pc.x; pts[13] = _pc.y; pts[14] = _pc.depth;
    if (_pc.depth <= 0.2 || Math.abs(_pc.x) > 0.97 || Math.abs(_pc.y) > 0.97) out.ballOut++; // too near the seat for the lens to follow
    let mask = 0; // bit k: point k is hidden
    // Outside the picture is hidden too, once the shooter has the ball (before that the picture may be about the pass).
    if (sh && Math.hypot(shot.ball.x - sh.x, shot.ball.z - sh.z) < 1.5) {
      for (let k = 0; k < 4; k++) if (pts[k * 3 + 2] <= 0.2 || Math.abs(pts[k * 3]) > 1 || Math.abs(pts[k * 3 + 1]) > 1) mask |= 1 << k;
    }
    let bulk = 0;
    let backs = 0;
    let giant = false;
    for (let i = 0; i < shot.players.length; i++) {
      const q = shot.players[i];
      _pt.x = q.x; _pt.z = q.z;
      _pt.y = q.y + 0.1;
      project(pos, look, fov, aspect, _pt, _pa);
      _pt.y = q.top - BODY_RADIUS * 0.6; // the round end of the capsule is a head, not a pair of shoulders
      project(pos, look, fov, aspect, _pt, _pb);
      const depth = (_pa.depth + _pb.depth) / 2;
      if (depth <= 0.3) continue; // behind the lens
      const r = BODY_RADIUS / (depth * tan);
      if (i !== shooterId) {
        for (let k = 0; k < count; k++) {
          if (!(mask & (1 << k)) && depth < pts[k * 3 + 2] - 0.35 && covers(pts[k * 3], pts[k * 3 + 1], _pa, _pb, r, aspect)) mask |= 1 << k;
        }
        // Somebody nearer than the shooter and larger in the picture: a back across the foreground.
        if (sh && depth < pts[5] - 1 && Math.min(Math.abs(_pa.x), Math.abs(_pb.x)) < 1 + r / aspect && Math.max(_pa.y, _pb.y) > -1 && Math.min(_pa.y, _pb.y) < 1) {
          const size = (q.top - q.y) / (2 * depth * tan);
          bulk += clamp(size / Math.max(0.2, share) - 1.2, 0, 1);
          if (size > 1) giant = true; // taller than the picture: a wall of jersey at its edge
          // ...and cut by the bottom edge above the knees: a back along the edge, not a player.
          // (what shows of it is at least a tenth of the picture high: the top of a head is not counted)
          if (_pa.y < -1 && _pb.y > -0.8 && Math.abs(_pb.x) < 0.95 && (_pb.y + 1) < 0.75 * (_pb.y - _pa.y)) backs++;
        }
      }
      // The ball in flight behind a body (the shooter's own as long as the ball is near the hand does not count).
      if (flying && !(mask & 16) && depth < pts[14] - 0.35 && (i !== shooterId || Math.hypot(shot.ball.x - q.x, shot.ball.z - q.z) > 1.2) && covers(pts[12], pts[13], _pa, _pb, r * 0.8, aspect)) mask |= 16;
    }
    out.bulk += Math.min(2, bulk);
    if (giant) out.giant++;
    if (before) out.edge += Math.min(1, backs / 2);
    if (before) {
      const lost = (mask & 1) || ((mask >> 1 & 1) + (mask >> 2 & 1) + (mask >> 3 & 1)) >= 2;
      const w = shot.time > releaseTime - 0.45 ? 2 : 1; // the wind-up and the throw are what the replay is for
      out.before++;
      weight += w;
      if (lost) { out.hidden++; weighted += w; }
      if (shot.time < start + 0.75) { early++; if (lost) earlyHidden++; }
    } else if (flying) {
      after++;
      if (mask & 16) afterHidden++;
    }
  }
  out.hiddenShare = weight ? weighted / weight : 0;
  out.opening = early ? earlyHidden / early : 0;
  out.bulk = shots.length ? out.bulk / shots.length : 0;
  out.giant = shots.length ? out.giant / shots.length : 0;
  out.edge = out.before ? out.edge / out.before : 0;
  out.ballHidden = after ? afterHidden / after : 0;
  return out;
}

/**
 * Chooses the camera of a goal replay. With `shots` (the normal case) every seat is judged on the
 * picture it will show over the whole replay: the shooter visible from the first picture to the
 * release, the ball visible to the net, nobody large in the foreground, the low sun out of the
 * lens. Without them, on where everybody stood at the release only.
 * @param {object} o
 * @param {object} o.anchors venue.anchors
 * @param {{x: number, y: number, z: number}} o.sun direction towards the sun
 * @param {number} o.side +1 | -1: the goal at x = side * 20
 * @param {{x: number, z: number}} o.shooter where the shot was released
 * @param {{x: number, z: number}[]} o.players the 14 players at the release
 * @param {number} [o.shooterId] index in players to ignore in the visibility test
 * @param {number} [o.variety] rotates the preference between equally good cameras
 * @param {{x: number, y: number, z: number}[]} [o.path] where the ball goes during the replay: the
 *        sun rule then holds for everything the camera will follow, not only for the shot
 * @param {object[]} [o.shots] the pictures of the replay (replay.js, replayShots)
 * @param {number} [o.releaseTime] tape time of the release (with shots)
 * @param {'R'|'L'} [o.shooterHand]
 * @param {number} [o.aspect] width / height of the picture @param {number} [o.viewHeight] CSS pixels
 * @param {string} [o.previous] name of the seat of the replay before this one: its place is left to
 *        another place that shows the shot nearly as well (REPLAY_NEARLY)
 * @returns {{name: string, x: number, y: number, z: number, score: number, sunDeg: number, view: ?object, seats: {name: string, score: number, x: number, y: number, z: number, hidden: number}[]}}
 *          seats: every seat that was judged, where it stands, its score and the share of the pictures up to the release on which it hides the shooter
 */
export function chooseReplayCamera({ anchors, sun, side, shooter, players, shooterId = -1, variety = 0, path = null, shots = null, releaseTime = 0, shooterHand = 'R', aspect = 16 / 9, viewHeight = 720, previous = '' }) {
  let best = null;
  const last = seatPlace(previous);
  const seats = [];
  const judgedSeats = [];
  const judged = !!(shots && shots.length > 4 && shooterId >= 0);
  let runUp = 0;
  if (judged) for (const shot of shots) if (shot.time <= releaseTime) runUp = Math.max(runUp, 20 - side * shot.players[shooterId].x, 20 - side * shot.ball.x);
  replaySeats({ anchors, side, shooter, runUp }).forEach((c, i) => {
    let deg = sunAngle(c.at, c.target, sun);
    if (path) {
      for (const p of path) {
        // Closer than this the camera looks past the ball, down at the floor (see replay()).
        if (Math.hypot(p.x - c.at.x, p.z - c.at.z) < REPLAY_NEAR) continue;
        deg = Math.min(deg, sunAngle(c.at, { x: p.x, y: clamp(p.y, 0.6, 2.4), z: p.z }, sun));
      }
    }
    let score = c.base;
    let view = null;
    let nearest = 99;
    if (judged) {
      view = judgeReplaySeat({ at: c.at, shots, shooterId, shooterHand, releaseTime, anchors, sun, aspect, viewHeight });
      deg = Math.min(deg, view.sunDeg);
      // A hidden shooter is the worst a replay can do, and worst of all in its first second.
      // (A glimpse lost here and there is not worth a worse seat: the first few per cent are free.)
      score -= 2.2 * Math.max(0, view.hiddenShare - 0.04) + 0.8 * Math.max(0, view.opening - 0.1) + 0.6 * clamp(view.bulk - 0.1, 0, 1) + 0.5 * Math.max(0, view.ballHidden - 0.05);
      score -= EDGE_WEIGHT * Math.max(0, view.edge - 0.15); // a row of backs along the bottom edge
      score -= 1.2 * clamp(view.giant * 4, 0, 1); // one body that fills the height of the picture, for a quarter of the replay: as bad as hiding half of it
      if (view.ballOut) score -= 1 + 3 * view.ballOut / view.shots; // a replay never loses the ball
      // Nor looks down on its subject: such a seat is refused, it is taken only if every seat breaks the bound.
      if (view.steep > REPLAY_STEEP) score -= REFUSED + (view.steep - REPLAY_STEEP) * 0.05;
      // Nobody may walk through the lens at any moment of the replay.
      for (let n = 0; n < shots.length; n += 3) for (const p of shots[n].players) nearest = Math.min(nearest, Math.hypot(p.x - c.at.x, Math.max(0, c.at.y - p.top), p.z - c.at.z));
    } else {
      let blocked = 0;
      for (let k = 0; k < players.length; k++) {
        const p = players[k];
        nearest = Math.min(nearest, Math.hypot(p.x - c.at.x, p.z - c.at.z));
        if (k === shooterId) continue;
        const s = segmentDistance(p.x, p.z, c.at.x, c.at.z, shooter.x, shooter.z);
        // A body between the lens and the shooter hides the action unless the camera is high.
        if (s.t > 0.08 && s.t < 0.94 && s.d < 1.0 && c.at.y < 2.8) blocked += (s.t < 0.4 ? 1 : 0.6) * (s.d < 0.5 ? 1 : 0.6);
      }
      score -= blocked * 0.3;
    }
    if (deg < 38) score -= (38 - deg) * 0.08; // back-lit: strongly discouraged
    if (nearest < 2.2) score -= (2.2 - nearest) * 0.9; // somebody right in front of the lens
    if ((variety + i) % 3 === 0) score += judged ? 0.1 : 0.12; // goals in a row are not all shown from the same seat
    const seat = { name: c.name, x: c.at.x, y: c.at.y, z: c.at.z, score, sunDeg: deg, view, seats };
    seats.push({ name: c.name, score, x: c.at.x, y: c.at.y, z: c.at.z, hidden: view ? view.hiddenShare : 0, view, sunDeg: deg, nearest });
    judgedSeats.push(seat);
    if (!best || score > best.score) best = seat;
  });
  // Two replays in a row from the same place look like the same replay: the best of the other
  // places takes this one, if it shows the shot nearly as well.
  if (best && last && seatPlace(best.name) === last) {
    let other = null;
    for (const seat of judgedSeats) {
      if (seatPlace(seat.name) === last || seat.score < best.score - REPLAY_NEARLY.score) continue;
      if (seat.view && seat.view.hiddenShare > best.view.hiddenShare + REPLAY_NEARLY.hidden) continue;
      if (!other || seat.score > other.score) other = seat;
    }
    if (other) return other;
  }
  return best;
}

const _group = { x: 0, y: 1.1, z: 0, vx: 0, vy: 0, vz: 0, holder: -1 };
const _view = { ball: null, dir: 0, ends: 0, wide: 1, soft: false, subject: null, players: null, frame: null, star: null };

/**
 * What the broadcast camera follows in a snapshot: the ball, except when the ball says nothing.
 * After a goal the ball lies in the net and the picture belongs to the scorer; at half-time the
 * ball is dead wherever it stopped (or already back on the centre spot) and the picture belongs to
 * the players, seen from further back.
 * @param {object} snap the Snapshot shown
 * @param {number} [scorer] id of the player who has just scored, -1 otherwise
 * @returns {{ball: object, dir: number, ends: number, wide: number, soft: boolean}} the view for director.update (the same object every time)
 */
export function broadcastView(snap, scorer = -1) {
  const m = snap.match;
  _view.ball = snap.ball;
  _view.dir = m.possession >= 0 ? m.dir[m.possession] : 0;
  _view.ends = m.mode === 'match' ? m.dir[0] : 0; // which way the home team plays: it changes at half-time
  _view.wide = 1;
  _view.soft = false;
  _view.subject = null; // the caller's own additions (result scene) do not outlive the frame
  _view.players = null;
  _view.frame = null;
  _view.star = null;
  if (m.phase === 'goal' && scorer >= 0 && snap.players[scorer]) {
    const p = snap.players[scorer];
    _group.x = p.x; _group.z = p.z; _group.vx = p.vx; _group.vz = p.vz; _group.holder = p.id;
    _view.ball = _group;
    _view.dir = 0;
  } else if (m.phase === 'halfTime') {
    let x = 0;
    let z = 0;
    let n = 0;
    for (let i = 0; i < snap.players.length; i++) if (i % 7) { x += snap.players[i].x; z += snap.players[i].z; n++; } // the 12 court players
    _group.x = x / (n || 1); _group.z = z / (n || 1); _group.vx = 0; _group.vz = 0; _group.holder = 0;
    _view.ball = _group;
    _view.dir = 0;
    _view.wide = 1.5;
    _view.soft = true;
  }
  return _view;
}

/**
 * Who the result scene shows beside the invitation card: the court player of the winning team who
 * stands at the front of the group on the stand side (where the camera is), with team-mates close
 * and nobody right in front.
 * @param {{x: number, z: number}[]} players the 14 players
 * @param {number} first id of the first court player of the team (1 or 8)
 * @returns {number} a player id
 */
export function resultStar(players, first) {
  let cx = 0;
  let cz = 0;
  for (let i = first; i < first + 6; i++) { cx += players[i].x / 6; cz += players[i].z / 6; }
  let best = first;
  let bestScore = -1e9;
  for (let i = first; i < first + 6; i++) {
    const p = players[i];
    let d1 = 99; // the two nearest team-mates
    let d2 = 99;
    for (let j = first; j < first + 6; j++) {
      if (j === i) continue;
      const d = Math.hypot(players[j].x - p.x, players[j].z - p.z);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    let inFront = 0; // bodies between this player and the stand
    for (let j = 0; j < players.length; j++) {
      const q = players[j];
      if (j !== i && q.z > p.z + 0.3 && q.z < p.z + 6 && Math.abs(q.x - p.x) < 1.1) inFront++;
    }
    // about 2 m in front of the middle of the group, not alone, not hidden, and on the court
    const score = -Math.hypot(p.x - cx, p.z - (cz + 2)) - 0.35 * (Math.min(d1, 6) + Math.min(d2, 6)) - 3 * inFront
      - 2 * Math.max(0, Math.abs(p.x) - 17) - 2 * Math.max(0, p.z - 7.5);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

/**
 * @param {object} o
 * @param {object} o.camera a PerspectiveCamera (or anything shaped like one)
 * @param {object} o.anchors venue.anchors
 * @param {{x: number, y: number, z: number}} o.sun direction towards the sun
 */
export function createDirector({ camera, anchors, sun }) {
  const A = anchors;
  const pos = { x: A.tv.x, y: A.tv.y, z: A.tv.z };
  const look = { x: 4, y: 1, z: -3 };
  const focus = { x: 0, z: 0, y: 1 }; // damped point of interest of the broadcast camera
  const play = { pos: { x: A.tv.x, y: A.tv.y, z: A.tv.z }, look: { x: 0, y: 1, z: 0 } }; // last gameplay pose (stick axes)
  const basis = { rx: 1, rz: 0, fx: 0, fz: -1 };
  const ndc = { x: 0, y: 0, depth: 0 };
  let fov = 40;
  let aspect = 16 / 9;
  let viewHeight = 720;
  let mode = 'menu';
  let params = {};
  let clock = 0; // seconds in the current mode
  let cut = true;
  let shot = 0; // seconds since the picture last cut
  let lookName = 'court';
  let focusDistance = 20;
  let wideNow = 1; // damped opening of the broadcast lens asked by the view (breaks in play)
  let ends = 0; // the way the home team was playing in the last broadcast picture

  /** Share of the picture height taken by a player standing at the point of interest. */
  function playerShare() {
    const phone = viewHeight < 520 || aspect > 2;
    return phone ? 0.245 : 0.205;
  }

  function setBasis() {
    let fx = play.look.x - play.pos.x;
    let fz = play.look.z - play.pos.z;
    const l = Math.hypot(fx, fz) || 1;
    fx /= l; fz /= l;
    basis.fx = fx; basis.fz = fz;
    basis.rx = -fz; basis.rz = fx;
  }

  function broadcast(dt, view) {
    const b = view.ball;
    const dir = view.dir || 0;
    // The teams change ends during the break: everybody is somewhere else from one tick to the
    // next. That is a cut, not a pan across half the court.
    if (view.ends && ends && view.ends !== ends) { cut = true; shot = 0; }
    if (view.ends) ends = view.ends;
    const free = b.holder === undefined || b.holder < 0;
    let tx = b.x + dir * 2.4 + (free ? clamp(b.vx * 0.22, -3, 3) : 0);
    let tz = b.z * 0.82 + (free ? clamp(b.vz * 0.15, -1.5, 1.5) : 0);
    tx = clamp(tx, -17.2, 17.2);
    tz = clamp(tz, -7, 6.5);
    if (cut) { focus.x = tx; focus.z = tz; focus.y = 1; } else {
      focus.x += (tx - focus.x) * damp(dt, 0.42);
      focus.z += (tz - focus.z) * damp(dt, 0.6);
    }
    const share = playerShare();
    const wideWant = clamp(view.wide || 1, 1, 1.5);
    wideNow = cut ? wideWant : wideNow + (wideWant - wideNow) * damp(dt, 0.7);
    let widen = 1; // a high lob opens the lens instead of leaving through the top of the picture
    const aim = () => {
      pos.x = clamp(focus.x * 0.5, -9, 9);
      pos.y = A.tv.y;
      pos.z = A.tv.z;
      look.x = focus.x;
      look.y = 1.0 + Math.max(0, b.y - 2.6) * 0.4;
      look.z = focus.z;
      const dist = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
      fov = Math.min(BROADCAST_WIDE, clamp(2 * Math.atan(1.8 / (2 * share * dist)) / DEG, 16, 40) * widen * wideNow);
      focusDistance = dist;
    };
    for (let pass = 0; pass < 4; pass++) {
      aim();
      if (view.soft) break; // a group of players, not the ball: the damped pan is enough
      // The ball is never lost: when it nears the edge of the frame the point of interest jumps after it.
      project(pos, look, fov, aspect, b, ndc);
      const ox = Math.abs(ndc.x) - 0.7;
      const oy = Math.max(ndc.y - 0.62, -0.72 - ndc.y);
      if (ox <= 0 && oy <= 0) break;
      // (In proportion to how far out it is: a ball that lingers at the edge, dead behind a goal line,
      // is not fought over by this rule and the damping above, a metre one way and back on every frame.)
      if (ox > 0) focus.x = clamp(lerp(focus.x, b.x, clamp(ox * 1.6, 0, 1)), -18.5, 18.5);
      if (oy > 0 && ndc.y > 0 && b.y > 2.4) widen = Math.min(1.5, widen * (1 + oy * 0.7));
      else if (oy > 0) focus.z = clamp(focus.z + clamp((b.z - focus.z) * clamp(oy * 1.6, 0, 1), -0.14, 0.14), -9, 9.5);
    }
    if (!view.soft) {
      // Whatever the pan and the opening above could not do within this frame (a lob thrown to the
      // roof, a dead ball rolling out under the stand, a restart in a corner), the lens does at
      // once, and past its widest the camera turns: the ball is in the picture on every frame.
      aim();
      for (let pass = 0; pass < 5; pass++) {
        project(pos, look, fov, aspect, b, ndc);
        const out = ndc.depth > 0.2 ? Math.max(Math.abs(ndc.x), Math.abs(ndc.y)) / BROADCAST_EDGE : 9;
        if (out <= 1) break;
        const need = out < 9 ? 2 * Math.atan(Math.tan(fov * DEG / 2) * out * 1.01) / DEG : 999;
        if (need <= BROADCAST_WIDE) { fov = need; break; }
        fov = BROADCAST_WIDE;
        look.x += (b.x - look.x) * 0.5;
        look.y += (b.y - look.y) * 0.5;
        look.z += (b.z - look.z) * 0.5;
        focusDistance = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
      }
    }
    play.pos.x = pos.x; play.pos.y = pos.y; play.pos.z = pos.z;
    play.look.x = look.x; play.look.y = look.y; play.look.z = look.z;
    setBasis();
  }

  function penalty(dt, view) {
    // Both roles are watched from behind the thrower, off to one side: the goal, the keeper and the
    // thrower all stay readable, the low sun is behind the camera, and "left" on the stick is left on
    // the screen for the keeper too. (A view through the net from behind the goal was tried: the
    // keeper hides the thrower and the net veils everything.) The side changes with the role, so the
    // cut tells the player that the job has changed.
    const side = params.side || -1;
    const keeper = params.role === 'keeper';
    // The throwers walk in from their team's side of the centre line (team 0 from z > 0 in this
    // presentation): the camera stands on the other side, so nobody walks through the lens.
    const lateral = (keeper ? -1 : 1) * side;
    const phone = viewHeight < 520 || aspect > 2;
    // Behind the 7 m line and to the side, at the place the simulation keeps clear (PENALTY_VIEW in
    // sim/penalties.js: whoever has nothing to do in the foreground walks around it). 3.4 m up: the
    // players who walk to and from the line pass under the lens, not through it.
    pos.x = side * PENALTY_VIEW.x; pos.y = 3.4; pos.z = lateral * PENALTY_VIEW.z;
    look.x = side * 20; look.y = 0;
    const base = -lateral * 0.45;
    if (cut) look.z = base;
    fov = phone ? 26 : 31;
    const b = view && view.ball;
    if (b && !cut) {
      // A slight glance after the ball keeps the throw alive without losing the goal.
      const k = damp(dt, 0.25);
      const gz = base + clamp(b.z * 0.2, -0.45, 0.45);
      look.z += (gz - look.z) * k;
    }
    focusDistance = Math.hypot(look.x - pos.x, look.z - pos.z);
    play.pos.x = pos.x; play.pos.y = pos.y; play.pos.z = pos.z;
    play.look.x = look.x; play.look.y = look.y; play.look.z = look.z;
    setBasis();
  }

  function intro(dt, view) {
    const t = clock;
    if (t < INTRO.bay) {
      // From over the bay towards the court.
      const k = smooth(t / INTRO.bay);
      pos.x = lerp(A.flyStart.x, A.scenic.x, k * 0.4);
      pos.y = lerp(A.flyStart.y, A.scenic.y, k * 0.4);
      pos.z = lerp(A.flyStart.z, A.scenic.z, k * 0.4);
      look.x = 2; look.y = 3; look.z = -2;
      fov = lerp(30, 27, k);
    } else if (t < INTRO.bay + INTRO.floor) {
      // On the floor, along the court, the bay behind the players.
      const k = smooth((t - INTRO.bay) / INTRO.floor);
      pos.x = lerp(A.seaView.x, A.seaView.x - 2.5, k);
      pos.y = A.seaView.y;
      pos.z = A.seaView.z;
      look.x = lerp(-24, -30, k); look.y = 1.35; look.z = -40;
      fov = 36;
    } else {
      // The broadcast platform: wide, then closing in on the throw-off.
      const k = smooth((t - INTRO.bay - INTRO.floor) / INTRO.settle);
      const wasCut = cut;
      cut = true;
      broadcast(0, view);
      cut = wasCut;
      fov = lerp(Math.min(44, fov * 1.7), fov, k);
    }
    focusDistance = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
  }

  function replay(dt, view) {
    const at = params.at || A.goalRight;
    const s = (view && view.subject) || (view && view.ball) || look;
    pos.x = at.x; pos.y = at.y; pos.z = at.z;
    // Never look down at one's own feet: the target stays at least REPLAY_NEAR away on the ground (a
    // ball that ends in the net under a camera behind the goal is watched over the goal mouth).
    let sx = s.x;
    let sz = s.z;
    const gd = Math.hypot(sx - pos.x, sz - pos.z);
    if (gd < REPLAY_NEAR) {
      const cx = -pos.x;
      const cz = -pos.z;
      const cl = Math.hypot(cx, cz) || 1; // towards the centre of the court
      const push = REPLAY_NEAR - gd;
      sx += (cx / cl) * push;
      sz += (cz / cl) * push;
    }
    const k = cut ? 1 : damp(dt, params.lag || 0.16);
    look.x += (sx - look.x) * k;
    look.y += (clamp(s.y, 0.6, 2.4) - look.y) * k;
    look.z += (sz - look.z) * k;
    levelOut();
    // A long lens, about 4.5 m of height in the frame at the ball (a little more on phones). The
    // distance is the one to the ball itself: a ball that comes to the camera opens the lens, so
    // the shot is followed all the way into the net.
    const dist = Math.hypot(s.x - pos.x, clamp(s.y, 0.6, 2.4) - pos.y, s.z - pos.z);
    const want = clamp(2 * Math.atan((aspect > 2 ? 2.0 : 2.3) / Math.max(2.5, dist)) / DEG, 13, REPLAY_WIDE);
    fov = cut ? want : fov + (want - fov) * damp(dt, 0.5);
    // The ball is never lost: whatever the damping does, it stays inside the picture, above the
    // "skip" button. First the lens opens; if the widest lens is not enough the camera turns.
    for (let pass = 0; pass < 6; pass++) {
      project(pos, look, fov, aspect, s, ndc);
      const out = ndc.depth > 0.2 ? Math.max(Math.abs(ndc.x) / 0.8, -ndc.y / 0.66, ndc.y / 0.84) : 9;
      if (out <= 1) break;
      const need = out < 9 ? 2 * Math.atan(Math.tan(fov * DEG / 2) * out) / DEG : 999;
      if (need <= REPLAY_WIDE) { fov = need; break; }
      fov = REPLAY_WIDE;
      look.x += (s.x - look.x) * 0.4;
      look.y += (clamp(s.y, 0.3, 2.6) - look.y) * 0.4;
      look.z += (s.z - look.z) * 0.4;
      // ...but never to look down on it from above: a ball right under the seat is a seat to refuse
      // (the seat judge counts the ball as lost there), not a picture of the floor to show.
      levelOut();
    }
    focusDistance = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
  }

  /** Holds the lens of a replay at REPLAY_STEEP degrees down at most: the point looked at moves away along the ground. */
  function levelOut() {
    const reach = (pos.y - look.y) / TAN_STEEP;
    let dx = look.x - pos.x;
    let dz = look.z - pos.z;
    let g = Math.hypot(dx, dz);
    if (g >= reach) return;
    if (g < 0.05) { dx = -pos.x; dz = -pos.z; g = Math.hypot(dx, dz) || 1; if (g === 1 && !dx && !dz) dx = 1; } // straight down: towards the centre of the court
    look.x = pos.x + (dx / g) * reach;
    look.z = pos.z + (dz / g) * reach;
  }

  function result(dt, view) {
    const c = (view && view.subject) || { x: 0, y: 1.2, z: 0 };
    const centre = { x: clamp(c.x, -12, 12), z: clamp(c.z, -4, 3) };
    // A slow arc on the stand side of the court, where nothing stands near the lens.
    const a = 0.5 * Math.PI + Math.sin(clock * 0.16) * 0.85; // angle from +X, around +Z
    const r = 10.5;
    pos.x = clamp(centre.x + Math.cos(a) * r, -20, 20);
    pos.z = Math.min(11.2, centre.z + Math.sin(a) * r);
    // Somebody celebrating right in front of the lens: the camera rises above the heads.
    let nearest = 99;
    if (view.players) for (const p of view.players) nearest = Math.min(nearest, Math.hypot(p.x - pos.x, p.z - pos.z));
    const height = A.result.y + clamp((4.5 - nearest) * 0.55, 0, 1.7);
    pos.y = cut ? height : pos.y + (height - pos.y) * damp(dt, 0.7);
    // Once the result screen is up, its text and its invitation card cover the picture except for
    // a band left of the card (view.frame.x, in -1..1 across the picture). The camera then shows
    // one of the winners there, large, instead of the whole group behind the card.
    const frame = view.frame && view.star ? view.frame : null;
    let tx = centre.x;
    let ty = 1.25;
    let tz = centre.z;
    let want = aspect > 2 ? 30 : 34;
    if (frame) {
      const s = view.star;
      const fx = s.x - pos.x;
      const fz = s.z - pos.z;
      const dist = Math.hypot(fx, fz) || 1;
      // A standing player takes this share of the picture height: what the band is wide enough for.
      const share = clamp(0.215 * aspect, 0.34, 0.48);
      want = clamp(2 * Math.atan(1.8 / (2 * share * Math.hypot(dist, pos.y - 1))) / DEG, 12, 50);
      fov = cut ? want : fov + (want - fov) * damp(dt, 0.9);
      // Looking past the player, to the right, puts the player left of the middle.
      const tan = clamp(-frame.x, -0.6, 0.6) * Math.tan(fov * DEG / 2) * aspect;
      const cos = 1 / Math.hypot(1, tan);
      const sin = tan * cos;
      tx = pos.x + (fx * cos - fz * sin);
      tz = pos.z + (fz * cos + fx * sin);
      ty = 0.98;
    }
    const k = cut ? 1 : damp(dt, 0.8);
    look.x += (tx - look.x) * k;
    look.y += (ty - look.y) * k;
    look.z += (tz - look.z) * k;
    if (!frame) fov = cut ? want : fov + (want - fov) * damp(dt, 0.9);
    focusDistance = Math.hypot(look.x - pos.x, look.z - pos.z);
  }

  function menu() {
    const a = clock * 0.05;
    pos.x = Math.sin(a) * 6;
    pos.y = A.tv.y;
    pos.z = A.tv.z;
    look.x = Math.sin(a) * 2 + 3; look.y = 1.2; look.z = -4;
    fov = 40;
    focusDistance = 22;
  }

  function fixed(dt, view) {
    const p = params;
    if (p.at) { pos.x = p.at.x; pos.y = p.at.y; pos.z = p.at.z; }
    if (p.look) { look.x = p.look.x; look.y = p.look.y; look.z = p.look.z; } else if (view && view.ball) {
      // no target given: follow the ball
      look.x = view.ball.x; look.y = clamp(view.ball.y, 0.9, 2.2); look.z = view.ball.z;
    }
    if (p.fov) fov = p.fov;
    focusDistance = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
  }

  const director = {
    get mode() { return mode; },
    /** 'court' or 'silhouette': the exposure preset the picture needs. */
    get look() { return lookName; },
    get fov() { return fov; },
    get focusDistance() { return focusDistance; },
    get position() { return pos; },
    get target() { return look; },
    /** Seconds since the picture last cut: a new mode, a cut of the intro, the change of ends. */
    get sinceCut() { return shot; },
    /** True once the intro has played to its end. */
    get introDone() { return mode !== 'intro' || clock >= INTRO_TOTAL; },
    /** True while the intro shows its last cut (the broadcast platform): the match may start. */
    get introOnCourt() { return mode !== 'intro' || clock >= INTRO.bay + INTRO.floor; },

    /** @param {number} width CSS pixels @param {number} height CSS pixels */
    setViewport(width, height) {
      viewHeight = Math.max(1, height);
      aspect = Math.max(0.2, width / viewHeight);
    },

    /**
     * Changes the mode with a cut.
     * @param {'menu'|'intro'|'broadcast'|'penalty'|'replay'|'result'|'fixed'} name
     * @param {object} [options] penalty: { role, side }; replay: { at, lag }; fixed: { at, look, fov }
     */
    setMode(name, options = {}) {
      mode = name;
      params = options;
      clock = 0;
      cut = true;
    },

    /** Jumps to the last cut of the intro. */
    skipIntro() { if (mode === 'intro' && clock < INTRO.bay + INTRO.floor) { clock = INTRO.bay + INTRO.floor; cut = true; } },

    /** The next update places the camera without damping. */
    cut() { cut = true; },

    /**
     * Ground directions of "screen right" (rx, rz) and "screen up" (fx, fz) for the gameplay camera,
     * used to turn the stick into world axes. Unchanged while a replay or the intro is shown.
     */
    basis() { return basis; },

    /** Where a world point falls in the current frame (x, y in -1..1 when visible). */
    project(point, out) { return project(pos, look, fov, aspect, point, out); },

    /**
     * @param {number} dt seconds
     * @param {{ball?: object, dir?: number, subject?: {x: number, y: number, z: number}, wide?: number}} [view]
     *        ball: the BallSnap shown (or whatever the broadcast camera must follow instead);
     *        dir: attack direction (+1, -1, 0) of the team in possession;
     *        ends: attack direction of the home team (a change of it is a change of ends: the camera cuts);
     *        subject: what a replay or the result orbit looks at;
     *        wide: opens the broadcast lens by this factor (1 to 1.5), for the breaks in play;
     *        soft: what is followed is not the ball (a group of players): pan to it, never jump;
     *        frame: { x } where the result scene has room for a player, -1 (left edge) to 1 (right edge);
     *        star: { x, z } the player shown there
     */
    update(dt, view = {}) {
      const step = Math.max(0, dt);
      const part = mode === 'intro' ? introPart(clock) : -1;
      shot = cut ? 0 : shot + step;
      clock += step;
      if (part >= 0 && introPart(clock) !== part) shot = 0;
      if (mode === 'broadcast') { if (view.ball) broadcast(dt, view); } else if (mode === 'intro') intro(dt, view.ball ? view : { ball: { x: 0, y: 0.1, z: 0, vx: 0, vz: 0, holder: -1 }, dir: 0 });
      else if (mode === 'penalty') penalty(dt, view);
      else if (mode === 'replay') replay(dt, view);
      else if (mode === 'result') result(dt, view);
      else if (mode === 'fixed') fixed(dt, view);
      else menu();
      cut = false;
      lookName = sunAngle(pos, look, sun) < 22 ? 'silhouette' : 'court';
      camera.position.set(pos.x, pos.y, pos.z);
      camera.lookAt(look.x, look.y, look.z);
      if (Math.abs(camera.fov - fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    },
  };
  return director;
}
