// ANIM: nothing in a body moves from one place to another in a single frame. The pop filter (smooth.js) sees
// to the bones the layers pose; the limbs the constraints place (a hand on the ball or on a collider, a foot
// on the floor) do not pass through it, and each of them once made steps of its own: a forearm turned 100 to
// 130 degrees about its length in one frame (the two sides of the wrist limit, a nearly straight arm, a grip
// changed at once), a foot was put 25 cm away (a runner who stops, a landing). And the celebration moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemo, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { DEMOS } from '../js/game/sim/demo.js';
import { J, NB } from '../js/game/render/athlete/anim/rig.js';

const ARM = [J.UARM_L, J.LARM_L, J.HAND_L, J.UARM_R, J.LARM_R, J.HAND_R];
const LEG = [J.CALF_L, J.FOOT_L, J.BALL_L, J.CALF_R, J.FOOT_R, J.BALL_R];
const BODIES = [{ category: 'F', hand: 'R' }, { category: 'M', hand: 'L' }, { category: 'F', hand: 'L' }, { category: 'M', hand: 'R' }];
// Largest values today: 63 degrees, 18.4 m/s (the end of a dive), 11.6 m/s. Before: 131 degrees, 30 m/s, 15.5 m/s.
const MAX_ARM_TURN = 82; // degrees in one frame of 1/60 s, local rotation of an arm bone (a throw reaches about 60)
const MAX_ARM_JOLT = 23; // m/s: change of the velocity of an elbow or a wrist (model space) in one frame
const MAX_LEG_JOLT = 13.5; // m/s: the same for a knee, an ankle, the ball of a foot

test('no arm bone turns and no limb is moved by a step in one frame, in any demo', () => {
  const worst = { turn: 0, arm: 0, leg: 0 };
  for (const body of BODIES) {
    for (const name of DEMOS) {
      const q1 = new Float64Array(NB * 4), p1 = new Float64Array(NB * 3), v1 = new Float64Array(NB * 3);
      let n = 0;
      runDemo(name, body, ({ t, anim, dt }) => {
        const q = anim.local, P = anim.P;
        const at = `${name} ${body.category}/${body.hand} t=${t.toFixed(2)}`;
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
          }
          v1[k] = vx; v1[k + 1] = vy; v1[k + 2] = vz;
        }
        q1.set(q); p1.set(P); n++;
      });
    }
  }
  console.log(`# anim steps: largest turn of an arm bone in a frame ${worst.turn.toFixed(0)} deg, largest change of velocity in a frame: arm joints ${worst.arm.toFixed(1)} m/s, leg joints ${worst.leg.toFixed(1)} m/s`);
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
