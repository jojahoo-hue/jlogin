"""Progressive mesh simplification by half-edge collapses with quadric error metrics.

A collapse removes vertex u by merging it into a neighbour v: the surviving vertices are always a
subset of the original ones, so texture coordinates, skin weights and morph deltas stay valid. Open
borders and borders between triangle groups are only simplified along themselves; texture seams are
respected through the (vertex, uv) corners ("wedges")."""

import heapq

import numpy as np


def _plane_quadric(n, d, w=1.0):
    a, b, c = n
    return (w * a * a, w * a * b, w * a * c, w * a * d, w * b * b, w * b * c, w * b * d, w * c * c, w * c * d, w * d * d)


def _qadd(q1, q2):
    return tuple(x + y for x, y in zip(q1, q2))


def _qerr(q, p):
    x, y, z = p
    return (q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z
            + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9])


def simplify(pos, tris, weld, groups, targets, bone_w=None, importance=None, weight_penalty=0.6, border_weight=30.0):
    """pos (nv,3), tris (T,3) of wedge indices, weld (nv,) canonical ids, groups (T,), targets: triangle
    counts in decreasing order. Returns [(tris, groups)] for each target (wedge indices of the input)."""
    pos = np.asarray(pos, dtype=np.float64)
    uniq, wv = np.unique(weld, return_inverse=True)  # welded vertex of each wedge
    nw = len(uniq)
    first = np.zeros(nw, dtype=np.int64)
    first[wv[::-1]] = np.arange(len(wv))[::-1]
    wp = [tuple(p) for p in pos[first]]
    imp = np.ones(nw) if importance is None else np.asarray(importance, dtype=np.float64)[first]
    bw = None if bone_w is None else np.asarray(bone_w, dtype=np.float64)[first]

    T = len(tris)
    tw = [list(map(int, t)) for t in tris]  # wedges
    tv = [[int(wv[a]) for a in t] for t in tw]  # welded
    grp = [int(g) for g in groups]
    alive = [True] * T
    vt = [set() for _ in range(nw)]
    for t in range(T):
        a, b, c = tv[t]
        if a == b or b == c or a == c:
            alive[t] = False
            continue
        vt[a].add(t); vt[b].add(t); vt[c].add(t)
    n_alive = sum(alive)

    def tri_normal(pa, pb, pc):
        ux, uy, uz = pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]
        vx, vy, vz = pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]
        return (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)

    # Quadrics from the faces.
    Q = [(0.0,) * 10 for _ in range(nw)]
    edge_tris = {}
    for t in range(T):
        if not alive[t]:
            continue
        a, b, c = tv[t]
        n = tri_normal(wp[a], wp[b], wp[c])
        area2 = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) ** 0.5
        if area2 > 1e-20:
            nn = (n[0] / area2, n[1] / area2, n[2] / area2)
            d = -(nn[0] * wp[a][0] + nn[1] * wp[a][1] + nn[2] * wp[a][2])
            q = _plane_quadric(nn, d, area2 * 0.5)
            for v in (a, b, c):
                Q[v] = _qadd(Q[v], q)
        for x, y in ((a, b), (b, c), (c, a)):
            key = (x, y) if x < y else (y, x)
            edge_tris.setdefault(key, []).append(t)
    # Sharp edges: open borders and borders between groups; they get a constraint plane.
    sharp = [set() for _ in range(nw)]
    for (x, y), ts in edge_tris.items():
        is_sharp = len(ts) != 2 or grp[ts[0]] != grp[ts[1]]
        if not is_sharp:
            continue
        sharp[x].add(y); sharp[y].add(x)
        for t in ts:
            a, b, c = tv[t]
            n = tri_normal(wp[a], wp[b], wp[c])
            ex, ey, ez = wp[y][0] - wp[x][0], wp[y][1] - wp[x][1], wp[y][2] - wp[x][2]
            px, py, pz = ey * n[2] - ez * n[1], ez * n[0] - ex * n[2], ex * n[1] - ey * n[0]
            ln = (px * px + py * py + pz * pz) ** 0.5
            el2 = ex * ex + ey * ey + ez * ez
            if ln < 1e-20:
                continue
            pn = (px / ln, py / ln, pz / ln)
            d = -(pn[0] * wp[x][0] + pn[1] * wp[x][1] + pn[2] * wp[x][2])
            q = _plane_quadric(pn, d, border_weight * el2)
            Q[x] = _qadd(Q[x], q)
            Q[y] = _qadd(Q[y], q)
    del edge_tris

    stamp = [0] * nw
    dead = [False] * nw
    heap = []
    counter = [0]

    def cost(u, v):
        e = _qerr(_qadd(Q[u], Q[v]), wp[v])
        if e < 0:
            e = 0.0
        dx, dy, dz = wp[u][0] - wp[v][0], wp[u][1] - wp[v][1], wp[u][2] - wp[v][2]
        l2 = dx * dx + dy * dy + dz * dz
        c = e + 1e-9 * l2
        if bw is not None:
            dwt = bw[u] - bw[v]
            c += weight_penalty * l2 * l2 * float(dwt @ dwt) * 40.0
        return c * imp[u]

    def neighbours(u):
        out = set()
        for t in vt[u]:
            out.update(tv[t])
        out.discard(u)
        return out

    def push(u, v):
        counter[0] += 1
        heapq.heappush(heap, (cost(u, v), counter[0], u, v, stamp[u], stamp[v]))

    for u in range(nw):
        if vt[u]:
            for v in neighbours(u):
                push(u, v)

    def try_collapse(u, v):
        # Sharp-edge rule.
        if sharp[u]:
            if len(sharp[u]) != 2 or v not in sharp[u]:
                return False
        shared = [t for t in vt[u] if v in tv[t]]
        if not shared:
            return False
        # Link condition.
        opp = set()
        for t in shared:
            for x in tv[t]:
                if x != u and x != v:
                    opp.add(x)
        common = neighbours(u) & neighbours(v)
        if common != opp:
            return False
        # Wedge mapping (texture seams).
        wmap = {}
        for t in shared:
            a = tw[t][tv[t].index(u)]
            b = tw[t][tv[t].index(v)]
            if wmap.get(a, b) != b:
                return False
            wmap[a] = b
        rest = [t for t in vt[u] if v not in tv[t]]
        for t in rest:
            if tw[t][tv[t].index(u)] not in wmap:
                return False
        # Flipped or degenerate triangles.
        pu, pv = wp[u], wp[v]
        for t in rest:
            i = tv[t].index(u)
            pa, pb = wp[tv[t][(i + 1) % 3]], wp[tv[t][(i + 2) % 3]]
            n0 = tri_normal(pu, pa, pb)
            n1 = tri_normal(pv, pa, pb)
            d = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]
            l0 = n0[0] * n0[0] + n0[1] * n0[1] + n0[2] * n0[2]
            l1 = n1[0] * n1[0] + n1[1] * n1[1] + n1[2] * n1[2]
            if l1 < 1e-24 or d < 0.2 * (l0 * l1) ** 0.5:
                return False
        # Apply.
        for t in shared:
            alive[t] = False
            for x in tv[t]:
                vt[x].discard(t)
        for t in rest:
            i = tv[t].index(u)
            tw[t][i] = wmap[tw[t][i]]
            tv[t][i] = v
            vt[v].add(t)
        vt[u] = set()
        Q[v] = _qadd(Q[v], Q[u])
        if sharp[u]:
            other = [x for x in sharp[u] if x != v][0]
            sharp[v].discard(u)
            sharp[other].discard(u)
            if other != v:
                sharp[v].add(other)
                sharp[other].add(v)
            sharp[u] = set()
        dead[u] = True
        stamp[v] += 1
        for x in neighbours(v):
            push(v, x)
            push(x, v)
        return len(shared)

    results = []
    targets = list(targets)
    ti = 0

    def snapshot():
        idx = [t for t in range(T) if alive[t]]
        arr = np.asarray([tw[t] for t in idx], dtype=np.int64).reshape(-1, 3)
        g = np.asarray([grp[t] for t in idx], dtype=np.int64)
        order = np.argsort(g, kind='stable')
        return arr[order], g[order]

    while ti < len(targets) and n_alive <= targets[ti]:
        results.append(snapshot()); ti += 1
    while ti < len(targets) and heap:
        c, _, u, v, su, sv = heapq.heappop(heap)
        if dead[u] or dead[v] or stamp[u] != su or stamp[v] != sv:
            continue
        removed = try_collapse(u, v)
        if removed:
            n_alive -= removed
            while ti < len(targets) and n_alive <= targets[ti]:
                results.append(snapshot()); ti += 1
    while ti < len(targets):  # could not go lower
        results.append(snapshot()); ti += 1
    return results
