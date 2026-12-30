// Ball physics of the simulation: gravity and drag, floor, posts, net, walls, bodies, launch solver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, DT } from '../js/game/sim/index.js';
import { stepBall, launchBall, solveLaunch, predictAtX } from '../js/game/sim/ballphys.js';
import { BALLS, BALL_STATE, makeRng } from '../js/game/sim/contracts.js';

/** A match state used as an empty hall: nobody on the floor, the ball free. */
function hall(category = 'F') {
  const m = createMatch({ userTeam: -1, category, seed: 5 });
  const M = m.debug;
  for (const p of M.players) { p.onCourt = false; p.x = 0; p.z = 30; }
  M.ball.state = BALL_STATE.LOOSE;
  return { m, M, b: M.ball };
}

function put(b, x, y, z, vx, vy, vz) {
  b.x = x; b.y = y; b.z = z; b.px = x; b.py = y; b.pz = z;
  launchBall(b, vx, vy, vz);
}

function run(M, seconds, each) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { stepBall(M, DT); if (each && each(i) === false) break; }
}

test('a ball dropped from 2 m rebounds between 0.9 and 1.1 m (both sizes)', () => {
  for (const cat of ['F', 'M']) {
    const { M, b } = hall(cat);
    assert.equal(b.radius, BALLS[cat].radius);
    put(b, 0, 2 + b.radius, 5, 0, 0, 0);
    let bounced = false;
    let peak = 0;
    run(M, 2.2, () => {
      if (!bounced && b.vy > 0) bounced = true;
      if (bounced) { peak = Math.max(peak, b.y - b.radius); if (b.vy < 0) return false; }
      return true;
    });
    assert.ok(bounced, 'the ball bounced');
    assert.ok(peak >= 0.9 && peak <= 1.1, `${cat}: rebound ${peak.toFixed(3)} m`);
  }
});

test('quadratic drag slows a fast ball, more so when faster', () => {
  const { M, b } = hall('M');
  const loss = (v) => { put(b, -15, 1.8, 0, v, 2.2, 0); run(M, 0.3); return v - Math.hypot(b.vx, b.vz); };
  const l25 = loss(25);
  const l12 = loss(12.5);
  assert.ok(l25 > 0.5 && l25 < 3, `loss at 25 m/s in 0.3 s: ${l25.toFixed(2)}`);
  const ratio = l25 / l12;
  assert.ok(ratio > 3.3 && ratio < 4.6, `drag grows with the square of the speed (ratio ${ratio.toFixed(2)})`);
});

test('the ball never sinks into the floor and comes to rest', () => {
  const { M, b } = hall('F');
  put(b, -5, 1.5, -3, 6, 1, 2);
  let minY = 9;
  run(M, 14, () => { minY = Math.min(minY, b.y); });
  assert.ok(minY >= b.radius - 0.001, `lowest centre ${minY}`);
  assert.ok(b.rest, 'the ball is at rest after 14 s');
  assert.equal(Math.hypot(b.vx, b.vy, b.vz), 0);
  assert.ok(Math.abs(b.y - b.radius) < 1e-6);
});

test('a rolling ball spins as it rolls', () => {
  const { M, b } = hall('F');
  put(b, 0, b.radius, 0, 4, 0, 0);
  run(M, 0.6);
  assert.ok(b.vx > 1 && b.vx < 4, 'still rolling, slowed by friction');
  // Rolling along +X: angular speed v / r around the Z axis.
  const w = Math.hypot(b.wx, b.wy, b.wz);
  assert.ok(Math.abs(w - b.vx / b.radius) < 0.25 * (b.vx / b.radius), `spin ${w.toFixed(1)} vs ${(b.vx / b.radius).toFixed(1)}`);
});

test('posts and crossbar deflect even the fastest shots (swept collision)', () => {
  const { m, M, b } = hall('M');
  for (const speed of [12, 24, 38]) {
    // Straight at the centre of the right post.
    put(b, 12, 1.0, 1.54, speed, 0.5, 0);
    m.drainEvents();
    run(M, 0.8);
    assert.ok(b.x < 19.95, `post at ${speed} m/s: the ball came back (x=${b.x.toFixed(2)})`);
    assert.ok(m.drainEvents().some((e) => e.type === 'post'), 'a post event is emitted');
    // Straight at the crossbar: the ball never crosses its square section.
    const out = { vx: 0, vy: 0, vz: 0, T: 0, speed: 0 };
    solveLaunch(12, 1.9, 0.3, 19.96, 2.04, 0.3, speed, b.drag, false, out);
    put(b, 12, 1.9, 0.3, out.vx, out.vy, out.vz);
    m.drainEvents();
    let through = false;
    run(M, 1.2, () => { if (Math.max(Math.abs(b.x - 19.96), Math.abs(b.y - 2.04)) < 0.04 + b.radius * 0.5) through = true; });
    assert.ok(!through, `crossbar at ${speed} m/s: the ball went through the bar`);
    assert.ok(m.drainEvents().some((e) => e.type === 'post'), 'the crossbar emits a post event');
  }
  // A sweep of lateral offsets across the post: no ball may end inside the goal behind the post.
  for (let k = 0; k <= 20; k++) {
    const z = 1.54 - 0.04 - b.radius * 0.9 + (k / 20) * (0.08 + 1.8 * b.radius);
    put(b, 14, 0.8, z, 37, 0.6, 0);
    let inside = false;
    run(M, 0.4, () => { if (Math.hypot(b.x - 19.96, b.z - 1.54) < 0.04 * 0.9 + b.radius * 0.5) inside = true; });
    assert.ok(!inside, `the ball passed through the post at offset ${z.toFixed(3)}`);
  }
});

test('the net stops a shot, emits net, and keeps the ball in the goal', () => {
  for (const speed of [10, 22, 36]) {
    const { m, M, b } = hall('M');
    put(b, 12, 1.2, 0.4, speed, 1.2, 0.5);
    m.drainEvents();
    let maxX = 0;
    let outside = false;
    run(M, 2.5, () => {
      maxX = Math.max(maxX, b.x);
      if (b.x > 20.3 && (Math.abs(b.z) > 1.75 || b.y > 2.25)) outside = true;
    });
    const ev = m.drainEvents();
    assert.ok(ev.some((e) => e.type === 'net' && e.side === 1), `net event at ${speed} m/s`);
    assert.ok(maxX < 21.35, `the ball did not go through the back of the net (x max ${maxX.toFixed(2)})`);
    assert.ok(!outside, 'the ball stayed inside the goal volume');
    assert.ok(Math.hypot(b.vx, b.vy, b.vz) < 1.5, 'the net killed the speed');
  }
});

test('walls around the floor send the ball back', () => {
  const { M, b } = hall('F');
  put(b, 0, 1.2, 8, 3, 2, 18);
  let maxZ = 0;
  run(M, 2, () => { maxZ = Math.max(maxZ, b.z); });
  assert.ok(maxZ <= 12.01, `side wall at z = 12 (max ${maxZ.toFixed(2)})`);
  assert.ok(b.z < 12 && b.vz <= 0.01, 'the ball came back from the wall');
  put(b, -15, 1.2, 6, -20, 2, 0);
  let minX = 0;
  run(M, 2, () => { minX = Math.min(minX, b.x); });
  assert.ok(minX >= -23.01, `end wall at x = -23 (min ${minX.toFixed(2)})`);
});

test('a body stops a ball thrown at it', () => {
  const { m, M, b } = hall('M');
  const p = M.players[9];
  p.onCourt = true; p.x = 5; p.z = 0; p.y = 0; p.facing = Math.PI;
  M.phase = 'play';
  b.state = BALL_STATE.FLIGHT;
  for (const speed of [8, 20, 34]) {
    put(b, 0, 1.25, 0.02, speed, 0.6, 0);
    b.noHitT = 0; b.kind = 0;
    m.drainEvents();
    run(M, 0.5);
    assert.ok(b.x < 5.05, `ball at ${speed} m/s did not pass through the chest (x=${b.x.toFixed(2)})`);
  }
  // ... and a ball passing a metre to the side is not touched.
  put(b, 0, 1.25, 1.2, 20, 0.6, 0);
  run(M, 0.5);
  assert.ok(b.x > 8, 'a ball a metre away flies on');
});

test('the launch solver hits its target, drag included', () => {
  const { M, b } = hall('F');
  const rng = makeRng(42);
  const out = { vx: 0, vy: 0, vz: 0, T: 0, speed: 0 };
  let worst = 0;
  for (let i = 0; i < 60; i++) {
    const x0 = -10 + rng() * 6;
    const z0 = -6 + rng() * 12;
    const y0 = 1.0 + rng() * 1.6;
    const d = 3 + rng() * 22;
    const a = (rng() - 0.5) * 1.6;
    const tx = x0 + Math.cos(a) * d;
    const tz = Math.max(-9, Math.min(9, z0 + Math.sin(a) * d));
    const ty = 0.5 + rng() * 1.5;
    const speed = 11 + rng() * 14;
    solveLaunch(x0, y0, z0, tx, ty, tz, speed, b.drag, false, out);
    assert.ok(Number.isFinite(out.vx + out.vy + out.vz + out.T), 'finite launch');
    put(b, x0, y0, z0, out.vx, out.vy, out.vz);
    let best = 9;
    let bestT = 0;
    const n = Math.round((out.T + 0.3) / DT);
    for (let k = 0; k < n; k++) {
      stepBall(M, DT);
      const e = Math.hypot(b.x - tx, b.y - ty, b.z - tz);
      if (e < best) { best = e; bestT = (k + 1) * DT; }
    }
    worst = Math.max(worst, best);
    assert.ok(best < 0.2, `throw ${i}: missed the target by ${best.toFixed(2)} m (d=${Math.hypot(tx - x0, tz - z0).toFixed(1)} m, v=${speed.toFixed(1)})`);
    assert.ok(Math.abs(bestT - out.T) < 0.08, `throw ${i}: flight time ${bestT.toFixed(2)} vs predicted ${out.T.toFixed(2)}`);
  }
  assert.ok(worst < 0.2);
});

test('predictAtX agrees with the real flight', () => {
  const { M, b } = hall('M');
  const pr = { t: 0, y: 0, z: 0 };
  put(b, 10, 2.4, -2, 21, 0.5, 3);
  assert.ok(predictAtX(b, 19, pr));
  const want = { ...pr };
  let got = null;
  run(M, 1, () => { if (!got && b.x >= 19) got = { y: b.y, z: b.z }; });
  assert.ok(got, 'the ball reached the plane');
  assert.ok(Math.abs(got.y - want.y) < 0.12 && Math.abs(got.z - want.z) < 0.08, `predicted (${want.y.toFixed(2)}, ${want.z.toFixed(2)}), real (${got.y.toFixed(2)}, ${got.z.toFixed(2)})`);
  assert.ok(want.t > 0.35 && want.t < 0.55);
});
