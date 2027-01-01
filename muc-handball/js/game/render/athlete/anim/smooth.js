// Last safety net against pops: an acceleration limiter on the local rotation of every main bone
// and on the hip position. The layers and constraints before it are procedural and have corners
// (an IK solution that changes side, a helper that switches on, a state shorter than its blend);
// whatever they produce, no bone shown on screen changes its angular velocity faster than a
// human joint can. The excess becomes an offset that fades away (inertialisation), so the pose
// rejoins its target smoothly instead of lagging for ever.
import { qmul, qmulConjA, qslerp, smoother } from './math.js';

const ID = new Float64Array([0, 0, 0, 1]);
const T4 = new Float64Array(16);
const R3 = new Float64Array(3);

// Largest angular acceleration by bone, radians per second squared (MAIN order of rig.js).
const ACC = [
  260, 260, 260, 260, 420, 420, // pelvis, spine x 3, neck, head
  420, 760, 950, 1300, // left clavicle, upper arm, forearm, hand
  420, 760, 950, 1300,
  760, 950, 1400, 2400, // left thigh, calf, foot, toes
  760, 950, 1400, 2400,
];
const HIP_ACC = 42; // metres per second squared
// Furthest the shown hips may be from where the layers want them (metres). The fade of a larger offset
// would itself need more than HIP_ACC, be cut short every frame and never end: bodies stayed metres away
// from their place for seconds. A jump of the target beyond this is a change of place, not a pop to hide.
const HIP_OFF_MAX = 0.3;
const BRAKE = 2; // how much harder than its limit a joint may brake

function qlog(q, qi, o) {
  let x = q[qi], y = q[qi + 1], z = q[qi + 2], w = q[qi + 3];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.sqrt(x * x + y * y + z * z);
  if (s < 1e-9) { o[0] = 2 * x; o[1] = 2 * y; o[2] = 2 * z; return; }
  const k = (2 * Math.atan2(s, w)) / s;
  o[0] = x * k; o[1] = y * k; o[2] = z * k;
}

function qexp(x, y, z, o, oi) {
  const a = Math.sqrt(x * x + y * y + z * z);
  if (a < 1e-9) { o[oi] = x * 0.5; o[oi + 1] = y * 0.5; o[oi + 2] = z * 0.5; o[oi + 3] = 1; return; }
  const k = Math.sin(a * 0.5) / a;
  o[oi] = x * k; o[oi + 1] = y * k; o[oi + 2] = z * k; o[oi + 3] = Math.cos(a * 0.5);
}

/**
 * @param {number} nb number of bones
 * @returns {{apply: Function, adopt: Function, adoptHip: Function, reset: Function}}
 */
export function createSmoother(nb) {
  const S = new Float64Array(nb * 4); // shown local rotations of the previous frame
  const O = new Float64Array(nb * 4); // offset at the start of its fade (shown = target * offset)
  const step = new Float64Array(nb * 3); // shown rotation step of the previous frame, per second
  const tau = new Float64Array(nb); // time since the offset started to fade
  const dur = new Float64Array(nb); // length of the fade (0: no offset)
  const hipS = new Float64Array(3), hipO = new Float64Array(3), hipV = new Float64Array(3);
  let hipTau = 0, hipDur = 0;
  let valid = false;

  function reset() { valid = false; }

  /**
   * Filters a pose in place.
   * @param {Float64Array} local target local rotations (nb * 4), replaced by the shown ones
   * @param {Float64Array} hip target hip position, replaced by the shown one
   * @param {number} dt seconds
   * @param {number} [gain] above 1: the limits are that much wider and the offsets fade that much faster
   *   (a hand has to be somewhere now)
   * @returns {boolean} true when the pose was changed
   */
  function apply(local, hip, dt, gain = 1) {
    if (!valid || !(dt > 1e-6)) {
      if (!valid) {
        S.set(local); step.fill(0); dur.fill(0); tau.fill(0);
        for (let j = 0; j < nb; j++) { O[j * 4] = 0; O[j * 4 + 1] = 0; O[j * 4 + 2] = 0; O[j * 4 + 3] = 1; }
        hipS[0] = hip[0]; hipS[1] = hip[1]; hipS[2] = hip[2];
        hipV.fill(0); hipO.fill(0); hipDur = 0; hipTau = 0;
        valid = true;
      }
      return false;
    }
    let changed = false;
    const inv = 1 / dt;
    for (let j = 0; j < nb; j++) {
      const q = j * 4, r = j * 3;
      // Candidate: the target with its fading offset.
      let has = dur[j] > 0;
      if (has) {
        tau[j] += dt * gain;
        if (tau[j] >= dur[j]) { dur[j] = 0; has = false; }
      }
      if (has) {
        qslerp(ID, 0, O, q, 1 - smoother(tau[j] / dur[j]), T4, 0);
        qmul(local, q, T4, 0, T4, 4);
      } else {
        T4[4] = local[q]; T4[5] = local[q + 1]; T4[6] = local[q + 2]; T4[7] = local[q + 3];
      }
      qmulConjA(S, q, T4, 4, T4, 8); // step from the shown pose to the candidate
      qlog(T4, 8, R3);
      let sx = R3[0] * inv, sy = R3[1] * inv, sz = R3[2] * inv;
      const dx = sx - step[r], dy = sy - step[r + 1], dz = sz - step[r + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // Braking may be harder than starting: a limb that stops short looks stiff, one that swings past
      // where it was going looks broken.
      const v2 = step[r] * step[r] + step[r + 1] * step[r + 1] + step[r + 2] * step[r + 2];
      const braking = sx * step[r] + sy * step[r + 1] + sz * step[r + 2] < v2;
      const lim = ACC[j] * dt * gain * (braking ? BRAKE : 1);
      if (d > lim) {
        const k = lim / d;
        sx = step[r] + dx * k; sy = step[r + 1] + dy * k; sz = step[r + 2] + dz * k;
        qexp(sx * dt, sy * dt, sz * dt, T4, 12);
        qmul(S, q, T4, 12, T4, 4);
        // New offset from the target to what is shown; it fades from now on.
        qmulConjA(local, q, T4, 4, O, q);
        const ang = 2 * Math.acos(Math.min(1, Math.abs(O[q + 3])));
        tau[j] = 0;
        dur[j] = Math.min(0.26, 0.09 + ang * 0.14);
        has = true;
      }
      step[r] = sx; step[r + 1] = sy; step[r + 2] = sz;
      S[q] = T4[4]; S[q + 1] = T4[5]; S[q + 2] = T4[6]; S[q + 3] = T4[7];
      if (has) {
        local[q] = T4[4]; local[q + 1] = T4[5]; local[q + 2] = T4[6]; local[q + 3] = T4[7];
        changed = true;
      }
    }
    // Hip position.
    let w = 0;
    if (hipDur > 0) {
      hipTau += dt * gain;
      if (hipTau >= hipDur) hipDur = 0; else w = 1 - smoother(hipTau / hipDur);
    }
    let cx = hip[0] + hipO[0] * w, cy = hip[1] + hipO[1] * w, cz = hip[2] + hipO[2] * w;
    let vx = (cx - hipS[0]) * inv, vy = (cy - hipS[1]) * inv, vz = (cz - hipS[2]) * inv;
    const dx = vx - hipV[0], dy = vy - hipV[1], dz = vz - hipV[2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const hv2 = hipV[0] * hipV[0] + hipV[1] * hipV[1] + hipV[2] * hipV[2];
    const lim = HIP_ACC * dt * gain * (vx * hipV[0] + vy * hipV[1] + vz * hipV[2] < hv2 ? BRAKE : 1);
    if (d > lim) {
      const k = lim / d;
      vx = hipV[0] + dx * k; vy = hipV[1] + dy * k; vz = hipV[2] + dz * k;
      cx = hipS[0] + vx * dt; cy = hipS[1] + vy * dt; cz = hipS[2] + vz * dt;
      hipO[0] = cx - hip[0]; hipO[1] = cy - hip[1]; hipO[2] = cz - hip[2];
      hipTau = 0;
      hipDur = Math.min(0.26, 0.09 + Math.sqrt(hipO[0] * hipO[0] + hipO[1] * hipO[1] + hipO[2] * hipO[2]) * 0.9);
      w = 1;
    }
    if (w > 0) {
      const ox = cx - hip[0], oy = cy - hip[1], oz = cz - hip[2];
      const ol = Math.sqrt(ox * ox + oy * oy + oz * oz);
      if (ol > HIP_OFF_MAX) {
        // (the speed kept is the limited one: what the cap takes away is not motion the hips go on with)
        const s = HIP_OFF_MAX / ol;
        cx = hip[0] + ox * s; cy = hip[1] + oy * s; cz = hip[2] + oz * s;
        hipO[0] = ox * s; hipO[1] = oy * s; hipO[2] = oz * s;
        hipTau = 0; hipDur = 0.26;
      }
    }
    hipV[0] = vx; hipV[1] = vy; hipV[2] = vz;
    hipS[0] = cx; hipS[1] = cy; hipS[2] = cz;
    if (w > 0) { hip[0] = cx; hip[1] = cy; hip[2] = cz; changed = true; }
    return changed;
  }

  /**
   * A constraint solved after the filter decided the rotation of bone j (a hand on the ball, a planted
   * foot): the filter continues from what is really shown.
   * @param {Float64Array} local final local rotations
   * @param {Float64Array} target local rotations before the filter
   */
  function adopt(j, local, target, dt) {
    const q = j * 4, r = j * 3;
    if (dt > 1e-6) {
      // S still holds the filter's own result of this frame; undo its step, redo it with the final pose.
      qexp(-step[r] * dt, -step[r + 1] * dt, -step[r + 2] * dt, T4, 0);
      qmul(S, q, T4, 0, T4, 4); // shown pose of the previous frame
      qmulConjA(T4, 4, local, q, T4, 8);
      qlog(T4, 8, R3);
      step[r] = R3[0] / dt; step[r + 1] = R3[1] / dt; step[r + 2] = R3[2] / dt;
      // A constraint may have thrown the bone a long way in this frame (a collider that jumped): the
      // filter does not inherit more speed than it can brake in a few frames.
      const v = Math.sqrt(step[r] * step[r] + step[r + 1] * step[r + 1] + step[r + 2] * step[r + 2]);
      const cap = ACC[j] * dt * BRAKE * 1.5;
      if (v > cap) { step[r] *= cap / v; step[r + 1] *= cap / v; step[r + 2] *= cap / v; }
    }
    S[q] = local[q]; S[q + 1] = local[q + 1]; S[q + 2] = local[q + 2]; S[q + 3] = local[q + 3];
    qmulConjA(target, q, local, q, O, q);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(O[q + 3])));
    tau[j] = 0;
    dur[j] = ang > 0.004 ? Math.min(0.26, 0.09 + ang * 0.14) : 0;
  }

  /**
   * Same as adopt, for the position of the hips.
   * @param {Float64Array} hip final hip position
   * @param {Float64Array} target hip position before the filter
   */
  function adoptHip(hip, target, dt) {
    if (dt > 1e-6) {
      for (let c = 0; c < 3; c++) hipV[c] = (hip[c] - (hipS[c] - hipV[c] * dt)) / dt;
      // As for the bones: a constraint that threw the hips a long way in one frame does not leave the
      // filter with more speed than it can brake in a few frames (it overshot by the same distance again).
      const v = Math.sqrt(hipV[0] * hipV[0] + hipV[1] * hipV[1] + hipV[2] * hipV[2]);
      const cap = HIP_ACC * dt * BRAKE * 1.5;
      if (v > cap) { hipV[0] *= cap / v; hipV[1] *= cap / v; hipV[2] *= cap / v; }
    }
    hipS[0] = hip[0]; hipS[1] = hip[1]; hipS[2] = hip[2];
    hipO[0] = hip[0] - target[0]; hipO[1] = hip[1] - target[1]; hipO[2] = hip[2] - target[2];
    const d = Math.sqrt(hipO[0] * hipO[0] + hipO[1] * hipO[1] + hipO[2] * hipO[2]);
    hipTau = 0;
    hipDur = d > 0.001 ? Math.min(0.26, 0.09 + d * 0.9) : 0;
  }

  return { apply, adopt, adoptHip, reset };
}
