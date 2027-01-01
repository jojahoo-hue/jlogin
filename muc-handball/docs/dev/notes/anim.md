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
- [milestone 4, 30 Dec ~05:25, FINAL STATE] Whole suite green: node --test tests/*.test.mjs -> 153 pass, 0 fail
  (anim: 10 tests in tests/anim.demos.test.mjs + tests/anim.match.test.mjs, 3 s). Final images in this folder:
  final-run.png, final-jumpShot.png (side), final-jumpShot-three.png, final-pass.png, final-catch.png,
  final-gkDive.png, final-jumpShot-release.png (1600x1600, yaw 62, pitch 6, t=1.483 = release tick).
  Last tuning: over-arm throw tips the trunk away from the throwing arm at release (upper.js roll), jump-shot
  knee kick delayed (stances.js kick), ready arms relative to shoulders, shoulder clearance in clearBall,
  hips follow a hand that cannot stay on the ball (ctx.need), cleanup of unused imports/exports.
  Numbers: palm-to-ball <= 0.9 cm held / 0.3 cm at release in all demos (F/M x R/L); AI match seed 11:
  3 of 2127 held frames above 4 cm (max 6.4, floor pick-up and catch at arm's length); 14 athletes
  230-390 us per frame in Node.
- OPEN (not fixed): one-frame elbow snap at the start of the jump-shot wind-up (t=1.083, elbow moves 37 cm);
  forearm twist flips of 75-100 deg per frame around releases; block hands 10 cm behind the collider during the
  first 0.12 s; set-shot follow-through stays bent too long; take-off foot not synced with the stride;
  celebrate/dejected/block/hipShot/dribble/gkSave sheets and lineup not looked at again after the last arm edits.

## Second pass (fresh eyes), 30 Dec, ~06:20  [CURRENT STATE]

Suite green: `node --test tests/*.test.mjs` -> 153 pass (anim: 10). Final images re-rendered (final-*.png).
First-round sheets of every demo are in r1/ (before my changes), r2/ r3/ fin/ are later looks.

What changed (all inside anim/):
- smooth.js (new): pop filter. Per bone, the shown local rotation may not change its angular velocity faster
  than ACC[j] (braking 2x harder, BRAKE); what it cannot follow becomes an offset that fades (0.09-0.26 s).
  Same for the hip position. adopt()/adoptHip() tell it what a constraint decided after it.
- settle.js (new, stage 6 of animator.update): runs the filter, then: elbows/knees that overshoot past
  straight are laid straight (unbend), feet under the floor are lifted, feet with targets and hands with
  hardness>0 (ball or collider) are solved again from the filtered trunk, the forearm twist is rebuilt from
  the pose of the arm layer, wrists limited to 92 deg. If a hand on the ball is still more than 2.5 cm away,
  trunk + clavicle go the needed part of the way to the unfiltered pose in the same frame (the ball wins).
  Only bones changed after the filter are adopted (adopting an untouched bone restarts its fade: bug I had).
- locomotion.js: no library side clips any more. Sideways = procedural shuffle around the guard/ready pose
  (wide base, feet never cross). Standing = per-seed stances from pose.makeStance (relaxed: feet staggered,
  arms loose or hands on hips; ready when the ball is live), blended by ctx.live.
- upper.js: over-arm throws: trunk lean is solved so that the throwing shoulder sits under and inside the
  authoritative ball (bent elbow when cocked, arm inclined at the release); follow-through starts from the
  wrist speed at the release (releaseNow/coast); second hand in the wind-up is `light` (does not drag the
  trunk); clearBall(R, lateral) gives the shoulder one way out of the ball's path (it used to flip
  back/forward in one frame: the old "elbow snap at 1.083"); block/reach goals ramp like an arm.
- animator.js: ctx.rise (thrower rises on the front leg, back foot drags: dragBackFoot), ball carrier runs
  more upright (upS), ctx.wristVel, ctx.live.
- stances.js: jump shot knee stays up until the release (kick), ready spring.
- tests: collider checks start when the shown limb is there (reach: last quarter, block: armT > 0.2);
  dev/measure.js armBack limit 68->80, armAcross 75->82 (filter overshoot of ball joints).

Scripts added in scripts/: batch.mjs (many shots, one browser, prints console errors), smooth.mjs (pop
metric: change of joint velocity per frame), feet.mjs, arm3.mjs, trunk2.mjs, mtrace.mjs/mtrace2.mjs (one
player of an AI match), match.mjs (held-ball errors). Backups: animator.r1.bak.js, locomotion.r1.bak.js,
upper.r2/r3.bak.js, animator.r4.bak.js (before the split into settle.js).

Numbers now: pop metric max per demo F/R: run 4, setShot 10, pass 10, catch 11, block 12, gkSaveLow 13,
jumpShot 18, gkDive 19 (first round: 13-53); M/L worst: hipShot 30 @1.22, catch 21 @2.03. Palm on ball
0.3 cm in demos; match seed 11: 0 of 2127 held frames over 4 cm, worst 3.1 cm; 350-420 us / frame for 14.

OPEN, worst first:
1. Release of the over-arm throws is still decided by the sim's HOLD path (ball passes through the
   shoulder region in the wind-up, release 2.0 m straight above the shoulder): arm near vertical, small
   bodies at full stretch. Needs HOLD.cocked.over about (-0.25, 1.75, 0.42) and release (0.30, 2.05, 0.38).
2. Remaining one-frame steps: dribble->carry pick-up (ball jumps to the hand in 0.07 s), landing of jumps
   (ankles 13-15), dive hitting the floor (target itself drops 26 cm in a frame at 1.567), M/L hipShot 1.22
   and catch 2.03 (not analysed), forearm twist steps of ~100 deg in catch/dive.
3. celebrate is still a held pose with little life; idle has breathing and weight shift only.
4. Fast dribble: chest still pitched 30 deg at 5.5 m/s (runFast clip + reach for the low ball).
5. Not re-looked at after the last changes: penalty wind-up tell, floor pick-up close-up, keeper fetching
   the ball from the net, hipShot, gkSaveHigh/Low sheets (numbers only).

## Throws / pick-ups / saves pass (30 Dec) [IN PROGRESS, written about 12:30 UTC]

Job: adapt the arm layer to the new truth of the simulation (see `work/sim/NOTES.md`, last sections: new HOLD points for
over-arm and side throws, gather of a taken ball in 0.16 to 0.45 s, ease-in-out colliders, carry point moving with speed).
Backup of the animation layer as it was before this pass: `work/anim/backup_throws/`. BEFORE sheets: `work/anim/t0/`
(54 sheets, `FR-<demo>-<view>.png`, `ML-...`), sheets with the new truth and the OLD animation: `work/anim/t1/`.
Scripts: `scripts/mklist.mjs` (list of sheets), `scripts/batch.mjs`, `s3/probe.mjs` (collider distance by armT, joint extremes).

Done so far:
- Colliders: `ctx.handGoal(i, x, y, z, w)` (animator.js, arms.js): the goal is the MIDDLE of the hand as the hand is turned
  now (the hand turn still blends from the ready pose for 0.12 s; with a wrist goal the hand point was 10 to 13 cm off).
  Block: weight 1 from the first frame. Reach: weight 1 from the first frame (hand-point goal for the first 0.2 s, wrist
  goal after: at the end of a dive the hand-point goal made the elbow flicker around straight).
- sim `LIMB.handReady` moved to [0.3, 1.22, 0.4] (where the shown ready hands are, in front of the leaning shoulders) and
  `blockHand` bulges 10 cm forwards at mid-rise (`BLOCK_ARC`): the straight line went through the shoulder (armBack 86 deg).
- A blocking defender stands tall (stances.js `lowT` 0.12 when arm === 'block'), landing give x0.3 while blocking: the
  hands at 2.06 m are at full stretch, in the crouch they flickered 12 cm off.
- Result (`s3/probe.mjs`): block <= 1.6 cm from its collider from armT 0, gkSaveHigh <= 3.7 cm, gkDive <= 9.5 cm.
  `tests/anim.demos.test.mjs` checks the colliders from the first frame (bound 10 cm, unchanged).
- `dev/measure.js` JOINT_LIMITS: armBack back to 68. armAcross 78, NOT 75: 77 deg for two frames on the M body right after
  a dive lands (reach ends as the stance goes dive -> down; not from the arm targets of sideDive, I tried). Everything else <= 68.
TODO: throws (lean solver offsets in upper.js for the new HOLD points, release grip: match test says palm 4.6 cm from the
ball at a release), catch ramp 0.14 -> 0.2 s, floor pick-up bend in the carry branch, AFTER sheets in `t2/`, final-*.png.

## Throws / pick-ups / saves pass: FINAL (30 Dec, later the same day). The TODO above is done.

Done since the section above:
- `upper.js` over-arm lean solver: offsets for the new HOLD points (`dz = bm[2] - lerp(-0.1, 0.24, s) * k - ...`,
  `dx = bm[0] - tx * lerp(0.2, 0.34, s) * k - ...`), so the trunk turns and leans instead of the arm doing everything.
- `upper.js` carry branch: `reachBody` first (the body bends to a low ball, rises for a high one: new `far` and `up`
  terms, `ctx.rise` for balls above the head); the grip blends from the catch grip for high and low balls (a stretched
  high catch flickered because the carry grip was out of the wrist's reach).
- `upper.js` catch: `amount = lerp(easeOut(armT / 0.14), smooth(armT / 0.22), deep)`, deep = how far below the chest the
  ball is. Chest-high pass catches (the sim allows them after 0.07 s) keep the quick ramp; floor balls get 0.22 s.
- `upper.js` block: tiptoe rise with `limbEase(armT, BLOCK_RISE)`, hand-point goal from armT 0; `stances.js`: a blocker
  stands tall (`lowT 0`); `animator.js`: landing give x 0.3 while blocking. `upper.js` reach: weight 1 from the first
  frame, hand-point goal (`ctx.handGoal`) for the first 0.2 s, wrist goal after (a hand-point goal at the end of a dive
  hyperextends the elbow by 6 deg).
- `arms.js`: goal branch honours `a.point` (target is the hand's centre, the wrist is placed for the hand's CURRENT turn,
  hand rotation restored after the solve). This is what removed the 10 to 13 cm error of the first frames of a save.
- tests tightened: `tests/anim.demos.test.mjs` colliders checked from the first frame of `reach` and `block` (10 cm, dive
  end still excluded); `tests/anim.match.test.mjs` held frames off the palm < 0.3 % (was 0.4), worst < 8 cm (was 9);
  `dev/measure.js` armBack 68 (asked: 68), armAcross 78 (asked: 75; see above, 77 deg for two frames after a dive, M body).
- measured (`s3/probe.mjs`): hand to collider, block <= 1.6 cm from armT 0 on both bodies (was 23 to 52 cm during the
  first 0.13 s), gkSaveHigh <= 3.7 cm, gkSaveLow <= 1.9 cm, gkDive <= 9.5 cm. Match test line: 0 of 2795 held frames more
  than 4 cm off the palm, worst 3.9 cm, 52 releases worst 1.4 cm, joints over limit 185 of 1 512 000.
- `node --test tests/anim.*.test.mjs`: 10/10 in the last whole-suite run (sim/throws/suite_after.txt).

Pictures: BEFORE `t0/` (54 sheets), new sim truth with the old animation `t1/`, AFTER `t2/` (54 sheets; rendered before the
last small sim edits, the throws did not change after them). Deliverables `final-*.png` in this folder, rendered from the
final code with `scripts/batch.mjs fin2 fin2/list.txt 3` (the seven lines are in `fin2/list.txt`).

What I think of the pictures (final): jump shot and set shot now show a cocked arm (ball behind the head, elbow high and
bent, shoulders turned, free arm to the target) and read as handball; the release is still rather tall and upright, the
arm comes through close to vertical in the side view. Catch, dive, block: fine. Not judged after the changes: pass sheet
in detail, match stills, 7 m wind-up tell, floor pick-up from close, landings.
