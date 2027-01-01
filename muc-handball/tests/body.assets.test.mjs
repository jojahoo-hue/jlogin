// Checks the baked athlete assets (assets/athletes/) and the pure-data half of the BODY runtime:
// manifest and buffers are consistent, weights are normalised, sizes stay within the budgets and
// every roster entry yields a finite, individual shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRoster, QUALITY } from '../js/game/sim/contracts.js';
import { decodePart, morphPositions, morphJoints, manifestName, planLevels } from '../js/game/render/athlete/body/assets.js';
import { describeLook } from '../js/game/render/athlete/body/look.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/athletes');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const size = (f) => fs.statSync(path.join(dir, f)).size;
const buffer = (f) => { const b = fs.readFileSync(path.join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const MB = 1024 * 1024;

const GAME_BONES = ['Root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'];
for (const s of ['l', 'r']) {
  GAME_BONES.push(`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`);
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) for (const k of ['01', '02', '03']) GAME_BONES.push(`${f}_${k}_${s}`);
  GAME_BONES.push(`thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`);
}

test('the manifests the game downloads: one category each, the same content, the true sizes', () => {
  const files = (entry) => [entry.rig.file, entry.scalpMask, ...entry.levels.map((l) => l.file), ...entry.skin.flatMap((v) => Object.values(v.files))];
  for (const [cat, entry] of Object.entries(manifest.categories)) {
    const slim = JSON.parse(fs.readFileSync(path.join(dir, manifestName(cat)), 'utf8'));
    assert.deepEqual(Object.keys(slim.categories), [cat], 'nothing of the other category');
    assert.deepEqual(slim.categories[cat], entry);
    for (const k of Object.keys(manifest)) if (k !== 'categories' && k !== 'bytes') assert.deepEqual(slim[k], manifest[k], k);
    const own = [manifest.hair.file, ...files(entry)];
    assert.deepEqual(Object.keys(slim.bytes).sort(), [...own].sort(), 'the sizes of its own files, and of no other');
    for (const f of own) {
      assert.equal(slim.bytes[f], size(f), `size of ${f}`);
      assert.equal(manifest.bytes[f], size(f), `size of ${f}`);
    }
    assert.ok(size(manifestName(cat)) < 0.6 * size('manifest.json'), 'about half of the complete manifest');
  }
});

test('manifest: 53 game bones, valid hierarchy, tiers', () => {
  assert.equal(manifest.bones.length, 53);
  assert.deepEqual([...manifest.bones].sort(), [...GAME_BONES].sort());
  assert.equal(manifest.parents.length, 53);
  assert.equal(manifest.parents[0], -1);
  for (let i = 1; i < 53; i++) assert.ok(manifest.parents[i] >= 0 && manifest.parents[i] < i, `parent of ${manifest.bones[i]}`);
  for (const q of QUALITY) {
    assert.equal(manifest.tiers[q].length, 3, `tier ${q}`);
    for (const lv of manifest.tiers[q]) assert.ok(lv >= 0 && lv < 4);
    assert.ok(manifest.tiers[q][0] <= manifest.tiers[q][1] && manifest.tiers[q][1] <= manifest.tiers[q][2]);
    // The game asks for detail 0 (close-ups) and for one other detail (1, or 2 on `low`): a third
    // level in a tier would be downloaded and built for fourteen athletes, and never drawn.
    assert.equal(manifest.tiers[q][1], manifest.tiers[q][2], `tier ${q} lists a level that is never shown`);
  }
  assert.deepEqual(Object.keys(manifest.categories).sort(), ['F', 'M']);
});

// Helper bones (driven by body.finalizePose) come after the 53 game bones in the skin indices.
const HELPERS = manifest.helpers || [];
const SKIN_BONES = 53 + HELPERS.length;

test('manifest: helper bones hang from game bones and sit on game joints', () => {
  assert.ok(HELPERS.length >= 10 && SKIN_BONES <= 96, `${HELPERS.length} helper bones`);
  const known = new Set(manifest.bones);
  for (const h of HELPERS) {
    assert.match(h.name, /^h_[a-z_]+_[lr]$/);
    assert.ok(!known.has(h.name), `${h.name} is not one of the 53 game bones`);
    assert.ok(known.has(h.parent), `parent of ${h.name} is defined before it`);
    assert.ok(manifest.bones.includes(h.at), `${h.name} sits on a game joint`);
    known.add(h.name);
  }
  for (const s of ['l', 'r']) for (const n of ['h_shoulder', 'h_upperarm_sw', 'h_hip', 'h_sleeve', 'h_short']) assert.ok(known.has(`${n}_${s}`), `${n}_${s}`);
});

/**
 * Triangles of the heaviest athlete a level can produce. A hairstyle is one or several parts; a
 * shell part is drawn once per layer (the runtime extrudes the layers).
 */
function athleteTriangles(parts, styles) {
  const t = (n) => (parts[n] ? parts[n].tris * ((parts[n].hair && parts[n].hair.layers) || 1) : 0);
  const field = t('skin') + t('kit_field');
  const keeper = (parts.skin ? parts.skin.groups[0] : 0) + t('kit_gk');
  const hair = Math.max(0, ...styles.map((names) => names.reduce((sum, n) => sum + t(n), 0)));
  const brows = Math.max(0, ...Object.keys(parts).filter((n) => n.startsWith('brows_')).map(t));
  return Math.max(field, keeper) + t('eyes') + hair + brows + t('lashes');
}

for (const [cat, entry] of Object.entries(manifest.categories)) {
  const hairNames = Object.values(entry.hair).map((names) => [].concat(names || []));

  test(`${cat}: controls, hair table and rig`, () => {
    assert.ok(entry.axes.length >= 40);
    for (const c of entry.controls) {
      assert.ok(c.pos >= 0 && c.pos < entry.axes.length, c.name);
      if (c.neg !== undefined) assert.ok(c.neg >= 0 && c.neg < entry.axes.length, c.name);
      assert.ok(['macro', 'body', 'face'].includes(c.kind));
    }
    assert.ok(entry.controls.filter((c) => c.kind === 'face').length >= 20, 'enough face controls for individual faces');
    for (const style of ['braids', 'bun', 'ponytail', 'afro', 'short', 'shaved', 'locks', 'fade']) {
      assert.ok(style in entry.hair, `hair style ${style}`);
      for (const name of [].concat(entry.hair[style] || [])) {
        const part = entry.levels[0].parts[name];
        assert.ok(part, `part ${name} of ${style}`);
        // Tubes (plaits, locks) have no layers; shells and curl volumes are extruded by the runtime.
        const layers = part.hair ? part.hair.layers ?? 1 : 0;
        assert.ok(part.hair && part.hair.mode >= 1 && part.hair.mode <= 6 && layers >= 1 && layers <= 10, `hair settings of ${name}`);
        if (layers > 1) assert.ok(part.ext, `${name} has the extrusion of its layers`);
      }
    }
    assert.equal(size(entry.rig.file), entry.rig.bytes);
    const rig = buffer(entry.rig.file);
    const j = morphJoints(rig, entry.rig, 53, new Float32Array(entry.axes.length));
    for (const v of j) assert.ok(Number.isFinite(v));
    const head = (name) => { const i = manifest.bones.indexOf(name) * 6; return [j[i], j[i + 1], j[i + 2]]; };
    assert.ok(head('upperarm_l')[0] > 0.1 && head('upperarm_r')[0] < -0.1, 'left side towards +X');
    assert.ok(head('head')[1] > head('pelvis')[1] + 0.4, 'head above pelvis');
    assert.ok(head('foot_l')[1] < head('calf_l')[1] && head('calf_l')[1] < head('thigh_l')[1]);
    for (const [axis, off] of entry.rig.deltas) {
      assert.ok(axis >= 0 && axis < entry.axes.length);
      assert.ok(off + 53 * 6 * 4 <= rig.byteLength);
    }
    assert.ok(entry.refHeight > 1.5 && entry.refHeight < 2.0);
    assert.ok(entry.tallGain > 0.2);
    assert.equal(entry.kitGuides.neck.length, 2);
    assert.ok(entry.kitGuides.neck[0].length > 4 && entry.kitGuides.neck[1].length > 4);
  });

  entry.levels.forEach((level, lv) => {
    test(`${cat} level ${lv}: buffers are consistent`, () => {
      assert.equal(size(level.file), level.bytes);
      const buf = buffer(level.file);
      for (const name of ['skin', 'eyes', 'kit_field', 'kit_gk']) assert.ok(level.parts[name], `${name} present`);
      for (const [name, p] of Object.entries(level.parts)) {
        const d = decodePart(buf, p);
        assert.equal(d.pos.length, p.nv * 3, name);
        assert.equal(d.uv.length, p.nv * 2, name);
        assert.equal(d.si.length, p.nv * 4, name);
        assert.equal(d.sw.length, p.nv * 4, name);
        assert.equal(d.index.length, p.tris * 3, name);
        assert.equal(p.groups.reduce((a, b) => a + b, 0), p.tris, `${name} groups`);
        assert.ok(p.nv <= 65535);
        for (const v of d.pos) assert.ok(Number.isFinite(v) && Math.abs(v) < 3, `${name} position`);
        for (let i = 0; i < p.nv; i++) {
          const o = i * 4;
          assert.equal(d.sw[o] + d.sw[o + 1] + d.sw[o + 2] + d.sw[o + 3], 255, `${name} weights of vertex ${i} sum to 1`);
          for (let k = 0; k < 4; k++) assert.ok(d.si[o + k] < SKIN_BONES);
          assert.ok(d.weld[i] < p.nv && d.weld[d.weld[i]] === d.weld[i], `${name} weld`);
        }
        let used = 0;
        for (const i of d.index) { assert.ok(i < p.nv, `${name} index`); used = Math.max(used, i); }
        assert.equal(used, p.nv - 1, `${name}: no unused trailing vertices`);
        if (name.startsWith('kit_')) {
          assert.ok(d.zone, `${name} zones`);
          for (const z of d.zone) assert.ok(z <= 2);
          assert.equal(p.groups.length, manifest.kit.pieces.length);
        }
        for (const m of d.morphs) {
          assert.ok(m.axis >= 0 && m.axis < entry.axes.length);
          assert.ok(m.scale > 0 && Number.isFinite(m.scale));
          if (m.dense) assert.equal(m.dense.length, p.nv * 3);
          else {
            assert.equal(m.val.length, m.idx.length * 3);
            for (const i of m.idx) assert.ok(i < p.nv);
          }
        }
      }
    });
  });

  test(`${cat}: triangle budgets of every tier`, () => {
    const limits = { ultra: [35000, 9000, 9000], high: [35000, 9000, 9000], medium: [35000, 4600, 4600], low: [4600, 2700, 2700] };
    for (const q of QUALITY) {
      manifest.tiers[q].forEach((lv, detail) => {
        const n = athleteTriangles(entry.levels[lv].parts, hairNames);
        assert.ok(n <= limits[q][detail], `${q} detail ${detail}: ${n} triangles`);
      });
    }
    const close = athleteTriangles(entry.levels[manifest.tiers.high[0]].parts, hairNames);
    assert.ok(close >= 20000, `close-up level has ${close} triangles`);
    const play = athleteTriangles(entry.levels[manifest.tiers.high[1]].parts, hairNames);
    assert.ok(play >= 6000, `gameplay level has ${play} triangles`);
  });

  test(`${cat}: every level keeps the eyebrows (medium and low show levels 2 and 3 in close-ups)`, () => {
    entry.levels.forEach((level, lv) => {
      const brows = Object.keys(level.parts).filter((n) => n.startsWith('brows_'));
      assert.equal(brows.length, entry.brows.length, `level ${lv} has every eyebrow shape`);
      for (const n of brows) assert.ok(level.parts[n].tris >= 16, `level ${lv}: ${n} has ${level.parts[n].tris} triangles`);
    });
  });

  test(`${cat}: every roster entry gives a finite, individual athlete`, () => {
    const lv = manifest.tiers.low[1];
    const buf = buffer(entry.levels[lv].file);
    const skin = decodePart(buf, entry.levels[lv].parts.skin);
    const kit = decodePart(buf, entry.levels[lv].parts.kit_field);
    const out = new Float32Array(skin.nv * 3);
    const kout = new Float32Array(kit.nv * 3);
    const seen = [];
    for (const seed of [1, 2, 3]) {
      for (const e of makeRoster(cat, seed)) {
        const look = describeLook(e, cat, entry, manifest);
        assert.equal(look.weights.length, entry.axes.length);
        // One-sided axes (muscle, tall) may run a little backwards: less muscle, shorter.
        for (const w of look.weights) assert.ok(Number.isFinite(w) && w >= -0.5 && w <= 1.2, `axis weight ${w}`);
        for (const c of [...look.skinTint, ...look.hairTint]) assert.ok(Number.isFinite(c) && c >= 0 && c <= 16);
        for (const c of look.scalpRatio) assert.ok(Number.isFinite(c) && c > 0 && c <= 4);
        assert.ok(look.hairPart === null || entry.levels[0].parts[look.hairPart]);
        assert.ok(look.skinVariant >= 0 && look.skinVariant < entry.skin.length);
        morphPositions(skin, look.weights, out);
        morphPositions(kit, look.weights, kout);
        let top = -Infinity;
        let floor = Infinity;
        for (let i = 0; i < out.length; i++) assert.ok(Number.isFinite(out[i]));
        for (let i = 1; i < out.length; i += 3) top = Math.max(top, out[i]);
        for (let i = 1; i < kout.length; i += 3) floor = Math.min(floor, kout[i]);
        // The tall axis brings the unscaled body close to the roster height: proportions follow the height.
        assert.ok(Math.abs((top - floor) - e.height) < 0.12, `natural height ${(top - floor).toFixed(3)} for ${e.height}`);
        seen.push(look.weights);
      }
    }
    for (let a = 0; a < seen.length; a++) {
      for (let b = a + 1; b < seen.length; b++) {
        let d = 0;
        for (let i = 0; i < seen[a].length; i++) d += Math.abs(seen[a][i] - seen[b][i]);
        assert.ok(d > 0.5, 'no two players share a shape');
      }
    }
  });
}

test('textures and licence are present', () => {
  for (const entry of Object.values(manifest.categories)) {
    assert.equal(entry.skin.length, 2);
    for (const v of entry.skin) {
      for (const s of ['1024', '2048']) {
        const b = fs.readFileSync(path.join(dir, v.files[s]));
        assert.ok(b[0] === 0xff && b[1] === 0xd8, `${v.files[s]} is a JPEG`);
      }
      for (const c of v.mean) assert.ok(c > 0 && c < 1);
    }
    const mask = fs.readFileSync(path.join(dir, entry.scalpMask));
    assert.equal(mask.subarray(1, 4).toString('latin1'), 'PNG', `${entry.scalpMask} is a PNG`);
  }
  const hair = fs.readFileSync(path.join(dir, manifest.hair.file));
  assert.equal(hair.subarray(8, 12).toString('latin1'), 'WEBP');
  const licence = fs.readFileSync(path.join(dir, 'LICENSE-MakeHuman-CC0.md'), 'utf8');
  assert.match(licence, /CC0 1\.0/);
  assert.match(licence, /3dobjs\/base\.obj/);
  assert.match(licence, /skins\/textures\/young_darkskinned_female_diffuse\.png/);
});

test('download budgets: what a match waits for, and what follows in the background', () => {
  const files = fs.readdirSync(dir);
  const total = files.reduce((a, f) => a + size(f), 0);
  assert.ok(total <= 12 * MB, `folder is ${(total / MB).toFixed(2)} MB`);
  // Before the match can start: manifest, rig, textures and the levels of details 1 and 2.
  const firstLimit = { low: 0.75, medium: 1, high: 1.6, ultra: 1.6 };
  for (const [cat, entry] of Object.entries(manifest.categories)) {
    for (const q of QUALITY) {
      const { first, later } = planLevels(manifest.tiers[q]);
      let bytes = size(manifestName(cat)) + size(entry.rig.file) + size(manifest.hair.file) + size(entry.scalpMask);
      for (const v of entry.skin) bytes += size(v.files[String(manifest.skinSize[q])]);
      for (const lv of first) bytes += size(entry.levels[lv].file);
      assert.ok(bytes <= firstLimit[q] * MB, `${cat} ${q}: ${(bytes / MB).toFixed(2)} MB before the match can start (limit ${firstLimit[q]})`);
      assert.ok(later.length <= 1);
      for (const lv of later) bytes += size(entry.levels[lv].file);
      const limit = q === 'low' ? 1.5 : 4.5;
      assert.ok(bytes <= limit * MB, `${cat} ${q}: ${(bytes / MB).toFixed(2)} MB for one match, close-ups included (limit ${limit})`);
    }
  }
});
