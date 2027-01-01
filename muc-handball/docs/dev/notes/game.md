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
