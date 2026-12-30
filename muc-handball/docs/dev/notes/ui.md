# UI module notes (owner: UI) 

Scope: css/game.css, js/game/ui/**, js/game/audio/**, dev/ui.html (SPEC 5.6).

## Plan / file map
- js/game/ui/strings.js   STRINGS (all French text)
- js/game/ui/dom.js       el(), ensureStyles() (auto-injects css/game.css), input-mode helpers
- js/game/ui/hud.js       createHud
- js/game/ui/controls.js  createControls (keyboard, touch, gamepad) + rotate hint
- js/game/ui/menus.js     createMenus (+ menu-screens.js for the builders)
- js/game/ui/index.js     re-exports everything incl. createAudio
- js/game/audio/index.js  createAudio; voices.js (one-shots), ambience.js (crowd/sea bed)
- js/game/ui/dev/feed.js  fake snapshot/event stream for dev/ui.html
- dev/ui.html

## Status log
- (start) nothing existed. Writing first end-to-end version.
- (milestone 1) First end-to-end version of everything written: strings, hud (+hud-messages), touch, controls,
  menus (+menu-screens, menu-result), audio (engine, ambience, voices, index), dev feed/backdrop/page, dev/ui.html,
  css/game.css. First screenshot OK, zero console errors. Fake feed validates with validateSnapshot (feedtest.mjs).
  Next: shoot every scene/screen (shots.mjs), fix visuals, OfflineAudioContext test, input tests, final-*.png.
- (milestone 2) All screens reviewed on 844x390 and 1280x720 (shots.mjs + s1..3 stacks). HUD/controls now step aside
  under menus via the `mh-menu` CustomEvent on root (menus dispatch; hud hides for main/loading/result; controls hide
  and latch pad buttons). Audio: offline render tests audiotest.mjs / audiomix.mjs; layer levels tuned from
  measurements (constants at top of ambience.js; `mix` option = per-layer trims for tests). Not tuned by ear!
  Next: inputtest.mjs (keyboard, touch via CDP, menu nav, result guard, portrait), 667x375 pass, penalties scenes,
  final-*.png, report.
- (milestone 3, second engineer) 667x375 pass looked at again (m1..m5.png contact sheets from shots.mjs prefix r): OK.
  inputtest.mjs passes (48 checks). Changes made:
  * 7 m: prompt has a second line (STRINGS.hud.shootHow / keepHow, shown while phase = restart), keeper tip and
    button hint rewritten (SIM request: choose the side during the wind-up). Messages move down in 7 m mode.
  * Result guard: 900 ms, each ignored press extends by 450 ms up to 2.6 s; buttons dimmed meanwhile (.is-guarded).
  * Portrait: rotate hint now z-index 25 (UNDER the menus), has a "Pause" button (fires onPause) and a line about the
    rotation lock; menus stay usable in portrait with a yellow reminder bar (.mh-menus-rot). Nobody gets trapped.
  * HUD dispatches `mh-live` on root (phase play/restart or not); controls show context 'none' when not live, because
    the REAL sim keeps context 'defence'/'attack' during intro, goal, half-time. Skip-by-button waits 600 ms.
  * Goal splash is dismissed by the next RESTART event (real sim: throw-off 2.2 s after the goal, splash lasts 2.9 s).
  * dev/ui.html?screen=hud&sim=1 runs the REAL simulation (playable with the page's controls, or &bot=..., &t=...).
  * simgaps.mjs measures event delays of the real sim (what the HUD merges). shots2.mjs = shots with eval + mobile.
  Left: inputtest2.mjs (gamepad, guard, portrait, sim end-to-end), audio re-check, 844/desktop re-shoot, typography
  check (stringscheck.mjs), final-*.png, report.

## Milestone 4 (second engineer): checks done, final images, report
- inputtest.mjs ALL OK after the changes; new inputtest2.mjs (gamepad stub in play and menus, result guard with pad / hammering / taps,
  portrait hint + onBlocked + Pause button, no scroll / no zoom, skip, end to end on the real sim with keyboard, touch and 7 m): 84 ok.
  The "buttons step aside during the goal phase" check on the real sim depends on a goal within 25 s (passed once, skipped once);
  the scripted scenes confirm it (goal / half / intro -> controls context none).
- audiotest.mjs + audiomix.mjs (OfflineAudioContext): all voices non silent, 0 NaN, peaks <= 0.85. New audiolive.mjs: no context before
  a gesture, one context, suspend / resume, hidden tab, mute, burst of 400 sounds, dispose: 15 ok. Nobody has heard the sound.
- Last edits: rule 8 "Aux 7 mètres" in the help, "Séance de 7 mètres" kicker and "Fin de la séance" card in 7 m mode, guard dims only
  the secondary buttons (the call to action stays bright), TIR sub-label slightly smaller.
- stringscheck.mjs: 385 strings, only the known false positive (dom.js:88 is inside a try). No en or em dash in owned files.
- Shots of the 31 screens at 667x375, 844x390, 1280x720 all clean (r-*, p-*, d-* and *-sheetN.png); 568x320 spot check (q-sheet.png):
  usable, single column, the result's call to action needs a scroll there.
- final-*.png written. Nothing left running.
