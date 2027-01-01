"""Handball kit built as real geometry over the body.

Every garment starts from faces of the MakeHuman `helper-tights` shell (a close-fitting suit that
follows every morph), is cut along clean hems, subdivided once, then pushed away from the body so that
it hangs: loose jersey below the chest, flared sleeves and shorts. Skin weights come from the body
surface underneath, so cloth and skin move together."""

import numpy as np

import helpers
import mh
import meshops
import regions as rg
from rig import BONE_NAMES
from parts import Part

# Local rectangles (u0, v0, u1, v1) inside the "misc" tile of the kit atlas.
MISC_RECTS = {
    'shorts': (0.02, 0.02, 0.98, 0.47),
    'sleeve': (0.02, 0.52, 0.48, 0.98),
    'sock': (0.52, 0.52, 0.73, 0.98),
    'shoe': (0.76, 0.52, 0.98, 0.98),
}
ZONE_FRONT, ZONE_BACK, ZONE_MISC = 0, 1, 2
COLLAR_V = 0.985  # row of a jersey panel that holds the neckline
HEM_RETURN_DEPTH = 0.15  # dm: how far inside the thigh the lining ends
HEM_RETURN_UP = 0.32  # dm: how far above the hem the lining of a shorts leg meets the thigh
JERSEY_THIGH_RELEASE = 0.5  # share of the thigh weights of the jersey given back to the pelvis
PIECES = ('jersey', 'shorts', 'socks', 'shoes')


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


class Outfit:
    """Cut parameters of one outfit."""

    def __init__(self, name, cat):
        self.name = name
        gk = name == 'gk'
        self.sleeve_hem = rg.SLEEVE_LONG if gk else rg.SLEEVE_SHORT
        self.leg_hem = rg.TROUSERS_HEM if gk else (rg.SHORTS_HEM_F if cat == 'F' else rg.SHORTS_HEM_M)
        self.long = gk
        # Jersey: room at the chest and at the hem (dm), and how fast the cloth may come back
        # towards the body below its widest point (0 = hangs straight down).
        self.ease_top = 0.10
        self.ease_hem = 0.42 if cat == 'F' else 0.46
        self.slope = 0.30 if cat == 'F' else 0.16


def _radial(n, axis, k):
    """Directions n with their component along `axis` removed (strength k per vertex): a garment
    pushed that way keeps its hem in one plane."""
    a = axis / np.linalg.norm(axis)
    r = n - (n @ a)[:, None] * a[None, :]
    ln = np.linalg.norm(r, axis=1)
    ln[ln < 1e-9] = 1
    r /= ln[:, None]
    return n + (r - n) * k[:, None]


def _limb_radial(n, s, axis3, k):
    """Radial directions around a two-segment limb (upper segment for s <= 1, lower beyond)."""
    a, b, c = axis3
    upper = _radial(n, b - a, k)
    lower = _radial(n, c - b, k)
    t = smoothstep(0.85, 1.15, s)[:, None]
    d = upper * (1 - t) + lower * t
    ln = np.linalg.norm(d, axis=1)
    ln[ln < 1e-9] = 1
    return d / ln[:, None]


def drape(p, torso, reg, outfit):
    """Jersey body: the cloth follows the torso down to its widest point, then hangs.

    Works in cylindrical coordinates around a vertical axis through the chest: the body radius is
    sampled on a (height, angle) grid, then swept downwards so that the cloth radius only shrinks
    slowly. Returns the draped positions of all points (meaningful for torso points only)."""
    zc = reg.spine3[2]
    y_top = reg.chest_y + 0.5
    y_hem = reg.jersey_hem_y
    nb, ny = 48, 28
    x, y, z = p[:, 0], p[:, 1], p[:, 2] - zc
    r = np.hypot(x, z)
    th = np.arctan2(x, z)
    sel = (torso > 0.5) & (y < y_top + 0.5)
    gy = np.linspace(y_top, y_hem, ny)
    dy = (y_top - y_hem) / (ny - 1)
    gt = -np.pi + (np.arange(nb) + 0.5) * (2 * np.pi / nb)
    dth = np.angle(np.exp(1j * (gt[:, None] - th[sel][None, :])))
    wt = np.exp(-0.5 * (dth / (2 * np.pi / nb * 0.9)) ** 2)  # (nb, n)
    wy = np.exp(-0.5 * ((gy[:, None] - y[sel][None, :]) / (dy * 0.9)) ** 2)  # (ny, n)
    num = np.einsum('jn,bn,n->jb', wy, wt, r[sel])
    den = np.einsum('jn,bn->jb', wy, wt)
    rb = num / np.maximum(den, 1e-12)
    ease = outfit.ease_top + (outfit.ease_hem - outfit.ease_top) * (y_top - gy) / (y_top - y_hem)
    cloth = np.zeros_like(rb)
    cloth[0] = rb[0] + ease[0]
    for j in range(1, ny):
        cloth[j] = np.maximum(rb[j] + ease[j], cloth[j - 1] - outfit.slope * dy)
    for _ in range(2):
        cloth = (np.roll(cloth, 1, axis=1) + 2 * cloth + np.roll(cloth, -1, axis=1)) / 4
    cloth = np.maximum(cloth, rb + 0.8 * ease[:, None])
    # Bilinear lookup.
    fj = np.clip((y_top - y) / dy, 0, ny - 1 - 1e-6)
    j0 = np.floor(fj).astype(np.int64)
    tj = fj - j0
    fb = (th + np.pi) / (2 * np.pi / nb) - 0.5
    b0 = np.floor(fb).astype(np.int64)
    tb = fb - b0
    b1 = (b0 + 1) % nb
    b0 = b0 % nb
    val = (cloth[j0, b0] * (1 - tb) + cloth[j0, b1] * tb) * (1 - tj) + (cloth[j0 + 1, b0] * (1 - tb) + cloth[j0 + 1, b1] * tb) * tj
    ease_here = outfit.ease_top + (outfit.ease_hem - outfit.ease_top) * np.clip((y_top - y) / (y_top - y_hem), 0, 1)
    rn = np.maximum(val, r + 0.9 * ease_here)
    out = p.copy()
    k = rn / np.maximum(r, 1e-6)
    out[:, 0] = x * k
    out[:, 2] = zc + z * k
    return out


class Cage:
    """The tights helper restricted to one garment piece, with the rules that cut its hems."""

    def __init__(self, quads, verts):
        self.verts = verts  # base vertex ids used by the piece
        self.local = {int(v): i for i, v in enumerate(verts)}
        self.quads = np.vectorize(self.local.get)(quads)
        self.snaps = []  # (kind, vertex mask, args)


def _smooth_field(f, quads, iterations):
    """A per-vertex field averaged over the edges of a quad mesh, `iterations` times."""
    e = np.concatenate([np.stack([quads[:, i], quads[:, (i + 1) % 4]], axis=1) for i in range(4)])
    e = np.unique(np.sort(e, axis=1), axis=0)
    e = e[e[:, 0] != e[:, 1]]
    a, b = e[:, 0], e[:, 1]
    f = f.copy()
    for _ in range(iterations):
        acc = f.copy()
        cnt = np.ones(len(f))
        np.add.at(acc, a, f[b])
        np.add.at(acc, b, f[a])
        np.add.at(cnt, a, 1)
        np.add.at(cnt, b, 1)
        f = acc / cnt[:, None]
    return f


def _unwrap(u):
    """Angular coordinates (0..1) of the corners of one face, made continuous across the 0/1 seam."""
    uu = u.copy()
    if uu.max() - uu.min() > 0.5:
        uu[uu < 0.5] += 1.0
        if uu.mean() > 1.0:
            uu -= 1.0
    return np.clip(uu, 0.0, 1.0)


def _unwrap_leg(u):
    """Same for the leg coordinates of the shorts: each leg owns half of the turn and its seam runs
    down the inside of the leg, where the corners of a face must stay on one side."""
    uu = u.copy()
    if uu.max() - uu.min() > 0.25 and (uu.min() >= 0.5 or uu.max() <= 0.5):
        base = 0.5 if uu.min() >= 0.5 else 0.0
        uu[uu < base + 0.25] += 0.5
        uu = np.clip(uu, base, base + 0.5)
    return uu


def _select(quads, inside):
    """Faces with at least one vertex inside (the other vertices are snapped onto the hem)."""
    return quads[inside[quads].any(axis=1)]


class Kit:
    def __init__(self, src, rig, reg, cat, outfit_name, shoe_part):
        self.src = src
        self.rig = rig
        self.cat = cat
        self.outfit = Outfit(outfit_name, cat)
        self.ref_reg = reg
        self.shoe_part = shoe_part
        quads, _ = src.group_faces('helper-tights')
        self.t_quads = quads
        self._build(reg)

    # ---- membership on the reference shape -------------------------------------------------
    def _fields(self, reg, base):
        arm = {s: reg.arm_w[s] > 0.5 for s in 'lr'}
        leg = {s: reg.leg_w[s] > 0.5 for s in 'lr'}
        return arm, leg

    def _build(self, reg):
        o = self.outfit
        base = reg.base
        arm, leg = self._fields(reg, base)
        any_arm = arm['l'] | arm['r']
        any_leg = leg['l'] | leg['r']
        y = base[:, 1]
        pieces = {}

        # Jersey.
        inside = (reg.neck_height(base) <= 0)
        inside &= np.where(any_arm, True, y >= reg.jersey_hem_y)
        for s in 'lr':
            inside &= ~(arm[s] & (reg.s_arm[s] > o.sleeve_hem))
        quads = _select(self.t_quads, inside)
        cage = Cage(quads, np.unique(quads))
        v = cage.verts
        cage.out_neck = reg.neck_height(base)[v] > 0
        # Each vertex above the neckline is brought back along its edges to the vertices below it:
        # the neckline then lies on the body (moved straight down, it ended inside the shoulders
        # and the collar cut the skin in a ragged line).
        q = cage.quads
        e = np.concatenate([np.stack([q[:, i], q[:, (i + 1) % 4]], axis=1) for i in range(4)])
        e = np.concatenate([e, e[:, ::-1]])
        e = e[cage.out_neck[e[:, 0]] & ~cage.out_neck[e[:, 1]]]
        cage.neck_edges = np.unique(e, axis=0)  # (vertex above, neighbour below)
        cage.out_hem = (~any_arm[v]) & (y[v] < reg.jersey_hem_y)
        cage.out_sleeve = {s: arm[s][v] & (reg.s_arm[s][v] > o.sleeve_hem) for s in 'lr'}
        cage.arm = {s: arm[s][v] for s in 'lr'}
        pieces['jersey'] = cage

        # Shorts or trousers.
        inside = (y <= reg.waist_y) & ~any_arm
        for s in 'lr':
            inside &= ~(leg[s] & (reg.s_leg[s] > o.leg_hem))
        quads = _select(self.t_quads, inside)
        cage = Cage(quads, np.unique(quads))
        v = cage.verts
        cage.out_waist = y[v] > reg.waist_y
        cage.out_leg = {s: leg[s][v] & (reg.s_leg[s][v] > o.leg_hem) for s in 'lr'}
        cage.leg = {s: leg[s][v] for s in 'lr'}
        pieces['shorts'] = cage

        # Socks.
        inside = np.zeros(len(base), dtype=bool)
        for s in 'lr':
            inside |= leg[s] & (reg.s_leg[s] >= rg.SOCK_TOP) & (reg.s_leg[s] <= rg.SOCK_BOTTOM)
        quads = _select(self.t_quads, inside)
        cage = Cage(quads, np.unique(quads))
        v = cage.verts
        cage.out_top = {s: leg[s][v] & (reg.s_leg[s][v] < rg.SOCK_TOP) for s in 'lr'}
        cage.out_bottom = {s: leg[s][v] & (reg.s_leg[s][v] > rg.SOCK_BOTTOM) for s in 'lr'}
        cage.leg = {s: leg[s][v] for s in 'lr'}
        # Vertices snapped onto the top keep the girth of the calf higher up, which is wider: the top
        # would flare like a cup. They take the girth of their neighbours inside the sock instead.
        lq = np.searchsorted(v, quads)
        cage.top_fix = {}
        for s in 'lr':
            fix = []
            for i in np.where(cage.out_top[s])[0]:
                nb = np.unique(lq[(lq == i).any(axis=1)])
                nb = nb[~cage.out_top[s][nb] & ~cage.out_bottom[s][nb]]
                if len(nb):
                    fix.append((int(i), nb))
            cage.top_fix[s] = fix
        pieces['socks'] = cage
        self.cages = pieces

        # Subdivision stencils (cage vertex -> fine vertex), one level.
        self.fine = {}
        for name, cage in pieces.items():
            rows, fq, _ = meshops.catmull_clark(len(cage.verts), cage.quads)
            st = meshops.Stencil.identity(np.arange(len(cage.verts))).compose(rows)
            self.fine[name] = (st, fq)

        # Hem return of the shorts: a ring of faces from each leg hem in to the thigh. The opening of
        # a leg then never shows a hollow tube when the knee comes up (it does in every sport pose).
        self.hem_return = None
        if not o.long:
            st, fq = self.fine['shorts']
            cage = pieces['shorts']
            at_hem = st.apply((cage.out_leg['l'] | cage.out_leg['r']).astype(float)) > 0.999
            e = np.concatenate([np.stack([fq[:, i], fq[:, (i + 1) % 4]], axis=1) for i in range(4)])
            _, inv, counts = np.unique(np.sort(e, axis=1), axis=0, return_inverse=True, return_counts=True)
            be = e[counts[inv.reshape(-1)] == 1]
            be = be[at_hem[be].all(axis=1)]
            ring = np.unique(be)
            n0 = len(st.idx)
            # The inner edge sits on the thigh a few centimetres above the hem (like a lining that
            # goes up inside the leg): each hem vertex is paired with the surface vertex nearest to
            # that place on the reference shape.
            surface = st.apply(self._cage_positions('shorts', reg))
            src = np.zeros(len(ring), dtype=np.int64)
            for s, sign in (('l', 1), ('r', -1)):
                a, b, _c = reg.leg_axis[s]
                up = (a - b) / np.linalg.norm(a - b)
                mine = np.where(surface[ring, 0] * sign > 0)[0]
                cand = np.where((surface[:, 0] * sign > 0) & ~at_hem)[0]
                target = surface[ring[mine]] + up[None, :] * HEM_RETURN_UP
                src[mine] = cand[np.linalg.norm(surface[cand][None, :, :] - target[:, None, :], axis=2).argmin(axis=1)]
            new = {int(v): n0 + k for k, v in enumerate(ring)}
            quads = np.array([[b, a, new[int(a)], new[int(b)]] for a, b in be], dtype=np.int64)
            st = meshops.Stencil(np.concatenate([st.idx, st.idx[src]]), np.concatenate([st.w, st.w[src]]))
            self.fine['shorts'] = (st, np.concatenate([fq, quads]))
            self.hem_return = (n0, src, len(quads))

    # ---- evaluation on any shape ------------------------------------------------------------
    @staticmethod
    def _snap_chain(p, mask, a, b, c, hem):
        """Moves the masked points along the limb so that their limb coordinate equals `hem`."""
        if not mask.any():
            return
        if hem <= 1:
            ab = b - a
            t = ((p[mask] - a) @ ab) / (ab @ ab)
            p[mask] -= (t - hem)[:, None] * ab[None, :]
        else:
            bc = c - b
            t = ((p[mask] - b) @ bc) / (bc @ bc)
            p[mask] -= (t - (hem - 1))[:, None] * bc[None, :]

    def _cage_positions(self, name, reg):
        cage = self.cages[name]
        o = self.outfit
        p = reg.base[cage.verts].copy()
        if name == 'jersey':
            h = (p - reg.neck_point) @ reg.neck_normal
            m = cage.out_neck
            flat = p[m] - h[m][:, None] * reg.neck_normal[None, :]
            up, down = cage.neck_edges[:, 0], cage.neck_edges[:, 1]
            t = np.clip(-h[down] / np.maximum(h[up] - h[down], 1e-6), 0, 1)
            cut = p[down] + t[:, None] * (p[up] - p[down])
            acc = np.zeros_like(p)
            cnt = np.zeros(len(p))
            np.add.at(acc, up, cut)
            np.add.at(cnt, up, 1)
            p[m] = flat
            has = cnt > 0
            p[has] = acc[has] / cnt[has][:, None]
            p[cage.out_hem, 1] = reg.jersey_hem_y
            for s in 'lr':
                self._snap_chain(p, cage.out_sleeve[s], *reg.arm_axis[s], o.sleeve_hem)
        elif name == 'shorts':
            p[cage.out_waist, 1] = reg.waist_y
            for s in 'lr':
                self._snap_chain(p, cage.out_leg[s], *reg.leg_axis[s], o.leg_hem)
        else:
            for s in 'lr':
                self._snap_chain(p, cage.out_top[s], *reg.leg_axis[s], rg.SOCK_TOP)
                self._snap_chain(p, cage.out_bottom[s], *reg.leg_axis[s], rg.SOCK_BOTTOM)
                _a, b, c = reg.leg_axis[s]
                ax = (c - b) / np.linalg.norm(c - b)
                for i, nb in cage.top_fix[s]:
                    rad = p[i] - b - ((p[i] - b) @ ax) * ax
                    rn = p[nb] - b - ((p[nb] - b) @ ax)[:, None] * ax[None, :]
                    p[i] -= rad * (1 - 1.03 * np.linalg.norm(rn, axis=1).mean() / np.linalg.norm(rad))
        return p

    def _piece(self, name, reg):
        """-> fine positions (dm), fine quads, per-vertex info dict."""
        cage = self.cages[name]
        o = self.outfit
        st, fq = self.fine[name]
        cp = self._cage_positions(name, reg)
        p = st.apply(cp)
        # Normals of the garment itself (the lining of the shorts would bend those of the hem).
        own = fq[:len(fq) - self.hem_return[2]] if name == 'shorts' and self.hem_return is not None else fq
        tris, _ = meshops.triangulate(own)
        n = meshops.vertex_normals(p, tris)
        info = {}
        if name == 'jersey':
            arm_l = st.apply(cage.arm['l'].astype(float))
            arm_r = st.apply(cage.arm['r'].astype(float))
            sa = np.where(p[:, 0] > 0, rg.chain_param(p, *reg.arm_axis['l']), rg.chain_param(p, *reg.arm_axis['r']))
            armf = np.maximum(arm_l, arm_r)
            k = smoothstep(0.25, 0.75, armf)
            # Torso: follows the body above the chest, drapes below.
            g = 1 - smoothstep(reg.chest_y, reg.chest_y + 0.5, p[:, 1])
            # Around the neckline the cloth stands off along smoothed normals (those of the faces of
            # the edge differ from one to the next, and the collar would wave) and a little further:
            # a ribbed collar does not cling, and the skin never comes through its edge.
            kn = 1 - smoothstep(0.0, 0.8, -reg.neck_height(p))
            n_off = n * (1 - kn)[:, None] + _smooth_field(n, fq, 8) * kn[:, None]
            n_off /= np.maximum(np.linalg.norm(n_off, axis=1), 1e-9)[:, None]
            p_torso = (p + n_off * (0.085 + 0.045 * kn)[:, None]) * (1 - g)[:, None] + drape(p, 1 - armf, reg, o) * g[:, None]
            # Sleeves: pushed away from the arm axis, so that the cuff stays in one plane.
            if o.long:
                d_arm = 0.10 + 0.09 * smoothstep(0.1, 0.6, sa) - 0.10 * smoothstep(1.5, o.sleeve_hem, sa)
            else:
                d_arm = 0.085 + 0.065 * smoothstep(0.08, 0.26, sa)
            side = np.where(p[:, 0] > 0, 0, 1)
            dir_arm = np.where((side == 0)[:, None],
                               _limb_radial(n, sa, reg.arm_axis['l'], smoothstep(0.1, 0.35, sa)),
                               _limb_radial(n, sa, reg.arm_axis['r'], smoothstep(0.1, 0.35, sa)))
            p_arm = p + dir_arm * d_arm[:, None]
            p = p_torso * (1 - k)[:, None] + p_arm * k[:, None]
            info.update(arm=armf, s_arm=sa)
        elif name == 'shorts':
            leg_l = st.apply(cage.leg['l'].astype(float))
            leg_r = st.apply(cage.leg['r'].astype(float))
            sl = np.where(p[:, 0] > 0, rg.chain_param(p, *reg.leg_axis['l']), rg.chain_param(p, *reg.leg_axis['r']))
            legf = np.maximum(leg_l, leg_r)
            surface = p.copy()
            if o.long:
                d = 0.10 + 0.23 * smoothstep(0.0, 0.6, sl) - 0.13 * smoothstep(1.35, o.leg_hem, sl)
            else:
                d = 0.10 + 0.28 * smoothstep(0.0, o.leg_hem, sl)
            # Inner thighs: less room, and never across the mid plane.
            inner = np.clip(-np.sign(p[:, 0]) * n[:, 0], 0, 1) * legf
            d = d * (1 - 0.55 * inner)
            side = np.sign(p[:, 0])
            kk = smoothstep(0.05, 0.3, sl) * legf
            direction = np.where((p[:, 0] > 0)[:, None], _limb_radial(n, sl, reg.leg_axis['l'], kk), _limb_radial(n, sl, reg.leg_axis['r'], kk))
            p = p + direction * d[:, None]
            cross = (side != 0) & (np.sign(p[:, 0]) != side) & (legf > 0.5)
            p[cross, 0] = side[cross] * 0.01
            if self.hem_return is not None:
                n0, src, _nq = self.hem_return
                # The inner edge ends well inside the thigh: the lining crosses the skin at a clear angle
                # (just under the skin, the two nearly parallel surfaces cut each other in a ragged line
                # as soon as the leg moved).
                p[n0:] = surface[src] - n[src] * HEM_RETURN_DEPTH
            info.update(leg=legf, s_leg=sl)
        else:
            sl = np.where(p[:, 0] > 0, rg.chain_param(p, *reg.leg_axis['l']), rg.chain_param(p, *reg.leg_axis['r']))
            one = np.ones(len(p))
            direction = np.where((p[:, 0] > 0)[:, None], _limb_radial(n, sl, reg.leg_axis['l'], one), _limb_radial(n, sl, reg.leg_axis['r'], one))
            # The top of a sock grips the calf: no ring standing off the leg.
            p = p + direction * (0.02 + 0.01 * smoothstep(rg.SOCK_TOP, rg.SOCK_TOP + 0.08, sl))[:, None]
            info.update(s_leg=sl)
        return p, fq, info

    # ---- assembling the part ----------------------------------------------------------------
    def build_part(self):
        """Builds the kit part (fixed topology, uvs, weights) on the reference shape."""
        reg = self.ref_reg
        rigw = self.rig.weights
        all_tris, all_group, all_uv, all_zone, all_weld, all_w, all_imp = [], [], [], [], [], [], []
        all_wx = []
        self.layout = []  # (piece, stencil, fine vertex index per part vertex)
        offset = 0
        weld_offset = 0
        zc = reg.spine3[2]
        for gi, name in enumerate(('jersey', 'shorts', 'socks')):
            st, fq = self.fine[name]
            cage = self.cages[name]
            p, _, info = self._piece(name, reg)
            fc = p[fq].mean(axis=1)  # face centres
            corner_uv = np.zeros((len(fq), 4, 2))
            corner_zone = np.zeros((len(fq), 4), dtype=np.int64)
            px, py, pz = p[:, 0], p[:, 1], p[:, 2]
            if name == 'jersey':
                top = reg.neck_point[1] + 0.25
                v_all = 0.04 + 0.92 * (py - reg.jersey_hem_y) / (top - reg.jersey_hem_y)
                # Near the neckline the height in the texture is the true distance to the neckline,
                # counted down from one row of the panel (COLLAR_V): the collar is then a level band
                # at the top of the panel, of one width all around the neck and without a step where
                # the front panel meets the back one.
                be = meshops.boundary_edges(fq)
                surf0 = st.apply(self._cage_positions(name, reg))
                be = be[(np.abs(reg.neck_height(surf0[be])) < 0.05).all(axis=1)]
                near = np.where(py > p[be].reshape(-1, 3)[:, 1].min() - 1.3)[0]
                a, ab = p[be[:, 0]], p[be[:, 1]] - p[be[:, 0]]
                rel = p[near][:, None, :] - a[None, :, :]
                t = np.clip((rel * ab[None]).sum(axis=2) / np.maximum((ab * ab).sum(axis=1), 1e-12)[None], 0, 1)
                d_seg = np.linalg.norm(rel - t[..., None] * ab[None], axis=2)
                k = d_seg.argmin(axis=1)
                rows = np.arange(len(near))
                dist = d_seg[rows, k]
                w_n = 1 - smoothstep(0.3, 1.1, dist)
                v_all[near] = w_n * (COLLAR_V - 0.92 * dist / (top - reg.jersey_hem_y)) + (1 - w_n) * v_all[near]
                th_f = np.arctan2(px, pz - zc)  # 0 at the front centre
                th_b = np.arctan2(-px, -(pz - zc))  # 0 at the back centre
                u_f = 0.5 + 0.44 * th_f / (np.pi / 2)
                u_b = 0.5 + 0.44 * th_b / (np.pi / 2)
                # Sleeve mapping: angle around the arm axis, coordinate along the arm.
                u_s = np.zeros(len(p))
                for s, sign in (('l', 1), ('r', -1)):
                    a, b, c = reg.arm_axis[s]
                    axis = (b - a) / np.linalg.norm(b - a)
                    m = (px * sign) > 0
                    rel = p[m] - a
                    rad = rel - (rel @ axis)[:, None] * axis[None, :]
                    up = np.array([0.0, 1.0, 0.0]) - axis[1] * axis
                    up /= np.linalg.norm(up)
                    fw = np.cross(axis, up) * sign
                    u_s[m] = np.arctan2(rad @ fw, rad @ up) / (2 * np.pi) + 0.5
                v_s = np.clip(info['s_arm'] / self.outfit.sleeve_hem, -0.1, 1.0)
                f_arm = info['arm'][fq].mean(axis=1)
                f_sa = info['s_arm'][fq].mean(axis=1)
                f_front = np.abs(np.arctan2(fc[:, 0], fc[:, 2] - zc)) <= np.pi / 2
                is_sleeve = (f_arm > 0.5) & (f_sa > 0.10)
                r = MISC_RECTS['sleeve']
                for f in range(len(fq)):
                    vs = fq[f]
                    if is_sleeve[f]:
                        corner_uv[f, :, 0] = r[0] + (r[2] - r[0]) * _unwrap(u_s[vs])
                        corner_uv[f, :, 1] = r[3] - (r[3] - r[1]) * (0.1 + v_s[vs]) / 1.1
                        corner_zone[f] = ZONE_MISC
                    elif f_front[f]:
                        corner_uv[f, :, 0] = u_f[vs]
                        corner_uv[f, :, 1] = v_all[vs]
                        corner_zone[f] = ZONE_FRONT
                    else:
                        corner_uv[f, :, 0] = u_b[vs]
                        corner_uv[f, :, 1] = v_all[vs]
                        corner_zone[f] = ZONE_BACK
            elif name == 'shorts':
                r = MISC_RECTS['shorts']
                zl = (reg.leg_axis['l'][0][2] + reg.leg_axis['r'][0][2]) / 2  # the stripes follow the hip joints
                th = np.arctan2(px, pz - zl) / (2 * np.pi) + 0.5  # front centre 0.5, seam at the back
                # Below the crotch the angle is taken around each leg (outside of the leg at a quarter
                # and three quarters of the turn, like the hips): no stripe down the inside of a leg.
                crotch = py[np.abs(px) < 0.06].min()
                th_leg = th.copy()
                for s, sign in (('l', 1), ('r', -1)):
                    a, b, _c = reg.leg_axis[s]
                    axis = (b - a) / np.linalg.norm(b - a)
                    m = (px * sign) > 0
                    rel = p[m] - a
                    rad = rel - (rel @ axis)[:, None] * axis[None, :]
                    alpha = np.arctan2(-rad[:, 2], rad[:, 0] * sign)  # 0 outside, positive towards the back
                    th_leg[m] = 0.5 + sign * (0.25 + alpha / (4 * np.pi))
                blend = smoothstep(crotch - 0.05, crotch + 0.45, py)
                th = th_leg * (1 - blend) + th * blend
                lo = min(py.min(), reg.knee_y) if self.outfit.long else py.min()
                v = (py - lo) / (reg.waist_y - lo)
                if self.hem_return is not None:
                    # The lowest rows of the texture are the dark lining seen inside a leg.
                    v = 0.06 + 0.94 * np.clip(v, 0, 1)
                for f in range(len(fq)):
                    vs = fq[f]
                    corner_uv[f, :, 0] = r[0] + (r[2] - r[0]) * _unwrap(_unwrap_leg(th[vs]))
                    corner_uv[f, :, 1] = r[1] + (r[3] - r[1]) * np.clip(v[vs], 0, 1)
                if self.hem_return is not None:
                    corner_uv[len(fq) - self.hem_return[2]:, :, 1] = r[1]  # the hem return is all lining
                corner_zone[:] = ZONE_MISC
            else:
                r = MISC_RECTS['sock']
                u = np.zeros(len(p))
                for s, sign in (('l', 1), ('r', -1)):
                    a, b, c = reg.leg_axis[s]
                    axis = (c - b) / np.linalg.norm(c - b)
                    m = (px * sign) > 0
                    rel = p[m] - b
                    rad = rel - (rel @ axis)[:, None] * axis[None, :]
                    u[m] = np.arctan2(rad[:, 0] * sign, rad[:, 2]) / (2 * np.pi) + 0.5  # front centre 0.5, seam at the back
                v = (info['s_leg'] - rg.SOCK_TOP) / (rg.SOCK_BOTTOM - rg.SOCK_TOP)
                for f in range(len(fq)):
                    vs = fq[f]
                    corner_uv[f, :, 0] = r[0] + (r[2] - r[0]) * _unwrap(u[vs])
                    corner_uv[f, :, 1] = r[3] - (r[3] - r[1]) * np.clip(v[vs], 0, 1)
                corner_zone[:] = ZONE_MISC
            # Unique (vertex, zone, uv) corners.
            flat_v = fq.reshape(-1)
            flat_uv = corner_uv.reshape(-1, 2)
            flat_zone = corner_zone.reshape(-1)
            q = np.round(flat_uv * 16384).astype(np.int64)
            key = ((flat_v * 4 + flat_zone) << 32) + (q[:, 0] << 16) + q[:, 1]
            uniq, first, inv = np.unique(key, return_index=True, return_inverse=True)
            vsrc = flat_v[first]
            nq = inv.reshape(-1, 4) + offset
            if name == 'jersey':
                # Guides for the kit painter: the neckline in panel coordinates, the panel size in metres.
                edge = np.unique(meshops.boundary_edges(fq).reshape(-1))
                surf = st.apply(self._cage_positions(name, reg))
                at_neck = np.zeros(len(p), dtype=bool)
                at_neck[edge] = np.abs(reg.neck_height(surf[edge])) < 0.05
                sel = at_neck[vsrc]
                zone_first, uv_first = flat_zone[first], flat_uv[first]
                self.guides = {'neck': [], 'collarV': COLLAR_V}
                for z in (ZONE_FRONT, ZONE_BACK):
                    pts = uv_first[sel & (zone_first == z)]
                    pts = pts[np.argsort(pts[:, 0])]
                    self.guides['neck'].append([[round(float(a), 4), round(float(b), 4)] for a, b in pts])
                torso = (info['arm'] < 0.2) & (np.abs(py - reg.chest_y) < 0.4)
                radius = float(np.hypot(px[torso], pz[torso] - zc).mean())
                self.guides['metres'] = [round(np.pi * radius * mh.DM / 0.88, 4), round(float(top - reg.jersey_hem_y) * mh.DM / 0.92, 4)]
            tris, _ = meshops.triangulate(nq, None)
            all_tris.append(tris)
            all_group.append(np.full(len(tris), gi, dtype=np.int64))
            all_uv.append(flat_uv[first])
            all_zone.append(flat_zone[first])
            weld = vsrc + weld_offset
            if name == 'shorts' and self.hem_return is not None:
                # The lining does not share its normals with the outside: the hem is a crisp edge.
                lining = flat_uv[first][:, 1] <= MISC_RECTS['shorts'][1] + 1e-9
                weld = weld + lining * len(st.idx)
                weld_offset += len(st.idx)
            all_weld.append(weld)
            w_cage = rigw[cage.verts]
            w = (w_cage[st.idx[vsrc]] * st.w[vsrc][..., None]).sum(axis=1)
            if name == 'jersey':
                # The hem hangs from the hips: it follows the thighs only in part, or a wide stance
                # would stretch it into a point between the legs.
                pelvis = BONE_NAMES.index('pelvis')
                for bone in ('thigh_l', 'thigh_r'):
                    i = BONE_NAMES.index(bone)
                    moved = w[:, i] * JERSEY_THIGH_RELEASE
                    w[:, i] -= moved
                    w[:, pelvis] += moved
            cloth = name if name in ('jersey', 'shorts') and not self.outfit.long else None
            all_w.append(w)
            wx = helpers.expand(w, p[vsrc], reg, cloth)
            if name == 'shorts' and self.hem_return is not None:
                # The inner edge of the hem return follows the thigh like the skin under it.
                inner = vsrc >= self.hem_return[0]
                wx[inner] = helpers.expand(w[inner], p[vsrc][inner], reg, None)
            all_wx.append(wx)
            all_imp.append(np.full(len(vsrc), 1.0))
            self.layout.append((name, vsrc))
            offset += len(vsrc)
            weld_offset += len(st.idx)
        # Shoes.
        sp = self.shoe_part
        r = MISC_RECTS['shoe']
        all_tris.append(sp.tris + offset)
        all_group.append(np.full(len(sp.tris), 3, dtype=np.int64))
        all_uv.append(np.stack([r[0] + (r[2] - r[0]) * sp.local_uv[:, 0], r[1] + (r[3] - r[1]) * sp.local_uv[:, 1]], axis=1))
        all_zone.append(np.full(sp.nv, ZONE_MISC, dtype=np.int64))
        all_weld.append(sp.weld + weld_offset)
        all_w.append(sp.bone_w)
        all_wx.append(helpers.pad(sp.bone_w))
        all_imp.append(np.full(sp.nv, 1.0))

        part = Part('kit_' + self.outfit.name)
        part.tris = np.concatenate(all_tris)
        part.tri_group = np.concatenate(all_group)
        part.uv = np.concatenate(all_uv)
        part.zone = np.concatenate(all_zone).astype(np.uint8)
        part.weld = np.concatenate(all_weld)
        part.bone_w = np.concatenate(all_w)
        part.bone_wx = np.concatenate(all_wx)
        part.importance = np.concatenate(all_imp)
        part.evaluate = self.evaluate
        return part

    def evaluate(self, base):
        reg = rg.Regions(self.rig, base)
        out = []
        for name, vsrc in self.layout:
            p, _, _ = self._piece(name, reg)
            out.append(p[vsrc])
        out.append(self.shoe_part.evaluate(base))
        return np.concatenate(out)
