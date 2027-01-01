// Camera director: decides where the one camera of the game stands, what it looks at and how wide.
// It drives any object shaped like a THREE.PerspectiveCamera (position.set, lookAt, fov,
// updateProjectionMatrix) and imports nothing, so its rules are unit-tested in Node.
//
// Modes: menu (slow drift over the court), intro (three cuts: the bay, the court from the floor, the
// broadcast platform), broadcast (the gameplay camera: damped follow that looks ahead of the attack),
// penalty (behind the thrower, for both roles), replay (a position chosen by rules, long lens on
// the ball), result (slow arc around the winners, then one of them beside the invitation card), fixed
// (debug and posters).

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

/** Durations of the intro cuts, seconds. */
export const INTRO = Object.freeze({ bay: 2.4, floor: 1.8, settle: 1.3 }); // 5.5 s in all: the line-up is a glance, not a wait
export const INTRO_TOTAL = INTRO.bay + INTRO.floor + INTRO.settle;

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
 * The seats a goal replay can be filmed from, best first when nothing speaks against them.
 * @param {object} o
 * @param {object} o.anchors venue.anchors
 * @param {number} o.side +1 | -1: the goal at x = side * 20
 * @param {{x: number, z: number}} o.shooter where the shot was released
 * @returns {{name: string, at: {x: number, y: number, z: number}, target: object, base: number}[]}
 */
export function replaySeats({ anchors, side, shooter }) {
  const A = anchors;
  const goal = { x: side * 20, y: 1.2, z: 0 };
  const mid = { x: (shooter.x + goal.x) / 2, y: 1.3, z: shooter.z / 2 };
  // Lateral offset of the low cameras: on the side of the court the shooter is not on.
  const lat = shooter.z > 0 ? -1 : 1;
  return [
    { name: 'behindGoal', at: side > 0 ? A.goalRight : A.goalLeft, target: { x: shooter.x, y: 1.4, z: shooter.z }, base: 1.0 },
    { name: 'cornerStand', at: side > 0 ? A.cornerNW : A.cornerNE, target: mid, base: 0.95 },
    { name: 'lowSide', at: { x: shooter.x - side * 1.5, y: 1.25, z: clamp(shooter.z + lat * 7.5, -11, 11) }, target: mid, base: 0.95 },
    { name: 'cornerSea', at: side > 0 ? A.cornerSW : A.cornerSE, target: mid, base: 0.85 },
    { name: 'touchLine', at: { x: clamp(mid.x, -14, 14), y: A.tvLow.y, z: A.tvLow.z }, target: mid, base: 0.8 },
  ].filter((c) => c.at);
}

/**
 * Chooses the camera of a goal replay by rules: the subject must be visible (nobody standing in the
 * line of sight), nothing may be close to the lens, and the camera must not look towards the low sun.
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
 * @returns {{name: string, x: number, y: number, z: number, score: number, sunDeg: number}}
 */
export function chooseReplayCamera({ anchors, sun, side, shooter, players, shooterId = -1, variety = 0, path = null }) {
  let best = null;
  replaySeats({ anchors, side, shooter }).forEach((c, i) => {
    let deg = sunAngle(c.at, c.target, sun);
    if (path) {
      for (const p of path) {
        // Closer than this the camera looks past the ball, down at the floor (see replay()).
        if (Math.hypot(p.x - c.at.x, p.z - c.at.z) < REPLAY_NEAR) continue;
        deg = Math.min(deg, sunAngle(c.at, { x: p.x, y: clamp(p.y, 0.6, 2.4), z: p.z }, sun));
      }
    }
    let score = c.base;
    if (deg < 38) score -= (38 - deg) * 0.08; // back-lit: strongly discouraged
    let nearest = 99;
    let blocked = 0;
    for (let k = 0; k < players.length; k++) {
      const p = players[k];
      const dc = Math.hypot(p.x - c.at.x, p.z - c.at.z);
      if (dc < nearest) nearest = dc;
      if (k === shooterId) continue;
      const s = segmentDistance(p.x, p.z, c.at.x, c.at.z, shooter.x, shooter.z);
      // A body between the lens and the shooter hides the action unless the camera is high.
      if (s.t > 0.08 && s.t < 0.94 && s.d < 1.0 && c.at.y < 2.8) blocked += (s.t < 0.4 ? 1 : 0.6) * (s.d < 0.5 ? 1 : 0.6);
    }
    if (nearest < 2.2) score -= (2.2 - nearest) * 0.9; // somebody right in front of the lens
    score -= blocked * 0.3;
    if ((variety + i) % 3 === 0) score += 0.12; // goals in a row are not all shown from the same seat
    if (!best || score > best.score) best = { name: c.name, x: c.at.x, y: c.at.y, z: c.at.z, score, sunDeg: deg };
  });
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
    if (view.ends && ends && view.ends !== ends) cut = true;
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
    for (let pass = 0; pass < 4; pass++) {
      pos.x = clamp(focus.x * 0.5, -9, 9);
      pos.y = A.tv.y;
      pos.z = A.tv.z;
      look.x = focus.x;
      look.y = 1.0 + Math.max(0, b.y - 2.6) * 0.4;
      look.z = focus.z;
      const dist = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
      fov = Math.min(60, clamp(2 * Math.atan(1.8 / (2 * share * dist)) / DEG, 16, 40) * widen * wideNow);
      focusDistance = dist;
      if (view.soft) break; // a group of players, not the ball: the damped pan is enough
      // The ball is never lost: when it nears the edge of the frame the point of interest jumps after it.
      project(pos, look, fov, aspect, b, ndc);
      const ox = Math.abs(ndc.x) - 0.7;
      const oy = Math.max(ndc.y - 0.62, -0.72 - ndc.y);
      if (ox <= 0 && oy <= 0) break;
      if (ox > 0) focus.x = clamp(lerp(focus.x, b.x, clamp(ox * 1.6, 0.15, 1)), -18.5, 18.5);
      if (oy > 0 && ndc.y > 0 && b.y > 2.4) widen = Math.min(1.5, widen * (1 + oy * 0.7));
      else if (oy > 0) focus.z = clamp(focus.z + clamp((b.z - focus.z) * clamp(oy * 1.6, 0.15, 1), -0.14, 0.14), -9, 8);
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
    // 3.4 m up: the players who walk to and from the line pass under the lens, not through it.
    pos.x = side * 6.2; pos.y = 3.4; pos.z = lateral * 2.9;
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
    }
    focusDistance = Math.hypot(look.x - pos.x, look.y - pos.y, look.z - pos.z);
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
      clock += Math.max(0, dt);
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
