// Audio engine: the shared buses, noise sources and the reverb of the hall.
// Works on a live AudioContext and on an OfflineAudioContext (tests).

/** Small deterministic generator for the sound design (never used by the simulation). */
function makeRand(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

function whiteBuffer(ctx, seconds, rand) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1;
  return buf;
}

/** Pink noise (Paul Kellet's filter), stereo and decorrelated, made to loop without a click. */
function pinkBuffer(ctx, seconds, rand) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  const fade = Math.floor(ctx.sampleRate * 0.05);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = rand() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    for (let i = 0; i < fade; i++) { // cross-fade the end into the start
      const k = i / fade;
      d[i] = d[i] * k + d[n - fade + i] * (1 - k);
    }
  }
  return buf;
}

/**
 * Impulse response of a roofed, open-sided sports hall: a few early reflections from the roof and
 * the stand, then a short diffuse tail that loses its highs quickly (no walls to keep them).
 */
function hallImpulse(ctx, rand) {
  const seconds = 1.5;
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      const w = rand() * 2 - 1;
      const cut = 0.55 * Math.exp(-t * 2.2) + 0.06; // the tail gets darker
      lp += (w - lp) * cut;
      const onset = Math.min(1, t / 0.012);
      d[i] = lp * onset * Math.exp(-t * 4.6) * 0.9;
    }
    for (const [ms, lv] of [[11, 0.5], [19, -0.38], [31, 0.3], [47, -0.24], [68, 0.17], [93, 0.12]]) {
      const i = Math.floor((ms + c * 3 + rand() * 2) * 0.001 * ctx.sampleRate);
      if (i < n) d[i] += lv;
    }
  }
  return buf;
}

/**
 * Builds the buses on a context.
 * @param {BaseAudioContext} ctx
 * @returns {{ctx: BaseAudioContext, master: GainNode, sfx: GainNode, amb: GainNode, reverb: AudioNode,
 *            noise: AudioBuffer, pink: AudioBuffer, rand: function(): number}}
 */
export function createEngine(ctx) {
  const rand = makeRand(20240731);
  const master = ctx.createGain();
  master.gain.value = 1;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.knee.value = 8;
  limiter.ratio.value = 10;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.22;
  master.connect(limiter);
  limiter.connect(ctx.destination);

  const sfx = ctx.createGain();
  sfx.gain.value = 0.9;
  sfx.connect(master);
  const amb = ctx.createGain();
  amb.gain.value = 0.9;
  amb.connect(master);

  const reverb = ctx.createConvolver();
  reverb.buffer = hallImpulse(ctx, rand);
  const wet = ctx.createGain();
  wet.gain.value = 0.55;
  reverb.connect(wet);
  wet.connect(master);

  return {
    ctx, master, sfx, amb, reverb, rand,
    noise: whiteBuffer(ctx, 2, rand),
    pink: pinkBuffer(ctx, 6, rand),
  };
}
