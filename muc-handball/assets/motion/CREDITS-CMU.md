# Motion capture credits

The motions in `motion.bin` / `motion.json` were cut and processed from the CMU Graphics Lab Motion Capture
Database.

> The data used in this project was obtained from mocap.cs.cmu.edu.
> The database was created with funding from NSF EIA-0196217.

- Database: Carnegie Mellon University Graphics Lab Motion Capture Database, http://mocap.cs.cmu.edu/
- Usage terms, as published on mocap.cs.cmu.edu and quoted in the READMEFIRST.txt of the BVH release: "This data is
  free for use in research and commercial projects worldwide." CMU asks for the acknowledgement above.
- BVH conversion used as the source files: Bruce Hahne (cgspeed), "The Motionbuilder-friendly BVH Conversion Release
  of CMU's Motion Capture Database", www.cgspeed.com, distributed under the same terms.
- Processing (tools/mocap-bake): selection of the frames, light smoothing, re-targeting onto a canonical 22-joint
  skeleton, heading alignment, foot-contact clean-up, loop closure and time normalisation of the gait cycles,
  quantisation. Some clips are left-right mirrored (marked below).

## Source of each motion

| Motion | Kind | CMU clip | Source frames | CMU description |
|---|---|---|---|---|
| walk | cycle | 07_01 | 63 to 194 | walk |
| jog | cycle | 16_35 | 4 to 101 | run/jog |
| run | cycle | 09_09 | 42 to 132 | run |
| runFast | cycle | 127_08 | 46 to 123 | Run |
| backpedal | cycle | 09_12 | 1600 to 1729 | navigate - walk forward, backward, sideways |
| sideLeft | cycle | 102_28 | 196 to 244 | DefensiveMoveSideToSide |
| sideRight | cycle | 102_27 | 85 to 140 | DefensiveMoveSideToSide |
| dribbleWalk | cycle | 06_04 (mirrored) | 156 to 283 | basketball - forward dribble |
| dribbleRun | cycle | 102_05 | 14 to 91 | RunAndDribble |
| ready | cycle | 77_03 | 388 to 912 | ready stance |
| guard | pose | 102_24 | 214 to 216 | DefensiveRightStopToStop |
| throwStep | oneshot | 124_01 | 385 to 500 | Baseball Pitch |
| throwStand | oneshot | 141_11 | 497 to 575 | Throw and Catch |
| passUnder | oneshot | 124_12 | 575 to 715 | Underhand Toss |
| catchChest | oneshot | 141_11 | 440 to 497 | Throw and Catch |
| catchHigh | oneshot | 34_02 | 796 to 850 | football - throw, catch, jump around |
| jumpOneFoot | oneshot | 127_25 | 15 to 190 | Run Jump Over |
| jumpReach | oneshot | 124_06 | 255 to 500 | Basketball Lay Up |
| jumpBlock | oneshot | 124_05 | 330 to 500 | Basketball Jump Shot |
| jumpTwoFoot | oneshot | 16_04 | 95 to 295 | high jump |
| slideLeft | oneshot | 102_24 | 20 to 216 | DefensiveRightStopToStop |
| slideRight | oneshot | 102_25 | 40 to 250 | DefensiveLeftStopToStop |
| squatLow | oneshot | 13_29 | 3820 to 4130 | jumping jacks, side twists, bend over, squats |
| getUpSide | oneshot | 140_03 | 220 to 760 | Get Up Laying on Side |
| getUpFront | oneshot | 140_01 | 250 to 620 | Get Up Face Down |
| celebrate | oneshot | 142_09 | 1480 to 1700 | Joy |
| dejected | oneshot | 79_71 | 100 to 520 | sad |
