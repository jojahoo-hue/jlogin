// Logic of the game assembly that runs without a browser: interpolation between simulation ticks,
// the stick rotated into world axes, the fixed-step clock, the frame-time governor, the replay tape
// and the match session (events, replays, half-turned shoot-out).
import test from 'node:test';
import { promptSnapshot } from '../js/game/snapshots.js';
import assert from 'node:assert/strict';
import { lerpAngle, lerpPhase, makeBlend, blendSnapshots, turnSnapshot, turnEvent, stickToInput, makeResult } from '../js/game/snapshots.js';
import { createStepper, createGovernor, GOVERNOR_LADDER } from '../js/game/timing.js';
import { createTape, createReplayClock } from '../js/game/replay.js';
import { createSession, DT } from '../js/game/session.js';
import { createMatch } from '../js/game/sim/index.js';
import { EVT, PHASE } from '../js/game/sim/contracts.js';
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

test('the governor steps down fast, climbs back carefully and ignores stalls', () => {
  const applied = [];
  const g = createGovernor({ apply: (s) => applied.push(s) });
  assert.equal(g.level(), 0);
  for (let i = 0; i < 600; i++) g.sample(1 / 60);
  assert.equal(g.level(), 0, 'a smooth 60 Hz changes nothing');
  g.sample(2.5); // tab switch
  assert.equal(g.level(), 0, 'one stall is not a slow machine');
  let t = 0;
  while (g.level() === 0 && t < 10) { g.sample(1 / 35); t += 1 / 35; }
  assert.equal(g.level(), 1);
  assert.ok(t > 0.6 && t < 3.5, `steps down after about a second of slow frames (${t.toFixed(2)} s)`);
  assert.deepEqual(applied[applied.length - 1], g.setting());
  // a machine that every step makes faster, but never fast enough, ends at the bottom of the ladder
  const cost = [60, 52, 46, 40, 36, 32, 29];
  for (let i = 0; i < 40 * 60; i++) g.sample(cost[g.level()] / 1000);
  assert.equal(g.level(), GOVERNOR_LADDER.length - 1, 'a slow machine ends at the bottom of the ladder');
  assert.equal(g.setting().reflection, 0);
  assert.ok(g.setting().scale >= 0.5);
  // 20 ms frames sit in the hysteresis band: no change either way
  const g2 = createGovernor({});
  while (g2.level() < 2) g2.sample(1 / 30);
  for (let i = 0; i < 50 * 40; i++) g2.sample(0.020);
  assert.equal(g2.level(), 2);
  // fast again: one level back after the calm period, not at once
  let n = 0;
  while (g2.level() === 2 && n < 60 * 60) { g2.sample(1 / 60); n++; }
  assert.equal(g2.level(), 1);
  assert.ok(n / 60 > 4, `waits before trying a better level (${(n / 60).toFixed(1)} s)`);
  // if the better level is too slow, it comes back down and waits longer before the next try
  const calmBefore = g2.state().calm;
  while (g2.level() === 1) g2.sample(1 / 30);
  assert.ok(g2.state().calm > calmBefore);
  g2.reset();
  assert.equal(g2.level(), 0);
});

function fakeAthlete(id) {
  return {
    shown: null,
    capturePose(buf, o) { buf[o] = this.value; buf[o + 1] = id; },
    applyPose(a, oa, b, ob, alpha) { this.shown = a[oa] + (b[ob] - a[oa]) * alpha; this.who = a[oa + 1]; },
    value: 0,
  };
}

test('the governor gives the picture back when a lower resolution buys nothing', () => {
  // Display-locked frame intervals of a device whose frame costs cost(level) milliseconds.
  const run = (costAt, seconds, vsync = 1000 / 60, options = {}) => {
    const g = createGovernor(options);
    let t = 0;
    let lowest = 0;
    while (t < seconds) {
      const ms = Math.max(vsync, Math.ceil(costAt(g.level(), t) / vsync - 1e-9) * vsync);
      g.sample(ms / 1000);
      t += ms / 1000;
      lowest = Math.max(lowest, g.level());
    }
    return { g, lowest };
  };
  // iOS Low Power Mode: the browser shows 30 frames per second whatever a frame costs.
  let r = run(() => 6, 120, 1000 / 30);
  assert.equal(r.g.level(), 0, 'a 30 fps cap keeps the full resolution');
  assert.ok(r.lowest <= 3, `the trial descent is short (down to level ${r.lowest})`);
  assert.equal(r.g.setting().scale, 1);
  assert.equal(r.g.setting().reflection, 1);
  assert.ok(r.g.state().held && r.g.state().changes <= 4, `and it is not tried again and again (${r.g.state().changes} changes)`);
  // A phone limited by its processor: 25 ms at every level.
  r = run(() => 25, 120);
  assert.equal(r.g.level(), 0, 'a CPU-bound phone keeps the full resolution');
  // A phone limited by its graphics chip still gets its cheaper settings, and stays there.
  const fill = [30, 24.6, 20.4, 16.5, 13.8, 11.4, 9.6];
  r = run((level) => fill[level], 120);
  assert.ok(r.g.level() >= 2 && r.g.level() <= 3, `a fill-bound phone settles low (level ${r.g.level()})`);
  // The cap goes away (Low Power Mode switched off), then real slowness comes: the ladder works again.
  r = run(() => 6, 30, 1000 / 30);
  assert.equal(r.g.level(), 0);
  const g = r.g;
  for (let i = 0; i < 600; i++) g.sample(1 / 60);
  assert.equal(g.state().held, false, 'smooth frames release the hold');
  let t = 0;
  while (t < 60) { const ms = Math.ceil(56 * [1, 0.82, 0.68, 0.55, 0.46, 0.38, 0.32][g.level()] / (1000 / 60) - 1e-9) * (1000 / 60); g.sample(ms / 1000); t += ms / 1000; }
  assert.ok(g.level() >= 3, `and a really slow picture is still cured (level ${g.level()})`);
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

test('7 m: no prompt and no shot button before the thrower stands at the line with the ball', () => {
  for (const role of ['shooter', 'keeper']) {
    const s = createSession({ mode: 'penalties', category: 'F', difficulty: 'easy', seed: 3 });
    let walking = 0;
    let ready = 0;
    let guard = 0;
    while (ready < 30 && guard++ < 60 * 30) {
      s.step(null);
      const snap = s.latest;
      const m = snap.match;
      if (m.phase !== PHASE.RESTART || !m.penalties || m.penalties.userRole !== role) { if (ready || walking > 600) break; continue; }
      const told = promptSnapshot(snap);
      if (snap.ball.holder !== m.restart.takerId) {
        walking++;
        assert.equal(told.user.context, 'none', 'no button while the thrower walks in');
        assert.equal(told.match.penalties.userRole, '', 'no "your turn" either');
        assert.equal(told.match.score, m.score, 'the rest of the snapshot is the same');
        assert.notEqual(snap.match.penalties.userRole, '', 'the snapshot of the simulation is not touched');
      } else {
        ready++;
        assert.equal(told, snap, 'the thrower is ready: the snapshot is shown as it is');
      }
    }
    if (role === 'shooter') assert.ok(walking > 60 && ready === 30, `a walk-in (${walking} ticks), then the prompt (${ready})`);
  }
  const match = createSession({ mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 30, seed: 3, demo: true });
  for (let i = 0; i < 300; i++) { match.step(null); assert.equal(promptSnapshot(match.latest), match.latest); }
});
