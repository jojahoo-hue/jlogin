# three.js r188 + WebGLRenderer: tested cheat sheet

Version checked: `three@0.188.0` (`src/constants.js` L1: `REVISION = '188'`).

How to read this file
- Paths are relative to `/tmp/claude-0/s/147725518373/scratchpad/lab/node_modules/three/`. `src/...` is the readable source of what is bundled into `build/three.core.js` + `build/three.module.js`; `examples/jsm/...` are the addons. `Lnn` = line number in that file.
- `TEST(name)` = measured in headless Chromium (Playwright, software WebGL2 through SwiftShader: `maxSamples 4`, `maxAnisotropy 16`, `maxTextureSize 8192`). Test pages live in `/tmp/claude-0/s/147725518373/scratchpad/lab/r188-tests/` (`t-core.html`, `t-shadow.html`, `t-composer.html`, `t-sky.html`, `t-skin.html`, `t-passes.html`, `t-sunhdr.html`, `t-misc.html`, `t-msaa.html`), `TEST(boilerplate)` = `/tmp/claude-0/s/147725518373/scratchpad/lab/boilerplate-r188.html`.
- Runner: `cd /tmp/claude-0/s/147725518373/scratchpad/lab && node bptest.mjs boilerplate-r188.html --both --resize` (any page that sets `document.title = 'done'` and `window.__out`; exit code 1 on any console warning or error; options `--dpr=2`, `--size=1280x720`, `--eval="<js>"`). Section 15 lists every run and its result, section 16 what was not tested.

---

## 0. The facts most likely to bite (details and proofs below)

1. `PCFSoftShadowMap` is gone: warning at the first shadow render, then `PCFShadowMap`. Softness is `light.shadow.radius` (in shadow-map texels). Section 4.
2. `renderer.outputEncoding`, `texture.encoding`, `renderer.physicallyCorrectLights`, `renderer.useLegacyLights`, `renderer.gammaFactor` do not exist: assigning them does nothing and prints nothing. `THREE.sRGBEncoding`, `THREE.LinearEncoding` are `undefined`. Section 14.
3. `new THREE.Clock()` warns on every construction. Use `THREE.Timer`. Section 3.5.
4. The default `EffectComposer` target has no MSAA and `antialias: true` on the renderer does not help a composer. Pass your own multisampled half-float target, then call `composer.setSize( logicalW, logicalH )`. Section 5.
5. Tone mapping and sRGB encoding only happen when rendering to the canvas (or in `OutputPass` / `setEffects`). Everything inside a composer is linear HDR; `OutputPass` must be the last colour pass, and it also tone maps a solid `scene.background` colour. Sections 3.3, 5.
6. `Sky` is now scene-referred HDR with procedural clouds ON by default: sky about 0.2 to 10, sun disc about 40000 to 78000. Exposure 0.5 is completely white; use about 0.07 to 0.15 and scale your lights to match. `turbidity` is deprecated, the `up` uniform no longer exists. Section 6.1.
7. Values above 65504 (the sun disc) written into a half-float target (composer, Reflector, Water) become Inf/NaN and show as BLACK pixels after tone mapping. Clamp the Sky radiance in its shader, and leave headroom for bloom. Section 6.1.
8. `scene.environment` ignores `material.envMapIntensity`: use `scene.environmentIntensity`. A PMREM is now a mipmapped cube render target (`isPMREMTexture`), `CubeUVReflectionMapping` is not exported any more. Section 7.
9. `AmbientLight` and `HemisphereLight` now also produce specular and clearcoat reflections on Standard/Physical materials (a pure metal is no longer black under ambient light only). Section 10.3.
10. `SkinnedMesh.boundingSphere` and `InstancedMesh.boundingSphere` are computed once (first frustum test) and never refreshed: animated characters and moved instances get culled or pop. Section 8.3, 9.1.
11. Shader chunk names: `output_fragment` is now `opaque_fragment`, `encodings_fragment` is now `colorspace_fragment`, `cube_uv_reflection_fragment` and `lights_lambert_vertex` are gone. `onBeforeCompile` still works, but `.replace()` on a string that no longer exists silently does nothing, and an unknown `#include` throws. Section 10.4.
12. Post-processing addons shipped for WebGLRenderer are few: there is NO `SSAOPass`, `SAOPass`, `GTAOPass`, `SSRPass`, `TAARenderPass`, `GammaCorrectionShader` in `examples/jsm` at r188 (AO, SSR, TAA only exist as TSL nodes for WebGPURenderer). Section 5.4.
13. `Lensflare` inside a multisampled composer target raises `GL_INVALID_OPERATION` (it copies from the framebuffer). Section 6.6.
14. `CanvasTexture` (every texture) defaults to `NoColorSpace` and `anisotropy 1`: colour textures look washed out (grey 128 displays as 188) until `texture.colorSpace = THREE.SRGBColorSpace`. Section 11.
15. Light intensities are physical: `AmbientLight( white, 1 )` on a white surface gives 0.318 (1/pi), not 1. Section 10.3.
16. The npm package has no minified builds and no `examples/js` folder; `three.module.js` imports `./three.core.js`, both must be served; every addon imports the bare specifier `'three'`, so an import map or a bundler is mandatory. Section 1.
17. `renderer.info.render` resets on every `render()` call: with a composer it shows only the last full-screen quad unless `renderer.info.autoReset = false`. Section 3.6.
18. VSM shadows self-shadow with `bias = 0` (receivers are rendered into the map) and are not supported for point lights. Section 4.4.
19. `CSM` (addon) still works with WebGLRenderer, but it replaces two global shader chunks and never restores them. r188 also ships a simpler built-in `SunLight` (2 cascades). Section 6.4.
20. Nothing is freed by garbage collection: removing an object from the scene leaves `renderer.info.memory` unchanged. Section 13.

---

## 1. Import map and files to vendor

Package facts
- `package.json`: `"type": "module"`, `exports["."].import = ./build/three.module.js`, `./addons/* -> ./examples/jsm/*`. `build/` contains only `three.cjs` (631 bytes, deprecated stub that re-exports the ES module), `three.core.js` (1 500 994 bytes), `three.module.js` (675 006 bytes), and the WebGPU bundles `three.webgpu.js`, `three.tsl.js`, `three.nodes.js`. There is NO `three.min.js` / `three.module.min.js` and NO `examples/js` (only `examples/jsm`).
- `build/three.module.js` = WebGLRenderer side, it imports `./three.core.js`. Vendor BOTH, side by side.
- All addons import from the bare specifier `'three'`.

```html
<script type="importmap">
{ "imports": {
    "three": "./node_modules/three/build/three.module.js",
    "three/addons/": "./node_modules/three/examples/jsm/"
} }
</script>
<script type="module">
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
</script>
```

Exact transitive closure for WebGLRenderer + the addons covered here (computed by following every relative import; 30 files, 2 423 861 bytes unminified):

```
build/three.module.js            build/three.core.js
examples/jsm/postprocessing/  EffectComposer.js  Pass.js  ShaderPass.js  MaskPass.js  RenderPass.js
                              UnrealBloomPass.js  OutputPass.js  SMAAPass.js  FXAAPass.js  BokehPass.js
                              LUTPass.js  FilmPass.js  SSAARenderPass.js
examples/jsm/shaders/         CopyShader.js  LuminosityHighPassShader.js  OutputShader.js  SMAAShader.js
                              FXAAShader.js  BokehShader.js  FilmShader.js
examples/jsm/objects/         Sky.js  Water.js  Reflector.js  Lensflare.js
examples/jsm/csm/             CSM.js  CSMFrustum.js  CSMShader.js
examples/jsm/environments/    RoomEnvironment.js
```
Optional extras: `examples/jsm/csm/CSMHelper.js`, `examples/jsm/lights/SunLight.js` + `SunLightShadow.js`, `examples/jsm/utils/SkeletonUtils.js` (cloning skinned hierarchies), `examples/jsm/utils/BufferGeometryUtils.js`.
Minimum for the boilerplate: the two build files + `EffectComposer, Pass, ShaderPass, MaskPass, RenderPass, UnrealBloomPass, OutputPass` + `CopyShader, LuminosityHighPassShader, OutputShader` + `Sky, Reflector`.
`SMAAPass.js` is 50 KB because its two lookup textures are embedded as base64 data URIs (no extra image files to ship).

---

## 2. Every "deprecated / removed / renamed" message at r188

`warn()`, `warnOnce()`, `error()` prefix the text with `THREE.` (`src/utils.js` L325-L370, `warnOnce` L400). The console shows e.g. `THREE.Clock: This module has been deprecated...`. `THREE.setConsoleFunction( fn )` (`src/utils.js` L242) redirects all of them.

### 2.1 Core (`build/three.core.js`), complete list

| Line | Message (after the `THREE.` prefix) | Since | Use instead |
|---|---|---|---|
| L78 (doc) | `PCFSoftShadowMap` constant: `@deprecated since r186` | r186 | `PCFShadowMap` + `shadow.radius` |
| L6516 | `Matrix3: .scale() is deprecated. Use .makeScale() instead.` | r185 | `makeScale()` |
| L6533 | `Matrix3: .rotate() is deprecated. Use .makeRotation() instead.` | r185 | `makeRotation()` |
| L6551 | `Matrix3: .translate() is deprecated. Use .makeTranslation() instead.` | r185 | `makeTranslation()` |
| L7290 | `Source: "Source" has been renamed to "TextureSource". Please update your code to use "THREE.TextureSource" instead.` | r186 | `THREE.TextureSource` |
| L13707, L13715 | `Object3D: "DEFAULT_MATRIX_AUTO_UPDATE" has been deprecated. Set "matrixAutoUpdate" per object instead.` | r188 | `object.matrixAutoUpdate = false` per object |
| L13732, L13740 | `Object3D: "DEFAULT_MATRIX_WORLD_AUTO_UPDATE" has been deprecated. Set "matrixWorldAutoUpdate" per object instead.` | r188 | per object |
| L40171, L40179 (and loader L21951) | `MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".` | r187 | the two scalar properties (defaults 100 and 400) |
| L49229 | `LightProbe: "LightProbe" has been removed. Use "LightProbeGrid" or "Scene.environment" instead.` | r188 | `scene.environment`, or `examples/jsm/lighting/LightProbeGrid.js` |
| L57717 | `Clock: This module has been deprecated. Please use THREE.Timer instead.` (plain `warn`, fires at EVERY `new Clock()`) | r183 | `THREE.Timer` |

All of the above were triggered and captured verbatim in TEST(t-core), except the two `DEFAULT_MATRIX_WORLD_AUTO_UPDATE` lines and `.rotate()` / `.translate()` (read in source only).

### 2.2 WebGL module (`build/three.module.js`), complete list of removal/deprecation style messages

| Line | Message | Meaning |
|---|---|---|
| L9350 | `WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead.` | emitted at the first shadow render (not at assignment), `shadowMap.type` is then reset to `PCFShadowMap` (`src/renderers/webgl/WebGLShadowMap.js` L99-L103). TEST(t-core, t-shadow) |
| L9471 | `WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.` | point light + `VSMShadowMap` = no shadow |
| L16366 | `Error: THREE.WebGLRenderer: WebGL 1 is not supported since r163.` (thrown) | WebGL2 only |
| L17025 | `WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.` (error) | see section 5.5. TEST(t-core) |
| L17036 | `WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.` | TEST(t-passes) |
| L4266 | `WebGLRenderer: <name> extension not supported.` (warnOnce) | e.g. `KHR_parallel_shader_compile` when calling `renderer.compileAsync()` on SwiftShader. TEST(t-msaa) |

Other messages you can trigger from stale code (`src/materials/Material.js` L575, L584), TEST(t-core):
- `Material: 'foo' is not a property of THREE.MeshStandardMaterial.` (unknown constructor parameter)
- `Material: parameter 'map' has value of undefined.` (pass `null`, or omit the key, never `undefined`)

### 2.3 Addons (grep over `examples/jsm` for the addons listed in section 1 and the usual loaders)

| File, line | Message | Use instead |
|---|---|---|
| `objects/Sky.js` L97 | `Sky: "turbidity" has been deprecated. Multiply "mieCoefficient" by turbidity / 2 instead.` (r188; fires when the uniform value is written). TEST(t-sky) | `mieCoefficient *= turbidity / 2` (identical image, measured) |
| `loaders/RGBELoader.js` L9 | `RGBELoader has been deprecated. Please use HDRLoader instead.` (r180) | `loaders/HDRLoader.js` |
| `lights/LightProbeGenerator.js` L21, L34 | removed (r188) | `scene.environment` |
| `helpers/LightProbeHelper.js` L26, `LightProbeHelperGPU.js` L27 | removed with LightProbe | none |
| `controls/FirstPersonControls.js` L374 | `handleResize() has been removed` | not needed |
| `loaders/KTX2Loader.js` L224 | `detectSupportAsync()` deprecated (r181) | `detectSupport( renderer )` |
| `loaders/DRACOLoader.js` L132 | `setDecoderConfig` deprecated | defaults |
| `loaders/USDZLoader.js` L9 | deprecated | `USDLoader` |

No deprecation message exists in `postprocessing/*`, `Water.js`, `Reflector.js`, `Lensflare.js`, `csm/*`, `RoomEnvironment.js`.

---

## 3. Renderer set-up

### 3.1 Constructor (`src/renderers/WebGLRenderer.js` L71-L86)

```js
new THREE.WebGLRenderer( {
  canvas, context,
  depth: true, stencil: false, alpha: false, antialias: false,
  premultipliedAlpha: true, preserveDrawingBuffer: false,
  powerPreference: 'default', failIfMajorPerformanceCaveat: false,
  reversedDepthBuffer: false,          // needs EXT_clip_control, disables logarithmicDepthBuffer (WebGLCapabilities.js L95-L104)
  outputBufferType: THREE.UnsignedByteType  // HalfFloatType/FloatType enables the built-in HDR output chain (section 5.5)
  // also read from the same object: precision ('highp'), logarithmicDepthBuffer (WebGLCapabilities.js L85, L96)
} );
```
Note: `stencil` defaults to `false`. Defaults after construction, TEST(t-core): `toneMapping = NoToneMapping` (L281), `toneMappingExposure = 1` (L289), `outputColorSpace = 'srgb'` (L316), pixel ratio 1 (L337), `shadowMap.enabled = false`, `shadowMap.type = PCFShadowMap`, `sortObjects = true` (L250), `autoClear = true` (L207), `info.autoReset = true`.

Sizing (L645-L745): `setPixelRatio( v )` then `setSize( cssW, cssH )`; the drawing buffer is `floor( cssW * pixelRatio )`. `setSize( w, h, false )` skips the CSS style. Typical: `renderer.setPixelRatio( Math.min( devicePixelRatio, 2 ) )`.

### 3.2 Colour management defaults

- `ColorManagement.enabled = true`, working space `LinearSRGBColorSpace` (`src/math/ColorManagement.js` L20-L22). TEST(t-core).
- `new THREE.Color( 0x808080 )`, CSS strings and `setHex` are interpreted as sRGB and converted to linear (`src/math/Color.js` L204-L212): `.r` reads 0.2159. `new THREE.Color( r, g, b )` with three numbers is taken as already linear (useful for HDR colours such as `new THREE.Color( 8, 6, 2 )`).
- Textures: `colorSpace` defaults to `NoColorSpace` (`src/textures/Texture.js` L50, L314). Tag colour maps (map, emissiveMap, sheenColorMap, specularColorMap) `SRGBColorSpace`; leave data maps (normal, roughness, metalness, ao, alpha) untagged.
- `renderer.outputColorSpace` default `SRGBColorSpace` (L316, getter/setter L3711-L3719).

### 3.3 Tone mapping

Constants (`src/constants.js` L423-L483): `NoToneMapping 0`, `LinearToneMapping 1`, `ReinhardToneMapping 2`, `CineonToneMapping 3`, `ACESFilmicToneMapping 4`, `CustomToneMapping 5`, `AgXToneMapping 6`, `NeutralToneMapping 7`.

Exposure (`src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js`): `toneMappingExposure` is a plain multiplier applied to the linear colour BEFORE the curve: Linear `saturate( exposure * color )` (L12), Reinhard L19, Cineon L28, ACES `color *= toneMappingExposure / 0.6` (L62), AgX L135, Neutral L175. `CustomToneMapping( color )` returns the colour unchanged (L199) unless you replace that function in `THREE.ShaderChunk.tonemapping_pars_fragment`.

Where it is applied
- In the material shader (`<tonemapping_fragment>` then `<colorspace_fragment>`) ONLY when `material.toneMapped` is true AND the current render target is `null` (or an XR target): `src/renderers/webgl/WebGLPrograms.js` L179-L185. The output colour space follows the same rule (L217): canvas = `renderer.outputColorSpace`, render target = linear working space.
- So anything rendered into a `WebGLRenderTarget` (composer, Reflector, Water, PMREM, your own targets) is linear and NOT tone mapped. With a composer, `OutputPass` does both (section 5).
- A solid `scene.background` colour or clear colour is not tone mapped when rendering directly to the canvas, but it is when it goes through `OutputPass`: `0x203040` displays as `[32,48,64]` directly and `[29,33,50]` through `RenderPass > OutputPass` with ACES. TEST(t-composer), TEST(t-passes: corner pixel `[63,80,97]` vs `[51,73,96]`).
- Per-material opt-out: `material.toneMapped = false` (`src/materials/Material.js` L467) only matters for direct-to-canvas rendering.

### 3.4 Animation loop

`renderer.setAnimationLoop( callback )` (L1624): starts a `requestAnimationFrame` loop, `setAnimationLoop( null )` stops it. The callback receives ONE argument, the rAF timestamp in ms (L1594-L1598), outside XR. TEST(t-core). `renderer.render()` updates world matrices itself (`scene.updateMatrixWorld()` L1678 when `scene.matrixWorldAutoUpdate`, camera L1682).

### 3.5 Timer instead of Clock (`src/core/Timer.js`)

```js
const timer = new THREE.Timer();
timer.connect( document );            // L43: Page Visibility API, avoids a huge delta after a tab switch
renderer.setAnimationLoop( ( time ) => {
  timer.update( time );               // L156: call exactly once per frame (timestamp optional, defaults to performance.now())
  const dt = timer.getDelta();        // L80: seconds, constant during the frame (calling it twice is safe, unlike Clock)
  const t  = timer.getElapsed();      // L91: seconds
} );
// timer.setTimescale( 0.5 ) L115 (slow motion), timer.reset() L128, timer.dispose() L140 (removes the visibility listener)
```
`EffectComposer` owns a `timer` (not a `clock`) and uses it when `render()` is called without a delta (`EffectComposer.js` L132, L225). TEST(t-composer).

### 3.6 renderer.info (`src/renderers/webgl/WebGLInfo.js`)

`info.memory = { geometries, textures }`, `info.render = { frame, calls, triangles, points, lines }`, `info.programs` (array), `info.autoReset = true` (L65), `info.reset()` (L52). `render` counters are reset at each `renderer.render()` when `autoReset` is true (`WebGLRenderer.js` L1755), so with a composer, a Reflector or shadows you only see the last pass (`calls 1, triangles 1`). Use:
```js
renderer.info.autoReset = false;
// each frame: renderer.info.reset(); composer.render( dt ); read renderer.info.render.calls
```
TEST(t-composer): 1 call with autoReset, 20 with manual reset. TEST(boilerplate): 41 calls, 30005 triangles for the whole frame (shadow pass + reflection pass + main pass + post).

`renderer.compileAsync( scene, camera )` (L1530) exists and resolves with the scene; on SwiftShader it prints `THREE.WebGLRenderer: KHR_parallel_shader_compile extension not supported.` once. TEST(t-msaa).

