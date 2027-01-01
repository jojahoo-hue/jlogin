// Stand-in athletes: the real bodies of the BODY module, moved and turned by the snapshot with a
// deliberately simple procedural pose (arms down, a pendulum walk, the throwing arm raised). They
// expose exactly the athlete API of SPEC 5.4, so the game can run without the ANIM module
// (`?athletes=standin`) and falls back to them if the real factory fails to start.
import * as THREE from 'three';
import { createBodyFactory } from './render/athlete/body/index.js';

// Bones whose rotation the stand-in animates (and therefore records in a pose).
const POSED = ['thigh_l', 'calf_l', 'thigh_r', 'calf_r', 'upperarm_l', 'lowerarm_l', 'upperarm_r', 'lowerarm_r', 'spine_01'];
const POSE_SIZE = 4 + POSED.length * 4;
const X_AXIS = new THREE.Vector3(1, 0, 0);
const TAU = Math.PI * 2;

const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _d0 = new THREE.Vector3();
const _d1 = new THREE.Vector3();

/** Quaternion that swings the rest direction of a bone onto `dir` (model space, shortest arc). */
function swingTo(rest, name, dir, out) {
  _d0.copy(rest[name].tail).sub(rest[name].head).normalize();
  _d1.set(dir[0], dir[1], dir[2]).normalize();
  return out.setFromUnitVectors(_d0, _d1);
}

/**
 * @param {{ quality?: string, category?: 'F'|'M', kits?: object[], assetsBase?: string|URL,
 *   onProgress?: function(number, number): void, signal?: AbortSignal, stallMs?: number }} options
 *   the last three as in the body factory: bytes received and expected, giving up, patience
 * @returns {Promise<{create: Function, poseSize: number, dispose: Function, kind: string}>}
 */
export async function createStandinFactory({ quality = 'medium', category = 'F', kits, assetsBase, onProgress, signal, stallMs } = {}) {
  const bodies = await createBodyFactory({ category, quality, kits, assetsBase, onProgress, signal, stallMs });

  function create(entry) {
    const body = bodies.create(entry);
    const { bones, rest, metrics, object3d } = body;
    const left = entry.hand === 'L';
    // Model-space orientations of the arm segments in the relaxed pose (the rest pose has the arms out).
    const down = {
      upperarm_l: swingTo(rest, 'upperarm_l', [0.16, -0.985, 0.02], new THREE.Quaternion()),
      upperarm_r: swingTo(rest, 'upperarm_r', [-0.16, -0.985, 0.02], new THREE.Quaternion()),
      lowerarm_l: swingTo(rest, 'lowerarm_l', [0.1, -0.96, 0.24], new THREE.Quaternion()),
      lowerarm_r: swingTo(rest, 'lowerarm_r', [-0.1, -0.96, 0.24], new THREE.Quaternion()),
    };
    const raised = {
      upper: swingTo(rest, left ? 'upperarm_l' : 'upperarm_r', [left ? 0.75 : -0.75, 0.35, -0.3], new THREE.Quaternion()),
      lower: swingTo(rest, left ? 'lowerarm_l' : 'lowerarm_r', [left ? 0.15 : -0.15, 0.95, -0.2], new THREE.Quaternion()),
    };
    let lift = 0; // 0..1 throwing arm raised
    let stride = 0;

    function setArm(side, swing, raise) {
      const up = bones[`upperarm_${side}`];
      const lo = bones[`lowerarm_${side}`];
      const throwing = (side === 'l') === left;
      const k = throwing ? raise : 0;
      _qa.copy(down[`upperarm_${side}`]);
      if (k > 0) _qa.slerp(raised.upper, k);
      _q.setFromAxisAngle(X_AXIS, swing * (1 - k));
      up.quaternion.copy(_q).multiply(_qa);
      _qb.copy(down[`lowerarm_${side}`]);
      if (k > 0) _qb.slerp(raised.lower, k);
      // local = parentWorld^-1 * world (every rest rotation is the identity)
      lo.quaternion.copy(_qa).invert().multiply(_qb);
    }

    const athlete = {
      object3d,
      body,
      /** Applies a snapshot and advances the (tiny) animation by dt seconds. */
      update(p, ball, dt = 0) {
        object3d.position.set(p.x, p.y, p.z);
        object3d.rotation.y = Math.PI / 2 - p.facing;
        const speed = Math.hypot(p.vx, p.vz);
        const k = Math.min(1, dt * 10);
        const wantStride = p.y > 0.02 ? 0.25 : Math.min(1, speed / 5);
        stride = dt > 0 ? stride + (wantStride - stride) * k : wantStride;
        const up = p.arm === 'windup' || p.arm === 'throw' || p.arm === 'block' || p.arm === 'catch' ? 1 : p.arm === 'carry' || p.arm === 'reach' ? 0.45 : 0;
        lift = dt > 0 ? lift + (up - lift) * Math.min(1, dt * 14) : up;
        const phase = (Number.isFinite(p.gaitPhase) ? p.gaitPhase : 0) * TAU;
        // The left foot strikes at phase 0: the left leg is forward there.
        const sw = Math.cos(phase) * 0.55 * stride;
        bones.thigh_l.quaternion.setFromAxisAngle(X_AXIS, -sw);
        bones.thigh_r.quaternion.setFromAxisAngle(X_AXIS, sw);
        bones.calf_l.quaternion.setFromAxisAngle(X_AXIS, (0.25 + 0.6 * Math.max(0, Math.sin(phase + 2.4))) * stride);
        bones.calf_r.quaternion.setFromAxisAngle(X_AXIS, (0.25 + 0.6 * Math.max(0, Math.sin(phase + 2.4 + Math.PI))) * stride);
        const crouch = p.stance === 'defend' || p.stance === 'gkReady' ? 0.16 : 0;
        bones.spine_01.quaternion.setFromAxisAngle(X_AXIS, 0.12 * stride + crouch);
        setArm('l', sw * 0.7, lift);
        setArm('r', -sw * 0.7, lift);
      },
      /** World position just above the head. */
      headPosition(out) {
        return out.set(object3d.position.x, object3d.position.y + metrics.height + 0.1, object3d.position.z);
      },
      /** World positions of the two feet. */
      footPositions(outLeft, outRight) {
        object3d.updateMatrixWorld(true);
        bones.foot_l.getWorldPosition(outLeft);
        bones.foot_r.getWorldPosition(outRight);
      },
      setDetail(n) { body.setDetail(n); },
      capturePose(buf, offset) {
        let o = offset;
        buf[o++] = object3d.position.x;
        buf[o++] = object3d.position.y;
        buf[o++] = object3d.position.z;
        buf[o++] = object3d.rotation.y;
        for (const name of POSED) {
          const q = bones[name].quaternion;
          buf[o++] = q.x; buf[o++] = q.y; buf[o++] = q.z; buf[o++] = q.w;
        }
      },
      applyPose(bufA, offA, bufB, offB, alpha) {
        const t = alpha;
        object3d.position.set(
          bufA[offA] + (bufB[offB] - bufA[offA]) * t,
          bufA[offA + 1] + (bufB[offB + 1] - bufA[offA + 1]) * t,
          bufA[offA + 2] + (bufB[offB + 2] - bufA[offA + 2]) * t,
        );
        let d = (bufB[offB + 3] - bufA[offA + 3]) % TAU;
        if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
        object3d.rotation.y = bufA[offA + 3] + d * t;
        let a = offA + 4;
        let b = offB + 4;
        for (const name of POSED) {
          _qa.set(bufA[a], bufA[a + 1], bufA[a + 2], bufA[a + 3]);
          _qb.set(bufB[b], bufB[b + 1], bufB[b + 2], bufB[b + 3]);
          bones[name].quaternion.copy(_qa).slerp(_qb, t);
          a += 4; b += 4;
        }
      },
      dispose() { body.dispose(); },
    };
    athlete.update({ x: entry.team ? 3 : -3, y: 0, z: 0, vx: 0, vz: 0, facing: 0, arm: 'free', stance: 'free', gaitPhase: 0 }, null, 0);
    return athlete;
  }

  return {
    kind: 'standin',
    poseSize: POSE_SIZE,
    create,
    dispose() { bodies.dispose(); },
  };
}
