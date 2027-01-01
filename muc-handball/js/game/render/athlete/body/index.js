// BODY module: realistic athlete bodies baked from the MakeHuman CC0 assets (see tools/athlete-bake).
//
//   const factory = await createBodyFactory({ category: 'F', quality: 'high', kits });
//   const body = factory.create(rosterEntry);   scene.add(body.object3d);
//
// A body is a THREE.Group with the 53-bone game rig and three draw calls (skin + eyes, kit + shoes,
// hair + eyebrows + eyelashes) for each of its three detail levels; only one level is visible.
import * as THREE from 'three';
import { loadAthleteData, morphJoints, morphPositions } from './assets.js';
import { describeLook } from './look.js';
import { buildGeometry, buildSkeleton, modelTransform } from './build.js';
import { createKitAtlas, loadKitFont } from './kit.js';
import { createHairMaterial, createKitMaterial, createSkinMaterial } from './materials.js';
import { createHairPattern } from './hairtex.js';
import { createHelpers } from './helpers.js';

const SKIN_TINT_MAX = 16;
const HAIR_TINT_MAX = 4;
const DEFAULT_KITS = [
  { shirt: '#0b5cad', shirtAccent: '#ffc93c', shorts: '#0a1b33', socks: '#ffffff', number: '#ffffff', gkShirt: '#ffc93c', gkAccent: '#0a1b33', label: 'MUC' },
  { shirt: '#f4f4f1', shirtAccent: '#c8102e', shorts: '#c8102e', socks: '#f4f4f1', number: '#c8102e', gkShirt: '#1f8a4c', gkAccent: '#f4f4f1', label: 'VIS' },
];

function loadTexture(url, anisotropy, colorSpace = THREE.SRGBColorSpace) {
  return new THREE.TextureLoader().loadAsync(url.href || url).then((t) => {
    t.colorSpace = colorSpace;
    t.anisotropy = anisotropy;
    return t;
  });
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
 * @param {object} o
 * @param {'F'|'M'} o.category
 * @param {'low'|'medium'|'high'|'ultra'} [o.quality]
 * @param {object[]} [o.kits] [kit0, kit1], kit = { shirt, shirtAccent, shorts, socks, number, gkShirt, gkAccent, label }
 * @param {string|URL} [o.assetsBase] URL of assets/athletes/
 * @returns {Promise<{create: Function, dispose: Function, info: object}>}
 */
export async function createBodyFactory({ category = 'F', quality = 'medium', kits, assetsBase } = {}) {
  let base = assetsBase ? new URL(String(assetsBase), document.baseURI) : new URL('../../../../../assets/athletes/', import.meta.url);
  if (!base.pathname.endsWith('/')) base = new URL(`${base.pathname}/`, base);
  const data = await loadAthleteData(base, category, quality);
  const { manifest, cat } = data;
  const anisotropy = quality === 'low' ? 1 : quality === 'medium' ? 2 : 8;
  const skinSize = manifest.skinSize[quality] || 1024;
  const [hairTex, scalpTex, font, ...skinTex] = await Promise.all([
    loadTexture(new URL(manifest.hair.file, base), anisotropy),
    loadTexture(new URL(cat.scalpMask, base), 1, THREE.NoColorSpace),
    loadKitFont(),
    ...cat.skin.map((v) => loadTexture(new URL(v.files[String(skinSize)], base), anisotropy)),
  ]);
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
    // Model transform from the most detailed level that is loaded.
    const best = data.levels.get(Math.min(...data.detailLevels));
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
    let helpersFresh = false;
    if (sk.helpers) {
      const updateMatrixWorld = object3d.updateMatrixWorld;
      object3d.updateMatrixWorld = function refreshHelpers(force) {
        if (!helpersFresh) sk.helpers.update();
        helpersFresh = false;
        updateMatrixWorld.call(this, force);
      };
    }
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

    for (const lv of new Set(data.detailLevels)) buildLevel(lv);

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
      /** 0 = close-up (replays, intro), 1 = gameplay, 2 = far / low tier. */
      setDetail(n) {
        const d = Math.max(0, Math.min(2, n | 0));
        if (d === detail) return;
        detail = d;
        const lv = data.detailLevels[d];
        for (const [level, meshes] of built) for (const m of meshes) m.visible = level === lv;
      },
      /** Triangles drawn at the current detail. */
      triangles() {
        let n = 0;
        for (const m of built.get(data.detailLevels[detail])) n += m.geometry.index.count / 3;
        return n;
      },
      dispose() {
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
    info: { category, quality, levels: data.detailLevels, bones: names, kitCanvases: atlases.map((a) => a.canvas) },
    dispose() {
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
