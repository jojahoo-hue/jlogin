// Checks the BODY runtime in a real browser (headless Chromium, software WebGL) through the studio
// viewer: the public contract of a body, the draw-call budget, detail levels, disposal, no warnings,
// the close-up level that arrives after the match has started, and textures that fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage, waitReady } from '../tools/browser.mjs';
import { makeRoster } from '../js/game/sim/contracts.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('one body in the rest pose honours the contract', { timeout: 180000 }, async () => {
  const entry = makeRoster('M', 1)[4];
  await withPage({ root, urlPath: '/dev/body.html?cat=M&id=4&detail=0&pose=rest&quality=high&ui=0', width: 320, height: 400 }, async (page, ctx) => {
    await waitReady(page, 120000);
    const r = await page.evaluate(() => {
      const body = window.__bodies[0];
      const THREEv = body.root.position.constructor;
      const v = new THREEv();
      const names = Object.keys(body.bones);
      let restError = 0;
      for (const n of names) restError = Math.max(restError, body.bones[n].getWorldPosition(v).distanceTo(body.rest[n].head));
      const meshes = body.object3d.children.filter((c) => c.isSkinnedMesh && c.visible);
      let minY = Infinity, maxY = -Infinity, finite = true, weights = true;
      for (const m of meshes) {
        const p = m.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i);
          if (!Number.isFinite(p.getX(i) + y + p.getZ(i))) finite = false;
          if (y < minY) minY = y;
          if (m === meshes[0] && y > maxY) maxY = y; // the height is measured on the skin, without the hair
        }
        const w = m.geometry.attributes.skinWeight;
        for (let i = 0; i < w.count; i++) if (Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) > 1e-3) weights = false;
      }
      const tri = [0, 1, 2].map((d) => { body.setDetail(d); return body.triangles(); });
      body.setDetail(0);
      return {
        names, restError, minY, maxY, finite, weights, tri,
        visible: meshes.length,
        shadows: meshes.every((m) => m.castShadow && m.receiveShadow),
        culling: meshes.every((m) => m.boundingSphere && m.boundingSphere.radius > 1.5),
        rootIsBone: body.root === body.bones.Root && body.root.isBone === true,
        isGroup: body.object3d.isGroup === true,
        metrics: body.metrics,
        handL: body.rest.hand_l.head.toArray(),
        handR: body.rest.hand_r.head.toArray(),
        toe: body.rest.ball_l.tail.z - body.rest.foot_l.head.z,
        parents: names.map((n) => body.rest[n].parent),
        stats: window.__stats,
      };
    });
    assert.equal(r.names.length, 53);
    for (const n of ['Root', 'pelvis', 'spine_03', 'head', 'upperarm_l', 'lowerarm_r', 'hand_l', 'thumb_01_l', 'pinky_03_r', 'thigh_l', 'calf_r', 'foot_l', 'ball_r']) assert.ok(r.names.includes(n), n);
    assert.ok(r.isGroup && r.rootIsBone);
    assert.equal(r.parents[0], null);
    assert.ok(r.parents.slice(1).every((p) => r.names.includes(p)));
    assert.ok(r.restError < 1e-4, `bones sit on the rest joints (${r.restError})`);
    assert.ok(r.finite && r.weights);
    assert.ok(Math.abs(r.minY) < 0.004, `soles on the floor (${r.minY})`);
    assert.ok(Math.abs(r.maxY - entry.height) < 0.004, `built at the roster height (${r.maxY} for ${entry.height})`);
    assert.ok(r.handL[0] > 0.3 && r.handR[0] < -0.3, 'left hand towards +X');
    assert.ok(r.toe > 0.08, 'faces +Z');
    const m = r.metrics;
    const h = entry.height;
    assert.equal(m.height, h);
    const within = (v, lo, hi, what) => assert.ok(v > lo * h && v < hi * h, `${what} = ${v.toFixed(3)} m`);
    within(m.eyeHeight, 0.90, 0.96, 'eyeHeight');
    within(m.shoulderY, 0.76, 0.87, 'shoulderY');
    within(m.shoulderHalf, 0.08, 0.14, 'shoulderHalf');
    within(m.hipY, 0.46, 0.58, 'hipY');
    within(m.hipHalf, 0.035, 0.08, 'hipHalf');
    within(m.upperArm, 0.13, 0.21, 'upperArm');
    within(m.forearm, 0.12, 0.19, 'forearm');
    within(m.hand, 0.08, 0.13, 'hand');
    within(m.thigh, 0.21, 0.30, 'thigh');
    within(m.shin, 0.19, 0.28, 'shin');
    within(m.footLength, 0.12, 0.18, 'footLength');
    within(m.ankleHeight, 0.025, 0.07, 'ankleHeight');
    assert.ok(r.visible >= 2 && r.visible <= 4, `${r.visible} draw calls per athlete`);
    assert.ok(r.shadows && r.culling);
    assert.ok(r.tri[0] >= 20000 && r.tri[0] <= 35000, `detail 0: ${r.tri[0]} triangles`);
    assert.ok(r.tri[1] >= 5000 && r.tri[1] <= 9000, `detail 1: ${r.tri[1]} triangles`);
    assert.equal(r.tri[2], r.tri[1], 'above `low` the game never asks for detail 2: it is the gameplay level, not one more file');
    assert.deepEqual(ctx.logs, [], 'no console error or warning');
  });
});

test('a full roster: individual bodies, both kits, draw calls, disposal', { timeout: 240000 }, async () => {
  await withPage({ root, urlPath: '/dev/body.html?cat=F&lineup=1&detail=1&quality=medium&ui=0', width: 480, height: 320 }, async (page, ctx) => {
    await waitReady(page, 180000);
    const r = await page.evaluate(() => {
      const bodies = window.__bodies;
      const info = window.__renderer.info;
      const before = { geometries: info.memory.geometries, textures: info.memory.textures };
      const out = bodies.map((b) => {
        const meshes = b.object3d.children.filter((c) => c.isSkinnedMesh && c.visible);
        return {
          visible: meshes.length,
          triangles: b.triangles(),
          height: b.metrics.height,
          shoulder: b.metrics.shoulderHalf,
          materials: meshes.map((m) => m.material.uuid),
          nose: b.look.weights.slice(0, 40).join(','),
        };
      });
      const calls = window.__stats.calls;
      window.__factory.dispose();
      return { out, calls, before, after: { geometries: info.memory.geometries, textures: info.memory.textures } };
    });
    assert.equal(r.out.length, 14);
    for (const b of r.out) {
      assert.ok(b.visible <= 4);
      assert.ok(b.triangles <= 4600, `medium gameplay level: ${b.triangles} triangles`);
    }
    // Scene pass + shadow pass, plus the two floors of the viewer.
    assert.ok(r.calls <= 14 * 4 * 2 + 2, `${r.calls} draw calls for 14 athletes with shadows`);
    assert.equal(new Set(r.out.map((b) => b.nose)).size, 14, 'fourteen different shapes');
    const kitMaterials = new Set(r.out.map((b) => b.materials[1]));
    assert.equal(kitMaterials.size, 2, 'one kit material per team');
    const all = new Set(r.out.flatMap((b) => b.materials));
    assert.ok(all.size <= 5, `materials shared between athletes (${all.size})`);
    // Only the geometries that were drawn (the visible level) are on the GPU.
    assert.ok(r.before.geometries - r.after.geometries >= 14 * 3 - 2, `geometries are released (${r.before.geometries} -> ${r.after.geometries})`);
    assert.ok(r.before.textures - r.after.textures >= 4, 'textures are released');
    assert.deepEqual(ctx.logs, [], 'no console error or warning');
  });
});

test('finalizePose: helper bones follow the 53 game bones', { timeout: 180000 }, async () => {
  await withPage({ root, urlPath: '/dev/body.html?cat=F&id=3&detail=1&pose=rest&quality=high&ui=0', width: 320, height: 400 }, async (page, ctx) => {
    await waitReady(page, 120000);
    const r = await page.evaluate(() => {
      const body = window.__bodies[0];
      const mesh = body.object3d.children.find((c) => c.isSkinnedMesh);
      const sk = mesh.skeleton;
      const M = mesh.matrixWorld.constructor;
      const V = body.root.position.constructor;
      const helper = (n) => sk.bones.find((b) => b.name === n);
      // How far the skinning matrix of every bone is from "nothing moved".
      const drift = () => {
        const m = new M();
        const out = { game: 0, helper: 0, cloth: 0, finite: true };
        sk.bones.forEach((b, i) => {
          m.multiplyMatrices(b.matrixWorld, sk.boneInverses[i]);
          let d = 0;
          m.elements.forEach((e, k) => {
            if (!Number.isFinite(e)) out.finite = false;
            d = Math.max(d, Math.abs(e - (k % 5 === 0 ? 1 : 0)));
          });
          const kind = !/^h_/.test(b.name) ? 'game' : /^h_(sleeve|short)_/.test(b.name) ? 'cloth' : 'helper';
          out[kind] = Math.max(out[kind], d);
        });
        return out;
      };
      body.finalizePose();
      body.object3d.updateMatrixWorld(true);
      const rest = drift();
      // Arm straight up with a twist, thigh raised: written like the animation would.
      const q = body.bones.upperarm_l.quaternion.constructor;
      body.bones.upperarm_l.quaternion.setFromAxisAngle(new V(0, 0, 1), 2.2).multiply(new q().setFromAxisAngle(new V(0.65, -0.76, 0).normalize(), 0.9));
      body.bones.thigh_l.quaternion.setFromAxisAngle(new V(1, 0, 0), -1.4);
      body.finalizePose();
      body.object3d.updateMatrixWorld(true);
      const posed = drift();
      const a = new V(), b = new V();
      const joint = helper('h_upperarm_sw_l').getWorldPosition(a).distanceTo(body.bones.upperarm_l.getWorldPosition(b));
      const half = 2 * Math.acos(Math.min(1, Math.abs(helper('h_shoulder_l').quaternion.w)));
      const full = 2 * Math.acos(Math.min(1, Math.abs(helper('h_upperarm_sw_l').quaternion.w)));
      const hip = 2 * Math.acos(Math.min(1, Math.abs(helper('h_hip_l').quaternion.w)));
      // Without finalizePose(): the helpers still refresh when the world matrices are updated.
      body.bones.upperarm_l.quaternion.identity();
      body.bones.thigh_l.quaternion.identity();
      body.object3d.updateMatrixWorld(true);
      const back = drift();
      return {
        has: typeof body.finalizePose === 'function',
        game: Object.keys(body.bones).length,
        skeleton: sk.bones.length,
        named: sk.bones.filter((x) => /^h_/.test(x.name)).length,
        exposed: Object.keys(body.bones).some((n) => /^h_/.test(n)) || Object.keys(body.rest).some((n) => /^h_/.test(n)),
        rest, posed, back, joint, half, full, hip,
      };
    });
    assert.ok(r.has, 'body.finalizePose exists');
    assert.equal(r.game, 53);
    assert.ok(!r.exposed, 'helper bones are not part of body.bones or body.rest');
    assert.equal(r.skeleton, 53 + r.named);
    assert.ok(r.named >= 10, `${r.named} helper bones`);
    assert.ok(r.rest.finite && r.posed.finite && r.back.finite);
    // Rest pose: nothing moves, except loose cloth that hangs a little from an arm held away from the body.
    assert.ok(r.rest.game < 1e-4 && r.rest.helper < 1e-4, `rest pose is the bind pose (${r.rest.game}, ${r.rest.helper})`);
    assert.ok(r.rest.cloth < 0.2, `cloth helpers stay near the bind pose at rest (${r.rest.cloth})`);
    assert.ok(r.posed.helper > 0.5, 'helpers follow a posed limb');
    assert.ok(r.joint < 1e-4, 'the swing helper sits on the shoulder joint');
    assert.ok(r.full > 1.5 && Math.abs(r.half - r.full / 2) < 0.02, `the shoulder helper takes half of the swing (${r.half} of ${r.full})`);
    assert.ok(Math.abs(r.hip - 0.7) < 0.05, `the hip helper takes half of the thigh swing (${r.hip})`);
    assert.ok(r.back.helper < 1e-4, `helpers refresh without finalizePose (${r.back.helper})`);
    assert.deepEqual(ctx.logs, [], 'no console error or warning');
  });
});

/** Waits until a request has been caught by a route (the page does not wait for it, the test must). */
async function caught(held, what) {
  for (let i = 0; i < 300 && held.length === 0; i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(held.length, 1, what);
}

// The viewer with some athlete files intercepted before the page loads.
async function viewer(query, routes, fn, size = { width: 320, height: 400 }) {
  await withPage({ root, urlPath: '/README.md', ...size }, async (page, ctx) => {
    await routes(page);
    ctx.logs.length = 0;
    await page.goto(`${ctx.server.url}/dev/body.html?${query}`, { waitUntil: 'load' });
    await fn(page, ctx);
  });
}

test('the close-up level is not waited for; bodies take it once it is there, without a change of mesh in the middle of a shot', { timeout: 240000 }, async () => {
  const held = [];
  const asked = [];
  await viewer('cat=F&lineup=1&detail=0&quality=medium&ui=0&lazy=1&patience=3600000', async (page) => {
    page.on('request', (r) => { if (/assets\/athletes\//.test(r.url())) asked.push(r.url().split('/').pop()); });
    await page.route(/assets\/athletes\/f-l0\.bin/, (route) => { held.push(route); });
  }, async (page, ctx) => {
    // The picture is drawn while the close-up level (2 MB) is still on its way.
    await waitReady(page, 180000);
    await caught(held, 'the close-up level was asked for, in the background');
    assert.deepEqual(asked.filter((f) => /^(m-|skin-m|scalp-m)/.test(f) || f === 'manifest.json' || /l[13]\.bin$/.test(f)), [], 'nothing of the other category, no level that is never shown');
    const early = await page.evaluate(() => {
      const bodies = window.__bodies;
      // What the game does to every athlete: a render layer for the mirror of the floor.
      for (const b of bodies) b.object3d.traverse((o) => { o.layers.enable(1); });
      return {
        state: window.__factory.info.closeUps,
        bytes: window.__factory.info.bytes,
        tri: bodies.map((b) => b.triangles()),
        meshes: bodies.map((b) => b.object3d.children.filter((c) => c.isSkinnedMesh).length),
      };
    });
    assert.equal(early.state, 'loading');
    assert.ok(early.bytes > 400e3 && early.bytes < 1e6, `the factory waited for ${early.bytes} bytes`);
    for (const n of early.tri) assert.ok(n >= 2500 && n <= 4600, `detail 0 shows the gameplay level meanwhile (${n} triangles)`);
    assert.ok(early.meshes.every((n) => n === 3), 'one level built');
    for (const route of held.splice(0)) await route.continue();
    const r = await page.evaluate(async () => {
      const bodies = window.__bodies;
      const arrived = await window.__factory.closeUps;
      const out = { arrived, state: window.__factory.info.closeUps };
      // The shot goes on: nothing changes under the eyes of the visitor.
      for (const b of bodies) { b.setDetail(0); b.object3d.updateMatrixWorld(true); }
      out.during = bodies.map((b) => b.triangles());
      // The next close-up of a body (it went back to the gameplay detail in between) is the real one.
      bodies[0].setDetail(1);
      out.between = bodies[0].triangles();
      bodies[0].setDetail(0);
      out.next = bodies[0].triangles();
      const meshes = bodies[0].object3d.children.filter((c) => c.isSkinnedMesh);
      out.meshes = meshes.length;
      out.visible = meshes.filter((m) => m.visible).length;
      out.layers = meshes.every((m) => (m.layers.mask & 2) !== 0 && m.castShadow && m.receiveShadow);
      window.__draw();
      out.others = bodies.slice(1).map((b) => b.triangles());
      // An athlete created now has every level from the start.
      const extra = window.__factory.create({ id: 99, team: 0, role: 'LW', number: 9, height: 1.7, hand: 'R', look: {} });
      out.extra = extra.object3d.children.filter((c) => c.isSkinnedMesh).length;
      extra.setDetail(0);
      out.extraTri = extra.triangles();
      extra.dispose();
      return out;
    });
    assert.equal(r.arrived, true);
    assert.equal(r.state, 'ready');
    for (const n of r.during) assert.ok(n <= 4600, `no change of mesh during the shot (${n} triangles)`);
    assert.ok(r.between <= 4600);
    assert.ok(r.next >= 20000, `the next close-up shows the close-up level (${r.next} triangles)`);
    assert.equal(r.meshes, 6);
    assert.equal(r.visible, 3);
    assert.ok(r.layers, 'the meshes built late carry the layers and shadows set on the first ones');
    for (const n of r.others) assert.ok(n <= 4600, 'the bodies whose shot goes on keep their mesh, frame after frame');
    assert.equal(r.extra, 6);
    assert.ok(r.extraTri >= 20000);
    assert.deepEqual(ctx.logs, [], 'no console error or warning');
  }, { width: 480, height: 320 });
});

test('a close-up that does not end (the 7 m duel): once the patience is over the bodies take the close-up level where they stand', { timeout: 240000 }, async () => {
  const held = [];
  await viewer('cat=M&id=5&detail=0&quality=low&ui=0&lazy=1&patience=0', async (page) => {
    await page.route(/assets\/athletes\/m-l2\.bin/, (route) => { held.push(route); });
  }, async (page, ctx) => {
    await waitReady(page, 180000);
    const early = await page.evaluate(() => ({ state: window.__factory.info.closeUps, tri: window.__bodies[0].triangles() }));
    assert.equal(early.state, 'loading');
    assert.ok(early.tri <= 2700, `the gameplay level of the low tier meanwhile (${early.tri} triangles)`);
    await caught(held, 'the close-up level was asked for');
    for (const route of held.splice(0)) await route.continue();
    const r = await page.evaluate(async () => {
      const body = window.__bodies[0];
      await window.__factory.closeUps;
      const before = body.triangles();
      window.__draw(); // nobody called setDetail: the body changes when its matrices are next updated
      return { before, after: body.triangles(), drawn: window.__stats.perAthlete };
    });
    assert.equal(r.before, early.tri, 'nothing changes outside a frame');
    assert.ok(r.after >= 2900 && r.after <= 4600, `the close-up level of the low tier (${r.after} triangles)`);
    assert.equal(r.drawn, r.after);
    assert.deepEqual(ctx.logs, [], 'no console error or warning');
  });
});

test('a texture that fails or stalls is replaced by a plain one, with a warning; the close-up level that fails leaves the match level', { timeout: 240000 }, async () => {
  await viewer('cat=M&id=2&detail=0&quality=low&ui=0&stall=1500', async (page) => {
    await page.route(/assets\/athletes\/(skin-m-dark|hair\.webp)/, (route) => route.fulfill({ status: 404, body: 'gone' }));
    await page.route(/assets\/athletes\/(skin-m-light|scalp-m)/, () => { /* never answered */ });
    await page.route(/assets\/athletes\/m-l2\.bin/, (route) => route.fulfill({ status: 503, body: 'later' }));
  }, async (page, ctx) => {
    await waitReady(page, 180000);
    const r = await page.evaluate(() => ({
      degraded: window.__factory.info.degraded.slice().sort(),
      closeUps: window.__factory.info.closeUps,
      tri: window.__bodies[0].triangles(),
      calls: window.__stats.calls,
    }));
    assert.deepEqual(r.degraded, ['hair.webp', 'scalp-m.png', 'skin-m-dark-1024.jpg', 'skin-m-light-1024.jpg']);
    assert.equal(r.closeUps, 'failed');
    assert.ok(r.tri >= 1500 && r.tri <= 2700, `the match level is shown in the close-up (${r.tri} triangles)`);
    assert.ok(r.calls >= 3, 'the athlete is drawn');
    const warnings = ctx.logs.filter((l) => l.startsWith('[warning] [body] '));
    for (const f of ['skin-m-dark-1024.jpg', 'hair.webp']) assert.ok(warnings.some((l) => l.includes(`${f} could not be loaded`) && /HTTP 404/.test(l)), `${f}:\n${ctx.logs.join('\n')}`);
    for (const f of ['skin-m-light-1024.jpg', 'scalp-m.png']) assert.ok(warnings.some((l) => l.includes(`${f} could not be loaded`) && /nothing received for 2 s/.test(l)), `${f}:\n${ctx.logs.join('\n')}`);
    assert.ok(warnings.some((l) => /close-up level could not be loaded.*m-l2\.bin: HTTP 503/.test(l)));
    assert.equal(warnings.length, 5);
    // Nothing else: what is left is the browser's own report of the failed requests.
    const other = ctx.logs.filter((l) => !l.startsWith('[warning] [body] ') && !/^\[http (404|503)\]|^\[error\] Failed to load resource|^\[requestfailed\]/.test(l));
    assert.deepEqual(other, []);
  });
});

test('a geometry file that fails rejects the factory with an Error that names it', { timeout: 240000 }, async () => {
  await viewer('cat=F&id=2&detail=1&quality=medium&ui=0', async (page) => {
    await page.route(/assets\/athletes\/f-l2\.bin/, (route) => route.fulfill({ status: 404, body: 'gone' }));
  }, async (page, ctx) => {
    await page.waitForFunction(() => /Erreur/.test(document.getElementById('info').textContent), null, { timeout: 120000 });
    assert.match(await page.evaluate(() => document.getElementById('info').textContent), /athlete asset .*f-l2\.bin: HTTP 404/);
    assert.ok(ctx.logs.some((l) => /\[pageerror\].*f-l2\.bin: HTTP 404/.test(l)));
    assert.equal(await page.evaluate(() => window.__ready === true), false);
  });
});
