// Materials of the athletes. Shader patches depend on exact r188 chunk names: they are applied in
// one place and fail loudly if an anchor is missing.
import * as THREE from 'three';

function patch(source, anchor, replacement, what) {
  if (!source.includes(anchor)) throw new Error(`athlete material: shader anchor not found (${what})`);
  return source.replace(anchor, replacement);
}

// Cells of the hair grain per unit of the skin atlas (about 1.8 mm and 0.7 mm on the head).
const GRAIN = [300, 780];

/** Scalp colours are stored relative to the skin colour, divided by this. */
export const SCALP_RATIO_MAX = 4;

/**
 * Skin: vertex colours carry the individual skin tone (eyes stay white); the `scalp` attribute and
 * the scalp mask texture colour the scalp (stubble, cropped hair, hair roots) and make it matt; the
 * diffuse term wraps a little past the terminator with a warm tint (cheap subsurface look); eyes are
 * glossy.
 * @param {THREE.Texture} map skin atlas
 * @param {THREE.Texture} scalpMap where the scalp is, in the layout of the skin atlas
 * @param {number[]} eyeRect [u0, v0, u1, v1] of the eye texture in the atlas
 * @param {string} quality
 */
export function createSkinMaterial(map, scalpMap, eyeRect, quality) {
  const low = quality === 'low';
  const mat = low
    ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
    : new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.56, metalness: 0 });
  const rect = new THREE.Vector4(eyeRect[0], eyeRect[1], eyeRect[2], eyeRect[3]);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uEyeRect = { value: rect };
    shader.uniforms.uScalpMap = { value: scalpMap };
    let v = shader.vertexShader;
    v = patch(v, '#include <color_pars_vertex>', '#include <color_pars_vertex>\nattribute vec4 scalp;\nvarying vec4 vScalp;', 'vertex pars');
    v = patch(v, '#include <color_vertex>', '#include <color_vertex>\n  vScalp = scalp;', 'vertex colour');
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = patch(f, '#include <color_pars_fragment>', `#include <color_pars_fragment>
uniform sampler2D uScalpMap;
varying vec4 vScalp;
float athleteScalp = 0.0;
float athleteHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float athleteNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( athleteHash( i ), athleteHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( athleteHash( i + vec2( 0.0, 1.0 ) ), athleteHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`, 'fragment pars');
    f = patch(f, '#include <color_fragment>', `#include <color_fragment>
#ifdef USE_MAP
  // The mask is a smooth ramp across the hairline. Cropped hair is a field of tiny curls: noise of
  // their size breaks up the hairline and grains the scalp. It fades out before a grain gets
  // smaller than a pixel, so that nothing shimmers at a distance.
  float scalpField = texture2D( uScalpMap, vMapUv ).r;
  float scalpPx = max( fwidth( vMapUv.x ), fwidth( vMapUv.y ) );
  float scalpGrain = ${low ? '0.0' : `( athleteNoise( vMapUv * ${GRAIN[0].toFixed(1)} ) - 0.5 ) * clamp( 1.5 - scalpPx * ${GRAIN[0].toFixed(1)}, 0.0, 1.0 )
    + ( athleteNoise( vMapUv * ${GRAIN[1].toFixed(1)} ) - 0.5 ) * 0.7 * clamp( 1.5 - scalpPx * ${GRAIN[1].toFixed(1)}, 0.0, 1.0 )`};
  athleteScalp = smoothstep( 0.24, 0.76, scalpField + scalpGrain * 0.30 ) * vScalp.a;
  diffuseColor.rgb *= mix( vec3( 1.0 ), vScalp.rgb * ${SCALP_RATIO_MAX.toFixed(1)}, clamp( athleteScalp * ( 1.0 + scalpGrain * 0.30 ), 0.0, 1.0 ) );
#endif`, 'colour');
    if (!low) {
      f = patch(f, '#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
uniform vec4 uEyeRect;
float athleteSkinMask = 1.0;
void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float ndl = dot( geometryNormal, directLight.direction );
  float wrap = clamp( ( ndl + 0.42 ) / 1.42, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 );
  reflectedLight.directDiffuse += athleteSkinMask * directLight.color * material.diffuseColor * vec3( 1.0, 0.36, 0.22 ) * ( wrap * 0.75 * RECIPROCAL_PI );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Skin`, 'lights pars');
      f = patch(f, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef USE_MAP
  vec2 eyeUv = step( uEyeRect.xy, vMapUv ) * step( vMapUv, uEyeRect.zw );
  float inEye = eyeUv.x * eyeUv.y;
  // Glossy eyes; cropped hair is matt, not a shiny skull.
  roughnessFactor = mix( mix( roughnessFactor, 0.97, athleteScalp ), 0.16, inEye );
  athleteSkinMask = ( 1.0 - inEye ) * ( 1.0 - athleteScalp );
#endif`, 'roughness');
    }
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `athlete-skin-4-${low ? 'low' : 'std'}`;
  return mat;
}

/** Cloth and shoes: one atlas per team. Double sided so that hems show an inside. */
export function createKitMaterial(map, quality) {
  if (quality === 'low') return new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide });
  return new THREE.MeshStandardMaterial({ map, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
}

/** Hair, eyebrows, eyelashes: alpha-tested cards tinted by vertex colours. */
export function createHairMaterial(map, quality) {
  const common = { map, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide };
  if (quality === 'low') return new THREE.MeshLambertMaterial(common);
  const mat = new THREE.MeshStandardMaterial({ ...common, roughness: 0.62, metalness: 0 });
  mat.alphaToCoverage = quality === 'high' || quality === 'ultra';
  return mat;
}
