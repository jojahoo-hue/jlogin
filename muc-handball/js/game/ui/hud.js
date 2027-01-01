// In-game HUD: scoreboard, referee messages, goal splash, the user's own situation (steps, 3-second
// ring, shot power), key hints and one-time coaching lines. DOM over the canvas, fed with the
// contract's Snapshot and Event objects only.

import { EVT, PHASE } from '../sim/contracts.js';
import { STRINGS, formatTip, roleName } from './strings.js';
import { el, icon, ensureStyles, getInputMode, formatClock, clamp01, loadPrefs, savePrefs } from './dom.js';
import { createMessages } from './hud-messages.js';

const DEFAULT_TEAMS = [{ name: 'MUC Handball', short: 'MUC' }, { name: 'Visiteurs', short: 'VIS' }];
const DEFAULT_KITS = [
  { shirt: '#0b5cad', shirtAccent: '#ffc93c' },
  { shirt: '#ffffff', shirtAccent: '#c8102e' },
];
const TIPS_KEY = 'muc-hb-tips';
const TIP_MAX_VIEWS = 2; // a coaching line is shown at most twice, ever
const TIP_MIN_READ_MS = 1200; // a line that its situation took away sooner was not read: it may come back
const RING_LEN = 2 * Math.PI * 15;

/** Sets textContent only when it changed (update() runs every frame). */
function setText(node, value) {
  if (node.__t !== value) { node.__t = value; node.textContent = value; }
}

function setFlag(node, name, on) {
  const key = `__f_${name}`;
  if (node[key] !== on) { node[key] = on; node.classList.toggle(name, on); }
}

/** Relative luminance of a CSS hex colour (#rgb or #rrggbb), 0..1. */
export function luminance(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (!Number.isFinite(n) || h.length !== 6) return 0.2;
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

/**
 * Creates the HUD inside `root` (the game container, positioned).
 * @param {HTMLElement} root
 * @param {{teams?: {name: string, short: string}[], kits?: {shirt: string, shirtAccent: string}[], category?: 'F'|'M'}} [opts]
 *        `category`: the team on the court, for the names of the positions ("Ailière gauche" or
 *        "Ailier gauche"). Without it, and until setCategory() is called, the HUD follows the team
 *        chosen in the main menu of the same root (data-mh-category), the women's team by default.
 * @returns {{update: function(object): void, onEvent: function(object, object): void,
 *            setVisible: function(boolean): void, setCategory: function(string): void,
 *            clear: function(): void, dispose: function(): void, element: HTMLElement}}
 */
export function createHud(root, opts = {}) {
  ensureStyles();
  const teams = opts.teams && opts.teams.length === 2 ? opts.teams : DEFAULT_TEAMS;
  const kits = [0, 1].map((i) => ({ ...DEFAULT_KITS[i], ...((opts.kits && opts.kits[i]) || {}) }));

  const layer = el('div', 'mh-layer mh-hud');
  for (let i = 0; i < 2; i++) {
    const k = kits[i];
    // A team colour readable as a flat panel: a near-white shirt is represented by its accent.
    const main = luminance(k.shirt) > 0.8 ? k.shirtAccent : k.shirt;
    layer.style.setProperty(`--mh-t${i}`, k.shirt);
    layer.style.setProperty(`--mh-t${i}a`, k.shirtAccent);
    layer.style.setProperty(`--mh-t${i}m`, main);
    layer.style.setProperty(`--mh-t${i}i`, luminance(main) > 0.45 ? '#0a1b33' : '#ffffff');
  }

  // ---- scoreboard -------------------------------------------------------------------------
  const sb = el('div', 'mh-sb');
  const teamEls = [0, 1].map((i) => {
    const short = el('span', 'mh-sb-short', teams[i].short);
    const score = el('span', 'mh-sb-score', '0');
    const node = el('div', `mh-sb-team mh-t${i}`, i === 0
      ? [el('i', 'mh-sb-kit'), short, score]
      : [score, short, el('i', 'mh-sb-kit')]);
    node.setAttribute('aria-label', teams[i].name);
    return { node, short, score };
  });
  const clock = el('span', 'mh-sb-clock', '00:00');
  const half = el('span', 'mh-sb-half', STRINGS.hud.halfShort[0]);
  const timeBox = el('div', 'mh-sb-time', [clock, half]);
  sb.append(teamEls[0].node, teamEls[1].node, timeBox);

  const under = el('div', 'mh-sb-under');
  const susp = el('div', 'mh-susp');
  const passive = el('div', 'mh-passive', [
    icon('M12 2v9M8 5v7M16 5v7M5 9v6a7 7 0 0 0 14 0v-3', '0 0 24 24', 'mh-icon mh-icon-line'),
    el('span', 'mh-passive-t', STRINGS.hud.passive),
    el('span', 'mh-passive-n', ''),
  ]);
  const passiveN = passive.lastChild;
  const pens = el('div', 'mh-pens');
  const penRows = [0, 1].map((i) => {
    const dots = el('span', 'mh-pens-dots');
    pens.append(el('div', `mh-pens-row mh-t${i}`, [el('span', 'mh-pens-short', teams[i].short), dots]));
    return dots;
  });
  under.append(pens, passive, susp);
  const corner = el('div', 'mh-corner', [sb, under]);

  // ---- persistent prompt (7 m role, demo match) ---------------------------------------------
  const promptTitle = el('span', 'mh-prompt-t', '');
  const promptHow = el('span', 'mh-prompt-h', '');
  const prompt = el('div', 'mh-prompt', [promptTitle, promptHow]);

  // ---- the user's situation -------------------------------------------------------------------
  const userNum = el('span', 'mh-user-num', '');
  const userRole = el('span', 'mh-user-role', '');
  const userId = el('div', 'mh-user-id', [userNum, userRole]);
  const stepDots = [0, 1, 2].map(() => el('i', 'mh-step'));
  const steps = el('div', 'mh-steps', [el('span', 'mh-steps-l', STRINGS.hud.steps), ...stepDots]);
  const ns = 'http://www.w3.org/2000/svg';
  const ringSvg = document.createElementNS(ns, 'svg');
  ringSvg.setAttribute('viewBox', '0 0 36 36');
  ringSvg.setAttribute('class', 'mh-ring-svg');
  ringSvg.setAttribute('aria-hidden', 'true');
  const ringBg = document.createElementNS(ns, 'circle');
  const ringFg = document.createElementNS(ns, 'circle');
  for (const c of [ringBg, ringFg]) { c.setAttribute('cx', '18'); c.setAttribute('cy', '18'); c.setAttribute('r', '15'); }
  ringBg.setAttribute('class', 'mh-ring-bg');
  ringFg.setAttribute('class', 'mh-ring-fg');
  ringFg.setAttribute('stroke-dasharray', RING_LEN.toFixed(2));
  ringSvg.append(ringBg, ringFg);
  const ringNum = el('span', 'mh-ring-n', '3');
  const ring = el('div', 'mh-ring', [ringSvg, ringNum]);
  const status = el('div', 'mh-user-status', [steps, ring]);
  const powerFill = el('i', 'mh-power-fill');
  const powerLabel = el('span', 'mh-power-l', STRINGS.hud.power);
  const power = el('div', 'mh-power', [powerLabel, el('div', 'mh-power-bar', [powerFill, el('i', 'mh-power-ticks')])]);
  const user = el('div', 'mh-user', [power, el('div', 'mh-user-row', [userId, status])]);

  // ---- key hints (keyboard and gamepad; touch devices have the buttons themselves) ------------
  const keyRows = ['b', 'a'].map((k) => {
    const cap = el('kbd', 'mh-key', '');
    const label = el('span', 'mh-keys-l', '');
    return { k, cap, label, node: el('div', 'mh-keys-row', [cap, label]) };
  });
  const keys = el('div', 'mh-keys', keyRows.map((r) => r.node));

  const tip = el('div', 'mh-tip', [el('span', 'mh-tip-i', '?'), el('span', 'mh-tip-t', '')]);
  const tipText = tip.lastChild;

  // 'F' | 'M' once the host said it; until then the choice published by the main menu.
  let ownCategory = opts.category === 'F' || opts.category === 'M' ? opts.category : '';
  const category = () => ownCategory || (root.dataset.mhCategory === 'M' ? 'M' : 'F');

  const messages = createMessages({ teams, category });
  layer.append(corner, prompt, messages.element, user, keys, tip);
  root.append(layer);

  // ---- state --------------------------------------------------------------------------------
  let inputMode = getInputMode(root);
  let lastContext = '';
  let lastKeysKey = '';
  let lastPenKey = '';
  let lastSuspKey = '';
  let lastPrompt = '';
  let lastHow = '';
  let lastLive = null;
  let lastCharge = -1;
  let lastRing = -1;
  let tipTimer = 0;
  let tipQueued = '';
  let tipContext = '';
  let tipLeaving = false;
  let tipShownAt = 0;
  const tipViews = loadPrefs(TIPS_KEY, {});
  const tipSession = {};
  let hadBall = false;

  layer.dataset.input = inputMode;
  const onInput = (e) => {
    inputMode = e.detail.mode;
    layer.dataset.input = inputMode;
    lastKeysKey = '';
  };
  root.addEventListener('mh-input', onInput);
  // Full-screen menus (main, loading, result) replace the HUD; pause and help leave it dimmed behind.
  const COVERING = ['main', 'loading', 'result'];
  const onMenu = (e) => { layer.classList.toggle('is-covered', !!e.detail.open && COVERING.includes(e.detail.screen)); };
  root.addEventListener('mh-menu', onMenu);
  const openMenu = root.querySelector('.mh-menus.is-open');
  if (openMenu && COVERING.includes(openMenu.dataset.screen)) layer.classList.add('is-covered');

  function showTip(name, context) {
    if (tipSession[name] || (tipViews[name] || 0) >= TIP_MAX_VIEWS) return;
    tipSession[name] = true;
    tipViews[name] = (tipViews[name] || 0) + 1;
    savePrefs(TIPS_KEY, tipViews);
    tipQueued = name;
    tipLeaving = false;
    tipContext = context;
    tipShownAt = performance.now();
    setText(tipText, formatTip(STRINGS.tips[name], inputMode, context));
    tip.classList.add('is-on');
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { tip.classList.remove('is-on'); tipQueued = ''; tipLeaving = false; }, 6500);
  }

  function hideTip(name, delay = 900, swept = false) {
    if (tipQueued !== name || tipLeaving) return;
    tipLeaving = true;
    // Swept away by a change of situation before anyone could read it (a role announced for one
    // frame, a ball lost at once): it does not count as a view.
    if (swept && performance.now() - tipShownAt + delay < TIP_MIN_READ_MS) {
      tipSession[name] = false;
      tipViews[name] = Math.max(0, (tipViews[name] || 0) - 1);
      savePrefs(TIPS_KEY, tipViews);
    }
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { tip.classList.remove('is-on'); tipQueued = ''; tipLeaving = false; }, delay);
  }

  function updateKeys(context) {
    const key = `${inputMode}|${context}`;
    if (key === lastKeysKey) return;
    lastKeysKey = key;
    const labels = STRINGS.buttons[context] || STRINGS.buttons.none;
    const names = STRINGS.keys[inputMode] || STRINGS.keys.kbd;
    keyRows.forEach((r, i) => {
      r.cap.textContent = names[r.k];
      r.label.textContent = labels[i];
      r.node.classList.toggle('is-off', !labels[i]);
    });
    keys.classList.toggle('is-off', !labels[0] && !labels[1]);
  }

  function updatePenalties(m) {
    const pen = m.penalties;
    setFlag(layer, 'is-pens', !!pen);
    if (!pen) return;
    const key = JSON.stringify(pen.results) + pen.round + pen.shooterTeam;
    if (key === lastPenKey) return;
    lastPenKey = key;
    const slots = Math.max(5, pen.results[0].length, pen.results[1].length, pen.round);
    const from = Math.max(0, slots - 5); // sudden death: keep the last five attempts visible
    for (let t = 0; t < 2; t++) {
      const row = penRows[t];
      row.textContent = '';
      for (let i = from; i < slots; i++) {
        const r = pen.results[t][i];
        const current = r === undefined && t === pen.shooterTeam && i === pen.results[t].length;
        row.append(el('i', `mh-pen${r === true ? ' is-in' : r === false ? ' is-out' : ''}${current ? ' is-now' : ''}`));
      }
    }
    setText(half, pen.round > 5 ? STRINGS.hud.suddenDeath : STRINGS.hud.round(Math.min(pen.round, 5)) + '/5');
  }

  function updateSuspensions(s) {
    const list = s.match.suspensions || [];
    let key = '';
    for (const x of list) key += `${x.id}:${Math.ceil(x.left)};`;
    if (key === lastSuspKey) return;
    lastSuspKey = key;
    susp.textContent = '';
    for (const x of list) {
      const p = s.players[x.id];
      if (!p) continue;
      susp.append(el('span', `mh-susp-i mh-t${p.team}`, [
        el('b', '', STRINGS.hud.suspension),
        el('span', '', `${STRINGS.hud.number(p.number)} ${formatClock(x.left)}`),
      ]));
    }
  }

  /**
   * Refreshes everything that derives from the latest snapshot. Cheap: writes only what changed.
   * @param {object} s Snapshot
   */
  function update(s) {
    if (!s || !s.match) return;
    const m = s.match;
    const u = s.user || { id: -1, context: 'none', charging: false, charge: 0, stepsUsed: 0, holdLeft: null };

    // Scoreboard.
    for (let i = 0; i < 2; i++) {
      const te = teamEls[i];
      const v = String(m.score[i]);
      if (te.score.__t !== undefined && te.score.__t !== v) {
        te.score.classList.remove('is-bump');
        void te.score.offsetWidth; // restart the animation
        te.score.classList.add('is-bump');
      }
      setText(te.score, v);
      setFlag(te.node, 'has-ball', m.possession === i && m.phase !== PHASE.FULL_TIME);
    }
    if (m.mode === 'penalties') {
      setText(clock, '7 m');
    } else {
      setText(clock, formatClock((m.half - 1) * 1800 + m.clock));
      setText(half, STRINGS.hud.halfShort[m.half - 1] || '');
    }
    setFlag(timeBox, 'is-last', m.mode === 'match' && m.clockRunning && m.realTimeLeft <= 10);
    updatePenalties(m);
    updateSuspensions(s);

    // Passive play.
    setFlag(passive, 'is-on', !!m.passiveWarning && m.phase !== PHASE.FULL_TIME && m.phase !== PHASE.HALF_TIME);
    if (m.passiveWarning) setText(passiveN, m.passesLeft === null || m.passesLeft === undefined ? '' : STRINGS.hud.passesLeft(m.passesLeft));

    // Persistent prompt: whose turn it is in the 7 m mode, with what to do while the throw is
    // being prepared (the keeper must pick a side during the shooter's wind-up, not after).
    let p = '';
    let how = '';
    if (m.userTeam < 0) p = STRINGS.hud.watch;
    else if (m.penalties && m.phase !== PHASE.FULL_TIME) {
      const role = m.penalties.userRole;
      p = role === 'shooter' ? STRINGS.hud.yourTurnShoot : role === 'keeper' ? STRINGS.hud.yourTurnKeep : '';
      if (p && m.phase === PHASE.RESTART) how = role === 'shooter' ? STRINGS.hud.shootHow : STRINGS.hud.keepHow;
    }
    if (p !== lastPrompt) {
      lastPrompt = p;
      promptTitle.textContent = p;
      prompt.classList.toggle('is-on', !!p);
      prompt.classList.toggle('is-keeper', !!m.penalties && m.penalties.userRole === 'keeper');
    }
    if (how !== lastHow) {
      lastHow = how;
      if (how) promptHow.textContent = how; // the old text stays while the line fades out
      prompt.classList.toggle('has-how', !!how);
    }

    // The user's own situation.
    const me = u.id >= 0 ? s.players[u.id] : null;
    const live = m.phase === PHASE.PLAY || m.phase === PHASE.RESTART;
    if (live !== lastLive) {
      // The simulation keeps a context during the intro, goals and breaks; the controls must not
      // offer buttons then (they listen to this and treat those moments as "nobody to control").
      lastLive = live;
      root.dispatchEvent(new CustomEvent('mh-live', { detail: { live } }));
    }
    const context = live && me ? u.context : 'none';
    if (context !== lastContext) {
      lastContext = context;
      layer.dataset.context = context;
      lastKeysKey = '';
    }
    updateKeys(context);

    const withBall = !!me && me.hasBall && (context === 'attack' || context === 'restart' || context === 'shooter');
    setFlag(user, 'is-on', !!me && context !== 'none');
    if (me) {
      setText(userNum, String(me.number));
      setText(userRole, roleName(me.role, category()));
    }
    if (withBall) {
      for (let i = 0; i < 3; i++) setFlag(stepDots[i], 'is-used', u.stepsUsed > i);
      setFlag(steps, 'is-full', u.stepsUsed >= 3);
    }

    // 3-second ring: the hold limit in play, the automatic throw at a restart.
    let left = null;
    if (context === 'attack' || context === 'shooter') left = u.holdLeft;
    else if (context === 'restart' && m.restart && m.restart.takerId === u.id) left = m.restart.timeLeft;
    const ringOn = left !== null && left !== undefined && withBall;
    setFlag(ring, 'is-on', ringOn);
    setFlag(steps, 'is-hidden', context !== 'attack');
    setFlag(status, 'is-on', withBall && (context === 'attack' || ringOn));
    if (ringOn) {
      const f = clamp01(left / 3);
      const q = Math.round(f * 60);
      if (q !== lastRing) {
        lastRing = q;
        ringFg.setAttribute('stroke-dashoffset', (RING_LEN * (1 - f)).toFixed(2));
      }
      setText(ringNum, String(Math.max(0, Math.ceil(left - 1e-6))));
      setFlag(ring, 'is-low', left <= 1);
    }

    // Shot power.
    const charging = !!u.charging && context !== 'none';
    setFlag(power, 'is-on', charging);
    if (charging) {
      const q = Math.round(clamp01(u.charge) * 100);
      if (q !== lastCharge) {
        lastCharge = q;
        powerFill.style.setProperty('--mh-f', (q / 100).toFixed(2));
        setFlag(power, 'is-max', q >= 96);
        setText(powerLabel, q >= 96 ? STRINGS.hud.powerMax : STRINGS.hud.power);
      }
    } else if (lastCharge !== -1) {
      lastCharge = -1;
      powerFill.style.setProperty('--mh-f', '0');
    }

    // A coaching line leaves with the situation it was about.
    if (tipQueued && context !== tipContext) hideTip(tipQueued, context === 'none' ? 150 : 700, true);

    // Coaching lines, each at most twice in a lifetime.
    if (m.userTeam >= 0 && me) {
      if (context === 'attack' && me.hasBall && !hadBall) showTip('attack', context);
      if (context === 'attack' && charging) { hideTip('attack'); showTip('charging', context); }
      if (context === 'defence') showTip('defence', context);
      if (context === 'restart' && m.restart && m.restart.takerId === u.id) showTip('restart', context);
      if (context === 'shooter') showTip('shooter', context);
      if (context === 'keeper') showTip('keeper', context);
      hadBall = me.hasBall;
    }
  }

  /**
   * Turns a simulation event into what a spectator would see on screen.
   * @param {object} e Event
   * @param {object} s Snapshot taken after the event
   */
  function onEvent(e, s) {
    if (!e) return;
    messages.onEvent(e, s);
    // A period card takes the screen: the coaching line of the half that ended goes at once.
    if ((e.type === EVT.HALF_TIME || e.type === EVT.FULL_TIME) && tipQueued) {
      const name = tipQueued;
      tipLeaving = false;
      hideTip(name, 0, true);
      tip.classList.remove('is-on');
    }
    if (e.type === EVT.CONTROL && e.id >= 0) {
      userId.classList.remove('is-flash');
      void userId.offsetWidth;
      userId.classList.add('is-flash');
    }
  }

  function setVisible(b) {
    layer.classList.toggle('is-hidden', !b);
  }

  /** The team on the court changed (names of the positions). */
  function setCategory(c) {
    ownCategory = c === 'F' || c === 'M' ? c : '';
  }

  /**
   * Back to a blank HUD for a new match: captions, goal splash, period card, coaching line and the
   * user's gauges go at once (their timers are wall-clock and would leak into the next match).
   * The HUD itself, its visibility and what the visitor has already learnt are kept; the next
   * update() redraws everything from its snapshot.
   */
  function clear() {
    messages.clear();
    clearTimeout(tipTimer);
    if (tipQueued && !tipLeaving && performance.now() - tipShownAt < TIP_MIN_READ_MS) {
      tipViews[tipQueued] = Math.max(0, (tipViews[tipQueued] || 0) - 1); // taken away unread
      savePrefs(TIPS_KEY, tipViews);
    }
    tip.classList.remove('is-on');
    tipQueued = '';
    tipContext = '';
    tipLeaving = false;
    for (const k of Object.keys(tipSession)) delete tipSession[k]; // a new match may show a line again (twice in a lifetime at most)
    hadBall = false;
    userId.classList.remove('is-flash');
    for (const te of teamEls) { te.score.classList.remove('is-bump'); te.score.__t = undefined; te.score.textContent = '0'; }
    prompt.classList.remove('is-on', 'has-how', 'is-keeper');
    lastPrompt = '';
    lastHow = '';
    lastPenKey = '';
    lastSuspKey = '';
    susp.textContent = '';
    for (const row of penRows) row.textContent = '';
    for (const [node, names] of [[user, ['is-on']], [power, ['is-on', 'is-max']], [status, ['is-on']], [ring, ['is-on', 'is-low']], [passive, ['is-on']], [steps, ['is-full']], [timeBox, ['is-last']]]) {
      for (const n of names) setFlag(node, n, false);
    }
    for (const d of stepDots) setFlag(d, 'is-used', false);
    lastCharge = -1;
    lastRing = -1;
    powerFill.style.setProperty('--mh-f', '0');
    setText(powerLabel, STRINGS.hud.power);
  }

  function dispose() {
    clearTimeout(tipTimer);
    messages.dispose();
    if (lastLive === false) root.dispatchEvent(new CustomEvent('mh-live', { detail: { live: true } }));
    root.removeEventListener('mh-input', onInput);
    root.removeEventListener('mh-menu', onMenu);
    layer.remove();
  }

  return { update, onEvent, setVisible, setCategory, clear, dispose, element: layer };
}
