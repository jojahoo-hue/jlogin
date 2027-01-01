"""Parts of an athlete that are taken directly from MakeHuman meshes: skin, eyes, hair, eyebrows,
eyelashes, shoes. A part has a fixed topology and an `evaluate(base)` function giving its vertex
positions on any morphed base mesh."""

import os

import numpy as np

import mh
import meshops
import regions as rg
from rig import BONE_NAMES


class Part:
    def __init__(self, name):
        self.name = name
        self.tris = None  # (T, 3)
        self.tri_group = None  # (T,) int, kept together and in increasing order
        self.uv = None  # (nv, 2) in [0, 1], v up
        self.weld = None  # (nv,) canonical id for smooth normals
        self.bone_w = None  # (nv, 53)
        self.bone_wx = None  # optional (nv, 53 + helpers): weights with the helper bones (helpers.py)
        self.zone = None  # optional (nv,) uint8
        self.importance = None  # (nv,) relative importance for decimation
        self.budget = None  # optional triangle targets per level (default: by part family)
        self.hair = None  # hair parts: {'mode', 'curl', 'layers' per level, 'hmax' per level} (hairstyles.py)
        self.edge = None  # hair parts: (nv,) 0..1 thinning
        self.ext = None  # shell parts: (nv, 3) extrusion vector, dm
        self.huv = None  # hair parts: (nv, 2) pattern coordinates
        self.lods = None  # optional [(tris, tri_group)] per level, replacing the decimator (hairstyles.py)
        self.evaluate = None  # base (N, 3) dm -> (nv, 3) dm

    @property
    def nv(self):
        return len(self.uv)


# Rectangle of the skin atlas that receives the eye texture (the torso is never visible).
EYE_RECT = (0.28, 0.40, 0.50, 0.62)  # u0, v0, u1, v1


def skin_visibility(reg, shorts_hem=rg.SHORTS_HEM):
    """For each base vertex: 0 = always visible (head, neck, hands), 1 = visible on court players only
    (arms, legs), 2 = never visible (under every outfit). Margins keep some skin under the hems."""
    r = reg.rig
    n = mh.N_BASE
    vis = np.full(n, 2, dtype=np.int64)
    w = r.weights
    names = BONE_NAMES
    head_w = w[:, names.index('head')] + w[:, names.index('neck_01')]
    base = reg.base
    # Head and neck: above the neckline (with a margin below it).
    vis[(reg.neck_height(base) > -0.22) & (head_w + w[:, names.index('spine_03')] + w[:, names.index('clavicle_l')] + w[:, names.index('clavicle_r')] > 0.5)
        & (reg.arm_w['l'] < 0.5) & (reg.arm_w['r'] < 0.5)] = 0
    for s in ('l', 'r'):
        arm = reg.arm_w[s] > 0.5
        leg = reg.leg_w[s] > 0.5
        sa, sl = reg.s_arm[s], reg.s_leg[s]
        vis[arm & (sa > rg.SLEEVE_SKIN)] = 1
        vis[arm & (sa > rg.SLEEVE_LONG - 0.10)] = 0
        vis[leg & (sl > shorts_hem - rg.SHORTS_SKIN) & (sl < rg.SOCK_TOP + 0.10)] = 1
    return vis


def build_skin(src, rig, reg, shorts_hem=rg.SHORTS_HEM):
    """Skin = the visible faces of the body group, split at texture seams."""
    quads, fuvs = src.group_faces('body')
    base = src.base
    vis = skin_visibility(reg, shorts_hem)
    fvis = vis[quads].min(axis=1)
    keep = fvis < 2
    quads, fuvs, fvis = quads[keep], fuvs[keep], fvis[keep]
    tris_src, owner = meshops.triangulate(quads, reg.base)
    # Per-corner uvs for the triangles.
    uv_corner = np.zeros_like(tris_src)
    for i in range(len(tris_src)):
        q = quads[owner[i]]
        fu = fuvs[owner[i]]
        for k in range(3):
            j = int(np.where(q == tris_src[i, k])[0][0])
            uv_corner[i, k] = fu[j]
    tris, vsrc, uv = meshops.split_corners(tris_src, uv_corner, base.texco)
    part = Part('skin')
    part.tris = tris
    part.tri_group = fvis[owner]
    order = np.argsort(part.tri_group, kind='stable')
    part.tris = part.tris[order]
    part.tri_group = part.tri_group[order]
    part.uv = uv
    part.weld = vsrc.copy()
    part.bone_w = rig.weights[vsrc]
    part.src = vsrc
    # Skin that stays under a short sleeve or the shorts ends in an open edge. That end is drawn in
    # towards the limb axis, so that cloth sliding over it never lets it through.
    tuck = []
    for s in ('l', 'r'):
        for limb_w, coord, joints, lo, hi in (
                (reg.arm_w[s], reg.s_arm[s], (f'upperarm_{s}', f'lowerarm_{s}'), rg.SLEEVE_SKIN, rg.SLEEVE_SKIN + 0.13),
                (reg.leg_w[s], reg.s_leg[s], (f'thigh_{s}', f'calf_{s}'), shorts_hem - rg.SHORTS_SKIN, shorts_hem - rg.SHORTS_SKIN + 0.12)):
            sel = np.where((limb_w[vsrc] > 0.5) & (coord[vsrc] < hi))[0]
            t = 1 - np.clip((coord[vsrc][sel] - lo) / (hi - lo), 0, 1)
            tuck.append((sel, 0.5 * t * t * (3 - 2 * t), BONE_NAMES.index(joints[0]), BONE_NAMES.index(joints[1])))

    def evaluate(b):
        p = b[vsrc]
        bp = rig.bone_points(b)
        for sel, k, j0, j1 in tuck:
            a, e = bp[j0, 0], bp[j1, 0]
            ax = (e - a) / np.linalg.norm(e - a)
            rel = p[sel] - a
            foot = a + (rel @ ax)[:, None] * ax[None, :]
            p[sel] = foot + (p[sel] - foot) * (1 - k)[:, None]
        return p

    part.evaluate = evaluate
    names = BONE_NAMES
    head_w = rig.weights[vsrc, names.index('head')]
    part.importance = 1.0 + 2.5 * head_w
    return part


def build_eyes(src, rig, subdivide=True):
    """Eyeballs: the low-poly eye mesh of the CC0 repository, optionally subdivided once."""
    mesh, binding = mh.load_bound_mesh(os.path.join(src.repo, 'eyes', 'low-poly'), 'low-poly', mesh_ext='.obj')
    src.used_files.append(('eyes/low-poly/low-poly.obj + low-poly.mhclo', 'repo'))
    quads = mesh.faces
    quad_uv = mesh.texco[mesh.fuvs]  # (F, 4, 2)
    base_idx = binding.verts[:, 0]
    if not np.allclose(binding.weights[:, 0], 1):
        raise ValueError('low-poly eyes are expected to copy base vertices')
    st = meshops.Stencil.identity(base_idx)
    nv = len(mesh.coord)
    if subdivide:
        is_tri = quads[:, 2] == quads[:, 3]
        if is_tri.any():
            subdivide = False
    if subdivide:
        rows, quads, quad_uv = meshops.catmull_clark(nv, quads, quad_uv)
        st = st.compose(rows)
        nv = len(rows)
    # Unique (vertex, uv) pairs.
    flat_uv = quad_uv.reshape(-1, 2)
    key = np.round(flat_uv * 8192).astype(np.int64)
    key = quads.reshape(-1) * (1 << 40) + key[:, 0] * (1 << 20) + key[:, 1]
    uniq, first, inv = np.unique(key, return_index=True, return_inverse=True)
    vsrc = quads.reshape(-1)[first]
    uv = flat_uv[first]
    nq = inv.reshape(-1, 4)
    part = Part('eyes')
    part.tris, _ = meshops.triangulate(nq)
    part.tri_group = np.zeros(len(part.tris), dtype=np.int64)
    # Remap the eye uvs into the reserved rectangle of the skin atlas.
    u0, v0, u1, v1 = EYE_RECT
    part.uv = np.stack([u0 + uv[:, 0] * (u1 - u0), v0 + uv[:, 1] * (v1 - v0)], axis=1)
    part.weld = vsrc.copy()
    sidx, sw = st.idx[vsrc], st.w[vsrc]
    part.bone_w = (rig.weights[sidx] * sw[..., None]).sum(axis=1)
    part.evaluate = lambda b: (b[sidx] * sw[..., None]).sum(axis=1)
    part.importance = np.full(len(uv), 3.0)
    return part


def build_bound(src, rig, folder, name, part_name, uv_rect=(0, 0, 1, 1), face_filter=None, rigid_bone=None):
    """A mesh bound to the base mesh by a .mhclo file (hair, eyebrows, eyelashes, shoes), from the 1.1.1 data."""
    mesh, binding = mh.load_bound_mesh(os.path.join(src.dist, folder), name)
    src.used_files.append((f'{folder}/{name}.npz + {name}.mhclo', 'dist'))
    quads = mesh.faces
    fuvs = mesh.fuvs
    if face_filter is not None:
        keep = face_filter(mesh, binding)
        quads, fuvs = quads[keep], fuvs[keep]
    tris_src, owner = meshops.triangulate(quads)
    uv_corner = np.zeros_like(tris_src)
    for i in range(len(tris_src)):
        q = quads[owner[i]]
        fu = fuvs[owner[i]]
        for k in range(3):
            j = int(np.where(q == tris_src[i, k])[0][0])
            uv_corner[i, k] = fu[j]
    tris, vsrc, uv = meshops.split_corners(tris_src, uv_corner, mesh.texco)
    part = Part(part_name)
    part.tris = tris
    part.tri_group = np.zeros(len(tris), dtype=np.int64)
    u0, v0, u1, v1 = uv_rect
    part.uv = np.stack([u0 + uv[:, 0] * (u1 - u0), v0 + uv[:, 1] * (v1 - v0)], axis=1)
    part.weld = vsrc.copy()
    part.local_uv = uv
    part.src = vsrc
    bw = np.clip(binding.weights, 0, None)
    bw = bw / bw.sum(axis=1, keepdims=True)
    w = (rig.weights[binding.verts] * bw[..., None]).sum(axis=1)
    if rigid_bone is not None:
        w = np.zeros_like(w)
        w[:, rigid_bone] = 1
    part.bone_w = w[vsrc]
    part.evaluate = lambda b: binding.fit(b)[vsrc]
    part.importance = np.ones(len(uv))
    part.binding = binding
    return part
