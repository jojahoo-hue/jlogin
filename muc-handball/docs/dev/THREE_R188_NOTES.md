# three.js r188 (0.188.0) with WebGLRenderer: verified notes

Everything below was measured in this sandbox (headless Chromium, software WebGL2) with the probe
pages in `/tmp/claude-0/s/147725518373/scratchpad/lab/r188-tests/` (raw results in `out.txt` and
`out2.txt` there) or by a design study that smoke-tested it. When in doubt, read the vendored
source: `SITE/vendor/three/three.module.js`, `three.core.js`, `addons/**`.

A complete working reference (sky, sun shadow, reflective floor, PMREM, bloom, grading, resize,
dispose, zero warnings) is `/tmp/claude-0/s/147725518373/scratchpad/lab/boilerplate-r188.html`
(run it with `node bptest.mjs boilerplate-r188.html` from that folder).

## 1. Imports

- Every page needs an import map before any module script (addons import the bare specifier `three`):
  `{"imports":{"three":"./vendor/three/three.module.js","three/addons/":"./vendor/three/addons/"}}`
  `three.module.js` itself imports `./three.core.js`. There is no minified build.
- Vendored addon folders: `postprocessing`, `shaders`, `objects` (Sky, Water, Reflector, Lensflare,
  ShadowMesh, MarchingCubes, GroundedSkybox), `csm`, `environments`, `geometries` (LoftGeometry,
  RoundedBoxGeometry, ParametricGeometry, DecalGeometry), `lighting` (LightProbeGridWebGL +
  LightProbeGridUtils), `math`, `utils` (BufferGeometryUtils, SkeletonUtils, ...), `capabilities`.
  WebGPU-only files were removed. Never import `three/webgpu` or `three/tsl`.
- `FullScreenQuad` is NOT exported by `three`: import it from `three/addons/postprocessing/Pass.js`.
- The math and scene-graph classes of `three.core.js` (Vector3, Quaternion, Matrix4, Bone, Skeleton,
  Object3D ...) import fine in Node (`import * as THREE from '<abs path>/vendor/three/three.core.js'`),
  so pure animation maths can be unit-tested without a browser.

## 2. Gone, renamed, or warning (each of these prints a console warning: forbidden in our code)

| Old habit | r188 |
|---|---|
| `new THREE.Clock()` | deprecated, warns. Use `new THREE.Timer()`; call `timer.update(timestamp)` once per frame, then `timer.getDelta()` / `timer.getElapsed()`. Better: keep your own time from the rAF timestamp. |
| `renderer.shadowMap.type = PCFSoftShadowMap` | removed: warns at render time and falls back to `PCFShadowMap`. Softness comes from `light.shadow.radius`. |
| `new THREE.LightProbe()`, `LightProbeGenerator` | removed (stub that warns). Use `scene.environment` (PMREM) or `LightProbeGridWebGL`. |
| `THREE.Source` | renamed `TextureSource`. |
| `sky.material.uniforms.turbidity.value = x` | deprecated, warns. Multiply `mieCoefficient` by `turbidity / 2` instead. |
| `Object3D.DEFAULT_MATRIX_AUTO_UPDATE = false` | deprecated, warns. Set `matrixAutoUpdate` per object. |
| `Matrix3.scale()` | deprecated: `makeScale()`. |
| `iridescenceThicknessRange` | replaced by `iridescenceThicknessMinimum` / `Maximum`. |
| unknown material parameter, or `map: undefined` in a material constructor | warns (`'foo' is not a property of ...`, `parameter 'map' has value of undefined`). Build the parameter object conditionally. |
| `outputEncoding`, `sRGBEncoding`, `texture.encoding`, `physicallyCorrectLights`, `useLegacyLights`, `WebGL1Renderer`, `Geometry`, `Face3`, `PlaneBufferGeometry`..., `LuminanceFormat`, `WebGLMultipleRenderTargets`, `DataTexture3D` | do not exist (silently ignored or undefined). Use `outputColorSpace`, `texture.colorSpace = THREE.SRGBColorSpace`, `WebGLRenderTarget(w, h, { count })`, `Data3DTexture`. |
| `renderer.compileAsync()` where `KHR_parallel_shader_compile` is missing (it is missing here) | warns. Guard: `renderer.extensions.has('KHR_parallel_shader_compile') ? await renderer.compileAsync(scene, camera) : renderer.compile(scene, camera)`. |
| `Lensflare` addon inside a multisampled target | `GL_INVALID_OPERATION: glCopyTexSubImage2D` on every frame. Do not use Lensflare; draw glare yourself. |
| `OutputPass` inside `renderer.setEffects([...])` | warns: not needed there. |

Renderer defaults: `toneMapping = NoToneMapping`, `toneMappingExposure = 1`, `outputColorSpace = 'srgb'`,
colour management on (working space linear sRGB), `pixelRatio = 1`, `shadowMap.enabled = false`,
`shadowMap.type = PCFShadowMap`, `info.autoReset = true`. Renderer constructor options
(`antialias`, `outputBufferType`, ...) cannot change after creation: choose the quality tier first.

## 3. Light units

- Lights are physical: a white Lambert surface under `AmbientLight(0xffffff, 1)` renders 0.318 (1/pi).
  Multiply legacy intensities by pi.
- `material.envMapIntensity` has NO effect when the environment comes from `scene.environment`
  (measured); it only scales the material's own `envMap`. Use `scene.environmentIntensity`
  (and `scene.environmentRotation`) for the global one.

## 4. HDR output: two working pipelines

A. Built-in (recommended on capable devices; verified end to end):
```js
const renderer = new THREE.WebGLRenderer({ antialias: true, outputBufferType: THREE.HalfFloatType });
renderer.toneMapping = THREE.ACESFilmicToneMapping; // or AgX, Neutral, or CustomToneMapping
renderer.setEffects([bloomPass, gradePass]);        // optional; passes from addons/postprocessing work
renderer.render(scene, camera);                     // scene -> MSAA x4 half-float target -> effects -> tone map + sRGB
```
  - Tone mapping and colour-space conversion are applied automatically at the end.
  - With no effects the picture equals `RenderPass > OutputPass`.
  - `setEffects()` on a default (8-bit) renderer logs an ERROR: it requires `outputBufferType`
    `HalfFloatType` or `FloatType`.
  - An effect with `needsDepthTexture = true` receives the resolved scene depth (use it for depth of
    field; `BokehPass` instead re-renders the whole scene with a depth material and gives halos).
  - A custom grade can live in the tone-mapping function: `renderer.toneMapping = THREE.CustomToneMapping`
    and replace the `CustomToneMapping` stub in `THREE.ShaderChunk.tonemapping_pars_fragment` BEFORE any
    material compiles. The same grade then also works on a low tier that renders straight to the canvas.

B. EffectComposer (also verified):
```js
const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);   // renderer created with antialias: false
composer.setPixelRatio(pr); composer.setSize(w, h);  // target size = size x pixelRatio; call both on resize
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), strength, radius, threshold));
composer.addPass(new OutputPass());                  // tone mapping + sRGB, must be last (FXAA goes after it, SMAA before)
```
  - The composer's default target is half-float with `samples = 0`: without `samples` there is NO
    antialiasing even if the canvas has `antialias: true`.
  - A custom final `ShaderPass` without `#include <tonemapping_fragment>` and
    `#include <colorspace_fragment>` shows a dark linear image.
  - When several `render()` calls happen per frame set `renderer.info.autoReset = false` and call
    `renderer.info.reset()` yourself, otherwise `info.render.calls` only counts the last pass.

Max MSAA samples here: 4. `renderer.capabilities.maxSamples` tells the real value.

## 5. Sky, sun and exposure (this is where frames go black or white)

- `Sky` (addons/objects/Sky.js) is scene-referred HDR and has built-in procedural clouds
  (`cloudCoverage` 0.4, `cloudDensity`, `cloudScale`, `cloudSpeed`, `cloudElevation`, `time`). Uniforms:
  `rayleigh`, `mieCoefficient`, `mieDirectionalG`, `sunPosition`, `showSunDisc`, plus the deprecated
  `turbidity`. Material: `BackSide`, `depthWrite: false`, `toneMapped: true`, no fog.
- Measured radiance: dome 0.2 to 10 units (zenith about 1.3 with the sun at 50 degrees, 0.2 at 15
  degrees; horizon opposite the sun 3 to 5), **sun disc 40,000 to 75,000**.
- **Black-sun bug**: values above 65,504 overflow a half-float target, become Inf/NaN and render BLACK
  after tone mapping; bloom spreads the hole. Fix: `sky.material.uniforms.showSunDisc.value = 0`
  (the sky near the sun is then 12 to 20) and draw your own sun glow, or clamp the sky output in its
  fragment shader (the boilerplate clamps at 6000 so that bloom cannot overflow either).
- Because the sky is that bright, `toneMappingExposure` ends up far below 1 (0.07 in the boilerplate with
  sun intensity 34; a tuned alternative is exposure about 0.4 with the sky colour compressed as
  `c / (1 + max(c) / 6)` and sun intensity about 14). Sun, sky and exposure must be tuned together.
  A camera looking within about 20 degrees of the sun whites out at court exposure: keep gameplay cameras
  away from the sun axis or switch to a darker exposure preset for silhouette shots.
- PMREM: `new THREE.PMREMGenerator(renderer).fromScene(skyScene)` takes about 30 ms; assign
  `scene.environment = rt.texture`. Generate it with the sun disc OFF (otherwise rough metals show
  fireflies up to 280 units) and light the sun with a `DirectionalLight`. A PMREM captured from the sky
  alone lights the court as if there were no roof: capture it from inside the venue or lower
  `scene.environmentIntensity`.
- `LightProbeGridWebGL` (addons/lighting) gives baked diffuse GI in WebGL (about 150 probes bake in
  0.4 to 0.65 s at load). Costs 7 3D-texture fetches per lit fragment: desktop tiers only.

## 6. Shadows

- `PCFShadowMap` + `light.shadow.radius`: penumbra width is about 1.4 texels x radius (1024 map over
  20 m: radius 4 gives 11 cm, radius 8 gives 22 cm) but it is dithered: noise grows with the radius
  (std 0.07 at radius 4, 0.086 at 16). `VSMShadowMap` is smooth (noise 0.006, `shadow.blurSamples`) but
  needs `shadow.bias = -0.0005` or lit areas lose 8 percent, and it leaks light between overlapping casters.
- Non-square maps work: `light.shadow.mapSize.set(2048, 512)` suits a low sun over a 44 x 24 m court.
  Fit the orthographic shadow camera to the court by hand (defaults are -5..5, near 0.5, far 500).
  Typical: `bias -0.0005`, `normalBias 0.03`.
- `renderer.shadowMap.autoUpdate = false` + `renderer.shadowMap.needsUpdate = true` and the per-light
  `light.shadow.autoUpdate` / `needsUpdate` work as expected. `light.shadow.camera.layers` is honoured,
  so a cheaper LOD can be used for the shadow pass.
- `CSM` works but patches shader chunks globally and does not restore them on dispose; the `SunLight`
  addon is node based. A bounded court needs neither: one fitted directional light.
- No SSAO/GTAO pass ships for WebGL in r188. Contact shadows must be done by hand (blob decals or a
  small AO render target multiplied into the floor).

## 7. Skinned and instanced meshes

- A `SkinnedMesh` computes its bounding sphere once, on first render, in the pose of that moment. It is
  NOT updated when bones move: a character animated away from its origin gets frustum-culled and
  disappears (measured). Either `mesh.frustumCulled = false`, or keep the mesh's Object3D at the
  character's position and give it a generous manual `boundingSphere`. `computeBoundingSphere()` on a
  SkinnedMesh walks every vertex on the CPU: never per frame.
- Skin weights must sum to 1 (`geometry.normalizeSkinWeights()`), otherwise vertices collapse towards
  the origin. `skinIndex` may be Uint8, Uint16 or Float32. 300 bones work (bone texture is float).
- `mesh.clone()` SHARES the skeleton and the bones are not children of the clone. For independent
  copies use `SkeletonUtils.clone()` (addons/utils/SkeletonUtils.js) or build a skeleton per character.
- Shadows of skinned meshes follow the bones correctly.
- `InstancedMesh`: bounding sphere computed at first render and stale afterwards; after moving
  instances set `instanceMatrix.needsUpdate = true` AND call `computeBoundingSphere()` (or disable
  culling). `BatchedMesh` works with per-object culling in one draw call.

## 8. Textures and materials

- `CanvasTexture` defaults to NO colour space: set `texture.colorSpace = THREE.SRGBColorSpace` for
  colour maps (a mid grey otherwise shows as 188 instead of 128). `needsUpdate = true` after redrawing.
  `anisotropy` up to `renderer.capabilities.getMaxAnisotropy()` (16).
- Text drawn into a canvas with a self-hosted font needs `await document.fonts.load('700 64px "Barlow Condensed"')` first.
- `onBeforeCompile` and `ShaderChunk` patches depend on exact r188 source strings: keep them in one
  place and assert that the anchor string exists (throw a clear error otherwise).
- The stock `Reflector` renders the whole scene mirrored as a perfect mirror (no Fresnel, no
  roughness). For a glossy floor render only what matters (players, ball, goals on a dedicated layer)
  into a half-resolution target with a mirrored camera and mix it in the floor material.

## 9. Lifecycle and measurement

- Dispose geometries, materials, textures, render targets, PMREM generators, composers and passes;
  check `renderer.info.memory` returns to its baseline. `renderer.dispose()` then
  `renderer.forceContextLoss()` when the game closes.
- First-frame shader compilation of about 30 programs takes 1.4 to 1.8 s in software: precompile
  behind the loading screen.
- Software rendering here costs 100 to 400 ms per frame at 960 x 540 with the full pipeline (30 ms at
  480 x 270 on the lowest tier). In tests step a fixed number of frames at a small size; never wait on
  wall-clock animation. `gl.finish()` does not block in this environment: use a 1 x 1 `readPixels` to
  synchronise when timing.
- `renderer.setAnimationLoop(cb)` passes the timestamp to `cb`.

## 10. More detail

A second, longer set of notes written from the same probes (API tables, resize and dispose recipes,
per-pass remarks) is in `/tmp/claude-0/s/147725518373/scratchpad/lab/THREE_R188_NOTES_DETAILS.md`.
Where the two differ, trust the vendored source.
