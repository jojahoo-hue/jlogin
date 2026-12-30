// Locomotion: one continuous system for standing, walking, running, back-pedalling and side steps.
// Cycles of the motion library are sampled at the simulation's gait phase and blended by speed and
// direction; the result is a whole-body pose plus the wanted position of each foot (in model
// space), with the stride scaled so that a planted foot travels exactly as fast as the floor.
import { accumulate, finishBlend, blendBones } from './clips.js';
import { NB, J } from './rig.js';
import { qrot, sstep, clamp, lerp } from './math.js';
import { clipContacts } from '../motion/library.js';
import { makeStandPose } from './pose.js';

const ALL = Array.from({ length: NB }, (_, i) => i);
const UPPER = [J.SPINE1, J.SPINE2, J.SPINE3, J.NECK, J.HEAD, J.CLAV_L, J.UARM_L, J.LARM_L, J.HAND_L, J.CLAV_R, J.UARM_R, J.LARM_R, J.HAND_R];
const TRUNK = [J.PELVIS, J.SPINE1, J.SPINE2, J.SPINE3, J.NECK, J.HEAD, J.CLAV_L, J.UARM_L, J.LARM_L, J.HAND_L, J.CLAV_R, J.UARM_R, J.LARM_R, J.HAND_R];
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
export function createLocomotion(sampler, rig) {
  const lib = sampler.library;
  const s = rig.hipHeight / lib.hipHeight; // clip metres -> this body
  const C = (n) => sampler.clip(n);
  const fwd = [C('walk'), C('jog'), C('run'), C('runFast')];
  const back = C('backpedal');
  const jog = C('jog');
  const sideL = C('sideLeft');
  const sideR = C('sideRight');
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
  const standPose = makeStandPose(rig);
  Qs.set(standPose.Q);
  hipS[0] = 0; hipS[1] = standPose.hip[1]; hipS[2] = 0;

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
    for (let i = 0; i < NB * 4; i++) Qi[i] = Qs[i];
    hipI[0] = 0; hipI[1] = hipS[1]; hipI[2] = 0;
    if (low > 0) { blendBones(Qi, Qg, low, ALL); hipI[1] = lerp(hipS[1], hipG[1], low); }
    legPoints(rig, rig.L, Qi, hipI, legI, 0);
    legPoints(rig, rig.R, Qi, hipI, legI, 6);

    cLen = out.contactLen; cLen[0] = 0; cLen[1] = 0;
    disp[0] = 0; disp[1] = 0; wsum = 0; first = true;
    const Q = out.Q, hip = out.hip, ball = out.ball;
    if (move > 0) {
      const c = inp.vz / (speed || 1), sn = inp.vx / (speed || 1);
      const wF = c > 0 ? c * c : 0, wB = c < 0 ? c * c : 0, wL = sn > 0 ? sn * sn : 0, wR = sn < 0 ? sn * sn : 0;
      // Side steps are quick shuffles: two of them fit in one stride of the simulation's gait clock.
      const ph = inp.double ? (inp.phase * 2) % 1 : inp.phase;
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
      add(sideL, ph, wL);
      add(sideR, ph, wR);
      finishBlend(Qa, hipA, wsum);
      cLen[0] /= wsum; cLen[1] /= wsum; disp[0] /= wsum; disp[1] /= wsum;
      if (wL + wR > 0) {
        // The captured side slides are bent double: keep their legs, carry the trunk like the ready stance.
        blendBones(Qa, Qi, (wL + wR) * 0.85, TRUNK);
      }
      if (low > 0 && wF + wB > 0) {
        // Defensive style on the forward and backward cycles: guard arms, lower hips.
        const k = low * (wF + wB) * 0.8;
        blendBones(Qa, Qg, k, UPPER);
        hipA[1] -= 0.05 * rig.scale * k;
      }
      legPoints(rig, rig.L, Qa, hipA, legC, 0);
      legPoints(rig, rig.R, Qa, hipA, legC, 6);
      // ... and stand taller than the capture does (the feet keep their targets, the knees open).
      if (wL + wR > 0) hipA[1] = lerp(hipA[1], hipI[1], (wL + wR) * 0.55);
      for (let i = 0; i < NB * 4; i++) Q[i] = Qi[i];
      blendBones(Q, Qa, move, ALL);
      hip[0] = lerp(hipI[0], hipA[0], move); hip[1] = lerp(hipI[1], hipA[1], move); hip[2] = lerp(hipI[2], hipA[2], move);
      // Feet: sideways and vertical parts blend with the idle stance; along the travel direction the
      // stride is the exact one for the simulation's cadence.
      const dl = Math.hypot(disp[0], disp[1]) || 1;
      const period = (inp.period > 0 ? inp.period : 0) * (inp.double ? 0.5 : 1);
      const k = clamp((speed * period) / dl, 0, 1.9);
      const tx = inp.vx / (speed || 1), tz = inp.vz / (speed || 1);
      const travel = sstep(0.05, 0.3, ref);
      for (let f = 0; f < 2; f++) {
        const o = f * 6 + 3;
        const bx = lerp(legI[o], legC[o], move), by = lerp(legI[o + 1], legC[o + 1], move), bz = lerp(legI[o + 2], legC[o + 2], move);
        const alongC = (legC[o] - hipA[0]) * tx + (legC[o + 2] - hipA[2]) * tz;
        const alongI = (legI[o] - hipI[0]) * tx + (legI[o + 2] - hipI[2]) * tz;
        const alongNow = (bx - hip[0]) * tx + (bz - hip[2]) * tz;
        const want = lerp(alongI, alongC * k, travel);
        ball[f * 3] = bx + (want - alongNow) * tx;
        ball[f * 3 + 1] = by;
        ball[f * 3 + 2] = bz + (want - alongNow) * tz;
      }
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
