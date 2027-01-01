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

## Review pass (third engineer): 8 findings against ui, status kept current
Findings list: robustesse-1 + code-4 (portrait start), lead-1 (tip box in the centre on phones), lead-2 (strings + getChoice),
lead-3 (result overlay), visiteur-8 (HUD text under 10 px), page-7 (masculine wording), page-11 (FIN DU MATCH twice).
New tests live in SITE/tests/ui.strings.test.mjs (Node) and SITE/tests/ui.browser.test.mjs (dev/ui.html, no WebGL).
- [code done, test pending] robustesse-1 / code-4: controls.js onBlocked now calls a new subscriber at once when the phone is
  already in portrait; controls also publish `mh-blocked` (bubbling event on root) + root.dataset.mhBlocked; audio/index.js
  treats it as a third reason to stay suspended (paused, hidden tab, blocked), keeps its gesture listeners until the context
  has really run, and follows ctx 'statechange'. Nothing to change in main.js.
  Verified on the dev page with rev/portrait.mjs (late subscriber gets [true]; audio suspended in portrait, running in landscape).
- [code done, shots + test pending] lead-1: .mh-tip moved to the right column under the pause button at every size
  (max-width min(17em, 100%/3 - safe area)); visiteur-8: max(10px, ...) on .mh-sb-half, .mh-steps-l, .mh-btn-h.
- [code done, test pending] page-7 (neutral wording, also gardien/porteur/joueur -> neutral; roles "Arrière droit" left as a
  position name), page-11 (result.over = 'Score final', kicker uses hud.fullTime), lead-2 (STRINGS.hud.replay,
  STRINGS.loading.steps + showLoading accepts a step key, menus.getChoice()).
- [todo] lead-3 result overlay; tests/ui.*.test.mjs; whole suite; game auto match; site test; report.
- [DONE] robustesse-1 / code-4: verified on the real page with rev/t06.mjs (reviewer's scenario): blocked:true from the start,
  tick 0 after 24 s in portrait, starts after rotation. Test: tests/ui.browser.test.mjs (portrait test).
- [DONE] lead-1 (tip right column), visiteur-8 (10 px floors), lead-2, page-7, page-11: code + tests/ui.strings.test.mjs (4) +
  tests/ui.browser.test.mjs (6) green; mutation check done on a mirror copy (old CSS / old onBlocked make tests 1,3,4,5 fail).
- [DONE code] lead-3: result veil = horizontal gradient, dark (.86 -> .76) behind the left text column up to 50% - 9em, clear
  (.2 -> .08) from 50% + 1em; one-column layout (<= 620 px) keeps an even .8 veil; Rejouer/Menu get a solid navy backing;
  left text has a text-shadow. Judged on the real game: rev/rp2-now.png (844x390), rd2-now.png (1280x720), rr2-now.png (667x375).
  rev/result.mjs plays a bot match to the result on dev/game.html and shoots CSS variants.
- [todo] look at the tip over the real 3D 7 m views (phone), whole suite, auto match on dev/game.html, site test.mjs, report.
- lead-1 refined after looking at the real 7 m views (rev/seven3.mjs, rev/k9-sheet.png): on a 667x375 phone the goal reaches
  72 % of the width, so the tip is held to the right-hand QUARTER (max-width min(17em, 25% - safe area)), and on short screens
  (max-height 430) the "?" badge is dropped to keep the narrow box short. Test asserts left >= 75 % of the width.
- hud.js: a tip swept away by a context change in under 1.2 s does not count as seen (TIP_MIN_READ_MS). Reason: main.js now
  masks the 7 m role during the walk-in (promptSnapshot) but its first hud.update at match start passes the raw snapshot, so
  the shooter tip flashed for one frame and was lost for good. Test 7 of tests/ui.browser.test.mjs. Also a request to INTEGRATION.
- [DONE] all eight findings fixed in code; tests/ui.strings.test.mjs (4) and tests/ui.browser.test.mjs (7) green.
  Scratch suites re-run: inputtest.mjs ALL OK, inputtest2.mjs (portrait expectation updated to [true,false,true]; its "goal within
  25 s" check is still luck-dependent), audiolive.mjs ALL OK (its "burst of 400 sounds" threshold fails under heavy machine load,
  passes on a re-run), audiotest, feedtest, stringscheck OK. 31 screens re-shot: w-sheet1..5 (844x390 touch), x-sheet1..5 (desktop).
- [running] whole suite -> rev/suite.log ; then site test.mjs and a short auto match on dev/game.html.
- [FINAL, review pass done] Whole suite: 180 tests, 178 pass. The 2 failures are tests/game.browser.test.mjs "a whole automatic
  match on the low / high tier" with '0 replays for 0 goals': the demo match of seed 2 with 12 s halves now ends 0-0 in the pure
  simulation too (node, js/game/session.js, no UI: seed 2 -> [0,0], seed 3 -> [1,0]). Not a UI matter; reported to the lead.
  Site test (work/site/test.mjs): ALL OK. Real game, bot match and demo match to the result at 844x390 (rev/result.mjs): console clean.
  Real page, portrait start (rev/t06.mjs): blocked from the start, tick 0 after 24 s, starts after the rotation.
- Requests left with others: SITE "coéquipiers" -> "partenaires" (js/site.js:407, index.html:177); INTEGRATION: startMatch's first
  hud.update(session.latest) should use promptSnapshot like advance(); main.js can call menus.getChoice() instead of reading
  'muc-hb-choice' (options.js rememberedCategory); result camera could frame the players in the right half, around the card.
- Known leftovers: roles "Arrière droit" stays the position name (masculine form) for both teams; nobody has heard the audio;
  the audio suspend while blocked was only checked in headless Chromium (iOS unlock path untested).

## LAST PASS before delivery (fourth engineer) -- items ui-1..ui-6, status kept current
Scratch: work/ui/fin/. Items: ui-1 stale whistle banner beside period cards, ui-2 STRINGS.notice + hud.clear(), ui-3 "On change de côté"
on the half-time card (4200 ms = sim RULES.halfPause), ui-4 ensureStyles load/error guard, ui-5 feminine role names, ui-6 keeper hint.
- (start) read everything, reproduced ui-1 from the reviewer's picture + fin/seq.mjs (event order of the real sim: only STALE banners,
  no restart event arrives during the half-time / full-time phases). No code changed yet.
- (code written, NOT yet verified in a browser, tests not yet written) strings.js: roles.{F,M} + roleName(), notice.{loadFailed,back},
  hud.changeEnds, keeper wording (keepHow, tips.keeper, help rule 8). hud-messages.js: showCard clears banner + goal splash, third line
  (mh-card-note), captions dropped while phase is halfTime/fullTime, the half card ends at the first event of the second half,
  HALF_CARD_MS exported. hud.js: clear(), setCategory(), opts.category, falls back on root.dataset.mhCategory which menus.js sets
  when the visitor starts a match. dom.js: ensureStyles watches load/error (one retry, 15 s stall), emergency <style> while the sheet
  is not applied, returns a promise (also exported as stylesReady from ui/index.js). css: .mh-card-note.
  TODO: dev page scene for the cards, tests (ui.strings + ui.browser), shots at the 4 sizes on dev/ui.html and dev/game.html, suite, report.
- (tests written and green) tests/ui.strings.test.mjs 7 tests (3 new), tests/ui.browser.test.mjs 11 tests (4 new: period card + clear(),
  half card fits 4 sizes, roles F/M + menu dataset, missing/late stylesheet). dev/ui.html takes &cat=F|M.
  TODO: look at pictures (dev/ui.html 4 sizes: half, full, pen-keep tip, fallback look), real game dev/game.html (half-time, roles, 7 m keeper),
  whole suite, short auto match console clean, report.
- (verified) pictures in work/ui/fin: u-sheet-{844,667,568,1280}.png (dev/ui.html), u-sheet-fb.png (emergency styles),
  g-sheet-match.png + g-sheet-keep.png (real game, fin/game.mjs, fin/pen.mjs, fin/menuM.mjs). Real game: banner up in the frame before
  the signal ("Engagement", "Remise en jeu", "Renvoi", "Faute"), gone with the card at all 4 sizes, console clean.
  Also: the coaching line now leaves at once with a period card (hud.onEvent). Mutation check: without endMessage() in showCard the
  'period card' test fails.
  KNOWN: dev/game.html?auto=1&cat=M bypasses the menu, so the HUD says the feminine names -> request to INTEGRATION: hud.setCategory(session.options.category).
  TODO: whole suite, short auto match console clean (done in game.mjs runs), dash check, report.
- [FINAL, last pass done] ui-1..ui-6 fixed. tests/ui.*.test.mjs: 18 green. Whole suite: 198 tests, 197 pass; the one failure
  (tests/sim.rules.test.mjs "throw-off: team 0 starts from the centre") imports no UI file, the sim engineer was editing js/game/sim
  at that minute (rules.js, actions.js, motion.js), and it passed on a re-run two minutes later. Real game auto match at 844x390,
  667x375, 568x320 (touch) and 1280x720 (keyboard): console clean.
  Requests left: INTEGRATION hud.setCategory(session.options.category) in startMatch (autostart path), hud.clear() instead of recreating,
  optional await stylesReady(). Nothing left running.

## DELIVERY PASS "jeu" (Jan 1 2027 10:36 UTC): integration and interface now have ONE owner; the log of this pass is in
work/game/NOTES.md (section 'DELIVERY PASS "jeu"'). UI-side items: jeu-2 (touch controls visible only while useful),
jeu-6 ("?" glyph of the coaching tip under the emergency styles). Status there.
- (successor, last pass) interface items done, details in ../game/NOTES.md:
  jeu-2 touch controls on screen only while they do something (css/game.css, ui/touch.js, FALLBACK_CSS in ui/dom.js; tests
  ui.browser 'touch controls are on screen only while they do something...' and game.browser 'touch controls in the real game...').
  jeu-6 no bare "?" before the coaching tip with the emergency styles (FALLBACK_CSS `.mh-tip-i{display:none}`; ui.browser
  'a missing or late stylesheet...' now checks tipBadge and that no one-character mark is left bare in the HUD; picture
  ../game/jeu2/tip-emergency.png). Nothing in progress in the interface files.

### FINAL TOUCH-UP pass (successor of the game engineer), 19:10 UTC
- js/game/ui/hud-messages.js: EVT.SAVE banner now `awaitsRestart: !e.held, team: p.team`; EVT.RESTART within 1.5 s of it
  appends the throw as a chip instead of taking the banner over ("Arrêt ! | MUC | Renvoi"), team chip not repeated when it
  is the keeper's team. The session only hands EVT.SAVE on when the ball is kept out (see work/game/NOTES.md jeu-1).
- tests/ui.browser.test.mjs: new test 'a save keeps its banner when the referee gives the throw a moment later...'.
- jeu-4 (skip button bottom right): css/game.css .mh-skip + dom.js fallback + touch.js 300 ms guard are the predecessor's;
  judging and test in progress.

### 18:51 UTC successor: done
- hud-messages.js final: save banner awaitsRestart only outside the shoot-out. tests/ui.*.test.mjs 21/21.
- jeu-4 tests: tests/ui.browser.test.mjs '"Passer" sits in the bottom right corner at every size...' and
  tests/game.browser.test.mjs '"Passer" in the real game...'. CSS unchanged from the predecessor's (.mh-skip bottom right,
  safe areas through --mh-sr / --mh-sb, min-height 46 px; dom.js emergency styles the same corner; touch.js 300 ms guard).
