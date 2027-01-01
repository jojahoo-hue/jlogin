// ANIM: the over-arm throw is a handball throw, not a push from above the head. What a player of the game
// looks for in the slow motion of a goal, measured on the scripted jump shot and set shot, on four bodies
// (both builds, both hands): the arm cocked (elbow out at the height of the shoulder and bent near a right
// angle, the ball behind the head and lying in the hand, the chest turned to the throwing side), the elbow
// that leads the ball, the release in front of the head with the hand still on the ball and moving fast
// along the throw, the follow-through down and across the body, and from the floor the stride: the foot
// opposite the throwing arm in front, planted, the other one behind on its toes.
//
// Lengths are in reference metres (divided by the scale of the body), in the frame of the body: out is the
// throwing side, fwd is the way the body faces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemo } from '../js/game/render/athlete/anim/dev/harness.js';
import { palmToBall, toWorld } from '../js/game/render/athlete/anim/dev/measure.js';
import { J } from '../js/game/render/athlete/anim/rig.js';
import { isReleaseTick } from '../js/game/sim/body.js';

const BODIES = [{ category: 'F', hand: 'R' }, { category: 'M', hand: 'L' }, { category: 'F', hand: 'L' }, { category: 'M', hand: 'R' }];
const label = (o) => `${o.category}/${o.hand}`;
const V = [0, 0, 0, 0, 0, 0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const deg = (r) => (r * 180) / Math.PI;

/** Every frame of a demo as the joints a throw is judged by. */
function record(name, body) {
  const frames = [];
  runDemo(name, body, ({ t, player, ball, anim, dt }) => {
    const { T, O, tx } = anim.ctx;
    const P = anim.P, k = anim.rig.scale;
    const g = (j) => [(tx * P[j * 3]) / k, P[j * 3 + 1] / k, P[j * 3 + 2] / k];
    anim.palmPoint(0, V, 0);
    const palm = [(tx * V[0]) / k, V[1] / k, V[2] / k];
    const f = {
      t, arm: player.arm, release: isReleaseTick(player, dt), gap: palmToBall(anim, 0, ball),
      shoulder: g(T.U), other: g(O.U), elbow: g(T.L), wrist: g(T.H), head: g(J.HEAD), palm,
      ball: [(tx * anim.ctx.bm[0]) / k, anim.ctx.bm[1] / k, anim.ctx.bm[2] / k],
      front: g(O.BA), back: g(T.BA), backAnkle: g(T.FO), ankleRest: T.ankleY / k, k,
      frontWorld: toWorld(anim, P[O.BA * 3], P[O.BA * 3 + 1], P[O.BA * 3 + 2], [0, 0, 0]),
      speed: Math.hypot(ball.vx, ball.vy, ball.vz),
    };
    frames.push(f);
  });
  const iThrow = frames.findIndex((f) => f.arm === 'throw');
  const iRelease = frames.findIndex((f) => f.release);
  assert.ok(iThrow > 0 && iRelease > iThrow, `${name} ${label(body)}: the demo winds up, throws and releases`);
  return { frames, iThrow, iRelease };
}

const flexion = (f) => {
  const a = sub(f.elbow, f.shoulder), b = sub(f.wrist, f.elbow);
  return deg(Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len(a) * len(b))))));
};
// (how far the chest is turned to the throwing side: 0 = square to the way the body faces, < 0 = past it)
const chestYaw = (f) => { const s = sub(f.shoulder, f.other); return deg(Math.atan2(-s[2], s[0])); };

for (const name of ['jumpShot', 'setShot']) {
  test(`${name}: the arm is cocked, the elbow leads, the ball leaves in front of the head from a fast hand, the arm follows through`, () => {
    for (const body of BODIES) {
      const { frames, iThrow, iRelease } = record(name, body);
      const at = (f) => `${name} ${label(body)} t=${f.t.toFixed(3)}`;

      // Cocked: the last frame of the wind-up.
      const c = frames[iThrow - 1];
      const e = sub(c.elbow, c.shoulder);
      assert.ok(c.ball[2] < c.head[2] - 0.12, `${at(c)}: the ball is behind the head when the arm is cocked (${(c.ball[2] - c.head[2]).toFixed(2)} m in front of it)`);
      assert.ok(e[0] > 0.14, `${at(c)}: the elbow is out to the side (${e[0].toFixed(2)} m out of the shoulder)`);
      assert.ok(e[1] > -0.14 && e[1] < 0.2, `${at(c)}: the elbow is at the height of the shoulder (${e[1].toFixed(2)} m above it)`);
      const fl = flexion(c);
      assert.ok(fl > 50 && fl < 112, `${at(c)}: the elbow is bent near a right angle (${fl.toFixed(0)} deg)`);
      // (the hand is under and behind the ball, which lies in it: a hand on top of the ball is the push)
      const pd = sub(c.palm, c.ball);
      assert.ok(pd[1] / len(pd) < -0.25 && pd[2] / len(pd) < -0.4, `${at(c)}: the hand is under and behind the ball (palm ${(pd[1] / len(pd)).toFixed(2)} up, ${(pd[2] / len(pd)).toFixed(2)} forwards of its centre)`);
      assert.ok(chestYaw(c) > 25, `${at(c)}: the chest is turned to the throwing side (${chestYaw(c).toFixed(0)} deg)`);

      // The swing: the elbow goes through in front of the ball and above the shoulder.
      let lead = -9, high = -9;
      for (let i = iThrow; i < iRelease; i++) {
        lead = Math.max(lead, frames[i].elbow[2] - frames[i].ball[2]);
        high = Math.max(high, frames[i].elbow[1] - frames[i].shoulder[1]);
      }
      assert.ok(lead > 0.1, `${name} ${label(body)}: the elbow leads the ball in the swing (at most ${lead.toFixed(2)} m in front of it)`);
      assert.ok(high > 0.08, `${name} ${label(body)}: the elbow comes through above the shoulder (at most ${high.toFixed(2)} m above it)`);

      // The release.
      const r = frames[iRelease], q = frames[iRelease - 1];
      assert.ok(r.gap < 0.03, `${at(r)}: the hand is on the ball as it leaves (${(r.gap * 100).toFixed(1)} cm)`);
      assert.ok(r.ball[2] > r.head[2] + 0.15, `${at(r)}: the ball leaves in front of the head (${(r.ball[2] - r.head[2]).toFixed(2)} m)`);
      assert.ok(chestYaw(r) < -10, `${at(r)}: the chest has turned through to the front and past it (${chestYaw(r).toFixed(0)} deg)`);
      const arm = sub(r.wrist, r.shoulder);
      // (inclined forwards and out of the shoulder: an arm straight up is the push)
      const tilt = deg(Math.acos(arm[1] / len(arm)));
      assert.ok(arm[2] > 0.05 && tilt > 30 && tilt < 75, `${at(r)}: the arm is inclined, not vertical (${tilt.toFixed(0)} deg from the vertical, wrist ${arm[2].toFixed(2)} m in front of the shoulder)`);
      assert.ok(flexion(r) < 60, `${at(r)}: the arm is nearly straight at the release (elbow ${flexion(r).toFixed(0)} deg)`);
      // (the hand of the frame before to this one, under the body: it moves with the ball, forwards)
      const v = sub(r.wrist, q.wrist).map((x) => x * 60 * r.k);
      assert.ok(len(v) > 9 && v[2] / len(v) > 0.85, `${at(r)}: the hand is fast along the throw (${len(v).toFixed(1)} m/s, ${(v[2] / len(v)).toFixed(2)} of it forwards)`);
      assert.ok(flexion(c) - flexion(r) > 25, `${at(r)}: the forearm has whipped through (elbow from ${flexion(c).toFixed(0)} to ${flexion(r).toFixed(0)} deg)`);

      // The follow-through: the hand comes down and across the body.
      const a = frames[Math.min(frames.length - 1, iRelease + 7)];
      const w = sub(a.wrist, a.shoulder);
      assert.ok(w[1] < arm[1] - 0.3 && w[0] < arm[0] - 0.2, `${at(a)}: the hand follows through down and across (wrist ${w[0].toFixed(2)} m out of and ${w[1].toFixed(2)} m above the shoulder, from ${arm[0].toFixed(2)} and ${arm[1].toFixed(2)})`);
    }
  });
}

test('setShot: the thrower steps onto the foot opposite the throwing arm and throws over it, the other foot behind on its toes', () => {
  for (const body of BODIES) {
    const { frames, iThrow, iRelease } = record('setShot', body);
    const r = frames[iRelease];
    const at = `setShot ${label(body)} t=${r.t.toFixed(3)}`;
    assert.ok(r.front[2] - r.back[2] > 0.22, `${at}: the opposite foot is in front at the release (${(r.front[2] - r.back[2]).toFixed(2)} m in front of the other)`);
    assert.ok(r.backAnkle[1] > r.ankleRest + 0.03, `${at}: the foot behind is on its toes (ankle ${(r.backAnkle[1] - r.ankleRest).toFixed(2)} m above where it stands)`);
    // The front foot is planted from the start of the swing to after the release: it does not slide.
    let slip = 0;
    for (let i = iThrow + 2; i <= iRelease + 2; i++) {
      const p = frames[i - 1].frontWorld, n = frames[i].frontWorld;
      slip = Math.max(slip, Math.hypot(n[0] - p[0], n[2] - p[2]));
      assert.ok(frames[i].front[1] < 0.09, `setShot ${label(body)} t=${frames[i].t.toFixed(3)}: the front foot is on the floor (ball of the foot at ${frames[i].front[1].toFixed(2)} m)`);
    }
    assert.ok(slip < 0.008, `setShot ${label(body)}: the front foot stays where it landed through the throw (moved ${(slip * 100).toFixed(1)} cm in a frame)`);
  }
});
