// ANIM: the display rate changes the sampling, not the motion. The athletes are fed the way the browser
// feeds them (a match session stepped at 60 Hz by the game's own stepper, snapshots blended between two
// ticks, one update per displayed frame) at several display rates. Every rate must give a sound animation
// (no bad number, joints in range, hands on the held ball, feet on the floor), and the poses shown at
// the same instants of the same match must be the same within centimetres whatever the rate.
// (The scripted demos cannot serve for this: sim/demo.js integrates with the dt it is given, so a demo
// itself differs from one rate to the other.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAthlete, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { jointAngles, JOINT_LIMITS, palmToBall } from '../js/game/render/athlete/anim/dev/measure.js';
import { createSession, DT } from '../js/game/session.js';
import { createStepper } from '../js/game/timing.js';
import { createSmoother } from '../js/game/render/athlete/anim/smooth.js';

const SECONDS = 40;
const TAKE = 0.12; // seconds
const EVERY = 0.1; // seconds between two compared instants (a whole number of frames at 30, 60 and 120 Hz)
const feet = [vec(), vec()];
const ang = {};

function run(hz) {
  const session = createSession({ mode: 'match', category: 'F', difficulty: 'normal', halfSeconds: 45, seed: 11, demo: true });
  const athletes = session.roster.map((e) => makeAthlete(e, 'F'));
  const stepper = createStepper(DT, 4);
  const dt = 1 / hz;
  const per = Math.round(EVERY * hz);
  const compare = Math.abs(per - EVERY * hz) < 1e-9;
  const out = { hz, frames: 0, bad: 0, held: 0, heldOff: 0, worstHeld: 0, take: 0, takeOff: 0, under: 0, onCourt: 0, over: 0, checks: 0, low: 0, pelvis: 0, samples: [] };
  // (the first TAKE seconds of a hold are counted apart: a hand that was far from a ball that is suddenly held
  // goes to it in 0.1 s, see anim.match.test.mjs)
  const since = new Float64Array(14);
  for (let f = 1; f <= SECONDS * hz; f++) {
    const n = stepper.advance(dt);
    for (let i = 0; i < n; i++) session.step(null);
    const snap = session.blend(stepper.alpha());
    out.frames++;
    const sample = compare && f % per === 0 ? [] : null;
    for (let i = 0; i < 14; i++) {
      const p = snap.players[i];
      athletes[i].update(p, snap.ball, dt);
      const an = athletes[i].anim;
      for (let j = 0; j < an.local.length; j++) if (!Number.isFinite(an.local[j])) out.bad++;
      if (!Number.isFinite(an.pelvis[0] + an.pelvis[1] + an.pelvis[2])) out.bad++;
      if (sample) {
        // Model-space pelvis, wrists and ankles (the place and the facing are the simulation's, the same at every rate).
        const P = an.P, r = an.rig;
        const s = [p.x, p.z];
        for (const j of [0, r.L.H, r.R.H, r.L.FO, r.R.FO]) s.push(P[j * 3], P[j * 3 + 1], P[j * 3 + 2]);
        sample.push(s);
      }
      since[i] = p.hasBall ? since[i] + dt : 0;
      if (!p.onCourt) continue;
      out.onCourt++;
      athletes[i].footPositions(feet[0], feet[1]);
      const low = Math.min(feet[0].y, feet[1].y);
      if (low < -0.012) out.under++;
      if (p.y <= 0 && p.stance !== 'jump' && p.stance !== 'dive' && p.stance !== 'down') {
        if (low > out.low) out.low = low;
        const d = Math.hypot(an.pelvis[0], an.pelvis[2]);
        if (d > out.pelvis) out.pelvis = d;
      }
      jointAngles(an, ang);
      for (const k in ang) {
        const lim = JOINT_LIMITS[k.replace(/[LR]$/, '')];
        out.checks++;
        if (ang[k] < lim[0] - 1 || ang[k] > lim[1] + 1) out.over++;
      }
      if (p.hasBall && snap.ball.holder === p.id && (p.arm === 'carry' || p.arm === 'windup' || p.arm === 'throw')) {
        const d = palmToBall(an, 0, snap.ball);
        if (since[i] < TAKE) { out.take++; if (d > 0.04) out.takeOff++; } else {
          out.held++;
          if (d > 0.04) out.heldOff++;
          if (d > out.worstHeld) out.worstHeld = d;
        }
      }
    }
    if (sample) out.samples.push(sample);
  }
  return out;
}

/** Distances (m) between the same points of the same athletes at the same instants of two runs, sorted. */
function differences(a, b, first, count) {
  const d = [];
  const n = Math.min(a.samples.length, b.samples.length);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 14; i++) {
      const x = a.samples[k][i], y = b.samples[k][i];
      assert.ok(Math.abs(x[0] - y[0]) < 1e-9 && Math.abs(x[1] - y[1]) < 1e-9, 'the two runs show the same match at the same instants');
      for (let c = 0; c < count; c++) {
        const o = 2 + (first + c) * 3;
        d.push(Math.hypot(x[o] - y[o], x[o + 1] - y[o + 1], x[o + 2] - y[o + 2]));
      }
    }
  }
  return d.sort((p, q) => p - q);
}

test('a match shown at 30, 59.3, 60, 120 and 144 Hz: sound at every rate, and the same motion', () => {
  const runs = {};
  for (const hz of [60, 30, 120, 59.3, 144]) {
    const o = runs[hz] = run(hz);
    const at = `${hz} Hz`;
    console.log(`anim rates ${at}: ${o.frames} frames, held ${o.held} (${o.heldOff} with the palm more than 4 cm off, worst ${(o.worstHeld * 100).toFixed(1)} cm; first ${TAKE} s of a hold: ${o.takeOff} of ${o.take}), feet under the floor ${o.under}, joints over limit ${o.over}/${o.checks}, grounded: lowest foot at most ${o.low.toFixed(2)} m up, pelvis at most ${o.pelvis.toFixed(2)} m from its place`);
    assert.equal(o.bad, 0, `${at}: numbers that are not finite`);
    assert.ok(o.held > SECONDS * hz * 0.1, `${at}: the ball was held`);
    assert.ok(o.heldOff / o.held < 0.005, `${at}: palm more than 4 cm from a held ball in ${o.heldOff} of ${o.held} frames`);
    assert.ok(o.worstHeld < 0.09, `${at}: palm ${(o.worstHeld * 100).toFixed(1)} cm from a held ball`);
    assert.ok(o.takeOff / o.take < 0.1, `${at}: palm more than 4 cm from the ball in ${o.takeOff} of the ${o.take} frames of the first ${TAKE} s of a hold`);
    assert.ok(o.under / o.onCourt < 0.0005, `${at}: a foot under the floor in ${o.under} of ${o.onCourt} athlete-frames`);
    assert.ok(o.over / o.checks < 0.002, `${at}: joints outside human ranges in ${o.over} of ${o.checks} checks`);
    assert.ok(o.low < 0.45, `${at}: a grounded player has both feet ${o.low.toFixed(2)} m above the floor`);
    assert.ok(o.pelvis < 0.5, `${at}: a grounded player has the pelvis ${o.pelvis.toFixed(2)} m from its place`);
  }
  // The same motion: most of the time within a centimetre. A few instants differ more and may: a step taken
  // one frame earlier, a filter that caught a pop differently. The limits are twice what is measured today
  // (30 Hz: medians 0.3 / 0.5 / 0.6 cm, 90 % under 2.5 / 3.6 / 6.3 cm; 120 Hz: 0.2 / 0.3 / 0.3 and 1.9 / 2.4 / 3.5).
  const LIMITS = {
    30: [['pelvis', 0, 1, 0.007, 0.05], ['wrists', 1, 2, 0.01, 0.07], ['ankles', 3, 2, 0.012, 0.11]],
    120: [['pelvis', 0, 1, 0.005, 0.04], ['wrists', 1, 2, 0.007, 0.05], ['ankles', 3, 2, 0.007, 0.07]],
  };
  for (const hz of [30, 120]) {
    for (const [name, first, count, median, p90] of LIMITS[hz]) {
      const d = differences(runs[60], runs[hz], first, count);
      const m = d[d.length >> 1], p = d[Math.floor(d.length * 0.9)];
      console.log(`anim rates ${hz} Hz against 60 Hz, ${name}: median ${(m * 100).toFixed(1)} cm, 90 % under ${(p * 100).toFixed(1)} cm (${d.length} comparisons)`);
      assert.ok(d.length > 3000, 'instants were compared');
      assert.ok(m < median, `${name} at ${hz} Hz against 60 Hz: median difference ${(m * 100).toFixed(1)} cm`);
      assert.ok(p < p90, `${name} at ${hz} Hz against 60 Hz: 90 % of the differences under ${(p * 100).toFixed(1)} cm only`);
    }
  }
});

test('the pop filter takes the same time to catch up with a jump of its target at 30, 60 and 120 Hz', () => {
  // One bone whose target turns 2.6 rad at once and hips whose target jumps 0.25 m: seconds until the shown
  // value is within a tenth of the jump, and stays there.
  const times = { bone: [], hip: [] };
  for (const hz of [30, 60, 120]) {
    const f = createSmoother(1);
    const local = new Float64Array(4), hip = new Float64Array(3);
    const dt = 1 / hz;
    let angle = 0, height = 0.9, boneAt = -1, hipAt = -1;
    for (let i = 0; i < 2 * hz; i++) {
      if (i === hz / 2) { angle = 2.6; height = 1.15; }
      local[0] = Math.sin(angle / 2); local[1] = 0; local[2] = 0; local[3] = Math.cos(angle / 2);
      hip[0] = 0; hip[1] = height; hip[2] = 0;
      f.apply(local, hip, dt);
      if (i < hz / 2) continue;
      const shown = 2 * Math.atan2(local[0], local[3]);
      const t = (i - hz / 2 + 1) * dt;
      if (Math.abs(shown - 2.6) > 0.26) boneAt = -1; else if (boneAt < 0) boneAt = t;
      if (Math.abs(hip[1] - 1.15) > 0.025) hipAt = -1; else if (hipAt < 0) hipAt = t;
    }
    assert.ok(boneAt > 0 && hipAt > 0, `${hz} Hz: the filter reaches its target`);
    times.bone.push(boneAt); times.hip.push(hipAt);
  }
  console.log(`anim rates, pop filter catch-up at 30 / 60 / 120 Hz: bone ${times.bone.map((t) => t.toFixed(3)).join(' / ')} s, hips ${times.hip.map((t) => t.toFixed(3)).join(' / ')} s`);
  for (const k of ['bone', 'hip']) {
    const spread = Math.max(...times[k]) - Math.min(...times[k]);
    assert.ok(spread <= 1 / 30 + 1e-9, `${k}: catch-up times ${times[k].map((t) => t.toFixed(3)).join(' / ')} s differ by more than a frame at 30 Hz`);
  }
});
