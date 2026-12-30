// One-shot sounds of the hall, all synthesised (no audio file): referee whistle, ball on the floor,
// post, net, catch, throw, shoes, landing, table buzzer.
// Every voice is `voice(E, t, params)` where E is the engine (see engine.js) and t a context time.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Gain node with an attack / decay envelope starting at t; returns the node. */
function env(E, t, peak, attack, decay, hold = 0) {
  const g = E.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(0.0001, peak), t + attack);
  if (hold > 0) g.gain.setValueAtTime(Math.max(0.0001, peak), t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
  return g;
}

/** Connects a voice to the dry bus and, with `send`, to the hall reverb; optional stereo position. */
function out(E, node, send = 0.3, pan = 0) {
  let last = node;
  if (pan && E.ctx.createStereoPanner) {
    const p = E.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    node.connect(p);
    last = p;
  }
  last.connect(E.sfx);
  if (send > 0) {
    const s = E.ctx.createGain();
    s.gain.value = send;
    last.connect(s);
    s.connect(E.reverb);
  }
}

/** A burst of the shared white noise through a filter. */
function noiseBurst(E, t, dur, type, freq, q) {
  const src = E.ctx.createBufferSource();
  src.buffer = E.noise;
  const f = E.ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  src.connect(f);
  src.start(t, E.rand() * (E.noise.duration - dur - 0.05), dur + 0.05);
  return { src, filter: f };
}

function osc(E, t, dur, type, freq) {
  const o = E.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.start(t);
  o.stop(t + dur);
  return o;
}

/** One blast of a pea whistle: a 3 kHz tone that trills as the pea spins, with breath noise. */
function blast(E, t, dur, strength = 1) {
  const ctx = E.ctx;
  const f0 = 2880 + E.rand() * 90;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.34 * strength, t + 0.012);
  g.gain.setValueAtTime(0.34 * strength, t + dur - 0.04);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.03);

  const trillRate = 34 + E.rand() * 8;
  const trill = osc(E, t, dur + 0.05, 'sine', trillRate);
  const fm = ctx.createGain();
  fm.gain.value = 150;
  trill.connect(fm);
  const am = ctx.createGain();
  am.gain.value = 0.62;
  const amDepth = ctx.createGain();
  amDepth.gain.value = 0.38;
  trill.connect(amDepth);
  amDepth.connect(am.gain);

  for (const [mult, level, type] of [[1, 1, 'sine'], [1.004, 0.5, 'triangle'], [2.01, 0.16, 'sine']]) {
    const o = osc(E, t, dur + 0.05, type, f0 * mult * 0.93);
    o.frequency.exponentialRampToValueAtTime(f0 * mult, t + 0.035); // the pitch settles as the air speeds up
    o.frequency.setValueAtTime(f0 * mult, t + dur - 0.03);
    o.frequency.exponentialRampToValueAtTime(f0 * mult * 0.9, t + dur + 0.03);
    fm.connect(o.frequency);
    const lv = ctx.createGain();
    lv.gain.value = level;
    o.connect(lv);
    lv.connect(am);
  }
  const breath = noiseBurst(E, t, dur, 'bandpass', f0, 2.5);
  const bg = ctx.createGain();
  bg.gain.value = 0.5;
  breath.filter.connect(bg);
  bg.connect(am);
  am.connect(g);
  out(E, g, 0.55, 0.1);
}

/** Referee whistle. kind: 'start' | 'stop' | 'goal' | 'end'. */
export function whistle(E, t, { kind = 'stop' } = {}) {
  if (kind === 'goal') {
    blast(E, t, 0.15);
    blast(E, t + 0.24, 0.4);
  } else if (kind === 'end') {
    blast(E, t, 0.28);
    blast(E, t + 0.4, 0.28);
    blast(E, t + 0.8, 0.75);
  } else if (kind === 'start') {
    blast(E, t, 0.36, 0.9);
  } else {
    blast(E, t, 0.22, 1.05);
  }
}

/** Ball on the sports floor: a tight "tock" whose weight and pitch follow the impact speed (m/s). */
export function bounce(E, t, { speed = 4, pan = 0 } = {}) {
  const v = clamp(speed / 10, 0.06, 1.15);
  const body = osc(E, t, 0.16, 'sine', 150 + 70 * v);
  body.frequency.exponentialRampToValueAtTime(78 + 20 * v, t + 0.07);
  const bg = env(E, t, 0.55 * v, 0.003, 0.085 + 0.05 * v);
  body.connect(bg);
  out(E, bg, 0.3, pan);
  // The floor boards answer a little lower and longer on a hard bounce.
  if (v > 0.35) {
    const floor = osc(E, t, 0.22, 'sine', 62);
    const fg = env(E, t, 0.3 * (v - 0.25), 0.004, 0.16);
    floor.connect(fg);
    out(E, fg, 0.2, pan);
  }
  const skin = noiseBurst(E, t, 0.05, 'bandpass', 950 + 700 * v, 1.6);
  const sg = env(E, t, 0.4 * v, 0.001, 0.03);
  skin.filter.connect(sg);
  out(E, sg, 0.35, pan);
}

/** Ball against the aluminium post or the crossbar: an inharmonic ring. */
export function post(E, t, { speed = 15, pan = 0 } = {}) {
  const v = clamp(speed / 24, 0.15, 1.1);
  const base = 395 + E.rand() * 50;
  const ratios = [1, 2.76, 5.4, 8.93, 11.34];
  ratios.forEach((r, i) => {
    const o = osc(E, t, 1.3, 'sine', base * r);
    const g = env(E, t, (0.27 * v) / (1 + i * 0.75), 0.002, 0.95 / (1 + i * 0.7));
    o.connect(g);
    out(E, g, 0.55, pan);
  });
  const hit = noiseBurst(E, t, 0.03, 'highpass', 1800, 0.7);
  const hg = env(E, t, 0.55 * v, 0.001, 0.02);
  hit.filter.connect(hg);
  out(E, hg, 0.4, pan);
  const thud = osc(E, t, 0.12, 'sine', 170);
  thud.frequency.exponentialRampToValueAtTime(90, t + 0.06);
  const tg = env(E, t, 0.5 * v, 0.002, 0.08);
  thud.connect(tg);
  out(E, tg, 0.3, pan);
}

/** Ball into the net: a dull thud, then the mesh swishing back. */
export function net(E, t, { speed = 18, pan = 0 } = {}) {
  const v = clamp(speed / 22, 0.2, 1.1);
  const thud = osc(E, t, 0.22, 'sine', 105);
  thud.frequency.exponentialRampToValueAtTime(48, t + 0.12);
  const tg = env(E, t, 0.7 * v, 0.004, 0.17);
  thud.connect(tg);
  out(E, tg, 0.25, pan);
  const whump = noiseBurst(E, t, 0.24, 'lowpass', 900, 0.6);
  whump.filter.frequency.exponentialRampToValueAtTime(180, t + 0.2);
  const wg = env(E, t, 0.6 * v, 0.006, 0.2);
  whump.filter.connect(wg);
  out(E, wg, 0.3, pan);
  const mesh = noiseBurst(E, t + 0.02, 0.5, 'bandpass', 3400, 0.6);
  mesh.filter.frequency.exponentialRampToValueAtTime(1500, t + 0.45);
  const mg = env(E, t + 0.02, 0.11 * v, 0.03, 0.42);
  mesh.filter.connect(mg);
  out(E, mg, 0.45, pan);
}

/** Ball into the hands: a short leathery slap. `hard` 0..1 (a saved shot slaps harder). */
export function catchBall(E, t, { hard = 0.4, pan = 0 } = {}) {
  const v = clamp(hard, 0.1, 1.2);
  const slap = noiseBurst(E, t, 0.04, 'bandpass', 1500 + 900 * v, 1.1);
  const sg = env(E, t, 0.42 * v, 0.001, 0.028);
  slap.filter.connect(sg);
  out(E, sg, 0.3, pan);
  const palm = osc(E, t, 0.08, 'sine', 240);
  palm.frequency.exponentialRampToValueAtTime(130, t + 0.04);
  const pg = env(E, t, 0.3 * v, 0.002, 0.05);
  palm.connect(pg);
  out(E, pg, 0.2, pan);
}

/** A thrown ball leaving the hand: air, louder and brighter with the release speed (m/s). */
export function swish(E, t, { speed = 20, pan = 0 } = {}) {
  const v = clamp(speed / 28, 0.1, 1.1);
  const dur = 0.14 + 0.1 * v;
  const air = noiseBurst(E, t, dur, 'bandpass', 500, 0.9);
  air.filter.frequency.exponentialRampToValueAtTime(1200 + 2200 * v, t + dur * 0.6);
  const g = env(E, t, 0.3 * v * v + 0.02, dur * 0.35, dur * 0.65);
  air.filter.connect(g);
  out(E, g, 0.25, pan);
}

/** Court shoe gripping the floor: a short stick-slip chirp. */
export function squeak(E, t, { level = 1, pan = 0 } = {}) {
  const f0 = 2300 + E.rand() * 1600;
  const dur = 0.07 + E.rand() * 0.1;
  const o = osc(E, t, dur + 0.03, 'triangle', f0 * 0.8);
  o.frequency.linearRampToValueAtTime(f0 * 1.12, t + dur * 0.45);
  o.frequency.linearRampToValueAtTime(f0 * 0.9, t + dur);
  const wob = osc(E, t, dur + 0.03, 'square', 60 + E.rand() * 50);
  const wg = E.ctx.createGain();
  wg.gain.value = f0 * 0.035;
  wob.connect(wg);
  wg.connect(o.frequency);
  const f = E.ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = f0;
  f.Q.value = 5;
  o.connect(f);
  const g = env(E, t, 0.17 * level, 0.006, dur);
  f.connect(g);
  out(E, g, 0.5, pan);
  if (E.rand() < 0.35) squeak(E, t + dur + 0.03 + E.rand() * 0.05, { level: level * 0.7, pan });
}

/** Two feet coming down after a jump. */
export function land(E, t, { pan = 0 } = {}) {
  const step = noiseBurst(E, t, 0.06, 'lowpass', 420, 0.8);
  const sg = env(E, t, 0.25, 0.002, 0.05);
  step.filter.connect(sg);
  out(E, sg, 0.25, pan);
  const thud = osc(E, t, 0.12, 'sine', 115);
  thud.frequency.exponentialRampToValueAtTime(55, t + 0.07);
  const tg = env(E, t, 0.24, 0.003, 0.09);
  thud.connect(tg);
  out(E, tg, 0.2, pan);
}

/** Two bodies meeting (a foul, a hard contain). */
export function contact(E, t, { pan = 0 } = {}) {
  const hit = noiseBurst(E, t, 0.09, 'lowpass', 520, 0.7);
  const hg = env(E, t, 0.42, 0.004, 0.08);
  hit.filter.connect(hg);
  out(E, hg, 0.25, pan);
}

/** The scorer's table horn at the end of a half. */
export function buzzer(E, t, { dur = 1.0 } = {}) {
  const lp = E.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1700;
  lp.Q.value = 0.8;
  for (const [f, lv] of [[232, 0.5], [234.5, 0.4], [348, 0.28], [116, 0.4]]) {
    const o = osc(E, t, dur + 0.1, 'sawtooth', f);
    const g = E.ctx.createGain();
    g.gain.value = lv;
    o.connect(g);
    g.connect(lp);
  }
  const g = E.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.2, t + 0.02);
  g.gain.setValueAtTime(0.2, t + dur);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09);
  lp.connect(g);
  out(E, g, 0.6, 0);
}

/** A soft tick for menu moves and a brighter one for a confirmation. */
export function uiTick(E, t, { confirm = false } = {}) {
  const o = osc(E, t, 0.09, 'triangle', confirm ? 880 : 620);
  if (confirm) o.frequency.exponentialRampToValueAtTime(1320, t + 0.06);
  const g = env(E, t, 0.09, 0.003, confirm ? 0.08 : 0.04);
  o.connect(g);
  out(E, g, 0.1, 0);
}

export const VOICES = Object.freeze({ whistle, bounce, post, net, catch: catchBall, swish, squeak, land, contact, buzzer, uiTick });
