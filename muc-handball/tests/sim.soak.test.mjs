// Soak test of the simulation (SPEC 5.1): seeded AI-vs-AI matches in both categories and the three
// difficulties, user-like input scripts, 7 m shoot-outs. Every tick is validated against the
// contract and the invariants of testkit.js; the feel targets of SPEC 4.5 are asserted on the
// whole sample. Prints a compact statistics table.
//
// SIM_SOAK_MATCHES=<n> changes the number of AI matches per difficulty (default 12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch } from '../js/game/sim/index.js';
import { PHASE } from '../js/game/sim/contracts.js';
import { BOTS, PENALTY_BOTS, runMatch } from '../js/game/sim/testkit.js';

const PER_DIFFICULTY = Math.max(2, Number(process.env.SIM_SOAK_MATCHES) || 12);
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const f = (v, d = 1) => v.toFixed(d);
const pad = (v, n) => String(v).padStart(n);

function newAgg() {
  return {
    n: 0, goals: 0, shots: 0, saves: 0, posts: 0, wides: 0, blocks: 0, turnovers: [0, 0], causes: {}, passes: 0, possessions: 0,
    freeThrows: 0, sevenMetres: 0, suspensions: 0, fastBreaks: 0, maxDead: 0, maxRestart: 0, forced: 0, flickers: 0, lateCatches: 0, catches: 0,
    maxReach: 0, minGoals: 99, maxGoals: 0, perMatch: [], seconds: 0,
  };
}

function addMatch(agg, match, res) {
  const s = res.snapshot;
  const e = match.debug.ext;
  const st = s.stats.teams;
  const goals = st[0].goals + st[1].goals;
  agg.n++;
  agg.goals += goals;
  agg.shots += st[0].shots + st[1].shots;
  agg.saves += st[0].saves + st[1].saves;
  agg.turnovers[0] += st[0].turnovers;
  agg.turnovers[1] += st[1].turnovers;
  agg.posts += e.posts; agg.wides += e.wides; agg.blocks += e.blocks;
  agg.passes += e.passes; agg.possessions += e.possessions;
  agg.freeThrows += e.freeThrows; agg.sevenMetres += e.sevenMetres; agg.suspensions += e.suspensions; agg.fastBreaks += e.fastBreaks;
  agg.forced += e.forced;
  for (const [k, v] of Object.entries(e.turnoverCauses)) agg.causes[k] = (agg.causes[k] || 0) + v;
  agg.maxDead = Math.max(agg.maxDead, res.stats.maxDead);
  agg.maxRestart = Math.max(agg.maxRestart, res.stats.maxRestart);
  agg.maxReach = Math.max(agg.maxReach, res.stats.maxReach);
  agg.flickers += res.stats.flickers; agg.lateCatches += res.stats.lateCatches; agg.catches += res.stats.catches;
  agg.minGoals = Math.min(agg.minGoals, goals); agg.maxGoals = Math.max(agg.maxGoals, goals);
  agg.seconds += res.ticks / 60;
  agg.perMatch.push({ goals, saves: st[0].saves + st[1].saves, to: [st[0].turnovers, st[1].turnovers], dead: res.stats.maxDead, score: s.match.score.join('-') });
}

function row(label, a) {
  const causes = Object.entries(a.causes).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${f(v / a.n)}`).join(', ');
  return `${label.padEnd(10)} ${pad(a.n, 3)} ${pad(f(a.goals / a.n), 6)} ${pad(`${a.minGoals}-${a.maxGoals}`, 6)} ${pad(f(a.shots / a.n), 6)} ${pad(f(a.saves / a.n), 6)} ${pad(f((100 * a.saves) / Math.max(1, a.saves + a.goals), 0), 5)}% ${pad(f((a.turnovers[0] + a.turnovers[1]) / a.n), 5)} ${pad(f(a.passes / Math.max(1, a.possessions)), 6)} ${pad(f(a.freeThrows / a.n), 5)} ${pad(f(a.sevenMetres / a.n), 4)} ${pad(f(a.suspensions / a.n), 4)} ${pad(f(a.maxDead), 6)}s ${pad(f(a.maxRestart), 6)}s   ${causes}`;
}

const HEADER = 'AI vs AI     n  goals  range  shots  saves  save%    TO pass/p    FT   7m 2min  maxDead maxRest   turnovers per match by cause';

test('soak: AI against AI, both categories, three difficulties', () => {
  const aggs = {};
  const lines = [];
  for (const [d, difficulty] of DIFFICULTIES.entries()) {
    const agg = (aggs[difficulty] = newAgg());
    for (let k = 0; k < PER_DIFFICULTY; k++) {
      const category = k % 2 ? 'M' : 'F';
      const seed = 1000 * (d + 1) + k;
      const match = createMatch({ seed, userTeam: -1, category, difficulty });
      const res = runMatch(match, null);
      const tag = `${difficulty} ${category} seed ${seed}`;
      assert.deepEqual(res.errors, [], `${tag}: invariants`);
      assert.equal(res.snapshot.match.phase, PHASE.FULL_TIME, `${tag}: reached full time`);
      assert.ok(res.ticks / 60 < 480, `${tag}: lasted ${f(res.ticks / 60, 0)} s`);
      assert.ok(res.stats.maxRestart <= 8, `${tag}: restart pending ${f(res.stats.maxRestart)} s`);
      // A free ball is never left lying on the floor while the clock runs (a missed pass used to be).
      assert.ok(res.stats.maxStill <= 1.5, `${tag}: the ball lay still for ${f(res.stats.maxStill)} s during the play`);
      addMatch(agg, match, res);
    }
    lines.push(row(difficulty, agg));
  }
  console.log(`\n${HEADER}\n${lines.join('\n')}`);
  for (const difficulty of DIFFICULTIES) {
    const a = aggs[difficulty];
    console.log(`${difficulty.padEnd(8)} posts ${f(a.posts / a.n)} wides ${f(a.wides / a.n)} blocks ${f(a.blocks / a.n)} fast breaks ${f(a.fastBreaks / a.n)} forced restarts ${a.forced} late catches ${a.lateCatches}/${a.catches} state flickers ${f(a.flickers / a.n)} per match, mean duration ${f(a.seconds / a.n, 0)} s, scores ${a.perMatch.map((m) => m.score).join(' ')}`);
  }

  // Feel targets of SPEC 4.5, at normal.
  const a = aggs.normal;
  const mean = a.goals / a.n;
  assert.ok(mean >= 8 && mean <= 22, `goals per match ${f(mean)}`);
  const inRange = a.perMatch.filter((m) => m.goals >= 8 && m.goals <= 22).length;
  assert.ok(inRange >= Math.ceil(a.n * 0.9), `matches with 8 to 22 goals: ${inRange}/${a.n}`);
  const saveRate = a.saves / (a.saves + a.goals);
  assert.ok(saveRate >= 0.2 && saveRate <= 0.45, `save rate ${f(saveRate * 100, 0)} %`);
  assert.ok(a.turnovers[0] > 0 && a.turnovers[1] > 0, 'turnovers on both sides');
  const bothSides = a.perMatch.filter((m) => m.to[0] > 0 && m.to[1] > 0).length;
  assert.ok(bothSides >= Math.ceil(a.n * 0.5), `matches with turnovers on both sides: ${bothSides}/${a.n}`);
  assert.ok(a.maxDead <= 6, `longest dead time ${f(a.maxDead, 2)} s`);
  // The other difficulties stay a handball match too.
  for (const difficulty of ['easy', 'hard']) {
    const b = aggs[difficulty];
    const m = b.goals / b.n;
    assert.ok(m >= 8 && m <= 24, `${difficulty}: goals per match ${f(m)}`);
    const sr = b.saves / (b.saves + b.goals);
    assert.ok(sr >= 0.15 && sr <= 0.5, `${difficulty}: save rate ${f(sr * 100, 0)} %`);
    assert.ok(b.maxDead <= 7, `${difficulty}: longest dead time ${f(b.maxDead, 2)} s`);
  }
  // The goalkeeper gets better with the difficulty.
  const sr = (x) => x.saves / (x.saves + x.goals);
  assert.ok(sr(aggs.hard) > sr(aggs.easy), 'more saves on hard than on easy');
  // Circulation: several passes per possession, and the referee has work.
  for (const difficulty of DIFFICULTIES) {
    const b = aggs[difficulty];
    const pp = b.passes / b.possessions;
    assert.ok(pp >= 2 && pp <= 8, `${difficulty}: passes per possession ${f(pp)}`);
    assert.equal(b.forced, 0, `${difficulty}: no restart had to be forced`);
  }
});

test('soak: a casual visitor scores within the first minute on easy', () => {
  const firsts = [];
  let scored = 0;
  const N = 10;
  for (let seed = 1; seed <= N; seed++) {
    const match = createMatch({ seed, userTeam: 0, difficulty: 'easy', category: seed % 2 ? 'F' : 'M', halfSeconds: 45 });
    const res = runMatch(match, BOTS.casual(seed));
    assert.deepEqual(res.errors, [], `casual seed ${seed}: invariants`);
    const t = res.firstGoal[0];
    firsts.push(t < 0 ? 'none' : f(t));
    if (t >= 0 && t <= 60) scored++;
  }
  console.log(`\ncasual visitor on easy: first goal of the user's team after ${firsts.join(', ')} s`);
  assert.ok(scored >= N - 1, `scored within 60 s in ${scored}/${N} matches`);
});

test('soak: scripted user inputs never break an invariant', () => {
  const lines = [];
  for (const name of ['alwaysShoot', 'alwaysPass', 'random', 'casual', 'idle']) {
    for (const [d, difficulty] of DIFFICULTIES.entries()) {
      let goals = 0, against = 0, shots = 0, viol = 0, maxDead = 0, maxRestart = 0;
      const N = name === 'idle' ? 1 : 2;
      for (let k = 0; k < N; k++) {
        const seed = 50 + 10 * d + k;
        const match = createMatch({ seed, userTeam: 0, difficulty, category: k % 2 ? 'F' : 'M', halfSeconds: 60 });
        const res = runMatch(match, BOTS[name](seed));
        assert.deepEqual(res.errors, [], `${name} ${difficulty} seed ${seed}: invariants`);
        assert.equal(res.snapshot.match.phase, PHASE.FULL_TIME);
        // An idle user is not on the ball at once, but nobody waits for him or her for ever.
        assert.ok(res.stats.maxStill <= 3, `${name} ${difficulty} seed ${seed}: the ball lay still for ${f(res.stats.maxStill)} s during the play`);
        goals += res.snapshot.match.score[0]; against += res.snapshot.match.score[1];
        shots += res.snapshot.stats.teams[0].shots;
        viol += res.stats.events.violation || 0;
        maxDead = Math.max(maxDead, res.stats.maxDead); maxRestart = Math.max(maxRestart, res.stats.maxRestart);
      }
      lines.push(`${name.padEnd(12)} ${difficulty.padEnd(7)} ${pad(f(goals / N), 5)} ${pad(f(against / N), 7)} ${pad(f(shots / N), 6)} ${pad(f(viol / N), 6)} ${pad(f(maxDead), 7)}s ${pad(f(maxRestart), 7)}s`);
    }
  }
  console.log(`\nuser bots (2 x 60 s)  goals against  shots  viol.  maxDead  maxRest\n${lines.join('\n')}`);
});

test('soak: 30 shoot-outs', () => {
  const lines = [];
  let count = 0;
  const run = (label, userTeam, botName, difficulty, seeds) => {
    let made = [0, 0], thrown = [0, 0], longest = 0, rounds = 0;
    for (const seed of seeds) {
      const match = createMatch({ mode: 'penalties', seed, userTeam, difficulty, category: seed % 2 ? 'F' : 'M' });
      const res = runMatch(match, botName ? PENALTY_BOTS[botName](seed) : null, { maxTicks: 60 * 500 });
      const s = res.snapshot;
      const tag = `${label} ${difficulty} seed ${seed}`;
      assert.deepEqual(res.errors, [], `${tag}: invariants`);
      assert.equal(s.match.phase, PHASE.FULL_TIME, `${tag}: finished`);
      assert.notEqual(s.match.score[0], s.match.score[1], `${tag}: a winner`);
      const r = s.match.penalties.results;
      assert.ok(r[0].length >= 3 && r[0].length - r[1].length <= 1 && r[0].length >= r[1].length, `${tag}: throws ${r[0].length}/${r[1].length}`);
      for (const t of [0, 1]) { made[t] += r[t].filter(Boolean).length; thrown[t] += r[t].length; }
      assert.equal(made[0] >= 0 && r[0].filter(Boolean).length, s.match.score[0]);
      longest = Math.max(longest, res.ticks / 60);
      rounds += s.match.penalties.round;
      count++;
    }
    lines.push(`${label.padEnd(16)} ${difficulty.padEnd(7)} ${pad(seeds.length, 2)}  ${pad(`${made[0]}/${thrown[0]}`, 7)}  ${pad(`${made[1]}/${thrown[1]}`, 7)}  ${pad(f(rounds / seeds.length), 5)}  ${pad(f(longest, 0), 4)} s`);
  };
  for (const [d, difficulty] of DIFFICULTIES.entries()) {
    run('AI vs AI', -1, null, difficulty, [1, 2, 3, 4].map((k) => 300 + 10 * d + k));
    run('user reading', 0, 'reader', difficulty, [1, 2].map((k) => 400 + 10 * d + k));
    run('user reacting', 0, 'sensible', difficulty, [450 + d]);
    run('user mashing', 0, 'mash', difficulty, [1, 2].map((k) => 500 + 10 * d + k));
    run('user idle', 0, 'idle', difficulty, [600 + d]);
  }
  console.log(`\nshoot-outs       level    n  team 0   team 1   rounds  longest\n${lines.join('\n')}`);
  assert.ok(count >= 30, `${count} shoot-outs`);
});

test('soak: a tick is cheap', () => {
  const match = createMatch({ seed: 77, userTeam: 0, difficulty: 'normal' });
  const bot = BOTS.casual(77);
  let s = match.snapshot();
  for (let i = 0; i < 2000; i++) match.step(bot(s, i)); // warm-up
  const N = 12000;
  let worst = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    if (i % 6 === 0) s = match.snapshot();
    const a = performance.now();
    match.step(bot(s, i));
    worst = Math.max(worst, performance.now() - a);
    match.drainEvents();
  }
  const perTick = (performance.now() - t0) / N;
  console.log(`\ntick cost: ${f(perTick * 1000, 1)} us mean with a snapshot every 6th tick (budget 300 us), worst single tick ${f(worst * 1000, 0)} us`);
  assert.ok(perTick < 0.3, `mean tick ${f(perTick * 1000, 0)} us`);
});
