// Checks the baked motion library (assets/motion) through its loader: format, skeleton, loops, gait phase,
// foot contacts, key instants, mirroring and size budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseMotionLibrary, createPose, samplePose, samplePhase, clipContacts, poseJointPositions,
} from '../js/game/render/athlete/motion/library.js';

const dir = new URL('../assets/motion/', import.meta.url);
const jsonBytes = fs.readFileSync(new URL('motion.json', dir));
const bin = fs.readFileSync(new URL('motion.bin', dir));
const lib = parseMotionLibrary(JSON.parse(jsonBytes.toString('utf8')), bin);
const NJ = lib.joints.length;
const H = lib.hipHeight;
const ji = lib.jointIndex;

const GAITS = ['walk', 'jog', 'run', 'runFast', 'backpedal', 'sideLeft', 'sideRight', 'dribbleWalk', 'dribbleRun'];
const REQUIRED = [...GAITS, 'ready', 'guard', 'throwStep', 'throwStand', 'passUnder', 'catchChest', 'catchHigh',
  'jumpOneFoot', 'jumpReach', 'jumpBlock', 'jumpTwoFoot', 'slideLeft', 'slideRight', 'squatLow', 'getUpSide',
  'getUpFront', 'celebrate', 'dejected'];

/** Joint positions (metres, reference body) of a clip at a time; tips = far ends of the bones. */
function positions(clip, time, opts) {
  const pose = samplePose(clip, time, createPose(lib), opts);
  const pos = new Float32Array(NJ * 3);
  const tips = new Float32Array(NJ * 3);
  poseJointPositions(lib, pose, pos, H, tips);
  return { pose, pos, tips };
}
const at = (arr, name) => [arr[ji[name] * 3], arr[ji[name] * 3 + 1], arr[ji[name] * 3 + 2]];
const lastTime = (clip) => clip.duration;

test('size budget and file layout', () => {
  const total = jsonBytes.length + bin.length;
  assert.ok(total < 600 * 1024, `motion.json + motion.bin = ${total} bytes`);
  let expected = 0;
  for (const name of lib.clipNames) expected += lib.clips[name].frames * (12 + NJ * 6);
  assert.equal(bin.length, expected, 'motion.bin holds exactly the frames of the clips');
  const credits = fs.readFileSync(new URL('CREDITS-CMU.md', dir), 'utf8');
  assert.ok(credits.includes('The data used in this project was obtained from mocap.cs.cmu.edu.'));
  assert.ok(credits.includes('NSF EIA-0196217'));
});

test('canonical skeleton', () => {
  assert.equal(NJ, 22);
  assert.equal(lib.joints[0].name, 'hips');
  assert.equal(lib.joints[0].parent, -1);
  lib.joints.forEach((j, i) => {
    if (i > 0) assert.ok(j.parent >= 0 && j.parent < i, `${j.name}: parent before child`);
    assert.ok(Math.abs(Math.hypot(...j.dir) - 1) < 1e-4, `${j.name}: unit bone direction`);
    assert.ok(j.length > 0);
    assert.equal(lib.joints[j.mirror].mirror, i, `${j.name}: mirror map is an involution`);
    if (j.name.endsWith('L')) assert.equal(lib.joints[j.mirror].name, `${j.name.slice(0, -1)}R`);
  });
  // T-pose: identity rotations, hips one hip height above the floor.
  const pose = createPose(lib);
  const pos = poseJointPositions(lib, pose, new Float32Array(NJ * 3), H);
  const tips = new Float32Array(NJ * 3);
  poseJointPositions(lib, pose, pos, H, tips);
  assert.ok(Math.abs(at(pos, 'thighL')[1] - H) < 1e-3, 'hip joints at hip height');
  assert.ok(at(pos, 'thighL')[0] > 0 && at(pos, 'thighR')[0] < 0, 'left side towards +X');
  assert.ok(Math.abs(at(pos, 'toesL')[1] - 0.02) < 0.01, 'ball of the foot on the floor');
  assert.ok(at(pos, 'toesL')[2] > at(pos, 'footL')[2] + 0.1, 'feet point to +Z');
  assert.ok(at(tips, 'handL')[0] > 0.8 && Math.abs(at(tips, 'handL')[1] - at(pos, 'upperArmL')[1]) < 0.02, 'arms horizontal');
  assert.ok(at(tips, 'head')[1] > 1.6 && at(tips, 'head')[1] < 1.9, 'about 1.80 m tall');
});

test('all expected motions are present and well formed', () => {
  for (const name of REQUIRED) assert.ok(lib.clips[name], `missing clip ${name}`);
  for (const name of lib.clipNames) {
    const c = lib.clips[name];
    assert.ok(['cycle', 'oneshot', 'pose'].includes(c.kind), name);
    assert.ok(c.frames >= 1 && c.duration >= 0 && Number.isFinite(c.speed) && Number.isFinite(c.strideLength), name);
    assert.ok(c.source && /^\d+_\d+$/.test(c.source.clip), `${name}: CMU source`);
    assert.ok(Array.isArray(c.contacts.L) && Array.isArray(c.contacts.R), name);
    if (c.kind === 'oneshot') assert.ok(Math.abs((c.frames - 1) / c.fps - c.duration) < 1e-3, `${name}: frames cover the duration`);
    if (c.kind === 'pose') assert.equal(c.frames, 1);
  }
});

test('rotations are unit quaternions and poses stay above the floor', () => {
  for (const name of lib.clipNames) {
    const c = lib.clips[name];
    for (let i = 0; i < c.rotData.length; i += 4) {
      const n = Math.hypot(c.rotData[i], c.rotData[i + 1], c.rotData[i + 2], c.rotData[i + 3]);
      assert.ok(Math.abs(n - 1) < 1e-3, `${name}: stored quaternion norm ${n}`);
    }
    for (const v of c.hipsData) assert.ok(Number.isFinite(v));
    const steps = Math.max(1, c.frames * 2);
    for (let i = 0; i <= steps; i++) {
      const { pose, pos } = positions(c, (lastTime(c) * (i + 0.37)) / (steps + 1));
      for (let j = 0; j < NJ; j++) {
        const n = Math.hypot(pose.rot[j * 4], pose.rot[j * 4 + 1], pose.rot[j * 4 + 2], pose.rot[j * 4 + 3]);
        assert.ok(Math.abs(n - 1) < 1e-5, `${name}: sampled quaternion norm ${n}`);
        // Feet never go through the floor; on the floor (get-ups) other joints may sink a little.
        const floor = name.startsWith('getUp') ? -0.08 : lib.joints[j].name.startsWith('toes') ? 0.0 : 0.02;
        assert.ok(pos[j * 3 + 1] > floor, `${name}: ${lib.joints[j].name} at y=${pos[j * 3 + 1].toFixed(3)}`);
      }
    }
  }
});

test('cycles loop seamlessly', () => {
  for (const name of lib.clipNames) {
    const c = lib.clips[name];
    if (c.kind !== 'cycle') continue;
    const dt = c.duration / c.frames;
    const step = (t0, t1) => {
      const a = positions(c, t0).pos;
      const b = positions(c, t1).pos;
      let d = 0;
      for (let k = 0; k < a.length; k++) d = Math.max(d, Math.abs(a[k] - b[k]));
      return d;
    };
    // Same pose one period later, and the step across the seam is no larger than the steps elsewhere.
    assert.ok(step(0, c.duration) < 1e-6, `${name}: phase 1 equals phase 0`);
    assert.ok(step(0.3 * c.duration, 2.3 * c.duration) < 1e-4, `${name}: periodic`);
    const steps = [];
    for (let i = 0; i < c.frames; i++) steps.push(step(i * dt, (i + 1) * dt));
    const seam = Math.max(steps[c.frames - 1], steps[0], steps[c.frames - 2]);
    const sorted = steps.slice().sort((x, y) => x - y);
    const typical = sorted[Math.floor(sorted.length * 0.9)];
    assert.ok(seam <= typical * 1.6 + 0.002, `${name}: seam step ${seam.toFixed(4)} vs typical ${typical.toFixed(4)}`);
    // In place: the hips stay around the origin.
    for (let i = 0; i < c.frames; i++) {
      const p = positions(c, i * dt).pose.hips;
      assert.ok(Math.abs(p[0]) * H < 0.25 && Math.abs(p[2]) * H < 0.25, `${name}: in place`);
    }
  }
});

test('gait phase: left strike at 0, right strike at 0.5, measured speed and stride', () => {
  const near = (x, target) => Math.abs(x - target - Math.round(x - target));
  for (const name of GAITS) {
    const c = lib.clips[name];
    assert.equal(c.kind, 'cycle', name);
    assert.ok(c.speed > 0.8 && c.speed < 6, `${name}: speed ${c.speed}`);
    assert.ok(Math.abs(c.strideLength - c.speed * c.duration) < 0.01, `${name}: stride = speed x period`);
    assert.ok(Math.abs(Math.hypot(...c.velocity) - c.speed) < 0.01, name);
    assert.equal(c.contacts.L.length, 1, `${name}: one left contact per cycle`);
    assert.equal(c.contacts.R.length, 1, `${name}: one right contact per cycle`);
    assert.ok(near(c.contacts.L[0][0], 0) < 0.04, `${name}: left strike at phase ${c.contacts.L[0][0]}`);
    assert.ok(near(c.contacts.R[0][0], 0.5) < 0.04, `${name}: right strike at phase ${c.contacts.R[0][0]}`);
    for (const side of ['L', 'R']) {
      const [a, b] = c.contacts[side][0];
      assert.ok(b > a && b - a < 0.75, `${name}: ${side} contact lasts ${(b - a).toFixed(2)} of the cycle`);
    }
    // The foot really comes down at the strike: just before, the ball of the foot is higher or moving fast.
    for (const [side, joint, phase] of [['L', 'toesL', 0], ['R', 'toesR', 0.5]]) {
      const before = at(positions(c, (phase - 0.08 + 1) * c.duration).pos, joint);
      const onFloor = at(positions(c, (phase + 0.02) * c.duration).pos, joint);
      const speed = Math.hypot(before[0] - onFloor[0] + c.velocity[0] * 0.1 * c.duration, before[2] - onFloor[2] + c.velocity[1] * 0.1 * c.duration) / (0.1 * c.duration);
      assert.ok(onFloor[1] < 0.09, `${name}: ${side} ball of the foot on the floor after the strike (${onFloor[1].toFixed(3)})`);
      assert.ok(before[1] > onFloor[1] + 0.01 || speed > 0.5, `${name}: ${side} foot arrives at the strike`);
    }
  }
  assert.ok(lib.clips.walk.speed < lib.clips.jog.speed && lib.clips.jog.speed < lib.clips.run.speed && lib.clips.run.speed < lib.clips.runFast.speed);
  assert.ok(lib.clips.walk.velocity[1] > 1 && lib.clips.backpedal.velocity[1] < -0.8);
  assert.ok(lib.clips.sideLeft.velocity[0] > 2 && lib.clips.sideRight.velocity[0] < -2, 'left is +X');
  assert.equal(lib.clips.ready.speed, 0);
});

test('phase is linear in time and wraps (samplePhase)', () => {
  const c = lib.clips.run;
  const a = createPose(lib);
  const b = createPose(lib);
  for (const ph of [0, 0.13, 0.5, 0.77, 0.999]) {
    samplePhase(c, ph, a);
    samplePose(c, ph * c.duration, b);
    assert.deepEqual(Array.from(a.rot), Array.from(b.rot));
    samplePhase(c, ph + 3, b);
    for (let i = 0; i < a.rot.length; i++) assert.ok(Math.abs(a.rot[i] - b.rot[i]) < 1e-5);
  }
  // Monotonic: over the left stance the planted foot moves steadily backwards under an in-place runner.
  const [s, e] = c.contacts.L[0];
  let prev = Infinity;
  for (let i = 0; i <= 10; i++) {
    const z = at(positions(c, (s + ((e - s) * i) / 10) * c.duration).pos, 'toesL')[2];
    assert.ok(z < prev, 'stance foot travels backwards monotonically');
    prev = z;
  }
});

test('feet stay still on the floor during contacts', () => {
  for (const name of lib.clipNames) {
    const c = lib.clips[name];
    const cyc = c.kind === 'cycle';
    for (const [side, joint] of [['L', 'toesL'], ['R', 'toesR']]) {
      for (const [a, b] of c.contacts[side]) {
        assert.ok(a >= 0 && b >= a, `${name}: interval order`);
        if (!cyc) assert.ok(b <= c.duration + 1e-3, `${name}: contact inside the clip`);
        const t0 = cyc ? a * c.duration : a;
        const t1 = cyc ? b * c.duration : b;
        let ref = null;
        for (let i = 0; i <= 16; i++) {
          const t = t0 + ((t1 - t0) * i) / 16;
          const p = at(positions(c, t).pos, joint);
          // In-place cycles: the floor moves backwards at the travel velocity.
          const x = p[0] + (cyc ? c.velocity[0] * t : 0);
          const z = p[2] + (cyc ? c.velocity[1] * t : 0);
          if (!ref) ref = [x, z];
          const slide = Math.hypot(x - ref[0], z - ref[1]);
          assert.ok(slide < 0.012, `${name}: ${side} foot slides ${(slide * 1000).toFixed(1)} mm at ${t.toFixed(3)}`);
          assert.ok(p[1] < 0.11, `${name}: ${side} ball of the foot at ${p[1].toFixed(3)} m during contact`);
        }
      }
    }
  }
});

test('key instants are present, ordered and match the motion', () => {
  const need = {
    throwStep: ['cock', 'plant', 'release'], throwStand: ['cock', 'release'], passUnder: ['release'],
    catchChest: ['contact'], catchHigh: ['contact'], squatLow: ['bottom'], getUpSide: ['up'], getUpFront: ['up'],
    jumpOneFoot: ['takeoff', 'apex', 'land'], jumpReach: ['takeoff', 'apex', 'land'],
    jumpBlock: ['takeoff', 'apex', 'land'], jumpTwoFoot: ['takeoff', 'apex', 'land'],
  };
  for (const [name, keys] of Object.entries(need)) {
    const c = lib.clips[name];
    let prev = 0;
    for (const k of keys) {
      const t = c.events[k];
      assert.ok(typeof t === 'number' && t > 0 && t < c.duration, `${name}: event ${k} = ${t}`);
      assert.ok(t >= prev, `${name}: ${k} comes in order`);
      prev = t;
    }
  }
  const hipY = (c, t) => positions(c, t).pose.hips[1] * H;
  const inContact = (c, t) => ['L', 'R'].some((s) => c.contacts[s].some(([a, b]) => t >= a - 1e-6 && t <= b + 1e-6));
  for (const name of ['jumpOneFoot', 'jumpReach', 'jumpBlock', 'jumpTwoFoot']) {
    const c = lib.clips[name];
    const { takeoff, apex, land } = c.events;
    assert.ok(land - takeoff > 0.35 && land - takeoff < 0.8, `${name}: flight of ${(land - takeoff).toFixed(2)} s`);
    // Ballistic flight: the apex is the highest point and sits in the middle of the flight.
    let best = takeoff;
    for (let t = takeoff; t <= land; t += 1 / 240) if (hipY(c, t) > hipY(c, best)) best = t;
    assert.ok(Math.abs(best - apex) < 0.06, `${name}: apex at ${apex}, highest hips at ${best.toFixed(3)}`);
    assert.ok(Math.abs(apex - (takeoff + land) / 2) < 0.07, `${name}: apex in the middle of the flight`);
    assert.ok(hipY(c, apex) > hipY(c, takeoff) + 0.15, `${name}: rises`);
    for (let t = takeoff + 0.04; t < land - 0.04; t += 0.02) assert.ok(!inContact(c, t), `${name}: no foot contact in flight at ${t.toFixed(2)}`);
    assert.ok(inContact(c, takeoff - 0.03), `${name}: a foot pushes off before take-off`);
    assert.ok(inContact(c, land + 0.03), `${name}: a foot is down after landing`);
  }
  assert.ok(lib.clips.jumpOneFoot.contacts.L.some(([a, b]) => Math.abs(b - lib.clips.jumpOneFoot.events.takeoff) < 0.05 && b > a), 'one-foot jump takes off from the left foot');
  // Throws: right-handed, released forwards (+Z) at about the fastest instant of the hand.
  const handVel = (c, t, joint) => {
    const a = at(positions(c, t - 0.015).tips, joint);
    const b = at(positions(c, t + 0.015).tips, joint);
    return [(b[0] - a[0]) / 0.03, (b[1] - a[1]) / 0.03, (b[2] - a[2]) / 0.03];
  };
  for (const [name, minSpeed] of [['throwStep', 10], ['throwStand', 5], ['passUnder', 4]]) {
    const c = lib.clips[name];
    const v = handVel(c, c.events.release, 'handR');
    const speed = Math.hypot(...v);
    assert.ok(speed > minSpeed, `${name}: hand speed at release ${speed.toFixed(1)} m/s`);
    assert.ok(v[2] > 0.85 * Math.hypot(v[0], v[2]), `${name}: thrown towards +Z (${v.map((x) => x.toFixed(1))})`);
    assert.ok(speed > 3 * Math.hypot(...handVel(c, c.events.release, 'handL')), `${name}: right-handed`);
    let peak = 0;
    for (let t = 0.03; t < c.duration - 0.03; t += 1 / 120) peak = Math.max(peak, Math.hypot(...handVel(c, t, 'handR')));
    assert.ok(speed > 0.75 * peak, `${name}: release near the peak hand speed (${speed.toFixed(1)} of ${peak.toFixed(1)})`);
  }
  const ts = lib.clips.throwStep;
  assert.ok(at(positions(ts, ts.events.cock).pos, 'handR')[2] < at(positions(ts, ts.events.cock).pos, 'upperArmR')[2], 'arm cocked behind the shoulder');
  assert.ok(ts.contacts.L.some(([a]) => Math.abs(a - ts.events.plant) < 0.05), 'the left (opposite) foot plants before the release');
  // Catches: both hands in front; high catch above the head.
  const ch = lib.clips.catchHigh;
  const high = positions(ch, ch.events.contact);
  assert.ok(at(high.pos, 'handL')[1] > at(high.pos, 'head')[1] && at(high.pos, 'handR')[1] > at(high.pos, 'head')[1], 'hands above the head');
  const cc = lib.clips.catchChest;
  const chest = positions(cc, cc.events.contact);
  assert.ok(at(chest.pos, 'handL')[2] > at(chest.pos, 'upperChest')[2] && at(chest.pos, 'handR')[2] > at(chest.pos, 'upperChest')[2], 'hands in front');
  const sq = lib.clips.squatLow;
  assert.ok(hipY(sq, sq.events.bottom) < 0.5 && hipY(sq, 0) > 0.8, 'deep squat');
  for (const name of ['getUpSide', 'getUpFront']) {
    const c = lib.clips[name];
    assert.ok(hipY(c, 0) < 0.35 && hipY(c, c.events.up) > 0.75, `${name}: from the floor to standing`);
  }
});

test('mirror swaps left and right and is an involution', () => {
  const flip = (pose) => {
    const out = createPose(lib);
    for (let j = 0; j < NJ; j++) {
      const s = lib.joints[j].mirror * 4;
      out.rot[j * 4] = pose.rot[s]; out.rot[j * 4 + 1] = -pose.rot[s + 1]; out.rot[j * 4 + 2] = -pose.rot[s + 2]; out.rot[j * 4 + 3] = pose.rot[s + 3];
    }
    out.hips = [-pose.hips[0], pose.hips[1], pose.hips[2]];
    return out;
  };
  for (const name of lib.clipNames) {
    const c = lib.clips[name];
    const shift = c.kind === 'cycle' ? 0.5 * c.duration : 0;
    for (const f of [0.11, 0.48, 0.83]) {
      const t = f * lastTime(c);
      const plain = positions(c, t + shift);
      const mirrored = positions(c, t, { mirror: true });
      // Geometric mirror image: joint j of the mirrored pose is the reflection of joint mirror(j).
      for (let j = 0; j < NJ; j++) {
        const m = lib.joints[j].mirror;
        assert.ok(Math.abs(mirrored.pos[j * 3] + plain.pos[m * 3]) < 1e-4, `${name}: x of ${lib.joints[j].name}`);
        assert.ok(Math.abs(mirrored.pos[j * 3 + 1] - plain.pos[m * 3 + 1]) < 1e-4);
        assert.ok(Math.abs(mirrored.pos[j * 3 + 2] - plain.pos[m * 3 + 2]) < 1e-4);
        assert.ok(Math.abs(mirrored.tips[j * 3] + plain.tips[m * 3]) < 1e-4);
      }
      // Mirroring twice gives the original pose back.
      const twice = flip(flip(plain.pose));
      const once = flip(mirrored.pose);
      for (let i = 0; i < twice.rot.length; i++) {
        assert.ok(Math.abs(twice.rot[i] - plain.pose.rot[i]) < 1e-6);
        assert.ok(Math.abs(once.rot[i] - plain.pose.rot[i]) < 1e-6, `${name}: mirror of the mirrored sample`);
      }
      assert.ok(Math.abs(once.hips[0] - plain.pose.hips[0]) < 1e-6);
    }
  }
  // A mirrored cycle keeps the left foot striking at phase 0.
  for (const name of GAITS) {
    const c = lib.clips[name];
    const m = clipContacts(c, true);
    assert.ok(Math.min(m.L[0][0], 1 - m.L[0][0]) < 0.04, `${name}: mirrored left strike at ${m.L[0][0]}`);
    assert.ok(Math.abs(m.R[0][0] - 0.5) < 0.04, `${name}: mirrored right strike at ${m.R[0][0]}`);
    const [a, b] = m.L[0];
    const p0 = at(positions(c, a * c.duration, { mirror: true }).pos, 'toesL');
    const p1 = at(positions(c, ((a + b) / 2) * c.duration, { mirror: true }).pos, 'toesL');
    assert.ok(p0[1] < 0.09 && p1[1] < 0.09, `${name}: mirrored left foot on the floor during its contact`);
    assert.deepEqual(clipContacts(c, false), c.contacts);
  }
  // A mirrored throw is left-handed.
  const ts = lib.clips.throwStep;
  const t = ts.events.release;
  const sp = (joint) => {
    const a = at(positions(ts, t - 0.015, { mirror: true }).tips, joint);
    const b = at(positions(ts, t + 0.015, { mirror: true }).tips, joint);
    return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.03;
  };
  assert.ok(sp('handL') > 3 * sp('handR'));
});

test('sampling clamps one-shots and honours loop', () => {
  const c = lib.clips.throwStep;
  const a = samplePose(c, -1, createPose(lib));
  const b = samplePose(c, 0, createPose(lib));
  assert.deepEqual(Array.from(a.rot), Array.from(b.rot));
  const e1 = samplePose(c, c.duration, createPose(lib));
  const e2 = samplePose(c, c.duration + 5, createPose(lib));
  assert.deepEqual(Array.from(e1.rot), Array.from(e2.rot));
  assert.deepEqual(e1.hips, e2.hips);
  const g = lib.clips.guard;
  const g1 = samplePose(g, 0, createPose(lib));
  const g2 = samplePose(g, 3, createPose(lib));
  assert.deepEqual(Array.from(g1.rot), Array.from(g2.rot));
  // One-shots start at the origin and report their net travel.
  for (const name of lib.clipNames) {
    const k = lib.clips[name];
    if (k.kind !== 'oneshot') continue;
    const s = samplePose(k, 0, createPose(lib));
    const e = samplePose(k, k.duration, createPose(lib));
    assert.ok(Math.abs(s.hips[0]) < 1e-3 && Math.abs(s.hips[2]) < 1e-3, `${name}: starts at the origin`);
    assert.ok(Math.abs((e.hips[0] - s.hips[0]) * H - k.travel[0]) < 0.02 && Math.abs((e.hips[2] - s.hips[2]) * H - k.travel[1]) < 0.02, `${name}: travel`);
  }
  assert.throws(() => parseMotionLibrary({ version: 2 }, new ArrayBuffer(0)));
});
