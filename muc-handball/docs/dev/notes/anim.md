> MESSAGE FROM THE LEAD (05:10 UTC), read once then keep or delete this block.
> The BODY engineer has finished (report: /tmp/claude-0/s/147725518373/scratchpad/reports/body.json, notes: /tmp/claude-0/s/147725518373/scratchpad/work/body/NOTES.md has a hand-over section at the top). What it means for ANIM:
> - body.finalizePose() now exists (18 helper bones for shoulders, hips, arm twist, sleeves and shorts). Call it once per frame after writing the bones. Do not rely on object3d.updateWorldMatrix(true, true), which bypasses the automatic refresh.
> - Fingers are straight in the bind pose. js/game/render/athlete/body/hands.js gives CURLS, curlFingers(body, side, CURLS.relaxed) to apply every frame, and CURLS.grip / CURLS.wrap with handFrame(body, side).grip(radius) to place the ball in the hand. Use them (or keep your own finger code if it already looks better: judge on a close-up).
> - With arms overhead (block, throw at the top, goalkeeper), lift clavicle_l / clavicle_r by about 25 degrees: body/poses.js does it in its block and star poses and the shoulders look much better.
> - Cloth gravity reads object3d.quaternion and ignores rotated parents: keep the athlete object under an untilted group.
> - The INTEGRATION engineer already loads your index.js in the game: keep it loadable and working at every moment.

# ANIM module notes (keep current)

Owner files: SITE/js/game/render/athlete/anim/**, SITE/js/game/render/athlete/index.js,
SITE/dev/athlete.html, SITE/tests/anim.*.test.mjs. Scratch: this folder (scripts/, shots).

## Facts measured before coding
- Body (BODY module): bones have IDENTITY rest rotations (local axes = model axes), character faces +Z,
  left = +X. Rest pose = A-pose: upper arm 47 deg below horizontal, elbow bent ~40 deg forward, legs
  splayed 6 deg (ankles at x = +-0.18), feet flat. body.rest[name] = {head, tail, parent}.
- Library joints (22) map 1:1 onto the 22 main body bones (pelvis..ball_r). Retarget:
  Qmodel[bone] = qLib[joint] * RT[bone], RT = orientation of the bone in the library T-pose:
  identity for pelvis/spine/neck/head/clavicles/feet/toes; (dir, elbow hinge) frame alignment for
  upperarm/lowerarm (hinge from library.hinges); (dir, knuckle line) alignment for hands (palms down);
  shortest arc to (0,-1,0) for thigh/calf.
- scripts/rest.mjs prints the rest pose of a roster body in Node (uses body/assets.js + look.js, pure).

## Plan / status (latest at the bottom)
- [milestone 1, 04:50] API file index.js in place (createAthleteFactory; athlete = anim/athlete.js wrapBody,
  three-free so Node can drive it). Files: anim/math.js, rig.js, clips.js (retarget sampler), ik.js,
  pose.js (procedural toolkit), locomotion.js, animator.js, hands.js, athlete.js, studio.js,
  dev/node-body.js (Node stand-in bodies from the baked rig), dev/athlete.html.
  Locomotion works on the real body: idle (procedural stand pose = rest stance + hanging arms),
  walk/jog/run/runFast blended by speed at the sim gait phase, stride scaled to the sim cadence,
  backward = backpedal clip then jog played in reverse, side = sideLeft/sideRight. Feet pinned in
  world space from strike to lift-off (ball of foot), pelvis drops when a leg would over-extend.
  Viewed: s-idle, s-walk, s-run, s-sprint, s-back (side), s-runf (front): all read as a person.
- Tools: ./shot.sh out.png "query" W H (dev/athlete.html); node scripts/run1.mjs <demo> (numbers).
- Found: the jersey hem balloons behind when a thigh extends back / trunk leans (BODY skinning: report).
  CMU trunk folds sharply at the waist on this body -> clips.js shares the bend pelvis..spine_03 evenly
  and lets the pelvis follow 35 % of the rib cage lean. CMU heads look up (run: -19 deg): look-at fixes.
- NEXT: arm layer (upper.js: carry, dribble, windup, throw, catch, block, reach) with hands attached to the
  ball on a smoothed grip; stance layer (stances.js: defend/gkReady upper body, jump, dive, down,
  celebrate, dejected); inertialisation; look-at; fingers; capture/apply; tests; perf.
- [milestone 2, ~06:10] All 20 demos run without NaN (node scripts/check.mjs all). New files: anim/stances.js
  (jump flight, dive, low save, down/get-up, celebrate, dejected, ready arms), anim/upper.js (carry, dribble,
  windup, throw over/side/push, catch, block, reach), animator.js rewritten (ctx shared by layers,
  inertialisation of state changes, hand attachment to the ball with reach assist: clavicle -> trunk lean ->
  tiptoe, wrist/foot goals for sim colliders, look-at, fingers). Hand-to-ball error 0.3 cm in all demos.
  Side steps: library side clips are bent double -> only legs used, sampled at 2x gait phase (shuffle).
  Viewed OK: setShot, jumpShot, hipShot, pass, catch, dribble, carry, defend, block, gkSaveHigh/Low, gkDive,
  celebrate, dejected. Female arm reach is 0.58 (ref) vs sim 0.66: assists make up the difference.
- TODO: tests (tests/anim.*.test.mjs), perf (now ~40-130 us/update in Node, target < 140 us), match mode
  check, joint limits, limb error vs reachInfo/blockHand, final-*.png, cleanup of exports, NOTES.
- [milestone 3, 30 Dec ~05:30] Constraints and anatomy. animator.js split: arm constraints now in anim/arms.js
  (assist: clavicle -> trunk -> hips/tiptoe, also for targets too CLOSE to the shoulder; relieveShoulder: rib
  cage turns when the upper arm would point > 49 deg behind; grip: fingers follow the forearm line; calmElbow:
  elbow swivel limited to 16 rad/s against elbowPrev; settleWrist: elbow max 150 deg, forearm twist +-1.35,
  wrist swing max 1.25 rad with a side-continuous clamp (a.rq)). upper.js clearBall(): the trunk gives way
  when the authoritative ball would be inside the rib cage (sprint with the ball: was inside the chest).
  stances.js readyArms: hands relative to the shoulders (in front, elbows down), not at the absolute sim
  point (male keeper had a chicken wing). animator: hips come back up when a high ball needs it (needUp).
  New: anim/dev/measure.js (joint angles + limits, palmToBall, limbPoint), anim/dev/harness.js (runDemo,
  makeAthlete), tests/anim.demos.test.mjs (7 tests) + tests/anim.match.test.mjs (3 tests, AI match seed 11).
  Scripts: check.mjs, limits.mjs, drift.mjs, match.mjs <seed> [cat], pop.mjs/pop4.mjs/tw.mjs/arms.mjs (traces).
- STILL TO DO (in order): re-run tests + limits after the last edits; viewer match mode + lineup in the
  browser; final-*.png (run, jumpShot, pass+catch, gkDive sheets, big 3/4 still of the jump shot release,
  demo release tick ~1.47 s); cleanup (export { sstep } in upper.js, export { T, V } in pose.js, unused
  imports); whole suite node --test tests/*.test.mjs; StructuredOutput report.
- Known pops left (max local bone step per frame): forearm twist flips around throws (75-100 deg in one
  frame on lowerarm), jumpShot wind-up while the ball passes the shoulder.
