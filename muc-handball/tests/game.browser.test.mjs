// The assembled game in a real browser (headless Chromium, software WebGL): whole automatic matches
// without a console message on two quality tiers, the menu flow, the stick against the screen,
// pause on a hidden tab, resize, WebGL context loss, destroy + relaunch, stand-in fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage, waitReady } from '../tools/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LONG = 280000;
const open = (query, fn, size = {}) => withPage({ root, urlPath: `/dev/game.html?${query}`, width: size.width || 480, height: size.height || 270, timeout: LONG }, async (page, ctx) => {
  await waitReady(page, LONG);
  return fn(page, ctx);
});
const info = (page) => page.evaluate(() => window.__game.info());
const state = (page, wanted, timeout = 120000) => page.waitForFunction((w) => w.includes(window.__game.info().state), [].concat(wanted), { timeout });

/** Plays the frozen page forward until the result screen; renders one frame in `every`. */
async function playToResult(page, every) {
  const total = { frames: 0, states: {}, ballLost: 0, playFrames: 0, maxCalls: 0, replays: 0, lookSilhouette: 0 };
  for (let round = 0; round < 80; round++) {
    const r = await page.evaluate((n) => {
      const g = window.__game;
      const out = { frames: 0, states: {}, ballLost: 0, playFrames: 0, maxCalls: 0, replays: 0, lookSilhouette: 0, done: false };
      let was = g.info().state;
      for (let i = 0; i < 400; i++) {
        const f = g.stepFrames(1, i % n === 0);
        out.frames++;
        out.states[f.state] = (out.states[f.state] || 0) + 1;
        if (f.state === 'replay' && was !== 'replay') out.replays++;
        was = f.state;
        if (f.state === 'play' && (f.phase === 'play' || f.phase === 'restart')) { out.playFrames++; if (!f.ball.visible) out.ballLost++; }
        if (f.camera.look !== 'court') out.lookSilhouette++;
        if (f.render.calls > out.maxCalls) out.maxCalls = f.render.calls;
        if (f.state === 'result' && g.internals.resultShown) { out.done = true; break; }
      }
      return out;
    }, every);
    for (const k of ['frames', 'ballLost', 'playFrames', 'replays', 'lookSilhouette']) total[k] += r[k];
    for (const k of Object.keys(r.states)) total.states[k] = (total.states[k] || 0) + r.states[k];
    total.maxCalls = Math.max(total.maxCalls, r.maxCalls);
    if (r.done) return total;
  }
  throw new Error(`the match did not end: ${JSON.stringify(total)}`);
}

for (const [tier, every] of [['low', 24], ['high', 70]]) {
  test(`a whole automatic match on the ${tier} tier: no console message, replays, result, call to action`, { timeout: LONG }, async () => {
    await open(`auto=1&demo=1&quality=${tier}&half=12&freeze=1&seed=2`, async (page, ctx) => {
      const first = await info(page);
      assert.equal(first.state, 'intro');
      assert.equal(first.quality, tier);
      assert.equal(first.render.athletes, 'real');
      assert.equal(first.render.athleteCount, 14);
      const t = await playToResult(page, every);
      const end = await info(page);
      assert.ok(t.states.intro > 200 && t.states.play > 1200, `intro then play (${JSON.stringify(t.states)})`);
      assert.equal(end.phase, 'fullTime');
      const goals = end.score[0] + end.score[1];
      assert.ok(goals > 0 && t.replays >= 1 && t.replays <= goals, `${t.replays} replays for ${goals} goals`);
      assert.equal(t.ballLost, 0, `the ball left the picture on ${t.ballLost} of ${t.playFrames} frames`);
      assert.equal(t.lookSilhouette, 0, 'the gameplay never falls back to the back-lit look');
      assert.ok(t.maxCalls < (tier === 'low' ? 220 : 420), `draw calls ${t.maxCalls}`);
      assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').dataset.screen), 'result');
      // the result screen ignores presses for a moment (a player still hammering the action button)
      await page.waitForFunction(() => !document.querySelector('.mh-menus').classList.contains('is-guarded'), null, { timeout: 20000 });
      await page.evaluate(() => document.querySelector('.mh-menus .mh-b-join').click());
      const joined = await page.evaluate(() => window.__joined);
      assert.deepEqual(joined.score, end.score);
      assert.equal(joined.watched, true);
      // "Rejouer": a second match with new bodies, without growing GPU memory
      const mem1 = end.render;
      await page.evaluate(() => { const b = [...document.querySelectorAll('.mh-menus button.mh-b-ghost')].find((x) => x.offsetParent !== null); b.click(); });
      await state(page, ['intro', 'play']);
      const again = await page.evaluate(() => { window.__game.stepFrames(30); const i = window.__game.info(); return { i, matches: window.__game.internals.matches }; });
      assert.equal(again.matches, 2);
      assert.equal(again.i.score[0] + again.i.score[1], 0);
      assert.ok(again.i.render.geometries <= mem1.geometries + 6, `geometries ${mem1.geometries} -> ${again.i.render.geometries}`);
      assert.ok(again.i.render.textures <= mem1.textures + 6, `textures ${mem1.textures} -> ${again.i.render.textures}`);
      assert.deepEqual(ctx.logs, []);
    });
  });
}

test('menu flow in real time: two clicks start one match, hidden tab pauses, resume, back to the menu', { timeout: LONG }, async () => {
  await open('quality=low&seed=5&governor=0', async (page, ctx) => {
    assert.equal((await info(page)).state, 'menu');
    assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').dataset.screen), 'main');
    await page.evaluate(() => { const b = document.querySelector('.mh-menus .mh-b-primary.mh-b-xl'); b.click(); b.click(); });
    await state(page, ['intro', 'play']);
    assert.equal(await page.evaluate(() => window.__game.internals.matches), 1);
    assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').classList.contains('is-open')), false);
    await page.evaluate(() => window.__game.skip());
    await state(page, ['play']);
    const t0 = (await info(page)).time;
    await page.waitForFunction((t) => window.__game.info().time > t + 0.4, t0, { timeout: 60000 });
    // the tab goes to the background
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    const p1 = await info(page);
    assert.equal(p1.paused, true);
    assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').dataset.screen), 'pause');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(700);
    const p2 = await info(page);
    assert.equal(p2.paused, true, 'coming back does not resume by itself');
    assert.equal(p2.tick, p1.tick, 'nothing moves while paused');
    await page.evaluate(() => document.querySelector('.mh-menus .mh-b-primary.mh-b-xl').click());
    assert.equal((await info(page)).paused, false);
    await page.waitForFunction((t) => window.__game.info().tick > t + 10, p2.tick, { timeout: 60000 });
    // the pause key, then leave the match
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__game.info().paused === true, null, { timeout: 20000 });
    await page.evaluate(() => window.__game.menu());
    const m = await info(page);
    assert.equal(m.state, 'menu');
    assert.equal(m.paused, false);
    assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').dataset.screen), 'main');
    assert.deepEqual(ctx.logs, []);
  });
});

test('the stick follows the screen in a match and in both 7 m roles', { timeout: LONG }, async () => {
  await open('auto=1&quality=low&freeze=1&seed=3&intro=0&t=6', async (page, ctx) => {
    const r = await page.evaluate(() => {
      const g = window.__game;
      const d = g.internals.director;
      // Displacement of the controlled ball carrier along the screen axes (on the ground) of the
      // gameplay camera, while the stick is held in one direction.
      const run = (pad, frames) => {
        let n = 0;
        g.setInput(null);
        while (n++ < 600) { const s = g.snapshot(); if (s.user.id >= 0 && s.ball.holder === s.user.id && ['carry', 'dribble'].includes(s.players[s.user.id].arm)) break; g.stepFrames(1, false); }
        g.setInput(pad);
        let right = 0;
        let up = 0;
        let used = 0;
        for (let i = 0; i < frames; i++) {
          const before = g.snapshot();
          const id = before.user.id;
          const b = { ...d.basis() };
          g.stepFrames(1, false);
          const after = g.snapshot();
          if (id < 0 || after.user.id !== id) continue;
          const dx = after.players[id].x - before.players[id].x;
          const dz = after.players[id].z - before.players[id].z;
          right += dx * b.rx + dz * b.rz;
          up += dx * b.fx + dz * b.fz;
          used++;
        }
        // pass: the next run starts with a fresh carrier (steps and dribble are limited by the rules)
        g.setInput({ sx: 0, sy: 0, a: true, b: false });
        g.stepFrames(4, false);
        g.setInput(null);
        g.stepFrames(20, false);
        return { right, up, used };
      };
      const left = run({ sx: -1, sy: 0, a: false, b: false }, 40);
      const up = run({ sx: 0, sy: -1, a: false, b: false }, 40);
      const right = run({ sx: 1, sy: 0, a: false, b: false }, 40);
      g.setInput(null);
      return { right, up, left };
    });
    assert.ok(r.left.used > 25 && r.left.right < -1 && Math.abs(r.left.up) < -r.left.right, `stick left moves the player to the left of the screen (${JSON.stringify(r.left)})`);
    assert.ok(r.up.used > 25 && r.up.up > 1 && Math.abs(r.up.right) < r.up.up, `stick up moves the player up the screen (${JSON.stringify(r.up)})`);
    assert.ok(r.right.used > 25 && r.right.right > 1 && Math.abs(r.right.up) < r.right.right, `stick right moves the player to the right of the screen (${JSON.stringify(r.right)})`);
    assert.deepEqual(ctx.logs, []);
  });
  await open('auto=1&mode=penalties&quality=low&freeze=1&seed=3', async (page, ctx) => {
    const r = await page.evaluate(() => {
      const g = window.__game;
      const d = g.internals.director;
      const px = (p) => d.project({ x: p.x, y: p.y === undefined ? 1 : p.y, z: p.z }, { x: 0, y: 0, depth: 0 }).x;
      const until = (ctx, max) => { let n = 0; while (g.snapshot().user.context !== ctx && n++ < max) g.stepFrames(1, false); return g.snapshot().user.context === ctx; };
      const out = {};
      // thrower: the reticle goes where the stick points
      out.shooter = until('shooter', 600);
      g.setInput({ sx: 1, sy: -1, a: false, b: false });
      let w = 0;
      while (!g.snapshot().user.aim && w++ < 900) g.stepFrames(1, false); // walks to the line, whistle
      g.stepFrames(12, false);
      let s = g.snapshot();
      out.aimRight = s.user.aim ? px(s.user.aim) - px({ x: -20, y: 1, z: 0 }) : null;
      out.aimHigh = s.user.aim ? s.user.aim.y : null;
      g.setInput({ sx: 1, sy: -1, a: false, b: true });
      g.stepFrames(30, false);
      out.charging = g.snapshot().user.charging;
      g.setInput({ sx: 1, sy: -1, a: false, b: false });
      let f = 0;
      while (g.snapshot().ball.state !== 'flight' && f++ < 120) g.stepFrames(1, false);
      out.thrown = g.snapshot().ball.state === 'flight';
      out.thrownTowards = g.snapshot().ball.vx;
      g.stepFrames(120, false);
      out.scoreAfterThrow = g.snapshot().match.score.slice();
      out.cameraShooter = g.info().camera.z;
      // keeper: stick left + action sends the keeper to the left of the screen
      g.setInput(null);
      out.keeper = until('keeper', 900);
      const id = g.snapshot().user.id;
      let n = 0;
      while (g.snapshot().players[id].stance !== 'gkReady' && n++ < 600) g.stepFrames(1, false); // walks into the goal
      g.stepFrames(40, false);
      out.cameraKeeper = g.info().camera.z;
      const x0 = px(g.snapshot().players[id]);
      n = 0;
      let armed = false;
      while (g.snapshot().ball.state !== 'flight' && n++ < 900) {
        armed = armed || g.snapshot().players.some((p) => p.arm === 'windup');
        g.setInput(armed ? { sx: -1, sy: 0, a: false, b: true } : null);
        g.stepFrames(1, false);
      }
      g.stepFrames(20, false);
      out.keeperMove = px(g.snapshot().players[id]) - x0;
      out.keeperAction = g.snapshot().players[id].arm;
      g.setInput(null);
      g.stepFrames(1, true);
      return out;
    });
    assert.ok(r.shooter && r.keeper, 'both roles come up');
    assert.ok(r.aimRight > 0.02, `aiming right puts the reticle right of the goal centre (${r.aimRight})`);
    assert.ok(r.aimHigh > 1.2, `aiming up aims high (${r.aimHigh})`);
    assert.ok(r.charging && r.thrown && r.thrownTowards < -5, `holding then releasing the action button throws at the goal on the left (${JSON.stringify(r)})`);
    assert.ok(r.keeperMove < -0.01, `the keeper goes to the left of the screen (${r.keeperMove}, ${r.keeperAction})`);
    assert.ok(Math.sign(r.cameraShooter) !== Math.sign(r.cameraKeeper), 'the camera changes side with the role');
    assert.deepEqual(ctx.logs, []);
  });
});

test('resize and rotation keep the picture right; a frozen game redraws', { timeout: LONG }, async () => {
  await open('auto=1&demo=1&quality=low&freeze=1&seed=4&intro=0&t=4', async (page, ctx) => {
    const size = () => page.evaluate(() => {
      const g = window.__game.internals;
      const c = document.querySelector('canvas.mh-canvas');
      return { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, aspect: g.world.pipeline.camera.aspect, frames: g.world.pipeline.renderer.info.render.frame, };
    });
    const a = await size();
    assert.ok(Math.abs(a.aspect - 480 / 270) < 0.01 && a.cw === 480 && a.ch === 270);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => document.querySelector('canvas.mh-canvas').clientWidth === 844, null, { timeout: 20000 });
    await page.waitForTimeout(600);
    const b = await size();
    assert.ok(Math.abs(b.aspect - 844 / 390) < 0.01, `aspect ${b.aspect}`);
    assert.ok(b.w === 844 && b.h === 390, `drawing buffer ${b.w}x${b.h}`);
    assert.ok(b.frames > a.frames, 'redrawn after the resize although frozen');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const c = await size();
    assert.ok(Math.abs(c.aspect - 390 / 844) < 0.01 && c.w === 390);
    await page.setViewportSize({ width: 640, height: 360 });
    await page.waitForTimeout(600);
    const d = await size();
    assert.ok(Math.abs(d.aspect - 640 / 360) < 0.01 && d.w === 640 && d.frames > c.frames);
    assert.deepEqual(ctx.logs, []);
  });
});

test('a lost WebGL context is rebuilt and the match goes on', { timeout: LONG }, async () => {
  await open('auto=1&demo=1&quality=low&freeze=1&seed=4&intro=0&t=5', async (page, ctx) => {
    const before = await info(page);
    await page.evaluate(() => {
      window.__oldCanvas = document.querySelector('canvas.mh-canvas');
      const gl = window.__game.internals.world.pipeline.renderer.getContext();
      gl.getExtension('WEBGL_lose_context').loseContext();
    });
    await page.waitForFunction(() => window.__game.info().lost === true, null, { timeout: 20000 });
    await page.waitForFunction(() => { const g = window.__game; return g.info().lost === false && !!g.internals.world; }, null, { timeout: 120000 });
    const after = await page.evaluate(() => {
      const g = window.__game;
      const canvases = document.querySelectorAll('canvas.mh-canvas');
      const i = g.stepFrames(30);
      return { i, canvases: canvases.length, fresh: canvases[0] !== window.__oldCanvas, glLost: g.internals.world.pipeline.renderer.getContext().isContextLost() };
    });
    assert.equal(after.canvases, 1);
    assert.ok(after.fresh && !after.glLost);
    assert.equal(after.i.state, 'play');
    assert.equal(after.i.render.athleteCount, 14);
    assert.ok(Math.abs(after.i.time - before.time - 0.5) < 0.05, `the match continues where it was (${before.time} -> ${after.i.time})`);
    assert.ok(after.i.render.calls > 50);
    assert.deepEqual(ctx.logs, []);
  });
});

test('destroy frees everything and the game can be launched again', { timeout: LONG }, async () => {
  await open('auto=1&demo=1&quality=low&freeze=1&seed=6&intro=0&t=3', async (page, ctx) => {
    const r = await page.evaluate(async () => {
      const out = {};
      const el = document.getElementById('game');
      const renderer = window.__game.internals.world.pipeline.renderer;
      out.before = { children: el.children.length, geometries: renderer.info.memory.geometries };
      window.__handle.destroy();
      window.__handle.destroy(); // twice is harmless
      out.after = {
        children: el.children.length, game: typeof window.__game, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        styles: el.getAttribute('style') || '', canvases: document.querySelectorAll('canvas').length,
      };
      const { launchGame } = await import('../js/game/main.js');
      const { CLUB } = await import('../js/config.js');
      // close during the launch: destroy as soon as the promise resolves
      const h1 = await launchGame(el, { club: CLUB, quality: 'low', debug: { seed: 7, preload: false } });
      h1.destroy();
      out.mid = { children: el.children.length, game: typeof window.__game };
      // close while a match is loading: nothing may come back to life afterwards
      const h3 = await launchGame(el, { club: CLUB, quality: 'low', debug: { seed: 9, preload: false } });
      document.querySelector('.mh-menus .mh-b-primary.mh-b-xl').click();
      out.loading = window.__game.info().state;
      h3.destroy();
      await new Promise((r) => { setTimeout(r, 2500); });
      out.afterLoading = { children: el.children.length, game: typeof window.__game, canvases: document.querySelectorAll('canvas').length };
      const h2 = await launchGame(el, { club: CLUB, quality: 'low', autostart: { mode: 'penalties', category: 'M' }, debug: { seed: 8, freeze: true } });
      const i = window.__game.stepFrames(120);
      out.second = { state: i.state, time: i.time, athletes: i.render.athleteCount, ctx: i.context, canvases: document.querySelectorAll('canvas').length };
      h2.destroy();
      out.end = { children: el.children.length, game: typeof window.__game };
      return out;
    });
    assert.ok(r.before.children >= 3);
    assert.deepEqual([r.after.children, r.after.game, r.after.canvases], [0, 'undefined', 0]);
    assert.ok(r.after.geometries <= 2 && r.after.textures <= 2, `GPU objects left: ${r.after.geometries} geometries, ${r.after.textures} textures`);
    assert.deepEqual([r.mid.children, r.mid.game], [0, 'undefined']);
    assert.equal(r.loading, 'loading');
    assert.deepEqual([r.afterLoading.children, r.afterLoading.game, r.afterLoading.canvases], [0, 'undefined', 0]);
    assert.deepEqual([r.second.state, r.second.athletes, r.second.canvases], ['play', 14, 1]);
    assert.ok(Math.abs(r.second.time - 2) < 0.01);
    assert.deepEqual([r.end.children, r.end.game], [0, 'undefined']);
    assert.deepEqual(ctx.logs, []);
  });
});

test('stand-in figures on request, and as a fallback when the real athletes fail', { timeout: LONG }, async () => {
  await open('auto=1&demo=1&quality=low&freeze=1&seed=4&intro=0&t=2&athletes=standin', async (page, ctx) => {
    const i = await page.evaluate(() => window.__game.stepFrames(60));
    assert.equal(i.render.athletes, 'standin');
    assert.equal(i.render.athleteCount, 14);
    assert.deepEqual(ctx.logs, []);
  });
  await withPage({ root, urlPath: '/css/game.css', width: 480, height: 270, timeout: LONG }, async (page, ctx) => {
    await page.route('**/render/athlete/index.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: 'export async function createAthleteFactory() { throw new Error("broken on purpose"); }',
    }));
    await page.goto(`${ctx.server.url}/dev/game.html?auto=1&demo=1&quality=low&freeze=1&seed=4&intro=0&t=2`);
    await waitReady(page, LONG);
    const i = await page.evaluate(() => window.__game.stepFrames(60));
    assert.equal(i.render.athletes, 'standin');
    assert.match(i.render.fallbackReason, /broken on purpose/);
    assert.equal(i.state, 'play');
    assert.equal(ctx.logs.length, 1, ctx.logs.join('\n'));
    assert.match(ctx.logs[0], /\[warning\].*stand-ins/);
  });
});
