// Scripted checks of the landing page (about 450 checks in a headless browser, a few minutes).
// Usage, from the root of the site: node tools/site-test.mjs
// It needs Node 22 and the "playwright" package with its Chromium. It ends with "ALL OK" and exit
// code 0 when every check passes. Screenshots of a few states go to a temporary folder, or to the
// folder named by the environment variable SITE_TEST_OUT.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './browser.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.SITE_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'site-test-'));
fs.mkdirSync(`${OUT}/p4`, { recursive: true });
const server = await startServer(ROOT);
const browser = await chromium.launch();
// Every context of this file is a visitor with the data saver on, so that the page does not warm the cache for the game
// (js/site.js, warmGame) in the middle of a check that counts requests or console lines. Section 30 tests the warming
// itself with plainContext(), against a server that answers like an ordinary host (tools/site-test-host.mjs).
const plainContext = browser.newContext.bind(browser);
const DATA_SAVER = () => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' }, configurable: true });
browser.newContext = async (options) => { const c = await plainContext(options); await c.addInitScript(DATA_SAVER); return c; };
let failures = 0;
const allRequests = [];
// Usage: node tools/site-test.mjs            every section
//        node tools/site-test.mjs 9 18 22    only these sections (the blocks that start with "// N.")
//        MUTATE=name node tools/site-test.mjs 22   the same against a page with one fix undone, to see the check fail (see MUTATIONS)
const only = process.argv.slice(2);
const want = (n) => only.length === 0 || only.includes(String(n));
const MUTATIONS = {
  // file, what to find, what to put: each undoes one fix of the review pass
  'no-reveal': ['js/site.js', 'if (reveal) status.scrollIntoView', 'if (false) status.scrollIntoView'],
  'no-css-wait': ['js/site.js', "try { await within(styles, GAME_CSS_WAIT_MS, 'css/game.css'); } catch (err) { forgetGameStyles(styles); throw err; }", ''],
  'watched-as-played': ['js/site.js', "if (result.watched === true) return { us, them, outcome: 'watched', penalties };\n  if (typeof result.won !== 'boolean') return null;", ''],
  'brand-24rem': ['css/site.css', '@media (max-width: 28rem) {\n  .brand-text { display: none; }', '@media (max-width: 24rem) {\n  .brand-text { display: none; }'],
  'no-landscape': ['css/site.css', '(orientation: landscape) and (max-height: 35rem)', '(orientation: landscape) and (max-height: 1rem)'],
  'weak-invalid': ['css/site.css', ".field :is(input, select, textarea)[aria-invalid='true']", ".field [aria-invalid='true']"],
  'note-overlay': ['css/site.css', '.game-stage { position: absolute; inset: var(--note-h) 0 0 0; }', '.game-stage { position: absolute; inset: 0; }'],
  'preview-stuck': ['js/site.js', 'if (CLUB.preview === true) return;', 'if (CLUB.preview !== undefined) return;'],
  'old-town': ['js/config.js', "city: 'Schœlcher'", "city: 'Schoelcher'"],
  'poster-headline': ['css/site.css', '.hero-scene.has-poster ~ .hero-in h1 { font-size: clamp(2.2rem, 7vw, 5.9rem); }', ''],
  'poster-shade': ['css/site.css', 'rgba(8, 31, 68, .7) 50%, rgba(8, 36, 84, .3) 59%', 'rgba(8, 31, 68, .2) 50%, rgba(8, 36, 84, .1) 59%'],
  'poster-strip': ['css/site.css', 'height: 290%; transform: translateY(-24.5%);', 'height: 100%;'],
  'poster-tall': ['css/site.css', 'min(860px, 76vw)', '860px'],
  'poster-buttons': ['css/site.css', 'padding-inline: clamp(.7rem, 2vw, 1.7rem); font-size: clamp(.9rem, 2.6vw, 1.45rem);', ''],
  'warm-data-saver': ['js/site.js', "line.saveData === true || ", ''],
  'warm-slow-line': ['js/site.js', "/^(slow-2g|2g|3g)$/.test(line.effectiveType || '')", 'false'],
  'warm-reduced-data': ['js/site.js', "return !!(window.matchMedia && window.matchMedia('(prefers-reduced-data: reduce)').matches);", 'return false;'],
  'warm-no-store': ['js/site.js', "if (cc.includes('no-store')) return false;", ''],
  'warm-before-load': ['js/site.js', "if (document.readyState === 'complete') loaded(); else window.addEventListener('load', loaded, { once: true });", 'warmGame();'],
  'warm-dynamic': ['js/site.js', "|\\bimport\\s*\\(\\s*['\"]([^'\"\\n]+)['\"]\\s*\\)/g;", '/g;'],
  'warm-off': ['js/site.js', 'reveal: initReveal, warm: initWarm };', 'reveal: initReveal };'],
  'always-js': ['index.html', "var check = function () { if (!on()) root.classList.remove('js'); };", 'var check = function () {}; on = function () { return true; };'],
};
const mutation = process.env.MUTATE ? MUTATIONS[process.env.MUTATE] : null;
if (process.env.MUTATE && !mutation) throw new Error(`unknown MUTATE, choose one of: ${Object.keys(MUTATIONS).join(', ')}`);
async function mutate(context) {
  if (!mutation) return;
  const [file, find, put] = mutation;
  await context.route(`**/${file}`, (route) => {
    const src = fs.readFileSync(`${ROOT}/${file}`, 'utf8');
    if (!src.includes(find)) throw new Error(`MUTATE ${process.env.MUTATE}: text not found in ${file}`);
    route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript', body: src.split(find).join(put) });
  });
}
const ok = (cond, label, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? ' :: ' + extra : ''}`); if (!cond) failures++; };

const STUB = `export async function launchGame(container, opts) {
  window.__stub = { opts, destroyed: 0 };
  const b1 = document.createElement('button'); b1.id = 'stub-join'; b1.textContent = 'join';
  b1.onclick = () => opts.onJoin(window.__stubResult || { mode: 'match', score: [12, 9], won: true });
  const b2 = document.createElement('button'); b2.id = 'stub-exit'; b2.textContent = 'exit'; b2.onclick = () => opts.onExit();
  container.append(b1, b2);
  return { destroy() { window.__stub.destroyed++; } };
}`;

async function open({ width = 1440, height = 900, stub = false, stubBody = STUB, routes = null, js = true, reduced = false, config = null, path = '/index.html', mobile = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile, javaScriptEnabled: js, reducedMotion: reduced ? 'reduce' : 'no-preference', permissions: ['clipboard-read', 'clipboard-write'] });
  await mutate(context);
  const page = await context.newPage();
  const logs = []; const requests = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e}`));
  page.on('request', (r) => { requests.push(r.url()); allRequests.push(r.url()); });
  if (stub) await page.route('**/js/game/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: stubBody }));
  if (routes) await routes(page);
  if (config) await page.route('**/js/config.js', async (route) => {
    const src = fs.readFileSync(`${ROOT}/js/config.js`, 'utf8');
    route.fulfill({ contentType: 'text/javascript', body: config(src) });
  });
  await page.goto(server.url + path, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  return { page, logs, requests, context };
}

// 1. plain load: network and console
if (want('1')) {
  const { page, logs, requests, context } = await open();
  ok(logs.length === 0, 'load: no console error or warning', logs.join(' | '));
  ok(requests.every((u) => u.startsWith(server.url)), 'load: every request is same-origin', requests.filter((u) => !u.startsWith(server.url)).join(' '));
  ok(!requests.some((u) => /\/js\/game\/|\/vendor\/|\/assets\/(athletes|motion)\//.test(u)), 'load, data saver on: no engine or game asset requested before the click');
  console.log('     requests:', requests.map((u) => u.replace(server.url, '')).join('  '));
  const text = await page.evaluate(() => document.body.innerText + ' ' + document.title + ' ' + Array.from(document.querySelectorAll('[aria-label],[placeholder],meta[content]')).map((e) => (e.getAttribute('aria-label') || '') + (e.getAttribute('placeholder') || '') + (e.getAttribute('content') || '')).join(' '));
  ok(!/[\u2013\u2014\u2012\u2015]/.test(text), 'copy: no em dash or en dash in visible text');
  const bad = text.match(/.{12}\u0020[:;!?](?=\s|$)/g);
  ok(!bad, 'copy: no ordinary space before : ; ! ?', bad ? bad.slice(0, 5).join(' / ') : '');
  ok(!/'/.test(await page.evaluate(() => document.querySelector('main').innerText)), 'copy: no straight apostrophe in main text');
  await context.close();
}

// 2. game missing: clear French failure, retry, close, focus back
if (want('2')) {
  const { page, logs, requests, context } = await open({ routes: (p) => p.route('**/js/game/main.js*', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })) });
  await page.locator('.hero [data-play]').click();
  await page.waitForFunction(() => !document.querySelector('#game-retry').hidden, null, { timeout: 5000 });
  const t = await page.locator('#game-wait').innerText();
  ok(/n’a pas pu démarrer/i.test(t), 'missing game: French error message shown', t.replace(/\n/g, ' / '));
  ok(await page.evaluate(() => document.documentElement.classList.contains('game-open') && document.querySelector('main').hasAttribute('inert')), 'missing game: page behind is inert and scroll locked');
  ok(logs.every((l) => /404|Failed to load resource|\[site\] game TypeError/.test(l)), 'missing game: only the expected 404 and its report in the console', logs.join(' | '));
  await page.screenshot({ path: `${OUT}/t-game-error.png` });
  await page.locator('#game-retry').click();
  await page.waitForTimeout(400);
  ok(requests.filter((u) => /game\/main\.js/.test(u)).length === 2, 'missing game: retry requests the module again', requests.filter((u) => /game\/main\.js/.test(u)).join(' '));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => document.querySelector('#game-overlay').hidden && !document.querySelector('main').hasAttribute('inert') && !document.documentElement.classList.contains('game-open')), 'missing game: Escape closes the overlay');
  ok(await page.evaluate(() => document.activeElement && document.activeElement.matches('.hero [data-play]')), 'missing game: focus returns to the button');
  ok(await page.evaluate(() => !(history.state && history.state.mucGame)), 'missing game: history entry removed');
  // error panel -> join link
  await page.locator('.hero [data-play]').click();
  await page.waitForFunction(() => !document.querySelector('#game-join').hidden);
  await page.locator('#game-join').click();
  await page.waitForFunction(() => { const r = document.querySelector('#inscription').getBoundingClientRect(); return r.top < 200 && r.top > -200; }, null, { timeout: 4000 }).catch(() => {});
  ok(await page.evaluate(() => { const r = document.querySelector('#inscription').getBoundingClientRect(); return document.querySelector('#game-overlay').hidden && r.top < 200 && r.top > -200; }), 'missing game: "Rejoindre le club" closes and scrolls to the form');
  await context.close();
}

// 3. stubbed game: launch options, onJoin, onExit, back button
if (want('3')) {
  const { page, logs, context } = await open({ stub: true });
  await page.locator('.hero [data-play]').click();
  await page.waitForSelector('#stub-join');
  ok(await page.evaluate(() => document.querySelector('#game-wait').hidden && document.querySelector('#game-x').hidden && document.querySelector('#game-wait').offsetParent === null), 'stub game: wait panel and close cross hidden once running');
  ok(await page.evaluate(() => window.__stub.opts.club && window.__stub.opts.club.short === 'MUC' && Array.isArray(window.__stub.opts.club.kits) && typeof window.__stub.opts.onExit === 'function' && typeof window.__stub.opts.onJoin === 'function'), 'stub game: launchGame(container, { club, onExit, onJoin })');
  const box = await page.locator('#game-overlay').boundingBox();
  ok(box.width === 1440 && box.height === 900, 'stub game: overlay fills the viewport', JSON.stringify(box));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => !document.querySelector('#game-overlay').hidden), 'stub game: Escape is left to the running game');
  await page.locator('#stub-join').click();
  await page.waitForFunction(() => { const r = document.querySelector('#inscription').getBoundingClientRect(); return r.top < 200 && r.top > -200; }, null, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(300);
  const note = await page.locator('#game-result-note').innerText();
  ok(/Victoire 12 à 9/.test(note), 'onJoin: friendly line mentions the result', note);
  ok(await page.evaluate(() => window.__stub.destroyed === 1 && document.querySelector('#game-overlay').hidden && document.querySelector('#game-stage').childElementCount === 0), 'onJoin: game destroyed and overlay closed');
  ok(await page.evaluate(() => { const r = document.querySelector('#game-result-note').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight && document.activeElement.id === 'game-result-note'; }), 'onJoin: the form section is in view and focused');
  ok(/PS\u00a0: je viens de gagner 12 à 9/.test(await page.locator('#msg-preview').innerText()), 'onJoin: the prepared message carries the result');
  await page.screenshot({ path: `${OUT}/t-join-after-game.png` });
  // other results
  for (const [res, re] of [[{ mode: 'match', score: [7, 11], won: false }, /perdu 7 à 11/], [{ mode: 'match', score: [8, 8], won: false }, /8 partout/], [{ mode: 'penalties', score: [4, 3], won: true }, /Séance de 7 mètres gagnée 4 à 3/], [{ mode: 'penalties', score: [2, 3], won: false }, /Séance de 7 mètres perdue 2 à 3/], [undefined, /Bien joué/], [{ score: ['x'] }, /Bien joué/],
    [{ mode: 'match', score: [5, 1], won: null, watched: true }, /^Tu as vu le jeu\..*Dis au club que tu veux essayer/], [{ mode: 'match', score: [5, 1] }, /^Bien joué/], [{ mode: 'match', score: [5, 1], won: null }, /^Bien joué/]]) {
    await page.evaluate((r) => { window.__stubResult = r === null ? undefined : r; if (r === null) window.__stubResult = { bogus: true }; }, res === undefined ? null : res);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.hero [data-play]').click();
    await page.waitForSelector('#stub-join');
    await page.locator('#stub-join').click();
    await page.waitForTimeout(700);
    const n = await page.locator('#game-result-note').innerText();
    ok(re.test(n), `onJoin result ${JSON.stringify(res)}`, n);
    if (res && res.won !== true && res.won !== false) {
      const pv = await page.locator('#msg-preview').innerText();
      ok(!/gagn|Victoire|perdu|partout/i.test(n) && !/PS\u00a0:|gagn|perdu|dans le jeu/i.test(pv), `onJoin result ${JSON.stringify(res)}: no win or loss claimed on the page or in the message`, pv.split('\n').slice(-2).join(' / '));
    }
  }
  // onExit
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.hero [data-play]').click();
  await page.waitForSelector('#stub-exit');
  await page.locator('#stub-exit').click();
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => document.querySelector('#game-overlay').hidden && document.activeElement.matches('.hero [data-play]')), 'onExit: overlay closed, focus back on the button');
  // browser back closes the game
  await page.locator('.hero [data-play]').click();
  await page.waitForSelector('#stub-exit');
  const url = page.url();
  await page.goBack();
  await page.waitForTimeout(400);
  ok(page.url() === url && await page.evaluate(() => document.querySelector('#game-overlay').hidden), 'back button closes the game and stays on the page');
  ok(logs.length === 0, 'stub game: no console error', logs.join(' | '));
  await context.close();
}

// 4. age finder and form
if (want('4')) {
  const { page, logs, context } = await open();
  await page.locator('#age-input').scrollIntoViewIfNeeded();
  for (const [age, keys, re] of [['2', [], /patience/], ['4', ['baby'], /BabyHand/], ['8', ['ecole'], /école de hand/], ['13', ['jeunes'], /équipe jeunes/], ['16', ['jeunes', 'seniors'], /limite/], ['35', ['seniors', 'loisir'], /deux possibilités/], ['', [], /bonne case/]]) {
    await page.locator('#age-input').fill(age).catch(() => {});
    const got = await page.evaluate(() => Array.from(document.querySelectorAll('.group.is-match')).map((n) => n.dataset.group));
    const txt = await page.locator('#age-result').innerText();
    ok(JSON.stringify(got) === JSON.stringify(keys) && re.test(txt), `age ${age || '(empty)'} -> ${keys.join('+') || 'none'}`, txt);
  }
  await page.locator('#age-input').fill('8');
  ok(await page.locator('#f-group').inputValue() === 'ecole', 'age finder preselects the group in the form');
  ok(await page.evaluate(() => document.querySelector('#join-form').elements.who.value === 'enfant') && /que mon enfant essaie/.test(await page.locator('#msg-preview').innerText()), 'age finder: a child group preselects "Pour mon enfant" and the message follows');
  await page.locator('label.pill:has(input[value="moi"])').click();
  await page.locator('#age-input').fill('7');
  ok(await page.evaluate(() => document.querySelector('#join-form').elements.who.value === 'moi'), 'age finder: a choice made by the visitor is not overridden');
  await page.locator('.group[data-group="loisir"] [data-pick-group]').click();
  await page.waitForTimeout(900);
  ok(await page.locator('#f-group').inputValue() === 'loisir', '"Demander ce groupe" preselects the group');
  // empty submit
  await page.locator('#mail-btn').click();
  ok(await page.evaluate(() => !document.querySelector('#f-name-err').hidden && !document.querySelector('#f-contact-err').hidden && !document.querySelector('#f-consent-err').hidden && document.activeElement.id === 'f-name' && document.querySelector('#f-name').getAttribute('aria-invalid') === 'true'), 'form: empty submit shows the three errors and focuses the first');
  ok(await page.evaluate(() => document.querySelector('#mail-link').getAttribute('href') === '#inscription'), 'form: nothing prepared while invalid');
  await page.screenshot({ path: `${OUT}/t-form-errors.png` });
  await page.locator('#f-name').fill('Léa');
  await page.locator('label.pill:has(input[value="enfant"])').click();
  await page.locator('#f-contact').fill('lea@example.org');
  await page.locator('#f-message').fill('Ma fille a 8 ans & adore courir.\nLe mercredi nous arrange ?');
  await page.locator('#f-consent').check();
  // do not really navigate to mailto: record the click
  await page.evaluate(() => { document.querySelector('#mail-link').addEventListener('click', (e) => { e.preventDefault(); window.__mailClicked = e.currentTarget.getAttribute('href'); }); });
  await page.locator('#mail-btn').click();
  const href = await page.evaluate(() => window.__mailClicked);
  ok(typeof href === 'string' && href.startsWith('mailto:muchandball972@gmail.com?subject='), 'form: mailto prepared for the configured address', (href || '').slice(0, 90));
  const u = new URL(href);
  const body = decodeURIComponent(href.split('&body=')[1]);
  ok(/Envie de jouer au handball \(Léa\)/.test(decodeURIComponent(u.search)), 'form: subject carries the first name');
  ok(/Je m’appelle Léa et j’aimerais que mon enfant essaie le handball au MUC\./.test(body) && /Loisir adultes/.test(body) && /Ma fille a 8 ans & adore courir\.\r\nLe mercredi nous arrange \?/.test(body) && /Pour me répondre\u00a0: lea@example\.org/.test(body) && /J’accepte que le club utilise/.test(body), 'form: body holds every field', body.replace(/\r\n/g, ' / '));
  const status = await page.locator('#form-status').innerText();
  ok(/Rien n’est parti tant que tu ne l’as pas fait/.test(status), 'form: status says nothing was sent', status);
  await page.locator('#copy-btn').click();
  await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  ok(clip === (await page.locator('#msg-preview').evaluate((n) => n.textContent)), 'form: "Copier le message" puts the message in the clipboard');
  ok(/Message copié/.test(await page.locator('#form-status').innerText()), 'form: copy confirmation');
  const ch = await page.locator('#channels a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  ok(ch.length === 2 && ch[0].includes('facebook.com') && ch[1].includes('helloasso.com'), 'channels: Facebook and HelloAsso offered', ch.join(' '));
  await page.locator('#inscription').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/t-form-filled.png` });
  ok(logs.length === 0, 'form: no console error', logs.join(' | '));
  const stored = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie }));
  ok(stored.ls === 0 && stored.ss === 0 && stored.ck === '', 'privacy: no cookie, no storage');
  await context.close();
}

// 5. configuration variants
if (want('5')) {
  const noMail = (s) => s.replace("email: 'muchandball972@gmail.com'", "email: ''");
  let r = await open({ config: noMail });
  ok(await r.page.evaluate(() => document.querySelector('#mail-btn').hidden && /pas encore indiqué d’adresse/.test(document.querySelector('#form-status').textContent) && document.querySelectorAll('#channels a').length === 2), 'config without e-mail: no mail button, says what is missing, channels kept');
  await r.context.close();
  const nothing = (s) => noMail(s).replace(/facebook: '[^']*'/, "facebook: ''").replace(/helloasso: '[^']*'/, "helloasso: ''");
  r = await open({ config: nothing });
  const t = await r.page.locator('#channels-box').innerText();
  ok(/pas encore indiqué ses coordonnées/i.test(t) && /Il manque une adresse e-mail ou un lien/.test(t), 'config with nothing: says what is missing', t.replace(/\n/g, ' / '));
  ok(await r.page.evaluate(() => document.querySelector('[data-club-if="contact.helloasso"]').hidden), 'config with nothing: HelloAsso sentence hidden');
  ok(r.logs.length === 0, 'config with nothing: no console error', r.logs.join(' | '));
  await r.context.close();
  const full = (s) => s.replace('trainings: [],', "trainings: [{ group: 'École de hand', when: 'mercredi, 14 h à 15 h 30' }],").replace("fees: '',", "fees: 'Cotisation annuelle : 100 €.',").replace("mapUrl: '',", "mapUrl: 'https://www.openstreetmap.org/',").replace("phone: '',", "phone: '0696 12 34 56',").replace("name: 'Martinique Université Club Handball'", "name: 'Club Test'");
  r = await open({ config: full });
  const club = await r.page.locator('#club').innerText();
  ok(/École de hand\u00a0: mercredi, 14 h à 15 h 30/.test(club) && /Cotisation annuelle : 100 €\./.test(club) && !/changent chaque saison et selon/.test(club) && /Voir sur une carte/.test(club) && /Club Test/.test(club), 'config filled: trainings, fees, map link and name shown', club.replace(/\n/g, ' / ').slice(0, 400));
  ok(await r.page.evaluate(() => Array.from(document.querySelectorAll('#channels a')).some((a) => a.getAttribute('href') === 'tel:0696123456')), 'config filled: phone channel offered');
  await r.context.close();
}

// 6. without JavaScript
if (want('6')) {
  const { page, context, requests } = await open({ js: false, width: 1440 });
  const st = await page.evaluate ? null : null;
  const vis = await page.locator('[data-play]').evaluateAll((ns) => ns.filter((n) => n.offsetParent !== null).length).catch(() => -1);
  ok(vis === -1 || vis === 0, 'no JS: play buttons hidden', String(vis));
  await page.screenshot({ path: `${OUT}/t-nojs-top.png` });
  await page.screenshot({ path: `${OUT}/t-nojs-full.png`, fullPage: true });
  ok(!requests.some((u) => /\.js(\?|$)/.test(u)), 'no JS: no script requested');
  await context.close();
}

// 7. reduced motion
if (want('7')) {
  const { page, context } = await open({ reduced: true });
  ok(await page.evaluate(() => !document.documentElement.classList.contains('reveal-on') && getComputedStyle(document.querySelector('.scene-ball')).animationName === 'none' && getComputedStyle(document.documentElement).scrollBehavior === 'auto'), 'reduced motion: no reveal, no animation, no smooth scroll');
  await context.close();
}

// 8. keyboard only
if (want('8')) {
  const { page, context } = await open({ stub: true });
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement.classList.contains('skip') && document.activeElement.getBoundingClientRect().top >= 0), 'keyboard: first Tab shows the skip link');
  const seen = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); seen.push(await page.evaluate(() => { const a = document.activeElement; const cs = getComputedStyle(a); return `${a.tagName.toLowerCase()}:${(a.textContent || '').trim().slice(0, 18)}|${cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' ? 'ring' : 'NORING'}`; })); }
  console.log('     tab order:', seen.join('  >  '));
  ok(seen.every((s) => s.endsWith('ring')), 'keyboard: every stop has a visible focus ring');
  ok(seen.some((s) => s.startsWith('button:Jouer maintenant')), 'keyboard: hero play button reachable');
  await page.locator('.hero [data-play]').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#stub-exit');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.querySelector('#game-overlay').contains(document.activeElement)), 'keyboard: focus stays inside the game overlay');
  await page.evaluate(() => document.querySelector('#stub-exit').click());
  await page.waitForTimeout(500);
  await page.locator('#questions summary').first().focus();
  await page.keyboard.press('Enter');
  ok(await page.evaluate(() => document.querySelector('#questions details').open), 'keyboard: FAQ opens with Enter');
  await context.close();
}

// 9. widths: no horizontal overflow, hero actions above the fold
if (want('9')) for (const [w, h] of [[320, 640], [360, 720], [390, 844], [412, 915], [430, 932], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]]) {
  const { page, logs, context } = await open({ width: w, height: h });
  const m = await page.evaluate(() => {
    const over = [];
    for (const n of document.querySelectorAll('body *')) { const r = n.getBoundingClientRect(); if (r.width && r.right > innerWidth + 1 && !n.closest('.hero-scene, .dusk-art, .visually-hidden, [hidden]') && getComputedStyle(n).position !== 'absolute') over.push(n.tagName + '.' + n.className); }
    const btns = Array.from(document.querySelectorAll('.hero .btn')).map((b) => Math.round(b.getBoundingClientRect().bottom));
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, over: over.slice(0, 5), btns, ih: innerHeight };
  });
  ok(m.sw <= m.iw && m.over.length === 0, `width ${w}: no horizontal overflow`, JSON.stringify(m.over));
  ok(m.btns.every((b) => b <= m.ih), `width ${w}: both hero actions above the fold (${m.btns.join(', ')} <= ${m.ih})`);
  ok(logs.length === 0, `width ${w}: clean console`, logs.join(' | '));
  await context.close();
}

// 10. game module present but broken: every failure mode ends on the French failure panel
if (want('10')) for (const [label, body] of [
  ['module throws while loading', "throw new Error('boom at import');"],
  ['module has a syntax error', 'export async function launchGame( {'],
  ['module without launchGame', 'export const nothing = 1;'],
  ['launchGame throws', "export function launchGame(c) { c.append(document.createElement('canvas')); throw new Error('boom sync'); }"],
  ['launchGame rejects', "export async function launchGame(c) { c.append(document.createElement('canvas')); await new Promise((r) => setTimeout(r, 50)); throw new Error('boom async'); }"],
  ['module imports a missing file', "import './does-not-exist.js'; export async function launchGame() {}"],
]) {
  const { page, logs, context } = await open({ stub: true, stubBody: body });
  await page.locator('.hero [data-play]').click();
  const shown = await page.waitForFunction(() => !document.querySelector('#game-retry').hidden && !document.querySelector('#game-wait').hidden, null, { timeout: 8000 }).then(() => true, () => false);
  const t = shown ? await page.locator('#game-wait').innerText() : '';
  ok(shown && /n’a pas pu démarrer/i.test(t) && /Réessayer/i.test(t) && /Rejoindre le club/i.test(t) && /Fermer/i.test(t), `broken game (${label}): failure panel with retry, join and close`, t.replace(/\n/g, ' / '));
  ok(await page.evaluate(() => document.querySelector('#game-stage').childElementCount === 0 && document.querySelector('#game-x').hidden), `broken game (${label}): nothing of the game left on stage`);
  ok(!logs.some((l) => l.startsWith('[pageerror]')), `broken game (${label}): no uncaught exception`, logs.join(' | '));
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'game-wait-title'), `broken game (${label}): focus on the message`);
  await page.locator('#game-close').click();
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => document.querySelector('#game-overlay').hidden && !document.querySelector('main').hasAttribute('inert')), `broken game (${label}): "Fermer" gives the page back`);
  await context.close();
}

// 11. a game that loads slowly: the waiting panel is shown, closing cancels cleanly
if (want('11')) {
  const SLOW = `export async function launchGame(container, opts) { window.__slow = { destroyed: 0 }; await new Promise((r) => setTimeout(r, 1200)); return { destroy() { window.__slow.destroyed++; } }; }`;
  const { page, logs, context } = await open({ stub: true, stubBody: SLOW });
  await page.locator('.hero [data-play]').click();
  await page.waitForFunction(() => window.__slow);
  ok(await page.evaluate(() => !document.querySelector('#game-x').hidden), 'slow game: a close cross is available while the game starts');
  await page.locator('#game-x').click();
  await page.waitForTimeout(1600);
  ok(await page.evaluate(() => window.__slow.destroyed === 1 && document.querySelector('#game-overlay').hidden), 'slow game: closed during start-up, the late game is destroyed');
  ok(logs.length === 0, 'slow game: clean console', logs.join(' | '));
  await context.close();
}

// 12. the form never sends: no request leaves while filling, submitting and copying
if (want('12')) {
  const { page, requests, context } = await open();
  const before = requests.length;
  await page.evaluate(() => { document.querySelector('#mail-link').addEventListener('click', (e) => { e.preventDefault(); window.__mail = e.currentTarget.getAttribute('href'); }); });
  await page.locator('#f-name').fill('Yanis');
  await page.locator('#f-contact').fill('0696 00 00 00');
  await page.locator('#f-consent').check();
  await page.locator('#mail-btn').click();
  await page.locator('#copy-btn').click();
  await page.waitForTimeout(400);
  ok(requests.length === before, 'form: no network request at all while preparing the message', requests.slice(before).join(' '));
  ok(await page.evaluate(() => typeof window.__mail === 'string' && window.__mail.startsWith('mailto:')), 'form: the only action is a mailto: link');
  const formEl = await page.evaluate(() => { const f = document.querySelector('#join-form'); return { action: f.getAttribute('action'), method: f.getAttribute('method') }; });
  ok(formEl.action === null && formEl.method === null, 'form: no action and no method on the form element');
  await context.close();
}

// 13. poster: shown when configured and present; the illustration stays otherwise
if (want('13')) {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  // whatever js/config.js says today (the site now ships its poster), each case sets the line it needs
  const line = /^  poster: '[^']*',$/m;
  ok(line.test(fs.readFileSync(`${ROOT}/js/config.js`, 'utf8')), 'poster: js/config.js has its one "poster:" line');
  const withPoster = (s) => s.replace(line, "  poster: 'assets/site/poster.jpg',");
  const withoutPoster = (s) => s.replace(line, "  poster: '',");
  let r = await open({ config: withPoster, routes: (page) => page.route('**/assets/site/poster.jpg', (route) => route.fulfill({ contentType: 'image/png', body: png })) });
  await r.page.waitForTimeout(300);
  ok(await r.page.evaluate(() => document.querySelector('#hero-scene').classList.contains('has-poster') && !!document.querySelector('#hero-scene img') && getComputedStyle(document.querySelector('#hero-scene .scene')).display === 'none'), 'poster configured and present: image replaces the illustration');
  ok(r.logs.length === 0, 'poster present: clean console', r.logs.join(' | '));
  await r.context.close();
  r = await open({ config: withoutPoster });
  ok(!r.requests.some((u) => /poster/.test(u)) && await r.page.evaluate(() => getComputedStyle(document.querySelector('#hero-scene .scene')).display !== 'none'), 'poster not configured: no probe request, illustration shown');
  await r.context.close();
  r = await open({ config: withPoster, routes: (page) => page.route('**/assets/site/poster.jpg', (route) => route.fulfill({ status: 404, body: '' })) });
  await r.page.waitForTimeout(300);
  ok(await r.page.evaluate(() => !document.querySelector('#hero-scene').classList.contains('has-poster') && !document.querySelector('#hero-scene img') && getComputedStyle(document.querySelector('#hero-scene .scene')).display !== 'none'), 'poster configured but missing: illustration stays');
  await r.context.close();
}

// 14. credits and licences: on the page (with and without JavaScript) and in the README
if (want('14')) {
  const CMU = 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.';
  for (const js of [true, false]) {
    const { page, context } = await open({ js });
    const t = (await page.locator('footer .credits').evaluate((n) => n.textContent)).replace(/\s+/g, ' ');
    ok(t.includes(CMU) && /three\.js/.test(t) && /MIT/.test(t) && /Barlow/.test(t) && /SIL Open Font Licen[sc]e/.test(t) && /MakeHuman/.test(t) && /CC0/.test(t), `credits (${js ? 'with' : 'without'} JS): three.js MIT, Barlow OFL, MakeHuman CC0, CMU sentence verbatim`);
    if (js) {
      await page.locator('footer .credits summary').focus();
      await page.keyboard.press('Enter');
      ok(await page.evaluate(() => document.querySelector('footer .credits').open && document.querySelector('footer .credits li').getBoundingClientRect().height > 0), 'credits: open with the keyboard');
    }
    await context.close();
  }
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
  const flat = readme.replace(/\s+/g, ' ');
  ok(/## .*Crédits et licences/.test(readme) && flat.includes(CMU) && /three\.js/.test(flat) && /MIT/.test(flat) && /Barlow/.test(flat) && /SIL Open Font Licen[sc]e/.test(flat) && /MakeHuman/.test(flat) && /CC0/.test(flat), 'README: "Crédits et licences" names the four sources, CMU sentence verbatim');
  for (const rel of ['vendor/three/LICENSE', 'assets/fonts/OFL-Barlow.txt', 'assets/athletes/LICENSE-MakeHuman-CC0.md', 'assets/motion/CREDITS-CMU.md', 'js/config.js', 'css/site.css', 'js/site.js', 'index.html']) {
    ok(!readme.includes(rel) || fs.existsSync(`${ROOT}/${rel}`), `README: ${rel} exists`);
  }
  const cfg = fs.readFileSync(`${ROOT}/js/config.js`, 'utf8');
  const keys = Array.from(readme.matchAll(/`((?:place|contact|form)\.[a-zA-Z]+|name|short|federation|teamsSeen|trainings|fees|kits|boardMessages|poster|gameTeams)`/g)).map((m) => m[1].split('.').pop());
  const missing = [...new Set(keys)].filter((k) => !new RegExp(`\\b${k}:`).test(cfg));
  ok(keys.length > 10 && missing.length === 0, 'README: every configuration key it names exists in js/config.js', missing.join(' '));
}

// 15. typography of the source files (strings that tests may not display)
if (want('15')) {
  const DASH = /[\u2012\u2013\u2014\u2015]/;
  for (const rel of ['index.html', 'js/site.js', 'js/config.js', 'css/site.css', 'README.md']) {
    const src = fs.readFileSync(`${ROOT}/${rel}`, 'utf8');
    const line = src.split('\n').findIndex((l) => DASH.test(l));
    ok(line < 0, `${rel}: no em dash or en dash`, line < 0 ? '' : `line ${line + 1}`);
  }
  const html = fs.readFileSync(`${ROOT}/index.html`, 'utf8');
  ok(!/(href|src)="\//.test(html) && !/url\(\s*['"]?\//.test(fs.readFileSync(`${ROOT}/css/site.css`, 'utf8')), 'relative URLs only (no leading slash)');
  const ext = Array.from(html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)).map((m) => m[1]);
  const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
  ok(ext.every((u) => /^https:\/\/www\.(facebook|helloasso)\.com\//.test(u) || u === canonical), 'index.html: the only absolute links are the club links (Facebook, HelloAsso) and the site\'s own canonical address', ext.join(' '));
  const js = fs.readFileSync(`${ROOT}/js/site.js`, 'utf8');
  ok(!/\b(XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|document\.cookie|alert|confirm|prompt)\s*\(/.test(js) && !/localStorage|sessionStorage|document\.cookie/.test(js), 'site.js: nothing sent, no storage, no cookie, no alert');
  // the one network call is the warming of the game's code: a plain GET (no method, body or header) of an address of this site
  const calls = js.match(/\bfetch\s*\([^\n]*/g) || [];
  ok(calls.length === 1 && /^fetch\(url, \{ priority: 'low' \}\);/.test(calls[0]) && js.includes("href.startsWith(`${location.origin}/`)") && !/fetch\([^)]*(method|body|headers)/.test(js), 'site.js: its only network call reads this site\'s own files (warming), and sends nothing', calls.join(' | '));
}

// 16. no JavaScript: the club can still be reached
if (want('16')) {
  const { page, context } = await open({ js: false, width: 360, height: 720 });
  const links = await page.locator('#inscription a').evaluateAll((as) => as.filter((a) => a.offsetParent !== null).map((a) => a.getAttribute('href')));
  ok(links.some((h) => /facebook\.com/.test(h)) && links.some((h) => /helloasso\.com/.test(h)) && links.some((h) => /^mailto:/.test(h)), 'no JS: Facebook, HelloAsso and e-mail links visible in the form section', links.join(' '));
  ok(await page.evaluate(() => { const f = document.querySelector('#join-form'); return f.offsetParent === null; }), 'no JS: the form (which needs JavaScript) is not shown');
  ok(await page.evaluate(() => Array.from(document.querySelectorAll('.reveal')).every((n) => getComputedStyle(n).opacity === '1')), 'no JS: nothing stays hidden waiting for a script');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no JS: no horizontal overflow at 360');
  await context.close();
}

// 16b. copy refused by the browser: the message is selected and the page says so
if (want('16b')) {
  const { page, logs, context } = await open();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
    document.execCommand = () => false;
  });
  await page.locator('#f-name').fill('Inès');
  await page.locator('#f-contact').fill('ines@example.org');
  await page.locator('#f-consent').check();
  await page.locator('#copy-btn').click();
  await page.waitForTimeout(200);
  const st = await page.locator('#form-status').innerText();
  const selected = await page.evaluate(() => String(window.getSelection()));
  ok(/n’a pas marché/.test(st) && /Je m’appelle Inès/.test(selected), 'copy refused: status explains and the message is selected for a manual copy', st);
  ok(logs.length === 0, 'copy refused: clean console', logs.join(' | '));
  await context.close();
}

// 16c. the real game module, when the integration engineer has delivered it: it must at least load and start
if (want('16c') && fs.existsSync(`${ROOT}/js/game/main.js`)) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await context.newPage();
  const logs = []; const foreign = [];
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e}`));
  page.on('request', (r) => { allRequests.push(r.url()); if (!r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url())) foreign.push(r.url()); });
  await page.goto(`${server.url}/index.html`, { waitUntil: 'load' });
  await page.locator('.hero [data-play]').click();
  const state = await page.waitForFunction(() => {
    if (!document.querySelector('#game-retry').hidden) return 'error';
    return document.querySelector('#game-stage').childElementCount > 0 && document.querySelector('#game-wait').hidden ? 'started' : false;
  }, null, { timeout: 120000 }).then((h) => h.jsonValue(), () => 'timeout');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${OUT}/t-real-game.png` });
  ok(state === 'started', 'real game: main.js loads and launchGame takes over the overlay', `${state} ${logs.slice(0, 3).join(' | ')}`);
  ok(foreign.length === 0, 'real game: no request to another host', foreign.slice(0, 3).join(' '));
  ok(logs.length === 0, 'real game: no console error in the first seconds', logs.slice(0, 3).join(' | '));
  await context.close();
} else if (want('16c')) {
  console.log('skip real game: js/game/main.js is not there yet');
}

// 18. header on every phone width: the two buttons stay inside the page (page-1)
if (want('18')) {
  const { page, context } = await open({ width: 320, height: 700 });
  const bad = [];
  for (let w = 320; w <= 520; w += 1) {
    await page.setViewportSize({ width: w, height: 700 });
    const m = await page.evaluate(async () => {
      await document.fonts.ready; // the name's font is asked for when the name first shows
      const r = (sel) => document.querySelector(sel).getBoundingClientRect();
      const name = document.querySelector('.brand-text');
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, join: r('.top-cta a').right, wrap: r('.top-in').right, brand: r('.brand').right, play: r('.top-cta button').left, cut: name.getClientRects().length > 0 && name.scrollWidth > name.clientWidth + 1 };
    });
    if (m.sw > m.iw || m.join > m.wrap + 0.5 || m.brand > m.play || m.cut) bad.push(`${w}: scrollWidth ${m.sw}, "Rejoindre" ends at ${Math.round(m.join)} of ${Math.round(m.wrap)}${m.cut ? ', club name cut short' : ''}`);
  }
  ok(bad.length === 0, 'header: no overflow, "Rejoindre" whole and the club name never cut, at every width from 320 to 520 px', bad.slice(0, 4).join(' | '));
  // a wider fallback font must shrink the name, not push the button out
  await page.setViewportSize({ width: 460, height: 700 });
  await page.addStyleTag({ content: '.brand, .btn { font-family: Verdana, "DejaVu Sans", sans-serif !important; letter-spacing: .12em !important; }' });
  const f = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, join: document.querySelector('.top-cta a').getBoundingClientRect().right }));
  ok(f.sw <= f.iw && f.join <= f.iw, 'header: with a much wider font the buttons still fit at 460 px', JSON.stringify(f));
  await context.close();
}

// 19. a phone held sideways, and any low and wide window: headline and play button on the first screen (visiteur-6)
if (want('19')) for (const [w, h] of [[568, 320], [667, 375], [740, 360], [844, 390], [915, 412], [932, 430], [800, 480], [960, 500], [1024, 560], [1024, 561], [1280, 600]]) {
  const { page, context } = await open({ width: w, height: h, mobile: true });
  const m = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    return { h1: [Math.round(r('.hero h1').top), Math.round(r('.hero h1').bottom)], play: [Math.round(r('.hero [data-play]').top), Math.round(r('.hero [data-play]').bottom)], ih: innerHeight, iw: innerWidth, sw: document.documentElement.scrollWidth };
  });
  ok(m.h1[0] >= 60 && m.h1[1] < m.ih && m.play[1] <= m.ih, `landscape ${w}x${h}: headline (${m.h1.join(' to ')}) and "Jouer maintenant" (${m.play.join(' to ')}) within ${m.ih}`);
  ok(m.sw <= m.iw, `landscape ${w}x${h}: no horizontal overflow`);
  await context.close();
}

// 20. the script did not start: the page falls back to its plain version, nothing dead, nothing sent (page-3)
if (want('20')) {
  const plain = (page) => page.evaluate(() => {
    const shown = (n) => !!n && n.getClientRects().length > 0;
    const links = Array.from(document.querySelectorAll('#inscription .no-js a')).filter(shown).map((a) => a.getAttribute('href'));
    return {
      cls: document.documentElement.className,
      play: Array.from(document.querySelectorAll('[data-play]')).filter(shown).length,
      form: shown(document.querySelector('#join-form')),
      age: shown(document.querySelector('#age-input')),
      contact: links.some((h) => /facebook\.com/.test(h)) && links.some((h) => /helloasso\.com/.test(h)) && links.some((h) => /^mailto:/.test(h)),
      heroJoin: shown(document.querySelector('.hero a[href="#inscription"]')),
      note: shown(document.querySelector('.hero-note.no-js')),
    };
  });
  const typo = (s) => s.replace("fees: '',", "fees: 'Cotisation : demande à l'accueil',"); // the unescaped apostrophe the README warns about
  const cases = [
    ['typo in js/config.js', { config: typo }],
    ['js/config.js missing', { routes: (page) => page.route('**/js/config.js', (route) => route.fulfill({ status: 404, body: '' })) }],
    ['js/site.js not loaded', { routes: (page) => page.route('**/js/site.js', (route) => route.abort()) }],
    ['js/site.js missing', { routes: (page) => page.route('**/js/site.js', (route) => route.fulfill({ status: 404, body: '' })) }],
    ['a configuration value of the wrong kind', { config: (s) => s.replace("short: 'MUC',", 'short: 5,') }],
  ];
  for (const [label, options] of cases) {
    const { page, context } = await open({ width: 390, height: 800, ...options });
    const url = page.url();
    const p = await plain(page);
    ok(!/\bjs\b/.test(p.cls) && p.play === 0 && !p.form && !p.age, `script failure (${label}): no play button, no form, no age finder left on the page`, JSON.stringify(p));
    ok(p.contact && p.heroJoin && p.note, `script failure (${label}): the club's links, "Rejoindre le club" and the explanation are shown`, JSON.stringify(p));
    await page.evaluate(() => { const f = document.querySelector('#join-form'); f.elements.contact.value = 'lea@example.org'; f.requestSubmit(); });
    await page.waitForTimeout(300);
    ok(page.url() === url, `script failure (${label}): the form cannot put the visitor's contact in the address`, page.url().replace(server.url, ''));
    await context.close();
  }
  // js/site.js stalls: the visitor can already see the form; the browser must not send it, and after 10 s the page falls back
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
    await mutate(context);
    const page = await context.newPage();
    page.on('request', (r) => allRequests.push(r.url()));
    await page.clock.install();
    await page.route('**/js/site.js', () => { /* never answered */ });
    await page.goto(server.url + '/index.html', { waitUntil: 'commit' });
    await page.waitForSelector('#join-form', { state: 'attached' });
    await page.waitForSelector('footer', { state: 'attached' });
    const url = page.url();
    const early = await plain(page);
    await page.locator('#f-name').fill('Lea');
    await page.locator('#f-contact').fill('lea@example.org');
    await page.locator('#f-consent').check();
    await page.locator('#mail-btn').click();
    await page.waitForTimeout(300);
    ok(early.form && page.url() === url, 'script stalled: the form shown meanwhile is not sent by the browser', page.url().replace(server.url, ''));
    await page.clock.fastForward(10500);
    const late = await plain(page);
    ok(!/\bjs\b/.test(late.cls) && late.play === 0 && !late.form && late.contact, 'script stalled: after 10 s the page falls back to its plain version', JSON.stringify(late));
    await context.close();
  }
  // and when everything is fine, none of the fallback shows
  {
    const { page, context } = await open({ width: 390, height: 800 });
    const p = await plain(page);
    ok(/\bjs\b/.test(p.cls) && /\bsite-on\b/.test(p.cls) && p.play === 4 && p.form && p.age && !p.note && !p.contact, 'script running: play buttons and form shown, fallback hidden', JSON.stringify(p));
    const early = await page.evaluate(() => document.querySelector('head script:not([src]):not([type])') !== null);
    ok(early, 'script running: the class is set from the head, before the page is painted');
    await context.close();
  }
}

// 21. sharing: what Facebook, WhatsApp and the iOS home screen read (page-2)
if (want('21')) {
  const { page, context } = await open({ width: 800, height: 600 });
  const t = await page.evaluate(async () => {
    const meta = (k) => { const n = document.querySelector(`meta[property="${k}"], meta[name="${k}"]`); return n ? n.getAttribute('content') : null; };
    const link = (rel, extra = '') => { const n = document.querySelector(`link[rel="${rel}"]${extra}`); return n ? n.getAttribute('href') : null; };
    const size = (src) => new Promise((resolve) => { const i = new Image(); i.onload = () => resolve([i.naturalWidth, i.naturalHeight]); i.onerror = () => resolve(null); i.src = src; });
    const out = { image: meta('og:image'), tw: meta('twitter:image'), card: meta('twitter:card'), w: meta('og:image:width'), h: meta('og:image:height'), alt: meta('og:image:alt'), type: meta('og:image:type'), site: meta('og:site_name'), title: meta('og:title'), desc: meta('og:description'), url: meta('og:url'), canonical: link('canonical'), touch: link('apple-touch-icon'), png: link('icon', '[type="image/png"]'), svg: link('icon', '[type="image/svg+xml"]') };
    out.local = out.image ? out.image.replace(/^https:\/\/[^/]+\/(.*\/)?(?=assets\/site\/)/, '') : null;
    out.imageSize = out.local ? await size(out.local) : null;
    out.touchSize = out.touch ? await size(out.touch) : null;
    out.pngSize = out.png ? await size(out.png) : null;
    return out;
  });
  ok(/^https:\/\/[^/]+\/.*assets\/site\/[\w-]+\.jpg$/.test(t.image || '') && t.tw === t.image, 'share: og:image and twitter:image give the same absolute https address of a JPEG in assets/site/', `${t.image} ${t.tw}`);
  ok(t.imageSize && String(t.imageSize[0]) === t.w && String(t.imageSize[1]) === t.h && t.imageSize[0] >= 1200 && Math.abs(t.imageSize[0] / t.imageSize[1] - 1.905) < 0.02 && t.type === 'image/jpeg', 'share: the image exists and has the declared size, 1200 x 630 or larger in the same shape', JSON.stringify([t.local, t.imageSize, t.w, t.h]));
  const bytes = t.local && fs.existsSync(`${ROOT}/${t.local}`) ? fs.statSync(`${ROOT}/${t.local}`).size : 0;
  ok(bytes > 20000 && bytes < 300000, 'share: the image weighs less than 300 KB', `${bytes} bytes`);
  ok(t.card === 'summary_large_image' && !!t.site && !!t.title && !!t.desc && (t.alt || '').length > 20, 'share: card type, site name, title, description and a description of the image are there');
  ok(t.touchSize && t.touchSize[0] === 180 && t.touchSize[1] === 180 && !!t.pngSize && !!t.svg, 'icons: 180 x 180 apple-touch-icon, a PNG icon and the SVG icon', JSON.stringify([t.touch, t.touchSize, t.png, t.pngSize, t.svg]));
  const origin = (t.image || '').replace(/assets\/site\/.*$/, '');
  ok((t.url === null || t.url === origin) && (t.canonical === null || t.canonical === origin), 'share: og:url and canonical, when present, are the address the image is under', `${t.url} ${t.canonical} ${origin}`);
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
  const pending = /ADRESSE-DU-SITE/.test(t.image || '');
  ok(/og:image/.test(readme) && /twitter:image/.test(readme) && /ADRESSE-DU-SITE/.test(readme) && /partage\.jpg/.test(readme) && /og:title/.test(readme) && /og:description/.test(readme), 'README: the step "write the address of the site" and the sharing lines are explained');
  console.log(pending ? '     NOTE the address of the site is not written yet in index.html (og:image, twitter:image): shared links show no image until it is' : `     address of the site: ${origin}`);
  await context.close();
}

// 22. the confirmation under the form's buttons is seen, also when the button pressed sits at the bottom of the screen (visiteur-7)
if (want('22')) for (const [w, h] of [[844, 390], [667, 375], [390, 844]]) {
  const { page, context } = await open({ width: w, height: h, mobile: true });
  await page.evaluate(() => { document.querySelector('#mail-link').addEventListener('click', (e) => e.preventDefault()); });
  await page.locator('#f-name').fill('Yanis');
  await page.locator('#f-contact').fill('0696 00 00 00');
  await page.locator('#f-consent').check();
  // puts the button on the last line of the screen, so that the status line under it is outside
  const atBottom = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); window.scrollBy({ top: r.bottom - innerHeight, behavior: 'instant' }); const q = document.querySelector('#form-status').getBoundingClientRect(); return q.bottom > innerHeight + 8 || (q.height < 30 && q.top >= innerHeight - 30); }, sel);
  const seen = (text) => page.waitForFunction((t) => { const n = document.querySelector('#form-status'); const r = n.getBoundingClientRect(); return n.textContent.includes(t) && r.height > 0 && r.top >= 60 && r.bottom <= innerHeight + 1; }, text, { timeout: 4000 }).then(() => true, () => false);
  const hidden1 = await atBottom('#copy-btn');
  await page.locator('#copy-btn').tap();
  const rect = () => page.evaluate(() => { const r = document.querySelector('#form-status').getBoundingClientRect(); return `status ${Math.round(r.top)} to ${Math.round(r.bottom)} of ${innerHeight}: ${document.querySelector('#form-status').textContent.slice(0, 30)}`; });
  ok(await seen('Message copié') && hidden1, `form ${w}x${h}: "Copier le message" brings its confirmation into the screen`, `outside before: ${hidden1}, ${await rect()}`);
  const hidden2 = await atBottom('#mail-btn');
  await page.locator('#mail-btn').tap();
  ok(await seen('Ta messagerie devrait s’ouvrir') && hidden2, `form ${w}x${h}: "Ouvrir ma messagerie" brings its confirmation into the screen`, `outside before: ${hidden2}, ${await rect()}`);
  await context.close();
}

// 23. the game's stylesheet is part of the launch: missing or stalled, the failure panel shows (robustesse-8)
if (want('23')) {
  let blocked = true;
  const { page, logs, context } = await open({ stub: true, routes: (p) => p.route('**/css/game.css', (route) => (blocked ? route.fulfill({ status: 404, body: 'not found' }) : route.continue())) });
  await page.locator('.hero [data-play]').click();
  const shown = await page.waitForFunction(() => !document.querySelector('#game-retry').hidden && !document.querySelector('#game-wait').hidden, null, { timeout: 8000 }).then(() => true, () => false);
  ok(shown && await page.evaluate(() => !window.__stub && document.querySelector('#game-stage').childElementCount === 0 && !document.querySelector('link[data-mh-css]')), 'game.css missing: failure panel, the game is not started on an unstyled page');
  ok(!logs.some((l) => l.startsWith('[pageerror]')), 'game.css missing: no uncaught exception', logs.join(' | '));
  blocked = false;
  await page.locator('#game-retry').click();
  const started = await page.waitForSelector('#stub-join', { timeout: 8000 }).then(() => true, () => false);
  ok(started && await page.evaluate(() => { const l = document.querySelector('link[data-mh-css]'); return !!l && !!l.sheet && document.querySelector('#game-wait').hidden; }), 'game.css back: "Réessayer" loads the sheet and starts the game');
  await page.locator('#stub-exit').click();
  await page.waitForTimeout(500);
  await page.locator('.hero [data-play]').click();
  ok(await page.waitForSelector('#stub-join', { timeout: 8000 }).then(() => true, () => false) && await page.evaluate(() => document.querySelectorAll('link[data-mh-css]').length === 1), 'game.css: a second game reuses the sheet already loaded');
  await context.close();
}

// 23b. the same with a stylesheet that never arrives
if (want('23b')) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await mutate(context);
  const page = await context.newPage();
  page.on('request', (r) => allRequests.push(r.url()));
  await page.route('**/js/game/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: STUB }));
  await page.route('**/css/game.css', () => { /* never answered */ });
  await page.goto(server.url + '/index.html', { waitUntil: 'load' });
  await page.clock.install();
  await page.locator('.hero [data-play]').click();
  await page.waitForTimeout(800);
  const waiting = await page.evaluate(() => !document.querySelector('#game-wait').hidden && document.querySelector('#game-retry').hidden && !document.querySelector('#game-close').hidden && !window.__stub);
  await page.clock.fastForward(16000);
  const shown = await page.waitForFunction(() => !document.querySelector('#game-retry').hidden && !document.querySelector('#game-wait').hidden, null, { timeout: 5000 }).then(() => true, () => false);
  ok(waiting && shown && await page.evaluate(() => !window.__stub), 'game.css stalled: the loading panel (with "Fermer") stays, then the failure panel shows; the game is never started unstyled', `${waiting} ${shown}`);
  await context.close();
}

// 24. form and age cards: red invalid fields, borders at 3:1, readable dimmed cards (page-8)
if (want('24')) {
  const { page, context } = await open({ width: 390, height: 844, reduced: true });
  const CONTRAST = `(a, b) => { const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }; const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); }`;
  await page.locator('#mail-btn').scrollIntoViewIfNeeded();
  await page.locator('#mail-btn').click();
  const inv = await page.evaluate(() => ['#f-name', '#f-contact'].map((s) => { const cs = getComputedStyle(document.querySelector(s)); return [cs.borderTopColor, cs.backgroundColor]; }));
  ok(inv.every(([b, bg]) => b === 'rgb(179, 38, 30)' && bg !== 'rgb(255, 255, 255)'), 'form: fields in error have a red border and a tinted ground', JSON.stringify(inv));
  await page.locator('#f-name').hover();
  ok(await page.evaluate(() => getComputedStyle(document.querySelector('#f-name')).borderTopColor) === 'rgb(179, 38, 30)', 'form: a field in error stays red under the pointer');
  await page.locator('#f-name').fill('Léa');
  ok(await page.evaluate(() => getComputedStyle(document.querySelector('#f-name')).borderTopColor) !== 'rgb(179, 38, 30)', 'form: the red goes as soon as the visitor types');
  const borders = await page.evaluate(`(() => { const c = ${CONTRAST}; return ['#f-group', '#f-message', '#f-name', '.pill input:not(:checked) + span'].map((s) => [s, +c(getComputedStyle(document.querySelector(s)).borderTopColor, 'rgb(255, 255, 255)').toFixed(2)]); })()`);
  ok(borders.every(([, r]) => r >= 3), 'form: the borders that mark the fields reach 3:1 on the white card', JSON.stringify(borders));
  await page.locator('#age-input').fill('8');
  const dim = await page.evaluate(`(() => {
    const c = ${CONTRAST};
    const solid = (n) => { for (; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (!/, 0\\)$|transparent/.test(bg)) return bg; } return 'rgb(255, 255, 255)'; };
    const card = document.querySelector('.group.is-dim');
    const opacity = (n) => { let o = 1; for (; n; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o; };
    return { count: document.querySelectorAll('.group.is-dim').length, texts: ['h3', 'p:not(.group-age)', '.group-age', 'a'].map((s) => { const n = card.querySelector(s); return [s, +c(getComputedStyle(n).color, solid(n)).toFixed(2), opacity(n)]; }) };
  })()`);
  ok(dim.count === 4 && dim.texts.every(([, r, o]) => r >= 4.5 && o === 1), 'age finder: the cards that step back keep every text and their active link at 4.5:1 or more', JSON.stringify(dim));
  ok(await page.evaluate(() => { const a = getComputedStyle(document.querySelector('.group.is-dim')); const b = getComputedStyle(document.querySelector('.group.is-match')); return a.backgroundColor !== b.backgroundColor && a.borderTopStyle !== b.borderTopStyle; }), 'age finder: the matching card still stands out from the others');
  const kick = await page.evaluate(`(() => { const c = ${CONTRAST}; const k = document.querySelector('#inscription .kicker'); return +c(getComputedStyle(k).color, getComputedStyle(document.querySelector('#inscription')).backgroundColor).toFixed(2); })()`);
  ok(kick >= 4.5, 'form section: the "On t’attend" line reaches 4.5:1 on the blue', String(kick));
  await context.close();
}

// 25. what the page says the game keeps in the browser is what the game keeps (page-10)
if (want('25')) {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : []));
  const files = fs.existsSync(`${ROOT}/js/game`) ? walk(`${ROOT}/js/game`) : [];
  const keys = new Set();
  let storage = 0;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    if (/localStorage|sessionStorage/.test(src)) storage += 1;
    for (const m of src.matchAll(/['"`](muc-hb-[a-z0-9-]+)['"`]/g)) keys.add(m[1]);
  }
  const known = ['muc-hb-choice', 'muc-hb-settings', 'muc-hb-tips'];
  ok(files.length === 0 || [...keys].sort().join(' ') === known.join(' '), 'game storage: settings, match choices and hints shown are the only things kept (a new key means the FAQ and the README must be re-read)', `${[...keys].sort().join(' ')} in ${storage} file(s)`);
  ok(!files.some((f) => /document\.cookie|indexedDB/.test(fs.readFileSync(f, 'utf8'))), 'game storage: no cookie and no database');
  const html = fs.readFileSync(`${ROOT}/index.html`, 'utf8');
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8').replace(/\s+/g, ' ');
  ok(/tes réglages \(qualité de l’image, son\), tes choix de match et les conseils déjà affichés/.test(html) && !/son, mode de jeu/.test(html), 'FAQ: names the three things the game keeps');
  ok(/ses réglages \(qualité de l'image, son\), ses choix de match et les conseils déjà affichés/.test(readme) && !/son, mode de jeu/.test(readme), 'README: names the same three things');
}

// 26. everyone is addressed: no masculine-only player word in what a visitor reads (last pass, page-1)
if (want('26')) {
  const masculine = /(^|[^\p{L}])(coéquipiers?|joueurs de champ|un gardien|du gardien|le gardien|contre un vrai|aux meilleurs|adultes amateurs|un mineur|un adulte fournit|chacun compte)(?![\p{L}])/iu;
  const { page, context } = await open({ stub: true });
  const text = await page.evaluate(() => document.body.innerText.replace(/\u00a0/g, ' '));
  const hits = text.split('\n').filter((line) => masculine.test(line.replace(/la gardienne ou le gardien|joueuses ou joueurs de champ/g, '')));
  ok(hits.length === 0, 'wording: the page has no masculine-only player word', hits.slice(0, 3).join(' / '));
  ok(/des partenaires qui comptent sur toi/.test(text) && /Six joueuses ou joueurs de champ, plus la gardienne ou le gardien/.test(text), 'wording: partners, and both genders on the court and in goal');
  // the lines js/site.js writes above the form after a match (no result, win, loss, draw, watched)
  const lines = [];
  for (const result of [null, { mode: 'match', score: [12, 9], won: true }, { mode: 'match', score: [7, 9], won: false }, { mode: 'match', score: [8, 8], won: false }, { mode: 'match', score: [3, 2], watched: true }]) {
    await page.evaluate((r) => { window.__stubResult = r || {}; }, result);
    await page.locator('.hero [data-play]').click();
    await page.locator('#stub-join').click();
    await page.waitForTimeout(150);
    lines.push(await page.evaluate(() => document.querySelector('#inscription').innerText.replace(/\u00a0/g, ' ')));
  }
  const bad = lines.filter((t) => masculine.test(t));
  ok(bad.length === 0, 'wording: no masculine-only word in the five lines shown after a match', bad.map((t) => (t.match(masculine) || [''])[0]).join(' / '));
  ok(lines.some((t) => /avec une vraie équipe\./.test(t)) && lines.some((t) => /ça arrive aux meilleures équipes/.test(t)), 'wording: the generic line and the lost-match line speak of a team');
  await context.close();
}

// 27. the town is written Schœlcher, with its ligature, wherever a visitor reads it (last pass, page-2)
if (want('27')) {
  const { page, context } = await open();
  const m = await page.evaluate(async () => {
    const { CLUB } = await import('./js/config.js');
    await document.fonts.ready;
    const seen = document.body.innerText + ' ' + document.title + ' ' + Array.from(document.querySelectorAll('meta[content], [aria-label], [alt], [title]')).map((e) => ['content', 'aria-label', 'alt', 'title'].map((a) => e.getAttribute(a) || '').join(' ')).join(' ');
    // a glyph missing from a face is drawn with the next font of the list: compare with a one-font list that has no next
    const width = (font, text) => { const c = document.createElement('canvas').getContext('2d'); c.font = font; return c.measureText(text).width; };
    const faces = [];
    for (const f of document.fonts) {
      await f.load();
      const font = `${f.style} ${f.weight} 40px "${f.family.replace(/["']/g, '')}"`;
      faces.push({ font, ok: ['œ', 'Œ'].every((ch) => width(font, ch) > 0 && width(font, ch) !== width(`${font.replace(/"[^"]+"$/, 'monospace')}`, ch) && width(`${font}, monospace`, ch) === width(`${font}, serif`, ch)) });
    }
    return { seen, venue: CLUB.place.venue, city: CLUB.place.city, boards: CLUB.boardMessages, email: CLUB.contact.email, urls: [CLUB.contact.facebook, CLUB.contact.helloasso], faces };
  });
  ok(!/sch(oe|OE)lcher/i.test(m.seen), 'town: "Schoelcher" is nowhere in what the page shows, its title or its share texts', (m.seen.match(/.{20}schoelcher/i) || [''])[0]);
  ok((m.seen.match(/Schœlcher/g) || []).length >= 10, 'town: the page writes Schœlcher', String((m.seen.match(/Schœlcher/g) || []).length));
  ok(m.city === 'Schœlcher' && /Schœlcher/.test(m.venue) && m.boards.some((b) => /SCHŒLCHER/.test(b)) && !m.boards.some((b) => /SCHOELCHER/i.test(b)), 'town: config.js has the ligature in the city, the venue and the board message (capital Œ)');
  ok(!/œ/i.test(m.email + m.urls.join(' ')), 'town: addresses and links keep plain letters');
  ok(m.faces.length === 8 && m.faces.every((f) => f.ok), 'town: each of the 8 self-hosted Barlow faces draws œ and Œ itself', m.faces.filter((f) => !f.ok).map((f) => f.font).join(' | ') || String(m.faces.length));
  const src = fs.readFileSync(`${ROOT}/index.html`, 'utf8');
  ok(!/schoelcher/i.test(src.replace(/(href|src)="[^"]*"/g, '')), 'town: index.html (static copy for visitors without script) has no "Schoelcher" outside addresses');
  await context.close();
}

// 28. preview ribbon: always visible while CLUB.preview is true, over nothing, and gone without a trace when false (last pass, page-3)
if (want('28')) {
  const TEXT = 'Aperçu\u00a0: informations à confirmer par le club';
  for (const [w, h] of [[320, 568], [390, 844], [844, 390], [1440, 900]]) {
    const { page, context } = await open({ width: w, height: h, stub: true });
    const probe = (sel = '.top a, .top button, [data-play], #join-form, #join-form button, .hero-actions a') => page.evaluate((sel) => {
      const box = (n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, shown: n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden' }; };
      const note = document.querySelector('.top .preview-note');
      const hit = (b, n) => b.shown && n.shown && b.top < n.bottom - 0.5 && b.bottom > n.top + 0.5 && b.left < n.right && b.right > n.left;
      const nb = box(note);
      const targets = Array.from(document.querySelectorAll(sel)).filter((n) => !n.closest('.preview-note'));
      return { text: note.textContent, note: nb, cut: note.scrollWidth > note.clientWidth, over: targets.filter((n) => hit(box(n), nb)).map((n) => n.id || n.className), ih: innerHeight, iw: innerWidth, sw: document.documentElement.scrollWidth, headBottom: document.querySelector('.top').getBoundingClientRect().bottom, inHead: note.parentElement === document.querySelector('.top') && nb.top === document.querySelector('.top').getBoundingClientRect().top };
    }, sel);
    let m = await probe();
    ok(m.text === TEXT && m.note.shown && m.note.top >= 0 && m.note.bottom <= m.ih && !m.cut && m.note.left >= 0 && m.note.right <= m.iw, `preview ${w}x${h}: the ribbon is on the first screen, whole`, JSON.stringify(m.note));
    ok(m.over.length === 0 && m.sw <= m.iw, `preview ${w}x${h}: it lies over no header button and no play button, no overflow`, m.over.join(' '));
    // wherever the page is scrolled it stays the top line of the sticky header (the page passes under that header as it
    // always did) and clear of the header's buttons: hero buttons leaving, form arriving, bottom of the page
    const stops = await page.evaluate(() => { const y = (s) => Math.max(0, Math.round(document.querySelector(s).getBoundingClientRect().top + scrollY)); return [y('.hero-actions') - 30, y('.hero-actions') - 5, y('#join-form') - 80, y('#join-form') - 20, y('#join-form') + 200, document.documentElement.scrollHeight]; });
    const bad = [];
    for (const y of stops) {
      await page.evaluate((yy) => window.scrollTo({ top: yy, behavior: 'instant' }), y);
      m = await probe('.top a, .top button');
      if (!(m.note.shown && m.note.top === 0 && m.inHead) || m.over.length) bad.push(`y=${y}: ${JSON.stringify(m.note)} over ${m.over.join(',')}`);
    }
    ok(bad.length === 0, `preview ${w}x${h}: top line of the header and clear of its buttons at six scroll positions`, bad.slice(0, 2).join(' | '));
    // a link to the form stops below the whole header, ribbon included
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('.top-cta a').click();
    await page.waitForTimeout(1200);
    m = await page.evaluate(() => ({ head: document.querySelector('.top').getBoundingClientRect().bottom, title: document.querySelector('#inscription h2').getBoundingClientRect().top }));
    ok(m.title >= m.head - 1, `preview ${w}x${h}: "Rejoindre" scrolls the form's title below the header and its ribbon`, JSON.stringify(m));
    // over the game: its own strip above the stage, nothing of the overlay under it
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('.hero [data-play]').click();
    await page.waitForSelector('#stub-join');
    const g = await page.evaluate(() => {
      const r = (s) => { const n = document.querySelector(s); const b = n.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), shown: n.getClientRects().length > 0 }; };
      const note = document.querySelector('#game-overlay .preview-note');
      const top = document.elementFromPoint(innerWidth / 2, 4);
      const quit = document.querySelector('#game-x'); const was = quit.hidden; quit.hidden = false; const x = r('#game-x'); quit.hidden = was;
      return { note: r('#game-overlay .preview-note'), stage: r('#game-stage'), x, text: note.textContent, cut: note.scrollWidth > note.clientWidth, onTop: top === note, ih: innerHeight, iw: innerWidth };
    });
    ok(g.text === TEXT && g.note.shown && g.onTop && !g.cut && g.note.top === 0, `preview ${w}x${h}: the ribbon shows above the game`, JSON.stringify(g.note));
    ok(g.stage.top === g.note.bottom && g.stage.bottom === g.ih && g.stage.left === 0 && g.stage.right === g.iw && g.x.top >= g.note.bottom + 11 && g.x.right <= g.iw, `preview ${w}x${h}: the game keeps the rest of the screen and the quit button sits below the ribbon`, JSON.stringify(g));
    await context.close();
  }
  // the waiting and failure panels too (their buttons must stay clear)
  {
    const { page, context } = await open({ width: 320, height: 568, routes: (p) => p.route('**/js/game/main.js*', (route) => route.abort()) });
    await page.locator('.hero [data-play]').click();
    await page.waitForFunction(() => !document.querySelector('#game-retry').hidden, null, { timeout: 30000 });
    const g = await page.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return { note: b('#game-overlay .preview-note').bottom, wait: b('#game-wait').top, retry: b('#game-retry').top, close: b('#game-close').bottom, ih: innerHeight }; });
    ok(g.wait >= g.note - 0.5 && g.retry > g.note && g.close <= g.ih, 'preview: the failure panel and its buttons sit below the ribbon at 320 px', JSON.stringify(g));
    await page.screenshot({ path: `${OUT}/p4/t-preview-fail-320.png` });
    await context.close();
  }
  // without script (or with a script that broke) the ribbon is still there: the static page carries it
  {
    const { page, context } = await open({ width: 390, height: 844, js: false });
    const n = await page.evaluate(() => { const note = document.querySelector('.top .preview-note'); const b = note.getBoundingClientRect(); return { h: b.height, text: note.textContent, sw: document.documentElement.scrollWidth, iw: innerWidth }; });
    ok(n.h > 12 && n.text === TEXT && n.sw <= n.iw, 'preview: shown without JavaScript too', JSON.stringify(n));
    await context.close();
  }
  // preview: false (and a missing or odd value): nothing of it remains
  for (const [label, swap] of [['false', (s) => s.replace('preview: true,', 'preview: false,')], ['absent', (s) => s.replace('preview: true,', '')], ["'true' as a text", (s) => s.replace('preview: true,', "preview: 'oui',")]]) {
    const src = fs.readFileSync(`${ROOT}/js/config.js`, 'utf8');
    ok(src.split('preview: true,').length === 2, `preview ${label}: config.js has exactly one "preview: true," line`);
    const { page, logs, context } = await open({ width: 390, height: 844, stub: true, config: swap });
    const before = await page.evaluate(() => ({ notes: document.querySelectorAll('[data-preview], .preview-note').length, cls: document.documentElement.classList.contains('is-preview'), noteH: getComputedStyle(document.documentElement).getPropertyValue('--note-h').trim(), head: document.querySelector('.top').getBoundingClientRect().height, text: /Aperçu|à confirmer par le club/.test(document.body.textContent), on: document.documentElement.classList.contains('site-on') }));
    await page.locator('.hero [data-play]').click();
    await page.waitForSelector('#stub-join');
    const g = await page.evaluate(() => { const quit = document.querySelector('#game-x'); quit.hidden = false; return { stage: document.querySelector('#game-stage').getBoundingClientRect().top, h: document.querySelector('#game-stage').getBoundingClientRect().height, ih: innerHeight, x: quit.getBoundingClientRect().top }; });
    ok(before.notes === 0 && !before.cls && !before.text && before.noteH === '0px' && before.head === 60 && before.on, `preview ${label}: no ribbon, no word of it, header back to 60 px`, JSON.stringify(before));
    ok(g.stage === 0 && g.h === g.ih && Math.round(g.x) === 11, `preview ${label}: the game fills the whole screen again`, JSON.stringify(g));
    ok(logs.length === 0, `preview ${label}: no console message`, logs.join(' | '));
    await context.close();
  }
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
  ok(/`preview`/.test(readme) && /preview: false,/.test(readme) && /Aperçu : informations à confirmer par le club/.test(readme), 'README: says what the ribbon is and how to switch it off');
}

// 29. the two pictures of the game: the hero photograph and the share image (last pass, poster-1 and poster-2)
if (want('29')) {
  // the files themselves: size, shape, progressive JPEG, nothing but the picture in them
  const jpeg = (file) => {
    const b = fs.readFileSync(`${ROOT}/${file}`); const markers = new Set(); let dims = null; let i = 2;
    while (i < b.length - 3) {
      if (b[i] !== 0xFF) { i++; continue; }
      const k = b[i + 1];
      if (k === 0x00 || k === 0x01 || k === 0xFF || (k >= 0xD0 && k <= 0xD9)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2); markers.add(k);
      if (k === 0xC0 || k === 0xC2) dims = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
    const extra = [...markers].filter((k) => (k >= 0xE1 && k <= 0xEF) || k === 0xFE).map((k) => k.toString(16));
    return { bytes: b.length, dims, progressive: markers.has(0xC2), extra };
  };
  const config = fs.readFileSync(`${ROOT}/js/config.js`, 'utf8');
  ok(/^  poster: 'assets\/site\/poster\.jpg',$/m.test(config), "config: poster is 'assets/site/poster.jpg'");
  const hero = jpeg('assets/site/poster.jpg'); const share = jpeg('assets/site/partage.jpg');
  ok(hero.dims && hero.dims[0] === 1600 && hero.dims[1] === 900 && hero.progressive && hero.bytes < 260000 && hero.bytes > 60000 && hero.extra.length === 0, 'poster.jpg: 1600 x 900, progressive, under 260 KB, no metadata', JSON.stringify(hero));
  ok(share.dims && share.dims[0] === 1200 && share.dims[1] === 630 && share.progressive && share.bytes < 300000 && share.bytes > 40000 && share.extra.length === 0, 'partage.jpg: 1200 x 630, progressive, under 300 KB, no metadata', JSON.stringify(share));

  // Where things are in poster.jpg (pixels of the 1600 x 900 picture): a new picture needs new numbers here.
  const PIC = { w: 1600, h: 900, subjectLeft: 1140, ball: [1147, 247, 1200, 297], shooterHead: [1187, 290, 1246, 350] };
  const HEADS = { shooter: PIC.shooterHead, blockerBehind: [1307, 408, 1374, 462], blocker8: [1468, 333, 1552, 402], mate10: [966, 538, 1010, 592], mate7: [1119, 630, 1149, 667] };
  const measure = (page) => page.evaluate(({ PIC, HEADS }) => {
    const scene = document.querySelector('#hero-scene'); const img = scene.querySelector('img'); const into = document.querySelector('.hero-in');
    if (!img) return null;
    const box = img.getBoundingClientRect(); const clip = scene.getBoundingClientRect();
    const cs = getComputedStyle(img); const pos = cs.objectPosition.split(' ').map((v) => parseFloat(v) / 100);
    const scale = Math.max(box.width / PIC.w, box.height / PIC.h); // object-fit: cover
    const ox = box.left + (box.width - PIC.w * scale) * pos[0]; const oy = box.top + (box.height - PIC.h * scale) * pos[1];
    const toScreen = ([x0, y0, x1, y1]) => [ox + x0 * scale, oy + y0 * scale, ox + x1 * scale, oy + y1 * scale];
    const seen = { l: Math.max(clip.left, box.left), t: Math.max(clip.top, box.top), r: Math.min(clip.right, box.right), b: Math.min(clip.bottom, box.bottom) };
    const where = (r) => { const q = toScreen(r); if (q[0] >= seen.l && q[1] >= seen.t && q[2] <= seen.r && q[3] <= seen.b) return 'in'; if (q[2] <= seen.l + 1 || q[0] >= seen.r - 1 || q[3] <= seen.t + 1 || q[1] >= seen.b - 1) return 'out'; return 'cut'; };
    // everything a visitor reads or presses in the hero: the right edge of each line of text and of each button
    let textRight = 0; let widest = '';
    const walker = document.createTreeWalker(into, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.nodeValue.trim() || !n.parentElement.getClientRects().length || getComputedStyle(n.parentElement).visibility === 'hidden') continue;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const q of range.getClientRects()) if (q.width > 1 && q.right > textRight) { textRight = q.right; widest = n.nodeValue.trim().slice(0, 24); }
    }
    for (const b of into.querySelectorAll('.btn')) { const q = b.getBoundingClientRect(); if (q.width && q.right > textRight) { textRight = q.right; widest = b.textContent.trim(); } }
    const behind = getComputedStyle(scene).position === 'absolute';
    const heads = {}; for (const [k, r] of Object.entries(HEADS)) heads[k] = where(r);
    return {
      behind, scale: +scale.toFixed(3), covers: box.left <= clip.left + 0.5 && box.right >= clip.right - 0.5 && box.top <= clip.top + 0.5 && box.bottom >= clip.bottom - 0.5,
      subjectX: Math.round(ox + PIC.subjectLeft * scale), textRight: Math.round(textRight), widest, ball: where(PIC.ball), ballTop: Math.round(toScreen(PIC.ball)[1]), headPx: +((PIC.shooterHead[3] - PIC.shooterHead[1]) * scale).toFixed(1),
      heads, ih: innerHeight, iw: innerWidth, sw: document.documentElement.scrollWidth, illustration: getComputedStyle(scene.querySelector('.scene')).display,
    };
  }, { PIC, HEADS });
  // contrast of every line of hero text against what is really behind it: the page is photographed with its glyphs made
  // transparent, and each line is compared with the brightest 2 % of its own rectangle (4.5:1, or 3:1 for large text)
  const contrast = async (page) => {
    const lines = await page.evaluate(() => {
      const out = []; const into = document.querySelector('.hero-in');
      const walker = document.createTreeWalker(into, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement; const cs = getComputedStyle(el);
        if (!n.nodeValue.trim() || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
        const range = document.createRange(); range.selectNodeContents(n);
        const c = cs.color.match(/[\d.]+/g).map(Number);
        for (const q of range.getClientRects()) if (q.width > 2 && q.height > 2) out.push({ text: n.nodeValue.trim().slice(0, 20), x: q.left + scrollX, y: q.top + scrollY, w: q.width, h: q.height, c, big: parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700) });
      }
      const style = document.createElement('style'); style.id = 'no-glyphs';
      style.textContent = '.hero-in, .hero-in * { color: transparent !important; text-shadow: none !important; } .hero-in svg { visibility: hidden !important; }';
      document.head.append(style);
      const r = document.querySelector('.hero').getBoundingClientRect();
      return { lines: out, clip: { x: 0, y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) } };
    });
    await page.waitForTimeout(120);
    const shot = (await page.screenshot({ fullPage: true, clip: lines.clip })).toString('base64');
    return page.evaluate(async ({ lines, clip, shot }) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
      const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
      const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      let worst = null;
      for (const l of lines) {
        const x = Math.max(0, Math.floor(l.x - clip.x)); const y = Math.max(0, Math.floor(l.y - clip.y)); const w = Math.min(cv.width - x, Math.ceil(l.w)); const h = Math.min(cv.height - y, Math.ceil(l.h));
        if (w < 1 || h < 1) continue;
        const d = g.getImageData(x, y, w, h).data; const a = l.c[3] === undefined ? 1 : l.c[3]; const ratios = [];
        for (let i = 0; i < d.length; i += 4) { const bg = lum(d[i], d[i + 1], d[i + 2]); const fg = lum(l.c[0] * a + d[i] * (1 - a), l.c[1] * a + d[i + 1] * (1 - a), l.c[2] * a + d[i + 2] * (1 - a)); ratios.push((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)); }
        ratios.sort((p, q) => p - q);
        const ratio = ratios[Math.floor(ratios.length * 0.02)]; const need = l.big ? 3 : 4.5;
        if (!worst || ratio / need < worst.ratio / worst.need) worst = { ratio: +ratio.toFixed(2), need, text: l.text };
      }
      document.querySelector('#no-glyphs').remove();
      return worst;
    }, { lines: lines.lines, clip: lines.clip, shot });
  };
  const SIZES = [[360, 720], [320, 640], [390, 844], [480, 900], [600, 900], [768, 1024], [864, 1100], [900, 700], [1024, 768], [1024, 1366], [1280, 720], [1440, 900], [1920, 1080], [2560, 1200], [844, 390], [667, 375], [568, 320], [740, 360], [1280, 600]];
  for (const [w, h] of SIZES) {
    const { page, logs, context } = await open({ width: w, height: h });
    const shown = await page.waitForFunction(() => document.querySelector('#hero-scene').classList.contains('has-poster'), null, { timeout: 8000 }).then(() => true, () => false);
    const m = shown ? await measure(page) : null;
    ok(shown && m && m.illustration === 'none' && m.covers && logs.length === 0, `poster ${w}x${h}: the photograph is shown, fills its frame, clean console`, JSON.stringify(m && { covers: m.covers, illustration: m.illustration }) + logs.join(' | '));
    if (!m) { await context.close(); continue; }
    ok(m.ball === 'in' && m.heads.shooter === 'in' && m.ballTop < m.ih, `poster ${w}x${h}: the ball and the shooter's face are in the picture, on the first screen`, JSON.stringify({ ball: m.ball, head: m.heads.shooter, ballTop: m.ballTop }));
    ok(!Object.values(m.heads).includes('cut'), `poster ${w}x${h}: no head is cut by an edge of the picture`, JSON.stringify(m.heads));
    if (m.behind) ok(m.textRight <= m.subjectX - 12, `poster ${w}x${h}: text and buttons end (${m.textRight}, "${m.widest}") before the players begin (${m.subjectX})`);
    else ok(m.headPx >= 14, `poster ${w}x${h}: above the text, the shooter's head is ${m.headPx} px high (14 or more)`);
    ok(m.sw <= m.iw, `poster ${w}x${h}: no horizontal overflow`);
    const c = await contrast(page);
    ok(c && c.ratio >= c.need, `poster ${w}x${h}: every line of the hero is readable over the picture (worst ${c && c.ratio}:1 for "${c && c.text}", needs ${c && c.need})`);
    await context.close();
  }
  // without the ribbon the phone strip is taller: it must show the same rows of the picture
  {
    const { page, context } = await open({ width: 360, height: 720, config: (s) => s.replace('preview: true,', 'preview: false,') });
    await page.waitForFunction(() => document.querySelector('#hero-scene').classList.contains('has-poster'), null, { timeout: 8000 }).catch(() => {});
    const m = await measure(page);
    ok(m && m.ball === 'in' && m.heads.shooter === 'in' && !Object.values(m.heads).includes('cut') && m.headPx >= 14, 'poster 360x720 without the preview ribbon: same rows, no head cut', JSON.stringify(m && m.heads));
    await context.close();
  }
  // the picture arrives late or never: the illustration holds the place, then nothing else moves on a phone
  {
    // (a picture still on its way holds the window's load event back: this case drives its own page and does not wait for it)
    let release; const gate = new Promise((r) => { release = r; });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const page = await context.newPage(); const logs = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e}`));
    await page.route('**/assets/site/poster.jpg', async (route) => { await gate; route.continue(); });
    await page.goto(`${server.url}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.classList.contains('site-on'), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({ poster: document.querySelector('#hero-scene').classList.contains('has-poster'), ill: getComputedStyle(document.querySelector('#hero-scene .scene')).display, play: Math.round(document.querySelector('.hero [data-play]').getBoundingClientRect().top) }));
    release();
    await page.waitForFunction(() => document.querySelector('#hero-scene').classList.contains('has-poster'), null, { timeout: 8000 }).catch(() => {});
    const after = await page.evaluate(() => ({ poster: document.querySelector('#hero-scene').classList.contains('has-poster'), play: Math.round(document.querySelector('.hero [data-play]').getBoundingClientRect().top) }));
    ok(!before.poster && before.ill !== 'none' && after.poster && after.play === before.play && logs.length === 0, 'poster on a slow line (phone): the illustration waits, then the photograph takes its place and nothing moves', JSON.stringify({ before, after }));
    await context.close();
  }
}

// 30. the code of the game is in the browser's cache before the tap, and only when the line allows (delivery pass, page-1)
if (want('30')) {
  const { startServer: hostLike } = await import('./site-test-host.mjs');
  const CODE = /^\/(js\/game\/|vendor\/three\/|css\/game\.css)/;
  const visit = async ({ cache = 'heuristic', init = null } = {}) => {
    const host = await hostLike(ROOT, { cache });
    const context = await plainContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    await mutate(context);
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    const logs = []; const asked = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver Message|GPU stall/.test(m.text())) logs.push(`[${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e}`));
    page.on('request', (r) => { asked.push(r.url()); allRequests.push(r.url().replace(host.url, server.url)); });
    await page.goto(`${host.url}/index.html`, { waitUntil: 'load' });
    const atLoad = host.log.length;
    const quiet = async (ms = 1500, limit = 40000) => { // the server has seen nothing new for `ms`
      const t0 = Date.now(); let n = -1; let since = Date.now();
      while (Date.now() - t0 < limit) { if (host.log.length !== n) { n = host.log.length; since = Date.now(); } else if (Date.now() - since >= ms) return; await page.waitForTimeout(100); }
    };
    const code = () => host.log.filter((x) => CODE.test(x.url.split('?')[0]));
    const start = () => page.waitForFunction(() => {
      if (!document.querySelector('#game-retry').hidden) return 'error';
      return document.querySelector('#game-stage').childElementCount > 0 && document.querySelector('#game-wait').hidden ? 'started' : false;
    }, null, { timeout: 120000 }).then((h) => h.jsonValue(), () => 'timeout');
    return { host, context, page, logs, asked, atLoad, quiet, code, start, end: async () => { await context.close(); await host.close(); } };
  };

  { // an ordinary host, an ordinary line: everything the tap needs is fetched ahead, nothing runs, no asset is touched
    const v = await visit();
    const early = v.host.log.slice(0, v.atLoad).filter((x) => CODE.test(x.url));
    await v.quiet();
    const warmed = v.code();
    const paths = warmed.map((x) => x.url);
    ok(early.length === 0, 'warm: nothing of the game is asked for before the page has loaded', early.map((x) => x.url).slice(0, 3).join(' '));
    ok(warmed.length >= 60, `warm: the module graph is fetched while the visitor reads (${warmed.length} files, ${Math.round(warmed.reduce((a, x) => a + x.bytes, 0) / 1024)} KB compressed)`);
    ok(warmed.every((x) => x.status === 200) && new Set(paths).size === paths.length, 'warm: every file exists and is asked for once', warmed.filter((x) => x.status !== 200).map((x) => x.url).slice(0, 3).join(' '));
    ok(paths.includes('/vendor/three/three.core.js') && paths.includes('/vendor/three/three.module.js') && paths.includes('/css/game.css') && paths.includes('/js/game/render/athlete/index.js'), 'warm: the engine (through the import map), the stylesheet and the dynamically imported athlete code are in');
    const other = v.host.log.slice(v.atLoad).filter((x) => !CODE.test(x.url));
    ok(other.length === 0 && !v.host.log.some((x) => /^\/assets\/(athletes|motion|venue|audio|court)/.test(x.url)), 'warm: code only, no athlete, motion or sound file', other.map((x) => x.url).slice(0, 4).join(' '));
    const inert = await v.page.evaluate(() => ({ game: typeof window.__game, sheet: !!document.querySelector('link[data-mh-css]'), stage: document.querySelector('#game-stage').childElementCount, canvas: document.querySelectorAll('canvas').length, store: Object.keys(localStorage).length }));
    ok(inert.game === 'undefined' && !inert.sheet && inert.stage === 0 && inert.canvas === 0 && inert.store === 0, 'warm: nothing is executed or applied (no game object, no stylesheet, no canvas, nothing stored)', JSON.stringify(inert));
    ok(v.asked.every((u) => u.startsWith(v.host.url)), 'warm: every request goes to the site itself');
    ok(v.logs.length === 0, 'warm: console empty', v.logs.slice(0, 3).join(' | '));
    // the tap: the game starts from the cache
    const n = v.host.log.length;
    await v.page.locator('.hero [data-play]').click();
    const state = await v.start();
    const after = v.host.log.slice(n).filter((x) => CODE.test(x.url.split('?')[0]));
    ok(state === 'started', 'warm then tap: the game starts', `${state} ${v.logs.slice(0, 2).join(' | ')}`);
    ok(after.length === 0, 'warm then tap: not one file of code is downloaded at the tap', after.map((x) => `${x.status} ${x.url}`).slice(0, 4).join(' '));
    // the athletes' code is imported a moment after the first screen of the game
    await v.page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /athlete\/(anim|motion)\//.test(e.name) && e.initiatorType !== 'fetch'), null, { timeout: 90000 }).catch(() => {});
    await v.page.waitForTimeout(3000);
    const used = await v.page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.initiatorType !== 'fetch').map((e) => new URL(e.name).pathname));
    const usedCode = [...new Set(used.filter((u) => CODE.test(u)))];
    const extra = paths.filter((u) => !usedCode.includes(u));
    const extraBytes = warmed.filter((x) => extra.includes(x.url)).reduce((a, x) => a + x.bytes, 0);
    ok(usedCode.every((u) => paths.includes(u)), `warm then tap: all ${usedCode.length} files the game loaded had been warmed`, usedCode.filter((u) => !paths.includes(u)).slice(0, 4).join(' '));
    ok(extraBytes < 10 * 1024, `warm: at most 10 KB fetched that the game does not load by itself (${extra.length} files, ${Math.round(extraBytes / 1024)} KB: ${extra.map((u) => u.split('/').pop()).join(' ')})`);
    ok(v.logs.length === 0, 'warm then tap: console empty', v.logs.slice(0, 3).join(' | '));
    await v.end();
  }

  // the visitor asked to save data, or the line is slow: nothing is fetched ahead
  const FAKE = (c) => `Object.defineProperty(navigator, 'connection', { value: ${JSON.stringify(c)}, configurable: true });`;
  for (const [name, init] of [
    ['data saver', FAKE({ saveData: true, effectiveType: '4g' })],
    ['a 3g line', FAKE({ saveData: false, effectiveType: '3g' })],
    ['a 2g line', FAKE({ saveData: false, effectiveType: '2g' })],
    ['a slow-2g line', FAKE({ saveData: false, effectiveType: 'slow-2g' })],
    ['the reduced-data preference', `${FAKE({ saveData: false, effectiveType: '4g' })} { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (q.includes('prefers-reduced-data') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q)); }`],
  ]) {
    const v = await visit({ init });
    await v.page.waitForTimeout(2500);
    ok(v.code().length === 0 && v.logs.length === 0, `warm: with ${name}, nothing of the game is fetched before the tap`, v.code().map((x) => x.url).slice(0, 3).join(' '));
    await v.end();
  }
  { // a browser without navigator.connection (Safari, Firefox) and without the preference: warming happens
    const v = await visit({ init: "Object.defineProperty(Navigator.prototype, 'connection', { value: undefined, configurable: true });" });
    await v.quiet();
    ok(v.code().length >= 60 && v.logs.length === 0, 'warm: a browser that says nothing about its line is warmed', `${v.code().length} files`);
    await v.end();
  }
  { // a host that forbids copies: one small file tells, then nothing more (no double download)
    const v = await visit({ cache: 'none' });
    await v.quiet(2500);
    const c = v.code();
    ok(c.length === 1 && c[0].url === '/js/game/main.js' && v.logs.length === 0, 'warm: on a host that answers "no-store", only js/game/main.js is asked for, then the warming stops', c.map((x) => x.url).slice(0, 4).join(' '));
    await v.end();
  }
  { // a host that makes the browser ask again each time: the tap gets short "not modified" answers, no body
    const v = await visit({ cache: 'etag' });
    await v.quiet();
    const n = v.host.log.length;
    await v.page.locator('.hero [data-play]').click();
    const state = await v.start();
    const after = v.host.log.slice(n).filter((x) => CODE.test(x.url.split('?')[0]));
    ok(state === 'started' && after.every((x) => x.status === 304) && v.logs.length === 0, `warm on a "no-cache" host: the tap only revalidates (${after.length} answers, all 304)`, `${state} ${after.filter((x) => x.status !== 304).map((x) => x.url).slice(0, 3).join(' ')}`);
    await v.end();
  }
  { // the visitor taps at once: the game starts as before, and the warming does not start behind it
    const v = await visit();
    await v.page.locator('.hero [data-play]').click();
    const state = await v.start();
    await v.quiet();
    const c = v.code().map((x) => x.url.split('?')[0]);
    const twice = c.filter((u, i) => c.indexOf(u) !== i);
    ok(state === 'started' && v.logs.length === 0, 'tap before the warming: the game starts, console empty', `${state} ${v.logs.slice(0, 2).join(' | ')}`);
    ok(twice.length === 0, 'tap before the warming: no file of code is downloaded twice', twice.slice(0, 4).join(' '));
    await v.end();
  }
  { // the visitor taps while the warming is under way (slow answers): the game starts, nothing is downloaded twice
    const host = await hostLike(ROOT, {});
    const context = await plainContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    await mutate(context);
    const page = await context.newPage();
    const logs = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver Message|GPU stall/.test(m.text())) logs.push(m.text()); });
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e}`));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 });
    await page.goto(`${host.url}/index.html`, { waitUntil: 'load' });
    const t0 = Date.now();
    while (host.log.filter((x) => CODE.test(x.url)).length < 12 && Date.now() - t0 < 20000) await page.waitForTimeout(50);
    const mid = host.log.filter((x) => CODE.test(x.url)).length;
    await page.locator('.hero [data-play]').click();
    const state = await page.waitForFunction(() => {
      if (!document.querySelector('#game-retry').hidden) return 'error';
      return document.querySelector('#game-stage').childElementCount > 0 && document.querySelector('#game-wait').hidden ? 'started' : false;
    }, null, { timeout: 120000 }).then((h) => h.jsonValue(), () => 'timeout');
    await page.waitForTimeout(2500);
    const c = host.log.filter((x) => CODE.test(x.url)).map((x) => x.url.split('?')[0]);
    const twice = c.filter((u, i) => c.indexOf(u) !== i);
    ok(mid >= 12 && mid < 60 && state === 'started' && logs.length === 0, `tap during the warming (${mid} files in): the game starts, console empty`, `${state} ${logs.slice(0, 2).join(' | ')}`);
    ok(twice.length === 0, 'tap during the warming: no file of code is downloaded twice', twice.slice(0, 4).join(' '));
    await context.close(); await host.close();
  }
}

// 31. the README's delivery facts are true of the files (delivery pass, page-2)
if (want('31')) {
  const zlib = await import('node:zlib');
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8'); const flat = readme.replace(/\s+/g, ' ');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const addons = walk(`${ROOT}/vendor/three/addons`);
  const src = walk(`${ROOT}/js/game`).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n') + addons.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const unused = addons.filter((f) => !src.includes(f.split('/').pop()));
  ok(/seuls les six fichiers que le jeu importe/.test(flat) && addons.length === 6 && unused.length === 0, 'README: six add-on files, each one imported', `${addons.length} files, unused: ${unused.join(' ')}`);
  for (const f of ['three.core.js', 'three.module.js']) {
    const code = fs.readFileSync(`${ROOT}/vendor/three/${f}`, 'utf8');
    ok(/^\/\*\*\s*\n \* @license\s*\n \* Copyright 2010-\d+ Three\.js Authors\s*\n \* SPDX-License-Identifier: MIT/.test(code) && code.length < 450000, `vendor/three/${f}: minified, licence header kept`);
  }
  ok(/const \w+="188"/.test(fs.readFileSync(`${ROOT}/vendor/three/three.core.js`, 'utf8').slice(0, 400)) && /three\.js 0\.188\.0 \(paquet npm `three`\)/.test(flat) && flat.includes('esbuild <fichier> --minify --format=esm --target=es2020 --legal-comments=inline'), 'README: names the build of three.js and the esbuild command');
  // the figures: the module graph as js/site.js reads it, raw and gzip -9
  const RE = new RegExp(fs.readFileSync(`${ROOT}/js/site.js`, 'utf8').match(/const IMPORT_RE = \/(.*)\/g;/)[1], 'g');
  const seen = new Set(['js/game/main.js']); const queue = ['js/game/main.js'];
  while (queue.length) {
    const f = queue.shift();
    for (const m of fs.readFileSync(`${ROOT}/${f}`, 'utf8').matchAll(RE)) {
      const s = m[1] || m[2]; let n = '';
      if (/^\.{0,2}\//.test(s)) n = path.posix.normalize(path.posix.join(path.posix.dirname(f), s));
      else if (s === 'three') n = 'vendor/three/three.module.js'; else if (s.startsWith('three/addons/')) n = `vendor/three/addons/${s.slice(13)}`;
      if (n.endsWith('.js') && !seen.has(n) && fs.existsSync(`${ROOT}/${n}`)) { seen.add(n); queue.push(n); }
    }
  }
  const files = [...seen, 'css/game.css'];
  const raw = files.reduce((a, f) => a + fs.statSync(`${ROOT}/${f}`).size, 0) / 1e6;
  const gz = files.reduce((a, f) => a + zlib.gzipSync(fs.readFileSync(`${ROOT}/${f}`), { level: 9 }).length, 0) / 1e6;
  const said = flat.match(/le programme du jeu \((\d+) fichiers[^)]*\) (\d+,\d+) Mo puis (\d+,\d+) Mo/);
  const num = (s) => Number(s.replace(',', '.'));
  ok(said && Number(said[1]) === files.length && Math.abs(num(said[2]) - raw) < 0.06 && Math.abs(num(said[3]) - gz) < 0.03, 'README: the weight of the game\'s code is the measured one', `${files.length} files ${raw.toFixed(2)} MB raw ${gz.toFixed(2)} MB gzip, README: ${said ? said.slice(1).join(' ') : 'nothing'}`);
  const host = flat.match(/compresser les fichiers texte\*\* \(gzip ou brotli[^)]*\) : le programme du jeu pèse environ (\d+,\d+) Mo tel quel et environ (\d+,\d+) Mo une fois compressé/);
  ok(host && Math.abs(num(host[1]) - raw) < 0.1 && Math.abs(num(host[2]) - gz) < 0.06 && readme.indexOf('compresser les fichiers texte') > readme.indexOf('## 4. Mettre le site en ligne') && readme.indexOf('compresser les fichiers texte') < readme.indexOf('## 5.'), 'README, part 4: asks the host to compress text files, with the measured figures');
  const config = fs.readFileSync(`${ROOT}/js/config.js`, 'utf8');
  const above = config.slice(config.indexOf("Image d'affiche du jeu"), config.indexOf('  poster:'));
  ok(/tiers droit/.test(above) && /css\/site\.css/.test(above) && !/Laisse vide tant que/.test(above) && /right third/.test(fs.readFileSync(`${ROOT}/css/site.css`, 'utf8')), 'js/config.js: a new poster must keep its subject in the right third (css/site.css says where)');
  ok(/doit garder son sujet dans le tiers droit/.test(flat) && /`css\/site\.css`/.test(flat) && !/Tant que `poster` est vide/.test(flat) && fs.existsSync(`${ROOT}/assets/site/poster.jpg`), 'README: the site ships with its photograph; a replacement keeps its subject in the right third');
  ok(!/Il n'est téléchargé qu'à ce moment-là/.test(flat) && /économie de données/.test(flat) && /warmGame\(\)/.test(flat), 'README: says that the game\'s code is fetched ahead, and when it is not');
  ok(!/[\u2013\u2014]/.test(readme + config), 'README and js/config.js: no dash longer than a hyphen');
}

// 17. the whole run: nothing ever asked to another host
if (want('17')) {
  const foreign = allRequests.filter((u) => !u.startsWith(server.url) && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('mailto:'));
  ok(foreign.length === 0, `network: ${allRequests.length} requests in the whole run, none to another host`, [...new Set(foreign)].slice(0, 5).join(' '));
}

await browser.close();
await server.close();
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL OK');
process.exit(failures ? 1 : 0);
