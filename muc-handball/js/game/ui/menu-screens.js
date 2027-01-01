// Builders of the menu screens. Each returns { name, node, focus } where `focus` is the element
// that receives the focus when the screen opens. No state lives here beyond the DOM itself.

import { STRINGS } from './strings.js';
import { el, icon } from './dom.js';

const ARROW = ['M5 12h13', 'M13 6l6 6-6 6'];

/** A real <button>, so keyboard, touch and assistive technologies all work for free. */
export function button(label, cls, onClick, extra) {
  const b = el('button', `mh-b ${cls || ''}`, extra ? [el('span', 'mh-b-l', label), extra] : el('span', 'mh-b-l', label), { type: 'button' });
  b.addEventListener('click', (e) => { e.preventDefault(); onClick(e); });
  return b;
}

/**
 * A row of mutually exclusive choices.
 * @param {string} label visible name of the group
 * @param {{value: *, label: string}[]} options
 * @param {*} value selected value
 * @param {function(*): void} onChange
 * @returns {HTMLElement} the row; `row.setValue(v)` selects without calling onChange
 */
export function segmented(label, options, value, onChange) {
  const group = el('div', 'mh-seg', null, { role: 'radiogroup', 'aria-label': label });
  const buttons = options.map((o) => {
    const b = el('button', 'mh-seg-b', o.label, { type: 'button', role: 'radio' });
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (row.value === o.value) return;
      row.setValue(o.value);
      onChange(o.value);
    });
    group.append(b);
    return b;
  });
  const row = el('div', 'mh-opt', [el('div', 'mh-opt-l', label), group]);
  row.setValue = (v) => {
    row.value = v;
    options.forEach((o, i) => {
      const on = o.value === v;
      buttons[i].classList.toggle('is-on', on);
      buttons[i].setAttribute('aria-checked', on ? 'true' : 'false');
    });
  };
  row.setValue(value);
  return row;
}

function brand(small) {
  return el('div', `mh-brand${small ? ' is-small' : ''}`, [
    el('div', 'mh-brand-k', STRINGS.brand.kicker),
    el('div', 'mh-brand-t', [el('span', 'mh-brand-muc', 'MUC'), el('span', 'mh-brand-hb', 'Handball')]),
    small ? null : el('div', 'mh-brand-s', STRINGS.brand.tagline),
  ]);
}

/** Decorative court lines (the dashed 9 m arc and the 6 m arc), pure CSS shapes. */
function courtArt() {
  return el('div', 'mh-art', [el('i', 'mh-art-sun'), el('i', 'mh-art-9'), el('i', 'mh-art-6')], { 'aria-hidden': 'true' });
}

/**
 * Main menu.
 * @param {{mode: string, category: string, difficulty: string, halfSeconds: number}} choice mutated in place
 * @param {{start: function(boolean): void, help: function(): void, settings: function(): void, quit: function(): void, changed: function(): void}} act
 */
export function buildMain(choice, act) {
  const M = STRINGS.menu;
  const hint = el('p', 'mh-opt-hint', '');
  const refresh = () => {
    hint.textContent = `${M.modeHints[choice.mode]} ${choice.mode === 'match' ? M.difficultyHints[choice.difficulty] : ''}`.trim();
    duration.classList.toggle('is-off', choice.mode !== 'match');
    act.changed();
  };
  const set = (k) => (v) => { choice[k] = v; refresh(); };
  const mode = segmented(M.mode, Object.keys(M.modes).map((v) => ({ value: v, label: M.modes[v] })), choice.mode, set('mode'));
  const category = segmented(M.category, Object.keys(M.categories).map((v) => ({ value: v, label: M.categories[v] })), choice.category, set('category'));
  const difficulty = segmented(M.difficulty, Object.keys(M.difficulties).map((v) => ({ value: v, label: M.difficulties[v] })), choice.difficulty, set('difficulty'));
  const duration = segmented(M.duration, M.durations.map((d) => ({ value: d.value, label: d.label })), choice.halfSeconds, set('halfSeconds'));
  const play = button(M.play, 'mh-b-primary mh-b-xl', () => act.start(false), icon(ARROW, '0 0 24 24', 'mh-icon mh-icon-line'));
  const node = el('div', 'mh-screen mh-main', [
    courtArt(),
    el('div', 'mh-main-left', [
      brand(false),
      el('div', 'mh-main-cta', [play, button(M.watch, 'mh-b-ghost', () => act.start(true))]),
    ]),
    el('div', 'mh-main-right', [
      el('div', 'mh-panel mh-opts', [mode, category, difficulty, duration, hint]),
      el('div', 'mh-main-links', [
        button(M.help, 'mh-b-link', act.help),
        button(M.settings, 'mh-b-link', act.settings),
        button(M.quit, 'mh-b-link', act.quit),
      ]),
    ]),
  ]);
  refresh();
  return { name: 'main', node, focus: play };
}

export function buildPause(act) {
  const P = STRINGS.pause;
  const resume = button(P.resume, 'mh-b-primary mh-b-xl', act.resume, icon(ARROW, '0 0 24 24', 'mh-icon mh-icon-line'));
  const node = el('div', 'mh-screen mh-center', [
    el('div', 'mh-panel mh-box mh-pausebox', [
      el('h2', 'mh-title', P.title),
      resume,
      el('div', 'mh-grid2', [
        button(P.restart, 'mh-b-ghost', act.restart),
        button(STRINGS.menu.help, 'mh-b-ghost', act.help),
        button(STRINGS.menu.settings, 'mh-b-ghost', act.settings),
        button(P.quit, 'mh-b-ghost', act.quit),
      ]),
    ]),
  ]);
  return { name: 'pause', node, focus: resume };
}

/**
 * @param {{quality: string, sound: boolean}} settings mutated in place
 */
export function buildSettings(settings, act) {
  const S = STRINGS.settings;
  const back = button(STRINGS.menu.back, 'mh-b-primary', act.back);
  const node = el('div', 'mh-screen mh-center', [
    el('div', 'mh-panel mh-box mh-setbox', [
      el('h2', 'mh-title', S.title),
      segmented(S.quality, Object.keys(S.qualities).map((v) => ({ value: v, label: S.qualities[v] })), settings.quality, (v) => { settings.quality = v; act.changed(); }),
      el('p', 'mh-opt-hint', S.qualityHint),
      segmented(S.sound, [{ value: true, label: S.sounds.on }, { value: false, label: S.sounds.off }], settings.sound, (v) => { settings.sound = v; act.changed(); }),
      el('div', 'mh-box-foot', back),
    ]),
  ]);
  return { name: 'settings', node, focus: back };
}

function deviceArt(device) {
  if (device === 'touch') {
    return el('div', 'mh-dev mh-dev-touch', [
      el('i', 'mh-dev-stick'),
      el('span', 'mh-dev-a', STRINGS.buttons.attack[1]),
      el('span', 'mh-dev-b', STRINGS.buttons.attack[0]),
    ], { 'aria-hidden': 'true' });
  }
  if (device === 'pad') {
    return el('div', 'mh-dev mh-dev-pad', [
      el('i', 'mh-dev-stick'),
      el('span', 'mh-dev-a', 'A'),
      el('span', 'mh-dev-b', 'X'),
    ], { 'aria-hidden': 'true' });
  }
  const key = (t, c) => el('kbd', `mh-key ${c || ''}`, t);
  return el('div', 'mh-dev mh-dev-kbd', [
    el('div', 'mh-dev-arrows', [key('↑', 'k-u'), key('←', 'k-l'), key('↓', 'k-d'), key('→', 'k-r')]),
    el('div', 'mh-dev-keys', [key(STRINGS.keys.kbd.a), key(STRINGS.keys.kbd.b, 'k-wide')]),
  ], { 'aria-hidden': 'true' });
}

/**
 * Help: controls for the device in use (switchable) and the few rules that matter.
 * @param {'touch'|'kbd'|'pad'} device
 */
export function buildHelp(device, act) {
  const H = STRINGS.help;
  let tab = 'controls';
  let dev = device;
  const body = el('div', 'mh-help-body mh-scroll');
  const tabs = {};
  const devs = {};

  const rowsFor = (keys) => el('dl', 'mh-help-rows', keys.flatMap((k) => [el('dt', '', H.rows[k]), el('dd', '', H.how[dev][k])]));

  function render() {
    for (const k of Object.keys(tabs)) { tabs[k].classList.toggle('is-on', k === tab); tabs[k].setAttribute('aria-selected', k === tab ? 'true' : 'false'); }
    for (const k of Object.keys(devs)) { devs[k].classList.toggle('is-on', k === dev); devs[k].setAttribute('aria-pressed', k === dev ? 'true' : 'false'); }
    devRow.classList.toggle('is-off', tab !== 'controls');
    head.classList.toggle('is-rules', tab !== 'controls');
    body.textContent = '';
    body.scrollTop = 0;
    if (tab === 'controls') {
      body.append(
        el('div', 'mh-help-grid', [
          el('div', 'mh-help-art', [deviceArt(dev), el('p', 'mh-help-tip', H.jumpShot)]),
          el('div', 'mh-help-col', [el('h3', 'mh-help-h', H.attack), rowsFor(['move', 'shoot', 'aim', 'pass'])]),
          el('div', 'mh-help-col', [el('h3', 'mh-help-h', H.defence), rowsFor(['contain', 'block', 'switch', 'pause'])]),
        ]),
      );
    } else {
      body.append(el('ol', 'mh-rules', H.rules.map((r, i) => el('li', '', [el('span', 'mh-rules-n', String(i + 1)), el('div', '', [el('b', '', r[0]), el('span', '', r[1])])]))));
    }
  }

  for (const k of Object.keys(H.tabs)) {
    tabs[k] = el('button', 'mh-tab', H.tabs[k], { type: 'button', role: 'tab' });
    tabs[k].addEventListener('click', () => { tab = k; render(); });
  }
  for (const k of Object.keys(H.devices)) {
    devs[k] = el('button', 'mh-seg-b', H.devices[k], { type: 'button' });
    devs[k].addEventListener('click', () => { dev = k; render(); });
  }
  const devRow = el('div', 'mh-seg mh-help-dev', Object.values(devs));
  const back = button(STRINGS.menu.back, 'mh-b-primary', act.back);
  const head = el('div', 'mh-help-head', [
    el('h2', 'mh-title', H.title),
    el('div', 'mh-tabs', Object.values(tabs), { role: 'tablist' }),
    devRow,
  ]);
  const node = el('div', 'mh-screen mh-center', [
    el('div', 'mh-panel mh-box mh-helpbox', [
      head,
      body,
      el('div', 'mh-box-foot', back),
    ]),
  ]);
  render();
  return { name: 'help', node, focus: back };
}

export function buildLoading() {
  const L = STRINGS.loading;
  const fill = el('i', 'mh-load-fill');
  const label = el('div', 'mh-load-label', L.default);
  const pct = el('div', 'mh-load-pct', '0 %');
  const tip = el('p', 'mh-load-tip', L.tips[0]);
  const node = el('div', 'mh-screen mh-loading', [
    courtArt(),
    el('div', 'mh-load-box', [
      brand(false),
      el('div', 'mh-load-row', [label, pct]),
      el('div', 'mh-load-bar', fill, { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }),
      el('div', 'mh-load-tipbox', [el('span', 'mh-load-tipk', L.tipLabel), tip]),
    ]),
  ]);
  let tipIndex = 0;
  const screen = {
    name: 'loading',
    node,
    focus: null,
    /** @param {number} progress 0..1 @param {string} [text] a key of STRINGS.loading.steps, or ready-made text */
    set(progress, text) {
      const p = Math.max(0, Math.min(1, Number(progress) || 0));
      fill.style.transform = `scaleX(${p})`;
      pct.textContent = `${Math.round(p * 100)}\u00a0%`;
      node.querySelector('.mh-load-bar').setAttribute('aria-valuenow', String(Math.round(p * 100)));
      label.textContent = (typeof text === 'string' && Object.prototype.hasOwnProperty.call(L.steps, text) ? L.steps[text] : text) || L.default;
    },
    nextTip() {
      tipIndex = (tipIndex + 1) % L.tips.length;
      tip.textContent = L.tips[tipIndex];
    },
  };
  return screen;
}
