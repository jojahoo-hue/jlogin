# LOOK notes (players lit by the venue; owner for this job of body/materials.js, pipeline.js, venue/**)

## Status log (latest last)
- (10:50) start. Read SPEC 1/2/5.2/5.5/6/7, r188 notes, body/venue/game notes. Nothing changed in SITE yet.
- Tools here: overlay.mjs (static server, env OV=<dir> overlays files by relative path, e.g. OV=wip serves
  wip/js/game/render/pipeline.js in place of the live one), shot.mjs "<query>" w h prefix 'steps:name[:js]' ...
  (HUD=0 hides HUD; names starting with _ are not saved).
- Plan: iterate in wip/ (copies of the files I own), compare with live on the same frames, deploy to SITE when a batch is good.
- (10:55) orig/ = snapshot of every file I own as found (js/game/render/pipeline.js, venue/**, athlete/body/**, assets/athletes): OV=orig renders the BEFORE state on today's sim.
- Timeline F seed 2 demo (auto=1&demo=1&cat=F&seed=2&freeze=1&intro=0&governor=0): play from f=186; goal f=1164 (0-1) ; replay behindGoal f=1278..1632; goal f=2370; replay cornerStand f=2484..2820.
- (machine was rebooted during a pause; scratch + SITE intact, my files still identical to orig/ at 2027-01-01 02:31)
- DIAGNOSIS (measured with cu.js helpers: balls(), only(), irr()): linear irradiance on a white probe at 1.3 m in the
  sun zone (-10,-4): facing sun(+X) 16.0/8.3/3.9, facing TV camera (+Z) 3.0/2.1/1.8, -X 2.4/1.7/1.5, up 6.6/3.6/2.2,
  down 1.6/0.8/0.5, sea side(-Z) 9.9/5.4/3.0. Of the +Z value: env 1.97/1.29/1.04, 'bounce' dir light 0.71/0.55/0.39,
  hemisphere 0.31/0.29/0.35. So (1) the ambient on the camera side is almost all scene.environment, nearly the same in
  every direction and PINK-WARM like the sun: a sphere renders as a flat disc, no cool fill at all; (2) the grade
  (saturation 1.32 then per-channel S-curve) crushes channels: shaded dark skin displays (43,14,2) / (36,11,0), blue kit
  (5,63,114); (3) capsule people right behind the boards catch the eye in close-ups; (4) replay seat behindGoal at
  x=-20 looks into the sun: huge floor glare veil.
- PLAN: athlete-only light rig in the athlete shaders (scene env scaled down + directional lobes: cool sea/east sky,
  pale stand, warm floor bounce following a CPU-computed sun-patch map), values given by the venue through
  scene.userData.athleteLight (studio unaffected); grade: protect dark/saturated colours; skin spec + cloth weave/sheen;
  then background people; then glare.
- (02:50) WIP state (all in wip/, nothing deployed yet):
  - wip/js/game/render/venue/playerlight.js (NEW): rig in scene.userData.athleteLight = env scale 0.34, 4 lobes (east sky fill,
    sea side, stand, sun-side sky), floor bounce (shade + sun) with a 64x32 CPU sun-patch map (roof + west gable ray test, blurred).
    wip venue/index.js creates/disposes it.
  - wip/js/game/render/athlete/body/placelight.js (NEW): shared uniforms + GLSL (athletePlaceLight), applyPlaceLight(shader, soft),
    syncPlaceLight = material.onBeforeRender (reads scene.userData.athleteLight; neutral without a rig => studio unchanged).
  - wip materials.js: patchDirect() wrapper for Lambert + Standard; skin: dark-albedo lift (x1.55 max, not eyes), wrap on low too,
    Fresnel sheen mirroring the rig, output 16 % less pure before the grade (protects skin from the 1.32 saturation boost);
    kit: rest-pose drape folds (sines, bump via derivatives, std only), knit eyelets (uv, std only), wrap 0.3 + fuzz rim; hair: rig only.
  - wip pipeline.js grade: only change = S-curve toe eased in (smoothstep(0,0.14,c)) + max(0). Venue-only frames before/after
    look the same (RMSE ~1 %).
  - REJECTED: saturation protection inside the grade (vibrance-style): lawn and palms lost their green (they rely on the boost);
    then 'dark and pure only': kits went pale. Rig v1 (env 0.4, soft lobes 0.6-0.85, fuzz 0.5 with white): players washed out.
  - Tools: pair.sh <tag> (study frames F seed 2), std.sh <tag> (reference set: F match broadcast + replays, M 7 m, M match),
    venue.sh <tag> (venue-only look check), sbs.sh a b name [crop]; OV=orig gives BEFORE.
  - Penalties M seed 1 timeline: throw at f~360 (shooter), f~1296; keeper turns f 498-984.
- (02:50) DEPLOYED batch 1 to SITE (deploy.sh copies wip/ over live; orig/ has the originals): pipeline.js grade toe, venue/{index,court,crowd,playerlight}.js, body/{materials,placelight}.js. Baseline suite before deploy: 155/155.
- (02:55) Since 02:50: court.js sun streak clamp (directSpecular min vec3(2.6,2.1,1.5), reflection radiance min 3.4) and contact blob
  with a tight dark core; crowd.js rewritten: figures from tapered limbs (seated; standing loose + folded arms), vertex colour = part,
  instance attrs aSkin/aLegs, muted clothes, standing people darker (x0.62); rig cool lobes less blue (1.05,1.2,1.5)/(1.15,1.35,1.75);
  skin: no grey lift (x1.55 only), desat 10 %, sheen edge^5 x 0.22/0.16; cloth desaturation REMOVED (kits went pale/teal), fuzz 0.16.
  Studio viewer dev/body.html checked before/after: same (rig neutral), console clean.
  REMAINING: wait suite-1.log, game.browser test (full match low+high), budgets per tier, finals (final.sh), posters, StructuredOutput.
- (03:10) crowd.js: low tier gets lite figures (fewer sides, no hands/shoulder blob) and one standing pose: low venue tv 71 calls/61875 tris (orig 72/66123; budget 70/70000, calls were already over before me). Deployed.
- (03:12) FINALS DONE: final-avant-*/final-apres-* (diffusion, ralenti, ralenti-contre-jour, 7m; high 1280x720 + low 844x390) via final.sh;
  posters final-poster-{diffusion,ralenti,peaux,peaux-M}.png (1600x900, HUD off). suite-1.log (02:55, after my main deploy): 155/155.
  suite-2.log (03:08): 172/179, the 7 failures are sim/camera/governor tests ('0 replays for 0 goals', camera jerk, soak invariants)
  while other engineers were rewriting js/game/sim/*, camera.js, main.js (dozens of files touched 03:02-03:11). Not in my files.
  REMAINING: re-run tests/game.browser.test.mjs once things settle; StructuredOutput.
- (03:22) gb-3.log: the 2 whole-match tests still fail with '0 replays for 0 goals'; PROOF it is not mine: scan.mjs of the test match (seed 2, half=12, low) ends 0-0 at f=2124 with OV=orig (my original files) exactly as with live. Other 6 browser tests pass. No process left. Next: StructuredOutput.

## FINAL TOUCH-UP pass (decor-1 blown band on the floor, decor-2 look-only survey). Owner of venue/** + pipeline.js only.
- (start) BEFORE sources saved in reflet/avant-src/ (OV=reflet/avant-src with shot.mjs or reflet/seats.mjs renders the before state).
- decor-1 REPRODUCED (reflet/t0-sheet.png, low tier, camera at the seaLineHigh seat): the band is NOT the sun. It is the specular
  highlight of the 'bounce' DirectionalLight (sky.js, fill light standing for the pale stand, position (-6,9,30)) on the varnish,
  seen from the sea side looking at the stand. only(['sun','fill','env']) removes it entirely. It is clamped by the same
  min(directSpecular, (2.6,2.1,1.5)) as the sun streak, which at court exposure 0.5 is near white after AgX.
- PLAN: (1) court.js: lights without a shadow (fills) give no specular on the floor (patch of the directional loop of
  lights_fragment_begin, keyed on UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS); (2) check the real sun streak from seats that
  face west at court exposure, bound it if it is white too; (3) survey every seat both ends both tiers (reflet/seats.mjs),
  before/after sheets in reflet/; (4) test in tests/ ; (5) suite.
- court.js: floorLightsChunk() added (fill lights without shadow give no specular on the floor). t1-sheet.png: band gone on low. NEXT: survey after (reflet/ap/low, high), judge the true sun streak (behindAttack E, cornerStandHigh E, highSide E, lowSide W).
- SECOND TERM found (t2/t4/t5 sheets): from seats that look west or at a grazing angle (cornerStandHigh E, behindAttack E, highSide E)
  the floor goes white/pale because of the varnish gloss as a whole at court exposure 0.5: sun highlight clamp 2.6 -> 1.3 displayed,
  plus the mirror radiance (clamp 3.4) x Fresnel at grazing. Fix in court.js FRAGMENT_CONTACTS: directSpecular + indirectSpecular
  bounded in DISPLAYED units (x uExposure, uniform fed from renderer.toneMappingExposure in mesh.onBeforeRender): untouched below
  GLARE.knee, eased to GLARE.top, hue kept. Tried (0.3,0.62) still pale, (0.2,0.3) flat on broadcast; chosen (0.3,0.48).
  TEMP: mesh.userData.tune = uniforms in court.js (tuning hook used by cu.js glare()); REMOVE before finishing.
- TODO: std before/after (reflet/std.sh), seats survey after on low + high, intro/result, test in tests/, suite, remove TEMP hook.
- std.sh low + high done: reflet/cote-a-cote-{diffusion,ralenti,ralenti2,7m}-{low,high}.png (left before, right after): general picture unchanged (RMSE 0.07-0.6 %), pale columns gone. NEXT: probe.mjs numbers -> tests/venue.floor.test.mjs; surveys av/high ap/low ap/high; intro/result; remove TEMP hook; suite.
- tests/venue.floor.test.mjs written (6 tests, 51 s, green); TEMP hook removed from court.js. Running reflet/survey.log (av/high, ap/low, ap/high).
- scenes.sh (intro + result): low before/after done (reflet/av|ap/low-scenes.jpg, cote-a-cote-intro-resultat-low.png): floor no longer near white from low cameras. TODO: scenes high (after survey), read surveys, full suite, final notes.
- survey low AFTER read (reflet/ap/low-{E,W}-sheet-{a,m}.jpg): no white band or hole at any seat; streak golden. Seen, not mine: lowSide seat puts one huge body at the picture edge (camera.js). Waiting for high surveys (reflet/survey.done).
- surveys done, both tiers, 16 seats x 2 ends, first + middle frame: reflet/{av,ap}/{low,high}-{E,W}-sheet-{a,m}.jpg, rows in *-rows.json,
  key pairs in reflet/cote-a-cote-sieges-{low,high}.jpg (left before, right after). After: no white band or hole on the floor at
  any seat. The "blown" metric of seats.mjs is the same before and after: it counts the sky around the sun, not the floor.
  Frame-to-frame change > 10 % only at behindAttack(+High) E first frames = the replay camera swinging at the opening (camera.js, not mine).
- Full suite running -> reflet/suite-1.log. Then: scenes.sh high ap, short auto match console check, final notes.
- FINAL TOUCH-UP DONE. State: court.js is the only source file changed (pipeline.js, sky.js untouched); new test tests/venue.floor.test.mjs
  (6 tests: no highlight from the fill light, golden sun streak, broadcast not darker; low + high). Suite reflet/suite-1.log: 249/249.
  Pictures kept in reflet/: reproduction-bande-low.png (band before/after at the seaLineHigh seat), cote-a-cote-{diffusion,ralenti,
  ralenti2,7m}-{low,high}.png, cote-a-cote-sieges-{low,high}.jpg, cote-a-cote-intro-resultat-low.png, cote-a-cote-contre-jour-high.png,
  tiers-medium-ultra.png, surveys in av/ and ap/, scenes in ap/{low,high}-scenes.jpg. The tuning sheets t2..t5 were deleted by a
  careless clean-up (only t5-{c,e,f}.png left: bound candidates at three views); nothing else depends on them.
  Tools: reflet/seats.mjs (every replay seat, both ends), reflet/std.sh, reflet/scenes.sh, reflet/probe.mjs (numbers of the test,
  OV=reflet/avant-src for the before state). cu.js glare() no longer works (the tuning hook was removed from court.js).
  decor-2: nothing broken found in my files. Reported, not mine: lowSide seat with one huge body at the picture edge, and the
  replay camera swinging in its first frames at the behindAttack seats (camera.js).
  No process left running.
