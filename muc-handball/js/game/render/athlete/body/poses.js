// Hand-made test poses for the studio viewer (dev/body.html). They exercise the skinning at the
// shoulders, elbows, hips and knees; the game itself is animated by the ANIM module.
import * as THREE from 'three';

const D2R = Math.PI / 180;

// A pose lists, per bone: dir = wanted direction of the bone in model space (the bone is swung
// there by the shortest arc from where its parent carries it), rot = extra model-space Euler
// rotation in degrees, abs = absolute model-space Euler orientation, twist = degrees about the bone.
// Names ending in _T are the throwing-arm side, _O the other side.
const POSES = {
  rest: {},
  a: {
    upperarm_l: { dir: [0.16, -0.985, 0.02] }, lowerarm_l: { dir: [0.10, -0.97, 0.20] }, hand_l: { dir: [0.06, -0.98, 0.18] },
    upperarm_r: { dir: [-0.16, -0.985, 0.02] }, lowerarm_r: { dir: [-0.10, -0.97, 0.20] }, hand_r: { dir: [-0.06, -0.98, 0.18] },
  },
  throw: {
    $lift: 0.42,
    pelvis: { rot: [-4, -12, 0] },
    spine_01: { rot: [-4, -10, -3] }, spine_02: { rot: [-4, -12, -3] }, spine_03: { rot: [-2, -12, -2] },
    neck_01: { rot: [0, 14, 0] }, head: { abs: [4, 2, 0] },
    clavicle_T: { rot: [0, -6, -14] },
    upperarm_T: { dir: [-0.80, 0.30, -0.52] }, lowerarm_T: { dir: [-0.10, 0.93, -0.34] }, hand_T: { dir: [0.05, 0.86, -0.50] },
    upperarm_O: { dir: [0.50, -0.20, 0.84] }, lowerarm_O: { dir: [0.10, 0.30, 0.95] }, hand_O: { dir: [0.0, 0.45, 0.89] },
    thigh_T: { dir: [-0.16, -0.42, 0.89] }, calf_T: { dir: [-0.05, -0.93, -0.36] }, foot_T: { dir: [-0.05, -0.80, 0.60] },
    thigh_O: { dir: [0.07, -0.97, -0.22] }, calf_O: { dir: [0.04, -0.82, -0.57] }, foot_O: { dir: [0.0, -0.93, 0.36] },
  },
  lunge: {
    $ground: true,
    pelvis: { rot: [14, 0, 0] }, spine_01: { rot: [8, 0, 0] }, spine_02: { rot: [5, 0, 0] },
    neck_01: { rot: [-10, 0, 0] }, head: { abs: [2, 0, 0] },
    thigh_l: { dir: [0.52, -0.62, 0.58] }, calf_l: { dir: [0.06, -0.96, -0.27] }, foot_l: { abs: [0, 22, 0] },
    thigh_r: { dir: [-0.46, -0.76, 0.46] }, calf_r: { dir: [-0.16, -0.95, -0.27] }, foot_r: { abs: [0, -22, 0] },
    upperarm_l: { dir: [0.80, 0.46, 0.38] }, lowerarm_l: { dir: [0.28, 0.92, 0.27] }, hand_l: { dir: [0.20, 0.95, 0.24] },
    upperarm_r: { dir: [-0.80, 0.46, 0.38] }, lowerarm_r: { dir: [-0.28, 0.92, 0.27] }, hand_r: { dir: [-0.20, 0.95, 0.24] },
  },
};

export const POSE_NAMES = Object.keys(POSES);

function resolve(pose, leftHanded) {
  const out = {};
  for (const [key, spec] of Object.entries(pose)) {
    if (key.startsWith('$')) { out[key] = spec; continue; }
    let name = key;
    let mirror = false;
    if (key.endsWith('_T') || key.endsWith('_O')) {
      const throwing = key.endsWith('_T');
      const side = throwing === leftHanded ? 'l' : 'r';
      name = `${key.slice(0, -1)}${side}`;
      // Poses are written for a right-handed player (throwing side towards -X).
      mirror = leftHanded;
    } else if (leftHanded && pose.$lift) {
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

/**
 * Applies a named pose to a body (bones have identity rest rotations, see build.js).
 * @param {object} body from factory.create
 * @param {string} name one of POSE_NAMES
 * @param {boolean} [leftHanded]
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
  body.object3d.updateMatrixWorld(true);
}
