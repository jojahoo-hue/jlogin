// Shared contract between the simulation, the renderer, the HUD and the audio.
// FROZEN FILE: every module codes against it. Extend it only by ADDING fields, never by
// changing the meaning of an existing one.
//
// Units: metres, seconds, kilograms, radians. Y is up, the floor is y = 0.
// The court is centred on the origin: X runs along its length (-20..+20), Z along its width
// (-10..+10). The main TV camera stands on the +Z side and looks towards -Z, so that +X is the
// right of the screen and -Z is "up" on the screen.
// Team 0 is the user's club (home), team 1 the visitors. match.dir[team] is +1 when that team
// attacks the goal at x = +20, and -1 when it attacks the goal at x = -20 (swapped at half-time).

export const COURT = Object.freeze({
  halfLength: 20,
  halfWidth: 10,
  goalHalfWidth: 1.5, // inner width 3 m
  goalHeight: 2.0, // inner height
  postSize: 0.08, // square section of posts and crossbar
  goalDepthBottom: 1.1, // net depth at floor level
  goalDepthTop: 0.8,
  areaRadius: 6, // goal-area line ("zone", 6 m)
  freeThrowRadius: 9, // dashed free-throw line (9 m)
  sevenMetre: 7,
  gkLine: 4, // goalkeeper restraining line
  lineWidth: 0.05,
  goalLineWidth: 0.08,
  runoffSide: 2.0, // clear floor outside the side lines in our venue
  runoffEnd: 3.0, // clear floor behind the goal lines in our venue
});

// Ball presets by category (IHF sizes). radius = circumference / (2 pi).
export const BALLS = Object.freeze({
  M: Object.freeze({ size: 3, radius: 0.094, mass: 0.45 }),
  F: Object.freeze({ size: 2, radius: 0.0875, mass: 0.35 }),
});

export const ROLES = Object.freeze(['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV']);

/** Lower-body / whole-body layer of a player's animation state. */
export const STANCE = Object.freeze({
  FREE: 'free', // normal locomotion: idle, walk, run, back-pedal (derived from velocity vs facing)
  DEFEND: 'defend', // low defensive stance, lateral shuffles, arms spread
  JUMP: 'jump', // airborne (y > 0): jump shot, block, high save
  DIVE: 'dive', // goalkeeper lateral dive or split, body thrown towards (aimX, aimY, aimZ)
  DOWN: 'down', // on the floor after a dive or a fall, getting up while stanceT -> stanceDur
  GK_READY: 'gkReady', // goalkeeper ready position, arms out, on the toes
  CELEBRATE: 'celebrate',
  DEJECTED: 'dejected',
});

/** Upper-body layer of a player's animation state. */
export const ARM = Object.freeze({
  FREE: 'free', // natural arm swing
  CARRY: 'carry', // ball held without dribbling (steps are being counted)
  DRIBBLE: 'dribble', // bouncing the ball, see PlayerSnap.dribblePhase
  WINDUP: 'windup', // throwing arm cocked behind the head, open ended while charging
  THROW: 'throw', // forward swing; the ball leaves the hand at armT = release * armDur
  CATCH: 'catch', // both hands reaching for an incoming ball at (aimX, aimY, aimZ)
  BLOCK: 'block', // both arms raised to block a shot
  // One limb thrown at (aimX, aimY, aimZ): goalkeeper save, steal, interception. The limb is a hand, except for
  // a goalkeeper whose aim is below 0.80 m (for a body of 1.80 m) above the floor: then it is a leg. A court
  // player never reaches with a leg. The limb and its side do not change during a reach (body.js reachInfo).
  REACH: 'reach',
});

/** How the ball is thrown (selects the arm animation and the release point, see body.js). */
export const THROW = Object.freeze({
  OVER: 'over', // overarm: shots, long passes, goalkeeper throws
  SIDE: 'side', // sidearm / hip shot, released low
  PUSH: 'push', // quick short pass
});

export const TIMING = Object.freeze({
  windup: 0.22, // seconds needed to reach the fully cocked position
  throw: Object.freeze({
    over: Object.freeze({ dur: 0.36, release: 0.5 }),
    side: Object.freeze({ dur: 0.32, release: 0.5 }),
    push: Object.freeze({ dur: 0.22, release: 0.45 }),
  }),
  catchLead: 0.18, // arms start reaching this long before the ball arrives
  dribblePeriod: 0.52, // seconds per bounce at jogging pace
});

export const PHASE = Object.freeze({
  INTRO: 'intro', // teams walk to their positions before the first throw-off
  RESTART: 'restart', // dead ball: match.restart describes the pending throw
  PLAY: 'play',
  GOAL: 'goal', // celebration after a goal (a replay may be shown by the presentation layer)
  HALF_TIME: 'halfTime',
  FULL_TIME: 'fullTime',
});

export const RESTART = Object.freeze({
  THROW_OFF: 'throwOff',
  THROW_IN: 'throwIn', // includes the throw-in from the corner
  GOALKEEPER_THROW: 'goalkeeperThrow',
  FREE_THROW: 'freeThrow',
  SEVEN_METRE: 'sevenMetre',
});

export const BALL_STATE = Object.freeze({
  HELD: 'held', // in a player's hand(s) or being dribbled by him or her (ball.holder >= 0)
  FLIGHT: 'flight', // thrown: pass or shot in the air
  LOOSE: 'loose', // free ball rolling or bouncing
  DEAD: 'dead', // play stopped (in the net, out of bounds, whistle)
});

/** Event types emitted by the simulation (see the Event typedef for payloads). */
export const EVT = Object.freeze({
  WHISTLE: 'whistle', // { kind: 'start' | 'stop' | 'goal' | 'end' }
  PHASE: 'phase', // { phase }
  RESTART: 'restart', // { kind, team, x, z }
  RELEASE: 'release', // { by, kind: 'shot'|'pass'|'gkThrow', x, y, z, vx, vy, vz, speed }
  CATCH: 'catch', // { by }
  FUMBLE: 'fumble', // { by }
  BOUNCE: 'bounce', // { x, y, z, speed }  ball hits the floor
  POST: 'post', // { x, y, z, speed }  ball hits a post or the crossbar
  NET: 'net', // { side: +1|-1, x, y, z, vx, vy, vz }  ball hits the net of the goal at x = side*20
  SAVE: 'save', // { by, x, y, z, limb: 'hand'|'foot'|'body', held: boolean }
  BLOCK: 'block', // { by, x, y, z }  a court player's block deflects a shot
  GOAL: 'goal', // { team, scorer, score: [n, n], speedKmh }
  OUT: 'out', // { x, z, kind: 'side' | 'end' }
  VIOLATION: 'violation', // { kind: 'steps'|'threeSeconds'|'doubleDribble'|'goalArea'|'passive', by, team }
  FOUL: 'foul', // { by, on, sanction: 'freeThrow'|'sevenMetre'|'twoMinutes', x, z }
  STEAL: 'steal', // { by, from }
  INTERCEPT: 'intercept', // { by }
  POSSESSION: 'possession', // { team }
  CONTROL: 'control', // { id }  the user now controls another player
  JUMP: 'jump', // { by }
  LAND: 'land', // { by }
  PASSIVE_WARNING: 'passiveWarning', // { team }
  HALF_TIME: 'halfTime', // { score }
  FULL_TIME: 'fullTime', // { score, stats }
  PENALTY_RESULT: 'penaltyResult', // { team, scored: boolean, round }  (7 m shoot-out mode)
});

export const QUALITY = Object.freeze(['low', 'medium', 'high', 'ultra']);

/**
 * @typedef {Object} Input  What the user asks for during one tick (the sim detects button edges).
 * @property {number} moveX  -1..1 along world +X (right of the screen)
 * @property {number} moveZ  -1..1 along world +Z (towards the camera, i.e. down on the screen)
 * @property {boolean} a     button A held. Attack: pass. Defence: switch player.
 * @property {boolean} b     button B held. Attack: hold to charge a shot, release to throw.
 *                           Defence: hold to contain / tackle, tap to jump and block.
 * @property {number} [aimH] optional explicit aim, -1..1 across the goal mouth along world Z
 *                           (-1 = the post at z = -1.5, +1 = the post at z = +1.5). When absent
 *                           the simulation derives the aim from the stick (see the spec).
 * @property {number} [aimV] optional explicit aim height, -1 = along the floor, +1 = under the bar.
 */
export const NO_INPUT = Object.freeze({ moveX: 0, moveZ: 0, a: false, b: false });

/**
 * @typedef {Object} PlayerSnap
 * @property {number} id        0..13. Ids 0..6 are team 0, 7..13 team 1. Ids 0 and 7 are the goalkeepers.
 * @property {number} team      0 | 1
 * @property {string} role      one of ROLES
 * @property {number} number    shirt number
 * @property {number} height    body height in metres (see body.js, everything scales with height / 1.80)
 * @property {string} hand      'R' | 'L' throwing hand
 * @property {number} x         feet position
 * @property {number} y         height of the feet above the floor (0 on the ground)
 * @property {number} z
 * @property {number} vx        velocity of the BODY over the last tick: displacement of the feet / dt, whoever moved
 *                              it (its own legs, another body in contact, a line it may not cross). Adding
 *                              vx * dt, vz * dt to the position of the previous tick gives this position, so the
 *                              feet can be made to step for every centimetre the body moves. (The one exception
 *                              is the cut of the half-time pause, when the teams are put on their new ends.)
 * @property {number} vy        vertical velocity of the feet (jumps)
 * @property {number} vz        see vx
 * @property {number} facing    yaw: forward = (cos facing, 0, sin facing), right = (-sin facing, 0, cos facing)
 * @property {string} stance    one of STANCE
 * @property {number} stanceT   seconds since the stance started
 * @property {number} stanceDur planned duration, 0 when open ended
 * @property {string} arm       one of ARM
 * @property {number} armT      seconds since the arm action started
 * @property {number} armDur    planned duration, 0 when open ended
 * @property {string} throwKind one of THROW (meaningful for WINDUP and THROW)
 * @property {number} aimX      world target of the throw, catch, block or reach
 * @property {number} aimY
 * @property {number} aimZ
 * @property {number} dribblePhase  0..1 cyclic, 0 = ball in the hand, 0.5 = ball on the floor
 * @property {number} gaitPhase     0..1 cyclic step clock owned by the simulation: the LEFT foot strikes the
 *                                  floor at 0 and the RIGHT foot at 0.5. It advances by
 *                                  stepCadence(speed, scale) / 2 * dt (see body.js) while the player is on the
 *                                  ground (speed = that of the body, vx and vz above), and holds still when he
 *                                  or she stands or is in the air. At a landing it starts again on the foot a
 *                                  jumper comes down on, the one opposite the throwing arm: 0 for a
 *                                  right-hander, 0.5 for a left-hander. The steps of the 3-step rule
 *                                  are counted on these foot strikes, so the steps the user sees are the steps
 *                                  the referee counts. (Absent in the scripted demos: the renderer then
 *                                  integrates the same clock itself.)
 * @property {boolean} hasBall
 * @property {boolean} controlled   true for the player the user controls
 * @property {boolean} onCourt      false while suspended for two minutes (he or she sits on the bench)
 */

/**
 * @typedef {Object} BallSnap
 * @property {number} x
 * @property {number} y   centre of the ball
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} wx  spin, rad/s (for the renderer only)
 * @property {number} wy
 * @property {number} wz
 * @property {string} state   one of BALL_STATE
 * @property {number} holder  player id, -1 when nobody holds it
 * @property {number} lastTouch  player id of the last player who touched it, -1 at the start
 * @property {number} radius
 */

/**
 * @typedef {Object} MatchSnap
 * @property {string} mode     'match' | 'penalties'
 * @property {string} phase    one of PHASE
 * @property {?{kind: string, team: number, x: number, z: number, takerId: number, timeLeft: number}} restart
 * @property {number} half     1 | 2
 * @property {number} clock    displayed playing time elapsed in the half, in seconds (0..1800)
 * @property {boolean} clockRunning
 * @property {number} realTimeLeft  real seconds left in the half
 * @property {number[]} score  [team 0, team 1]
 * @property {number[]} dir    attack direction per team, +1 or -1
 * @property {number} possession  0 | 1 | -1
 * @property {boolean} passiveWarning
 * @property {?number} passesLeft  passes left after a passive-play warning, null otherwise
 * @property {{id: number, left: number}[]} suspensions  displayed seconds left for each suspended player
 * @property {{name: string, short: string}[]} teams
 * @property {number} userTeam  0 | 1 | -1 (-1: nobody plays, demo match between two AI teams)
 * @property {?{round: number, shooterTeam: number, results: boolean[][], userRole: string}} penalties
 */

/**
 * @typedef {Object} UserSnap  Everything the HUD needs about the user's own situation.
 * @property {number} id        controlled player id, -1 when none
 * @property {string} context   'attack' | 'defence' | 'restart' | 'shooter' | 'keeper' | 'none'
 * @property {boolean} charging a shot is being charged
 * @property {number} charge    0..1
 * @property {number} stepsUsed 0..3 steps taken since the ball was picked up (0 while dribbling)
 * @property {?number} holdLeft seconds left before a 3-second violation, null when not applicable
 * @property {number} passTargetId  team-mate who would receive a pass right now, -1 when none
 * @property {?{x: number, y: number, z: number}} aim  point of the goal mouth currently aimed at
 */

/**
 * @typedef {Object} Snapshot
 * @property {number} tick
 * @property {number} time   simulated seconds since the match was created
 * @property {MatchSnap} match
 * @property {BallSnap} ball
 * @property {PlayerSnap[]} players  always 14 entries, index === id
 * @property {UserSnap} user
 * @property {Object} stats  { teams: [{shots, goals, saves, turnovers, fouls}, ...], user: {goals, shots, passes, steals, blocks, saves} }
 */

/**
 * @typedef {Object} Event
 * @property {string} type  one of EVT
 * @property {number} tick
 * Other fields depend on the type, see EVT.
 */

// ---------------------------------------------------------------------------------------------
// Geometry helpers shared by everybody.

/** Distance from (x, z) to the goal-line segment between the posts of the goal at x = side * 20. */
export function goalDistance(x, z, side) {
  const dx = COURT.halfLength - side * x;
  const dz = Math.max(0, Math.abs(z) - COURT.goalHalfWidth);
  return Math.hypot(dx, dz);
}

/** True when the point lies inside the goal area (6 m zone, its line included) of that goal. */
export function inGoalArea(x, z, side) {
  return goalDistance(x, z, side) <= COURT.areaRadius;
}

/** True when the point lies between the goal-area line and the free-throw line of that goal. */
export function inFreeThrowZone(x, z, side) {
  const d = goalDistance(x, z, side);
  return d > COURT.areaRadius && d <= COURT.freeThrowRadius;
}

/**
 * Point at distance `radius` from the goal, on the ray going from the goal through (x, z).
 * Used to place free throws on the 9 m line or to push a player back to the 6 m line.
 */
export function pointAtGoalDistance(x, z, side, radius, out = { x: 0, z: 0 }) {
  const gx = side * COURT.halfLength;
  const rz = Math.max(-COURT.goalHalfWidth, Math.min(COURT.goalHalfWidth, z));
  let dx = x - gx;
  let dz = z - rz;
  let len = Math.hypot(dx, dz);
  if (len < 1e-6) { dx = -side; dz = 0; len = 1; }
  out.x = gx + (dx / len) * radius;
  out.z = rz + (dz / len) * radius;
  return out;
}

/** True when the point is on the playing court (lines included). */
export function inCourt(x, z) {
  return Math.abs(x) <= COURT.halfLength && Math.abs(z) <= COURT.halfWidth;
}

/** Deterministic 32-bit PRNG. Returns a function giving floats in [0, 1). */
export function makeRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Rosters. The same roster feeds the simulation (height, hand) and the renderer (look).

const SKIN_TONES = ['#4a2f22', '#5c3a28', '#6f4630', '#3b2519', '#84583c', '#9a6b4a', '#b98a66', '#c99d7a'];
const HAIR_F = ['braids', 'bun', 'ponytail', 'afro', 'braids', 'bun', 'short'];
const HAIR_M = ['short', 'shaved', 'afro', 'locks', 'short', 'fade', 'shaved'];
const NUMBERS = [[1, 4, 7, 10, 9, 14, 22], [16, 3, 8, 11, 5, 17, 21]];

/**
 * Builds the 14 players of a match. Deterministic for a given (category, seed).
 * @param {'F'|'M'} category
 * @param {number} seed
 * @returns {{id: number, team: number, role: string, number: number, height: number, hand: string,
 *            look: {skin: string, hair: string, hairColor: string, build: string}}[]}
 */
export function makeRoster(category = 'F', seed = 1) {
  const rng = makeRng(seed * 7919 + (category === 'M' ? 13 : 5));
  const base = category === 'M' ? 1.86 : 1.73;
  const out = [];
  for (let team = 0; team < 2; team++) {
    for (let i = 0; i < 7; i++) {
      const role = ROLES[i];
      let h = base + (rng() - 0.5) * 0.14;
      if (role === 'GK' || role === 'LB' || role === 'RB' || role === 'PV') h += 0.04;
      if (role === 'LW' || role === 'RW') h -= 0.04;
      // Left-handers usually play on the right side of the attack.
      const hand = (role === 'RW' || role === 'RB') && rng() < 0.6 ? 'L' : 'R';
      const hairs = category === 'M' ? HAIR_M : HAIR_F;
      out.push({
        id: team * 7 + i,
        team,
        role,
        number: NUMBERS[team][i],
        height: Math.round(h * 100) / 100,
        hand,
        look: {
          skin: SKIN_TONES[Math.floor(rng() * SKIN_TONES.length)],
          hair: hairs[Math.floor(rng() * hairs.length)],
          hairColor: rng() < 0.85 ? '#14100e' : '#3a2415',
          build: category,
          face: Math.floor(rng() * 1e6), // seed for the individual facial features
          muscle: Math.round((0.35 + rng() * 0.5 + (role === 'PV' ? 0.15 : 0)) * 100) / 100, // 0..1
        },
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Contract validator, used by the tests on every tick of long simulated matches.

const STANCES = new Set(Object.values(STANCE));
const ARMS = new Set(Object.values(ARM));
const THROWS = new Set(Object.values(THROW));
const PHASES = new Set(Object.values(PHASE));
const RESTARTS = new Set(Object.values(RESTART));
const BALL_STATES = new Set(Object.values(BALL_STATE));
const fin = Number.isFinite;

/**
 * Returns a list of human-readable problems (empty when the snapshot respects the contract).
 * @param {Snapshot} s
 * @returns {string[]}
 */
export function validateSnapshot(s) {
  const errs = [];
  const bad = (m) => { if (errs.length < 50) errs.push(m); };
  if (!s || typeof s !== 'object') return ['snapshot is not an object'];
  if (!Number.isInteger(s.tick)) bad('tick is not an integer');
  if (!fin(s.time)) bad('time is not finite');

  const m = s.match;
  if (!m) bad('match is missing');
  else {
    if (m.mode !== 'match' && m.mode !== 'penalties') bad(`match.mode invalid: ${m.mode}`);
    if (!PHASES.has(m.phase)) bad(`match.phase invalid: ${m.phase}`);
    if (m.phase === PHASE.RESTART) {
      if (!m.restart) bad('phase is restart but match.restart is null');
      else {
        if (!RESTARTS.has(m.restart.kind)) bad(`restart.kind invalid: ${m.restart.kind}`);
        if (!fin(m.restart.x) || !fin(m.restart.z)) bad('restart position not finite');
        if (m.restart.team !== 0 && m.restart.team !== 1) bad('restart.team invalid');
      }
    }
    if (m.half !== 1 && m.half !== 2) bad(`match.half invalid: ${m.half}`);
    if (!fin(m.clock) || m.clock < 0 || m.clock > 1800.5) bad(`match.clock out of range: ${m.clock}`);
    if (!Array.isArray(m.score) || m.score.length !== 2 || !m.score.every(Number.isInteger)) bad('match.score invalid');
    if (!Array.isArray(m.dir) || m.dir.length !== 2 || m.dir[0] !== -m.dir[1] || Math.abs(m.dir[0]) !== 1) bad('match.dir invalid');
    if (![0, 1, -1].includes(m.possession)) bad('match.possession invalid');
    if (![0, 1, -1].includes(m.userTeam)) bad('match.userTeam invalid');
    if (!Array.isArray(m.teams) || m.teams.length !== 2) bad('match.teams invalid');
    if (!Array.isArray(m.suspensions)) bad('match.suspensions invalid');
  }

  const b = s.ball;
  if (!b) bad('ball is missing');
  else {
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'radius']) if (!fin(b[k])) bad(`ball.${k} not finite`);
    if (!BALL_STATES.has(b.state)) bad(`ball.state invalid: ${b.state}`);
    if (!Number.isInteger(b.holder) || b.holder < -1 || b.holder > 13) bad('ball.holder invalid');
    if ((b.state === BALL_STATE.HELD) !== (b.holder >= 0)) bad(`ball.state ${b.state} inconsistent with holder ${b.holder}`);
    if (fin(b.y) && fin(b.radius) && b.y < b.radius - 0.03) bad(`ball below the floor: y=${b.y}`);
    if (Math.abs(b.x) > 40 || Math.abs(b.z) > 30 || b.y > 25) bad(`ball far away: ${b.x}, ${b.y}, ${b.z}`);
  }

  const ps = s.players;
  if (!Array.isArray(ps) || ps.length !== 14) bad('players must have 14 entries');
  else {
    let holders = 0;
    let controlled = 0;
    for (let i = 0; i < 14; i++) {
      const p = ps[i];
      if (!p) { bad(`player ${i} missing`); continue; }
      if (p.id !== i) bad(`player index ${i} has id ${p.id}`);
      if (p.team !== (i < 7 ? 0 : 1)) bad(`player ${i} team invalid`);
      if (!ROLES.includes(p.role)) bad(`player ${i} role invalid`);
      if ((p.role === 'GK') !== (i === 0 || i === 7)) bad(`player ${i}: goalkeepers must be ids 0 and 7`);
      for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'facing', 'stanceT', 'stanceDur', 'armT', 'armDur', 'aimX', 'aimY', 'aimZ', 'dribblePhase', 'height']) {
        if (!fin(p[k])) bad(`player ${i}.${k} not finite`);
      }
      if (!STANCES.has(p.stance)) bad(`player ${i}.stance invalid: ${p.stance}`);
      if (!ARMS.has(p.arm)) bad(`player ${i}.arm invalid: ${p.arm}`);
      if (!THROWS.has(p.throwKind)) bad(`player ${i}.throwKind invalid: ${p.throwKind}`);
      if (p.hand !== 'R' && p.hand !== 'L') bad(`player ${i}.hand invalid`);
      if (p.y < -1e-6) bad(`player ${i} below the floor`);
      if (p.y > 1.6) bad(`player ${i} jumps too high: ${p.y}`);
      if (Math.abs(p.x) > 26 || Math.abs(p.z) > 14) bad(`player ${i} far outside the venue floor: ${p.x}, ${p.z}`);
      if (Math.hypot(p.vx, p.vz) > 10.5) bad(`player ${i} runs faster than 10.5 m/s`);
      if (p.dribblePhase < 0 || p.dribblePhase >= 1.0001) bad(`player ${i}.dribblePhase out of range`);
      if (typeof p.hasBall !== 'boolean' || typeof p.controlled !== 'boolean' || typeof p.onCourt !== 'boolean') bad(`player ${i} boolean fields invalid`);
      if (p.hasBall) {
        holders++;
        if (b && b.holder !== i) bad(`player ${i} hasBall but ball.holder is ${b && b.holder}`);
        if (p.arm === ARM.FREE || p.arm === ARM.BLOCK || p.arm === ARM.REACH) bad(`player ${i} holds the ball with arm '${p.arm}'`);
      } else if (p.arm === ARM.CARRY || p.arm === ARM.DRIBBLE || p.arm === ARM.WINDUP) {
        bad(`player ${i} has arm '${p.arm}' without the ball`);
      }
      if (p.controlled) controlled++;
    }
    if (b && b.holder >= 0 && holders !== 1) bad(`ball held but ${holders} players have hasBall`);
    if (b && b.holder < 0 && holders !== 0) bad('nobody holds the ball but a player has hasBall');
    if (controlled > 1) bad('more than one controlled player');
  }

  const u = s.user;
  if (!u) bad('user is missing');
  else {
    if (!Number.isInteger(u.id) || u.id < -1 || u.id > 13) bad('user.id invalid');
    if (!['attack', 'defence', 'restart', 'shooter', 'keeper', 'none'].includes(u.context)) bad(`user.context invalid: ${u.context}`);
    if (!fin(u.charge) || u.charge < 0 || u.charge > 1) bad('user.charge out of range');
    if (![0, 1, 2, 3].includes(u.stepsUsed)) bad(`user.stepsUsed invalid: ${u.stepsUsed}`);
  }
  if (!s.stats || !Array.isArray(s.stats.teams) || s.stats.teams.length !== 2 || !s.stats.user) bad('stats invalid');
  return errs;
}
