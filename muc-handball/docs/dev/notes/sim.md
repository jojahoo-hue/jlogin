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

## Throws / pick-ups / saves pass (30 Dec, started 09:25 UTC) [IN PROGRESS, see bottom for latest]
Task from the lead: change the TRUTH so the gestures read as handball. Owner for this job of sim/** AND
anim/** AND (exceptionally) body.js + the assertions of tests/foundation.test.mjs that pin its numbers.
Four points: (1) HOLD.cocked.over / release.over geometry (+ check side, push, jump shot, 7 m),
(2) pick-up timing (dribble->carry 0.07 s, floor pick-up 0.12 s then 6 m/s) -> 0.2-0.25 s,
(3) blockHand/reachInfo ease-out -> ease-in-out, (4) carry point forward/down with speed.
Baseline saved in work/sim/throws/: soak_before.txt (soak table), suite_before.txt (153 pass; a first run
under load had 2 flaky failures that did not reproduce).

### State of the sim after the throws pass (30 Dec, about 11:30 UTC): sim side DONE, tests green (84/84 sim + foundation)

What changed (all in `js/game/sim/`):
- `body.js` (frozen file, change allowed by the job):
  - `HOLD.cocked.over` [-0.25, 1.75, 0.42] (was [-0.18, 1.86, 0.3]), `HOLD.release.over` [0.32, 1.96, 0.4] (was [0.34, 2.0, 0.24]),
    `HOLD.cocked.side` [-0.3, 1.1, 0.5], `HOLD.release.side` [0.34, 1.04, 0.54], new `HOLD.via` (control point of the
    wind-up curve: the ball goes out to the side and round, not through the shoulder), new `HOLD.carryRun` and `carryPoint(p)`
    (carry point moves 12 cm forward and 7 cm down between 1.5 and 6 m/s).
  - `gatherTime(dist)` = clamp(0.1 + 0.33 * dist, 0.13, 0.46): a ball just taken travels to the carry point with a smoothstep in
    that time (0.16 s chest catch, about 0.2 s gathered dribble, 0.38 to 0.45 s from the floor; peak rise about 3.4 m/s, was 6.4).
    `advanceHeldBall` does it (state.gather/arm/armT/holder in `makeHeldState()`), `gathering(state, p)` says whether it is still going.
  - `catchLeadAt(y, lead)` and `LOW_CATCH_LEAD = 0.22`: arms must have been reaching 0.22 s before they can take a ball near the floor.
  - `limbEase(t, dur)` (smoothstep) replaces the ease-out in `reachInfo`, `blockHand` and the forearm collider; `BLOCK_RISE = 0.16`.
- `actions.js`: no throw before the gather is over (`!gathering(M.held, p)`).
- `handling.js`: `takeBall` restarts the gather (`M.held.arm = ''`); `checkCatches` uses `catchLeadAt`.
- `team.js` chase, `index.js` keeper fetch, `user.js`: catch raised earlier for a runner (`+ 0.1 * speed` metres).
- `keeper.js`: `LIMB_SPEED` 3.0 -> 4.5 (mean speed of an ease-in-out limb), `tuning.js`: `gkDelay` 0.33/0.29/0.29 -> 0.30/0.26/0.26
  (the ease-in-out limb arrives later than the ease-out one: the save rate had dropped from 36 to 29 % at normal).
- `fouls.js`: holding foul after 0.35 s of contact (was 0.3; the carrier now holds the ball 0.07 s longer before a pass).
- `defence.js`: defenders step into a passing lane at 5.0 m/s of anticipation (was 3.6).

Why the turnovers moved (4.3 -> 3.2 per match at normal over 60 matches): in the old sim 69 passes in 30 matches bounced off a
TEAM-MATE standing within 0.5 m at the release (quick pass right after gathering a dribble); the longer gather removes most of them
(14 in 30). These were artefacts, not handball. Scripts: `throws/defl.mjs`, `throws/todiag.mjs`, `throws/both.mjs`, `throws/pickdiag.mjs`.
60-match samples (seeds 200..259, `throws/soak2.mjs`): base easy/normal/hard goals 17.1/15.8/14.7, save 23/36/38 %, TO 4.0/4.3/4.2;
now 17.4/15.9/14.6, 24/36/38 %, TO 3.3/3.2/4.2. Soak tables: `throws/soak_before.txt`, `throws/soak_after.txt`.
The fixed-seed assertion "turnovers on both sides in half the normal matches" passes with 6 or 7 of 12: thin margin (77 % over 60 matches).

## Throws pass, FINAL state of the sim (30 Dec, later the same day; supersedes the numbers of the section above)

Everything of the section above still holds. Added after it:

- `body.js` HOLD, final values: `cocked.over [-0.25, 1.75, 0.42]`, `via.over [0.05, 1.4, 0.68]` (control point of the
  wind-up curve, `curve3`), `release.over [0.42, 1.92, 0.42]`; `cocked.side [-0.3, 1.1, 0.5]`, `via.side [0, 1.06, 0.52]`,
  `release.side [0.34, 1.04, 0.54]`; `cocked.push [0.17, 1.3, 0.2]` (the old one was inside the chest of a leaning runner);
  `release.push` unchanged. `carryRun [0.12, -0.07, 0]` added to the carry point with speed (`carryPoint`).
- `body.js` LIMB: `handReady [0.3, 1.22, 0.4]` (was 0.18 forward): where the visible ready hands are, so a save starts on
  the collider. `BLOCK_ARC 0.1`: the block hand rises on an arc in front of the shoulder, not through it.
  `limbEase(t, dur)` (smoothstep) is THE ramp of block and reach colliders; the animation imports it.
- Saves kept at the old level after the ease-in-out: `keeper.js LIMB_SPEED 4.5` (was 3.0), `tuning.js gkDelay` 0.30/0.26/0.26.
- Long passes (this was in the game before the pass, it is not caused by it): an over-arm pass asked for at the long-pass
  speed cannot fly flat beyond 17 to 20 m with the drag of this ball; `solveLaunch` then silently falls back on the
  least-energy lob (51 deg, MORE than the speed asked, 10 to 13 m up). 27 such balls in 30 matches in the original sim.
  Fix in `handling.js`: `LONG_PASS_EFFORT 0.9`, `passReach(M) = 1.6 * 0.9 * shot - 7.5` (22.0 m F, 27.8 m M),
  `flatPassSpeed(d) = (d + 7) / 1.6` (fitted on `throws/launchtab.mjs`); `releaseBall` aims no further than passReach and
  throws an over-arm pass at max(nominal, min(flatPassSpeed(distance aimed at), 0.9 * shot)). `team.js bestPass` and
  `keeper.js` outlet do not choose a target beyond passReach (except the "anybody at all" call, need < -5).
  Result (`throws/apex.mjs 30 <difficulty>`): no pass or keeper throw above 6.0 m any more (was 12.9 m). First attempt
  (raising the speed with sqrt(13.2 d)) did nothing: no-drag formula. Do not trust a no-drag estimate with this ball.
- `fouls.js` contact 0.35 s, `defence.js` pass-lane anticipation 5.0 (see above).

Numbers of the final state:
- whole suite `node --test tests/*.test.mjs`: 152 pass, 1 fail (`throws/suite_after.txt`). No sim or foundation
  assertion was changed. The failure is `tests/game.camera.test.mjs`, desktop 1280x720, "the camera does not jerk (0.83 m in
  one tick)", limit 0.8. NOT a sim fault and not in our files: `camera.js broadcast()` moves its focus at least 15 % of the
  gap to the ball when the ball nears the bottom of the frame, so a ball that runs out over the near side line (z > 10)
  makes it jump 0.15 * (ball z - focus z). `throws/camseed.mjs 21 16`: ORIGINAL sim 3 of 16 seeds over the limit (0.83,
  0.99, 0.88; seed 21 of the test 0.69 by luck), CURRENT sim 2 of 16 (seed 21: 0.83; seed 34: 1.01). Ask the owner of
  camera.js (rate-limit that edge jump). The phone case (ball lost for 65 frames on a 10 m lob) is fixed by the flat pass.
- soak (12 fixed seeds per row; `throws/soak_before.txt`, `throws/soak_after.txt`): easy goals 17.8 -> 17.3 (13-20), save
  25 -> 26 %, TO 3.8 -> 3.9, longest dead 5.5 -> 5.3 s; normal 16.2 -> 17.6 (13-20), 35 -> 31 %, TO 3.4 -> 2.8, FT 1.3 -> 1.5,
  dead 5.2 -> 5.5 s; hard 16.3 -> 15.6 (11-20), 34 -> 36 %, TO 3.9 -> 4.5, FT 4.3 -> 5.6, dead 5.1 -> 5.2 s.
- 60 matches per difficulty, seeds 200..259 (`throws/base_60.txt`, `throws/final_60.txt`): goals 17.1/15.8/14.7 ->
  17.5/16.6/15.4; save 23/36/38 -> 25/33/37 %; turnovers 4.0/4.3/4.2 -> 3.1/3.3/3.9; free throws 0.1/1.6/4.8 -> 0.2/1.2/6.1;
  longest dead time of the 60: 7.1/6.5/6.5 -> 6.6/6.8/7.2 s (the soak limit 6 s is checked on its 12 seeds only: both the
  original and this sim exceed it now and then on other seeds). Turnovers on both sides: 73/73/78 % of the matches.
- thin margins to watch: soak "matches with turnovers on both sides" 6 of 12 at normal (needs 6); soak "8 to 22 goals in
  90 % of the matches" failed once on the way (10/12) with LONG_PASS_EFFORT 0.95, passes 12/12 with 0.9.
- pick-ups (`throws/pickdiag.mjs`, 20 matches): a floor ball is held 0.23 s after the catch starts (was 0.13) and reaches
  the carry point 0.38 s later with a peak of 3.3 m/s (was 0.15 s, 6.4 m/s). The lift is NOT 0.25 s: 1 m in 0.25 s with an
  eased curve peaks at 6 m/s again. A dribbled ball is gathered in 0.2 to 0.26 s (was 0.07). The throw waits for the gather.

Open, by value: (1) the camera test above; (2) hard: free throws 6.1 per match in the 60 sample (was 4.8); (3) the set shot
is released with a fairly upright trunk (animation); (4) 7 m tell, floor pick-up from close, landings: not looked at.

Camera test, verified suggestion for the owner of `js/game/camera.js` (NOT applied to the project, the file is not ours):
scratch copy `throws/camfix/` = current js/ with line 191 of camera.js changed to
`else if (oy > 0) focus.z = clamp(focus.z + clamp((b.z - focus.z) * clamp(oy * 1.6, 0.15, 1), -0.14, 0.14), -9, 8);`
There `node --test tests/game.camera.test.mjs` passes 8/8 and `SITE_DIR=throws/camfix node throws/camseed.mjs 21 16` gives
0 of 16 seeds over 0.8 m on 1280x720 and on 844x390 (the label of that script prints ORIGINAL for any SITE_DIR).
Match stills of a jump shot in a real match: `work/anim/m2/m-cocked.png`, `m-release.png` (seed 7, F, t 11.65 and 11.80,
focus 3; shot times from `work/anim/s3/shots.mjs`).
