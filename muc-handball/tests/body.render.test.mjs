// Checks the BODY runtime in a real browser (headless Chromium, software WebGL) through the studio
// viewer: the public contract of a body, the draw-call budget, detail levels, disposal, no warnings.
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
    assert.ok(r.tri[2] <= 2700, `detail 2: ${r.tri[2]} triangles`);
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
