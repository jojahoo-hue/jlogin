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
import { runDemo, makeAthlete } from '../js/game/render/athlete/anim/dev/harness.js';
import { palmToBall, toWorld, jointAngles } from '../js/game/render/athlete/anim/dev/measure.js';
import { J } from '../js/game/render/athlete/anim/rig.js';
import { qrot } from '../js/game/render/athlete/anim/math.js';
import { isReleaseTick } from '../js/game/sim/body.js';
import { makeDemo } from '../js/game/sim/demo.js';
import { makeDevDemo } from '../js/game/render/athlete/anim/dev/demos.js';
import { makeRoster } from '../js/game/sim/contracts.js';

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

// ---- after the release --------------------------------------------------------------------------------------
// The end of the throw is part of the throw: the arm comes down across the body on a trunk that leans into the
// throw and turns with the throwing shoulder, no further than a thrower's does, the eyes stay on the target, and
// the jump ends on legs that give. (It used to fold: the rib cage 55 to 61 degrees from the vertical 0.1 s after
// the release, the chest up to 84 degrees past square for a ball thrown across the body, the eyes on the floor.)
const ANG = {};
const W3 = new Float64Array(6);
/** Every frame of a demo as what the trunk, the head and the legs are judged by; `aim` = [y, z] replaces the aim of the demo. */
function recordBody(name, body, aim) {
  const demo = makeDemo(name, body);
  const athlete = makeAthlete({ ...makeRoster(body.category, 1)[3], id: 4, height: body.category === 'M' ? 1.88 : 1.75, hand: body.hand }, body.category);
  const anim = athlete.anim, dt = 1 / 60;
  const frames = [];
  const n = Math.round(demo.duration / dt) - 2;
  for (let i = 0; i < n; i++) {
    const s = demo.step(dt), p = s.player;
    if (aim) { p.aimY = aim[0]; p.aimZ = aim[1]; }
    athlete.update(p, s.ball, dt);
    const { T, O, tx } = anim.ctx;
    const P = anim.P, Q = anim.Q, k = anim.rig.scale;
    // (the rib cage from the vertical)
    qrot(Q, J.SPINE3 * 4, 0, 1, 0, W3, 0);
    const lean = deg(Math.acos(Math.max(-1, Math.min(1, W3[1]))));
    // (the chest past square: the throwing shoulder in front of the other one, to the way the body faces and to the target)
    const a = T.U * 3, b = O.U * 3;
    const past = deg(Math.atan2(P[a + 2] - P[b + 2], tx * (P[a] - P[b])));
    const am = anim.ctx.aim;
    const pastAim = past + deg(tx * Math.atan2(am[0], Math.max(0.3, am[2])));
    // (the face against the line from the head to the target)
    qrot(Q, J.HEAD * 4, 0, 0, 1, W3, 3);
    const h = J.HEAD * 3;
    const to = [am[0] - P[h], am[1] - P[h + 1], am[2] - P[h + 2]];
    const offAim = deg(Math.acos(Math.max(-1, Math.min(1, (W3[3] * to[0] + W3[4] * to[1] + W3[5] * to[2]) / len(to)))));
    jointAngles(anim, ANG);
    frames.push({
      t: s.t, arm: p.arm, stance: p.stance, release: isReleaseTick(p, dt), gap: palmToBall(anim, 0, s.ball),
      lean, past, pastAim, offAim, faceDown: deg(-Math.asin(Math.max(-1, Math.min(1, W3[4])))),
      hip: anim.pelvis[1] / k, knee: ANG[`knee${body.hand === 'R' ? 'L' : 'R'}`],
    });
  }
  const iThrow = frames.findIndex((f) => f.arm === 'throw');
  const iRelease = frames.findIndex((f) => f.release);
  assert.ok(iThrow > 0 && iRelease > iThrow, `${name} ${label(body)}: the demo winds up, throws and releases`);
  return { frames, iThrow, iRelease };
}

// The aim of the demo, then low corners, balls thrown far across the body and to the throwing side, a lob.
const AIMS = [null, [0.15, -1.4], [0.15, 1.4], [0.15, -4], [0.15, 4], [2, -4], [2, 4], [2.4, 0]];

for (const name of ['jumpShot', 'setShot']) {
  test(`${name}: after the release the trunk leans and turns no further than a thrower's, whatever the aim, and the eyes stay on the target`, () => {
    for (const body of BODIES) {
      for (const aim of AIMS) {
        const { frames, iThrow, iRelease } = recordBody(name, body, aim);
        const who = `${name} ${label(body)}${aim ? ` aimed at y ${aim[0]} z ${aim[1]}` : ''}`;
        for (let i = iThrow; i < iRelease + 28; i++) {
          const f = frames[i], at = `${who} t=${f.t.toFixed(3)}`;
          assert.ok(f.lean < 46, `${at}: the rib cage is ${f.lean.toFixed(0)} deg from the vertical`);
          assert.ok(f.pastAim < 50 && f.past < 66, `${at}: the chest is ${f.pastAim.toFixed(0)} deg past square to the target, ${f.past.toFixed(0)} deg to the way the body faces`);
          const step = Math.abs(f.lean - frames[i - 1].lean);
          assert.ok(step < 13, `${at}: the lean of the trunk changes by ${step.toFixed(1)} deg in a frame`);
          if (i < iRelease) continue;
          assert.ok(f.offAim < 32, `${at}: the face is ${f.offAim.toFixed(0)} deg off the target`);
          assert.ok(f.faceDown < 27, `${at}: the face looks ${f.faceDown.toFixed(0)} deg down`);
        }
        const r = frames[iRelease];
        assert.ok(r.offAim < 16, `${who} t=${r.t.toFixed(3)}: the eyes are on the target at the release (${r.offAim.toFixed(0)} deg off it)`);
        // (the trunk has come back up 0.45 s after the release: the thrower does not stay bent over)
        const e = frames[iRelease + 27];
        assert.ok(e.lean < 30, `${who} t=${e.t.toFixed(3)}: the trunk has come back up (${e.lean.toFixed(0)} deg from the vertical)`);
      }
    }
  });
}

test('the arm of every body is nearly straight at the release with the palm on the ball, and the trunk does not find the room for it in the last frames', () => {
  for (const name of ['jumpShot', 'setShot']) {
    for (const body of BODIES) {
      const { frames, iThrow, iRelease } = record(name, body);
      const r = frames[iRelease];
      // (a long arm was bent 37 to 53 degrees here, and the palm of a short one up to 1.3 cm off the ball)
      assert.ok(flexion(r) < 45, `${name} ${label(body)} t=${r.t.toFixed(3)}: the elbow is bent ${flexion(r).toFixed(0)} deg at the release`);
      for (let i = iThrow; i <= iRelease; i++) {
        assert.ok(frames[i].gap < 0.008, `${name} ${label(body)} t=${frames[i].t.toFixed(3)}: the palm is ${(frames[i].gap * 100).toFixed(1)} cm off the ball in the swing`);
      }
    }
  }
});

test('jumpShot: the landing is a landing, the legs give and the trunk is upright', () => {
  for (const body of BODIES) {
    const { frames, iRelease } = recordBody('jumpShot', body, null);
    const iLand = frames.findIndex((f, i) => i > iRelease && f.stance !== 'jump');
    assert.ok(iLand > iRelease, `jumpShot ${label(body)}: the thrower lands after the release`);
    const touch = frames[iLand - 1];
    let low = touch.hip, bent = touch.knee;
    for (let i = iLand; i <= iLand + 7; i++) { low = Math.min(low, frames[i].hip); bent = Math.max(bent, frames[i].knee); }
    const who = `jumpShot ${label(body)} t=${frames[iLand].t.toFixed(3)}`;
    assert.ok(touch.hip - low > 0.07, `${who}: the hips go down ${((touch.hip - low) * 100).toFixed(0)} cm in the 0.12 s after the feet meet the floor`);
    assert.ok(bent > 42 && bent - touch.knee > 8, `${who}: the knee of the landing leg bends from ${touch.knee.toFixed(0)} to ${bent.toFixed(0)} deg`);
    for (let i = iLand; i <= iLand + 12; i++) {
      assert.ok(frames[i].lean < 22, `jumpShot ${label(body)} t=${frames[i].t.toFixed(3)}: the trunk is ${frames[i].lean.toFixed(0)} deg from the vertical on landing`);
      assert.ok(frames[i].faceDown < 15, `jumpShot ${label(body)} t=${frames[i].t.toFixed(3)}: the face looks ${frames[i].faceDown.toFixed(0)} deg down on landing`);
    }
  }
});

test('after the release the arm comes down in one sweep that only slows: the hand never stops and starts again, never goes behind the shoulder', () => {
  for (const name of ['jumpShot', 'setShot']) {
    for (const body of BODIES) {
      const { frames, iRelease } = record(name, body);
      const who = `${name} ${label(body)}`;
      const up = frames[iRelease].wrist[1] - frames[iRelease].shoulder[1];
      let before = Infinity;
      // (it braked to half its speed in two frames and sped up again, and the arm of some bodies went round behind)
      for (let i = iRelease + 1; i <= iRelease + 10; i++) {
        const f = frames[i], w = sub(f.wrist, f.shoulder);
        const v = len(sub(f.wrist, frames[i - 1].wrist)) * 60;
        assert.ok(v < before + 0.8, `${who} t=${f.t.toFixed(3)}: the hand speeds up again after the release (${before.toFixed(1)} then ${v.toFixed(1)} m/s)`);
        assert.ok(w[2] > -0.06, `${who} t=${f.t.toFixed(3)}: the hand is ${(-w[2]).toFixed(2)} m behind the shoulder in the follow-through`);
        assert.ok(w[1] < up + 0.02, `${who} t=${f.t.toFixed(3)}: the hand goes up again after the release`);
        before = v;
      }
      const e = frames[iRelease + 10];
      assert.ok(e.wrist[1] - e.shoulder[1] < -0.3, `${who} t=${e.t.toFixed(3)}: the hand ends low (${(e.wrist[1] - e.shoulder[1]).toFixed(2)} m above the shoulder)`);
    }
  }
});

// ---- while the ball waits ------------------------------------------------------------------------------------
// From the floor the ball is up and back before the swing takes it away, and the simulation moves it slowly at the
// start of the swing: about 0.2 s in which the body used to stand in one pose (hips, rib cage and both arms the
// same from picture to picture, the other arm for 0.1 s to the millimetre). A thrower's body works in that time:
// the hips go forwards over the front foot and begin to open, the other arm starts to come in, the trunk stays
// back and bows under the ball, and the bow is let go into the whip.

/** The shape of the body in each frame of a throw from the floor: angles in degrees, lengths in centimetres. */
function recordShape(body, name = 'setShot') {
  const demo = makeDevDemo(name, body);
  const athlete = makeAthlete({ ...makeRoster(body.category, 1)[3], id: 4, height: body.category === 'M' ? 1.88 : 1.75, hand: body.hand }, body.category);
  const anim = athlete.anim, dt = 1 / 60;
  const frames = [];
  const n = Math.round(demo.duration / dt) - 2;
  for (let i = 0; i < n; i++) {
    const s = demo.step(dt), p = s.player;
    athlete.update(p, s.ball, dt);
    const { T, O, tx } = anim.ctx;
    const P = anim.P, Q = anim.Q, k = anim.rig.scale;
    const g = (j) => [(tx * P[j * 3] * 100) / k, (P[j * 3 + 1] * 100) / k, (P[j * 3 + 2] * 100) / k];
    const hipT = g(T.TH), hipO = g(O.TH), shT = g(T.U), shO = g(O.U), elbow = g(T.L), wrist = g(T.H);
    qrot(Q, J.SPINE3 * 4, 0, 1, 0, W3, 0);
    const upper = sub(elbow, shT), fore = sub(wrist, elbow);
    const hips = [(hipT[0] + hipO[0]) / 2, (hipT[1] + hipO[1]) / 2, (hipT[2] + hipO[2]) / 2];
    const neck = [(shT[0] + shO[0]) / 2, (shT[1] + shO[1]) / 2, (shT[2] + shO[2]) / 2];
    frames.push({
      t: s.t, arm: p.arm, release: isReleaseTick(p, dt),
      // (the throwing hip and shoulder behind the others: positive while the body is turned away from the target)
      pelvis: deg(Math.atan2(hipO[2] - hipT[2], hipT[0] - hipO[0])), chest: deg(Math.atan2(shO[2] - shT[2], shT[0] - shO[0])),
      lean: deg(Math.asin(Math.max(-1, Math.min(1, W3[2])))), side: deg(Math.asin(Math.max(-1, Math.min(1, tx * W3[0])))),
      // (the line from the hips to the shoulders, from the vertical: negative when the shoulders are behind the hips)
      line: deg(Math.atan2(neck[2] - hips[2], neck[1] - hips[1])),
      hipZ: (anim.pelvis[2] * 100) / k,
      flex: deg(Math.acos(Math.max(-1, Math.min(1, (upper[0] * fore[0] + upper[1] * fore[1] + upper[2] * fore[2]) / (len(upper) * len(fore)))))),
      upper, other: sub(g(O.H), shO),
    });
  }
  const iThrow = frames.findIndex((f) => f.arm === 'throw');
  const iRelease = frames.findIndex((f) => f.release);
  assert.ok(iThrow > 12 && iRelease > iThrow, `${name} ${label(body)}: the demo winds up, throws and releases`);
  return { frames, iThrow, iRelease };
}

test('setShot: while the ball waits the body does not: the hips go forwards and begin to open, the trunk bows under the ball and lets go into the whip, and no part keeps its shape for 0.08 s', () => {
  for (const body of BODIES) {
    const { frames, iThrow, iRelease } = recordShape(body);
    const who = `setShot ${label(body)}`;
    // From the end of the wind-up (the ball is up, 0.1 s before the swing) to the release.
    const i0 = iThrow - 6;
    const runs = { hips: 0, trunk: 0, arm: 0, 'other arm': 0 };
    for (let i = i0 + 1; i <= iRelease; i++) {
      const f = frames[i], q = frames[i - 1];
      const moved = {
        hips: Math.abs(f.pelvis - q.pelvis) + Math.abs(f.hipZ - q.hipZ),
        trunk: Math.abs(f.chest - q.chest) + Math.abs(f.lean - q.lean) + Math.abs(f.side - q.side),
        arm: Math.abs(f.flex - q.flex) + len(sub(f.upper, q.upper)),
        'other arm': len(sub(f.other, q.other)),
      };
      for (const part in moved) {
        runs[part] = moved[part] < 0.5 ? runs[part] + 1 : 0;
        assert.ok(runs[part] < 4, `${who} t=${f.t.toFixed(3)}: the ${part} has kept its shape for ${runs[part] + 1} frames (less than half a degree or half a centimetre in each)`);
      }
    }
    const up = frames[i0], cocked = frames[iThrow - 1], mid = frames[iThrow + 5], r = frames[iRelease];
    // The hips lead: they have begun to go forwards and to open before the swing, and are over the front foot at the release.
    assert.ok(cocked.hipZ - up.hipZ > 3, `${who}: the hips go forwards while the ball waits (${(cocked.hipZ - up.hipZ).toFixed(1)} cm in the 0.1 s before the swing)`);
    assert.ok(up.pelvis - cocked.pelvis > 3, `${who}: the hips begin to open before the swing (${(up.pelvis - cocked.pelvis).toFixed(1)} deg in the 0.1 s before it)`);
    assert.ok(mid.hipZ - up.hipZ > 11 && r.hipZ - up.hipZ > 16, `${who}: the hips go over the front foot (${(mid.hipZ - up.hipZ).toFixed(0)} cm forwards by the middle of the swing, ${(r.hipZ - up.hipZ).toFixed(0)} cm by the release)`);
    // (the hips are ahead of the rib cage: the separation a thrower unwinds)
    assert.ok(mid.chest - mid.pelvis > 15, `${who}: the hips are ahead of the rib cage in the swing (${(mid.chest - mid.pelvis).toFixed(0)} deg between them)`);
    // The bow: the shoulders stay back as the hips go forwards, deepest in the first half of the swing, and it is let go before the release.
    let deep = 0, at = iThrow;
    for (let i = iThrow; i <= iRelease; i++) if (frames[i].line < deep) { deep = frames[i].line; at = i; }
    assert.ok(deep < up.line - 3.5 && deep < -10, `${who}: the trunk bows under the ball (the line from the hips to the shoulders ${(-up.line).toFixed(1)} deg back when the ball is up, ${(-deep).toFixed(1)} deg at the deepest)`);
    assert.ok(at >= iThrow + 2 && at <= iRelease - 3, `${who}: the bow is deepest inside the swing (${at - iThrow} frames into it, release at ${iRelease - iThrow})`);
    assert.ok(r.line - deep > 8, `${who}: the bow is let go into the whip (${(r.line - deep).toFixed(0)} deg by the release)`);
  }
});

// ---- the other over-arm throws from the floor ---------------------------------------------------------------
// A match is full of them and sim/demo.js shows none: the goalkeeper who runs out with the ball and throws it
// long, the back who stands and throws to the other side of the court (dev/demos.js, driven as the simulation
// drives them). They must read as the throw they are, on every body: the same marks as a shot from the floor.

for (const name of ['gkThrow', 'longPass']) {
  test(`${name}: reads as a throw: a stride onto the opposite foot, the arm cocked behind the head, hips then elbow leading, a fast and nearly straight arm at the release, the hand down and across after it`, () => {
    for (const body of BODIES) {
      const { frames, iThrow, iRelease } = record(name, body);
      const who = `${name} ${label(body)}`;
      const at = (f) => `${who} t=${f.t.toFixed(3)}`;

      // Cocked: the last frame of the wind-up.
      const c = frames[iThrow - 1];
      const e = sub(c.elbow, c.shoulder);
      assert.ok(c.ball[2] < c.head[2] - 0.12, `${at(c)}: the ball is behind the head when the arm is cocked (${(c.ball[2] - c.head[2]).toFixed(2)} m in front of it)`);
      assert.ok(e[0] > 0.14 && e[1] > -0.14 && e[1] < 0.2, `${at(c)}: the elbow is out to the side at the height of the shoulder (${e[0].toFixed(2)} m out, ${e[1].toFixed(2)} m above it)`);
      assert.ok(flexion(c) > 50 && flexion(c) < 112, `${at(c)}: the elbow is bent near a right angle (${flexion(c).toFixed(0)} deg)`);
      assert.ok(chestYaw(c) > 25, `${at(c)}: the chest is turned to the throwing side (${chestYaw(c).toFixed(0)} deg)`);

      // The swing: the elbow goes through in front of the ball and above the shoulder.
      let lead = -9, high = -9;
      for (let i = iThrow; i < iRelease; i++) {
        lead = Math.max(lead, frames[i].elbow[2] - frames[i].ball[2]);
        high = Math.max(high, frames[i].elbow[1] - frames[i].shoulder[1]);
      }
      assert.ok(lead > 0.1 && high > 0.08, `${who}: the elbow leads the ball and comes through above the shoulder (${lead.toFixed(2)} m in front of the ball, ${high.toFixed(2)} m above the shoulder)`);

      // The release: over the front foot, the arm inclined forwards and nearly straight, the hand fast along the throw.
      const r = frames[iRelease], q = frames[iRelease - 1];
      assert.ok(r.gap < 0.03, `${at(r)}: the hand is on the ball as it leaves (${(r.gap * 100).toFixed(1)} cm)`);
      assert.ok(r.ball[2] > r.head[2] + 0.15, `${at(r)}: the ball leaves in front of the head (${(r.ball[2] - r.head[2]).toFixed(2)} m)`);
      assert.ok(chestYaw(r) < -10, `${at(r)}: the chest has turned through to the front and past it (${chestYaw(r).toFixed(0)} deg)`);
      const arm = sub(r.wrist, r.shoulder);
      const tilt = deg(Math.acos(arm[1] / len(arm)));
      assert.ok(arm[2] > 0.08 && tilt > 30 && tilt < 75, `${at(r)}: the arm is inclined, not vertical (${tilt.toFixed(0)} deg from the vertical, wrist ${arm[2].toFixed(2)} m in front of the shoulder)`);
      assert.ok(flexion(r) < 40, `${at(r)}: the arm is nearly straight at the release (elbow ${flexion(r).toFixed(0)} deg)`);
      const v = sub(r.wrist, q.wrist).map((x) => x * 60 * r.k);
      assert.ok(len(v) > 9 && v[2] / len(v) > 0.85, `${at(r)}: the hand is fast along the throw (${len(v).toFixed(1)} m/s, ${(v[2] / len(v)).toFixed(2)} of it forwards)`);
      assert.ok(r.front[2] - r.back[2] > 0.22, `${at(r)}: the foot opposite the throwing arm is in front (${(r.front[2] - r.back[2]).toFixed(2)} m in front of the other)`);

      // After it: the hand comes down and across the body in one sweep.
      const a = frames[iRelease + 7], w = sub(a.wrist, a.shoulder);
      assert.ok(w[1] < arm[1] - 0.3 && w[0] < arm[0] - 0.2, `${at(a)}: the hand follows through down and across (wrist ${w[0].toFixed(2)} m out of and ${w[1].toFixed(2)} m above the shoulder, from ${arm[0].toFixed(2)} and ${arm[1].toFixed(2)})`);

      // And the body works while the ball is up: no part keeps its shape, the hips go forwards and lead the rib cage.
      const shape = recordShape(body, name);
      const S = shape.frames, i0 = shape.iThrow - 6;
      const runs = { hips: 0, trunk: 0, arm: 0, 'other arm': 0 };
      for (let i = i0 + 1; i <= shape.iRelease; i++) {
        const f = S[i], p = S[i - 1];
        const moved = {
          hips: Math.abs(f.pelvis - p.pelvis) + Math.abs(f.hipZ - p.hipZ),
          trunk: Math.abs(f.chest - p.chest) + Math.abs(f.lean - p.lean) + Math.abs(f.side - p.side),
          arm: Math.abs(f.flex - p.flex) + len(sub(f.upper, p.upper)),
          'other arm': len(sub(f.other, p.other)),
        };
        for (const part in moved) {
          runs[part] = moved[part] < 0.5 ? runs[part] + 1 : 0;
          assert.ok(runs[part] < 4, `${who} t=${f.t.toFixed(3)}: the ${part} has kept its shape for ${runs[part] + 1} frames`);
        }
      }
      const up = S[i0], mid = S[shape.iThrow + 5], rs = S[shape.iRelease];
      assert.ok(rs.hipZ - up.hipZ > 10, `${who}: the hips go forwards over the front foot (${(rs.hipZ - up.hipZ).toFixed(0)} cm from the end of the wind-up to the release)`);
      assert.ok(mid.chest - mid.pelvis > 15, `${who}: the hips are ahead of the rib cage in the swing (${(mid.chest - mid.pelvis).toFixed(0)} deg between them)`);
    }
  });
}
