// The game UI in a real browser (headless Chromium), through dev/ui.html: no WebGL, so this is quick.
// Each test guards a defect found by review: a match starting behind the rotate screen, the coaching
// line over the middle of the picture, HUD text too small on a phone, a result veil hiding the 3D
// scene, a repeated title, and the accessors the integration layer needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage } from '../tools/browser.mjs';
import { STRINGS } from '../js/game/ui/strings.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT = 120000;
const PHONES = [[844, 390], [667, 375]];

/** One browser for a test; `go(query, width, height)` loads dev/ui.html as a first-time visitor. */
const session = (fn, opts = {}) => withPage({ root, urlPath: '/dev/ui.html', width: 844, height: 390, timeout: TIMEOUT, ...opts }, async (page, ctx) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // positions are measured, not mid-transition
  const go = async (query, width, height) => {
    await page.evaluate(() => { try { localStorage.clear(); } catch (e) { /* no storage */ } });
    if (width) await page.setViewportSize({ width, height });
    await page.goto(`${ctx.server.url}/dev/ui.html?${query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: TIMEOUT });
    await page.waitForTimeout(60);
  };
  await fn(page, go, ctx);
  assert.deepEqual(ctx.logs, [], 'no console error or warning');
});

test('portrait phone: the game is told it is blocked from the start, and the sound waits too', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    await go('screen=hud&scene=attack&run=1&touch=1', 390, 844);
    // A subscriber that arrives after the controls were created (the integration layer does) must
    // learn at once that the rotate hint hides the game; before the fix it heard nothing until
    // the first rotation and the match ran behind the hint.
    const first = await page.evaluate(() => {
      window.__got = [];
      window.__ui.controls.onBlocked((b) => window.__got.push(b));
      const hint = document.querySelector('.mh-rotate');
      return { got: window.__got.slice(), attr: document.getElementById('game').dataset.mhBlocked || '', hint: getComputedStyle(hint).display };
    });
    assert.deepEqual(first.got, [true], 'told at subscription');
    assert.equal(first.attr, '1');
    assert.notEqual(first.hint, 'none', 'the rotate hint is shown');

    await page.mouse.click(195, 300); // the gesture that unlocks the audio
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.__ui.audio.state()), 'suspended', 'no sound behind the rotate hint');
    assert.deepEqual(await page.evaluate(() => ({ ...window.__ui.controls.read() })), { sx: 0, sy: 0, a: false, b: false });

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    const land = await page.evaluate(() => ({ got: window.__got.slice(), attr: document.getElementById('game').dataset.mhBlocked || '', audio: window.__ui.audio.state() }));
    assert.deepEqual(land, { got: [true, false], attr: '', audio: 'running' });

    // Paused in landscape, then a turn to portrait and back: the pause still holds the sound.
    await page.evaluate(() => window.__ui.audio.suspend());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    const paused = await page.evaluate(() => ({ got: window.__got.slice(), audio: window.__ui.audio.state() }));
    assert.deepEqual(paused, { got: [true, false, true, false], audio: 'suspended' });
  }, { width: 390, height: 844, args: ['--autoplay-policy=document-user-activation-required'] });
});

test('landscape: a new subscriber hears nothing and the root is not marked blocked', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    await go('screen=hud&scene=attack&touch=1', 844, 390);
    const r = await page.evaluate(() => { const got = []; window.__ui.controls.onBlocked((b) => got.push(b)); return { got, attr: document.getElementById('game').dataset.mhBlocked || '' }; });
    assert.deepEqual(r, { got: [], attr: '' });
  });
});

test('the coaching line stays in the right-hand quarter of the picture and off the controls', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    const cases = [];
    for (const [w, h] of [...PHONES, [568, 320]]) {
      for (const q of ['scene=attack', 'scene=defence', 'scene=engagement', 'mode=penalties&scene=pen-shoot', 'mode=penalties&scene=pen-keep']) cases.push([`screen=hud&${q}&touch=1`, w, h]);
    }
    cases.push(['screen=hud&scene=attack', 1280, 720], ['screen=hud&mode=penalties&scene=pen-keep', 1280, 720], ['screen=hud&mode=penalties&scene=pen-shoot&input=pad', 844, 390]);
    for (const [query, w, h] of cases) {
      await go(query, w, h);
      const m = await page.evaluate(() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const shown = (e) => { const s = getComputedStyle(e); return e.getClientRects().length > 0 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05; };
        const tip = document.querySelector('.mh-tip');
        const others = [...document.querySelectorAll('.mh-pause, .mh-btn, .mh-prompt-t, .mh-prompt-h, .mh-keys-row, .mh-sb, .mh-pens, .mh-user-row, .mh-stick')].filter(shown);
        return { on: tip.classList.contains('is-on'), text: tip.textContent, tip: box(tip), others: others.map((e) => ({ cls: e.className, ...box(e) })) };
      });
      const label = `${query} at ${w}x${h}`;
      assert.ok(m.on && m.text.length > 20, `${label}: the tip is shown`);
      // Right-hand quarter only: in the 7 m views of a small phone the goal reaches 72 % of the width.
      assert.ok(m.tip.l >= w * 0.75 - 0.5, `${label}: tip starts at ${m.tip.l.toFixed(0)} px, left of the right-hand quarter (${(w * 0.75).toFixed(0)})`);
      assert.ok(m.tip.r <= w && m.tip.t >= 0 && m.tip.b <= h * 0.6, `${label}: tip inside the screen, upper part (${JSON.stringify(m.tip)})`);
      for (const o of m.others) {
        const apart = o.l >= m.tip.r || o.r <= m.tip.l || o.t >= m.tip.b || o.b <= m.tip.t;
        assert.ok(apart, `${label}: the tip covers ${o.cls}`);
      }
    }
  });
});

test('phone: no visible HUD or button text under 10 px', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    for (const [w, h] of PHONES) {
      for (const q of ['scene=attack', 'scene=charge', 'scene=defence', 'scene=passive', 'scene=foul', 'mode=penalties&scene=pen-shoot', 'mode=penalties&scene=pen-keep']) {
        await go(`screen=hud&${q}&touch=1`, w, h);
        const texts = await page.evaluate(() => [...document.querySelectorAll('.mh-hud *, .mh-controls *')]
          .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
          .filter((e) => { const s = getComputedStyle(e); return e.getClientRects().length > 0 && s.visibility !== 'hidden'; })
          .map((e) => [Math.round(parseFloat(getComputedStyle(e).fontSize) * 10) / 10, e.textContent.trim().slice(0, 30)]));
        assert.ok(texts.length >= 8, `${q} at ${w}x${h}: the HUD has text (${texts.length})`);
        const small = texts.filter((t) => t[0] < 10);
        assert.deepEqual(small, [], `${q} at ${w}x${h}: text under 10 px`);
        // The sub-label must still fit inside its round button.
        const fit = await page.evaluate(() => [...document.querySelectorAll('.mh-btn')].filter((b) => getComputedStyle(b).opacity !== '0').map((b) => {
          const r = b.getBoundingClientRect(); const hint = b.querySelector('.mh-btn-h'); const label = b.querySelector('.mh-btn-l');
          const range = document.createRange();
          range.selectNodeContents(hint && hint.textContent ? hint : label);
          const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
          // Every line of text, corner by corner, against the circle.
          const far = Math.max(...[...range.getClientRects()].flatMap((q) => [[q.left, q.top], [q.right, q.top], [q.left, q.bottom], [q.right, q.bottom]]).map(([x, y]) => Math.hypot(x - cx, y - cy)));
          return { text: (hint && hint.textContent) || label.textContent, far, radius: r.width / 2 };
        }));
        for (const f of fit) assert.ok(f.far <= f.radius, `${q} at ${w}x${h}: "${f.text}" leaves its button (${f.far.toFixed(1)} > ${f.radius.toFixed(1)})`);
      }
    }
  });
});

test('result screen: two different headings, and a veil that lets the 3D scene show', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    const read = () => page.evaluate(() => {
      const layer = document.querySelector('.mh-menus');
      const bg = getComputedStyle(layer);
      const alphas = [...bg.backgroundImage.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => { const p = m[1].split(',').map(Number); return p.length > 3 ? p[3] : 1; });
      const colour = bg.backgroundColor.match(/rgba?\(([^)]+)\)/)[1].split(',').map(Number);
      const ghost = getComputedStyle(document.querySelector('.mh-res-actions .mh-b-ghost')).backgroundColor.match(/rgba?\(([^)]+)\)/)[1].split(',').map(Number);
      const card = document.querySelector('.mh-cta').getBoundingClientRect();
      const left = document.querySelector('.mh-res-left').getBoundingClientRect();
      return {
        kicker: document.querySelector('.mh-res-k').textContent, title: document.querySelector('.mh-res-h').textContent,
        alphas, colourAlpha: colour.length > 3 ? colour[3] : 1, ghostAlpha: ghost.length > 3 ? ghost[3] : 1,
        cardLeft: card.left, leftRight: left.right, width: innerWidth,
      };
    });
    for (const [w, h] of [[844, 390], [1280, 720]]) {
      for (const result of ['win', 'lose', 'draw', 'pens', 'watched']) {
        await go(`screen=result&result=${result}`, w, h);
        const r = await read();
        assert.notEqual(r.kicker.toLowerCase(), r.title.toLowerCase(), `${result}: the small line and the title say the same thing`);
        if (result === 'watched') assert.equal(r.title, STRINGS.result.over);
        // Two columns: dark behind the text on the left, nearly clear on the right where only the
        // opaque invitation card and two solid buttons stand over the scene.
        assert.ok(r.alphas.length >= 3, `${result} at ${w}x${h}: a gradient veil (${JSON.stringify(r.alphas)})`);
        assert.ok(r.alphas[0] >= 0.7 && r.alphas[0] <= 0.9, `text side dark enough for white text: ${r.alphas[0]}`);
        assert.ok(r.alphas[r.alphas.length - 1] <= 0.25, `scene side clear: ${r.alphas[r.alphas.length - 1]}`);
        assert.ok(r.ghostAlpha >= 0.6, `Rejouer and Menu keep a solid backing: ${r.ghostAlpha}`);
        assert.ok(r.cardLeft >= r.width / 2 - 1, 'the card starts at the middle, where the veil has cleared');
      }
    }
    // One column (narrow window, phone in portrait): the text crosses the whole width, so the veil is even.
    await go('screen=result&result=lose', 390, 844);
    const narrow = await read();
    assert.ok(narrow.alphas.length === 0 && narrow.colourAlpha >= 0.7 && narrow.colourAlpha <= 0.85, `even veil in one column: ${JSON.stringify(narrow)}`);
  });
});

test('menus: getChoice() follows the main menu, showLoading() takes a step key', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    await go('screen=main', 844, 390);
    const first = await page.evaluate(() => window.__ui.menus.getChoice());
    assert.deepEqual(first, { mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 120 });
    await page.evaluate((label) => { [...document.querySelectorAll('.mh-seg-b')].find((b) => b.textContent === label).click(); }, STRINGS.menu.categories.M);
    const second = await page.evaluate(() => { const m = window.__ui.menus; const c = m.getChoice(); c.category = 'X'; return { copy: m.getChoice(), stored: JSON.parse(localStorage.getItem('muc-hb-choice')).category }; });
    assert.deepEqual(second, { copy: { mode: 'match', category: 'M', difficulty: 'easy', halfSeconds: 120 }, stored: 'M' });

    const label = (p, text) => page.evaluate(([a, b]) => { window.__ui.menus.showLoading(a, b === null ? undefined : b); return document.querySelector('.mh-load-label').textContent; }, [p, text]);
    assert.equal(await label(0.2, 'venue'), STRINGS.loading.steps.venue);
    assert.equal(await label(0.5, 'teams'), STRINGS.loading.steps.teams);
    assert.equal(await label(0.6, 'Préparation des maillots'), 'Préparation des maillots');
    assert.equal(await label(0.9, null), STRINGS.loading.default);
  });
});

test('a coaching line swept away at once does not count as seen and comes back', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    await go('screen=hud&mode=penalties&scene=pen-shoot&touch=1', 844, 390);
    // A second HUD on its own root, driven by hand: the role is announced for one frame, taken back
    // (players still walking to their marks), then announced for good.
    const r = await page.evaluate(async () => {
      const { createHud } = await import('../js/game/ui/hud.js');
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      localStorage.removeItem('muc-hb-tips');
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0';
      document.body.append(box);
      const hud = createHud(box, {});
      const on = window.__ui.feed.snapshot;
      const off = { ...on, user: { ...on.user, context: 'none' } };
      const tip = box.querySelector('.mh-tip');
      const views = () => (JSON.parse(localStorage.getItem('muc-hb-tips') || '{}').shooter || 0);
      const out = { context: on.user.context };
      hud.update(on); out.first = [tip.classList.contains('is-on'), views()];
      hud.update(off); out.swept = views();
      await wait(300); out.gone = tip.classList.contains('is-on');
      hud.update(on); out.back = [tip.classList.contains('is-on'), views()];
      await wait(1400); // long enough to be read
      hud.update(off); await wait(300);
      hud.update(on); out.after = [tip.classList.contains('is-on'), views()];
      hud.dispose(); box.remove();
      return out;
    });
    assert.deepEqual(r, { context: 'shooter', first: [true, 1], swept: 0, gone: false, back: [true, 1], after: [false, 1] });
  });
});

// ---- last pass before delivery ---------------------------------------------------------------

test('a period card clears the whistle banner and the goal splash, and says that the teams change ends', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    await go('screen=hud&scene=attack&touch=1', 844, 390);
    // A second HUD on its own root, fed by hand with the sequences of the real simulation: a throw-in
    // whistled a second before the half-time signal, a throw-off a second before the final signal.
    const r = await page.evaluate(async () => {
      const { createHud } = await import('../js/game/ui/hud.js');
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0';
      document.body.append(box);
      const hud = createHud(box, {});
      const base = window.__ui.feed.snapshot;
      const snap = (phase, score) => ({ ...base, match: { ...base.match, phase, score: score || base.match.score } });
      const on = (sel) => box.querySelector(sel).classList.contains('is-on');
      const state = () => ({ banner: on('.mh-msg'), goal: on('.mh-goal'), card: on('.mh-card') });
      const out = {};
      const play = snap('play');
      localStorage.removeItem('muc-hb-tips');
      hud.update(play);
      hud.onEvent({ type: 'restart', kind: 'throwIn', team: 1, x: 0, z: 10 }, snap('restart'));
      out.before = { ...state(), title: box.querySelector('.mh-msg-title').textContent };
      out.tipBefore = on('.mh-tip');
      const half = snap('halfTime');
      hud.onEvent({ type: 'halfTime', score: [2, 0] }, half);
      out.tipAtHalf = on('.mh-tip'); // gone with the event itself, not a fade later
      hud.update(half);
      out.half = { ...state(), title: box.querySelector('.mh-card-title').textContent, note: box.querySelector('.mh-card-note').textContent, noteShown: getComputedStyle(box.querySelector('.mh-card-note')).display !== 'none' };
      // Nothing is whistled during the break: an event of the tick of the signal stays silent.
      hud.onEvent({ type: 'save', by: 0, held: true }, half);
      hud.onEvent({ type: 'restart', kind: 'goalkeeperThrow', team: 0, x: 0, z: 0 }, half);
      out.during = state();
      // The second half starts: the card leaves with the pause, whatever its own timer says.
      hud.onEvent({ type: 'restart', kind: 'throwOff', team: 1, x: 0, z: 0 }, snap('restart'));
      out.second = { ...state(), title: box.querySelector('.mh-msg-title').textContent };
      // A goal, then the final signal while the splash is still up.
      hud.onEvent({ type: 'goal', team: 0, scorer: 3, score: [3, 0], speedKmh: 80 }, snap('goal', [3, 0]));
      out.goal = state();
      const full = snap('fullTime', [3, 0]);
      hud.onEvent({ type: 'fullTime', score: [3, 0], stats: base.stats }, full);
      hud.update(full);
      out.full = { ...state(), title: box.querySelector('.mh-card-title').textContent, noteShown: getComputedStyle(box.querySelector('.mh-card-note')).display !== 'none' };
      // "Recommencer": the integration layer keeps the HUD and wipes it.
      hud.clear();
      out.cleared = { ...state(), score: [...box.querySelectorAll('.mh-sb-score')].map((e) => e.textContent), tip: on('.mh-tip') };
      hud.update(play);
      out.again = { score: [...box.querySelectorAll('.mh-sb-score')].map((e) => e.textContent).join('-'), layer: box.querySelectorAll('.mh-hud').length };
      out.expectScore = base.match.score.join('-');
      hud.dispose(); box.remove();
      return out;
    });
    assert.deepEqual(r.before, { banner: true, goal: false, card: false, title: STRINGS.hud.restart.throwIn });
    assert.deepEqual(r.half, { banner: false, goal: false, card: true, title: STRINGS.hud.halfTime, note: STRINGS.hud.changeEnds, noteShown: true });
    assert.deepEqual(r.during, { banner: false, goal: false, card: true });
    assert.deepEqual([r.tipBefore, r.tipAtHalf], [true, false], 'the coaching line leaves with the half');
    assert.deepEqual(r.second, { banner: true, goal: false, card: false, title: STRINGS.hud.restart.throwOff });
    assert.deepEqual(r.goal, { banner: false, goal: true, card: false });
    assert.deepEqual(r.full, { banner: false, goal: false, card: true, title: STRINGS.hud.fullTime, noteShown: false });
    assert.deepEqual(r.cleared, { banner: false, goal: false, card: false, score: ['0', '0'], tip: false });
    assert.deepEqual(r.again, { score: r.expectScore, layer: 1 });
  });
});

test('a save keeps its banner when the referee gives the throw a moment later: "Arrêt !" stays the headline, the throw is named beside it', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    for (const [w, h] of PHONES) {
      await go('screen=hud&scene=attack&touch=1', w, h);
      const r = await page.evaluate(async () => {
        const { createHud } = await import('../js/game/ui/hud.js');
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;inset:0';
        document.body.append(box);
        const hud = createHud(box, {});
        const base = window.__ui.feed.snapshot;
        const snap = (phase) => ({ ...base, match: { ...base.match, phase } });
        const read = () => {
          const m = box.querySelector('.mh-msg');
          const b = m.getBoundingClientRect();
          return { on: m.classList.contains('is-on'), title: m.querySelector('.mh-msg-title').textContent, chips: [...m.querySelectorAll('.mh-chip')].map((c) => c.textContent), left: Math.round(b.left), right: Math.round(b.right), width: innerWidth };
        };
        const out = {};
        hud.update(snap('play'));
        // The goalkeeper of team 1 (id 7) turns the ball behind the line: the session says "save" on the
        // tick the ball is out, and the simulation gives the goalkeeper's throw on that tick or the next.
        hud.onEvent({ type: 'save', by: 7, held: false, touched: true }, snap('play'));
        out.save = read();
        hud.onEvent({ type: 'restart', kind: 'goalkeeperThrow', team: 1, x: 18, z: 0 }, snap('restart'));
        out.thrown = read();
        await new Promise((done) => setTimeout(done, 1700)); // the save's own time is over: the banner was extended for the throw
        out.later = read();
        // A ball that the goalkeeper holds is in play at once: nothing follows, and a later whistle has its own banner.
        hud.onEvent({ type: 'save', by: 7, held: true, touched: true }, snap('play'));
        out.held = read();
        hud.onEvent({ type: 'restart', kind: 'throwIn', team: 0, x: 0, z: 10 }, snap('restart'));
        out.after = read();
        // A ball parried over the side line: the throw-in is the attackers', and says so.
        await new Promise((done) => setTimeout(done, 2000)); // (the banner of that whistle has had its time)
        hud.onEvent({ type: 'save', by: 7, held: false, touched: true }, snap('play'));
        hud.onEvent({ type: 'restart', kind: 'throwIn', team: 0, x: 15, z: 10 }, snap('restart'));
        out.side = read();
        out.names = { short: [0, 1].map((t) => (base.teams ? base.teams[t].short : '')) };
        hud.dispose(); box.remove();
        return out;
      });
      const H = STRINGS.hud;
      const where = `${w}x${h}`;
      assert.ok(r.save.on && r.save.title === H.save && r.save.chips.length === 1, `the save is announced (${JSON.stringify(r.save)}, ${where})`);
      assert.ok(r.thrown.on && r.thrown.title === H.save, `the throw does not take the banner over (${JSON.stringify(r.thrown)}, ${where})`);
      assert.deepEqual(r.thrown.chips, [r.save.chips[0], H.restart.goalkeeperThrow], `the throw is named beside the save, the team once (${where})`);
      assert.ok(r.later.on && r.later.title === H.save, `and the banner stays long enough to be read (${where})`);
      assert.ok(r.thrown.left >= 0 && r.thrown.right <= r.thrown.width, `the banner fits the screen (${r.thrown.left} to ${r.thrown.right} of ${r.thrown.width}, ${where})`);
      assert.ok(r.held.on && r.held.title === H.saveHeld);
      assert.ok(r.after.title === H.restart.throwIn, `a ball held is in play: a later whistle has its own banner (${JSON.stringify(r.after)}, ${where})`);
      assert.ok(r.side.title === H.save && r.side.chips.length === 3 && r.side.chips[1] === H.restart.throwIn, `a throw-in for the other team names that team too (${JSON.stringify(r.side)}, ${where})`);
    }
  });
});

test('the half-time card fits the screen of every phone, with its three lines', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    for (const [w, h] of [...PHONES, [568, 320], [1280, 720]]) {
      await go(`screen=hud&scene=half${w < 1000 ? '&touch=1' : ''}`, w, h);
      const m = await page.evaluate(() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const shown = (e) => { const s = getComputedStyle(e); return e.getClientRects().length > 0 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05; };
        const card = document.querySelector('.mh-card');
        const note = card.querySelector('.mh-card-note');
        const others = [...document.querySelectorAll('.mh-msg, .mh-goal, .mh-sb, .mh-pause, .mh-btn, .mh-tip, .mh-prompt')].filter(shown);
        return { on: card.classList.contains('is-on'), card: box(card), note: note.textContent, noteBox: box(note), noteSize: parseFloat(getComputedStyle(note).fontSize), others: others.map((e) => ({ cls: e.className, ...box(e) })) };
      });
      const label = `${w}x${h}`;
      assert.ok(m.on, `${label}: the card is up`);
      assert.equal(m.note, STRINGS.hud.changeEnds);
      assert.ok(m.noteSize >= 10, `${label}: the line is readable (${m.noteSize} px)`);
      assert.ok(m.card.l >= 0 && m.card.r <= w && m.card.t >= 0 && m.card.b <= h, `${label}: card inside the screen ${JSON.stringify(m.card)}`);
      assert.ok(m.noteBox.l >= m.card.l && m.noteBox.r <= m.card.r && m.noteBox.b <= m.card.b, `${label}: the line stays inside the card`);
      for (const o of m.others) {
        assert.ok(!/mh-msg|mh-goal/.test(o.cls), `${label}: ${o.cls} is still up beside the card`);
        const apart = o.l >= m.card.r || o.r <= m.card.l || o.t >= m.card.b || o.b <= m.card.t;
        assert.ok(apart, `${label}: the card covers ${o.cls}`);
      }
    }
  });
});

test('the position under the number is said for the team on the court', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    const read = () => page.evaluate(() => {
      const s = window.__ui.feed.snapshot;
      return { role: s.players[s.user.id].role, label: document.querySelector('.mh-user-role').textContent };
    });
    await go('screen=hud&scene=attack&touch=1', 844, 390);
    const f = await read();
    assert.equal(f.label, STRINGS.roles.F[f.role], 'women by default');
    await go('screen=hud&scene=attack&touch=1&cat=M', 844, 390);
    const m = await read();
    assert.equal(m.label, STRINGS.roles.M[m.role]);
    // Every position, both teams, through the goal splash and the label; then the choice of the main
    // menu of the same root, which a HUD created without a category follows.
    await go('screen=main', 844, 390);
    const all = await page.evaluate(async (labelM) => {
      const { createHud } = await import('../js/game/ui/hud.js');
      const base = window.__ui.feed.snapshot;
      const out = { F: [], M: [], menu: [] };
      for (const cat of ['F', 'M']) {
        const box = document.createElement('div');
        document.body.append(box);
        const hud = createHud(box, { category: cat });
        for (let id = 0; id < 7; id++) {
          const s = { ...base, match: { ...base.match, phase: 'play' }, user: { ...base.user, id, context: 'defence' } };
          hud.update(s);
          hud.onEvent({ type: 'goal', team: 0, scorer: id, score: [1, 0], speedKmh: 70 }, s);
          out[cat].push([base.players[id].role, box.querySelector('.mh-user-role').textContent, box.querySelector('.mh-goal-who').textContent.split(' · ')[1]]);
        }
        hud.dispose(); box.remove();
      }
      const root = document.getElementById('game');
      const s = { ...base, match: { ...base.match, phase: 'play' }, user: { ...base.user, id: 1, context: 'defence' } };
      const label = () => { window.__ui.hud.update(s); return root.querySelector('.mh-user-role').textContent; };
      out.role = base.players[1].role;
      out.menu.push(label());
      [...root.querySelectorAll('.mh-seg-b')].find((b) => b.textContent === labelM).click();
      root.querySelector('.mh-b-xl').click(); // "Jouer"
      out.menu.push(label());
      window.__ui.hud.setCategory('F');
      out.menu.push(label());
      return out;
    }, STRINGS.menu.categories.M);
    assert.equal(new Set(all.F.map((x) => x[0])).size, 7, 'the seven positions');
    for (const cat of ['F', 'M']) for (const [role, label, splash] of all[cat]) {
      assert.equal(label, STRINGS.roles[cat][role], `${cat} ${role}: label`);
      assert.equal(splash, STRINGS.roles[cat][role], `${cat} ${role}: goal splash`);
    }
    assert.deepEqual(all.menu, [STRINGS.roles.F[all.role], STRINGS.roles.M[all.role], STRINGS.roles.F[all.role]]);
  });
});

test('touch controls are on screen only while they do something: gone at once in a replay, the intro or a break, never a blank disc', { timeout: TIMEOUT }, async () => {
  /** What a thumb finds on the screen right now (no waiting: a control that lingers for a fade is what this guards). */
  const look = () => {
    const shown = (sel) => {
      const node = document.querySelector(sel);
      for (let n = node; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return false; }
      const r = node.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    const skip = document.querySelector('.mh-skip').getBoundingClientRect();
    return {
      stick: shown('.mh-stick'), a: shown('.mh-btn-a'), b: shown('.mh-btn-b'), pause: shown('.mh-pause'), skip: shown('.mh-skip'),
      words: [document.querySelector('.mh-btn-b .mh-btn-l').textContent, document.querySelector('.mh-btn-a .mh-btn-l').textContent],
      skipBox: [Math.round(skip.width), Math.round(skip.height)], skipText: document.querySelector('.mh-skip').textContent.trim(),
    };
  };
  const walk = (page) => page.evaluate((lookSource) => {
    const see = new Function(`return (${lookSource})()`);
    const c = window.__ui.controls;
    const root = document.getElementById('game');
    const live = (on) => root.dispatchEvent(new CustomEvent('mh-live', { detail: { live: on } }));
    const out = {};
    live(true);
    c.setSkippable(false);
    c.setContext('attack'); out.attack = see();
    c.setContext('none'); c.setSkippable(true); out.replay = see(); // a replay or the intro fly-over: "Passer" and nothing else
    c.setSkippable(false); out.fade = see(); // the fade to the result
    c.setContext('defence'); out.defence = see();
    live(false); out.goal = see(); // the HUD says nobody can act (goal celebration, half-time, full time): same tick
    live(true); out.back = see();
    c.setContext('shooter'); out.shooter = see();
    c.setContext('none'); out.walkIn = see();
    return out;
  }, look.toString());
  const none = { stick: false, a: false, b: false, pause: true, skip: false };
  const pick = (r) => ({ stick: r.stick, a: r.a, b: r.b, pause: r.pause, skip: r.skip });
  const check = (r, where) => {
    assert.deepEqual(pick(r.attack), { stick: true, a: true, b: true, pause: true, skip: false }, `${where}: attack`);
    assert.deepEqual(r.attack.words, STRINGS.buttons.attack, `${where}: attack words`);
    assert.deepEqual(pick(r.replay), { ...none, skip: true }, `${where}: in a replay only "Passer" and the pause are offered`);
    assert.equal(r.replay.skipText, STRINGS.hud.skip);
    assert.ok(r.replay.skipBox[0] >= 88 && r.replay.skipBox[1] >= 44, `${where}: "Passer" is a real button (${r.replay.skipBox.join(' x ')} px)`);
    assert.deepEqual(pick(r.fade), none, `${where}: nothing to do, nothing drawn`);
    assert.deepEqual(pick(r.defence), { stick: true, a: true, b: true, pause: true, skip: false }, `${where}: defence`);
    assert.deepEqual(r.defence.words, STRINGS.buttons.defence);
    assert.deepEqual(pick(r.goal), none, `${where}: after a goal the stick and both buttons leave in the same tick`);
    assert.deepEqual(pick(r.back), pick(r.defence), `${where}: and come back with the play`);
    assert.deepEqual(pick(r.shooter), { stick: true, a: false, b: true, pause: true, skip: false }, `${where}: a 7 m thrower has one button`);
    assert.deepEqual(pick(r.walkIn), none, `${where}: the walk to the 7 m line`);
    // A button that leaves keeps its words, so no fade and no slow phone can ever show a blank disc.
    for (const k of Object.keys(r)) assert.ok(r[k].words[0] && r[k].words[1], `${where}, ${k}: a button without its word (${JSON.stringify(r[k].words)})`);
  };
  await session(async (page, go) => {
    for (const [w, h] of PHONES) {
      await go('screen=hud&scene=attack&touch=1', w, h);
      check(await walk(page), `${w}x${h}`);
    }
  });
  // The same with the emergency styles (css/game.css missing).
  await withPage({ root, urlPath: '/dev/ui.html', width: 844, height: 390, timeout: TIMEOUT }, async (page, ctx) => {
    await page.route('**/css/game.css*', (route) => route.abort());
    await page.goto(`${ctx.server.url}/dev/ui.html?screen=hud&scene=attack&touch=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true && !!document.querySelector('style[data-mh-css-fallback]'), null, { timeout: TIMEOUT });
    check(await walk(page), 'emergency styles');
  });
});

test('"Passer" sits in the bottom right corner at every size, inside the safe areas of a phone held sideways, clear of everything else, and answers a press and the keyboard', { timeout: TIMEOUT }, async () => {
  await session(async (page, go) => {
    for (const [w, h, touch] of [[844, 390, 1], [667, 375, 1], [568, 320, 1], [1280, 720, 0]]) {
      await go(`screen=hud&scene=attack${touch ? '&touch=1' : ''}`, w, h);
      const measure = () => page.evaluate(() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, cls: String(e.className).split(' ')[0] }; };
        const shown = (e) => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return e.getClientRects().length > 0; };
        const skip = document.querySelector('.mh-skip');
        const b = box(skip);
        const top = document.elementFromPoint((b.l + b.r) / 2, (b.t + b.b) / 2);
        // The pause button stays up with it; the game hides the HUD while there is something to skip
        // (tests/game.browser.test.mjs holds that), but the coaching line, the referee's banner and
        // the score are measured where they stand all the same: "Passer" is clear of them.
        // (Not the reminder of the keys, which has the same corner on a desktop and is part of that HUD.)
        const others = [...document.querySelectorAll('.mh-pause, .mh-tip, .mh-msg, .mh-goal, .mh-sb, .mh-stick')].filter((e) => shown(e) && !skip.contains(e));
        return { skip: b, shown: shown(skip), onTop: !!top && skip.contains(top), others: others.map(box), font: parseFloat(getComputedStyle(skip).fontSize), text: skip.textContent.trim() };
      });
      const where = `${w}x${h}`;
      // The page redraws from its snapshot on every frame: the fly-over before the match (nobody to steer, something to skip).
      const skippable = (on) => page.evaluate((yes) => {
        const c = window.__ui.controls;
        const snap = window.__ui.feed.snapshot;
        snap.match.phase = yes ? 'intro' : 'play';
        snap.user.context = yes ? 'none' : 'attack';
        c.setContext(snap.user.context);
        c.setSkippable(yes);
      }, on);
      await page.evaluate(() => { window.__skips = 0; window.__ui.controls.onSkip(() => { window.__skips++; }); });
      await skippable(true);
      const m = await measure();
      assert.ok(m.shown && m.onTop && m.text === STRINGS.hud.skip, `${where}: the button is shown, on top, with its word (${JSON.stringify(m.skip)})`);
      assert.ok(m.skip.b - m.skip.t >= 44 && m.skip.r - m.skip.l >= 88 && m.font >= 13, `${where}: large enough for a thumb (${(m.skip.r - m.skip.l).toFixed(0)} x ${(m.skip.b - m.skip.t).toFixed(0)} px, ${m.font.toFixed(1)} px letters)`);
      // The corner: its right and bottom edges within 28 px of the edges of the screen, and inside them.
      assert.ok(m.skip.r <= w - 6 && m.skip.r >= w - 28 && m.skip.b <= h - 6 && m.skip.b >= h - 28, `${where}: in the bottom right corner (right edge ${m.skip.r.toFixed(0)} of ${w}, bottom edge ${m.skip.b.toFixed(0)} of ${h})`);
      for (const o of m.others) assert.ok(o.l >= m.skip.r || o.r <= m.skip.l || o.t >= m.skip.b || o.b <= m.skip.t, `${where}: "Passer" and ${o.cls} overlap (${JSON.stringify(o)})`);
      assert.ok(m.others.some((o) => o.cls === 'mh-pause') && m.others.some((o) => o.cls === 'mh-tip'), `${where}: the pause button and the coaching line were measured (${m.others.map((o) => o.cls).join(' ')})`);
      // A phone held sideways with its notch on the right and its home bar below (47 px and 21 px on
      // an iPhone): the stylesheet reads env(safe-area-inset-*) into these two variables.
      await page.evaluate(() => { for (const e of document.querySelectorAll('.mh-layer')) { e.style.setProperty('--mh-sr', 'max(47px, .9em)'); e.style.setProperty('--mh-sb', 'max(21px, .7em)'); } });
      await page.waitForTimeout(80);
      const safe = await measure();
      assert.ok(safe.skip.r <= w - 47 && safe.skip.b <= h - 21 && safe.skip.r >= w - 47 - 12 && safe.skip.b >= h - 21 - 4, `${where}: inside the safe areas, and still in the corner (right edge ${safe.skip.r.toFixed(0)}, bottom edge ${safe.skip.b.toFixed(0)})`);
      for (const o of safe.others) assert.ok(o.l >= safe.skip.r || o.r <= safe.skip.l || o.t >= safe.skip.b || o.b <= safe.skip.t, `${where}, with safe areas: "Passer" and ${o.cls} overlap`);
      await page.evaluate(() => { for (const e of document.querySelectorAll('.mh-layer')) { e.style.removeProperty('--mh-sr'); e.style.removeProperty('--mh-sb'); } });
      await page.waitForTimeout(80);
      // A press in the middle of the button (a tap and a click reach it the same way).
      const cx = (m.skip.l + m.skip.r) / 2;
      const cy = (m.skip.t + m.skip.b) / 2;
      await page.waitForTimeout(350);
      await page.mouse.click(cx, cy);
      assert.equal(await page.evaluate(() => window.__skips), 1, `${where}: a press skips`);
      // ...and near each of its corners: the whole of what is drawn answers.
      await page.mouse.click(m.skip.l + 12, m.skip.b - 5);
      await page.mouse.click(m.skip.r - 12, m.skip.t + 5);
      assert.equal(await page.evaluate(() => window.__skips), 3, `${where}: the corners of the button answer too`);
      // A thumb that was coming down on the shooting button when "Passer" took its place did not ask to skip.
      await page.evaluate(() => { const c = window.__ui.controls; c.setSkippable(false); c.setSkippable(true); });
      await page.mouse.click(cx, cy);
      assert.equal(await page.evaluate(() => window.__skips), 3, `${where}: a press in the first instant is not a skip`);
      await page.waitForTimeout(350);
      // The keyboard: Enter from anywhere, and the button can be reached with Tab and shows where the focus is.
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => window.__skips), 4, `${where}: Enter skips`);
      const focus = await page.evaluate(() => { const b = document.querySelector('.mh-skip'); b.focus(); return { is: document.activeElement === b, tab: b.tabIndex, type: b.tagName }; });
      assert.deepEqual(focus, { is: true, tab: 0, type: 'BUTTON' }, `${where}: a real button in the tab order`);
      await page.keyboard.press('Enter');
      assert.ok(await page.evaluate(() => window.__skips) >= 5, `${where}: Enter on the button skips`);
      await skippable(false);
      assert.equal((await measure()).shown, false, `${where}: gone when there is nothing to skip`);
    }
  });
});

test('a missing or late stylesheet never leaves a bare court: emergency styles, then the real ones', { timeout: TIMEOUT }, async () => {
  const probe = () => ({
    applied: getComputedStyle(document.documentElement).getPropertyValue('--mh-css').trim() === '1',
    fallback: !!document.querySelector('style[data-mh-css-fallback]'),
  });
  /** The main menu as a visitor meets it: is "Jouer" on top, inside the screen, and does it answer? */
  const menu = (page) => page.evaluate(() => {
    const b = document.querySelector('.mh-b-xl');
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const layer = getComputedStyle(document.querySelector('.mh-menus'));
    return { text: b.textContent.trim(), onTop: b.contains(top), inside: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 44, position: layer.position, z: Number(layer.zIndex) };
  });

  // 1. The sheet does not exist (a host page other than the landing page, a bad deployment).
  await withPage({ root, urlPath: '/dev/ui.html', width: 844, height: 390, timeout: TIMEOUT }, async (page, ctx) => {
    let asked = 0;
    await page.route('**/css/game.css*', (route) => { asked++; route.abort(); });
    await page.goto(`${ctx.server.url}/dev/ui.html?screen=main&touch=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: TIMEOUT });
    assert.deepEqual(await page.evaluate(probe), { applied: false, fallback: true });
    const m = await menu(page);
    assert.deepEqual(m, { text: STRINGS.menu.play, onTop: true, inside: true, position: 'absolute', z: 30 });
    const ready = await page.evaluate(async () => (await import('../js/game/ui/index.js')).stylesReady());
    assert.equal(ready, false, 'stylesReady() tells the host that the sheet is not there');
    assert.ok(asked >= 3, `the page's own link, then two attempts of the game (${asked} requests)`);
    assert.deepEqual(ctx.logs.filter((l) => !/Failed to load resource|ERR_FAILED/.test(l)).map((l) => l.replace(/^\[\w+\] /, '')), ['[game] css/game.css is not applied: the interface keeps its emergency styles']);
    // The match can be started, paused and left: every layer is usable.
    await page.click('.mh-b-xl');
    assert.equal(await page.evaluate(() => window.__ui.menus.isOpen()), false);
    const hud = await page.evaluate(() => {
      const box = (sel) => { const e = document.querySelector(sel); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; };
      // Marks that the real sheet draws as a badge must not be left as bare characters in front of the words.
      const bare = [...document.querySelectorAll('.mh-hud *')].filter((e) => e.children.length === 0 && /^[^\p{L}\p{N}\s]$/u.test(e.textContent) && getComputedStyle(e).display !== 'none' && !e.closest('button')).map((e) => `${e.className} "${e.textContent}"`);
      return { score: box('.mh-sb'), pause: box('.mh-pause'), shoot: box('.mh-btn-b'), pass: box('.mh-btn-a'), tipBadge: getComputedStyle(document.querySelector('.mh-tip-i')).display, bare };
    });
    assert.deepEqual(hud, { score: true, pause: true, shoot: true, pass: true, tipBadge: 'none', bare: [] });
    await page.click('.mh-pause');
    assert.equal(await page.evaluate(() => document.querySelector('.mh-menus').dataset.screen), 'pause');
  });

  // 2. The page links nothing and the sheet is slow: emergency styles meanwhile, the real ones after.
  await withPage({ root, urlPath: '/dev/ui.html', width: 844, height: 390, timeout: TIMEOUT }, async (page, ctx) => {
    let release;
    const gate = new Promise((done) => { release = done; });
    await page.route('**/dev/ui.html*', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace(/<link rel="stylesheet"[^>]*data-mh-css>/, '') });
    });
    await page.route('**/css/game.css*', async (route) => { await gate; await route.continue(); });
    await page.goto(`${ctx.server.url}/dev/ui.html?screen=main`, { waitUntil: 'commit' });
    await page.waitForFunction(() => !!document.querySelector('.mh-menus.is-open'), null, { timeout: TIMEOUT });
    assert.deepEqual(await page.evaluate(probe), { applied: false, fallback: true });
    assert.equal(await page.evaluate(() => document.querySelectorAll('link[data-mh-css]').length), 1, 'the game asked for the sheet itself');
    assert.equal((await menu(page)).onTop, true);
    release();
    await page.waitForFunction(() => window.__ready === true, null, { timeout: TIMEOUT });
    await page.waitForFunction(() => !document.querySelector('style[data-mh-css-fallback]'), null, { timeout: TIMEOUT });
    assert.deepEqual(await page.evaluate(probe), { applied: true, fallback: false });
    assert.equal(await page.evaluate(async () => (await import('../js/game/ui/index.js')).stylesReady()), true);
    assert.deepEqual(ctx.logs, []);
  });
});
