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

// ---------------------------------------------------------------------------------------------
// Hair. One material for everything that is hair on an athlete (one draw call): the vertex
// attribute `hairFx` says how a vertex is read: x = level of its shell layer (0 root, 1 tip),
// y = extra thinning, z = mode / 8, w = size of the curls.
//   mode 0  card of the atlas (eyebrows, eyelashes)
//   mode 1  curls on the scalp: shells cut by the curl pattern and by the scalp mask of the skin
//   mode 2  curls of a free volume (bun, tail)
//   mode 3  combed strands on the scalp, cut by the scalp mask; mode 4 without the mask
//   mode 5  plait (cornrows, braids); mode 6 lock
// `hairUv` holds pattern coordinates (strands run along v). Curls need none: the pattern is
// projected from the rest position, along the main axis of the rest normal.
// ---------------------------------------------------------------------------------------------

const HAIR_VERT_PARS = /* glsl */`
attribute vec4 hairFx;
attribute vec2 hairUv;
varying vec4 vHairFx;
varying vec2 vHairUv;
varying vec3 vHairP;
varying vec3 vHairN;`;

const hairVert = (huvRange) => /* glsl */`
  vHairFx = hairFx;
  vHairUv = hairUv * ${huvRange.toFixed(1)};
  vHairP = position;
  vHairN = normal;`;

const hairFragPars = (mean) => /* glsl */`
uniform sampler2D uHairPattern;
uniform sampler2D uScalpMap;
varying vec4 vHairFx;
varying vec2 vHairUv;
varying vec3 vHairP;
varying vec3 vHairN;
float athleteHairKind = 0.0;
float athleteHairShift = 0.0;
float hairHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
// Coverage of a hair fragment (the cut is at 0.5) and its tone. texel: the atlas at uv.
float athleteHair( in vec4 texel, in vec2 uv, out vec3 tone ) {
  int mode = int( vHairFx.z * 7.96875 + 0.5 );
  athleteHairKind = float( mode );
  float h = vHairFx.x;
  // Every lookup happens before any branch (derivatives are undefined inside them).
  float scalp = texture2D( uScalpMap, uv ).r;
  vec4 lined = texture2D( uHairPattern, vHairUv );
  float s = mix( 9.0, 36.0, vHairFx.w );
  vec3 p = vHairP * s;
  vec3 dpx = dFdx( p );
  vec3 dpy = dFdy( p );
  vec3 an = abs( normalize( vHairN ) );
  an += ( hairHash( floor( vHairP.xy * 300.0 ) + floor( vHairP.z * 300.0 ) * 7.3 ) - 0.5 ) * 0.22;
  vec4 curl;
  if ( an.x > an.y && an.x > an.z ) curl = textureGrad( uHairPattern, p.zy, dpx.zy, dpy.zy );
  else if ( an.y > an.z ) curl = textureGrad( uHairPattern, p.xz, dpx.xz, dpy.xz );
  else curl = textureGrad( uHairPattern, p.xy, dpx.xy, dpy.xy );
  // Cards: the thinning narrows the painted shape (thinner eyebrows for some athletes).
  if ( mode == 0 ) { tone = texel.rgb; return texel.a - vHairFx.y * 0.8; }
  float thin = vHairFx.y + ( mode == 1 || mode == 3 ? ( 1.0 - scalp ) * 1.3 : 0.0 );
  if ( mode <= 2 ) {
    tone = vec3( ${mean.toFixed(3)} * ( 0.45 + 0.55 * h ) * ( 0.8 + 0.4 * curl.g ) );
    // The lowest layer is whole (no hole down to what lies under the hair); the tips are sparse.
    return clamp( 0.5 + ( curl.r - ( h - 0.14 ) * 1.1 - thin ) * 3.0, 0.0, 1.0 );
  }
  if ( mode <= 4 ) {
    athleteHairShift = ( lined.b - 0.5 ) * 0.18;
    tone = vec3( ${mean.toFixed(3)} * ( 0.8 + 0.4 * lined.b ) );
    return clamp( 0.5 + ( lined.b + 0.3 - h * 0.9 - thin ) * 3.0, 0.0, 1.0 );
  }
  athleteHairShift = ( lined.a - 0.5 ) * 0.2;
  tone = vec3( ${mean.toFixed(3)} ) * ( mode == 5 ? 0.30 + 1.0 * lined.a : ( 0.72 + 0.36 * lined.a ) * ( 0.8 + 0.4 * lined.g ) );
  return 1.0;
}`;

const HAIR_MAP_FRAGMENT = /* glsl */`
#ifdef USE_MAP
  vec3 hairTone;
  float hairCover = athleteHair( texture2D( map, vMapUv ), vMapUv, hairTone );
  diffuseColor.rgb *= hairTone;
  diffuseColor.a *= hairCover;
#endif`;

function patchHairBase(shader, uniforms, huvRange, mean) {
  Object.assign(shader.uniforms, uniforms);
  let v = shader.vertexShader;
  v = patch(v, '#include <uv_pars_vertex>', `#include <uv_pars_vertex>${HAIR_VERT_PARS}`, 'hair vertex pars');
  v = patch(v, '#include <uv_vertex>', `#include <uv_vertex>${hairVert(huvRange)}`, 'hair vertex');
  shader.vertexShader = v;
  let f = shader.fragmentShader;
  f = patch(f, '#include <map_pars_fragment>', `#include <map_pars_fragment>${hairFragPars(mean)}`, 'hair fragment pars');
  f = patch(f, '#include <map_fragment>', HAIR_MAP_FRAGMENT, 'hair map');
  shader.fragmentShader = f;
}

/**
 * Hair, eyebrows, eyelashes: alpha-tested shells, cards and tubes tinted by vertex colours.
 * @param {THREE.Texture} map atlas of the eyebrow and eyelash cards
 * @param {THREE.Texture} scalpMap scalp mask (layout of the skin atlas)
 * @param {THREE.Texture} pattern tiling hair pattern (hairtex.js)
 * @param {string} quality
 * @param {{huvRange?: number, meanLinear?: number}} [info] `hair` entry of the manifest
 * @returns {THREE.Material} its `userData.depthMaterial` must be the customDepthMaterial of the meshes
 */
export function createHairMaterial(map, scalpMap, pattern, quality, info = {}) {
  const huvRange = info.huvRange || 64;
  const mean = info.meanLinear || 0.2;
  const uniforms = { uHairPattern: { value: pattern }, uScalpMap: { value: scalpMap } };
  const common = { map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide };
  const low = quality === 'low';
  const mat = low ? new THREE.MeshLambertMaterial(common) : new THREE.MeshStandardMaterial({ ...common, roughness: 0.7, metalness: 0 });
  mat.alphaToCoverage = quality === 'high' || quality === 'ultra';
  mat.onBeforeCompile = (shader) => {
    patchHairBase(shader, uniforms, huvRange, mean);
    if (low) return;
    let f = shader.fragmentShader;
    // Combed and plaited hair shines along its strands: two shifted highlights (Kajiya-Kay).
    f = patch(f, '#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
vec3 athleteHairT = vec3( 0.0 );
void RE_Direct_Hair( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( athleteHairKind > 2.5 && athleteHairKind < 5.5 ) {
    vec3 hv = normalize( directLight.direction + geometryViewDir );
    vec3 t1 = normalize( athleteHairT + geometryNormal * ( athleteHairShift - 0.06 ) );
    vec3 t2 = normalize( athleteHairT + geometryNormal * ( athleteHairShift + 0.24 ) );
    float d1 = dot( t1, hv );
    float d2 = dot( t2, hv );
    float s1 = pow( sqrt( max( 0.0, 1.0 - d1 * d1 ) ), 80.0 );
    float s2 = pow( sqrt( max( 0.0, 1.0 - d2 * d2 ) ), 16.0 );
    float lit = clamp( dot( geometryNormal, directLight.direction ) * 0.75 + 0.25, 0.0, 1.0 );
    reflectedLight.directSpecular += directLight.color * lit * ( vec3( 0.04 ) * s1 + material.diffuseColor * 0.8 * s2 );
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair`, 'hair lights pars');
    f = patch(f, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = athleteHairKind < 0.5 ? 0.7 : ( athleteHairKind < 2.5 || athleteHairKind > 5.5 ? 0.86 : 0.62 );`, 'hair roughness');
    // Curls and locks scatter light: little mirror-like reflection.
    f = patch(f, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  {
    float hairGloss = athleteHairKind < 0.5 ? 0.5 : ( athleteHairKind < 2.5 || athleteHairKind > 5.5 ? 0.3 : 0.4 );
    material.specularColor *= hairGloss;
    material.specularColorBlended *= hairGloss;
    material.specularF90 *= hairGloss;
  }`, 'hair gloss');
    f = patch(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    vec3 hq0 = dFdx( - vViewPosition );
    vec3 hq1 = dFdy( - vViewPosition );
    vec2 hs0 = dFdx( vHairUv );
    vec2 hs1 = dFdy( vHairUv );
    vec3 hq1p = cross( hq1, normal );
    vec3 hq0p = cross( normal, hq0 );
    vec3 along = hq1p * hs0.y + hq0p * hs1.y;
    vec3 across = hq1p * hs0.x + hq0p * hs1.x;
    // The strands of a plait slant towards its middle.
    if ( athleteHairKind > 4.5 && athleteHairKind < 5.5 ) along = normalize( along + normal * 1e-9 ) + normalize( across + normal * 1e-9 ) * ( fract( vHairUv.x ) < 0.5 ? 0.6 : - 0.6 );
    athleteHairT = normalize( along + normal * 1e-9 );
  }`, 'hair tangent');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `athlete-hair-6-${low ? 'low' : 'std'}`;
  // Shadows must be cut by the same coverage as the hair itself.
  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = (shader) => {
    patchHairBase(shader, uniforms, huvRange, mean);
  };
  depth.customProgramCacheKey = () => 'athlete-hair-depth-3';
  mat.userData.depthMaterial = depth;
  return mat;
}
