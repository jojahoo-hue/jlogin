// Allocation-free vector and quaternion helpers on flat arrays (quaternions are x, y, z, w).
// Everything the animation needs, without three.js, so the core runs in Node tests.

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { const v = clamp01(t); return v * v * (3 - 2 * v); };
export const smoother = (t) => { const v = clamp01(t); return v * v * v * (v * (v * 6 - 15) + 10); };
/** 0 below a, 1 above b, smooth in between. */
export const sstep = (a, b, v) => smooth((v - a) / (b - a));
export const easeOut = (t) => { const v = 1 - clamp01(t); return 1 - v * v * v; };
export const easeIn = (t) => { const v = clamp01(t); return v * v; };

/** Wraps an angle to (-pi, pi]. */
export function wrapAngle(a) {
  let v = a % (2 * Math.PI);
  if (v > Math.PI) v -= 2 * Math.PI;
  else if (v <= -Math.PI) v += 2 * Math.PI;
  return v;
}

/** Frame-rate independent exponential approach factor for a half-life in seconds. */
export function damp(halfLife, dt) {
  return halfLife <= 0 ? 1 : 1 - Math.exp((-0.6931471805599453 * dt) / halfLife);
}

/** o = a * b (apply b first, then a). o may alias a or b. */
export function qmul(a, ai, b, bi, o, oi) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** o = conj(a) * b : b expressed in the frame of a. */
export function qmulConjA(a, ai, b, bi, o, oi) {
  const ax = -a[ai], ay = -a[ai + 1], az = -a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** o = a * conj(b). */
export function qmulConjB(a, ai, b, bi, o, oi) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  const bx = -b[bi], by = -b[bi + 1], bz = -b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** o[oi..] = rotate (x, y, z) by quaternion q[qi..]. */
export function qrot(q, qi, x, y, z, o, oi) {
  const qx = q[qi], qy = q[qi + 1], qz = q[qi + 2], qw = q[qi + 3];
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  o[oi] = x + qw * tx + (qy * tz - qz * ty);
  o[oi + 1] = y + qw * ty + (qz * tx - qx * tz);
  o[oi + 2] = z + qw * tz + (qx * ty - qy * tx);
}

/** o = rotation of `angle` radians about the UNIT axis (ax, ay, az). */
export function qaxis(ax, ay, az, angle, o, oi) {
  const h = angle * 0.5;
  const s = Math.sin(h);
  o[oi] = ax * s; o[oi + 1] = ay * s; o[oi + 2] = az * s; o[oi + 3] = Math.cos(h);
}

export function qset(o, oi, x, y, z, w) {
  o[oi] = x; o[oi + 1] = y; o[oi + 2] = z; o[oi + 3] = w;
}

export function qcopy(a, ai, o, oi) {
  o[oi] = a[ai]; o[oi + 1] = a[ai + 1]; o[oi + 2] = a[ai + 2]; o[oi + 3] = a[ai + 3];
}

export function qnorm(o, oi) {
  const l = Math.sqrt(o[oi] * o[oi] + o[oi + 1] * o[oi + 1] + o[oi + 2] * o[oi + 2] + o[oi + 3] * o[oi + 3]) || 1;
  const k = 1 / l;
  o[oi] *= k; o[oi + 1] *= k; o[oi + 2] *= k; o[oi + 3] *= k;
}

/** Shortest-arc rotation taking unit vector a to unit vector b. */
export function qfromTo(ax, ay, az, bx, by, bz, o, oi) {
  let w = 1 + ax * bx + ay * by + az * bz;
  let x, y, z;
  if (w < 1e-6) {
    // Opposite vectors: any perpendicular axis.
    w = 0;
    if (Math.abs(ax) > Math.abs(az)) { x = -ay; y = ax; z = 0; } else { x = 0; y = -az; z = ay; }
  } else {
    x = ay * bz - az * by; y = az * bx - ax * bz; z = ax * by - ay * bx;
  }
  const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  o[oi] = x / l; o[oi + 1] = y / l; o[oi + 2] = z / l; o[oi + 3] = w / l;
}

/** Normalised linear interpolation along the shortest path. o may alias a or b. */
export function qnlerp(a, ai, b, bi, t, o, oi) {
  let bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, w = aw + (bw - aw) * t;
  const k = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  o[oi] = x * k; o[oi + 1] = y * k; o[oi + 2] = z * k; o[oi + 3] = w * k;
}

/** Spherical interpolation (constant angular speed), for large angles. */
export function qslerp(a, ai, b, bi, t, o, oi) {
  let bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  let d = ax * bx + ay * by + az * bz + aw * bw;
  if (d < 0) { d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let ka = 1 - t, kb = t;
  if (d < 0.9995) {
    const om = Math.acos(d);
    const so = Math.sin(om);
    ka = Math.sin((1 - t) * om) / so;
    kb = Math.sin(t * om) / so;
  }
  const x = ax * ka + bx * kb, y = ay * ka + by * kb, z = az * ka + bz * kb, w = aw * ka + bw * kb;
  const k = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  o[oi] = x * k; o[oi + 1] = y * k; o[oi + 2] = z * k; o[oi + 3] = w * k;
}

const T1 = new Float64Array(8);
const V1 = new Float64Array(12);

/**
 * Rotation taking the frame (a1, b1) onto the frame (a2, b2): a1 goes exactly to a2, and the part
 * of b1 perpendicular to a1 goes to the part of b2 perpendicular to a2. Vectors need not be unit.
 */
export function qalign(a1x, a1y, a1z, b1x, b1y, b1z, a2x, a2y, a2z, b2x, b2y, b2z, o, oi) {
  let l = Math.hypot(a1x, a1y, a1z) || 1; a1x /= l; a1y /= l; a1z /= l;
  l = Math.hypot(a2x, a2y, a2z) || 1; a2x /= l; a2y /= l; a2z /= l;
  qfromTo(a1x, a1y, a1z, a2x, a2y, a2z, T1, 0);
  qrot(T1, 0, b1x, b1y, b1z, V1, 0);
  // Components perpendicular to a2.
  let d = V1[0] * a2x + V1[1] * a2y + V1[2] * a2z;
  let px = V1[0] - a2x * d, py = V1[1] - a2y * d, pz = V1[2] - a2z * d;
  d = b2x * a2x + b2y * a2y + b2z * a2z;
  let qx = b2x - a2x * d, qy = b2y - a2y * d, qz = b2z - a2z * d;
  l = Math.hypot(px, py, pz); const m = Math.hypot(qx, qy, qz);
  if (l < 1e-9 || m < 1e-9) { qcopy(T1, 0, o, oi); return; }
  px /= l; py /= l; pz /= l; qx /= m; qy /= m; qz /= m;
  const c = clamp(px * qx + py * qy + pz * qz, -1, 1);
  const s = (py * qz - pz * qy) * a2x + (pz * qx - px * qz) * a2y + (px * qy - py * qx) * a2z;
  qaxis(a2x, a2y, a2z, Math.atan2(s, c), T1, 4);
  qmul(T1, 4, T1, 0, o, oi);
}

/** Rotation about +Y by `angle` (left-multiply to yaw a model-space orientation). */
export function qyaw(angle, o, oi) {
  const h = angle * 0.5;
  o[oi] = 0; o[oi + 1] = Math.sin(h); o[oi + 2] = 0; o[oi + 3] = Math.cos(h);
}

/**
 * Builds a quaternion from intrinsic yaw (about Y), then pitch (about X), then roll (about Z):
 * q = Ry(yaw) * Rx(pitch) * Rz(roll). In model space (facing +Z, left = +X): a positive pitch
 * leans FORWARD (the head goes towards +Z), a positive yaw turns to the LEFT, a positive roll
 * tips towards the RIGHT side (-X).
 */
export function qeuler(yaw, pitch, roll, o, oi) {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5), sr = Math.sin(roll * 0.5);
  // Ry * Rx
  const ax = cy * sp, ay = sy * cp, az = -sy * sp, aw = cy * cp;
  // (Ry * Rx) * Rz
  o[oi] = ax * cr + ay * sr;
  o[oi + 1] = ay * cr - ax * sr;
  o[oi + 2] = az * cr + aw * sr;
  o[oi + 3] = aw * cr - az * sr;
}

/** Angle in radians of the rotation q (0..pi). */
export function qangle(q, qi) {
  const w = Math.abs(q[qi + 3]);
  return 2 * Math.acos(w > 1 ? 1 : w);
}

/**
 * Critically damped spring towards a target (exact for any dt).
 * state[i] = value, state[i + 1] = velocity.
 */
export function spring(state, i, target, halfLife, dt) {
  if (dt <= 0) return state[i];
  const w = 1.6783469900166605 / (halfLife > 1e-5 ? halfLife : 1e-5); // ln(2)-ish constant for critical damping half-life
  const x = state[i] - target;
  const v = state[i + 1];
  const e = Math.exp(-w * dt);
  const j = v + x * w;
  state[i] = target + (x + j * dt) * e;
  state[i + 1] = (v - j * w * dt) * e;
  return state[i];
}
