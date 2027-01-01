// Player controls: keyboard, touch and gamepad merged into one small state that the integration
// layer reads every tick. `sx` is screen right and `sy` screen down, both -1..1.

import { STRINGS } from './strings.js';
import { el, icon, ensureStyles, setInputMode, defaultInputMode } from './dom.js';
import { createTouch } from './touch.js';

// Physical key positions (KeyboardEvent.code): KeyW/A/S/D are ZQSD on a French keyboard.
const KEY_DIR = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1],
};
const KEY_B = new Set(['Space', 'KeyK']);
const KEY_A = new Set(['ShiftLeft', 'ShiftRight', 'KeyJ']);
const KEY_PAUSE = new Set(['Escape', 'KeyP']);
const KEY_SKIP = new Set(['Enter', 'NumpadEnter']);
const PAD_DEAD = 0.22;
const PORTRAIT_QUERY = '(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 540px)';

/**
 * Creates the controls inside `root` (the game container).
 * @param {HTMLElement} root
 * @param {{forceTouch?: boolean}} [opts] forceTouch shows the touch controls on any device (dev page)
 * @returns {{read: function(): {sx: number, sy: number, a: boolean, b: boolean},
 *            setContext: function(string): void, onPause: function(function): void,
 *            onSkip: function(function): void, setSkippable: function(boolean): void,
 *            onBlocked: function(function): void, dispose: function(): void, element: HTMLElement}}
 */
export function createControls(root, opts = {}) {
  ensureStyles();
  root.classList.add('mh-root');

  const pauseCbs = [];
  const skipCbs = [];
  const blockedCbs = [];
  const fire = (list, arg) => { for (const cb of list.slice()) { try { cb(arg); } catch (e) { console.error(e); } } };

  const held = new Set(); // codes of the keys currently down
  const out = { sx: 0, sy: 0, a: false, b: false };
  const pad = { sx: 0, sy: 0, a: false, b: false, pause: false, skip: false, latchA: false, latchB: false };
  let context = 'none'; // what setContext() received
  let effective = 'none'; // what the buttons show: 'none' while the HUD says nobody can act
  let live = true;
  let noneSince = 0;
  let prevAny = false;
  const SKIP_DELAY_MS = 600; // a button still being hammered when the action stops is not a skip
  let disposed = false;

  const touch = createTouch({
    onActivity: () => setInputMode(root, 'touch'),
    onPause: () => fire(pauseCbs),
    onSkip: () => fire(skipCbs),
  });
  root.append(touch.element);

  // Portrait hint: the match is played in landscape. It covers the game and the HUD but stays
  // under the menus, and its own button opens the pause menu: a visitor whose phone is locked in
  // portrait can still leave.
  const rotatePause = el('button', 'mh-rotate-b', STRINGS.rotate.menu, { type: 'button' });
  rotatePause.addEventListener('click', (e) => { e.preventDefault(); rotatePause.blur(); fire(pauseCbs); });
  const rotate = el('div', 'mh-rotate', [
    el('div', 'mh-rotate-phone', icon(['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M10.5 18.5h3'], '0 0 24 24', 'mh-icon mh-icon-line')),
    el('div', 'mh-rotate-title', STRINGS.rotate.title, { role: 'status' }),
    el('div', 'mh-rotate-text', STRINGS.rotate.text),
    el('div', 'mh-rotate-lock', STRINGS.rotate.locked),
    rotatePause,
  ]);
  root.append(rotate);

  const initial = opts.forceTouch ? 'touch' : defaultInputMode();
  setInputMode(root, root.dataset.mhInput || initial);
  const syncMode = () => { touch.element.classList.toggle('is-touch', root.dataset.mhInput === 'touch'); };
  syncMode();
  root.addEventListener('mh-input', syncMode);

  // ---- keyboard -----------------------------------------------------------------------------
  const isFormTarget = (t) => !!(t && t.closest && t.closest('.mh-menus, input, textarea, select, [contenteditable="true"]'));
  const isGameKey = (code) => code in KEY_DIR || KEY_B.has(code) || KEY_A.has(code) || KEY_PAUSE.has(code) || KEY_SKIP.has(code);
  const inMenu = () => !!root.querySelector('.mh-menus.is-open');

  function onKeyDown(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return; // defaultPrevented: a menu took it
    if (!isGameKey(e.code)) return;
    if (isFormTarget(e.target) || inMenu()) return; // the menus have their own keyboard handling
    if (!opts.forceTouch) setInputMode(root, 'kbd');
    if (e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') e.preventDefault(); // no page scroll
    if (e.repeat) return;
    if (KEY_PAUSE.has(e.code)) { fire(pauseCbs); return; }
    if (KEY_SKIP.has(e.code)) { fire(skipCbs); return; }
    held.add(e.code);
  }
  function onKeyUp(e) { held.delete(e.code); }
  function releaseAll() { held.clear(); touch.release(); }
  function onVisibility() { if (document.hidden) releaseAll(); }
  function onRootPointer(e) { if (e.pointerType === 'touch') setInputMode(root, 'touch'); }

  function onMenu(e) {
    releaseAll();
    pad.latchA = true; pad.latchB = true; pad.pause = true; pad.skip = true;
    const open = !!(e && e.detail && e.detail.open);
    touch.element.classList.toggle('is-covered', open);
    rotate.classList.toggle('is-covered', open);
  }
  if (inMenu()) { touch.element.classList.add('is-covered'); rotate.classList.add('is-covered'); }
  root.addEventListener('mh-menu', onMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onVisibility);
  root.addEventListener('pointerdown', onRootPointer, true);

  // ---- orientation --------------------------------------------------------------------------
  // A portrait phone hides the game behind the rotate hint: the game must wait, from the very first
  // frame (most visitors open the page holding the phone upright). The state is told three ways:
  // to the onBlocked callbacks (at once when subscribing in portrait, then on every change), as a
  // bubbling `mh-blocked` event, and as the root's data-mh-blocked attribute (the audio reads both).
  let mq = null;
  const isBlocked = () => !!(mq && mq.matches);
  const publishBlocked = (b) => {
    if (b) root.dataset.mhBlocked = '1'; else delete root.dataset.mhBlocked;
    root.dispatchEvent(new CustomEvent('mh-blocked', { bubbles: true, detail: { blocked: b } }));
  };
  const onOrientation = () => {
    const b = isBlocked();
    publishBlocked(b);
    fire(blockedCbs, b);
    if (b) releaseAll();
  };
  try {
    mq = matchMedia(PORTRAIT_QUERY);
    if (mq.addEventListener) mq.addEventListener('change', onOrientation);
  } catch (e) { mq = null; }
  if (isBlocked()) publishBlocked(true);

  // ---- gamepad ------------------------------------------------------------------------------
  function pollPad() {
    pad.sx = 0; pad.sy = 0; pad.a = false; pad.b = false;
    let pause = false;
    let skip = false;
    let pads = null;
    try { pads = navigator.getGamepads ? navigator.getGamepads() : null; } catch (e) { pads = null; }
    if (pads) {
      for (const g of pads) {
        if (!g || !g.connected) continue;
        const btn = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
        let x = g.axes[0] || 0;
        let y = g.axes[1] || 0;
        if (btn(14)) x = -1; else if (btn(15)) x = 1;
        if (btn(12)) y = -1; else if (btn(13)) y = 1;
        const len = Math.hypot(x, y);
        if (len > PAD_DEAD) {
          const k = Math.min(1, (len - PAD_DEAD) / (1 - PAD_DEAD)) / len;
          pad.sx = x * k; pad.sy = y * k;
        }
        // A button that was held while a menu closed must be released before it counts in play.
        const rawA = btn(0);
        const rawB = btn(2) || btn(1) || btn(7);
        if (!rawA) pad.latchA = false;
        if (!rawB) pad.latchB = false;
        pad.a = rawA && !pad.latchA;
        pad.b = rawB && !pad.latchB;
        pause = btn(9);
        skip = btn(3) || btn(8);
        if (len > PAD_DEAD || pad.a || pad.b || pause || skip) setInputMode(root, 'pad');
        break;
      }
    }
    if (pause && !pad.pause && !inMenu()) fire(pauseCbs);
    if (skip && !pad.skip && !inMenu()) fire(skipCbs);
    pad.pause = pause;
    pad.skip = skip;
  }

  /**
   * Current state of the controls. Call once per frame or per tick.
   * @returns {{sx: number, sy: number, a: boolean, b: boolean}} the same object every time
   */
  function read() {
    pollPad();
    let kx = 0;
    let ky = 0;
    for (const code of held) {
      const d = KEY_DIR[code];
      if (d) { kx += d[0]; ky += d[1]; }
    }
    kx = Math.max(-1, Math.min(1, kx));
    ky = Math.max(-1, Math.min(1, ky));
    const kl = Math.hypot(kx, ky);
    if (kl > 1) { kx /= kl; ky /= kl; }
    let ka = false;
    let kb = false;
    for (const code of held) { if (KEY_A.has(code)) ka = true; if (KEY_B.has(code)) kb = true; }

    // The device pushed the furthest wins the stick.
    let sx = kx;
    let sy = ky;
    let best = kl;
    const t = touch.state;
    const tl = Math.hypot(t.sx, t.sy);
    if (tl > best) { sx = t.sx; sy = t.sy; best = tl; }
    const pl = Math.hypot(pad.sx, pad.sy);
    if (pl > best) { sx = pad.sx; sy = pad.sy; }
    const blocked = isBlocked() || inMenu();
    out.sx = blocked ? 0 : sx;
    out.sy = blocked ? 0 : sy;
    out.a = !blocked && (ka || t.a || pad.a);
    out.b = !blocked && (kb || t.b || pad.b);

    // With nobody to control (intro, replay), any action button asks to skip.
    const any = out.a || out.b;
    if (any && !prevAny && effective === 'none' && performance.now() - noneSince > SKIP_DELAY_MS) fire(skipCbs);
    prevAny = any;
    return out;
  }

  function applyContext() {
    const next = live ? context : 'none';
    if (next === effective) return;
    effective = next;
    if (next === 'none') noneSince = performance.now();
    touch.setContext(next);
  }

  /**
   * Tells the controls what the buttons do now. Pass UserSnap.context as it is: when a HUD shares
   * the root, the intro, the goal celebrations and the breaks count as 'none' by themselves.
   * @param {string} c UserSnap.context: attack | defence | restart | shooter | keeper | none
   */
  function setContext(c) {
    context = c || 'none';
    applyContext();
  }
  const onLive = (e) => { live = !(e && e.detail && e.detail.live === false); applyContext(); };
  root.addEventListener('mh-live', onLive);

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', releaseAll);
    document.removeEventListener('visibilitychange', onVisibility);
    root.removeEventListener('pointerdown', onRootPointer, true);
    root.removeEventListener('mh-input', syncMode);
    root.removeEventListener('mh-menu', onMenu);
    root.removeEventListener('mh-live', onLive);
    if (mq && mq.removeEventListener) mq.removeEventListener('change', onOrientation);
    if (root.dataset.mhBlocked) publishBlocked(false);
    touch.dispose();
    rotate.remove();
    root.classList.remove('mh-root');
  }

  return {
    read,
    setContext,
    onPause: (cb) => { if (typeof cb === 'function') pauseCbs.push(cb); },
    onSkip: (cb) => { if (typeof cb === 'function') skipCbs.push(cb); },
    /** Shows or hides the "Passer" button (intro, replays). */
    setSkippable: (on) => touch.setSkippable(on),
    /**
     * cb(true) when a portrait phone hides the game behind the rotate hint, cb(false) when it is back.
     * A subscriber that arrives while the phone is already in portrait is told at once: the game
     * starts unblocked, so nothing is said in landscape.
     */
    onBlocked: (cb) => {
      if (typeof cb !== 'function') return;
      blockedCbs.push(cb);
      if (isBlocked()) fire([cb], true);
    },
    dispose,
    element: touch.element,
  };
}
