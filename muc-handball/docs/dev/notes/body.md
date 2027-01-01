# BODY module: working notes (keep current)

## PASS 4 (fourth engineer): HOW THE ATHLETES ARE DOWNLOADED - FINISHED, read this block first

### State at the end of pass 4 (everything is LIVE in SITE, nothing half-deployed)
- Assets: the .bin and texture files are untouched (= ./wip8). New: manifest-f.json, manifest-m.json
  (what the game downloads: one category each); manifest.json rewritten (tiers, `bytes`). They are
  byte for byte what the bake tool writes now (checked: geometry-only bake of F into ./p4/bk).
- Runtime (work copy ./p4/js = live; before this pass: ./p4/orig/js and ./js-prev):
  assets.js  fetchBytes (AbortController, gives up after STALL_MS = 30 s without a byte, Errors that
             name the file, byte counts), planLevels, manifestName, loadAthleteData (waits for the
             manifest of the category, the rig and the level(s) of details 1 and 2; loadLater() fetches
             the level of detail 0)
  index.js   createBodyFactory: new OPTIONAL options onProgress(loaded, total), stallMs, signal,
             closeUpPatience; factory.closeUps (Promise<boolean>), factory.info.closeUps ('loading' |
             'ready' | 'failed'), info.degraded, info.bytes. Textures are fetched with the geometry,
             through fetchBytes + blob URL. Bodies build the levels that are there; a level that
             arrives later is built the first time the body shows it (its meshes copy layers / shadow
             flags of the first level: world.js enables the reflection layer on every mesh).
  plain.js   NEW: stand-ins for a skin, hair atlas or scalp mask that failed.
  kit.js     KIT_FONT_FALLBACK exported (the number font is waited for 1.5 s at most once the rest is in).
  studio.js  viewer waits for factory.closeUps unless &lazy=1; &stall=ms &patience=ms; window.__draw.
- Bake tool: manifest.py NEW (TIERS, SKIN_SIZE, sizes, writes the three manifests; CLI
  `python3 manifest.py <folder>`), bake.py imports it, README updated (tiers table, what is downloaded
  when, failures).
- Tests: tests/body.assets.test.mjs (tiers list no unused level, slim manifests, budgets before the
  match / in all), tests/body.loader.test.mjs NEW (Node, real HTTP server: plan, bytes, 404, stall,
  abort, only the files of the category), tests/body.render.test.mjs (+4: late close-up level, patience,
  textures that fail or stall, geometry that fails). BODY: 35 tests.
- Rules of the close-up level: detail 0 shows the level of detail 1 until the close-up level is there;
  then a body takes it when it next goes from another detail to 0 (world.js does that at every new
  close-up, and whenever an athlete leaves and re-enters the near set); a body that stays at detail 0
  keeps its mesh for closeUpPatience (8 s), then changes at its next matrix update.
- Numbers (one match, women, through dev/game.html; before -> after): athlete bytes the match waits
  for: low 1,012,253 -> 551,041; medium 3,060,843 -> 688,683; high 3,648,790 -> 1,276,630 (men, medium:
  3,341,749 -> 682,464). Athlete requests before the start 8/9/9 -> 7/7/7, one more afterwards
  (370,900 / 2,048,590 / 2,048,590 bytes; men medium 2,341,814). Total: low 1,012,253 -> 921,941,
  medium 3,060,843 -> 2,737,273, high 3,648,790 -> 3,325,220. Page open -> match started at 1.6 Mbps,
  150 ms, medium, cold: 41.6 s -> 30.0 s. Replay triangles per athlete unchanged (26,117 to 32,695 on
  medium and high, 3,152 to 4,160 on low). Building the close-up level of one body on demand: 6 to
  16 ms here (4 bodies at the first replay on medium, 8 on high).
- Team change (body-4): node p4/team.mjs medium [slow]. The loader fetches nothing of the other
  category (manifest included). Who preloads: js/game/main.js preload() -> rememberedCategory() = 'F'
  on a first visit (not on a metered connection). Choosing the men after that: before, 3.06 MB of
  women's files were wasted; now 0.69 MB (what the match waits for), and the women's close-up level is
  cancelled if it is still on its way (net::ERR_ABORTED on f-l0.bin in a network log = that, by design).
- Scripts of this pass (./p4): net.mjs (bytes before / after the start, --hold, --replay, --kbps),
  team.mjs, match.mjs (whole automatic match, console), hitch.mjs, shotreplay.mjs, v.mjs (viewer with
  files answered 404), mkstage.sh (./p4/stage: SITE as symlinks + ./p4/js + ./p4/wip + ./p4/tests, to
  run tests before a deploy). Measurements: before-*.json, live-hold-*.json. Pictures: fb-all.png and
  sh-all.png (plain textures), replay-medium.png.
- Not done / for others: see the report (onProgress and signal are not wired by athlete/index.js and
  world.js; dev/athlete.html?detail=0 should wait for factory.bodies.closeUps).

### Log (latest first)
- [p4-4] 08:35 after the deploy: the background level now starts one task after the factory is ready
  (a factory disposed of at once asks for nothing); test of the late level made independent of timing
  (it failed once under load: it asserted the intercepted request too early, and a 2.5 s patience could
  elapse between two Playwright calls). Whole suite at 08:20: 211 tests, 210 pass; the red one ("result
  screen") was `holdReachSide is not defined` in js/game/sim/index.js, being edited by its owner, green
  when run again at 08:30. Final whole-suite run 08:37-08:43 (p4/live-suite-2.log): 215 tests, 214
  pass; the red one is tests/anim.demos.test.mjs "blocking and saving limbs are where the simulation
  has its colliders" (gkSaveLow F/R: footL 12.7 cm from its collider). NOT ours: it fails identically
  on a tree with the BODY runtime and manifest of before this pass (p4/mkstage-orig.sh, run with
  NODE_OPTIONS="--preserve-symlinks --preserve-symlinks-main"), and anim/animator.js, settle.js,
  upper.js and sim/keeper.js were edited by their owners between 08:21 and 08:39.
  Also measured: the model transform now comes from the gameplay level (the same body whether the
  close-up level is there or not): the close-up mesh stands up to 3.2 mm off the floor (node p4/xf.mjs);
  before, it was the gameplay mesh that had this error. No process left running.
- [p4-3] 08:09 DEPLOYED (manifests, runtime via ../deployjs.sh p4/js, tests, dev/body.html, README).
  To ROLL BACK: cp p4/orig/manifest.json SITE/assets/athletes/ ; rm SITE/assets/athletes/manifest-?.json ;
  cp p4/orig/js/*.js SITE/js/game/render/athlete/body/ ; rm .../body/plain.js ;
  cp p4/orig/body.*.test.mjs SITE/tests/ ; rm SITE/tests/body.loader.test.mjs ; cp p4/orig/body.html SITE/dev/ ;
  cp p4/orig/bake.py p4/orig/README.md SITE/tools/athlete-bake/ ; rm SITE/tools/athlete-bake/manifest.py.
- [p4-2] work copies written and tested on the stage before touching the site.
- [p4-0] started: read notes, reports, code.

## PASS 3 (third engineer): HEADS + KIT FINISH - FINISHED, read this block first

### State at the end of pass 3
- Live assets SITE/assets/athletes = ./wip8 = a COMPLETE bake of the tool as it stands (8.0 MB on disk).
  Live runtime = ./js6. Nothing is half-deployed. Previous assets: ./wip7 (before the reduced-level
  faces), ./wip5 (before the new locks, collar, hems). Runtime before pass 3: ./js-live-0940.
- Tools of this folder: sheet.mjs (head sheets), shots.mjs (viewer pages), gshot.mjs (game frames),
  alphatest.mjs (magenta page: finds canvas alpha leaks), perf.mjs, fullbake.sh <dir>, rebake8.sh
  (geometry only), deploy.sh <dir>, deployjs.sh <dir>. JS=<dir> / WIP=<dir> in front of sheet.mjs and
  shots.mjs render a scratch runtime / bake without touching the site.
- Facts measured on the final state (headless Chromium, software GL):
  creation of 14 athletes 153-162 ms (high, medium), 49-56 ms (low); finalizePose for 14: 0.06-0.07 ms;
  3 meshes = 3 draw calls per athlete at every level; triangles per athlete: level 0 25,980-33,942,
  level 1 5,591-7,628, level 2 2,990-4,234, level 3 1,719-2,433 (test limits 35,000 / 9,000 / 4,600 /
  2,700); download for one match: high F 3.48, M 3.75 MB; medium 2.92 / 3.19; low 0.97 / 0.95 MB.
  Console clean on every render of the viewer and of the game on low, medium and high.
- Final images (this folder, all re-rendered from the final state): final-face-F.png, final-face-M.png
  (every hairstyle, dark and light skin, front / three-quarter / profile / back, 250 px heads),
  final-closeup.png (the 14 viewer faces, 420 px), final-face-120px.png (heads at 120 px, level 1 on
  high then level 2 on medium), final-tiers.png (one woman and one man at levels 0, 1, 2, 3),
  final-lineup-F.png, final-lineup-M.png, final-body-F.png, final-body-M.png, final-pose.png,
  final-pose-F.png, final-150px.png (medium and low tiers), final-hands-feet.png. In the game:
  g/m-all.png, g/f2-all.png (high tier close-ups and a replay), g/tiers2.png (medium), v/g-m-faces.png.
  The pass 2 set is kept in ./final-old/.

- Tests at the end (10:47): BODY 23/23 (new test per category in tests/body.assets.test.mjs: every level
  keeps every eyebrow shape, at least 16 triangles). Whole suite at 10:45, before that test: 152/153: the red one is tests/game.camera.test.mjs
  "broadcast camera through a whole match, desktop 1280x720" (camera jerk 0.83 m in one tick). It fails
  alone too, imports only camera.js, session.js and sim/*: not ours (sim/keeper.js, team.js, handling.js
  changed at 10:25-10:28). The three failures of the 10:10 run (anim.demos, anim.match, sim.soak) are
  green again. Logs: test-all-2.log, test-all-3.log.
- Red window caused by this pass: 10:02 to 10:04, test "textures and licence are present", because a
  geometry-only bake had rewritten the licence with a partial source list. bake.py now keeps the licence
  on a partial bake; only a complete bake writes it.

### For the colleague who lights the players in the venue (what the heads showed in the game)
Seen on game frames (auto=1&demo=1, high tier, fixed close-up camera 2.5 m from a player, t = 6 to 13 s):
1. Shaded side of a face is flat and bluish: it only gets the hemisphere/ambient term, so the nose, the
   eye sockets and the jaw have no modelling when the sun is behind the player (g/m-all.png frames 1 and
   6, g/f2-all.png frame 4). A weak warm bounce from the floor (the court is a large bright orange
   surface under a low sun) or a soft fill on the camera side would give the faces volume. In the viewer
   (&light=back) the same heads keep their shape because the studio has a fill light.
2. Dark skin in shade drops to almost black next to the bright floor and the sky (g/m-all.png frame 6):
   the tone mapping is tuned for the court. Dark faces need more fill than light ones to stay readable.
3. Light skin in full sun: fine in the game frames I took (v/g-m-faces.png, last face), but in the
   viewer's sun (studio.js, &light=sun) it is close to clipping and the features wash out
   (final-face-F.png, light columns). There is little headroom: if the key light gets stronger, check a
   light-skinned face in full sun first.
4. Near-black hair turns warm brown in the sun (measured afro about (49, 31, 15) sRGB): correct for that
   light, but it means black hair never reads black in this venue. The hair shader adds a rim term
   (x1.6) and wrap light (x0.55): if the key light gets stronger, look at afros and buns first, they
   sparkle when the curl relief gets a hard light (I rejected relief 0.5 for that reason).
5. Eyes: the eyeballs now take 58 % of the indirect diffuse and 30 % of the indirect specular
   (materials.js, athleteEye). Before that the whites glowed cold in shaded faces. If the ambient level
   changes a lot, re-check eyes in a shaded face (they must stay a little darker than light skin and
   clearly lighter than dark skin).
6. Hair is alpha-to-coverage on medium and up and masks the alpha channel of the target while it draws
   (index.js, keepTargetAlpha). If the players get drawn into a render target whose alpha is used later
   (bloom mask, depth of field), hair pixels keep the alpha that was there before: tell BODY.
7. Against a bright background (sky, sun glare) afro and cropped hair show a dark frizzy fringe: that is
   the intended silhouette, but with bloom it can look like a halo. The sun glare frame (g/m-all.png
   frame 1) washes the whole head: nothing a head can fix.
8. Shadows (not measured, only looked at): I saw no shadow cast by the nose or the brow ridge on a face
   in the game frames; the heads rely on the lid shadow painted in the eye texture and on the wrap term
   of the skin. If the shadow bias or resolution changes, look at the collar band (it sits about 1 cm
   off the neck) and under the chin first.

### What is left (honest list)
- Level 2 and 3 faces are now faces (eyebrows, lids, mouth) but the men keep slightly parted lips at
  levels 1 and 2 (v/lip-compare.png) and level 3 is a 2.4k triangle athlete: fine in play, rough in a
  low-tier close-up. The real remedy is in the game (world.js): use detail 0 for the few athletes of a
  close-up on medium (level 0 is already downloaded there) and detail 0 on low (level 2).
- Afro on the low tier (hard alpha test, few layers): a few light pixels show through the shell at the
  silhouette. Slick hair at level 2: the layer ends show as a comb pattern behind the ear.
- Eyebrow shape 4 on women is still a fairly strong brow at 250 px; shapes 2, 3, 5 are unused for women.
- Kit: in a deep lunge the thigh comes through the front of the shorts at the hip crease (older than
  this pass); women keep one small kink of the neckline on the far shoulder seen from above.
- The colour mask hook (index.js) assumes three.js restores nothing itself: it sets the mask back in
  onAfterRender. If a future three.js caches gl.colorMask differently, check alphatest.mjs.

### Log
Brief: hair (new geometry: shells / cards / tubes), eyes (lids, shadow, whites), eyebrows (variety for
women), kit finish (collar edge, sock tops, shorts hem). API, 53 bones, rest pose, helpers, finalizePose
must NOT change. Bake into a scratch folder (never straight into SITE), swap with deploy.sh at the end of
each finished step, suite green at all times.
Log (latest first):
- [p3-8] 10:37 DEPLOYED (assets = ./wip8 = complete bake of the tool as it is now; BODY tests 21/21).
  Found in the game (world.js, not ours): detail 0 is only used on high/ultra in close-ups; MEDIUM always
  shows detail 1 = level 2 and LOW detail 2 = level 3, close-ups included. Level 2 had no eyebrows and its
  lids were decimated open (staring eyes, white rim, mouth ajar); level 3 the same with a gaping mouth:
  that is what a phone shows in every close-up (v/lod-faces.png before, v/lod-faces-e.png after).
  Fix in bake.py: BUDGET skin level 2 1700 -> 1950, brows [192, 96, 48, 24] (were [192, 96, 0, 0]),
  FACE_FEATURES = {'orbicularis': 8, 'oris': 24}: the eyelid and lip vertices (weights of those facial
  bones in default_weights.mhw) are dearer to the decimator. Lip gain compared on the men
  (v/lip-compare.png, rows 0 / 8 / 24): 0 keeps levels 1-2 calmest but level 3 gapes, 24 closes level 3
  and gives levels 1-2 slightly parted lips; women are better with protection at every level. Kept 24.
  Also deployed in this entry: eye occlusion in materials.js (10:06), BROWS_F = [0, 4, 0, 4, 0] in look.js
  (10:17; shapes 2, 3, 5 are off for women: block, hooked inner end, anger), README of the tool.
  Whole suite at 10:10: 150/153, the three red ones are not ours (anim.demos elbow range, anim.match palm
  distance, sim.soak restart) and their files were being edited at that minute (anim/*.js, sim/*.js,
  tests/anim.demos.test.mjs).
- [p3-7] (10:04) ASSETS wip6 + runtime js6 DEPLOYED (./deploy.sh wip6, ./deployjs.sh js6), BODY 21/21.
  !! The suite was RED for about 2 minutes (10:02-10:04): a --no-textures bake rewrote the licence
  file with only the sources it had read (no skins, brows, lashes). Restored from wip5; bake.py now
  keeps the licence file on any partial bake (--only / --no-textures). A COMPLETE bake is still to
  be run before the end (./fullbake.sh wip7) to regenerate everything from the final tool.
  Kit (garments.py): (1) collar = level band at the top of each jersey panel (COLLAR_V 0.985, v =
  true distance to the neckline), painted by kit.js as a rect (guides.collarV): one width all round,
  no step at the shoulder seam; (2) neckline vertices cut along their mesh edges (they were moved
  straight down the plane normal, into the shoulders); offset along smoothed normals + 4.5 mm more
  at the neckline; (3) shorts lining ends 15 mm inside the thigh (HEM_RETURN_DEPTH), was 3 mm: the
  ragged hem line is gone in every sport pose (h1/kit-f.png -> h4/kit-a.png). Collar: h4/collar-f.png.
  LEFT: one small kink of the collar on the women's far shoulder seen from above; in a deep lunge
  the thigh comes through the front of the shorts at the hip crease (light sliver, v/kit-a-z.png).
- [p3-6] (09:51) RUNTIME DEPLOYED AGAIN (./deployjs.sh js6, BODY tests 21/21):
  * FOUND: three.js r188 always creates the drawing buffer WITH alpha; a material with alphaToCoverage
    writes its fragment alpha there, so the PAGE showed through every partially covered hair pixel
    (2065 magenta pixels on a two-head sheet with a magenta page). That was most of the "salt" speckle
    of the curls and the light line along hairlines. FIX in index.js: the hair mesh masks the alpha
    channel during its draw (onBeforeRender / onAfterRender, gl.colorMask). Test: alphatest.mjs.
  * slick hair (bun, ponytail): every layer ends on the same line (was: sparse slivers of the upper
    layer = light scratches), hairline follows the scalp mask with a feathered coverage ramp (own
    alphatest code, athleteHairSoft), streaked highlights (athleteHairStreak), strand relief.
    Before/after: h3/k0.png -> h3/k4.png (v/k01.png, v/k4z.png).
  * look.js: BROWS_F = [0,3,0,2,3,0], scalp cover 0.97 under locks.
  REJECTED: hairline cut by the strand pattern (comb teeth / drips), hard cut at mask 0.3 (cap edge).
- [p3-5] STEP 2 IN PROGRESS (locks) + brows. LIVE tool files edited: hairstyles.py (Builder.add(level=),
  part.lods, build_locks rebuilt: 152 seeds on a golden spiral, 6 segments, lie on the skull then
  hang, forehead swept to the temples, LOCK_LEVELS = share/points/sides/thickness per level), bake.py
  (uses p.lods when a part brings its own levels), parts.py (Part.lods). Baked into ./wip6 with
  ./rebake6.sh M (geometry only); NOT yet deployed (live assets = wip5). Locks triangles per level:
  6695 / 1113 / 465 / 270. Renders h3/l1.png (first try: too long, parting showed the scalp),
  h3/l2.png (kept), v/l3.png (levels 1, 2). js6/look.js (NOT yet deployed): scalp cover 0.97 under
  locks, BROWS_F = [0,3,0,2,3,0] (shapes 4 and 5 read as anger on women), shape 2 thinned for women.
  TO DO NEXT: kit hem/collar (garments.py), slick hair, full bake of wip6 (F too), deploy, tests.
- [p3-4] STEP 1 DEPLOYED (runtime only: ./deployjs.sh js6; previous live runtime in ./js-prev and
  ./js-live-0940; BODY tests 21/21). hairtex.js now makes TWO patterns: curls (R dome height of coiled
  clumps, G tone, BA slope) and lines (R strands, G strand locks, B plait, A grain); CURL_CELLS 10 (was
  20: clumps of 4-9 mm instead of 2-4 mm), jitter + warp so that no grid shows. materials.js: the
  slope bends the shading normal (each clump has a lit and a shaded side), projection axes turned 20
  degrees, wrap + rim light for hair, tone by clump height, gloss of curls 0.2, alphaToCoverage on
  medium too, locks read the curl pattern on their own uv (mode 6). look.js/build.js/index.js: shaved
  head = scalp at strength 0.5 (scalpAlpha), cover 0.36 (was a matt cap at 0.58).
  Before/after: h3/F-dark-sun.png vs h3/s2-F-dark.png, h3/M-light-sun.png vs h3/s2-M-light.png.
  REJECTED: relief 0.5 and tone range 0.52..1.12 (pixel sparkle at 250 px).
- [p3-3] (09:40, second session of pass 3, the first one was cut at 06:14 without updating this file)
  FOUND: suite RED for 3 hours (tests/body.assets.test.mjs already expected the new hair layout, the
  assets were still the old ones). DONE: ./deploy.sh wip5 (the last full bake of the cut session: new
  hair, eye/lash/brow/kit changes of p3-2) + test fixed (tubes have no `layers`). BODY tests 21/21 green.
  LIVE NOW = wip5. Old pass-2 assets: ./deployed-prev (and a copy in ./deployed-prev-pass2).
  Renders of the live state: h3/*.png. Next: re-rank what hurts (see p3-2 for what already exists).
  TOOLS (new): overlay.mjs = static server on SITE with overlays from this folder: env JS=<dir> replaces
  SITE/js/game/render/athlete/body/, env WIP=<dir> replaces SITE/assets/athletes/. Used by sheet.mjs
  (contact sheet), shots.mjs (viewer pages, montage) and gshot.mjs (dev/game.html through __game).
  So I work in ./js6 (copy of the live runtime) + ./wip6 (copy of wip5) and never edit the live runtime
  until a step is validated:  JS=js6 WIP=wip6 node sheet.mjs out.png "sheet=heads&cat=F&px=250&..."
  RANKING at 250 px under &light=sun (h3/*-sun.png, zooms in v/z-*.png):
   1 men's locks = thin smooth sticks crossing each other, skin visible between them
   2 curls (afro, crops, bun, tail) = one-pixel salt-and-pepper speckle: clumps of 2-4 px, top layers
     reduced to dots (cone profile), strong tone step between layers
   3 slick hair = dashes of highlight (1 px strands, noisy highlight shift), comb-teeth hairline
   4 shaved head = tinted matt swim cap   5 shorts hem ragged edge (h1/kit-f.png), collar notch on the
     shoulder   6 women's eyebrows heavy / angular on light skin   7 eyes: fine at 250 px, check at 500
  PLAN: step 1 (JS only) new patterns + bump + rim light + shaved; step 2 locks rebuilt (bake, explicit
  LODs); step 3 slick; step 4 kit hem/collar; step 5 brows; step 6 game checks, facts, README, finals.
- [p3-2] (reconstructed from the code and h1/, h2/ images; done between 05:43 and 06:14)
  eyes (h1/eyes-*), eyebrows (h1/brows-*: 6 shapes, look.js BROWS_F / BROWS_M + browThin), kit finish
  (h1/kit-a..f: collar, sock tops, hem), LOD checks (h2/lod*). Full bake = ./wip5 (fullbake.sh wip5).
- [p3-1] HAIR REBUILT (bake in ./wip3, later wip4/wip5; runtime compatible with the old assets). Design:
  * bake hairstyles.py: no MakeHuman hair mesh any more. Scalp shells = the scalp patch of the skin mesh
    (keeps skin uv -> the hair shader reads the same scalp mask as the skin) + per-vertex extrusion vector
    (part.ext); the RUNTIME extrudes `hair.layers` layers per level (build.js buildGeometry(..., hair=true)).
    Curl volumes (bun, tail) = small core meshes + ext. Tubes: cornrows (plait), locks. Per part JSON
    `hair: {mode, curl, layers, hmax}`, arrays edge (u8), huv (u16 x2, pattern uv / 64), ext (i16 x3).
    manifest.categories[c].hair[style] is now a LIST of part names (look.hairParts).
  * runtime: hairtex.js = tiling pattern generated in JS (R curl height, G tone, B strands, A plait);
    materials.js createHairMaterial(map, scalpMap, pattern, quality, manifest.hair): attribute hairFx
    (x layer level, y thinning, z mode*32, w curl size), hairUv; modes 0 card, 1 curls+scalp mask,
    2 curls free, 3 strands+mask, 4 strands, 5 plait, 6 lock. Curl pattern projected from the rest
    position (main axis of the rest normal, textureGrad). Kajiya-Kay highlight for modes 3..5.
    Shadows: mesh.customDepthMaterial = material.userData.depthMaterial (same coverage function).
  * tools here: sheet.mjs (contact sheet of heads in one page: dev/body.html?sheet=heads&cat=&px=&styles=
    &skins=&hairColors=&yaws=&detail=&light=sun|back), rebake3.sh M|F|both (geometry into ./wip3),
    WIP=wip3 node sheet.mjs out.png "query". Before: h0/*.png. After: h1/*.png.
  * TODO hair: LOD 1/2 check at 120 px, light skin + brown hair, sun light, tests (triangle count must
    use tris * layers), atlas shrink (MH hair tiles are gone), licence text, README.
- [p3-0] Read everything. Baseline renders of the heads as found go to ./h0/ (viewer got &hair= &skin=
  &hairColor= overrides, JS only).

## STATE AT HAND-OVER (takeover finished) - read this first

Everything below is LIVE in SITE (assets + runtime + tests). Whole suite: 143 tests pass (21 of them BODY).

### What the animation engineer needs to know
- Unchanged: createBodyFactory, factory.create(entry) -> { object3d, bones, root, rest, metrics, setDetail,
  dispose }, the 53 bone names, hierarchy, rest pose (bind pose: A pose, fingers straight, forearms bent
  about 47 degrees forwards, feet 2.7 degrees toe-out).
- New, optional: body.finalizePose(). Call once per frame after writing the 53 bones. It poses 18 helper
  bones that are NOT in body.bones (half-way shoulder and hip, twist spread along the arm, hanging sleeves
  and shorts). Cost: about 0.06 to 0.13 ms for 14 athletes (headless Chromium, software GL machine).
  If nobody calls it, object3d.updateMatrixWorld (wrapped) does the same work at render time, so a missing
  call costs nothing visible. Only object3d.updateWorldMatrix(true, true) bypasses it.
- Cloth gravity is world -Y seen through object3d.quaternion and the trunk bones; a rotated PARENT of
  object3d is ignored (keep athletes as direct children of an untilted group).
- Arms overhead look best when clavicle_l/r also lift about 25 degrees (poses.js does it in block/star).
- Fingers: js/game/render/athlete/body/hands.js -> CURLS (open, relaxed, spread, grip, wrap, fist),
  curlFingers(body, 'l'|'r', curl), handFrame(body, side) -> { palm, across, along, centre, grip(radius) }
  gives the ball centre for a radius. Tested with the real balls (0.094 m M, 0.0875 m F) and with a
  0.058 m sphere. NOTE: "58" in the brief is the circumference in cm, not a radius.
- Feet splaying in the lunge was the VIEWER pose (22 degrees of yaw), not the rig.

### Facts measured on the live assets
- Folder 8.91 MiB (budget 12). One match, one category: F 4.42 / M 3.87 MiB on high and ultra, 3.72 / 3.27
  on medium (budget 6), 1.35 / 1.21 on low (budget 2.5).
- Triangles per athlete: detail 0 24.5k to 31.6k; detail 1 5.1k to 7.4k (high), 3.1k to 3.9k (medium);
  detail 2 1.7k to 2.4k. Low tier: 2.6k to 3.9k, then 1.7k to 2.4k.
- 3 draw calls per athlete at every level (skin+eyes, kit, hair+brows+lashes), 6 with the shadow pass.
- 14 athletes created in about 130 ms on high, 60 ms on low (after the assets are loaded).
- Console clean (no error, no three.js warning) in every render and in the browser tests.
- Full bake: 90 s for both categories. Geometry only: 15 to 18 s per category.

### Defects found, ranked, and what happened to them
1. Kit as a stiff shell when arms go up (web under the arm, epaulette shoulders, flared sleeve ring):
   FIXED with helper bones + cloth helpers + tighter sleeve. Remaining: sleeve corners stick out a little in
   the block pose; star jump still shows a stretched web under the arm (reads as cloth).
2. Shorts opening into stiff flaps in the lunge, side panel sticking out: MUCH REDUCED (cloth helper closes
   the tube and hangs it). Remaining: with the knee raised high (step pose) the hem is still an open tube
   and its dark inside shows. Needs real cloth shaping per pose (corrective shapes), not more tuning.
3. Painted hair cap with stair-step hairline, dark line around the ears: FIXED (soft mask ramp + noise
   threshold + grain in the skin shader, painted hair around the ears cleaned). Still no volume: a short
   crop is tinted skin. A shell mesh would be the next step.
4. Eyebrows as pencil lines; women frowning: FIXED (strokes grown and blurred in the atlas; the arched
   variant is not used for women any more, so all women share one eyebrow shape).
5. Glassy, staring eyes: FIXED (darker sclera, upper-lid shadow, smaller catchlight, rougher surface).
   Light-skinned women now have slightly grey eye whites.
6. Afro as wicker cards: IMPROVED (flat tone, dense alpha): reads as a dense mass, but square patches of
   the source texture are still visible in close-up. Men's locks are stiff sticks, women's cornrows are
   blocky on top. These three hairstyles are the weakest thing left in a face close-up.
7. Fingers stiff: rest pose stays straight (bind pose is frozen by the contract); curls and grip work with
   the existing weights through hands.js. The animation must apply a curl, the body does not do it alone.
8. Women's jersey: collar edge is wide and blurry in close-up, shoulders a little puffy, sleeve balloons on
   the arm swung forwards in the sprint pose. Goalkeeper kit has no cloth helpers (it follows the skin):
   fine in the star jump, slightly baggy at the hips for women. NOT FIXED.
9. Sock tops are hard flared rings in close-up. NOT FIXED (minor).

### Final images (this folder)
final-face-M.png, final-face-F.png, final-body-M.png, final-body-F.png (front, side, back, three-quarter,
goalkeeper), final-lineup-M.png, final-lineup-F.png, final-pose.png, final-pose-F.png (cock, block, over or
throw, lunge, sprint, goalkeeper star), final-150px.png (medium and low tiers, details 1 and 2),
final-hands-feet.png. Before/after material: r0/ (as found) and r1/ (during the fixes).

### Tools in this folder
shots.mjs (grid renders through dev/body.html; WIP=wip uses ./wip instead of the live assets), rebake.sh,
fullbake.sh <dir>, deploy.sh <dir> (directory swap; previous assets kept in ./deployed-prev), perf.mjs
<quality> <cat> (creation time, finalizePose cost, triangles).

## TAKEOVER (second engineer) - log, latest first
- [takeover 2] HELPER BONES DEPLOYED (assets + runtime live, body tests green). What exists:
  * bake: tools/athlete-bake/helpers.py (18 helper bones, 9 per side, listed in manifest.helpers as
    {name,parent,at}; weights: expand() inserts a half-way bone at shoulder and hip, spreads the twist along
    upper arm / forearm / thigh, and hangs short sleeves and shorts legs from cloth helpers). Skin indices
    now go up to 53+18. Part.bone_wx = expanded weights (bone_w stays 53 wide for the other bake steps).
  * runtime: js/.../body/helpers.js createHelpers() -> update(); index.js exposes body.finalizePose().
    body.bones / body.rest still hold exactly the 53 game bones; helpers are extra children in the bone tree.
    SAFETY NET: object3d.updateMatrixWorld is wrapped, so helpers refresh at every render even if nobody
    calls finalizePose(); finalizePose() just does it early and the next automatic refresh is skipped.
  * finalizePose() does: h_shoulder/h_hip = half swing of upper arm / thigh; h_upperarm_sw / h_thigh_sw =
    swing without twist; h_upperarm_tw = half twist; h_elbow = elbow bend without forearm twist; h_wrist =
    60 % of the hand twist about the forearm; h_sleeve / h_short = cloth tube: hangs under gravity (shift
    across the limb), sides close in, underside drops (matrix written directly, matrixAutoUpdate false),
    slides towards the joint when the limb is raised (sleeve 4.5 cm, shorts 3 cm). Gravity is world -Y
    seen through object3d.quaternion and the trunk bones (a tilted PARENT of object3d is ignored).
  * garments: SLEEVE_SHORT 0.56, sleeve ease 0.85-1.5 cm (no flare), arm skin kept from s_arm 0.26 and
    thigh skin from hem-0.19 (per category), their open ends tucked in towards the limb axis (parts.py).
  * scripts here: rebake.sh M|F|both (geometry only, into ./wip, 15 s per category), fullbake.sh <dir>,
    deploy.sh <dir> (directory swap into SITE/assets/athletes, previous one kept in ./deployed-prev),
    WIP=wip node shots.mjs ... renders the viewer against ./wip instead of the live assets.
  * Results: r1/*.png (after) vs r0/*.png (before). Block / over / star / lunge / step read much better.
- [takeover 3] Faces: textures.py (scalp_field soft ramp + clean ring, prepare_eye, HAIR_TONE, BROW_GROW),
  materials.js (athleteNoise, grain, eye roughness 0.16), look.js (brow choice). Tests: helper manifest test in
  body.assets, finalizePose browser test in body.render. README and dev/body.html header updated.
- [takeover 1] Read SPEC, old notes, code. Baseline renders in r0/ (my own, before any fix).
  Added to the viewer (JS only, no asset change): poses cock, over, block, star, split, step, sprint, grip
  (poses.js), finger curls (hands.js: CURLS, curlFingers, handFrame), framing on the posed bones
  (&region=all|upper|lower|head), a ball in the gripping hand, view=top. shots.mjs (this folder) renders
  several viewer URLs with ONE browser and montages them: node shots.mjs out.png W H COLSxROWS "q1" "q2"...
- PLAN (ranked): 1 raised arms (jersey web, boxy shoulders, flared sleeves) -> helper bones driven by
  body.finalizePose() + re-weighting in the bake; 2 shorts in lunge; 3 faces (hairline cap, brows, eyes,
  afro); 4 hands; 5 feet (rest foot direction is 2.7 deg toe-out: the splay of the old lunge image was the
  viewer pose, abs yaw 22 deg, now 14); 6 tests/README/finals.
- RULES I follow: bake into a scratch folder (wip*/), move into SITE/assets/athletes at the end; the
  runtime must keep working with the OLD assets until then (manifest.helpers optional).
- bake-orig/ = copy of the bake tool as I found it.

## Status (latest first)
- END-TO-END WORKS for F and M: bake -> SITE/assets/athletes (10.1 MB) -> runtime -> dev/body.html.
  Zero console warnings so far. 3 draw calls per athlete. Triangles per athlete: detail 0 = 25-29k,
  detail 1 = 7.4k (high/ultra), 3.9k (medium), 2.4k (low), detail 2 = 2.4k.
- Left to do (in order): tests (tests/body.*.test.mjs), README.md (fr) in tools/athlete-bake, final
  images final-*.png in this folder, code tidy (parts.py uses __import__('rig')), last visual review
  (male faces close-up, hands), measure create() time for 14 athletes, check budgets in the test.

## How to run
- Bake (40 s for both categories):  ./bake.sh            (this folder; writes SITE/assets/athletes)
                                    ./bake.sh --only F   (one category; keeps the other in the manifest)
- Screenshots: ./shots.sh out.png W H COLSxROWS "query1" "query2" ...   (montage of dev/body.html views)
- Viewer: /dev/body.html?cat=F|M&id=0..13&detail=0|1|2&view=front|side|back|three|face|hands|feet
          &pose=rest|a|throw|lunge  | ?lineup=1 ; extras: quality, seed, yaw, pitch, zoom, ui=0
- window.__stats = {triangles, calls, athletes, perAthlete}; window.__factory.info.kitCanvases (atlas canvases)

## Design (what exists)
- tools/athlete-bake/: mh.py (parsers), shapes.py (reference athlete per category + 100 morph axes:
  macro muscle/weight/mixed/tall, 8 body controls, 41 face controls), rig.py (53 bones from the default
  rig), regions.py (limb coordinates, hems), parts.py (skin, eyes, bound MH meshes), garments.py (kit
  from helper-tights: cut, Catmull-Clark x1, radial offsets, draped jersey), hairstyles.py (MH ponytail /
  afro / short04 + built cornrow braids, locks, bun, fade), decimate.py (QEM), textures.py (skin dark +
  light variants with the eye texture packed in, hair atlas with a procedural tile), pack.py, provenance.py
  (LICENSE-MakeHuman-CC0.md), bake.py.
- Assets: manifest.json, {f,m}-l{0..3}.bin, {f,m}-rig.bin, skin-{f,m}-{dark,light}-{2048,1024}.jpg, hair.webp.
- Runtime js/game/render/athlete/body/: index.js (factory), assets.js (decode, morph), look.js (roster entry
  -> axis weights, tints), build.js (geometry, skeleton with identity rest rotations), kit.js (canvas atlas
  per team: 7 front + 7 back panels + 2 misc tiles), materials.js (skin shader patch with asserted anchors),
  poses.js + studio.js (viewer only).
- Skin tone: vertex colours (16-bit) = roster tone / texture mean; the lighter 4 tones use the light texture.
  Scalp vertices (mask from the painted hairline of the dark texture) are tinted towards the hair colour.
- Facts: shoe textures of the 1.1.1 data show brand-like marks -> NOT used (shoes painted by kit.js).
  Hair textures carry a small "makehuman.org" mark in unused texels -> masked out (only used texels kept).
  braid01 mesh is not used any more (looked like a wig).
- tall axis: weight = (height - refHeight) / tallGain so proportions follow the height.

## Known weaknesses (for the final report)
- Eyebrow meshes can look stern; faces of women still a little strong-jawed.
- Hair cards (afro01) look coarse in close-up. Braid tubes at detail 1/2 rely on the decimator.
- Jersey is a smooth shell: no wrinkles; it stretches rather than slides when arms go up.
- No twist bones: forearm pronation and shoulder roll use plain linear blend skinning.
