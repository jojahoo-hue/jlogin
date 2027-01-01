// The assembled game in a real browser (headless Chromium, software WebGL): whole automatic matches
// without a console message on two quality tiers, the menu flow, the stick against the screen,
// pause on a hidden tab, resize, WebGL context loss, destroy + relaunch, stand-in fallback; and what
// goes wrong around a match: files that fail or stall, a rebuild overtaken by the visitor, a restart
// in the middle of a replay; the fullscreen request of a phone; the detailed bodies of close-ups.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withPage, waitReady } from '../tools/browser.mjs';
import { createSession } from '../js/game/session.js';
import { EVT } from '../js/game/sim/contracts.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LONG = 280000;
const open = (query, fn, size = {}) => withPage({ root, urlPath: `/dev/game.html?${query}`, width: size.width || 480, height: size.height || 270, timeout: LONG }, async (page, ctx) => {
  await waitReady(page, LONG);
  return fn(page, ctx);
});
const info = (page) => page.evaluate(() => window.__game.info());
const state = (page, wanted, timeout = 120000) => page.waitForFunction((w) => w.includes(window.__game.info().state), [].concat(wanted), { timeout });

/**
 * Plays an automatic match in Node, as the page will play it: same seed, same inputs, same match.
 * The tests that need goals choose their seed with it, so that a change of the simulation's tuning
 * moves them to another seed instead of turning them red.
 */
function foresee(seed, halfSeconds) {
  const s = createSession({ mode: 'match', category: 'F', difficulty: 'easy', halfSeconds, seed, demo: true });
  const goals = [0, 0];
  let replays = 0;
  let firstReplay = -1;
  let tick = 0;
  while (!s.finished && tick < 60 * (halfSeconds * 2 + 240)) {
    for (const e of s.step(null)) if (e.type === EVT.GOAL) goals[e.team]++;
    tick++;
    if (s.takeReplay()) { replays++; if (firstReplay < 0) firstReplay = tick; }
  }
  return { seed, goals, replays, firstReplay, finished: s.finished };
}

/** The first seed whose automatic match satisfies `wanted` (an error that says so when there is none). */
function seedWith(halfSeconds, wanted, what, upTo = 60) {
  for (let seed = 1; seed <= upTo; seed++) {
    const f = foresee(seed, halfSeconds);
    if (f.finished && wanted(f)) return f;
  }
  throw new Error(`no automatic match of 2 x ${halfSeconds} s with ${what} among the seeds 1 to ${upTo}: the simulation has changed too much for this test`);
}

/** Plays the frozen page forward until the result screen; renders one frame in `every`. */
async function playToResult(page, every) {
  const total = { frames: 0, states: {}, ballLost: 0, playFrames: 0, maxCalls: 0, replays: 0, lookSilhouette: 0, replayFrames: 0, replayLost: 0, wrongCamera: 0, hidden: 0, seats: [] };
  for (let round = 0; round < 80; round++) {
    const r = await page.evaluate((n) => {
      const g = window.__game;
      const out = { frames: 0, states: {}, ballLost: 0, playFrames: 0, maxCalls: 0, replays: 0, lookSilhouette: 0, replayFrames: 0, replayLost: 0, wrongCamera: 0, hidden: 0, seats: [], done: false };
      let was = g.info().state;
      for (let i = 0; i < 400; i++) {
        const f = g.stepFrames(1, i % n === 0);
        out.frames++;
        out.states[f.state] = (out.states[f.state] || 0) + 1;
        if (f.state === 'replay' && was !== 'replay') {
          out.replays++;
          out.seats.push(f.replay.camera);
          // what the seat was chosen on: the share of the pictures before the release that hide the shooter
          out.hidden = Math.max(out.hidden, f.replay.view ? f.replay.view.hiddenShare : 1);
        }
        was = f.state;
        // a replay shows the ball from its first frame to its last, and only a replay is seen from a replay seat
        if (f.state === 'replay') { out.replayFrames++; if (!f.ball.visible || f.camera.mode !== 'replay') out.replayLost++; } else if (f.camera.mode === 'replay') out.wrongCamera++;
        if (f.state === 'play' && (f.phase === 'play' || f.phase === 'restart')) { out.playFrames++; if (!f.ball.visible) out.ballLost++; }
        if (f.camera.look !== 'court') out.lookSilhouette++;
        if (f.render.calls > out.maxCalls) out.maxCalls = f.render.calls;
        if (f.state === 'result' && g.internals.resultShown) { out.done = true; break; }
      }
      return out;
    }, every);
    for (const k of ['frames', 'ballLost', 'playFrames', 'replays', 'lookSilhouette', 'replayFrames', 'replayLost', 'wrongCamera']) total[k] += r[k];
    total.hidden = Math.max(total.hidden, r.hidden);
    total.seats.push(...r.seats);
    for (const k of Object.keys(r.states)) total.states[k] = (total.states[k] || 0) + r.states[k];
    total.maxCalls = Math.max(total.maxCalls, r.maxCalls);
    if (r.done) return total;
  }
  throw new Error(`the match did not end: ${JSON.stringify(total)}`);
}

for (const [tier, every] of [['low', 24], ['high', 70]]) {
  test(`a whole automatic match on the ${tier} tier: no console message, replays, result, call to action`, { timeout: LONG }, async () => {
    // A match in which both teams score and a goal is replayed (4 seeds in 12 have no goal at all in 2 x 12 s).
    const seen = seedWith(12, (f) => f.goals[0] > 0 && f.goals[1] > 0 && f.replays >= 1, 'a goal for each team and a replay');
    await open(`auto=1&demo=1&quality=${tier}&half=12&freeze=1&seed=${seen.seed}`, async (page, ctx) => {
      const first = await info(page);
      assert.equal(first.state, 'intro');
      assert.equal(first.quality, tier);
      assert.equal(first.render.athletes, 'real');
      assert.equal(first.render.athleteCount, 14);
      const t = await playToResult(page, every);
      const end = await info(page);
      assert.ok(t.states.intro > 200 && t.states.play > 1200, `intro then play (${JSON.stringify(t.states)})`);
      assert.equal(end.phase, 'fullTime');
      assert.deepEqual(end.score, seen.goals, `the match played in the page is the one foreseen in Node (seed ${seen.seed})`);
      const goals = end.score[0] + end.score[1];
      assert.ok(goals > 0 && t.replays >= 1 && t.replays <= goals, `${t.replays} replays for ${goals} goals`);
      assert.equal(t.replays, seen.replays, 'every goal that was due a replay got one');
      assert.equal(t.ballLost, 0, `the ball left the picture on ${t.ballLost} of ${t.playFrames} frames`);
      assert.ok(t.replayFrames > 150, `replay frames (${t.replayFrames})`);
      assert.equal(t.replayLost, 0, `a replay was without the ball, or not yet on its own camera, on ${t.replayLost} of ${t.replayFrames} frames`);
      assert.equal(t.wrongCamera, 0, `the live scene was drawn from a replay seat on ${t.wrongCamera} frames`);
      assert.ok(t.hidden <= 0.3, `replay seats ${t.seats.join(', ')}: chosen on the whole replay, the shooter in view (${(t.hidden * 100).toFixed(0)} % hidden at worst)`);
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

test('touch controls in the real game: on every frame from the intro to the result card a control is on screen only while it does something', { timeout: LONG }, async () => {
  // A match played by a bot in the visitor's place, in which the visitor's team scores (a replay) before half-time.
  const { BOTS } = await import('../js/game/sim/testkit.js');
  let seed = 0;
  for (let k = 1; k <= 40 && !seed; k++) {
    const s = createSession({ mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 15, seed: k }, { bot: BOTS.casual(k) });
    let replays = 0;
    for (let tick = 0; !s.finished && tick < 60 * 200; tick++) { s.step(s.inputFromBot()); if (s.takeReplay()) replays++; }
    if (s.finished && replays >= 1) seed = k;
  }
  assert.ok(seed, 'a bot match of 2 x 15 s with a replay among the seeds 1 to 40');
  for (const [width, height] of [[844, 390], [667, 375]]) {
    await open(`auto=1&bot=casual&half=15&seed=${seed}&quality=low&freeze=1&touch=1&governor=0`, async (page, ctx) => {
      // The frames below are stepped without wall-clock time passing: a fade would never be seen to end.
      await page.addStyleTag({ content: '.mh-controls *{transition:none!important}' });
      const r = await page.evaluate(() => {
        const g = window.__game;
        const G = g.internals;
        const q = (sel) => document.querySelector(sel);
        const shown = (node) => {
          for (let n = node; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.02) return false; }
          const b = node.getBoundingClientRect();
          return b.width > 4 && b.height > 4;
        };
        const out = { frames: 0, bad: {}, seen: {}, ended: false };
        const note = (k, where) => { (out.bad[k] = out.bad[k] || { frames: 0, first: where }).frames++; };
        for (let i = 0; i < 9000 && !out.ended; i++) {
          const f = g.stepFrames(1, false);
          out.frames++;
          const stick = shown(q('.mh-stick'));
          const a = shown(q('.mh-btn-a'));
          const b = shown(q('.mh-btn-b'));
          const skip = shown(q('.mh-skip'));
          const menu = !!q('.mh-menus.is-open');
          const flyOver = f.state === 'intro' && !G.introLive;
          const live = (f.state === 'play' || (f.state === 'intro' && G.introLive)) && (f.phase === 'play' || f.phase === 'restart');
          const useful = live && f.context !== 'none' && !menu;
          const where = `frame ${out.frames}, ${f.state}/${f.phase}/${f.context}, t = ${f.time.toFixed(2)} s`;
          if (stick && !useful) note('the stick is drawn with nobody to steer', where);
          if (!stick && useful) note('no stick in play', where);
          if ((a || b) && !useful) note('an action button is drawn with nothing to do', where);
          if ((a && !q('.mh-btn-a .mh-btn-l').textContent) || (b && !q('.mh-btn-b .mh-btn-l').textContent)) note('a blank button', where);
          if (useful && !b) note('no main button in play', where);
          if ((flyOver || f.state === 'replay') && !menu && !skip) note('nothing to skip with', where);
          if (!(flyOver || f.state === 'replay') && skip) note('"Passer" with nothing to skip', where);
          if ((f.state === 'intro' || f.state === 'play' || f.state === 'replay') && !menu && !shown(q('.mh-pause'))) note('no pause button', where);
          const what = flyOver ? 'flyOver' : f.state === 'replay' ? 'replay' : f.state === 'result' ? (menu ? 'card' : 'fade') : useful ? f.context : f.phase;
          out.seen[what] = (out.seen[what] || 0) + 1;
          if (f.state === 'result' && menu && G.stateTime > 4) out.ended = true;
        }
        return out;
      });
      assert.ok(r.ended, `the match reached its result card (${r.frames} frames)`);
      for (const k of ['flyOver', 'attack', 'defence', 'goal', 'replay', 'halfTime', 'fade', 'card']) assert.ok(r.seen[k] > 10, `${width}x${height}: the match went through "${k}" (${JSON.stringify(r.seen)})`);
      assert.deepEqual(r.bad, {}, `${width}x${height}, seed ${seed}`);
      assert.deepEqual(ctx.logs, []);
    }, { width, height });
  }
});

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
      // gameplay camera, while the stick is held in one direction. Only the ticks in which the
      // visitor's player carries the ball in open play count: what the rules or a whistle do to a
      // player is not the stick.
      const pass = () => {
        g.setInput({ sx: 0, sy: 0, a: true, b: false });
        g.stepFrames(4, false);
        g.setInput(null);
        g.stepFrames(20, false);
      };
      const attempt = (pad, frames) => {
        let n = 0;
        let found = false;
        g.setInput(null);
        while (n++ < 600) { const s = g.snapshot(); if (s.user.id >= 0 && s.ball.holder === s.user.id && ['carry', 'dribble'].includes(s.players[s.user.id].arm)) { found = true; break; } g.stepFrames(1, false); }
        if (!found) return null;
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
          if (id < 0 || after.user.id !== id || before.ball.holder !== id || before.match.phase !== 'play') continue;
          const dx = after.players[id].x - before.players[id].x;
          const dz = after.players[id].z - before.players[id].z;
          right += dx * b.rx + dz * b.rz;
          up += dx * b.fx + dz * b.fz;
          used++;
        }
        // pass: the next attempt starts with a fresh carrier (steps and dribble are limited by the rules)
        pass();
        return { right, up, used };
      };
      // A possession can be cut short (a tackle, the three steps already taken, a whistle): up to
      // six possessions are tried for a run in which the carrier really moved. The direction of
      // that run is what is judged; a dead or mirrored stick fails whatever the possession.
      const run = (pad, frames) => {
        let best = null;
        for (let k = 0; k < 6; k++) {
          const m = attempt(pad, frames);
          if (!m) continue;
          if (!best || Math.hypot(m.right, m.up) > Math.hypot(best.right, best.up)) best = m;
          if (m.used > 25 && Math.hypot(m.right, m.up) > 1.2) break;
        }
        return best || { right: 0, up: 0, used: 0 };
      };
      pass(); // the ball held since the fast-forward is an old possession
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

/** The window has its new size and the game has been told (ResizeObserver, then a frame). */
async function resized(page, w, h) {
  await page.waitForFunction(([ww, hh]) => innerWidth === ww && innerHeight === hh, [w, h], { timeout: 20000 });
  await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
}

test('result screen: a winner stands beside the invitation card, on a phone and on a desktop', { timeout: LONG }, async () => {
  const seen = seedWith(12, (f) => f.goals[0] !== f.goals[1], 'a winner');
  await open(`auto=1&demo=1&quality=low&half=12&freeze=1&intro=0&seed=${seen.seed}`, async (page, ctx) => {
    const measure = (frames) => page.evaluate((n) => {
      const g = window.__game;
      const G = g.internals;
      g.stepFrames(n, false);
      g.stepFrames(1);
      const s = g.snapshot();
      const W = innerWidth;
      const H = innerHeight;
      const edge = (sel, side) => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect()[side] : null; };
      const px = (p, y) => { const o = G.director.project({ x: p.x, y, z: p.z }, { x: 0, y: 0, depth: 0 }); return { x: ((o.x + 1) / 2) * W, y: ((1 - o.y) / 2) * H, depth: o.depth }; };
      const star = G.resultStar;
      const p = star >= 0 ? s.players[star] : null;
      return {
        W, H, star, frame: G.resultFrame || null, score: s.match.score, fov: g.info().camera.fov, screen: document.querySelector('.mh-menus').dataset.screen,
        card: edge('.mh-res-right', 'left'), text: edge('.mh-res-stats', 'right') || edge('.mh-res-score', 'left'),
        body: p && px(p, 0.95), head: p && px(p, 1.8), feet: p && px(p, 0),
      };
    }, frames);
    const ended = await page.evaluate(() => { const g = window.__game; let n = 0; while (!(g.info().state === 'result' && g.internals.resultShown) && n++ < 60 * 200) { g.stepFrames(1, false); if (g.info().state === 'replay') g.skip(); } return g.info(); });
    assert.equal(ended.state, 'result');
    assert.deepEqual(ended.score, seen.goals);
    const winner = seen.goals[1] > seen.goals[0] ? 8 : 1;
    for (const [w, h] of [[844, 390], [1280, 720]]) {
      await page.setViewportSize({ width: w, height: h });
      await resized(page, w, h);
      const r = await measure(300);
      const where = `${w}x${h}: ${JSON.stringify(r)}`;
      assert.equal(r.screen, 'result');
      assert.ok(r.star >= winner && r.star < winner + 6, `a court player of the winning team is shown (${where})`);
      assert.ok(r.frame && r.card > w * 0.4, `the room beside the card was measured (${where})`);
      assert.ok(r.body.depth > 2 && r.body.x > r.text && r.body.x < r.card - w * 0.03, `the winner stands between the text and the card (${where})`);
      assert.ok(r.head.y > h * 0.04 && r.feet.y < h * 0.98, `from head to feet in the picture (${where})`);
      const share = (r.feet.y - r.head.y) / h;
      assert.ok(share > 0.3 && share < 0.56, `large enough to be a person: ${(share * 100).toFixed(0)} % of the height (${where})`);
    }
    // a narrow window shows the result in one column over the whole picture: the group stays in the middle
    await page.setViewportSize({ width: 480, height: 270 });
    await resized(page, 480, 270);
    const narrow = await measure(200);
    assert.equal(narrow.frame, null, JSON.stringify(narrow));
    assert.ok(narrow.fov >= 29.5 && narrow.fov <= 34.5, `the wide lens on the group comes back (${narrow.fov})`);
    assert.deepEqual(ctx.logs, []);
  });
});

test('stand-in figures on request, and as a fallback when the real athletes fail', { timeout: LONG }, async () => {
  await open('auto=1&demo=1&quality=low&freeze=1&seed=4&intro=0&t=2&athletes=standin', async (page, ctx) => {
    const i = await page.evaluate(() => window.__game.stepFrames(60));
    assert.equal(i.render.athletes, 'standin');
    assert.equal(i.render.athleteCount, 14);
    // The stand-ins are lit like the real athletes: every material of theirs takes the light of the place.
    const lit = await page.evaluate(async () => {
      const { syncPlaceLight } = await import('/js/game/render/athlete/body/placelight.js');
      const world = window.__game.internals.world;
      const seen = new Set();
      let without = 0;
      for (const a of world.athletes) a.object3d.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) { if (!seen.has(m)) { seen.add(m); if (m.onBeforeRender !== syncPlaceLight) without++; } } });
      return { materials: seen.size, without, rig: !!world.pipeline.scene.userData.athleteLight };
    });
    assert.ok(lit.rig && lit.materials >= 3, JSON.stringify(lit));
    assert.equal(lit.without, 0, `${lit.without} of ${lit.materials} stand-in materials keep the flat ambient`);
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

// ---- what goes wrong around a match, and the comforts of a phone -------------------------------
/** Like `open`, with routes and init scripts installed before the game page loads. */
const prepared = (setup, query, fn, size = {}) => withPage({ root, urlPath: '/css/game.css', width: size.width || 480, height: size.height || 270, timeout: LONG }, async (page, ctx) => {
  await setup(page, ctx);
  ctx.logs.length = 0;
  await page.goto(`${ctx.server.url}/dev/game.html?${query}`, { waitUntil: size.waitUntil || 'load' });
  await waitReady(page, LONG);
  return fn(page, ctx);
});
const press = (page, label) => page.evaluate((src) => {
  const b = [...document.querySelectorAll('.mh-menus button')].find((x) => new RegExp(src, 'i').test(x.textContent.trim()) && x.offsetParent !== null);
  if (!b) throw new Error(`no button "${src}" among: ${[...document.querySelectorAll('.mh-menus button')].filter((x) => x.offsetParent !== null).map((x) => x.textContent.trim()).join(' | ')}`);
  b.click();
}, label);
const around = (page) => page.evaluate(() => {
  const shown = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none'; };
  const text = (sel) => { const e = document.querySelector(sel); return e ? e.textContent : ''; };
  const percent = /(\d+)\s*%/.exec(document.querySelector('.mh-menus').textContent || '');
  return {
    state: window.__game.info().state, screen: document.querySelector('.mh-menus').dataset.screen || '',
    message: shown('.mh-notice') ? text('.mh-notice') : '', back: shown('.mh-notice-back') ? text('.mh-notice-back') : '',
    tag: shown('.mh-notice-tag') ? text('.mh-notice-tag') : '', percent: percent ? Number(percent[1]) : -1,
  };
});

test('a phone goes fullscreen and landscape on "Jouer"; a browser without these stays silent', { timeout: LONG }, async () => {
  const stub = (kind) => async (page) => {
    await page.addInitScript((k) => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : real(q));
      window.__calls = [];
      if (k === 'none') {
        delete Element.prototype.requestFullscreen;
        delete Element.prototype.webkitRequestFullscreen;
        Object.defineProperty(screen, 'orientation', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
        return;
      }
      let full = null;
      Element.prototype.requestFullscreen = function request() { window.__calls.push(`fullscreen:${this.id}`); if (k === 'refused') return Promise.reject(new TypeError('refused')); full = this; return Promise.resolve(); };
      Object.defineProperty(Document.prototype, 'fullscreenElement', { get() { return full; }, configurable: true });
      Document.prototype.exitFullscreen = function exit() { window.__calls.push('exitFullscreen'); full = null; return Promise.resolve(); };
      screen.orientation.lock = (v) => { window.__calls.push(`lock:${v}`); return k === 'refused' ? Promise.reject(new DOMException('no', 'NotSupportedError')) : Promise.resolve(); };
      screen.orientation.unlock = () => { window.__calls.push('unlock'); };
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request(type) {
        window.__calls.push(`wake:${type}`);
        return k === 'refused' ? Promise.reject(new DOMException('no', 'NotAllowedError')) : Promise.resolve({ release() { window.__calls.push('wakeRelease'); return Promise.resolve(); }, addEventListener() {} });
      } } });
    }, kind);
  };
  for (const kind of ['granted', 'refused', 'none']) {
    await prepared(stub(kind), 'quality=low&seed=3&intro=0&governor=0', async (page, ctx) => {
      assert.deepEqual(await page.evaluate(() => window.__calls), [], 'nothing is asked before the visitor presses');
      await press(page, '^jouer');
      await state(page, ['play']);
      await page.waitForTimeout(200);
      const calls = await page.evaluate(() => window.__calls);
      if (kind === 'granted') assert.deepEqual(calls, ['fullscreen:game', 'lock:landscape', 'wake:screen'], 'fullscreen, then landscape, and the screen stays on');
      if (kind === 'refused') assert.deepEqual(calls, ['fullscreen:game', 'wake:screen'], 'a refusal is the end of it');
      if (kind === 'none') assert.deepEqual(calls, []);
      await page.evaluate(() => window.__game.menu());
      if (kind === 'granted') assert.ok((await page.evaluate(() => window.__calls)).includes('wakeRelease'), 'the screen may sleep again in the menu');
      assert.deepEqual(ctx.logs, [], `${kind}: silent`);
    });
  }
});

test('a body file that fails to load: back to the menu with a message, and the next press works', { timeout: LONG }, async () => {
  let broken = true;
  await prepared(async (page) => {
    await page.route(/assets\/athletes\/[fm]-l\d\.bin/, (route) => (broken ? route.fulfill({ status: 404, body: 'gone' }) : route.continue()));
  }, 'quality=low&seed=3&intro=0&governor=0&preload=0', async (page, ctx) => {
    await press(page, '^jouer');
    await page.waitForFunction(() => { const e = document.querySelector('.mh-notice'); return e && getComputedStyle(e).display !== 'none'; }, null, { timeout: 60000 });
    const failed = await around(page);
    assert.equal(failed.state, 'menu');
    assert.equal(failed.screen, 'main');
    assert.match(failed.message, /chargement a échoué.*réessaie/i);
    assert.ok(ctx.logs.some((l) => /\[error\] \[game\] the match could not start: .*f-l\d\.bin: HTTP 404/.test(l)), `the console names the file:\n${ctx.logs.join('\n')}`);
    broken = false;
    await press(page, '^jouer');
    await state(page, ['play']);
    const ok = await around(page);
    assert.equal(ok.message, '', 'the message goes with the next try');
    assert.equal((await info(page)).render.athleteCount, 14);
  });
});

test('a download that stalls: the bar says what has arrived, "Retour" leads out and stops the downloads, and the wait has an end', { timeout: LONG }, async () => {
  let stalled = true;
  const held = [];
  const arrived = new Map(); // body files received in full, with their size
  const heldBytes = statSync(path.join(root, 'assets/athletes/f-l3.bin')).size;
  await prepared(async (page) => {
    await page.route(/assets\/athletes\/[fm]-l\d\.bin/, (route) => { if (stalled) held.push(route); else route.continue(); });
    page.on('response', (r) => { const m = /assets\/athletes\/([^/?]+)/.exec(r.url()); if (m && r.status() === 200) arrived.set(m[1], statSync(path.join(root, 'assets/athletes', m[1])).size); });
  }, 'quality=low&seed=3&intro=0&governor=0&preload=0&stall=5000', async (page, ctx) => {
    // One download is given up per load that the visitor or the game abandons: the file that was held, and no other.
    const given = () => ctx.logs.filter((l) => /^\[requestfailed\] \S+\/assets\/athletes\/f-l3\.bin net::ERR_ABORTED$/.test(l)).length;
    const givenUp = async (n, what) => {
      for (let i = 0; i < 50 && given() < n; i++) await page.waitForTimeout(100);
      assert.equal(given(), n, `${what}: its download is aborted (${ctx.logs.join(' | ')})`);
    };
    await press(page, '^jouer');
    await page.waitForTimeout(600);
    const early = await around(page);
    assert.equal(early.state, 'loading');
    assert.equal(early.back, '', 'no button for a loading that lasts a moment');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.mh-notice-back')).display !== 'none', null, { timeout: 20000 });
    for (let i = 0; i < 50 && held.length < 1; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(1200); // everything that is not held has arrived
    const later = await around(page);
    assert.match(later.back, /retour/i);
    // The bar follows the bytes: 10 % at the start, a third of the rest of its first 85 % for the body files.
    const got = [...arrived.values()].reduce((a, b) => a + b, 0);
    assert.ok(arrived.size >= 5 && !arrived.has('f-l3.bin') && got > 100000, `the other body files are in (${[...arrived.keys()].join(', ')})`);
    const expected = 100 * (0.1 + 0.75 * 0.33 * (got / (got + heldBytes)));
    assert.ok(Math.abs(later.percent - expected) <= 1.01, `the bar shows the bytes received: ${later.percent} % for ${got} of ${got + heldBytes} bytes (${expected.toFixed(1)} % expected, ${early.percent} % before)`);
    await page.waitForTimeout(1500);
    assert.equal((await around(page)).percent, later.percent, 'while nothing arrives the bar does not pretend');
    await page.click('.mh-notice-back');
    const left = await around(page);
    assert.equal(left.state, 'menu');
    assert.equal(left.back, '');
    assert.equal(left.message, '', 'leaving is not a failure');
    await givenUp(1, '"Retour"');
    // The visitor tries again and waits this time: the wait ends by itself.
    await press(page, '^jouer');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.mh-notice')).display !== 'none', null, { timeout: 40000 });
    const gaveUp = await around(page);
    assert.equal(gaveUp.state, 'menu');
    assert.match(gaveUp.message, /chargement a échoué/i);
    await givenUp(2, 'the wait that ended');
    // Escape leaves a loading match too.
    await press(page, '^jouer');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.mh-notice-back')).display !== 'none', null, { timeout: 20000 });
    for (let i = 0; i < 50 && held.length < 3; i++) await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    assert.equal((await around(page)).state, 'menu');
    await givenUp(3, 'Escape');
    assert.equal(held.length, 3, 'one request per try, none behind the menu');
    // The network is back.
    stalled = false;
    for (const route of held.splice(0)) route.continue().catch(() => {});
    await press(page, '^jouer');
    await state(page, ['play']);
    assert.equal((await info(page)).render.athleteCount, 14);
    // Nothing else was said: three downloads given up with their loads, and the wait that ended by itself.
    assert.deepEqual(ctx.logs.filter((l) => !/^\[requestfailed\] \S+\/assets\/athletes\/f-l3\.bin net::ERR_ABORTED$/.test(l)), ['[error] [game] the match could not start: nothing arrived for 5 s']);
    assert.equal(given(), 3);
  });
});

test('a team that is abandoned is not downloaded for nothing: "Retour" and a change of team stop its files, a tap brings the chosen team', { timeout: LONG }, async (t) => {
  // What the network did, in the order the browser reported it: { kind: 'asked' | 'received' | 'failed' | 'mark', url, error }.
  // The test reads this record, not the clock: how many files are in flight when the visitor leaves
  // depends on how busy the machine is, and every one of them must be stopped, however many.
  const net = [];
  const held = [];
  const team = /\/assets\/athletes\//; // everything of the bodies, both teams
  const women = /\/assets\/athletes\/(f-[^/]*\.bin|scalp-f\.png|skin-f-[^/]*|manifest-f\.json)(\?|$)/; // what only the women's team needs
  const body = /assets\/athletes\/f-l\d\.bin/;
  await prepared(async (page) => {
    await page.route(body, (route) => { held.push(route); }); // the women's bodies never arrive
    page.on('request', (r) => net.push({ kind: 'asked', url: r.url() }));
    page.on('requestfinished', (r) => net.push({ kind: 'received', url: r.url() }));
    page.on('requestfailed', (r) => net.push({ kind: 'failed', url: r.url(), error: (r.failure() || {}).errorText || '' }));
  }, 'quality=low&seed=3&intro=0&governor=0', async (page, ctx) => {
    const name = (e) => `${e.kind} ${e.url.replace(/^.*\/assets\/athletes\//, '')}${e.error ? ` ${e.error}` : ''}`;
    const mark = (what) => { net.push({ kind: 'mark', url: what }); return net.length - 1; };
    const stops = () => net.map((e, i) => (e.kind === 'failed' && body.test(e.url) && e.error === 'net::ERR_ABORTED' ? i : -1)).filter((i) => i >= 0);
    const asked = async (n, what) => {
      for (let i = 0; i < 300 && held.length < n; i++) await page.waitForTimeout(100);
      assert.equal(held.length, n, what);
    };
    /** Waits until the browser reports the nth held body as stopped; its place in the record is where the team was left. */
    const givenUp = async (n, what) => {
      for (let i = 0; i < 300 && stops().length < n; i++) await page.waitForTimeout(100);
      assert.equal(stops().length, n, `${what} (${net.map(name).join(' | ')})`);
      return stops()[n - 1];
    };
    /**
     * The women's team was left at `from` of the record (the moment its held body is reported stopped):
     * up to `to`, no file of that team is asked for and none arrives, and every file of it that was on
     * its way is stopped, however many they were. `nothing`: no file of any team is asked for at all.
     * Returns how many of its files had been stopped by then (the held body is one of them).
     */
    const left = (from, to, what, nothing = false) => {
      const after = net.slice(from + 1, to);
      const askedFor = after.filter((e) => e.kind === 'asked' && (nothing ? team : women).test(e.url));
      assert.deepEqual(askedFor.map(name), [], `${what}: asked for after the team was left`);
      assert.deepEqual(after.filter((e) => e.kind === 'received' && women.test(e.url)).map(name), [], `${what}: received after the team was left`);
      // Each request of the women's team made before: it arrived before the team was left, or it was stopped.
      const open = new Map();
      let stoppedFiles = 0;
      net.slice(0, to).forEach((e, i) => {
        if (e.kind === 'mark' || !women.test(e.url)) return;
        if (e.kind === 'asked') { if (i < from) open.set(e.url, (open.get(e.url) || 0) + 1); return; }
        if (!open.get(e.url)) return;
        if (e.kind === 'received') assert.ok(i < from, `${what}: ${name(e)} arrived after the team was left`);
        else { assert.equal(e.error, 'net::ERR_ABORTED', `${what}: ${name(e)}`); stoppedFiles++; }
        open.set(e.url, open.get(e.url) - 1);
      });
      const pending = [...open].filter(([, n]) => n > 0).map(([url]) => url.replace(/^.*\//, ''));
      assert.deepEqual(pending, [], `${what}: still on their way after the team was left`);
      return stoppedFiles;
    };
    await asked(1, 'the team shown as chosen is on its way behind the menu');
    // The visitor plays, finds the wait long and goes back: the download stops, and nothing starts behind the menu.
    await press(page, '^jouer');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.mh-notice-back')).display !== 'none', null, { timeout: 60000 });
    assert.equal(held.length, 1, 'the match waits for the download that the menu began');
    await page.click('.mh-notice-back');
    const first = await givenUp(1, '"Retour" aborts the download');
    await page.waitForTimeout(2000);
    assert.equal(held.length, 1, 'nothing is fetched in the menu after "Retour"');
    const tap = mark('a tap in the menu');
    const stopped = [left(first, tap, 'after "Retour"', true)];
    // A tap on the menu is a visitor who goes on: the team shown as chosen is fetched again.
    await press(page, '^féminine');
    await asked(2, 'a tap in the menu brings the chosen team');
    // The other team: the women's download stops, the men come.
    await press(page, '^masculine');
    await page.waitForFunction(() => window.__game.info().render.athleteCount === 14 && window.__game.internals.world.athleteKey.startsWith('M:'), null, { timeout: 120000 });
    const second = await givenUp(2, 'the download of the team that was left is aborted');
    await press(page, '^jouer');
    await state(page, ['play']);
    await page.waitForTimeout(500);
    stopped.push(left(second, mark('the match is on'), 'after the change of team'));
    assert.equal(net.filter((e) => e.kind === 'received' && body.test(e.url)).length, 0, 'no body of the women was received');
    assert.equal(held.length, 2, 'nor asked for again (their close-up level included)');
    assert.equal(stops().length, 2);
    // Nothing else went wrong: the only lines of the console are the files of the bodies that were stopped.
    const aborted = /^\[requestfailed\] \S+\/assets\/athletes\/\S+ net::ERR_ABORTED$/;
    assert.deepEqual(ctx.logs.filter((l) => !aborted.test(l)), []);
    assert.equal(ctx.logs.length, net.filter((e) => e.kind === 'failed').length, 'every line of the console is one of the stopped files');
    assert.deepEqual(net.filter((e) => e.kind === 'failed' && !(team.test(e.url) && e.error === 'net::ERR_ABORTED')).map(name), [], 'no file failed for another reason');
    assert.ok(stopped[0] >= 1 && stopped[1] >= 2, `files on their way were stopped each time (${stopped.join(', then ')} in all)`);
    t.diagnostic(`files of the women's team stopped on their way: ${stopped[0]} at "Retour", ${stopped[1] - stopped[0]} at the change of team (a busy machine has more of them in flight)`);
  });
});

test('a font that never arrives does not hold the game on its loading screen', { timeout: LONG }, async () => {
  await prepared(async (page) => {
    await page.route(/assets\/fonts\/barlow-condensed-latin-800-italic/, () => { /* never answered */ });
  }, 'quality=low&seed=3&governor=0&preload=0', async (page) => {
    assert.equal((await info(page)).state, 'menu');
  }, { waitUntil: 'commit' }); // the page's own load event waits for the font
});

test('a rebuild overtaken by the visitor always ends on a live world: second tier, "Recommencer", second context loss', { timeout: LONG }, async () => {
  await open('auto=1&quality=&seed=4&intro=0&governor=0&half=60', async (page, ctx) => {
    await state(page, ['play']);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mh-menus.is-open[data-screen="pause"]');
    await press(page, '^réglages');
    await page.waitForSelector('.mh-menus[data-screen="settings"]');
    const first = (await info(page)).quality;
    const [there, back] = first === 'low' ? ['^moyenne', '^légère'] : ['^légère', first === 'medium' ? '^moyenne' : '^haute'];
    // Two choices in a row, then "Recommencer" while the world is still being rebuilt.
    await press(page, there);
    assert.equal((await info(page)).lost, true);
    await press(page, back);
    await press(page, '^retour');
    await page.waitForSelector('.mh-menus[data-screen="pause"]');
    await press(page, '^recommencer');
    await page.waitForFunction(() => { const i = window.__game.info(); return !i.lost && !i.rebuilding && i.state === 'play' && i.tick > 20; }, null, { timeout: 200000 });
    let i = await info(page);
    assert.equal(i.quality, first, 'the last tier chosen is the one that runs');
    assert.equal(i.render.athleteCount, 14);
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas.mh-canvas').length), 1);
    // The context is lost, and lost again on the canvas that replaces it.
    await page.evaluate(() => new Promise((resolve) => {
      const g = window.__game;
      const lose = (w) => w.pipeline.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
      const old = g.internals.world;
      lose(old);
      const timer = setInterval(() => {
        const w = g.internals.world;
        if (!w || w === old || !g.info().rebuilding) return;
        clearInterval(timer);
        lose(w);
        resolve();
      }, 4);
    }));
    await page.waitForFunction(() => { const g = window.__game; const i = g.info(); return !i.lost && !i.rebuilding && !!g.internals.world; }, null, { timeout: 200000 });
    const tick = (await info(page)).tick;
    await page.waitForFunction((t) => window.__game.info().tick > t + 20, tick, { timeout: 60000 });
    i = await info(page);
    assert.equal(i.state, 'play');
    assert.equal(await page.evaluate(() => window.__game.internals.world.pipeline.renderer.getContext().isContextLost()), false, 'the picture is alive');
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas.mh-canvas').length), 1);
    // "Menu" during a rebuild, then "Jouer": the match starts when the world is back.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mh-menus.is-open[data-screen="pause"]');
    await press(page, '^réglages');
    await press(page, there);
    await page.evaluate(() => window.__game.menu());
    await press(page, '^jouer');
    await page.waitForFunction(() => { const i = window.__game.info(); return !i.lost && i.state === 'play' && i.tick > 20; }, null, { timeout: 200000 });
    assert.deepEqual(ctx.logs.filter((l) => !/Context Lost|context lost|CONTEXT_LOST/i.test(l)), []);
  });
});

test('close-ups show the best bodies of the tier on phones too; open play does not', { timeout: LONG }, async () => {
  for (const tier of ['low', 'medium']) {
    await open(`auto=1&demo=1&quality=${tier}&freeze=1&seed=2&governor=0&half=30`, async (page, ctx) => {
      const measure = () => page.evaluate(() => {
        const g = window.__game;
        const counts = g.internals.world.athletes.map((a) => {
          let t = 0;
          a.object3d.traverse((o) => {
            if (!o.isMesh || !o.geometry) return;
            for (let p = o; p; p = p.parent) if (!p.visible) return;
            t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
          });
          return Math.round(t);
        });
        return { fine: g.info().fine, max: Math.max(...counts), min: Math.min(...counts), state: g.info().state, camera: g.info().camera.mode };
      });
      // The second cut of the intro: on the floor, next to the players.
      await page.evaluate(() => window.__game.stepFrames(190));
      const close = await measure();
      assert.equal(close.state, 'intro');
      assert.ok(close.fine >= 1 && close.fine <= (tier === 'medium' ? 4 : 14), `${tier}: ${close.fine} athletes on their best mesh`);
      if (tier === 'medium') assert.ok(close.max > 20000, `medium shows the detailed body (${close.max} triangles)`);
      assert.ok(close.max > close.min * 1.2, `${tier}: the near ones are finer (${close.min} to ${close.max} triangles)`);
      await page.evaluate(() => { const g = window.__game; g.skip(); g.stepFrames(150); });
      const play = await measure();
      assert.equal(play.state, 'play');
      assert.equal(play.fine, 0, 'the match itself is played on the match mesh');
      assert.ok(play.max < (tier === 'medium' ? 6000 : 3500), `${tier}: ${play.max} triangles per athlete in play`);
      assert.deepEqual(ctx.logs, []);
    });
  }
});

test('"Recommencer" in the middle of a replay leaves nothing of it on the new match', { timeout: LONG }, async () => {
  const seen = seedWith(60, (f) => f.firstReplay > 0 && f.firstReplay < 2400, 'a goal replayed in its first 40 seconds');
  await open(`auto=1&demo=1&quality=low&freeze=1&seed=${seen.seed}&intro=0&governor=0&half=60`, async (page, ctx) => {
    const reached = await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 6000 && g.info().state !== 'replay'; k++) g.stepFrames(1, false); return g.stepFrames(30); });
    assert.equal(reached.state, 'replay');
    const during = await around(page);
    assert.match(during.tag, /ralenti/i, 'a replay says that it is one');
    await page.evaluate(() => { window.__oldHud = document.querySelector('.mh-hud'); });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mh-menus.is-open[data-screen="pause"]');
    await press(page, '^recommencer');
    await page.waitForFunction(() => window.__game.info().state === 'play' && window.__game.info().tick === 0, null, { timeout: 200000 });
    const i = await page.evaluate(() => window.__game.stepFrames(50));
    assert.equal(i.replay, null);
    assert.deepEqual(i.score, [0, 0]);
    const after = await around(page);
    assert.equal(after.tag, '');
    const hud = await page.evaluate(() => ({ count: document.querySelectorAll('.mh-hud').length, fresh: document.querySelector('.mh-hud') !== window.__oldHud, text: [...document.querySelectorAll('.mh-hud .is-on')].map((e) => e.textContent).join(' | ') }));
    assert.equal(hud.count, 1, 'one HUD, blank again (cleared, or replaced where the HUD cannot be cleared)');
    assert.doesNotMatch(hud.text, /\bBUT\b/, 'no goal splash on a match that has no goal');
    assert.deepEqual(ctx.logs, []);
  });
});

test('"Passer" in the real game: in the bottom right corner during the fly-over and a replay, with nothing over or under it, and a press or Enter skips', { timeout: LONG }, async () => {
  const seen = seedWith(60, (f) => f.firstReplay > 0 && f.firstReplay < 2400, 'a goal replayed in its first 40 seconds');
  /** Runs in the page: what is on the screen with the button (the picture itself apart). */
  function pageLook() {
    const g = window.__game;
    const skip = document.querySelector('.mh-skip');
    const visible = (e) => {
      for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.02) return false; }
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    };
    const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
    const b = skip.getBoundingClientRect();
    // every point of a grid over the button belongs to the button
    let covered = 0;
    for (let i = 1; i < 6; i++) for (let j = 1; j < 4; j++) { const top = document.elementFromPoint(b.left + b.width * i / 6, b.top + b.height * j / 4); if (!top || !skip.contains(top)) covered++; }
    // everything else that shows a word or an icon: text leaves, buttons, the stick
    const root = document.getElementById('game') || document.body;
    const others = [...root.querySelectorAll('*')].filter((e) => !skip.contains(e) && e.tagName !== 'CANVAS' && (e.tagName === 'BUTTON' || e.classList.contains('mh-stick') || (!e.children.length && e.textContent.trim())) && visible(e));
    const overlap = others.filter((e) => { const r = e.getBoundingClientRect(); return !(r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top); }).map((e) => String(e.className || e.tagName));
    const tag = document.querySelector('.mh-notice-tag');
    const pause = document.querySelector('.mh-pause');
    return {
      state: g.info().state, live: !!g.internals.introLive, w: innerWidth, h: innerHeight, shown: visible(skip), box: box(skip), covered, overlap,
      pause: visible(pause) ? box(pause) : null, tag: tag && visible(tag) ? { text: tag.textContent, box: box(tag) } : null,
      hud: visible(document.querySelector('.mh-hud')), others: others.length,
    };
  }
  const corner = (m, where) => {
    assert.ok(m.shown && m.covered === 0, `${where}: the button is on the screen and nothing lies over it (${JSON.stringify(m.box)})`);
    assert.ok(m.box[3] - m.box[1] >= 44 && m.box[2] - m.box[0] >= 88, `${where}: large enough (${m.box[2] - m.box[0]} x ${m.box[3] - m.box[1]} px)`);
    assert.ok(m.box[2] <= m.w - 6 && m.box[2] >= m.w - 28 && m.box[3] <= m.h - 6 && m.box[3] >= m.h - 28, `${where}: in the bottom right corner (${JSON.stringify(m.box)} of ${m.w} x ${m.h})`);
    assert.deepEqual(m.overlap, [], `${where}: nothing under the button`);
    assert.ok(m.pause && m.pause[3] < m.box[1], `${where}: the pause button is there too, above it`);
    assert.equal(m.hud, false, `${where}: the HUD (score, coaching line, banners, reminders of the keys) is away while there is something to skip`);
  };
  for (const [width, height, touch] of [[1280, 720, 0], [667, 375, 1]]) {
    await open(`auto=1&demo=1&quality=low&freeze=1&seed=${seen.seed}&governor=0&half=60${touch ? '&touch=1' : ''}`, async (page, ctx) => {
      const where = `${width}x${height}`;
      await page.evaluate(() => window.__game.stepFrames(40));
      let m = await page.evaluate(`(${pageLook.toString()})()`);
      assert.ok(m.state === 'intro' && !m.live, `${where}: the fly-over`);
      corner(m, `${where}, fly-over`);
      assert.equal(m.tag, null);
      // A press in the middle of the button: the fly-over is over, the teams are on the court.
      await page.waitForTimeout(350);
      await page.mouse.click((m.box[0] + m.box[2]) / 2, (m.box[1] + m.box[3]) / 2);
      await page.evaluate(() => window.__game.stepFrames(2));
      m = await page.evaluate(`(${pageLook.toString()})()`);
      assert.ok(m.live || m.state === 'play', `${where}: a press skips the fly-over (${m.state})`);
      assert.equal(m.shown, false, `${where}: and the button leaves`);
      // The first replay.
      const reached = await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 6000 && g.info().state !== 'replay'; k++) g.stepFrames(1, false); return g.stepFrames(20).state; });
      assert.equal(reached, 'replay');
      m = await page.evaluate(`(${pageLook.toString()})()`);
      corner(m, `${where}, replay`);
      assert.ok(m.tag && /ralenti/i.test(m.tag.text) && m.tag.box[2] < m.box[0] && m.tag.box[3] < m.box[1], `${where}: the label of the replay is in the opposite corner (${JSON.stringify(m.tag)})`);
      await page.waitForTimeout(350);
      if (touch) await page.mouse.click(m.box[2] - 14, m.box[1] + 8); // near a corner of the button
      else await page.keyboard.press('Enter');
      await page.evaluate(() => window.__game.stepFrames(2));
      m = await page.evaluate(`(${pageLook.toString()})()`);
      assert.equal(m.state, 'play', `${where}: ${touch ? 'a press' : 'Enter'} skips the replay`);
      assert.ok(!m.shown && m.tag === null && m.hud, `${where}: the button and the label leave, the HUD is back`);
      assert.deepEqual(ctx.logs, []);
    }, { width, height });
  }
});

test('behind the menu the bodies of the chosen team are loaded; a change of team is followed at once; a metered connection waits for a tap', { timeout: LONG }, async () => {
  const bodies = (list, c) => list.filter((u) => new RegExp(`assets/athletes/${c}-l\\d\\.bin`).test(u)).length;
  for (const metered of [false, true]) {
    const requests = [];
    await prepared(async (page) => {
      page.on('request', (r) => requests.push(r.url()));
      if (metered) await page.addInitScript(() => { Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true, effectiveType: '4g' } }); });
    }, 'quality=low&seed=3&intro=0&governor=0', async (page, ctx) => {
      await page.waitForTimeout(1500);
      if (metered) {
        assert.equal(bodies(requests, 'f') + bodies(requests, 'm'), 0, 'data saver: nothing is guessed');
      } else {
        await page.waitForFunction(() => window.__game.info().render.athleteCount === 14, null, { timeout: 60000 });
        assert.ok(bodies(requests, 'f') > 0 && bodies(requests, 'm') === 0, 'the team shown as chosen is loaded, not the other');
      }
      await press(page, '^masculine');
      await page.waitForFunction(() => window.__game.info().render.athleteCount === 14 && window.__game.internals.world.athleteKey.startsWith('M:'), null, { timeout: 60000 });
      assert.ok(bodies(requests, 'm') > 0, 'the men are loaded as soon as they are chosen');
      if (metered) assert.equal(bodies(requests, 'f'), 0, 'and the women never were');
      const before = requests.length;
      await press(page, '^jouer');
      await state(page, ['play']);
      assert.equal(bodies(requests.slice(before), 'm') + bodies(requests.slice(before), 'f'), 0, 'the match starts on what the menu loaded');
      assert.deepEqual(ctx.logs, []);
    });
  }
});
