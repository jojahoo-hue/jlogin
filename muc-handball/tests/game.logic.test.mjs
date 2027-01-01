// Logic of the game assembly that runs without a browser: interpolation between simulation ticks,
// the stick rotated into world axes, the fixed-step clock, the frame-time governor, the replay tape
// and the match session (events, replays, half-turned shoot-out).
import test from 'node:test';
import { promptSnapshot } from '../js/game/snapshots.js';
import assert from 'node:assert/strict';
import { lerpAngle, lerpPhase, makeBlend, blendSnapshots, turnSnapshot, turnEvent, stickToInput, makeResult } from '../js/game/snapshots.js';
import { createStepper, createGovernor, GOVERNOR_LADDER } from '../js/game/timing.js';
import { createTape, createReplayClock } from '../js/game/replay.js';
import { createSession, shotKeptOut, KEEPER_TOUCH, REPLAY_GAP, DT } from '../js/game/session.js';
import { createMatch } from '../js/game/sim/index.js';
import { EVT, PHASE } from '../js/game/sim/contracts.js';
import { crowdBump } from '../js/game/options.js';
import { BOTS, PENALTY_BOTS } from '../js/game/sim/testkit.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('angles and cyclic phases take the short way round', () => {
  assert.ok(near(lerpAngle(3.0, -3.0, 0.5), Math.PI, 0.2) || near(lerpAngle(3.0, -3.0, 0.5), -Math.PI, 0.2));
  assert.ok(near(lerpAngle(0.2, 0.6, 0.25), 0.3));
  const p = lerpPhase(0.9, 0.1, 0.5);
  assert.ok(near(p, 0, 1e-6) || near(p, 1, 1e-6), `phase wraps (${p})`);
});

test('the shown state is a blend of the two latest ticks, and teleports are not blended', () => {
  const m = createMatch({ mode: 'match', seed: 4, category: 'F', difficulty: 'easy', halfSeconds: 30, userTeam: -1 });
  for (let i = 0; i < 400; i++) m.step();
  const a = m.snapshot();
  m.step();
  const b = m.snapshot();
  const out = blendSnapshots(a, b, 0.25, makeBlend(), DT);
  for (let i = 0; i < 14; i++) {
    assert.ok(near(out.players[i].x, a.players[i].x + (b.players[i].x - a.players[i].x) * 0.25, 1e-9));
    assert.equal(out.players[i].action, b.players[i].action);
    assert.equal(out.players[i].id, i);
  }
  assert.ok(near(out.ball.y, a.ball.y + (b.ball.y - a.ball.y) * 0.25, 1e-9));
  assert.equal(out.match.phase, b.match.phase);
  assert.deepEqual(out.match.score, b.match.score);
  assert.ok(out.time > a.time - 1e-9 && out.time < b.time + 1e-9);
  // a player moved by more than a stride in one tick is a repositioning: shown where it is now
  const c = JSON.parse(JSON.stringify(b));
  c.players[5].x += 6;
  const cut = blendSnapshots(b, c, 0.5, makeBlend(), DT);
  assert.equal(cut.players[5].x, c.players[5].x);
  // blending never writes into its inputs
  assert.deepEqual(m.snapshot(), b);
});

test('the half turn of the shoot-out is its own inverse and keeps the geometry', () => {
  const m = createMatch({ mode: 'penalties', seed: 2, category: 'M', difficulty: 'easy', userTeam: 0 });
  for (let i = 0; i < 200; i++) m.step();
  const s = m.snapshot();
  const t = turnSnapshot(m.snapshot());
  assert.ok(near(t.players[3].x, -s.players[3].x) && near(t.players[3].z, -s.players[3].z));
  assert.ok(near(t.ball.x, -s.ball.x) && near(t.ball.y, s.ball.y));
  assert.deepEqual(t.match.dir, [-s.match.dir[0], -s.match.dir[1]]);
  const d = Math.cos(t.players[3].facing) + Math.cos(s.players[3].facing);
  assert.ok(Math.abs(d) < 1e-9, 'facing is turned by pi');
  const back = turnSnapshot(t);
  for (let i = 0; i < 14; i++) {
    assert.ok(near(back.players[i].x, s.players[i].x, 1e-12) && near(back.players[i].z, s.players[i].z, 1e-12));
    assert.ok(near(Math.sin(back.players[i].facing), Math.sin(s.players[i].facing), 1e-9));
  }
  assert.deepEqual(turnEvent({ type: 'net', x: 20, y: 1, z: 0.5, vx: 3, vy: 1, vz: -2, side: 1 }), { type: 'net', x: -20, y: 1, z: -0.5, vx: -3, vy: 1, vz: 2, side: -1 });
});

test('the stick follows the screen: right is right whatever the camera', () => {
  // broadcast camera: stands at +Z and looks towards -Z, so screen right is +X and screen up is -Z
  const tv = { rx: 1, rz: 0, fx: 0, fz: -1 };
  let i = stickToInput({ sx: 1, sy: 0, a: true, b: false }, tv);
  assert.deepEqual([i.moveX, i.moveZ, i.a, i.b], [1, 0, true, false]);
  assert.equal('aimH' in i, false);
  i = stickToInput({ sx: 0, sy: -1, a: false, b: true }, tv);
  assert.deepEqual([i.moveX + 0, i.moveZ, i.b], [0, -1, true]);
  // a camera rotated by 30 degrees rotates the input with it
  const c = Math.cos(Math.PI / 6);
  const s = Math.sin(Math.PI / 6);
  i = stickToInput({ sx: 1, sy: 0, a: false, b: false }, { rx: c, rz: -s, fx: -s, fz: -c });
  assert.ok(near(i.moveX, c) && near(i.moveZ, -s));
  // 7 m, presentation turned by half a turn, camera looking towards -X: screen right is -Z on the
  // screen, which is +Z for the simulation
  const pen = { rx: 0, rz: -1, fx: -1, fz: 0 };
  i = stickToInput({ sx: 1, sy: -1, a: false, b: true }, pen, { turned: true, explicitAim: true });
  assert.deepEqual([i.moveX, i.moveZ, i.aimH, i.aimV, i.b], [0, 1, 1, 1, true]);
  i = stickToInput({ sx: -0.5, sy: 0.5, a: false, b: false }, pen, { turned: true, explicitAim: true });
  assert.deepEqual([i.aimH, i.aimV], [-0.5, -0.5]);
});

test('the fixed-step clock never runs away after a stall', () => {
  const st = createStepper(DT, 4);
  let ticks = 0;
  for (let f = 0; f < 600; f++) ticks += st.advance(1 / 60);
  assert.ok(Math.abs(ticks - 600) <= 1, `60 Hz frames give 60 Hz ticks (${ticks})`);
  ticks = 0;
  for (let f = 0; f < 300; f++) ticks += st.advance(1 / 30);
  assert.ok(Math.abs(ticks - 600) <= 1, `30 Hz frames give two ticks each (${ticks})`);
  ticks = 0;
  for (let f = 0; f < 1440; f++) { ticks += st.advance(1 / 144); assert.ok(st.alpha() >= 0 && st.alpha() < 1); }
  assert.ok(Math.abs(ticks - 600) <= 1, `144 Hz frames (${ticks})`);
  assert.equal(st.advance(3), 4, 'a three-second stall costs four ticks, not 180');
  assert.ok(st.advance(1 / 60) <= 2, 'and leaves no backlog');
  st.reset();
  assert.equal(st.alpha(), 0);
});

function fakeAthlete(id) {
  return {
    shown: null,
    capturePose(buf, o) { buf[o] = this.value; buf[o + 1] = id; },
    applyPose(a, oa, b, ob, alpha) { this.shown = a[oa] + (b[ob] - a[oa]) * alpha; this.who = a[oa + 1]; },
    value: 0,
  };
}

// ---- the frame-time governor on simulated devices ------------------------------------------------
// What a browser reports: frame intervals locked to the display. A frame that costs `cost` ms is
// shown at the next refresh after it is ready, and never sooner than the browser's own cap allows.
const SHARE = [1, 0.82, 0.68, 0.55, 0.46, 0.38, 0.32]; // cost of each level of the ladder on a fill-bound device
const locked = (cost, vsync, cap = 0) => Math.max(cap, vsync, Math.ceil(cost / vsync - 1e-9) * vsync);

/**
 * Runs a governor on a simulated device.
 * @param {function(number, number): number} costAt (level, seconds) -> cost of a frame in ms
 * @param {object} [o] { seconds, vsync, cap: function(seconds) or ms, governor, noise: function(): number (extra ms) }
 */
function runDevice(costAt, o = {}) {
  const vsync = o.vsync || 1000 / 60;
  const g = o.governor || createGovernor();
  const capAt = typeof o.cap === 'function' ? o.cap : () => o.cap || 0;
  const trace = []; // [seconds, level] at every change
  let t = 0;
  let deepest = 0;
  let away = 0; // seconds spent under the starting level
  const start = g.level();
  const end = o.seconds || 120;
  let tailMs = 0;
  let tailN = 0;
  while (t < end) {
    const before = g.level();
    const ms = locked(costAt(before, t) + (o.noise ? o.noise() : 0), vsync, capAt(t));
    g.sample(ms / 1000);
    t += ms / 1000;
    if (before > start) away += ms / 1000;
    if (g.level() !== before) trace.push([t, g.level()]);
    deepest = Math.max(deepest, g.level());
    if (t > end - 15) { tailMs += ms; tailN++; }
  }
  return { g, trace, deepest, away, fps: 1000 / (tailMs / tailN), levelAt: (sec) => { let lv = start; for (const [tt, l] of trace) if (tt <= sec) lv = l; return lv; } };
}

/** The level a perfect governor would choose: the best picture that holds the best frame time the ladder can reach. */
function idealLevel(base, vsync, cap = 0) {
  const at = (lv) => locked(base * SHARE[lv], vsync, cap);
  if (at(0) <= 21.5) return 0;
  const best = at(SHARE.length - 1);
  if (best > at(0) * 0.88) return 0; // nothing to gain: keep the picture
  const target = Math.max(18.2, best * 1.06);
  for (let lv = 0; lv < SHARE.length; lv++) if (at(lv) <= target) return lv;
  return SHARE.length - 1;
}

/** Deterministic noise of a real phone: the odd missed refresh, and a hitch now and then. */
function phoneNoise(seed) {
  let x = seed >>> 0 || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return () => { const r = rnd(); return r < 0.004 ? 150 + 80 * rnd() : r < 0.03 ? 6 : rnd() * 0.8; };
}

test('the governor leaves a fast device alone, ignores stalls and hitches, and reports what it applies', () => {
  const applied = [];
  const g = createGovernor({ apply: (s) => applied.push(s) });
  assert.equal(g.level(), 0);
  for (let i = 0; i < 600; i++) g.sample(1 / 60);
  assert.equal(g.level(), 0, 'a smooth 60 Hz changes nothing');
  g.sample(2.5); // tab switch
  assert.equal(g.level(), 0, 'one stall is not a slow machine');
  // hitches: a 240 ms frame, then three frames of 120 ms in one second, on an otherwise smooth device
  g.sample(0.24);
  for (let i = 0; i < 90; i++) g.sample(1 / 60);
  for (let k = 0; k < 3; k++) { g.sample(0.12); for (let i = 0; i < 18; i++) g.sample(1 / 60); }
  for (let i = 0; i < 200; i++) g.sample(1 / 60);
  assert.equal(g.state().changes, 0, 'hitches are not slowness');
  assert.equal(applied.length, 0);
  // simply fast devices, on three kinds of display, with the noise of a real phone, for ten minutes
  for (const [vsync, cost] of [[1000 / 60, 9], [1000 / 60, 14.5], [1000 / 120, 6], [1000 / 120, 9], [1000 / 90, 9]]) {
    const r = runDevice(() => cost, { vsync, seconds: 600, noise: phoneNoise(7) });
    assert.equal(r.g.state().changes, 0, `a fast device is never touched (${Math.round(1000 / vsync)} Hz, ${cost} ms: ${r.g.state().changes} changes)`);
  }
  // sustained slowness is answered within about a second, and the setting applied is the one reported
  const g1 = createGovernor({ apply: (s) => applied.push(s) });
  let t = 0;
  while (g1.level() === 0 && t < 10) { g1.sample(1 / 30); t += 1 / 30; }
  assert.ok(g1.level() > 0 && t > 0.6 && t < 3.5, `reacts after about a second of slow frames (${t.toFixed(2)} s)`);
  assert.deepEqual(applied[applied.length - 1], g1.setting());
  g1.reset();
  assert.equal(g1.level(), 0);
  assert.deepEqual(applied[applied.length - 1], GOVERNOR_LADDER[0]);
});

test('the governor on display-locked frames: a capped device keeps its picture, a slow one gets the best level that holds the display rate', () => {
  // 1. Frames capped by the browser (iOS Low Power Mode: 30 per second whatever a frame costs) and
  //    phones limited by their processor: no resolution helps, so the full picture comes back and stays.
  for (const [label, o, cost] of [
    ['30 fps cap, 6 ms frames', { cap: 1000 / 30 }, () => 6],
    ['30 fps cap on a 120 Hz display', { cap: 1000 / 30, vsync: 1000 / 120 }, () => 6],
    ['CPU bound, 25 ms at every level', {}, () => 25],
    ['CPU bound with a little to gain, 30 to 28.5 ms', {}, (lv) => 30 - lv * 0.25],
    ['90 Hz display, 12 ms at every level', { vsync: 1000 / 90 }, () => 12],
  ]) {
    const r = runDevice(cost, { ...o, seconds: 300 });
    const s = r.g.state();
    assert.equal(r.g.level(), 0, `${label}: full resolution in the end`);
    assert.equal(s.scale, 1);
    assert.equal(s.reflection, 1);
    assert.ok(s.changes <= 2 && s.held, `${label}: one look at the bottom of the ladder, not again and again (${s.changes} changes)`);
    assert.ok(r.away < 1.6, `${label}: the look is short (${r.away.toFixed(2)} s under full resolution)`);
  }

  // 2. Phones limited by their graphics chip. One step often buys nothing that can be seen (31 ms
  //    and 25 ms are both shown after 33 ms): the level reached must be the best one that holds the
  //    display rate, whatever the number of steps it takes.
  const cases = [];
  for (let base = 12; base <= 110; base += base < 66 ? 1 : 4) cases.push([1000 / 60, base]);
  for (let base = 9; base <= 60; base += 3) cases.push([1000 / 120, base], [1000 / 90, base]);
  const seen = new Set();
  for (const [vsync, base] of cases) {
    const want = idealLevel(base, vsync);
    const label = `${base} ms at full resolution on ${Math.round(1000 / vsync)} Hz`;
    const r = runDevice((lv) => base * SHARE[lv], { vsync, seconds: 120 });
    assert.equal(r.levelAt(8), want, `${label}: level ${want} within 8 s (trace ${r.trace.map(([t, l]) => `${t.toFixed(1)}:${l}`).join(' ')})`);
    assert.equal(r.g.level(), want, `${label}: and still there two minutes later`);
    assert.ok(r.g.state().searches <= 1, `${label}: found in one search (${r.g.state().searches})`);
    const bestFps = 1000 / locked(base * SHARE[6], vsync);
    assert.ok(r.fps > Math.min(bestFps, 60) * 0.93, `${label}: ${r.fps.toFixed(0)} fps of the ${bestFps.toFixed(0)} that the device can show`);
    if (vsync > 16) seen.add(want);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6], 'the cases cover every level of the ladder');
  // the very cases of the regression: they used to stay at levels 0, 1 and 2 and at 30 fps
  for (const [base, want] of [[31, 4], [32, 4], [33, 4], [38, 5], [40, 5], [44, 6], [48, 6]]) {
    const r = runDevice((lv) => base * SHARE[lv], { seconds: 120 });
    assert.equal(r.g.level(), want, `${base} ms: level ${want}`);
    assert.ok(r.fps > 56, `${base} ms: ${r.fps.toFixed(0)} fps`);
  }
  // a phone too slow for the display rate at any level gets the best picture of the best rate it has
  let r = runDevice((lv) => 56 * SHARE[lv], { seconds: 120 });
  assert.equal(r.g.level(), 3);
  assert.ok(r.fps > 29 && r.g.state().held && r.g.state().searches === 1, 'and is not searched again and again');

  // 3. The same with the noise of a real phone: the level is the ideal one or its neighbour below,
  //    and the resolution does not pump.
  for (const base of [24, 31, 36, 40, 48]) {
    for (const seed of [1, 2, 3]) {
      r = runDevice((lv) => base * SHARE[lv], { seconds: 180, noise: phoneNoise(seed) });
      const want = idealLevel(base + 0.4, 1000 / 60);
      assert.ok(r.g.level() >= want - 1 && r.g.level() <= want + 1, `noisy ${base} ms (seed ${seed}): level ${r.g.level()} for an ideal ${want}`);
      assert.ok(r.g.state().searches <= 3, `noisy ${base} ms (seed ${seed}): ${r.g.state().searches} searches in three minutes`);
      assert.ok(r.fps > 50, `noisy ${base} ms (seed ${seed}): ${r.fps.toFixed(0)} fps`);
    }
  }
  r = runDevice(() => 6, { cap: 1000 / 30, seconds: 180, noise: phoneNoise(5) });
  assert.equal(r.g.level(), 0, 'a noisy capped phone keeps the full picture');
  assert.ok(r.g.state().changes <= 2);

  // 4. What was learnt does not outlive its cause. The cap goes away (Low Power Mode switched off),
  //    then real slowness comes: the ladder works again.
  r = runDevice(() => 6, { cap: 1000 / 30, seconds: 30 });
  const g = r.g;
  assert.ok(g.state().held);
  for (let i = 0; i < 600; i++) g.sample(1 / 60);
  assert.equal(g.state().held, false, 'smooth frames release the hold');
  r = runDevice((lv) => 38 * SHARE[lv], { governor: g, seconds: 60 });
  assert.equal(g.level(), 5, 'and a really slow picture is still cured');
  // A scene that gets heavier for good: a second search from where the governor stands.
  r = runDevice((lv, t) => (t < 40 ? 24 : 34) * SHARE[lv], { seconds: 100 });
  assert.equal(r.levelAt(38), idealLevel(24, 1000 / 60));
  assert.equal(r.g.level(), idealLevel(34, 1000 / 60), 'a heavier scene is followed');
  // A scene that gets lighter: one level back after the calm period, not at once; a step up that
  // fails is undone, and the next one waits longer.
  r = runDevice((lv) => 30 * SHARE[lv], { seconds: 15 });
  assert.equal(r.g.level(), 3);
  const calmBefore = r.g.state().calm;
  const r2 = runDevice((lv) => 22 * SHARE[lv], { governor: r.g, seconds: 200 });
  assert.equal(r2.g.level(), 2, 'a lighter scene gives resolution back (22 ms holds the rate at level 2)');
  const waited = 15 + r2.trace[0][0] - r.trace[r.trace.length - 1][0]; // since the search ended
  assert.ok(r2.trace.length >= 3 && waited > 6 && r2.trace[0][1] === 2, `step by step, after a wait (first step after ${waited.toFixed(1)} s)`);
  assert.ok(r2.g.state().calm > calmBefore, 'a failed step up doubles the wait');
  assert.equal(r2.g.state().searches, 1, 'a failed step up is undone by one step, not by a search');
});

/**
 * A governor driven shot by shot, as the game drives it (main.js: setKind on the cut, then every frame
 * with "is this a quiet moment?").
 * @param {function(string, number, number): number} costOf (kind, level, seconds) -> cost of a frame in ms
 * @param {Array} shots [kind, seconds, quiet(secondsSinceTheCut) -> boolean]; without `quiet`, only the cut itself is quiet
 * @param {object} [o] { governor, cap, told: false = the governor hears neither the kinds nor the quiet moments (as before) }
 */
function runShots(costOf, shots, o = {}) {
  const g = o.governor || createGovernor();
  const vsync = 1000 / 60;
  const told = o.told !== false;
  const log = [];
  let t = 0;
  for (const [kind, seconds, quiet] of shots) {
    const searches = g.state().searches;
    if (told) g.setKind(kind);
    const rec = { kind, start: t, first: g.level(), changes: [], loud: [] };
    let since = 0;
    while (since < seconds) {
      const before = g.level();
      const calm = quiet ? quiet(since) : since < 0.3;
      g.sample(locked(costOf(kind, before, t), vsync, o.cap || 0) / 1000, told ? calm : true);
      const ms = locked(costOf(kind, before, t), vsync, o.cap || 0);
      since += ms / 1000;
      t += ms / 1000;
      if (g.level() !== before) {
        rec.changes.push([since, g.level()]);
        // A deep drop of the resolution (the look at the bottom of the ladder) that began while the visitor
        // was reading the picture. One level down is the fine end of a search, or a step up being undone.
        if (g.level() - before >= 2 && !calm) rec.loud.push([since, before, g.level()]);
      }
    }
    rec.last = g.level();
    rec.searched = g.state().searches - searches;
    log.push(rec);
  }
  return { g, log, seconds: t };
}

test('the governor keeps what it learned of each kind of shot: replays that cost more than play are searched once, on a cut, not at every replay', () => {
  // The phone of the review: 14 ms in open play (fine), 22 ms in the close-ups of a replay.
  const phone = (kind, lv) => (kind === 'close' ? 22 : 14) * SHARE[lv];
  const match = [];
  for (let i = 0; i < 15; i++) match.push(['play', 34, (since) => since < 0.3 || (since % 11) > 9.5], ['close', 6]);
  // Before: the governor knew nothing of shots. The yardstick must show the defect.
  const before = runShots(phone, match, { told: false });
  const was = before.g.state();
  assert.ok(was.searches >= 10 && was.changes >= 60, `without kinds this phone is searched at every replay (${was.searches} searches, ${was.changes} changes in ${before.seconds.toFixed(0)} s)`);
  // Now.
  const r = runShots(phone, match);
  const s = r.g.state();
  const replays = r.log.filter((x) => x.kind === 'close');
  const plays = r.log.filter((x) => x.kind === 'play');
  assert.equal(s.searches, 1, `one search in ten minutes (${s.searches})`);
  for (const p of plays) assert.ok(p.first === 0 && p.last === 0 && p.changes.length === 0, `open play keeps its full picture from the first frame after a replay to the last (${JSON.stringify(p.changes)})`);
  assert.deepEqual(replays[0].changes, [], 'the first replay is shown as it is: the search waits for a cut');
  assert.equal(replays[1].searched, 1);
  assert.ok(replays[1].first === 6 && replays[1].changes.length >= 2, 'the look at the bottom of the ladder starts on the cut into the second replay');
  assert.equal(replays[1].last, idealLevel(22, 1000 / 60), 'and ends on the best level that holds the display rate in close-ups');
  const ideal = replays[1].last;
  let trials = 0;
  for (const x of replays.slice(2)) {
    assert.equal(x.searched, 0, 'nothing is searched again');
    assert.equal(x.last, ideal, `later replays are shown at the level found (${JSON.stringify(x)})`);
    if (x.first === ideal) assert.deepEqual(x.changes, [], 'from their first frame to their last');
    else {
      // Now and then one level more is tried, from the cut on (the phone may have cooled down); here it fails and is undone.
      trials++;
      assert.ok(x.first === ideal - 1 && x.changes.length === 1 && x.changes[0][0] < 2.5, `a step up is tried on the cut and undone within two seconds (${JSON.stringify(x)})`);
    }
  }
  assert.ok(trials <= 3, `a failed step up is tried again later and later (${trials} in ${replays.length - 2} replays)`);
  for (const x of r.log) assert.deepEqual(x.loud, [], `no deep drop of the resolution begins while the picture is being read (${x.kind} at ${x.start.toFixed(0)} s)`);

  // Replays cut short (the visitor presses "Passer" after 2 s every time): the search is taken up
  // from cut to cut, trial by trial, and still ends; it never starts over.
  const short = [];
  for (let i = 0; i < 12; i++) short.push(['play', 20], ['close', 2]);
  const q = runShots(phone, short);
  assert.equal(q.g.state().searches, 1, 'one search, carried over the cuts');
  const closeUps = q.log.filter((x) => x.kind === 'close');
  assert.equal(closeUps[closeUps.length - 1].last, idealLevel(22, 1000 / 60), 'short replays end on the right level too');
  const found = closeUps.findIndex((x) => x.searched === 0 && x.changes.length === 0 && x.first === idealLevel(22, 1000 / 60));
  assert.ok(found > 0 && found <= 7, `found within a few replays (${found})`);
  for (const p of q.log.filter((x) => x.kind === 'play')) assert.ok(p.first === 0 && p.changes.length === 0, 'an unfinished search never touches open play');

  // The other way round: open play is the heavy kind (30 ms), close-ups are fine. A replay that begins in
  // the middle of the search interrupts it: its frames are never judged as if they were play.
  const heavyPlay = (kind, lv) => (kind === 'play' ? 30 * SHARE[lv] : 60 * SHARE[lv] * 0.25);
  const cutIn = runShots(heavyPlay, [['play', 2.2, () => true], ['close', 6], ['play', 30, () => true], ['close', 6], ['play', 30]]);
  assert.equal(cutIn.log[0].searched, 1, 'the search began in play');
  assert.ok(cutIn.log[1].first === 0 && cutIn.log[1].changes.length === 0, 'the replay that interrupts it is shown in full (close-ups are fast here)');
  assert.equal(cutIn.log[2].last, idealLevel(30, 1000 / 60), 'the search is finished on play frames only');
  assert.equal(cutIn.log[4].first, idealLevel(30, 1000 / 60));
  assert.equal(cutIn.g.state().searches, 1);
});

test('the governor looks at the bottom of the ladder when it shows least: on a cut or a dead ball, with a limit to the wait, and proves the same', () => {
  // Open play with a dead ball (whistle, restart) from the 6th to the 8th second of every 12.
  const deadBall = (since) => since < 0.3 || (since % 12 >= 6 && since % 12 < 8);
  for (const base of [24, 27, 33, 40, 52]) {
    const want = idealLevel(base, 1000 / 60);
    const r = runShots((kind, lv) => base * SHARE[lv], [['play', 60, deadBall]]);
    const x = r.log[0];
    assert.equal(x.last, want, `${base} ms: the level found is the one of a search begun at once (${want})`);
    assert.deepEqual(x.loud, [], `${base} ms: the drop began at a quiet moment`);
    assert.ok(x.changes[0][0] >= 6 && x.changes[0][0] < 6.3 && x.changes[0][1] === 6, `${base} ms: the look at the bottom waited for the dead ball (${x.changes[0][0].toFixed(2)} s)`);
    assert.equal(r.g.state().searches, 1);
  }
  // Nothing quiet ever comes (a long rally): the wait has an end, and the result is the same.
  for (const base of [24, 33, 44]) {
    const r = runShots((kind, lv) => base * SHARE[lv], [['play', 60, (since) => since < 0.3]]);
    const x = r.log[0];
    assert.ok(x.changes[0][0] > 8.5 && x.changes[0][0] < 11, `${base} ms: searched after ${x.changes[0][0].toFixed(1)} s without a quiet moment`);
    assert.equal(x.last, idealLevel(base, 1000 / 60));
  }
  // A capped browser (30 frames per second whatever the cost) and a phone limited by its processor:
  // one look in all, on a quiet moment, and what it proved holds for the other kind of shot too.
  const match = [['close', 4.2], ['play', 40, deadBall], ['close', 6], ['play', 40, deadBall], ['close', 6], ['play', 40, deadBall]];
  for (const [label, cost, cap] of [['30 fps cap', () => 6, 1000 / 30], ['CPU bound 25 ms', () => 25, 0], ['CPU bound, replays 28 ms', (kind) => (kind === 'close' ? 28 : 25), 0]]) {
    const r = runShots(cost, match, { cap });
    const s = r.g.state();
    assert.equal(s.searches, 1, `${label}: one look at the bottom of the ladder for the whole match (${s.searches})`);
    assert.ok(s.changes <= 2, `${label}: ${s.changes} changes`);
    for (const x of r.log) assert.ok(x.last === 0 && x.loud.length === 0, `${label}: full picture, nothing dropped in view`);
    let low = 0;
    for (const x of r.log) { let at = x.first; let from = 0; for (const [since, lv] of x.changes) { if (at > 0) low += since - from; at = lv; from = since; } }
    assert.ok(low < 1.6, `${label}: the look is short (${low.toFixed(2)} s)`);
  }
  // A fast phone is never touched, whatever the shots.
  const fast = runShots((kind) => (kind === 'close' ? 15 : 10), match);
  assert.equal(fast.g.state().changes, 0);
  // reset() forgets every kind (a new pipeline after a change of quality).
  const g = createGovernor();
  runShots((kind, lv) => 33 * SHARE[lv], [['play', 20, () => true], ['close', 20, () => true]], { governor: g });
  assert.ok(g.level() > 0);
  g.reset();
  assert.equal(g.level(), 0);
  assert.equal(g.setKind('play'), false, 'nothing is remembered of the kinds after a reset');
  assert.equal(g.level(), 0);
});

test('the replay tape gives back what was shown, at any speed', () => {
  const athletes = Array.from({ length: 14 }, (_, i) => fakeAthlete(i));
  const tape = createTape({ poseSize: 6, seconds: 2, rate: 60 });
  const ball = { x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, radius: 0.09, holder: -1 };
  for (let f = 0; f < 300; f++) {
    const t = 10 + f / 60;
    for (const a of athletes) a.value = t * 2;
    ball.x = t; ball.holder = f < 290 ? 3 : -1;
    tape.record(t, athletes, ball, null);
    if (f === 280) tape.mark(t, { type: 'net', side: 1 });
  }
  assert.equal(tape.count, tape.capacity, 'a ring: the oldest frames are dropped');
  const r = tape.range();
  assert.ok(near(r.end, 10 + 299 / 60, 1e-4) && r.end - r.start > 1.9 && r.end - r.start < 2.1);
  const at = r.start + 0.5 + 0.004;
  const shownBall = { spin: null, got: null, update(b) { this.got = { ...b }; } };
  assert.equal(tape.apply(at, athletes, shownBall), true);
  for (const a of athletes) assert.ok(near(a.shown, at * 2, 1e-3), `pose interpolated (${a.shown} vs ${at * 2})`);
  assert.equal(athletes[9].who, 9);
  assert.ok(near(shownBall.got.x, at, 1e-3));
  assert.ok(near(tape.ballAt(at).x, at, 1e-3));
  assert.equal(tape.ballAt(r.start + 0.1).holder, 3);
  assert.equal(tape.marksBetween(r.start, r.end).length, 1);
  assert.equal(tape.marksBetween(r.start, r.start + 0.2).length, 0);
  // frames closer than the tape's rate are skipped (144 Hz screens), small steps back are ignored
  const n = tape.count;
  assert.equal(tape.record(r.end + 0.001, athletes, ball, null), false);
  assert.equal(tape.record(r.end - 0.01, athletes, ball, null), false);
  assert.equal(tape.count, n);
  // a new match starts the tape again
  tape.record(0.5, athletes, ball, null);
  assert.equal(tape.count, 1);
  tape.clear();
  assert.equal(tape.count, 0);
  assert.equal(tape.apply(1, athletes, shownBall), false);
});

test('the replay clock slows down for the shot and ends', () => {
  const c = createReplayClock({ from: 10, to: 13, slowFrom: 12, speed: 0.75, slowSpeed: 0.3 });
  let real = 0;
  let before = c.time;
  let slowAt = -1;
  while (!c.done && real < 30) {
    const prev = c.advance(1 / 60);
    assert.equal(prev, before);
    assert.ok(c.time >= before);
    before = c.time;
    real += 1 / 60;
    if (slowAt < 0 && c.rate === 0.3) slowAt = c.time;
  }
  assert.ok(c.done && c.time === 13 && c.progress === 1);
  assert.ok(near(slowAt, 12, 0.02));
  assert.ok(real > 5 && real < 6.6, `2 s at 0.75 then 1 s at 0.3 (${real.toFixed(2)} s)`);
  assert.ok(Math.abs(c.duration() - real) < 0.6);
});

test('a session plays a whole demo match and offers a replay for the goals', () => {
  const s = createSession({ mode: 'match', category: 'F', difficulty: 'normal', halfSeconds: 30, seed: 11, demo: true });
  assert.equal(s.turned, false);
  assert.equal(s.roster.length, 14);
  assert.equal(s.rosterKey, 'F:11');
  let goals = 0;
  let replays = 0;
  let ticks = 0;
  const kinds = new Set();
  while (!s.finished && ticks < 60 * 200) {
    const events = s.step(null);
    ticks++;
    for (const e of events) { kinds.add(e.type); if (e.type === EVT.GOAL) goals++; }
    const mid = s.blend(0.5);
    assert.ok(mid.time <= s.latest.time + 1e-9 && mid.time >= s.previous.time - 1e-9);
    const r = s.takeReplay();
    if (r) {
      replays++;
      assert.equal(s.latest.match.phase, PHASE.GOAL, 'the replay comes while the teams walk back');
      assert.ok(r.goalTime > r.releaseTime && r.goalTime - r.releaseTime < 3);
      assert.ok(s.latest.time - r.goalTime > 1.5 && s.latest.time - r.goalTime < 2.5);
      assert.ok(Math.abs(r.side) === 1 && r.players.length === 14 && r.shooterId >= 0);
      assert.equal(s.takeReplay(), null, 'offered once');
    }
  }
  assert.ok(s.finished, 'the match ends');
  assert.ok(goals >= 2, `goals in a demo (${goals})`);
  assert.ok(replays >= 1 && replays <= goals, `replays ${replays} for ${goals} goals`);
  assert.ok(kinds.has(EVT.WHISTLE) && kinds.has(EVT.FULL_TIME));
  const res = s.result();
  assert.equal(res.watched, true);
  assert.equal(res.won, null);
  assert.equal(res.score[0] + res.score[1], goals);
  assert.deepEqual(makeResult(s.latest).score, res.score);
});

/**
 * Plays a session to its end and follows every shot that a goalkeeper touched: what the listeners
 * of the session were told (a touch, then a save or nothing), and what became of the ball.
 */
function followSaves(choice, bot) {
  const s = createSession(choice, { bot });
  const shots = []; // { touch, said, goal } ticks, -1 when it did not happen
  let shot = null;
  let n = 0;
  const problems = [];
  while (!s.finished && n < 60 * 1500) {
    const events = s.step(s.inputFromBot());
    n++;
    for (const e of events) {
      if (e.type === EVT.RELEASE && e.kind === 'shot') shot = null;
      else if (e.type === KEEPER_TOUCH) {
        if (crowdBump(e) !== 0) problems.push('the stand rises for a touch');
        if (!shot) { shot = { touch: n, said: -1, goal: -1, time: s.time, by: e.by }; shots.push(shot); }
      } else if (e.type === EVT.SAVE) {
        if (!shot) problems.push(`a save without a touch at ${s.time.toFixed(2)} s`);
        else if (shot.said >= 0) problems.push(`the same save twice at ${s.time.toFixed(2)} s`);
        else if (shot.goal >= 0) problems.push(`a save after its goal at ${s.time.toFixed(2)} s`);
        else shot.said = n;
        if (e.touched !== true || e.by !== (shot && shot.by) || !(crowdBump(e) > 0)) problems.push('the save event is not the one of the touch');
      } else if (e.type === EVT.GOAL && shot) shot.goal = n;
    }
  }
  return { session: s, shots, problems };
}

test('a save is announced only when it is one: a ball that the goalkeeper touches and that goes in says nothing, and a real save is not kept waiting', () => {
  // The visitor's match of the delivery check (seed 2541): the keeper touches the shot at 66.28 s,
  // the goal is given at 66.45 s. The banner "ARRÊT !" came up between the two.
  const visit = followSaves({ mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 120, seed: 2541 }, BOTS.casual(2541));
  const conceded = visit.shots.find((x) => Math.abs(x.time - 66.28) < 0.02);
  assert.ok(conceded, `the touch of 66.28 s is reported as a touch (${visit.shots.map((x) => x.time.toFixed(2)).join(' ')})`);
  assert.ok(conceded.goal - conceded.touch === 10 && conceded.said < 0, `nothing says "save" for the goal of 66.45 s (${JSON.stringify(conceded)})`);

  const runs = [visit];
  for (const seed of [3, 7, 8, 12, 20]) {
    runs.push(followSaves({ mode: 'match', category: seed % 2 ? 'F' : 'M', difficulty: 'normal', halfSeconds: 120, seed }, BOTS.alwaysShoot(seed)));
    runs.push(followSaves({ mode: 'penalties', category: seed % 2 ? 'F' : 'M', difficulty: 'easy', seed }, PENALTY_BOTS.reader(seed)));
    runs.push(followSaves({ mode: 'penalties', category: seed % 2 ? 'M' : 'F', difficulty: 'normal', seed: seed + 100 }, PENALTY_BOTS.mash(seed)));
  }
  let touched = 0;
  let saves = 0;
  let silent = 0;
  let atOnce = 0;
  let soon = 0;
  let worst = 0;
  let keeperChips = 0;
  for (const run of runs) {
    assert.deepEqual(run.problems, []);
    let stood = 0;
    for (const x of run.shots) {
      touched++;
      assert.ok(x.said >= 0 || x.goal >= 0, `a touched shot ends as a save or as a goal (${JSON.stringify(x)})`);
      assert.ok(!(x.said >= 0 && x.goal >= 0), `a save was announced for a ball that ended in the goal (${JSON.stringify(x)})`);
      if (x.goal >= 0) { silent++; continue; }
      saves++;
      stood++;
      const wait = x.said - x.touch;
      if (wait === 0) atOnce++;
      if (wait <= 12) soon++;
      worst = Math.max(worst, wait);
    }
    // The result card: only the saves that stood, for the teams and for the visitor.
    const res = run.session.result();
    const raw = run.session.latest.stats;
    assert.equal(res.stats.teams[0].saves + res.stats.teams[1].saves, stood, 'team saves on the card = the saves that stood');
    assert.ok(res.stats.user.saves <= raw.user.saves && res.stats.user.saves <= res.stats.teams[0].saves, 'the visitor\'s saves are among them');
    if (res.mode === 'penalties') {
      const kept = res.penalties.results[1].filter((scored) => !scored).length; // throws at the visitor's goal that stayed out
      assert.ok(res.stats.user.saves <= kept, `the visitor keeps no more throws than stayed out (${res.stats.user.saves} of ${kept})`);
      keeperChips += raw.user.saves - res.stats.user.saves;
    }
    assert.deepEqual(makeResult(run.session.latest).stats, raw, 'without the session the statistics are shown as they are');
  }
  assert.ok(touched > 150 && silent >= 8, `the sample has goals off the keeper (${silent} of ${touched})`);
  assert.ok(keeperChips >= 1, 'and a throw that the visitor touched in goal without keeping it out');
  // A real save is not kept waiting: known on the tick of the touch for three in four, within 0.2 s for nine in ten.
  assert.ok(atOnce / saves > 0.7, `saves announced on the tick of the touch: ${atOnce} of ${saves}`);
  assert.ok(soon / saves > 0.88, `saves announced within 0.2 s: ${soon} of ${saves}`);
  assert.ok(worst <= 150, `the longest wait, for a ball that hangs in front of the line: ${worst} ticks`);
});

test('shotKeptOut: in hands, out of play, going away or past the post is a save; anything that may still cross the line between the posts is not', () => {
  const snap = (ball, phase = PHASE.PLAY) => ({ ball: { holder: -1, ...ball }, match: { phase } });
  const keeper = { x: 19.2, z: 0 };
  assert.equal(shotKeptOut(snap({ x: 19, y: 1, z: 0, vx: -6, vy: 2, vz: 1 }), 1, keeper), true, 'parried back into the court');
  assert.equal(shotKeptOut(snap({ x: 19, y: 1, z: 0, vx: 3, vy: 2, vz: 0.5, holder: 7 }), 1, keeper), true, 'held');
  assert.equal(shotKeptOut(snap({ x: 19, y: 1, z: 0, vx: 3, vy: 2, vz: 0.5 }, PHASE.RESTART), 1, keeper), true, 'the referee has whistled');
  assert.equal(shotKeptOut(snap({ x: 19.2, y: 1, z: 0.4, vx: 4, vy: 1, vz: 0.5 }), 1, keeper), false, 'deflected, still going in');
  assert.equal(shotKeptOut(snap({ x: 18.8, y: 0.9, z: 0.2, vx: 3.2, vy: 6, vz: -2.5 }), 1, keeper), false, 'popped up in front of the line: it can drop under the bar');
  assert.equal(shotKeptOut(snap({ x: 19.7, y: 1, z: 1.2, vx: 4, vy: 0, vz: 9 }), 1, keeper), true, 'about to pass the post');
  assert.equal(shotKeptOut(snap({ x: 18.7, y: 1, z: 0.1, vx: 2.3, vy: 3, vz: -5.3 }), 1, keeper), false, 'going wide, but still on the goalkeeper: a second contact may send it in');
  assert.equal(shotKeptOut(snap({ x: 18.7, y: 1, z: -1.4, vx: 2.3, vy: 3, vz: -5.3 }), 1, keeper), true, 'going wide and clear of the goalkeeper');
  assert.equal(shotKeptOut(snap({ x: 20.2, y: 1, z: 0.5, vx: 3, vy: 0, vz: 0 }), 1, keeper), false, 'behind the line between the posts: the goal is about to be given');
  assert.equal(shotKeptOut(snap({ x: 20.2, y: 2.6, z: 0.5, vx: 3, vy: 0, vz: 0 }), 1, keeper), true, 'over the bar');
  assert.equal(shotKeptOut(snap({ x: -19.2, y: 1, z: 0.4, vx: -4, vy: 1, vz: 0.5 }), -1, { x: -19.3, z: 0 }), false, 'the same at the other goal');
  assert.equal(shotKeptOut(snap({ x: -19, y: 1, z: 0, vx: 6, vy: 2, vz: 1 }), -1, { x: -19.3, z: 0 }), true);
});

/** Plays a match to its end; the goals that count for a replay and the replays that were offered. */
function replaysOf(choice, extras = {}, onReplay = null) {
  const s = createSession(choice, extras);
  const goals = []; // { time, clock, team }
  const replays = [];
  let n = 0;
  while (!s.finished && n++ < 60 * 900) {
    for (const e of s.step(s.inputFromBot())) if (e.type === EVT.GOAL) goals.push({ time: s.time, clock: s.played, team: e.team });
    const r = s.takeReplay();
    if (!r) continue;
    replays.push(r);
    if (onReplay) onReplay(s, r, replays.length);
  }
  return { session: s, goals, replays };
}

test('replays are spaced out: the first goal of the visitor\'s team is always replayed, then a goal only when the replay before it was due 35 s of match time ago; the same in a demonstration', (t) => {
  assert.equal(REPLAY_GAP, 35);
  const counts = [];
  for (const [seed, demo] of [[2541, false], [3, false], [8, false], [5, true]]) {
    const choice = { mode: 'match', category: seed % 2 ? 'F' : 'M', difficulty: 'easy', halfSeconds: 120, seed, demo };
    const bot = () => (demo ? null : BOTS.casual(seed));
    // Every goal that can be replayed (its shot is on the tape): what the game did before.
    const all = replaysOf(choice, { bot: bot(), replayGap: 0 });
    const now = replaysOf(choice, { bot: bot() });
    const mine = all.goals.filter((g) => demo || g.team === 0);
    assert.deepEqual(now.goals, all.goals, 'the match itself is the same');
    assert.ok(all.replays.length >= mine.length - 2 && all.replays.length >= 9, `without spacing nearly every goal is replayed (${all.replays.length} of ${mine.length})`);
    for (const r of now.replays) assert.ok(demo || r.team === 0, 'only the visitor\'s goals');
    // The rule, applied by hand to the goals that can be replayed.
    const expected = [];
    let last = -Infinity;
    for (const r of all.replays) {
      const clock = all.goals.find((g) => g.time === r.goalTime).clock;
      assert.ok(Math.abs(clock - r.clock) < 1e-9, 'a replay is due at the reading of the clock at its goal (the clock is stopped)');
      if (clock - last < REPLAY_GAP) continue;
      expected.push(r.goalTime);
      last = clock;
    }
    assert.deepEqual(now.replays.map((r) => r.goalTime), expected, `seed ${seed}: the replays are those of the rule`);
    assert.equal(now.replays[0].goalTime, all.replays[0].goalTime, 'the first goal is replayed');
    if (!demo) assert.equal(now.replays[0].goalTime, mine[0].time, 'and it is the first goal of the visitor\'s team');
    for (let i = 1; i < now.replays.length; i++) assert.ok(now.replays[i].clock - now.replays[i - 1].clock >= REPLAY_GAP, 'at least 35 s of match time apart');
    // The match clock, not the simulation's time: it stands still after a goal and at half-time.
    const end = now.session;
    assert.ok(Math.abs(end.played - 240) < 0.5 && end.time > end.played + 30, `the match clock ran 2 x 120 s (${end.played.toFixed(1)} s) in ${end.time.toFixed(0)} s of simulation`);
    // (a demonstration between two computer teams can be a low-scoring match: ten goals here)
    assert.ok(now.replays.length >= (demo ? 4 : 5) && now.replays.length <= 7, `seed ${seed}: ${now.replays.length} replays in a match of 2 x 120 s (5 to 7 expected) for ${mine.length} goals`);
    counts.push(`${now.replays.length} of ${mine.length}${demo ? ' (demonstration)' : ''}`);
  }
  t.diagnostic(`replays per match on the default settings: ${counts.join(', ')}`);

  // A replay that could not be shown (main.js gives it back) does not count: the next goal is replayed.
  const choice = { mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 120, seed: 2541 };
  const plain = replaysOf(choice, { bot: BOTS.casual(2541) });
  const given = replaysOf(choice, { bot: BOTS.casual(2541) }, (s, r, n) => { if (n === 1) s.dropReplay(r); });
  const mine = plain.goals.filter((g) => g.team === 0);
  assert.ok(mine[1].clock - mine[0].clock < REPLAY_GAP, 'the second goal comes within 35 s of the first');
  assert.notEqual(plain.replays[1].goalTime, mine[1].time, 'so it is not replayed');
  assert.equal(given.replays[1].goalTime, mine[1].time, 'unless the first replay was not shown');
  // dropReplay() without a replay (the fast-forward of the dev page calls it on every tick) changes nothing
  const dropped = replaysOf(choice, { bot: BOTS.casual(2541) }, (s) => s.dropReplay());
  assert.deepEqual(dropped.replays.map((r) => r.goalTime), plain.replays.map((r) => r.goalTime));
});

test('the same seed gives the same match, bots included', () => {
  const run = () => {
    const s = createSession({ mode: 'match', halfSeconds: 15, seed: 5, difficulty: 'easy' }, { bot: BOTS.casual(5) });
    let n = 0;
    while (!s.finished && n++ < 60 * 120) s.step(s.inputFromBot());
    return JSON.stringify([s.result().score, s.latest.tick, s.latest.players.map((p) => [p.x, p.z])]);
  };
  assert.equal(run(), run());
});

test('the shoot-out is presented towards x < 0 and the pad reaches the simulation unturned', () => {
  const s = createSession({ mode: 'penalties', category: 'M', seed: 3 }, { bot: PENALTY_BOTS.sensible(3) });
  assert.equal(s.turned, true);
  let netSides = 0;
  let ticks = 0;
  let shooterSeen = false;
  let keeperSeen = false;
  while (!s.finished && ticks++ < 60 * 200) {
    const events = s.step(s.inputFromBot());
    for (const e of events) {
      if (e.type === EVT.NET) { netSides++; assert.equal(e.side, -1); assert.ok(e.x < -19); }
      if (e.type === EVT.GOAL) assert.ok(s.latest.ball.x < -19, 'goals fall in the goal at x = -20');
    }
    const u = s.latest.user;
    if (u.context === 'shooter') { shooterSeen = true; assert.ok(s.latest.players[u.id].x < 0); }
    if (u.context === 'keeper') { keeperSeen = true; assert.ok(s.latest.players[u.id].x < -15); }
    assert.equal(s.takeReplay(), null, 'no replays in a shoot-out');
  }
  assert.ok(s.finished && shooterSeen && keeperSeen && netSides > 0);
  const res = s.result();
  assert.equal(res.mode, 'penalties');
  assert.equal(typeof res.won, 'boolean');
  assert.ok(res.penalties && res.penalties.results);
  // the pad: screen right with the 7 m camera (looking towards -X) is +Z for the simulation
  const input = s.inputFromPad({ sx: 1, sy: 0, a: false, b: true }, { rx: 0, rz: -1, fx: -1, fz: 0 });
  assert.equal(input.aimH, 1);
  assert.equal(input.b, true);
});

test('7 m: the visitor is prompted only while there is something to do (not on the walk to the line, not once the ball has gone)', () => {
  // The oracle follows the events of the simulation; promptSnapshot only sees snapshots.
  for (const [botName, seed] of [['', 3], ['sensible', 5], ['reader', 8], ['mash', 11]]) {
    const bot = botName ? PENALTY_BOTS[botName](seed) : null;
    const s = createSession({ mode: 'penalties', category: seed % 2 ? 'F' : 'M', difficulty: 'easy', seed }, { bot });
    let stage = 'walk'; // walk -> ready (ball in the thrower's hand) -> flight -> done
    const seen = { shooter: { walk: 0, ready: 0, flight: 0, done: 0 }, keeper: { walk: 0, ready: 0, flight: 0, done: 0 } };
    let throws = 0;
    let shownOverGoal = 0;
    for (let i = 0; i < 60 * 150 && !s.finished; i++) {
      const events = s.step(bot ? s.inputFromBot() : null);
      const snap = s.latest;
      const m = snap.match;
      for (const e of events) {
        if (e.type === EVT.RESTART) { stage = 'walk'; throws++; }
        else if (e.type === EVT.RELEASE && e.kind === 'shot') stage = 'flight';
        else if (e.type === EVT.PENALTY_RESULT) stage = 'done';
      }
      if (stage === 'walk' && m.phase === PHASE.RESTART && snap.ball.holder === m.restart.takerId) stage = 'ready';
      if (m.phase === PHASE.INTRO || m.phase === PHASE.FULL_TIME) continue;
      const role = m.penalties.userRole;
      const before = JSON.stringify(snap.match.penalties) + snap.user.context;
      const told = promptSnapshot(snap);
      const want = stage === 'ready' || (role === 'keeper' && stage === 'flight');
      seen[role][stage]++;
      const where = `${role}, ${stage}, t=${snap.time.toFixed(2)}, seed ${seed}`;
      if (want) {
        assert.equal(told, snap, `prompted as the snapshot says (${where})`);
      } else {
        assert.equal(told.match.penalties.userRole, '', `no "your turn" (${where})`);
        assert.equal(told.user.context, 'none', `no action button (${where})`);
        assert.equal(told.match.score, m.score, 'the rest of the snapshot is the same');
        assert.equal(told.players, snap.players);
        assert.equal(told.match.penalties.round, m.penalties.round);
        assert.equal(JSON.stringify(snap.match.penalties) + snap.user.context, before, 'the snapshot of the simulation is not touched');
      }
      if (m.phase === PHASE.GOAL && told.match.penalties.userRole) shownOverGoal++;
    }
    assert.ok(throws >= 6, `several throws in both roles (${throws})`);
    assert.equal(shownOverGoal, 0, 'nothing is prompted over the goal splash');
    for (const role of ['shooter', 'keeper']) {
      const n = seen[role];
      assert.ok(n.walk > 60 && n.ready > 20 && n.flight > 3 && n.done > 60, `every stage was met as ${role} (${JSON.stringify(n)})`);
    }
  }
  // a watched shoot-out and a match are shown as they are
  const demo = createSession({ mode: 'penalties', category: 'F', difficulty: 'easy', seed: 3, demo: true });
  for (let i = 0; i < 900; i++) { demo.step(null); assert.equal(promptSnapshot(demo.latest), demo.latest); }
  const match = createSession({ mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 30, seed: 3, demo: true });
  for (let i = 0; i < 300; i++) { match.step(null); assert.equal(promptSnapshot(match.latest), match.latest); }
});
