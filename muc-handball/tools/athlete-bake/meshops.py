"""Small mesh utilities used by the bake (numpy only)."""

import numpy as np


def vertex_normals(pos, tris, weld=None):
    """Area-weighted vertex normals. `weld` maps each vertex to a canonical id: vertices sharing an id
    (texture seams) get the same normal."""
    p0, p1, p2 = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    ids = np.arange(len(pos)) if weld is None else weld
    acc = np.zeros((int(ids.max()) + 1, 3))
    for k in range(3):
        np.add.at(acc, ids[tris[:, k]], fn)
    n = acc[ids]
    ln = np.linalg.norm(n, axis=1)
    ln[ln < 1e-20] = 1
    return n / ln[:, None]


def triangulate(quads, pos=None):
    """Quads (n,4) -> triangles; degenerate quads (repeated last corner) give one triangle. With `pos`
    the shorter diagonal is used."""
    q = np.asarray(quads)
    tri_mask = q[:, 2] == q[:, 3]
    if pos is None:
        split02 = np.ones(len(q), dtype=bool)
    else:
        d02 = np.linalg.norm(pos[q[:, 0]] - pos[q[:, 2]], axis=1)
        d13 = np.linalg.norm(pos[q[:, 1]] - pos[q[:, 3]], axis=1)
        split02 = d02 <= d13
    out = []
    owner = []
    for i in range(len(q)):
        a, b, c, d = q[i]
        if tri_mask[i]:
            out.append((a, b, c)); owner.append(i)
        elif split02[i]:
            out.append((a, b, c)); out.append((a, c, d)); owner += [i, i]
        else:
            out.append((a, b, d)); out.append((b, c, d)); owner += [i, i]
    return np.asarray(out, dtype=np.int64), np.asarray(owner, dtype=np.int64)


def split_corners(faces, fuvs, texco):
    """Per-corner texture coordinates -> unique (vertex, uv) pairs.
    Returns (new_faces, src_vertex[nv], uv[nv, 2])."""
    faces = np.asarray(faces)
    fuvs = np.asarray(fuvs)
    key = faces.astype(np.int64) * (len(texco) + 1) + fuvs
    uniq, inv = np.unique(key.ravel(), return_inverse=True)
    src = uniq // (len(texco) + 1)
    uvi = uniq % (len(texco) + 1)
    return inv.reshape(faces.shape), src, np.asarray(texco)[uvi]


class Stencil:
    """Linear map from source vertices to derived vertices: derived = sum_k w[k] * source[idx[k]]."""

    def __init__(self, idx, w):
        self.idx = np.asarray(idx, dtype=np.int64)  # (n, K), padded with 0 / weight 0
        self.w = np.asarray(w, dtype=np.float64)

    @staticmethod
    def identity(indices):
        indices = np.asarray(indices, dtype=np.int64)
        return Stencil(indices[:, None], np.ones((len(indices), 1)))

    def apply(self, values):
        return (values[self.idx] * self.w[..., None]).sum(axis=1) if values.ndim == 2 else (values[self.idx] * self.w).sum(axis=1)

    def compose(self, rows):
        """Derived-of-derived: rows is a list of [(derived index, weight)] -> new Stencil on the sources."""
        out_idx, out_w = [], []
        kmax = 0
        acc = []
        for row in rows:
            d = {}
            for j, wj in row:
                for i, wi in zip(self.idx[j], self.w[j]):
                    if wi != 0:
                        d[int(i)] = d.get(int(i), 0.0) + wj * wi
            acc.append(d)
            kmax = max(kmax, len(d))
        for d in acc:
            ks = list(d.keys()) + [0] * (kmax - len(d))
            ws = list(d.values()) + [0.0] * (kmax - len(d))
            out_idx.append(ks)
            out_w.append(ws)
        return Stencil(out_idx, out_w)


def catmull_clark(nv, quads, uvs=None):
    """One Catmull-Clark step on a quad mesh (open boundaries stay sharp along the boundary).
    quads: (F,4) vertex indices; uvs: optional (F,4,2) per-corner texture coordinates.
    Returns (rows, new_quads, new_uvs): rows[i] = [(old vertex, weight)] for each new vertex
    (old vertices first, then face points, then edge points)."""
    quads = np.asarray(quads, dtype=np.int64)
    F = len(quads)
    edge_id = {}
    edge_faces = []
    edges = []
    face_edges = np.zeros((F, 4), dtype=np.int64)
    for f in range(F):
        for k in range(4):
            a, b = int(quads[f, k]), int(quads[f, (k + 1) % 4])
            key = (a, b) if a < b else (b, a)
            e = edge_id.get(key)
            if e is None:
                e = len(edges)
                edge_id[key] = e
                edges.append(key)
                edge_faces.append([])
            edge_faces[e].append(f)
            face_edges[f, k] = e
    E = len(edges)
    fp0 = nv
    ep0 = nv + F
    rows = [None] * (nv + F + E)
    for f in range(F):
        rows[fp0 + f] = [(int(v), 0.25) for v in quads[f]]
    vert_faces = [[] for _ in range(nv)]
    vert_edges = [[] for _ in range(nv)]
    for f in range(F):
        for v in quads[f]:
            vert_faces[int(v)].append(f)
    for e, (a, b) in enumerate(edges):
        vert_edges[a].append(e)
        vert_edges[b].append(e)
        if len(edge_faces[e]) == 2:
            row = {a: 0.25, b: 0.25}
            for f in edge_faces[e]:
                for v in quads[f]:
                    row[int(v)] = row.get(int(v), 0.0) + 0.0625
            rows[ep0 + e] = list(row.items())
        else:
            rows[ep0 + e] = [(a, 0.5), (b, 0.5)]
    for v in range(nv):
        es = vert_edges[v]
        if not es:
            rows[v] = [(v, 1.0)]
            continue
        boundary = [e for e in es if len(edge_faces[e]) != 2]
        if boundary:
            if len(boundary) == 2:
                row = {v: 0.75}
                for e in boundary:
                    o = edges[e][0] if edges[e][1] == v else edges[e][1]
                    row[o] = row.get(o, 0.0) + 0.125
                rows[v] = list(row.items())
            else:
                rows[v] = [(v, 1.0)]
            continue
        n = len(vert_faces[v])
        row = {v: (n - 3.0) / n}
        for f in vert_faces[v]:  # average of face points, weight 1/n
            for u in quads[f]:
                row[int(u)] = row.get(int(u), 0.0) + 0.25 / (n * n)
        for e in es:  # average of edge midpoints, weight 2/n ... as (v + o)/2 each, n edges
            o = edges[e][0] if edges[e][1] == v else edges[e][1]
            row[o] = row.get(o, 0.0) + 1.0 / (n * n)
            row[v] = row.get(v, 0.0) + 1.0 / (n * n)
        rows[v] = list(row.items())
    new_quads = np.zeros((F * 4, 4), dtype=np.int64)
    new_uvs = None if uvs is None else np.zeros((F * 4, 4, 2))
    for f in range(F):
        for k in range(4):
            v = quads[f, k]
            e_next = face_edges[f, k]
            e_prev = face_edges[f, (k + 3) % 4]
            new_quads[f * 4 + k] = (v, ep0 + e_next, fp0 + f, ep0 + e_prev)
            if uvs is not None:
                c = uvs[f]
                new_uvs[f * 4 + k] = (c[k], (c[k] + c[(k + 1) % 4]) / 2, c.mean(axis=0), (c[k] + c[(k + 3) % 4]) / 2)
    return rows, new_quads, new_uvs


def nearest(points, cloud, chunk=512):
    """Index of the nearest cloud point for each point (brute force, chunked)."""
    out = np.zeros(len(points), dtype=np.int64)
    for s in range(0, len(points), chunk):
        d = ((points[s:s + chunk, None, :] - cloud[None, :, :]) ** 2).sum(axis=2)
        out[s:s + chunk] = d.argmin(axis=1)
    return out


def knn(points, cloud, k=4, chunk=256):
    """k nearest cloud points -> (indices (n,k), distances (n,k))."""
    idx = np.zeros((len(points), k), dtype=np.int64)
    dist = np.zeros((len(points), k))
    for s in range(0, len(points), chunk):
        d = ((points[s:s + chunk, None, :] - cloud[None, :, :]) ** 2).sum(axis=2)
        part = np.argpartition(d, k, axis=1)[:, :k]
        dd = np.take_along_axis(d, part, axis=1)
        order = np.argsort(dd, axis=1)
        idx[s:s + chunk] = np.take_along_axis(part, order, axis=1)
        dist[s:s + chunk] = np.sqrt(np.take_along_axis(dd, order, axis=1))
    return idx, dist


def boundary_edges(tris_or_quads):
    """Edges used by exactly one face -> array (m, 2)."""
    f = np.asarray(tris_or_quads)
    k = f.shape[1]
    e = np.concatenate([np.stack([f[:, i], f[:, (i + 1) % k]], axis=1) for i in range(k)])
    e = e[e[:, 0] != e[:, 1]]
    key = np.sort(e, axis=1)
    uniq, counts = np.unique(key, axis=0, return_counts=True)
    return uniq[counts == 1]
