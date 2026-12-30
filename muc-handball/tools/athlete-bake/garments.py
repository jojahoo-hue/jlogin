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
        pieces['socks'] = cage
        self.cages = pieces

        # Subdivision stencils (cage vertex -> fine vertex), one level.
        self.fine = {}
        for name, cage in pieces.items():
            rows, fq, _ = meshops.catmull_clark(len(cage.verts), cage.quads)
            st = meshops.Stencil.identity(np.arange(len(cage.verts))).compose(rows)
            self.fine[name] = (st, fq)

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
            p[m] -= h[m][:, None] * reg.neck_normal[None, :]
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
        return p

    def _piece(self, name, reg):
        """-> fine positions (dm), fine quads, per-vertex info dict."""
        cage = self.cages[name]
        o = self.outfit
        st, fq = self.fine[name]
        cp = self._cage_positions(name, reg)
        p = st.apply(cp)
        tris, _ = meshops.triangulate(fq)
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
            p_torso = (p + n * 0.085) * (1 - g)[:, None] + drape(p, 1 - armf, reg, o) * g[:, None]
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
            info.update(leg=legf, s_leg=sl)
        else:
            sl = np.where(p[:, 0] > 0, rg.chain_param(p, *reg.leg_axis['l']), rg.chain_param(p, *reg.leg_axis['r']))
            one = np.ones(len(p))
            direction = np.where((p[:, 0] > 0)[:, None], _limb_radial(n, sl, reg.leg_axis['l'], one), _limb_radial(n, sl, reg.leg_axis['r'], one))
            p = p + direction * 0.03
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
                for f in range(len(fq)):
                    vs = fq[f]
                    corner_uv[f, :, 0] = r[0] + (r[2] - r[0]) * _unwrap(_unwrap_leg(th[vs]))
                    corner_uv[f, :, 1] = r[1] + (r[3] - r[1]) * np.clip(v[vs], 0, 1)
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
                self.guides = {'neck': []}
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
            all_weld.append(vsrc + weld_offset)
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
            all_wx.append(helpers.expand(w, p[vsrc], reg, cloth))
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
