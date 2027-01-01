// Rules and referee of the simulation, tested on small set-up situations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, DT } from '../js/game/sim/index.js';
import {
  validateSnapshot, goalDistance, COURT, PHASE, RESTART, BALLS, makeRoster,
} from '../js/game/sim/contracts.js';
import { startRestart, freeThrowSpot, suspend } from '../js/game/sim/rules.js';
import { orderPass, blockJump } from '../js/game/sim/actions.js';
import { CATCH_TOP } from '../js/game/sim/handling.js';
import { RULES } from '../js/game/sim/tuning.js';
import { BOTS, IDLE, runMatch, makeChecker, stepUntil, freeBall, clearFloor, giveBall, inPlay as inPlayOf } from '../js/game/sim/testkit.js';
import { reachInfo } from '../js/game/sim/body.js';
import { setStance, setArm } from '../js/game/sim/state.js';

const inPlay = (opts) => inPlayOf(createMatch, opts);

test('API: createMatch, step, snapshot, drainEvents, roster', () => {
  const m = createMatch({ seed: 9, category: 'M', difficulty: 'easy', halfSeconds: 60, teams: [{ name: 'A', short: 'AAA' }, { name: 'B', short: 'BBB' }] });
  assert.equal(DT, 1 / 60);
  assert.equal(m.tick, 0);
  assert.deepEqual(m.roster, makeRoster('M', 9));
  m.step();
  m.step({ moveX: 1, moveZ: 0, a: false, b: false });
  assert.equal(m.tick, 2);
  assert.ok(Math.abs(m.time - 2 * DT) < 1e-12);
  const s = m.snapshot();
  assert.deepEqual(validateSnapshot(s), []);
  assert.equal(s.match.mode, 'match');
  assert.equal(s.match.userTeam, 0);
  assert.equal(s.match.teams[1].short, 'BBB');
  assert.equal(s.ball.radius, BALLS.M.radius);
  // A snapshot is a copy: changing it changes nothing in the match.
  s.players[3].x = 99; s.match.score[0] = 7; s.ball.x = 50;
  const s2 = m.snapshot();
  assert.notEqual(s2.players[3].x, 99);
  assert.equal(s2.match.score[0], 0);
  assert.ok(Array.isArray(m.drainEvents()));
  assert.equal(m.drainEvents().length, 0);
  // Bad input does not break anything.
  m.step({ moveX: NaN, moveZ: Infinity, a: 1, b: null, aimH: 'x' });
  m.step(null);
  assert.deepEqual(validateSnapshot(m.snapshot()), []);
});

test('determinism: same seed and same inputs give the same match, tick for tick', () => {
  const run = (seed) => {
    const m = createMatch({ seed, difficulty: 'normal', category: 'F' });
    const bot = BOTS.random(3);
    let s = m.snapshot();
    const marks = [];
    for (let i = 0; i < 60 * 40; i++) {
      m.step(bot(s, i));
      s = m.snapshot();
      if (i % 400 === 399) marks.push(JSON.stringify(s));
    }
    return { marks, events: JSON.stringify(m.drainEvents()) };
  };
  const a = run(11);
  const b = run(11);
  const c = run(12);
  assert.deepEqual(a.marks, b.marks);
  assert.equal(a.events, b.events);
  assert.notEqual(a.marks[a.marks.length - 1], c.marks[c.marks.length - 1]);
});

test('throw-off: team 0 starts from the centre, in its own half, and the clock starts', () => {
  const m = createMatch({ userTeam: -1, seed: 2 });
  const ev = stepUntil(m, (M, e) => e.some((x) => x.type === 'whistle' && x.kind === 'start'), undefined, 10);
  const r = ev.find((e) => e.type === 'restart');
  assert.equal(r.kind, RESTART.THROW_OFF);
  assert.equal(r.team, 0);
  const s = m.snapshot();
  assert.equal(s.match.phase, PHASE.RESTART);
  assert.equal(s.match.restart.kind, RESTART.THROW_OFF);
  const taker = s.players[s.match.restart.takerId];
  assert.ok(Math.hypot(taker.x, taker.z) < 0.4 && taker.hasBall, 'the thrower is on the centre spot with the ball');
  for (const p of s.players) if (p.team === 0 && p.id !== taker.id) assert.ok(s.match.dir[0] * p.x <= 0.7, `player ${p.id} is in the own half`);
  for (const p of s.players) if (p.team === 1 && p.role !== 'GK') assert.ok(Math.hypot(p.x, p.z) >= 2.9, `opponent ${p.id} is 3 m away`);
  const ev2 = stepUntil(m, (M) => M.phase === PHASE.PLAY, undefined, 5);
  assert.ok(ev2.some((e) => e.type === 'release' && e.kind === 'pass'));
  assert.ok(m.snapshot().match.clockRunning);
});

test('goal: whole ball over the line between the posts, then throw-off for the other team', () => {
  const m = inPlay();
  const M = m.debug;
  const side = M.dir[0]; // team 0 attacks this goal
  clearFloor(M, [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13]); // no goalkeepers
  freeBall(M, side * 17, 1.0, 0.5, side * 20, 0.5, 0, 3);
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'goal'), undefined, 2);
  const g = ev.find((e) => e.type === 'goal');
  assert.equal(g.team, 0);
  assert.deepEqual(g.score, [1, 0]);
  assert.equal(g.scorer, 3);
  for (let i = 0; i < 12; i++) m.step();
  assert.ok(m.drainEvents().some((e) => e.type === 'net'), 'the net moved');
  let s = m.snapshot();
  assert.equal(s.match.phase, PHASE.GOAL);
  assert.equal(s.stats.teams[0].goals, 1);
  assert.equal(s.match.clockRunning, false);
  const ev2 = stepUntil(m, (MM) => MM.phase === PHASE.PLAY, undefined, 8);
  const r = ev2.find((e) => e.type === 'restart');
  assert.equal(r.kind, RESTART.THROW_OFF);
  assert.equal(r.team, 1);
  s = m.snapshot();
  assert.deepEqual(s.match.score, [1, 0]);
});

test('no goal when the ball is not completely over the line, or passes outside the posts', () => {
  const m = inPlay();
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [1, 2, 3, 4, 5, 6]);
  // Rolling slowly and stopping on the line.
  freeBall(M, side * 19.2, M.ball.radius, 0.3, side * 1.0, 0, 0, 3);
  for (let i = 0; i < 240; i++) m.step();
  assert.ok(Math.abs(M.ball.x) > 19.8 && Math.abs(M.ball.x) < 20 + M.ball.radius, `the ball lies on the line (x = ${M.ball.x.toFixed(2)})`);
  assert.deepEqual(m.snapshot().match.score, [0, 0]);
  assert.ok(!m.drainEvents().some((e) => e.type === 'goal'));
  // Wide of the post: goalkeeper throw for the defenders.
  M.phase = PHASE.PLAY; M.restart.active = false;
  freeBall(M, side * 17, 1.0, 2.4, side * 20, 0.5, 0.4, 3);
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'restart'), undefined, 2);
  assert.ok(ev.some((e) => e.type === 'out' && e.kind === 'end'));
  assert.equal(ev.find((e) => e.type === 'restart').kind, RESTART.GOALKEEPER_THROW);
  assert.equal(ev.find((e) => e.type === 'restart').team, 1);
  assert.deepEqual(m.snapshot().match.score, [0, 0]);
});

test('no goal after the final signal while the ball is in flight', () => {
  const m = inPlay({ halfSeconds: 20 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [1, 2, 3, 4, 5, 6]);
  M.clockReal = 20 - 3 * DT;
  freeBall(M, side * 12, 1.4, 0, side * 16, 1.5, 0, 3); // needs 0.5 s to reach the goal
  const ev = stepUntil(m, (MM) => MM.phase === PHASE.HALF_TIME, undefined, 1);
  for (let i = 0; i < 90; i++) m.step();
  for (const e of m.drainEvents()) ev.push(e);
  assert.ok(ev.some((e) => e.type === 'whistle' && e.kind === 'end'));
  assert.ok(ev.some((e) => e.type === 'halfTime'));
  assert.ok(!ev.some((e) => e.type === 'goal'), 'no goal after the signal');
  assert.deepEqual(m.snapshot().match.score, [0, 0]);
});

test('side line: throw-in for the team that did not touch the ball last, where it went out', () => {
  const m = inPlay();
  const M = m.debug;
  freeBall(M, 3.2, 1.0, 8.5, 0.5, 1, 9, 2); // last touched by team 0
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'restart'), undefined, 2);
  const out = ev.find((e) => e.type === 'out');
  assert.equal(out.kind, 'side');
  const r = ev.find((e) => e.type === 'restart');
  assert.equal(r.kind, RESTART.THROW_IN);
  assert.equal(r.team, 1);
  assert.ok(Math.abs(r.z - 9.7) < 0.01 && Math.abs(r.x - out.x) < 0.5, `spot (${r.x.toFixed(1)}, ${r.z.toFixed(1)})`);
  // The throw is taken within a few seconds and play goes on.
  const ev2 = stepUntil(m, (MM) => MM.phase === PHASE.PLAY, undefined, 8);
  assert.ok(ev2.some((e) => e.type === 'release'));
});

test('outer goal line: goalkeeper throw off an attacker or the keeper, corner throw-in off a defender', () => {
  for (const [last, kind, team] of [[3, RESTART.GOALKEEPER_THROW, 1], [7, RESTART.GOALKEEPER_THROW, 1], [10, RESTART.THROW_IN, 0]]) {
    const m = inPlay();
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].filter((i) => i !== 7 || last === 7));
    freeBall(M, side * 18, 1.0, 5, side * 14, 1, 0.3, last);
    const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'restart'), undefined, 2);
    const r = ev.find((e) => e.type === 'restart');
    assert.equal(r.kind, kind, `last touch ${last}`);
    assert.equal(r.team, team, `last touch ${last}`);
    if (kind === RESTART.THROW_IN) assert.ok(Math.abs(Math.abs(r.x) - 19.6) < 0.01 && Math.abs(Math.abs(r.z) - 9.7) < 0.01, 'from the corner');
  }
});

test('free-throw spot: moved back to the 9 m line between 6 and 9 m, kept elsewhere', () => {
  const m = inPlay();
  const M = m.debug;
  const side = M.dir[0];
  const out = { x: 0, z: 0 };
  freeThrowSpot(M, 0, side * 13, 2, out); // about 7.3 m from the goal
  assert.ok(Math.abs(goalDistance(out.x, out.z, side) - (COURT.freeThrowRadius + 0.1)) < 0.05, 'on the 9 m line');
  freeThrowSpot(M, 0, side * 4, -6, out);
  assert.deepEqual([out.x, out.z], [side * 4, -6]);
  // Inside the own goal area of the throwing team: moved out of it.
  freeThrowSpot(M, 0, -side * 17, 1, out);
  assert.ok(goalDistance(out.x, out.z, -side) >= COURT.areaRadius + 0.4);
});

test('free throw: defenders 3 m away, attackers outside the 9 m, thrown within 3 s', () => {
  const m = inPlay({ seed: 6 });
  const M = m.debug;
  const side = M.dir[0];
  const out = { x: 0, z: 0 };
  freeThrowSpot(M, 0, side * 12.5, 3, out);
  startRestart(M, RESTART.FREE_THROW, 0, out.x, out.z, {});
  m.drainEvents();
  let ready = -1;
  const ev = stepUntil(m, (MM) => { if (MM.restart.ready && ready < 0) ready = MM.tick; return MM.phase === PHASE.PLAY; }, undefined, 9);
  const rel = ev.find((e) => e.type === 'release');
  assert.ok(rel, 'the throw was taken');
  assert.ok((M.tick - ready) * DT <= 3.3, 'within 3 seconds of being ready');
  const s = m.snapshot();
  for (const p of s.players) {
    if (p.role === 'GK' || !p.onCourt) continue;
    if (p.team === 1) assert.ok(Math.hypot(p.x - out.x, p.z - out.z) > 2.7, `defender ${p.id} at ${Math.hypot(p.x - out.x, p.z - out.z).toFixed(2)} m`);
    else if (p.id !== rel.by) assert.ok(goalDistance(p.x, p.z, side) > COURT.freeThrowRadius - 0.3, `attacker ${p.id} outside the 9 m`);
  }
});

test('7 m throw: from the 7 m line, a shot, everybody else behind the 9 m line', () => {
  const m = inPlay({ seed: 8 });
  const M = m.debug;
  const side = M.dir[1];
  // The wings of the throwing team are in the corners, inside the 9 m: they must get out of it without
  // leaving the court.
  M.players[8].x = side * 18.8; M.players[8].z = -8.8 * side;
  M.players[12].x = side * 18.8; M.players[12].z = 8.8 * side;
  startRestart(M, RESTART.SEVEN_METRE, 1, 0, 0, { taker: 10 });
  m.drainEvents();
  let offCourt = 0;
  const ev = stepUntil(m, (MM, e) => {
    for (const p of MM.players) if (!p.isGK && p.onCourt && p.id !== 10 && (Math.abs(p.z) > COURT.halfWidth + 0.05 || Math.abs(p.x) > COURT.halfLength + 0.05)) offCourt++;
    return e.some((x) => x.type === 'release');
  }, undefined, 12);
  assert.equal(offCourt, 0, `nobody waits outside the court (${offCourt} player-ticks)`);
  const rel = ev.find((e) => e.type === 'release');
  assert.equal(rel.kind, 'shot');
  assert.equal(rel.by, 10);
  assert.ok(ev.some((e) => e.type === 'whistle' && e.kind === 'start'));
  const s = m.snapshot();
  const t = s.players[10];
  assert.ok(Math.abs(side * t.x - (COURT.halfLength - COURT.sevenMetre - 0.15)) < 0.4 && Math.abs(t.z) < 0.4, 'thrower behind the 7 m line');
  assert.ok(t.y === 0, 'feet on the floor');
  for (const p of s.players) {
    if (p.id === 10 || p.role === 'GK' || !p.onCourt) continue;
    assert.ok(goalDistance(p.x, p.z, side) > COURT.freeThrowRadius - 0.1, `player ${p.id} behind the 9 m line (${goalDistance(p.x, p.z, side).toFixed(2)})`);
  }
  const gk = s.players[0];
  assert.ok(goalDistance(gk.x, gk.z, side) < 4.2, 'the goalkeeper stays within 4 m');
});

test('steps: whistled on hard, planted on easy and normal', () => {
  const walk = (difficulty) => {
    const m = inPlay({ userTeam: 0, difficulty, seed: 3 });
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 3, 7]);
    const p = giveBall(M, 3, -side * 6, 0);
    M.user.id = 3; p.controlled = true;
    p.gathered = true; // has already dribbled: no new dribble allowed
    m.drainEvents();
    const ev = [];
    let maxSteps = 0;
    for (let i = 0; i < 150 && M.phase === PHASE.PLAY; i++) {
      m.step({ moveX: side, moveZ: 0, a: false, b: false });
      for (const e of m.drainEvents()) ev.push(e);
      maxSteps = Math.max(maxSteps, m.snapshot().user.stepsUsed);
    }
    return { ev, M, p, maxSteps };
  };
  const hard = walk('hard');
  const v = hard.ev.find((e) => e.type === 'violation');
  assert.ok(v && v.kind === 'steps' && v.by === 3, 'steps whistled on hard');
  const r = hard.ev.find((e) => e.type === 'restart');
  assert.equal(r.kind, RESTART.FREE_THROW);
  assert.equal(r.team, 1);
  for (const d of ['easy', 'normal']) {
    const res = walk(d);
    assert.ok(!res.ev.some((e) => e.type === 'violation' && e.kind === 'steps'), `no steps violation on ${d}`);
    assert.equal(res.maxSteps, 3);
    assert.ok(Math.hypot(res.p.vx, res.p.vz) < 0.1, `the player is planted on ${d}`);
    assert.ok(!res.ev.some((e) => e.type === 'bounce'), 'no second dribble');
  }
});

test('three seconds: whistled on hard, automatic pass on easy', () => {
  const hold = (difficulty) => {
    const m = inPlay({ userTeam: 0, difficulty, seed: 3 });
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 2, 3, 4, 7]);
    const p = giveBall(M, 3, -side * 6, 0);
    M.user.id = 3; p.controlled = true;
    p.gathered = true; // no dribble left: the ball must go
    m.drainEvents();
    const ev = [];
    let minLeft = 9;
    for (let i = 0; i < 230 && M.phase === PHASE.PLAY && M.ball.holder === 3; i++) {
      m.step({ moveX: 0, moveZ: difficulty === 'hard' ? 0 : 0.2, a: false, b: false }); // easy: a touch on the stick, not idle
      for (const e of m.drainEvents()) ev.push(e);
      const hl = m.snapshot().user.holdLeft;
      if (hl !== null) minLeft = Math.min(minLeft, hl);
    }
    return { ev, minLeft };
  };
  const hard = hold('hard');
  assert.ok(hard.ev.some((e) => e.type === 'violation' && e.kind === 'threeSeconds' && e.by === 3));
  assert.ok(hard.minLeft < 0.05, 'the HUD countdown reached zero');
  const easy = hold('easy');
  assert.ok(!easy.ev.some((e) => e.type === 'violation'));
  assert.ok(easy.ev.some((e) => e.type === 'release' && e.kind === 'pass' && e.by === 3), 'the ball was passed automatically');
  assert.ok(easy.minLeft > 0.02 && easy.minLeft < 0.8, `passed just before the limit (${easy.minLeft.toFixed(2)} s left)`);
});

test('goal area: nobody walks in, and landing in it with the ball is a goalkeeper throw', () => {
  const m = inPlay({ userTeam: 0, difficulty: 'hard', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 3, 7]);
  const p = giveBall(M, 3, side * 11, 1);
  M.user.id = 3; p.controlled = true;
  let minD = 99;
  for (let i = 0; i < 200 && M.phase === PHASE.PLAY; i++) {
    m.step({ moveX: side, moveZ: -0.1, a: false, b: false });
    if (p.y <= 0) minD = Math.min(minD, goalDistance(p.x, p.z, side));
  }
  assert.ok(minD >= COURT.areaRadius, `held at the line (closest ${minD.toFixed(3)} m)`);
  assert.ok(minD < COURT.areaRadius + 0.3, 'the player did reach the line');
  // Now put the carrier in the air above the area: the landing is whistled.
  const m2 = inPlay({ userTeam: -1, seed: 3 });
  const M2 = m2.debug;
  const s2 = M2.dir[0];
  clearFloor(M2, [0, 3, 7]);
  const q = giveBall(M2, 3, s2 * 15.2, 0.5);
  q.y = 0.35; q.vy = 0.5; q.vx = s2 * 2; q.aiMode = 3; q.aiT = 5; // hanging on to the ball
  m2.drainEvents();
  const ev = stepUntil(m2, (MM, e) => e.some((x) => x.type === 'restart'), undefined, 2);
  const v = ev.find((e) => e.type === 'violation');
  assert.equal(v.kind, 'goalArea');
  assert.equal(ev.find((e) => e.type === 'restart').kind, RESTART.GOALKEEPER_THROW);
  assert.equal(ev.find((e) => e.type === 'restart').team, 1);
});

test('passive play: forewarning, then at most 4 passes', () => {
  // An idle user on easy: the assist passes the ball around and never shoots.
  const m = createMatch({ userTeam: 0, difficulty: 'easy', seed: 5 });
  let warned = -1;
  let passes = 0;
  let done = false;
  let left = null;
  for (let i = 0; i < 60 * 90 && !done; i++) {
    m.step(IDLE);
    for (const e of m.drainEvents()) {
      if (e.type === 'passiveWarning' && e.team === 0 && warned < 0) warned = i;
      else if (warned >= 0 && e.type === 'release' && e.kind === 'pass' && e.by < 7) passes++;
      else if (warned >= 0 && e.type === 'violation') { assert.equal(e.kind, 'passive'); assert.equal(e.team, 0); done = true; }
      else if (warned >= 0 && e.type === 'possession' && e.team === 1 && !done) { done = true; passes = -1; }
    }
    if (warned >= 0 && !done) {
      const s = m.snapshot();
      assert.equal(s.match.passiveWarning, true);
      assert.ok(s.match.passesLeft !== null && s.match.passesLeft <= 4);
      left = s.match.passesLeft;
    }
  }
  assert.ok(warned > 0, 'a forewarning was given');
  assert.ok(done, 'the attack ended');
  assert.ok(passes === -1 || passes <= 5, `passes after the warning: ${passes}`);
  assert.ok(left !== null);
  const s = m.snapshot();
  assert.equal(s.match.passiveWarning, false, 'the warning is lifted with the possession');
});

test('2-minute suspension: the player leaves and comes back after 2 displayed minutes', () => {
  const m = inPlay({ seed: 2, halfSeconds: 120 });
  const M = m.debug;
  suspend(M, M.players[9]);
  let s = m.snapshot();
  assert.equal(s.players[9].onCourt, false);
  assert.equal(s.match.suspensions.length, 1);
  assert.equal(s.match.suspensions[0].id, 9);
  assert.ok(Math.abs(s.match.suspensions[0].left - 120) < 1, 'two minutes on the displayed clock');
  // 2 displayed minutes are 8 real seconds of running clock at 120 s per half.
  let clock = 0;
  for (let i = 0; i < 60 * 60 && !M.players[9].onCourt; i++) { m.step(); if (M.clockRunning) clock += DT; }
  assert.ok(M.players[9].onCourt, 'back on the court');
  assert.ok(Math.abs(clock - 8) < 0.2, `after ${clock.toFixed(2)} s of playing time`);
  s = m.snapshot();
  assert.equal(s.match.suspensions.length, 0);
  // Goalkeepers are never sent off.
  suspend(M, M.players[0]);
  assert.equal(M.players[0].onCourt, true);
});

test('halves: half-time, change of ends, second throw-off by team 1, full time with stats', () => {
  const m = createMatch({ userTeam: -1, seed: 7, halfSeconds: 12 });
  const ev = [];
  let n = 0;
  let dirAtStart = null;
  let prev = m.snapshot();
  let halfTick = -1;
  let secondHalf = null; // snapshot at the whistle that starts the second half
  const cuts = []; // ticks at which somebody was moved more than 1 m at once
  while (m.debug.phase !== PHASE.FULL_TIME && n++ < 60 * 120) {
    m.step();
    const now = m.snapshot();
    if (!dirAtStart) dirAtStart = now.match.dir.slice();
    for (const e of m.drainEvents()) {
      ev.push(e);
      if (e.type === 'halfTime') {
        halfTick = now.tick;
        assert.deepEqual(now.match.dir, dirAtStart, 'the ends do not change at the whistle itself');
      }
      if (e.type === 'whistle' && e.kind === 'start' && halfTick >= 0 && !secondHalf) secondHalf = now;
    }
    let moved = 0;
    for (let i = 0; i < 14; i++) if (Math.hypot(now.players[i].x - prev.players[i].x, now.players[i].z - prev.players[i].z) > 1) moved++;
    if (moved) cuts.push({ tick: now.tick, moved, phase: now.match.phase, dir: now.match.dir.slice() });
    prev = now;
  }
  const s = m.snapshot();
  // Change of ends: one cut for everybody during the half-time pause, never a teleport at the whistle, and
  // both teams stand in their throw-off formation on the new ends when the second half starts.
  assert.equal(cuts.length, 1, `one repositioning in the match (${JSON.stringify(cuts)})`);
  assert.equal(cuts[0].phase, PHASE.HALF_TIME);
  assert.ok(cuts[0].moved >= 12, `everybody at the same tick (${cuts[0].moved})`);
  const cutAfter = (cuts[0].tick - halfTick) * DT;
  assert.ok(cutAfter > 0.5 && cutAfter < RULES.halfPause - 1, `${cutAfter.toFixed(2)} s after the whistle, under the half-time card`);
  assert.deepEqual(cuts[0].dir, [-dirAtStart[0], -dirAtStart[1]], 'the ends change at the cut');
  assert.ok(secondHalf, 'the second half was whistled');
  for (const p of secondHalf.players) {
    const d = secondHalf.match.dir[p.team];
    if (p.role === 'GK') { assert.ok(Math.abs(p.x + d * 19) < 1.5 && Math.abs(p.z) < 1.5, `keeper ${p.id} in the new goal`); continue; }
    if (p.id !== secondHalf.match.restart.takerId) assert.ok(-d * p.x > -0.7, `player ${p.id} in the own half (${p.x.toFixed(1)})`);
    for (const q of secondHalf.players) {
      if (q.id <= p.id || q.team !== p.team || q.role === 'GK') continue;
      const gap = Math.hypot(p.x - q.x, p.z - q.z);
      assert.ok(gap > 1.5, `players ${p.id} and ${q.id} stand ${gap.toFixed(2)} m apart (no clump)`);
    }
  }
  assert.equal(s.match.phase, PHASE.FULL_TIME);
  assert.equal(s.match.half, 2);
  assert.equal(Math.round(s.match.clock), 1800);
  assert.equal(s.match.realTimeLeft, 0);
  assert.deepEqual(s.match.dir, [-dirAtStart[0], -dirAtStart[1]]);
  const iHalf = ev.findIndex((e) => e.type === 'halfTime');
  assert.ok(iHalf > 0);
  const second = ev.slice(iHalf).find((e) => e.type === 'restart');
  assert.equal(second.kind, RESTART.THROW_OFF);
  assert.equal(second.team, 1);
  const full = ev.filter((e) => e.type === 'fullTime');
  assert.equal(full.length, 1);
  assert.deepEqual(full[0].score, s.match.score);
  assert.ok(full[0].stats && full[0].stats.teams.length === 2 && full[0].stats.user);
  assert.equal(ev.filter((e) => e.type === 'whistle' && e.kind === 'end').length, 2);
  // Nothing moves on after the end.
  const tickGoals = s.match.score.join('-');
  for (let i = 0; i < 120; i++) m.step();
  assert.equal(m.snapshot().match.score.join('-'), tickGoals);
  assert.deepEqual(validateSnapshot(m.snapshot()), []);
});

test('a pass that misses its receiver becomes a free ball, and somebody goes and gets it', () => {
  const m = inPlay({ seed: 4 });
  const M = m.debug;
  clearFloor(M, [0, 2, 3, 4, 7]);
  const p = giveBall(M, 3, -10, 0);
  const q = M.players[4];
  q.x = -3; q.z = 0.5; q.vx = 0; q.vz = 0;
  M.players[2].x = -10; M.players[2].z = -6;
  stepUntil(m, () => orderPass(M, p, 4), undefined, 1);
  m.drainEvents();
  stepUntil(m, (MM, e) => e.some((x) => x.type === 'release' && x.kind === 'pass'), undefined, 2);
  // The receiver is suddenly elsewhere: the ball flies past the place it was thrown to.
  q.x = -3; q.z = 8; q.noCatchT = 0.6;
  const due = M.tick + Math.ceil(M.ball.eta / DT);
  stepUntil(m, (MM) => !(MM.ball.state === 'flight' && MM.ball.holder < 0), undefined, 3);
  assert.equal(M.ball.state, 'loose', 'a pass nobody caught is a loose ball');
  assert.equal(M.ball.to, -1);
  assert.ok((M.tick - due) * DT < 0.5, `declared loose ${((M.tick - due) * DT).toFixed(2)} s after it was due`);
  stepUntil(m, (MM) => MM.brains[0].chaser >= 0, undefined, 0.3);
  // Somebody picks it up (or it leaves the court); it never lies there with everybody watching.
  let still = 0;
  let worst = 0;
  const ev = stepUntil(m, (MM, e) => {
    const b = MM.ball;
    still = MM.phase === PHASE.PLAY && b.holder < 0 && Math.hypot(b.vx, b.vy, b.vz) < 0.3 ? still + DT : 0;
    worst = Math.max(worst, still);
    return e.some((x) => x.type === 'catch' || x.type === 'restart');
  }, undefined, 8);
  assert.ok(worst < 1.5, `the ball lay still for ${worst.toFixed(2)} s`);
  assert.ok(ev.some((e) => e.type === 'catch' || e.type === 'out'), 'picked up, or out of the court');
});

test('the arms raised for a catch aim at the point where the ball is taken, in front of the chest', () => {
  const m = createMatch({ userTeam: -1, seed: 5, halfSeconds: 40, category: 'F' });
  const M = m.debug;
  const aim = Array.from({ length: 14 }, () => null);
  const err = [];
  const forward = [];
  let n = 0;
  while (M.phase !== PHASE.FULL_TIME && n++ < 60 * 120) {
    m.step();
    for (const e of m.drainEvents()) {
      if (e.type !== 'catch' || !e.pass || !aim[e.by]) continue;
      const p = M.players[e.by];
      const a = aim[e.by];
      err.push(Math.hypot(a.x - M.ball.x, a.y - M.ball.y, a.z - M.ball.z));
      forward.push(((a.x - a.px) * Math.cos(a.facing) + (a.z - a.pz) * Math.sin(a.facing)) / p.scale);
    }
    for (const p of M.players) {
      if (p.arm !== 'catch' || p.hasBall) { aim[p.id] = null; continue; }
      assert.ok(p.aimY <= p.y + CATCH_TOP * p.scale + 1e-9, `tick ${M.tick}: player ${p.id} reaches for a ball at ${p.aimY.toFixed(2)} m, higher than the arms go`);
      aim[p.id] = { x: p.aimX, y: p.aimY, z: p.aimZ, px: p.x, pz: p.z, facing: p.facing };
    }
  }
  err.sort((a, b) => a - b);
  forward.sort((a, b) => a - b);
  assert.ok(err.length > 25, `${err.length} passes caught`);
  const median = err[err.length >> 1];
  const p90 = err[Math.floor(err.length * 0.9)];
  // (Before: the aim was the point where the ball would reach the axis of the body, 0.65 m behind the
  // place where it is taken; the hands waited behind the back and jumped to the ball.)
  assert.ok(median < 0.05 && p90 < 0.15, `aim to the ball when it is taken: median ${median.toFixed(2)} m, 9 in 10 under ${p90.toFixed(2)} m`);
  assert.ok(forward[forward.length >> 1] > 0.4 && forward[Math.floor(forward.length * 0.1)] > 0.25, `in front of the chest (median ${forward[forward.length >> 1].toFixed(2)} m forward)`);
});

test('after a goal the keeper walks out of the net: nobody is moved by more than a stride in one tick', () => {
  for (const seed of [1, 2]) {
    const m = createMatch({ seed, category: 'F', difficulty: 'normal', halfSeconds: 40, userTeam: -1 });
    const r = runMatch(m, null);
    assert.ok(r.snapshot.match.score[0] + r.snapshot.match.score[1] >= 2, 'goals were scored');
    assert.deepEqual(r.errors, []);
    assert.ok(r.stats.maxStep < 0.25, `largest move in one tick ${r.stats.maxStep.toFixed(2)} m`);
    assert.equal(r.stats.cuts, 1, 'one cut, at half-time');
  }
});

// ---------------------------------------------------------------------------------------------
// A body is never moved in a way its reported velocity does not explain (the visitor's player was slid out
// of the 3 m circle of a throw at 4.5 m/s with a velocity that said 0.8 m/s, and was drawn flying).

test('checker: a body moved without it showing in its velocity, or stopped dead, is reported', () => {
  const real = createMatch({ seed: 4, userTeam: -1, halfSeconds: 60 });
  for (let i = 0; i < 200; i++) real.step();
  const fake = (change) => {
    let n = 0;
    const m = { tick: 0, step() { real.step(); n++; }, snapshot() { const sn = real.snapshot(); change(sn, n); return sn; } };
    const checker = makeChecker(m);
    for (let i = 0; i < 12; i++) { m.step(); checker.check(); }
    return checker.errors.join(' | ');
  };
  assert.equal(fake(() => {}), '', 'the match itself is clean');
  // Slid 4.5 m/s sideways, velocity untouched (what restartCircle did).
  assert.match(fake((sn, n) => { if (n >= 5) sn.players[4].z += (n - 4) * 4.5 * DT; }), /player 4 .* was moved 7\.5 cm that the velocity it reports does not explain/);
  // The velocity says more than the body does (a wall that stops the body and not the velocity).
  assert.match(fake((sn, n) => { if (n >= 5) sn.players[9].vx += 1; }), /player 9 .* was moved 1\.7 cm that the velocity it reports does not explain/);
});

test('in matches of every kind no body is moved without velocity, none is stopped dead, a reach keeps its limb', () => {
  let maxSlip = 0, maxDv = 0, at = '', reaches = 0, courtReaches = 0, lands = 0, restarts = 0, inside = 0;
  const cases = [['F', 'idle', 85, 'normal'], ['M', 'idle', 4, 'hard'], ['F', 'alwaysPass', 21, 'hard'], ['M', 'random', 64, 'easy'],
    ['F', 'casual', 11, 'easy'], ['M', 'alwaysShoot', 2, 'normal'], ['F', 'ai', 3, 'hard'], ['M', 'ai', 8, 'normal']];
  for (const [category, botName, seed, difficulty] of cases) {
    const m = createMatch({ seed, userTeam: botName === 'ai' ? -1 : 0, halfSeconds: 45, category, difficulty });
    const bot = botName === 'ai' ? null : botName === 'casual' || botName === 'random' ? BOTS[botName](seed) : BOTS[botName]();
    const limb = new Array(14).fill('');
    const armT = new Array(14).fill(0);
    const air = new Array(14).fill(false);
    let prevPhase = '';
    const r = runMatch(m, bot, {
      onTick(sn) {
        const here = `${category} ${botName} seed ${seed} t=${sn.time.toFixed(2)}`;
        for (const p of sn.players) {
          if (p.arm === 'reach') {
            const now = reachInfo(p).limb;
            // (a goalkeeper may start a second save in the middle of the first: a rebound. A court player does
            // not reach twice without taking the arm back.)
            if (limb[p.id] !== '' && p.armT < armT[p.id]) { assert.equal(p.role, 'GK', `${here}: court player ${p.id} starts a reach in the middle of another`); limb[p.id] = ''; }
            armT[p.id] = p.armT;
            if (limb[p.id] === '') { limb[p.id] = now; reaches++; if (p.role !== 'GK') courtReaches++; }
            assert.equal(now, limb[p.id], `${here}: player ${p.id} (${p.role}) changes the limb of a reach after ${p.armT.toFixed(2)} s`);
            if (p.role !== 'GK') assert.ok(now.startsWith('hand'), `${here}: court player ${p.id} reaches with a ${now}`);
          } else limb[p.id] = '';
          // A landing is a foot strike: the step clock starts again on the foot a jumper comes down on.
          const up = p.y > 0;
          if (air[p.id] && !up && p.stance !== 'dive' && p.stance !== 'down') {
            lands++;
            const d = Math.abs(p.gaitPhase - (p.hand === 'L' ? 0.5 : 0));
            assert.ok(d < 0.06, `${here}: player ${p.id} lands with the step clock at ${p.gaitPhase.toFixed(2)}`);
          }
          air[p.id] = up;
        }
        // The whistle of a throw: the opponents are out of its 3 m circle, on their own legs.
        if (prevPhase === PHASE.RESTART && sn.match.phase === PHASE.PLAY) restarts++;
        if (sn.match.phase === PHASE.RESTART && sn.match.restart.timeLeft < RULES.restartLimit - 0.05 && sn.match.restart.timeLeft > RULES.restartLimit - 0.09
          && sn.match.restart.kind !== RESTART.SEVEN_METRE && sn.match.restart.kind !== RESTART.GOALKEEPER_THROW) {
          const R = sn.match.restart;
          for (const p of sn.players) if (p.team !== R.team && p.role !== 'GK' && p.onCourt && Math.hypot(p.x - R.x, p.z - R.z) < 2.5) inside++;
        }
        prevPhase = sn.match.phase;
      },
    });
    assert.deepEqual(r.errors, [], `${category} ${botName} seed ${seed}`);
    if (r.stats.maxSlip > maxSlip) maxSlip = r.stats.maxSlip;
    if (r.stats.maxDv > maxDv) { maxDv = r.stats.maxDv; at = `${category} ${botName} seed ${seed} ${r.stats.maxDvAt}`; }
  }
  console.log(`bodies and velocities in ${cases.length} matches: at most ${(maxSlip * 1000).toExponential(1)} mm of a tick not explained by the reported velocity, velocity changed by at most ${maxDv.toFixed(2)} m/s in a tick (${at}); ${reaches} reaches (${courtReaches} by court players), ${lands} landings, ${restarts} throws, ${inside} opponents within 2.5 m at the whistle`);
  assert.ok(maxSlip < 1e-6);
  assert.ok(maxDv < 4.5);
  assert.ok(reaches > 20 && courtReaches > 3 && lands > 60 && restarts > 40, 'the matches had reaches, landings and throws');
  assert.ok(inside <= 2, `${inside} opponents stand within 2.5 m of a throw when it is whistled`);
});

// ---------------------------------------------------------------------------------------------
// The goal area. Only the goalkeeper may be in it, its line included. (A visitor's player who had landed in
// it after a jump shot picked the rebound up three metres inside, next to the keeper, shot again and scored,
// with two defenders standing in the area as well, and nothing was whistled.)

test('checker: a court player who plays the ball, stays, turns back or defends in a goal area is reported', () => {
  const run = (change, ticks = 12) => {
    const real = createMatch({ seed: 4, userTeam: -1, halfSeconds: 60 });
    for (let i = 0; i < 200; i++) real.step();
    let n = 0;
    const m = { get tick() { return real.tick; }, step() { real.step(); n++; }, snapshot() { const sn = real.snapshot(); change(sn, n); return sn; } };
    const checker = makeChecker(m);
    for (let i = 0; i < ticks; i++) { m.step(); checker.check(); }
    return checker.errors.join(' | ');
  };
  assert.equal(run(() => {}, 170), '', 'the match itself is clean');
  // Where things are in that match: team 0 attacks the goal at x = side * 20.
  const probe = createMatch({ seed: 4, userTeam: -1, halfSeconds: 60 });
  for (let i = 0; i < 200; i++) probe.step();
  assert.equal(probe.debug.phase, PHASE.PLAY);
  const side = probe.debug.dir[0];
  // An attacker comes down in the attacked area (in the air first: nobody enters it on the ground).
  const landed = (sn, n, id, depth = 2, slide = 0) => {
    const p = sn.players[id];
    p.x = side * (20 - COURT.areaRadius + depth + slide * Math.max(0, n - 4) * DT); p.z = 0; p.vx = n > 4 ? side * slide : 0; p.vz = 0;
    p.y = n < 4 ? 0.3 : 0;
    p.stance = n < 4 ? 'jump' : 'free';
  };
  // ... picks the ball up there,
  const take = (sn, n) => { landed(sn, n, 4); if (n >= 8) { sn.ball.holder = 4; sn.ball.state = 'held'; sn.players[4].hasBall = true; sn.players[4].arm = 'carry'; sn.ball.x = sn.players[4].x; sn.ball.z = 0; sn.ball.y = 1.2; } };
  let e = run(take);
  assert.match(e, /player 4 \(\w+\) took the ball with a foot in the goal area/);
  assert.match(e, /player 4 \(\w+\) has the ball in hand with a foot in the goal area, during the play/);
  // ... and throws it from there.
  e = run((sn, n) => { if (n < 11) take(sn, n); else { landed(sn, n, 4); sn.ball.holder = -1; sn.ball.state = 'flight'; } }, 14);
  assert.match(e, /player 4 \(\w+\) threw the ball from the floor of the goal area/);
  // Jumps from the floor of the area.
  e = run((sn, n) => { landed(sn, n, 4); if (n >= 9) { sn.players[4].y = 0.1 * (n - 8); sn.players[4].stance = 'jump'; } }, 14);
  assert.match(e, /player 4 \(\w+\) jumps from the floor of the goal area/);
  // Stays there.
  e = run((sn, n) => landed(sn, n, 4), 170);
  assert.match(e, /player 4 \(\w+\) is still on the floor of the goal area 2\.2 s after landing in it/);
  // Goes deeper once the run of the landing is spent (0.6 s).
  e = run((sn, n) => landed(sn, n, 4, 1, 0.5), 80);
  assert.match(e, /player 4 \(\w+\) goes back towards the goal while in the goal area/);
  // Walks along the line instead of out.
  const arc = (n, out) => { const a = Math.max(0, n - 4) * DT * 0.35; out.x = side * (20 - (COURT.areaRadius - 0.3) * Math.cos(a)); out.z = COURT.goalHalfWidth + (COURT.areaRadius - 0.3) * Math.sin(a); return out; };
  e = run((sn, n) => { landed(sn, n, 4, 0.3); const p = sn.players[4]; const b = arc(n - 1, {}); arc(n, p); p.vx = (p.x - b.x) / DT; p.vz = (p.z - b.z) / DT; }, 140);
  assert.match(e, /player 4 \(\w+\) does not leave the goal area by the shortest way/);
  // A defender in the area of his or her own goal (team 1 defends the goal team 0 attacks).
  e = run((sn, n) => landed(sn, n, 10));
  assert.match(e, /player 10 \(\w+\) is on the floor of the goal area his or her own team defends/);
  // A free ball left lying in an area during the play.
  e = run((sn) => { sn.ball.holder = -1; sn.ball.state = 'loose'; sn.ball.x = side * 17; sn.ball.z = 0.5; sn.ball.y = sn.ball.radius; sn.ball.vx = 0; sn.ball.vy = 0; sn.ball.vz = 0; for (const p of sn.players) { p.hasBall = false; if (['carry', 'dribble', 'windup', 'throw'].includes(p.arm)) p.arm = 'free'; } sn.match.phase = PHASE.PLAY; sn.match.restart = null; }, 250);
  assert.match(e, /a free ball has been on the floor of a goal area for 4 s of play/);
});

test('goal area: in 36 matches of every kind nobody plays the ball, stays or defends in an area, and a ball left in it is the keeper\'s', () => {
  const agg = { stays: 0, time: 0, stayMax: 0, depthMax: 0, backMax: 0, detourMax: 0, keeperGap: 9, ballMax: 0, zone: 0, gkCatchInArea: 0, matches: 0 };
  let seed = 3000;
  for (const botName of ['ai', 'idle', 'casual', 'random', 'alwaysPass', 'alwaysShoot']) {
    for (const category of ['F', 'M']) {
      for (const difficulty of ['easy', 'normal', 'hard']) {
        const m = createMatch({ seed, userTeam: botName === 'ai' ? -1 : 0, halfSeconds: 60, category, difficulty });
        const bot = botName === 'ai' ? null : BOTS[botName](seed);
        const r = runMatch(m, bot, {
          validateEvery: 30,
          onTick(sn, ev) {
            for (const x of ev) {
              if (x.type === 'violation' && x.kind === 'goalArea') agg.zone++;
              // (a ball the keeper picks up from the floor of the area during the play)
              if (x.type === 'catch' && sn.players[x.by].role === 'GK' && sn.match.phase === PHASE.PLAY && !x.pass) agg.gkCatchInArea++;
            }
          },
        });
        assert.deepEqual(r.errors, [], `${category} ${botName} ${difficulty} seed ${seed}`);
        const st = r.stats;
        agg.matches++; agg.stays += st.areaStays; agg.time += st.areaTime;
        agg.stayMax = Math.max(agg.stayMax, st.areaStayMax); agg.depthMax = Math.max(agg.depthMax, st.areaDepthMax);
        agg.backMax = Math.max(agg.backMax, st.areaBackMax); agg.detourMax = Math.max(agg.detourMax, st.areaDetourMax);
        agg.keeperGap = Math.min(agg.keeperGap, st.areaKeeperGap); agg.ballMax = Math.max(agg.ballMax, st.areaBallMax);
        seed += 37;
      }
    }
  }
  console.log(`goal area in ${agg.matches} matches: ${agg.stays} landings in an area, ${(agg.time / agg.stays).toFixed(2)} s on its floor on average, ${agg.stayMax.toFixed(2)} s at most, `
    + `${agg.depthMax.toFixed(2)} m deep at most; way back towards the goal ${agg.backMax.toFixed(2)} m, detour ${agg.detourMax.toFixed(2)} m, closest to the keeper while leaving ${agg.keeperGap.toFixed(2)} m; `
    + `a free ball on the floor of an area ${agg.ballMax.toFixed(2)} s at most; ${agg.gkCatchInArea} balls taken by a keeper in play; ${agg.zone} "goalArea" whistles`);
  assert.equal(agg.matches, 36);
  assert.ok(agg.stays > 150, 'the matches had landings in the area (jump shots)');
  assert.ok(agg.stayMax < 2.0, `nobody stays more than the time it takes to leave (${agg.stayMax.toFixed(2)} s)`);
  assert.ok(agg.detourMax < 0.3 && agg.backMax < 0.05, 'out by the shortest way');
  assert.ok(agg.keeperGap > 0.45, `nobody leaves through the goalkeeper (${agg.keeperGap.toFixed(2)} m)`);
  assert.ok(agg.ballMax < 3, `a ball in the area is picked up by the keeper without a long wait (${agg.ballMax.toFixed(2)} s)`);
});

test('goal area: a rebound that lies in it is the goalkeeper\'s, not the shooter\'s who has just landed next to it', () => {
  for (const difficulty of ['easy', 'normal', 'hard']) {
    const m = inPlay({ userTeam: -1, difficulty, seed: 3 });
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 3, 7, 10]);
    M.players[10].x = -side * 2; M.players[10].z = 3; // somebody for the keeper to throw to
    // The shooter is in the air over the area, the ball has left the hand; the keeper has saved and is down.
    const p = M.players[3];
    p.x = side * 15.4; p.z = 1.2; p.y = 0.45; p.vy = 0.3; p.vx = side * 3.2; p.vz = 0; p.inArea = false;
    M.possession = 0;
    const k = M.players[7];
    k.x = side * 19.3; k.z = -1.0; setStance(k, 'down', 1.0);
    freeBall(M, side * 18.0, 0.6, 1.3, -side * 0.8, 1.5, 0, 7);
    m.drainEvents();
    let landAt = -1, outAt = -1, deepest = 0, keeperAt = -1, arms = 0, i = 0;
    const seen = [];
    for (; i < 420 && keeperAt < 0; i++) {
      m.step();
      for (const e of m.drainEvents()) {
        seen.push(e);
        if (e.type === 'land' && e.by === 3 && landAt < 0) landAt = i;
        if (e.type === 'catch' && e.by === 7) keeperAt = i;
      }
      const gd = goalDistance(p.x, p.z, side);
      if (landAt >= 0 && outAt < 0) { deepest = Math.max(deepest, COURT.areaRadius - gd); if (gd > COURT.areaRadius) outAt = i; if (p.arm === 'catch') arms++; }
    }
    assert.ok(landAt >= 0 && deepest > 1.5, `${difficulty}: the shooter landed well inside the area (${deepest.toFixed(2)} m)`);
    assert.ok(!seen.some((e) => e.type === 'catch' && e.by === 3), `${difficulty}: the shooter did not take the rebound`);
    assert.equal(arms, 0, `${difficulty}: nor reach for it`);
    assert.ok(outAt > 0 && (outAt - landAt) * DT < 1.6, `${difficulty}: out of the area ${((outAt - landAt) * DT).toFixed(2)} s after the landing`);
    assert.ok(keeperAt > 0 && keeperAt * DT < 4, `${difficulty}: the keeper has the ball after ${(keeperAt * DT).toFixed(2)} s`);
    assert.ok(!seen.some((e) => e.type === 'violation' || e.type === 'whistle'), `${difficulty}: nothing to whistle, the play goes on`);
    assert.equal(M.phase, PHASE.PLAY);
    // ... and the keeper throws it out.
    const ev = stepUntil(m, (MM, e2) => e2.some((x) => x.type === 'release' && x.by === 7), undefined, 4);
    assert.notEqual(ev.find((e) => e.type === 'release').kind, 'shot');
  }
});

test('goal area: a ball lying in it cannot be taken from the line, a ball in the air above it can be taken by a jumper', () => {
  // On the floor, a step inside the line: the attacker stands at the line and may not touch it.
  for (const user of [false, true]) {
    const m = inPlay({ userTeam: user ? 0 : -1, difficulty: 'normal', seed: 3 });
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 3, 7, 10]);
    M.players[10].x = -side * 2; M.players[10].z = 3;
    const p = M.players[3];
    p.x = side * 13.2; p.z = 0.5; p.vx = 0; p.vz = 0; p.y = 0;
    if (user) { M.user.id = 3; p.controlled = true; }
    M.possession = 0;
    const k = M.players[7];
    k.x = side * 19.2; k.z = 0; setStance(k, 'down', 1.2);
    freeBall(M, side * 14.5, 0.11, 0.5, 0, 0, 0, 7);
    m.drainEvents();
    let closest = 9;
    const ev = stepUntil(m, (MM, e) => { closest = Math.min(closest, goalDistance(p.x, p.z, side)); return e.some((x) => x.type === 'catch' || x.type === 'violation'); },
      user ? { moveX: side, moveZ: 0, a: false, b: false } : undefined, 5);
    const c = ev.find((e) => e.type === 'catch' || e.type === 'violation');
    assert.equal(c.type, 'catch');
    assert.equal(c.by, 7, `${user ? 'user' : 'AI'}: the keeper took the ball lying in the area`);
    assert.ok(closest >= COURT.areaRadius, 'the attacker stayed outside');
    if (user) assert.ok(closest < COURT.areaRadius + 0.3, 'the user did run up to the line');
  }
  // In the air above the area: legal for somebody who took off outside. Coming down in the area with it is not.
  const m = inPlay({ userTeam: -1, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 3, 7, 10]);
  M.players[10].x = -side * 2; M.players[10].z = 3;
  const p = M.players[3];
  p.x = side * 13.6; p.z = 0; p.y = 0.3; p.vy = 2.2; p.vx = side * 3.5; p.vz = 0; p.facing = side > 0 ? 0 : Math.PI;
  setArm(p, 'catch'); p.armT = 0.3; p.armHold = 1;
  M.possession = 0;
  freeBall(M, side * 15.6, 1.9, 0.05, -side * 3, 1, 0, 2);
  m.drainEvents();
  let caughtAt = null;
  const ev = stepUntil(m, (MM, e) => {
    if (e.some((x) => x.type === 'catch' && x.by === 3)) caughtAt = { y: p.y, over: goalDistance(p.x, p.z, side) < COURT.areaRadius };
    return e.some((x) => x.type === 'restart');
  }, undefined, 3);
  assert.ok(caughtAt && caughtAt.y > 0.2 && caughtAt.over, 'caught in the air above the area');
  const v = ev.find((e) => e.type === 'violation');
  assert.ok(v && v.kind === 'goalArea' && v.by === 3, 'whistled when the feet come down in the area with the ball');
  const r = ev.find((e) => e.type === 'restart');
  assert.equal(r.kind, RESTART.GOALKEEPER_THROW);
  assert.equal(r.team, 1);
});

test('goal area: a defender who jumps to block comes down outside the area of his or her own goal', () => {
  for (const speed of [0, 2, 4, 6]) {
    const m = inPlay({ userTeam: -1, difficulty: 'normal', seed: 3 });
    const M = m.debug;
    const own = -M.dir[1];
    clearFloor(M, [0, 3, 7, 10]);
    giveBall(M, 3, own * 8, 0);
    const p = M.players[10];
    p.x = own * (COURT.halfLength - COURT.areaRadius - 0.5); p.z = 0.3; p.vx = own * speed; p.vz = 0.5; p.y = 0;
    assert.equal(blockJump(M, p), true);
    let closest = 9;
    const ev = stepUntil(m, (MM, e) => { closest = Math.min(closest, goalDistance(p.x, p.z, own)); return e.some((x) => x.type === 'land' && x.by === 10); }, undefined, 2);
    assert.ok(ev.some((e) => e.type === 'jump' && e.by === 10));
    assert.ok(closest > COURT.areaRadius, `running back at ${speed} m/s: never over the area (${closest.toFixed(2)} m from the goal)`);
    assert.equal(p.inArea, false);
    // Nobody takes off from the floor of an area.
    p.inArea = true;
    assert.equal(blockJump(M, p), false);
  }
});
