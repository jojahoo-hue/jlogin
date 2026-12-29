// Checks the shared foundation: contracts, body model and canonical demo sequences.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARM, BALL_STATE, COURT, goalDistance, inGoalArea, inFreeThrowZone, pointAtGoalDistance, makeRoster, makeRng } from '../js/game/sim/contracts.js';
import { ARM_REACH, REF_HEIGHT, shoulderWorld, handSign, bodyColliders, reachInfo } from '../js/game/sim/body.js';
import { DEMOS, makeDemo } from '../js/game/sim/demo.js';

test('goal-area geometry', () => {
  assert.equal(goalDistance(14, 0, 1), 6);
  assert.ok(inGoalArea(14.01, 0, 1));
  assert.ok(!inGoalArea(13.9, 0, 1));
  assert.ok(inGoalArea(20, 7.4, 1)); // on the goal line, 5.9 m from the post
  assert.ok(!inGoalArea(20, 7.6, 1));
  assert.ok(inFreeThrowZone(12, 0, 1));
  assert.ok(inGoalArea(-14.5, 1, -1));
  const p = pointAtGoalDistance(15, 4, 1, COURT.freeThrowRadius);
  assert.ok(Math.abs(goalDistance(p.x, p.z, 1) - 9) < 1e-9);
});

test('roster is deterministic and well formed', () => {
  const a = makeRoster('F', 3);
  const b = makeRoster('F', 3);
  assert.deepEqual(a, b);
  assert.equal(a.length, 14);
  assert.equal(a[0].role, 'GK');
  assert.equal(a[7].role, 'GK');
  for (const p of a) assert.ok(p.height > 1.55 && p.height < 2.05, `height ${p.height}`);
  const r = makeRng(42);
  for (let i = 0; i < 1000; i++) { const v = r(); assert.ok(v >= 0 && v < 1); }
});

for (const name of DEMOS) {
  for (const opts of [{ category: 'F' }, { category: 'M', hand: 'L' }]) {
    test(`demo ${name} ${JSON.stringify(opts)} respects the body model`, () => {
      const demo = makeDemo(name, opts);
      const dt = 1 / 60;
      const steps = Math.round((demo.duration * 2.2) / dt);
      let prev = null;
      let everHeld = false, everFlight = false, everLoose = false, maxJump = 0;
      let lastT = 0;
      for (let i = 0; i < steps; i++) {
        const { player: p, ball: b, t } = demo.step(dt);
        const looped = t < lastT; lastT = t;
        for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'facing', 'armT', 'stanceT', 'dribblePhase']) assert.ok(Number.isFinite(p[k]), `player.${k}`);
        for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) assert.ok(Number.isFinite(b[k]), `ball.${k}`);
        assert.ok(p.y >= 0, 'player above floor');
        maxJump = Math.max(maxJump, p.y);
        const s = p.height / REF_HEIGHT;
        if (p.hasBall) {
          everHeld = true;
          assert.equal(b.state, BALL_STATE.HELD);
          assert.ok(b.y >= b.radius - 1e-9, 'held ball above floor');
          if (p.arm !== ARM.DRIBBLE && !(p.arm === ARM.CARRY && p.armT < 0.15)) { // the first 0.15 s of CARRY is the gather
            const sh = shoulderWorld(p, handSign(p));
            const d = Math.hypot(b.x - sh.x, b.y - sh.y, b.z - sh.z);
            assert.ok(d <= (ARM_REACH + 0.06) * s, `${name}: ball ${d.toFixed(3)} m from shoulder with arm ${p.arm} at t=${t.toFixed(2)}`);
          }
          if (prev && prev.held && !looped) {
            const jump = Math.hypot(b.x - prev.x, b.y - prev.y, b.z - prev.z);
            assert.ok(jump < 0.35, `${name}: held ball jumped ${jump.toFixed(3)} m in one tick at t=${t.toFixed(2)} (arm ${p.arm})`);
          }
        }
        if (b.state === BALL_STATE.FLIGHT) everFlight = true;
        if (b.state === BALL_STATE.LOOSE) everLoose = true;
        const cols = bodyColliders(p);
        assert.ok(cols.length >= 3);
        for (const c of cols) assert.ok(Number.isFinite(c.x + c.y + c.z + c.r));
        if (p.arm === ARM.REACH) { const ri = reachInfo(p); assert.ok(Number.isFinite(ri.x + ri.y + ri.z)); }
        prev = { x: b.x, y: b.y, z: b.z, held: p.hasBall };
      }
      if (['setShot', 'hipShot', 'jumpShot', 'pass', 'catch'].includes(name)) assert.ok(everHeld && everFlight, 'ball is held then thrown');
      if (['gkSaveHigh', 'gkSaveLow', 'gkDive', 'block'].includes(name)) assert.ok(everLoose, `${name}: the shot is deflected`);
      if (name === 'jumpShot') assert.ok(maxJump > 0.4 && maxJump < 0.7, `jump apex ${maxJump}`);
    });
  }
}
