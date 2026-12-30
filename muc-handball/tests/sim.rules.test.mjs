// Rules and referee of the simulation, tested on small set-up situations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, DT } from '../js/game/sim/index.js';
import {
  validateSnapshot, goalDistance, COURT, PHASE, RESTART, BALLS, makeRoster,
} from '../js/game/sim/contracts.js';
import { startRestart, freeThrowSpot, suspend } from '../js/game/sim/rules.js';
import { BOTS, IDLE, stepUntil, freeBall, clearFloor, giveBall, inPlay as inPlayOf } from '../js/game/sim/testkit.js';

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
  startRestart(M, RESTART.SEVEN_METRE, 1, 0, 0, { taker: 10 });
  m.drainEvents();
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'release'), undefined, 12);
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
  while (m.debug.phase !== PHASE.FULL_TIME && n++ < 60 * 120) {
    m.step();
    if (!dirAtStart) dirAtStart = m.snapshot().match.dir.slice();
    for (const e of m.drainEvents()) ev.push(e);
  }
  const s = m.snapshot();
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
