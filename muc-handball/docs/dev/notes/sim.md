# SIM module notes (owner: SIM engineer)

Files owned: SITE/js/game/sim/** except contracts.js, body.js, demo.js; SITE/tests/sim.*.test.mjs; SITE/dev/sim2d.html

## Architecture (js/game/sim/)
- tuning.js    constants by difficulty / category
- state.js     match state M, players, emit(), setStance/setArm, frames
- ballphys.js  ball flight, bounce, posts (swept rounded squares), nets, walls, body spheres (swept), launch solver
- handling.js  take/release/drop ball, catches, contact outcomes (save, block), possession
- motion.js    steering with accel/turn limits, jumps, separation, goal-area hold, gait clock + step count
- actions.js   arm/stance FSM: gather, windup, throw, jump shot, orders (orderPass, orderShot)
- rules.js     referee: clock, goal, out, restarts (taker fetch / toss), violations, fouls, passive
- team.js      shared AI helpers (lanes, shot quality), attack.js, defence.js, keeper.js
- user.js      Input -> orders, control switching, assists
- penalties.js 7 m shoot-out
- index.js     createMatch

## Decisions
- Clock runs in PLAY and in RESTART once the taker is ready; stopped in GOAL / restart preparation.
- Posts: centre x = side*19.96, z = +-1.54, crossbar centre y = 2.04 (rear face flush with x = 20).
- Goal when ball centre passes side*(20 + R) inside the mouth.
- Dead-ball delivery: taker fetches a near ball, otherwise the ball is lobbed to the taker ("toss", no body collisions).

## Status
(see bottom, updated after each milestone)

### Milestone 1 (done): whole match runs AI vs AI, zero contract errors on 6 seeds, tick ~10 us.
Tools in this folder: run1.mjs (event trace: node run1.mjs <seed> <secs> v), soak.mjs (stats table:
node soak.mjs <matches> <difficulty> <F|M|both> <seed0>), screenshots s*.png of dev/sim2d.html.
First stats (normal): 8 goals/match, save rate 72% (too high), 2.7 passes/possession (too low),
no free throws, dead time 7.5 s after goals (too long). Tuning in progress.
TODO: penalties.js is a stub; tests/sim.*.test.mjs not written yet; user-input scripts untested.

### Milestone 2 (done): AI-vs-AI feel tuned at normal (32 seeds): ~17 goals/match, save rate ~35%,
3.3 passes/possession, turnovers ~5/match, longest dead time 5.7 s, 0 contract errors, ~10 us/tick.
Added: keeper fetches the ball in the net after a goal and throws it to the centre (M.fetcher),
dead-ball lob aimed at the restart spot and timed with the taker, wings leave on the shot (fast
breaks), limb travel time for saves (keeper.js LIMB_SPEED), shot zone stats (M.ext.zones).
Debug tools here: dbg*.mjs, shots.mjs (per-shot log by zone), dead.mjs (dead time per restart kind).
NEXT: user-input scripts (user.js untested), penalties.js (stub), tests/sim.*.test.mjs.

## Milestone 3 (final session): shoot-out, tests, soak, viewer

Done:
- `penalties.js` is the real shoot-out (was a stub). States INTRO/SETUP/READY/FLIGHT/RESULT/DONE,
  5 rounds then sudden death, early finish when decided, `match.dir` flips each throw so the
  throwing team always attacks x=+20. User shoots for team 0 (context 'shooter') and keeps goal
  (controls player 0, context 'keeper'). Keeper design: B during the shooter's wind-up is
  buffered (pen.pending) and the dive starts when the ball leaves the hand; the commit is pulled
  towards the real trajectory by 0.85 / 0.7 / 0.5 (easy/normal/hard). Against a user keeper the AI
  shooter's wind-up is a tell lasting TELL = 0.66 / 0.52 / 0.38 s (+0.2 s throw motion).
  Measured (penk.mjs): reading the right side every time concedes 0 % / 18 % / 65 %, reading it
  80 % of the time 12 % / 43 % / 70 %, guessing at random 52 % / 78 % / 91 %.
- testkit.js: PENALTY_BOTS {sensible(seed, reactTicks), reader(seed, reactTicks, read), mash, idle}.
- tests/sim.physics.test.mjs (10 tests), tests/sim.rules.test.mjs (25), tests/sim.soak.test.mjs (5).
  Soak = 36 AI matches (12 per difficulty, F and M), 10 casual-on-easy, 27 bot matches (2x60 s),
  30 shoot-outs, tick cost. About 18 s on one core. SIM_SOAK_MATCHES=<n> changes the AI sample.
- Math.hypot replaced by hyp/hyp3 (state.js) in all sim modules: Math.hypot is not inlined by V8
  and boxed its result (about 5 kB of garbage per tick). Tick cost 9 -> 6 us. What still
  allocates comes from the frozen files (bodyColliders closure, goalDistance's Math.hypot).
- Launch solver: secant iteration on the aim height (long lobs missed by 0.36 m).
- RULES.autoPassAt 2.55 -> 2.4 (easy auto pass leaves the hand at about 2.7 s).
- rules.js: a restart whose preparation took more than 2 s is thrown within 0.22 s.
- dev/sim2d.html: `auto=` accepts the testkit bots (casual, random, ...; reader, sensible, mash in
  the shoot-out).

Known and left:
- Rare dead time above 6 s: a corner throw-in at the far end when the whole team is 30 m away
  (seed 209 normal M: 6.4 s; 1 match in 30).
- Idle user on hard: a restart can stay pending 7.7 s (4.4 s fetching a rolling ball + the
  user's own 3 s); limit of the checker is 8 s.
- Easy and normal are generous for a user who runs straight and jump-shoots from 9 m
  (casual bot: 8.0 goals from 9.5 shots on easy, 6-7 from 11 on normal, in 2x60 s).
- Fast-break shots are rare (19 of 870 shots at normal) and convert at 42 % only.
- Scratch tools added: pen.mjs, penk.mjs, penr.mjs, idle.mjs, find.mjs, alloc.mjs, allocprof.mjs, tm.mjs.
