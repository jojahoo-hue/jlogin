# BODY module: working notes (keep current)

## PASS 3 (third engineer): HEADS + KIT FINISH - IN PROGRESS, read this block first
Brief: hair (new geometry: shells / cards / tubes), eyes (lids, shadow, whites), eyebrows (variety for
women), kit finish (collar edge, sock tops, shorts hem). API, 53 bones, rest pose, helpers, finalizePose
must NOT change. Bake into ./wip3 (never straight into SITE), swap with deploy.sh at the end of each
finished step, suite green at all times.
Log (latest first):
- [p3-1] HAIR REBUILT (not deployed yet: bake in ./wip3, runtime already live and compatible with the old
  assets). Design:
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
