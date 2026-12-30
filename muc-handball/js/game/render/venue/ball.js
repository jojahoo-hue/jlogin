// The match ball: an original design (cream leather, turquoise and coral pinwheel panels) whose
// markings make the spin readable, with a light motion stretch at shot speed.
import * as THREE from 'three';
import { BALLS } from '../../sim/contracts.js';
import { LAYER_REFLECT, canvasTexture } from './shared.js';

function ballTexture(anisotropy) {
  return canvasTexture(512, 256, (g, w, h) => {
    const image = g.createImageData(w, h);
    const d = image.data;
    const cream = [243, 238, 226];
    const teal = [14, 170, 160];
    const coral = [255, 84, 66];
    const seam = [38, 44, 54];
    for (let y = 0; y < h; y++) {
      const lat = (0.5 - (y + 0.5) / h) * Math.PI;
      for (let x = 0; x < w; x++) {
        const lon = (x + 0.5) / w * Math.PI * 2;
        const dx = Math.cos(lat) * Math.cos(lon);
        const dy = Math.sin(lat);
        const dz = Math.cos(lat) * Math.sin(lon);
        // two twisted two-lobed bands around perpendicular axes (a pinwheel seen from every side)
        const fa = Math.sin(2 * Math.atan2(dz, dx) + 2.6 * dy) * (1 - dy * dy * dy * dy);
        const fb = Math.sin(2 * Math.atan2(dy, dz) + 2.6 * dx + 1.3) * (1 - dx * dx * dx * dx);
        let c = cream;
        const edge = 0.56;
        if (fa > edge) c = teal;
        else if (fb > edge + 0.1) c = coral;
        if (Math.abs(fa - edge) < 0.035 || (fa <= edge && Math.abs(fb - edge - 0.1) < 0.035)) c = seam;
        const grain = 0.94 + 0.06 * Math.sin(x * 2.1) * Math.sin(y * 2.3); // pebbled leather
        const i = (y * w + x) * 4;
        d[i] = c[0] * grain;
        d[i + 1] = c[1] * grain;
        d[i + 2] = c[2] * grain;
        d[i + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  }, { anisotropy });
}

const X_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * @param {object} pipeline
 * @param {{ category?: 'F'|'M' }} [options]
 * @returns {{ object3d: THREE.Group, spin: THREE.Quaternion, update: (ball: object, dt?: number) => void, dispose: () => void }}
 *   `spin` is the accumulated orientation: a replay may save and restore it.
 */
export function createBall(pipeline, { category = 'F' } = {}) {
  const radius = (BALLS[category] || BALLS.F).radius;
  const texture = ballTexture(pipeline.tier.anisotropy);
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6 });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, pipeline.tier.hdr ? 28 : 18, pipeline.tier.hdr ? 18 : 12), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.layers.enable(LAYER_REFLECT);
  const stretcher = new THREE.Group();
  stretcher.add(mesh);
  const object3d = new THREE.Group();
  object3d.name = 'ball';
  object3d.add(stretcher);
  pipeline.scene.add(object3d);

  const spin = new THREE.Quaternion();
  const dq = new THREE.Quaternion();
  const v = new THREE.Vector3();
  let stretch = 0;

  return {
    object3d,
    spin,
    /**
     * @param {object} ball BallSnap (position, velocity, spin wx/wy/wz in rad/s, state, radius)
     * @param {number} [dt] seconds; 0 places the ball without advancing the spin
     */
    update(ball, dt = 0) {
      object3d.position.set(ball.x, ball.y, ball.z);
      if (ball.radius > 0) object3d.scale.setScalar(ball.radius / radius);
      const w = Math.hypot(ball.wx || 0, ball.wy || 0, ball.wz || 0);
      if (w > 1e-4 && dt > 0) {
        dq.setFromAxisAngle(v.set(ball.wx / w, ball.wy / w, ball.wz / w), w * dt);
        spin.premultiply(dq).normalize();
      }
      const speed = Math.hypot(ball.vx || 0, ball.vy || 0, ball.vz || 0);
      const free = ball.holder === undefined || ball.holder < 0;
      const target = free ? Math.min(0.3, Math.max(0, speed - 7) * 0.016) : 0;
      stretch = dt > 0 ? stretch + (target - stretch) * Math.min(1, dt * 30) : target;
      if (stretch > 0.004 && speed > 1) {
        stretcher.quaternion.setFromUnitVectors(X_AXIS, v.set(ball.vx / speed, ball.vy / speed, ball.vz / speed));
        const s = 1 + stretch;
        stretcher.scale.set(s, 1 / Math.sqrt(s), 1 / Math.sqrt(s));
        mesh.quaternion.copy(stretcher.quaternion).invert().multiply(spin);
      } else {
        stretcher.quaternion.identity();
        stretcher.scale.set(1, 1, 1);
        mesh.quaternion.copy(spin);
      }
    },
    dispose() {
      pipeline.scene.remove(object3d);
      mesh.geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
