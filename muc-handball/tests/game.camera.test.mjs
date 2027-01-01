// Rules of the camera director, checked without a renderer: the ball stays in the picture through
// whole matches, players are tall enough on a phone and on a desktop, the gameplay cameras do not
// look into the low sun, the stick basis is a unit frame, the intro ends, replays avoid bad seats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirector, chooseReplayCamera, judgeReplaySeat, replaySeats, seatPlace, broadcastView, resultStar, project, sunAngle, INTRO, INTRO_TOTAL, REPLAY_STEEP, REPLAY_NEARLY } from '../js/game/camera.js';
import { createReplayClock, replayShots } from '../js/game/replay.js';
import { createSession, DT } from '../js/game/session.js';
import { PHASE, EVT } from '../js/game/sim/contracts.js';
import { PENALTY_BOTS, BOTS } from '../js/game/sim/testkit.js';
import { PENALTY_VIEW } from '../js/game/sim/penalties.js';

// The venue's contract (SPEC 5.2), copied: the venue module itself needs a browser.
const ANCHORS = {
  tv: { x: 0, y: 6.5, z: 17.5 }, tvLow: { x: 0, y: 2.3, z: 12.6 },
  goalLeft: { x: -23.5, y: 3.5, z: 0 }, goalRight: { x: 23.5, y: 3.5, z: 0 },
  cornerNE: { x: -22.4, y: 2.4, z: 11.4 }, cornerNW: { x: 22.4, y: 2.4, z: 11.4 },
  cornerSE: { x: -22.4, y: 2.0, z: -11.2 }, cornerSW: { x: 22.4, y: 2.0, z: -11.2 },
  flyStart: { x: -62, y: 12, z: -78 }, flyEnd: { x: -9, y: 5.2, z: 15.5 },
  seaView: { x: 17, y: 1.6, z: 11.3 }, scenic: { x: -40, y: 5.5, z: -50 }, reverse: { x: 0, y: 3.4, z: -13.9 },
  penaltyShooter: { x: 10.6, y: 1.9, z: 1.5 }, penaltyKeeper: { x: 22.6, y: 1.9, z: 0.9 },
  penaltyShooterLeft: { x: -10.6, y: 1.9, z: 1.5 }, penaltyKeeperLeft: { x: -22.6, y: 1.9, z: 0.9 },
  result: { x: 9, y: 2.6, z: 9 },
};
const SUN = { x: 0.83, y: 0.29, z: -0.48 };

function fakeCamera() {
  return {
    position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    target: { x: 0, y: 0, z: 0 },
    fov: 40, aspect: 1, updates: 0,
    lookAt(x, y, z) { this.target.x = x; this.target.y = y; this.target.z = z; },
    updateProjectionMatrix() { this.updates++; },
  };
}

const clampTo = (v, a, b) => Math.min(b, Math.max(a, v));

function director(w, h) {
  const camera = fakeCamera();
  const d = createDirector({ camera, anchors: ANCHORS, sun: SUN });
  d.setViewport(w, h);
  return { d, camera };
}

test('projection helper: centre, sides and what is behind', () => {
  const pos = { x: 0, y: 2, z: 10 };
  const look = { x: 0, y: 2, z: 0 };
  let p = project(pos, look, 40, 16 / 9, { x: 0, y: 2, z: 0 });
  assert.ok(Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9 && p.depth > 0);
  p = project(pos, look, 40, 16 / 9, { x: 1, y: 3, z: 0 });
  assert.ok(p.x > 0 && p.y > 0, 'world +X is screen right, up is up for a camera looking towards -Z');
  const edge = 10 * Math.tan((20 * Math.PI) / 180);
  p = project(pos, look, 40, 16 / 9, { x: 0, y: 2 + edge, z: 0 });
  assert.ok(Math.abs(p.y - 1) < 1e-6);
  p = project(pos, look, 40, 16 / 9, { x: 0, y: 2, z: 20 });
  assert.ok(p.depth < 0);
  assert.ok(sunAngle(pos, { x: pos.x + SUN.x, y: pos.y + SUN.y, z: pos.z + SUN.z }, SUN) < 0.01);
  assert.ok(Math.abs(sunAngle(pos, { x: pos.x - SUN.x, y: pos.y - SUN.y, z: pos.z - SUN.z }, SUN) - 180) < 0.01);
});

for (const [name, w, h, minShare] of [['phone landscape 844x390', 844, 390, 0.17], ['desktop 1280x720', 1280, 720, 0.145]]) {
  test(`broadcast camera through a whole match, ${name}`, () => {
    const { d, camera } = director(w, h);
    const s = createSession({ mode: 'match', category: 'F', difficulty: 'normal', halfSeconds: 40, seed: 21, demo: true });
    d.setMode('broadcast');
    const ndc = { x: 0, y: 0, depth: 0 };
    const head = { x: 0, y: 0, z: 0 };
    let frames = 0;
    let lost = 0;
    let shareSum = 0;
    let shareMin = 1;
    let sunMin = 180;
    let maxJump = 0;
    let visibleSum = 0;
    let last = null;
    while (!s.finished && frames < 60 * 240) {
      s.step(null);
      const snap = s.latest;
      const m = snap.match;
      d.update(DT, broadcastView(snap, -1)); // what the game itself gives the director (main.js, cameraView)
      frames++;
      assert.ok(Number.isFinite(camera.position.x + camera.target.x + camera.fov), 'finite camera');
      assert.ok(camera.fov >= 15 && camera.fov <= 61);
      d.project(snap.ball, ndc);
      const inPlay = m.phase === PHASE.PLAY || m.phase === PHASE.RESTART;
      if (inPlay && (ndc.depth <= 0 || Math.abs(ndc.x) > 0.98 || Math.abs(ndc.y) > 0.98)) lost++;
      // height on screen of the player nearest to the ball, as a share of the picture height
      let best = null;
      let bd = 1e9;
      let visible = 0;
      for (const p of snap.players) {
        const dd = Math.hypot(p.x - snap.ball.x, p.z - snap.ball.z);
        if (dd < bd) { bd = dd; best = p; }
        d.project({ x: p.x, y: 0.9, z: p.z }, ndc);
        if (ndc.depth > 0 && Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1) visible++;
      }
      visibleSum += visible;
      d.project({ x: best.x, y: 0, z: best.z }, ndc);
      const y0 = ndc.y;
      head.x = best.x; head.y = 1.75; head.z = best.z;
      d.project(head, ndc);
      const share = (ndc.y - y0) / 2;
      if (inPlay) { shareSum += share; shareMin = Math.min(shareMin, share); }
      sunMin = Math.min(sunMin, sunAngle(d.position, d.target, SUN));
      // (the change of ends at half-time is a cut by design: see the half-time test)
      if (last && m.dir[0] === last.dir) maxJump = Math.max(maxJump, Math.hypot(camera.target.x - last.x, camera.target.z - last.z));
      last = { x: camera.target.x, z: camera.target.z, dir: m.dir[0] };
      // the stick basis is a unit frame on the ground, and screen right is world +X-ish from the stand
      const b = d.basis();
      assert.ok(Math.abs(Math.hypot(b.rx, b.rz) - 1) < 1e-6 && Math.abs(b.rx * b.fx + b.rz * b.fz) < 1e-6);
      assert.ok(b.rx > 0.7 && b.fz < -0.7, 'the broadcast camera never swings far from the touch-line view');
    }
    assert.ok(s.finished);
    const mean = shareSum / frames;
    assert.equal(lost, 0, `the ball left the picture on ${lost} frames`);
    assert.ok(mean > minShare, `players near the ball are tall enough: mean ${(mean * 100).toFixed(1)} % of the height`);
    assert.ok(shareMin > minShare * 0.6, `never tiny (${(shareMin * 100).toFixed(1)} %)`);
    assert.ok(visibleSum / frames > 6, `enough of both teams in the picture (${(visibleSum / frames).toFixed(1)} players on average)`);
    assert.ok(sunMin > 30, `never looks into the sun (${sunMin.toFixed(0)} degrees)`);
    assert.ok(maxJump < 0.8, `the camera does not jerk (${maxJump.toFixed(2)} m in one tick)`);
    assert.equal(d.look, 'court');
  });
}

test('broadcast camera: the ball stays in the picture whatever it does, on every phone size (a lob to the roof, a dead ball under the stand or behind a goal line)', () => {
  const ndc = { x: 0, y: 0, depth: 0 };
  for (const [w, h] of [[640, 360], [667, 375], [568, 320], [844, 390], [1280, 720]]) {
    const inside = (d, ball, what) => {
      d.project(ball, ndc);
      assert.ok(ndc.depth > 0 && Math.abs(ndc.x) <= 0.98 && Math.abs(ndc.y) <= 0.98, `${what}: the ball left the picture (${ndc.x.toFixed(2)}, ${ndc.y.toFixed(2)}) at (${ball.x.toFixed(1)}, ${ball.y.toFixed(1)}, ${ball.z.toFixed(1)}), ${w}x${h}`);
    };
    // a shot thrown from the other half, as a visitor who keeps the button down does it: 10 m up
    for (const [vx, vy, z] of [[13, 13.5, -3], [12, 13, 7.5], [-13, 12.5, -6.5]]) {
      const { d, camera } = director(w, h);
      d.setMode('broadcast');
      const ball = { x: vx > 0 ? -15 : 15, y: 1.8, z, vx, vy, vz: 1, holder: 2 };
      for (let i = 0; i < 90; i++) d.update(DT, { ball, dir: Math.sign(vx) });
      ball.holder = -1;
      let top = 0;
      while (ball.y > 0.1) {
        ball.vy -= 9.81 * DT;
        ball.x += ball.vx * DT; ball.y += ball.vy * DT; ball.z += ball.vz * DT;
        top = Math.max(top, ball.y);
        d.update(DT, { ball, dir: Math.sign(vx) });
        inside(d, ball, 'lob');
        assert.ok(camera.fov <= 60.5, `lens ${camera.fov.toFixed(1)}`);
      }
      assert.ok(top > 9, `the lob goes to the roof (${top.toFixed(1)} m)`);
    }
    // a dead ball rolls out under the stand, then lies there until the throw-in
    // a dead ball rolls behind a goal line and lies there: the camera holds still, it does not tug
    for (const [what, from, v, stop] of [
      ['out under the stand', { x: 11, y: 0.1, z: 7 }, { x: -1, z: 3.5 }, (b) => b.z >= 11.8],
      ['out on the sea side', { x: -16, y: 0.1, z: -7 }, { x: -2, z: -4 }, (b) => b.z <= -11.6],
      ['behind the goal line', { x: 17, y: 0.8, z: 2 }, { x: 4.5, z: 0.6 }, (b) => b.x >= 22.9],
      ['into the corner by the stand', { x: -17, y: 0.6, z: 8 }, { x: -3.3, z: 2.5 }, (b) => b.x <= -22.4 || b.z >= 11.6],
    ]) {
      const { d, camera } = director(w, h);
      d.setMode('broadcast');
      const ball = { ...from, vx: 0, vy: 0, vz: 0, holder: -1 };
      for (let i = 0; i < 90; i++) d.update(DT, { ball, dir: 0 });
      ball.vx = v.x; ball.vz = v.z;
      let guard = 0;
      while (!stop(ball) && guard++ < 600) {
        ball.x += ball.vx * DT; ball.z += ball.vz * DT;
        d.update(DT, { ball, dir: 0 });
        inside(d, ball, what);
      }
      ball.vx = 0; ball.vz = 0;
      let jerk = 0;
      let last = null;
      for (let i = 0; i < 240; i++) {
        d.update(DT, { ball, dir: 0 });
        inside(d, ball, `${what}, lying there`);
        if (last && i > 150) jerk = Math.max(jerk, Math.hypot(camera.target.x - last.x, camera.target.z - last.z), Math.abs(camera.fov - last.fov) / 10);
        last = { x: camera.target.x, z: camera.target.z, fov: camera.fov };
      }
      assert.ok(jerk < 0.03, `${what}: the camera holds still on a ball that lies at the edge (${jerk.toFixed(2)} m per tick, ${w}x${h})`);
    }
  }
});

test('broadcast camera on the small phones: matches played by the test bots, the ball never leaves the picture', () => {
  const ndc = { x: 0, y: 0, depth: 0 };
  let frames = 0;
  for (const [w, h, seed, category, botName] of [[640, 360, 6, 'M', 'alwaysShoot'], [667, 375, 12, 'M', 'alwaysShoot'], [568, 320, 5, 'F', 'casual'], [640, 360, 11, 'F', 'demo'], [667, 375, 13, 'M', 'demo']]) {
    const bot = botName === 'demo' ? null : BOTS[botName](seed);
    const s = createSession({ mode: 'match', category, difficulty: 'normal', halfSeconds: 45, seed, demo: !bot }, { bot });
    const { d } = director(w, h);
    d.setMode('broadcast');
    let scorer = -1;
    let lost = 0;
    let first = '';
    let guard = 0;
    while (!s.finished && guard++ < 60 * 300) {
      for (const e of s.step(bot ? s.inputFromBot() : null)) if (e.type === EVT.GOAL) scorer = e.scorer;
      const snap = s.latest;
      const m = snap.match;
      if (m.phase !== PHASE.GOAL) scorer = -1;
      d.update(DT, broadcastView(snap, scorer));
      if (m.phase !== PHASE.PLAY && m.phase !== PHASE.RESTART) continue;
      frames++;
      d.project(snap.ball, ndc);
      if (ndc.depth <= 0 || Math.abs(ndc.x) > 0.98 || Math.abs(ndc.y) > 0.98) {
        lost++;
        if (!first) first = `t=${snap.time.toFixed(2)} ${m.phase} ball ${snap.ball.state} (${snap.ball.x.toFixed(1)}, ${snap.ball.y.toFixed(1)}, ${snap.ball.z.toFixed(1)}) at (${ndc.x.toFixed(2)}, ${ndc.y.toFixed(2)})`;
      }
    }
    assert.ok(s.finished);
    assert.equal(lost, 0, `${w}x${h}, ${category} seed ${seed}, ${botName}: the ball left the picture on ${lost} frames, first ${first}`);
  }
  assert.ok(frames > 20000);
});

test('7 m cameras: goal, keeper, thrower and ball in the picture for both roles, sun behind', () => {
  for (const [w, h] of [[844, 390], [1280, 720]]) {
    const { d } = director(w, h);
    const s = createSession({ mode: 'penalties', category: 'F', seed: 8 }, { bot: PENALTY_BOTS.sensible(8) });
    const ndc = { x: 0, y: 0, depth: 0 };
    let role = '';
    const roles = new Set();
    let ticks = 0;
    const inside = (pt, lim = 0.97) => { d.project(pt, ndc); return ndc.depth > 0 && Math.abs(ndc.x) <= lim && Math.abs(ndc.y) <= lim; };
    while (!s.finished && ticks++ < 60 * 200) {
      s.step(s.inputFromBot());
      const snap = s.latest;
      const pen = snap.match.penalties;
      const now = pen.userRole === 'keeper' ? 'keeper' : 'shooter';
      if (now !== role && snap.match.phase === PHASE.RESTART) { role = now; roles.add(role); d.setMode('penalty', { role, side: -1 }); }
      d.update(DT, { ball: snap.ball });
      // The camera stands where the simulation keeps the foreground clear (one constant for both):
      // PENALTY_VIEW.x from the centre line, PENALTY_VIEW.z to the side the throwing team does not wait on.
      assert.deepEqual([d.position.x, Math.abs(d.position.z)], [-PENALTY_VIEW.x, PENALTY_VIEW.z], `the 7 m camera stands at the place the simulation keeps clear (${role})`);
      assert.equal(Math.sign(d.position.z), role === 'keeper' ? 1 : -1, `and on the side of the team that is not throwing (${role})`);
      if (snap.match.phase === PHASE.FULL_TIME) break;
      for (const z of [-1.5, 1.5]) for (const y of [0, 2]) assert.ok(inside({ x: -20, y, z }, 0.9), `goal corner in the picture (${role})`);
      const r = snap.match.restart;
      const taker = r && r.takerId >= 0 ? snap.players[r.takerId] : null;
      if (taker && Math.hypot(taker.x + 13, taker.z) < 0.6) {
        assert.ok(inside({ x: taker.x, y: 1.5, z: taker.z }) && inside({ x: taker.x, y: 0.4, z: taker.z }), `the thrower is in the picture (${role})`);
        if (snap.ball.holder >= 0) assert.ok(inside(snap.ball, 1), `the ball is in the picture (${role})`);
      }
      if (snap.ball.state === 'flight') assert.ok(inside(snap.ball, 1), `the throw stays in the picture (${role}, ${snap.ball.x.toFixed(1)} ${snap.ball.y.toFixed(1)} ${snap.ball.z.toFixed(1)})`);
      for (const p of snap.players) {
        // the waiting line stands behind the camera; what matters is what is in front of the lens
        d.project({ x: p.x, y: 1.2, z: p.z }, ndc);
        if (ndc.depth > 0 && Math.abs(ndc.x) < 1.3 && Math.abs(ndc.y) < 1.3) assert.ok(Math.hypot(p.x - d.position.x, 1.8 - d.position.y, p.z - d.position.z) > 2.2, `nobody walks through the lens (${role}, player ${p.id})`);
      }
      assert.ok(sunAngle(d.position, d.target, SUN) > 120, 'the sun is behind the camera');
      const b = d.basis();
      assert.ok(b.rz < -0.9, 'screen right is -Z for both roles');
    }
    assert.ok(roles.has('shooter') && roles.has('keeper'));
  }
});

test('intro: three cuts, then the gameplay camera; it can be skipped', () => {
  const { d, camera } = director(1280, 720);
  d.setMode('intro');
  assert.equal(d.introDone, false);
  assert.equal(d.introOnCourt, false);
  let t = 0;
  const seen = [];
  const ball = { x: 0, y: 0.1, z: 0, vx: 0, vy: 0, vz: 0, holder: -1 };
  while (!d.introDone && t < 20) {
    d.update(1 / 60, { ball, dir: 0 });
    t += 1 / 60;
    seen.push([camera.position.x, camera.position.y, camera.position.z]);
    assert.ok(camera.position.y > 0.5, 'never under the floor');
  }
  assert.ok(Math.abs(t - INTRO_TOTAL) < 0.05, `lasts ${INTRO_TOTAL} s (${t.toFixed(2)})`);
  assert.ok(Math.hypot(seen[0][0], seen[0][2]) > 40, 'starts far away, over the bay');
  const end = seen[seen.length - 1];
  assert.ok(Math.abs(end[1] - ANCHORS.tv.y) < 0.6 && Math.abs(end[2] - ANCHORS.tv.z) < 0.6, 'ends on the broadcast platform');
  // skipping jumps to the last cut
  d.setMode('intro');
  d.update(0.5, { ball, dir: 0 });
  d.skipIntro();
  assert.equal(d.introOnCourt, true);
  let left = 0;
  while (!d.introDone && left < 10) { d.update(1 / 60, { ball, dir: 0 }); left += 1 / 60; }
  assert.ok(left <= INTRO.settle + 0.05);
  // going to broadcast from the end of the intro is not a jump
  d.setMode('broadcast');
  d.update(1 / 60, { ball, dir: 0 });
  assert.ok(Math.hypot(camera.position.x - end[0], camera.position.y - end[1], camera.position.z - end[2]) < 1.5);
});

test('menu, result and fixed modes give finite, sensible pictures', () => {
  const { d, camera } = director(844, 390);
  d.setMode('menu');
  for (let i = 0; i < 600; i++) d.update(1 / 60, {});
  assert.ok(Number.isFinite(camera.position.x) && camera.position.y > 1);
  d.setMode('result');
  const first = { x: 0, z: 0 };
  for (let i = 0; i < 600; i++) {
    d.update(1 / 60, { subject: { x: 3, y: 1.2, z: 1 } });
    if (i === 0) { first.x = camera.position.x; first.z = camera.position.z; }
    assert.ok(camera.position.y > 1 && Math.hypot(camera.position.x - 3, camera.position.z - 1) > 3, 'keeps its distance from the team');
  }
  assert.ok(Math.hypot(camera.position.x - first.x, camera.position.z - first.z) > 0.5, 'the result camera moves');
  d.setMode('fixed', { at: ANCHORS.seaView, look: { x: 0, y: 1, z: 0 }, fov: 33 });
  d.update(1 / 60, {});
  assert.deepEqual([camera.position.x, camera.position.y, camera.position.z, camera.fov], [17, 1.6, 11.3, 33]);
  assert.deepEqual([camera.target.x, camera.target.y, camera.target.z], [0, 1, 0]);
  d.setMode('fixed', { at: ANCHORS.tvLow });
  d.update(1 / 60, { ball: { x: 5, y: 1.5, z: -2 } });
  assert.deepEqual([camera.target.x, camera.target.z], [5, -2], 'without a target a fixed camera follows the ball');
});

test('result scene: once the result screen is up, a winner stands large in the room left of the invitation card', () => {
  // How the players really stand at the end: automatic matches played to the final signal, then
  // three seconds of celebration.
  const endings = [];
  for (const seed of [2, 3, 5, 8, 11, 14]) {
    const s = createSession({ mode: 'match', category: seed % 2 ? 'F' : 'M', difficulty: 'easy', halfSeconds: 12, seed, demo: true });
    for (let i = 0; i < 60 * 90 && !s.finished; i++) s.step(null);
    assert.ok(s.finished);
    for (let i = 0; i < 180; i++) s.step(null);
    endings.push(s.latest);
  }
  // The card starts just right of the middle of the picture (51 % of the width on a phone and on a
  // desktop); main.js aims 7 % of the width left of its edge.
  const frame = { x: 2 * (0.51 - 0.07) - 1 };
  for (const [w, h] of [[844, 390], [667, 375], [1280, 720], [1920, 1080]]) {
    const aspect = w / h;
    for (const snap of endings) {
      const m = snap.match;
      const first = m.score[1] > m.score[0] ? 8 : 1;
      const star = resultStar(snap.players, first);
      assert.ok(star >= first && star < first + 6, 'the star is a court player of the winning team');
      let x = 0;
      let z = 0;
      for (let i = first; i < first + 6; i++) { x += snap.players[i].x / 6; z += snap.players[i].z / 6; }
      const view = { subject: { x, y: 1.2, z }, players: snap.players };
      const { d, camera } = director(w, h);
      d.setMode('result');
      // before the screen shows: the group, in the middle, as wide as before
      for (let i = 0; i < 156; i++) d.update(1 / 60, view);
      let c = d.project({ x: clampTo(x, -12, 12), y: 1.25, z: clampTo(z, -4, 3) });
      assert.ok(Math.abs(c.x) < 0.02 && Math.abs(c.y) < 0.02, 'the group is in the middle until the screen is up');
      assert.ok(camera.fov >= 30 && camera.fov <= 34);
      // the screen is up: two seconds to glide, then the whole arc (40 s)
      const p = snap.players[star];
      const framed = { ...view, frame, star: p };
      let worstX = 0;
      let minShare = 1;
      let maxShare = 0;
      let jump = 0;
      const last = { x: camera.target.x, y: camera.target.y, z: camera.target.z, fov: camera.fov };
      for (let i = 0; i < 60 * 42; i++) {
        d.update(1 / 60, framed);
        jump = Math.max(jump, Math.hypot(camera.target.x - last.x, camera.target.y - last.y, camera.target.z - last.z), Math.abs(camera.fov - last.fov) / 10);
        last.x = camera.target.x; last.y = camera.target.y; last.z = camera.target.z; last.fov = camera.fov;
        if (i < 210) continue; // the glide
        const body = d.project({ x: p.x, y: 0.95, z: p.z });
        const head = d.project({ x: p.x, y: 1.8, z: p.z });
        const feet = d.project({ x: p.x, y: 0, z: p.z });
        const where = `${w}x${h}, seed tick ${snap.tick}, t=${(i / 60).toFixed(1)}`;
        assert.ok(body.depth > 2, `the star is in front of the camera (${where})`);
        worstX = Math.max(worstX, Math.abs(body.x - frame.x));
        // left of the card (its edge is at +0.02), right of the text column (which ends near -0.25 at the latest)
        assert.ok(body.x < -0.04 && body.x > -0.22, `the star stands beside the card, not behind it (x=${body.x.toFixed(3)}, ${where})`);
        assert.ok(head.y < 0.86 && feet.y > -0.92, `from head to feet in the picture (${head.y.toFixed(2)} to ${feet.y.toFixed(2)}, ${where})`);
        const share = (head.y - feet.y) / 2;
        minShare = Math.min(minShare, share);
        maxShare = Math.max(maxShare, share);
        assert.ok(camera.position.y > 2 && Math.hypot(camera.position.x - p.x, camera.position.z - p.z) > 3, `the camera keeps its distance (${where})`);
      }
      assert.ok(worstX < 0.05, `held at the chosen place all along the arc (${worstX.toFixed(3)})`);
      assert.ok(minShare > 0.3 && maxShare < 0.56, `a person, large: ${(minShare * 100).toFixed(0)} to ${(maxShare * 100).toFixed(0)} % of the height (${w}x${h}, aspect ${aspect.toFixed(2)})`);
      assert.ok(jump < 0.45, `the move from the group to the star is a glide, not a cut (${jump.toFixed(2)} m in a frame)`);
    }
  }
  // no room measured (one-column screen on a narrow window): the group stays in the middle
  const { d, camera } = director(560, 800);
  d.setMode('result');
  for (let i = 0; i < 300; i++) d.update(1 / 60, { subject: { x: 2, y: 1.2, z: 0 }, players: endings[0].players, frame: null, star: endings[0].players[3] });
  const c = d.project({ x: 2, y: 1.25, z: 0 });
  assert.ok(Math.abs(c.x) < 0.02 && camera.fov === 34);
});

test('replay seats: never into the sun, never a player in the lens, some variety', () => {
  const names = new Set();
  for (let i = 0; i < 40; i++) {
    const side = i % 2 ? 1 : -1;
    const shooter = { x: side * (11 + (i % 5)), z: -6 + (i * 7) % 12 };
    const players = Array.from({ length: 14 }, (_, k) => ({ x: side * (8 + (k * 5 + i) % 11), z: -8 + (k * 3 + i) % 16 }));
    const c = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side, shooter, players, shooterId: 3, variety: i });
    assert.ok(c && typeof c.name === 'string' && Number.isFinite(c.x + c.y + c.z));
    assert.ok(Number.isFinite(c.sunDeg) && Number.isFinite(c.score), `${c.name}: the sun rule was applied`);
    names.add(c.name);
    assert.ok(sunAngle(c, { x: shooter.x, y: 1.4, z: shooter.z }, SUN) > 25, `${c.name} looks into the sun`);
    for (const p of players) assert.ok(Math.hypot(p.x - c.x, p.z - c.z) > 1.5, `${c.name}: a player stands in the lens`);
    assert.ok(c.y > 0.8);
  }
  assert.ok(names.size >= 2, `several seats are used (${[...names].join(', ')})`);
});

test('a replay camera follows the ball with a long lens and never looks at its own feet', () => {
  const { d, camera } = director(1280, 720);
  d.setMode('replay', { at: ANCHORS.goalRight });
  const ball = { x: 12, y: 1.6, z: 2 };
  for (let i = 0; i < 120; i++) {
    ball.x += 0.07; ball.y -= 0.005;
    d.update(1 / 60, { subject: ball, ball });
    assert.ok(Math.hypot(camera.target.x - camera.position.x, camera.target.z - camera.position.z) > 5, 'target stays away from the camera foot');
    assert.ok(camera.fov > 8 && camera.fov < 62);
  }
  assert.ok(d.focusDistance > 3);
  assert.ok(camera.fov > 40, `a ball that comes to the camera opens the lens (${camera.fov.toFixed(0)} degrees)`);
});

// ---- goal replays, judged on goals of real automatic matches ---------------------------------------
// Both categories, three levels, both ends (the teams change ends at half-time). Each goal comes with
// the track the game itself gives the chooser: where the ball and the 14 players were on every tick.
let recordedGoals = null;
function realGoals() {
  if (recordedGoals) return recordedGoals;
  recordedGoals = recordGoals([['F', 3, 'normal'], ['M', 11, 'normal'], ['F', 21, 'easy'], ['M', 4, 'hard'], ['F', 7, 'hard'], ['M', 30, 'easy']].map(([category, seed, difficulty]) => ({ category, seed, difficulty, halfSeconds: 60 })));
  return recordedGoals;
}

/**
 * The goals of the matches given ({ category, seed, difficulty, halfSeconds, bot?, until? }), each as the
 * game hands it to the replay: a demonstration match, or the visitor's team played by a test bot.
 */
function recordGoals(matches) {
  const recordedGoals = [];
  for (const { category, seed, difficulty, halfSeconds, bot = '', until = Infinity } of matches) {
    const s = createSession({ mode: 'match', category, difficulty, halfSeconds, seed, demo: !bot }, { bot: bot ? BOTS[bot](seed) : null, replayGap: 0 }); // every goal is offered
    const nets = [];
    let guard = 0;
    while (!s.finished && s.time < until && guard++ < 60 * 900) {
      for (const e of s.step(s.inputFromBot())) if (e.type === EVT.NET) nets.push(s.latest.time);
      const r = s.takeReplay();
      if (!r) continue;
      // The same span and the same clock as the game (main.js, startReplay).
      const from = Math.max(r.track[0].time + 0.02, r.releaseTime - 1.5);
      const to = Math.min(r.track[r.track.length - 1].time, r.goalTime + 0.6);
      const timing = { from, to, slowFrom: r.releaseTime - 0.3, speed: 0.75, slowSpeed: 0.34 };
      const path = [];
      for (const f of r.track) if (f.time >= from && f.time <= to && path.length * 0.1 <= f.time - from) path.push(f.ball);
      recordedGoals.push({ r, category, seed, timing, path, net: nets.filter((t) => t > r.releaseTime && t <= r.goalTime + 0.3).pop() });
    }
  }
  return recordedGoals;
}

/** The chooser as the game calls it for a picture of w x h (`previous`: the seat of the replay before, '' for none). */
function chooseFor(goal, w, h, previous = '') {
  const { r, timing, path } = goal;
  return chooseReplayCamera({
    anchors: ANCHORS, sun: SUN, side: r.side, shooter: r.shooter, players: r.players, shooterId: r.shooterId, variety: r.index, path,
    shots: replayShots(r.track, timing), releaseTime: r.releaseTime, shooterHand: r.shooterHand, aspect: w / h, viewHeight: h, previous,
  });
}

/** The recorded goals with the seat the game gives each: the replays of a match follow one another. */
function chooseInTurn(goals, w, h) {
  let previous = '';
  let match = '';
  return goals.map((goal) => {
    if (`${goal.category}${goal.seed}` !== match) { match = `${goal.category}${goal.seed}`; previous = ''; }
    const seat = chooseFor(goal, w, h, previous);
    const before = previous;
    previous = seat.name;
    return { goal, seat, before };
  });
}

/**
 * The rule of the pass before, kept as the yardstick: five seats, judged on where everybody stood
 * at the release only, a body counting as "in front of the lens" within 2.2 m.
 */
function formerChoice({ r, path }) {
  const A = ANCHORS;
  const { side, shooter, players, shooterId } = r;
  const mid = { x: (shooter.x + side * 20) / 2, y: 1.3, z: shooter.z / 2 };
  const lat = shooter.z > 0 ? -1 : 1;
  const seats = [
    { name: 'behindGoal', at: side > 0 ? A.goalRight : A.goalLeft, target: { x: shooter.x, y: 1.4, z: shooter.z }, base: 1.0 },
    { name: 'cornerStand', at: side > 0 ? A.cornerNW : A.cornerNE, target: mid, base: 0.95 },
    { name: 'lowSide', at: { x: shooter.x - side * 1.5, y: 1.25, z: clampTo(shooter.z + lat * 7.5, -11, 11) }, target: mid, base: 0.95 },
    { name: 'cornerSea', at: side > 0 ? A.cornerSW : A.cornerSE, target: mid, base: 0.85 },
    { name: 'touchLine', at: { x: clampTo(mid.x, -14, 14), y: A.tvLow.y, z: A.tvLow.z }, target: mid, base: 0.8 },
  ];
  let best = null;
  seats.forEach((c, i) => {
    let deg = sunAngle(c.at, c.target, SUN);
    for (const p of path) if (Math.hypot(p.x - c.at.x, p.z - c.at.z) >= 5.5) deg = Math.min(deg, sunAngle(c.at, { x: p.x, y: clampTo(p.y, 0.6, 2.4), z: p.z }, SUN));
    let score = c.base;
    if (deg < 38) score -= (38 - deg) * 0.08;
    let nearest = 99;
    let blocked = 0;
    for (let k = 0; k < players.length; k++) {
      const p = players[k];
      nearest = Math.min(nearest, Math.hypot(p.x - c.at.x, p.z - c.at.z));
      if (k === shooterId) continue;
      const dx = shooter.x - c.at.x;
      const dz = shooter.z - c.at.z;
      const t = clampTo(((p.x - c.at.x) * dx + (p.z - c.at.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const dist = Math.hypot(p.x - c.at.x - dx * t, p.z - c.at.z - dz * t);
      if (t > 0.08 && t < 0.94 && dist < 1.0 && c.at.y < 2.8) blocked += (t < 0.4 ? 1 : 0.6) * (dist < 0.5 ? 1 : 0.6);
    }
    if (nearest < 2.2) score -= (2.2 - nearest) * 0.9;
    score -= blocked * 0.3;
    if ((r.index + i) % 3 === 0) score += 0.12;
    if (!best || score > best.score) best = { name: c.name, x: c.at.x, y: c.at.y, z: c.at.z, score };
  });
  return best;
}

test('goal replays: the chosen seat keeps the ball in the picture all the way into the net and never faces the sun, and so does every seat off the court that may be chosen', () => {
  const ndc = { x: 0, y: 0, depth: 0 };
  const goals = realGoals();
  assert.ok(goals.length >= 12, `enough goals to judge (${goals.length})`);
  const chosen = new Set();
  let watched = 0;
  for (const goal of goals.filter((g, i) => i % 3 === 0)) { // every third goal, from every seat: the others are covered by the next test
    const { r, category, seed, timing, net } = goal;
    for (const [w, h] of [[844, 390], [1280, 720], [667, 375]]) {
      const best = chooseFor(goal, w, h);
      chosen.add(best.name);
      assert.equal(best.view.ballOut, 0, `the judge saw the ball leave the chosen seat ${best.name}`);
      assert.ok(replaySeats({ anchors: ANCHORS, side: r.side, shooter: r.shooter }).length >= 12);
      // The seats as they were judged for this goal (the cranes stand behind its run-up).
      const seats = best.seats.map((c) => ({ name: c.name, at: { x: c.x, y: c.y, z: c.z }, view: c.view }));
      assert.ok(seats.length >= 12 && seats.every((c) => c.at.y > 0.8 && Number.isFinite(c.at.x + c.at.z)));
      for (const seat of seats) {
        // A seat on the court itself can have the ball fly past its lens: the chooser must then refuse it.
        const offCourt = Math.abs(seat.at.x) > 20.5 || Math.abs(seat.at.z) > 10.5;
        if (!offCourt && seat.name !== best.name) continue;
        // A seat that looks down on the ball (the net right under the seats behind the goal) is refused
        // for that: its lens is held level and lets the ball go (see 'goal replays show people standing').
        if (seat.view.steep > REPLAY_STEEP) { assert.notEqual(seat.name, best.name); continue; }
        const { d } = director(w, h);
        d.setMode('replay', { at: seat.at });
        const clock = createReplayClock(timing);
        const shots = replayShots(r.track, timing, 1 / 60);
        let netSeen = net === undefined;
        let sunMin = 180;
        for (const shot of shots) {
          d.update(1 / 60, { subject: shot.ball, ball: shot.ball });
          d.project(shot.ball, ndc);
          const where = `${seat.name} ${w}x${h}, ${category} seed ${seed}, goal at ${r.goalTime.toFixed(1)} s, replay time ${shot.time.toFixed(2)}`;
          assert.ok(ndc.depth > 0 && Math.abs(ndc.x) <= 0.9 && ndc.y <= 0.9 && ndc.y >= -0.86, `the ball left the picture (${ndc.x.toFixed(2)}, ${ndc.y.toFixed(2)}): ${where}`);
          assert.ok(d.fov >= 12 && d.fov <= 61, `lens ${d.fov.toFixed(1)}: ${where}`);
          if (!netSeen && shot.time >= net) netSeen = true;
          sunMin = Math.min(sunMin, sunAngle(d.position, d.target, SUN));
        }
        assert.ok(clock.duration() > 1.5 && shots.length > 90, 'a replay of a few seconds');
        assert.ok(netSeen, 'the replay reaches the net');
        if (seat.name === best.name) assert.ok(sunMin > 30, `${seat.name} was chosen and looks ${sunMin.toFixed(0)} degrees from the sun (goal at ${r.goalTime.toFixed(1)} s)`);
        watched++;
      }
    }
  }
  assert.ok(watched > 100);
  assert.ok(chosen.size >= 2, `several seats are used (${[...chosen].join(', ')})`);
});

test('goal replays: over 30 and more real goals the shooter is in view from the first picture to the release, nobody large in the foreground', (t) => {
  const goals = realGoals();
  assert.ok(goals.length >= 30, `at least 30 goals recorded (${goals.length})`);
  assert.ok(goals.filter((g) => g.r.side > 0).length >= 5 && goals.filter((g) => g.r.side < 0).length >= 5, 'goals at both ends');
  assert.ok(goals.some((g) => g.category === 'F') && goals.some((g) => g.category === 'M'), 'both categories');
  const sum = { before: 0, former: 0, now: 0, formerOpening: 0, nowOpening: 0, formerBulk: 0, nowBulk: 0, nowBall: 0, n: 0 };
  const used = {};
  let worst = 0;
  let steepest = 0;
  let sameInTurn = 0;
  let pairs = 0;
  for (const [w, h] of [[844, 390], [667, 375], [1280, 720]]) {
    // The replays of a match follow one another: each seat is chosen knowing the one before, as in the game.
    for (const { goal, seat: now, before: previous } of chooseInTurn(goals, w, h)) {
      const { r, timing, category, seed } = goal;
      const where = `${w}x${h}, ${category} seed ${seed}, goal at ${r.goalTime.toFixed(1)} s`;
      assert.ok(r.track.length > 150 && r.track[0].time <= r.releaseTime - 1.4, `the track covers the replay (${where})`);
      const shots = replayShots(r.track, timing, 1 / 60); // every frame of a 60 Hz screen
      const judge = (at) => judgeReplaySeat({ at, shots, shooterId: r.shooterId, shooterHand: r.shooterHand, releaseTime: r.releaseTime, anchors: ANCHORS, sun: SUN, aspect: w / h, viewHeight: h });
      const a = judge(formerChoice(goal));
      const b = judge(now);
      // People are shown standing: the shooter is never seen from above, the lens never points at the floor.
      assert.ok(b.steep <= REPLAY_STEEP, `${now.name}: the ball or the shooter is seen from ${b.steep.toFixed(0)} degrees above (${where})`);
      assert.ok(b.axis <= REPLAY_STEEP + 0.01, `${now.name}: the lens points ${b.axis.toFixed(0)} degrees down (${where})`);
      steepest = Math.max(steepest, b.steep);
      if (previous) { pairs++; if (seatPlace(previous) === seatPlace(now.name)) sameInTurn++; }
      used[now.name] = (used[now.name] || 0) + 1;
      sum.before += b.before; sum.former += a.hidden; sum.now += b.hidden;
      sum.formerOpening += a.opening; sum.nowOpening += b.opening; sum.formerBulk += a.bulk; sum.nowBulk += b.bulk; sum.nowBall += b.ballHidden; sum.n++;
      worst = Math.max(worst, b.hidden / b.before);
      assert.ok(b.before > 60, `frames before the release (${where})`);
      assert.ok(b.hidden / b.before <= 0.3, `${now.name}: the shooter is hidden on ${b.hidden} of ${b.before} frames before the release (${where})`);
      assert.ok(b.opening <= 0.35, `${now.name}: the replay opens on somebody else's back (${(b.opening * 100).toFixed(0)} % of its first second, ${where})`);
      assert.ok(b.bulk <= 0.6, `${now.name}: bodies larger than the shooter fill the foreground (${b.bulk.toFixed(2)}, ${where})`);
      assert.ok(b.giant <= 0.1, `${now.name}: a body taller than the picture stands at its edge on ${(b.giant * 100).toFixed(0)} % of the pictures (${where})`);
      assert.equal(b.ballOut, 0, `${now.name}: the ball leaves the picture (${where})`);
      assert.ok(b.sunDeg > 30, `${now.name} looks into the sun (${b.sunDeg.toFixed(0)} degrees, ${where})`);
      // nobody walks through the lens at any moment of the replay
      for (const shot of shots) for (const p of shot.players) assert.ok(Math.hypot(p.x - now.x, Math.max(0, now.y - p.top), p.z - now.z) > 1.5, `${now.name}: a player in the lens (${where})`);
    }
  }
  const former = sum.former / sum.before;
  const now = sum.now / sum.before;
  t.diagnostic(`shooter hidden before the release: ${sum.former} of ${sum.before} frames (${(former * 100).toFixed(1)} %) with the former rule, ${sum.now} (${(now * 100).toFixed(1)} %) now; worst replay now ${(worst * 100).toFixed(0)} %`);
  t.diagnostic(`first second hidden: ${(sum.formerOpening / sum.n * 100).toFixed(1)} % before, ${(sum.nowOpening / sum.n * 100).toFixed(1)} % now; foreground bulk ${(sum.formerBulk / sum.n).toFixed(2)} before, ${(sum.nowBulk / sum.n).toFixed(2)} now; seats ${JSON.stringify(used)}`);
  assert.ok(former > 0.08, `the former rule did hide the shooter (${(former * 100).toFixed(1)} % of the frames): the yardstick works`);
  assert.ok(now <= 0.03, `the shooter is hidden on ${(now * 100).toFixed(1)} % of the frames before the release (3 % allowed)`);
  assert.ok(now <= former / 5, `at least five times better than the former rule (${(former * 100).toFixed(1)} % -> ${(now * 100).toFixed(1)} %)`);
  assert.ok(sum.nowOpening / sum.n <= 0.03, `replays do not open on bystanders (${(sum.nowOpening / sum.n * 100).toFixed(1)} % of the first second hidden)`);
  assert.ok(sum.nowBulk <= sum.formerBulk / 2, `the foreground is clearer than before (${(sum.nowBulk / sum.n).toFixed(2)} against ${(sum.formerBulk / sum.n).toFixed(2)})`);
  assert.ok(sum.nowBall / sum.n <= 0.1, `the ball is seen to the net (${(sum.nowBall / sum.n * 100).toFixed(1)} % of its flight behind somebody)`);
  const names = Object.keys(used);
  assert.ok(names.length >= 4, `several seats are used (${names.join(', ')})`);
  assert.ok(Math.max(...Object.values(used)) <= sum.n * 0.6, `no seat takes nearly every replay (${JSON.stringify(used)})`);
  // A replay reads as television: the seats that film the shot from the side take most replays,
  // the broadcast platform first, and no replay ends over the net behind the goal.
  const sideOn = names.filter((n) => /^(platform|touchLine|seaLine|highSide|lowSide)/.test(n)).reduce((a, n) => a + used[n], 0);
  assert.ok(sideOn >= sum.n * 0.5 && used.platform === Math.max(...Object.values(used)), `side-on seats film ${sideOn} of ${sum.n} replays (${JSON.stringify(used)})`);
  assert.ok(!names.some((n) => n.startsWith('behindGoal')), `a seat behind the goal was chosen (${names.join(', ')})`);
  t.diagnostic(`the ball and the shooter are seen from ${steepest.toFixed(0)} degrees above at most; ${sameInTurn} of ${pairs} replays are filmed from the place of the replay before`);
  assert.ok(sameInTurn <= pairs * 0.15, `replays in a row from the same place: ${sameInTurn} of ${pairs}`);
});

// The visitor's match of the delivery check (seed 2541, the casual bot): its fifth goal, at 84.5 s, was
// replayed from the crane above the attack, which stood over the start of the run-up. The replay
// opened on a picture from straight above in which the shooter seemed to lie on the floor.
let visitGoals = null;
function visitorGoals() {
  if (!visitGoals) visitGoals = recordGoals([{ category: 'F', seed: 2541, difficulty: 'easy', halfSeconds: 120, bot: 'casual', until: 112 }]);
  return visitGoals;
}

/**
 * Runs the real replay camera from a seat at 60 pictures a second and measures what it does: how
 * steeply the lens points down (axis), from how high the subject is seen (steep: the ball on every
 * picture, the shooter's chest up to the release; end: the same over the last third of a second),
 * on how many pictures the bound is broken, the lens of the first picture, and how far the picture
 * turns between two pictures of the first half second, as a share of the lens.
 */
function filmFrom(at, goal, w, h) {
  const { r, timing } = goal;
  const { d, camera } = director(w, h);
  d.setMode('replay', { at });
  const out = { axis: 0, steep: 0, end: 0, steepFrames: 0, frames: 0, firstLens: 0, swing: 0 };
  const deg = 180 / Math.PI;
  const shots = replayShots(r.track, timing, 1 / 60);
  let before = null;
  for (const shot of shots) {
    d.update(1 / 60, { subject: shot.ball, ball: shot.ball });
    const p = camera.position;
    const l = camera.target;
    out.frames++;
    out.axis = Math.max(out.axis, Math.atan2(p.y - l.y, Math.hypot(l.x - p.x, l.z - p.z)) * deg);
    let above = Math.atan2(p.y - shot.ball.y, Math.hypot(shot.ball.x - p.x, shot.ball.z - p.z)) * deg; // from the lens to the ball
    if (shot.time <= r.releaseTime + 0.05) {
      const sh = shot.players[r.shooterId];
      above = Math.max(above, Math.atan2(p.y - sh.y - 1.2, Math.hypot(sh.x - p.x, sh.z - p.z)) * deg); // and to the shooter's chest
    }
    out.steep = Math.max(out.steep, above);
    if (out.frames > shots.length - 20) out.end = Math.max(out.end, above);
    if (above > REPLAY_STEEP) out.steepFrames++;
    const dir = [l.x - p.x, l.y - p.y, l.z - p.z];
    const len = Math.hypot(...dir);
    if (out.frames === 1) out.firstLens = camera.fov;
    else if (out.frames <= 30) out.swing = Math.max(out.swing, Math.acos(Math.min(1, (dir[0] * before[0] + dir[1] * before[1] + dir[2] * before[2]) / (len * before[3]))) * deg / camera.fov);
    before = [...dir, len];
  }
  return out;
}

test('goal replays show people standing from the first picture to the last: no lens points down by more than 35 degrees, and a seat that looks down on the shooter or on the ball from higher is moved or refused', (t) => {
  assert.ok(REPLAY_STEEP <= 35, 'the bound itself');
  const visit = visitorGoals();
  const fifth = visit.find((g) => Math.abs(g.r.goalTime - 84.5) < 0.3);
  assert.ok(fifth, `the goal of 84.5 s is recorded (${visit.map((g) => g.r.goalTime.toFixed(1)).join(' ')})`);
  // The yardstick of the opening: the crane where it used to stand, 9 m behind the release whatever the run-up.
  const former = replaySeats({ anchors: ANCHORS, side: fifth.r.side, shooter: fifth.r.shooter }).find((c) => c.name === 'behindAttackHigh');
  const was = filmFrom(former.at, fifth, 844, 390);
  assert.ok(was.steep > 55 && was.steepFrames > 20, `from there the shooter was under the lens (${was.steep.toFixed(0)} degrees for ${was.steepFrames} pictures): the yardstick works`);
  assert.ok(was.axis <= REPLAY_STEEP + 0.01, `even from there the lens no longer points at the floor (${was.axis.toFixed(0)} degrees; it turned to 82)`);
  const judgeAt = (at, goal, w, h) => judgeReplaySeat({ at, shots: replayShots(goal.r.track, goal.timing, 1 / 60), shooterId: goal.r.shooterId, shooterHand: goal.r.shooterHand, releaseTime: goal.r.releaseTime, anchors: ANCHORS, sun: SUN, aspect: w / h, viewHeight: h });
  const judged = judgeAt(former.at, fifth, 844, 390);
  assert.ok(Math.abs(judged.steep - was.steep) < 1, `the seat judge measures it (${judged.steep.toFixed(0)} against ${was.steep.toFixed(0)} degrees)`);

  let filmed = 0;
  let refusedBehindGoal = 0;
  let steepest = 0;
  let steepestEnd = 0;
  let widestFirst = 0;
  let hardestSwing = 0;
  let dearly = 0;
  const yard = { end: 0, swing: 0, lens: 0 };
  const goals = [...visit, ...realGoals().filter((g, i) => i % 4 === 0)];
  for (const goal of goals) {
    const { r, category, seed } = goal;
    for (const [w, h] of [[844, 390], [1280, 720]]) {
      const where = `${w}x${h}, ${category} seed ${seed}, goal at ${r.goalTime.toFixed(1)} s`;
      const best = chooseFor(goal, w, h);
      assert.ok(best.seats.length >= 12);
      for (const seat of best.seats) {
        const v = filmFrom(seat, goal, w, h);
        assert.ok(v.axis <= REPLAY_STEEP + 0.01, `${seat.name}: the lens points ${v.axis.toFixed(1)} degrees down (${where})`);
        assert.ok(Math.abs(seat.view.steep - v.steep) < 2, `${seat.name}: the judge saw it as it is (${seat.view.steep.toFixed(1)} against ${v.steep.toFixed(1)} degrees, ${where})`);
        // The cranes above the attack stand behind the start of the run-up (unless it starts beyond their rail, 36 m from the goal line).
        if (seat.name.startsWith('behindAttack') && 20 - r.side * seat.x < 35.9) assert.ok(v.steep <= REPLAY_STEEP, `${seat.name} films the run-up from ${v.steep.toFixed(0)} degrees above (${where})`);
        // The ball ends in the net right under the seats behind the goal: the replay would end looking
        // down on it (the yardstick of the end), so they are refused, whatever else they show.
        if (seat.name.startsWith('behindGoal')) {
          assert.ok(v.end > REPLAY_STEEP && v.steepFrames > 10, `${seat.name} ends on the net seen from ${v.end.toFixed(0)} degrees above (${where})`);
          assert.ok(seat.score < best.score - 5, `${seat.name} is refused (${seat.score.toFixed(2)} against ${best.name} ${best.score.toFixed(2)}, ${where})`);
          yard.end = Math.max(yard.end, v.end);
          refusedBehindGoal++;
        }
        // Refused is refused: a seat within the bound is taken before any seat that breaks it, even when
        // the refused one would show more of the shooter.
        if (seat.view.steep > REPLAY_STEEP && seat.view.hiddenShare < best.view.hiddenShare - 0.08) dearly++;
        if (seat.name !== best.name) continue;
        assert.equal(v.steepFrames, 0, `${seat.name} was chosen and looks down on its subject from ${v.steep.toFixed(0)} degrees (${where})`);
        assert.ok(best.view.steep <= REPLAY_STEEP, 'and the judge knew');
        // No swing at the opening: the first picture through a long lens, and the picture never
        // turns by more than a twentieth of itself from one picture to the next in the first half second.
        assert.ok(v.firstLens <= 45 && v.swing <= 0.05, `${seat.name} opens through a lens of ${v.firstLens.toFixed(0)} degrees and turns by ${(100 * v.swing).toFixed(0)} % of it per picture (${where})`);
        steepest = Math.max(steepest, v.steep);
        steepestEnd = Math.max(steepestEnd, v.end);
        widestFirst = Math.max(widestFirst, v.firstLens);
        hardestSwing = Math.max(hardestSwing, v.swing);
        filmed++;
      }
      // (the yardstick of the swing: the crane where it used to stand)
      const old = replaySeats({ anchors: ANCHORS, side: r.side, shooter: r.shooter }).find((c) => c.name === 'behindAttack');
      const o = filmFrom(old.at, goal, w, h);
      yard.swing = Math.max(yard.swing, o.swing);
      yard.lens = Math.max(yard.lens, o.firstLens);
    }
  }
  assert.ok(filmed >= 20 && refusedBehindGoal >= 60, `replays filmed (${filmed}), seats behind the goal refused (${refusedBehindGoal})`);
  assert.ok(dearly >= 3, `the bound comes before the view: ${dearly} times a refused seat would have hidden less of the shooter`);
  assert.ok(yard.end > 55 && yard.swing > 0.15 && yard.lens > 50, `the yardsticks work: the net from ${yard.end.toFixed(0)} degrees above behind the goal; from the former crane a first lens of ${yard.lens.toFixed(0)} degrees and a swing of ${(100 * yard.swing).toFixed(0)} % per picture`);
  t.diagnostic(`${filmed} replays filmed from the chosen seat: the subject seen from ${steepest.toFixed(0)} degrees above at most (${steepestEnd.toFixed(0)} at the end), first lens ${widestFirst.toFixed(0)} degrees at most, swing ${(100 * hardestSwing).toFixed(1)} % of the picture per picture at most; behind the goal the net would be seen from ${yard.end.toFixed(0)} degrees, the former crane swung by ${(100 * yard.swing).toFixed(0)} %`);

  // A seat that cannot be moved far enough is refused: a fast break from the shooter's own half
  // starts under the crane, which does not leave the court.
  const players = Array.from({ length: 14 }, (_, i) => ({ x: -15 + i * 2, y: 0, z: 9.6, facing: 0, top: 1.8 })); // along the side line, out of the way
  const track = [];
  for (let i = 0; i <= 150; i++) {
    const x = -16 + Math.min(1, i / 120) * 24.5; // 24 m in two seconds: nobody runs that fast, the judge does not mind
    const frame = players.map((p) => ({ ...p }));
    frame[3] = { x, y: 0, z: 0.5, facing: 0, top: 1.8 };
    track.push({ time: i / 60, ball: { x: i <= 120 ? x + 0.2 : x + 0.2 + (i - 120) * 0.35, y: 1.8, z: 0.6 }, players: frame });
  }
  const timing = { from: 0.05, to: 2.5, slowFrom: 1.7, speed: 0.75, slowSpeed: 0.34 };
  const c = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side: 1, shooter: { x: 8.5, z: 0.5 }, players: track[120].players, shooterId: 3, variety: 0, shots: replayShots(track, timing), releaseTime: 2, aspect: 844 / 390, viewHeight: 390 });
  const crane = c.seats.find((x) => x.name === 'behindAttackHigh');
  const under = judgeReplaySeat({ at: crane, shots: replayShots(track, timing), shooterId: 3, releaseTime: 2, anchors: ANCHORS, sun: SUN, aspect: 844 / 390, viewHeight: 390 });
  assert.ok(under.steep > REPLAY_STEEP, `the run-up starts under the crane (${under.steep.toFixed(0)} degrees)`);
  assert.ok(crane.score < c.score - 5 && !c.name.startsWith('behindAttack'), `the crane is refused (${crane.score.toFixed(2)} against ${c.name} ${c.score.toFixed(2)})`);
  assert.ok(c.view.steep <= REPLAY_STEEP);
});

test('two goal replays in a row are not filmed from the same place when another place shows the shot nearly as well', (t) => {
  assert.equal(seatPlace('behindGoalTop'), 'behindGoal', 'the raised twins of a seat are the same place');
  assert.equal(seatPlace('behindGoalHigh'), seatPlace('behindGoal'));
  assert.equal(seatPlace('cornerSeaHigh'), 'cornerSea');
  assert.notEqual(seatPlace('highSide'), seatPlace('lowSide'), 'the two side lines are two places');
  const goals = [...realGoals(), ...visitorGoals()];
  let moved = 0;
  let stayed = 0;
  let free = 0;
  let sameBefore = 0;
  let sameNow = 0;
  let pairs = 0;
  let lost = 0;
  let previous = '';
  let previousFree = '';
  let match = '';
  for (const goal of goals) {
    const { r, category, seed } = goal;
    const where = `${category} seed ${seed}, goal at ${r.goalTime.toFixed(1)} s, after ${previous || 'nothing'}`;
    if (`${category}${seed}` !== match) { match = `${category}${seed}`; previous = ''; previousFree = ''; }
    const alone = chooseFor(goal, 844, 390); // what the seats are worth, nothing before
    const now = chooseFor(goal, 844, 390, previous);
    const best = alone.seats.reduce((a, b) => (b.score > a.score ? b : a));
    assert.equal(alone.name, best.name, 'without a replay before, the best seat');
    // A rival: another place, within reach of the best score, that hides the shooter hardly more.
    const rivals = alone.seats.filter((x) => seatPlace(x.name) !== seatPlace(previous) && x.score >= best.score - REPLAY_NEARLY.score && x.hidden <= best.hidden + REPLAY_NEARLY.hidden);
    const rival = rivals.length ? rivals.reduce((a, b) => (b.score > a.score ? b : a)) : null;
    if (previous) {
      pairs++;
      if (seatPlace(previousFree) === seatPlace(alone.name)) sameBefore++;
      if (seatPlace(previous) === seatPlace(now.name)) sameNow++;
    }
    if (!previous || seatPlace(best.name) !== seatPlace(previous)) {
      assert.equal(now.name, best.name, `the best seat is another place already: it is taken (${where})`);
      free++;
    } else if (rival) {
      assert.equal(now.name, rival.name, `${rival.name} (${rival.score.toFixed(2)}) shows the shot nearly as well as ${best.name} (${best.score.toFixed(2)}): the replay moves there (${where})`);
      assert.notEqual(seatPlace(now.name), seatPlace(previous));
      lost = Math.max(lost, best.score - now.score);
      moved++;
    } else {
      assert.equal(now.name, best.name, `no other place comes near ${best.name} (${best.score.toFixed(2)}): it is kept (${where})`);
      stayed++;
    }
    // Whatever was chosen shows the shot: the shooter in view, the ball to the net.
    assert.ok(now.view.hiddenShare <= alone.view.hiddenShare + REPLAY_NEARLY.hidden + 1e-9 && now.view.ballOut === 0 && now.view.steep <= REPLAY_STEEP, `${now.name} against ${alone.name} (${where})`);
    previous = now.name;
    previousFree = alone.name;
  }
  t.diagnostic(`${goals.length} goals: ${free} free choices, ${moved} moved to another place (${lost.toFixed(2)} of score given up at most), ${stayed} kept for want of a rival; same place twice in a row ${sameBefore} of ${pairs} without the rule, ${sameNow} with it`);
  assert.ok(moved >= 5, `the rule acts on this sample (${moved} replays moved)`);
  assert.ok(lost <= REPLAY_NEARLY.score + 1e-9 && REPLAY_NEARLY.score <= 0.2 && REPLAY_NEARLY.hidden <= 0.05);
  assert.equal(sameNow, stayed, 'the same place twice in a row only for want of a rival');
  assert.ok(sameBefore >= 2 * sameNow + 4, `fewer repeats than without the rule (${sameBefore} -> ${sameNow} of ${pairs})`);
  // The same goal twice: the second replay is filmed from elsewhere whenever a rival is near.
  const first = chooseFor(goals[0], 844, 390);
  const second = chooseFor(goals[0], 844, 390, first.name);
  const near = first.seats.filter((x) => seatPlace(x.name) !== seatPlace(first.name) && x.score >= first.score - REPLAY_NEARLY.score && x.hidden <= first.view.hiddenShare + REPLAY_NEARLY.hidden);
  assert.equal(seatPlace(second.name) !== seatPlace(first.name), near.length > 0);
});

test('the seat judge sees what the picture shows: a body on the line of sight hides the shooter, a raised seat looks over it', () => {
  const players = Array.from({ length: 14 }, (_, i) => ({ x: -15 + i, y: 0, z: 9.5, facing: 0, top: 1.8 })); // along the side line, out of the way
  players[3] = { x: 10, y: 0, z: 0, facing: 0, top: 1.8 }; // the shooter, facing the goal at x = +20
  const track = [];
  for (let i = 0; i <= 150; i++) track.push({ time: i / 60, ball: { x: 10.2, y: 1.9, z: 0.2 }, players });
  const timing = { from: 0, to: 2.5, slowFrom: 1.7, speed: 0.75, slowSpeed: 0.34 };
  const shots = replayShots(track, timing, 1 / 60);
  const judge = (at) => judgeReplaySeat({ at, shots, shooterId: 3, releaseTime: 2, anchors: ANCHORS, sun: SUN, aspect: 844 / 390, viewHeight: 390 });
  let v = judge(ANCHORS.goalRight);
  assert.equal(v.hidden, 0, 'nobody in the way: the shooter is seen on every picture');
  assert.ok(v.before > 100 && v.bulk === 0 && v.ballOut === 0);
  // a defender three and a half metres in front of the shooter, on the line to the seat behind the goal
  players[9] = { x: 13.5, y: 0, z: 0, facing: Math.PI, top: 1.8 };
  v = judge(ANCHORS.goalRight);
  assert.ok(v.hidden >= v.before * 0.9 && v.opening > 0.9, `the defender hides the shooter's trunk from behind the goal (${v.hidden} of ${v.before})`);
  v = judge({ x: 23.5, y: 5.9, z: 0 });
  assert.equal(v.hidden, 0, 'the raised seat looks over the defender');
  v = judge({ x: 10, y: 2.3, z: 12.6 });
  assert.equal(v.hidden, 0, 'from the side line the defender stands beside the shooter, not in front');
  // somebody standing three metres from a low seat is a back across the foreground
  players[9] = { x: 20.0, y: 0, z: -9.2, facing: 0, top: 1.8 };
  v = judge(ANCHORS.cornerSW);
  assert.ok(v.bulk > 0.5, `large in the foreground (${v.bulk.toFixed(2)})`);
  // two defenders nine metres from the seat behind the goal, beside the line of sight: the shooter is
  // seen between them, and the bottom edge of the picture cuts them at the chest
  players[9] = { x: 14.5, y: 0, z: 0.9, facing: Math.PI, top: 1.8 };
  players[10] = { x: 14.5, y: 0, z: -0.9, facing: Math.PI, top: 1.8 };
  v = judge(ANCHORS.goalRight);
  assert.ok(v.hidden === 0 && v.edge > 0.8, `backs along the bottom edge of the picture (${v.edge.toFixed(2)}), the shooter in view (${v.hidden} hidden)`);
  players[10] = { x: -5, y: 0, z: 9.5, facing: 0, top: 1.8 };
  v = judge(ANCHORS.goalRight);
  assert.ok(v.edge > 0.4 && v.edge < 0.6, `one back counts for half (${v.edge.toFixed(2)})`);
  players[9] = { x: 16.5, y: 0, z: 0.9, facing: Math.PI, top: 1.8 };
  v = judge(ANCHORS.goalRight);
  assert.equal(v.edge, 0, 'the top of a head at the edge is not a back');
  // One body a metre from a low seat beside the court is taller than the picture: a wall of jersey at
  // its edge (what the venue engineer saw from lowSide), and a seat that shows it is not chosen.
  players[9] = { x: 9.0, y: 0, z: 6.5, facing: 0, top: 1.8 };
  v = judge({ x: 8.5, y: 1.25, z: 7.5 }); // (where the lowSide seat of this shot stands)
  assert.ok(v.giant > 0.9, `taller than the picture on nearly every picture (${v.giant.toFixed(2)}; the shooter hidden on ${v.hidden} of ${v.before})`);
  const g = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side: 1, shooter: { x: 10, z: 0 }, players, shooterId: 3, variety: 0, shots: replayShots(track, timing), releaseTime: 2, aspect: 844 / 390, viewHeight: 390 });
  assert.ok(g.view.giant === 0, `${g.name} is chosen and shows no such body (${g.view.giant.toFixed(2)})`);
  for (const seat of g.seats) if (seat.view.giant > 0.25) assert.ok(seat.score < g.score - 1, `${seat.name} shows it (${seat.view.giant.toFixed(2)}) and is marked down (${seat.score.toFixed(2)} against ${g.score.toFixed(2)})`);
  assert.ok(g.seats.some((seat) => seat.view.giant > 0.25), 'and at least one seat of the list would have shown it');
  // and the chooser acts on it
  players[9] = { x: 13.5, y: 0, z: 0, facing: Math.PI, top: 1.8 };
  const c = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side: 1, shooter: { x: 10, z: 0 }, players, shooterId: 3, variety: 0, shots: replayShots(track, timing), releaseTime: 2, aspect: 844 / 390, viewHeight: 390 });
  assert.notEqual(c.name, 'behindGoal');
  assert.equal(c.view.hidden, 0, `${c.name} shows the shooter`);
});

test('a body taller than the picture at its edge counts against a seat, whatever else is in view (a real goal: the side line seat of a demonstration)', () => {
  // Demonstration F, seed 23, the goal at 301.1 s: from the low seat on the side line (tvLow, 2.6 m from
  // the side line) a player standing at the line is taller than the picture on three pictures in ten,
  // a wall of jersey at the edge, while the shooter stays in view: nothing else spoke against the seat
  // and it was chosen. What the venue engineer saw from the low seats.
  const goal = recordGoals([{ category: 'F', seed: 23, difficulty: 'easy', halfSeconds: 120 }]).find((g) => Math.abs(g.r.goalTime - 301.1) < 0.1);
  assert.ok(goal, 'the goal at 301.1 s of the demonstration');
  for (const [w, h] of [[844, 390], [1280, 720]]) {
    const c = chooseFor(goal, w, h, 'platform');
    const low = c.seats.find((seat) => seat.name === 'touchLine');
    assert.ok(low.view.giant > 0.15 && low.view.hiddenShare < 0.1, `the side line seat shows such a body on ${(low.view.giant * 100).toFixed(0)} % of the pictures, the shooter in view (${w}x${h})`);
    assert.ok(c.name !== 'touchLine' && c.view.giant <= 0.05, `${c.name} is chosen (${(c.view.giant * 100).toFixed(0)} %, ${w}x${h})`);
    assert.ok(low.score < c.score - 0.5, `and the side line seat is well behind (${low.score.toFixed(2)} against ${c.score.toFixed(2)}, ${w}x${h})`);
  }
});

test('half-time: the broadcast camera leaves the dead ball for the players, with a wider lens, and cuts when the teams change ends', () => {
  let changes = 0;
  for (const seed of [3, 5, 9]) {
    const s = createSession({ mode: 'match', category: 'F', difficulty: 'normal', halfSeconds: seed === 3 ? 30 : 20, seed, demo: true });
    const { d, camera } = director(844, 390);
    d.setMode('broadcast');
    const ndc = { x: 0, y: 0, depth: 0 };
    let frames = 0;
    let seen = 0;
    let fovPlay = 0;
    let fovBreak = 0;
    let jump = 0;
    let last = null;
    let guard = 0;
    let since = -1; // ticks since the teams changed ends
    let after = 0; // metres panned in the half second that follows
    while (!s.finished && guard++ < 60 * 200) {
      s.step(null);
      const snap = s.latest;
      const view = broadcastView(snap, -1);
      d.update(DT, view);
      const step = last ? Math.hypot(camera.target.x - last.x, camera.target.z - last.z) : 0;
      if (last && snap.match.dir[0] !== last.dir) {
        // Everybody has just been placed at the other end: the picture must already be there.
        changes++;
        since = 0;
        assert.equal(snap.match.phase, PHASE.HALF_TIME, 'ends change during the break');
        let visible = 0;
        for (const p of snap.players) {
          d.project({ x: p.x, y: 0.9, z: p.z }, ndc);
          if (ndc.depth > 0 && Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1) visible++;
        }
        assert.ok(visible >= 10, `the cut shows the teams where they now stand (${visible} players in the picture, seed ${seed})`);
      } else {
        jump = Math.max(jump, step);
        if (since >= 0 && since <= 30) {
          after += step;
          d.project(snap.ball, ndc);
          assert.ok(ndc.depth > 0 && Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1, `the ball on its spot stays in the picture after the cut (seed ${seed}, +${since} ticks)`);
        }
      }
      if (since >= 0) since++;
      last = { x: camera.target.x, z: camera.target.z, dir: snap.match.dir[0] };
      if (snap.match.phase !== PHASE.HALF_TIME) { if (snap.match.phase === PHASE.PLAY) fovPlay = camera.fov; continue; }
      assert.notEqual(view.ball, snap.ball, 'the dead ball is not what the camera follows');
      assert.ok(view.wide > 1.2);
      frames++;
      fovBreak = Math.max(fovBreak, camera.fov);
      if (frames < 60) continue; // the pan from the ball to the players
      let visible = 0;
      for (const p of snap.players) {
        d.project({ x: p.x, y: 0.9, z: p.z }, ndc);
        if (ndc.depth > 0 && Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1) visible++;
      }
      if (visible >= 4) seen++;
    }
    assert.ok(frames > 60, `the match has a half-time (${frames} frames)`);
    assert.ok(seen >= (frames - 59) * 0.97, `the break shows the players: at least 4 in the picture on ${seen} of ${frames - 59} frames`);
    assert.ok(fovBreak > fovPlay * 1.15 && fovBreak <= 60, `the lens opens (${fovPlay.toFixed(1)} -> ${fovBreak.toFixed(1)})`);
    assert.ok(jump < 0.8, `apart from that cut the camera pans, it does not jump (${jump.toFixed(2)} m in a tick, seed ${seed})`);
    assert.ok(since > 30 && after < 1.5, `no sweep across the court after the change of ends (${after.toFixed(2)} m in half a second, seed ${seed})`);
  }
  assert.equal(changes, 3, 'one change of ends per match');
});
