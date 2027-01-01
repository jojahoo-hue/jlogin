// Time keeping of the game loop. Pure logic: no DOM, no three.js (unit-tested in Node).
//
// - createStepper(): fixed-step accumulator. The simulation never waits for the renderer and never
//   runs more than a few steps per frame after a stall.
// - createGovernor(): watches the frame time measured on the visitor's device and walks a ladder of
//   cheaper and cheaper settings (render scale, then the floor reflection) for the best one that holds.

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
 * Frame intervals are locked to the display: a frame that costs 18 ms is shown after 33 ms on a
 * 60 Hz screen, and so is one that costs 31 ms. One step down the ladder therefore often buys
 * nothing that can be seen, and a ladder walked one step at a time cannot tell a phone that needs
 * four steps from one that no step will ever help (a browser capped at 30 frames per second, as in
 * iOS Low Power Mode, or a phone limited by its processor).
 *
 * So sustained slowness is answered by a search, not by a step:
 *   1. the bottom of the ladder is tried first. The frame rate is at its best at once, and the
 *      question "does the resolution matter at all here?" is answered in about a second;
 *   2. if the bottom is not clearly faster (`gain`), the picture is given back: the level the
 *      search started from, held for as long as the frame time stays in that regime;
 *   3. otherwise the governor climbs, by bisection (three trials at most), to the best level that
 *      still holds the frame time of the bottom (or a comfortable one, on a fast display).
 * Each trial is judged on the frames of `probeTime` seconds with its slowest tenth left out.
 *
 * Going up afterwards is slow and careful: a locked frame time says nothing about the headroom, so
 * a step up is a trial; when it fails the governor comes back down and waits twice as long before
 * trying again (up to `maxCalm`). A hitch (one long frame) is not a slow second: a frame counts for
 * at most twice the smoothed frame time.
 *
 * @param {object} [options]
 * @param {object[]} [options.ladder] settings, best first
 * @param {number} [options.slowMs] a smoothed frame time above this is too slow (default 21.5: under 47 fps)
 * @param {number} [options.fastMs] a smoothed frame time under this is comfortable (default 18.2: 55 fps and more)
 * @param {number} [options.downAfter] seconds of slow frames before a search (default 1.2)
 * @param {number} [options.calm] seconds of comfortable frames before trying a step up (default 6)
 * @param {number} [options.maxCalm] upper bound of the growing calm period (default 90)
 * @param {number} [options.gain] the share of the frame time that the bottom of the ladder must save for the resolution to be the cause (default 0.12)
 * @param {number} [options.probeTime] seconds of frames on which a level is judged during a search (default 0.8)
 * @param {function(object, number): void} [options.apply] called with the new setting and its index
 * @returns {{sample: function(number): boolean, level: function(): number, setting: function(): object,
 *            reset: function(): void, state: function(): object}}
 */
export function createGovernor(options = {}) {
  const ladder = options.ladder || GOVERNOR_LADDER;
  const bottom = ladder.length - 1;
  const slowMs = options.slowMs || 21.5;
  const fastMs = options.fastMs || 18.2;
  const downAfter = options.downAfter || 1.2;
  const baseCalm = options.calm || 6;
  const maxCalm = options.maxCalm || 90;
  const gain = options.gain || 0.12;
  const probeTime = options.probeTime || 0.8;
  const apply = options.apply || (() => {});
  const SETTLE = 0.35;
  const MAX_PATIENCE = 20;
  const win = new Float32Array(256); // the frames of one trial of a search
  let level = 0;
  let ema = 0;
  let slowT = 0;
  let fastT = 0;
  let calm = baseCalm;
  let trial = 0; // seconds left during which a drop counts as a failed step up
  let settle = 0; // seconds to ignore after a change (buffers are reallocated)
  let changes = 0;
  let searches = 0;
  let search = null; // { from, fromMs, lo, hi, hiMs, pass, n, t }: a search in progress
  let held = 0; // the frame time (ms) that no cheaper setting improves; 0: free to search
  let patience = downAfter; // seconds of slow frames before the next search (grows when searches follow each other)

  function set(next) {
    level = next;
    slowT = 0;
    fastT = 0;
    settle = SETTLE;
    ema = 0;
    changes++;
    apply(ladder[level], level);
  }

  /** Mean of the frames of the trial without its slowest tenth (hitches, the odd missed frame). */
  function windowMs(n) {
    const a = win.subarray(0, n);
    a.sort();
    const keep = Math.max(1, n - Math.ceil(n * 0.1));
    let sum = 0;
    for (let i = 0; i < keep; i++) sum += a[i];
    return sum / keep;
  }

  function startSearch() {
    search = { from: level, fromMs: ema, lo: level, hi: bottom, hiMs: 0, pass: 0, n: 0, t: 0 };
    searches++;
    held = 0;
    trial = 0;
    set(bottom);
  }

  function endSearch(at, ms, climbed) {
    search = null;
    // Still slow at the best level found: this is what the device can do, and it is not asked for more.
    held = ms > fastMs ? ms : 0;
    patience = Math.min(MAX_PATIENCE, patience * 2);
    if (climbed) calm = Math.min(maxCalm, Math.max(calm, baseCalm * 2)); // the level above has just been seen to fail
    if (at !== level) set(at);
  }

  /** One frame of a search. Returns true when the level changed. */
  function searchSample(dt, ms) {
    const s = search;
    if (s.n < win.length) win[s.n++] = ms;
    s.t += dt;
    if ((s.t < probeTime || s.n < 8) && s.n < win.length) return false;
    const m = windowMs(s.n);
    s.n = 0;
    s.t = 0;
    if (s.pass === 0) {
      // The bottom of the ladder: does the resolution matter at all?
      if (m > s.fromMs * (1 - gain)) { endSearch(s.from, s.fromMs, false); return true; }
      s.hiMs = m;
      s.pass = Math.max(fastMs, m * (1 + gain / 2));
    } else if (m <= s.pass) { s.hi = level; s.hiMs = m; } else s.lo = level;
    if (s.hi - s.lo <= 1) {
      const before = level;
      endSearch(s.hi, s.hiMs, true);
      return level !== before;
    }
    set((s.lo + s.hi) >> 1);
    return true;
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
      const raw = dt * 1000;
      if (search) return searchSample(dt, raw);
      const ms = ema === 0 ? raw : Math.min(raw, ema * 2); // a hitch is one slow frame, not a slow second
      const step = ms / 1000;
      ema = ema === 0 ? ms : ema + (ms - ema) * Math.min(1, step * 4); // time constant 0.25 s
      if (trial > 0) trial -= dt;
      if (held && ema < fastMs) held = 0; // whatever capped the frame rate is gone
      const tooSlow = held ? Math.max(slowMs, held * 1.25) : slowMs; // held: only a clear worsening asks for another search
      if (ema > tooSlow) {
        slowT += step;
        fastT = 0;
        if (trial > 0 && slowT >= downAfter && level < bottom) {
          calm = Math.min(maxCalm, calm * 2); // the last step up was too much
          trial = 0;
          set(level + 1);
          return true;
        }
        if (slowT >= patience) {
          if (level >= bottom) { slowT = 0; return false; }
          startSearch();
          return true;
        }
      } else if (ema < fastMs) {
        fastT += step;
        slowT = 0;
        if (fastT >= baseCalm) patience = downAfter;
        if (fastT >= calm && level > 0) {
          set(level - 1);
          trial = 4;
          return true;
        }
      } else {
        slowT = Math.max(0, slowT - step);
        fastT = 0;
      }
      return false;
    },
    level: () => level,
    setting: () => ladder[level],
    /** Back to the best setting (new pipeline). */
    reset() {
      level = 0; ema = 0; slowT = 0; fastT = 0; calm = baseCalm; trial = 0; settle = 0;
      search = null; held = 0; patience = downAfter;
      apply(ladder[0], 0);
    },
    state: () => ({
      level, frameMs: Math.round(ema * 10) / 10, calm, changes, searches, searching: !!search, held: held > 0,
      scale: ladder[level].scale, reflection: ladder[level].reflection,
    }),
  };
}
