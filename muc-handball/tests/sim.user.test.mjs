// Controls of the user (SPEC 4.2) and the 7 m shoot-out, tested on small set-up situations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, DT } from '../js/game/sim/index.js';
import { validateSnapshot, goalDistance, PHASE, ARM, STANCE } from '../js/game/sim/contracts.js';
import { BOTS, PENALTY_BOTS, IDLE, runMatch, stepUntil, clearFloor, giveBall, inPlay as inPlayOf } from '../js/game/sim/testkit.js';

const inPlay = (opts) => inPlayOf(createMatch, opts);

test('user in attack: A passes towards the stick, control follows the ball', () => {
  const m = inPlay({ userTeam: 0, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 2, 3, 4, 7]);
  const p = giveBall(M, 3, -side * 2, 0);
  M.user.id = 3; p.controlled = true;
  M.players[2].x = -side * 2; M.players[2].z = -6 * side; // LB
  M.players[4].x = -side * 2; M.players[4].z = 6 * side; // RB
  for (let i = 0; i < 12; i++) m.step({ moveX: 0, moveZ: 6 * side > 0 ? 1 : -1, a: false, b: false });
  assert.equal(m.snapshot().user.passTargetId, 4, 'the HUD shows the team-mate in the stick direction');
  const passesBefore = m.snapshot().stats.user.passes;
  m.drainEvents();
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'catch'), (mm, i) => ({ moveX: 0, moveZ: 6 * side > 0 ? 1 : -1, a: i < 3, b: false }), 4);
  assert.equal(ev.find((e) => e.type === 'release').kind, 'pass');
  assert.equal(ev.find((e) => e.type === 'catch').by, 4);
  assert.ok(ev.some((e) => e.type === 'control' && e.id === 4), 'control switched to the receiver');
  const s = m.snapshot();
  assert.equal(s.user.id, 4);
  assert.equal(s.user.context, 'attack');
  assert.equal(s.players[4].controlled, true);
  assert.equal(s.stats.user.passes, passesBefore + 1);
});

test('user in attack: B charges, running gives a jump shot released in the air, aim follows aimH/aimV', () => {
  const m = inPlay({ userTeam: 0, difficulty: 'hard', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 3, 7]);
  const p = giveBall(M, 3, side * 5, 0);
  M.user.id = 3; p.controlled = true;
  m.drainEvents();
  const ev = [];
  let charged = 0;
  let aim = null;
  for (let i = 0; i < 400; i++) {
    // Run at the goal, press B at 10.5 m, hold it for 0.75 s.
    const gd = goalDistance(p.x, p.z, side);
    const hold = gd < 10.5 && charged < 45;
    if (hold) charged++;
    m.step({ moveX: side, moveZ: 0, a: false, b: hold && p.hasBall, aimH: 0.9, aimV: 0.8 });
    for (const e of m.drainEvents()) ev.push(e);
    const s = m.snapshot();
    if (s.user.charging) { aim = s.user.aim; assert.ok(s.user.charge >= 0 && s.user.charge <= 1); }
    if (ev.some((e) => e.type === 'release')) break;
  }
  const rel = ev.find((e) => e.type === 'release');
  assert.ok(rel && rel.kind === 'shot' && rel.by === 3);
  assert.ok(ev.some((e) => e.type === 'jump' && e.by === 3), 'took off');
  assert.ok(rel.y > 2.2, `released high in the air (y = ${rel.y.toFixed(2)})`);
  assert.ok(aim && Math.abs(aim.z - 0.9 * 1.3) < 0.01 && aim.y > 1.5, 'the aim is the explicit one');
  assert.ok(rel.speed > 15 && rel.speed < 23, `speed ${rel.speed.toFixed(1)} m/s for the women's ball`);
  assert.ok(rel.vz * 1 > 0 === (0.9 > 0), 'thrown towards the aimed side');
  assert.equal(m.snapshot().stats.user.shots, 1);
});

test('user in attack: standing B is a set shot; A while charging turns it into a pass', () => {
  const m = inPlay({ userTeam: 0, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 2, 3, 7]);
  let p = giveBall(M, 3, side * 9, 0);
  M.user.id = 3; p.controlled = true;
  m.drainEvents();
  let ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'release'), (mm, i) => ({ moveX: 0, moveZ: 0, a: false, b: i < 30 }), 3);
  assert.equal(ev.find((e) => e.type === 'release').kind, 'shot');
  assert.ok(!ev.some((e) => e.type === 'jump'), 'no jump from a standing start');
  assert.ok(ev.find((e) => e.type === 'release').y < 2.3);
  // Second situation: charge, then A.
  const m2 = inPlay({ userTeam: 0, difficulty: 'normal', seed: 3 });
  const M2 = m2.debug;
  const s2 = M2.dir[0];
  clearFloor(M2, [0, 2, 3, 7]);
  p = giveBall(M2, 3, s2 * 6, 0);
  M2.user.id = 3; p.controlled = true;
  M2.players[2].x = s2 * 6; M2.players[2].z = -6;
  m2.drainEvents();
  ev = stepUntil(m2, (MM, e) => e.some((x) => x.type === 'release'), (mm, i) => ({ moveX: 0, moveZ: 0, a: i > 20 && i < 24, b: i < 60 }), 3);
  assert.equal(ev.find((e) => e.type === 'release').kind, 'pass');
});

test('user in attack: B held too long in the air throws anyway', () => {
  const m = inPlay({ userTeam: 0, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  const side = M.dir[0];
  clearFloor(M, [0, 3, 7]);
  const p = giveBall(M, 3, side * 6, 0);
  M.user.id = 3; p.controlled = true;
  m.drainEvents();
  const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'land' && x.by === 3), () => ({ moveX: side, moveZ: 0, a: false, b: goalDistance(p.x, p.z, side) < 10 }), 6);
  const rel = ev.find((e) => e.type === 'release');
  assert.ok(rel && rel.kind === 'shot', 'the ball left the hand before the landing');
  assert.ok(!ev.some((e) => e.type === 'violation'));
});

test('user in defence: hold B contains, tap B jumps to block, A switches player', () => {
  const m = createMatch({ userTeam: 0, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  // Let the visitors have the ball in open play.
  stepUntil(m, (MM) => MM.phase === PHASE.PLAY && MM.ball.holder > 7 && MM.possession === 1 && MM.user.context === 'defence', (mm) => ({ ...IDLE, a: mm.debug.restart.ready && mm.debug.restart.team === 0 }), 120);
  let s = m.snapshot();
  assert.equal(s.user.context, 'defence');
  const first = s.user.id;
  assert.ok(first > 0 && first < 7);
  for (let i = 0; i < 30; i++) m.step({ moveX: 0, moveZ: 0, a: false, b: true });
  s = m.snapshot();
  if (s.user.context === 'defence') assert.equal(s.players[s.user.id].stance, STANCE.DEFEND);
  for (let i = 0; i < 30; i++) m.step(IDLE);
  m.drainEvents();
  // Tap B.
  const id = m.snapshot().user.id;
  for (let i = 0; i < 5; i++) m.step({ moveX: 0, moveZ: 0, a: false, b: true });
  const ev = [];
  for (let i = 0; i < 12; i++) { m.step(IDLE); for (const e of m.drainEvents()) ev.push(e); }
  if (m.snapshot().user.context === 'defence') {
    assert.ok(ev.some((e) => e.type === 'jump' && e.by === id), 'the tap makes the defender jump');
    assert.equal(m.snapshot().players[id].arm, ARM.BLOCK);
  }
  // A: another defender.
  for (let i = 0; i < 50; i++) m.step(IDLE);
  if (M.possession === 1 && M.phase === PHASE.PLAY && m.snapshot().user.context === 'defence') {
    const before = m.snapshot().user.id;
    m.drainEvents();
    m.step({ moveX: 0, moveZ: 0, a: true, b: false });
    const sw = m.drainEvents().find((e) => e.type === 'control');
    assert.ok(sw && sw.id !== before, 'A switched to another defender');
    assert.equal(m.snapshot().players.filter((p) => p.controlled).length, 1);
  }
});

test('restart taken by the user: A passes, nothing for 3 seconds plays it automatically', () => {
  // Hard: no idle assist, the full 3 seconds are the user's.
  const m = createMatch({ userTeam: 0, difficulty: 'hard', seed: 3 });
  const M = m.debug;
  stepUntil(m, (MM) => MM.phase === PHASE.RESTART && MM.restart.ready, IDLE, 10);
  let s = m.snapshot();
  assert.equal(s.user.context, 'restart');
  assert.equal(s.user.id, s.match.restart.takerId);
  assert.ok(s.user.holdLeft > 2.5 && s.user.holdLeft <= 3);
  const t0 = M.tick;
  const ev = stepUntil(m, (MM) => MM.phase === PHASE.PLAY, IDLE, 5);
  assert.ok(ev.some((e) => e.type === 'release' && e.kind === 'pass'), 'played automatically');
  const waited = (M.tick - t0) * DT;
  assert.ok(waited > 2.6 && waited < 3.6, `after about 3 s (${waited.toFixed(2)})`);
  // And with A it goes at once.
  const m2 = createMatch({ userTeam: 0, difficulty: 'hard', seed: 3 });
  stepUntil(m2, (MM) => MM.phase === PHASE.RESTART && MM.restart.ready, IDLE, 10);
  const t1 = m2.debug.tick;
  stepUntil(m2, (MM) => MM.phase === PHASE.PLAY, (mm, i) => ({ ...IDLE, a: i < 3 }), 2);
  assert.ok((m2.debug.tick - t1) * DT < 0.8);
});

test('7 m shoot-out: five rounds, alternate throws, sudden death, roles of the user', () => {
  const m = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'normal', seed: 4, category: 'M' });
  const bot = PENALTY_BOTS.sensible(4);
  let s = m.snapshot();
  assert.equal(s.match.mode, 'penalties');
  assert.deepEqual(s.match.penalties.results, [[], []]);
  const results = [];
  const roles = new Set();
  let n = 0;
  let full = null;
  while (s.match.phase !== PHASE.FULL_TIME && n < 60 * 400) {
    m.step(bot(s, n)); n++;
    s = m.snapshot();
    assert.deepEqual(validateSnapshot(s), []);
    roles.add(`${s.match.penalties.shooterTeam}:${s.match.penalties.userRole}:${s.user.context}`);
    for (const e of m.drainEvents()) {
      if (e.type === 'penaltyResult') results.push(e);
      if (e.type === 'fullTime') full = e;
    }
  }
  assert.ok(full, 'the shoot-out ended');
  assert.notEqual(s.match.score[0], s.match.score[1], 'there is a winner');
  assert.deepEqual(full.score, s.match.score);
  // Alternate throws, team 0 first, rounds counted from 1.
  results.forEach((r, i) => { assert.equal(r.team, i % 2); assert.equal(r.round, Math.floor(i / 2) + 1); });
  assert.equal(results.filter((r) => r.team === 0 && r.scored).length, s.match.score[0]);
  assert.equal(results.filter((r) => r.team === 1 && r.scored).length, s.match.score[1]);
  assert.deepEqual(s.match.penalties.results[0], results.filter((r) => r.team === 0).map((r) => r.scored));
  assert.ok(results.length >= 6 && results.length <= 40, `${results.length} throws`);
  // The user shoots for team 0 and keeps goal against team 1.
  assert.ok(roles.has('0:shooter:shooter') && roles.has('1:keeper:keeper'));
  assert.ok(![...roles].some((r) => r.startsWith('0:keeper') || r.startsWith('1:shooter')));
  assert.ok(s.stats.user.shots >= 3);
});

test('7 m shoot-out: the throw goes by itself after 3 seconds; a tied series goes to sudden death', () => {
  const m = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'easy', seed: 2, penaltyRounds: 1 });
  let ready = -1;
  let rel = -1;
  for (let i = 0; i < 60 * 20 && rel < 0; i++) {
    m.step(IDLE);
    for (const e of m.drainEvents()) {
      if (e.type === 'whistle' && e.kind === 'start' && ready < 0) ready = i;
      if (e.type === 'release' && e.kind === 'shot') rel = i;
    }
  }
  assert.ok(ready > 0 && rel > ready);
  const waited = (rel - ready) * DT;
  assert.ok(waited > 2.7 && waited < 3.4, `thrown ${waited.toFixed(2)} s after the whistle`);
  // AI against AI with one regular round: runs to a winner whatever happens.
  for (let seed = 1; seed <= 6; seed++) {
    const r = runMatch(createMatch({ mode: 'penalties', userTeam: -1, seed, penaltyRounds: 1 }), null, { maxTicks: 60 * 600 });
    const s = r.snapshot;
    assert.equal(s.match.phase, PHASE.FULL_TIME);
    assert.notEqual(s.match.score[0], s.match.score[1]);
    assert.equal(s.match.penalties.results[0].length, s.match.penalties.results[1].length);
    assert.deepEqual(r.errors, []);
  }
});

test('7 m shoot-out, user in goal: a side chosen on the wind-up launches the dive at the release', () => {
  // The shooter's wind-up is the tell; B pressed during it is kept until the ball leaves the hand.
  const m = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'normal', seed: 3 });
  const M = m.debug;
  stepUntil(m, (MM) => MM.pen.shooterTeam === 1 && MM.players[MM.pen.shooter].arm === ARM.WINDUP, PENALTY_BOTS.idle(), 40);
  const shooter = M.players[M.pen.shooter];
  const keeper = M.players[0];
  assert.equal(m.snapshot().user.context, 'keeper');
  assert.equal(m.snapshot().user.id, 0);
  const side = shooter.aimZ >= 0 ? 1 : -1; // what the arm shows
  m.step({ moveX: 0, moveZ: 0, a: false, b: true, aimH: side * 0.8, aimV: shooter.aimY > 1.1 ? 0.6 : -0.6 });
  assert.equal(keeper.stance, STANCE.GK_READY, 'no dive yet');
  let windup = 1;
  let diveTick = -1;
  let releaseTick = -1;
  const ev = stepUntil(m, (MM, e) => {
    if (shooter.arm === ARM.WINDUP) windup++;
    if (diveTick < 0 && (keeper.stance === STANCE.DIVE || keeper.arm === ARM.REACH)) diveTick = MM.tick;
    if (releaseTick < 0 && e.some((x) => x.type === 'release')) releaseTick = MM.tick;
    return e.some((x) => x.type === 'penaltyResult');
  }, IDLE, 5);
  assert.ok(windup * DT >= 0.45, `the wind-up is readable (${(windup * DT).toFixed(2)} s)`);
  assert.ok(releaseTick > 0 && diveTick >= releaseTick && diveTick - releaseTick <= 2, `dive at the release (release ${releaseTick}, dive ${diveTick})`);
  assert.equal(Math.sign(keeper.aimZ), side, 'the keeper went to the chosen side');
  assert.ok(ev.some((e) => e.type === 'penaltyResult'));
});

test('7 m shoot-out, user in goal: reading the shooter pays, on every level', () => {
  const conceded = (difficulty, read) => {
    let goals = 0;
    let faced = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = runMatch(createMatch({ mode: 'penalties', userTeam: 0, difficulty, seed, category: seed % 2 ? 'F' : 'M' }), PENALTY_BOTS.reader(seed, 16, read), { maxTicks: 60 * 500 });
      assert.deepEqual(r.errors, []);
      const res = r.snapshot.match.penalties.results[1];
      faced += res.length;
      goals += res.filter(Boolean).length;
    }
    return goals / faced;
  };
  const rows = [];
  for (const difficulty of ['easy', 'normal', 'hard']) {
    const good = conceded(difficulty, 1);
    const bad = conceded(difficulty, 0);
    rows.push(`${difficulty}: right side ${(good * 100).toFixed(0)} % conceded, wrong side ${(bad * 100).toFixed(0)} %`);
    assert.ok(good < bad - 0.2, `${difficulty}: reading right ${good.toFixed(2)} vs wrong ${bad.toFixed(2)}`);
    assert.ok(bad > 0.8, `${difficulty}: diving the wrong way concedes (${bad.toFixed(2)})`);
  }
  console.log(`user keeper in the shoot-out: ${rows.join('; ')}`);
});

test('personal statistics: only what the user ordered with a button counts', () => {
  const ZERO = { goals: 0, shots: 0, passes: 0, steals: 0, blocks: 0, saves: 0 };
  // Somebody who never touches anything: the assists and the team-mates play, the sheet stays empty.
  for (const difficulty of ['easy', 'normal']) {
    const m = createMatch({ userTeam: 0, difficulty, seed: 6, halfSeconds: 40 });
    const r = runMatch(m, BOTS.idle());
    assert.deepEqual(r.errors, []);
    assert.ok(m.debug.ext.passes > 10, 'the match was played');
    assert.deepEqual(r.snapshot.stats.user, ZERO, `${difficulty}: idle user`);
  }
  // The automatic pass of the easy level (nothing pressed for 2.4 s with the ball in hand) is not the user's,
  // even though it leaves the hands of the controlled player.
  {
    const m = inPlay({ userTeam: 0, difficulty: 'easy', seed: 3 });
    const M = m.debug;
    const side = M.dir[0];
    clearFloor(M, [0, 2, 3, 4, 7]);
    const p = giveBall(M, 3, -side * 2, 0);
    M.user.id = 3; p.controlled = true;
    M.players[2].x = -side * 2; M.players[2].z = -6;
    M.players[4].x = -side * 2; M.players[4].z = 6;
    const before = m.snapshot().stats.user.passes;
    m.drainEvents();
    // (the stick is let go half a second before the pass: the user is at the controls, but gives no order)
    const ev = stepUntil(m, (MM, e) => e.some((x) => x.type === 'release'), (mm, i) => ({ moveX: 0, moveZ: i < 10 ? 0.5 : 0, a: false, b: false }), 5);
    const rel = ev.find((e) => e.type === 'release');
    assert.equal(rel.kind, 'pass');
    assert.equal(rel.by, 3, 'the automatic pass left the hands of the controlled player');
    assert.equal(m.snapshot().stats.user.passes, before, 'and it is not on his or her sheet');
  }
  // A real player is counted: every shot the user ordered, no more than the team's.
  {
    const m = createMatch({ userTeam: 0, difficulty: 'easy', seed: 8, halfSeconds: 40 });
    const r = runMatch(m, BOTS.casual(8));
    const u = r.snapshot.stats.user;
    const t = r.snapshot.stats.teams[0];
    assert.ok(u.shots >= 3 && u.shots <= t.shots, `user shots ${u.shots} of ${t.shots}`);
    assert.ok(u.goals >= 1 && u.goals <= t.goals, `user goals ${u.goals} of ${t.goals}`);
  }
  // Shoot-out: a throw that goes by itself after 3 seconds is not the user's, a ball that hits an idle keeper neither.
  {
    const m = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'easy', seed: 2 });
    const r = runMatch(m, PENALTY_BOTS.idle(), { maxTicks: 60 * 500 });
    assert.ok(r.snapshot.match.score[0] >= 1, 'the automatic throws scored');
    assert.deepEqual(r.snapshot.stats.user, ZERO);
    const m2 = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'easy', seed: 2 });
    const r2 = runMatch(m2, PENALTY_BOTS.reader(2), { maxTicks: 60 * 500 });
    const u = r2.snapshot.stats.user;
    assert.equal(u.goals, r2.snapshot.match.score[0], 'every goal of a user who shoots is on the sheet');
    assert.ok(u.saves >= 1, 'and the saves of a user who dives');
  }
});

test('7 m shoot-out, user in goal: B pressed before the wind-up does not waste the dive', () => {
  const setUp = (seed) => {
    const m = createMatch({ mode: 'penalties', userTeam: 0, difficulty: 'normal', seed });
    const M = m.debug;
    // Team 1 throws, the whistle has gone, the shooter has not moved yet.
    stepUntil(m, (MM) => MM.pen.shooterTeam === 1 && MM.restart.ready && MM.players[MM.pen.shooter].hasBall, PENALTY_BOTS.idle(), 40);
    return { m, M, shooter: M.players[M.pen.shooter], keeper: M.players[0] };
  };
  const watch = (t) => {
    let diveTick = -1;
    let releaseTick = -1;
    stepUntil(t.m, (MM, e) => {
      if (diveTick < 0 && (t.keeper.stance === STANCE.DIVE || t.keeper.arm === ARM.REACH)) diveTick = MM.tick;
      if (releaseTick < 0 && e.some((x) => x.type === 'release')) releaseTick = MM.tick;
      return e.some((x) => x.type === 'penaltyResult');
    }, IDLE, 6);
    return { diveTick, releaseTick };
  };
  // Pressed a moment after the whistle, before any tell: kept, and launched when the ball leaves the hand.
  {
    const t = setUp(3);
    t.M.pen.actT = 0.9; // the shooter waits 0.9 s before winding up
    for (let i = 0; i < 6; i++) t.m.step(IDLE);
    assert.notEqual(t.shooter.arm, ARM.WINDUP, 'the shooter has not started');
    t.m.step({ moveX: 0, moveZ: 0, a: false, b: true, aimH: -0.8, aimV: -0.5 });
    for (let i = 0; i < 12; i++) t.m.step(IDLE);
    assert.equal(t.keeper.stance, STANCE.GK_READY, 'no dive on the press');
    assert.notEqual(t.keeper.arm, ARM.REACH);
    const { diveTick, releaseTick } = watch(t);
    assert.ok(releaseTick > 0 && diveTick >= releaseTick && diveTick - releaseTick <= 2, `dive at the release (release ${releaseTick}, dive ${diveTick})`);
    assert.equal(Math.sign(t.keeper.aimZ), -1, 'to the side that was chosen');
  }
  // A press that is too old is forgotten: the keeper stays on the feet and can still choose.
  {
    const t = setUp(3);
    t.M.pen.actT = 9; // the shooter waits as long as the rules allow (the throw goes at about 2.2 s)
    t.m.step({ moveX: 0, moveZ: 0, a: false, b: true, aimH: -0.8, aimV: -0.5 });
    const { diveTick, releaseTick } = watch(t);
    assert.ok(releaseTick > 0, 'the throw was taken');
    assert.equal(diveTick, -1, 'no dive for a choice made 2 s before the throw');
  }
});
