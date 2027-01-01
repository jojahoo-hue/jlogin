// Menus: main, pause, help, settings, result, loading. One layer over the game, real buttons,
// usable with touch, mouse, keyboard (arrows, Enter, Escape) and gamepad (stick or d-pad, A, B).

import { el, icon, ensureStyles, getInputMode, loadPrefs, savePrefs } from './dom.js';
import { STRINGS } from './strings.js';
import { buildMain, buildPause, buildSettings, buildHelp, buildLoading } from './menu-screens.js';
import { buildResult } from './menu-result.js';

const CHOICE_KEY = 'muc-hb-choice';
const SETTINGS_KEY = 'muc-hb-settings';
const DEFAULT_CHOICE = { mode: 'match', category: 'F', difficulty: 'easy', halfSeconds: 120 };
const DEFAULT_SETTINGS = { quality: 'auto', sound: true };
// The result screen ignores every activation for a moment: a player still hammering the shoot
// button (key, pad or the thumb on the touch button, which sits where the menu buttons appear) must
// not leave the screen by accident. Each ignored press pushes the end back a little, up to a limit.
const RESULT_GUARD_MS = 900;
const RESULT_GUARD_QUIET_MS = 450;
const RESULT_GUARD_MAX_MS = 2600;
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function sanitizeChoice(c) {
  const out = { ...DEFAULT_CHOICE, ...(c || {}) };
  if (out.mode !== 'match' && out.mode !== 'penalties') out.mode = DEFAULT_CHOICE.mode;
  if (out.category !== 'F' && out.category !== 'M') out.category = DEFAULT_CHOICE.category;
  if (!['easy', 'normal', 'hard'].includes(out.difficulty)) out.difficulty = DEFAULT_CHOICE.difficulty;
  if (![60, 120, 240].includes(out.halfSeconds)) out.halfSeconds = DEFAULT_CHOICE.halfSeconds;
  return { mode: out.mode, category: out.category, difficulty: out.difficulty, halfSeconds: out.halfSeconds };
}

/**
 * Creates the menus inside `root`.
 * @param {HTMLElement} root
 * @param {object} [handlers]
 * @param {function({mode: string, category: string, difficulty: string, halfSeconds: number, demo: boolean}): void} [handlers.onStart]
 *        `demo: true` is "Regarder un match" (both teams played by the computer).
 * @param {function(): void} [handlers.onResume]
 * @param {function(): void} [handlers.onRestart]
 * @param {function(): void} [handlers.onQuit]    leave (main menu: back to the site)
 * @param {function(): void} [handlers.onMenu]    optional: abandon the match and return to the main menu;
 *                                                when absent, onQuit is called instead
 * @param {function(object): void} [handlers.onJoin]  the call to action of the result screen
 * @param {function({quality: string, sound: boolean}): void} [handlers.onSettings]
 * @returns {object} { showMain, showPause, showResult, showHelp, showSettings, showLoading, hide, getSettings, getChoice, isOpen, dispose }
 */
export function createMenus(root, handlers = {}) {
  ensureStyles();
  const call = (name, arg) => {
    const fn = handlers[name];
    if (typeof fn !== 'function') return false;
    try { fn(arg); } catch (e) { console.error(e); }
    return true;
  };

  const layer = el('div', 'mh-layer mh-menus');
  root.append(layer);
  // Portrait phones: the menus stay usable (so nobody is trapped), with a reminder to turn the phone.
  const rotateBar = el('div', 'mh-menus-rot', [
    icon(['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M10.5 18.5h3'], '0 0 24 24', 'mh-icon mh-icon-line'),
    el('span', '', STRINGS.rotate.short),
  ]);

  let current = null; // { name, node, focus, back }
  let loading = null;
  let loadingTimer = 0;
  let guardUntil = 0;
  let guardStart = 0;
  let guardTimer = 0;
  let raf = 0;
  let lastResult = null;
  const choice = sanitizeChoice(loadPrefs(CHOICE_KEY, DEFAULT_CHOICE));
  const settings = loadPrefs(SETTINGS_KEY, DEFAULT_SETTINGS);
  if (!['auto', 'low', 'medium', 'high', 'ultra'].includes(settings.quality)) settings.quality = 'auto';
  settings.sound = settings.sound !== false;
  const now = () => performance.now();

  // ---- guard of the result screen -----------------------------------------------------------
  function watchGuard() {
    clearTimeout(guardTimer);
    guardTimer = setTimeout(() => {
      if (now() >= guardUntil) layer.classList.remove('is-guarded'); else watchGuard();
    }, Math.max(0, guardUntil - now()) + 8);
  }
  function startGuard() {
    guardStart = now();
    guardUntil = guardStart + RESULT_GUARD_MS;
    layer.classList.add('is-guarded');
    watchGuard();
  }
  function clearGuard() {
    clearTimeout(guardTimer);
    guardUntil = 0;
    layer.classList.remove('is-guarded');
  }
  /** True while activations must be ignored; an ignored press extends the guard a little. */
  function guarded() {
    const t = now();
    if (t >= guardUntil) return false;
    guardUntil = Math.min(guardStart + RESULT_GUARD_MAX_MS, Math.max(guardUntil, t + RESULT_GUARD_QUIET_MS));
    watchGuard();
    return true;
  }

  // ---- showing screens ----------------------------------------------------------------------
  function show(screen, back) {
    current = screen;
    current.back = back || null;
    if (screen.name !== 'result') clearGuard();
    layer.replaceChildren(screen.node, rotateBar);
    layer.dataset.screen = screen.name;
    layer.classList.add('is-open');
    // The HUD and the controls listen: they step aside while a menu covers the game.
    root.dispatchEvent(new CustomEvent('mh-menu', { detail: { open: true, screen: screen.name } }));
    if (screen.name !== 'loading') stopLoadingTips();
    if (screen.focus) focus(screen.focus);
    else if (document.activeElement && document.activeElement !== document.body && root.contains(document.activeElement)) document.activeElement.blur();
    startPad();
  }

  function focus(node) {
    if (!node) return;
    try { node.focus({ preventScroll: true }); } catch (e) { /* detached */ }
  }

  function hide() {
    stopLoadingTips();
    clearGuard();
    cancelAnimationFrame(raf);
    raf = 0;
    if (document.activeElement && layer.contains(document.activeElement)) document.activeElement.blur();
    const wasOpen = layer.classList.contains('is-open');
    layer.classList.remove('is-open');
    if (wasOpen) root.dispatchEvent(new CustomEvent('mh-menu', { detail: { open: false, screen: '' } }));
    layer.replaceChildren();
    delete layer.dataset.screen;
    current = null;
    loading = null;
  }

  function goBack() {
    if (!current) return;
    if (current.back) { current.back(); return; }
    if (current.name === 'pause') { hide(); call('onResume'); }
  }

  /** Opens a secondary screen and comes back to the present one afterwards. */
  function sub(build) {
    const parent = current;
    const parentFocus = document.activeElement;
    const back = () => {
      if (parent) { show(parent, parent.back); if (parentFocus && parent.node.contains(parentFocus)) focus(parentFocus); } else hide();
    };
    show(build({ back }), back);
  }

  const openHelp = () => sub((act) => buildHelp(getInputMode(root), act));
  const openSettings = () => sub((act) => buildSettings(settings, {
    back: act.back,
    changed: () => { savePrefs(SETTINGS_KEY, settings); call('onSettings', { quality: settings.quality, sound: settings.sound }); },
  }));
  const leaveMatch = () => { if (!call('onMenu')) call('onQuit'); };

  function showMain(defaults) {
    if (defaults) Object.assign(choice, sanitizeChoice({ ...choice, ...defaults }));
    show(buildMain(choice, {
      start: (demo) => {
        // The HUD of this root names the positions for the team that takes the court.
        root.dataset.mhCategory = choice.category;
        call('onStart', { mode: demo ? 'match' : choice.mode, category: choice.category, difficulty: choice.difficulty, halfSeconds: choice.halfSeconds, demo: !!demo });
      },
      help: openHelp,
      settings: openSettings,
      quit: () => call('onQuit'),
      changed: () => savePrefs(CHOICE_KEY, choice),
    }));
  }

  function showPause() {
    show(buildPause({
      resume: () => { hide(); call('onResume'); },
      restart: () => call('onRestart'),
      help: openHelp,
      settings: openSettings,
      quit: leaveMatch,
    }));
  }

  function showResult(result) {
    lastResult = result || { mode: 'match', score: [0, 0], won: null, stats: null, penalties: null };
    show(buildResult(lastResult, {
      join: () => call('onJoin', lastResult),
      replay: () => call('onRestart'),
      menu: leaveMatch,
    }));
    startGuard();
  }

  function showHelp() { openHelp(); }
  function showSettings() { openSettings(); }

  function stopLoadingTips() {
    clearInterval(loadingTimer);
    loadingTimer = 0;
  }

  /**
   * Shows or updates the loading screen.
   * @param {number} progress 0..1
   * @param {string} [label] what is being prepared: a key of STRINGS.loading.steps ('venue', 'lights',
   *        'teams', 'warmup', 'ready') or a ready-made French text; without it, "Chargement"
   */
  function showLoading(progress, label) {
    if (!loading || current !== loading) {
      loading = buildLoading();
      show(loading);
      stopLoadingTips();
      loadingTimer = setInterval(() => { if (loading) loading.nextTip(); }, 5000);
    }
    loading.set(progress, label);
  }

  // ---- navigation ---------------------------------------------------------------------------
  function candidates() {
    if (!current) return [];
    return Array.from(current.node.querySelectorAll('button')).filter((b) => !b.disabled && b.offsetParent !== null);
  }

  /** Moves the focus to the nearest button in the given screen direction. */
  function move(dx, dy) {
    const list = candidates();
    if (!list.length) return;
    layer.dataset.nav = 'keys';
    const active = document.activeElement;
    if (!active || !current.node.contains(active)) { focus(current.focus || list[0]); return; }
    const r = active.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const b of list) {
      if (b === active) continue;
      const q = b.getBoundingClientRect();
      // Compare along the travel axis from the nearest edges, across it from the centres.
      const along = dx !== 0 ? (dx > 0 ? q.left - r.right : r.left - q.right) : (dy > 0 ? q.top - r.bottom : r.top - q.bottom);
      const ox = q.left + q.width / 2 - cx;
      const oy = q.top + q.height / 2 - cy;
      const centre = ox * dx + oy * dy;
      if (centre <= 1 || along < -Math.min(r.width, r.height) * 0.5) continue;
      let across = Math.abs(dx !== 0 ? oy : ox);
      // No penalty while the two boxes overlap across the travel axis.
      const overlap = dx !== 0 ? Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) : Math.min(r.right, q.right) - Math.max(r.left, q.left);
      const size = dx !== 0 ? Math.min(r.height, q.height) : Math.min(r.width, q.width);
      if (overlap >= size * 0.5) across = 0; // facing each other: the first in reading order wins a tie
      else if (overlap > 0) across *= 0.3;
      const score = Math.max(0, along) + across * 2.2;
      if (score < bestScore) { bestScore = score; best = b; }
    }
    if (best) {
      focus(best);
      if (best.scrollIntoView) best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function onKeyDown(e) {
    // defaultPrevented: the game controls consumed this key (for example the Escape that opened us).
    if (!current || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const d = DIRS[e.key];
    if (d) { e.preventDefault(); move(d[0], d[1]); return; }
    if (e.key === 'Tab') { layer.dataset.nav = 'keys'; return; }
    if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack(); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      layer.dataset.nav = 'keys';
      if (!e.repeat && guarded()) { e.preventDefault(); return; }
      if (now() < guardUntil) { e.preventDefault(); return; } // auto-repeat of a held key
      // Focus was lost (a click on the background): give it back instead of doing nothing.
      if (!current.node.contains(document.activeElement)) { e.preventDefault(); focus(current.focus || candidates()[0]); }
    }
  }
  // Menu keys must not reach the game controls or scroll the page behind.
  const onWindowKey = (e) => { if (current) onKeyDown(e); };
  window.addEventListener('keydown', onWindowKey);

  const onClickCapture = (e) => {
    if (guarded()) { e.stopPropagation(); e.preventDefault(); }
  };
  layer.addEventListener('click', onClickCapture, true);
  const onPointer = () => { delete layer.dataset.nav; };
  layer.addEventListener('pointerdown', onPointer);

  // ---- gamepad ------------------------------------------------------------------------------
  const padState = { dir: '', nextAt: 0, a: true, b: true, start: true };
  function pollPad() {
    raf = 0;
    if (!current) return;
    raf = requestAnimationFrame(pollPad);
    let pads = null;
    try { pads = navigator.getGamepads ? navigator.getGamepads() : null; } catch (e) { pads = null; }
    if (!pads) return;
    let g = null;
    for (const p of pads) if (p && p.connected) { g = p; break; }
    if (!g) return;
    const btn = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
    const x = btn(14) ? -1 : btn(15) ? 1 : Math.abs(g.axes[0] || 0) > 0.55 ? Math.sign(g.axes[0]) : 0;
    const y = btn(12) ? -1 : btn(13) ? 1 : Math.abs(g.axes[1] || 0) > 0.55 ? Math.sign(g.axes[1]) : 0;
    const dir = x ? (x < 0 ? 'l' : 'r') : y ? (y < 0 ? 'u' : 'd') : '';
    const t = now();
    if (dir && (dir !== padState.dir || t >= padState.nextAt)) {
      padState.nextAt = t + (dir !== padState.dir ? 380 : 160);
      move(dir === 'l' ? -1 : dir === 'r' ? 1 : 0, dir === 'u' ? -1 : dir === 'd' ? 1 : 0);
    }
    padState.dir = dir;
    const a = btn(0);
    const b = btn(1);
    const start = btn(9);
    if (a && !padState.a && !guarded()) {
      layer.dataset.nav = 'keys';
      const active = document.activeElement;
      if (active && current.node.contains(active)) active.click(); else focus(current.focus || candidates()[0]);
    }
    if ((b && !padState.b) || (start && !padState.start && current.name === 'pause')) goBack();
    padState.a = a; padState.b = b; padState.start = start;
  }
  function startPad() {
    // Buttons held while the menu opens must be released first.
    padState.a = true; padState.b = true; padState.start = true;
    if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(pollPad);
  }

  function dispose() {
    hide();
    window.removeEventListener('keydown', onWindowKey);
    layer.remove();
  }

  return {
    showMain,
    showPause,
    showResult,
    showHelp,
    showSettings,
    showLoading,
    hide,
    /** @returns {{quality: string, sound: boolean}} what the user chose (persisted on the device) */
    getSettings: () => ({ quality: settings.quality, sound: settings.sound }),
    /**
     * The match the main menu would start now: the visitor's last choice on this device, or the
     * defaults. Lets the integration layer preload the right team without reading our storage key.
     * @returns {{mode: string, category: string, difficulty: string, halfSeconds: number}} a copy
     */
    getChoice: () => ({ mode: choice.mode, category: choice.category, difficulty: choice.difficulty, halfSeconds: choice.halfSeconds }),
    isOpen: () => !!current,
    dispose,
    element: layer,
  };
}
