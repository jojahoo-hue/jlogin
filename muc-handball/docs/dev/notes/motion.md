# MOTION module notes (keep current)

## Status log
- [start] Read SPEC, contracts, body.js, demo.js. Nothing existed in SITE for MOTION.
- Raw clips are fetched one at a time into work/motion/bvh/ (untrusted data, only parsed, python3 -I).
- Scratch scripts live in work/motion/scripts/ (never inside bvh/).

## Plan
1. tools/mocap-bake/: bvh.py (parser), canon.py (CMU -> canonical skeleton), bake.py (clip table -> motion.bin/json)
2. js/game/render/athlete/motion/library.js (loader + samplePose), dev/motion.html (viewer), tests/motion.*.test.mjs
3. Explore candidates with scripts/sheet.py (Pillow stick-figure contact sheets), final judgement in dev/motion.html.
- [milestone 1] End-to-end pipeline runs: tools/mocap-bake/{bvh,xform,canon,process,clips,bake}.py -> assets/motion/motion.{json,bin}
  -> js/game/render/athlete/motion/library.js -> dev/motion.html (sheet/clip/all). Only one clip ('jog') so far.
  Bake: python3 -I tools/mocap-bake/bake.py --src work/motion/bvh --out assets/motion  (run from SITE)
  Findings on the CMU BVH rest pose: zero pose = legs splayed 20 deg, arms along +-X, faces +Z, left = +X;
  frame 0 of each file is an artificial T-pose (dropped). Knee hinge is perpendicular to the splayed leg (becomes +X
  once the leg is vertical); elbow hinge is (0,-0.866,0.5) for the left arm (hand goes forward and 30 deg up).
  Clavicles (LeftShoulder/RightShoulder) carry no data. Head zero pose looks ~16 deg up (README of the conversion):
  compensated in canon.NECK_REF. Units: 0.056444 m per CMU unit.
  Scratch helpers: scripts/sheet.py (raw clip sheet), scripts/cview.py (canonical arrays sheet), scripts/try1.py.
- [milestone 2] Full first library baked: 24 clips, 263 KB (table in tools/mocap-bake/clips.py). All chosen after looking at raw
  sheets (scripts/sheet.py) but NOT yet all verified in dev/motion.html. Next: view every clip in the viewer (side + front),
  fix problems, then tests/motion.*.test.mjs, README.md (French), CREDITS-CMU.md.
  Discoveries: subjects 33, 34, 139, 141, 143 are 60 fps captures (files say 120): checked with gravity (scripts/gcheck.py).
  Subject 78 = duplicate of 102. Rejected: 76_04 (cowering, not a sport guard), 144_17 (karate lunges), 141_33 (bad feet),
  141_10 (nothing overhead). Not found in CMU: 3-step run-up throw, catch above the head, real sprint (> 5 m/s), one-foot
  jump shot with a throwing arm (127_25 is a left-foot running jump with running arms; 124_06 lay-up has the arm up).
  Exploration helpers in scripts/: gaits.py (cycles + speeds), peaks.py (throws, flights), dbg.py/arm.py (timelines),
  still.py/bestloop.py (standing loops), prev.py (canonical preview of a spec string).
