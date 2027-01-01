// The light of the place on the athletes. A venue describes it in `scene.userData.athleteLight`
// (see render/venue/playerlight.js): how much of the scene's own ambient the athletes keep, a few
// wide coloured lobes (sky through the open sides, the stand), and the bounce of the floor with a
// map of where the floor is in the sun. Every athlete material shares the uniforms below; without
// a rig (the studio viewer) they are neutral and the materials behave as stock three.js ones.
import * as THREE from 'three';

const LOBES = 4;

const uniforms = {
  uAthDir: { value: Array.from({ length: LOBES }, () => new THREE.Vector3(0, 1, 0)) },
  uAthCol: { value: Array.from({ length: LOBES }, () => new THREE.Color(0, 0, 0)) },
  uAthFloor: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] },
  uAthEnv: { value: new THREE.Vector4(1, 1, 0, 0) }, // x: scene indirect diffuse kept, y: indirect specular kept, z: 1 when a rig is installed
  uAthBounce: { value: null },
  uAthBounds: { value: new THREE.Vector4(0, 0, 0.5, 0.5) },
};
let current;

/** `material.onBeforeRender`: takes the rig of the scene being drawn (cheap: one comparison per draw). */
export function syncPlaceLight(renderer, scene) {
  const rig = scene.userData.athleteLight || null;
  if (rig === current) return;
  current = rig;
  for (let i = 0; i < LOBES; i++) {
    const lobe = rig && rig.lobes[i];
    uniforms.uAthCol.value[i].setRGB(0, 0, 0);
    if (lobe) { uniforms.uAthDir.value[i].copy(lobe.dir); uniforms.uAthCol.value[i].copy(lobe.color); }
  }
  uniforms.uAthFloor.value[0].setRGB(0, 0, 0);
  uniforms.uAthFloor.value[1].setRGB(0, 0, 0);
  uniforms.uAthEnv.value.set(1, 1, 0, 0);
  uniforms.uAthBounce.value = null;
  if (rig) {
    uniforms.uAthFloor.value[0].copy(rig.floorShade);
    uniforms.uAthFloor.value[1].copy(rig.floorSun);
    uniforms.uAthEnv.value.set(rig.env, rig.envSpecular, 1, 0);
    uniforms.uAthBounce.value = rig.bounceMap;
    uniforms.uAthBounds.value.copy(rig.bounds);
  }
}

const PARS = /* glsl */`
uniform vec3 uAthDir[ ${LOBES} ];
uniform vec3 uAthCol[ ${LOBES} ];
uniform vec3 uAthFloor[ 2 ];
uniform vec4 uAthEnv;
uniform sampler2D uAthBounce;
uniform vec4 uAthBounds;
// World-space normal and position of the fragment, and how much of the floor around it is in the sun.
vec3 athleteWorldN = vec3( 0.0, 1.0, 0.0 );
vec3 athleteWorldP = vec3( 0.0 );
float athleteFloorSun = 0.0;
// Irradiance of the place on a surface of world normal n: wide lobes (a surface turned away from a
// lobe still gets a little of it, as from a large soft source), and the floor from below, stronger
// near the floor.
vec3 athletePlaceLight( const in vec3 n, const in float soft ) {
  vec3 e = vec3( 0.0 );
  for ( int i = 0; i < ${LOBES}; i ++ ) {
    float w = clamp( ( dot( n, uAthDir[ i ] ) + soft ) / ( 1.0 + soft ), 0.0, 1.0 );
    e += uAthCol[ i ] * ( w * w );
  }
  float down = 0.5 - 0.5 * n.y;
  float reach = 1.0 / ( 1.0 + 0.3 * max( athleteWorldP.y, 0.0 ) );
  e += ( uAthFloor[ 0 ] + uAthFloor[ 1 ] * athleteFloorSun ) * ( down * ( 0.35 + 0.65 * down ) * reach );
  return e;
}`;

const MAPS = /* glsl */`#include <lights_fragment_maps>
  athleteWorldN = inverseTransformDirection( geometryNormal, viewMatrix );
  athleteWorldP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
  athleteFloorSun = texture2D( uAthBounce, athleteWorldP.xz * uAthBounds.xy + uAthBounds.zw ).r * uAthEnv.z;
  #if defined( RE_IndirectDiffuse )
    irradiance = irradiance * uAthEnv.x + athletePlaceLight( athleteWorldN, ATHLETE_SOFT );
  #endif
  #if defined( RE_IndirectSpecular )
    radiance *= uAthEnv.y;
  #endif`;

/**
 * Patches a lit three.js material shader (Lambert or Standard) inside `onBeforeCompile`.
 * @param {object} shader
 * @param {number} [soft] wrap of the lobes: 0.6 for cloth and hair, more for skin (light scatters inside it)
 */
export function applyPlaceLight(shader, soft = 0.6) {
  Object.assign(shader.uniforms, uniforms);
  let f = shader.fragmentShader;
  for (const anchor of ['#include <common>', '#include <lights_fragment_maps>']) {
    if (!f.includes(anchor)) throw new Error(`athlete material: shader anchor not found (${anchor})`);
  }
  f = f.replace('#include <common>', `#include <common>${PARS}`);
  f = f.replace('#include <lights_fragment_maps>', MAPS.replace('ATHLETE_SOFT', soft.toFixed(2)));
  shader.fragmentShader = f;
}

/** Version of the patch, for `customProgramCacheKey`. */
export const PLACE_LIGHT_KEY = 'pl1';
