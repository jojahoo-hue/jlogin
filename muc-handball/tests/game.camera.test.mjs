// Rules of the camera director, checked without a renderer: the ball stays in the picture through
// whole matches, players are tall enough on a phone and on a desktop, the gameplay cameras do not
// look into the low sun, the stick basis is a unit frame, the intro ends, replays avoid bad seats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirector, chooseReplayCamera, replaySeats, broadcastView, resultStar, project, sunAngle, INTRO, INTRO_TOTAL } from '../js/game/camera.js';
import { createReplayClock } from '../js/game/replay.js';
import { createSession, DT } from '../js/game/session.js';
import { PHASE, EVT } from '../js/game/sim/contracts.js';
import { PENALTY_BOTS } from '../js/game/sim/testkit.js';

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

test('goal replays: from every seat the ball is in the picture all the way into the net, and the chosen seat never faces the sun', () => {
  const ndc = { x: 0, y: 0, depth: 0 };
  let replays = 0;
  const chosen = new Set();
  for (const [category, seed] of [['F', 3], ['M', 11]]) {
    const s = createSession({ mode: 'match', category, difficulty: 'normal', halfSeconds: 60, seed, demo: true });
    const hist = [];
    const nets = [];
    const ballAt = (t) => {
      let lo = 0;
      let hi = hist.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (hist[m].time <= t) lo = m; else hi = m; }
      const a = hist[lo];
      const b = hist[hi];
      const k = b.time > a.time ? Math.min(1, Math.max(0, (t - a.time) / (b.time - a.time))) : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
    };
    while (!s.finished && hist.length < 60 * 400) {
      for (const e of s.step(null)) if (e.type === EVT.NET) nets.push(s.latest.time);
      const b = s.latest.ball;
      hist.push({ time: s.latest.time, x: b.x, y: b.y, z: b.z });
      const r = s.takeReplay();
      if (!r) continue;
      replays++;
      // The same span as the game shows (main.js, startReplay).
      const from = Math.max(hist[0].time + 0.02, s.latest.time - 6.9, r.releaseTime - 1.5);
      const to = Math.min(s.latest.time, r.goalTime + 0.6);
      const net = nets.filter((t) => t > r.releaseTime && t <= r.goalTime + 0.3).pop();
      const path = [];
      for (let t = from; t <= to; t += 0.1) path.push(ballAt(t));
      const best = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side: r.side, shooter: r.shooter, players: r.players, shooterId: r.shooterId, variety: r.index, path });
      chosen.add(best.name);
      for (const seat of replaySeats({ anchors: ANCHORS, side: r.side, shooter: r.shooter })) {
        for (const [w, h] of [[844, 390], [1280, 720]]) {
          const { d } = director(w, h);
          d.setMode('replay', { at: seat.at });
          const clock = createReplayClock({ from, to, slowFrom: r.releaseTime - 0.3, speed: 0.75, slowSpeed: 0.34 });
          let netSeen = net === undefined;
          let sunMin = 180;
          while (!clock.done) {
            clock.advance(1 / 60);
            const ball = ballAt(clock.time);
            d.update(1 / 60, { subject: ball, ball });
            d.project(ball, ndc);
            const where = `${seat.name} ${w}x${h}, ${category} seed ${seed}, goal at ${r.goalTime.toFixed(1)} s, replay time ${clock.time.toFixed(2)}`;
            assert.ok(ndc.depth > 0 && Math.abs(ndc.x) <= 0.9 && ndc.y <= 0.9 && ndc.y >= -0.86, `the ball left the picture (${ndc.x.toFixed(2)}, ${ndc.y.toFixed(2)}): ${where}`);
            assert.ok(d.fov >= 12 && d.fov <= 61, `lens ${d.fov.toFixed(1)}: ${where}`);
            if (!netSeen && clock.time >= net) netSeen = true;
            sunMin = Math.min(sunMin, sunAngle(d.position, d.target, SUN));
          }
          assert.ok(netSeen, 'the replay reaches the net');
          if (seat.name === best.name) assert.ok(sunMin > 30, `${seat.name} was chosen and looks ${sunMin.toFixed(0)} degrees from the sun (goal at ${r.goalTime.toFixed(1)} s)`);
        }
      }
    }
  }
  assert.ok(replays >= 6, `enough goals to judge (${replays})`);
  assert.ok(chosen.size >= 2, `several seats are used (${[...chosen].join(', ')})`);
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
