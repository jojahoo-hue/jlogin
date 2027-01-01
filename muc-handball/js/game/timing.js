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
 * Two things keep the search out of the visitor's sight:
 *   - kinds of shot (`setKind`). Open play and the close-ups (replays, intro, result scene) are
 *     different workloads. What is learned is kept for each kind and applied on the cut that
 *     brings it back, where a change of resolution cannot be seen; nothing is searched again. A
 *     search is only ever judged on frames of one kind: a cut to another kind interrupts it, and
 *     it is taken up, trial by trial, on the cut back;
 *   - quiet moments (`sample(dt, quiet)`). The look at the bottom of the ladder is half the
 *     resolution for about a second. It waits for a moment when nobody reads the picture (a cut, a
 *     dead ball, a card over the scene), for `maxWait` seconds of slow frames at most. What it
 *     proves is unchanged: the same frames of the same kind of shot, only later.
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
 * @param {number} [options.maxWait] seconds of slow frames a search waits for a quiet moment (default 8)
 * @param {string} [options.kind] the kind of shot at the start (default 'play')
 * @param {function(object, number): void} [options.apply] called with the new setting and its index
 * @returns {{sample: function(number, boolean=): boolean, setKind: function(string): boolean, level: function(): number,
 *            setting: function(): object, reset: function(): void, state: function(): object}}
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
  const maxWait = options.maxWait >= 0 ? options.maxWait : 8;
  const firstKind = options.kind || 'play';
  const apply = options.apply || (() => {});
  const SETTLE = 0.35;
  const MAX_PATIENCE = 20;
  const win = new Float32Array(256); // the frames of one trial of a search
  /**
   * What is known of one kind of shot. level: the setting it is shown with; held: the frame time (ms)
   * that no cheaper setting improves (0: free to search); calm: seconds of comfortable frames before
   * a step up; patience: seconds of slow frames before the next search (grows when searches follow
   * each other); slowT, fastT: seconds of slow and of comfortable frames seen so far (shots of one
   * kind add up); trial: seconds left during which a drop counts as a failed step up; owed: a search
   * that a cut interrupted, or that never found its quiet moment, to be taken up on the cut back.
   * A kind met for the first time starts from what the kind before it knows.
   */
  const fresh = (from) => ({ level: from ? from.level : 0, held: from ? from.held : 0, calm: baseCalm, patience: downAfter, slowT: 0, fastT: 0, trial: 0, owed: null });
  let kind = firstKind;
  let k = fresh(null);
  let kinds = new Map([[kind, k]]);
  let shown = 0; // the level on the screen
  let ema = 0;
  let settle = 0; // seconds to ignore after a change (buffers are reallocated)
  let changes = 0;
  let searches = 0;
  let search = null; // { from, fromMs, lo, hi, hiMs, pass, n, t }: a search in progress

  function show(next) {
    if (next === shown) return;
    shown = next;
    changes++;
    apply(ladder[next], next);
  }

  function set(next) {
    k.level = next;
    k.slowT = 0;
    k.fastT = 0;
    settle = SETTLE;
    ema = 0;
    show(next);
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

  /** A search from the level of this kind. @param {number} fromMs the frame time that asks for it */
  const newSearch = (fromMs) => ({ from: k.level, fromMs, lo: k.level, hi: bottom, hiMs: 0, pass: 0, n: 0, t: 0, at: bottom, begun: false });

  /** Starts a search, or takes up one that a cut interrupted (its trial in progress starts again). */
  function startSearch(s) {
    search = s;
    s.n = 0;
    s.t = 0;
    if (!s.begun) { s.begun = true; searches++; }
    k.held = 0;
    k.owed = null;
    k.trial = 0;
    set(s.at);
  }

  function endSearch(at, ms, climbed) {
    search = null;
    // Still slow at the best level found: this is what the device can do, and it is not asked for more.
    k.held = ms > fastMs ? ms : 0;
    k.patience = Math.min(MAX_PATIENCE, k.patience * 2);
    if (climbed) k.calm = Math.min(maxCalm, Math.max(k.calm, baseCalm * 2)); // the level above has just been seen to fail
    if (at !== k.level) set(at);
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
    } else if (m <= s.pass) { s.hi = k.level; s.hiMs = m; } else s.lo = k.level;
    if (s.hi - s.lo <= 1) {
      const before = k.level;
      endSearch(s.hi, s.hiMs, true);
      return k.level !== before;
    }
    s.at = (s.lo + s.hi) >> 1;
    set(s.at);
    return true;
  }

  return {
    /**
     * Feeds one frame interval. Frames longer than a quarter of a second are ignored (tab switch,
     * garbage collection, a menu opening): they say nothing about rendering speed.
     * @param {number} dt seconds since the previous frame
     * @param {boolean} [quiet] false while the visitor reads the picture (open play, the middle of
     *        a replay): a search then waits, `maxWait` seconds at most. Default true.
     * @returns {boolean} true when the setting changed
     */
    sample(dt, quiet = true) {
      if (!(dt > 0) || dt > 0.25) return false;
      if (settle > 0) { settle -= dt; return false; }
      const raw = dt * 1000;
      if (search) return searchSample(dt, raw);
      const ms = ema === 0 ? raw : Math.min(raw, ema * 2); // a hitch is one slow frame, not a slow second
      const step = ms / 1000;
      ema = ema === 0 ? ms : ema + (ms - ema) * Math.min(1, step * 4); // time constant 0.25 s
      if (k.trial > 0) k.trial -= dt;
      if (k.held && ema < fastMs) k.held = 0; // whatever capped the frame rate is gone
      const tooSlow = k.held ? Math.max(slowMs, k.held * 1.25) : slowMs; // held: only a clear worsening asks for another search
      if (ema > tooSlow) {
        k.slowT += step;
        k.fastT = 0;
        if (k.trial > 0 && k.slowT >= downAfter && k.level < bottom) {
          k.calm = Math.min(maxCalm, k.calm * 2); // the last step up was too much
          k.trial = 0;
          set(k.level + 1);
          return true;
        }
        if (k.slowT >= k.patience) {
          if (k.level >= bottom) { k.slowT = 0; return false; }
          if (!quiet && k.slowT < k.patience + maxWait) return false; // the look at the bottom waits for a moment when it is not seen
          startSearch(newSearch(ema));
          return true;
        }
      } else if (ema < fastMs) {
        k.fastT += step;
        k.slowT = 0;
        if (k.fastT >= baseCalm) k.patience = downAfter;
        if (k.fastT >= k.calm && k.level > 0 && quiet) { // a step up is a trial too: it begins where a failure shows least
          set(k.level - 1);
          k.trial = 4;
          return true;
        }
      } else {
        k.slowT = Math.max(0, k.slowT - step);
        k.fastT = 0;
      }
      return false;
    },
    /**
     * The picture cuts to another kind of shot: another workload. Call it on the cut itself. What
     * was learned of the kind left is kept; what is known of the new one is applied at once (a cut
     * hides the change). A search that the cut interrupts is not judged on frames of two workloads:
     * the kind left keeps the level the search started from, and the search is taken up where it
     * was on the cut that brings the kind back. So is a search that waited in vain for a quiet moment.
     * @param {string} name 'play', 'close', ...
     * @returns {boolean} true when the setting changed
     */
    setKind(name) {
      if (!name || name === kind) return false;
      const before = shown;
      if (search) {
        k.owed = search;
        k.level = search.from;
        search = null;
      } else if (k.slowT >= k.patience && k.level < bottom) {
        k.owed = newSearch(ema);
        k.slowT = 0;
      }
      let next = kinds.get(name);
      if (!next) { next = fresh(k); kinds.set(name, next); }
      // What the kind left has proved (no cheaper setting improves this frame time: a capped browser,
      // a phone limited by its processor) is not asked again of the same frame time in another kind.
      if (next.owed && !next.owed.begun && k.held > 0 && next.owed.fromMs <= k.held * 1.25) { next.owed = null; next.held = k.held; }
      kind = name;
      k = next;
      ema = 0;
      settle = SETTLE; // the first frames of a shot build it (bodies, buffers): they are not its speed
      if (k.owed) startSearch(k.owed); else show(k.level);
      return shown !== before;
    },
    level: () => k.level,
    setting: () => ladder[k.level],
    /** Back to the best setting, everything learned forgotten (new pipeline). */
    reset() {
      k = fresh(null);
      kinds = new Map([[kind, k]]);
      ema = 0;
      settle = 0;
      search = null;
      shown = 0;
      apply(ladder[0], 0);
    },
    state: () => ({
      level: k.level, frameMs: Math.round(ema * 10) / 10, calm: k.calm, changes, searches, searching: !!search, held: k.held > 0,
      scale: ladder[k.level].scale, reflection: ladder[k.level].reflection, kind, waiting: !search && k.slowT >= k.patience && k.level < bottom,
    }),
  };
}
