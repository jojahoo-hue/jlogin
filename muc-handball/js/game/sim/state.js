// Match state: one plain object `M` shared by every simulation module, the players, the ball,
// and the small helpers everybody uses (events, animation layers, team frames).

import { ARM, STANCE, THROW, BALL_STATE, PHASE, BALLS, COURT, makeRoster, makeRng, goalDistance } from './contracts.js';
import { makeHeldState } from './body.js';
import { SKILL, USER, CATEGORY, teamSkills, topSpeed } from './tuning.js';

export const DT = 1 / 60;
export const GRAVITY = 9.81;

/** Plans a ball holder can be executing (see actions.js). */
export const PLAN = Object.freeze({ NONE: 0, PASS: 1, SHOT: 2 });
/** What the ball in the air is (see handling.js). */
export const KIND = Object.freeze({ NONE: 0, PASS: 1, SHOT: 2, TOSS: 3 });

const AIR_DENSITY = 1.17; // warm humid air at sea level
const DRAG_CD = 0.45;

function makePlayer(e, category) {
  return {
    // --- snapshot fields ---
    id: e.id, team: e.team, role: e.role, number: e.number, height: e.height, hand: e.hand,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: e.team === 0 ? 0 : Math.PI,
    // Velocity of the BODY over the last tick: what it really moved by, divided by the tick. This is what the
    // snapshot gives as vx, vz and what the gait clock runs on. (vx, vz above are the velocity the legs drive
    // at, the state of the integrator in motion.js: a body that is held up or pushed by another one, or
    // stopped by a line, does not move the way it drives.)
    bvx: 0, bvz: 0, px: 0, pz: 0, reachSide: 0,
    stance: STANCE.FREE, stanceT: 0, stanceDur: 0,
    arm: ARM.FREE, armT: 0, armDur: 0, throwKind: THROW.OVER,
    aimX: 0, aimY: 1.4, aimZ: 0, dribblePhase: 0, gaitPhase: 0,
    hasBall: false, controlled: false, onCourt: true,
    // --- body ---
    scale: e.height / 1.8, isGK: e.role === 'GK', top: topSpeed(category, e.role),
    slot: Math.max(0, ['LW', 'LB', 'CB', 'PV', 'RB', 'RW'].indexOf(e.role)), // defensive slot, left to right
    // --- steering request of the current tick ---
    tvx: 0, tvz: 0, tface: 0, faceSet: false, speedCap: 0,
    // --- ball handling ---
    pickup: false, plan: PLAN.NONE, planTarget: -1, planLob: false,
    chargeT: 0, release: false, shotH: 0, shotV: 0, shotJump: false, jumpNow: false, shotQuality: 1,
    tgtX: 0, tgtY: 0, tgtZ: 0,
    steps: 0, holdT: 0, dribbled: false, gathered: false, planted: false, dribblePeriod: 0.5,
    inArea: false, sinceLand: 9, areaR: 0, noCatchT: 0, armHold: 0, stanceLock: 0,
    contactT: 0, contactBy: -1, stealT: 0,
    userAct: false, // the pass or shot in progress was ordered by a button press of the user (personal statistics)
    // --- AI scratch ---
    aiMode: 0, aiT: 0, aiX: 0, aiZ: 0, aiThink: 0, aiTarget: -1, aiSeed: 0, aiFlag: 0,
    homeX: 0, homeZ: 0, engage: false, blockT: -1, wantBlock: false,
    // goalkeeper
    gkState: 0, gkT: 0, gkShotId: -1, gkRead: false, gkDelay: 0.2, iceptSerial: -1, iceptGo: false,
    // suspension
    benchT: 0,
  };
}

function makeBall(category) {
  const spec = BALLS[category];
  return {
    x: 0, y: spec.radius, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    state: BALL_STATE.DEAD, holder: -1, lastTouch: -1, radius: spec.radius,
    // internal
    drag: (0.5 * AIR_DENSITY * DRAG_CD * Math.PI * spec.radius * spec.radius) / spec.mass,
    kind: KIND.NONE, from: -1, to: -1, tx: 0, ty: 0, tz: 0, eta: 0,
    noHit: -1, noHitT: 0, rest: false, rolling: false, cause: '', px: 0, py: spec.radius, pz: 0, speed0: 0, airT: 0,
  };
}

function makeBrain() {
  return {
    possT: 0, passes: 0, lastPasser: -1, breakT: 0, chaser: -1, chaseT: 0,
    focusX: 0, focusZ: 0, focusId: -1, focusArc: 0, focusDist: 30, outId: -1, passValue: 0, drift: 1, shotsThis: 0, justGained: false, lostT: 9,
    slotOf: [0, 1, 2, 3, 4, 5, 6],
  };
}

/**
 * Builds the state of a new match.
 * @param {object} options see createMatch in index.js
 */
export function createState(options = {}) {
  const category = options.category === 'M' ? 'M' : 'F';
  const difficulty = SKILL[options.difficulty] ? options.difficulty : 'normal';
  const seed = Number.isFinite(options.seed) ? options.seed | 0 : 1;
  const mode = options.mode === 'penalties' ? 'penalties' : 'match';
  const userTeam = options.userTeam === -1 ? -1 : options.userTeam === 1 ? 1 : 0;
  const roster = makeRoster(category, seed);
  const names = teamSkills(difficulty, userTeam);
  const teams = Array.isArray(options.teams) && options.teams.length === 2
    ? options.teams.map((t) => ({ name: String(t.name), short: String(t.short) }))
    : [{ name: 'MUC Handball', short: 'MUC' }, { name: 'Visiteurs', short: 'VIS' }];
  const M = {
    mode, category, difficulty, seed, userTeam,
    halfSeconds: Math.max(10, Number(options.halfSeconds) || 120),
    penaltyRounds: Math.max(1, (options.penaltyRounds | 0) || 5),
    rng: makeRng(seed * 2654435761 + 97),
    roster,
    players: roster.map((e) => makePlayer(e, category)),
    ball: makeBall(category),
    held: makeHeldState(),
    cat: CATEGORY[category],
    skill: [SKILL[names[0]], SKILL[names[1]]],
    userSkill: USER[difficulty],
    tick: 0, time: 0,
    phase: PHASE.INTRO, phaseT: 0,
    restart: { active: false, kind: '', team: 0, x: 0, z: 0, takerId: -1, timeLeft: 0, prepT: 0, ready: false, fetch: false, actT: 0, moved: false },
    half: 1, clockReal: 0, clockRunning: false,
    score: [0, 0], dir: [1, -1], possession: -1,
    passiveWarn: false, passesLeft: null, passiveT: 0,
    suspensions: [], // { id, left } in real seconds
    teams,
    events: [],
    stats: {
      teams: [{ shots: 0, goals: 0, saves: 0, turnovers: 0, fouls: 0 }, { shots: 0, goals: 0, saves: 0, turnovers: 0, fouls: 0 }],
      user: { goals: 0, shots: 0, passes: 0, steals: 0, blocks: 0, saves: 0 },
    },
    // Extra counters for the tests and the tuning table (not part of the contract).
    ext: {
      passes: 0, possessions: 0, turnoverCauses: {}, shotsOnTarget: 0, posts: 0, wides: 0, blocks: 0,
      freeThrows: 0, sevenMetres: 0, suspensions: 0, throwIns: 0, gkThrows: 0, fastBreaks: 0, tosses: 0, forced: 0,
      jumpShots: 0, setShots: 0, zones: {},
    },
    brains: [makeBrain(), makeBrain()],
    user: {
      id: -1, context: 'none', charging: false, charge: 0, stepsUsed: 0, holdLeft: null, passTargetId: -1,
      aim: null, aimOn: false, aimX: 0, aimY: 0, aimZ: 0,
      prevA: false, prevB: false, bDownT: 0, bHeld: false, switchT: 0, lockT: 0, runX: 0, runZ: 0, cand: -1, candT: 0,
      moveX: 0, moveZ: 0, a: false, b: false, aimH: null, aimV: null, pressA: false, pressB: false, relB: false, containing: false, idleT: 0,
    },
    shot: { active: false, team: -1, shooter: -1, speed: 0, t: 0, jump: false, fastBreak: false, savedBy: -1, post: false, blocked: false, byUser: false, zone: '' },
    fetcher: -1,
    areaFault: -1, // id of a court player who has just played the ball with a foot in a goal area (whistled by rules.js)
    lastShotSpeed: 0,
    finalSignal: false,
    endsChanged: false, // half-time: true once the teams stand on their new ends
    pen: null,
    goalT: 0, scoredBy: -1,
  };
  return M;
}

/** Seconds without any input after which the assists play for the user (easy and normal). */
export const USER_IDLE = 1.1;

/**
 * True when what the controlled player does at this moment is the user's doing: he or she has touched the
 * controls within the last USER_IDLE seconds. The personal statistics only count such actions.
 */
export function userActive(M) {
  return M.userTeam >= 0 && M.user.idleT < USER_IDLE;
}

/**
 * True when a court player has a foot on the floor of a goal area (its line belongs to it). Only a goalkeeper
 * may be there: a court player comes to be there by landing after a jump, and then has to leave at once
 * (motion.js) without playing the ball (handling.js).
 */
export function onAreaFloor(p) {
  if (p.isGK || p.y > 0 || Math.abs(p.x) < COURT.halfLength - COURT.areaRadius - 0.01) return false;
  return goalDistance(p.x, p.z, p.x > 0 ? 1 : -1) <= COURT.areaRadius;
}

/**
 * True when the free ball lies or rolls on the floor of a goal area: it is the goalkeeper's, no court player
 * may touch it. (A ball in the air above the area is anybody's who does not stand in the area.)
 */
export function ballOnAreaFloor(b) {
  if (b.holder >= 0 || Math.abs(b.x) < COURT.halfLength - COURT.areaRadius - 0.01 || Math.abs(b.x) > COURT.halfLength + b.radius) return false;
  if (!(b.rest || b.rolling || b.y <= b.radius + 0.03)) return false;
  return goalDistance(Math.abs(b.x) > COURT.halfLength ? Math.sign(b.x) * COURT.halfLength : b.x, b.z, b.x > 0 ? 1 : -1) <= COURT.areaRadius;
}

/** Queues an event for drainEvents(). */
export function emit(M, type, payload) {
  const e = payload || {};
  e.type = type;
  e.tick = M.tick;
  M.events.push(e);
  return e;
}

/** Switches the stance layer and restarts its clock (stanceT = 0, stanceDur = dur). */
export function setStance(p, stance, dur = 0) {
  p.stance = stance;
  p.stanceT = 0;
  p.stanceDur = dur;
}

/** Switches the arm layer and restarts its clock (armT = 0, armDur = dur). */
export function setArm(p, arm, dur = 0, kind) {
  p.arm = arm;
  p.armT = 0;
  p.armDur = dur;
  p.reachSide = 0; // (a reach notes its side in its first tick, see body.js holdReachSide)
  if (kind) p.throwKind = kind;
}

/** Sets the world point the arm (throw, catch, block, reach) or the dive goes to. */
export function setAim(p, x, y, z) {
  p.aimX = x;
  p.aimY = y;
  p.aimZ = z;
}

/** Side (+1 / -1) of the goal a team attacks. */
export function attackSide(M, team) {
  return M.dir[team];
}

/** Gaussian random number from the match generator. */
export function gauss(M) {
  let u = M.rng();
  if (u < 1e-9) u = 1e-9;
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * M.rng());
}

/** Length of (x, z). Unlike Math.hypot this is inlined by the engine and allocates nothing. */
export function hyp(x, z) {
  return Math.sqrt(x * x + z * z);
}

/** Length of (x, y, z). */
export function hyp3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z);
}

/** v limited to [lo, hi]. */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Shortest signed difference between two angles. */
export function angleDiff(a, b) {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Adds one to a named counter of M.ext.turnoverCauses. */
export function countCause(M, cause) {
  const c = M.ext.turnoverCauses;
  c[cause] = (c[cause] || 0) + 1;
}

// Goal frame geometry used by the physics and by the keeper.
export const GOAL = Object.freeze({
  postX: COURT.halfLength - COURT.postSize / 2, // 19.96: rear face flush with the outer edge of the goal line
  postZ: COURT.goalHalfWidth + COURT.postSize / 2, // 1.54
  barY: COURT.goalHeight + COURT.postSize / 2, // 2.04
  half: COURT.postSize / 2,
});
