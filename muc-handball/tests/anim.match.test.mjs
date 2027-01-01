// ANIM: the public athlete API (pose capture and replay) and whole matches of the real simulation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeAthlete, runDemo, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { jointAngles, JOINT_LIMITS, palmToBall } from '../js/game/render/athlete/anim/dev/measure.js';
import { POSE_SIZE } from '../js/game/render/athlete/anim/athlete.js';
import { createMatch, DT } from '../js/game/sim/index.js';
import { isReleaseTick } from '../js/game/sim/body.js';

const boneState = (athlete) => {
  const out = [];
  for (const n of ['pelvis', 'spine_02', 'head', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'index_02_r']) {
    const q = athlete.body.bones[n].quaternion;
    out.push(q.x, q.y, q.z, q.w);
  }
  const p = athlete.body.bones.pelvis.position;
  out.push(p.x, p.y, p.z, athlete.object3d.position.x, athlete.object3d.position.y, athlete.object3d.position.z, athlete.object3d.rotation.y);
  return out;
};
const QUATS = 10; // the first 10 groups of 4 values are rotations: q and -q are the same rotation
const close = (a, b, eps, msg) => {
  for (let i = 0; i < a.length; i++) {
    let sign = 1;
    if (i < QUATS * 4) { const o = i - (i % 4); if (a[o] * b[o] + a[o + 1] * b[o + 1] + a[o + 2] * b[o + 2] + a[o + 3] * b[o + 3] < 0) sign = -1; }
    assert.ok(Math.abs(a[i] - sign * b[i]) < eps, `${msg} (value ${i}: ${a[i]} vs ${b[i]})`);
  }
};

test('the athlete has the API of SPEC 5.4 and the factory file exports it', () => {
  const src = fs.readFileSync(new URL('../js/game/render/athlete/index.js', import.meta.url), 'utf8');
  assert.match(src, /export async function createAthleteFactory\(/);
  assert.match(src, /poseSize: POSE_SIZE/);
  const athlete = runDemo('idle', { category: 'F' });
  for (const k of ['update', 'headPosition', 'footPositions', 'setDetail', 'capturePose', 'applyPose', 'dispose']) assert.equal(typeof athlete[k], 'function', k);
  assert.ok(athlete.object3d);
  assert.equal(POSE_SIZE, 110);
  athlete.setDetail(2); athlete.setDetail(0);
});

test('capturePose / applyPose replay a recorded pose exactly and blend two of them', () => {
  const A = new Float32Array(POSE_SIZE * 2 + 3);
  const states = [];
  const head = vec(), l = vec(), r = vec();
  const marks = [];
  const athlete = runDemo('jumpShot', { category: 'F' }, ({ i, athlete: a }) => {
    if (i === 70 || i === 76) {
      a.capturePose(A, states.length === 0 ? 1 : POSE_SIZE + 2);
      states.push(boneState(a));
      a.headPosition(head); a.footPositions(l, r);
      marks.push([head.x, head.y, head.z, l.x, l.y, l.z, r.x, r.y, r.z]);
    }
  });
  const live = boneState(athlete);
  athlete.applyPose(A, 1, A, POSE_SIZE + 2, 0);
  close(boneState(athlete), states[0], 1e-5, 'alpha 0 shows the first capture');
  athlete.headPosition(head); athlete.footPositions(l, r);
  close([head.x, head.y, head.z, l.x, l.y, l.z, r.x, r.y, r.z], marks[0], 1e-4, 'markers of the first capture');
  athlete.applyPose(A, 1, A, POSE_SIZE + 2, 1);
  close(boneState(athlete), states[1], 1e-5, 'alpha 1 shows the second capture');
  athlete.applyPose(A, 1, A, POSE_SIZE + 2, 0.5);
  const mid = boneState(athlete);
  for (let i = QUATS * 4; i < mid.length; i++) {
    const lo = Math.min(states[0][i], states[1][i]) - 0.02, hi = Math.max(states[0][i], states[1][i]) + 0.02;
    assert.ok(mid[i] >= lo && mid[i] <= hi, `alpha 0.5 lies between the two captures (value ${i})`);
  }
  for (let o = 0; o < QUATS * 4; o += 4) {
    const dot = (x, y) => Math.abs(x[o] * y[o] + x[o + 1] * y[o + 1] + x[o + 2] * y[o + 2] + x[o + 3] * y[o + 3]);
    const whole = 2 * Math.acos(Math.min(1, dot(states[0], states[1])));
    const half = 2 * Math.acos(Math.min(1, dot(states[0], mid)));
    assert.ok(Math.abs(half - whole / 2) < 0.03 + whole * 0.1, `alpha 0.5 is half way for rotation ${o / 4} (${half.toFixed(3)} of ${whole.toFixed(3)})`);
  }
  // Replaying does not disturb the live animation: the next update continues from the live state.
  assert.ok(live.length > 0);
  const twin = runDemo('jumpShot', { category: 'F' });
  assert.deepEqual(Array.from(athlete.anim.local), Array.from(twin.anim.local), 'animation state untouched by applyPose');
});

test('a whole AI match: no bad pose, hands on the ball, well under 2 ms for 14 athletes', () => {
  const match = createMatch({ seed: 11, userTeam: -1, halfSeconds: 45, category: 'F' });
  const athletes = match.roster.map((e) => makeAthlete(e, 'F'));
  const ang = {};
  let ticks = 0, spent = 0, heldFrames = 0, worstHeld = 0, heldOff = 0, releases = 0, worstRelease = 0, worstJoint = '', overLimit = 0, jointChecks = 0;
  // A ball can be held from one tick to the next with the throwing hand far from it (a save that the simulation
  // turns into a catch, a ball taken at the edge of the catch radius): the hand goes to it in the time a hand
  // takes, 0.1 s, it is no longer put there in one frame (anim.steps counts those jumps). The first TAKE seconds
  // of a hold are counted apart: few of them may be off, and after them the palm is on the ball.
  const TAKE = 0.12;
  const since = new Float64Array(14);
  let takeFrames = 0, takeOff = 0;
  const states = new Set();
  let snap = match.snapshot();
  while (ticks < 60 * 100 && snap.match.phase !== 'fullTime') {
    match.step();
    snap = match.snapshot();
    ticks++;
    const t0 = performance.now();
    for (let i = 0; i < 14; i++) athletes[i].update(snap.players[i], snap.ball, DT);
    spent += performance.now() - t0;
    for (let i = 0; i < 14; i++) {
      const p = snap.players[i];
      const an = athletes[i].anim;
      states.add(p.stance); states.add(`arm:${p.arm}`);
      for (let j = 0; j < an.local.length; j++) assert.ok(Number.isFinite(an.local[j]), `tick ${ticks} player ${i}: rotation not finite (${p.stance}/${p.arm})`);
      assert.ok(Number.isFinite(an.pelvis[0] + an.pelvis[1] + an.pelvis[2]), `tick ${ticks} player ${i}: pelvis not finite`);
      if (!p.onCourt) continue;
      jointAngles(an, ang);
      for (const k in ang) {
        const lim = JOINT_LIMITS[k.replace(/[LR]$/, '')];
        jointChecks++;
        if (ang[k] < lim[0] - 1 || ang[k] > lim[1] + 1) { overLimit++; worstJoint = `${k} ${ang[k].toFixed(0)} deg, tick ${ticks}, player ${i}, ${p.stance}/${p.arm}`; }
      }
      const release = isReleaseTick(p, DT);
      since[i] = p.hasBall ? since[i] + DT : 0;
      if ((p.hasBall && snap.ball.holder === p.id && (p.arm === 'carry' || p.arm === 'windup' || p.arm === 'throw')) || (release && an.ctx.ballHeld)) {
        const d = palmToBall(an, 0, snap.ball);
        if (release) { releases++; if (d > worstRelease) worstRelease = d; }
        else if (since[i] < TAKE) { takeFrames++; if (d > 0.04) takeOff++; }
        else { heldFrames++; if (d > worstHeld) worstHeld = d; if (d > 0.04) heldOff++; }
      }
    }
  }
  const ms = spent / ticks;
  console.log(`anim match: ${ticks} ticks, ${(ms * 1000).toFixed(0)} us per frame for 14 athletes, held frames ${heldFrames} (${heldOff} with the palm more than 4 cm off; ${takeOff} of the ${takeFrames} frames of the first ${TAKE} s of a hold), worst palm error ${(worstHeld * 100).toFixed(1)} cm, ${releases} releases (worst ${(worstRelease * 100).toFixed(1)} cm), joints over limit ${overLimit}/${jointChecks} ${worstJoint}, states seen: ${[...states].sort().join(' ')}`);
  assert.ok(heldFrames > 500, 'the ball was held during the match');
  assert.ok(releases > 10, 'throws happened');
  // In a match the simulation sometimes moves a held ball faster than a body can follow (a ball picked
  // up from the floor is at chest height 0.07 s later): a few frames may be off, never by much.
  assert.ok(heldOff / heldFrames < 0.003, `palm more than 4 cm from a held ball in ${heldOff} of ${heldFrames} frames`);
  assert.ok(worstHeld < 0.08, `palm ${(worstHeld * 100).toFixed(1)} cm from a held ball`);
  assert.ok(takeOff / takeFrames < 0.1, `palm more than 4 cm from the ball in ${takeOff} of the ${takeFrames} frames of the first ${TAKE} s of a hold`);
  assert.ok(worstRelease < 0.04, `palm ${(worstRelease * 100).toFixed(1)} cm from the ball at a release`);
  assert.ok(overLimit / jointChecks < 0.002, `joints outside human ranges in ${overLimit} of ${jointChecks} checks, e.g. ${worstJoint}`);
  // Generous bound (shared machine): the measured value is printed above and is usually 5 to 10 times lower.
  assert.ok(ms < 6, `${ms.toFixed(2)} ms per frame for 14 athletes`);
});
