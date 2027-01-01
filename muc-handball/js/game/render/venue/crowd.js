// The crowd: instanced low-poly spectators seated in the stand (+Z side) and a few people standing
// on the sea-side walkway behind the boards, silhouetted against the bay. Animated in the vertex
// shader; `level` (0..1) raises the agitation.
import * as THREE from 'three';
import { makeRandom, mergeGeometries, paint } from './shared.js';

const SHIRTS = ['#0b5cad', '#0b5cad', '#ffc93c', '#f4f1ea', '#f4f1ea', '#d8342c', '#ef7d1a', '#1f9e6b', '#e25590', '#16243d', '#7ec8e3', '#b9b4a8'];
const TROUSERS = ['#1d2a44', '#2b2b2e', '#3d4a5c', '#5b5348', '#8a8172', '#26364f', '#6b4a3a', '#c9c2b2'];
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

// Figures are built from tapered limbs between joints. The vertex colour says what a vertex is
// (red: top, green: skin, blue: trousers or skirt, black: hair and shoes); the instance supplies
// the three colours.
const TOP = new THREE.Color(1, 0, 0);
const SKIN = new THREE.Color(0, 1, 0);
const LEGS = new THREE.Color(0, 0, 1);
const DARK = new THREE.Color(0, 0, 0);
const _y = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
// The low tier gets the same figures with fewer sides and no hands (set by createCrowd).
let lite = false;

/** A tapered limb from a to b ([x, y, z]), radius ra at a and rb at b; `flat` squeezes it front to back. */
function limb(a, b, ra, rb, part, sides = 5, flat = 1) {
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const g = new THREE.CylinderGeometry(rb, ra, _d.length(), lite ? Math.max(3, sides - 2) : sides, 1, true); // open: the next part hides the ends
  if (flat !== 1) g.scale(1, 1, flat);
  _mid.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  g.applyMatrix4(_mat.compose(_mid, _quat.setFromUnitVectors(_y, _d.normalize()), _one));
  return paint(g, part);
}

function blob(x, y, z, rx, ry, rz, part, w = 6, h = 4) {
  return paint(new THREE.SphereGeometry(1, lite ? w - 1 : w, lite ? h - 1 : h).scale(rx, ry, rz).translate(x, y, z), part);
}

/** Head with a cap of hair, neck, at the top of a trunk ending at (x, y, z). */
function headAndNeck(parts, x, y, z, lean) {
  parts.push(limb([x, y - 0.03, z], [x, y + 0.09, z + lean * 0.4], 0.05, 0.045, SKIN, 5));
  const hy = y + 0.19;
  const hz = z + lean;
  parts.push(blob(x, hy, hz, 0.088, 0.108, 0.098, SKIN));
  parts.push(blob(x, hy + 0.022, hz - 0.026, 0.094, 0.104, 0.098, DARK)); // hair: behind and above the face
}

function arm(parts, shoulder, elbow, wrist) {
  parts.push(limb(shoulder, elbow, 0.052, 0.042, TOP, 5));
  parts.push(limb(elbow, wrist, 0.04, 0.03, SKIN, 4));
  if (!lite) parts.push(blob(wrist[0], wrist[1], wrist[2], 0.035, 0.045, 0.035, SKIN, 4, 2));
}

/** A spectator sitting on a bench, facing -Z (the court), forearms on the thighs. Origin: the seat. */
function seated() {
  const parts = [];
  parts.push(limb([0, 0.04, -0.02], [0, 0.5, -0.07], 0.15, 0.185, TOP, 7, 0.62));
  if (!lite) parts.push(blob(0, 0.5, -0.07, 0.185, 0.07, 0.115, TOP, 7, 3));
  headAndNeck(parts, 0, 0.55, -0.08, -0.02);
  for (const s of [-1, 1]) {
    arm(parts, [s * 0.2, 0.49, -0.07], [s * 0.225, 0.25, -0.14], [s * 0.12, 0.17, -0.36]);
    parts.push(limb([s * 0.09, 0.07, -0.04], [s * 0.105, 0.1, -0.44], 0.085, 0.06, LEGS, 5));
    parts.push(limb([s * 0.105, 0.1, -0.44], [s * 0.105, -0.3, -0.47], 0.058, 0.042, LEGS, 4));
  }
  return mergeGeometries(parts);
}

/**
 * Somebody standing, facing +Z, weight on one leg. Origin between the feet.
 * @param {boolean} folded arms folded on the chest instead of hanging
 */
function standing(folded) {
  const parts = [];
  const sway = 0.025; // the pelvis sits over the standing leg
  parts.push(limb([sway, 0.86, 0], [sway, 1.02, 0], 0.155, 0.15, LEGS, 7, 0.64));
  parts.push(limb([sway, 1.0, 0], [0.005, 1.42, -0.01], 0.14, 0.185, TOP, 7, 0.6));
  if (!lite) parts.push(blob(0.005, 1.42, -0.01, 0.185, 0.07, 0.112, TOP, 7, 3));
  headAndNeck(parts, 0.005, 1.47, -0.01, 0.012);
  // standing leg (its +X side), free leg a little forward
  parts.push(limb([sway + 0.085, 0.9, 0], [0.1, 0.5, 0.0], 0.088, 0.062, LEGS, 5));
  parts.push(limb([0.1, 0.5, 0.0], [0.1, 0.07, -0.02], 0.06, 0.042, LEGS, 4));
  parts.push(limb([sway - 0.085, 0.9, 0], [-0.1, 0.5, 0.06], 0.088, 0.062, LEGS, 5));
  parts.push(limb([-0.1, 0.5, 0.06], [-0.12, 0.07, 0.03], 0.06, 0.042, LEGS, 4));
  parts.push(paint(new THREE.BoxGeometry(0.09, 0.07, 0.25).translate(0.1, 0.035, 0.04), DARK));
  parts.push(paint(new THREE.BoxGeometry(0.09, 0.07, 0.25).translate(-0.125, 0.035, 0.09), DARK));
  if (folded) {
    arm(parts, [0.205, 1.4, -0.01], [0.215, 1.14, 0.07], [-0.03, 1.17, 0.17]);
    arm(parts, [-0.195, 1.4, -0.01], [-0.205, 1.13, 0.07], [0.05, 1.2, 0.165]);
  } else {
    arm(parts, [0.205, 1.4, -0.01], [0.245, 1.12, -0.02], [0.235, 0.88, 0.05]);
    arm(parts, [-0.195, 1.4, -0.01], [-0.235, 1.13, -0.01], [-0.2, 0.9, 0.09]);
  }
  return mergeGeometries(parts);
}

const CROWD_COLOR = /* glsl */`
#include <color_vertex>
	#if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
		vColor.rgb = color.r * instanceColor.rgb + color.g * aSkin + color.b * aLegs + ( 1.0 - color.r - color.g - color.b ) * vec3( 0.022, 0.018, 0.016 );
	#endif`;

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
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    for (const anchor of ['#include <begin_vertex>', '#include <color_vertex>']) {
      if (!shader.vertexShader.includes(anchor)) throw new Error(`crowd: ${anchor} anchor not found`);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CROWD_PARS}\nattribute vec3 aSkin;\nattribute vec3 aLegs;`)
      .replace('#include <color_vertex>', CROWD_COLOR)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${CROWD_MAIN}`);
  };
  material.customProgramCacheKey = () => 'muc-crowd-2';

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
  lite = pipeline.quality === 'low';
  // one standing pose only on the low tier: a second one would cost a draw call
  const nFolded = lite ? 0 : Math.floor(nStanding / 3);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const c2 = new THREE.Color();
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  /** An instanced mesh of `count` figures with their three colours. */
  const make = (geometry, count) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const skin = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const legs = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute('aSkin', skin);
    geometry.setAttribute('aLegs', legs);
    mesh.userData.dress = (i, grey, dark) => {
      // clothes are never as loud as the kits: the crowd is a backdrop
      mesh.setColorAt(i, c.set(pick(SHIRTS)).lerp(c2.set(0x77726b), grey).multiplyScalar(dark));
      c.set(pick(SKINS));
      skin.setXYZ(i, c.r, c.g, c.b);
      c.set(pick(TROUSERS)).multiplyScalar(dark);
      legs.setXYZ(i, c.r, c.g, c.b);
    };
    return mesh;
  };

  const seatedMesh = make(seated(), nSeated);
  for (let i = 0; i < nSeated; i++) {
    const s = seats[i];
    const k = 0.9 + rnd() * 0.2;
    q.setFromEuler(e.set(0, (rnd() - 0.5) * 0.5, 0));
    seatedMesh.setMatrixAt(i, m.compose(p.set(s.x, s.y - 0.02, s.z), q, one.set(k, k, k)));
    seatedMesh.userData.dress(i, 0.38, 1);
  }
  // Standing people come in small groups: some at the rail behind the boards, some strolling on the
  // promenade by the sea wall. They watch the court.
  const loose = make(standing(false), nStanding - nFolded);
  const folded = nFolded ? make(standing(true), nFolded) : null;
  const counts = [0, 0];
  for (let i = 0; i < nStanding; i++) {
    const cluster = Math.floor(i / 3);
    const far = cluster % 2 === 1;
    const x = (far ? -40 : -19) + ((cluster * 7.3) % (far ? 80 : 38)) + (i % 3) * 0.62 + rnd() * 0.2;
    const z = far ? -33.2 - rnd() * 1.2 : -13.9 - rnd() * 0.9;
    const k = 0.9 + rnd() * 0.14;
    const toFolded = i % 3 === 1 && counts[1] < nFolded;
    const mesh = toFolded ? folded : loose;
    const index = counts[toFolded ? 1 : 0]++;
    if (index >= mesh.count) continue;
    q.setFromEuler(e.set(0, (rnd() - 0.5) * 0.9, 0));
    mesh.setMatrixAt(index, m.compose(p.set(x, far ? -0.31 : -0.02, z), q, one.set(k * (0.94 + rnd() * 0.12), k, k)));
    mesh.userData.dress(index, 0.5, 0.62);
  }
  loose.count = counts[0];
  if (folded) folded.count = counts[1];
  const meshes = folded ? [seatedMesh, loose, folded] : [seatedMesh, loose];
  for (const mesh of meshes) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  loose.castShadow = true;
  if (folded) folded.castShadow = true;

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
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.dispose(); }
      material.dispose();
    },
  };
}
