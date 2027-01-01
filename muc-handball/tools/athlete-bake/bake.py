#!/usr/bin/env python3
"""Bakes the MakeHuman CC0 assets into the compact runtime athletes of the MUC handball game.

    python3 -I bake.py --repo-data <makehuman repo>/makehuman/data --dist-data <1.1.1 data> --out <SITE>/assets/athletes

See README.md (French) for the sources and their licence."""

import argparse
import json
import os
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import decimate  # noqa: E402
import garments  # noqa: E402
import hairstyles  # noqa: E402
import helpers  # noqa: E402
import manifest as manifestmod  # noqa: E402
import meshops  # noqa: E402
import mh  # noqa: E402
import pack  # noqa: E402
import parts  # noqa: E402
import regions  # noqa: E402
import rig as rigmod  # noqa: E402
import shapes  # noqa: E402
import textures  # noqa: E402
from provenance import write_licence  # noqa: E402

# Triangle budgets per level for each part family.
LEVELS = 4
BUDGET = {
    'skin': [14000, 3200, 1950, 1000],
    'eyes': [688, 220, 72, 40],
    'kit': [12000, 3000, 1700, 1100],
    'hair': [4400, 900, 420, 260],
    'brows': [192, 96, 48, 24],
    'lashes': [368, 0, 0, 0],
}
# Morph precision per part family: (smallest displacement kept, quantisation step), metres.
PRECISION = {'skin': (1.0e-4, 2.5e-4), 'eyes': (1.0e-4, 2.0e-4), 'kit': (2.0e-4, 4.0e-4), 'hair': (2.5e-4, 5.0e-4),
             'brows': (1.0e-4, 2.5e-4), 'lashes': (1.0e-4, 2.5e-4)}
# Bones of the source rig that carry the eyelids and the lips, and how much dearer their vertices are
# to the decimator (added to the importance of the skin). Level 2 is what the medium tier shows all match long: without this its lids open
# wide (the face stares) and its mouth gapes.
FACE_FEATURES = {'orbicularis': 8.0, 'oris': 24.0}
# Which level each quality tier shows, and the size of its skin textures: see manifest.py.
TIERS = manifestmod.TIERS
SKIN_SIZE = manifestmod.SKIN_SIZE
BROWS = ['eyebrow001', 'eyebrow004', 'eyebrow009', 'eyebrow010', 'eyebrow012', 'eyebrow003']
LASHES = 'eyelashes01'
SHOES = 'shoes02'


def family(name):
    return name.split('_')[0]


def shoe_filter(mesh, binding):
    """Drops the ankle tube of the shoe mesh (its texture coordinates sit in the fabric swatch)."""
    c = mesh.texco[mesh.fuvs].mean(axis=1)
    return ~((c[:, 0] > 0.74) & (c[:, 1] < 0.18))


def strip_part(src, rig, folder, name, part_name, slot):
    crop = textures.strip_crop(os.path.join(src.dist, folder, name, name + '.png'))
    part = parts.build_bound(src, rig, f'{folder}/{name}', name, part_name)
    r = textures.strip_rect(slot)
    uv = part.local_uv
    part.uv = np.stack([r[0] + (uv[:, 0] - crop[0]) / (crop[2] - crop[0]) * (r[2] - r[0]),
                        r[1] + (uv[:, 1] - crop[1]) / (crop[3] - crop[1]) * (r[3] - r[1])], axis=1)
    part.uv = np.clip(part.uv, [r[0], r[1]], [r[2], r[3]])
    return part


LASH_INFO = {}  # fields of the eyelash cards, filled by the first category baked (same cards for both)


def lash_fields(lash, pos, eyes_pos):
    """For the eyelash cards: (source uv, tris, t, upper) with t = 0 on the lid .. 1 at the tips of
    the lashes and upper = 1 for the lashes of the upper lid."""
    n = len(pos)
    parent = np.arange(n)

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    # Vertices at the same place belong together even across a texture seam.
    key = {}
    for i in range(n):
        k = tuple(np.round(pos[i] * 2e3).astype(np.int64))
        if k in key:
            parent[find(i)] = find(key[k])
        else:
            key[k] = i
    for a, b, c in lash.tris:
        parent[find(a)] = find(b)
        parent[find(c)] = find(b)
    root = np.array([find(i) for i in range(n)])
    t = np.zeros(n)
    upper = np.zeros(n)
    for r in np.unique(root):
        sel = np.where(root == r)[0]
        side = eyes_pos[np.sign(eyes_pos[:, 0]) == np.sign(pos[sel, 0].mean())]
        centre = side.mean(axis=0)
        for half in (1, -1):  # an eye's upper and lower lashes may be one piece
            hs = sel[(pos[sel, 1] - centre[1]) * half >= 0]
            if not len(hs):
                continue
            dist = np.linalg.norm(pos[hs] - centre, axis=1)
            t[hs] = (dist - dist.min()) / max(float(np.ptp(dist)), 1e-9)
            upper[hs] = 1.0 if half > 0 else 0.0
    return lash.local_uv, lash.tris, t, upper


def eye_up_dirs(eyes, pos):
    """For each eyeball of the eye texture: the texture-space directions of "up" and of "up and towards
    the player's left" (where the key light usually is), found from the mesh around the pupil."""
    u0, v0, u1, v1 = parts.EYE_RECT
    uv = (eyes.uv - [u0, v0]) / [u1 - u0, v1 - v0]
    dirs = [None, None]
    for sign in (1, -1):
        side = np.where(pos[:, 0] * sign > 0)[0]
        pupil = side[np.argmax(pos[side, 2])]
        near = side[np.linalg.norm(pos[side] - pos[pupil], axis=1) < 0.009]
        near = near[np.linalg.norm(uv[near] - uv[pupil], axis=1) < 0.2]
        a = pos[near][:, :2] - pos[pupil, :2]
        b = uv[near] - uv[pupil]
        jac, *_ = np.linalg.lstsq(a, b, rcond=None)  # (2, 2): d(uv) = d(xy) @ jac
        d = np.array([0.5, 0.86]) @ jac
        d /= np.linalg.norm(d)
        up = np.array([0.0, 1.0]) @ jac
        up /= np.linalg.norm(up)
        px = np.array([uv[pupil, 0] * 1024, (1 - uv[pupil, 1]) * 1024])
        which = int(np.argmin([np.linalg.norm(px - np.array(c)) for c in textures.IRIS_CENTRES]))
        dirs[which] = (float(up[0]), float(up[1]), float(d[0]), float(d[1]))
    return dirs


def scalp_mask(src, cat, skin, eyes, rig, ref):
    """Scalp weight of the skin vertices, read from the dark skin texture (it has the hairline
    painted). Sets skin.mask (used to place the hair) and returns the weights per base vertex; the
    runtime uses the texture-space version of it (textures.scalp_field)."""
    names = rigmod.BONE_NAMES
    tone = 'female' if cat == 'F' else 'male'
    png = os.path.join(src.dist, 'skins', 'textures', f'young_darkskinned_{tone}_diffuse.png')
    sp = skin.evaluate(ref)
    eye_y = eyes.evaluate(ref)[:, 1].mean()
    head_w = skin.bone_w[:, names.index('head')]
    head_z = rig.bone_points(ref)[names.index('head'), 0, 2]
    cand = (head_w > 0.5) & ((sp[:, 1] > eye_y + 0.30) | (sp[:, 2] < head_z - 0.35))
    lin = textures.sample_texture(png, skin.uv)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    skin_lum = float(np.median(lum[(head_w > 0.5) & ~cand]))
    ratio = lum / skin_lum
    skin.scalp_source = (png, cand, skin_lum)  # for the texture-space mask (textures.scalp_field)
    skin.mask = np.where(cand, np.clip((0.62 - ratio) / 0.30, 0, 1), 0.0)
    # The painted hairline sits high: bring it about a centimetre down the forehead and the temples.
    core = sp[skin.mask > 0.8]
    front = (head_w > 0.5) & (sp[:, 1] > eye_y + 0.50) & (skin.mask < 1)
    _, dist = meshops.knn(sp[front], core, k=1)
    skin.mask[front] = np.maximum(skin.mask[front], np.clip((0.17 - dist[:, 0]) / 0.09, 0, 1))
    skin.mask = np.clip(skin.mask * 1.5, 0, 1)
    out = np.zeros(mh.N_BASE)
    np.maximum.at(out, skin.src, skin.mask)
    return out


def rg_hem(cat):
    return regions.SHORTS_HEM_F if cat == 'F' else regions.SHORTS_HEM_M


def face_features(weights, count):
    """Per base vertex: the extra decimation importance of the eyelids and of the lips (from the
    weights of the facial bones of the source rig)."""
    extra = np.zeros(count)
    for prefix, gain in FACE_FEATURES.items():
        f = np.zeros(count)
        for bone, (idx, w) in weights.items():
            if bone.startswith(prefix):
                np.add.at(f, idx, w)
        extra += gain * np.clip(f, 0.0, 1.0)
    return extra


def build_category(src, cat, log):
    model = shapes.category_model(src, cat)
    ref = model['ref']
    rig = rigmod.Rig(mh.read_skeleton(os.path.join(src.repo, 'rigs', 'default.mhskel')),
                     mh.read_weights(os.path.join(src.repo, 'rigs', 'default_weights.mhw')))
    # Cloth must move with the skin underneath: tights helper vertices take the weights of the body surface.
    tq, _ = src.group_faces('helper-tights')
    tv = np.unique(tq)
    idx, dist = meshops.knn(ref[tv], ref[:mh.BODY_END], k=3)
    w = 1.0 / (dist + 1e-3)
    w /= w.sum(axis=1, keepdims=True)
    rig.weights[tv] = (rig.weights[:mh.BODY_END][idx] * w[..., None]).sum(axis=1)
    reg = regions.Regions(rig, ref)

    plist = []
    skin = parts.build_skin(src, rig, reg, rg_hem(cat))
    skin.bone_wx = helpers.expand(skin.bone_w, skin.evaluate(ref), reg)
    features = face_features(mh.read_weights(os.path.join(src.repo, 'rigs', 'default_weights.mhw')), len(ref))
    skin.importance = skin.importance + features[skin.src]
    plist.append(skin)
    plist.append(parts.build_eyes(src, rig))
    shoe = parts.build_bound(src, rig, f'clothes/{SHOES}', SHOES, 'shoes', face_filter=shoe_filter)
    kits = {}
    for outfit in ('field', 'gk'):
        kits[outfit] = garments.Kit(src, rig, reg, cat, outfit, shoe)
        plist.append(kits[outfit].build_part())
    scalp = scalp_mask(src, cat, skin, plist[1], rig, ref)
    hair_map = hairstyles.build(skin, rig, ref, cat, plist, scalp)
    for i, name in enumerate(BROWS):
        plist.append(strip_part(src, rig, 'eyebrows', name, f'brows_{i}', f'brow{i}'))
    plist.append(strip_part(src, rig, 'eyelashes', LASHES, 'lashes', 'lashes'))
    return {'model': model, 'rig': rig, 'reg': reg, 'parts': plist, 'hair': hair_map, 'guides': kits['field'].guides}


def bake_category(src, cat, out_dir, log, with_textures=True):
    t0 = time.time()
    built = build_category(src, cat, log)
    model, rig, plist = built['model'], built['rig'], built['parts']
    ref = model['ref']
    axes = model['axes']
    ref_pos = {p.name: p.evaluate(ref) * mh.DM for p in plist}
    joints_ref = rig.bone_points(ref) * mh.DM
    log(f'[{cat}] parts built in {time.time() - t0:.1f}s: ' + ', '.join(f'{p.name} {len(p.tris)}' for p in plist))

    skin = plist[0]
    names = rigmod.BONE_NAMES
    tone = 'female' if cat == 'F' else 'male'
    tex_dir = os.path.join(src.dist, 'skins', 'textures')
    variants = [('dark', f'young_darkskinned_{tone}_diffuse.png'), ('light', f'young_lightskinned_{tone}_diffuse.png')]
    eyes_ref = ref_pos['eyes']
    if 'fields' not in LASH_INFO:
        LASH_INFO['fields'] = lash_fields([p for p in plist if p.name == 'lashes'][0], ref_pos['lashes'], eyes_ref)
    log(f'[{cat}] scalp vertices: {(skin.mask > 0.5).sum()} of {skin.nv}')

    # Levels of detail.
    lods = {}
    for p in plist:
        targets = p.budget or BUDGET[family(p.name)]
        if p.lods is not None:  # the part brings its own levels of detail
            res = list(p.lods)
        elif targets[0] >= len(p.tris) and all(t == 0 for t in targets[1:]):
            res = [(p.tris, p.tri_group)] + [(p.tris[:0], p.tri_group[:0])] * (LEVELS - 1)
        else:
            active = [t for t in targets if t > 0]
            res = decimate.simplify(ref_pos[p.name], p.tris, p.weld, p.tri_group, active, bone_w=p.bone_w, importance=p.importance)
            res += [(p.tris[:0], p.tri_group[:0])] * (LEVELS - len(active))
        lods[p.name] = res
    log(f'[{cat}] levels done at {time.time() - t0:.1f}s')

    # Morph axes: displacement of every part vertex and of the joints.
    deltas = {p.name: {} for p in plist}
    joint_deltas = {}
    for ai, (aname, d) in enumerate(axes):
        moved = np.abs(d).max(axis=1) > 1e-7
        if not moved.any():
            continue
        b = ref + d
        jd = rig.bone_points(b) * mh.DM - joints_ref
        if np.abs(jd).max() > 2e-5:
            joint_deltas[ai] = jd
        for p in plist:
            dp = p.evaluate(b) * mh.DM - ref_pos[p.name]
            if np.abs(dp).max() > 1.0e-4:
                deltas[p.name][ai] = dp.astype(np.float32)
    tall_axis = [c['pos'] for c in model['controls'] if c['name'] == 'tall'][0]
    tb = ref + axes[tall_axis][1]
    tall_gain = float(((plist[0].evaluate(tb)[:, 1].max() - [p for p in plist if p.name == 'kit_field'][0].evaluate(tb)[:, 1].min()) * mh.DM)
                      - (ref_pos['skin'][:, 1].max() - ref_pos['kit_field'][:, 1].min()))
    log(f'[{cat}] {len(axes)} axes evaluated at {time.time() - t0:.1f}s; height gain of the tall axis {tall_gain:.3f} m')

    # Rig file.
    c = cat.lower()
    rw = pack.BinWriter()
    rig_entry = {'file': f'{c}-rig.bin', 'ref': rw.add(joints_ref.reshape(-1), np.float32), 'deltas': []}
    for ai, jd in joint_deltas.items():
        rig_entry['deltas'].append([ai, rw.add(jd.reshape(-1), np.float32)[0]])
    rig_entry['bytes'] = rw.write(os.path.join(out_dir, rig_entry['file']))

    levels = []
    for lv in range(LEVELS):
        bw = pack.BinWriter()
        entry = {'file': f'{c}-l{lv}.bin', 'parts': {}}
        total = 0
        for p in plist:
            tris, groups = lods[p.name][lv]
            hair = dict(p.hair) if p.hair else None
            if hair and 'layers' in hair:  # shells: the runtime extrudes this many layers at this level
                hair['layers'] = hair['layers'][lv]
                hair['hmax'] = hair['hmax'][lv]
                if hair['layers'] == 0:
                    continue
            if len(tris) == 0:
                continue
            used, inv = np.unique(tris.reshape(-1), return_inverse=True)
            tri = inv.reshape(-1, 3)
            pos = ref_pos[p.name][used]
            q, lo, scale = pack.quantise_positions(pos)
            _, weld = np.unique(p.weld[used], return_inverse=True)
            # The canonical vertex of each weld class is its first vertex.
            first = np.zeros(weld.max() + 1, dtype=np.int64)
            first[weld[::-1]] = np.arange(len(weld))[::-1]
            si, sw = rigmod.top4((p.bone_wx if p.bone_wx is not None else helpers.pad(p.bone_w))[used])
            pe = {
                'nv': int(len(used)),
                'tris': int(len(tri)),
                'groups': [int(x) for x in np.bincount(groups, minlength=int(groups.max()) + 1)],
                'pos': bw.add(q.reshape(-1), np.uint16), 'posMin': [float(f'{x:.9g}') for x in lo], 'posScale': [float(f'{x:.9g}') for x in scale],
                'uv': bw.add(np.clip(np.floor(p.uv[used] * 65535 + 0.5), 0, 65535).reshape(-1), np.uint16),
                'si': bw.add(si.reshape(-1), np.uint8),
                'sw': bw.add(sw.reshape(-1), np.uint8),
                'weld': bw.add(first[weld], np.uint16),
                'index': bw.add(tri.reshape(-1), np.uint16),
                'morphs': [],
            }
            if len(used) > 65535:
                raise ValueError(f'{p.name}: too many vertices for 16-bit indices')
            if p.zone is not None:
                pe['zone'] = bw.add(p.zone[used], np.uint8)
            if hair:
                pe['hair'] = hair
                pe['edge'] = bw.add(np.clip(np.floor(p.edge[used] * 255 + 0.5), 0, 255), np.uint8)
                if p.huv is not None:
                    pe['huv'] = bw.add(np.clip(np.floor(p.huv[used] / hairstyles.HUV_RANGE * 65535 + 0.5), 0, 65535).reshape(-1), np.uint16)
                if 'layers' in hair:
                    ext = p.ext[used] * mh.DM
                    peak = max(float(np.abs(ext).max()), 1e-9)
                    pe['ext'] = bw.add(np.floor(ext / peak * 32767 + 0.5).reshape(-1), np.int16)
                    pe['extScale'] = float(f'{peak / 32767:.7g}')
                    total += len(tri) * (hair['layers'] - 1)
            for ai, dp in deltas[p.name].items():
                enc = pack.encode_delta(bw, dp[used], *PRECISION.get(family(p.name), PRECISION['skin']))
                if enc is not None:
                    # Compact rows: dense [axis, bits, scale, offset], sparse [axis, bits, scale, index offset, count, value offset].
                    row = [ai, enc['bits'], float(f"{enc['scale']:.7g}")]
                    row += [enc['dense'][0]] if 'dense' in enc else [enc['idx'][0], enc['idx'][1], enc['val'][0]]
                    pe['morphs'].append(row)
            entry['parts'][p.name] = pe
            total += len(tri)
        entry['bytes'] = bw.write(os.path.join(out_dir, entry['file']))
        levels.append(entry)
        log(f'[{cat}] level {lv}: {entry["bytes"] / 1024:.0f} KB, ' + ', '.join(f'{k} {v["tris"]}' for k, v in entry['parts'].items()))

    cat_entry = {
        'axes': [a[0] for a in axes],
        'controls': model['controls'],
        'rig': rig_entry,
        'levels': levels,
        'hair': built['hair'],
        'kitGuides': built['guides'],
        'brows': [f'brows_{i}' for i in range(len(BROWS))],
        'refHeight': float(ref_pos['skin'][:, 1].max() - ref_pos['kit_field'][:, 1].min()),
        'tallGain': tall_gain,
    }
    if with_textures:
        wsum = skin.bone_w[:, [names.index(n) for n in ('head', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r')]].sum(axis=1)
        eye_png = os.path.join(src.repo, 'eyes', 'materials', 'brown_eye.png')
        src.used_files.append(('eyes/materials/brown_eye.png', 'repo'))
        eye_img = textures.prepare_eye(eye_png, eye_up_dirs([p for p in plist if p.name == 'eyes'][0], eyes_ref))
        dark_png, cand, skin_lum = skin.scalp_source
        field, clean = textures.scalp_field(dark_png, skin.uv, skin.tris, ref_pos['skin'] / mh.DM, cand, skin_lum)
        cat_entry['scalpMask'] = textures.write_scalp_mask(field, os.path.join(out_dir, f'scalp-{c}.png'))
        cat_entry['skin'] = []
        for vname, fname in variants:
            src.used_files.append((f'skins/textures/{fname}', 'dist'))
            files, mean = textures.bake_skin(os.path.join(tex_dir, fname), eye_img, skin.uv, skin.tris, wsum > 0.6, field,
                                             os.path.join(out_dir, f'skin-{c}-{vname}'), clean=clean)
            cat_entry['skin'].append({'name': vname, 'files': files, 'mean': mean})
            log(f'[{cat}] skin {vname}: mean {np.round(mean, 4).tolist()}')
    return cat_entry


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo-data', required=True)
    ap.add_argument('--dist-data', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--only', choices=['F', 'M'])
    ap.add_argument('--no-textures', action='store_true')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    def log(msg):
        print(msg, flush=True)

    src = shapes.Source(args.repo_data, args.dist_data)
    manifest_path = os.path.join(args.out, 'manifest.json')
    manifest = {}
    if (args.only or args.no_textures) and os.path.exists(manifest_path):
        with open(manifest_path, 'r', encoding='utf-8') as f:
            manifest = json.load(f)
    manifest.update({
        'version': 1,
        'generator': 'tools/athlete-bake',
        'units': 'metres, Y up, the character faces +Z, left side towards +X',
        'bones': rigmod.BONE_NAMES,
        'parents': [-1 if p is None else p for p in rigmod.BONE_PARENTS],
        'helpers': helpers.manifest_entry(),
        'tiers': TIERS,
        'skinSize': SKIN_SIZE,
        'eyeRect': list(parts.EYE_RECT),
        'kit': {'tiles': 4, 'zones': ['front', 'back', 'misc'], 'misc': {k: list(v) for k, v in garments.MISC_RECTS.items()},
                'pieces': list(garments.PIECES)},
    })
    manifest.setdefault('categories', {})
    for cat in ([args.only] if args.only else ['F', 'M']):
        entry = bake_category(src, cat, args.out, log, with_textures=not args.no_textures)
        if args.no_textures:  # geometry-only rebake: keep the texture entries of the previous bake
            for key in ('scalpMask', 'skin'):
                if key in manifest['categories'].get(cat, {}):
                    entry[key] = manifest['categories'][cat][key]
        manifest['categories'][cat] = entry
    if not args.no_textures:
        strip = {f'brow{i}': os.path.join(src.dist, 'eyebrows', n, n + '.png') for i, n in enumerate(BROWS)}
        strip['lashes'] = os.path.join(src.dist, 'eyelashes', LASHES, LASHES + '.png')
        for n in BROWS:
            src.used_files.append((f'eyebrows/{n}/{n}.png', 'dist'))
        src.used_files.append((f'eyelashes/{LASHES}/{LASHES}.png', 'dist'))
        textures.bake_hair_atlas(strip, os.path.join(args.out, 'hair.webp'), LASH_INFO.get('fields'))
        manifest['hair'] = {'file': 'hair.webp', 'size': list(textures.HAIR_ATLAS), 'meanLinear': 0.2}
        log('hair atlas written')
    manifest['hair']['huvRange'] = hairstyles.HUV_RANGE
    # manifest.json (both categories: tools and tests) and one manifest per category (the game).
    manifestmod.write_manifests(args.out, manifest)
    licence_path = os.path.join(args.out, 'LICENSE-MakeHuman-CC0.md')
    if args.only or args.no_textures:
        # A partial bake has not read every source file: the list of the last complete bake stays.
        log('partial bake: licence file kept' if os.path.exists(licence_path) else 'partial bake: NO licence file, run a complete bake')
    else:
        write_licence(licence_path, src)
    total = sum(os.path.getsize(os.path.join(args.out, f)) for f in os.listdir(args.out))
    log(f'done: {total / 1e6:.2f} MB in {args.out}')


if __name__ == '__main__':
    main()
