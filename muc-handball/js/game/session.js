// One match in progress, seen from the presentation layer: the simulation, the two latest
// snapshots, the events, and what the presentation needs to know about them (the last shot, a goal
// worth a replay, the end). Pure logic: no DOM and no three.js (unit-tested in Node).
import { createMatch, DT } from './sim/index.js';
import { EVT, PHASE } from './sim/contracts.js';
import { blendSnapshots, makeBlend, turnSnapshot, turnEvent, stickToInput, makeResult } from './snapshots.js';

export { DT };

const REPLAY_DELAY = 1.9; // seconds of live celebration before a goal is replayed
const TRACK_TICKS = 420; // seven seconds (the length of the pose tape) of where everybody stood: what a replay camera is chosen on
const TRACK_STRIDE = 4 + 14 * 5; // time, ball x y z, then x y z facing top for each player
const ARMS_UP = { block: 1, windup: 1, throw: 1, catch: 1, reach: 1 };

/**
 * @param {object} choice
 * @param {'match'|'penalties'} [choice.mode]
 * @param {'F'|'M'} [choice.category]
 * @param {'easy'|'normal'|'hard'} [choice.difficulty]
 * @param {number} [choice.halfSeconds]
 * @param {boolean} [choice.demo] both teams played by the computer
 * @param {number} [choice.seed]
 * @param {{name: string, short: string}[]} [choice.teams]
 * @param {object} [extras] bot: function(snapshot, tick) -> Input, plays the user's part (tests, demos)
 */
export function createSession(choice = {}, extras = {}) {
  const mode = choice.mode === 'penalties' ? 'penalties' : 'match';
  const demo = !!choice.demo;
  const options = {
    mode,
    category: choice.category === 'M' ? 'M' : 'F',
    difficulty: ['easy', 'normal', 'hard'].includes(choice.difficulty) ? choice.difficulty : 'easy',
    halfSeconds: Number(choice.halfSeconds) > 0 ? Number(choice.halfSeconds) : 120,
    seed: Number.isFinite(choice.seed) ? choice.seed | 0 : 1,
    userTeam: demo ? -1 : 0,
  };
  if (Array.isArray(choice.teams) && choice.teams.length === 2) options.teams = choice.teams;
  const match = createMatch(options);
  // The shoot-out is shown rotated by half a turn: see snapshots.js.
  const turned = mode === 'penalties';
  const bot = typeof extras.bot === 'function' ? extras.bot : null;
  const scratch = makeBlend();
  const padInput = { moveX: 0, moveZ: 0, a: false, b: false };

  const take = () => (turned ? turnSnapshot(match.snapshot()) : match.snapshot());
  let latest = take();
  let previous = latest;
  let raw = bot ? match.snapshot() : null; // what a bot reads: the simulation's own axes
  let lastShot = null;
  let replay = null;
  let finishedAt = -1;
  let goals = 0;
  const track = new Float32Array(TRACK_TICKS * TRACK_STRIDE);
  let trackHead = 0;
  let trackCount = 0;

  /** Remembers where the ball and the 14 players are on this tick (a ring of TRACK_TICKS ticks). */
  function writeTrack(snap) {
    let o = trackHead * TRACK_STRIDE;
    track[o++] = snap.time;
    track[o++] = snap.ball.x; track[o++] = snap.ball.y; track[o++] = snap.ball.z;
    for (let i = 0; i < 14; i++) {
      const p = snap.players[i];
      track[o++] = p.x; track[o++] = p.y; track[o++] = p.z; track[o++] = p.facing;
      // how high the body reaches: raised arms (a block, a throw) hide more than a head does
      track[o++] = p.y + p.height * (ARMS_UP[p.arm] || p.stance === 'jump' ? 1.18 : 1);
    }
    trackHead = (trackHead + 1) % TRACK_TICKS;
    if (trackCount < TRACK_TICKS) trackCount++;
  }

  /** The ticks with from <= time <= to, oldest first, as plain objects. */
  function trackBetween(from, to) {
    const frames = [];
    for (let n = 0; n < trackCount; n++) {
      let o = ((trackHead - trackCount + n + TRACK_TICKS) % TRACK_TICKS) * TRACK_STRIDE;
      const time = track[o++];
      if (time < from - 1e-4 || time > to + 1e-4) continue;
      const frame = { time, ball: { x: track[o++], y: track[o++], z: track[o++] }, players: [] };
      for (let i = 0; i < 14; i++) frame.players.push({ x: track[o++], y: track[o++], z: track[o++], facing: track[o++], top: track[o++] });
      frames.push(frame);
    }
    return frames;
  }

  const session = {
    options,
    demo,
    turned,
    match,
    roster: match.roster,
    /** Identifies the 14 bodies of this match. */
    rosterKey: `${options.category}:${options.seed}`,
    get latest() { return latest; },
    get previous() { return previous; },
    get time() { return latest.time; },
    get hasBot() { return !!bot; },
    /** Simulation time at which the final signal sounded, -1 before. */
    get finishedAt() { return finishedAt; },
    get finished() { return finishedAt >= 0; },

    /**
     * Advances the match by one tick.
     * @param {?object} input simulation Input (world axes of the simulation), or null
     * @returns {object[]} the events of this tick, in presented coordinates
     */
    step(input) {
      match.step(input || undefined);
      previous = latest;
      latest = take();
      if (mode === 'match') writeTrack(latest);
      if (bot) raw = turned ? match.snapshot() : latest;
      const events = match.drainEvents();
      for (const e of events) {
        if (turned) turnEvent(e);
        if (e.type === EVT.RELEASE && e.kind === 'shot') {
          const by = latest.players[e.by];
          lastShot = { time: latest.time, by: e.by, x: e.x, z: e.z, hand: by && by.hand === 'L' ? 'L' : 'R', players: latest.players.map((p) => ({ x: p.x, z: p.z })) };
        } else if (e.type === EVT.GOAL) {
          goals++;
          const wanted = mode === 'match' && (demo || e.team === options.userTeam);
          if (wanted && lastShot && latest.time - lastShot.time < 3) {
            replay = {
              due: latest.time + REPLAY_DELAY, goalTime: latest.time, releaseTime: lastShot.time, team: e.team, scorer: e.scorer,
              side: latest.ball.x >= 0 ? 1 : -1, shooter: { x: lastShot.x, z: lastShot.z }, shooterId: lastShot.by, shooterHand: lastShot.hand, players: lastShot.players, index: goals,
              track: null,
            };
          }
        } else if (e.type === EVT.FULL_TIME && finishedAt < 0) {
          finishedAt = latest.time;
          replay = null;
        }
      }
      if (replay && latest.match.phase !== PHASE.GOAL && latest.time > replay.due) replay = null; // too late: play has resumed
      return events;
    },

    /** The state to show at `alpha` (0..1) between the two latest ticks. */
    blend(alpha) {
      if (alpha >= 1) return latest;
      return blendSnapshots(previous, latest, alpha, scratch, DT);
    },

    /**
     * Input of the user for the next tick.
     * @param {{sx: number, sy: number, a: boolean, b: boolean}} pad screen stick and buttons
     * @param {{rx: number, rz: number, fx: number, fz: number}} basis from director.basis()
     */
    inputFromPad(pad, basis) {
      return stickToInput(pad, basis, { turned, explicitAim: mode === 'penalties' }, padInput);
    },

    /** Input chosen by the bot for the next tick (null without a bot). */
    inputFromBot() { return bot ? bot(raw, match.tick) : null; },

    /**
     * A goal replay that is due now, or null. Returned once. `track` is where the ball and everybody
     * were on each tick from 1.6 s before the release until now ({ time, ball, players: [{ x, y, z,
     * facing, top }] }): the replay camera is chosen on the picture it will have all along.
     */
    takeReplay() {
      if (!replay || latest.time < replay.due) return null;
      const r = replay;
      replay = null;
      r.track = trackBetween(r.releaseTime - 1.6, latest.time);
      return r;
    },

    /** Forgets a pending replay (fast-forward, end of the match). */
    dropReplay() { replay = null; },

    /** What the result screen needs. */
    result() { return makeResult(latest); },
  };
  return session;
}
