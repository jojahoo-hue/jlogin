// The crowd: instanced low-poly spectators seated in the stand (+Z side) and a few people standing
// on the sea-side walkway behind the boards, silhouetted against the bay. Animated in the vertex
// shader; `level` (0..1) raises the agitation.
import * as THREE from 'three';
import { makeRandom, mergeGeometries } from './shared.js';

const SHIRTS = ['#0b5cad', '#0b5cad', '#ffc93c', '#f4f1ea', '#f4f1ea', '#d8342c', '#ef7d1a', '#1f9e6b', '#e25590', '#16243d', '#7ec8e3', '#b9b4a8'];
const SKINS = ['#4a2f20', '#5c3a26', '#6e4630', '#84563a', '#9a6a48', '#b98660', '#3c261b', '#d1a37c'];

const CROWD_PARS = /* glsl */`
uniform float uCrowdTime;
uniform float uCrowdLevel;`;
const CROWD_MAIN = /* glsl */`
{
	#ifdef USE_INSTANCING
		float ph_ = fract( instanceMatrix[ 3 ].x * 0.731 + instanceMatrix[ 3 ].z * 0.377 );
		float sway_ = 0.012 * sin( uCrowdTime * ( 1.3 + ph_ ) + ph_ * 40.0 );
		float keen_ = smoothstep( 1.0 - uCrowdLevel * 1.15, 1.02 - uCrowdLevel * 0.9, ph_ );
		float hop_ = keen_ * uCrowdLevel * abs( sin( uCrowdTime * ( 5.0 + ph_ * 2.0 ) + ph_ * 30.0 ) );
		transformed.y += position.y * ( 0.28 * hop_ ) + 0.16 * hop_;
		transformed.x += position.y * sway_ * ( 1.0 + 3.0 * uCrowdLevel );
	#endif
}`;

function seated() {
  const parts = [
    new THREE.CapsuleGeometry(0.17, 0.3, 1, 6).scale(1.2, 1, 0.8).translate(0, 0.33, 0.02), // trunk and shoulders
    new THREE.BoxGeometry(0.36, 0.14, 0.42).translate(0, 0.06, -0.2), // thighs
  ];
  return mergeGeometries(parts);
}

function standing() {
  const parts = [
    new THREE.CapsuleGeometry(0.16, 0.36, 2, 8).scale(1.15, 1, 0.8).translate(0, 1.18, 0),
    new THREE.CapsuleGeometry(0.075, 0.7, 2, 6).translate(-0.1, 0.43, 0),
    new THREE.CapsuleGeometry(0.075, 0.7, 2, 6).translate(0.1, 0.43, 0),
    new THREE.CapsuleGeometry(0.048, 0.54, 1, 5).rotateZ(-0.1).translate(-0.26, 1.13, 0),
    new THREE.CapsuleGeometry(0.048, 0.54, 1, 5).rotateZ(0.1).translate(0.26, 1.13, 0),
  ];
  return mergeGeometries(parts);
}

/**
 * @param {object} pipeline
 * @returns {{ group: THREE.Group, setLevel: (level: number) => void, update: (dt: number, time: number) => void, dispose: () => void }}
 */
export function createCrowd(pipeline) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'crowd';
  const rnd = makeRandom(23);
  const uniforms = { uCrowdTime: { value: 0 }, uCrowdLevel: { value: 0.25 } };
  let target = 0.25;
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (!shader.vertexShader.includes('#include <begin_vertex>')) throw new Error('crowd: begin_vertex anchor not found');
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${CROWD_PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${CROWD_MAIN}`);
  };
  material.customProgramCacheKey = () => 'muc-crowd';

  // seats: 6 rows; people come in clusters, the middle of the stand fills first
  const seats = [];
  for (let r = 0; r < 6; r++) {
    for (let x = -17.6; x <= 17.6; x += 0.58) {
      const liking = rnd() + 0.35 * Math.cos(x * 0.09) + 0.25 * Math.sin(x * 1.3 + r);
      seats.push({ x: x + (rnd() - 0.5) * 0.12, y: 1.0 + r * 0.42 + 0.43, z: 13.7 + r * 0.8 + 0.55, liking });
    }
  }
  seats.sort((a, b) => b.liking - a.liking);
  const nSeated = Math.min(seats.length, tier.crowd);
  const nStanding = Math.max(6, Math.round(tier.crowd * 0.05));
  const total = nSeated + nStanding;

  const seatedMesh = new THREE.InstancedMesh(seated(), material, nSeated);
  const standingMesh = new THREE.InstancedMesh(standing(), material, nStanding);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.105, 8, 6), material, total);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const c2 = new THREE.Color();
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  for (let i = 0; i < nSeated; i++) {
    const s = seats[i];
    const k = 0.9 + rnd() * 0.2;
    q.setFromEuler(e.set(0, (rnd() - 0.5) * 0.5, 0));
    seatedMesh.setMatrixAt(i, m.compose(p.set(s.x, s.y, s.z), q, one.set(k, k, k)));
    seatedMesh.setColorAt(i, c.set(SHIRTS[Math.floor(rnd() * SHIRTS.length)]).lerp(c2.set(0x6a6560), 0.28));
    heads.setMatrixAt(i, m.compose(p.set(s.x, s.y + 0.72 * k, s.z + 0.02), q, one.set(k, k, k)));
    heads.setColorAt(i, c.set(SKINS[Math.floor(rnd() * SKINS.length)]));
  }
  for (let i = 0; i < nStanding; i++) {
    const cluster = Math.floor(i / 3);
    const far = cluster % 2 === 1; // every other group strolls on the promenade by the sea wall
    const x = (far ? -40 : -19) + ((cluster * 7.3) % (far ? 80 : 38)) + (i % 3) * 0.62 + rnd() * 0.2;
    const z = far ? -33.2 - rnd() * 1.2 : -13.6 - rnd() * 0.9;
    const k = 0.92 + rnd() * 0.16;
    q.setFromEuler(e.set(0, Math.PI + (rnd() - 0.5) * 0.8, 0));
    standingMesh.setMatrixAt(i, m.compose(p.set(x, far ? -0.31 : -0.02, z), q, one.set(k * 0.92, k, k)));
    standingMesh.setColorAt(i, c.set(SHIRTS[Math.floor(rnd() * SHIRTS.length)]).lerp(c2.set(0x2a2622), 0.55));
    heads.setMatrixAt(nSeated + i, m.compose(p.set(x, (far ? -0.31 : -0.02) + 1.6 * k, z), q, one.set(k, k, k)));
    heads.setColorAt(nSeated + i, c.set(SKINS[Math.floor(rnd() * SKINS.length)]));
  }
  for (const mesh of [seatedMesh, standingMesh, heads]) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  standingMesh.castShadow = true;

  return {
    group,
    /** @param {number} level crowd agitation 0..1 */
    setLevel(level) { target = Math.min(1, Math.max(0, +level || 0)); },
    update(dt, time) {
      uniforms.uCrowdTime.value = time;
      const u = uniforms.uCrowdLevel;
      u.value += (target - u.value) * Math.min(1, dt * 3);
    },
    dispose() {
      for (const mesh of [seatedMesh, standingMesh, heads]) { mesh.geometry.dispose(); mesh.dispose(); }
      material.dispose();
    },
  };
}
