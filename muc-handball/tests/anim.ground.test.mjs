// ANIM: a player the simulation keeps on the floor is shown on the floor, at the place the simulation
// has him or her, whatever the arms are asked to do (a catch aimed at a ball no body can reach, a pose
// the pop filter has to catch up with, a facing that wraps at +-pi).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAthlete, vec } from '../js/game/render/athlete/anim/dev/harness.js';
import { createSmoother } from '../js/game/render/athlete/anim/smooth.js';
import { createMatch, DT } from '../js/game/sim/index.js';
import { makeRoster } from '../js/game/sim/contracts.js';
import { BOTS } from '../js/game/sim/testkit.js';

const feet = [vec(), vec()];

/** Where an athlete is shown against where the simulation has the player: lowest foot, pelvis, furthest foot. */
function placement(athlete, p, out = {}) {
  athlete.footPositions(feet[0], feet[1]);
  const an = athlete.anim, w = an.world;
  const px = w.x + an.pelvis[0] * w.cos + an.pelvis[2] * w.sin, pz = w.z - an.pelvis[0] * w.sin + an.pelvis[2] * w.cos;
  out.low = Math.min(feet[0].y, feet[1].y);
  out.high = Math.max(feet[0].y, feet[1].y);
  out.pelvis = Math.hypot(px - p.x, pz - p.z);
  out.pelvisY = an.pelvis[1];
  out.foot = Math.max(Math.hypot(feet[0].x - p.x, feet[0].z - p.z), Math.hypot(feet[1].x - p.x, feet[1].z - p.z));
  return out;
}

const player = (entry, o = {}) => ({
  id: entry.id, team: 0, role: entry.role, number: entry.number, height: entry.height, hand: entry.hand,
  x: 2, y: 0, z: -1, vx: 0, vy: 0, vz: 0, facing: 0.4, stance: 'free', stanceT: 5, stanceDur: 0, arm: 'free', armT: 5, armDur: 0,
  throwKind: 'over', aimX: 8, aimY: 1.4, aimZ: 0, dribblePhase: 0, hasBall: false, controlled: false, onCourt: true, ...o,
});
const BALL = { x: 12, y: 2.5, z: 6, vx: -6, vy: 1, vz: -3, wx: 0, wy: 0, wz: 0, state: 'flight', holder: -1, lastTouch: 9, radius: 0.0875 };

// Aims the simulation really gives a waiting or reaching receiver (metres from the player: forward, up, left).
const AIMS = [
  ['a lob passing 3.4 m overhead', 0.1, 3.4, 0.05],
  ['a lob 4.3 m up, a step away', 0.8, 4.3, -0.3],
  ['a ball still 20 m away on the floor', 19, 0.09, 5],
  ['a ball 3.5 m to the side at chest height', 0.5, 1.2, 3.5],
  ['a ball behind the back', -1.6, 1.3, 0.2],
  ['a ball 2.2 m high at arm\'s length', 0.6, 2.2, 0.4],
];

test('a catch aimed where no body reaches leaves the player on the floor, in place, and is gone 0.5 s later', () => {
  const a = {};
  for (const category of ['F', 'M']) {
    const entry = makeRoster(category, 1)[3];
    for (const speed of [0, 4.5]) {
      const athlete = makeAthlete(entry, category);
      const control = makeAthlete(entry, category); // same snapshots, never asked to catch
      const p = player(entry), c = player(entry);
      const cos = Math.cos(p.facing), sin = Math.sin(p.facing);
      const step = (arm, aim, label) => {
        for (const q of [p, c]) {
          q.vx = cos * speed; q.vz = sin * speed; q.x += q.vx * DT; q.z += q.vz * DT;
          q.armT += DT; q.stanceT += DT;
        }
        if (arm !== p.arm) { p.arm = arm; p.armT = 0; }
        if (aim) { p.aimX = p.x + cos * aim[1] - sin * aim[3]; p.aimY = aim[2]; p.aimZ = p.z + sin * aim[1] + cos * aim[3]; }
        athlete.update(p, BALL, DT);
        control.update(c, BALL, DT);
        placement(athlete, p, a);
        const at = `${category}, ${speed} m/s, ${label}`;
        assert.ok(a.low < (speed ? 0.2 : 0.06), `${at}: both feet are ${a.low.toFixed(2)} m above the floor`);
        assert.ok(speed || a.high < 0.16, `${at}: a foot of a standing player is ${a.high.toFixed(2)} m up`);
        assert.ok(a.pelvis < 0.4, `${at}: the pelvis is ${a.pelvis.toFixed(2)} m from the player's place`);
        assert.ok(a.pelvisY < athlete.anim.rig.hipHeight + 0.12, `${at}: the pelvis is ${a.pelvisY.toFixed(2)} m up`);
        assert.ok(a.foot < 1.3, `${at}: a foot is ${a.foot.toFixed(2)} m from the player's place`);
      };
      for (let i = 0; i < 40; i++) step('free', null, 'before');
      for (const aim of AIMS) {
        for (let i = 0; i < 70; i++) step('catch', aim, `${aim[0]}, ${(i * DT).toFixed(2)} s into the catch`);
        for (let i = 0; i < 30; i++) step('free', null, `${(i * DT).toFixed(2)} s after ${aim[0]}`);
        const d = Math.hypot(athlete.anim.pelvis[0] - control.anim.pelvis[0], athlete.anim.pelvis[1] - control.anim.pelvis[1], athlete.anim.pelvis[2] - control.anim.pelvis[2]);
        assert.ok(d < 0.03, `${category}, ${speed} m/s: 0.5 s after ${aim[0]} the pelvis is still ${(d * 100).toFixed(0)} cm from where it would be without the catch`);
      }
    }
  }
});

test('a catch within reach still puts both hands at the ball', () => {
  const o = [0, 0, 0, 0, 0, 0];
  for (const category of ['F', 'M']) {
    const entry = makeRoster(category, 1)[3];
    const k = entry.height / 1.8;
    // (forward, up, left) of the point where the ball arrives, reference metres: chest, head height, knee height.
    for (const [f, u, l] of [[0.35, 1.25, 0.05], [0.4, 1.75, -0.2], [0.45, 0.5, 0.15]]) {
      const athlete = makeAthlete(entry, category);
      const p = player(entry, { facing: 0 });
      // facing 0: forward is +x, left is -z.
      const aim = [p.x + f * k, u * k, p.z - l * k];
      const ball = { ...BALL, x: aim[0] + 3, y: aim[1], z: aim[2], vx: -10, vy: 0, vz: 0 };
      for (let i = 0; i < 20; i++) athlete.update(p, ball, DT);
      p.arm = 'catch'; p.armT = 0; p.aimX = aim[0]; p.aimY = aim[1]; p.aimZ = aim[2];
      for (let i = 0; i < 24; i++) { p.armT += DT; athlete.update(p, ball, DT); }
      const an = athlete.anim, w = an.world;
      an.palmPoint(0, o, 0); an.palmPoint(1, o, 3);
      for (let h = 0; h < 2; h++) {
        const x = w.x + o[h * 3] * w.cos + o[h * 3 + 2] * w.sin, y = w.y + o[h * 3 + 1], z = w.z - o[h * 3] * w.sin + o[h * 3 + 2] * w.cos;
        const d = Math.hypot(x - aim[0], y - aim[1], z - aim[2]);
        assert.ok(d < ball.radius + 0.05, `${category}, ball at (${f}, ${u}, ${l}): palm ${h} is ${(d * 100).toFixed(0)} cm from the centre of the arriving ball`);
      }
    }
  }
});

test('the hip filter never leaves the hips far from where the pose wants them', () => {
  const f = createSmoother(1);
  const local = new Float64Array([0, 0, 0, 1]);
  const hip = new Float64Array(3);
  const target = [0, 0.9, 0];
  const frame = () => { local.set([0, 0, 0, 1]); hip.set(target); f.apply(local, hip, DT); return Math.hypot(hip[0] - target[0], hip[1] - target[1], hip[2] - target[2]); };
  for (let i = 0; i < 10; i++) frame();
  // The target jumps 3 m (this is what a hand dragged after a far ball did to the hips, and back).
  target[0] = 2.4; target[1] = 2.7;
  let worst = 0, late = 0;
  for (let i = 0; i < 60; i++) { const d = frame(); if (d > worst) worst = d; if (i >= 30 && d > late) late = d; }
  assert.ok(worst < 0.31, `shown hips up to ${worst.toFixed(2)} m from their target`);
  assert.ok(late < 0.01, `hips still ${late.toFixed(3)} m from their target 0.5 s after it jumped`);
  // A constraint that throws the hips does not leave the filter with that speed.
  target[0] = 0; target[1] = 0.9;
  frame();
  const thrown = new Float64Array([1.2, 1.5, 0]);
  f.adoptHip(thrown, new Float64Array(target), DT);
  let far = 0;
  for (let i = 0; i < 40; i++) { const d = frame(); if (d > far) far = d; }
  assert.ok(far < 0.31, `after a throw of the hips by a constraint they overshoot to ${far.toFixed(2)} m`);
  // An ordinary small correction still fades smoothly: no jump larger than a few centimetres per frame.
  target[1] = 0.98;
  let prev = 0.9, jump = 0;
  for (let i = 0; i < 30; i++) { frame(); jump = Math.max(jump, Math.abs(hip[1] - prev)); prev = hip[1]; }
  assert.ok(jump < 0.02, `an 8 cm step of the target shows as ${(jump * 100).toFixed(1)} cm in one frame`);
  assert.ok(Math.abs(hip[1] - 0.98) < 0.002, 'and is reached within 0.5 s');
});

test('a standing player who faces the -X goal does not shuffle: the facing wraps at +-pi', () => {
  for (const base of [0, 1, Math.PI, -Math.PI + 0.004]) {
    const entry = makeRoster('F', 1)[0];
    const athlete = makeAthlete(entry, 'F');
    const p = player(entry, { stance: 'gkReady', role: 'GK' });
    let unpins = 0, maxY = 0, travel = 0;
    let pinned = [true, true];
    const last = [vec(), vec()];
    for (let i = 0; i < 600; i++) {
      // The simulation's own jitter of a player who stands and watches the ball, wrapped to [-pi, pi] as motion.js does.
      let facing = base + 0.012 * Math.sin(i * 0.37) + 0.006 * Math.sin(i * 1.3);
      facing -= 2 * Math.PI * Math.round(facing / (2 * Math.PI));
      p.facing = facing; p.stanceT += DT; p.armT += DT;
      athlete.update(p, BALL, DT);
      athlete.footPositions(feet[0], feet[1]);
      if (i < 60) { for (let f = 0; f < 2; f++) { pinned[f] = athlete.anim.feet[f].pinned; last[f].set(feet[f].x, feet[f].y, feet[f].z); } continue; }
      for (let f = 0; f < 2; f++) {
        const now = athlete.anim.feet[f].pinned;
        if (pinned[f] && !now) unpins++;
        pinned[f] = now;
        maxY = Math.max(maxY, feet[f].y);
        travel += Math.hypot(feet[f].x - last[f].x, feet[f].z - last[f].z);
        last[f].set(feet[f].x, feet[f].y, feet[f].z);
      }
    }
    assert.equal(unpins, 0, `facing ${base.toFixed(2)}: ${unpins} steps taken in 9 s of standing still`);
    assert.ok(maxY < 0.05, `facing ${base.toFixed(2)}: a foot lifts to ${maxY.toFixed(3)} m`);
    assert.ok(travel < 0.02, `facing ${base.toFixed(2)}: the feet travel ${travel.toFixed(3)} m`);
  }
});

test('in whole matches every grounded player is shown on the floor at the place the simulation has', () => {
  // Seed 3 (F) had a receiver standing 1.75 m above the floor for 0.85 s (a lob overhead, t = 22.4 s) and one
  // with the pelvis 2.7 m from her place for 1.5 s (a missed pass she kept waiting for); M seed 2 a 2 m lift.
  const a = {};
  for (const [category, seed, seconds] of [['F', 3, 75], ['M', 2, 40]]) {
    const match = createMatch({ seed, userTeam: -1, halfSeconds: 60, category, difficulty: 'normal' });
    const athletes = match.roster.map((e) => makeAthlete(e, category));
    const run = new Int32Array(14);
    let frames = 0, worstLow = 0, worstPelvis = 0, worstFoot = 0, catches = 0;
    for (let tick = 0; tick < seconds * 60; tick++) {
      match.step();
      const snap = match.snapshot();
      for (let i = 0; i < 14; i++) {
        const p = snap.players[i];
        athletes[i].update(p, snap.ball, DT);
        if (!p.onCourt || p.y > 0 || p.stance === 'jump' || p.stance === 'dive' || p.stance === 'down') { run[i] = 0; continue; }
        frames++;
        if (p.arm === 'catch') catches++;
        placement(athletes[i], p, a);
        const at = `${category} seed ${seed} t=${snap.time.toFixed(2)} player ${i} ${p.stance}/${p.arm}`;
        worstLow = Math.max(worstLow, a.low); worstPelvis = Math.max(worstPelvis, a.pelvis); worstFoot = Math.max(worstFoot, a.foot);
        assert.ok(a.low < 0.45, `${at}: both feet ${a.low.toFixed(2)} m above the floor`);
        // (a running stride has both feet off the floor for a few frames, a few centimetres up)
        run[i] = a.low > 0.25 ? run[i] + 1 : 0;
        assert.ok(run[i] < 6, `${at}: both feet more than 0.25 m up for 0.1 s`);
        assert.ok(a.pelvis < 0.5, `${at}: pelvis ${a.pelvis.toFixed(2)} m from the simulation's position`);
        assert.ok(a.foot < 1.4, `${at}: a foot ${a.foot.toFixed(2)} m from the simulation's position`);
      }
    }
    console.log(`anim ground ${category} seed ${seed}: ${frames} grounded athlete-frames (${catches} with arm catch), lowest foot at most ${worstLow.toFixed(2)} m up, pelvis at most ${worstPelvis.toFixed(2)} m and a foot at most ${worstFoot.toFixed(2)} m from the simulation's position`);
    assert.ok(catches > 200, 'catches happened');
  }
});

// The visitor's own player was drawn flying after a "3 secondes" whistle (both feet 0.4 m up for 0.7 s, the body
// leaning 50 degrees): the simulation slid the opponents of a throw out of its 3 m circle without saying so in
// their velocity, and the free-foot guard of the animation held the feet back. AI matches never showed it: it
// takes a visitor who keeps the ball too long, or stands in the way of a throw. Hence the matches below.
const USER_MATCHES = [
  // [category, bot, seed, level]
  ['F', 'idle', 85, 'normal'], ['M', 'idle', 4, 'hard'],
  ['F', 'alwaysPass', 21, 'hard'], ['M', 'alwaysPass', 50, 'normal'],
  ['F', 'random', 33, 'normal'], ['M', 'random', 64, 'easy'],
  ['F', 'casual', 11, 'easy'], ['M', 'casual', 36, 'normal'],
  ['F', 'alwaysShoot', 9, 'normal'], ['M', 'alwaysShoot', 2, 'hard'],
];

test('in matches played by a visitor (the user bots) every grounded player is shown on the floor, at his place', () => {
  const a = {};
  let frames = 0, worstLow = 0, worstPelvis = 0, worstFoot = 0, high = 0;
  for (const [category, botName, seed, difficulty] of USER_MATCHES) {
    const match = createMatch({ seed, userTeam: 0, halfSeconds: 30, category, difficulty });
    const bot = botName === 'casual' || botName === 'random' ? BOTS[botName](seed) : BOTS[botName]();
    const athletes = match.roster.map((e) => makeAthlete(e, category));
    const run = new Int32Array(14);
    let snap = match.snapshot();
    for (let tick = 0; tick < 60 * 90 && snap.match.phase !== 'fullTime'; tick++) {
      match.step(bot(snap, tick));
      snap = match.snapshot();
      for (let i = 0; i < 14; i++) {
        const p = snap.players[i];
        athletes[i].update(p, snap.ball, DT);
        if (!p.onCourt || p.y > 0 || p.stance === 'jump' || p.stance === 'dive' || p.stance === 'down') { run[i] = 0; continue; }
        frames++;
        placement(athletes[i], p, a);
        const at = `${category} ${botName} seed ${seed} t=${snap.time.toFixed(2)} player ${i}${p.controlled ? ' (the visitor)' : ''} ${p.stance}/${p.arm}`;
        worstLow = Math.max(worstLow, a.low); worstPelvis = Math.max(worstPelvis, a.pelvis); worstFoot = Math.max(worstFoot, a.foot);
        assert.ok(a.low < 0.45, `${at}: both feet ${a.low.toFixed(2)} m above the floor`);
        run[i] = a.low > 0.25 ? run[i] + 1 : 0;
        if (a.low > 0.25) high++;
        assert.ok(run[i] < 6, `${at}: both feet more than 0.25 m up for 0.1 s`);
        assert.ok(a.pelvis < 0.5, `${at}: pelvis ${a.pelvis.toFixed(2)} m from the simulation's position`);
        assert.ok(a.foot < 1.4, `${at}: a foot ${a.foot.toFixed(2)} m from the simulation's position`);
      }
    }
  }
  console.log(`anim ground, ${USER_MATCHES.length} matches of the user bots: ${frames} grounded athlete-frames, lowest foot at most ${worstLow.toFixed(2)} m up (${high} frames over 0.25 m), pelvis at most ${worstPelvis.toFixed(2)} m and a foot at most ${worstFoot.toFixed(2)} m from the simulation's position`);
  // (a running stride has both feet off the floor for a frame or two now and then: a few frames in a million)
  assert.ok(high < frames / 20000, `${high} of ${frames} grounded frames have both feet more than 0.25 m up`);
});

test('a player the simulation moves without saying so in his velocity still has his feet on the floor', () => {
  // The animation is fed by rules it does not control: whatever moves a body (a push out of a circle, another
  // body, a line) without showing in the velocity must not leave it hanging in the air. A standing or walking
  // player is slid at up to 6 m/s for 0.6 s, in every direction, while he turns.
  const a = {};
  for (const category of ['F', 'M']) {
    const entry = makeRoster(category, 1)[3];
    for (const own of [0, 0.8, 2.2]) for (const slide of [1.5, 3, 4.5, 6]) for (const dir of [0, 1.6, 3.1, -1.6]) {
      const athlete = makeAthlete(entry, category);
      const p = player(entry, { gaitPhase: 0.3 });
      let run = 0, worst = 0;
      for (let i = 0; i < 150; i++) {
        const sliding = i >= 40 && i < 76;
        const turning = i >= 40 && i < 70;
        if (turning) p.facing -= 0.1;
        if (p.facing < -Math.PI) p.facing += 2 * Math.PI;
        p.vx = Math.cos(p.facing) * own; p.vz = Math.sin(p.facing) * own;
        p.x += p.vx * DT + (sliding ? Math.cos(dir) * slide * DT : 0);
        p.z += p.vz * DT + (sliding ? Math.sin(dir) * slide * DT : 0);
        p.gaitPhase = (p.gaitPhase + own * 0.45 * DT) % 1;
        p.stanceT += DT; p.armT += DT;
        athlete.update(p, BALL, DT);
        placement(athlete, p, a);
        const at = `${category}, own speed ${own} m/s, slid at ${slide} m/s towards ${dir}, frame ${i}`;
        worst = Math.max(worst, a.low);
        run = a.low > 0.2 ? run + 1 : 0;
        assert.ok(a.low < 0.36, `${at}: both feet ${a.low.toFixed(2)} m above the floor`);
        assert.ok(run < 5, `${at}: both feet more than 0.2 m up for ${run} frames`);
        assert.ok(a.pelvis < 0.5, `${at}: pelvis ${a.pelvis.toFixed(2)} m from the player's place`);
      }
    }
  }
});

test('a goalkeeper who ends a leg save on the run stays on the floor: the standing foot is let go when the other is back', () => {
  // (the foot the body stood on was put at the height the stride had it at in the frame the save ended, up to
  // half a metre up, while the foot of the save was still out: both feet in the air for a few frames)
  const a = {};
  for (const category of ['F', 'M']) {
    const entry = makeRoster(category, 1).find((e) => e.role === 'GK');
    for (const speed of [2.5, 4.8]) {
      for (const side of [1, -1]) {
        for (const lead of [0, 7, 14, 21]) { // where in the stride the save ends
          const athlete = makeAthlete(entry, category);
          const p = player(entry, { role: 'GK', facing: 0.4 });
          const cos = Math.cos(p.facing), sin = Math.sin(p.facing);
          let last = null, lifted = 0;
          const step = (arm, label) => {
            p.vx = cos * speed; p.vz = sin * speed; p.x += p.vx * DT; p.z += p.vz * DT;
            p.armT += DT; p.stanceT += DT;
            if (arm !== p.arm) { p.arm = arm; p.armT = 0; p.armDur = arm === 'reach' ? 0.6 : 0; }
            // (a ball low beside the body, 0.9 m out)
            p.aimX = p.x + cos * 0.3 - sin * 0.9 * side; p.aimY = 0.45; p.aimZ = p.z + sin * 0.3 + cos * 0.9 * side;
            athlete.update(p, BALL, DT);
            placement(athlete, p, a);
            const at = `${category}, ${speed} m/s, side ${side}, stride ${lead}, ${label}`;
            assert.ok(a.low < 0.2, `${at}: both feet are ${a.low.toFixed(2)} m above the floor`);
            const now = [feet[0].y, feet[1].y];
            if (last) for (let f = 0; f < 2; f++) assert.ok(Math.abs(now[f] - last[f]) < 0.16, `${at}: a foot goes from ${last[f].toFixed(2)} to ${now[f].toFixed(2)} m up in one frame`);
            last = now;
            return a;
          };
          for (let i = 0; i < 40 + lead; i++) step('free', 'before the save');
          for (let i = 0; i < 36; i++) lifted = Math.max(lifted, step('reach', `${(i * DT).toFixed(2)} s into the save`).high);
          assert.ok(lifted > 0.3, `${category}, ${speed} m/s, side ${side}: the save is made with the leg (a foot ${lifted.toFixed(2)} m up)`);
          for (let i = 0; i < 40; i++) step('free', `${(i * DT).toFixed(2)} s after the save`);
        }
      }
    }
  }
});
