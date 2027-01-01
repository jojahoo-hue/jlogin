// BODY module: realistic athlete bodies baked from the MakeHuman CC0 assets (see tools/athlete-bake).
//
//   const factory = await createBodyFactory({ category: 'F', quality: 'high', kits });
//   const body = factory.create(rosterEntry);   scene.add(body.object3d);
//
// A body is a THREE.Group with the 53-bone game rig and three draw calls (skin + eyes, kit + shoes,
// hair + eyebrows + eyelashes) for each of the levels of its quality tier (the gameplay level and
// the close-up level); only one level is visible.
//
// The factory is ready as soon as a match can be shown; the close-up level follows in the
// background (see createBodyFactory). Downloads: assets.js. Stand-ins for textures that fail: plain.js.
import * as THREE from 'three';
import { fetchBytes, loadAthleteData, morphJoints, morphPositions } from './assets.js';
import { describeLook } from './look.js';
import { buildGeometry, buildSkeleton, modelTransform } from './build.js';
import { createKitAtlas, loadKitFont, KIT_FONT_FALLBACK } from './kit.js';
import { createHairMaterial, createKitMaterial, createSkinMaterial } from './materials.js';
import { createHairPattern } from './hairtex.js';
import { createHelpers } from './helpers.js';
import { plainHairAtlas, plainScalpMask, plainSkin } from './plain.js';

const SKIN_TINT_MAX = 16;
const HAIR_TINT_MAX = 4;
const DEFAULT_KITS = [
  { shirt: '#0b5cad', shirtAccent: '#ffc93c', shorts: '#0a1b33', socks: '#ffffff', number: '#ffffff', gkShirt: '#ffc93c', gkAccent: '#0a1b33', label: 'MUC' },
  { shirt: '#f4f4f1', shirtAccent: '#c8102e', shorts: '#c8102e', socks: '#f4f4f1', number: '#c8102e', gkShirt: '#1f8a4c', gkAccent: '#f4f4f1', label: 'VIS' },
];
/**
 * A body that is in a close-up when the close-up level arrives keeps the mesh it shows (no
 * change of mesh in the middle of a shot); it takes the new one the next time it is asked for
 * detail 0. A close-up that never ends (the 7 m duel, the result scene) changes after this wait.
 */
const CLOSE_UP_PATIENCE_MS = 8000;
/** The number font is waited for this long once everything else is there, not longer. */
const FONT_GRACE_MS = 1500;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/**
 * Downloads an image (with the end of wait and the byte count of fetchBytes) and makes a texture of it.
 */
async function loadTexture(url, anisotropy, colorSpace, net) {
  const bytes = await fetchBytes(url, net);
  const type = MIME[String(url).split('.').pop().toLowerCase()] || '';
  const local = URL.createObjectURL(new Blob([bytes], type ? { type } : {}));
  try {
    const t = await new THREE.TextureLoader().loadAsync(local);
    t.colorSpace = colorSpace;
    t.anisotropy = anisotropy;
    return t;
  } catch (e) {
    throw new Error(`athlete asset ${url}: not a readable image`);
  } finally {
    URL.revokeObjectURL(local);
  }
}

// Hair is cut by alpha to coverage, which needs the alpha of each fragment; that alpha must not be
// written into the target (a canvas would let the page show through along every edge of the hair,
// r188 always asks for a drawing buffer with alpha). three.js only sets the colour mask when its own
// cached value changes, so the mask set here holds for the draw of this mesh.
function keepTargetAlpha(renderer) {
  renderer.getContext().colorMask(true, true, true, false);
}

function restoreTargetAlpha(renderer) {
  renderer.getContext().colorMask(true, true, true, true);
}

/**
 * Resolves as soon as a match can be shown: the manifest of the category, its rig, the levels of
 * details 1 and 2 and the textures are in. The close-up level (detail 0) is downloaded afterwards,
 * in the background: until it is there setDetail(0) shows the level of detail 1, and the bodies
 * take the close-up level by themselves once it has arrived (see setDetail).
 *
 * What fails, and how: a geometry file or the manifest rejects with an Error that names the file
 * (HTTP status, or nothing received for `stallMs`); a texture that fails is replaced by a plain
 * one of the right colour, with a console warning; the close-up level that fails leaves the match
 * level in the close-ups, with a console warning.
 *
 * @param {object} o
 * @param {'F'|'M'} o.category
 * @param {'low'|'medium'|'high'|'ultra'} [o.quality]
 * @param {object[]} [o.kits] [kit0, kit1], kit = { shirt, shirtAccent, shorts, socks, number, gkShirt, gkAccent, label }
 * @param {string|URL} [o.assetsBase] URL of assets/athletes/
 * @param {function(number, number): void} [o.onProgress] (bytes received, bytes expected) of what
 *   the returned promise waits for, called as the files arrive; the last call has both equal.
 *   The total is 0 until the manifest is read.
 * @param {number} [o.stallMs] a download is given up when no byte has arrived for this long (30000)
 * @param {AbortSignal} [o.signal] gives up every download of this factory; the promise then rejects
 *   with an Error named 'AbortError'
 * @param {number} [o.closeUpPatience] milliseconds, see CLOSE_UP_PATIENCE_MS
 * @returns {Promise<{create: Function, dispose: Function, info: object, closeUps: Promise<boolean>}>}
 *   `closeUps` resolves once the close-up level is there (true) or has failed (false); nobody has
 *   to wait for it.
 */
export async function createBodyFactory({ category = 'F', quality = 'medium', kits, assetsBase, onProgress, stallMs, signal, closeUpPatience = CLOSE_UP_PATIENCE_MS } = {}) {
  let base = assetsBase ? new URL(String(assetsBase), document.baseURI) : new URL('../../../../../assets/athletes/', import.meta.url);
  if (!base.pathname.endsWith('/')) base = new URL(`${base.pathname}/`, base);
  const anisotropy = quality === 'low' ? 1 : quality === 'medium' ? 2 : 8;
  // One switch for every download of this factory: the caller's signal, a failure, dispose().
  const ctl = new AbortController();
  const giveUp = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', giveUp, { once: true });
  }
  let loaded = 0;
  let total = 0;
  const report = () => { if (onProgress) onProgress(loaded, Math.max(total, loaded)); };
  const net = { stallMs, signal: ctl.signal, onBytes: (n) => { loaded += n; report(); } };
  const degraded = [];
  /** A texture that fails does not cost the match: a plain one takes its place. */
  const orPlain = (job, file, make) => job.catch((e) => {
    if (ctl.signal.aborted) throw e;
    console.warn(`[body] ${file} could not be loaded, a plain texture replaces it: ${e.message}`);
    degraded.push(file);
    return make();
  });
  const fontJob = loadKitFont();
  let dataJob = null;
  let textureJob = null;
  // The textures start with the geometry, as soon as the manifest has named them.
  const onManifest = ({ manifest, cat, firstBytes }) => {
    const sizes = manifest.bytes || {};
    const skinSize = manifest.skinSize[quality] || 1024;
    const skinFiles = cat.skin.map((v) => v.files[String(skinSize)]);
    total = loaded + firstBytes + [manifest.hair.file, cat.scalpMask, ...skinFiles].reduce((a, f) => a + (sizes[f] || 0), 0);
    report();
    textureJob = Promise.allSettled([
      orPlain(loadTexture(new URL(manifest.hair.file, base), anisotropy, THREE.SRGBColorSpace, net), manifest.hair.file,
        () => plainHairAtlas(manifest.hair)),
      orPlain(loadTexture(new URL(cat.scalpMask, base), 1, THREE.NoColorSpace, net), cat.scalpMask,
        () => dataJob.then((d) => plainScalpMask(d.levels.get(d.firstLevels[0]).parts))),
      ...cat.skin.map((v, i) => orPlain(loadTexture(new URL(skinFiles[i], base), anisotropy, THREE.SRGBColorSpace, net), skinFiles[i],
        () => plainSkin(v.mean, manifest.eyeRect))),
    ]);
  };
  let data;
  let textures;
  try {
    dataJob = loadAthleteData(base, category, quality, { ...net, onManifest });
    dataJob.catch(() => {}); // awaited below; the scalp stand-in may hold a second reference
    data = await dataJob;
    const settled = await textureJob;
    const failed = settled.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    textures = settled.map((r) => r.value);
  } catch (e) {
    ctl.abort();
    if (textureJob) textureJob.then((list) => { for (const r of list) if (r.status === 'fulfilled') r.value.dispose(); });
    if (signal) signal.removeEventListener('abort', giveUp);
    throw e;
  }
  loaded = Math.max(total, loaded);
  total = loaded;
  report();
  const { manifest, cat } = data;
  const [hairTex, scalpTex, ...skinTex] = textures;
  const font = await Promise.race([fontJob, new Promise((resolve) => { setTimeout(resolve, FONT_GRACE_MS, KIT_FONT_FALLBACK); })]);
  const teamKits = [0, 1].map((i) => ({ ...DEFAULT_KITS[i], ...((kits && kits[i]) || {}) }));
  const atlasSize = quality === 'high' || quality === 'ultra' ? 2048 : 1024;
  const atlases = teamKits.map((kit) => createKitAtlas({
    kit, size: atlasSize, layout: manifest.kit, guides: cat.kitGuides, font, anisotropy,
  }));
  // Tints above 1 cannot live in normalised vertex colours: the material colour carries the scale.
  const skinMaterials = skinTex.map((t) => {
    const m = createSkinMaterial(t, scalpTex, manifest.eyeRect, quality);
    m.color.setScalar(SKIN_TINT_MAX);
    return m;
  });
  const hairPattern = createHairPattern(Math.min(anisotropy, 4));
  const hairMaterial = createHairMaterial(hairTex, scalpTex, hairPattern, quality, manifest.hair);
  hairMaterial.color.setScalar(HAIR_TINT_MAX);
  const kitMaterials = atlases.map((a) => createKitMaterial(a.texture, quality));
  const names = manifest.bones;
  const parents = manifest.parents;
  const bi = (n) => names.indexOf(n);
  const ankles = [bi('foot_l'), bi('foot_r')];
  const bodies = new Set();
  let disposed = false;

  // The close-up level: nobody waits for it. It starts now that everything a match needs is in,
  // so that it does not take their bandwidth; one task later, so that a factory which is disposed
  // of as soon as it is ready (the visitor chose the other team meanwhile) asks for nothing.
  const closeLevel = data.detailLevels[0];
  const playLevel = data.detailLevels[1];
  let closeState = data.laterLevels.length ? 'loading' : 'ready';
  let closeSince = 0; // when the close-up level arrived (performance.now())
  const closeUps = data.laterLevels.length
    ? new Promise((resolve) => { setTimeout(resolve, 0); }).then(() => data.loadLater({ stallMs, signal: ctl.signal, priority: 'low' })).then(() => {
      closeState = 'ready';
      closeSince = performance.now();
      return true;
    }, (e) => {
      closeState = 'failed';
      if (!ctl.signal.aborted) console.warn(`[body] the close-up level could not be loaded, close-ups keep the match level: ${e.message}`);
      return false;
    })
    : Promise.resolve(true);

  /**
   * Builds the body of one roster entry (from makeRoster: role, number, height, hand, look).
   */
  function create(entry) {
    const team = entry.team === 1 ? 1 : 0;
    const gk = entry.role === 'GK';
    const look = describeLook(entry, category, cat, manifest);
    const height = entry.height || (category === 'M' ? 1.86 : 1.73);
    const joints = morphJoints(data.rigBuf, cat.rig, names.length, look.weights);
    const kitName = gk ? 'kit_gk' : 'kit_field';
    // Model transform from the most detailed level a match waits for: the same body whether the
    // close-up level has arrived or not.
    const best = data.levels.get(Math.min(...data.firstLevels));
    const xf = modelTransform(
      morphPositions(best.parts.skin, look.weights, new Float32Array(best.parts.skin.nv * 3)),
      morphPositions(best.parts[kitName], look.weights, new Float32Array(best.parts[kitName].nv * 3)),
      joints, ankles, height,
    );
    const object3d = new THREE.Group();
    object3d.name = `athlete-${entry.id ?? ''}`;
    const helperDefs = manifest.helpers || [];
    const sk = buildSkeleton(names, parents, joints, xf,
      helperDefs.length ? (bones, rest) => createHelpers(helperDefs, bones, rest, object3d, height / 1.8) : null);
    object3d.add(sk.root);
    // Helper bones follow the game bones. They are refreshed whenever the world matrices of the body
    // are updated (every render does it), unless finalizePose() was called since the last refresh.
    // The same moment serves a body that shows a stand-in for the close-up level (see setDetail).
    let helpersFresh = false;
    let waiting = false;
    const updateMatrixWorld = object3d.updateMatrixWorld;
    object3d.updateMatrixWorld = function refreshBody(force) {
      if (waiting && closeState === 'ready' && performance.now() - closeSince >= closeUpPatience) {
        waiting = false;
        show(closeLevel);
      }
      if (sk.helpers && !helpersFresh) sk.helpers.update();
      helpersFresh = false;
      updateMatrixWorld.call(this, force);
    };
    const slot = atlases[team].slotFor(entry.number ?? 0, gk);
    const sphere = new THREE.Sphere(new THREE.Vector3(0, height * 0.55, 0), height * 1.35);
    const box = new THREE.Box3(new THREE.Vector3(-height, -0.6, -height), new THREE.Vector3(height, height * 1.9, height));
    const identity = new THREE.Matrix4();
    const built = new Map(); // level -> meshes
    const geometries = [];

    function buildLevel(lv) {
      const parts = data.levels.get(lv).parts;
      const w = look.weights;
      const meshes = [];
      // A level built after the others (the close-up level that arrived during the match) takes
      // what its owner has set on the meshes meanwhile: render layers, shadows, order.
      const like = built.size ? built.values().next().value : null;
      const add = (geometry, material) => {
        geometry.boundingSphere = sphere;
        geometry.boundingBox = box;
        const mesh = new THREE.SkinnedMesh(geometry, material);
        if (material.userData.depthMaterial) mesh.customDepthMaterial = material.userData.depthMaterial;
        if (material.alphaToCoverage) {
          mesh.onBeforeRender = keepTargetAlpha;
          mesh.onAfterRender = restoreTargetAlpha;
        }
        mesh.boundingSphere = sphere;
        mesh.boundingBox = box;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const twin = like && like[meshes.length];
        if (twin) {
          mesh.layers.mask = twin.layers.mask;
          mesh.castShadow = twin.castShadow;
          mesh.receiveShadow = twin.receiveShadow;
          mesh.renderOrder = twin.renderOrder;
          mesh.frustumCulled = twin.frustumCulled;
        }
        mesh.bind(sk.skeleton, identity);
        mesh.visible = false;
        object3d.add(mesh);
        meshes.push(mesh);
        geometries.push(geometry);
      };
      // Skin and eyes. The goalkeeper only shows the first triangle group (head, neck, hands).
      const scalp = { ratio: look.scalpRatio, alpha: look.scalpAlpha };
      if (look.scalpFade) scalp.fade = [sk.rest.head.head.y + 0.01 * height, height - 0.06 * height];
      const skinItems = [{ part: parts.skin, weights: w, color: look.skinTint, scalp, tris: gk ? parts.skin.groups[0] : undefined }];
      if (parts.eyes) skinItems.push({ part: parts.eyes, weights: w, color: look.eyeTint });
      add(buildGeometry(skinItems, xf, SKIN_TINT_MAX), skinMaterials[look.skinVariant]);
      // Kit: texture coordinates point to this player's tiles of the team atlas.
      const kitPart = parts[kitName];
      const atlas = atlases[team];
      add(buildGeometry([{
        part: kitPart,
        weights: w,
        uvFn: (p, out, o) => {
          for (let i = 0; i < p.nv; i++) atlas.mapUv(p.zone[i], slot, gk, p.uv[i * 2], p.uv[i * 2 + 1], out, o + i * 2);
        },
      }], xf), kitMaterials[team]);
      // Hair, eyebrows, eyelashes.
      const hairItems = [];
      const tint = look.hairTint;
      for (const name of look.hairParts) {
        if (parts[name]) hairItems.push({ part: parts[name], weights: w, color: tint, fade: look.scalpFade ? scalp.fade : undefined });
      }
      if (look.browPart && parts[look.browPart]) hairItems.push({ part: parts[look.browPart], weights: w, color: look.browTint, thin: look.browThin });
      if (parts.lashes) hairItems.push({ part: parts.lashes, weights: w, color: [0.05, 0.04, 0.04] });
      if (hairItems.length) add(buildGeometry(hairItems, xf, HAIR_TINT_MAX, true), hairMaterial);
      built.set(lv, meshes);
    }

    // Every level that is there is built now, behind the loading screen. A level that arrives
    // later is built when this body first shows it.
    for (const lv of new Set(data.detailLevels)) if (data.levels.has(lv)) buildLevel(lv);

    let shown = -1;
    function show(lv) {
      if (!built.has(lv)) buildLevel(lv);
      for (const [level, meshes] of built) for (const m of meshes) m.visible = level === lv;
      shown = lv;
    }

    const r = sk.rest;
    const len = (a, b) => r[a].head.distanceTo(r[b].head);
    const eyesPart = best.parts.eyes;
    let eyeHeight = r.head.head.y + (r.head.tail.y - r.head.head.y) * 0.3;
    if (eyesPart) {
      const ep = morphPositions(eyesPart, look.weights, new Float32Array(eyesPart.nv * 3));
      let s = 0;
      for (let i = 1; i < ep.length; i += 3) s += ep[i];
      eyeHeight = ((s / eyesPart.nv) - xf.oy) * xf.scale;
    }
    const metrics = {
      height,
      eyeHeight,
      shoulderY: (r.upperarm_l.head.y + r.upperarm_r.head.y) / 2,
      shoulderHalf: Math.abs(r.upperarm_l.head.x - r.upperarm_r.head.x) / 2,
      hipY: (r.thigh_l.head.y + r.thigh_r.head.y) / 2,
      hipHalf: Math.abs(r.thigh_l.head.x - r.thigh_r.head.x) / 2,
      upperArm: len('upperarm_l', 'lowerarm_l'),
      forearm: len('lowerarm_l', 'hand_l'),
      hand: r.hand_l.head.distanceTo(r.middle_03_l.tail),
      thigh: len('thigh_l', 'calf_l'),
      shin: len('calf_l', 'foot_l'),
      footLength: Math.abs(r.ball_l.tail.z - r.foot_l.head.z) + 0.075 * xf.scale,
      ankleHeight: r.foot_l.head.y,
    };

    let detail = -1;
    const body = {
      object3d,
      bones: sk.bones,
      root: sk.root,
      rest: sk.rest,
      metrics,
      look,
      /**
       * Poses the helper bones (half-way shoulder and hip bones, twist bones, hanging cloth) from the
       * 53 game bones. Call it once per frame after writing the bones; cheap. If it is not called,
       * the next update of the world matrices does it.
       */
      finalizePose() {
        if (!sk.helpers) return;
        sk.helpers.update();
        helpersFresh = true;
      },
      /**
       * 0 = close-up (replays, intro), 1 = gameplay, 2 = far / low tier.
       * While the close-up level is still on its way, detail 0 shows the gameplay level. Once it
       * has arrived, a body takes it the next time it goes from another detail to 0; a body that
       * stays at detail 0 keeps its mesh for closeUpPatience, then changes.
       */
      setDetail(n) {
        const d = Math.max(0, Math.min(2, n | 0));
        if (d === detail) return;
        detail = d;
        const lv = data.detailLevels[d];
        waiting = !data.levels.has(lv);
        show(waiting ? playLevel : lv);
      },
      /** Triangles drawn at the current detail. */
      triangles() {
        let n = 0;
        for (const m of built.get(shown)) n += m.geometry.index.count / 3;
        return n;
      },
      dispose() {
        waiting = false;
        for (const g of geometries) g.dispose();
        sk.skeleton.dispose();
        object3d.removeFromParent();
        bodies.delete(body);
      },
    };
    body.setDetail(1);
    bodies.add(body);
    return body;
  }

  return {
    create,
    closeUps,
    info: {
      category, quality, levels: data.detailLevels, bones: names, kitCanvases: atlases.map((a) => a.canvas),
      /** 'loading', 'ready' or 'failed': the level of detail 0. */
      get closeUps() { return closeState; },
      /** Files replaced by a plain texture because they could not be loaded. */
      degraded,
      /** Bytes the promise of the factory waited for. */
      bytes: total,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ctl.abort(); // the close-up level, if it is still on its way
      if (signal) signal.removeEventListener('abort', giveUp);
      for (const b of [...bodies]) b.dispose();
      for (const m of skinMaterials) m.dispose();
      hairMaterial.userData.depthMaterial.dispose();
      hairMaterial.dispose();
      hairPattern.dispose();
      for (const m of kitMaterials) m.dispose();
      for (const a of atlases) a.dispose();
      for (const t of skinTex) t.dispose();
      scalpTex.dispose();
      hairTex.dispose();
    },
  };
}
