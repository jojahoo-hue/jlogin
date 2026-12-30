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
