// Sky, sun, fill light, court-fitted sun shadow and captured environment lighting.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { LAYER_REFLECT, SUN_DIR } from './shared.js';

/** Scene-referred colour and intensity of the low sun (tuned together with the sky and the exposure). */
const SUN_COLOR = 0xffb872;
const SKY_SUN_ELEVATION = 8.5; // degrees
const SUN_INTENSITY = 15;

const SKY_STOCK_OUT = 'gl_FragColor = vec4( texColor, 1.0 );';
// The stock sky reaches 20 units near the sun and 40000+ on the disc (overflows half-float targets).
// Compress it into 0..5 and draw our own bounded sun: a small disc and two halos.
const SKY_OUT = /* glsl */`
	texColor = texColor / ( 1.0 + max( texColor.r, max( texColor.g, texColor.b ) ) / 5.0 );
	float mu_ = max( dot( direction, uSunTrue ), 0.0 );
	vec3 glow_ = vec3( 1.0, 0.72, 0.42 ) * ( 46.0 * smoothstep( 0.99990, 0.99996, mu_ ) + 5.0 * pow( mu_, 900.0 ) + 0.55 * pow( mu_, 70.0 ) );
	texColor += glow_ * uSunGlow * smoothstep( - 0.01, 0.03, direction.y );
	gl_FragColor = vec4( texColor, 1.0 );`;

/**
 * Fits the orthographic shadow camera of a directional light to a world box seen from `dir`.
 * `along` (a world direction) becomes the horizontal axis of the shadow map; `reach` extends the
 * frustum towards the light so that tall or distant casters (roof, palms) are included.
 */
function fitShadow(light, boxMin, boxMax, dir, along, reach) {
  const center = boxMin.clone().add(boxMax).multiplyScalar(0.5);
  light.target.position.copy(center);
  light.position.copy(center).addScaledVector(dir, reach);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();
  const cam = light.shadow.camera;
  // three builds the shadow view with camera.up, so choose up perpendicular to `along` and to the light
  cam.up.copy(new THREE.Vector3().crossVectors(along, dir).normalize().negate());
  cam.position.copy(light.position);
  cam.lookAt(center);
  cam.updateMatrixWorld();
  const inv = cam.matrixWorld.clone().invert();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const p = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? boxMax.x : boxMin.x, i & 2 ? boxMax.y : boxMin.y, i & 4 ? boxMax.z : boxMin.z).applyMatrix4(inv);
    min.min(p);
    max.max(p);
  }
  cam.left = min.x - 0.3;
  cam.right = max.x + 0.3;
  cam.bottom = min.y - 0.3;
  cam.top = max.y + 0.3;
  cam.near = 1;
  cam.far = -min.z + 1;
  cam.updateProjectionMatrix();
}

/**
 * @param {object} pipeline
 * @returns {object} sky rig: { sky, sun, fill, update(time), captureEnvironment(hide), captureSkyEnvironment(), dispose() }
 */
export function createSkyRig(pipeline) {
  const { scene, renderer, tier } = pipeline;
  const sky = new Sky();
  sky.name = 'sky';
  sky.scale.setScalar(4000);
  if (!sky.material.fragmentShader.includes(SKY_STOCK_OUT)) throw new Error('sky: output line not found in the r188 Sky shader');
  sky.material.fragmentShader = sky.material.fragmentShader.replace(SKY_STOCK_OUT, SKY_OUT).replace('uniform float showSunDisc;', 'uniform float showSunDisc;\n\t\tuniform float uSunGlow;\n\t\tuniform vec3 uSunTrue;');
  const u = sky.material.uniforms;
  u.uSunGlow = { value: 1 };
  u.uSunTrue = { value: SUN_DIR.clone() };
  // The sky gradient is computed for a sun lower than the light (same azimuth): the horizon turns
  // gold as it does in the last hour of the day, while shadows keep the length of a 17 degree sun.
  const flat = Math.hypot(SUN_DIR.x, SUN_DIR.z);
  const low = THREE.MathUtils.degToRad(SKY_SUN_ELEVATION);
  u.sunPosition.value.set(SUN_DIR.x / flat * Math.cos(low), Math.sin(low), SUN_DIR.z / flat * Math.cos(low));
  u.showSunDisc.value = 0;
  u.rayleigh.value = 2.6;
  u.mieCoefficient.value = 0.016;
  u.mieDirectionalG.value = 0.82;
  u.cloudCoverage.value = 0.42;
  u.cloudDensity.value = 0.46;
  u.cloudElevation.value = 0.5;
  u.cloudScale.value = 0.00026;
  u.time.value = 40;
  scene.add(sky);

  const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
  sun.name = 'sun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(tier.shadow[0], tier.shadow[1]);
  sun.shadow.radius = tier.shadowRadius;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.layers.enable(LAYER_REFLECT);
  // r188 filters shadow casters with the layers of the camera being rendered unless the shadow camera
  // has a layer other than 0: without this, the reflection pass (LAYER_REFLECT only) would build a
  // shadow map without the roof.
  sun.shadow.camera.layers.enable(31);
  // the box that must receive correct shadows: the floor and whoever jumps above it
  fitShadow(sun, new THREE.Vector3(-23.6, 0, -12.6), new THREE.Vector3(23.6, 3.2, 14.2), SUN_DIR, new THREE.Vector3(1, 0, 0), 75);
  const sc = sun.shadow.camera;
  sun.userData.shadowTexel = [(sc.right - sc.left) / tier.shadow[0], (sc.top - sc.bottom) / tier.shadow[1]];
  scene.add(sun, sun.target);

  // Sky and sea light arriving sideways under the roof, and the warm bounce of the sunlit floor:
  // keeps the camera-facing side of the players readable.
  const fill = new THREE.HemisphereLight(0xc4d8ff, 0xb98f66, 0.6);
  fill.name = 'fill';
  fill.layers.enable(LAYER_REFLECT);
  scene.add(fill);

  // light bounced back from the pale stand and terrace on the camera side (no shadow)
  const bounce = new THREE.DirectionalLight(0xffe4c4, 0.75);
  bounce.name = 'bounce';
  bounce.position.set(-6, 9, 30);
  bounce.layers.enable(LAYER_REFLECT);
  scene.add(bounce);

  const pmrem = new THREE.PMREMGenerator(renderer);
  let environment = null;
  let skyEnvironment = null;
  let bakedSky = null;

  /** Low tier: freeze the sky into a cube map used as the background (no per-pixel clouds). */
  function bakeBackground() {
    const target = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
    const cubeCamera = new THREE.CubeCamera(1, 4500, target);
    const tmp = new THREE.Scene();
    tmp.add(sky);
    cubeCamera.update(renderer, tmp);
    scene.add(sky);
    sky.visible = false;
    scene.background = target.texture;
    bakedSky = target;
  }

  return {
    sky, sun, fill, bounce,
    /** Clouds drift slowly. */
    update(time) { if (sky.visible) u.time.value = 40 + time; },

    /** Environment of the sky alone (for the sea and anything outside the roof). */
    captureSkyEnvironment() {
      const tmp = new THREE.Scene();
      tmp.add(sky);
      u.uSunGlow.value = 0;
      skyEnvironment = pmrem.fromScene(tmp, 0, 1, 4500, { size: Math.min(128, tier.env) });
      u.uSunGlow.value = 1;
      scene.add(sky);
      return skyEnvironment.texture;
    },

    /**
     * Captures the lighting environment from inside the venue (so the roof matters) and installs it
     * as scene.environment. Objects in `hide` are left out. Call when the static venue is complete.
     */
    captureEnvironment(hide = []) {
      const was = hide.map((o) => o.visible);
      hide.forEach((o) => { o.visible = false; });
      const skyWas = sky.visible;
      const background = scene.background;
      sky.visible = true;
      scene.background = null;
      u.uSunGlow.value = 0;
      const previous = environment;
      scene.environment = null;
      renderer.shadowMap.needsUpdate = true;
      let target = pmrem.fromScene(scene, 0, 0.2, 4500, { size: tier.env, position: new THREE.Vector3(0, 1.6, 0) });
      { // second capture with the first as ambient: one bounce of sky light under the roof
        scene.environment = target.texture;
        const second = pmrem.fromScene(scene, 0, 0.2, 4500, { size: tier.env, position: new THREE.Vector3(0, 1.6, 0) });
        target.dispose();
        target = second;
      }
      u.uSunGlow.value = 1;
      sky.visible = skyWas;
      scene.background = background;
      hide.forEach((o, i) => { o.visible = was[i]; });
      if (previous) previous.dispose();
      environment = target;
      scene.environment = target.texture;
      scene.environmentIntensity = 1;
      const canBake = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
      if (!tier.liveSky && !bakedSky && canBake) bakeBackground();
    },

    dispose() {
      scene.remove(sky, sun, sun.target, fill, bounce);
      scene.environment = null;
      scene.background = null;
      if (environment) environment.dispose();
      if (skyEnvironment) skyEnvironment.dispose();
      if (bakedSky) bakedSky.dispose();
      pmrem.dispose();
      sun.dispose();
      sky.dispose();
    },
  };
}
