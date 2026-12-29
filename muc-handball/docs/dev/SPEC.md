# MUC Handball: technical specification (v2)

Working document for the engineers building the site. The lead architect owns it. If something
here is impossible or clearly wrong, do the closest sensible thing and say so in your report.

## 0. Product

A static French website for the handball section of the **Martinique Université Club (MUC)**,
a real amateur club in Martinique (Schoelcher, next to Fort-de-France). The site has one job:
make visitors (children, teenagers, parents, adults) want to **join the club and play
handball**. Its centrepiece is a browser game in which you play handball realistically, with
the best graphics the web allows.

The client has seen an early technical probe with faceless low-poly mannequins and reacted at
once: **"des joueurs plus réalistes"**. Realistic-looking, naturally moving human players are
the first quality criterion of this project. His benchmark is a big-budget console game: read
it as "as realistic and impressive as a browser allows". The game itself is fully original:
never imitate the branding, UI, characters, art style or look of any existing game.

Project root: `/home/user/jlogin/muc-handball/` (called `SITE/` below).

## 1. Hard constraints

1. **Static files, plain ES modules, no build step.** The site must work from any static host,
   in a sub-folder: use **relative URLs only** (never a leading `/`). Inside modules, build asset
   URLs from `import.meta.url` (`new URL('../../assets/x.bin', import.meta.url)`), so they work
   from any page.
2. **No third-party request at runtime**: no CDN, no hosted fonts, no analytics, no embeds.
   three.js r188 is vendored in `SITE/vendor/three/` (`three.module.js` + `three.core.js`,
   addons under `addons/`). Every HTML page that uses it declares, before any module script:
   `<script type="importmap">{"imports":{"three":"./vendor/three/three.module.js","three/addons/":"./vendor/three/addons/"}}</script>`
   (pages inside `SITE/dev/` use `../vendor/...`). `WebGLRenderer` only; never `three/webgpu` or
   `three/tsl`.
3. **Read `/tmp/claude-0/s/147725518373/scratchpad/lab/THREE_R188_NOTES.md` before writing any
   three.js code** and code against r188 as it really is (many habits from older versions now
   warn or silently do nothing). three.js must emit **zero warnings** in the console.
4. **Art.** The athletes' bodies are derived from the MakeHuman assets, which the MakeHuman
   project released under **CC0 1.0** (public domain), and their base motions come from the
   **CMU Graphics Lab Motion Capture Database** ("free for use in research and commercial projects
   worldwide", no restriction). Everything else is procedural and original: geometry,
   canvas-generated textures, shaders, sounds. No other downloaded model, texture, sound or image.
   No real brand, no real club logo, no real person's name or likeness.
5. **French UI.** Every user-visible string is French, informal "tu", with correct accents and
   typography (apostrophes, a non-breaking space before `: ; ! ?`). **No em dash and no en dash
   anywhere in user-visible text.** Code identifiers and comments are in English.
6. **Phones first**: playable on a mid-range phone in landscape with touch controls, and on a
   desktop with a keyboard. Quality tiers `low | medium | high | ultra` (`QUALITY` in the contract).
7. **Honesty about the club**: never invent a fact about the real club (address, schedule, fees,
   names, results, history). Club facts come only from `SITE/js/config.js`.
8. Code style: 2 spaces, semicolons, single quotes, no dependency, small focused modules (aim for
   under 600 lines per file), JSDoc on public functions. No `alert/confirm/prompt`. Wrap
   `localStorage` in try/catch. No uncaught exception may reach the console in normal use.
9. **Stay inside the files you own** (section 2). Never edit a frozen file. If you need a change in
   someone else's area, describe it in your report instead. Do not touch git.

## 2. Layout and ownership

```
SITE/
  index.html, css/site.css, js/site.js, js/config.js, assets/site/**, README.md     owner: SITE
  assets/fonts/*.woff2 (Barlow, Barlow Condensed, already there)                    FROZEN
  css/game.css, js/game/ui/**, js/game/audio/**, dev/ui.html                        owner: UI
  js/game/sim/contracts.js, body.js, demo.js                                        FROZEN (lead)
  js/game/sim/** (everything else), tests/sim.*.test.mjs, dev/sim2d.html            owner: SIM
  tools/athlete-bake/**, assets/athletes/**, js/game/render/athlete/body/**,
      dev/body.html, tests/body.*.test.mjs                                          owner: BODY
  tools/mocap-bake/**, assets/motion/**, js/game/render/athlete/motion/**,
      dev/motion.html, tests/motion.*.test.mjs                                      owner: MOTION
  js/game/render/athlete/anim/**, js/game/render/athlete/index.js,
      dev/athlete.html, tests/anim.*.test.mjs                                       owner: ANIM
  js/game/render/pipeline.js, js/game/render/venue/**, dev/venue.html               owner: VENUE
  js/game/main.js, js/game/world.js, js/game/camera.js, js/game/replay.js,
      dev/game.html, tests/game.*.test.mjs                                          owner: INTEGRATION
  tools/browser.mjs, tools/shot.mjs, tests/foundation.test.mjs, vendor/three/**     FROZEN (lead)
```
Temporary files, experiments and screenshots go to your own folder under
`/tmp/claude-0/s/147725518373/scratchpad/work/<module>/`, never into `SITE/`. Keep a short
`NOTES.md` there (decisions, status, what is left): if your work is interrupted, whoever resumes
it (possibly you, with no memory) starts from that file.

## 3. The contract (read these three files first)

- `js/game/sim/contracts.js`: units and axes, court constants, enums (`STANCE`, `ARM`, `THROW`,
  `PHASE`, `RESTART`, `BALL_STATE`, `EVT`), the `Snapshot` / `PlayerSnap` / `BallSnap` /
  `MatchSnap` / `UserSnap` / `Input` typedefs, geometry helpers, `makeRoster`, `makeRng`, and
  `validateSnapshot` (run by the tests on every tick).
- `js/game/sim/body.js`: the kinematic body model shared by simulation and renderer (where a held
  ball is, where blocking and reaching limbs are, collision spheres, the gait clock).
- `js/game/sim/demo.js`: canonical scripted sequences (`makeDemo(name)`) that drive ONE player and
  a ball through every animation state exactly as the simulation does. They are the reference
  timelines for animation work.

Key rules:

- **Axes.** X along the court (-20..+20), Z across (-10..+10), Y up, metres. The TV camera is on
  the +Z side looking at -Z: +X is screen right, -Z is screen up. `facing` is a yaw:
  forward = (cos, 0, sin), right = (-sin, 0, cos).
- **Two animation layers per player.** `stance` (whole body: free, defend, jump, dive, down,
  gkReady, celebrate, dejected) and `arm` (free, carry, dribble, windup, throw, catch, block,
  reach), each with its own clock (`stanceT/stanceDur`, `armT/armDur`). Locomotion (idle, walk,
  run, back-pedal, side-step) is NOT a state: it derives from velocity vs facing.
- **Gait clock.** `PlayerSnap.gaitPhase` (0..1; left foot strikes at 0, right at 0.5) is advanced
  by the simulation with `advanceGait()` from body.js. The steps of the 3-step rule are the foot
  strikes of this clock (`footStrikes()`), and the renderer plants the feet on the same clock: the
  steps the user sees are the steps the referee counts.
- **The ball is authoritative.** While held, the simulation places the ball with
  `advanceHeldBall()`; the renderer brings the hand(s) to the ball with IK. The ball never
  teleports; the hand follows.
- **Throws.** `arm = throw` with `throwKind` over | side | push. The ball leaves the hand at
  `armT = TIMING.throw[kind].release * armDur` (`isReleaseTick`). An `over` or `side` throw is
  always preceded by a `windup` of the same kind lasting at least `TIMING.windup`. A `push` pass
  may start from `carry`.
- **Gathering.** A dribbler takes the ball back only in the upper part of its bounce:
  `DRIBBLE -> CARRY` at the first tick where `canGather(p)` is true, with `dribblePhase` running
  `GATHER_RATE` times faster while a pick-up is pending. Never throw straight from `dribble`.
- **Catch.** `arm = catch` with the aim on the predicted catch point from `TIMING.catchLead`
  before arrival; on the catch, initialise the held-ball state from the ball's actual local
  position (see the `catch` demo) so the ball stays continuous.
- **Jump shot** (demo `jumpShot`): gather, `windup`, take-off (`stance = jump`, vy about 3.3 m/s,
  about 0.67 s of flight), `throw` timed so the release happens near the apex, landing.
- **Goalkeeper saves** (demos `gkSaveHigh`, `gkSaveLow`, `gkDive`): `arm = reach` with the aim on
  the predicted ball position; `reachInfo()` says which limb goes where and when; `stance = dive`
  moves the whole body, then `down` while getting up.
- **Snapshots are plain data.** Renderer, HUD and audio read snapshots and events only.

## 4. Game design

### 4.1 Modes
- **Match**: 7 against 7 with real rules, two halves. The displayed clock runs 30:00 per half,
  accelerated (a half lasts `halfSeconds` real seconds, default 120). The user plays team 0 (the
  club) and always controls one court player; goalkeepers are AI.
- **7 mètres** (shoot-out): 5 rounds; each round the user shoots a 7 m throw against the AI
  goalkeeper, then keeps goal against an AI shooter. Sudden death on a tie.
- **Demo**: both teams AI (`userTeam: -1`), for tests and as a "regarder un match" option.

### 4.2 Controls (the simulation receives `Input`: world-axis stick + buttons A and B)
- Stick: move the controlled player (the integration layer rotates the screen stick into world
  axes with the gameplay camera).
- **Attack. A = pass** to the team-mate in the stick direction (stick at rest: best open
  team-mate). **B = shoot**: press to gather the ball and wind up (the 3 steps start), release to
  throw. If the player is running, he or she takes off automatically on the third step or on
  reaching the goal-area line, so releasing B in the air gives a jump shot; released on the ground
  it is a set shot. Holding longer charges power (0..1 in about 0.9 s). If B is still held shortly
  after the apex, the ball is released automatically (with a worse aim). Pressing A while charging
  turns the shot into a pass.
- **Aim.** While charging, the stick also aims: its component along world Z picks the horizontal
  target in the goal mouth; its component along X picks the height (pushing away from the attacked
  goal = high, towards it = low, at rest = mid height). Optional `Input.aimH` / `Input.aimV`
  (-1..1) override this when present (used by the 7 m mode and by pointer aiming). On `easy` an
  aim assist nudges a neutral aim towards the best free corner.
- **Movement with the ball.** The player dribbles automatically while moving (legal, unlimited).
  After a catch the player may take up to 3 steps, then starts dribbling automatically if still
  moving. After the gather for a shot there is no new dribble: 3 steps, then the player plants.
- **Defence. Hold B = contain**: face the ball carrier, arms up, engage on contact (stops the
  attack with a free throw, or pokes a dribbled ball loose). **Tap B = jump and block.**
  **A = switch** to the defender closest to the ball. Control also switches automatically when the
  ball is passed (with hysteresis).
- **Restarts.** The user controls the thrower: A passes, B shoots. After 3 seconds the throw is
  played automatically (pass to the best team-mate).
- **7 m mode.** Shooter: stick or aimH/aimV aims, hold B to charge, release within 3 seconds.
  Keeper: stick moves the keeper sideways; B commits a save towards aimH/aimV.

### 4.3 Rules the simulation enforces
Goal (whole ball over the goal line between the posts and under the bar; no goal if the final
signal sounds while the ball is in flight); throw-off after each goal and at each half; throw-in
when the ball crosses a side line, or the outer goal line after a defending court player touched
it last (taken from the corner); goalkeeper throw when it crosses the outer goal line off the
attack or off the goalkeeper, and when an attacker infringes the goal area; free throw at the
spot, moved back to the 9 m line when the offence is between 6 m and 9 m; defenders 3 m away;
7 m throw when a clear chance is destroyed by a foul; steps (3; when the ball is caught in the
air the landing does not count as a step); 3 seconds; double dribble; goal area (no court player
may stand in it, the line belongs to it; jumping in and releasing before landing is legal; landing
with the ball is a turnover); passive play (forewarning, then at most 4 passes); progressive
punishment reduced to free throw, 7 m and, where practical, a 2-minute suspension.

Assists: court players are physically held at the goal-area line on the ground (they cannot run
into it by accident); on `easy` and `normal` a player who has used his or her 3 steps plants
instead of being whistled, and on `easy` the ball is passed automatically just before the
3-second limit.

### 4.4 Reference numbers (verified research)
- Ball: size 3 (men) 58 to 60 cm, 425 to 475 g; size 2 (women) 54 to 56 cm, 325 to 375 g. Dropped
  from 2 m it rebounds 0.9 to 1.1 m (restitution about 0.71 to 0.74).
- Shot speed at release: elite men 22 to 26 m/s in play (records 37 to 39), amateur men 21 to 23;
  elite women 19.5 to 23, amateur women 17.4 to 18.8. Jump throw about 92 percent of a standing
  throw with run-up. A club-level game should sit around 20 to 25 m/s (M) and 17 to 21 m/s (F).
- Jump shot: rise about 0.46 m, flight 0.47 to 0.67 s, release height 2.6 to 2.8 m.
- Top sprint in matches about 8.4 to 8.8 m/s (rare); typical top speed with the ball 5.5 to 7 m/s.
- Goalkeeper: a 9 m shot arrives in under 0.43 s; experts start moving about 0.19 s BEFORE release
  (they read the shooter); elite save rate about 28 percent overall, 13 percent on fast breaks.
- Scoring: about 62 percent of shots are goals at elite level; fast breaks 84 percent, 7 m throws
  75 percent, 6 m centre 68 percent, 9 m 43 percent; about 55 possessions per team per 60 minutes.

### 4.5 Feel targets
- A casual visitor scores a goal within the first minute on `easy`.
- An AI-vs-AI match at `normal` produces between 8 and 22 goals in total per 2 x 120 s match, a
  goalkeeper save rate between 20 and 45 percent, turnovers on both sides, and no dead time longer
  than 6 seconds.
- Difficulty names in the UI: Découverte (easy), Club (normal), Compétition (hard).
- Categories: `F` (équipe féminine, size 2 ball) and `M` (équipe masculine, size 3 ball).
- Teams: team 0 is `{ name: 'MUC Handball', short: 'MUC' }`, team 1 the fictional
  `{ name: 'Visiteurs', short: 'VIS' }`. Default kits: MUC royal blue shirt `#0b5cad` with sun
  yellow accents `#ffc93c`, navy shorts `#0a1b33`, white socks, goalkeeper in yellow; visitors
  white shirt with red accents `#c8102e`, red shorts, goalkeeper in green. Colours come from
  `CLUB.kits` in the site config (the real club colours are not known yet).

## 5. Module specifications

### 5.1 SIM: `js/game/sim/index.js` (pure logic: no DOM, no three.js, deterministic)

```js
export const DT = 1 / 60;
export function createMatch(options) // -> match
// options: { mode: 'match'|'penalties', seed = 1, category = 'F', difficulty = 'normal',
//            halfSeconds = 120, userTeam = 0 (or -1 for AI vs AI),
//            teams = [{ name, short }, { name, short }], penaltyRounds = 5 }
// match.step(input)      advance exactly one tick; input is an Input or undefined
// match.snapshot()       fresh plain-object Snapshot (deep copy, safe to keep)
// match.drainEvents()    Event[] emitted since the previous call
// match.tick, match.time, match.roster (makeRoster(category, seed))
```
- Same seed + same inputs = same match. Only `makeRng` for randomness, never `Math.random` or the
  clock.
- Ball physics: gravity, quadratic drag, floor bounce with restitution and friction, spin for the
  renderer, posts and crossbar (8 cm square section), net (strong damping, emits `net`), boards and
  walls around the floor (bounce), bodies via `bodyColliders`. **Use swept (continuous) collision
  tests**: a shot moves 0.4 m per tick.
- Players are kinematic agents (acceleration and turn-rate limits, top speed by role and
  difficulty, facing decoupled from velocity so defenders shuffle and back-pedal, soft separation)
  driven by a state machine that fills the two animation layers and the gait clock exactly as the
  contract and the demos describe.
- **Intent early enough for bodies to anticipate**: a receiver's `arm = catch` starts
  `TIMING.catchLead` before the ball arrives; the goalkeeper starts reacting on the shooter's
  wind-up (after a difficulty-dependent delay), not at release; a save is decided by the reach
  envelope first, then the limb that really meets the ball is used (`reachInfo`), so a hand never
  "saves" a ball it does not touch.
- Team AI: attack in a 3-3 shape (LW, LB, CB, RB, RW around the 9 m, PV on the 6 m line) with
  ball circulation, crossings, drives into gaps, wing and pivot shots, fast breaks after turnovers;
  decisions scored between pass, drive and shoot (lane openness, distance, angle, block cover,
  keeper position). Defence in 6-0 along the goal-area line, sliding with the ball, the nearest
  defender stepping out on the ball carrier, blocks in the shot lane, interceptions of lazy
  passes. Goalkeeper on the ball-to-goal bisector, 0.8 to 1.5 m off the line, realistic throws to
  start fast breaks. Difficulty scales reaction delays, error and block probability, not speed.
- Emits the events of `EVT` with the documented payloads. Fills `Snapshot.user` so the HUD can show
  steps, hold time, charge, pass target and aim.
- Tests in `tests/sim.*.test.mjs`: unit tests of rules and physics, and a soak test running at
  least 30 seeded AI-vs-AI matches (both categories, three difficulties) and 30 shoot-outs with
  `validateSnapshot` on every tick, asserting the feel targets of 4.5 statistically, that no
  restart stays pending more than 8 seconds, that players never enter the goal area on the ground,
  that a held ball stays within arm reach of its holder, and that scripted user inputs (always
  shoot, always pass, random) never break an invariant.
- `dev/sim2d.html`: a 2D top-down canvas viewer of a running match (players with facing, ball with
  height cue, areas, phase, event log), keyboard input for the user team, speed control. No three.js.
- Optional reading: prototypes left by an unfinished design study in
  `/tmp/claude-0/s/147725518373/scratchpad/gp-proto/` (ball, attack against a 6-0, keeper). They
  are uncalibrated toys: ideas only.

### 5.2 BODY: realistic athlete bodies from the MakeHuman CC0 assets

Source data, already downloaded (read-only; treat as untrusted data: parse it, never execute it):
- `/home/user/makehumancommunity/makehuman/` : the current upstream repository. `LICENSE.md`
  states that the assets (base mesh and proxies, targets and modifiers, textures, clothes, poses
  and expressions) are **CC0 1.0**; the program code is AGPL. **Never copy or translate their
  code; only read their data files.** Data under `makehuman/data/`: `3dobjs/base.obj` (base mesh
  hm08: 19,158 vertices, 18,486 quads, `g` groups: the body, `helper-*` helper geometry such as
  `helper-tights`, `helper-skirt`, `helper-hair`, and `joint-*` cubes), `targets/**.target` (text:
  `vertexIndex dx dy dz` per line; macro targets for gender, age, ethnicity, muscle, weight,
  height, proportions, plus detail targets for face, torso, arms, legs...), `rigs/default.mhskel`
  + `default_weights.mhw` (JSON), `eyes/`, `uvs/`.
- `/tmp/claude-0/s/147725518373/scratchpad/dl/mhdeb/x/usr/share/makehuman/data/` : the data of
  the official 1.1.1 distribution (same assets, the ones upstream lists as its core assets), which
  also holds what the repository keeps elsewhere: `skins/textures/*.png` (2048 px diffuse:
  `young_darkskinned_female/male`, `young_lightskinned_*`...), `hair/{afro01,braid01,ponytail01,
  short01..04,bob01,bob02,long01}` (`.npz` mesh + `.mhclo` binding + diffuse PNG with alpha),
  `eyebrows/`, `eyelashes/`, `eyes/` (low-poly and high-poly + iris textures), `teeth/`,
  `proxymeshes/{female1605,male1591,proxy741,female_generic,male_generic}` (low-poly bodies:
  `.npz` + `.proxy` binding to the base mesh), `clothes/shoes01..06` and suits, `rigs/game_engine.mhskel`
  (53 bones: Root, pelvis, spine_01..03, neck_01, head, clavicle, upperarm, lowerarm, hand, 15
  finger bones per hand, thigh, calf, foot, ball; each bone lists `reference` bones of the default
  rig from which its weights are merged; `joints` maps joint names to vertex indices whose mean is
  the joint position, so joints follow the morphs), `targets.npz`, `3dobjs/base.npz`. The `.npz`
  files are numpy archives (`coord`, `fvert`, `texco`, `fuvs`, `group`, `fgstr`...). Python 3 with
  numpy 2 and Pillow 13 is installed; ImageMagick `convert` and `ffmpeg` too.

Deliverables:
1. **Bake tool** `SITE/tools/athlete-bake/` (Python; `README.md` in French saying where the source
   data comes from, its licence, and how to re-run the bake). It writes compact runtime assets to
   `SITE/assets/athletes/` (binary buffers + a JSON manifest + JPEG/WebP/PNG textures) together
   with `LICENSE-MakeHuman-CC0.md` (the CC0 statement and a provenance note). Size budget: at most
   6 MB downloaded for one match (one category), at most 12 MB in the folder; the `low` tier must
   need at most 2.5 MB.
2. **Runtime** `SITE/js/game/render/athlete/body/index.js`:
```js
export async function createBodyFactory({ category, quality, kits, assetsBase }) // -> factory
// category 'F' | 'M'; kits: [kit0, kit1], kit = { shirt, shirtAccent, shorts, socks, number, gkShirt,
//   gkAccent, label } (CSS colours; label is the short club name printed on the chest)
// assetsBase: URL of assets/athletes/ (default: resolved from import.meta.url)
// factory.create(rosterEntry) -> body          rosterEntry from makeRoster (role, number, height, hand, look)
//   body.object3d      THREE.Group: origin between the feet on the floor, Y up, the character FACES +Z,
//                      left hand towards +X; built at the roster height (metres)
//   body.bones         { [name]: THREE.Bone } with the 53 game_engine names; body.root (the Root bone)
//   body.rest          { [name]: { head: Vector3, tail: Vector3, parent: string|null } } rest pose in model space
//   body.metrics       { height, eyeHeight, shoulderY, shoulderHalf, hipY, hipHalf, upperArm, forearm, hand,
//                        thigh, shin, footLength, ankleHeight } in metres, measured on this body
//   body.setDetail(n)  0 = close-up (replays, intro), 1 = gameplay, 2 = far / low tier
//   body.dispose()
// factory.dispose()
```
3. **What a body is**: a real human figure. Skin with a face (eyes with irises, eyebrows, lips),
   hands with fingers, an athletic build that differs with `look.build`, `look.muscle`, role and
   height, an individual face from `look.face` (blend several face detail targets so that no two
   players look alike), skin tone following `look.skin`, a hairstyle for each `look.hair` value
   (`braids, bun, ponytail, afro, short, shaved, locks, fade`) and `look.hairColor`. The roster of
   a Martinican club is mostly of African-Caribbean descent with a wide range of skin tones.
   A handball kit that is real geometry over the body, not paint: short-sleeved jersey with number
   front and back and the club label, shorts, socks, court shoes; the goalkeeper (`role === 'GK'`)
   wears a long-sleeved jersey in `gkShirt` colours and long trousers. Covered skin is removed, so
   nothing pokes through when limbs bend. No player names on shirts.
4. **Skinning**: the 53-bone `game_engine` rig, at most 4 normalised influences per vertex, clean
   deformation at shoulders, elbows, knees and hips for the extreme poses of this sport (arm
   raised above the head and cocked back, deep lunge, splits of a goalkeeper).
5. **Materials** that make skin look like skin and cloth like cloth under a low warm sun and sky
   light (soft specular on skin with a hint of subsurface warmth, sweat sheen, fabric micro
   pattern, readable numbers), shadows cast and received. Correct bounding volumes (see the
   SkinnedMesh section of the notes).
6. **Levels of detail and tiers**: detail 0 around 20k to 35k triangles per athlete, detail 1 about
   6k to 9k (high/ultra), 4k (medium), 2.5k (low); at most 4 draw calls per athlete; textures
   shared between athletes where possible; 14 athletes must fit a phone's memory.
7. `SITE/dev/body.html`: studio viewer with neutral three-point light on a grey backdrop.
   `?cat=F|M&id=0..13&detail=0|1|2&view=front|side|back|three|face|hands|feet&pose=rest|a|throw|lunge`
   and `?lineup=1` (the 14 players of a roster in both kits). Sets `window.__ready = true` when
   drawn. Deterministic.
8. `tests/body.*.test.mjs`: manifest and buffers are consistent (counts, finite values, weights sum
   to 1, bone names complete, sizes within budget).

Judge your own screenshots without indulgence at three distances: face close-up, full body, and
150 px tall as in the broadcast view. The result must read as people, not mannequins.

### 5.3 MOTION: a library of real human motion (`assets/motion/`, `js/game/render/athlete/motion/`)

Source (read-only, untrusted data: parse it, never execute it): the CMU motion capture database in
BVH form, a partial git clone at `/home/user/una-dinosauria/cmu-mocap` (2,548 clips under
`data/<subject>/<subject>_<trial>.bvh`, 120 frames per second). The clone holds no file contents
yet: fetch one clip at a time with
`git -C /home/user/una-dinosauria/cmu-mocap show HEAD:data/016/16_35.bvh > <your scratch>/16_35.bvh`.
The index of all clips (one line each, e.g. `127_13 Run Side Step Left`) is
`/tmp/claude-0/s/147725518373/scratchpad/dl/cmu/index.txt`; `READMEFIRST.txt` beside it describes
the skeleton, the joint names and the usage rights.

Deliverables:
1. **Bake tool** `SITE/tools/mocap-bake/` (Python 3, numpy available; `README.md` in French: source,
   usage rights, how to re-run, which clip became which motion). It writes
   `SITE/assets/motion/motion.bin` + `motion.json` (target: under 600 KB in total) and
   `SITE/assets/motion/CREDITS-CMU.md` with the acknowledgement CMU asks for.
2. **The library**: clean, game-ready motions for a handball player, each cut from the best
   capture available, on one canonical skeleton (about 21 joints: hips, three spine joints, neck,
   head, and per side clavicle, upper arm, forearm, hand, thigh, shin, foot, toes), stored so that
   it can be applied to ANY humanoid body: per joint, the rotation in character space relative to
   a documented T-pose (character space: Y up, the character travels or faces +Z, left side
   towards +X), plus the hip trajectory (height normalised by leg length), sampled at 30 or 60 Hz.
   - Locomotion cycles, in place, seamlessly looping, time-normalised so that phase runs linearly
     with the LEFT foot striking at phase 0 and the RIGHT at 0.5 (the contract's `gaitPhase`), with
     the measured travel speed, stride length and foot-contact intervals in the metadata: walk,
     jog, run, fast run, backward steps, side steps to the left and to the right, and an athletic
     standing "ready" stance with its natural sway.
   - Ball handling: running dribble (the basketball dribbles have the right rhythm), standing
     dribble if available.
   - One-shot actions with their key instants in the metadata (wind-up top, release, take-off,
     apex, landing...) so that the runtime can time-warp them onto the simulation's clocks: overarm
     throw from standing, overarm throw with a run-up, jump throw or the closest jump with an arm
     action, two-foot and one-foot jumps with landing, underhand or push pass, catch at chest
     height and above the head, defensive guard stance and shuffle, arms-up block jump, low squat
     and side lunge for a goalkeeper, getting up from the floor, a celebration, a dejected reaction.
   A missing motion is acceptable (the animation layer has procedural fallbacks); a bad one is not.
   Prefer one excellent clip to three mediocre ones. Remove the capture's own T-pose frames,
   foot sliding introduced by the cut, and jitter (light filtering only: keep the life in it).
3. **Loader** `SITE/js/game/render/athlete/motion/library.js` (pure JavaScript: no DOM and no
   three.js import, usable in Node tests):
```js
export async function loadMotionLibrary(baseUrl)      // fetches motion.json + motion.bin -> library
export function parseMotionLibrary(json, arrayBuffer) // same from memory (Node tests)
// library.joints        ordered joint names with parent indices and the T-pose direction and length of each bone
// library.clips[name]   { name, kind: 'cycle'|'oneshot'|'pose', duration, frames, speed, strideLength, contacts, events, source }
// samplePose(clip, time, out, { loop, mirror })   -> out.rot Float32Array (4 per joint, xyzw), out.hips [x, y, z], interpolated
// mirror: true gives the left-right mirrored motion (for left-handed players)
```
4. `SITE/dev/motion.html`: a viewer drawing the canonical skeleton as a solid stick figure with a
   floor grid: `?clip=<name>&t=<seconds>`, `?sheet=<name>&n=12` (contact sheet over the clip),
   `?all=1` (one representative pose of every clip, labelled). `window.__ready = true` when drawn.
5. `tests/motion.*.test.mjs`: unit quaternions, loops that close (pose distance between the last
   and first frame comparable to a normal frame step), monotonic phase, feet nearly still on the
   floor during their contact intervals, key instants ordered and present, mirror is an
   involution, total size within budget.

Look at your contact sheets (Read tool) before keeping a clip: the figure must look like an
athlete doing that action, with no flipped joint, no twisted limb and no drifting foot.

### 5.4 ANIM: `js/game/render/athlete/anim/**` and the public athlete API

```js
// js/game/render/athlete/index.js
export async function createAthleteFactory({ quality, category, kits, assetsBase }) // -> factory
// factory.create(rosterEntry) -> athlete
// athlete.object3d                           add it to the scene; update() places it in the world
// athlete.update(playerSnap, ballSnap, dt)   apply a snapshot and advance the animation by dt >= 0 seconds
// athlete.headPosition(outVector3)           world position just above the head (for markers)
// athlete.footPositions(outLeft, outRight)   world positions of the feet (contact shadows, step sounds)
// athlete.setDetail(n)                       forwarded to the body
// factory.poseSize                           number of floats of one recorded pose
// athlete.capturePose(float32Array, offset)  write the current full pose (world placement + bone rotations)
// athlete.applyPose(bufA, offA, bufB, offB, alpha)  show an interpolated recorded pose (replays, slow motion)
// athlete.dispose(); factory.dispose()
```
- World placement: `object3d.position = (x, y, z)` and `object3d.rotation.y = Math.PI / 2 - facing`
  (the body faces +Z in model space; the contract's forward is (cos facing, 0, sin facing)).
- **Real motion first, procedural control on top.** The base poses come from the motion library of
  section 5.3 (retargeted onto each body at load time from the body's own rest pose and bone
  lengths), blended by speed, direction and the simulation's clocks; procedural layers then make
  them obey the game exactly: IK brings hands to the authoritative ball and feet to their planted
  positions, the upper body aims where the snapshot says, limbs reach where `reachInfo()` says.
  Where the library has no suitable motion, pose procedurally. Think in model space (desired
  orientations per bone, converted to local rotations from the rest pose in `body.rest`), so
  nothing depends on bone roll conventions. Read bone lengths from the body, never assume them.
- Locomotion from velocity vs facing and `gaitPhase`: cycles of the library sampled at the
  simulation's gait phase and blended by speed and direction (forward, backward, sideways); the
  stance foot is pinned in world space from strike to lift-off (no skating); the pelvis drops
  rather than letting a knee hyperextend; the body leans into acceleration and turns. Forward run,
  back-pedal, side shuffle and standing are one continuous system.
- Every `stance` and `arm` state of the contract, timed on the snapshot clocks exactly as in the
  demos (captured one-shot motions are time-warped so that their key instants land on the
  simulation's: the release of a throw on the release tick, the apex of a jump on the apex).
  Throws are a kinetic chain (pelvis, trunk, shoulder, elbow, wrist, each a few hundredths of a
  second after the previous one) with anticipation and follow-through, and the hand meets the
  authoritative ball until the release tick; fingers grip the ball, open on release, spread to
  catch and block. The goalkeeper's saves bring the limb given by `reachInfo()` to the ball.
- Two-bone IK with pole vectors for arms and legs; the head and eyes track the ball or the target
  within human limits; breathing and small balance motion when idle.
- Transitions never pop: blend with per-joint inertialisation or critically damped springs.
- Deterministic and frame-rate independent (`dt` may be 1/60 or 1/240 for slow motion).
- `SITE/dev/athlete.html`: `?demo=<name>&t=<seconds>&cat=F|M` shows one athlete with the ball at
  that time of a demo in a studio set; `?sheet=<name>&n=10&from=..&to=..` lays out n athletes at
  successive times of the demo (a contact sheet: judge motion from one still); `?lineup=1`.
  Sets `window.__ready = true` when drawn. Deterministic.
- `tests/anim.*.test.mjs` (Node, importing `vendor/three/three.core.js` for the maths): no NaN in
  any demo; joint angles within human limits; the hand is within 4 cm of the ball surface while
  the ball is held and at the release tick; stance-foot drift under 2 cm between strike and
  lift-off at constant velocity; identical poses for identical input sequences.

Animation carries most of the realism. Author it by looking: contact sheets from two angles for
every state, then fix what looks robotic. Prefer fewer states done well.

### 5.5 VENUE: `js/game/render/pipeline.js` and `js/game/render/venue/`

```js
export function detectQuality()                     // -> 'low'|'medium'|'high'|'ultra' (throwaway context: caps, renderer string, quick benchmark)
export const LAYER_REFLECT = 1;                     // objects that must appear in the floor reflection enable this layer
export function createPipeline(canvas, { quality }) // -> pipeline; the tier is fixed for the life of the pipeline
// pipeline.renderer, pipeline.scene, pipeline.camera (PerspectiveCamera), pipeline.quality
// pipeline.setSize(width, height, pixelRatio)
// pipeline.setRenderScale(s)                 dynamic resolution (0.5..1), cheap, no recompilation
// pipeline.setLook(name)                     'court' (default exposure) | 'silhouette' (darker, for shots towards the sun)
// pipeline.setDepthOfField({ enabled, focus, aperture })   no-op on low tiers
// pipeline.precompile()                      async; compile every program behind the loading screen
// pipeline.render(dt)                        draws the scene through the whole chain
// pipeline.info()                            -> { calls, triangles, programs, quality, pixelRatio, renderScale }
// pipeline.dispose()

export function createVenue(pipeline, { quality, kits, clubShort, boardMessages }) // -> venue
// venue.update(dt, time)                     sea, palms, crowd, LED boards, flags
// venue.setCrowd(level 0..1)                 crowd agitation
// venue.netImpact(side, x, y, z, vx, vy, vz) the net of the goal at x = side * 20 bulges and settles
// venue.setContacts(float32Array, count)     [x, z, radius, strength] per contact (feet, bodies, ball): soft contact shadows
// venue.anchors                              named camera positions with a clear view: { tv, tvLow, goalLeft, goalRight,
//                                            cornerNE, ..., flyStart, flyEnd, penaltyShooter, penaltyKeeper } each { x, y, z }
// venue.sun                                  THREE.Vector3, direction towards the sun
// venue.dispose()

export function createBall(pipeline, { category }) // -> { object3d, update(ballSnap, dt), dispose() }  (original ball design, spin, motion stretch)
```
- **The place**: an original open-sided covered court ("plateau sportif couvert", a typical
  overseas-France sports structure: a light roof on a steel frame, no walls) on the shore near
  Fort-de-France at golden hour. Regulation court with exact markings (`COURT` constants; 5 cm
  lines, 8 cm goal line, 15 cm dashes on the 9 m line, 7 m and 4 m marks, substitution marks),
  glossy sports floor, regulation goals with two-colour banded posts and nets that react, benches
  and a scorer's table, LED perimeter boards carrying `boardMessages`, a small grandstand with an
  animated crowd on the +Z side (the TV camera stands above it), and beyond the open -Z side the
  landscape: lawn and a low sea wall, coconut palms moving in the trade wind, the Caribbean sea
  with sun glitter, a few yoles rondes (the Martinican racing boats: slender 10.5 m hulls without
  keel, one or two large rectangular spritsails in vivid colours, the crew leaning out on long
  poles) and anchored boats, the low green hills of the far shore, trade-wind cumulus clouds.
- **Nothing structural between the camera side and the court**: the roof is carried from behind
  the grandstand; slender columns only on the far side.
- **Light**: low sun, elevation about 17 degrees, coming from the far right (about 60 degrees to
  the right of the TV view axis, so its direction is roughly (+0.83, +0.29, -0.48)): bodies are
  rim-lit and side-lit, shadows 3 to 3.5 body heights long fall towards the near left, a warm sun
  patch reaches part of the floor under the eave. Sky and sea give the fill; players' camera-facing
  sides must stay readable. The golden look comes from the sky and the grade, not from
  under-exposing the court.
- **Rendering** (see the notes for what r188 offers and its traps): HDR with tone mapping and one
  grade shared by all tiers; antialiasing; soft sun shadows fitted to the court; contact shadows
  under feet and bodies (`setContacts`), because nothing else grounds the players; a real floor
  reflection of players, ball and goals on medium tiers and above (Fresnel, blurred by roughness,
  fading with height); environment lighting captured so that the roof matters; bloom kept subtle;
  depth of field for replays on high tiers; vignette and fine grain. The sun disc of the stock sky
  overflows half-float targets: handle it as the notes explain.
- **Tiers**: `low` must run on a 2019 entry-level phone (no reflection, no post chain beyond the
  grade, small shadow map), `medium` on a mid-range phone, `high` on a laptop with an integrated
  GPU, `ultra` on a desktop GPU. Runtime adaptation only through `setRenderScale` and uniforms.
- `SITE/dev/venue.html`: `?cam=tv|tvLow|goalLeft|corner|fly|sea|penalty&quality=...&look=...` with
  a few static dummy figures so that scale and lighting read; sets `window.__ready = true`.
  Deterministic for screenshots.

### 5.6 UI: `js/game/ui/`, `js/game/audio/`, styles in `css/game.css`

```js
export function createHud(root, { teams, kits })   // -> { update(snapshot), onEvent(event, snapshot), setVisible(b), dispose() }
export function createMenus(root, handlers)        // -> { showMain(defaults), showPause(), showResult(result), showHelp(), showLoading(progress, label), hide(), dispose() }
// handlers: { onStart({ mode, category, difficulty, halfSeconds }), onResume(), onRestart(), onQuit(), onJoin(result), onSettings({ quality, sound }) }
// result: { mode, score: [n, n], won, stats, penalties }
export function createControls(root)               // -> { read() -> { sx, sy, a, b, aimH?, aimV? }, setContext(userSnap.context), onPause(cb), onSkip(cb), dispose() }
export function createAudio()                      // -> { unlock(), onEvent(event, snapshot), setCrowd(level), setMuted(b), suspend(), resume(), dispose() }
export const STRINGS                               // every French string of the game UI in one module
```
- HUD in the DOM over the canvas, original broadcast style in the club colours: scoreboard (team
  shorts, score, clock mm:ss, half), contextual button labels, three step dots, 3-second ring,
  shot power gauge, referee messages in French for restarts, violations and goals ("Jet franc",
  "Marcher", "Engagement", "But !"...), shot speed in km/h after a goal, passive-play warning.
  (Markers in the 3D scene are drawn by the integration layer.)
- Controls: keyboard (arrows or ZQSD/WASD for the stick, Space or K = B, Shift or J = A, Escape or
  P = pause, Enter = skip), touch (floating virtual stick on the left half, two large buttons on
  the right with contextual labels "TIR"/"PASSE" in attack, "CONTRE"/"CHANGER" in defence, safe-area
  insets, pointer events, `touch-action: none`), gamepad if present. `sx` is screen right, `sy`
  screen down. A portrait phone shows a "tourne ton téléphone" hint.
- Menus: main (mode, category, difficulty, duration, "Regarder un match"), pause, help (controls
  and the few rules that matter, in simple words), result with a strong call to action to join the
  club, settings (quality, sound), loading. Fully usable with keyboard, touch and gamepad.
- Audio: procedural WebAudio only (crowd bed that swells with `setCrowd`, referee whistle, ball
  bounces, post, net, catch, shoe squeaks, cheer on goals, sea breeze); unlocked on the first user
  gesture; silent when the tab is hidden.
- `SITE/dev/ui.html`: HUD, menus and touch controls over a plain background, fed by a fake snapshot
  and event stream (`?screen=hud|main|pause|result|help|loading&touch=1`), `window.__ready`.

### 5.7 SITE: `index.html`, `css/site.css`, `js/site.js`, `js/config.js`
- One landing page whose only goal is the sign-up. The hero presents the game and launches it in
  a full-viewport overlay (`launchGame` from `js/game/main.js`, imported dynamically on the click so
  the engine is not downloaded before). Sections: why handball, the club (facts from config only),
  find your group by age, how to join in three steps, the sign-up form, FAQ, footer.
- `js/config.js` exports `CLUB`, the single place the club edits: names, location, contact
  channels, the destination of the form, kit colours, LED board messages. Empty values hide the
  matching parts of the page. Verified public facts to put there (each marked in a comment as "à
  confirmer par le club" where noted):
  - name `Martinique Université Club Handball`, short `MUC`, affiliated to the Fédération
    Française de Handball;
  - the handball section trains and plays at the **Hall des sports du campus universitaire de
    Schoelcher** (Université des Antilles, 97233 Schoelcher), a few minutes from Fort-de-France;
  - public channels published by the club itself: Facebook page
    `https://www.facebook.com/p/Martinique-Universit%C3%A9-Club-Handball-100061523032243/`,
    HelloAsso page (online membership) `https://www.helloasso.com/associations/martinique-universite-club-handball`,
    contact e-mail `muchandball972@gmail.com` (à confirmer);
  - teams seen in public listings: senior women, senior men, youth (under 13, under 15) (à
    confirmer for the current season);
  - NOT known, so absent until the club fills them in: training times, fees, phone number, club
    colours and logo, names of people.
  - General facts that may be stated (verified): a licence request goes through the club; a trial
    session is possible in agreement with the club; adults need a medical certificate for a first
    licence, minors a health questionnaire; the state "Pass'Sport" scheme can reduce the fee for
    eligible young people (give no amount and no date: they change every season, point to
    `pass.sports.gouv.fr` as plain text).
  - Age groups that exist in French handball (verified): BabyHand 3 to 5 years, école de hand 6 to
    10, then teams by age up to seniors (over 16), and leisure practice for adults. Present them
    as "ce qui existe au handball", and send people to the club for the groups actually open.
- The form (first name, age group, contact, message, consent line) never pretends to send. With a
  configured e-mail it opens the visitor's mail application with a prepared message (`mailto:`) and
  offers "copier le message"; it also offers the HelloAsso and Facebook links when configured. With
  nothing configured it says what is missing. No data is stored or sent anywhere by the site.
- No tracking, no cookie. Readable without JavaScript; the game needs it. Accessible (landmarks,
  focus states, contrast, reduced motion), responsive from 320 px, fast (no engine code before the
  click). The hero uses a poster image `assets/site/poster.jpg` if it exists (the lead will capture
  it from the real game); design the hero so it also looks good without it.
- `README.md` in French for the club: what the site is, how to edit `js/config.js`, how to host it.

### 5.8 INTEGRATION: `js/game/main.js`, `world.js`, `camera.js`, `replay.js`

```js
export async function launchGame(container, { club, onExit, onJoin, autostart, quality }) // -> { destroy() }
```
- Fixed-step loop (60 Hz simulation, accumulator, interpolation between the two latest snapshots),
  pause on hidden tab, quality detection and dynamic resolution, loading screen with precompile.
- World: pipeline + venue + ball + 14 athletes + 3D markers (controlled player, pass target, aim
  reticle on the goal) + contact shadows fed from the athletes' feet.
- Camera director: intro fly-in (skippable), broadcast follow camera (damped, looks ahead of the
  attack, tighter framing on phones so athletes stay tall enough), replay cameras chosen by rules
  (subject visible, nothing close to the lens, sun angle), 7 m cameras, result orbit. The screen
  stick is rotated into world axes with the gameplay camera.
- Replays: a pose tape (ring buffer of `capturePose` data for the 14 athletes and the ball) lets
  goals be replayed in smooth slow motion from another angle while the simulation is frozen;
  skippable; depth of field tracks the ball.
- Flow: main menu -> match or 7 m -> result -> call to action (`onJoin(result)`).
- First seconds: the match opens with the user's team in attack with the ball, and one short hint.
- `SITE/dev/game.html` runs the game standalone. URL parameters (also honoured through
  `launchGame` options): `?auto=1&mode=match|penalties&cat=F|M&difficulty=..&seed=..&quality=..&demo=1&cam=..&t=<seconds to simulate before the first frame>&freeze=1`.
- Debug handle `window.__game` for tests: `{ ready, snapshot(), stepFrames(n), setInput(input),
  setCamera(mode), info() }`; `window.__ready = true` when a frame of the requested state is drawn.

## 6. Testing and tools

- `node --test tests/<your-prefix>.*.test.mjs` for your own tests; the whole suite
  (`node --test tests/*.test.mjs`) must be green when you finish.
- `node tools/shot.mjs --path "/dev/athlete.html?demo=jumpShot" --ready --width 960 --height 540 --out /tmp/claude-0/s/147725518373/scratchpad/work/<module>/x.png`
  takes a screenshot in headless Chromium (software WebGL2) and prints console errors and warnings;
  exit code 1 on a page error or a failed request. `tools/browser.mjs` exports `withPage()` for
  scripted scenarios. `require('playwright')` works from anywhere; never run `playwright install`.
- Software rendering is slow (0.1 to 0.5 s per frame with the full pipeline) and several engineers
  share the same 4 cores: use small viewports while iterating, render few frames, step frames
  explicitly instead of waiting on timers, allow generous timeouts, retry once on a timeout.
- **Look at your own screenshots** (Read tool) and iterate until the result is good, not just until
  it runs. Judge with a critical eye: proportions, lighting, readability, motion.

## 7. Definition of done (every module)

Works in the headless browser with zero console errors and zero three.js warnings; meets its API
exactly; its dev viewer or tests demonstrate it; your final report lists what was built, what was
verified and how, known weaknesses, and anything you would ask another owner to change.
