// The bed of the hall: the sea and the trade wind behind the open side, the murmur of the stand
// that swells with the action, cheers, groans and applause. All made from filtered noise.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Output level of each layer, tuned by measuring offline renders (see the notes of the UI module).
const SEA_LEVEL = 0.11;
const WIND_LEVEL = 0.6;
const MURMUR_LEVEL = 1.5;
const CHEER_LEVEL = 1.25;
const CLAP_LEVEL = 1.6;

function loop(E, buffer, rate) {
  const src = E.ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = rate;
  src.start(0, E.rand() * (buffer.duration - 0.1));
  return src;
}

function filter(E, type, freq, q) {
  const f = E.ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function gain(E, value) {
  const g = E.ctx.createGain();
  g.gain.value = value;
  return g;
}

/** Slow oscillator wired to an AudioParam: param = base + depth * sin. */
function lfo(E, rate, depth, param) {
  const o = E.ctx.createOscillator();
  o.type = 'sine';
  o.frequency.value = rate;
  const d = gain(E, depth);
  o.connect(d);
  d.connect(param);
  o.start(0, 0);
  return o;
}

/** Three seconds of many hands clapping, loopable: hundreds of tiny noise bursts. */
function applauseBuffer(E) {
  const ctx = E.ctx;
  const n = Math.floor(ctx.sampleRate * 3);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let k = 0; k < 520; k++) {
      const start = Math.floor(E.rand() * n);
      const len = Math.floor(ctx.sampleRate * (0.006 + E.rand() * 0.012));
      const amp = 0.25 + E.rand() * 0.75;
      let lp = 0;
      const colour = 0.35 + E.rand() * 0.5; // each pair of hands has its own tone
      for (let i = 0; i < len; i++) {
        const w = E.rand() * 2 - 1;
        lp += (w - lp) * colour;
        d[(start + i) % n] += lp * amp * Math.exp((-5 * i) / len) * 0.5;
      }
    }
  }
  return buf;
}

/**
 * @param {object} E engine (see engine.js)
 * @param {{sea?: number, wind?: number, murmur?: number, cheer?: number, clap?: number}} [mix] layer trims
 * @returns {{setCrowd: function(number): void, cheer: function(number, number): void,
 *            groan: function(number, number): void, applause: function(number, number, number): void,
 *            stop: function(): void}}
 */
export function createAmbience(E, mix = {}) {
  const ctx = E.ctx;
  // Per-layer trims (default 1): used by the tests to measure each layer alone.
  const trim = (name) => (Number.isFinite(mix[name]) ? mix[name] : 1);
  const nodes = [];
  const keep = (n) => { nodes.push(n); return n; };

  // ---- sea and wind (far side of the hall) -----------------------------------------------------
  const sea = keep(loop(E, E.pink, 0.45));
  const seaLp = filter(E, 'lowpass', 420, 0.5);
  const seaGain = gain(E, 0.5);
  keep(lfo(E, 0.13, 0.26, seaGain.gain)); // a wave every seven or eight seconds
  keep(lfo(E, 0.071, 0.14, seaGain.gain));
  const seaOut = gain(E, SEA_LEVEL * trim('sea'));
  sea.connect(seaLp); seaLp.connect(seaGain); seaGain.connect(seaOut); seaOut.connect(E.amb);
  const wind = keep(loop(E, E.pink, 1.35));
  const windBp = filter(E, 'bandpass', 2900, 0.45);
  const windGain = gain(E, 0.055);
  keep(lfo(E, 0.19, 0.03, windGain.gain));
  keep(lfo(E, 0.05, 500, windBp.frequency));
  const windOut = gain(E, WIND_LEVEL * trim('wind'));
  wind.connect(windBp); windBp.connect(windGain); windGain.connect(windOut); windOut.connect(E.amb);

  // ---- the stand: a murmur made of several bands that each breathe on their own ------------------
  const murmur = gain(E, 0.0);
  const murmurOut = gain(E, MURMUR_LEVEL * trim('murmur'));
  murmur.connect(murmurOut); murmurOut.connect(E.amb);
  const murmurSend = gain(E, 0.25);
  murmurOut.connect(murmurSend); murmurSend.connect(E.reverb);
  const bands = [[290, 1.0], [470, 1.0], [760, 0.75], [1180, 0.5], [1900, 0.3], [2700, 0.16]];
  bands.forEach(([f, level], i) => {
    const src = keep(loop(E, E.pink, 0.78 + E.rand() * 0.5));
    const bp = filter(E, 'bandpass', f, 1.6);
    const g = gain(E, level * 0.55);
    keep(lfo(E, 0.17 + E.rand() * 0.4, level * 0.2, g.gain)); // groups getting louder and quieter
    keep(lfo(E, 2.3 + E.rand() * 3.4, level * 0.13, g.gain)); // syllable rhythm
    keep(lfo(E, 0.11 + E.rand() * 0.2, f * 0.09, bp.frequency));
    src.connect(bp); bp.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = ((i % 2 ? 1 : -1) * (0.25 + E.rand() * 0.5));
      g.connect(p); p.connect(murmur);
    } else g.connect(murmur);
  });

  // ---- excitement: an open-throated roar and a brighter hiss of shouting ---------------------------
  const cheerGain = gain(E, 0);
  const cheerOut = gain(E, CHEER_LEVEL * trim('cheer'));
  cheerGain.connect(cheerOut); cheerOut.connect(E.amb);
  const cheerSend = gain(E, 0.4);
  cheerOut.connect(cheerSend); cheerSend.connect(E.reverb);
  for (const [f, q, level, rate] of [[640, 1.1, 1.0, 0.9], [1050, 0.9, 0.85, 1.1], [1750, 0.8, 0.55, 1.3], [2900, 0.7, 0.3, 1.5]]) {
    const src = keep(loop(E, E.pink, rate));
    const bp = filter(E, 'bandpass', f, q);
    const g = gain(E, level);
    keep(lfo(E, 0.6 + E.rand() * 1.2, level * 0.22, g.gain));
    src.connect(bp); bp.connect(g); g.connect(cheerGain);
  }

  const clap = keep(loop(E, applauseBuffer(E), 1));
  const clapHp = filter(E, 'highpass', 650, 0.5);
  const clapGain = gain(E, 0);
  const clapOut = gain(E, CLAP_LEVEL * trim('clap'));
  clap.connect(clapHp); clapHp.connect(clapGain); clapGain.connect(clapOut); clapOut.connect(E.amb);
  const clapSend = gain(E, 0.3);
  clapOut.connect(clapSend); clapSend.connect(E.reverb);

  let level = 0;
  let cheerBase = 0;
  let clapBase = 0;
  // While a cheer or an applause is playing, setCrowd() must not cut it short.
  let cheerHold = -1;
  let murmurHold = -1;
  let clapHold = -1;

  /** Crowd agitation 0..1: a quiet stand, a tense match, a hall on its feet. */
  function setCrowd(v) {
    const l = clamp01(Number(v) || 0);
    if (Math.abs(l - level) < 0.004 && level !== 0) return;
    level = l;
    const t = ctx.currentTime;
    cheerBase = 0.3 * l * l;
    clapBase = 0.1 * l * l * l;
    if (t >= murmurHold) murmur.gain.setTargetAtTime(0.16 + 0.5 * l, t, 0.5);
    if (t >= cheerHold) cheerGain.gain.setTargetAtTime(cheerBase, t, 0.6);
    if (t >= clapHold) clapGain.gain.setTargetAtTime(clapBase, t, 0.6);
  }

  /** A cheer: quick rise, a second or so at the top, slow fall back to the bed. */
  function cheer(t, amount = 1) {
    const a = clamp01(amount);
    const top = 0.7 + 1.1 * a;
    cheerGain.gain.setTargetAtTime(Math.max(cheerBase, 0.95 * a), t, 0.07);
    cheerGain.gain.setTargetAtTime(cheerBase, t + top, 0.9 + 0.9 * a);
    cheerHold = Math.max(cheerHold, t + top + 0.05);
    murmur.gain.setTargetAtTime(0.16 + 0.5 * Math.max(level, a), t, 0.1);
    murmur.gain.setTargetAtTime(0.16 + 0.5 * level, t + 2 + 2 * a, 1.2);
    murmurHold = Math.max(murmurHold, t + 2.05 + 2 * a);
  }

  /** A collective "ooh": one voiced band sliding down. */
  function groan(t, amount = 0.6) {
    const a = clamp01(amount);
    const src = ctx.createBufferSource();
    src.buffer = E.pink;
    src.playbackRate.value = 0.9;
    const bp = filter(E, 'bandpass', 560, 3.2);
    bp.frequency.setValueAtTime(600, t);
    bp.frequency.exponentialRampToValueAtTime(360, t + 0.9);
    const bp2 = filter(E, 'bandpass', 1150, 2.4);
    bp2.frequency.setValueAtTime(1200, t);
    bp2.frequency.exponentialRampToValueAtTime(820, t + 0.9);
    const g = gain(E, 0.0001);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(2.6 * a, t + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    const g2 = gain(E, 0.45);
    src.connect(bp); bp.connect(g);
    src.connect(bp2); bp2.connect(g2); g2.connect(g);
    const go = gain(E, CHEER_LEVEL * trim('cheer'));
    g.connect(go); go.connect(E.amb);
    const s = gain(E, 0.35);
    g.connect(s); s.connect(E.reverb);
    src.start(t, E.rand() * 3, 1.5);
  }

  /** Applause for `dur` seconds. */
  function applause(t, amount = 0.7, dur = 3) {
    const a = clamp01(amount);
    clapGain.gain.setTargetAtTime(Math.max(clapBase, 0.75 * a), t, 0.18);
    clapGain.gain.setTargetAtTime(clapBase, t + dur, 1.1);
    clapHold = Math.max(clapHold, t + dur + 0.05);
  }

  function stop() {
    for (const n of nodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
    nodes.length = 0;
  }

  setCrowd(0.3);
  return { setCrowd, cheer, groan, applause, stop };
}
