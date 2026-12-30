// Rules of the camera director, checked without a renderer: the ball stays in the picture through
// whole matches, players are tall enough on a phone and on a desktop, the gameplay cameras do not
// look into the low sun, the stick basis is a unit frame, the intro ends, replays avoid bad seats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirector, chooseReplayCamera, project, sunAngle, INTRO, INTRO_TOTAL } from '../js/game/camera.js';
import { createSession, DT } from '../js/game/session.js';
import { PHASE } from '../js/game/sim/contracts.js';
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
      d.update(DT, { ball: snap.ball, dir: m.possession >= 0 ? m.dir[m.possession] : 0 });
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
      if (last) maxJump = Math.max(maxJump, Math.hypot(camera.target.x - last.x, camera.target.z - last.z));
      last = { x: camera.target.x, z: camera.target.z };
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

test('replay seats: never into the sun, never a player in the lens, some variety', () => {
  const names = new Set();
  for (let i = 0; i < 40; i++) {
    const side = i % 2 ? 1 : -1;
    const shooter = { x: side * (11 + (i % 5)), z: -6 + (i * 7) % 12 };
    const players = Array.from({ length: 14 }, (_, k) => ({ x: side * (8 + (k * 5 + i) % 11), z: -8 + (k * 3 + i) % 16 }));
    const c = chooseReplayCamera({ anchors: ANCHORS, sun: SUN, side, shooter, players, shooterId: 3, variety: i });
    assert.ok(c && typeof c.name === 'string' && Number.isFinite(c.x + c.y + c.z));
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
    assert.ok(Math.hypot(camera.target.x - camera.position.x, camera.target.z - camera.position.z) > 7, 'target stays away from the camera foot');
    assert.ok(camera.fov > 8 && camera.fov < 62);
  }
  assert.ok(d.focusDistance > 3);
});
