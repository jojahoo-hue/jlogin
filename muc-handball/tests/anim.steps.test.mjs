// ANIM: nothing in a body moves from one place to another in a single frame. The pop filter (smooth.js) sees
// to the bones the layers pose; the limbs the constraints place (a hand on the ball or on a collider, a foot
// on the floor) do not pass through it, and each of them once made steps of its own: a forearm turned 100 to
// 130 degrees about its length in one frame (the two sides of the wrist limit, a nearly straight arm, a grip
// changed at once), a foot was put 25 cm away (a runner who stops, a landing). And the celebration moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemo, makeAthlete, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { toWorld } from '../js/game/render/athlete/anim/dev/measure.js';
import { DEMOS } from '../js/game/sim/demo.js';
import { createMatch, DT } from '../js/game/sim/index.js';
import { BOTS } from '../js/game/sim/testkit.js';
import { J, NB } from '../js/game/render/athlete/anim/rig.js';

const ARM = [J.UARM_L, J.LARM_L, J.HAND_L, J.UARM_R, J.LARM_R, J.HAND_R];
const LEG = [J.CALF_L, J.FOOT_L, J.BALL_L, J.CALF_R, J.FOOT_R, J.BALL_R];
const BODIES = [{ category: 'F', hand: 'R' }, { category: 'M', hand: 'L' }, { category: 'F', hand: 'L' }, { category: 'M', hand: 'R' }];
// Largest values today: 63 degrees, 18.4 m/s (the end of the scripted dive, whose body stops dead), 11.0 m/s
// (the landing of the jump shot). Before: 131 degrees, 30 m/s, 15.5 m/s.
const MAX_ARM_TURN = 82; // degrees in one frame of 1/60 s, local rotation of an arm bone (a throw reaches about 60)
const MAX_ARM_JOLT = 23; // m/s: change of the velocity of an elbow or a wrist (model space) in one frame
const MAX_LEG_JOLT = 13.5; // m/s: the same for a knee, an ankle, the ball of a foot
// Where a dive meets the floor the legs keep their motion (the lower foot was put on the floor in that frame,
// 17 cm down: 11.6 m/s; today 1.5 m/s at most in those frames).
const MAX_DIVE_FLOOR_JOLT = 5; // m/s, leg joints, in the three frames from the one in which a diving body lands

test('no arm bone turns and no limb is moved by a step in one frame, in any demo', () => {
  const worst = { turn: 0, arm: 0, leg: 0, floor: 0 };
  for (const body of BODIES) {
    for (const name of DEMOS) {
      const q1 = new Float64Array(NB * 4), p1 = new Float64Array(NB * 3), v1 = new Float64Array(NB * 3);
      let n = 0, lastY = 0, floorN = 9;
      runDemo(name, body, ({ t, anim, dt, player }) => {
        const q = anim.local, P = anim.P;
        const at = `${name} ${body.category}/${body.hand} t=${t.toFixed(2)}`;
        if (player.stance === 'dive' && lastY > 0 && player.y <= 0) floorN = 0;
        lastY = player.y; floorN++;
        for (const j of [...ARM, ...LEG]) {
          const o = j * 4, k = j * 3;
          const arm = ARM.includes(j);
          if (n >= 1 && arm) {
            const d = Math.abs(q[o] * q1[o] + q[o + 1] * q1[o + 1] + q[o + 2] * q1[o + 2] + q[o + 3] * q1[o + 3]);
            const deg = 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
            worst.turn = Math.max(worst.turn, deg);
            assert.ok(deg < MAX_ARM_TURN, `${at}: bone ${j} turns ${deg.toFixed(0)} degrees in one frame`);
          }
          const vx = (P[k] - p1[k]) / dt, vy = (P[k + 1] - p1[k + 1]) / dt, vz = (P[k + 2] - p1[k + 2]) / dt;
          if (n >= 2) {
            const dv = Math.hypot(vx - v1[k], vy - v1[k + 1], vz - v1[k + 2]);
            worst[arm ? 'arm' : 'leg'] = Math.max(worst[arm ? 'arm' : 'leg'], dv);
            assert.ok(dv < (arm ? MAX_ARM_JOLT : MAX_LEG_JOLT), `${at}: joint ${j} changes its velocity by ${dv.toFixed(1)} m/s in one frame`);
            if (!arm && floorN <= 3 && player.stance === 'dive') {
              worst.floor = Math.max(worst.floor, dv);
              assert.ok(dv < MAX_DIVE_FLOOR_JOLT, `${at}: joint ${j} changes its velocity by ${dv.toFixed(1)} m/s as the diving body meets the floor`);
            }
          }
          v1[k] = vx; v1[k + 1] = vy; v1[k + 2] = vz;
        }
        q1.set(q); p1.set(P); n++;
      });
    }
  }
  console.log(`# anim steps: largest turn of an arm bone in a frame ${worst.turn.toFixed(0)} deg, largest change of velocity in a frame: arm joints ${worst.arm.toFixed(1)} m/s, leg joints ${worst.leg.toFixed(1)} m/s (${worst.floor.toFixed(1)} m/s where a dive meets the floor)`);
});

test('a celebration moves: the body bends and jumps, the fists or the open arms go up and down', () => {
  const a = vec(), b = vec();
  for (const id of [3, 4, 5]) { // the three celebrations (the player's id chooses)
    for (const category of ['F', 'M']) {
      let hipLo = 9, hipHi = -9, handLo = 9, handHi = -9, footHi = 0, footLo = 9, n = 0;
      runDemo('celebrate', { category, id }, ({ t, player, athlete, anim }) => {
        if (t < 1.9 || Math.hypot(player.vx, player.vz) > 0.05) return; // standing (the demo runs first)
        const P = anim.P, T = anim.ctx.T;
        const hand = P[T.H * 3 + 1] - P[T.U * 3 + 1];
        hipLo = Math.min(hipLo, P[1]); hipHi = Math.max(hipHi, P[1]);
        handLo = Math.min(handLo, hand); handHi = Math.max(handHi, hand);
        athlete.footPositions(a, b);
        const low = Math.min(a.y, b.y);
        footHi = Math.max(footHi, low); footLo = Math.min(footLo, low);
        n++;
      });
      const at = `celebration of player ${id} (${category})`;
      assert.ok(n > 40, `${at}: ${n} standing frames were looked at`);
      assert.ok(hipHi - hipLo > 0.1, `${at}: the hips travel ${((hipHi - hipLo) * 100).toFixed(0)} cm up and down`);
      assert.ok(handHi - handLo > 0.12, `${at}: the hand travels ${((handHi - handLo) * 100).toFixed(0)} cm against its shoulder`);
      assert.ok(handHi > 0.2, `${at}: the hand goes ${(handHi * 100).toFixed(0)} cm above its shoulder`);
      assert.ok(footHi - footLo > 0.03, `${at}: both feet leave the floor, the lower one by ${((footHi - footLo) * 100).toFixed(1)} cm`);
    }
  }
});

// The demos are scripted: one player, straight runs, no opponent. In a match the simulation turns players
// while they run, changes its mind, pushes them; and a visitor does what no AI does. What is looked at here is
// what the eye sees: where the ankles and the hands are in the hall. The second difference of such a point
// over three frames, |P(t) - 2 P(t-1) + P(t-2)|, is the distance by which it is not where its motion had it
// going: 0.1 m is a running foot that strikes the floor, 0.5 m is a limb that was put somewhere else.
// Found in matches and gone: both feet given new places in the frame a runner who turns changes between
// running and side steps (938 jumps of more than 0.5 m in 8 matches, 5165 of more than 0.25 m), a foot back
// from a leg save in one frame (1.28 m), raised hands brought down and up again when a blocker jumps (0.95 m),
// hands sent 1.6 m away and back when the point where a ball will be caught changes, hands held on a catch point
// that two arms cannot reach (they flipped between two solutions while the ball came nearer: 61 of the 86 jumps of
// a hand in these matches), a blocker's raised hands put back at the ready when the block starts again at the
// take-off (0.9 m), the throwing hand put at once on a ball that is suddenly held a metre away (a keeper's save
// turned into a catch: 1.2 m), a ball put on its bounce in one tick when a dribble starts before it is gathered (0.8 m).
const STEP_MATCHES = [
  // [category, bot, seed, level]
  ['F', 'ai', 3, 'normal'],
  ['M', 'idle', 4, 'normal'], ['F', 'idle', 85, 'hard'],
  ['F', 'casual', 11, 'normal'], ['M', 'casual', 36, 'easy'],
  ['F', 'alwaysPass', 21, 'normal'], ['M', 'alwaysPass', 50, 'hard'],
  ['F', 'random', 33, 'normal'], ['M', 'random', 64, 'hard'],
  ['M', 'alwaysShoot', 2, 'normal'], ['F', 'alwaysShoot', 9, 'easy'],
];
const MAX_FOOT_STEP = 0.7; // m (today at most 0.47: the hips come up in one frame when a ball caught at full stretch becomes a carry)
const MAX_HAND_STEP = 1.1; // m (today at most 0.87, it was 1.24: see the end of the test)
const POINTS = [['foot', J.FOOT_L], ['foot', J.FOOT_R], ['hand', J.HAND_L], ['hand', J.HAND_R]];

test('in matches (AI and the user bots) no foot and no hand is put somewhere else in one frame', () => {
  const worst = { foot: [0, ''], hand: [0, ''] };
  const over = { foot: 0, hand: 0 }; // second differences over 0.25 m (feet), 0.5 m (hands)
  const W = [0, 0, 0];
  let frames = 0;
  for (const [category, botName, seed, difficulty] of STEP_MATCHES) {
    const match = createMatch({ seed, userTeam: botName === 'ai' ? -1 : 0, halfSeconds: 30, category, difficulty });
    const bot = botName === 'ai' ? null : botName === 'casual' || botName === 'random' ? BOTS[botName](seed) : BOTS[botName]();
    const athletes = match.roster.map((e) => makeAthlete(e, category));
    const a = Array.from({ length: 14 }, () => new Float64Array(12)), b = Array.from({ length: 14 }, () => new Float64Array(12));
    const n = new Int32Array(14);
    let snap = match.snapshot(), prev = snap;
    for (let tick = 0; tick < 60 * 90 && snap.match.phase !== 'fullTime'; tick++) {
      if (bot) match.step(bot(snap, tick)); else match.step();
      prev = snap; snap = match.snapshot();
      for (let i = 0; i < 14; i++) {
        const p = snap.players[i], q = prev.players[i];
        athletes[i].update(p, snap.ball, DT);
        // (the cut to the new ends at half-time is a cut: the only place where a body is put somewhere else)
        if (!p.onCourt || Math.hypot(p.x - q.x, p.z - q.z) > 0.25) { n[i] = 0; continue; }
        frames++;
        const P = athletes[i].anim.P;
        for (let c = 0; c < 4; c++) {
          const [kind, j] = POINTS[c];
          toWorld(athletes[i].anim, P[j * 3], P[j * 3 + 1], P[j * 3 + 2], W);
          const o = c * 3;
          if (n[i] >= 2) {
            const d = Math.hypot(W[0] - 2 * a[i][o] + b[i][o], W[1] - 2 * a[i][o + 1] + b[i][o + 1], W[2] - 2 * a[i][o + 2] + b[i][o + 2]);
            if (d > (kind === 'foot' ? 0.25 : 0.5)) over[kind]++;
            if (d > worst[kind][0]) worst[kind] = [d, `${category} ${botName} seed ${seed} t=${snap.time.toFixed(2)} player ${i} ${q.stance}/${q.arm} > ${p.stance}/${p.arm}`];
          }
          b[i][o] = a[i][o]; b[i][o + 1] = a[i][o + 1]; b[i][o + 2] = a[i][o + 2];
          a[i][o] = W[0]; a[i][o + 1] = W[1]; a[i][o + 2] = W[2];
        }
        n[i]++;
      }
    }
  }
  console.log(`anim steps in ${STEP_MATCHES.length} matches, ${frames} athlete-frames: an ankle is at most ${worst.foot[0].toFixed(2)} m from where its motion had it going (${worst.foot[1]}), ${over.foot} times more than 0.25 m; a hand at most ${worst.hand[0].toFixed(2)} m (${worst.hand[1]}), ${over.hand} times more than 0.5 m`);
  assert.ok(worst.foot[0] < MAX_FOOT_STEP, `${worst.foot[1]}: an ankle is put ${worst.foot[0].toFixed(2)} m from where its motion had it going`);
  assert.ok(worst.hand[0] < MAX_HAND_STEP, `${worst.hand[1]}: a hand is put ${worst.hand[0].toFixed(2)} m from where its motion had it going`);
  // As found: one ankle in 390 athlete-frames was moved by more than 0.25 m in a frame; today one in 25 000.
  assert.ok(over.foot < frames / 5000, `${over.foot} ankles in ${frames} athlete-frames are more than 0.25 m from where their motion had them going`);
  // Hands: one in 9 000 athlete-frames was moved by more than 0.5 m in a frame; today one in 77 000 (10 in these
  // matches). What is left: the helping hand of a keeper who takes the ball in a dive (0.87 m, the elbow changes
  // side), a ball caught at full stretch that becomes a carry (0.6 m), arms raised at the edge of their reach.
  assert.ok(over.hand < frames / 30000, `${over.hand} hands in ${frames} athlete-frames are more than 0.5 m from where their motion had them going`);
});
