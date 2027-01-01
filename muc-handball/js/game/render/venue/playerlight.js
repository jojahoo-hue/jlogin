// The light of the place as the players receive it. The scene's own ambient (captured environment
// + hemisphere) is almost the same in every direction and as warm as the sun: bodies lit by it alone
// render as flat cut-outs. The athlete materials (athlete/body/materials.js) read this rig from
// `scene.userData.athleteLight` and replace most of that ambient with a few wide lobes that have a
// direction and a colour: cool sky through the open sea side and the east gable, pale light from
// the stand, and the warm bounce of the floor, stronger where the floor is in the sun.
import * as THREE from 'three';
import { SUN_DIR } from './shared.js';
import { ROOF, roofY } from './structure.js';

const MAP_W = 64;
const MAP_H = 32;
const HALF_X = 26;
const HALF_Z = 15;

/** True when the low sun reaches the floor at (x, z): nothing of the roof or of the west gable is in the way. */
function floorInSun(x, z) {
  const s = SUN_DIR;
  // roof sheet: a sloping rectangle
  for (let t = 18; t < 40; t += 0.25) {
    const px = x + s.x * t;
    const py = s.y * t;
    const pz = z + s.z * t;
    if (Math.abs(px) > ROOF.halfX + 0.6 || pz < ROOF.zFront - 0.4 || pz > ROOF.zBack + 0.4) continue;
    if (py >= roofY(pz)) return false;
  }
  // slats of the sun-side gable, from 4.7 m up to the roof (structure.js, `blocker`)
  const t = (ROOF.halfX + 0.3 - x) / s.x;
  const gy = s.y * t;
  const gz = z + s.z * t;
  if (gy > 4.7 && gy < roofY(gz) && gz > ROOF.colFront && gz < ROOF.colBack) return false;
  return true;
}

/** Share of sunlit floor around each point of the court, blurred over a few metres (what a body standing there receives from below). */
function bounceMap() {
  let a = new Float32Array(MAP_W * MAP_H);
  for (let j = 0; j < MAP_H; j++) {
    for (let i = 0; i < MAP_W; i++) {
      const x = ((i + 0.5) / MAP_W * 2 - 1) * HALF_X;
      const z = ((j + 0.5) / MAP_H * 2 - 1) * HALF_Z;
      // outside the sports floor there is pale concrete, then lawn: less light comes back
      const onFloor = Math.abs(x) < 23.5 && Math.abs(z) < 12.5 ? 1 : 0.45;
      a[j * MAP_W + i] = floorInSun(x, z) ? onFloor : 0;
    }
  }
  for (let pass = 0; pass < 3; pass++) { // box blur, radius 2 cells (about 1.7 m), three times
    const b = new Float32Array(a.length);
    for (let j = 0; j < MAP_H; j++) {
      for (let i = 0; i < MAP_W; i++) {
        let sum = 0;
        let n = 0;
        for (let dj = -2; dj <= 2; dj++) {
          for (let di = -2; di <= 2; di++) {
            const jj = Math.min(MAP_H - 1, Math.max(0, j + dj));
            const ii = Math.min(MAP_W - 1, Math.max(0, i + di));
            sum += a[jj * MAP_W + ii];
            n++;
          }
        }
        b[j * MAP_W + i] = sum / n;
      }
    }
    a = b;
  }
  const data = new Uint8Array(MAP_W * MAP_H * 4);
  for (let k = 0; k < a.length; k++) {
    const v = Math.round(Math.min(1, a[k]) * 255);
    data[k * 4] = data[k * 4 + 1] = data[k * 4 + 2] = v;
    data[k * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, MAP_W, MAP_H, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
const rgb = (r, g, b) => new THREE.Color(r, g, b); // scene-referred linear irradiance

/**
 * Installs the rig on the scene of the pipeline.
 * @param {object} pipeline
 * @returns {{ rig: object, dispose: () => void }}
 */
export function createPlayerLight(pipeline) {
  const { scene } = pipeline;
  const map = bounceMap();
  const rig = {
    /** Scale of the scene's own indirect diffuse and specular light on the athletes. */
    env: 0.34,
    envSpecular: 1.0,
    /** Wide lobes: irradiance `color` arrives around `dir`; a surface turned away gets little of it. */
    lobes: [
      { dir: dir(-1, 0.5, 0.6), color: rgb(1.05, 1.2, 1.5) }, // evening sky of the east gable, opposite the sun: the fill
      { dir: dir(-0.25, 0.42, -1), color: rgb(1.15, 1.35, 1.75) }, // sea and sky through the open south side
      { dir: dir(0.3, 0.3, 1), color: rgb(0.5, 0.42, 0.36) }, // pale stand and terrace, camera side
      { dir: dir(0.8, 0.5, -0.3), color: rgb(1.2, 0.75, 0.45) }, // glowing sky around the sun
    ],
    /** Bounce of the floor where it is in the shade, and what the sun adds where it reaches the floor. */
    floorShade: rgb(0.55, 0.33, 0.19),
    floorSun: rgb(2.4, 1.0, 0.34),
    bounceMap: map,
    /** uv of the bounce map = xz * (bounds.x, bounds.y) + (bounds.z, bounds.w) */
    bounds: new THREE.Vector4(0.5 / HALF_X, 0.5 / HALF_Z, 0.5, 0.5),
    sun: SUN_DIR.clone(),
  };
  scene.userData.athleteLight = rig;
  return {
    rig,
    dispose() {
      if (scene.userData.athleteLight === rig) delete scene.userData.athleteLight;
      map.dispose();
    },
  };
}
