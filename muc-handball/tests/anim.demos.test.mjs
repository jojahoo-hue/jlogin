// ANIM: the scripted demos of the simulation, animated in Node on the real rest poses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemo, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { jointAngles, JOINT_LIMITS, palmToBall, limbPoint } from '../js/game/render/athlete/anim/dev/measure.js';
import { DEMOS } from '../js/game/sim/demo.js';
import { isReleaseTick, reachInfo, blockHand } from '../js/game/sim/body.js';
import { POSE_SIZE } from '../js/game/render/athlete/anim/athlete.js';

const BODIES = [{ category: 'F', hand: 'R' }, { category: 'M', hand: 'L' }];
const label = (o) => `${o.category}/${o.hand}`;

test('every demo gives finite, normalised rotations and joints inside human ranges', () => {
  const ang = {};
  for (const body of BODIES) {
    for (const name of DEMOS) {
      runDemo(name, body, ({ t, anim }) => {
        const q = anim.local;
        for (let j = 0; j < q.length; j += 4) {
          const n = q[j] * q[j] + q[j + 1] * q[j + 1] + q[j + 2] * q[j + 2] + q[j + 3] * q[j + 3];
          assert.ok(Math.abs(n - 1) < 1e-6, `${name} ${label(body)} t=${t.toFixed(2)}: bone ${j / 4} is not a unit rotation (${n})`);
        }
        for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(anim.pelvis[c]), `${name}: pelvis not finite`);
        for (let c = 0; c < 6; c++) assert.ok(Number.isFinite(anim.fingers[c]), `${name}: fingers not finite`);
        jointAngles(anim, ang);
        for (const k in ang) {
          const lim = JOINT_LIMITS[k.replace(/[LR]$/, '')];
          assert.ok(ang[k] >= lim[0] && ang[k] <= lim[1], `${name} ${label(body)} t=${t.toFixed(2)}: ${k} = ${ang[k].toFixed(0)} deg, outside ${lim[0]}..${lim[1]}`);
        }
      });
    }
  }
});

test('the throwing hand is on the ball while it is held and at the tick of the release', () => {
  const worst = {};
  for (const body of [...BODIES, { category: 'F', hand: 'L' }, { category: 'M', hand: 'R' }]) {
    for (const name of ['carry', 'setShot', 'hipShot', 'jumpShot', 'pass', 'catch']) {
      let releases = 0;
      runDemo(name, body, ({ t, player, ball, anim, dt }) => {
        const release = isReleaseTick(player, dt);
        if (release) releases++;
        const held = player.hasBall && player.arm !== 'dribble';
        if (!held && !release) return;
        const d = palmToBall(anim, 0, ball);
        worst[name] = Math.max(worst[name] || 0, d);
        assert.ok(d < 0.04, `${name} ${label(body)} t=${t.toFixed(2)} (${player.arm}${release ? ', release' : ''}): palm ${(d * 100).toFixed(1)} cm from the ball`);
      });
      if (name !== 'carry') assert.ok(releases >= 1, `${name}: the demo releases the ball`);
    }
  }
});

test('blocking and saving limbs are where the simulation has its colliders', () => {
  const o = [0, 0, 0];
  for (const body of BODIES) {
    for (const name of ['block', 'gkSaveHigh', 'gkSaveLow', 'gkDive']) {
      let checked = 0;
      runDemo(name, body, ({ t, player, anim }) => {
        // The simulation moves its colliders the way a limb moves (ease-in-out from the ready position): the
        // shown limb is on its collider from the first frame of the reach to the last.
        if (player.arm === 'reach') {
          // At the very end of a dive the body is on the floor and the hand comes down with it.
          if (player.stance === 'dive' && player.stanceT > 0.75 * player.stanceDur) return;
          const ri = reachInfo(player);
          limbPoint(anim, ri.limb, o);
          const d = Math.hypot(o[0] - ri.x, o[1] - ri.y, o[2] - ri.z);
          checked++;
          // (a foot is wherever its stride has it when a leg save starts, which is not where the collider starts
          // from: it takes 0.1 s to get onto it, the shortest reach there is, and does not jump there)
          const going = ri.limb.startsWith('foot') && player.armT < 0.1 + 1e-6;
          assert.ok(d < (going ? 0.3 : 0.1), `${name} ${label(body)} t=${t.toFixed(2)}: ${ri.limb} is ${(d * 100).toFixed(1)} cm from its collider`);
        } else if (player.arm === 'block') {
          for (const s of [1, -1]) {
            const h = blockHand(player, s);
            limbPoint(anim, s > 0 ? 'handR' : 'handL', o);
            const d = Math.hypot(o[0] - h.x, o[1] - h.y, o[2] - h.z);
            checked++;
            assert.ok(d < 0.1, `${name} ${label(body)} t=${t.toFixed(2)}: blocking hand ${(d * 100).toFixed(1)} cm from its collider`);
          }
        }
      });
      assert.ok(checked > 5, `${name}: limbs were checked`);
    }
  }
});

test('a planted foot stays where it struck the floor until it lifts off (constant velocity)', () => {
  const feet = [vec(), vec()];
  for (const body of BODIES) {
    for (const name of ['walk', 'run', 'sprint', 'backpedal']) {
      const start = [null, null];
      const pinnedFrames = [0, 0];
      let frames = 0, strikes = 0, worst = 0;
      runDemo(name, body, ({ t, i, athlete, anim }) => {
        athlete.footPositions(feet[0], feet[1]);
        frames++;
        for (let f = 0; f < 2; f++) {
          if (anim.feet[f].pinned) {
            pinnedFrames[f]++;
            if (!start[f]) {
              start[f] = [feet[f].x, feet[f].z];
              if (i > 5) {
                // The strike follows the simulation's gait clock: left at phase 0, right at 0.5.
                let ph = anim.phase - f * 0.5;
                ph -= Math.round(ph);
                assert.ok(Math.abs(ph) < 0.12, `${name} ${label(body)} t=${t.toFixed(2)}: foot ${f} planted at phase offset ${ph.toFixed(2)}`);
                strikes++;
              }
            }
            const d = Math.hypot(feet[f].x - start[f][0], feet[f].z - start[f][1]);
            if (d > worst) worst = d;
            // The marker is the ball of the foot: a little above the floor at a heel strike, never high.
            assert.ok(feet[f].y < 0.15, `${name} ${label(body)} t=${t.toFixed(2)}: a planted foot is at ${feet[f].y.toFixed(2)} m`);
          } else start[f] = null;
        }
      });
      assert.ok(worst < 0.02, `${name} ${label(body)}: planted foot drifts ${(worst * 100).toFixed(1)} cm`);
      assert.ok(strikes >= 5, `${name}: several strikes seen (${strikes})`);
      for (let f = 0; f < 2; f++) {
        const share = pinnedFrames[f] / frames;
        assert.ok(share > 0.15 && share < 0.8, `${name} ${label(body)}: foot ${f} planted ${(share * 100).toFixed(0)} % of the time`);
      }
    }
  }
});

test('feet stay on or above the floor, the head marker above the body', () => {
  const feet = [vec(), vec()];
  const head = vec();
  for (const name of DEMOS) {
    runDemo(name, BODIES[0], ({ t, athlete, player }) => {
      athlete.footPositions(feet[0], feet[1]);
      athlete.headPosition(head);
      assert.ok(feet[0].y > -0.012 && feet[1].y > -0.012, `${name} t=${t.toFixed(2)}: a foot is under the floor (${feet[0].y.toFixed(3)}, ${feet[1].y.toFixed(3)})`);
      assert.ok(Number.isFinite(head.x + head.y + head.z) && head.y > 0.2, `${name}: head marker`);
      if ((player.stance === 'free' || player.stance === 'defend' || player.stance === 'gkReady') && player.stanceT > 0.6) {
        assert.ok(head.y > player.height * 0.7, `${name} t=${t.toFixed(2)}: head marker at ${head.y.toFixed(2)} m for a standing player`);
        assert.ok(Math.hypot(head.x - player.x, head.z - player.z) < 0.75, `${name}: head marker over the player`);
      }
    });
  }
});

test('identical inputs give identical poses, whatever happened before a reset', () => {
  for (const name of ['run', 'jumpShot', 'gkDive', 'catch']) {
    const a = new Float32Array(POSE_SIZE), b = new Float32Array(POSE_SIZE);
    const poses = [];
    runDemo(name, BODIES[0], ({ athlete }) => { athlete.capturePose(a, 0); poses.push(Array.from(a)); });
    let k = 0;
    runDemo(name, BODIES[0], ({ athlete, t }) => {
      athlete.capturePose(b, 0);
      assert.deepEqual(Array.from(b), poses[k++], `${name} t=${t.toFixed(2)}: second run differs`);
    });
  }
});

// The frame rate: see tests/anim.rates.test.mjs (a whole match shown at several display rates and compared at
// common instants). The scripted demos cannot tell: sim/demo.js integrates with the dt it is given.
