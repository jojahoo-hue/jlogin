# INTEGRATION notes (owner of js/game/main.js, world.js, camera.js, replay.js + siblings, dev/game.html, tests/game.*)

## Status log (latest last)
- (start) Nothing existed. Read SPEC, contracts, pipeline/venue, UI, sim, body. ANIM's athlete/index.js absent.
- Design decisions:
  - Files: snapshots.js (blend / half-turn / stick->Input, pure), timing.js (stepper + governor, pure),
    standin.js (SPEC 5.4 API on top of createBodyFactory), markers.js, world.js, camera.js (no three import,
    duck-typed camera, Node-testable), replay.js (pose tape), session.js (one match), main.js (launchGame, flow).
  - 7 m mode is PRESENTED rotated by half a turn (turnSnapshot) so throws go to x = -20 with the sun behind
    the camera (venue report: penalty*Left anchors). Inputs are turned back (stickToInput).
  - Replays: tape of capturePose per presented frame (time-stamped), goals of team 0 (all goals in demo).
  - Context loss and a quality change both rebuild the whole world on a fresh canvas.
- MILESTONE 1 (walking skeleton) DONE: dev/game.html plays with pipeline+venue+ball+sim+HUD+menus+controls+audio.
  Real athletes (ANIM index.js) already load and work; stand-ins behind ?athletes=standin and as fallback.
  Files written: snapshots.js timing.js standin.js markers.js world.js camera.js replay.js session.js main.js debug.js.
  Scratch tools: shot.mjs "<query>" out.png w h [steps] [js]  (one screenshot of dev/game.html through __game).
  Next: judge cameras on screenshots (844x390, 1280x720), intro, replay, penalties, result, tests, robustness.
- MILESTONES 2-4 mostly done (all looked at on screenshots 844x390 + 1280x720, low + high tier, console clean):
  intro (bay fly-in, floor cut, broadcast), broadcast follow, goal -> scorer follow -> replay (HUD hidden,
  DoF, slow motion from the tape, "Passer"), 7 m both roles, result orbit + result menu.
  DECISION: 7 m keeper role is ALSO filmed from behind the thrower (other side): the behind-the-net view
  (venue anchors penaltyKeeper*) was tried and rejected on screenshots (net veil + keeper hides thrower).
  The venue penalty anchors are no longer used by the director.
  Replay delay after a goal 1.9 s (HUD splash), tape.record tolerates small backward time steps.
  Scratch tool: shots.mjs "<query>" w h prefix 'steps:name[:js]' ...  (one load, many screenshots).
- TODO: tests, robustness checks in a browser, full auto match low+high, final images, split main.js (<600 lines).
- TESTS written and green: tests/game.logic.test.mjs (11), tests/game.camera.test.mjs (8), tests/game.browser.test.mjs (8:
  full auto match low + high with zero console messages + Rejouer, menu flow real time + hidden tab + Escape,
  stick vs screen in match and both 7 m roles, resize/rotation, context loss, destroy + relaunch, stand-in fallback).
  7 m camera now 3.4 m high at (-6.2, 3.4, +-2.9) (walkers pass under the lens), side opposite to the thrower's team.
  Broadcast: high lobs widen the lens. Replay seats rotate (variety bonus 0.12). main.js split: options.js, debug.js.
- TODO: real-time run with governor, menu/loading/touch screenshots, replay seats pictures, result (match), final images.
- MILESTONE 5 done: 27 tests of mine green (logic 11, camera 8, browser 8). Checked by hand in a browser too:
  launch from the real index.html ([data-play]) -> menu -> match -> pause -> quit; "Retour au site" -> destroy -> reopen;
  quality change in settings during a paused match (world rebuilt, match kept); real-time loop with the governor
  (software GL: steps down to scale 0.5 / reflection off in ~10 s, no error).
  Replay seats: behindGoal and cornerStand are the reliable ones; low seats are penalised when bodies stand in the line.
  Result camera rises when somebody stands within 4.5 m. No input reaches the sim after the final signal.
- FINAL IMAGES (this folder): final-attack-{phone,desktop}.png, final-goal-*, final-replay-*, final-7m-aim-*,
  final-7m-throw-*, final-7m-keeper-*, final-result-*, final-poster-{attack,jumpshot,kickoff}.png (1600x900, ultra, no HUD).
  Scratch tools: final.mjs (tips marked as seen, HUD optional), rt.mjs (real time), menu.mjs, load.mjs, site.mjs, settings.mjs.
- Numbers: draw calls low 95-136, high 190-195; triangles low ~105k, high ~372k (replay close-ups up to ~500k);
  sim + animation + HUD = 0.45 ms per frame on this machine (rendering excluded); tape 2.6 MB.
- NOT verified: frame-time governor on real GPUs, real touch devices, audio (headless), Safari/Firefox.
- FINAL STATE: whole suite 153 tests, 151 pass; the 2 failures are ANIM's own files (tests/anim.demos.test.mjs
  "planted foot", tests/anim.match.test.mjs "palm 7.3 cm from a held ball"), not touched. My 27 tests green after the
  last edits (context loss while loading -> menu, old session cleared on restart, replay 0.6 s after the goal at 0.34x,
  crowd rule moved to options.js). main.js 601 lines. No process left running.

## FIX PASS after the reviews (started Jan 1 02:55 UTC) -- one line per finding, keep current
Findings list: 21 ids (lead-8/9/10, visiteur-1/2/3/9, match-3/5, robustesse-2..7, code-3/7/8, lead-4/5, page-6).
Scratch for this pass: work/game/fix/ (scripts + pictures). Status of each finding below (TODO / DONE / NOT REAL / DEFERRED).
- (02:55) nothing changed yet; baseline tests being run.
- (03:15) CODE WRITTEN, Node tests green (22), browser checks NOT yet run. What changed so far:
  - camera.js: replaySeats() exported; chooseReplayCamera takes `path` (ball path of the replay) and the behindGoal seat's sun
    angle is no longer NaN (target had no y: the sun rule never applied to it = root of the "25 degrees into the sun");
    replay(): lens from the true distance to the ball (opens to 60 deg), REPLAY_NEAR 5.5 m, ball kept in frame by a fit loop;
    broadcastView(snap, scorer) = what the broadcast camera follows (scorer after a goal, players' centroid + wide + soft at
    half-time); broadcast() has view.wide / view.soft. [match-3, match-5]
  - world.js: applyDetail: detail 0 in close-ups on every tier (FINE_LIMIT medium 4 nearest, hysteresis 9/10 m, only visible),
    abandonLoading(), describeError(), fineCount. [lead-10, visiteur-2, code-8]
  - timing.js: governor descents are probes (probeDepth 3, gainMs 1.5, hold). [robustesse-4]
  - NEW immersive.js (fullscreen + landscape lock + wake lock, coarse pointers only), NEW notice.js (failure line, Retour
    button while a match loads, RALENTI tag), options.js (NOTICE fallback words, LOAD_STALL_MS, meteredConnection,
    rememberedCategory(menus)), snapshots.js promptSnapshot (7 m walk-in: no prompt, no button). 
  - main.js: rebuildWorld is one serialised loop independent of G.token (pendingStart, rebuildAgain, wantQuality);
    startMatch cleans replay leftovers + fresh HUD; load watch (creeping bar, Retour after 1.5 s, Escape, 45 s stall limit
    -> failMatch -> menu + message); venue.ready raced with 2.5 s; preload follows the chosen team; winners framed in result;
    blocked (portrait) only stops the match, not the menu. [code-3, robustesse-2/3/5/6/7, code-7, page-6, visiteur-1/3/9, lead-4/5]
  - tests: game.logic (governor probe), game.camera (every seat keeps the ball to the net, half-time, NaN seat).
  TODO: intro re-cut (lead-5), browser verification of everything, browser tests, site test, whole suite, pictures.
- (03:35) VERIFIED IN A BROWSER so far (scripts in work/game/fix, copies of the reviewers' scripts in fix/rv):
  code-3 (rv/b_rebuild.mjs restart|menu recover), robustesse-5 (rv/t04_ctxloss.mjs twice: gl lost,lost,live),
  robustesse-6 (rv/t18_spam.mjs: q low), robustesse-7 (rv/t03_fail.mjs fonthang: menu then match), code-7 (rv/b_dof.mjs:
  RMSE 0.3 %), robustesse-2/page-6 (rv/t03_fail body404, skin404 + fix/fail.mjs: message shown, second tap works),
  robustesse-3 (fix/fail.mjs bodyhang|bodyslow: bar creeps, Retour after 1.5 s, stall limit -> menu + message; dev page
  has &stall=<ms>), visiteur-1 (fix/imm.mjs stubs, fix/imm2.mjs real fullscreen through index.html), match-3 pictures
  (fix/r1-sheet.png, r2-sheet.png), lead-10 numbers (medium replay: 4 fine athletes of 29k triangles, 524k tris/frame max;
  low: level 2 mesh 4k for up to 12; high cap 8: 899k). world.js fine detail is now judged by apparent size (lens aware) and
  only for athletes inside the picture. Intro shortened to 5.5 s (INTRO 2.4/1.8/1.3).
  STILL TO DO: pictures of 7 m walk-in, half-time, defeat result; browser tests in tests/game.browser.test.mjs; whole suite;
  site test copy; dash scan; final report.
- (03:50) PER-FINDING STATUS (all code written; browser tests added; final whole-suite run in progress)
  lead-8  fixed (each UI request checked; the missing ones were fullscreen/landscape = immersive.js and "blocked" only
          stopping the match). lead-9 fixed/verified (site test 16c passes with fix/site-test-copy.mjs; the site's own
          script times out in its section 2 because js/game/main.js now exists: page-side, reported).
  lead-10 / visiteur-2 / code-8: fixed by option (a): detail 0 in close-ups on every tier (apparent size, in the picture,
          capped per tier). Request to BODY: drop level 3 from medium/high/ultra tiers (never drawn).
  visiteur-1 fixed (immersive.js). match-3 fixed (camera.js replay + seat choice; Node test over every seat).
  robustesse-2 / page-6 fixed (failMatch -> menu + line that stays; describeError). robustesse-3 fixed on the game side
          (load watch: creeping bar, Retour, Escape, 45 s stall limit); loaders still have no abort (request BODY/ANIM).
  robustesse-4 fixed (timing.js probe). code-3, robustesse-5, robustesse-6 fixed (one serialised rebuild loop).
  robustesse-7 fixed (race 2.5 s). code-7 fixed (startMatch cleans up, fresh HUD). lead-4 fixed (step keys, RALENTI tag,
          menus.getChoice). lead-5 fixed (winners framed; intro 5.5 s). match-5 fixed (broadcastView at half-time).
  visiteur-9 fixed locally (promptSnapshot); visiteur-3 DEFERRED to BODY (lazy levels) with mitigations (follows the team
          chosen, skips the guess on a metered connection).
  New tests: tests/game.logic.test.mjs (governor probe, 7 m prompt), tests/game.camera.test.mjs (every replay seat keeps
          the ball to the net, half-time), tests/game.browser.test.mjs (8 new: fullscreen, body 404, stall, font hang,
          rebuild overtaken, close-up detail, restart in a replay, preload policy).
- (04:00) FIX PASS DONE. Final checks: tests/game.*.test.mjs 39/39; whole suite `node --test tests/*.test.mjs` 191/191;
  site's own script work/site/test.mjs ALL OK (244 ok lines; its "real game" section passes; the site owner had already
  repaired its section 2); whole automatic matches on low and high with an empty console (game.browser tests 1 and 2).
  No em/en dash in my 17 files. No process left.
  Open requests: BODY (drop the never-drawn level 3 from medium/high/ultra tiers; load levels lazily / abortable fetch with
  byte progress; a failed skin or hair texture should degrade, not reject), ANIM (same timeout for motion.bin), UI (own the
  two fallback strings of options.js NOTICE as STRINGS.notice.loadFailed / .back, hud.clear(), a "Retour" on its loading
  screen, the 7 m walk-in prompt), SIM (user.context 'none' during the 7 m walk-in).

## LAST PASS before delivery (started Jan 1 2027, after the contre-visite) -- keep current
Items: game-1 (governor regression, timing.js), game-2 (7 m prompt stays after the throw; startMatch raw snapshot),
game-3 (result orbit behind the invitation card), game-4 (half-time: cut when match.dir flips), game-5 (whole-match test
seed robust), game-6 (stand-ins: applyPlaceLight + syncPlaceLight). Scratch for this pass: work/game/last/.
Status of each: TODO unless said otherwise below.
- (start) reading reports; nothing changed yet.
- game-1 CODE WRITTEN (timing.js createGovernor rewritten): sustained slowness -> search (bottom of the ladder first; no
  gain of 12 % -> back to the starting level and `held`; gain -> bisection climb to the best level that holds the bottom's
  frame time or fastMs). Trials judged on a 0.8 s window, slowest tenth dropped. A frame counts for at most 2 x the EMA.
  Step-up trials unchanged; `held` now = the regime the device is judged against (also lets a held device climb).
  Reviewer scripts now give: gov2 31-33 ms -> level 4, 38-40 -> 5, 44-52 -> 6, 56-60 -> 3 (30 fps, best there is);
  t07: cap 30 fps -> level 0 (2 changes), CPU 25 ms -> 0, 90 Hz/12 ms -> 0. TODO: rewrite the two governor tests in
  tests/game.logic.test.mjs (they still describe the step-by-step walk).
- game-1 DONE in Node: tests/game.logic.test.mjs has two governor tests (fast devices + hitches; display-locked families:
  capped/CPU-bound, fill-bound on 60/90/120 Hz against an independent idealLevel(), the 7 regression costs, noisy phones,
  cap released, heavier/lighter scene). Mutation script work/game/last/mut.sh 'sed expr' (runs the tests on a mutated copy).
  Left for game-1: a real-time look in the browser (work/game/rt.mjs) at the end.
- game-2 CODE + NODE TEST DONE: snapshots.js promptSnapshot now masks role/context except (thrower) ball in hand at the line,
  (keeper) from then until the throw's result is written; no allocation (reused copy). main.js startMatch and fastForward
  pass promptSnapshot to hud.update. Test '7 m: the visitor is prompted only while there is something to do' (event oracle,
  4 bots). TODO for game-2: browser picture of a throw (work/game/last/pen.mjs) to see the prompt gone over BUT.
- game-2 VERIFIED IN A BROWSER (last/pen.mjs, 844x390 touch): 0 late prompts, 0 prompts in 167 walk-in samples, picture
  last/pen-sheet.png (no prompt during the flight nor over BUT; keeper prompt kept until the throw is decided). DONE.
- game-3 IN PROGRESS: plan = result(): once the result card is up, frame a winner (front of the group, with mates close)
  in the gap between the text column and the card (main.js measures .mh-res-left content / .mh-res-right rects, fallback
  constants), tighter lens; before the card: as before. Script last/res.mjs.
- game-3 DONE: camera.js result() takes view.frame {x} + view.star (glides from the group to one winner, large, left of
  the card), resultStar() exported; main.js measureResultFrame() (.mh-res-right left edge minus 7 % of the width; null in
  one-column layout), G.resultFrame / G.resultStar (reset in startMatch and resize). Pictures last/after-p-sheet.png,
  last/after-d-sheet.png (before: last/before-p-sheet.png). Tests: game.camera 'result scene: ...' (Node, 6 real endings,
  4 sizes), game.browser 'result screen: a winner stands beside the invitation card' (844x390, 1280x720, 480x270).
- game-5 DONE: tests/game.browser.test.mjs foresee()/seedWith() choose the seed in Node (whole-match tests: a goal for
  each team + a replay, and the page's score must equal the foreseen one; "Recommencer" test: a replay in the first 40 s).
  TODO: run the two whole-match tests (slow) at the end.
- NEXT: game-4 (half-time cut when match.dir flips), game-6 (standin.js place light), then whole suite + real-time look.
- game-4 DONE: camera.js broadcastView gives view.ends (m.dir[0] in match mode); broadcast() cuts when it changes. Node
  repro last/half.mjs (before: seed 9 pans 6.87 m in 0.5 s, ball lost 9 frames; after: cut, 0.32 m, 0 frames). Camera
  tests updated (whole match: jerk measured outside the change of ends; half-time test asserts the cut on 3 seeds).
- game-6 NOT REAL: standin.js creates no material (bodies come from createBodyFactory): last/standin.mjs shows 5 of 5
  stand-in materials with onBeforeRender === syncPlaceLight and the uAthEnv uniform; picture last/standin-sheet.png.
  A guard was added to the browser test 'stand-in figures on request...'.
- Also: main.js uses hud.clear() (falls back to a new HUD) and hud.setCategory() when they exist; STRINGS.notice.* already
  preferred by words(). "Recommencer" browser test no longer demands a new HUD node.
- RUNNING: node --test tests/game.browser.test.mjs > work/game/last/browser.log (whole file). Then whole suite, rt look.
- (08:20) browser file run 1: tests 1-9 green except 'the stick follows the screen...' (part 1, match): NOT my change.
  The simulation (rules.js / tuning.js modified 08:05 by the movement engineer) now makes a carrier who has held the
  ball for 6 s pass by itself, and a carrier moves about 1.8 m (three steps) then stops. Reproduced on the sim alone:
  last/stick.mjs, stick2.mjs (trace), stick3.mjs (1 of 24 seeds pass the old procedure). Test made robust: an initial
  pass, only ticks with the ball in hand in open play count, up to 6 possessions per direction (last/stick4.mjs emulation:
  39 of 40 seeds, the 40th was a sim-forced move now excluded). TODO: rerun that test alone when run 1 has finished.
- (08:40) browser file run 1 ended 15/17; the 2 red ones were not regressions of mine: the stick test (sim changed, see
  above; test made robust) and the stall test (the body loader now aborts a download that sends nothing for 30 s: the
  harness logs 3 "[requestfailed] ... ERR_ABORTED"; the test now tolerates exactly those). Both green when rerun alone.
  game-4 browser check: last/halfshot.mjs, picture last/half-sheet.png (cut at the tick dir flips, 10.2 m, then still;
  ball in the picture on every frame). game-1 real time: rt.mjs low 640x360 software GL: 2 searches in 44 s, ends at the
  bottom of the ladder (this renderer is slow at every level), console clean.
- RUNNING (08:42): whole suite -> work/game/last/suite.log. Then final report. All six items are done or judged.
- LAST PASS DONE. Whole suite `node --test tests/*.test.mjs`: 211 tests, 211 pass (log work/game/last/suite.log), run after
  the last edit of code (only a header comment of camera.js changed afterwards). My files: game.logic 13, game.camera 11,
  game.browser 17. Verdicts: game-1 fixed, game-2 fixed, game-3 fixed, game-4 fixed, game-5 fixed, game-6 not real.
  No process left. Nothing in progress. Open points for a successor: none required; see the weaknesses of the report
  (governor judged on simulated devices only; `held` knowledge can go stale; result star chosen once; ANIM's
  createAthleteFactory does not forward `signal`/`stallMs` to the body loader, so "Retour" still cannot abort a download).

## DELIVERY PASS "jeu" (started Jan 1 2027 10:36 UTC; one engineer now owns integration AND interface) -- keep current
Items in order: jeu-1 replay seats judged over the whole replay (camera.js + Node test over >= 30 real goals),
jeu-2 touch controls on screen only while they do something, jeu-3 ball out of the picture on a few frames,
jeu-4 governor: per-shot-kind knowledge + discreet probe, jeu-5 loading: forward onProgress/signal/stallMs in
render/athlete/index.js, byte-driven bar, abort abandoned team, stall-test exemption, jeu-6 "?" glyph in emergency styles.
Scratch for this pass: work/game/jeu/. Status of each: TODO unless said otherwise below.
- (10:36) reading code; nothing changed yet.
- (jeu-1 CODE + NODE TESTS DONE, browser pictures looked at) session.js keeps a 7 s track of ball + 14 players per tick
  (takeReplay() returns r.track, r.shooterHand); replay.js replayShots(track, timing, step) = the pictures of a replay;
  camera.js: replaySeats() now 16 seats (raised twins behindGoalHigh/Top, cornerStandHigh, cornerSeaHigh, highSide, platform,
  behindAttack(+High), seaLine(+High), touchLineHigh), judgeReplaySeat() runs the real replay camera over the shots and draws
  bodies as capsules (hidden / opening / bulk / ballHidden / ballOut / sunDeg), chooseReplayCamera({shots, releaseTime,
  shooterHand, aspect, viewHeight}) scores on it (legacy release-only rule kept when no shots). main.js startReplay passes them.
  Tests: game.camera 'goal replays: over 30 and more real goals...' (former rule kept in the test as yardstick: ~30 % of the
  frames before the release hidden -> 0.3 %), 'the seat judge sees what the picture shows', and the all-seats ball test updated.
  Scripts: work/game/jeu/seats.mjs (Node stats), heights.mjs, rp.mjs (browser: nth replay from named seats -> contact sheets
  rp3-*.jpg, rq-*.jpg). NOTE: the sim is being edited by a colleague during this pass (goal counts change between runs).
- (jeu-3 CODE DONE, tests TODO) causes found: (1) main.js: first frame of a replay drew the live scene (camera not yet on the
  replay) and the frame after a replay drew the live scene from the replay seat -> presentReplay(0) in startReplay, director
  update in endReplay; (2) camera.js broadcast(): a lob to the roof (10 m, bot alwaysShoot) was lost for ~100 frames, a dead
  ball rolling out under the stand / in a corner for 3-13 frames -> last-resort exact fit (lens to 60 deg, then turn), z clamp
  9.5, edge correction proportional (was min 15 % of the gap: 1 m tug-of-war per frame behind the goal line, which also turned
  the half-time test red with the new sim). Scripts: jeu/bcast.mjs (Node, 70 matches x 5 viewports: lost 0 of 600k),
  jeu/ballprobe.mjs (browser, whole match without drawing). TODO: camera tests for these, browser test assertion.

### SUCCESSOR picked up the DELIVERY PASS "jeu" at 12:46 UTC (predecessor cut off at ~10:58). Scratch: work/game/jeu2/.
State found: jeu-1 code + Node tests in place (green: game.camera 15, game.logic 13 at 12:47); jeu-3 code + Node tests in place
(two 'broadcast camera' tests) + browser test assertions in playToResult (not yet run); jeu-2 STARTED (css/game.css visibility
rules, touch.js keeps labels, dom.js fallback) not verified; jeu-6 STARTED (dom.js FALLBACK_CSS .mh-tip-i{display:none}) not
verified; jeu-4 and jeu-5 NOT started. Plan: verify jeu-1 in browser pictures, then jeu-2, jeu-3 browser, jeu-4, jeu-5, jeu-6.
- (successor) jeu-1 VERIFIED in browser pictures (jeu2/replays.mjs -> jeu2/rA-a.jpg, rA-b.jpg: M seed 17, six replays, chosen seats
  behindGoalTop/behindGoalHigh/platform/cornerSea/highSide, shooter in view from the first picture). Node test diagnostic at 12:47:
  25.6 % of the frames before the release hidden with the former rule -> 0.5 % now (worst replay 9 %).
- (successor) jeu-2 DONE: predecessor's CSS (visibility hidden at once under data-context none / is-off) + touch.js (labels kept) are
  right; checked on the real game with a real touch context at 844x390 and 667x375 on EVERY frame (jeu2/ctl.mjs, sheets c844-sheet.jpg,
  c667-sheet.jpg): consistent. Tests added: tests/ui.browser.test.mjs 'touch controls are on screen only while they do something...'
  (real sheet at 2 sizes + emergency styles), tests/game.browser.test.mjs 'touch controls in the real game...' (bot match, every frame).
- NEXT: jeu-3 browser confirmation (jeu/ballprobe.mjs), then jeu-4 (timing.js), jeu-5 (loading), jeu-6 picture.
- (successor) jeu-3 VERIFIED: jeu/ballprobe.mjs on 4 whole matches at 640x360 (demo F seed 5, demo M seed 9, alwaysShoot seed 3,
  casual M seed 21): 0 of 12,315 replay frames and 0 of 30,380 play frames without the ball. Mutation (jeu2/mut.sh): without the
  last-resort fit of broadcast() both 'broadcast camera' tests fail; without the whole-replay judge both 'goal replays' tests fail.
- NEXT: jeu-4 (timing.js).
- (successor) jeu-4 DONE (timing.js, main.js, camera.js `sinceCut`): the governor keeps a record per KIND of shot ('play', 'close' =
  world close-ups: intro cuts, replays, result, 7 m; 'menu' = not measured). main.js: syncCloseUps() -> governor.setKind(), toMenu ->
  setKind('menu'), frame() -> governor.sample(raw, quietMoment()). quietMoment = director.sinceCut < 0.3 s, or dead ball (phase != play;
  7 m: and nothing to aim), or result card up. A search (and a step up) begins only at a quiet moment, maxWait 8 s of slow frames;
  a search interrupted by a cut to another kind is resumed trial by trial on the cut back (k.owed); a proved cap (held) is shared.
  Tests: game.logic 'the governor keeps what it learned of each kind of shot...' (the reviewer's phone 14/22 ms: 15 searches / 90 changes
  as yardstick without kinds -> 1 search, on the cut into the 2nd replay) and 'the governor looks at the bottom of the ladder when it
  shows least...'. The 2 tests of the last pass pass unchanged. 7 mutations of timing.js caught (jeu2/mut.sh). Real-time look:
  jeu2 rt.mjs 64 s low 480x270: console clean, kinds switch, searches 4 on the software renderer (noisy and slow at every level).
- NEXT: jeu-5 (loading: forward onProgress/signal/stallMs in render/athlete/index.js, byte bar, abort, stall-test exemption), jeu-6.
- (successor) jeu-5 DONE: render/athlete/index.js forwards onProgress, signal, stallMs (3 options, nothing else). world.js: each
  load has an AbortController (job.cancel), aborted by abandonLoading(), by a load that overtakes it and by dispose(); the bar's first
  third follows the bytes (followBytes: ignores the (n, n) reports the body factory makes before its manifest is read). standin.js
  forwards the same options. main.js: creep removed; "Retour"/Escape always abort and start no preload (G.preloadCategory = ''; the
  Retour click itself is not a menu tap); a tap in the menu restarts the preload. Stall test: the ERR_ABORTED exemption is now exact
  (3 aborted f-l3.bin, one per abandoned load, checked at each step; cause found with jeu2/stallcause.mjs, logs stallcause-before/after.log).
  New test 'a team that is abandoned is not downloaded for nothing...'. Mutations on a copy of the site: jeu2/mutb.sh (4 caught).
- NEXT: jeu-6 (tip "?" glyph with emergency styles), then full runs: game.*.test, ui.*.test, whole suite, short match, dash check.
- (successor) jeu-6 DONE (see ../ui/NOTES.md). Final runs in progress: game.camera + game.logic + ui.* = 49/49 green;
  game.browser whole file running (log jeu2/browser-full.log); then the whole suite and a short automatic match.
- (successor) ALL SIX ITEMS DONE, final runs (Jan 1 2027): tests/game.browser.test.mjs alone 19/19 (jeu2/browser-full.log);
  whole suite `node --test tests/*.test.mjs` 238/238 (jeu2/suite-full.log); real-time match with the governor on, touch, 844x390 low,
  M seed 17: console clean (jeu2/rt-final.png). No em or en dash in my 39 files. No process left running (only defunct
  chrome-headless entries that were there before). Nothing in progress. Open requests: BODY owner, onProgress reports (n, n) before
  the manifest is read although its doc says the total is 0 until then (world.js followBytes works around it).

## FINAL TOUCH-UP pass (started Jan 1 2027; closed list jeu-1..jeu-6; sim frozen) -- keep current
Items in order: jeu-1 false "ARRÊT !" on a goal off the keeper (ui/hud-messages.js + sound/crowd/stats), jeu-2 replay seats
(a) bound on the downward pitch, (b) bodies cut by the bottom edge, (c) no same seat twice in a row + tests in game.camera,
jeu-3 replay spacing 35 s (session.js GOAL branch, test in game.logic), jeu-4 "PASSER" to the bottom right corner,
jeu-5 fragile test 'a team that is abandoned...', jeu-6 camera.js reads PENALTY_VIEW from sim/penalties.js.
Scratch for this pass: work/game/fin/. Status of each: TODO unless said otherwise below.
- (start) reading code; nothing changed yet.
- jeu-1 CODE + NODE TESTS DONE (browser look TODO). Reproduced: the banner is real but lasts the gap between the touch and the goal
  (0.17 s on seed 2541, median 0.22 s, max 1.6 s over 240 matches) plus its 0.22 s fade, not 1.5 s (f-108 has no banner; the
  reviewer's hudText lists hidden text). The crowd sound (cheer + 1.6 s applause, or groan) was also played for it.
  Fix at one place, js/game/session.js step(): the sim's 'save' event (every keeper touch of a shot) becomes KEEPER_TOUCH
  (constant in snapshots.js); the EVT.SAVE event (same fields + touched: true) is emitted on the tick shotKeptOut() says the ball
  stays out (held / out of play / going away / past the post and clear of the keeper), never when the goal comes. Listeners
  unchanged except audio/index.js (slap on KEEPER_TOUCH, crowd on SAVE). Result card: sim already takes team saves back in match
  mode; in the shoot-out it does not (team and user.saves keep the conceded touch) -> session.result() = makeResult(latest, conceded).
  Numbers (fin/savescan2.mjs, 240 matches/shoot-outs): 2013 touched shots, 195 went in -> nothing said; 1818 saves, 0 false,
  76 % on the tick of the touch, 93 % within 0.2 s, p99 0.72 s. Variants tried are in fin/judge-variants*.log (predicting "over the
  bar" or "wide" at once gives 2 to 8 false banners per 1820).
  Tests: game.logic 'a save is announced only when it is one...' and 'shotKeptOut: ...'.
  (jeu-1, later) shotKeptOut also waits when a ball comes back off the post onto the keeper's back (2 false banners in 600 fresh
  matches before that). Final numbers, fin/savescan2-1-40.log + savescan2-41-140.log: 840 matches/shoot-outs, 7054 touched shots,
  620 in (nothing said), 6434 saves, 0 false, 76 % on the tick, 91 to 93 % within 0.2 s, p99 0.7 s, max 2 s (ball hanging on the line).
  Browser: fin/repro1.mjs (seed 2541, 66.28 s: keeperTouch, no banner, goal at 66.45). Audio untested in a browser (headless).
- jeu-2 IN PROGRESS (camera.js). Findings: fin/pitch.mjs shows the visitor's replay #7 (behindAttackHigh) with the lens 82 deg down
  and the shooter seen from 61 deg; cause = the "ball never lost" fit loop of replay() turning the camera onto a ball under the seat.
  Plan: (a) REPLAY_STEEP clamp of the lens in replay() + judge.steep (sight line to the shooter) refused by the chooser;
  (b) judge.edge = bodies cut by the bottom edge in the foreground, mild penalty; (c) chooseReplayCamera({previous}) = place of the
  previous replay loses to any other place within REPLAY_NEARLY; main.js keeps G.lastSeat. Tests in game.camera (recorded goals).
- jeu-2 CODE + NODE TESTS DONE (browser pictures partly looked at: fin/rp-5-*.jpg, rp-6-*.jpg; final look TODO with jeu-4).
  camera.js: REPLAY_STEEP 45 (lens; replay() levelOut() after the damping and inside the "ball never lost" loop, whose turning
  was the cause), REPLAY_STEEP_SHOOTER 35 (judge.steep = sight line to the shooter's chest up to the release; chooser: -1 and more),
  replaySeats({runUp}) puts the two cranes (behindAttack, behindAttackHigh) behind the start of the run-up (they stood over it),
  judge.edge (bodies in front of the shooter cut above the knees by the bottom edge, >= 10 % of the picture showing; weight 0.8
  above 0.15), chooseReplayCamera({previous}) + seatPlace() + REPLAY_NEARLY {score .15, hidden .05}; result has .seats (all seats
  with score, position, hidden). main.js G.lastSeat. Tests (game.camera 17/17): 'goal replays show people standing...',
  'two goal replays in a row...', edge cases in 'the seat judge sees...', recorded-goals test now chooses in turn.
  Numbers: recorded goals, shooter hidden 0.8 % of frames (0.5 % before this pass, 3 % allowed); same place twice in a row
  8 -> 1 of 51. fin/pitch.mjs [visit|demo|all] prints per-replay steepness / edge / same place; DETAIL=<goal time> lists all seats.
- jeu-3 CODE DONE in session.js (REPLAY_GAP 35 s on the MATCH CLOCK `played`, extras.replayGap for tests, dropReplay(taken) gives
  the slot back when main.js could not start the replay). fin/replaycount.mjs: casual easy 2x120 s -> 5 to 7 replays (12 seeds:
  6 6 6 7 6 6 6 6 5 6 6 6); with the simulation's own time instead of the clock it was 6 to 9. Unit test TODO, browser count TODO.

### SUCCESSOR picked up the FINAL TOUCH-UP pass at 17:45 UTC (predecessor cut off ~16:07 in jeu-4). Scratch: work/game/fin2/.
State found (17:46): game.logic + game.camera Node tests 35/35 green with the predecessor's changes. In the files beyond his notes:
jeu-3 unit test written ('replays are spaced out...', green), jeu-4 STARTED (css/game.css .mh-skip bottom right, dom.js fallback,
touch.js 300 ms guard; pictures fin/skip-*.png, NOT judged, no test). jeu-5, jeu-6 NOT started.
New inputs for jeu-2 from the lead: film-maker's seat distribution at 1280x720 (steep high seats = most replays; side-on seats should
win when they show the shot; END of replay counts as much as the opening), venue engineer: lowSide one very large body at the edge,
behindAttack(+High) hard swing in the first frames (lens starting at 60 deg).
Plan: verify jeu-1 in browser, redo jeu-2 measurement (distribution at both sizes), jeu-3 browser count, jeu-4, jeu-5, jeu-6.
- (successor, 18:20) jeu-2 REWORKED in camera.js after measuring (fin2/dist.mjs = first-goal seat over seeds 1-300 at 1280x720 and 844x390
  + what the real camera does from it over the WHOLE replay; fin2/why.mjs = per-seat penalties; fin2/demo2.mjs = venue engineer's case;
  fin2/sheet.mjs = browser contact sheet of the nth replay of a seed from named seats). Found with the predecessor's state:
  behindGoalTop 178/300 at both sizes, ending with the lens at 45 deg (its clamp) and the ball seen from 64 deg above = the film-maker's complaint.
  Changes: ONE bound REPLAY_STEEP = 35 (REPLAY_STEEP_SHOOTER removed): lens axis (replay() levelOut) and judge.steep = sight line to the
  ball on EVERY picture + to the shooter's chest up to the release; a seat over the bound loses REFUSED = 10 (taken only if all break it).
  The 3 behind-goal seats always break it (anchor 3.5 m behind the goal line, ball ends in the net under them): kept in the list, last.
  Bases re-ranked side-on first (platform 1.0, touchLineHigh/seaLineHigh .95, touchLine/seaLine .94, highSide .92, corners .9/.87,
  lowSide .88, cranes .85/.84, behind goal .8/.78). Crane run-up now counts the ball too, slope from the floor. judge.giant (a body
  taller than the picture) costs up to 1.2. REPLAY_NEARLY.score 0.15 -> 0.2. seats[] entries carry view/sunDeg/nearest.
  Now: first goal 1280x720 platform 238, seaLineHigh 40, behindAttackHigh 6, corners 13, ...; 844x390 platform 232, seaLineHigh 49.
  All replays of 30 matches (176): platform 69-73, seaLineHigh 30-36, behindAttackHigh 30, corners ~28; worst lens 32 deg, worst sight 34.
  Venue findings: swing at the cranes cured (old place: lens first 52 deg, 36 % of the lens per frame; now 33 deg, 3 %); lowSide is
  refused by the judge (score -4 to -5 on his two replays; giant 1.00).
  TODO jeu-2: update tests/game.camera.test.mjs (they still import REPLAY_STEEP_SHOOTER -> currently broken), sheets at both sizes, main.js unchanged.

### 19:10 UTC successor, state after jeu-2 / jeu-1 / jeu-3 browser checks
- jeu-2 tests DONE: tests/game.camera.test.mjs rewritten for the single bound REPLAY_STEEP = 35 (17/17 pass at 18:50; rerun after
  the last assertion still to do). Sheets looked at 640x360, 1280x720, 844x390 (fin2/D1.jpg D2.jpg P1.jpg P2.jpg): every seat
  chosen often reads as TV first to last picture. The "wide first picture with tiny players" was an artefact of
  window.__game.render() (js/game/debug.js aimed the replay camera at the LIVE ball): fixed in debug.js (render() now uses the
  taped ball during a replay). Not a visitor bug.
- jeu-3 browser count (default F easy 2x120, casual bot, fin2/chosen.mjs seed 99 ...): seeds 2541/1/2/3 -> 6, 5, 7, 6 replays,
  console clean. Live celebration of a goal without replay looked at (fin2/live.mjs, live-2541-2.jpg): "BUT !" splash with
  team, number, position, speed for 1.8 s, scorers arms up, camera stays on the goal, then throw-off caption. Complete.
- jeu-1 browser (fin2/banner.mjs, banner.jpg): seed 2541, 66.28 keeperTouch -> no banner, no crowd bump; 66.45 goal -> BUT
  splash. Real saves (117.87 touch -> 118.32 save when the ball passed over; 136.07 -> 136.47): "Arrêt !" banner.
  FOUND AND FIXED: the goalkeeper-throw banner ("Renvoi") replaced "Arrêt !" three pictures after it appeared whenever the
  save was known on the tick the ball went out (the late-known saves). js/game/ui/hud-messages.js: the save banner now awaits
  the restart (awaitsRestart: !held, team), the throw is appended as a chip, the team chip is not repeated.
  Test: tests/ui.browser.test.mjs 'a save keeps its banner when the referee gives the throw a moment later...'.
- NOTE: the browser match and the Node match of the same seed diverge from tick ~1866 (last float digits, Math functions):
  browser times of events are not Node times. Not a bug, but do not expect Node event times in the page.
- STILL TO DO: jeu-2 (b) written decision + mutation checks; jeu-4 judge + test; jeu-5; jeu-6; whole suite; final match.

### 19:55 UTC successor
- jeu-2 DONE. Final distribution (fin2/dist-first-final.txt, dist-all-final.txt): first goal seeds 1-300: 1280x720 platform 238,
  seaLineHigh 40, behindAttackHigh 6, corners 13, others 3; 844x390 platform 232, seaLineHigh 49, behindAttackHigh 7...
  All replays of 30 matches (176): 1280x720 platform 69, seaLineHigh 30, behindAttackHigh 30, cornerStandHigh 10,
  cornerSeaHigh 9, seaLine 8, cornerSea 7, touchLineHigh 5, behindAttack 3, highSide 3, cornerStand 2; worst sight 34 deg.
  (b) decided: backs cut by the bottom edge are counted apart (`edge`, weight 0.8 above 0.15, tests at the seat-judge test),
  not inside "shooter hidden"; added `giant` (a body taller than the picture) with a real-goal test (demo F seed 23, 301.1 s).
  Mutation checks on a scratch copy (fin2/mut): refusal off, previous rule off, giant penalty off, levelOut off, bound 45,
  crane at its former place: each turns at least one camera test red.
- jeu-4 DONE: CSS of the predecessor kept (bottom right, safe areas through --mh-sr/--mh-sb, 46 px high). Tests added:
  tests/ui.browser.test.mjs '"Passer" sits in the bottom right corner at every size...' (844x390, 667x375, 568x320, 1280x720;
  simulated safe areas 47/21 px; press, corners, 300 ms guard, Enter, focus) and tests/game.browser.test.mjs '"Passer" in the
  real game...' (1280x720 keyboard+mouse, 667x375 touch; fly-over and replay; HUD hidden so no tip/keys can collide).
- NEXT: jeu-5 (fragile abandon test), jeu-6 (PENALTY_VIEW), whole suite, final match, report.

### 18:31 UTC (real clock; the "19:10" and "19:55" headings above were guesses, about 17:50 and 18:20) successor
- jeu-5 DONE: tests/game.browser.test.mjs 'a team that is abandoned...' rewritten on the ORDER of network events (asked /
  received / failed, as the browser reports them) instead of an exact list of aborted files. Reproduced the failure first
  (1 of 3 runs beside three Node match loops: skins and f-rig.bin aborted in flight). New version: 5 of 5 green beside the
  same load (load average 7 to 9 on 4 cores), 3 of those runs had 4 or 5 files in flight. Load script: fin2/load.mjs.
- jeu-6 DONE: js/game/camera.js imports PENALTY_VIEW from ./sim/penalties.js (header comment updated), penalty() reads it;
  tests/game.camera.test.mjs '7 m cameras' asserts the camera stands there for both roles.
- NEXT: module tests, whole suite, short automatic match, dash scan, report.

### 18:51 UTC successor: ALL SIX ITEMS DONE
- Whole suite after the last code edit of camera.js / tests: node --test tests/*.test.mjs = 261 pass, 0 fail (579 s, machine
  shared). Afterwards one more edit (hud-messages.js: the save banner does not await a restart in a shoot-out), then
  tests/ui.*.test.mjs 21/21 and four game.browser tests (two whole automatic matches low/high tier, touch controls, "Passer")
  green, and a whole automatic match at 844x390 low tier (fin2/chosen.mjs 2541 99): 5 replays, console clean.
- No em or en dash in my files (38 scanned). No process left running. Scratch copies fin2/mut and fin2/site-nearly removed.
- Not sure about / weaknesses: see the report (platform takes ~79 % of FIRST goals; shooter partly hidden 7 % (share
  measure) from the side-on seats; behind-goal seats never chosen at this venue; audio not heard; Node and browser matches
  of one seed diverge after ~1866 ticks).
