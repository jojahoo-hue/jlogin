// The animation rig of one body: the 22 main bones (the same list, in the same order, as the 22
// joints of the motion library), their rest offsets, the orientation each has in the library's
// T-pose (retargeting), limb lengths and hinge axes (IK), hand and foot frames, finger hinges.
//
// Built from plain data (body.rest, body.metrics), so it also works in Node on a rig decoded
// from the baked files. Model space: Y up, the character faces +Z, its left side is towards +X.
import { qalign, qfromTo, qrot, qset } from './math.js';

export const MAIN = Object.freeze([
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
]);
export const NB = MAIN.length;
/** Parent of each main bone inside MAIN (-1: the pelvis hangs from the motionless Root). */
export const PARENT = Object.freeze([-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20]);
export const J = Object.freeze({
  PELVIS: 0, SPINE1: 1, SPINE2: 2, SPINE3: 3, NECK: 4, HEAD: 5,
  CLAV_L: 6, UARM_L: 7, LARM_L: 8, HAND_L: 9,
  CLAV_R: 10, UARM_R: 11, LARM_R: 12, HAND_R: 13,
  THIGH_L: 14, CALF_L: 15, FOOT_L: 16, BALL_L: 17,
  THIGH_R: 18, CALF_R: 19, FOOT_R: 20, BALL_R: 21,
});
/** Joint names of the motion library in MAIN order (checked against the library at load). */
export const LIB_JOINTS = Object.freeze([
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'clavicleL', 'upperArmL', 'forearmL', 'handL',
  'clavicleR', 'upperArmR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL', 'toesL',
  'thighR', 'shinR', 'footR', 'toesR',
]);

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];

const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/**
 * @param {{rest: Object<string, {head: {x, y, z}, tail: {x, y, z}}>, metrics: object}} body
 * @param {object} library the motion library (for its hinge axes)
 * @returns {object} rig (see the fields below)
 */
export function createRig(body, library) {
  const rest = body.rest;
  for (const n of MAIN) if (!rest[n]) throw new Error(`athlete rig: bone ${n} missing`);
  const head = (n) => rest[n].head;
  const off = new Float64Array(NB * 3);
  for (let j = 0; j < NB; j++) {
    const h = head(MAIN[j]);
    const p = PARENT[j] >= 0 ? head(MAIN[PARENT[j]]) : { x: 0, y: 0, z: 0 };
    off[j * 3] = h.x - p.x; off[j * 3 + 1] = h.y - p.y; off[j * 3 + 2] = h.z - p.z;
  }
  const hipMid = [(head('thigh_l').x + head('thigh_r').x) / 2, (head('thigh_l').y + head('thigh_r').y) / 2, (head('thigh_l').z + head('thigh_r').z) / 2];
  const pelvisFromHips = [head('pelvis').x - hipMid[0], head('pelvis').y - hipMid[1], head('pelvis').z - hipMid[2]];

  // Rest directions and lengths of the limb segments.
  const seg = (a, b) => { const v = sub(head(b), head(a)); return { dir: unit(v), len: len(v) }; };
  const rt = new Float64Array(NB * 4);
  for (let j = 0; j < NB; j++) qset(rt, j * 4, 0, 0, 0, 1);
  const sides = {};
  const hinges = (library && library.hinges) || {};
  for (const s of ['l', 'r']) {
    const sx = s === 'l' ? 1 : -1; // model X of that side
    const U = J[`UARM_${s.toUpperCase()}`], L = J[`LARM_${s.toUpperCase()}`], H = J[`HAND_${s.toUpperCase()}`];
    const TH = J[`THIGH_${s.toUpperCase()}`], CA = J[`CALF_${s.toUpperCase()}`], FO = J[`FOOT_${s.toUpperCase()}`], BA = J[`BALL_${s.toUpperCase()}`];
    const ua = seg(`upperarm_${s}`, `lowerarm_${s}`);
    const la = seg(`lowerarm_${s}`, `hand_${s}`);
    const th = seg(`thigh_${s}`, `calf_${s}`);
    const ca = seg(`calf_${s}`, `foot_${s}`);
    // Elbow hinge in the rest pose (positive rotation flexes the elbow).
    let eh = cross(ua.dir, la.dir);
    if (len(eh) < 0.05) eh = [-sx, 0, 0]; // straight rest arm: flex forwards
    eh = unit(eh);
    const libHinge = hinges[s === 'l' ? 'forearmL' : 'forearmR'] || [0, -sx, 0];
    qalign(ua.dir[0], ua.dir[1], ua.dir[2], eh[0], eh[1], eh[2], sx, 0, 0, libHinge[0], libHinge[1], libHinge[2], rt, U * 4);
    qalign(la.dir[0], la.dir[1], la.dir[2], eh[0], eh[1], eh[2], sx, 0, 0, libHinge[0], libHinge[1], libHinge[2], rt, L * 4);
    // Hand: fingers along the arm, palm down in the T-pose.
    const fd = unit(sub(head(`middle_01_${s}`), head(`hand_${s}`)));
    const across = sub(head(`pinky_01_${s}`), head(`index_01_${s}`));
    let pn = unit(cross(fd, across));
    if (pn[0] * sx > 0) pn = [-pn[0], -pn[1], -pn[2]]; // in the rest pose the palm faces the body
    const acr = unit(cross(pn, fd)); // perpendicular to the fingers, in the palm plane
    // In the T-pose: fingers (sx, 0, 0), palm normal (0, -1, 0).
    qalign(fd[0], fd[1], fd[2], pn[0], pn[1], pn[2], sx, 0, 0, 0, -1, 0, rt, H * 4);
    // Legs: bone directions go to the vertical; feet and toes keep their rest (flat) orientation.
    qfromTo(th.dir[0], th.dir[1], th.dir[2], 0, -1, 0, rt, TH * 4);
    qfromTo(ca.dir[0], ca.dir[1], ca.dir[2], 0, -1, 0, rt, CA * 4);
    // Knee hinge (+X in the T-pose) expressed in the rest frame of the thigh.
    const kh = [0, 0, 0];
    const inv = [-rt[TH * 4], -rt[TH * 4 + 1], -rt[TH * 4 + 2], rt[TH * 4 + 3]];
    qrot(inv, 0, 1, 0, 0, kh, 0);
    const handLen = len(sub(head(`middle_01_${s}`), head(`hand_${s}`)));
    const fingerLen = len(sub(rest[`middle_03_${s}`].tail, head(`middle_01_${s}`)));
    const footV = sub(head(`ball_${s}`), head(`foot_${s}`));
    const toeV = sub(rest[`ball_${s}`].tail, head(`foot_${s}`));
    // Finger hinges: positive rotation curls towards the palm. Thumb: towards the palm and the fingers.
    const fingers = [];
    for (const f of FINGERS) {
      for (let k = 1; k <= 3; k++) {
        const name = `${f}_0${k}_${s}`;
        const b = rest[name];
        if (!b) continue;
        const d = unit(sub(b.tail, b.head));
        let axis;
        if (f === 'thumb') {
          const toward = unit([pn[0] * 0.75 + fd[0] * 0.25 + acr[0] * 0.5 * (dot(acr, sub(head(`pinky_01_${s}`), head(`index_01_${s}`))) > 0 ? 1 : -1), pn[1] * 0.75 + fd[1] * 0.25, pn[2] * 0.75 + fd[2] * 0.25]);
          axis = unit(cross(d, toward));
        } else {
          axis = unit(cross(d, pn));
        }
        fingers.push({ name, finger: f, seg: k, axis, spreadAxis: pn, spread: f === 'index' ? -1 : f === 'ring' ? 0.6 : f === 'pinky' ? 1.3 : f === 'thumb' ? -1.2 : 0 });
      }
    }
    sides[s] = {
      sx,
      U, L, H, TH, CA, FO, BA, CL: J[`CLAV_${s.toUpperCase()}`],
      upperDir: ua.dir, upperLen: ua.len, lowerDir: la.dir, lowerLen: la.len, elbowHinge: eh,
      thighDir: th.dir, thighLen: th.len, calfDir: ca.dir, calfLen: ca.len, kneeHinge: kh,
      fingerDir: fd, palmNormal: pn, across: acr, handLen, fingerLen,
      // Point of the palm skin under the knuckles (hand-local, from the wrist): where a ball rests.
      palm: [fd[0] * handLen * 0.86 + pn[0] * 0.014, fd[1] * handLen * 0.86 + pn[1] * 0.014, fd[2] * handLen * 0.86 + pn[2] * 0.014],
      ballFromAnkle: footV, toeFromAnkle: toeV,
      heelFromAnkle: [0, -head(`foot_${s}`).y, -0.055 * (body.metrics.height / 1.8)],
      ankleY: head(`foot_${s}`).y, ballY: head(`ball_${s}`).y,
      hipX: head(`thigh_${s}`).x - hipMid[0],
      footX: head(`foot_${s}`).x, footZ: head(`foot_${s}`).z,
      fingers,
    };
  }
  const L = sides.l;
  const m = body.metrics || {};
  const height = m.height || head('head').y + 0.2;
  return {
    off, rt, hipMid, pelvisFromHips, sides, L: sides.l, R: sides.r,
    height,
    scale: height / 1.8,
    /** Height of the hip joints above the floor when the legs are straight and vertical. */
    hipHeight: L.thighLen + L.calfLen + L.ankleY,
    legLen: L.thighLen + L.calfLen,
    armLen: L.upperLen + L.lowerLen,
    shoulderY: (head('upperarm_l').y + head('upperarm_r').y) / 2,
    shoulderHalf: Math.abs(head('upperarm_l').x - head('upperarm_r').x) / 2,
    headTop: rest.head.tail.y,
    headY: head('head').y,
    eyeY: m.eyeHeight || head('head').y + 0.08,
    eyeFromHead: [0, (m.eyeHeight || head('head').y + 0.08) - head('head').y, 0.085 * (height / 1.8)],
  };
}

/**
 * Forward kinematics: model-space head position of every main bone.
 * @param {object} rig
 * @param {Float64Array} Q model-space orientations (NB * 4)
 * @param {Float64Array} hip model-space position of the midpoint of the hip joints (3)
 * @param {Float64Array} P out, NB * 3
 */
export function fk(rig, Q, hip, P) {
  const off = rig.off;
  qrot(Q, 0, rig.pelvisFromHips[0], rig.pelvisFromHips[1], rig.pelvisFromHips[2], P, 0);
  P[0] += hip[0]; P[1] += hip[1]; P[2] += hip[2];
  for (let j = 1; j < NB; j++) {
    const p = PARENT[j];
    const k = j * 3;
    qrot(Q, p * 4, off[k], off[k + 1], off[k + 2], P, k);
    P[k] += P[p * 3]; P[k + 1] += P[p * 3 + 1]; P[k + 2] += P[p * 3 + 2];
  }
  return P;
}

/** Recomputes the positions of one chain (indices in parent-first order) after its rotations changed. */
export function fkChain(rig, Q, P, from, to) {
  const off = rig.off;
  for (let j = from; j <= to; j++) {
    const p = PARENT[j];
    const k = j * 3;
    qrot(Q, p * 4, off[k], off[k + 1], off[k + 2], P, k);
    P[k] += P[p * 3]; P[k + 1] += P[p * 3 + 1]; P[k + 2] += P[p * 3 + 2];
  }
}
