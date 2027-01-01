// The playing floor: varnished parquet, regulation markings drawn analytically in the fragment
// shader (always crisp, whatever the tier or the distance), planar reflection of the LAYER_REFLECT
// objects blurred by the length of the reflected ray, and soft contact shadows.
import * as THREE from 'three';
import { COURT } from '../../sim/contracts.js';
import { canvasTexture, makeRandom } from './shared.js';

/** Extent of the sports floor (court + run-off). */
export const FLOOR = Object.freeze({
  halfX: COURT.halfLength + COURT.runoffEnd,
  halfZ: COURT.halfWidth + COURT.runoffSide,
});

const MAX_CONTACTS = 96;
const WOOD_TILE = 3.6; // metres covered by one repetition of the parquet texture

function woodTexture(anisotropy) {
  const rnd = makeRandom(7);
  return canvasTexture(1024, 1024, (g, w, h) => {
    const rows = 40;
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rnd() * w * 0.4;
      while (x < w) {
        const len = w * (0.22 + rnd() * 0.4);
        const l = 60 + rnd() * 9;
        const hue = 30 + rnd() * 7;
        g.fillStyle = `hsl(${hue.toFixed(1)}, ${(50 + rnd() * 10).toFixed(0)}%, ${l.toFixed(1)}%)`;
        g.fillRect(Math.round(x), Math.round(r * rh), Math.ceil(len), Math.ceil(rh));
        g.fillStyle = 'rgba(70, 40, 15, 0.38)';
        g.fillRect(Math.round(x), Math.round(r * rh), 1.5, Math.ceil(rh));
        x += len;
      }
      g.fillStyle = 'rgba(70, 40, 15, 0.30)';
      g.fillRect(0, Math.round(r * rh), w, 1.2);
    }
    for (let i = 0; i < 2600; i++) { // grain streaks along the planks
      g.fillStyle = rnd() < 0.5 ? `rgba(90, 50, 20, ${(0.04 + rnd() * 0.07).toFixed(3)})` : `rgba(255, 235, 200, ${(0.03 + rnd() * 0.05).toFixed(3)})`;
      g.fillRect(rnd() * w, rnd() * h, 30 + rnd() * 220, 1);
    }
  }, { repeat: true, anisotropy });
}

const VERTEX_PARS = /* glsl */`
varying vec2 vCourt;
#ifdef USE_PLANAR
	uniform mat4 uPlanarMatrix;
	varying vec4 vPlanar;
#endif`;

const VERTEX_MAIN = /* glsl */`
{
	vec4 wp_ = modelMatrix * vec4( transformed, 1.0 );
	vCourt = wp_.xz;
	#ifdef USE_PLANAR
		vPlanar = uPlanarMatrix * wp_;
	#endif
}`;

/**
 * How much the varnish may add to the picture, in displayed units (scene value x exposure of the
 * look): no change below the knee, never more than the top.
 */
export const GLARE = Object.freeze({ knee: 0.3, top: 0.48 });

const FRAGMENT_PARS = /* glsl */`
varying vec2 vCourt;
uniform sampler2D uWood;
uniform sampler2D uContacts;
uniform vec3 uAreaColor;
uniform vec3 uRunoffColor;
uniform vec3 uLineColor;
uniform vec2 uFloorHalf;
uniform float uGloss;
uniform float uExposure;
uniform vec2 uGlare;
#ifdef USE_PLANAR
	uniform sampler2D uPlanar;
	uniform sampler2D uPlanarDepth;
	uniform vec2 uPlanarSize;
	uniform vec3 uPlanarInfo; // focal length in texels, near, far
	uniform float uPlanarOn;
	varying vec4 vPlanar;
#endif
float courtLines_ = 0.0;
float courtPaint_ = 0.0;
float courtStroke( float d, float halfWidth ) {
	float aa = max( fwidth( d ), 1e-4 );
	return 1.0 - smoothstep( halfWidth - aa, halfWidth + aa, abs( d ) );
}
float courtWithin( float v, float limit ) {
	float aa = max( fwidth( v ), 1e-4 );
	return 1.0 - smoothstep( limit - aa, limit + aa, v );
}`;

// Markings after the IHF rules of the game: every line is 5 cm wide and belongs to the area it
// bounds, the goal line between the posts is 8 cm, distances are measured from the rear edge of
// the goal line to the far edge of each line. The court is symmetric about both axes except for
// the substitution marks, which exist on the bench side (+Z) only.
const FRAGMENT_COLOR = /* glsl */`
{
	const float HL = ${COURT.halfLength.toFixed(3)};
	const float HW = ${COURT.halfWidth.toFixed(3)};
	const float LW = ${(COURT.lineWidth / 2).toFixed(4)};
	const float GH = ${COURT.goalHalfWidth.toFixed(3)};
	float u = HL - abs( vCourt.x ); // distance from the outer goal line
	float v = abs( vCourt.y );
	float r = v <= GH ? u : length( vec2( u, v - GH ) ); // distance from the goal mouth
	float inside = courtWithin( - u, 0.0 ) * courtWithin( v, HW );
	float lines = courtStroke( v - ( HW - LW ), LW ) * courtWithin( - u, 0.0 ); // side lines
	lines = max( lines, courtStroke( u - LW, LW ) * courtWithin( v, HW ) ); // outer goal lines
	lines = max( lines, courtStroke( u - ${(COURT.goalLineWidth / 2).toFixed(3)}, ${(COURT.goalLineWidth / 2).toFixed(3)} ) * courtWithin( v, GH ) ); // goal line
	lines = max( lines, courtStroke( vCourt.x, LW ) * courtWithin( v, HW ) ); // centre line
	lines = max( lines, courtStroke( r - ( ${COURT.areaRadius.toFixed(3)} - LW ), LW ) * inside ); // goal-area line
	float s = v <= GH ? v : GH + ${COURT.freeThrowRadius.toFixed(3)} * atan( v - GH, u );
	float dash = abs( fract( s / 0.30 ) - 0.5 ) * 0.30;
	float aaS = max( fwidth( s ), 1e-4 );
	lines = max( lines, courtStroke( r - ( ${COURT.freeThrowRadius.toFixed(3)} - LW ), LW ) * smoothstep( 0.075 - aaS, 0.075 + aaS, dash ) * inside ); // free-throw line
	lines = max( lines, courtStroke( u - ( ${COURT.sevenMetre.toFixed(3)} - LW ), LW ) * courtWithin( v, 0.5 ) ); // 7 m line
	lines = max( lines, courtStroke( u - ( ${COURT.gkLine.toFixed(3)} - LW ), LW ) * courtWithin( v, 0.075 ) ); // goalkeeper line
	lines = max( lines, courtStroke( abs( vCourt.x ) - 4.5, LW ) * courtWithin( abs( vCourt.y - HW ), 0.15 ) ); // substitution marks
	float area = courtWithin( r, ${COURT.areaRadius.toFixed(3)} ) * inside;
	float runoff = 1.0 - inside;
	vec2 wuv = vCourt / ${WOOD_TILE.toFixed(2)};
	vec3 wood = texture2D( uWood, wuv ).rgb;
	float low = texture2D( uWood, wuv * 0.173 + 0.31 ).g;
	wood *= 0.86 + 0.5 * low;
	float woodLuma = dot( wood, vec3( 0.3333 ) );
	vec3 paintTone = vec3( 0.80 + 0.55 * woodLuma );
	vec3 base = mix( wood, uAreaColor * paintTone, area );
	base = mix( base, uRunoffColor * paintTone, runoff );
	base = mix( base, uLineColor, lines );
	diffuseColor.rgb *= base;
	courtLines_ = lines;
	courtPaint_ = max( area, runoff );
}`;

const FRAGMENT_ROUGHNESS = /* glsl */`
roughnessFactor = mix( roughnessFactor, roughnessFactor + 0.07, courtPaint_ );
roughnessFactor = mix( roughnessFactor, roughnessFactor + 0.12, courtLines_ );`;

const FRAGMENT_REFLECTION = /* glsl */`
#ifdef USE_PLANAR
{
	vec2 puv = vPlanar.xy / vPlanar.w;
	float zf = max( vViewPosition.z, 0.01 );
	float zo = uPlanarInfo.y * uPlanarInfo.z / ( uPlanarInfo.z - texture2D( uPlanarDepth, puv ).x * ( uPlanarInfo.z - uPlanarInfo.y ) );
	float ray = max( zo - zf, 0.0 ) * length( vViewPosition ) / zf; // length of the reflected ray
	float blur = ( 0.03 + 2.2 * material.roughness * material.roughness ) * ray / max( zo, 0.1 ) * uPlanarInfo.x;
	float lod = clamp( log2( max( blur, 1.0 ) ), 0.0, 6.0 );
	vec2 o = 0.5 * exp2( lod ) / uPlanarSize;
	vec4 pr = 0.25 * (
		textureLod( uPlanar, puv + vec2( o.x, o.y ), lod ) + textureLod( uPlanar, puv + vec2( - o.x, o.y ), lod ) +
		textureLod( uPlanar, puv + vec2( o.x, - o.y ), lod ) + textureLod( uPlanar, puv + vec2( - o.x, - o.y ), lod ) );
	float fade = uPlanarOn * exp( - ray * 0.05 );
	radiance = radiance * ( 1.0 - pr.a * fade ) + min( pr.rgb, vec3( 40.0 ) ) * fade;
}
#endif
radiance = min( radiance * uGloss, vec3( 3.4 ) ); // a varnished sports floor under TV light reads glossier than F0 = 0.04`;

const FRAGMENT_CONTACTS = /* glsl */`
{
	float contact = texture2D( uContacts, vCourt / ( 2.0 * uFloorHalf ) + 0.5 ).r;
	reflectedLight.indirectDiffuse *= contact;
	reflectedLight.indirectSpecular *= mix( 1.0, contact, 0.8 );
	reflectedLight.directDiffuse *= mix( 1.0, contact, 0.55 );
	// The streak of the low sun on the varnish: bright and golden, but never a white hole that
	// swallows whoever stands in it (cameras behind the east goal look straight into it).
	reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 2.6, 2.1, 1.5 ) );
	// The clamp above bounds the light, not the picture: at the exposure of the court it is still
	// near white, and the mirror image of the sky around the sun, seen at a grazing angle, lays a
	// pale veil over the boards and the lines. What the varnish adds (highlight + mirror image) is
	// therefore bounded as the viewer sees it, after exposure: untouched below the knee, then eased
	// towards a ceiling, hue kept. The wood always shows through and whoever stands there reads.
	vec3 floorGloss_ = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
	float floorPeak_ = max( floorGloss_.r, max( floorGloss_.g, floorGloss_.b ) );
	float floorKnee_ = uGlare.x / uExposure;
	float floorRoom_ = max( uGlare.y - uGlare.x, 1e-3 ) / uExposure;
	if ( floorPeak_ > floorKnee_ ) {
		float floorKeep_ = ( floorKnee_ + floorRoom_ * ( 1.0 - exp( - ( floorPeak_ - floorKnee_ ) / floorRoom_ ) ) ) / floorPeak_;
		reflectedLight.directSpecular *= floorKeep_;
		reflectedLight.indirectSpecular *= floorKeep_;
	}
}`;

// Only a light that casts a shadow (the sun) may draw a highlight on the varnish. The other
// directional lights are fills that stand for wide pale surfaces (the stand, the terrace): as
// point sources their mirror image was a pale column across the floor for every camera that
// faces them, bright enough to swallow the players standing in it. They keep their diffuse part.
const LIGHTS_ANCHOR = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
const LIGHTS_CALL = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const LIGHTS_FLOOR_CALL = /* glsl */`#if ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		${LIGHTS_CALL}
		#else
		{
			vec3 floorSpecular_ = reflectedLight.directSpecular;
			${LIGHTS_CALL}
			reflectedLight.directSpecular = floorSpecular_;
		}
		#endif`;

/** The r188 chunk lights_fragment_begin with the fill lights' highlight removed (see above). */
export function floorLightsChunk(chunk = THREE.ShaderChunk.lights_fragment_begin) {
  const at = chunk.indexOf(LIGHTS_ANCHOR);
  const call = at < 0 ? -1 : chunk.indexOf(LIGHTS_CALL, at);
  const end = at < 0 ? -1 : chunk.indexOf('#pragma unroll_loop_end', at);
  if (at < 0 || call < 0 || end < call) throw new Error('court: directional light loop not found in three.js r188 (lights_fragment_begin)');
  return chunk.slice(0, call) + LIGHTS_FLOOR_CALL + chunk.slice(call + LIGHTS_CALL.length);
}

function patch(source, anchor, addition, where) {
  if (!source.includes(anchor)) throw new Error(`court: shader anchor not found in three.js r188: ${anchor}`);
  return source.replace(anchor, where === 'before' ? `${addition}\n${anchor}` : `${anchor}\n${addition}`);
}

/**
 * Builds the floor and the contact-shadow layer.
 * @param {object} pipeline
 * @returns {{ mesh: THREE.Mesh, setContacts: (data: Float32Array, count: number) => void, setReflection: (on: number) => void, dispose: () => void }}
 */
export function createCourt(pipeline) {
  const { tier, reflection } = pipeline;

  // ---- contact shadows: top-down multiply-blended blobs in a small target ----
  const contactTarget = new THREE.WebGLRenderTarget(1024, 512, { depthBuffer: false });
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  const contactData = new Float32Array(MAX_CONTACTS * 4);
  const contactAttr = new THREE.InstancedBufferAttribute(contactData, 4);
  contactAttr.setUsage(THREE.DynamicDrawUsage);
  quad.setAttribute('aContact', contactAttr);
  quad.instanceCount = 0;
  const contactMaterial = new THREE.ShaderMaterial({
    uniforms: { uFloorHalf: { value: new THREE.Vector2(FLOOR.halfX, FLOOR.halfZ) } },
    vertexShader: /* glsl */`
      attribute vec4 aContact; // x, z, radius, strength
      uniform vec2 uFloorHalf;
      varying vec3 vBlob;
      void main() {
        vBlob = vec3( position.xy, aContact.w );
        gl_Position = vec4( ( aContact.xy + position.xy * aContact.z * 2.2 ) / uFloorHalf, 0.0, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vBlob;
      void main() {
        float r2 = dot( vBlob.xy, vBlob.xy ) * 4.84;
        // a wide soft blob and a tight dark core: the core is what pins a foot to the floor
        float k = clamp( vBlob.z, 0.0, 1.0 ) * min( 0.72 * exp( - r2 * 1.6 ) + 0.5 * exp( - r2 * 9.0 ), 1.0 ) * ( 1.0 - smoothstep( 3.6, 4.84, r2 ) );
        gl_FragColor = vec4( vec3( 1.0 - k ), 1.0 );
      }`,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const contactMesh = new THREE.Mesh(quad, contactMaterial);
  contactMesh.frustumCulled = false;
  const contactScene = new THREE.Scene();
  contactScene.add(contactMesh);
  const contactCamera = new THREE.Camera();
  const white = new THREE.Color(1, 1, 1);
  const saved = new THREE.Color();
  let contactsDirty = true;
  const renderContacts = (renderer) => {
    if (!contactsDirty) return;
    contactsDirty = quad.instanceCount > 0; // after the last contact has gone, one more clear is enough
    renderer.getClearColor(saved);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(white, 1);
    renderer.setRenderTarget(contactTarget);
    renderer.clear();
    if (quad.instanceCount > 0) renderer.render(contactScene, contactCamera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(saved, alpha);
  };
  pipeline.prePasses.push(renderContacts);

  // ---- floor material ----
  const wood = woodTexture(tier.anisotropy);
  const uniforms = {
    uWood: { value: wood },
    uContacts: { value: contactTarget.texture },
    uAreaColor: { value: new THREE.Color('#1c7c82') },
    uRunoffColor: { value: new THREE.Color('#1a4c63') },
    uLineColor: { value: new THREE.Color('#f1efe6') },
    uFloorHalf: { value: new THREE.Vector2(FLOOR.halfX, FLOOR.halfZ) },
    uGloss: { value: 1.8 },
    uExposure: { value: 0.5 },
    uGlare: { value: new THREE.Vector2(GLARE.knee, GLARE.top) },
  };
  if (reflection) {
    Object.assign(uniforms, {
      uPlanar: { value: reflection.texture },
      uPlanarDepth: { value: reflection.depthTexture },
      uPlanarMatrix: { value: reflection.matrix },
      uPlanarSize: { value: reflection.size },
      uPlanarInfo: { value: new THREE.Vector3(300, 0.3, 5000) },
      uPlanarOn: reflection.strength,
    });
  }
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0 });
  if (reflection) material.defines = { USE_PLANAR: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(shader.vertexShader, '#include <common>', VERTEX_PARS);
    shader.vertexShader = patch(shader.vertexShader, '#include <begin_vertex>', VERTEX_MAIN);
    let fs = shader.fragmentShader;
    fs = patch(fs, '#include <common>', FRAGMENT_PARS);
    fs = patch(fs, '#include <map_fragment>', FRAGMENT_COLOR);
    fs = patch(fs, '#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS);
    if (!fs.includes('#include <lights_fragment_begin>')) throw new Error('court: shader anchor not found in three.js r188: #include <lights_fragment_begin>');
    fs = fs.replace('#include <lights_fragment_begin>', floorLightsChunk());
    fs = patch(fs, '#include <lights_fragment_maps>', FRAGMENT_REFLECTION);
    fs = patch(fs, '#include <aomap_fragment>', FRAGMENT_CONTACTS);
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => `muc-court-${reflection ? 'planar' : 'plain'}`;

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.halfX * 2, FLOOR.halfZ * 2).rotateX(-Math.PI / 2), material);
  mesh.name = 'court-floor';
  mesh.receiveShadow = true;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    uniforms.uExposure.value = Math.max(0.01, renderer.toneMappingExposure);
    if (reflection) uniforms.uPlanarInfo.value.set(0.5 * reflection.size.y * camera.projectionMatrix.elements[5], camera.near, camera.far);
  };

  return {
    mesh,
    /** @param {Float32Array} data [x, z, radius, strength] per contact @param {number} count */
    setContacts(data, count) {
      const n = Math.max(0, Math.min(MAX_CONTACTS, count | 0, data ? Math.floor(data.length / 4) : 0));
      if (n > 0) contactData.set(n * 4 === data.length ? data : data.subarray(0, n * 4));
      quad.instanceCount = n;
      contactAttr.needsUpdate = true;
      contactsDirty = true;
    },
    /** Reflection strength 0..1 (uniform only: usable by a frame-time governor). */
    setReflection(on) { if (reflection) reflection.strength.value = Math.min(1, Math.max(0, on)); },
    dispose() {
      const i = pipeline.prePasses.indexOf(renderContacts);
      if (i >= 0) pipeline.prePasses.splice(i, 1);
      contactTarget.dispose();
      quad.dispose();
      contactMaterial.dispose();
      wood.dispose();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
