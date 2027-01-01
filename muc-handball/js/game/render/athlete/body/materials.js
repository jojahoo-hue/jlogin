// Materials of the athletes. Shader patches depend on exact r188 chunk names: they are applied in
// one place and fail loudly if an anchor is missing.
import * as THREE from 'three';
import { CURL_CELLS, CURL_SLOPE, HAIR_PATTERN_SIZE } from './hairtex.js';
import { applyPlaceLight, syncPlaceLight, PLACE_LIGHT_KEY } from './placelight.js';

function patch(source, anchor, replacement, what) {
  if (!source.includes(anchor)) throw new Error(`athlete material: shader anchor not found (${what})`);
  return source.replace(anchor, replacement);
}

// Cells of the hair grain per unit of the skin atlas (about 1.8 mm and 0.7 mm on the head).
const GRAIN = [300, 780];

/** Scalp colours are stored relative to the skin colour, divided by this. */
export const SCALP_RATIO_MAX = 4;

// Lambert (low tier) and Standard materials share their light loop: the same patches serve both.
const LIT = {
  low: { type: 'LambertMaterial', direct: 'RE_Direct_Lambert', pars: '#include <lights_lambert_pars_fragment>' },
  std: { type: 'PhysicalMaterial', direct: 'RE_Direct_Physical', pars: '#include <lights_physical_pars_fragment>' },
};

/**
 * Wraps the direct-light function of a material: `body` runs after the stock one for every light,
 * with `ndl` (normal . light, unclamped) at hand. `pars` is declared before it.
 */
function patchDirect(f, low, pars, body, what) {
  const lit = low ? LIT.low : LIT.std;
  return patch(f, lit.pars, `${lit.pars}
${pars}
void RE_Direct_Athlete( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ${lit.type} material, inout ReflectedLight reflectedLight ) {
  ${lit.direct}( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float ndl = dot( geometryNormal, directLight.direction );
${body}
}
#undef RE_Direct
#define RE_Direct RE_Direct_Athlete`, what);
}

/**
 * Skin: vertex colours carry the individual skin tone (eyes stay white); the `scalp` attribute and
 * the scalp mask texture colour the scalp (stubble, cropped hair, hair roots) and make it matt; the
 * diffuse term wraps a little past the terminator with a warm tint (cheap subsurface look); a sheen
 * at grazing angles reflects the sky and the floor of the place (sweat; it is what models a dark
 * face in the shade); eyes are glossy.
 * @param {THREE.Texture} map skin atlas
 * @param {THREE.Texture} scalpMap where the scalp is, in the layout of the skin atlas
 * @param {number[]} eyeRect [u0, v0, u1, v1] of the eye texture in the atlas
 * @param {string} quality
 */
export function createSkinMaterial(map, scalpMap, eyeRect, quality) {
  const low = quality === 'low';
  const mat = low
    ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
    : new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.5, metalness: 0 });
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
uniform vec4 uEyeRect;
varying vec4 vScalp;
float athleteScalp = 0.0;
float athleteSkinMask = 1.0;
float athleteEye = 0.0;
float athleteHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float athleteNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( athleteHash( i ), athleteHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( athleteHash( i + vec2( 0.0, 1.0 ) ), athleteHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`, 'fragment pars');
    f = patch(f, '#include <color_fragment>', `#include <color_fragment>
#ifdef USE_MAP
  vec2 eyeUv = step( uEyeRect.xy, vMapUv ) * step( vMapUv, uEyeRect.zw );
  athleteEye = eyeUv.x * eyeUv.y;
  // The roster gives skin tones as colours to look at; the darkest are darker and purer than any
  // skin reflects. They are lifted a little (never the eyes), or a face in the shade is a black shape.
  float skinLuma = dot( diffuseColor.rgb, vec3( 0.3, 0.55, 0.15 ) );
  float skinDark = ( 1.0 - smoothstep( 0.0, 0.1, skinLuma ) ) * ( 1.0 - athleteEye );
  diffuseColor.rgb *= 1.0 + 0.55 * skinDark;
  // The mask is a smooth ramp across the hairline. Cropped hair is a field of tiny curls: noise of
  // their size breaks up the hairline and grains the scalp. It fades out before a grain gets
  // smaller than a pixel, so that nothing shimmers at a distance.
  float scalpField = texture2D( uScalpMap, vMapUv ).r;
  float scalpPx = max( fwidth( vMapUv.x ), fwidth( vMapUv.y ) );
  float scalpGrain = ${low ? '0.0' : `( athleteNoise( vMapUv * ${GRAIN[0].toFixed(1)} ) - 0.5 ) * clamp( 1.5 - scalpPx * ${GRAIN[0].toFixed(1)}, 0.0, 1.0 )
    + ( athleteNoise( vMapUv * ${GRAIN[1].toFixed(1)} ) - 0.5 ) * 0.7 * clamp( 1.5 - scalpPx * ${GRAIN[1].toFixed(1)}, 0.0, 1.0 )`};
  athleteScalp = smoothstep( 0.24, 0.76, scalpField + scalpGrain * 0.30 ) * vScalp.a;
  diffuseColor.rgb *= mix( vec3( 1.0 ), vScalp.rgb * ${SCALP_RATIO_MAX.toFixed(1)}, clamp( athleteScalp * ( 1.0 + scalpGrain * 0.30 ), 0.0, 1.0 ) );
  athleteSkinMask = ( 1.0 - athleteEye ) * ( 1.0 - athleteScalp );
#endif`, 'colour');
    // Light scatters under the skin: the sun wraps a little past the terminator, redder there.
    f = patchDirect(f, low, '', `  float wrap = clamp( ( ndl + 0.42 ) / 1.42, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 );
  reflectedLight.directDiffuse += athleteSkinMask * directLight.color * material.diffuseColor * vec3( 1.0, 0.36, 0.22 ) * ( wrap * 0.75 * RECIPROCAL_PI );`, 'skin lights');
    if (!low) {
      f = patch(f, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  // Glossy eyes; cropped hair is matt, not a shiny skull.
  roughnessFactor = mix( mix( roughnessFactor, 0.97, athleteScalp ), 0.16, athleteEye );`, 'roughness');
    }
    // An eyeball sits in its socket, under the lid and the lashes: it gets a good half of the light
    // of the sky and reflects little of it. Without this the white of the eye stays bright and cold
    // on a face in the shade, and the eyes stare.
    // Sheen: at grazing angles skin mirrors what is around it (Fresnel), tinted by the light of the place.
    f = patch(f, '#include <aomap_fragment>', `#include <aomap_fragment>
  reflectedLight.indirectDiffuse *= 1.0 - 0.42 * athleteEye;
  {
    float skinEdge = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
    float skinFresnel = 0.03 + 0.97 * skinEdge * skinEdge * skinEdge * skinEdge * skinEdge;
    vec3 skinMirror = athletePlaceLight( reflect( - inverseTransformDirection( geometryViewDir, viewMatrix ), athleteWorldN ), 0.25 );
    reflectedLight.indirectDiffuse += skinMirror * ( athleteSkinMask * skinFresnel * ${low ? '0.16' : '0.22'} * RECIPROCAL_PI );
  }
${low ? '' : '  reflectedLight.indirectSpecular *= 1.0 - 0.7 * athleteEye;'}`, 'eye occlusion and sheen');
    // The grade of the venue pushes every colour: on skin that turns a brown face into a red one
    // with a dead blue channel. Skin goes into the grade a little less pure, and comes out as skin.
    f = patch(f, '#include <opaque_fragment>', `{
    float skinOut = dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) );
    outgoingLight = mix( vec3( skinOut ), outgoingLight, 1.0 - 0.1 * athleteSkinMask );
  }
  #include <opaque_fragment>`, 'skin output');
    shader.fragmentShader = f;
    applyPlaceLight(shader, 0.55);
  };
  mat.onBeforeRender = syncPlaceLight;
  mat.customProgramCacheKey = () => `athlete-skin-6-${PLACE_LIGHT_KEY}-${low ? 'low' : 'std'}`;
  return mat;
}

// Cloth. Threads per tile of the kit atlas (a jersey panel is about 0.62 m x 0.69 m: a 3 mm knit).
const KNIT = [4 * 205, 4 * 230];

/**
 * Cloth and shoes: one atlas per team. Double sided so that hems show an inside. The shading is
 * that of a knit: a soft terminator, a pale fuzz along the outline (fibres catch the light at
 * grazing angles), the drape of the fabric as shallow folds that run down the body, and, close
 * up, the eyelets of the knit.
 */
export function createKitMaterial(map, quality) {
  const low = quality === 'low';
  const mat = low
    ? new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ map, roughness: 0.86, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    let v = shader.vertexShader;
    v = patch(v, '#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nvarying vec3 vKitP;', 'kit vertex pars');
    v = patch(v, '#include <uv_vertex>', '#include <uv_vertex>\n  vKitP = position;', 'kit vertex');
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = patch(f, '#include <map_pars_fragment>', `#include <map_pars_fragment>
varying vec3 vKitP;
// Height of the drape at a point of the garment in its rest pose (metres): folds a hand apart,
// running down the cloth, never straight.
float kitDrape( vec3 p ) {
  float w = sin( p.y * 9.0 + p.x * 4.0 ) * 0.35 + sin( p.z * 7.0 - p.y * 5.0 ) * 0.25;
  vec2 q = vec2( p.x + p.z * 0.6, p.z - p.x * 0.6 );
  return sin( q.x * 46.0 + w * 2.4 ) * 0.5 + sin( q.y * 31.0 - w * 3.1 + 1.7 ) * 0.5 + sin( p.y * 23.0 + q.x * 12.0 + w ) * 0.35;
}`, 'kit pars');
    f = patch(f, '#include <map_fragment>', `#include <map_fragment>
  {
${low ? '' : `    vec2 knit = vMapUv * vec2( ${KNIT[0].toFixed(1)}, ${KNIT[1].toFixed(1)} );
    float knitPx = max( fwidth( knit.x ), fwidth( knit.y ) );
    knit.x += step( 1.0, mod( knit.y, 2.0 ) ) * 0.5;
    vec2 cell = fract( knit ) - 0.5;
    float eyelet = 1.0 - smoothstep( 0.05, 0.16, dot( cell, cell ) );
    diffuseColor.rgb *= 1.0 - 0.15 * eyelet * clamp( 1.6 - knitPx * 2.2, 0.0, 1.0 );`}
  }`, 'kit colour');
    if (!low) {
      f = patch(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    float kh = kitDrape( vKitP ) * 0.0055;
    vec2 kb = vec2( dFdx( kh ), dFdy( kh ) );
    vec3 kq0 = dFdx( - vViewPosition );
    vec3 kq1 = dFdy( - vViewPosition );
    vec3 kr1 = cross( kq1, normal );
    vec3 kr2 = cross( normal, kq0 );
    float kdet = dot( kq0, kr1 ) * faceDirection;
    // Folds fade out before they get thinner than a few pixels.
    float kfade = clamp( 1.5 - length( fwidth( vKitP ) ) * 24.0, 0.0, 1.0 );
    normal = normalize( abs( kdet ) * normal - kfade * sign( kdet ) * ( kb.x * kr1 + kb.y * kr2 ) );
  }`, 'kit drape');
    }
    f = patchDirect(f, low, 'float kitEdge = 0.0;', `  float wrap = clamp( ( ndl + 0.3 ) / 1.3, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 );
  float edge = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
  kitEdge = edge * edge * edge;
  vec3 fuzz = mix( material.diffuseColor, vec3( 1.0 ), 0.08 ) * ( 0.3 * kitEdge * clamp( ndl * 0.6 + 0.4, 0.0, 1.0 ) );
  reflectedLight.directDiffuse += directLight.color * ( material.diffuseColor * ( wrap * 0.7 ) + fuzz ) * RECIPROCAL_PI;`, 'kit lights');
    f = patch(f, '#include <aomap_fragment>', `#include <aomap_fragment>
  {
    float edge = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
    vec3 fuzz = mix( material.diffuseColor, vec3( 1.0 ), 0.08 ) * ( 0.16 * edge * edge * edge );
    reflectedLight.indirectDiffuse += athletePlaceLight( athleteWorldN, 0.9 ) * fuzz * RECIPROCAL_PI;
  }`, 'kit fuzz');
    shader.fragmentShader = f;
    applyPlaceLight(shader, 0.3);
  };
  mat.onBeforeRender = syncPlaceLight;
  mat.customProgramCacheKey = () => `athlete-kit-2-${PLACE_LIGHT_KEY}-${low ? 'low' : 'std'}`;
  return mat;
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
// The curl pattern stores the slope of its height: every clump gets its own lit and shaded side
// (a bump), which is what gives curls their volume under a low sun.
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

// Pattern tiles per unit of the pattern coordinates of a lock (around, along).
const LOCK_TILES = [0.4, 1.7];
// Height of the relief, metres: a curl clump as a fraction of its size; the bumps of a plait; a lock.
const CURL_RELIEF = 0.34;
const PLAIT_RELIEF = 0.0016;
const LOCK_RELIEF = 0.0022;
const STRAND_RELIEF = 0.0007;

const hairFragPars = (mean) => /* glsl */`
uniform sampler2D uHairPattern;
uniform sampler2D uHairLines;
uniform sampler2D uScalpMap;
varying vec4 vHairFx;
varying vec2 vHairUv;
varying vec3 vHairP;
varying vec3 vHairN;
float athleteHairKind = 0.0;
float athleteHairShift = 0.0;
// Strength of the strand highlights at this pixel (combed hair shines in streaks).
float athleteHairStreak = 1.0;
// Half width of the coverage ramp around the cut (0 = a cut one pixel wide): combed hair thins out
// along its hairline.
float athleteHairSoft = 0.0;
// Height difference (metres) from this pixel to the next one, rightwards and upwards.
vec2 athleteHairBump = vec2( 0.0 );
float hairHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
// Coverage of a hair fragment (the cut is at 0.5) and its tone. texel: the atlas at uv.
float athleteHair( in vec4 texel, in vec2 uv, out vec3 tone ) {
  int mode = int( vHairFx.z * 7.96875 + 0.5 );
  athleteHairKind = float( mode );
  float h = vHairFx.x;
  // Every lookup and derivative happens before any return (they are undefined after one).
  float scalp = texture2D( uScalpMap, uv ).r;
  vec4 lined = texture2D( uHairLines, vHairUv );
  vec2 plaitSlope = vec2( dFdx( lined.b ), dFdy( lined.b ) );
  vec2 strandSlope = vec2( dFdx( lined.g ), dFdy( lined.g ) );
  float s = mix( 9.0, 36.0, vHairFx.w );
  // Turned a little about each axis: the pattern follows none of the planes of the head.
  vec3 r0 = vec3( 0.914, 0.362, - 0.183 );
  vec3 r1 = vec3( - 0.298, 0.901, 0.315 );
  vec3 r2 = vec3( 0.279, - 0.234, 0.931 );
  vec3 p = vec3( dot( r0, vHairP ), dot( r1, vHairP ), dot( r2, vHairP ) ) * s;
  vec3 dpx = dFdx( p );
  vec3 dpy = dFdy( p );
  vec2 lockTiles = vec2( ${LOCK_TILES[0].toFixed(2)}, ${LOCK_TILES[1].toFixed(2)} );
  vec2 dhx = dFdx( vHairUv ) * lockTiles;
  vec2 dhy = dFdy( vHairUv ) * lockTiles;
  vec3 hn = normalize( vHairN );
  vec3 an = abs( vec3( dot( r0, hn ), dot( r1, hn ), dot( r2, hn ) ) );
  an += ( hairHash( floor( vHairP.xy * 90.0 ) + floor( vHairP.z * 90.0 ) * 7.3 ) - 0.5 ) * 0.16;
  vec2 cu;
  vec2 cdx;
  vec2 cdy;
  if ( mode == 6 ) { cu = vHairUv * lockTiles; cdx = dhx; cdy = dhy; }
  else if ( an.x > an.y && an.x > an.z ) { cu = p.zy; cdx = dpx.zy; cdy = dpy.zy; }
  else if ( an.y > an.z ) { cu = p.xz; cdx = dpx.xz; cdy = dpy.xz; }
  else { cu = p.xy; cdx = dpx.xy; cdy = dpy.xy; }
  vec4 curl = textureGrad( uHairPattern, cu, cdx, cdy );
  // Slope of the clumps, per unit of the pattern coordinates, then per pixel.
  vec2 slope = ( curl.ba - 0.5 ) * ${(HAIR_PATTERN_SIZE / CURL_SLOPE).toFixed(2)};
  vec2 curlBump = vec2( dot( slope, cdx ), dot( slope, cdy ) );
  // Cards: the thinning narrows the painted shape (thinner eyebrows for some athletes).
  if ( mode == 0 ) { tone = texel.rgb; return texel.a - vHairFx.y * 0.8; }
  float thin = vHairFx.y + ( mode == 1 || mode == 3 ? ( 1.0 - scalp ) * 1.3 : 0.0 );
  if ( mode <= 2 ) {
    // Dark between the clumps, lighter on their tops. The lowest layer is whole (no hole down to
    // what lies under the hair); the upper ones keep the tops of the clumps only.
    athleteHairBump = curlBump * ( ${(CURL_RELIEF / CURL_CELLS).toFixed(4)} / s );
    tone = vec3( ${mean.toFixed(3)} * ( 0.6 + 0.5 * curl.r ) * ( 0.88 + 0.24 * curl.g ) );
    return clamp( 0.5 + ( curl.r * 0.94 + 0.17 - h - thin ) * 4.0, 0.0, 1.0 );
  }
  if ( mode <= 4 ) {
    athleteHairShift = ( lined.g - 0.5 ) * 0.11;
    athleteHairStreak = 0.3 + 1.4 * lined.r;
    athleteHairBump = strandSlope * ${STRAND_RELIEF.toFixed(4)};
    tone = vec3( ${mean.toFixed(3)} * ( 0.74 + 0.22 * lined.g + 0.3 * lined.r ) );
    // Every layer ends on the same line: the hairline follows the scalp mask, with short wisps where
    // whole locks of strands end. Outside it the skin carries the thin hair of the edge.
    athleteHairSoft = mode == 3 ? 0.45 : 0.0;
    return clamp( 0.5 + ( lined.g * 0.16 + 0.6 - thin ) * 1.6, 0.0, 1.0 );
  }
  if ( mode == 5 ) {
    athleteHairShift = ( lined.b - 0.5 ) * 0.2;
    athleteHairBump = plaitSlope * ${PLAIT_RELIEF.toFixed(4)};
    tone = vec3( ${mean.toFixed(3)} * ( 0.46 + 0.8 * lined.b ) * ( 0.92 + 0.16 * lined.a ) );
    return 1.0;
  }
  athleteHairBump = curlBump * ${LOCK_RELIEF.toFixed(4)};
  tone = vec3( ${mean.toFixed(3)} * ( 0.6 + 0.55 * curl.r ) * ( 0.86 + 0.28 * curl.g ) );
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

// The relief of the hair bends the shading normal (after the stock normal code of the material).
const HAIR_NORMAL_FRAGMENT = /* glsl */`#include <normal_fragment_maps>
  {
    vec3 hq0 = dFdx( - vViewPosition );
    vec3 hq1 = dFdy( - vViewPosition );
    vec3 hr1 = cross( hq1, normal );
    vec3 hr2 = cross( normal, hq0 );
    float hdet = dot( hq0, hr1 ) * faceDirection;
    vec3 hgrad = sign( hdet ) * ( athleteHairBump.x * hr1 + athleteHairBump.y * hr2 );
    normal = normalize( abs( hdet ) * normal - hgrad );
    HAIR_TANGENT
  }`;

/**
 * Hair, eyebrows, eyelashes: alpha-tested shells, cards and tubes tinted by vertex colours.
 * @param {THREE.Texture} map atlas of the eyebrow and eyelash cards
 * @param {THREE.Texture} scalpMap scalp mask (layout of the skin atlas)
 * @param {{curls: THREE.Texture, lines: THREE.Texture}} pattern tiling hair patterns (hairtex.js)
 * @param {string} quality
 * @param {{huvRange?: number, meanLinear?: number}} [info] `hair` entry of the manifest
 * @returns {THREE.Material} its `userData.depthMaterial` must be the customDepthMaterial of the meshes
 */
export function createHairMaterial(map, scalpMap, pattern, quality, info = {}) {
  const huvRange = info.huvRange || 64;
  const mean = info.meanLinear || 0.2;
  const uniforms = { uHairPattern: { value: pattern.curls }, uHairLines: { value: pattern.lines }, uScalpMap: { value: scalpMap } };
  const common = { map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide };
  const low = quality === 'low';
  const mat = low ? new THREE.MeshLambertMaterial(common) : new THREE.MeshStandardMaterial({ ...common, roughness: 0.7, metalness: 0 });
  // With multisampling the cut edges are smoothed; without it this is a plain alpha test.
  mat.alphaToCoverage = !low;
  mat.onBeforeCompile = (shader) => {
    patchHairBase(shader, uniforms, huvRange, mean);
    let f = shader.fragmentShader;
    if (low) {
      shader.fragmentShader = patch(f, '#include <normal_fragment_maps>', HAIR_NORMAL_FRAGMENT.replace('HAIR_TANGENT', ''), 'hair relief');
      applyPlaceLight(shader, 0.4);
      return;
    }
    // With multisampling, a hairline may fade over a few pixels instead of one.
    f = patch(f, '#include <alphatest_fragment>', `
#ifdef ALPHA_TO_COVERAGE
  diffuseColor.a = smoothstep( alphaTest - athleteHairSoft, alphaTest + max( fwidth( diffuseColor.a ), athleteHairSoft ), diffuseColor.a );
  if ( diffuseColor.a == 0.0 ) discard;
#else
  if ( diffuseColor.a < alphaTest ) discard;
#endif`, 'hair coverage');
    // Hair scatters light: it stays lit a little past the terminator and glows along its outline
    // when the sun is behind it. Combed and plaited hair also shines along its strands: two shifted
    // highlights (Kajiya-Kay).
    f = patch(f, '#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
vec3 athleteHairT = vec3( 0.0 );
void RE_Direct_Hair( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( athleteHairKind > 0.5 ) {
    float ndl = dot( geometryNormal, directLight.direction );
    float wrap = clamp( ( ndl + 0.5 ) / 1.5, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 );
    float edge = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
    float behind = clamp( 0.5 - 0.5 * dot( directLight.direction, geometryViewDir ), 0.0, 1.0 );
    float rim = edge * edge * edge * behind * behind;
    reflectedLight.directDiffuse += directLight.color * material.diffuseColor * ( ( wrap * 0.55 + rim * 1.6 ) * RECIPROCAL_PI );
  }
  if ( athleteHairKind > 2.5 && athleteHairKind < 5.5 ) {
    vec3 hv = normalize( directLight.direction + geometryViewDir );
    vec3 t1 = normalize( athleteHairT + geometryNormal * ( athleteHairShift - 0.06 ) );
    vec3 t2 = normalize( athleteHairT + geometryNormal * ( athleteHairShift + 0.24 ) );
    float d1 = dot( t1, hv );
    float d2 = dot( t2, hv );
    float s1 = pow( sqrt( max( 0.0, 1.0 - d1 * d1 ) ), 60.0 );
    float s2 = pow( sqrt( max( 0.0, 1.0 - d2 * d2 ) ), 14.0 );
    float lit = clamp( dot( geometryNormal, directLight.direction ) * 0.75 + 0.25, 0.0, 1.0 );
    reflectedLight.directSpecular += directLight.color * ( lit * athleteHairStreak ) * ( vec3( 0.035 ) * s1 + material.diffuseColor * 0.55 * s2 );
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair`, 'hair lights pars');
    f = patch(f, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = athleteHairKind < 0.5 ? 0.7 : ( athleteHairKind < 2.5 || athleteHairKind > 5.5 ? 0.86 : 0.62 );`, 'hair roughness');
    // Curls and locks scatter light: little mirror-like reflection.
    f = patch(f, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  {
    float hairGloss = athleteHairKind < 0.5 ? 0.5 : ( athleteHairKind < 2.5 || athleteHairKind > 5.5 ? 0.2 : 0.4 );
    material.specularColor *= hairGloss;
    material.specularColorBlended *= hairGloss;
    material.specularF90 *= hairGloss;
  }`, 'hair gloss');
    f = patch(f, '#include <normal_fragment_maps>', HAIR_NORMAL_FRAGMENT.replace('HAIR_TANGENT', `
    // Direction of the strands (v of the pattern coordinates), in view space, from the unbent normal.
    vec2 hs0 = dFdx( vHairUv );
    vec2 hs1 = dFdy( vHairUv );
    vec3 along = hr1 * hs0.y + hr2 * hs1.y;
    vec3 across = hr1 * hs0.x + hr2 * hs1.x;
    // The strands of a plait slant towards its middle.
    if ( athleteHairKind > 4.5 && athleteHairKind < 5.5 ) along = normalize( along + normal * 1e-9 ) + normalize( across + normal * 1e-9 ) * ( fract( vHairUv.x ) < 0.5 ? 0.6 : - 0.6 );
    athleteHairT = normalize( along + normal * 1e-9 );`), 'hair relief and tangent');
    shader.fragmentShader = f;
    applyPlaceLight(shader, 0.4);
  };
  mat.onBeforeRender = syncPlaceLight;
  mat.customProgramCacheKey = () => `athlete-hair-11-${PLACE_LIGHT_KEY}-${low ? 'low' : 'std'}`;
  // Shadows must be cut by the same coverage as the hair itself.
  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = (shader) => {
    patchHairBase(shader, uniforms, huvRange, mean);
  };
  depth.customProgramCacheKey = () => 'athlete-hair-depth-7';
  mat.userData.depthMaterial = depth;
  return mat;
}
