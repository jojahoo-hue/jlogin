"""Hairstyles of the roster (`look.hair`).

MakeHuman hair meshes are used where one fits (ponytail, short afro, short crop). The styles the
source assets do not have are built here: cornrow braids, locks, a bun, a fade. Built hair is bound
to nearby head vertices, so it follows every head shape like the MakeHuman meshes do."""

import numpy as np

import meshops
import mh
import parts
import textures
from rig import BONE_NAMES

ATLAS_HAIR = ['afro01', 'ponytail01', 'short04']  # MakeHuman textures copied into the atlas
# Strips of the procedural tile (u0, v0, u1, v1 inside the tile, v up); painted by textures.py.
PROC_STRIPS = {'plait': (0.01, 0.86, 0.99, 0.99), 'lock': (0.01, 0.72, 0.99, 0.84), 'combed': (0.01, 0.46, 0.99, 0.70)}


def _strip_uv(strip, u, v):
    r = textures.hair_rect('proc')
    s = PROC_STRIPS[strip]
    uu = s[0] + (s[2] - s[0]) * np.asarray(u)
    vv = s[1] + (s[3] - s[1]) * np.asarray(v)
    return np.stack([r[0] + (r[2] - r[0]) * uu, r[1] + (r[3] - r[1]) * vv], axis=1)


class Head:
    """Scalp geometry of the reference athlete: centre, radius in any direction, scalp weight."""

    def __init__(self, rig, ref, scalp):
        hw = rig.weights[:mh.BODY_END, BONE_NAMES.index('head')]
        body = ref[:mh.BODY_END]
        sc = body[scalp[:mh.BODY_END] > 0.5]
        zmin, zmax = sc[:, 2].min(), sc[:, 2].max()
        self.centre = np.array([0.0, sc[:, 1].max() - (zmax - zmin) / 2, (zmin + zmax) / 2])
        self.ids = np.where((hw > 0.5) & (body[:, 1] > self.centre[1] - 1.3))[0]
        rel = body[self.ids] - self.centre
        self.rho = np.linalg.norm(rel, axis=1)
        self.dirs = rel / self.rho[:, None]
        self.mask = scalp[self.ids]
        self.ref = ref
        self.rig = rig

    def _weights(self, d):
        w = np.exp(500.0 * (d @ self.dirs.T - 1.0))
        return w / np.maximum(w.sum(axis=1, keepdims=True), 1e-12)

    def radius(self, d):
        return self._weights(d) @ self.rho

    def scalp(self, d):
        return self._weights(d) @ self.mask

    def point(self, d, lift=0.0):
        return self.centre + d * (self.radius(d) + lift)[:, None]


def _tube(path, radius, sides=4, taper=0.6):
    """Tube around a polyline. -> positions (n * sides + 1, 3), quads, tip triangles, (along, around) coordinates."""
    path = np.asarray(path)
    n = len(path)
    tang = np.gradient(path, axis=0)
    tang /= np.linalg.norm(tang, axis=1, keepdims=True)
    ref = np.array([0.0, 1.0, 0.0]) if abs(tang[0, 1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    pos, coord = [], []
    a = np.cross(tang[0], ref)
    a /= np.linalg.norm(a)
    for i in range(n):
        a = a - (a @ tang[i]) * tang[i]
        a /= np.linalg.norm(a)
        b = np.cross(tang[i], a)
        r = radius * (1 - (1 - taper) * (i / (n - 1)) ** 2)
        for k in range(sides):
            ang = 2 * np.pi * k / sides
            pos.append(path[i] + r * (np.cos(ang) * a + np.sin(ang) * b))
            coord.append((i / (n - 1), abs(2 * k / sides - 1)))
    quads = []
    for i in range(n - 1):
        for k in range(sides):
            k1 = (k + 1) % sides
            quads.append((i * sides + k, i * sides + k1, (i + 1) * sides + k1, (i + 1) * sides + k))
    tip = len(pos)
    pos.append(path[-1] + tang[-1] * radius * 0.5)
    coord.append((1.0, 0.5))
    tris = [((n - 1) * sides + k, (n - 1) * sides + (k + 1) % sides, tip) for k in range(sides)]
    return np.array(pos), np.array(quads), np.array(tris), np.array(coord)


class Builder:
    """Collects built geometry (reference positions in dm) and turns it into a Part."""

    def __init__(self):
        self.pos, self.uv, self.tris = [], [], []
        self.n = 0

    def add(self, pos, uv, quads=None, tris=None):
        if quads is not None and len(quads):
            t, _ = meshops.triangulate(np.asarray(quads) + self.n)
            self.tris.append(t)
        if tris is not None and len(tris):
            self.tris.append(np.asarray(tris) + self.n)
        self.pos.append(pos)
        self.uv.append(uv)
        self.n += len(pos)

    def part(self, name, head, extra=None):
        pos = np.concatenate(self.pos)
        uv = np.concatenate(self.uv)
        tris = np.concatenate(self.tris)
        # Bind every vertex to the three nearest head vertices: the hair follows the head shape.
        body = head.ref[:mh.BODY_END]
        idx, dist = meshops.knn(pos, body[head.ids], k=3)
        w = 1.0 / (dist + 0.02)
        w /= w.sum(axis=1, keepdims=True)
        vid = head.ids[idx]
        offset = pos - (body[vid] * w[..., None]).sum(axis=1)
        part = parts.Part(name)
        part.tris = tris
        part.tri_group = np.zeros(len(tris), dtype=np.int64)
        part.uv = uv
        part.weld = np.arange(len(pos))
        # Rigid with the head; what hangs below the skull lags a little towards the neck.
        bw = np.zeros((len(pos), len(BONE_NAMES)))
        t = np.clip((head.centre[1] - 0.7 - pos[:, 1]) / 1.2, 0, 1)
        bw[:, BONE_NAMES.index('head')] = 1 - 0.5 * t
        bw[:, BONE_NAMES.index('neck_01')] = 0.35 * t
        bw[:, BONE_NAMES.index('spine_03')] = 0.15 * t
        part.bone_w = bw
        part.importance = np.ones(len(pos))
        part.evaluate = lambda b: (b[vid] * w[..., None]).sum(axis=1) + offset
        if extra is not None:
            _append(part, extra)
        return part


def _append(part, other):
    """Adds the geometry of `other` (a bound MakeHuman mesh) to a built part."""
    n = part.nv
    ev_a, ev_b = part.evaluate, other.evaluate
    part.tris = np.concatenate([part.tris, other.tris + n])
    part.tri_group = np.zeros(len(part.tris), dtype=np.int64)
    part.uv = np.concatenate([part.uv, other.uv])
    part.weld = np.concatenate([part.weld, other.weld + part.weld.max() + 1])
    part.bone_w = np.concatenate([part.bone_w, other.bone_w])
    part.importance = np.concatenate([part.importance, other.importance])
    part.evaluate = lambda b: np.concatenate([ev_a(b), ev_b(b)])


def _direction(alpha, beta):
    """alpha: angle away from the mid plane (towards +X); beta: from forwards (0) over the top (90 deg) to the back."""
    return np.stack([np.sin(alpha), np.cos(alpha) * np.sin(beta), np.cos(alpha) * np.cos(beta)], axis=-1)


def build_braids(head, name):
    """Cornrows from the forehead to the nape, each ending in a short hanging braid."""
    b = Builder()
    rows, steps = 13, 20
    span = np.radians(80)
    beta = np.radians(np.linspace(28, 222, steps))
    for r in range(rows):
        a0 = -span + 2 * span * r / rows
        a1 = -span + 2 * span * (r + 1) / rows
        alphas = np.array([a0, (a0 + a1) / 2, a1])
        aa, bb = np.meshgrid(alphas, beta, indexing='ij')  # (3, steps)
        d = _direction(aa, bb).reshape(-1, 3)
        lift = np.tile(np.array([0.025, 0.085, 0.025])[:, None], (1, steps)).reshape(-1)
        pos = head.point(d, lift)
        scalp = head.scalp(d).reshape(3, steps)
        ok = scalp[1] > 0.4  # decided on the ridge line
        uv = _strip_uv('plait', np.tile(np.linspace(0, 1, steps), 3), np.repeat([0.02, 0.5, 0.98], steps))
        quads = []
        for j in range(steps - 1):
            if ok[j] and ok[j + 1]:
                for c in range(2):
                    quads.append((c * steps + j, (c + 1) * steps + j, (c + 1) * steps + j + 1, c * steps + j + 1))
        if not quads:
            continue
        b.add(pos, uv, quads=quads)
        # Hanging end: from the last ridge point, first along the scalp, then down.
        last = max(j for j in range(steps) if ok[j])
        ridge = pos.reshape(3, steps, 3)[1]
        start = ridge[last]
        t0 = ridge[last] - ridge[last - 1]
        t0 /= np.linalg.norm(t0)
        length = 1.05 + 0.25 * np.cos(alphas[1])
        path = [start - t0 * 0.02]
        t = t0
        for _ in range(4):
            t = t + np.array([0.0, -0.55, 0.0])
            t /= np.linalg.norm(t)
            path.append(path[-1] + t * length / 4)
        tp, tq, tt, tc = _tube(path, 0.045)
        b.add(tp, _strip_uv('plait', 0.55 + 0.45 * tc[:, 0], 0.1 + 0.8 * tc[:, 1]), quads=tq, tris=tt)
    return b.part(name, head)


def build_locks(head, name, seed=7):
    """Short free-form locks all over the scalp."""
    rng = np.random.default_rng(seed)
    b = Builder()
    n = 150
    golden = np.pi * (3 - np.sqrt(5))
    for i in range(n):
        el = np.arcsin(1 - 1.5 * (i + 0.5) / n)  # from the crown down to 30 deg below the equator
        az = i * golden
        d = np.array([np.cos(el) * np.sin(az), np.sin(el), np.cos(el) * np.cos(az)])
        if head.scalp(d[None, :])[0] < 0.6:
            continue
        front = max(0.0, d[2]) * max(0.0, 1 - abs(d[0]) * 1.2)
        length = (1.05 - 0.6 * front) * (0.8 + 0.4 * rng.random())
        # A lock leaves the scalp outwards, then falls along the head.
        side = np.array([d[0], 0.0, d[2]])
        if np.linalg.norm(side) < 0.35:  # on the crown: any side
            az2 = rng.random() * 2 * np.pi
            side = np.array([np.sin(az2), 0.0, np.cos(az2)])
        side /= np.linalg.norm(side)
        t = 0.45 * d + 0.5 * side + np.array([0.0, -0.3, 0.0]) + 0.25 * rng.normal(size=3)
        t /= np.linalg.norm(t)
        p = head.point(d[None, :], -0.03)[0]
        path = [p]
        for _ in range(4):
            q = path[-1] + t * length / 4
            rel = q - head.centre
            dist = np.linalg.norm(rel)
            out = rel / dist
            keep = float(head.radius(out[None, :])[0]) + 0.07  # stay outside the skull
            if dist < keep:
                q = head.centre + out * keep
            path.append(q)
            t = t + np.array([0.0, -0.6, 0.0]) + 0.1 * out
            t /= np.linalg.norm(t)
        tp, tq, tt, tc = _tube(path, 0.062, taper=0.75)
        u0 = 0.5 * rng.random()
        b.add(tp, _strip_uv('lock', u0 + 0.5 * tc[:, 0], 0.1 + 0.8 * tc[:, 1]), quads=tq, tris=tt)
    return b.part(name, head)


def _components(quads, nv):
    parent = np.arange(nv)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for f in quads:
        r0 = find(int(f[0]))
        for v in f[1:]:
            r1 = find(int(v))
            if r1 != r0:
                parent[r1] = r0
    return np.array([find(i) for i in range(nv)])


def build_bun(src, rig, head, name):
    """The ponytail cap without its tail, and a bun where the tail started."""
    info = {}

    def no_tail(mesh, binding):
        p = binding.fit(head.ref)
        comp = _components(mesh.faces, len(p))
        _, dist = meshops.knn(p, head.ref[:mh.BODY_END], k=1)
        far = np.zeros(len(p), dtype=bool)
        for c in np.unique(comp):
            m = comp == c
            far[m] = (dist[m, 0].max() > 0.5) or (p[m, 1].min() < head.centre[1] - 1.5)
        tail = p[far]
        info['root'] = tail[tail[:, 1] > tail[:, 1].max() - 0.9].mean(axis=0)
        return ~far[mesh.faces].any(axis=1)

    cap = parts.build_bound(src, rig, 'hair/ponytail01', 'ponytail01', name, uv_rect=textures.hair_rect('ponytail01'), face_filter=no_tail)
    centre = info['root'] + np.array([0.0, 0.12, 0.05])
    b = Builder()
    nu, nv = 12, 7
    radii = np.array([0.46, 0.40, 0.44])
    pos, uv, quads = [], [], []
    for j in range(nv + 1):
        th = np.pi * j / nv
        for i in range(nu + 1):
            ph = 2 * np.pi * i / nu
            pos.append(centre + radii * np.array([np.sin(th) * np.cos(ph), np.cos(th), np.sin(th) * np.sin(ph)]))
            uv.append((i / nu, j / nv))
    for j in range(nv):
        for i in range(nu):
            a = j * (nu + 1) + i
            quads.append((a, a + 1, a + nu + 2, a + nu + 1))
    uv = np.array(uv)
    b.add(np.array(pos), _strip_uv('combed', uv[:, 0], uv[:, 1]), quads=quads)
    part = b.part(name, head, extra=cap)
    # The bun sphere repeats its first column: weld it for smooth normals.
    weld = part.weld.copy()
    for j in range(nv + 1):
        weld[j * (nu + 1) + nu] = weld[j * (nu + 1)]
    part.weld = weld
    return part, cap


def build(src, rig, reg, cat, plist, scalp):
    """Appends the hair parts of a category to plist.
    -> ({look.hair value: part name or None}, {MakeHuman hair name: (uv, tris) actually used})."""
    head = Head(rig, reg.base, scalp)
    used = {}

    def mh_hair(mh_name, part_name, face_filter=None):
        part = parts.build_bound(src, rig, f'hair/{mh_name}', mh_name, part_name, uv_rect=textures.hair_rect(mh_name), face_filter=face_filter)
        used[mh_name] = (part.local_uv, part.tris)
        plist.append(part)
        return part_name

    if cat == 'F':
        plist.append(build_braids(head, 'hair_braids'))
        bun, cap = build_bun(src, rig, head, 'hair_bun')
        plist.append(bun)
        table = {
            'braids': 'hair_braids',
            'ponytail': mh_hair('ponytail01', 'hair_ponytail'),
            'bun': 'hair_bun',
            'afro': mh_hair('afro01', 'hair_afro'),
            'short': mh_hair('short04', 'hair_short'),
            'shaved': None, 'locks': 'hair_braids', 'fade': 'hair_short',
        }
        return table, used

    # Short hair and fades of the men are a cropped scalp: no mesh, the runtime shades the scalp.
    plist.append(build_locks(head, 'hair_locks'))
    table = {
        'short': None,
        'afro': mh_hair('afro01', 'hair_afro'),
        'locks': 'hair_locks',
        'fade': None,
        'shaved': None,
        'braids': 'hair_locks', 'bun': None, 'ponytail': None,
    }
    return table, used
