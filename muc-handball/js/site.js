// Landing page behaviour: applies the club configuration to the page, opens the game in a
// full-viewport overlay (the engine is imported only on the click; its code is fetched ahead when the line allows), runs the age finder and
// prepares the visitor's message to the club. Nothing is stored and nothing is sent by this code.

import { CLUB } from './config.js';

const NBSP = '\u00a0';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Reads `a.b.c` in CLUB; undefined when any step is missing. */
function get(path) {
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), CLUB);
}

/** True when a configuration value holds something to show. */
function filled(v) {
  if (Array.isArray(v)) return v.some((x) => filled(x));
  if (typeof v === 'string') return v.trim() !== '';
  return v != null && v !== false;
}

/** Returns the URL when it is a plain http(s) address, otherwise ''. */
function safeUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : '';
}

/** Returns the address when it looks like an e-mail address, otherwise ''. */
function safeEmail(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^[^\s@<>?&,;:"']+@[^\s@<>?&,;:"']+\.[a-z]{2,}$/i.test(s) ? s : '';
}

/** "a, b et c" */
function frenchList(items) {
  const list = items.map((x) => String(x).trim()).filter(Boolean);
  if (list.length < 2) return list.join('');
  return `${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}`;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

/** Runs one feature; a failure in one never blocks the others. Returns true when it ran to the end. */
function feature(name, fn) {
  try { fn(); return true; } catch (err) { console.error(`[site] ${name}`, err); return false; }
}

// ------------------------------------------------------------------ club configuration

/** Writes a text, keeping hyphenated names such as Fort-de-France on one line. */
function setText(node, text) {
  node.replaceChildren(...text.split(/(\S+-\S{1,20})(?=\s|$)/).map((part, i) => (i % 2 ? el('span', { class: 'nw', text: part }) : part)));
}

/** Public contact channels found in the configuration, in the order they are offered. */
function clubChannels() {
  const c = CLUB.contact || {};
  const out = [];
  const helloasso = safeUrl(c.helloasso);
  const facebook = safeUrl(c.facebook);
  const instagram = safeUrl(c.instagram);
  const phone = typeof c.phone === 'string' ? c.phone.trim() : '';
  const email = safeEmail(c.email);
  if (facebook) out.push({ key: 'facebook', label: 'Écrire au club sur Facebook', short: 'Facebook', href: facebook, external: true });
  if (helloasso) out.push({ key: 'helloasso', label: 'Adhérer en ligne sur HelloAsso', short: 'HelloAsso', href: helloasso, external: true });
  if (instagram) out.push({ key: 'instagram', label: 'Voir le club sur Instagram', short: 'Instagram', href: instagram, external: true });
  if (phone && /\d{4,}/.test(phone.replace(/\D/g, ''))) out.push({ key: 'phone', label: `Appeler le ${phone}`, short: phone, href: `tel:${phone.replace(/[^\d+]/g, '')}` });
  if (email) out.push({ key: 'email', label: email, short: email, href: `mailto:${email}` });
  return out;
}

function applyConfig() {
  for (const node of $$('[data-club]')) {
    const v = get(node.dataset.club);
    if (filled(v) && typeof v !== 'object') setText(node, String(v).trim());
  }
  for (const node of $$('[data-club-list]')) {
    const v = get(node.dataset.clubList);
    if (Array.isArray(v) && filled(v)) node.textContent = frenchList(v);
  }
  for (const node of $$('[data-club-href]')) {
    const url = safeUrl(get(node.dataset.clubHref));
    if (url) node.setAttribute('href', url);
  }
  for (const node of $$('[data-club-if]')) {
    const path = node.dataset.clubIf;
    const v = get(path);
    node.hidden = /Url$|facebook|helloasso|instagram/.test(path) ? !safeUrl(v) : !filled(v);
  }
  for (const node of $$('[data-club-unless]')) node.hidden = filled(get(node.dataset.clubUnless));

  const trainings = $('#trainings-list');
  if (trainings && Array.isArray(CLUB.trainings)) {
    trainings.replaceChildren(...CLUB.trainings
      .filter((t) => t && filled(t.group) && filled(t.when))
      .map((t) => el('li', {}, [el('strong', { text: `${String(t.group).trim()}${NBSP}: ` }), String(t.when).trim()])));
  }

  const footLinks = $('#foot-links');
  if (footLinks) {
    const items = clubChannels().map((ch) => el('li', {}, [
      el('a', ch.external ? { href: ch.href, rel: 'noopener noreferrer', text: ch.short } : { href: ch.href, text: ch.short }),
    ]));
    if (items.length) footLinks.replaceChildren(...items);
    else footLinks.replaceChildren(el('li', { text: 'Le club n’a pas encore indiqué ses liens.' }));
  }
}

/** The preview ribbon stays only while CLUB.preview is true: otherwise its lines and its reserved height go. */
function applyPreview() {
  if (CLUB.preview === true) return;
  for (const node of $$('[data-preview]')) node.remove();
  document.documentElement.classList.remove('is-preview');
}

function applyPoster() {
  const scene = $('#hero-scene');
  const src = typeof CLUB.poster === 'string' ? CLUB.poster.trim() : '';
  if (!scene || !src || /^[a-z]+:|^\/\//i.test(src)) return; // relative file of the site only
  const img = new Image();
  img.alt = '';
  img.decoding = 'async';
  img.addEventListener('load', () => { scene.prepend(img); scene.classList.add('has-poster'); });
  img.addEventListener('error', () => img.remove());
  img.src = src;
}

// ------------------------------------------------------------------ reveal on scroll

function initReveal() {
  const items = $$('.reveal');
  if (!items.length || !('IntersectionObserver' in window) || reducedMotion()) return;
  const vh = window.innerHeight || 800;
  const later = [];
  for (const node of items) {
    if (node.getBoundingClientRect().top < vh * 0.92) node.classList.add('in');
    else later.push(node);
  }
  document.documentElement.classList.add('reveal-on');
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const node = entry.target;
      node.classList.add('in');
      io.unobserve(node);
      setTimeout(() => { node.style.transitionDelay = ''; }, 1000); // keep hover transitions snappy afterwards
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
  later.forEach((node, i) => {
    node.style.transitionDelay = `${(i % 4) * 60}ms`;
    io.observe(node);
  });
}

// ------------------------------------------------------------------ the game overlay

const game = { open: false, handle: null, token: 0, opener: null, attempts: 0, running: false };
const GAME_TEXT = {
  loadingTitle: 'Le jeu se charge…',
  loadingText: 'Les joueuses et les joueurs s’échauffent. Sur une petite connexion, ça peut prendre un moment.',
  errorTitle: 'Le jeu n’a pas pu démarrer',
  errorText: 'La connexion a peut-être coupé, ou ce navigateur est trop ancien pour la 3D. Tu peux réessayer. Et le vrai terrain, lui, marche toujours.',
};

function setBackgroundInert(on) {
  for (const node of $$('body > header, body > main, body > footer, body > .skip')) node.toggleAttribute('inert', on);
}

function showWait(state) {
  const overlay = $('#game-overlay');
  const error = state === 'error';
  overlay.classList.toggle('is-error', error);
  $('#game-wait').hidden = state === 'none' || state === 'launching';
  $('#game-wait-title').textContent = error ? GAME_TEXT.errorTitle : GAME_TEXT.loadingTitle;
  $('#game-wait-text').textContent = error ? GAME_TEXT.errorText : GAME_TEXT.loadingText;
  $('#game-retry').hidden = !error;
  $('#game-join').hidden = !error;
  $('#game-x').hidden = state !== 'launching';
  if (state !== 'none' && state !== 'launching') $('#game-wait-title').focus({ preventScroll: true });
}

const GAME_CSS_WAIT_MS = 15000;
let gameStyles = null; // the request in flight or done: a promise, with its <link> as `.link`

/**
 * Loads the game's stylesheet at the click and resolves once it is applied. Without it the game's menus sit
 * unstyled behind the canvas and nothing can be pressed, so a missing or stalled sheet is a failed launch:
 * the promise rejects, the link is removed and the next attempt asks for the file again.
 * @returns {Promise<void>}
 */
function ensureGameStyles() {
  const existing = $('link[data-mh-css]');
  if (gameStyles && gameStyles.link === existing) return gameStyles;
  if (existing && existing.sheet) return Promise.resolve(); // added by someone else and already applied
  if (existing) existing.remove();
  const link = el('link', { rel: 'stylesheet', href: new URL('../css/game.css', import.meta.url).href, 'data-mh-css': '' });
  const loading = new Promise((resolve, reject) => {
    link.addEventListener('load', () => resolve());
    link.addEventListener('error', () => reject(new Error('css/game.css did not load')));
  });
  loading.link = link;
  gameStyles = loading;
  loading.catch(() => forgetGameStyles(loading));
  document.head.append(link);
  return loading;
}

/** Drops a stylesheet request that failed or stalled, so that "Réessayer" starts a fresh one. */
function forgetGameStyles(request) {
  if (request.link) request.link.remove();
  if (gameStyles === request) gameStyles = null;
}

/** Rejects when the promise has not settled after `ms`. */
function within(promise, ms, what) {
  let timer;
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function startGame() {
  const stage = $('#game-stage');
  const token = ++game.token;
  game.running = false;
  stage.replaceChildren();
  showWait('loading');
  const mount = el('div', { class: 'game-mount', tabindex: '-1', style: 'position:absolute;inset:0;outline:none' });
  try {
    // The engine runs from here and nowhere else, and its athletes and court are downloaded only from here.
    // Its code may already be in the browser's cache (see warmGame below); when it is not, this import fetches it.
    const url = new URL('./game/main.js', import.meta.url);
    if (game.attempts > 0) url.searchParams.set('essai', String(game.attempts));
    game.attempts += 1;
    const styles = ensureGameStyles(); // asked for alongside the engine, so it is normally there first
    styles.catch(() => {}); // reported below, once the engine is in
    const mod = await import(url.href);
    if (token !== game.token) return;
    // The sheet has had the whole download of the engine to arrive: a short extra wait tells "slow" from "stalled".
    try { await within(styles, GAME_CSS_WAIT_MS, 'css/game.css'); } catch (err) { forgetGameStyles(styles); throw err; }
    if (token !== game.token) return;
    if (!mod || typeof mod.launchGame !== 'function') throw new Error('launchGame is missing');
    stage.append(mount);
    showWait('launching');
    mount.focus({ preventScroll: true });
    const handle = await mod.launchGame(mount, {
      club: CLUB,
      onExit: () => { closeGame(); },
      onJoin: (result) => { closeGame({ restoreFocus: false }).then(() => goJoin(result, true)); },
    });
    if (token !== game.token) {
      if (handle && typeof handle.destroy === 'function') handle.destroy();
      return;
    }
    game.handle = handle || null;
    game.running = true;
    $('#game-x').hidden = true;
    if (!mount.contains(document.activeElement)) mount.focus({ preventScroll: true });
  } catch (err) {
    if (token !== game.token) return;
    console.error('[site] game', err);
    mount.remove();
    showWait('error');
  }
}

function openGame(opener) {
  if (game.open) return;
  game.open = true;
  game.opener = opener || null;
  $('#game-overlay').hidden = false;
  document.documentElement.classList.add('game-open');
  setBackgroundInert(true);
  try { history.pushState({ mucGame: true }, ''); } catch (err) { /* history unavailable: the close buttons still work */ }
  startGame();
}

/**
 * Closes the overlay and destroys the game. Resolves once the history entry pushed at opening is
 * gone, so that a scroll started afterwards is not undone by the browser.
 * @param {{ restoreFocus?: boolean, fromPop?: boolean }} [options]
 * @returns {Promise<void>}
 */
function closeGame({ restoreFocus = true, fromPop = false } = {}) {
  if (!game.open) return Promise.resolve();
  game.open = false;
  game.running = false;
  game.token += 1;
  const handle = game.handle;
  game.handle = null;
  try { if (handle && typeof handle.destroy === 'function') handle.destroy(); } catch (err) { console.error('[site] game.destroy', err); }
  $('#game-stage').replaceChildren();
  $('#game-overlay').hidden = true;
  document.documentElement.classList.remove('game-open');
  setBackgroundInert(false);
  if (restoreFocus && game.opener && document.contains(game.opener)) game.opener.focus({ preventScroll: true });
  game.opener = null;
  const pushed = !fromPop && history.state && history.state.mucGame === true;
  if (!pushed) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; window.removeEventListener('popstate', finish); resolve(); } };
    window.addEventListener('popstate', finish);
    setTimeout(finish, 400);
    history.back();
  });
}

function initGame() {
  if (!$('#game-overlay')) return;
  for (const btn of $$('[data-play]')) btn.addEventListener('click', () => openGame(btn));
  $('#game-close').addEventListener('click', () => closeGame());
  $('#game-x').addEventListener('click', () => closeGame());
  $('#game-retry').addEventListener('click', () => startGame());
  $('#game-join').addEventListener('click', (e) => {
    e.preventDefault();
    closeGame({ restoreFocus: false }).then(() => goJoin(null, false));
  });
  window.addEventListener('popstate', () => { if (game.open) closeGame({ fromPop: true }); });
  document.addEventListener('keydown', (e) => {
    // While the game runs, Escape belongs to the game (pause). Before that, it closes the overlay.
    if (e.key === 'Escape' && game.open && !game.running) { e.preventDefault(); closeGame(); }
  });
}

// ------------------------------------------------------------------ age finder

const GROUPS = {
  baby: 'BabyHand (3 à 5 ans)',
  ecole: 'École de hand (6 à 10 ans)',
  jeunes: 'Équipe jeunes (après 10 ans)',
  seniors: 'Seniors (plus de 16 ans)',
  loisir: 'Loisir adultes',
};

/** Which groups fit an age, and the sentence that says so. */
function groupsForAge(age) {
  if (age < 3) return { keys: [], text: `Encore un peu de patience${NBSP}: le BabyHand commence à 3 ans.` };
  if (age <= 5) return { keys: ['baby'], text: `À ${age} ans, c’est le BabyHand.` };
  if (age <= 10) return { keys: ['ecole'], text: `À ${age} ans, c’est l’école de hand.` };
  if (age <= 15) return { keys: ['jeunes'], text: `À ${age} ans, on joue dans une équipe jeunes, avec celles et ceux de son âge.` };
  if (age === 16) return { keys: ['jeunes', 'seniors'], text: `À 16 ans, on est à la limite entre les équipes jeunes et les seniors${NBSP}: le club te dira où tu joues.` };
  return { keys: ['seniors', 'loisir'], text: `À ${age} ans, deux possibilités${NBSP}: les seniors pour la compétition, le loisir pour le plaisir.` };
}

function initAgeFinder() {
  const input = $('#age-input');
  const result = $('#age-result');
  if (!input || !result) return;
  const idle = result.textContent;
  const cards = $$('.group[data-group]');
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    const age = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    const ok = Number.isFinite(age) && age >= 1 && age <= 110;
    const found = ok ? groupsForAge(age) : { keys: [], text: raw === '' ? idle : 'Écris un âge en chiffres, par exemple 9.' };
    result.textContent = found.text;
    result.classList.toggle('is-on', ok);
    for (const card of cards) {
      const match = found.keys.includes(card.dataset.group);
      card.classList.toggle('is-match', match);
      card.classList.toggle('is-dim', found.keys.length > 0 && !match);
    }
    const select = $('#f-group');
    if (select && found.keys.length && select.dataset.touched !== '1') {
      select.value = found.keys[0];
      presetWho(found.keys[0]);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.dataset.touched = '';
    }
  });
}

// ------------------------------------------------------------------ message to the club

const form = { result: null };

/** A group for young children means a parent is writing: preselect "Pour mon enfant" unless the visitor chose. */
function presetWho(group) {
  const f = $('#join-form');
  if (f && (group === 'baby' || group === 'ecole') && f.dataset.whoTouched !== '1') f.elements.who.value = 'enfant';
}

/**
 * Normalises a game result into { us, them, outcome, penalties } or null.
 * outcome is 'win' | 'loss' | 'draw' for a match the visitor played, and 'watched' for a match they only
 * looked at ("Regarder un match": the game sends watched: true and won: null). A result that does not say
 * whether the visitor won gives null: the score alone is never turned into a victory of the visitor.
 */
function readResult(result) {
  if (!result || !Array.isArray(result.score) || result.score.length < 2) return null;
  const us = Math.max(0, Math.round(Number(result.score[0]) || 0));
  const them = Math.max(0, Math.round(Number(result.score[1]) || 0));
  const penalties = result.mode === 'penalties';
  if (result.watched === true) return { us, them, outcome: 'watched', penalties };
  if (typeof result.won !== 'boolean') return null;
  let outcome = us > them ? 'win' : us < them ? 'loss' : 'draw';
  if (result.won === true) outcome = 'win';
  else if (outcome === 'win') outcome = 'loss';
  return { us, them, outcome, penalties };
}

/** The friendly line shown above the form after a match. */
function resultLine(r) {
  if (!r) return 'Bien joué. Maintenant, le vrai terrain t’attend, avec une vraie équipe.';
  if (r.outcome === 'watched') return 'Tu as vu le jeu. Sur un vrai terrain, c’est toi qui tiens le ballon, avec une équipe autour de toi.';
  const what = r.penalties ? 'Séance de 7 mètres' : 'Match';
  if (r.outcome === 'win') {
    return `${r.penalties ? 'Séance de 7 mètres gagnée' : 'Victoire'} ${r.us} à ${r.them}${NBSP}! Tu as le bras. Viens marquer les mêmes buts sur un vrai terrain, avec une équipe autour de toi.`;
  }
  if (r.outcome === 'loss') {
    return `${what} perdu${r.penalties ? 'e' : ''} ${r.us} à ${r.them}, ça arrive aux meilleures équipes. La revanche se prépare à l’entraînement, et à plusieurs c’est plus facile.`;
  }
  return `${r.us} partout, personne ne lâche. Pour faire la différence, il te manque une équipe${NBSP}: elle t’attend au club.`;
}

function postScript(r) {
  if (!r || r.outcome === 'watched') return ''; // nothing to tell the club about a match the visitor did not play
  const mode = r.penalties ? 'aux jets de 7 mètres ' : '';
  if (r.outcome === 'win') return `PS${NBSP}: je viens de gagner ${r.us} à ${r.them} ${mode}dans le jeu de votre site.`;
  if (r.outcome === 'loss') return `PS${NBSP}: j’ai perdu ${r.us} à ${r.them} ${mode}dans le jeu de votre site, il me faut des entraînements.`;
  return `PS${NBSP}: j’ai fait ${r.us} partout ${mode}dans le jeu de votre site.`;
}

function readForm() {
  const f = $('#join-form');
  const who = (f.querySelector('input[name="who"]:checked') || {}).value === 'enfant' ? 'enfant' : 'moi';
  return {
    name: f.elements.name.value.replace(/\s+/g, ' ').trim(),
    who,
    group: f.elements.group.value,
    contact: f.elements.contact.value.replace(/\s+/g, ' ').trim(),
    message: f.elements.message.value.trim(),
    consent: f.elements.consent.checked,
  };
}

/** Builds the subject and the body of the message from the form. */
function buildMessage(d) {
  const club = filled(CLUB.short) ? CLUB.short.trim() : 'club';
  const name = d.name || '[ton prénom]';
  const groupLabel = GROUPS[d.group];
  const lines = ['Bonjour,', ''];
  const ask = `les jours et horaires d’entraînement, le tarif, et s’il est possible de venir faire une séance d’essai${NBSP}?`;
  if (d.who === 'enfant') {
    lines.push(`Je m’appelle ${name} et j’aimerais que mon enfant essaie le handball au ${club}.`);
    if (groupLabel) lines.push(`Le groupe qui semble lui correspondre${NBSP}: ${groupLabel}.`, `Pouvez-vous m’indiquer ${ask}`);
    else lines.push(`Pouvez-vous me dire quel groupe correspond à son âge, et m’indiquer ${ask}`);
  } else {
    lines.push(`Je m’appelle ${name} et j’aimerais essayer le handball au ${club}.`);
    if (groupLabel) lines.push(`Le groupe qui m’intéresse${NBSP}: ${groupLabel}.`, `Pouvez-vous m’indiquer ${ask}`);
    else lines.push(`Pouvez-vous me dire quel groupe me correspond, et m’indiquer ${ask}`);
  }
  if (d.message) lines.push('', d.message);
  lines.push('', `Pour me répondre${NBSP}: ${d.contact || '[ton e-mail ou ton téléphone]'}`);
  if (d.consent) lines.push('J’accepte que le club utilise ces informations pour me répondre.');
  lines.push('', 'Merci et à bientôt,', name);
  const ps = postScript(form.result);
  if (ps) lines.push('', ps);
  const base = filled(CLUB.form && CLUB.form.subject) ? CLUB.form.subject.trim() : 'Envie de jouer au handball';
  const subject = d.name ? `${base} (${d.name})` : base;
  return { subject, body: lines.join('\n') };
}

function formDestination() {
  return safeEmail(CLUB.form && CLUB.form.to) || safeEmail(CLUB.contact && CLUB.contact.email);
}

function mailtoHref(to, msg) {
  const body = msg.body.replace(/\n/g, '\r\n');
  return `mailto:${to}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(body)}`;
}

function updatePreview() {
  const msg = buildMessage(readForm());
  const to = formDestination();
  $('#msg-preview').textContent = msg.body;
  $('#msg-to').textContent = to ? `À${NBSP}: ${to}\nObjet${NBSP}: ${msg.subject}` : `Objet${NBSP}: ${msg.subject}`;
  return msg;
}

/**
 * Writes the line under the form's buttons. With `reveal`, the line is brought into view when it is outside
 * (on a phone held sideways it sits under the fold, and the press would seem to do nothing).
 */
function setStatus(text, kind, reveal = false) {
  const status = $('#form-status');
  status.textContent = text;
  status.className = `form-status${kind ? ` is-${kind}` : ''}`;
  if (reveal) status.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/** Shows the missing fields; returns true when the message can be prepared. */
function validate() {
  const f = $('#join-form');
  const d = readForm();
  const checks = [
    [f.elements.name, '#f-name-err', d.name.length > 0],
    [f.elements.contact, '#f-contact-err', d.contact.length >= 6 && /@|\d{6,}/.test(d.contact.replace(/[\s.-]/g, ''))],
    [f.elements.consent, '#f-consent-err', d.consent],
  ];
  let first = null;
  for (const [input, errSel, ok] of checks) {
    $(errSel).hidden = ok;
    if (ok) input.removeAttribute('aria-invalid');
    else { input.setAttribute('aria-invalid', 'true'); first = first || input; }
  }
  if (first) {
    setStatus('Il manque une ou deux choses, regarde les lignes en rouge.', 'warn');
    first.focus();
    return false;
  }
  return true;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) { /* fall through to the selection method */ }
  try {
    const area = el('textarea', { readonly: '', 'aria-hidden': 'true', style: 'position:fixed;left:-999px;top:0;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (err) { return false; }
}

function selectPreview() {
  window.getSelection().selectAllChildren($('#msg-preview'));
}

function initChannels() {
  const box = $('#channels-box');
  const list = $('#channels');
  if (!box || !list) return;
  const to = formDestination();
  const channels = clubChannels().filter((ch) => !(ch.key === 'email' && to && ch.short === to));
  box.hidden = false;
  if (!channels.length && !to) {
    $('.channels-title', box).textContent = 'Le club n’a pas encore indiqué ses coordonnées';
    list.replaceWith(el('p', { class: 'channels-missing', text: 'Il manque une adresse e-mail ou un lien (Facebook, HelloAsso) dans le fichier de configuration du site. En attendant, copie ton message et garde-le pour le jour où tu passes au hall.' }));
    return;
  }
  if (!channels.length) { box.hidden = true; return; }
  list.replaceChildren(...channels.map((ch) => {
    const a = el('a', { class: 'chan', href: ch.href, text: ch.label });
    if (ch.external) {
      a.setAttribute('rel', 'noopener noreferrer');
      a.setAttribute('target', '_blank');
      a.append(' ', el('small', { text: '(nouvel onglet)' }));
    }
    return el('li', {}, [a]);
  }));
}

function initForm() {
  const f = $('#join-form');
  if (!f) return;
  f.addEventListener('submit', (e) => e.preventDefault()); // first, so that no later failure can let the browser send the form
  const to = formDestination();
  const mailBtn = $('#mail-btn');
  const copyBtn = $('#copy-btn');
  if (!to) {
    mailBtn.hidden = true;
    copyBtn.classList.remove('btn-line-dark');
    copyBtn.classList.add('btn-sun');
    setStatus('Le club n’a pas encore indiqué d’adresse e-mail sur ce site. Prépare ton message, copie-le, puis envoie-le par un des moyens proposés plus bas.', 'warn');
  }
  f.addEventListener('input', () => {
    updatePreview();
    for (const input of $$('[aria-invalid="true"]', f)) {
      input.removeAttribute('aria-invalid');
      const err = document.getElementById(input.getAttribute('aria-describedby'));
      if (err) err.hidden = true;
    }
  });
  f.addEventListener('change', updatePreview);
  $('#f-group').addEventListener('change', (e) => { e.target.dataset.touched = '1'; });
  for (const radio of $$('input[name="who"]', f)) radio.addEventListener('change', () => { f.dataset.whoTouched = '1'; });

  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!to) { copyBtn.click(); return; }
    if (!validate()) return;
    const link = $('#mail-link');
    link.setAttribute('href', mailtoHref(to, updatePreview()));
    link.click();
    setStatus(`Ta messagerie devrait s’ouvrir avec le message prêt${NBSP}: il ne reste qu’à appuyer sur Envoyer. Rien n’est parti tant que tu ne l’as pas fait. Si rien ne s’ouvre, copie le message et envoie-le à ${to}.`, 'ok', true);
  });

  copyBtn.addEventListener('click', async () => {
    if (!validate()) return;
    const msg = updatePreview();
    const ok = await copyText(msg.body);
    if (ok) {
      setStatus(to
        ? `Message copié. Colle-le dans un e-mail adressé à ${to}, ou dans un message au club.`
        : 'Message copié. Colle-le dans un message au club, par un des moyens proposés plus bas.', 'ok', true);
    } else {
      selectPreview();
      setStatus(`La copie automatique n’a pas marché. Le texte du message est sélectionné${NBSP}: copie-le à la main.`, 'warn', true);
    }
  });

  // "Demander ce groupe" links preselect the group before the browser scrolls to the form.
  for (const link of $$('[data-pick-group]')) {
    link.addEventListener('click', () => {
      const select = $('#f-group');
      if (!GROUPS[link.dataset.pickGroup]) return;
      select.value = link.dataset.pickGroup;
      select.dataset.touched = '1';
      presetWho(link.dataset.pickGroup);
      updatePreview();
    });
  }
  updatePreview();
}

/** Brings the visitor to the form, with a line about the match when there is one. */
function goJoin(result, fromGame) {
  const section = $('#inscription');
  if (!section) return;
  const note = $('#game-result-note');
  if (fromGame && note) {
    form.result = readResult(result);
    const watched = form.result && form.result.outcome === 'watched';
    note.textContent = `${resultLine(form.result)} ${watched ? 'Dis au club que tu veux essayer' : 'Dis-le au club'}${NBSP}:`;
    note.hidden = false;
    if ($('#join-form')) updatePreview();
  }
  const target = fromGame && note ? note : section;
  if (target === note) note.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  // Scroll on the next frame: a scroll started in the same task as the focus change or as the
  // history step that closed the game is dropped by some browsers.
  requestAnimationFrame(() => section.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
}

// ------------------------------------------------------------------ warming the cache for the game

// While the visitor reads the first screen, the code of the game (its modules, the 3D engine, its stylesheet) is
// fetched at low priority so that the tap on "Jouer" finds it in the browser's cache. Nothing is executed, no
// athlete, motion or sound file is asked for, and the tap never waits for this: it imports the game as before and
// shares whatever is already there. Every address is one of this site's own files.
const WARM_PARALLEL = 3; // leaves connections free for whatever the page itself still asks for
const IMPORT_RE = /(?:^|[\n;}])\s*(?:import|export)\s*(?:[\w$*\s,{}]*?\bfrom\s*)?['"]([^'"\n]+)['"]|\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;

/** True when the visitor's settings or line say "spend no data I did not ask for". */
function dataIsPrecious() {
  const line = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (line && (line.saveData === true || /^(slow-2g|2g|3g)$/.test(line.effectiveType || ''))) return true;
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-data: reduce)').matches);
}

/** True when the browser may keep this answer for the tap; otherwise warming would only download twice. */
function keepsCopy(res) {
  const cc = (res.headers.get('cache-control') || '').toLowerCase();
  if (cc.includes('no-store')) return false;
  return res.headers.has('etag') || res.headers.has('last-modified') || res.headers.has('expires') || /max-age=[1-9]/.test(cc);
}

/** The page's import map, with its addresses made absolute. */
function readImportMap() {
  const entries = [];
  try {
    const imports = JSON.parse($('script[type="importmap"]').textContent).imports || {};
    for (const [key, to] of Object.entries(imports)) entries.push([key, new URL(to, document.baseURI).href]);
  } catch (err) { /* no map: bare names are simply not followed */ }
  return entries.sort((a, b) => b[0].length - a[0].length);
}

/** Addresses of the modules that `source` (found at `base`) imports, same site and .js only. */
function importsOf(source, base, map) {
  const found = [];
  for (const m of source.matchAll(IMPORT_RE)) {
    const spec = m[1] || m[2];
    let href = '';
    try {
      if (/^\.{0,2}\//.test(spec)) href = new URL(spec, base).href;
      else {
        const hit = map.find(([key]) => spec === key || (key.endsWith('/') && spec.startsWith(key)));
        if (hit) href = hit[0] === spec ? hit[1] : new URL(spec.slice(hit[0].length), hit[1]).href;
      }
    } catch (err) { /* not an address */ }
    if (href && href.startsWith(`${location.origin}/`) && /\.js$/.test(new URL(href).pathname)) found.push(href);
  }
  return found;
}

/** Fetches the game's module graph and stylesheet, a few files at a time. Stops for good at the first surprise. */
function warmGame() {
  const map = readImportMap();
  const entry = new URL('./game/main.js', import.meta.url).href;
  const sheet = new URL('../css/game.css', import.meta.url).href;
  const queue = [entry]; // alone at first: its answer tells whether this host lets the browser keep copies
  const seen = new Set([entry, sheet]);
  let active = 0;
  let stopped = false;
  const one = async (url) => {
    try {
      const res = await fetch(url, { priority: 'low' });
      if (!res.ok || !keepsCopy(res)) {
        stopped = true; // a missing file, or a host that forbids keeping copies: leave everything to the tap
        if (res.body) res.body.cancel().catch(() => {});
        return;
      }
      const text = await res.text(); // read to the end, or nothing is kept
      if (stopped || !/\.js$/.test(new URL(url).pathname)) return;
      if (url === entry) queue.push(sheet);
      for (const next of importsOf(text, url, map)) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    } catch (err) { stopped = true; }
  };
  const pump = () => {
    while (!stopped && active < WARM_PARALLEL && queue.length > 0) {
      active += 1;
      one(queue.shift()).then(() => { active -= 1; pump(); });
    }
  };
  pump();
}

/** Starts the warming once the page has loaded, its fonts are in and the browser has a quiet moment. */
function initWarm() {
  if (typeof fetch !== 'function' || dataIsPrecious()) return;
  const idle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 5000 }) : (fn) => setTimeout(fn, 1500);
  const start = () => {
    if (game.attempts > 0 || dataIsPrecious()) return; // the visitor already tapped: the import is fetching everything
    if (document.visibilityState === 'hidden') { document.addEventListener('visibilitychange', () => idle(start), { once: true }); return; }
    warmGame();
  };
  const loaded = () => Promise.resolve(document.fonts && document.fonts.ready).catch(() => {}).then(() => idle(start));
  if (document.readyState === 'complete') loaded(); else window.addEventListener('load', loaded, { once: true });
}

// ------------------------------------------------------------------ start

const features = { config: applyConfig, preview: applyPreview, poster: applyPoster, game: initGame, age: initAgeFinder, form: initForm, channels: initChannels, reveal: initReveal, warm: initWarm };
const ran = {};
for (const [name, fn] of Object.entries(features)) ran[name] = feature(name, fn);
// The page shows its play buttons and its form only under html.js (css/site.css), and index.html drops that class
// when this script has not confirmed itself with "site-on": a script that did not load, a typo in js/config.js or
// a play button or form that could not be wired all leave the plain page, where the club can still be reached.
if (ran.game && ran.form) document.documentElement.classList.add('js', 'site-on');
