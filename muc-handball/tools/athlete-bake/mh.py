"""Readers for the MakeHuman data files (CC0 assets). Written from the data formats themselves;
no MakeHuman program code is used. Everything here only PARSES data: nothing is executed and
numpy archives are opened with allow_pickle=False."""

import json
import os

import numpy as np

N_BASE = 19158  # vertices of the hm08 base mesh, helpers included
BODY_END = 13380  # vertices 0..13379 are the body proper
DM = 0.1  # the source data is in decimetres


class Mesh:
    """Polygon mesh with per-corner texture coordinates (quads or triangles)."""

    def __init__(self, coord, faces, texco=None, fuvs=None, groups=None, group_names=None):
        self.coord = np.asarray(coord, dtype=np.float64)
        self.faces = np.asarray(faces, dtype=np.int64)  # (F, 3 or 4)
        self.texco = None if texco is None else np.asarray(texco, dtype=np.float64)
        self.fuvs = None if fuvs is None else np.asarray(fuvs, dtype=np.int64)
        self.groups = None if groups is None else np.asarray(groups, dtype=np.int64)
        self.group_names = group_names or []


def read_obj(path):
    """Wavefront OBJ with `g` groups -> Mesh (faces must all have the same corner count)."""
    coord, texco, faces, fuvs, groups, names = [], [], [], [], [], []
    current = -1
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('v '):
                p = line.split()
                coord.append((float(p[1]), float(p[2]), float(p[3])))
            elif line.startswith('vt '):
                p = line.split()
                texco.append((float(p[1]), float(p[2])))
            elif line.startswith('g '):
                name = line.split()[1]
                if name in names:
                    current = names.index(name)
                else:
                    names.append(name)
                    current = len(names) - 1
            elif line.startswith('f '):
                vs, ts = [], []
                for c in line.split()[1:]:
                    q = c.split('/')
                    vs.append(int(q[0]) - 1)
                    ts.append(int(q[1]) - 1 if len(q) > 1 and q[1] else 0)
                if len(vs) == 3:  # pad triangles to quads (repeat the last corner)
                    vs.append(vs[2])
                    ts.append(ts[2])
                faces.append(vs)
                fuvs.append(ts)
                groups.append(current)
    return Mesh(coord, faces, texco, fuvs, groups, names)


def read_npz_mesh(path):
    """MakeHuman binary mesh (.npz: coord, fvert, texco, fuvs) -> Mesh."""
    with np.load(path, allow_pickle=False) as z:
        coord = z['coord']
        faces = z['fvert']
        texco = z['texco'] if 'texco' in z.files else None
        fuvs = z['fuvs'] if 'fuvs' in z.files else None
    return Mesh(coord, faces, texco, fuvs)


def read_target(path):
    """.target text file -> (indices int64[n], deltas float64[n, 3])."""
    idx, dl = [], []
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            if not line or line[0] == '#':
                continue
            p = line.split()
            if len(p) < 4:
                continue
            idx.append(int(p[0]))
            dl.append((float(p[1]), float(p[2]), float(p[3])))
    return np.asarray(idx, dtype=np.int64), np.asarray(dl, dtype=np.float64).reshape(-1, 3)


def target_dense(path):
    """.target -> dense float64[N_BASE, 3]."""
    out = np.zeros((N_BASE, 3))
    idx, dl = read_target(path)
    if len(idx):
        out[idx] = dl
    return out


def read_skeleton(path):
    """.mhskel (JSON) -> dict with bones {name: {head, tail, parent}} and joints {name: [vertex indices]}."""
    with open(path, 'r', encoding='utf-8') as f:
        d = json.load(f)
    return {'bones': d['bones'], 'joints': d['joints']}


def read_weights(path):
    """.mhw (JSON) -> {bone: (indices int64[n], weights float64[n])}."""
    with open(path, 'r', encoding='utf-8') as f:
        d = json.load(f)
    out = {}
    for bone, lst in d['weights'].items():
        a = np.asarray(lst, dtype=np.float64).reshape(-1, 2)
        out[bone] = (a[:, 0].astype(np.int64), a[:, 1])
    return out


class Binding:
    """A .proxy / .mhclo binding of a mesh to the base mesh.

    Each bound vertex is  w1*B[v1] + w2*B[v2] + w3*B[v3] + offset * scale,  where the scale of an
    axis is the distance along that axis between two base vertices divided by a constant."""

    def __init__(self):
        self.verts = None  # int64[n, 3]
        self.weights = None  # float64[n, 3]
        self.offsets = None  # float64[n, 3]
        self.scales = {}  # axis -> (v1, v2, denominator)
        self.delete_verts = np.zeros(N_BASE, dtype=bool)
        self.obj_file = None
        self.name = None

    def scale_vector(self, base):
        s = np.ones(3)
        for axis, key in enumerate(('x_scale', 'y_scale', 'z_scale')):
            if key in self.scales:
                v1, v2, den = self.scales[key]
                s[axis] = abs(base[v1, axis] - base[v2, axis]) / den
        return s

    def fit(self, base):
        """Positions of the bound mesh on the (morphed) base mesh `base` (float[N_BASE, 3])."""
        b = base[self.verts]  # (n, 3, 3)
        pos = (b * self.weights[:, :, None]).sum(axis=1)
        return pos + self.offsets * self.scale_vector(base)[None, :]


def read_binding(path):
    out = Binding()
    verts, weights, offsets = [], [], []
    mode = None
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for raw in f:
            line = raw.strip()
            if not line or line[0] == '#':
                continue
            p = line.split()
            key = p[0]
            if key == 'verts':
                mode = 'verts'
                continue
            if key in ('weights', 'delete_verts', 'faces', 'texVerts', 'texFaces', 'obj_data'):
                mode = key
                continue
            if mode == 'verts' and (key[0].isdigit() or key[0] == '-'):
                if len(p) == 1:
                    v = int(p[0])
                    verts.append((v, v, v))
                    weights.append((1.0, 0.0, 0.0))
                    offsets.append((0.0, 0.0, 0.0))
                elif len(p) >= 9:
                    verts.append((int(p[0]), int(p[1]), int(p[2])))
                    weights.append((float(p[3]), float(p[4]), float(p[5])))
                    offsets.append((float(p[6]), float(p[7]), float(p[8])))
                continue
            if mode == 'delete_verts' and (key[0].isdigit()):
                i = 0
                while i < len(p):
                    if i + 2 < len(p) and p[i + 1] == '-':
                        out.delete_verts[int(p[i]):int(p[i + 2]) + 1] = True
                        i += 3
                    else:
                        out.delete_verts[int(p[i])] = True
                        i += 1
                continue
            if key in ('x_scale', 'y_scale', 'z_scale') and len(p) >= 4:
                out.scales[key] = (int(p[1]), int(p[2]), float(p[3]))
            elif key == 'obj_file' and len(p) > 1:
                out.obj_file = p[1]
            elif key == 'name' and len(p) > 1:
                out.name = p[1]
    out.verts = np.asarray(verts, dtype=np.int64).reshape(-1, 3)
    out.weights = np.asarray(weights, dtype=np.float64).reshape(-1, 3)
    out.offsets = np.asarray(offsets, dtype=np.float64).reshape(-1, 3)
    return out


def load_bound_mesh(folder, name, ext='.mhclo', mesh_ext='.npz'):
    """Reads <folder>/<name><ext> and its mesh -> (Mesh, Binding)."""
    binding = read_binding(os.path.join(folder, name + ext))
    path = os.path.join(folder, name + mesh_ext)
    mesh = read_npz_mesh(path) if mesh_ext == '.npz' else read_obj(path)
    if len(mesh.coord) != len(binding.verts):
        raise ValueError(f'{name}: {len(mesh.coord)} mesh vertices but {len(binding.verts)} bound vertices')
    return mesh, binding
