// One match in progress, seen from the presentation layer: the simulation, the two latest
// snapshots, the events, and what the presentation needs to know about them (the last shot, a goal
// worth a replay, the end). Pure logic: no DOM and no three.js (unit-tested in Node).
import { createMatch, DT } from './sim/index.js';
import { EVT, PHASE, COURT } from './sim/contracts.js';
import { blendSnapshots, makeBlend, turnSnapshot, turnEvent, stickToInput, makeResult, KEEPER_TOUCH } from './snapshots.js';

export { DT, KEEPER_TOUCH };

const REPLAY_DELAY = 1.9; // seconds of live celebration before a goal is replayed
/**
 * Seconds of match time (the match clock: it stops with the referee, and during a replay) between
 * two replays. The visitor's team scores about 14 goals in a match of 2 x 120 s on the default
 * level: replaying each one made a third of the match a replay. The first goal is always replayed,
 * then a goal only when the replay before it was due at least this long ago: five to seven replays
 * in such a match. The other goals keep their live celebration.
 */
export const REPLAY_GAP = 35;
const TRACK_TICKS = 420; // seven seconds (the length of the pose tape) of where everybody stood: what a replay camera is chosen on
const TRACK_STRIDE = 4 + 14 * 5; // time, ball x y z, then x y z facing top for each player
const ARMS_UP = { block: 1, windup: 1, throw: 1, catch: 1, reach: 1 };
// A goalkeeper's touch and what becomes of the ball (see shotKeptOut).
const CLEAR_SIDE = 0.25; // past the post: the centre of the ball this far outside its inner edge (post 0.08 m, ball 0.09 m)
const SOON = 0.35; // seconds: a ball this close to the line meets nothing more on its way
const OFF_KEEPER = 0.9; // metres: further than this from the goalkeeper and going away, it will not hit the keeper again

/**
 * Is a shot that the goalkeeper has touched kept out for good? True when the ball is in somebody's
 * hands, out of play, no longer going to the goal line, behind it beside the goal, or about to pass
 * the post. False while it may still cross the line between the posts: a goalkeeper who gets a
 * hand to a ball that goes in has made no save, and nothing may say so.
 *
 * A ball in the air that is still going towards the goal is only given as "past the post" when it
 * can no longer meet the goalkeeper on its way (a second contact sends it anywhere), and never as
 * "over the bar" before it is: balls that looked high have dropped under it. Over 840 matches and
 * shoot-outs this says nothing false, three saves in four are known on the tick of the touch and
 * nine in ten within 0.2 s; the others (a ball that trickles or loops towards the line) when it is clear.
 * @param {object} snap Snapshot of the tick
 * @param {number} side +1 | -1, the goal line (x = side * 20) the shot was going to
 * @param {?{x: number, z: number}} [keeper] the goalkeeper who touched it
 */
export function shotKeptOut(snap, side, keeper = null) {
  const b = snap.ball;
  if (b.holder >= 0 || snap.match.phase !== PHASE.PLAY) return true;
  const toLine = COURT.halfLength - side * b.x;
  const speed = side * b.vx;
  if (toLine <= 0) return Math.abs(b.z) > COURT.goalHalfWidth || b.y > COURT.goalHeight; // behind the line: beside the goal, or in it
  let clear = true; // of the goalkeeper: out of reach and going away
  let behind = false; // between the goalkeeper and the goal line
  if (keeper) {
    const dx = b.x - keeper.x;
    const dz = b.z - keeper.z;
    clear = Math.hypot(dx, dz) > OFF_KEEPER && dx * b.vx + dz * b.vz > 0;
    behind = toLine < COURT.halfLength - side * keeper.x - 0.1;
  }
  // Coming back out. (Off the post and back onto the goalkeeper, it can still go in.)
  if (speed <= 0) return clear || !behind;
  // Where it crosses the line: the air slows the ball along its path, so this point is exact as
  // long as the ball touches nothing.
  const t = toLine / speed;
  const wide = COURT.goalHalfWidth + CLEAR_SIDE;
  if (Math.abs(b.z + b.vz * t) <= wide) return false;
  return clear || t <= SOON || (Math.abs(b.z) > wide && b.z * b.vz >= 0);
}

/**
 * @param {object} choice
 * @param {'match'|'penalties'} [choice.mode]
 * @param {'F'|'M'} [choice.category]
 * @param {'easy'|'normal'|'hard'} [choice.difficulty]
 * @param {number} [choice.halfSeconds]
 * @param {boolean} [choice.demo] both teams played by the computer (a demonstration: the goals of both are replayed)
 * @param {number} [choice.seed]
 * @param {{name: string, short: string}[]} [choice.teams]
 * @param {object} [extras] bot: function(snapshot, tick) -> Input, plays the user's part (tests, demos);
 *        replayGap: seconds between two replays instead of REPLAY_GAP (0: every goal, for the tests of the replay cameras)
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
  const replayGap = Number.isFinite(extras.replayGap) ? Math.max(0, extras.replayGap) : REPLAY_GAP;
  const scratch = makeBlend();
  const padInput = { moveX: 0, moveZ: 0, a: false, b: false };

  const take = () => (turned ? turnSnapshot(match.snapshot()) : match.snapshot());
  let latest = take();
  let previous = latest;
  let raw = bot ? match.snapshot() : null; // what a bot reads: the simulation's own axes
  let lastShot = null;
  let replay = null;
  let played = 0; // seconds on the match clock so far
  let replayed = -Infinity; // the match clock when the latest replay that was handed out was due
  let replayedBefore = -Infinity;
  let finishedAt = -1;
  let goals = 0;
  // The goalkeeper's first touch of the current shot, until the ball is in hands again:
  // { event, side, team, tick, user, credit (saves the statistics counted for it), said }. See shotKeptOut().
  let touch = null;
  const conceded = { user: 0, teams: [0, 0] }; // saves counted by the simulation for balls that went in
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

  /** The save that stands: the 'save' event of the touch, for the listeners of this tick. */
  function announce() {
    touch.said = true;
    return { ...touch.event, type: EVT.SAVE, tick: latest.tick, touched: true };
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
    /** Seconds on the match clock so far (it stops with the referee). */
    get played() { return played; },

    /**
     * Advances the match by one tick.
     *
     * A save is announced only when it is one. The simulation reports every touch of a shot by a
     * goalkeeper as a 'save', and about one touched ball in ten goes in all the same, a fifth of a
     * second later: here the touch becomes a KEEPER_TOUCH event, and the 'save' event (same fields,
     * plus `touched: true`) follows on the tick the ball is kept out for good (shotKeptOut: the very
     * tick of the touch for a ball parried back or past the post), or never when the goal is given.
     * @param {?object} input simulation Input (world axes of the simulation), or null
     * @returns {object[]} the events of this tick, in presented coordinates
     */
    step(input) {
      match.step(input || undefined);
      previous = latest;
      latest = take();
      if (mode === 'match') writeTrack(latest);
      if (bot) raw = turned ? match.snapshot() : latest;
      const ran = previous.match.realTimeLeft - latest.match.realTimeLeft; // (negative when a new half begins)
      if (ran > 0 && ran < 1) played += ran;
      const events = match.drainEvents();
      for (let n = 0; n < events.length; n++) {
        const e = events[n];
        if (turned) turnEvent(e);
        if (e.type === EVT.SAVE) {
          e.type = KEEPER_TOUCH;
          const keeper = latest.players[e.by];
          if (!touch && keeper) {
            const team = keeper.team;
            touch = {
              event: e, side: -latest.match.dir[team], team, said: false, tick: latest.tick, // (a team defends the goal behind it)
              user: Math.max(0, latest.stats.user.saves - previous.stats.user.saves),
              credit: Math.max(0, latest.stats.teams[team].saves - previous.stats.teams[team].saves),
            };
          }
        } else if (e.type === EVT.PENALTY_RESULT && !e.scored && touch && !touch.said) {
          events.splice(n++, 0, announce()); // the keeper's save comes before the verdict of the throw
        }
        if (e.type === EVT.RELEASE && e.kind === 'shot') {
          touch = null;
          const by = latest.players[e.by];
          lastShot = { time: latest.time, by: e.by, x: e.x, z: e.z, hand: by && by.hand === 'L' ? 'L' : 'R', players: latest.players.map((p) => ({ x: p.x, z: p.z })) };
        } else if (e.type === EVT.GOAL) {
          if (touch) {
            // Touched, and in: whatever the statistics still count as a save for this ball is not one.
            // (in a match the simulation takes the team's save back itself on the tick of the goal)
            const undone = latest.tick === touch.tick ? 0 : Math.max(0, previous.stats.teams[touch.team].saves - latest.stats.teams[touch.team].saves);
            conceded.user += touch.user;
            conceded.teams[touch.team] += Math.max(0, touch.credit - undone);
            touch = null;
          }
          goals++;
          // The visitor's goals (every goal of a demonstration), spaced out: see REPLAY_GAP.
          // (The clock is stopped from the goal to the throw-off: the replay is due at this very reading.)
          const wanted = mode === 'match' && (demo || e.team === options.userTeam) && played - replayed >= replayGap;
          if (wanted && lastShot && latest.time - lastShot.time < 3) {
            replay = {
              due: latest.time + REPLAY_DELAY, clock: played, goalTime: latest.time, releaseTime: lastShot.time, team: e.team, scorer: e.scorer,
              side: latest.ball.x >= 0 ? 1 : -1, shooter: { x: lastShot.x, z: lastShot.z }, shooterId: lastShot.by, shooterHand: lastShot.hand, players: lastShot.players, index: goals,
              track: null,
            };
          }
        } else if (e.type === EVT.FULL_TIME && finishedAt < 0) {
          finishedAt = latest.time;
          replay = null;
        }
      }
      if (touch && !touch.said && shotKeptOut(latest, touch.side, latest.players[touch.event.by])) events.push(announce());
      if (touch && touch.said && latest.ball.holder >= 0) touch = null; // that shot is over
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
      replayedBefore = replayed;
      replayed = r.clock;
      return r;
    },

    /**
     * Forgets a pending replay (fast-forward, end of the match). With the replay that takeReplay()
     * has just returned: it could not be shown after all, and does not count for the spacing.
     * @param {?object} [taken]
     */
    dropReplay(taken = null) {
      replay = null;
      if (taken && taken.clock === replayed) replayed = replayedBefore;
    },

    /** What the result screen needs (a ball touched by a goalkeeper that went in is not among the saves). */
    result() { return makeResult(latest, conceded); },
  };
  return session;
}
