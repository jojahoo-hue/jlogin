# VENUE notes
- (start) nothing existed in SITE/js/game/render/pipeline.js, venue/, dev/venue.html. Starting from scratch.
- Files: pipeline.js (renderer, grade, mirror pass, effects), venue/{shared,sky,court,structure,goals,index,ball,dev-harness}.js, dev/venue.html.
- Working (milestone 1): sky+sun+PMREM, floor with analytic markings (SDF in shader), contact shadows RT, planar reflection w/ ray-length blur, roof+trusses+stand, goals+nets.
- Trap found: r188 shadow pass filters casters by the *rendering camera's* layers -> mirror pass first = roof missing from shadow map. Fix: sun.shadow.camera.layers.enable(31).
- meshphysical frag has no <packing>: linearise depth by hand.
- TODO next: landscape (sea, lawn, hills, palms, yoles), crowd, LED boards, ball design, tune light, tiers check, final images.

## Final state (end of the venue step)

Everything in SPEC 5.5 exists and renders with an empty console on low, medium, high and ultra.
Files: `js/game/render/pipeline.js`, `js/game/render/venue/{shared,index,sky,court,structure,goals,
landscape,palms,boats,crowd,boards,flags,ball,dev-harness}.js`, `dev/venue.html`.

Tools here: `probe.mjs "<query>" out.png [w h]` (one screenshot + `__info`), `check.mjs <tier>`
(setRenderScale, setDepthOfField, setLook, setSize, netImpact, setCrowd, dispose, memory counters).
Always wrap in `timeout 110`: software GL takes 2 to 3 s per 1280x720 frame.

Last tuning batch: exposure court 0.5, bloom threshold 6.5 / strength 0.11, floor specular clamps
(direct 7, mirror 5), sun disc gain 5, bounce light from the stand side (0.75, no shadow), second
environment capture on every tier (low was too grey without it), seated crowd as capsules, standing
people as capsules, decal shadows of palms and roof on the lawn (outside the fitted shadow map),
pennants on the sea wall (`flags.js`), LED strip always laid out on 4096 px (low stores 2048),
goalLeft/goalRight anchors moved in front of the ball-stop nets (x = +-23.5), penalty*Left anchors,
seaView at (17, 1.6, 11.3). Dev harness: `&at3=x,y,z&look3=x,y,z` override any camera.

Venue alone (no dummies), tv camera: low 44 calls / 45k tris, medium 56 / 65k, high 70 / 83k,
ultra 71 / 103k. With 16 dummies and ball on high: about 111 calls / 114k tris.

Known weak points: see the final report (scenic view reads as an architectural model; shots
straight into the sun glare a lot; detectQuality thresholds never calibrated on real devices; no
real-GPU frame time measured).

Finals: final-broadcast.png, final-low-sea.png, final-goal-net.png, final-scenic.png,
final-low-tier-broadcast.png (1280x720).

## Final touch-up pass (decor-1, decor-2): log kept in ../look/NOTES.md (section FINAL TOUCH-UP), pictures in ../look/reflet/.
- Final touch-up finished: see ../look/NOTES.md (last entry). Floor gloss: fills give no highlight, gloss bounded in displayed units (GLARE in court.js).
