// Render pipeline of the game: renderer, HDR chain, grade, floor reflection pass, effects.
// three.js r188, WebGLRenderer only. See THREE_R188_NOTES.md for the reasons behind most lines.
//
// Frame: (1) pre-passes registered by the venue (contact shadows), (2) planar reflection of the
// LAYER_REFLECT objects seen by a mirrored camera (medium tier and above), (3) the scene into the
// built-in MSAA half-float target, (4) effects (depth of field, bloom, vignette + grain),
// (5) tone mapping + grade + sRGB by the renderer's output pass. The low tier renders straight to
// the canvas and applies the same grade per material.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { LAYER_REFLECT, TIERS } from './venue/shared.js';

export { LAYER_REFLECT };
export { createVenue } from './venue/index.js';
export { createBall } from './venue/ball.js';

/** Exposure presets. 'silhouette' is for cameras that look towards the sun. */
const LOOKS = Object.freeze({
  court: Object.freeze({ exposure: 0.5, bloomThreshold: 6.5, bloomStrength: 0.11 }),
  silhouette: Object.freeze({ exposure: 0.17, bloomThreshold: 13, bloomStrength: 0.2 }),
});

// ---------------------------------------------------------------------------------------------
// Grade: one function for every tier, installed in place of the CustomToneMapping stub. It must
// be in place before any material compiles, hence at module load.
// ---------------------------------------------------------------------------------------------
const GRADE_STUB = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const GRADE_GLSL = /* glsl */`
vec3 CustomToneMapping( vec3 color ) {
	vec3 c = AgXToneMapping( color );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = max( mix( vec3( l ), c, 1.32 ), 0.0 );
	// Contrast: an S-curve whose toe is eased in, so that dark skin and dark hair keep their detail.
	c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.42 * smoothstep( 0.0, 0.14, c ) );
	c *= mix( vec3( 0.93, 1.0, 1.09 ), vec3( 1.09, 1.0, 0.88 ), smoothstep( 0.0, 0.6, l ) );
	return clamp( c, 0.0, 1.0 );
}`;

function installGrade() {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (chunk.includes(GRADE_GLSL)) return;
  if (!chunk.includes(GRADE_STUB)) throw new Error('pipeline: CustomToneMapping stub not found in three.js r188 shader chunk');
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(GRADE_STUB, GRADE_GLSL);
}
installGrade();

// ---------------------------------------------------------------------------------------------
// Quality detection
// ---------------------------------------------------------------------------------------------
function benchmark(gl) {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, '#version 300 es\nvoid main(){ vec2 p = vec2( float( ( gl_VertexID << 1 ) & 2 ), float( gl_VertexID & 2 ) ); gl_Position = vec4( p * 2.0 - 1.0, 0.0, 1.0 ); }');
  gl.compileShader(vs);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, '#version 300 es\nprecision highp float; out vec4 o; void main(){ vec2 p = gl_FragCoord.xy * 0.01; float a = 0.0; for ( int i = 0; i < 24; i ++ ) { a += sin( p.x * float( i ) + a ) * cos( p.y + a * 0.7 ); } o = vec4( fract( a ), 0.0, 0.0, 1.0 ); }');
  gl.compileShader(fs);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return Infinity;
  gl.useProgram(prog);
  const px = new Uint8Array(4);
  gl.viewport(0, 0, 256, 256);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // warm-up + sync (gl.finish does not block everywhere)
  const t0 = performance.now();
  for (let i = 0; i < 48; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return performance.now() - t0;
}

/**
 * Chooses a quality tier for this device from a throwaway WebGL2 context: capabilities, renderer
 * name and a short fill-rate benchmark. Never throws.
 * @returns {'low'|'medium'|'high'|'ultra'}
 */
export function detectQuality() {
  if (typeof document === 'undefined') return 'low';
  let gl = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' });
  } catch (e) {
    gl = null;
  }
  if (!gl) return 'low';
  let tier = 'low';
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/.test(name);
    const hdrTargets = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    if (!software && hdrTargets && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096) {
      const ms = benchmark(gl);
      const nav = typeof navigator !== 'undefined' ? navigator : {};
      const mobile = /android|iphone|ipad|ipod|mobile/i.test(nav.userAgent || '') || (nav.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
      const memory = nav.deviceMemory || 4;
      if (ms > 55 || memory <= 2) tier = 'low';
      else if (ms > 18 || memory <= 4 && mobile) tier = 'medium';
      else if (ms > 5) tier = 'high';
      else tier = 'ultra';
      if (mobile && (tier === 'ultra' || tier === 'high')) tier = ms < 4 ? 'high' : 'medium';
    }
  } catch (e) {
    tier = 'low';
  }
  const lose = gl.getExtension('WEBGL_lose_context');
  if (lose) lose.loseContext();
  return tier;
}

// ---------------------------------------------------------------------------------------------
// Effects (run on the built-in HDR output, scene-referred linear colour, before tone mapping)
// ---------------------------------------------------------------------------------------------
const FULLSCREEN_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

/** Depth of field reading the resolved scene depth (replays only; skipped while disabled). */
class DepthOfFieldPass extends Pass {
  constructor(camera) {
    super();
    this.needsDepthTexture = true;
    this.enabled = false;
    this.camera = camera;
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, uNear: { value: 0.3 }, uFar: { value: 5000 }, uFocus: { value: 15 }, uAperture: { value: 6 }, uTexel: { value: new THREE.Vector2(1, 1) } },
      vertexShader: FULLSCREEN_VS,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tDiffuse; uniform sampler2D tDepth;
        uniform float uNear; uniform float uFar; uniform float uFocus; uniform float uAperture; uniform vec2 uTexel;
        float coc( vec2 uv ) {
          float z = uNear * uFar / ( uFar - texture2D( tDepth, uv ).x * ( uFar - uNear ) );
          return clamp( abs( z - uFocus ) / max( z, 0.01 ) * uAperture, 0.0, 12.0 );
        }
        void main() {
          float c0 = coc( vUv );
          vec3 acc = texture2D( tDiffuse, vUv ).rgb;
          float ws = 1.0;
          for ( int i = 0; i < 22; i ++ ) {
            float a = float( i ) * 2.399963, r = sqrt( ( float( i ) + 0.5 ) / 22.0 ) * c0;
            vec2 uv = vUv + vec2( cos( a ), sin( a ) ) * r * uTexel;
            float w = clamp( coc( uv ) - r + 1.0, 0.0, 1.0 );
            acc += min( texture2D( tDiffuse, uv ).rgb, vec3( 60.0 ) ) * w;
            ws += w;
          }
          gl_FragColor = vec4( acc / ws, 1.0 );
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }
  setDepthTexture(texture) { this.material.uniforms.tDepth.value = texture; }
  setSize(width, height) { this.material.uniforms.uTexel.value.set(height / 720 / width, 1 / 720); }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    renderer.setRenderTarget(writeBuffer);
    this.quad.render(renderer);
  }
  dispose() { this.material.dispose(); this.quad.dispose(); }
}

/** Vignette and fine grain. Also sanitises Inf/NaN texels so that they cannot come out black. */
class FinishPass extends Pass {
  constructor() {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.26 }, uGrain: { value: 0.035 }, uSeed: { value: 0 }, uAspect: { value: 16 / 9 } },
      vertexShader: FULLSCREEN_VS,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tDiffuse; uniform float uVignette; uniform float uGrain; uniform float uSeed; uniform float uAspect;
        float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        void main() {
          vec3 c = max( min( texture2D( tDiffuse, vUv ).rgb, vec3( 60000.0 ) ), 0.0 );
          vec2 d = ( vUv - 0.5 ) * vec2( min( uAspect, 2.0 ) / 1.78, 1.0 );
          c *= 1.0 - uVignette * smoothstep( 0.16, 0.72, dot( d, d ) * 1.9 );
          c *= 1.0 + ( hash( gl_FragCoord.xy + uSeed ) - 0.5 ) * uGrain;
          gl_FragColor = vec4( c, 1.0 );
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }
  setSize(width, height) { this.material.uniforms.uAspect.value = width / Math.max(1, height); }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(writeBuffer);
    this.quad.render(renderer);
  }
  dispose() { this.material.dispose(); this.quad.dispose(); }
}

// ---------------------------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------------------------
/**
 * Creates the renderer and the whole render chain for one quality tier (fixed for its lifetime).
 * @param {HTMLCanvasElement} canvas
 * @param {{ quality?: 'low'|'medium'|'high'|'ultra' }} [options]
 */
export function createPipeline(canvas, { quality = 'medium' } = {}) {
  const tier = TIERS[quality] || TIERS.medium;
  if (!TIERS[quality]) quality = 'medium';

  const params = { canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' };
  if (tier.hdr) params.outputBufferType = THREE.HalfFloatType;
  const renderer = new THREE.WebGLRenderer(params);
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = LOOKS.court.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // one shadow update per frame, shared by the reflection and main passes
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.3, 5000);
  camera.position.set(0, 6.5, 17.5);
  camera.lookAt(0, 0.6, -2.5);

  // ---- planar reflection ----
  let reflection = null;
  let mirrorCamera = null;
  if (tier.reflection > 0) {
    const target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      depthTexture: new THREE.DepthTexture(4, 4),
    });
    mirrorCamera = new THREE.PerspectiveCamera();
    mirrorCamera.layers.set(LAYER_REFLECT);
    reflection = {
      target,
      texture: target.texture,
      depthTexture: target.depthTexture,
      matrix: new THREE.Matrix4(), // world position -> reflection uv (projective)
      size: new THREE.Vector2(4, 4),
      strength: { value: 1 },
    };
  }

  // ---- effects ----
  let dof = null;
  let bloom = null;
  let finish = null;
  if (tier.hdr) {
    const effects = [];
    if (tier.dof) { dof = new DepthOfFieldPass(camera); effects.push(dof); }
    if (tier.bloom) { bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), LOOKS.court.bloomStrength, 0.5, LOOKS.court.bloomThreshold); effects.push(bloom); }
    if (tier.finish) { finish = new FinishPass(); effects.push(finish); }
    if (effects.length) renderer.setEffects(effects);
  }

  const state = { width: 1, height: 1, pixelRatio: 1, renderScale: 1, frame: 0, look: 'court', last: { calls: 0, triangles: 0 } };
  const prePasses = [];
  const up = new THREE.Vector3(0, 1, 0);
  const cp = new THREE.Vector3();
  const look = new THREE.Vector3();
  const rot = new THREE.Matrix4();
  const clearColor = new THREE.Color();

  function applySize() {
    const pr = Math.min(state.pixelRatio, tier.maxPixelRatio) * state.renderScale;
    renderer.setPixelRatio(pr);
    renderer.setSize(state.width, state.height, false);
    camera.aspect = state.width / state.height;
    camera.updateProjectionMatrix();
    if (reflection) {
      const w = Math.max(2, Math.round(state.width * pr * tier.reflection));
      const h = Math.max(2, Math.round(state.height * pr * tier.reflection));
      reflection.target.setSize(w, h);
      reflection.size.set(w, h);
    }
  }

  function renderReflection() {
    camera.updateMatrixWorld();
    cp.setFromMatrixPosition(camera.matrixWorld);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(cp);
    mirrorCamera.position.set(cp.x, -cp.y, cp.z);
    mirrorCamera.up.set(0, 1, 0).applyMatrix4(rot).reflect(up);
    mirrorCamera.lookAt(look.x, -look.y, look.z);
    mirrorCamera.near = camera.near;
    mirrorCamera.far = camera.far;
    mirrorCamera.updateMatrixWorld();
    mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    reflection.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse);
    renderer.getClearColor(clearColor);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(reflection.target);
    renderer.clear();
    renderer.render(scene, mirrorCamera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, alpha);
  }

  const pipeline = {
    renderer, scene, camera, quality, tier,
    /** Shared with the floor material; null on the low tier. */
    reflection,
    /** Functions (renderer) => void run at the start of every frame, before the reflection pass. */
    prePasses,

    /** @param {number} width CSS pixels @param {number} height CSS pixels @param {number} [pixelRatio] */
    setSize(width, height, pixelRatio = 1) {
      state.width = Math.max(1, Math.floor(width));
      state.height = Math.max(1, Math.floor(height));
      state.pixelRatio = Math.max(0.5, pixelRatio || 1);
      applySize();
    },

    /** Dynamic resolution: s in 0.5..1 scales every buffer; nothing is recompiled. */
    setRenderScale(s) {
      const v = Math.min(1, Math.max(0.5, +s || 1));
      if (Math.abs(v - state.renderScale) < 0.01) return;
      state.renderScale = v;
      applySize();
    },

    /** @param {'court'|'silhouette'} name exposure preset */
    setLook(name) {
      const l = LOOKS[name] || LOOKS.court;
      state.look = LOOKS[name] ? name : 'court';
      renderer.toneMappingExposure = l.exposure;
      if (bloom) { bloom.threshold = l.bloomThreshold; bloom.strength = l.bloomStrength; }
    },

    /**
     * Depth of field (high tiers; no-op elsewhere).
     * @param {{ enabled?: boolean, focus?: number, aperture?: number }} options focus in metres from
     *   the camera, aperture 0..1 (0.5 is a moderate blur)
     */
    setDepthOfField({ enabled = false, focus = 15, aperture = 0.5 } = {}) {
      if (!dof) return;
      dof.enabled = !!enabled;
      dof.material.uniforms.uFocus.value = Math.max(0.5, focus);
      dof.material.uniforms.uAperture.value = 12 * Math.min(1, Math.max(0, aperture));
    },

    /** Compiles every program of the current scene (call behind the loading screen). */
    async precompile() {
      if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
      else renderer.compile(scene, camera);
      const wasDof = dof ? dof.enabled : false;
      if (dof) dof.enabled = true;
      pipeline.render(0); // effect programs, shadow and reflection variants
      if (dof) dof.enabled = wasDof;
    },

    /** Draws one frame through the whole chain. @param {number} [dt] seconds since the previous frame */
    render(dt = 0) {
      state.frame++;
      renderer.info.reset();
      renderer.shadowMap.needsUpdate = true;
      for (let i = 0; i < prePasses.length; i++) prePasses[i](renderer, dt);
      if (reflection && reflection.strength.value > 0) renderReflection();
      if (finish) finish.material.uniforms.uSeed.value = (state.frame * 7.13) % 97;
      renderer.render(scene, camera);
      state.last.calls = renderer.info.render.calls;
      state.last.triangles = renderer.info.render.triangles;
    },

    /** Statistics of the last frame (all passes). */
    info() {
      return {
        calls: state.last.calls, triangles: state.last.triangles, programs: renderer.info.programs ? renderer.info.programs.length : 0,
        geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        quality, look: state.look, pixelRatio: renderer.getPixelRatio(), renderScale: state.renderScale,
      };
    },

    dispose() {
      prePasses.length = 0;
      if (tier.hdr) renderer.setEffects([]);
      if (dof) dof.dispose();
      if (bloom) bloom.dispose();
      if (finish) finish.dispose();
      if (reflection) { reflection.target.depthTexture.dispose(); reflection.target.dispose(); }
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };

  pipeline.setSize(canvas.clientWidth || canvas.width || 1, canvas.clientHeight || canvas.height || 1, 1);
  return pipeline;
}
