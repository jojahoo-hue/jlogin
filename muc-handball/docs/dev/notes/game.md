> MESSAGE FROM THE LEAD (05:10 UTC), read once then keep or delete this block.
> Three more modules have finished; their reports hold requests addressed to you: /tmp/claude-0/s/147725518373/scratchpad/reports/ui.json, /tmp/claude-0/s/147725518373/scratchpad/reports/site.json, /tmp/claude-0/s/147725518373/scratchpad/reports/body.json. The main points:
> - UI: call controls.setContext(snapshot.user.context) and hud.update(snapshot) every frame on the same root element (the HUD emits "mh-live" on it and the controls hide the buttons outside live play). In the 7 m mode build the Input with aimV = -sy and aimH = +sx or -sx according to your camera, and set both. Pause the simulation on controls.onBlocked(true) (portrait) and resume on false. controls.setSkippable(true) during the intro and replays. audio.suspend()/resume() with the pause menu, audio.setMuted(!settings.sound) from onSettings and at start, audio.setCrowd() from the match state. Link css/game.css in the head of dev/game.html. Consider fullscreen plus screen.orientation.lock('landscape') from the Jouer gesture on Android (must fail silently elsewhere).
> - SITE: the page calls launchGame(mount, { club: CLUB, onExit, onJoin }) with no autostart and no quality. It expects a returned object with destroy(), and a rejection (never a hang) when WebGL or the assets fail, so that its French failure panel can show. A launch closed during start-up is destroyed when it resolves. onJoin(result) must receive { mode, score: [club, visitors], won } ('penalties' gives the 7 m wording). While launchGame is pending the page shows a small close cross over your loading screen. Run node /tmp/claude-0/s/147725518373/scratchpad/work/site/test.mjs: its section 16c exercises the real module through the real page; it must pass.
> - BODY: athletes must stay children of an untilted group (cloth gravity reads object3d.quaternion). body.finalizePose() is ANIM's job.
> - The BODY engineer saw one test of tests/game.camera.test.mjs fail on two runs of the whole suite (a different one each time: 'replay seats: never into the sun...', then '7 m cameras: goal, keeper, thrower and ball...'). If that was not just your work in progress, look for a test that depends on timing or on shared state.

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
