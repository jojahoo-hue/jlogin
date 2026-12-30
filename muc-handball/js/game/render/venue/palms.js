// Coconut palms moving in the trade wind: one geometry, instanced, wind in the vertex shader
// (also in the shadow pass, so the frond shadows on the floor move with the crowns).
import * as THREE from 'three';
import { canvasTexture, makeRandom } from './shared.js';

/** [x, z, height scale, heading of the lean (radians)] ; the first ones shade the sunlit part of the court. */
export const PALM_SPOTS = [
  [31, -21.5, 1.0, 0.25], [39, -25, 1.12, -0.2], [25.5, -27.5, 0.92, 0.5], [-8, -24.5, 0.86, 0.1], [-27, -27, 1.02, -0.35],
  [45, -18.5, 0.95, 0.6], [11, -28.5, 0.82, 0.3], [-41, -22, 1.08, 0.15], [34, -31, 1.05, -0.05], [-18, -30, 0.9, 0.45],
  [41, 6, 1.0, -0.3], [-44, 3, 0.94, 0.2], [52, -27, 0.88, 0.1], [-56, -30, 1.1, -0.15], [20, -32, 0.98, 0.35], [47, 19, 1.06, 0.05],
];

export const PALM_TRUNK = 8.4;
const SPOTS = PALM_SPOTS;
const TRUNK = PALM_TRUNK;

function palmGeometry() {
  const rnd = makeRandom(11);
  const P = [];
  const N = [];
  const UV = [];
  const C = [];
  const F = [];
  const push = (p, n, u, v, c, f) => { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); UV.push(u, v); C.push(c[0], c[1], c[2]); F.push(f); };
  const quad = (a, b, c, d) => { for (const v of [a, b, c, a, c, d]) push(...v); };
  // trunk: a leaning, tapering tube with growth rings
  const axis = (t) => [1.7 * t * t, TRUNK * t, 0.25 * Math.sin(t * 2.2)];
  const rings = 11;
  const sides = 7;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const v = [];
      for (const [di, dj] of [[0, 0], [0, 1], [1, 1], [1, 0]]) {
        const t = (i + di) / rings;
        const a = (j + dj) / sides * Math.PI * 2;
        const c = axis(t);
        const r = 0.2 - 0.085 * t + (t < 0.08 ? 0.08 * (1 - t / 0.08) : 0);
        const shade = (i + di) % 2 ? 0.34 : 0.27;
        v.push([[c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r], [Math.cos(a), 0.1, Math.sin(a)], 0.02, 0.5, [shade * 1.25, shade * 1.1, shade * 0.9], 0.3 * t * t]);
      }
      quad(v[0], v[3], v[2], v[1]);
    }
  }
  // fronds: two leaflet strips on each side of a drooping rachis
  const top = axis(1);
  const count = 17;
  for (let k = 0; k < count; k++) {
    const az = k / count * Math.PI * 2 + rnd() * 0.5;
    const young = (k * 7) % count / count; // 0 = old hanging frond, 1 = young upright one
    let elev = -0.55 + 1.6 * young + (rnd() - 0.5) * 0.2;
    const len = 3.4 + rnd() * 1.1 - young * 0.5;
    const droop = 1.25 - 0.4 * young;
    const hx = Math.cos(az);
    const hz = Math.sin(az);
    const green = [0.16 + 0.16 * (1 - young) + rnd() * 0.04, 0.33 + 0.06 * young, 0.07];
    const segs = 6;
    let p = [top[0], top[1] - 0.1, top[2]];
    let prev = null;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const e = elev - droop * Math.pow(t, 1.6);
      const dir = [hx * Math.cos(e), Math.sin(e), hz * Math.cos(e)];
      const w = 0.62 * Math.pow(Math.sin(Math.PI * (0.06 + 0.94 * t)), 0.55) * (1 - 0.25 * t);
      const side = [-hz, 0, hx];
      const upv = [-hx * Math.sin(e), Math.cos(e), -hz * Math.sin(e)];
      const ring = [];
      for (const sgn of [-1, 1]) {
        ring.push([[p[0] + side[0] * w * sgn - upv[0] * w * 0.42, p[1] - upv[1] * w * 0.42, p[2] + side[2] * w * sgn - upv[2] * w * 0.42], upv, t, sgn < 0 ? 0 : 1, green, 0.38 + 0.62 * t]);
      }
      const mid = [[p[0], p[1], p[2]], upv, t, 0.5, green, 0.38 + 0.62 * t];
      const cur = [ring[0], mid, ring[1]];
      if (prev) { quad(prev[0], prev[1], cur[1], cur[0]); quad(prev[1], prev[2], cur[2], cur[1]); }
      prev = cur;
      const step = len / segs;
      p = [p[0] + dir[0] * step, p[1] + dir[1] * step, p[2] + dir[2] * step];
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.setAttribute('aFlex', new THREE.BufferAttribute(new Float32Array(F), 1));
  return g;
}

const WIND_PARS = /* glsl */`
attribute float aFlex;
uniform float uWindTime;`;
const WIND_MAIN = /* glsl */`
{
	#ifdef USE_INSTANCING
		float ph_ = instanceMatrix[ 3 ].x * 0.37 + instanceMatrix[ 3 ].z * 0.21;
	#else
		float ph_ = 0.0;
	#endif
	float f2_ = aFlex * aFlex;
	transformed.x += f2_ * ( 0.16 + 0.17 * sin( uWindTime * 1.1 + ph_ ) + 0.06 * sin( uWindTime * 2.7 + ph_ * 3.0 + position.y ) );
	transformed.z += f2_ * 0.09 * sin( uWindTime * 0.8 + ph_ * 2.0 );
	transformed.y += f2_ * aFlex * 0.13 * sin( uWindTime * 3.3 + ph_ * 5.0 + position.x * 2.0 + position.z * 2.0 );
}`;

/**
 * @param {object} pipeline
 * @returns {{ group: THREE.Group, update: (dt: number, time: number) => void, dispose: () => void }}
 */
export function createPalms(pipeline) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'palms';
  const rnd = makeRandom(3);
  const leaf = canvasTexture(256, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.fillRect(0, h / 2 - 2, w, 4);
    for (let i = 0; i < 46; i++) { // leaflets
      const x = 4 + i / 46 * (w - 10);
      for (const sgn of [-1, 1]) {
        g.beginPath();
        g.moveTo(x - 2.6, h / 2);
        g.lineTo(x + 2.6, h / 2);
        g.lineTo(x + 9 + rnd() * 5, h / 2 + sgn * (h / 2 - 1));
        g.closePath();
        g.fill();
      }
    }
  }, { data: true, anisotropy: tier.anisotropy });
  const time = { value: 0 };
  const wind = (material) => {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = time;
      if (!shader.vertexShader.includes('#include <begin_vertex>')) throw new Error('palms: begin_vertex anchor not found');
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${WIND_PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_MAIN}`);
    };
    material.customProgramCacheKey = () => `muc-palm-${material.type}`;
    return material;
  };
  const material = wind(new THREE.MeshStandardMaterial({ vertexColors: true, alphaMap: leaf, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75 }));
  const depth = wind(new THREE.MeshDepthMaterial({ alphaMap: leaf, alphaTest: 0.4, side: THREE.DoubleSide }));
  const geometry = palmGeometry();
  const count = Math.min(tier.palms, SPOTS.length);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.customDepthMaterial = depth;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (let i = 0; i < count; i++) {
    const [x, z, s, yaw] = SPOTS[i];
    q.setFromEuler(e.set(0, yaw, 0));
    m.compose(new THREE.Vector3(x, -0.36, z), q, new THREE.Vector3(s, s * (0.94 + rnd() * 0.12), s));
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  group.add(mesh);
  return {
    group,
    update(dt, t) { time.value = t; },
    dispose() { geometry.dispose(); material.dispose(); depth.dispose(); leaf.dispose(); },
  };
}
