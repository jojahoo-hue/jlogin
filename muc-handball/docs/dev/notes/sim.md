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

## Review pass (1 Jan, started 02:50 UTC) [IN PROGRESS]
Seven reviewer findings against sim: match-2 (catch hands snap), code-2 (missed pass never loose), lead-7 (early keeper press
in the shoot-out), visiteur-4 (user sheet counts assisted actions), visiteur-5 (half-time clump), match-4 (wings outside the
side line at 7 m), code-6 (keeper jumps 0.5 m out of the net). Files owned: sim/** except contracts.js, body.js, demo.js;
tests/sim.*.test.mjs; dev/sim2d.html. Copy of the sim and its tests before this pass: work/sim/fix/before/. Scratch: work/sim/fix/.
Status per finding is kept in the list at the very bottom of this file.

### Review pass, status per finding (keep current; newest state wins)
- code-2 (missed pass never loose): FIXED in `ballphys.js stepBall` (PASS_OVERDUE -0.35: a live pass overdue, rolling or at rest
  becomes LOOSE / kind NONE / to -1; caught passes are taken with eta in -0.1..0.1, `fix/eta.mjs`). `testkit.js` checker: new
  `stats.maxStill` (PLAY, free ball under 0.3 m/s) and that time now counts in `maxDead`. Reviewer scripts after the fix:
  s_missed 0 of 144, s_stall 0 of 30. `fix/still.mjs 30 1`: longest still 0.03 s (before: 14.8 s on seed 3). TEST still to add.
- match-2 (catch hands snap): FIXED on the sim side in `team.js` (`catchPoint`, used by `raiseCatch`): the aim is the point where
  checkCatches will take the ball (entry of the CATCH_RADIUS circle around HOLD.catch, tick-accurate), height capped at CATCH_TOP
  (both exported by handling.js). `fix/aim.mjs 6`: aim to real catch point at the last tick: median 0.65 m -> 0.00 m (p90 0.02).
  Purely visual: the aim of arm CATCH is read by the animation only. Palm measurement with the real animator: `fix/palm.mjs`
  (could not run at 03:00: anim/upper.js was mid-edit by the anim engineer, who is clamping the catch target to the reach). TEST to add.
- code-6 (keeper thrown 0.5 m out of the net): FIXED in `motion.js constrain` (z held between the posts before the depth limit is
  chosen, GOAL_MOUTH 1.25). s_gkjump: 30 jumps in 39 goals -> 0 in 43. TEST to add (checker: no step over 0.3 m in a tick?).
- match-4 (wings outside the side line at set throws): FIXED in `index.js restartOthers` (point clamped to z = +-9.5 and put back
  on the arc). `fix/offcourt.mjs 12`: 7 m throws with a player > 0.35 m outside 37 of 37 -> 0 of 44; free throws 6.9 -> 0.1
  player-seconds. TEST to add.
- visiteur-5 (half-time): FIXED in `rules.js`: the ends no longer change at the whistle. `RULES.halfCut` (1.0 s) after it,
  `changeEnds` flips M.dir and `placeKickoff(M, 1)` puts all 14 players in the throw-off formation of the second half and the
  ball on the centre spot (ONE cut under the half-time card; before: keepers teleported 33 m AT the whistle and the six MUC
  ran 30 m in a pack during the restart). `kickoffSpot`/`KICK` moved from index.js to rules.js; `placeIntro` uses placeKickoff.
  Before the cut everybody just stops (`pauseControl`). M.endsChanged in state.js. Trace: `fix/half.mjs 11 10 F -1`.
  REQUEST for UI: one line "On change de cote" on the half-time card. TEST to add (in 'halves').
- visiteur-4 (user sheet counts assisted play): FIXED. `p.userAct` (state.js) is set by user.js / penalties.js only when a
  button press of the user gave the order (orderPass/orderShot clear it); handling.js counts user passes/shots/goals on it
  (`sh.byUser`), and steals/blocks/saves only while `userActive(M)` (input within USER_IDLE 1.1 s; or the keeper is diving /
  the blocker is in the air). TEST to add (idle bot: sheet all zero).
- lead-7 (early keeper press in the shoot-out): FIXED in `penalties.js userKeeper`: a press before the wind-up is kept
  KEEPER_GRACE 1.5 s (the AI shooters start 0.5 to 1.3 s after the whistle) and becomes a dive at the release.
  `fix/early.mjs 0.2`: dive before the release 52/52 -> 0/41; conceded 83/88/95 % -> 51/65/85 % (= a guess with good timing).
  TEST to add.
NEXT: write the tests (sim.rules / sim.user / soak), then soak table before/after, whole suite, browser match, site test.

### Review pass, FINAL STATE (1 Jan, about 03:40 UTC): all seven findings fixed, tests added, suite green

Added after the first status list above:
- visiteur-5: the cut moves EVERY court player at least 3 m (`CUT_MIN` in rules.js changeEnds: somebody standing near the new
  place is put on the nearest valid point 3 m from the old one and walks up), because snapshots.js blends a move under 2.2 m and
  the animator resets over 2.5 m only. A ball caught after the whistle is dropped at the cut (was: held ball 2.5 m from the hand,
  soak seed 2004). `RULES.halfPause` 3.5 -> 4.2 s: the players are in place at once now, so the second half would have been
  whistled 0.7 s earlier, under the HUD's half-time card (4.2 s).
- visiteur-4: a block counts only while `userActive` (the `p.y > 0` alternative counted AI jumps of an idle user).
- New checker invariant (testkit.js): nobody on the court is displaced more than 0.25 m in one tick (`stats.maxStep`), except the
  one cut in phase halfTime (`stats.cuts`). It found two more clamps of the same family as code-6, both fixed in motion.js
  `constrain`: (a) a player behind the goal line in a corner crossing |z| = 7.7 was pulled 0.4 m to x = 19.9 (now held sideways
  at 7.7 until back over the line); (b) a player who picked the ball up behind the goal line (up to 20.4) was pulled to 19.7
  (the soft limit of a carrier now reaches 0.8 m, was 0.3).
- Tests added: sim.rules (missed pass -> loose + fetched; catch aim = point of the catch, in front of the chest, never above the
  reach; nobody moved more than a stride per tick, one cut per match; 7 m: wings in the corner never outside the court; halves:
  no teleport at the whistle, one cut 0.5..3.2 s after it, ends change at the cut, formation without clump at the second
  whistle), sim.user (sheet of an idle user all zero in match and shoot-out, automatic pass not counted, real presses counted;
  early keeper press kept and dived at the release, a press older than the grace forgotten), sim.soak (maxStill <= 1.5 s AI,
  <= 3 s user bots). Against the sim of before the pass (`fix/old`, same tests) the 7 m, halves, missed pass, catch aim, stride,
  personal statistics and early press tests all FAIL.
- Numbers on the final code: `fix/after_60.txt` (60 matches: goals 17.9 / 16.2 / 14.9, save 23 / 35 / 39 %, turnovers
  3.4 / 3.6 / 3.6; reference of the throws pass 17.5 / 16.6 / 15.4, 25 / 33 / 37 %, 3.1 / 3.3 / 3.9; taken before the last
  half-time edits, the soak table after them is in `fix/suite_after.txt`). Real animator in Node (`fix/palm.mjs`): palm jump in
  the body frame at the catch tick, median 0.53 m (43 of 63 over 0.5 m) with the old sim -> 0.03 m (1 of 66) with the new one.
  Reviewer scripts: s_gkjump 30 jumps / 39 goals -> 0 / 46; s_stall 0; s_missed 0. `fix/cut.mjs 60`: 1678 players moved at the
  cut, least 3.00 m. `fix/idle.mjs`: 90 idle matches, nothing on the sheet.
- Whole suite 180 / 180 (`fix/suite_after.txt`), site script ALL OK (`fix/site_test.txt`), dev/sim2d.html no console message,
  pictures `fix/img/half_sheet.png`, `half_sheet2.png`, `pick_sheet.png`, `catchA-sheet.png`.
- KNOWN, NOT MINE / NOT DONE:
  * tests/game.browser.test.mjs line 50 needs a goal in a 2 x 12 s match on seed 2 (F, easy). Any change of the sim's course can
    make that match 0-0 (it did for one intermediate state of this pass; 4 of 12 seeds are goalless). Seeds 5, 6, 9 gave 1-1 in
    every state of this pass.
  * The broadcast camera pans 7 m in about 0.5 s when the ball goes to the centre spot at the cut (ball out of the picture for a
    few frames, in phase halfTime, under the card). A camera cut when `match.dir` flips would be cleaner (game owner).
  * UI: the half-time card could say "On change de cote".
  * Pre-existing, rare: the held ball moves 0.76 m in one tick when a dribble starts (1 or 2 in 50 000 held ticks, same before).

## LAST PASS before delivery (1 Jan 2027, started 07:47 UTC) [IN PROGRESS]
Same engineer owns sim/** (incl. body.js) and anim/** for this pass. The status list per item (move-1 .. move-6) is kept in
`work/anim/NOTES.md` (last section); sim-specific facts are added here below. Backup of the sim as found: `work/sim/last/before/`.

### move-1, sim side (done about 08:10 UTC; sim tests 47/47 incl. soak)
Root cause family: the sim moved bodies by writing positions (restartCircle at 4.5 m/s, separate(), clamps of constrain()) while
the snapshot reported the velocity of the integrator. Measured before (`last/slip.mjs`, `last/slip2.mjs` with the instrumented
copy `last/inst/`): unexplained displacement summed over 0.25 s up to 1.2 m; circle 25 000 player-ticks over 27 cm per 0.25 s,
separation up to 0.7 m per 0.25 s, constrain up to 1.0 m.
What changed:
- `state.js`: players have `bvx, bvz` (velocity of the BODY over the last tick = displacement / dt) and `px, pz` (position a tick
  ago). `index.js stepMatch` fills them after constrain(); the SNAPSHOT reports `vx: p.bvx, vz: p.bvz`; the gait clock
  (`motion.js advanceSteps`) runs on them; `actions.js updateHeldBall` gives them to body.js (carry point, dribble).
  `p.vx, p.vz` stay the state of the integrator (what the legs drive at) and what the AI reads: the match logic is unchanged by this.
- `restartCircle` is gone. `motion.js movePlayer`: steering rule for the 3 m circle (brake before it, go round it, step out of it
  facing the thrower, the user's player included). `rules.js updateRestart`: the referee waits for the circle to be clear
  (`circleBusy`, `RULES.circle` 3.0, `RULES.circleWait` 2.4 s). Opponent within 2.7 m at the throw: 25 of 420 before, 1 of 400 now
  (`last/circ.mjs`); restart durations unchanged (2.2 s throw-off).
- Walls that stopped a running body dead or snapped it (found with `last/jerk.mjs` = largest one-tick changes of the reported
  velocity): `movePlayer emergencyBrake` (nobody reaches a wall, a carrier's line, the goal-area hold line or the keeper's range
  faster than a 20 m/s2 stop allows; `CARRY_SOFT` 0.28 m of run-out for a carrier), keeper range as a steering brake too,
  `constrain`: corner rule and goal-mouth rule decided from the previous position (were snaps of 18 cm and 6 cm), landing in the
  12 cm band between the area line and the hold line counts as landed inside (was a snap), leaving the area at HOLD_RADIUS,
  landing-momentum rule kept alive, in-area wall at 0.7 s with the inward drive removed, `separate`: at most `SEP_MAX` 0.1 m per
  pair and tick. `actions.js cannotStop`: a runner who lets the ball go too close to the line to stop jumps after all.
  `rules.js changeEnds`: nobody is put within 0.9 m of somebody else at the cut.
- `testkit.js` checker: `MAX_SLIP` 1 mm (displacement not explained by the reported velocity; exception: the half-time cut) and
  `MAX_DV` 4.5 m/s (change of the reported velocity in one tick on the floor; exception: the push-off of a dive), stats
  `maxSlip`, `maxDv`, `maxDvAt`. `last/chk.mjs [n] [SITE]`: 36 matches of the current sim 0 errors (maxDv 3.15, two runners
  head-on); the sim as found (`last/old`): 12 of 12 matches fail.
- Soak table after: `last/simtests_1.txt` (easy 19.2 goals save 21 %, normal 16.6 / 35 %, hard 14.1 / 42 %).

### move-2 and move-4, sim side (about 08:40 UTC)
- `body.js`: `reachLow(p)` = goalkeeper and aim below 0.80 m (reference) above the FLOOR: court players never reach with a
  leg (a steal went to a foot whenever the dribbled ball was low at that moment); `holdReachSide(p)` + `p.reachSide`
  (state.js, reset in setArm): the aim is kept on the side of the chest the reach started on, so reachInfo (pure, also
  used by the animation on snapshots) never changes limb in the middle of a reach. `keeper.js commitSave` uses reachLow.
- `team.js raiseCatch`: the catch aim moves at most (ball speed + 6 m/s) per tick (it jumped up to 2.7 m in a tick when
  the predicted catch point changed; `last/aimjump.mjs`).
- `user.js`: tap B with arms already up keeps armT (the block colliders fell to the ready position and rose again).
- `motion.js land()`: gait phase set to the strike of the landing foot.
- `rules.js` + `tuning.js RULES.circle / circleWait`: the referee waits up to 2.4 s for the 3 m circle to be clear.
TO DO at the end: sim tests + soak again (the course of matches changed), determinism, dev/sim2d.html, whole suite.

### END OF THE LAST PASS (09:02 UTC)
- `fouls.js`: a second steal reach needs the arm back for 0.15 s (a reach started in the tick the previous one ended).
- `tests/sim.rules.test.mjs`: two new tests (the checker reports a slid or over-reported body; 8 matches of every kind: no
  slip, velocity change under 4.5 m/s per tick, a reach keeps its limb, court players reach with a hand, a landing sets
  the step clock, nobody within 2.5 m of a throw at its whistle). Both fail on the sim as found.
- Sim tests + foundation: 91 pass. Soak table of the end: `last/simtests_2.txt` (easy 19.3 goals / 18 % saves, normal
  17.4 / 30 %, hard 13.5 / 43 %; before this pass 19.2 / 21 %, 16.6 / 35 %, 14.1 / 42 %).
- What the snapshot velocity means now: `vx, vz` of a player = what the BODY did in the last tick (displacement / dt),
  not what the legs were driving at. Anybody who integrates a player's position from it gets the position. contracts.js
  still says nothing against it, but its text (frozen in this pass) does not say it either: worth one line there.
- Not done: the over-arm release (move-6), see `work/anim/NOTES.md`.

## ZONE PASS = the "last pass before delivery" for the goal-area rules (1 Jan 2027, started 10:36 UTC) [IN PROGRESS]
Owner of sim/** except body.js (a colleague reworks the throw there; may touch throw durations in tuning.js / actions.js:
re-read before editing those two), contracts.js (comments only, zone-3), demo.js. Tests sim.*.test.mjs, dev/sim2d.html.
Items: zone-1 (goal area enforced for a court player already inside), zone-2 (measure), zone-3 (contract comments),
zone-4 (7 m mode: celebrations away from the camera behind the throwers).
Backup of the sim and its tests as found: `work/sim/zone/before/` (sim/, tests/). Scratch: `work/sim/zone/`.
Status per item is kept at the very bottom of this file (newest state wins).
- zone-1: reading the code (10:40). Nothing changed yet.
- zone-1 (10:55): first version of the rule is IN the code, sim.rules/user/physics tests 44/44. Checker invariants and tests NOT yet written.
  Done in code: state.js `onAreaFloor(p)`, `ballOnAreaFloor(b)`, `M.areaFault`; motion.js land() (areaFault when landing with the
  ball, arms CATCH down, momentum rule only for the attacked area), movePlayer (exit straight away from the goal at once, round
  the keeper and bodies, `leaving`), constrain (airborne court player held outside the OWN area); rules.js checkViolations
  (areaFault, holder on the area floor), violation (goalArea in own area = free throw at 9 m); handling.js checkCatches (no catch
  with a foot in an area / of a ball lying in an area; user reaching = fault); team.js raiseCatch(M, p, reach), assignChasers;
  actions.js blockJump (lands outside); defence.js, user.js use it; user.js free-ball branch.
  Measure: `zone/meas.mjs <simDir> [per] [half] [seed0]` (36 matches per unit), `zone/own.mjs`, `zone/trace.mjs`.
  Before: 4 gains on the area floor / 36 matches, 1 shot from the floor, 20 episodes in own area, 2 jumps from the floor. Now: all 0.
- zone-1 (state about 11:20): rule + CHECKER INVARIANTS are in the code (testkit.js: AREA_STAY 2.2 s, AREA_TURN 0.6, AREA_BACK 0.08,
  AREA_DETOUR 0.9, AREA_BALL 4 s; stats areaStays, areaStayMax, areaDepthMax, areaTime, areaBackMax, areaDetourMax, areaKeeperGap,
  areaBallMax). `zone/chk.mjs <simDir> [per] [half] [seed0]` runs the project's checker on any sim tree: sim as found
  (`zone/before/sim`) 19 of 36 matches with errors; current sim 0 of 180. TESTS NOT YET WRITTEN (next step):
  sim.rules: 36 matches all kinds with the checker; user's fault (reach for the ball with a foot in the area -> "goalArea",
  goalkeeper throw); defender's block jump lands outside; ball lying in the area is the keeper's; sim.user: the visitor's case.
  Two defects found on the way, both fixed in rules.js / index.js (they are NOT goal-area items, report them):
  (a) a ball released from a hand already beyond the outer goal line (shot from the very corner) never "crossed" the line:
      it lay behind the goal line in PLAY for up to 37 s (2 of 180 matches, old and new). checkBallOut now whistles it out.
  (b) a free throw whose taker could not get to the spot because a team-mate stood on it: restart pending 135 s (seed 246
      normal AI F, new course only; none in 900 old or new matches otherwise). Fixed twice: team-mates step off the spot
      (index.js restartOthers), and after 4.5 s a taker within 1.6 m throws from where he stands (rules.js updateRestart).
  `zone/stats.mjs <simDir> [n] [seed0] [bot]` = figures per difficulty incl. rebound outcomes; `zone/stall.mjs` = restarts > 9 s.

### ZONE PASS, SUCCESSOR (took over 12:47 UTC after the first engineer was cut off at about 11:20)
State found: sim files = `zone/before/sim` + `work/partial/zone.diff` (body.js differs too: the colleague's throw work, not ours).
No sim test file changed yet. Plan: (1) run sim tests + `zone/chk.mjs` on the code as found here; (2) review the predecessor's
rule code; (3) write the tests (sim.rules: 36+ matches all kinds with the checker, the checker fails on the old sim, user's
fault -> "goalArea"; sim.user: the visitor's case seed 2541); (4) zone-2 figures; (5) zone-3 contract comments; (6) zone-4.
Status lines are appended below as items are closed.
- 13:20 successor: reviewed the predecessor's rule code (kept all of it, incl. his two side fixes checkBallOut "beyond" and the
  free-throw stall). Found with `zone/chk.mjs S 3 120 20000` (108 matches 2 x 120 s): 2 matches failed "does not leave by the
  shortest way" (a shooter who lands 5 cm inside the line behind the wall of defenders slid 2 m along it). FIXED in
  `motion.js separate`: somebody leaving an area (p.inArea) has the right of way over court players, who are moved at most
  SEP_MAX/2 per tick (first try with the whole SEP_MAX broke MAX_DV 4.5: 10 matches of 324). Now 324 matches 0 errors, detour max
  0.08 m (was 1.2), stay max 1.52 s, maxDv 3.79 (unchanged). Scratch: `zone/s2/` (sc1.mjs, sc2.mjs = constructed visitor cases,
  gap.mjs = keeper gap histogram, tr2.mjs = trace).
  NEXT: tests (sim.rules + sim.user), AREA_DETOUR 0.9 -> 0.5 in testkit, then zone-2 figures (`zone/stats.mjs`), zone-3, zone-4.
- 13:50 successor: zone-1 TESTS WRITTEN and green (sim.rules 35, sim.user 14, physics, foundation = 93 pass).
  sim.rules: "checker: a court player who plays the ball, stays, turns back or defends in a goal area is reported" (fake
  snapshots, every new invariant), "goal area: in 36 matches of every kind ..." (AI + 5 bots x F/M x 3 levels, seeds 3000+37k,
  2 x 60 s), "... a rebound that lies in it is the goalkeeper's", "... a ball lying in it cannot be taken from the line, a ball
  in the air above it can be taken by a jumper", "... a defender who jumps to block comes down outside".
  sim.user: "goal area: in default matches the visitor never gets a ball on the floor of an area" (the reviewer's 12 matches,
  seed 2541 + 37k, casual, easy, 2 x 120 s), "... the visitor who has landed in it leaves whatever the stick says; hands on the
  ball there are whistled Zone" (54 prepared rebounds).
  Against the sim as found before the pass (`zone/old/` = before/sim + current testkit + current tests, rules test without the
  blockJump import): 4 of these tests FAIL (36 matches, ball from the line, default matches, visitor case).
  testkit: AREA_DETOUR 0.9 -> 0.5 (measured max 0.08 m in 324 matches).
  NEXT: soak test + zone-2 figures (`zone/stats.mjs S 60`), determinism, zone-3 (contracts.js comments), zone-4 (penalties.js
  celebrations vs camera behind the throwers), dev/sim2d.html, whole suite, short match in dev/game.html.
- 14:05 successor: zone-2 MEASURED (files in `zone/s2/stats_*.txt`; trees: `zone/before/sim` = verified state, `zone/ref` = that +
  the colleague's CURRENT body.js (his throw work moves the figures by itself), `zone/now` = copy of the project's sim at 14:00).
  60 AI matches per level, seeds 200..259, 2 x 120 s, goals / save rate / rebounds taken by an attacker:
    verified state (old body.js)   17.7 / 16.5 / 14.9   23 / 34 / 37 %   12 / 12 / 15 %   (predecessor's `zone/stats_ai_1.txt`)
    ref (old rules, new body.js)   18.1 / 17.6 / 15.7   22 / 31 / 35 %   15 / 16 / 12 %
    now (zone rules, new body.js)  18.3 / 17.4 / 15.5   22 / 32 / 36 %   13 / 13 / 11 %
  36 casual-bot matches per level: goals 23.1/22.6/16.8 -> 22.4/23.1/17.7, user goals 14.8/11.8/6.5 -> 15.0/12.2/6.7,
  rebounds taken by an attacker 17/26/25 % -> 12/19/20 %. "goalArea" whistles: 0 in all of them.
  Soak table (12 seeds/level): verified state 19.3/17.4/13.5 goals, 18/30/43 % saves; ref 18.3/16.4/15.8, 25/36/33 %;
  now 18.8/18.1/15.4, 19/31/35 %. Soak assertions all pass. Determinism: same hash twice (`stats.mjs now 12`), and the test.
  NEXT: zone-3, zone-4, sim2d, whole suite, browser match.
- 14:25 successor: zone-3 DONE (contracts.js comments only: ARM.REACH, PlayerSnap vx/vy/vz, gaitPhase; code identical with the
  comments stripped, copy of the file before in `zone/s2/contracts.before.js`).
  zone-4 DONE in `penalties.js bystander`: exported `PENALTY_VIEW {x 6.2, z 2.9}` (= game/camera.js penalty(): the camera is on the
  side of the team that is NOT throwing, z > 0 in sim coordinates while team 0 throws; the presentation is turned half a turn).
  The thrower stays 0.9 s on the line after the throw (STAY), then steps sideways to his or her own team's side (away from the
  camera) to the lane |z| = 5 (WALK_LANE), walks back along it to x = 6.2 and only then to the waiting place.
  `zone/s2/pen.mjs [simDir] [n]`: nearest body in the picture other than the thrower at work: 3.85 m of depth before (celebrating,
  0.8 s in a row), 5.73 m now (at the depth of the line, on the far edge, when the camera changes side). Test in sim.user
  ("7 m shoot-out: joy and the walk back ..."): fails on the old sim, passes now. NOT looked at: the walk-IN of the next thrower
  (enters the picture from below-left about 4.4 m in front of the lens, seen from behind; not in the item).
  NEXT: all sim tests + soak, whole suite, dev/sim2d.html, short match + 7 m picture in dev/game.html, report.
- 14:55 whole suite 237/237 pass (zone/s2/suite_1.txt, 9 min under load). NEXT: 3D pictures of the 7 m walk-out (zone/s2/pen3d.mjs), short match in dev/game.html, report.
- 15:20 successor: zone-4 adjusted after looking at the 3D pictures (`zone/s2/pen3d-sheet.png` before the adjustment,
  `zone/s2/pen3d-b-sheet.jpg` after): STAY 0.6 s, jog off the line at LEAVE_SPEED 4.4 m/s, so the thrower is out of the picture
  about 1.2 s after the result, before the camera changes side. `pen.mjs`: 0.13 s in the picture at most besides the thrower at
  work (0.8 s before), nearest 5.72 m. sim.user 15/15.
  Short automatic match in dev/game.html (`zone/s2/match3d.mjs`: seed 2541, easy, casual bot, 2 x 45 s, low tier, 640x360):
  reaches the result screen 8-5, 0 console errors, 0 warnings, 0 three.js messages. dev/sim2d.html (match and 7 m): console clean.
  Whole suite being run again after the last edit of penalties.js (`zone/s2/suite_2.txt`); the run before it: 237/237.
  THEN: report (StructuredOutput). Nothing else is open.
- 15:40 whole suite after the last edit: 238/238 pass (zone/s2/suite_2.txt). No process left. REPORT SENT NEXT; nothing open.
