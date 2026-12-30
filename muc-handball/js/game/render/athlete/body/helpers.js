// Helper bones: extra bones driven from the 53 game bones once those are posed. They are what
// body.finalizePose() computes. The bake (tools/athlete-bake/helpers.py) weights the meshes to them.
//
//   h_shoulder_s, h_hip_s          half of the swing of the upper arm / thigh (the joint bends in two steps)
//   h_upperarm_sw_s, h_thigh_sw_s  the swing without the twist (skin near the joint does not twist)
//   h_upperarm_tw_s                swing plus half of the twist
//   h_elbow_s                      the bend of the elbow without the twist of the forearm
//   h_wrist_s                      the forearm plus part of the twist of the hand
//   h_sleeve_s, h_short_s          cloth: follows the swing, hangs under gravity, slides towards the
//                                  joint when the limb is raised
//
// All bones of a body have identity rest rotations, so a bone's local quaternion is its rotation
// relative to its parent, expressed in model axes.
import * as THREE from 'three';

const IDENTITY = new THREE.Quaternion();
const u = new THREE.Vector3();
const g = new THREE.Vector3();
const qa = new THREE.Quaternion();
const qt = new THREE.Quaternion();
const qw = new THREE.Quaternion();

// Reference directions of the swing (model axes, left side; x is mirrored for the right side). The
// swing is measured from them, so it is singular only when the limb points the opposite way, which
// no shoulder, elbow or hip can do.
const REF_ARM = [0.66, 0.28, 0.70];
const REF_LEG = [0.14, -0.80, 0.58];

/** Swing of a bone without its twist: out = arc(ref -> q * axis) * pre, pre = arc(axis -> ref). */
function swingOf(q, limb, out) {
  u.copy(limb.axis).applyQuaternion(q);
  return out.setFromUnitVectors(limb.ref, u).multiply(limb.pre);
}

function makeLimb(rest, bone, ref) {
  const r = rest[bone];
  const axis = r.tail.clone().sub(r.head).normalize();
  const refDir = ref.clone().normalize();
  return { axis, ref: refDir, pre: new THREE.Quaternion().setFromUnitVectors(axis, refDir), swing: new THREE.Quaternion() };
}

/**
 * Creates the helper bones of one body and the function that poses them.
 * @param {{name: string, parent: string, at: string}[]} defs manifest.helpers
 * @param {Object<string, THREE.Bone>} bones the 53 game bones
 * @param {object} rest body.rest
 * @param {THREE.Object3D} object3d the body's group (its orientation gives the direction of gravity)
 * @param {number} size body height / 1.8 (cloth offsets scale with the body)
 * @returns {{list: THREE.Bone[], heads: THREE.Vector3[], byName: Object<string, THREE.Bone>, update: Function}}
 */
export function createHelpers(defs, bones, rest, object3d, size) {
  const list = [];
  const heads = [];
  const byName = {};
  const restOffset = {};
  for (const d of defs) {
    const bone = new THREE.Bone();
    bone.name = d.name;
    const parent = bones[d.parent] || byName[d.parent];
    const head = rest[d.at].head;
    const parentHead = rest[d.parent] ? rest[d.parent].head : heads[list.indexOf(byName[d.parent])];
    bone.position.copy(head).sub(parentHead);
    restOffset[d.name] = bone.position.clone();
    parent.add(bone);
    list.push(bone);
    heads.push(head);
    byName[d.name] = bone;
  }
  const sides = [];
  for (const s of ['l', 'r']) {
    if (!byName[`h_shoulder_${s}`]) continue;
    const mirror = s === 'l' ? 1 : -1;
    const arm = makeLimb(rest, `upperarm_${s}`, new THREE.Vector3(REF_ARM[0] * mirror, REF_ARM[1], REF_ARM[2]));
    const leg = makeLimb(rest, `thigh_${s}`, new THREE.Vector3(REF_LEG[0] * mirror, REF_LEG[1], REF_LEG[2]));
    // Elbow: the swing is measured from the forearm direction at a right angle to the upper arm.
    const fore = rest[`lowerarm_${s}`].tail.clone().sub(rest[`lowerarm_${s}`].head).normalize();
    const elbowRef = fore.clone().addScaledVector(arm.axis, -fore.dot(arm.axis));
    const elbow = makeLimb(rest, `lowerarm_${s}`, elbowRef.lengthSq() > 1e-6 ? elbowRef : fore);
    sides.push({
      arm, leg, elbow, fore,
      clavicle: bones[`clavicle_${s}`], upperarm: bones[`upperarm_${s}`], lowerarm: bones[`lowerarm_${s}`],
      hand: bones[`hand_${s}`], thigh: bones[`thigh_${s}`],
      hShoulder: byName[`h_shoulder_${s}`], hArmSw: byName[`h_upperarm_sw_${s}`], hArmTw: byName[`h_upperarm_tw_${s}`],
      hElbow: byName[`h_elbow_${s}`], hWrist: byName[`h_wrist_${s}`], hHip: byName[`h_hip_${s}`],
      hThighSw: byName[`h_thigh_sw_${s}`], hSleeve: byName[`h_sleeve_${s}`], hShort: byName[`h_short_${s}`],
      sleeveRest: restOffset[`h_sleeve_${s}`], shortRest: restOffset[`h_short_${s}`],
    });
  }
  const trunk = [bones.Root, bones.pelvis, bones.spine_01, bones.spine_02, bones.spine_03];
  const qPelvis = new THREE.Quaternion();
  const qChest = new THREE.Quaternion();

  /**
   * Cloth helper: a loose tube of cloth around a limb. As the limb leaves the vertical the tube hangs
   * from the upper side of the limb (shift across the limb), its sides close in on the limb and its
   * underside drops (stretch across the limb), and it slides towards the joint. `world` is the
   * orientation of the parent bone, `c` the constants of the garment. Writes the bone matrix.
   */
  function hang(bone, restPos, world, axis, c) {
    g.set(0, -1, 0).applyQuaternion(qw.copy(world).invert());
    const along = g.dot(axis);
    // u = part of gravity across the limb, in the frame of the swing bone; its length is the sine
    // of the angle between the limb and the vertical.
    u.copy(g).addScaledVector(axis, -along);
    const across = u.length();
    const m = bone.matrix.identity();
    const e = m.elements;
    if (across > 1e-4) {
      const gx = u.x / across, gy = u.y / across, gz = u.z / across;
      // Side direction: across the limb and horizontal.
      const sx = axis.y * gz - axis.z * gy, sy = axis.z * gx - axis.x * gz, sz = axis.x * gy - axis.y * gx;
      const ks = (c.sides - 1) * across;
      const kg = (c.drop - 1) * across;
      e[0] = 1 + ks * sx * sx + kg * gx * gx; e[4] = ks * sx * sy + kg * gx * gy; e[8] = ks * sx * sz + kg * gx * gz;
      e[1] = e[4]; e[5] = 1 + ks * sy * sy + kg * gy * gy; e[9] = ks * sy * sz + kg * gy * gz;
      e[2] = e[8]; e[6] = e[9]; e[10] = 1 + ks * sz * sz + kg * gz * gz;
    }
    const slide = c.slide(along);
    e[12] = restPos.x + u.x * c.hang - axis.x * slide;
    e[13] = restPos.y + u.y * c.hang - axis.y * slide;
    e[14] = restPos.z + u.z * c.hang - axis.z * slide;
    bone.matrixWorldNeedsUpdate = true;
  }
  const SLEEVE = {
    hang: 0.010 * size, sides: 0.90, drop: 1.05,
    slide: (along) => { const t = Math.min(1, Math.max(0, -along)); return 0.045 * size * t * t * (3 - 2 * t); },
  };
  const SHORT = {
    hang: 0.028 * size, sides: 0.84, drop: 1.10,
    slide: (along) => 0.030 * size * Math.min(1, Math.max(0, (1 - along) / 1.4)),
  };
  for (const s of sides) for (const b of [s.hSleeve, s.hShort]) if (b) b.matrixAutoUpdate = false;

  function update() {
    // World orientation of the pelvis and of the chest (for the direction of gravity).
    qPelvis.copy(object3d.quaternion).multiply(trunk[0].quaternion).multiply(trunk[1].quaternion);
    qChest.copy(qPelvis).multiply(trunk[2].quaternion).multiply(trunk[3].quaternion).multiply(trunk[4].quaternion);
    for (const s of sides) {
      // Shoulder and upper arm.
      const sw = swingOf(s.upperarm.quaternion, s.arm, s.arm.swing);
      s.hArmSw.quaternion.copy(sw);
      s.hShoulder.quaternion.copy(IDENTITY).slerp(sw, 0.5);
      qt.copy(sw).invert().multiply(s.upperarm.quaternion); // twist about the arm axis
      if (qt.w < 0) qt.set(-qt.x, -qt.y, -qt.z, -qt.w);
      s.hArmTw.quaternion.copy(IDENTITY).slerp(qt, 0.5);
      // Elbow without the twist of the forearm.
      swingOf(s.lowerarm.quaternion, s.elbow, s.hElbow.quaternion);
      // Wrist: part of the twist of the hand about the forearm.
      const h = s.hand.quaternion;
      const d = h.x * s.fore.x + h.y * s.fore.y + h.z * s.fore.z;
      qt.set(s.fore.x * d, s.fore.y * d, s.fore.z * d, h.w);
      if (qt.lengthSq() < 1e-8) qt.copy(IDENTITY); else qt.normalize();
      if (qt.w < 0) qt.set(-qt.x, -qt.y, -qt.z, -qt.w);
      s.hWrist.quaternion.copy(IDENTITY).slerp(qt, 0.6);
      // Hip and thigh.
      const sl = swingOf(s.thigh.quaternion, s.leg, s.leg.swing);
      s.hThighSw.quaternion.copy(sl);
      s.hHip.quaternion.copy(IDENTITY).slerp(sl, 0.5);
      // Cloth.
      if (s.hSleeve) {
        qa.copy(qChest).multiply(s.clavicle.quaternion).multiply(sw);
        hang(s.hSleeve, s.sleeveRest, qa, s.arm.axis, SLEEVE);
      }
      if (s.hShort) {
        qa.copy(qPelvis).multiply(sl);
        hang(s.hShort, s.shortRest, qa, s.leg.axis, SHORT);
      }
    }
  }
  return { list, heads, byName, update };
}
