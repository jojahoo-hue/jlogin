// Time keeping of the game loop. Pure logic: no DOM, no three.js (unit-tested in Node).
//
// - createStepper(): fixed-step accumulator. The simulation never waits for the renderer and never
//   runs more than a few steps per frame after a stall.
// - createGovernor(): watches the frame time measured on the visitor's device and walks a ladder of
//   cheaper and cheaper settings (render scale, then the floor reflection), with hysteresis.

/**
 * Fixed-step accumulator.
 * @param {number} step seconds per simulation tick
 * @param {number} [maxSteps] most ticks run for one frame; the time beyond is dropped
 * @returns {{advance: function(number): number, alpha: function(): number, reset: function(): void}}
 */
export function createStepper(step, maxSteps = 4) {
  let acc = 0;
  return {
    /** Adds `dt` seconds of real time; returns how many ticks to run now. */
    advance(dt) {
      if (!(dt > 0)) return 0;
      acc += dt;
      let n = Math.floor(acc / step + 1e-9);
      if (n > maxSteps) {
        n = maxSteps;
        acc = n * step; // a stall: forget the backlog instead of fast-forwarding the match
      }
      acc -= n * step;
      if (acc < 0) acc = 0;
      return n;
    },
    /** Position of "now" between the two latest ticks, 0..1 (what is shown runs one tick behind). */
    alpha() { return Math.min(1, Math.max(0, acc / step)); },
    reset() { acc = 0; },
  };
}

/** The ladder of settings, best first. `reflection` is the strength of the planar floor reflection. */
export const GOVERNOR_LADDER = Object.freeze([
  Object.freeze({ scale: 1, reflection: 1 }),
  Object.freeze({ scale: 0.88, reflection: 1 }),
  Object.freeze({ scale: 0.78, reflection: 1 }),
  Object.freeze({ scale: 0.78, reflection: 0 }),
  Object.freeze({ scale: 0.68, reflection: 0 }),
  Object.freeze({ scale: 0.58, reflection: 0 }),
  Object.freeze({ scale: 0.5, reflection: 0 }),
]);

/**
 * Frame-time governor.
 *
 * Going down is quick (the picture stutters: act within about a second). Going up is slow and
 * careful: the frame time of a display locked to its refresh rate says nothing about the headroom,
 * so a step up is a trial; when it fails the governor comes back down and waits twice as long before
 * trying again (up to `maxCalm`).
 *
 * Going down is a trial too. A browser that caps frames at 30 per second (iOS Low Power Mode) and a
 * phone whose processor, not its graphics chip, is the limit show slow frames that no resolution
 * can cure. So a descent is watched: if `probeDepth` steps have not bought `gainMs` milliseconds,
 * the governor gives the picture back (the level the descent started from) and holds it for as long
 * as the frame time stays where it was.
 *
 * @param {object} [options]
 * @param {object[]} [options.ladder] settings, best first
 * @param {number} [options.slowMs] a smoothed frame time above this is too slow (default 21.5: under 47 fps)
 * @param {number} [options.fastMs] a smoothed frame time under this is comfortable (default 18.2: 55 fps and more)
 * @param {number} [options.downAfter] seconds of slow frames before a step down (default 1.2)
 * @param {number} [options.calm] seconds of comfortable frames before trying a step up (default 6)
 * @param {number} [options.maxCalm] upper bound of the growing calm period (default 90)
 * @param {number} [options.probeDepth] steps down tried before judging that they do not help (default 3: the reflection is off by then)
 * @param {number} [options.gainMs] what a descent must gain on the smoothed frame time to be worth it (default 1.5)
 * @param {function(object, number): void} [options.apply] called with the new setting and its index
 * @returns {{sample: function(number): boolean, level: function(): number, setting: function(): object,
 *            reset: function(): void, state: function(): object}}
 */
export function createGovernor(options = {}) {
  const ladder = options.ladder || GOVERNOR_LADDER;
  const slowMs = options.slowMs || 21.5;
  const fastMs = options.fastMs || 18.2;
  const downAfter = options.downAfter || 1.2;
  const baseCalm = options.calm || 6;
  const maxCalm = options.maxCalm || 90;
  const apply = options.apply || (() => {});
  let level = 0;
  let ema = 0;
  let slowT = 0;
  let fastT = 0;
  let calm = baseCalm;
  let trial = 0; // seconds left during which a drop counts as a failed step up
  let settle = 0; // seconds to ignore after a change (buffers are reallocated)
  let changes = 0;
  const probeDepth = options.probeDepth || 3;
  const gainMs = options.gainMs || 1.5;
  let probe = null; // { from, ms }: a descent in progress, the level and the frame time it started from
  let held = 0; // frame time (ms) at which cheaper settings were found useless; 0: free to step down

  function set(next) {
    level = next;
    slowT = 0;
    fastT = 0;
    settle = 0.35;
    ema = 0;
    changes++;
    apply(ladder[level], level);
  }

  return {
    /**
     * Feeds one frame interval. Frames longer than a quarter of a second are ignored (tab switch,
     * garbage collection, a menu opening): they say nothing about rendering speed.
     * @param {number} dt seconds since the previous frame
     * @returns {boolean} true when the setting changed
     */
    sample(dt) {
      if (!(dt > 0) || dt > 0.25) return false;
      if (settle > 0) { settle -= dt; return false; }
      const ms = dt * 1000;
      ema = ema === 0 ? ms : ema + (ms - ema) * Math.min(1, dt * 4); // time constant 0.25 s
      if (trial > 0) trial -= dt;
      if (ema > slowMs) {
        slowT += dt;
        fastT = 0;
        if (slowT >= downAfter) {
          if (probe && ema <= probe.ms - gainMs) probe = null; // the cheaper settings help: carry on
          if (probe && (level - probe.from >= probeDepth || level === ladder.length - 1)) {
            // Nothing gained: the frame time is not bound by the resolution. Give the picture back.
            const back = probe.from;
            held = probe.ms;
            probe = null;
            trial = 0;
            set(back);
            return true;
          }
          if (held && ema > held * 1.25) held = 0; // it got clearly worse since: worth another try
          if (held || level >= ladder.length - 1) { slowT = 0; return false; }
          if (trial > 0) calm = Math.min(maxCalm, calm * 2); // the last step up was too much
          trial = 0;
          if (!probe) probe = { from: level, ms: ema };
          set(level + 1);
          return true;
        }
      } else if (ema < fastMs) {
        probe = null;
        held = 0;
        fastT += dt;
        slowT = 0;
        if (fastT >= calm && level > 0) {
          set(level - 1);
          trial = 4;
          return true;
        }
      } else {
        probe = null; // out of the slow zone: the descent did its job
        slowT = Math.max(0, slowT - dt);
        fastT = 0;
      }
      return false;
    },
    level: () => level,
    setting: () => ladder[level],
    /** Back to the best setting (new pipeline). */
    reset() { level = 0; ema = 0; slowT = 0; fastT = 0; calm = baseCalm; trial = 0; settle = 0; probe = null; held = 0; apply(ladder[0], 0); },
    state: () => ({ level, frameMs: Math.round(ema * 10) / 10, calm, changes, held: held > 0, scale: ladder[level].scale, reflection: ladder[level].reflection }),
  };
}
