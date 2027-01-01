"""Hairstyles of the roster (`look.hair`). Everything is built here, on the scalp of the athlete:

- shells: the scalp patch of the skin mesh, which the runtime extrudes into a few layers; a curl
  pattern is alpha tested layer by layer (cropped hair, fades, afros), or a strand pattern for hair
  pulled back flat. The patch keeps the texture coordinates of the skin, so the shader reads the
  same scalp mask as the skin does: one hairline for both;
- curl volumes: a bun and a tail, shells around a core;
- tubes: cornrows with short hanging ends, locks.

Built hair is bound to head vertices, so it follows every head shape. No MakeHuman hair mesh or
hair texture is used any more."""

import numpy as np

import meshops
import mh
import parts
from rig import BONE_NAMES

# How the hair shader reads a vertex (hairFx.z in materials.js).
MODE = {'card': 0, 'curl_scalp': 1, 'curl': 2, 'strand_scalp': 3, 'strand': 4, 'plait': 5, 'lock': 6}
HUV_RANGE = 64.0  # pattern coordinates are stored divided by this
LEVELS = 4


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


class Head:
    """Scalp geometry of the reference athlete: centre, radius in any direction, scalp weight."""

    def __init__(self, rig, ref, scalp):
        hw = rig.weights[:mh.BODY_END, BONE_NAMES.index('head')]
        body = ref[:mh.BODY_END]
        sc = body[scalp[:mh.BODY_END] > 0.5]
        zmin, zmax = sc[:, 2].min(), sc[:, 2].max()
        self.top = float(sc[:, 1].max())
        self.centre = np.array([0.0, self.top - (zmax - zmin) / 2, (zmin + zmax) / 2])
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


class Scalp:
    """The scalp patch of the skin mesh: the triangles under the hair plus a ring around them (the
    scalp mask texture decides, per pixel, where the hair really ends)."""

    def __init__(self, skin, ref):
        sp = ref[skin.src]
        hi, ni = BONE_NAMES.index('head'), BONE_NAMES.index('neck_01')
        hw = skin.bone_w[:, hi] + skin.bone_w[:, ni]
        t = skin.tris
        core = (skin.mask[t] > 0.02).any(axis=1)
        flag = np.zeros(int(skin.weld.max()) + 1, dtype=bool)
        flag[skin.weld[t[core]]] = True
        ring = flag[skin.weld[t]].any(axis=1) & (hw[t] > 0.5).all(axis=1)
        used, inv = np.unique(t[core | ring], return_inverse=True)
        self.tris = inv.reshape(-1, 3)
        self.src = skin.src[used]
        self.pos = sp[used]
        self.uv = skin.uv[used]
        self.weld = skin.weld[used]
        self.bone_w = skin.bone_w[used]
        self.normal = meshops.vertex_normals(sp, t, skin.weld)[used]
        self.mask = skin.mask[used]
        outside = sp[(skin.mask < 0.3) & (hw > 0.5)]
        _, dist = meshops.knn(self.pos, outside, k=1)
        self.edge_dist = dist[:, 0]  # distance to the hairline, dm


def _round_ext(sc, head, length, taper, roundness):
    """Extrusion of an afro: near the hairline the hair follows the skull, further in it fills a
    sphere around the head, which is what gives the round outline."""
    c = head.centre - np.array([0.0, 0.1, 0.0])
    rel = sc.pos - c
    dist = np.linalg.norm(rel, axis=1)
    r0 = float(np.mean(dist[sc.mask > 0.5]))
    grow = smoothstep(0, taper, sc.edge_dist)
    along = sc.pos + _unit(0.6 * sc.normal + 0.4 * rel / dist[:, None]) * (length * (0.12 + 0.88 * grow))[:, None]
    ball = c + rel / dist[:, None] * (r0 + length)
    w = (roundness * grow)[:, None]
    return along * (1 - w) + ball * w - sc.pos


def _shell_part(name, sc, head, length, mix, mode, curl, layers, budget, hmax=(1.0, 0.9, 0.5, 0.25), sel=None, huv=None, ext=None):
    """A part the runtime extrudes into `layers[level]` shells: the base layer lies on the skin, each
    vertex has an extrusion vector (dm). mix: 0 = along the skin normal, 1 = away from the head centre.
    sel: patch vertex of each part vertex (when vertices are duplicated along a pattern seam)."""
    if sel is None:
        sel = np.arange(len(sc.pos))
    part = parts.Part(name)
    part.tris = sc.tris if huv is None else huv[1]
    part.tri_group = np.zeros(len(part.tris), dtype=np.int64)
    part.uv = sc.uv[sel]
    part.weld = sc.weld[sel]
    part.bone_w = sc.bone_w[sel]
    part.importance = np.ones(len(sel))
    src = sc.src[sel]
    part.evaluate = lambda b: b[src]
    radial = _unit(sc.pos - (head.centre - np.array([0.0, 0.25, 0.0])))
    d = _unit((1 - mix) * sc.normal + mix * radial)
    part.ext = (d * np.asarray(length)[:, None])[sel] if ext is None else ext[sel]
    part.edge = np.zeros(len(sel))
    part.huv = None if huv is None else huv[0]
    part.hair = {'mode': MODE[mode], 'curl': curl, 'layers': list(layers), 'hmax': list(hmax)}
    part.budget = list(budget)
    return part


def _flow_uv(sc, head, gather, around, along):
    """Pattern coordinates of hair combed towards the point of the scalp in direction `gather`: u runs
    around that point (`around` tiles per turn), v away from it (`along` tiles per dm). The seam runs
    down to the nape; vertices on it are duplicated. -> (huv, tris, patch vertex of each new vertex)."""
    g = _unit(gather)
    d = _unit(sc.pos - head.centre)
    e1 = _unit(np.array([0.0, 1.0, 0.6]) - (np.array([0.0, 1.0, 0.6]) @ g) * g)
    e2 = np.cross(g, e1)
    phi = np.arctan2(d @ e2, d @ e1)  # +-pi points down the back of the head
    theta = np.arccos(np.clip(d @ g, -1, 1))
    dist = theta * np.linalg.norm(sc.pos - head.centre, axis=1)
    tp = phi[sc.tris]
    wrap = (tp.max(axis=1) - tp.min(axis=1)) > np.pi
    shift = (wrap[:, None] & (tp < 0)).astype(np.int64)  # those corners take phi + 2 pi
    key = sc.tris * 2 + shift
    uniq, inv = np.unique(key.reshape(-1), return_inverse=True)
    sel = uniq // 2
    u = (phi[sel] + 2 * np.pi * (uniq % 2)) / (2 * np.pi) * around
    huv = np.stack([u - u.min(), dist[sel] * along], axis=1)
    return huv, inv.reshape(-1, 3), sel


def _tube(path, radius, sides=4, taper=0.6):
    """Tube around a polyline. -> positions (n * (sides + 1) + 1, 3), quads, tip triangles, (along, around)
    coordinates. The first column of each ring is repeated (pattern seam); weld ids are returned too."""
    path = np.asarray(path)
    n = len(path)
    tang = np.gradient(path, axis=0)
    tang /= np.linalg.norm(tang, axis=1, keepdims=True)
    ref = np.array([0.0, 1.0, 0.0]) if abs(tang[0, 1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    pos, coord, weld = [], [], []
    a = np.cross(tang[0], ref)
    a /= np.linalg.norm(a)
    radius = np.broadcast_to(np.asarray(radius, dtype=np.float64), (n,)) if np.ndim(radius) else np.full(n, float(radius))
    for i in range(n):
        a = a - (a @ tang[i]) * tang[i]
        a /= np.linalg.norm(a)
        b = np.cross(tang[i], a)
        r = radius[i] * (1 - (1 - taper) * (i / (n - 1)) ** 2)
        for k in range(sides + 1):
            ang = 2 * np.pi * k / sides
            pos.append(path[i] + r * (np.cos(ang) * a + np.sin(ang) * b))
            coord.append((i / (n - 1), k / sides))
            weld.append(i * (sides + 1) + (k % sides))
    quads = []
    for i in range(n - 1):
        for k in range(sides):
            quads.append((i * (sides + 1) + k, i * (sides + 1) + k + 1, (i + 1) * (sides + 1) + k + 1, (i + 1) * (sides + 1) + k))
    tip = len(pos)
    pos.append(path[-1] + tang[-1] * radius[-1] * taper * 0.6)
    coord.append((1.0, 0.5))
    weld.append(tip)
    tris = [((n - 1) * (sides + 1) + k, (n - 1) * (sides + 1) + k + 1, tip) for k in range(sides)]
    return np.array(pos), np.array(quads), np.array(tris), np.array(coord), np.array(weld)


class Builder:
    """Collects built geometry (reference positions in dm) and turns it into a Part."""

    def __init__(self):
        self.pos, self.huv, self.tris, self.weld, self.ext = [], [], [], [], []
        self.level_tris = [[] for _ in range(LEVELS)]  # geometry built for one level of detail only
        self.n = 0
        self.nw = 0

    def add(self, pos, huv, quads=None, tris=None, weld=None, ext=None, level=None):
        """level: None = ordinary geometry (the decimator makes its levels of detail); 0..LEVELS-1 =
        geometry of that level only (tubes are rebuilt with fewer sides rather than decimated)."""
        dst = self.tris if level is None else self.level_tris[level]
        if quads is not None and len(quads):
            t, _ = meshops.triangulate(np.asarray(quads) + self.n)
            dst.append(t)
        if tris is not None and len(tris):
            dst.append(np.asarray(tris) + self.n)
        weld = np.arange(len(pos)) if weld is None else np.asarray(weld)
        self.weld.append(weld + self.nw)
        self.nw += int(weld.max()) + 1
        self.pos.append(pos)
        self.huv.append(huv)
        self.ext.append(np.zeros((len(pos), 3)) if ext is None else ext)
        self.n += len(pos)

    def part(self, name, head, mode, lag=True):
        pos = np.concatenate(self.pos)
        explicit = any(len(t) for t in self.level_tris)
        tris = np.concatenate(self.level_tris[0] if explicit else self.tris)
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
        part.uv = np.zeros((len(pos), 2))
        part.huv = np.concatenate(self.huv)
        part.weld = np.concatenate(self.weld)
        part.ext = np.concatenate(self.ext)
        part.edge = np.zeros(len(pos))
        # Rigid with the head; what hangs below the skull lags a little towards the neck.
        bw = np.zeros((len(pos), len(BONE_NAMES)))
        t = np.clip((head.centre[1] - 0.7 - pos[:, 1]) / 1.2, 0, 1) if lag else np.zeros(len(pos))
        bw[:, BONE_NAMES.index('head')] = 1 - 0.5 * t
        bw[:, BONE_NAMES.index('neck_01')] = 0.35 * t
        bw[:, BONE_NAMES.index('spine_03')] = 0.15 * t
        part.bone_w = bw
        part.importance = np.ones(len(pos))
        part.evaluate = lambda b: (b[vid] * w[..., None]).sum(axis=1) + offset
        part.hair = {'mode': MODE[mode]}
        if explicit:
            part.lods = []
            for lt in self.level_tris:
                t = np.concatenate(lt) if lt else np.zeros((0, 3), dtype=np.int64)
                part.lods.append((t, np.zeros(len(t), dtype=np.int64)))
        return part


def _direction(alpha, beta):
    """alpha: angle away from the mid plane (towards +X); beta: from forwards (0) over the top (90 deg) to the back."""
    return np.stack([np.sin(alpha), np.cos(alpha) * np.sin(beta), np.cos(alpha) * np.cos(beta)], axis=-1)


def build_braids(head, name):
    """Cornrows from the forehead to the nape, each ending in a short hanging braid."""
    b = Builder()
    rows, steps = 11, 18
    span = np.radians(78)
    beta = np.radians(np.linspace(24, 226, steps))
    profile = np.array([0.012, 0.062, 0.088, 0.062, 0.012])  # lift across a row, dm
    nc = len(profile)
    for r in range(rows):
        a0 = -span + 2 * span * r / rows
        a1 = -span + 2 * span * (r + 1) / rows
        alphas = a0 + (a1 - a0) * np.array([0.03, 0.27, 0.5, 0.73, 0.97])
        aa, bb = np.meshgrid(alphas, beta, indexing='ij')  # (nc, steps)
        d = _direction(aa, bb).reshape(-1, 3)
        rise = smoothstep(-0.5, 2.5, np.arange(steps))  # a row starts flat at the hairline
        pos = head.point(d, (profile[:, None] * rise[None, :]).reshape(-1))
        ok = head.scalp(_direction(np.full(steps, alphas[2]), beta)) > 0.4  # decided on the ridge line
        grid = pos.reshape(nc, steps, 3)
        run = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(grid[2], axis=0), axis=1))])
        huv = np.stack([np.repeat(np.linspace(0, 1, nc), steps), np.tile(run * 1.6, nc)], axis=1)
        quads = []
        for j in range(steps - 1):
            if ok[j] and ok[j + 1]:
                for c in range(nc - 1):
                    quads.append((c * steps + j, (c + 1) * steps + j, (c + 1) * steps + j + 1, c * steps + j + 1))
        if not quads:
            continue
        b.add(pos, huv, quads=quads)
        # Hanging end: from the last ridge point, first along the scalp, then down and in to the neck.
        last = max(j for j in range(steps) if ok[j])
        ridge = grid[2]
        t0 = _unit(ridge[last] - ridge[last - 1])
        length = 0.25 + 0.45 * np.cos(alphas[2]) ** 3
        path = [ridge[last] - t0 * 0.03]
        t = t0
        for _ in range(3):
            t = _unit(t + np.array([0.0, -0.7, 0.0]))
            path.append(path[-1] + t * length / 3)
        tp, tq, tt, tc, tw = _tube(path, 0.052, sides=5, taper=0.8)
        b.add(tp, np.stack([tc[:, 1], (run[last] + tc[:, 0] * length) * 1.6], axis=1), quads=tq, tris=tt, weld=tw)
    return b.part(name, head, 'plait')


# Locks: (share of the locks kept, points of the path used, sides, thickness) for each level of detail.
LOCK_LEVELS = [(1.0, (0, 1, 2, 3, 4, 5, 6), 5, 1.0), (0.5, (0, 2, 4, 6), 3, 1.45), (0.29, (0, 3, 6), 3, 1.9), (0.17, (0, 3, 6), 3, 2.3)]


def build_locks(head, name, seed=7):
    """Short locks. Each one leaves the scalp, lies on the head and falls the way gravity takes it:
    away from the crown, down the sides and the back; those of the forehead are swept to the temples.
    Lower levels of detail are fewer, thicker locks with fewer sides (built, not decimated)."""
    rng = np.random.default_rng(seed)
    b = Builder()
    n = 152
    golden = np.pi * (3 - np.sqrt(5))
    up = np.array([0.0, 1.0, 0.0])
    segs = 6
    kept = 0
    for i in range(n):
        el = np.arcsin(1 - 1.42 * (i + 0.5) / n)  # from the crown down to 25 deg below the equator
        az = i * golden
        d = np.array([np.cos(el) * np.sin(az), np.sin(el), np.cos(el) * np.cos(az)])
        if head.scalp(d[None, :])[0] < 0.55:
            continue
        noise = rng.normal(size=(segs + 1, 3))
        u = rng.random(4)
        front = max(0.0, d[2]) * max(0.0, 1 - abs(d[0]) * 1.1)
        length = (0.98 - 0.22 * front) * (0.8 + 0.45 * u[0])
        lay = 0.015 + 0.075 * u[1]  # how far above the skull this lock lies
        side = np.sign(d[0]) if abs(d[0]) > 0.12 else (1.0 if u[2] < 0.5 else -1.0)
        radial = _unit(np.array([d[0], 0.0, d[2]]) + 1e-6)
        # The forehead is swept to the temples and backwards, the crown falls backwards: every root is
        # covered by the locks that start in front of it.
        sweep = np.array([1.1 * side, 0.0, -0.9]) * front + np.array([0.0, 0.0, -0.6]) * max(0.0, d[1]) ** 2
        p = head.point(d[None, :], -0.03)[0]
        path = [p]
        t = _unit(d + 0.5 * radial)
        step = length / segs
        for k in range(segs):
            out = _unit(path[-1] - head.centre)
            want = -up + 0.32 * radial + sweep + 0.16 * noise[k]
            if out[1] > -0.2:  # on the skull: along its surface
                want = want - (want @ out) * out
            else:  # past it: hanging, a little outwards
                want = -up + 0.25 * radial + 0.12 * noise[k]
            t = _unit(0.45 * t + _unit(want))
            q = path[-1] + t * step
            rel = q - head.centre
            dist = np.linalg.norm(rel)
            out = rel / dist
            if out[1] > -0.6:  # below that there is no skull to lie on
                keep = float(head.radius(out[None, :])[0]) + lay * (0.35 + 0.65 * (k + 1) / segs)
                if dist < keep:
                    q = head.centre + out * keep
                elif out[1] > -0.15:
                    q = head.centre + out * (keep + 0.35 * (dist - keep))
            path.append(q)
        path = np.array(path)
        radius = 0.05 + 0.016 * u[3]
        along = np.linspace(0, 1, segs + 1)
        profile = (0.8 + 0.2 * smoothstep(0, 0.3, along)) * (1 - 0.3 * smoothstep(0.75, 1.0, along)) * (1 + 0.07 * noise[:, 0])
        v0 = rng.random() * 8
        rank = (kept * 0.61803398875) % 1.0  # evenly spread order in which locks are dropped
        kept += 1
        for level, (share, pick, sides, thick) in enumerate(LOCK_LEVELS):
            if rank >= share:
                continue
            pick = list(pick)
            tp, tq, tt, tc, tw = _tube(path[pick], radius * thick * profile[pick], sides=sides, taper=1.0)
            b.add(tp, np.stack([tc[:, 1], v0 + tc[:, 0] * length * 1.5], axis=1), quads=tq, tris=tt, weld=tw, level=level)
    return b.part(name, head, 'lock')


def _volume(b, centre, radii, nu, nv, thickness, axis=None):
    """A curl volume: an ellipsoid core, extruded outwards by the runtime."""
    pos, quads, weld, ext = [], [], [], []
    for j in range(nv + 1):
        th = np.pi * j / nv
        for i in range(nu + 1):
            ph = 2 * np.pi * i / nu
            n = np.array([np.sin(th) * np.cos(ph), np.cos(th), np.sin(th) * np.sin(ph)])
            pos.append(centre + radii * n)
            ext.append(_unit(n / radii) * thickness)
            weld.append(0 if j == 0 else (nv * nu if j == nv else j * nu + (i % nu)))
    for j in range(nv):
        for i in range(nu):
            a = j * (nu + 1) + i
            quads.append((a, a + 1, a + nu + 2, a + nu + 1))
    pos = np.array(pos)
    b.add(pos, np.zeros((len(pos), 2)), quads=quads, weld=np.unique(weld, return_inverse=True)[1], ext=np.array(ext))


def _gather(head, beta):
    d = _direction(np.array([0.0]), np.array([np.radians(beta)]))
    return d[0], head.point(d)[0]


def build_bun(head, name):
    """A curly bun (a puff) where the hair is gathered."""
    g, p = _gather(head, 152)
    b = Builder()
    _volume(b, p + g * 0.26, np.array([0.30, 0.27, 0.27]), 12, 6, 0.24)
    part = b.part(name, head, 'curl', lag=False)
    part.hair.update({'curl': 0.25, 'layers': [5, 3, 2, 1], 'hmax': [1.0, 0.9, 0.5, 0.25]})
    part.budget = [144, 96, 60, 40]
    return part


def build_tail(head, name):
    """A curly ponytail: a volume swept from the gathering point backwards, then down the nape."""
    g, p = _gather(head, 146)
    b = Builder()
    n, sides = 7, 8
    path = [p + g * 0.04]
    t = _unit(g + np.array([0.0, 0.1, -0.3]))
    for k in range(n - 1):
        t = _unit(t + np.array([0.0, -0.85, 0.12 if k > 1 else 0.0]))
        path.append(path[-1] + t * (0.22 if k == 0 else 0.3))
    path = np.array(path)
    core = np.array([0.09, 0.15, 0.22, 0.26, 0.27, 0.25, 0.18])
    tp, tq, tt, tc, tw = _tube(path, core, sides=sides, taper=1.0)
    centre_of = np.concatenate([np.repeat(np.arange(n), sides + 1), [n - 1]])
    ext = _unit(tp - path[centre_of]) * (0.09 + 0.13 * np.sin(np.pi * np.clip(tc[:, 0] * 1.05, 0, 1)) ** 0.7)[:, None]
    ext[-1] = _unit(path[-1] - path[-2]) * 0.07
    b.add(tp, np.zeros((len(tp), 2)), quads=tq, tris=tt, weld=tw, ext=ext)
    part = b.part(name, head, 'curl')
    part.hair.update({'curl': 0.2, 'layers': [5, 3, 2, 1], 'hmax': [1.0, 0.9, 0.5, 0.25]})
    part.budget = [104, 80, 56, 40]
    return part


def build(skin, rig, ref, cat, plist, scalp):
    """Appends the hair parts of a category to plist. -> {look.hair value: [part names]}."""
    head = Head(rig, ref, scalp)
    sc = Scalp(skin, ref)
    e = sc.edge_dist
    budget = [len(sc.tris), 250, 130, 90]

    def add(part):
        plist.append(part)
        return part.name

    if cat == 'F':
        crop = add(_shell_part('hair_crop', sc, head, 0.13 * (0.3 + 0.7 * smoothstep(0, 0.25, e)), 0.25, 'curl_scalp', 0.55,
                               [5, 3, 1, 1], budget))
        afro = add(_shell_part('hair_afro', sc, head, None, 0, 'curl_scalp', 0.1, [8, 4, 3, 2], budget,
                               ext=_round_ext(sc, head, 0.5, 0.55, 0.94)))
        g, _ = _gather(head, 150)
        huv, tris, sel = _flow_uv(sc, head, g, 4, 0.4)
        slick = add(_shell_part('hair_slick', sc, head, 0.045 * (0.25 + 0.75 * smoothstep(0, 0.2, e)), 0.2, 'strand_scalp', 0.0,
                                [2, 1, 1, 1], budget, hmax=(1.0, 0.6, 0.6, 0.6), sel=sel, huv=(huv, tris)))
        braids = add(build_braids(head, 'hair_braids'))
        bun = add(build_bun(head, 'hair_bun'))
        tail = add(build_tail(head, 'hair_tail'))
        return {'braids': [braids], 'ponytail': [slick, tail], 'bun': [slick, bun], 'afro': [afro], 'short': [crop],
                'shaved': [], 'locks': [braids], 'fade': [crop]}

    fade_y = smoothstep(head.centre[1] - 0.25, head.top - 0.75, sc.pos[:, 1])
    crop = add(_shell_part('hair_crop', sc, head, 0.05 * (0.4 + 0.6 * smoothstep(0, 0.15, e)), 0.1, 'curl_scalp', 0.65,
                           [4, 2, 1, 0], budget))
    fade = add(_shell_part('hair_fade', sc, head, 0.115 * fade_y * (0.4 + 0.6 * smoothstep(0, 0.2, e)), 0.2, 'curl_scalp', 0.6,
                           [5, 2, 1, 0], budget))
    afro = add(_shell_part('hair_afro', sc, head, None, 0, 'curl_scalp', 0.2, [7, 4, 2, 2], budget,
                           ext=_round_ext(sc, head, 0.36, 0.45, 0.8)))
    locks = add(build_locks(head, 'hair_locks'))
    return {'short': [crop], 'afro': [afro], 'locks': [locks], 'fade': [fade], 'shaved': [],
            'braids': [locks], 'bun': [crop], 'ponytail': [crop]}
