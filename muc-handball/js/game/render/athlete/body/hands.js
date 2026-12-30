// Finger posing helpers. The 15 finger bones of a hand have identity rest rotations like every
// other bone, so curling a finger needs its flexion axis in model space: it is measured here on the
// rest pose of each body. The animation layer may use these helpers or read `handFrame()` and do
// its own posing.
import * as THREE from 'three';

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const D2R = Math.PI / 180;

/**
 * Curl presets, degrees of flexion per joint (knuckle, middle joint, last joint), `spread` in
 * degrees between neighbouring fingers (positive opens the hand), thumb = [opposition, flexion of
 * its two last joints].
 */
export const CURLS = {
  open: { mcp: 0, pip: 0, dip: 0, spread: 0, thumb: [0, 0] },
  // A hand at rest: fingers gently curled, more on the little-finger side.
  relaxed: { mcp: [16, 20, 24, 28], pip: [24, 28, 32, 36], dip: [12, 14, 16, 18], spread: -3, thumb: [10, 14] },
  // Open hand of a block or a save: fingers straight and apart.
  spread: { mcp: -4, pip: 4, dip: 2, spread: 7, thumb: [-14, 2] },
  // Around a handball (radius 0.085 to 0.095 m): fingers wide, wrapped on the ball.
  grip: { mcp: [26, 28, 30, 30], pip: [30, 32, 32, 30], dip: [20, 22, 22, 20], spread: 9, thumb: [16, 22] },
  // A tight wrap (radius 0.058 m), used to check the skin weights of the fingers.
  wrap: { mcp: [40, 44, 46, 46], pip: [50, 54, 54, 50], dip: [34, 36, 36, 34], spread: 5, thumb: [26, 34] },
  fist: { mcp: 80, pip: 95, dip: 60, spread: -2, thumb: [30, 50] },
};

const per = (v, i) => (Array.isArray(v) ? v[i] : v);

/**
 * Frame of a hand in the rest pose (model space): `palm` points out of the palm, `across` from the
 * little finger towards the index, `along` from the wrist to the middle knuckle; `centre` is the
 * middle of the palm, `grip(radius)` the centre of a ball of that radius held in the hand.
 * @param {object} body from factory.create
 * @param {'l'|'r'} side
 */
export function handFrame(body, side) {
  const r = body.rest;
  const wrist = r[`hand_${side}`].head;
  const index = r[`index_01_${side}`].head;
  const pinky = r[`pinky_01_${side}`].head;
  const middle = r[`middle_01_${side}`].head;
  const along = middle.clone().sub(wrist).normalize();
  const across = index.clone().sub(pinky);
  across.addScaledVector(along, -across.dot(along)).normalize();
  // Left hand: palm = along x across; the right hand is its mirror image.
  const palm = new THREE.Vector3().crossVectors(along, across).normalize();
  if (side === 'r') palm.negate();
  const centre = wrist.clone().add(index).add(pinky).multiplyScalar(1 / 3).lerp(middle, 0.35);
  return {
    palm, across, along, centre,
    grip: (radius) => centre.clone().addScaledVector(palm, radius + 0.012).addScaledVector(along, 0.012),
  };
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const axis = new THREE.Vector3();
const dir = new THREE.Vector3();

/**
 * Curls the fingers of one hand. Rotations are local to the hand, so the hand may be posed before
 * or after.
 * @param {object} body from factory.create
 * @param {'l'|'r'} side
 * @param {string|object} curl a name of CURLS or an object of the same shape
 */
export function curlFingers(body, side, curl) {
  const c = typeof curl === 'string' ? (CURLS[curl] || CURLS.open) : curl;
  const f = handFrame(body, side);
  const r = body.rest;
  FINGERS.forEach((name, i) => {
    const b1 = `${name}_01_${side}`;
    dir.copy(r[b1].tail).sub(r[b1].head).normalize();
    // Flexion turns the finger towards the palm, about the axis across the hand at that finger.
    axis.crossVectors(dir, f.palm).normalize();
    const spread = (1.5 - i) * per(c.spread, i) * D2R * (side === 'l' ? 1 : -1);
    qb.setFromAxisAngle(f.palm, -spread);
    qa.setFromAxisAngle(axis, per(c.mcp, i) * D2R);
    body.bones[b1].quaternion.copy(qa).multiply(qb);
    body.bones[`${name}_02_${side}`].quaternion.setFromAxisAngle(axis, per(c.pip, i) * D2R);
    body.bones[`${name}_03_${side}`].quaternion.setFromAxisAngle(axis, per(c.dip, i) * D2R);
  });
  // Thumb: opposition swings it across the palm, flexion bends its two last joints.
  const t1 = `thumb_01_${side}`;
  dir.copy(r[t1].tail).sub(r[t1].head).normalize();
  axis.copy(f.along).multiplyScalar(side === 'l' ? 1 : -1);
  qa.setFromAxisAngle(axis, c.thumb[0] * D2R);
  body.bones[t1].quaternion.copy(qa);
  const t2 = `thumb_02_${side}`;
  dir.copy(r[t2].tail).sub(r[t2].head).normalize();
  axis.crossVectors(dir, f.palm).addScaledVector(f.along, side === 'l' ? 0.6 : -0.6).normalize();
  body.bones[t2].quaternion.setFromAxisAngle(axis, c.thumb[1] * D2R * 0.6);
  body.bones[`thumb_03_${side}`].quaternion.setFromAxisAngle(axis, c.thumb[1] * D2R);
}
