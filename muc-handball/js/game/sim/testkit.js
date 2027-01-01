// Tools shared by the tests and the 2D viewer: an invariant checker that watches a running match,
// and small "bots" that produce the inputs of typical users. Nothing here is used by the game.

import {
  validateSnapshot, goalDistance, COURT, PHASE, ARM, STANCE, BALL_STATE, EVT, TIMING, makeRng,
} from './contracts.js';
import { ARM_REACH, bodyScale, shoulderWorld } from './body.js';
import { forceGive } from './handling.js';
import { launchBall } from './ballphys.js';

const _s = { x: 0, y: 0, z: 0 };
const MAX_STEP = 0.25; // metres a player may be displaced in one tick
// A body moves as its reported velocity says, to the millimetre: whatever moves it (its legs, another body, a
// line it cannot cross) is in that velocity, so that whoever draws the player can make the feet follow.
const MAX_SLIP = 0.001;
// And that velocity is one a body can have: on the floor it never changes by more than this in one tick (m/s;
// the hardest things that happen are two runners meeting head-on, about 3.3, and a landing). A body stopped
// dead by a line, or put somewhere else, shows up here. The one exception is the push-off of a dive.
const MAX_DV = 4.5;

/**
 * Watches a match tick after tick. Call `check()` after every `match.step()`.
 * @param {object} match a match from createMatch
 * @param {object} [opts] { validateEvery = 1, maxRestart = 8 }
 * @returns {{check: function(): object, errors: string[], stats: object, events: object[]}}
 */
export function makeChecker(match, opts = {}) {
  const validateEvery = opts.validateEvery || 1;
  const maxRestart = opts.maxRestart || 8;
  const errors = [];
  const stats = {
    ticks: 0, maxRestart: 0, maxDead: 0, maxStill: 0, maxStep: 0, maxSlip: 0, maxDv: 0, cuts: 0, maxReach: 0, maxSpeed: 0, maxAccel: 0, catches: 0, lateCatches: 0,
    minStateTime: 9, flickers: 0, events: {},
  };
  const prevX = new Array(14).fill(0);
  const prevZ = new Array(14).fill(0);
  const prevOn = new Array(14).fill(false);
  const prevIn = new Array(14).fill(false);
  const prevY = new Array(14).fill(0);
  const sinceAir = new Array(14).fill(9);
  const prevVx = new Array(14).fill(0);
  const prevVz = new Array(14).fill(0);
  const prevStance = new Array(14).fill('');
  const stanceAge = new Array(14).fill(9);
  let restartT = 0;
  let deadT = 0;
  let stillT = 0;
  let cutTick = -1;
  let n = 0;
  const fail = (msg) => { if (errors.length < 40) errors.push(`tick ${match.tick}: ${msg}`); };
  return {
    errors,
    stats,
    /** Checks the state reached after the last step; returns the snapshot it used. */
    check() {
      const s = match.snapshot();
      n++;
      stats.ticks = n;
      if (n % validateEvery === 0) {
        const e = validateSnapshot(s);
        if (e.length) fail(`contract: ${e[0]}`);
      }
      const ph = s.match.phase;
      // Restarts and dead time.
      if (ph === PHASE.RESTART) restartT += 1 / 60; else restartT = 0;
      if (restartT > stats.maxRestart) stats.maxRestart = restartT;
      if (restartT > maxRestart && restartT - 1 / 60 <= maxRestart) fail(`restart pending for more than ${maxRestart} s (${s.match.restart.kind})`);
      // (A ball lying on the floor during the play, with nobody on it, is dead time as well: a missed pass
      // that no one chases looks exactly like a stoppage.)
      const sb = s.ball;
      const still = s.match.mode === 'match' && ph === PHASE.PLAY && sb.holder < 0 && Math.hypot(sb.vx, sb.vy, sb.vz) < 0.3;
      if (still) stillT += 1 / 60; else stillT = 0;
      if (stillT > stats.maxStill) stats.maxStill = stillT;
      if (still || (s.match.mode === 'match' && (ph === PHASE.RESTART || ph === PHASE.GOAL))) deadT += 1 / 60; else deadT = 0;
      if (deadT > stats.maxDead) stats.maxDead = deadT;
      // Players.
      for (let i = 0; i < 14; i++) {
        const p = s.players[i];
        const sp = Math.hypot(p.vx, p.vz);
        if (sp > stats.maxSpeed) stats.maxSpeed = sp;
        // Nobody is moved by more than a stride in one tick (0.14 m at a sprint), except when the teams
        // change ends during the half-time pause: that one is a cut, for everybody at the same tick.
        if (n > 1 && p.onCourt && prevOn[i]) {
          const step = Math.hypot(p.x - prevX[i], p.z - prevZ[i]);
          if (ph === PHASE.HALF_TIME && step > MAX_STEP) { if (cutTick !== n) { cutTick = n; stats.cuts++; } } else {
            if (step > stats.maxStep) stats.maxStep = step;
            if (step > MAX_STEP) fail(`player ${i} (${p.role}) was moved ${step.toFixed(2)} m in one tick`);
            // The body went where its velocity says, and nowhere else.
            const slip = Math.hypot(p.x - prevX[i] - p.vx / 60, p.z - prevZ[i] - p.vz / 60);
            if (slip > stats.maxSlip) stats.maxSlip = slip;
            if (slip > MAX_SLIP) fail(`player ${i} (${p.role}, ${p.stance}) was moved ${(slip * 100).toFixed(1)} cm that the velocity it reports does not explain`);
            if (p.y <= 0 && prevY[i] <= 0 && cutTick !== n - 1 && !(p.stance === STANCE.DIVE && prevStance[i] !== STANCE.DIVE)) {
              const dv = Math.hypot(p.vx - prevVx[i], p.vz - prevVz[i]);
              if (dv > stats.maxDv) { stats.maxDv = dv; stats.maxDvAt = `${match.tick}:p${i}:${prevStance[i]}>${p.stance}/${p.arm}`; }
              if (dv > MAX_DV) fail(`player ${i} (${p.role}, ${prevStance[i]} > ${p.stance}) changed its velocity by ${dv.toFixed(1)} m/s in one tick on the floor`);
            }
          }
        }
        prevX[i] = p.x; prevZ[i] = p.z; prevOn[i] = p.onCourt;
        if (p.y <= 0 && prevY[i] <= 0 && n > 1) {
          const acc = Math.hypot(p.vx - prevVx[i], p.vz - prevVz[i]) * 60;
          if (acc > stats.maxAccel) { stats.maxAccel = acc; stats.maxAccelAt = `${match.tick}:p${i}:${p.stance}/${p.arm}`; }
        }
        prevVx[i] = p.vx; prevVz[i] = p.vz;
        if (p.stance !== prevStance[i]) {
          if (prevStance[i] !== '' && stanceAge[i] < 0.1) { stats.flickers++; stats.flickerAt = `${match.tick}:p${i}:${prevStance[i]}>${p.stance}`; }
          if (prevStance[i] !== '' && stanceAge[i] < stats.minStateTime) stats.minStateTime = stanceAge[i];
          prevStance[i] = p.stance;
          stanceAge[i] = 0;
        } else stanceAge[i] += 1 / 60;
        let inside = false;
        if (p.role !== 'GK' && p.onCourt && s.match.mode === 'match') {
          const side = p.x > 0 ? 1 : -1;
          inside = goalDistance(p.x, p.z, side) < COURT.areaRadius - 0.03;
          // (Landing in the area after a jump is legal: the momentum may carry a player a step further.)
          if (inside && p.y <= 0 && !prevIn[i] && sinceAir[i] > 0.6 && n > 1) fail(`player ${i} entered the goal area on the ground`);
        }
        prevIn[i] = inside;
        prevY[i] = p.y;
        if (p.y > 0) sinceAir[i] = 0; else sinceAir[i] += 1 / 60;
      }
      // Held ball within reach of an arm of its holder.
      const b = s.ball;
      if (b.holder >= 0 && s.players[b.holder].arm !== ARM.DRIBBLE) {
        // (While dribbling the ball legitimately travels to the floor and back.)
        const p = s.players[b.holder];
        const sc = bodyScale(p);
        // Just after a pick-up from the floor the body is still bent: the shoulders may be low.
        const crouch = p.arm === ARM.CARRY && p.armT < 0.3 ? 0.85 * sc : 0;
        let d = 9;
        for (let side = -1; side <= 1; side += 2) {
          shoulderWorld(p, side, _s);
          const sy = Math.max(_s.y - crouch, Math.min(_s.y, b.y + 0.3));
          d = Math.min(d, Math.hypot(b.x - _s.x, b.y - sy, b.z - _s.z));
        }
        const over = d - (ARM_REACH * sc + b.radius);
        if (over > stats.maxReach) stats.maxReach = over;
        if (over > (crouch > 0 ? 0.3 : 0.12)) fail(`held ball ${over.toFixed(2)} m beyond the reach of player ${p.id} (arm ${p.arm})`);
        if (!p.hasBall) fail('holder without hasBall');
      }
      return s;
    },
    /** Feeds the events of this tick (optional): counts them and measures the catch lead. */
    events(list, snapshot) {
      for (const e of list) {
        stats.events[e.type] = (stats.events[e.type] || 0) + 1;
        if (e.type === EVT.CATCH && snapshot && e.pass) {
          stats.catches++;
          if (e.lead < TIMING.catchLead - 0.035) stats.lateCatches++;
        }
      }
    },
  };
}

const dirOf = (s) => s.match.dir[s.match.userTeam < 0 ? 0 : s.match.userTeam];

/**
 * Input bots. Each factory returns a function (snapshot, tick) -> Input.
 * They only read what a player sees on the screen.
 */
export const BOTS = {
  /** No input at all. */
  idle: () => () => ({ moveX: 0, moveZ: 0, a: false, b: false }),

  /**
   * A casual visitor: runs at the goal with the ball, holds B for a moment near the 9 m and lets
   * go, passes when the throw is his, holds B (contain) in defence.
   */
  casual: (seed = 1) => {
    const rng = makeRng(seed + 77);
    let hold = 0;
    let wait = 0;
    return (s) => {
      const u = s.user;
      const out = { moveX: 0, moveZ: 0, a: false, b: false };
      if (u.id < 0) return out;
      const p = s.players[u.id];
      const d = dirOf(s);
      if (p.hasBall && s.match.phase === PHASE.PLAY) {
        const gd = goalDistance(p.x, p.z, d);
        const gx = d * 20 - p.x;
        const gz = -p.z * 0.9;
        const gl = Math.hypot(gx, gz) || 1;
        out.moveX = gx / gl;
        out.moveZ = gz / gl;
        if (hold > 0) { hold--; out.b = hold > 0; } else if (gd < 10.2 && !u.charging && wait <= 0) { hold = 16 + Math.floor(rng() * 14); out.b = true; wait = 40; }
        if (wait > 0) wait--;
      } else if (p.hasBall && s.match.phase === PHASE.RESTART) {
        out.a = s.match.restart.timeLeft < 2.3 && (s.tick % 20) < 3;
      } else if (u.context === 'defence') {
        out.b = true;
        hold = 0;
      } else hold = 0;
      return out;
    };
  },

  /** Mashes B and runs at the goal. */
  alwaysShoot: () => (s, tick) => {
    const d = dirOf(s);
    return { moveX: d, moveZ: 0, a: false, b: (tick % 26) < 18 };
  },

  /** Presses A all the time while wandering. */
  alwaysPass: () => (s, tick) => ({
    moveX: Math.cos(tick * 0.013), moveZ: Math.sin(tick * 0.021), a: (tick % 24) < 4, b: false,
  }),

  /** Random stick, random buttons, random explicit aim. */
  random: (seed = 1) => {
    const rng = makeRng(seed + 991);
    let mx = 0, mz = 0, a = false, b = false, aim = false, ah = 0, av = 0;
    return (s, tick) => {
      if (tick % 9 === 0) { if (rng() < 0.5) { mx = rng() * 2 - 1; mz = rng() * 2 - 1; } else if (rng() < 0.2) { mx = 0; mz = 0; } }
      if (rng() < 0.06) a = !a;
      if (rng() < 0.05) b = !b;
      if (rng() < 0.02) { aim = !aim; ah = rng() * 2 - 1; av = rng() * 2 - 1; }
      const out = { moveX: mx, moveZ: mz, a, b };
      if (aim) { out.aimH = ah; out.aimV = av; }
      return out;
    };
  },
};

/**
 * Bots for the 7 m shoot-out. (snapshot, tick) -> Input.
 */
export const PENALTY_BOTS = {
  /**
   * Aims at a corner with the explicit aim and charges for half a second; in goal, dives where
   * the ball goes, `reactTicks` after the release (12 ticks = 0.2 s, a good human reaction).
   */
  sensible: (seed = 1, reactTicks = 12) => {
    const rng = makeRng(seed + 313);
    let hold = 0, ah = 0.8, av = -0.6, wasReady = false, dove = false, seen = 0;
    return (s) => {
      const out = { moveX: 0, moveZ: 0, a: false, b: false };
      const u = s.user;
      const r = s.match.restart;
      const pen = s.match.penalties;
      if (!pen || u.id < 0) return out;
      const ready = s.match.phase === PHASE.RESTART && r && r.timeLeft < 2.6 && u.holdLeft !== null;
      if (u.context === 'shooter') {
        if (ready && !wasReady) { hold = 26 + Math.floor(rng() * 20); ah = (rng() < 0.5 ? -1 : 1) * (0.55 + 0.35 * rng()); av = rng() < 0.6 ? -0.7 : 0.7; }
        wasReady = ready;
        out.aimH = ah; out.aimV = av;
        if (hold > 0 && ready) { hold--; out.b = hold > 0; }
        dove = false;
      } else if (u.context === 'keeper') {
        wasReady = false;
        const b = s.ball;
        seen = b.state === 'flight' && b.vx > 3 ? seen + 1 : 0;
        if (seen > reactTicks && !dove) {
          // Reads the flight: where will the ball cross the keeper's plane?
          const p = s.players[u.id];
          const t = (p.x - b.x) / b.vx;
          out.aimH = Math.max(-1, Math.min(1, (b.z + b.vz * t) / 1.5));
          out.aimV = Math.max(-1, Math.min(1, (b.y + b.vy * t - 4.9 * t * t - 1.02) / 0.8));
          out.b = true;
          dove = true;
        }
        if (b.state !== 'flight') dove = false;
      }
      return out;
    };
  },
  /**
   * A visitor who reads the shooter: shoots like `sensible`; in goal, commits `reactTicks` after
   * the wind-up starts, to the side the shooter's arm points at (right with probability `read`).
   */
  reader: (seed = 1, reactTicks = 16, read = 0.8) => {
    const base = PENALTY_BOTS.sensible(seed, 999);
    const rng = makeRng(seed + 717);
    let seen = 0, done = false;
    return (s, tick) => {
      const out = base(s, tick);
      const u = s.user;
      const pen = s.match.penalties;
      if (!pen || u.context !== 'keeper') { seen = 0; done = false; return out; }
      let shooter = null;
      for (const p of s.players) if (p.hasBall && p.arm === ARM.WINDUP) shooter = p;
      if (shooter) seen++;
      else if (s.ball.state !== 'flight') { seen = 0; done = false; }
      if (shooter && seen > reactTicks && !done) {
        done = true;
        const ok = rng() < read;
        const side = shooter.aimZ >= 0 ? 1 : -1;
        out.aimH = (ok ? side : -side) * 0.8;
        out.aimV = (rng() < read ? shooter.aimY > 1.1 : rng() < 0.5) ? 0.6 : -0.6;
        out.b = true;
      }
      return out;
    };
  },
  /** Mashes B, random stick. */
  mash: (seed = 1) => {
    const rng = makeRng(seed + 515);
    let mx = 0, mz = 0;
    return (s, tick) => {
      if (tick % 11 === 0) { mx = rng() * 2 - 1; mz = rng() * 2 - 1; }
      return { moveX: mx, moveZ: mz, a: rng() < 0.1, b: (tick % 14) < 7 };
    };
  },
  /** Never touches anything: the throw goes off by itself after 3 seconds. */
  idle: () => () => ({ moveX: 0, moveZ: 0, a: false, b: false }),
};

/**
 * Runs a match to the end (or for `maxTicks`) with a bot and a checker.
 * @returns {{errors: string[], stats: object, snapshot: object, ticks: number, firstGoal: number[]}}
 */
export function runMatch(match, bot, opts = {}) {
  const maxTicks = opts.maxTicks || 60 * 900;
  const checker = makeChecker(match, opts);
  let s = match.snapshot();
  const firstGoal = [-1, -1];
  let n = 0;
  while (n < maxTicks && s.match.phase !== PHASE.FULL_TIME) {
    match.step(bot ? bot(s, n) : undefined);
    n++;
    s = checker.check();
    const ev = match.drainEvents();
    checker.events(ev, s);
    for (const e of ev) if (e.type === EVT.GOAL && firstGoal[e.team] < 0) firstGoal[e.team] = n / 60;
    if (opts.onTick) opts.onTick(s, ev, n);
  }
  return { errors: checker.errors, stats: checker.stats, snapshot: s, ticks: n, firstGoal };
}

// ---------------------------------------------------------------------------------------------
// Small set-up helpers for tests on prepared situations.

/** An input with nothing pressed. */
export const IDLE = Object.freeze({ moveX: 0, moveZ: 0, a: false, b: false });

/**
 * Steps until `until(state, eventsOfTheTick, allEvents)` is true; returns all the events seen.
 * `input` is an Input or a function (match, index) -> Input. Throws after `maxSeconds`.
 */
export function stepUntil(match, until, input, maxSeconds = 30) {
  const seen = [];
  const max = Math.round(maxSeconds * 60);
  for (let i = 0; i < max; i++) {
    match.step(typeof input === 'function' ? input(match, i) : input);
    const ev = match.drainEvents();
    for (const e of ev) seen.push(e);
    if (until(match.debug, ev, seen)) return seen;
  }
  throw new Error(`condition not reached within ${maxSeconds} s (phase ${match.debug.phase})`);
}

/** A match brought into open play (after the first throw-off). Needs the match factory. */
export function inPlay(createMatch, opts = {}) {
  const m = createMatch({ userTeam: -1, seed: 4, ...opts });
  stepUntil(m, (M) => M.phase === PHASE.PLAY && M.ball.holder > 0 && M.ball.holder !== 7, undefined, 15);
  m.drainEvents();
  return m;
}

/** Sets the ball free at (x, y, z) with a velocity; nobody holds it. */
export function freeBall(M, x, y, z, vx, vy, vz, lastTouch = -1) {
  const b = M.ball;
  if (b.holder >= 0) { const h = M.players[b.holder]; h.hasBall = false; h.arm = ARM.FREE; h.plan = 0; }
  b.holder = -1; b.state = BALL_STATE.LOOSE; b.kind = 0; b.to = -1; b.lastTouch = lastTouch; b.noHitT = 0;
  b.x = x; b.y = y; b.z = z; b.px = x; b.py = y; b.pz = z;
  M.held.valid = false;
  launchBall(b, vx, vy, vz);
}

/** Sends everybody but the listed ids off the floor, so that they cannot interfere. */
export function clearFloor(M, keep) {
  for (const p of M.players) {
    if (keep.includes(p.id)) continue;
    p.onCourt = false; p.x = 0; p.z = -10.6; p.vx = 0; p.vz = 0; p.hasBall = false;
    if (p.arm !== ARM.FREE) p.arm = ARM.FREE;
  }
}

/** Gives the ball to a player standing at (x, z). */
export function giveBall(M, id, x, z) {
  const p = M.players[id];
  p.x = x; p.z = z; p.y = 0; p.vx = 0; p.vz = 0; p.vy = 0; p.inArea = false;
  forceGive(M, p);
  M.possession = p.team;
  return p;
}

export { ARM };
