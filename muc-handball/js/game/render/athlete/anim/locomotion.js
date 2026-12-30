// Locomotion: one continuous system for standing, walking, running, back-pedalling and side steps.
// Cycles of the motion library are sampled at the simulation's gait phase and blended by speed and
// direction; the result is a whole-body pose plus the wanted position of each foot (in model
// space), with the stride scaled so that a planted foot travels exactly as fast as the floor.
import { accumulate, finishBlend, blendBones } from './clips.js';
import { NB, J } from './rig.js';
import { qrot, sstep, clamp, lerp } from './math.js';
import { clipContacts } from '../motion/library.js';
import { makeStance } from './pose.js';

const ALL = Array.from({ length: NB }, (_, i) => i);
const UPPER = [J.SPINE1, J.SPINE2, J.SPINE3, J.NECK, J.HEAD, J.CLAV_L, J.UARM_L, J.LARM_L, J.HAND_L, J.CLAV_R, J.UARM_R, J.LARM_R, J.HAND_R];
const LEGS = [J.THIGH_L, J.CALF_L, J.FOOT_L, J.BALL_L, J.THIGH_R, J.CALF_R, J.FOOT_R, J.BALL_R];

const V = new Float64Array(12);

/** Ankle and ball-of-foot positions of one leg for a pose (model space). out: ankle xyz, ball xyz. */
export function legPoints(rig, side, Q, hip, out, o) {
  const off = rig.off;
  // pelvis head
  qrot(Q, 0, rig.pelvisFromHips[0], rig.pelvisFromHips[1], rig.pelvisFromHips[2], V, 0);
  let x = hip[0] + V[0], y = hip[1] + V[1], z = hip[2] + V[2];
  let k = side.TH * 3;
  qrot(Q, 0, off[k], off[k + 1], off[k + 2], V, 0); x += V[0]; y += V[1]; z += V[2];
  k = side.CA * 3;
  qrot(Q, side.TH * 4, off[k], off[k + 1], off[k + 2], V, 0); x += V[0]; y += V[1]; z += V[2];
  k = side.FO * 3;
  qrot(Q, side.CA * 4, off[k], off[k + 1], off[k + 2], V, 0); x += V[0]; y += V[1]; z += V[2];
  out[o] = x; out[o + 1] = y; out[o + 2] = z;
  k = side.BA * 3;
  qrot(Q, side.FO * 4, off[k], off[k + 1], off[k + 2], V, 0);
  out[o + 3] = x + V[0]; out[o + 4] = y + V[1]; out[o + 5] = z + V[2];
}

/**
 * @param {object} sampler from createSampler
 * @param {object} rig
 */
export function createLocomotion(sampler, rig, opts = {}) {
  const lib = sampler.library;
  const s = rig.hipHeight / lib.hipHeight; // clip metres -> this body
  const C = (n) => sampler.clip(n);
  const fwd = [C('walk'), C('jog'), C('run'), C('runFast')];
  const back = C('backpedal');
  const jog = C('jog');
  const guard = C('guard');
  const contactLen = (clip, foot) => { const c = clip.contacts[foot][0]; return c[1] - c[0]; };

  const Qa = new Float64Array(NB * 4), hipA = new Float64Array(3);
  const Qt = new Float64Array(NB * 4), hipT = new Float64Array(3);
  const Qi = new Float64Array(NB * 4), hipI = new Float64Array(3);
  const Qg = new Float64Array(NB * 4), hipG = new Float64Array(3);
  const Qs = new Float64Array(NB * 4), hipS = new Float64Array(3);
  const legC = new Float64Array(12), legI = new Float64Array(12);
  // Static poses are sampled once.
  sampler.sample(guard, 0, Qg, hipG);
  hipG[0] = 0; hipG[2] = 0;
  // Standing: two poses of this athlete (each player stands in his or her own way), blended by `ready`.
  const sd = opts.seed || 0;
  const stagger = sd % 2 ? -1 : 1;
  const relaxed = makeStance(rig, { crouch: 0.012 + 0.004 * (sd % 3), lean: 0.03 + 0.012 * (sd % 4), stagger, tilt: (sd % 3) - 1, arms: sd % 4 === 1 ? 'hips' : 'hang' });
  const ready = makeStance(rig, { crouch: 0.055 + 0.008 * (sd % 3), lean: 0.2 + 0.02 * (sd % 3), stagger, arms: 'ready' });
  const Qr = relaxed.Q, Qy = ready.Q;

  let cLen = [0, 0];
  let disp = [0, 0]; // displacement per unit phase of the blend (model x, z)
  let wsum = 0;
  let first = true;
  function add(clip, phase, w, mirror = false, reverse = false) {
    if (w <= 1e-4) return;
    const ph = reverse ? contactLen(clip, 'L') - phase : phase;
    sampler.sample(clip, (ph - Math.floor(ph)) * clip.duration, Qt, hipT, mirror, true);
    if (first) { for (let i = 0; i < NB * 4; i++) Qa[i] = 0; hipA[0] = hipA[1] = hipA[2] = 0; }
    accumulate(Qa, hipA, Qt, hipT, w, first ? Qt : Qa);
    first = false;
    const sign = reverse ? -1 : 1;
    const con = mirror ? clipContacts(clip, true) : clip.contacts;
    cLen[0] += w * (con.L[0][1] - con.L[0][0]);
    cLen[1] += w * (con.R[0][1] - con.R[0][0]);
    disp[0] += w * sign * (mirror ? -1 : 1) * clip.velocity[0] * s * clip.duration;
    disp[1] += w * sign * clip.velocity[1] * s * clip.duration;
    wsum += w;
  }

  /**
   * @param {object} inp { phase, vx, vz (model-space ground velocity, m/s), period (seconds per gait cycle,
   *   0 when standing), low (0..1 defensive crouch), double (side shuffle: two cycles per gait cycle) }
   * @param {object} out { Q, hip, ball: Float64Array(6) wanted ball-of-foot positions (L then R),
   *   contact: [bool, bool], move: 0..1 }
   */
  function evaluate(inp, out) {
    const speed = Math.hypot(inp.vx, inp.vz);
    const ref = speed / s; // speed for the 1.80 m reference body
    const move = sstep(0.15, 0.85, ref);
    const low = inp.low;
    // Idle pose: standing, or the low guard.
    const rd = inp.ready || 0;
    for (let i = 0; i < NB * 4; i++) Qs[i] = Qr[i];
    if (rd > 0) blendBones(Qs, Qy, rd, ALL);
    hipS[0] = lerp(relaxed.hip[0], ready.hip[0], rd); hipS[1] = lerp(relaxed.hip[1], ready.hip[1], rd); hipS[2] = lerp(relaxed.hip[2], ready.hip[2], rd);
    for (let i = 0; i < NB * 4; i++) Qi[i] = Qs[i];
    hipI[0] = hipS[0]; hipI[1] = hipS[1]; hipI[2] = hipS[2];
    if (low > 0) { blendBones(Qi, Qg, low, ALL); hipI[0] = lerp(hipS[0], 0, low); hipI[1] = lerp(hipS[1], hipG[1], low); hipI[2] = lerp(hipS[2], 0, low); }
    legPoints(rig, rig.L, Qi, hipI, legI, 0);
    legPoints(rig, rig.R, Qi, hipI, legI, 6);

    cLen = out.contactLen; cLen[0] = 0; cLen[1] = 0;
    disp[0] = 0; disp[1] = 0; wsum = 0; first = true;
    const Q = out.Q, hip = out.hip, ball = out.ball;
    if (move > 0) {
      const c = inp.vz / (speed || 1), sn = inp.vx / (speed || 1);
      const wF = c > 0 ? c * c : 0, wB = c < 0 ? c * c : 0;
      const wS = sn * sn; // sideways share: procedural shuffle steps (see sideSteps)
      // Side steps are quick shuffles: two of them fit in one stride of the simulation's gait clock.
      const ph = inp.double ? (inp.phase * 2) % 1 : inp.phase;
      const period = (inp.period > 0 ? inp.period : 0) * (inp.double ? 0.5 : 1);
      const tx = inp.vx / (speed || 1), tz = inp.vz / (speed || 1);
      let kStride = 1, hcx = 0, hcz = 0;
      if (wF > 0) {
        // Forward: walk, jog, run, fast run by speed.
        let i = 0;
        while (i < fwd.length - 2 && ref > fwd[i + 1].speed) i++;
        const t = sstep(fwd[i].speed, fwd[i + 1].speed, ref);
        add(fwd[i], ph, wF * (1 - t));
        add(fwd[i + 1], ph, wF * t);
      }
      if (wB > 0) {
        // Backward: the captured backward walk, then a jog played backwards for the faster back-pedal.
        const t = sstep(back.speed * 1.1, 2.6, ref);
        add(back, ph, wB * (1 - t));
        add(jog, ph, wB * t, false, true);
      }
      if (wsum > 0) {
        finishBlend(Qa, hipA, wsum);
        cLen[0] /= wsum; cLen[1] /= wsum; disp[0] /= wsum; disp[1] /= wsum;
        if (low > 0) {
          // Defensive style on the forward and backward cycles: guard arms, lower hips.
          const k = low * 0.8;
          blendBones(Qa, Qg, k, UPPER);
          hipA[1] -= 0.05 * rig.scale * k;
        }
        legPoints(rig, rig.L, Qa, hipA, legC, 0);
        legPoints(rig, rig.R, Qa, hipA, legC, 6);
        hcx = hipA[0]; hcz = hipA[2];
        const dl = Math.hypot(disp[0], disp[1]) || 1;
        kStride = clamp((speed * period) / dl, 0, 1.9);
      }
      // Sideways the body keeps the stance it has standing (upright, or the low guard): only the feet step.
      const share = wsum > 0 ? wS : 1;
      if (wsum <= 0) { for (let i = 0; i < NB * 4; i++) Qa[i] = Qi[i]; hipA[0] = hipI[0]; hipA[1] = hipI[1]; hipA[2] = hipI[2]; } else if (share > 0) {
        blendBones(Qa, Qi, share, ALL);
        hipA[0] = lerp(hipA[0], hipI[0], share); hipA[1] = lerp(hipA[1], hipI[1], share); hipA[2] = lerp(hipA[2], hipI[2], share);
      }
      const clS = 0.58;
      cLen[0] = lerp(cLen[0], clS, share); cLen[1] = lerp(cLen[1], clS, share);
      for (let i = 0; i < NB * 4; i++) Q[i] = Qi[i];
      blendBones(Q, Qa, move, ALL);
      hip[0] = lerp(hipI[0], hipA[0], move); hip[1] = lerp(hipI[1], hipA[1], move); hip[2] = lerp(hipI[2], hipA[2], move);
      // Feet, relative to the hips of their own pose: the standing place, the captured cycle with its
      // stride scaled to the simulation's cadence, and the shuffle steps, blended by speed and direction.
      const travel = sstep(0.05, 0.3, ref);
      // Shuffle: each foot stays planted while the body travels over it, then steps back out. The stride
      // is limited so that the feet never cross: the base stays wide.
      const sepAlong = Math.abs((legI[3] - legI[9]) * tx + (legI[5] - legI[11]) * tz);
      const stride = Math.min(speed * period * clS, Math.max(0.46 * rig.scale, sepAlong - 0.1 * rig.scale));
      let bob = 0;
      for (let f = 0; f < 2; f++) {
        const o = f * 6 + 3;
        const ix = legI[o] - hipI[0], iy = legI[o + 1], iz = legI[o + 2] - hipI[2];
        let rx = ix, ry = iy, rz = iz;
        if (share < 1) {
          const cx = legC[o] - hcx, cz = legC[o + 2] - hcz;
          const along = cx * tx + cz * tz;
          rx = cx + along * (kStride - 1) * tx; ry = legC[o + 1]; rz = cz + along * (kStride - 1) * tz;
        }
        if (share > 0) {
          let u = ph - (f === 0 ? 0 : 0.5);
          u -= Math.floor(u);
          let a, lift = 0;
          if (u < clS) a = 0.5 - u / clS; else {
            const sw = (u - clS) / (1 - clS);
            a = -0.5 + sw * sw * (3 - 2 * sw);
            lift = Math.sin(Math.PI * sw);
          }
          bob += lift;
          const sx = ix + a * stride * tx, sy = iy + lift * Math.min(0.07 * rig.scale, stride * 0.16), sz = iz + a * stride * tz;
          rx = lerp(rx, sx, share); ry = lerp(ry, sy, share); rz = lerp(rz, sz, share);
        }
        ball[f * 3] = hip[0] + lerp(ix, rx, travel);
        ball[f * 3 + 1] = lerp(iy, ry, travel);
        ball[f * 3 + 2] = hip[2] + lerp(iz, rz, travel);
      }
      // A little bounce: the hips dip as the weight changes foot.
      hip[1] -= share * travel * move * (1 - bob) * 0.022 * rig.scale;
    } else {
      for (let i = 0; i < NB * 4; i++) Q[i] = Qi[i];
      hip[0] = hipI[0]; hip[1] = hipI[1]; hip[2] = hipI[2];
      for (let f = 0; f < 2; f++) { ball[f * 3] = legI[f * 6 + 3]; ball[f * 3 + 1] = legI[f * 6 + 4]; ball[f * 3 + 2] = legI[f * 6 + 5]; }
      cLen[0] = 1; cLen[1] = 1;
    }
    out.move = move;
    out.phase = move > 0 && inp.double ? (inp.phase * 2) % 1 : inp.phase;
    return out;
  }

  return { evaluate, LEGS, UPPER };
}
