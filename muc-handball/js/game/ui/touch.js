// Touch controls: a floating virtual stick for the left thumb and two large buttons for the right
// thumb. Pointer events only; the zones have `touch-action: none` so nothing scrolls or zooms.

import { STRINGS } from './strings.js';
import { el, icon } from './dom.js';

const DEAD = 0.14; // stick dead zone (fraction of the radius)

function vibrate(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* not allowed */ }
}

/**
 * Builds the touch layer.
 * @param {{onActivity: function(): void, onPause: function(): void, onSkip: function(): void}} hooks
 * @returns {{element: HTMLElement, state: {sx: number, sy: number, a: boolean, b: boolean},
 *            setContext: function(string): void, setSkippable: function(boolean): void,
 *            release: function(): void, dispose: function(): void}}
 */
export function createTouch(hooks) {
  const state = { sx: 0, sy: 0, a: false, b: false };

  // ---- stick --------------------------------------------------------------------------------
  const knob = el('i', 'mh-stick-knob');
  const base = el('div', 'mh-stick', [el('i', 'mh-stick-ring'), el('i', 'mh-stick-arrows'), knob]);
  const zone = el('div', 'mh-stick-zone', base, { 'aria-hidden': 'true' });
  let stickId = -1;
  let ox = 0;
  let oy = 0;
  let radius = 56;

  function metrics() {
    const r = base.getBoundingClientRect();
    radius = Math.max(36, r.width * 0.5);
  }

  function placeBase(x, y) {
    const zr = zone.getBoundingClientRect();
    const px = Math.min(Math.max(x - zr.left, radius * 0.9), zr.width - radius * 0.6);
    const py = Math.min(Math.max(y - zr.top, radius * 0.9), zr.height - radius * 0.9);
    ox = zr.left + px;
    oy = zr.top + py;
    base.style.left = `${px}px`;
    base.style.top = `${py}px`;
  }

  function moveKnob(x, y) {
    let dx = x - ox;
    let dy = y - oy;
    let len = Math.hypot(dx, dy);
    // The base follows a thumb that drifts past the rim: the stick never "runs out".
    if (len > radius * 1.25) {
      const k = (len - radius * 1.25) / len;
      const zr = zone.getBoundingClientRect();
      placeBase(ox + dx * k, oy + dy * k);
      dx = x - ox;
      dy = y - oy;
      len = Math.hypot(dx, dy);
      void zr;
    }
    const m = Math.min(1, len / radius);
    const ux = len > 1e-6 ? dx / len : 0;
    const uy = len > 1e-6 ? dy / len : 0;
    knob.style.transform = `translate(${(ux * m * radius * 0.62).toFixed(1)}px, ${(uy * m * radius * 0.62).toFixed(1)}px)`;
    if (m < DEAD) { state.sx = 0; state.sy = 0; return; }
    const out = (m - DEAD) / (1 - DEAD);
    state.sx = ux * out;
    state.sy = uy * out;
  }

  function stickDown(e) {
    if (stickId !== -1) return;
    e.preventDefault();
    hooks.onActivity();
    stickId = e.pointerId;
    try { zone.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    metrics();
    base.classList.add('is-live');
    placeBase(e.clientX, e.clientY);
    moveKnob(e.clientX, e.clientY);
  }

  function stickMove(e) {
    if (e.pointerId !== stickId) return;
    e.preventDefault();
    moveKnob(e.clientX, e.clientY);
  }

  function stickUp(e) {
    if (e.pointerId !== stickId) return;
    stickId = -1;
    state.sx = 0;
    state.sy = 0;
    knob.style.transform = '';
    base.classList.remove('is-live');
    base.style.left = '';
    base.style.top = '';
  }

  zone.addEventListener('pointerdown', stickDown);
  zone.addEventListener('pointermove', stickMove);
  zone.addEventListener('pointerup', stickUp);
  zone.addEventListener('pointercancel', stickUp);
  zone.addEventListener('lostpointercapture', stickUp);

  // ---- buttons ------------------------------------------------------------------------------
  function makeButton(key) {
    const label = el('span', 'mh-btn-l', '');
    const hint = el('span', 'mh-btn-h', '');
    const node = el('div', `mh-btn mh-btn-${key}`, [el('i', 'mh-btn-face'), label, hint], { role: 'button' });
    let id = -1;
    const down = (e) => {
      e.preventDefault();
      if (id !== -1) return;
      id = e.pointerId;
      try { node.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
      state[key] = true;
      node.classList.add('is-down');
      vibrate(8);
      hooks.onActivity();
    };
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = -1;
      state[key] = false;
      node.classList.remove('is-down');
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('lostpointercapture', up);
    return { node, label, hint, reset: () => { id = -1; state[key] = false; node.classList.remove('is-down'); } };
  }
  const btnB = makeButton('b');
  const btnA = makeButton('a');
  const buttons = el('div', 'mh-btns', [btnA.node, btnB.node]);

  // ---- pause and skip -----------------------------------------------------------------------
  const pause = el('button', 'mh-pause', icon(['M8 5v14', 'M16 5v14'], '0 0 24 24', 'mh-icon mh-icon-line'), {
    type: 'button', 'aria-label': STRINGS.hud.pause,
  });
  pause.addEventListener('click', (e) => { e.preventDefault(); pause.blur(); hooks.onPause(); });
  const skip = el('button', 'mh-skip', [
    el('span', '', STRINGS.hud.skip),
    icon(['M6 5l7 7-7 7', 'M13 5l7 7-7 7'], '0 0 24 24', 'mh-icon mh-icon-line'),
  ], { type: 'button' });
  // "Passer" appears where the shooting button was: a thumb already on its way down when it
  // appears did not ask to skip (keyboard and gamepad are not concerned).
  const SKIP_GUARD_MS = 300;
  let skipSince = 0;
  skip.addEventListener('click', (e) => {
    e.preventDefault();
    skip.blur();
    if (e.detail > 0 && performance.now() - skipSince < SKIP_GUARD_MS) return;
    hooks.onSkip();
  });

  const element = el('div', 'mh-layer mh-controls', [zone, buttons, pause, skip]);
  const block = (e) => e.preventDefault();
  element.addEventListener('contextmenu', block);
  element.addEventListener('gesturestart', block);
  element.addEventListener('dblclick', block);

  function setContext(context) {
    const labels = STRINGS.buttons[context] || STRINGS.buttons.none;
    const hints = STRINGS.buttonHints[context] || STRINGS.buttonHints.none;
    // A button that leaves keeps its words: it is never shown as a blank disc, whatever hides it.
    if (labels[0]) { btnB.label.textContent = labels[0]; btnB.hint.textContent = hints[0]; }
    if (labels[1]) { btnA.label.textContent = labels[1]; btnA.hint.textContent = hints[1]; }
    btnB.node.classList.toggle('is-off', !labels[0]);
    btnA.node.classList.toggle('is-off', !labels[1]);
    element.dataset.context = context;
  }

  function setSkippable(on) {
    if (on && !element.classList.contains('can-skip')) skipSince = performance.now();
    element.classList.toggle('can-skip', !!on);
  }

  function release() {
    btnA.reset();
    btnB.reset();
    stickUp({ pointerId: stickId });
  }

  function dispose() {
    element.remove();
  }

  setContext('none');
  return { element, state, setContext, setSkippable, release, dispose };
}
