# SIM module notes (owner: SIM engineer)

Files owned: SITE/js/game/sim/** except contracts.js, body.js, demo.js; SITE/tests/sim.*.test.mjs; SITE/dev/sim2d.html

## Architecture (js/game/sim/)
- tuning.js    constants by difficulty / category
- state.js     match state M, players, emit(), setStance/setArm, frames
- ballphys.js  ball flight, bounce, posts (swept rounded squares), nets, walls, body spheres (swept), launch solver
- handling.js  take/release/drop ball, catches, contact outcomes (save, block), possession
- motion.js    steering with accel/turn limits, jumps, separation, goal-area hold, gait clock + step count
- actions.js   arm/stance FSM: gather, windup, throw, jump shot, orders (orderPass, orderShot)
- rules.js     referee: clock, goal, out, restarts (taker fetch / toss), violations, fouls, passive
- team.js      shared AI helpers (lanes, shot quality), attack.js, defence.js, keeper.js
- user.js      Input -> orders, control switching, assists
- penalties.js 7 m shoot-out
- index.js     createMatch

## Decisions
- Clock runs in PLAY and in RESTART once the taker is ready; stopped in GOAL / restart preparation.
- Posts: centre x = side*19.96, z = +-1.54, crossbar centre y = 2.04 (rear face flush with x = 20).
- Goal when ball centre passes side*(20 + R) inside the mouth.
- Dead-ball delivery: taker fetches a near ball, otherwise the ball is lobbed to the taker ("toss", no body collisions).

## Status
(see bottom, updated after each milestone)
