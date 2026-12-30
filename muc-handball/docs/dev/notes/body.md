# BODY module: working notes (keep current)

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
