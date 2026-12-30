// Hand-made test poses for the studio viewer (dev/body.html). They exercise the skinning at the
// shoulders, elbows, hips, knees and fingers; the game itself is animated by the ANIM module.
import * as THREE from 'three';
import { curlFingers } from './hands.js';

const D2R = Math.PI / 180;

// A pose lists, per bone: dir = wanted direction of the bone in model space (the bone is swung
// there by the shortest arc from where its parent carries it), rot = extra model-space Euler
// rotation in degrees, abs = absolute model-space Euler orientation, twist = degrees about the bone.
// Names ending in _T are the throwing-arm side, _O the other side.
// $lift raises the body (metres), $ground puts the lowest foot back on the floor, $fingers gives
// the finger curl per side ('T', 'O', 'l', 'r': a preset name of hands.js or a curl object).
const ARMS_DOWN = {
  upperarm_l: { dir: [0.16, -0.985, 0.02] }, lowerarm_l: { dir: [0.10, -0.97, 0.20] }, hand_l: { dir: [0.06, -0.98, 0.18] },
  upperarm_r: { dir: [-0.16, -0.985, 0.02] }, lowerarm_r: { dir: [-0.10, -0.97, 0.20] }, hand_r: { dir: [-0.06, -0.98, 0.18] },
};
const POSES = {
  rest: {},
  a: { ...ARMS_DOWN, $fingers: { l: 'relaxed', r: 'relaxed' } },
  // Jump shot: throwing arm cocked back, the other arm pointing forward.
  throw: {
    $lift: 0.42,
    $fingers: { T: 'grip', O: 'relaxed' },
    pelvis: { rot: [-4, -12, 0] },
    spine_01: { rot: [-4, -10, -3] }, spine_02: { rot: [-4, -12, -3] }, spine_03: { rot: [-2, -12, -2] },
    neck_01: { rot: [0, 14, 0] }, head: { abs: [4, 2, 0] },
    clavicle_T: { rot: [0, -6, -14] },
    upperarm_T: { dir: [-0.80, 0.30, -0.52] }, lowerarm_T: { dir: [-0.10, 0.93, -0.34] }, hand_T: { dir: [0.05, 0.86, -0.50] },
    upperarm_O: { dir: [0.50, -0.20, 0.84] }, lowerarm_O: { dir: [0.10, 0.30, 0.95] }, hand_O: { dir: [0.0, 0.45, 0.89] },
    thigh_T: { dir: [-0.16, -0.42, 0.89] }, calf_T: { dir: [-0.05, -0.93, -0.36] }, foot_T: { dir: [-0.05, -0.80, 0.60] },
    thigh_O: { dir: [0.07, -0.97, -0.22] }, calf_O: { dir: [0.04, -0.82, -0.57] }, foot_O: { dir: [0.0, -0.93, 0.36] },
  },
  // Standing wind-up seen in every set shot: elbow at shoulder height behind the trunk, ball high.
  cock: {
    $fingers: { T: 'grip', O: 'relaxed' },
    pelvis: { rot: [0, -22, 0] },
    spine_01: { rot: [-3, -8, 0] }, spine_02: { rot: [-4, -10, 0] }, spine_03: { rot: [-3, -10, 0] },
    neck_01: { rot: [0, 22, 0] }, head: { abs: [2, 0, 0] },
    clavicle_T: { rot: [0, -10, -10] },
    upperarm_T: { dir: [-0.86, 0.12, -0.50] }, lowerarm_T: { dir: [-0.22, 0.82, -0.53] }, hand_T: { dir: [-0.05, 0.62, -0.78] },
    upperarm_O: { dir: [0.42, -0.36, 0.83] }, lowerarm_O: { dir: [-0.10, 0.10, 0.99] }, hand_O: { dir: [-0.1, 0.2, 0.97] },
    thigh_O: { dir: [0.10, -0.88, 0.46] }, calf_O: { dir: [0.06, -0.98, 0.18] }, foot_O: { abs: [0, 8, 0] },
    thigh_T: { dir: [-0.14, -0.93, -0.34] }, calf_T: { dir: [-0.10, -0.90, -0.42] }, foot_T: { abs: [18, -30, 0] },
    $ground: true,
  },
  // Release of an overarm throw: the arm nearly straight above the shoulder.
  over: {
    $fingers: { T: 'grip', O: 'relaxed' },
    pelvis: { rot: [4, 14, 0] },
    spine_01: { rot: [3, 6, 4] }, spine_02: { rot: [4, 8, 4] }, spine_03: { rot: [3, 8, 3] },
    neck_01: { rot: [0, -10, 0] }, head: { abs: [0, 0, 0] },
    clavicle_T: { rot: [0, 0, -22] },
    upperarm_T: { dir: [-0.30, 0.90, 0.30] }, lowerarm_T: { dir: [-0.12, 0.88, 0.46] }, hand_T: { dir: [-0.05, 0.70, 0.71] },
    upperarm_O: { dir: [0.40, -0.80, -0.44] }, lowerarm_O: { dir: [0.22, -0.60, 0.77] }, hand_O: { dir: [0.1, -0.5, 0.86] },
    thigh_O: { dir: [0.08, -0.90, 0.43] }, calf_O: { dir: [0.05, -0.99, 0.10] }, foot_O: { abs: [0, 6, 0] },
    thigh_T: { dir: [-0.10, -0.90, -0.42] }, calf_T: { dir: [-0.08, -0.80, -0.60] }, foot_T: { abs: [30, -10, 0] },
    $ground: true,
  },
  // Block: both arms straight up, hands open.
  block: {
    $lift: 0.35,
    $fingers: { l: 'spread', r: 'spread' },
    spine_02: { rot: [-3, 0, 0] }, spine_03: { rot: [-3, 0, 0] }, head: { abs: [-6, 0, 0] },
    clavicle_l: { rot: [0, 0, 24] }, clavicle_r: { rot: [0, 0, -24] },
    upperarm_l: { dir: [0.20, 0.975, 0.08] }, lowerarm_l: { dir: [0.08, 0.99, 0.10] }, hand_l: { dir: [0.0, 0.99, 0.14] },
    upperarm_r: { dir: [-0.20, 0.975, 0.08] }, lowerarm_r: { dir: [-0.08, 0.99, 0.10] }, hand_r: { dir: [0.0, 0.99, 0.14] },
    thigh_l: { dir: [0.08, -0.99, 0.10] }, calf_l: { dir: [0.06, -0.97, -0.22] }, foot_l: { dir: [0.03, -0.80, 0.60] },
    thigh_r: { dir: [-0.08, -0.99, 0.10] }, calf_r: { dir: [-0.06, -0.97, -0.22] }, foot_r: { dir: [-0.03, -0.80, 0.60] },
  },
  // Goalkeeper's star jump: arms up and out, legs spread.
  star: {
    $lift: 0.45,
    $fingers: { l: 'spread', r: 'spread' },
    head: { abs: [0, 0, 0] },
    clavicle_l: { rot: [0, 0, 16] }, clavicle_r: { rot: [0, 0, -16] },
    upperarm_l: { dir: [0.70, 0.71, 0.06] }, lowerarm_l: { dir: [0.60, 0.79, 0.12] }, hand_l: { dir: [0.52, 0.84, 0.14] },
    upperarm_r: { dir: [-0.70, 0.71, 0.06] }, lowerarm_r: { dir: [-0.60, 0.79, 0.12] }, hand_r: { dir: [-0.52, 0.84, 0.14] },
    thigh_l: { dir: [0.62, -0.78, 0.08] }, calf_l: { dir: [0.52, -0.85, -0.10] }, foot_l: { dir: [0.40, -0.70, 0.59] },
    thigh_r: { dir: [-0.62, -0.78, 0.08] }, calf_r: { dir: [-0.52, -0.85, -0.10] }, foot_r: { dir: [-0.40, -0.70, 0.59] },
  },
  // Goalkeeper's low save: one leg out in a side split, the arm of that side down to the foot.
  split: {
    $ground: true,
    $fingers: { l: 'spread', r: 'spread' },
    pelvis: { rot: [0, 0, 14] }, spine_01: { rot: [0, 0, -6] }, spine_02: { rot: [0, 0, -6] }, head: { abs: [0, 0, 0] },
    thigh_l: { dir: [0.93, -0.36, 0.08] }, calf_l: { dir: [0.92, -0.38, 0.02] }, foot_l: { dir: [0.75, 0.25, 0.61] },
    thigh_r: { dir: [-0.20, -0.72, 0.66] }, calf_r: { dir: [-0.05, -0.80, -0.60] }, foot_r: { abs: [0, -10, 0] },
    upperarm_l: { dir: [0.80, -0.58, 0.15] }, lowerarm_l: { dir: [0.85, -0.50, 0.16] }, hand_l: { dir: [0.85, -0.5, 0.16] },
    upperarm_r: { dir: [-0.62, 0.76, 0.18] }, lowerarm_r: { dir: [-0.40, 0.90, 0.16] }, hand_r: { dir: [-0.3, 0.94, 0.16] },
  },
  // Defensive stance: deep and wide, arms up.
  lunge: {
    $ground: true,
    $fingers: { l: 'spread', r: 'spread' },
    pelvis: { rot: [14, 0, 0] }, spine_01: { rot: [8, 0, 0] }, spine_02: { rot: [5, 0, 0] },
    neck_01: { rot: [-10, 0, 0] }, head: { abs: [2, 0, 0] },
    thigh_l: { dir: [0.52, -0.62, 0.58] }, calf_l: { dir: [0.06, -0.96, -0.27] }, foot_l: { abs: [0, 14, 0] },
    thigh_r: { dir: [-0.46, -0.76, 0.46] }, calf_r: { dir: [-0.16, -0.95, -0.27] }, foot_r: { abs: [0, -14, 0] },
    upperarm_l: { dir: [0.80, 0.46, 0.38] }, lowerarm_l: { dir: [0.28, 0.92, 0.27] }, hand_l: { dir: [0.20, 0.95, 0.24] },
    upperarm_r: { dir: [-0.80, 0.46, 0.38] }, lowerarm_r: { dir: [-0.28, 0.92, 0.27] }, hand_r: { dir: [-0.20, 0.95, 0.24] },
  },
  // One-leg forward lunge (the last step before a shot, a low pick-up).
  step: {
    $ground: true,
    $fingers: { l: 'relaxed', r: 'relaxed' },
    pelvis: { rot: [10, 0, 0] }, spine_01: { rot: [6, 0, 0] }, spine_02: { rot: [4, 0, 0] }, head: { abs: [0, 0, 0] },
    thigh_l: { dir: [0.06, -0.26, 0.96] }, calf_l: { dir: [0.02, -0.99, 0.10] }, foot_l: { abs: [0, 4, 0] },
    thigh_r: { dir: [-0.06, -0.80, -0.60] }, calf_r: { dir: [-0.04, -0.42, -0.91] }, foot_r: { abs: [62, -4, 0] },
    upperarm_l: { dir: [0.22, -0.72, -0.66] }, lowerarm_l: { dir: [0.12, -0.92, 0.36] }, hand_l: { dir: [0.1, -0.9, 0.42] },
    upperarm_r: { dir: [-0.20, -0.62, 0.76] }, lowerarm_r: { dir: [0.0, 0.34, 0.94] }, hand_r: { dir: [0.0, 0.4, 0.92] },
  },
  // Sprint stride, mid flight.
  sprint: {
    $lift: 0.10,
    $fingers: { l: 'relaxed', r: 'relaxed' },
    pelvis: { rot: [12, -8, 0] }, spine_01: { rot: [5, 4, 0] }, spine_02: { rot: [4, 6, 0] }, spine_03: { rot: [2, 6, 0] },
    neck_01: { rot: [-10, 0, 0] }, head: { abs: [4, 0, 0] },
    thigh_r: { dir: [-0.05, -0.50, 0.86] }, calf_r: { dir: [-0.03, -0.90, -0.43] }, foot_r: { dir: [0.0, -0.55, 0.83] },
    thigh_l: { dir: [0.04, -0.88, -0.47] }, calf_l: { dir: [0.03, -0.22, -0.97] }, foot_l: { dir: [0.0, -0.95, -0.30] },
    upperarm_l: { dir: [0.18, -0.70, 0.69] }, lowerarm_l: { dir: [-0.10, 0.55, 0.83] }, hand_l: { dir: [-0.1, 0.6, 0.79] },
    upperarm_r: { dir: [-0.22, -0.62, -0.75] }, lowerarm_r: { dir: [-0.14, -0.86, 0.49] }, hand_r: { dir: [-0.1, -0.84, 0.53] },
  },
  // Hands only: relaxed curl on one side, grip around a ball on the other (view=hands).
  grip: {
    ...ARMS_DOWN,
    $fingers: { T: 'grip', O: 'relaxed' },
    upperarm_T: { dir: [-0.30, -0.55, 0.78] }, lowerarm_T: { dir: [-0.05, 0.50, 0.86] }, hand_T: { dir: [0.0, 0.62, 0.78] },
  },
};

export const POSE_NAMES = Object.keys(POSES);

function resolve(pose, leftHanded) {
  const out = {};
  for (const [key, spec] of Object.entries(pose)) {
    if (key === '$fingers') {
      const f = {};
      for (const [k, v] of Object.entries(spec)) {
        const side = k === 'T' ? (leftHanded ? 'l' : 'r') : k === 'O' ? (leftHanded ? 'r' : 'l') : k;
        f[side] = v;
      }
      out.$fingers = f;
      continue;
    }
    if (key.startsWith('$')) { out[key] = spec; continue; }
    let name = key;
    let mirror = false;
    if (key.endsWith('_T') || key.endsWith('_O')) {
      const throwing = key.endsWith('_T');
      const side = throwing === leftHanded ? 'l' : 'r';
      name = `${key.slice(0, -1)}${side}`;
      // Poses are written for a right-handed player (throwing side towards -X).
      mirror = leftHanded;
    } else if (leftHanded && pose.$handed && !/_[lr]$/.test(key)) {
      mirror = true;
    }
    const s = { ...spec };
    if (mirror) {
      if (s.dir) s.dir = [-s.dir[0], s.dir[1], s.dir[2]];
      if (s.rot) s.rot = [s.rot[0], -s.rot[1], -s.rot[2]];
      if (s.abs) s.abs = [s.abs[0], -s.abs[1], -s.abs[2]];
    }
    out[name] = s;
  }
  return out;
}
for (const name of ['throw', 'cock', 'over', 'grip']) POSES[name].$handed = true;

/**
 * Applies a named pose to a body (bones have identity rest rotations, see build.js), then lets the
 * body finish the pose (helper bones).
 * @param {object} body from factory.create
 * @param {string} name one of POSE_NAMES
 * @param {boolean} [leftHanded]
 * @returns {{ballHand: string|null}} side of the hand that grips a ball, if any
 */
export function applyPose(body, name, leftHanded = false) {
  const pose = resolve(POSES[name] || POSES.rest, leftHanded);
  const world = {};
  const e = new THREE.Euler();
  const tmp = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (const [bone, r] of Object.entries(body.rest)) {
    const parentQ = r.parent ? world[r.parent] : new THREE.Quaternion();
    let q = parentQ.clone();
    const spec = pose[bone];
    if (spec) {
      if (spec.abs) q.setFromEuler(e.set(spec.abs[0] * D2R, spec.abs[1] * D2R, spec.abs[2] * D2R, 'YXZ'));
      if (spec.dir) {
        tmp.copy(r.tail).sub(r.head).normalize().applyQuaternion(parentQ);
        dir.set(spec.dir[0], spec.dir[1], spec.dir[2]).normalize();
        q = new THREE.Quaternion().setFromUnitVectors(tmp, dir).multiply(parentQ);
      }
      if (spec.rot) q = new THREE.Quaternion().setFromEuler(e.set(spec.rot[0] * D2R, spec.rot[1] * D2R, spec.rot[2] * D2R, 'YXZ')).multiply(q);
      if (spec.twist) {
        tmp.copy(r.tail).sub(r.head).normalize().applyQuaternion(q);
        q = new THREE.Quaternion().setFromAxisAngle(tmp, spec.twist * D2R).multiply(q);
      }
    }
    world[bone] = q;
    body.bones[bone].quaternion.copy(parentQ.clone().invert().multiply(q));
  }
  let ballHand = null;
  for (const [side, curl] of Object.entries(pose.$fingers || {})) {
    curlFingers(body, side, curl);
    if (curl === 'grip') ballHand = side;
  }
  const root = body.root;
  root.position.set(0, 0, 0);
  body.object3d.updateMatrixWorld(true);
  if (pose.$ground) {
    // Put the lowest foot back on the floor.
    let drop = Infinity;
    for (const side of ['l', 'r']) {
      for (const b of [`foot_${side}`, `ball_${side}`]) {
        const now = body.bones[b].getWorldPosition(tmp).y - body.object3d.position.y;
        drop = Math.min(drop, now - body.rest[b].head.y);
      }
    }
    root.position.y = -drop;
  }
  if (pose.$lift) root.position.y = pose.$lift;
  if (body.finalizePose) body.finalizePose();
  body.object3d.updateMatrixWorld(true);
  return { ballHand };
}
