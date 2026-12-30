"""Canonical skeleton of the motion library and conversion of a CMU clip onto it.

Character space: Y up, the character faces / travels towards +Z, its LEFT side is towards +X
(the same axes as the CMU BVH files, whose artificial T-pose faces +Z).

A pose is, for each joint, the rotation D in character space that takes the joint from the
documented T-pose to its current orientation (bone direction now = D @ bone direction in the
T-pose), plus the position of the hips joint. The hips joint is the midpoint of the two hip
joints (femur heads). Lengths below are metres for the reference body of the game (1.80 m,
js/game/sim/body.js); the library stores positions divided by HIP_HEIGHT.

T-pose of the library: standing straight, legs vertical, feet flat pointing forward, arms
horizontal along +X / -X, palms down, head level. In that pose a knee bends about the X axis
(the foot goes backwards) and an elbow bends about the axis ELBOW_AXIS (the hand goes forwards
and 30 degrees upwards): this is how the CMU skeleton is built, and it is what a human arm does.
"""
import numpy as np
from xform import (normalize, rot_x, shortest_arc, mat_to_quat, quat_to_mat, quat_mul, quat_conj,
                   quat_continuous, quat_slerp, smooth_quats, gaussian_smooth)

UNIT = 0.056444  # CMU skeleton units to metres: (1 / 0.45) inch
SRC_FPS = 120.0  # most subjects; a few were captured at 60 (see clips.py), although every BVH file says 120

ANKLE_H = 0.07
SHIN = 0.43
THIGH = 0.45
HIP_HEIGHT = ANKLE_H + SHIN + THIGH  # 0.95: hips joint height in the T-pose = the library's length unit
LEG = THIGH + SHIN
BALL_H = 0.02   # height of the ball of the foot (toe-base joint) above the floor when the foot is flat
FOOT_VEC = np.array([0.0, BALL_H - ANKLE_H, 0.13])
TOE_LEN = 0.07

# name, parent, offset from the parent joint in the T-pose, bone vector (to the main child or the tip)
_J = [
    ('hips', None, (0, HIP_HEIGHT, 0), (0, 0.09, 0)),
    ('spine', 'hips', (0, 0.09, 0), (0, 0.13, 0)),
    ('chest', 'spine', (0, 0.13, 0), (0, 0.14, 0)),
    ('upperChest', 'chest', (0, 0.14, 0), (0, 0.19, 0)),
    ('neck', 'upperChest', (0, 0.19, 0), (0, 0.10, 0)),
    ('head', 'neck', (0, 0.10, 0), (0, 0.20, 0)),
    ('clavicleL', 'upperChest', (0.03, 0.16, 0), (0.17, 0, 0)),
    ('upperArmL', 'clavicleL', (0.17, 0, 0), (0.30, 0, 0)),
    ('forearmL', 'upperArmL', (0.30, 0, 0), (0.26, 0, 0)),
    ('handL', 'forearmL', (0.26, 0, 0), (0.18, 0, 0)),
    ('clavicleR', 'upperChest', (-0.03, 0.16, 0), (-0.17, 0, 0)),
    ('upperArmR', 'clavicleR', (-0.17, 0, 0), (-0.30, 0, 0)),
    ('forearmR', 'upperArmR', (-0.30, 0, 0), (-0.26, 0, 0)),
    ('handR', 'forearmR', (-0.26, 0, 0), (-0.18, 0, 0)),
    ('thighL', 'hips', (0.10, 0, 0), (0, -THIGH, 0)),
    ('shinL', 'thighL', (0, -THIGH, 0), (0, -SHIN, 0)),
    ('footL', 'shinL', (0, -SHIN, 0), tuple(FOOT_VEC)),
    ('toesL', 'footL', tuple(FOOT_VEC), (0, 0, TOE_LEN)),
    ('thighR', 'hips', (-0.10, 0, 0), (0, -THIGH, 0)),
    ('shinR', 'thighR', (0, -THIGH, 0), (0, -SHIN, 0)),
    ('footR', 'shinR', (0, -SHIN, 0), tuple(FOOT_VEC)),
    ('toesR', 'footR', tuple(FOOT_VEC), (0, 0, TOE_LEN)),
]
NAMES = [j[0] for j in _J]
IDX = {n: i for i, n in enumerate(NAMES)}
PARENT = [(-1 if j[1] is None else IDX[j[1]]) for j in _J]
OFFSET = np.array([j[2] for j in _J], dtype=float)
BONE = np.array([j[3] for j in _J], dtype=float)
NJ = len(NAMES)
MIRROR = [IDX[n[:-1] + ('R' if n[-1] == 'L' else 'L')] if n[-1] in 'LR' and n[:-1] + 'L' in IDX and n[:-1] + 'R' in IDX else i
          for i, n in enumerate(NAMES)]
ELBOW_AXIS = {'L': (0.0, -0.8660254, 0.5), 'R': (0.0, 0.8660254, -0.5)}
KNEE_AXIS = (1.0, 0.0, 0.0)

# canonical joint -> CMU joint whose global rotation drives it
SRC = {
    'hips': 'Hips', 'spine': 'LowerBack', 'chest': 'Spine', 'upperChest': 'Spine1', 'head': 'Head',
    'clavicleL': 'LeftShoulder', 'upperArmL': 'LeftArm', 'forearmL': 'LeftForeArm', 'handL': 'LeftFingerBase',
    'clavicleR': 'RightShoulder', 'upperArmR': 'RightArm', 'forearmR': 'RightForeArm', 'handR': 'RightFingerBase',
    'thighL': 'LeftUpLeg', 'shinL': 'LeftLeg', 'footL': 'LeftFoot', 'toesL': 'LeftToeBase',
    'thighR': 'RightUpLeg', 'shinR': 'RightLeg', 'footR': 'RightFoot', 'toesR': 'RightToeBase',
}
# CMU joint whose offset gives the rest direction of the bone driven by the key
SRC_CHILD = {
    'upperArmL': 'LeftForeArm', 'forearmL': 'LeftHand', 'handL': 'LeftHandIndex1',
    'upperArmR': 'RightForeArm', 'forearmR': 'RightHand', 'handR': 'RightHandIndex1',
    'thighL': 'LeftLeg', 'shinL': 'LeftFoot', 'footL': 'LeftToeBase', 'toesL': 'LeftToeBase_End',
    'thighR': 'RightLeg', 'shinR': 'RightFoot', 'footR': 'RightToeBase', 'toesR': 'RightToeBase_End',
}
# Head reference: the zero pose of the CMU files looks about 16 degrees upwards (see READMEFIRST.txt of the
# BVH conversion); these are the global rotations about X of its T-pose frame for the neck chain.
NECK_REF = {'Neck': -16.0, 'Neck1': 5.0, 'Head': 16.0}


def tpose_refs(b):
    """Global rotation W of each driving CMU joint in the library's T-pose: {canonical name: 3x3}.

    Limb chains: hierarchical smallest rotations that bring each rest bone onto the canonical T-pose
    direction (legs vertical instead of splayed by 20 degrees, feet flat). Trunk: the zero pose.
    """
    W = {}
    for n in ('hips', 'spine', 'chest', 'upperChest', 'clavicleL', 'clavicleR'):
        W[n] = np.eye(3)
    W['head'] = rot_x(NECK_REF['Head'])
    for chain in (('upperArmL', 'forearmL', 'handL'), ('upperArmR', 'forearmR', 'handR'),
                  ('thighL', 'shinL', 'footL', 'toesL'), ('thighR', 'shinR', 'footR', 'toesR')):
        prev = np.eye(3)
        for n in chain:
            z = normalize(np.array(b.offsets[b.index(SRC_CHILD[n])], dtype=float))
            c = normalize(BONE[IDX[n]])
            prev = shortest_arc(prev @ z, c) @ prev
            W[n] = prev
    return W


class Tracks:
    """Canonical tracks of a whole source clip at the source rate, still in the capture's world frame."""
    pass


def convert(b, fps=SRC_FPS, smooth=1.2):
    """BVH clip -> Tracks (frame 0 of the file, the artificial T-pose, is dropped).

    q      (F, NJ, 4) rotations from the T-pose, in the capture's world axes
    root   (F, 3) midpoint of the hip joints, metres
    ankle, knee, ball, toe (F, 2, 3)  [left, right] joint positions, metres
    wrist  (F, 2, 3)
    leg    thigh + shin of the subject, metres;  ankle_h [left, right] ankle height when the foot is flat
    """
    smooth = smooth * fps / SRC_FPS
    fr = b.frames[1:]
    R, P = b.fk(fr)
    P = P * UNIT
    W = tpose_refs(b)
    F = fr.shape[0]
    q = np.zeros((F, NJ, 4))
    for n in NAMES:
        if n == 'neck':
            continue
        G = R[:, b.index(SRC[n])]
        q[:, IDX[n]] = mat_to_quat(G @ W[n].T)
    qa = mat_to_quat(R[:, b.index('Neck')] @ rot_x(NECK_REF['Neck']).T)
    qb = mat_to_quat(R[:, b.index('Neck1')] @ rot_x(NECK_REF['Neck1']).T)
    q[:, IDX['neck']] = quat_slerp(qa, qb, 0.5)
    for j in range(NJ):
        q[:, j] = smooth_quats(quat_continuous(q[:, j]), smooth)
    t = Tracks()
    t.fps = float(fps)
    t.q = q
    pick = lambda l, r: np.stack([P[:, b.index(l)], P[:, b.index(r)]], axis=1)
    hipj = pick('LeftUpLeg', 'RightUpLeg')
    t.root = gaussian_smooth(hipj.mean(axis=1), smooth)
    t.knee = gaussian_smooth(pick('LeftLeg', 'RightLeg'), smooth)
    t.ankle = gaussian_smooth(pick('LeftFoot', 'RightFoot'), smooth)
    t.ball = gaussian_smooth(pick('LeftToeBase', 'RightToeBase'), smooth)
    t.toe = gaussian_smooth(pick('LeftToeBase_End', 'RightToeBase_End'), smooth)
    t.wrist = gaussian_smooth(pick('LeftHand', 'RightHand'), smooth)
    t.head = gaussian_smooth(P[:, b.index('Head')], smooth)
    seg = lambda n: np.linalg.norm(b.offsets[b.index(n)]) * UNIT
    t.leg = 0.5 * (seg('LeftLeg') + seg('LeftFoot') + seg('RightLeg') + seg('RightFoot'))
    t.hip_half = 0.5 * np.linalg.norm(hipj[0, 0] - hipj[0, 1])
    t.ankle_h = estimate_ankle_height(t)
    t.frames = F
    t.foot_fix = calibrate_feet(t)
    return t


def calibrate_feet(t, dead_zone=5.0, limit=60.0):
    """Some subjects' skeletons put the ankle joint so low that the foot bone points upwards when the foot is
    flat on the floor. Measures the pitch of the canonical foot while each foot rests flat and, when it is
    clearly off, re-bases the joint so that a flat foot is the T-pose foot. Returns the corrections in degrees
    {joint: angle} (0 inside the dead zone or when the clip has no resting foot)."""
    fix = {}
    for s, side in enumerate('LR'):
        av = np.linalg.norm(np.gradient(t.ankle[:, s], axis=0), axis=1) * t.fps
        bv = np.linalg.norm(np.gradient(t.ball[:, s], axis=0), axis=1) * t.fps
        sel = (t.ankle[:, s, 1] < t.ankle_h[s] + 0.012) & (av < 0.15) & (bv < 0.15)
        for name, ref in (('foot' + side, FOOT_VEC),):
            j = IDX[name]
            fix[name] = 0.0
            if sel.sum() < 12:
                continue
            d = quat_to_mat(t.q[sel, j]) @ normalize(ref)
            pitch = np.degrees(np.arctan2(d[:, 1], np.hypot(d[:, 0], d[:, 2])))
            want = np.degrees(np.arctan2(ref[1], np.hypot(ref[0], ref[2])))
            delta = float(np.median(pitch) - want)
            if dead_zone < abs(delta) < limit:
                # Rotating about the T-pose lateral axis (+X) by a positive angle brings the toes down.
                t.q[:, j] = quat_mul(t.q[:, j], mat_to_quat(rot_x(delta)))
                fix[name] = round(delta, 1)
    return fix


def mirror_tracks(t):
    """Left/right mirror image of a whole clip (used to turn a left-handed capture into a right-handed one)."""
    m = Tracks()
    m.__dict__.update(t.__dict__)
    q = t.q[:, MIRROR, :].copy()
    q[..., 1] *= -1
    q[..., 2] *= -1
    m.q = q
    flip = np.array([-1.0, 1.0, 1.0])
    for key in ('root', 'head'):
        if hasattr(t, key):
            setattr(m, key, getattr(t, key) * flip)
    for key in ('knee', 'ankle', 'ball', 'toe', 'wrist'):
        setattr(m, key, getattr(t, key)[:, ::-1, :] * flip)
    m.ankle_h = np.asarray(t.ankle_h)[::-1].copy()
    return m


def estimate_ankle_height(t):
    """Ankle height of each foot while it is flat on the floor (per side), from slow and low frames."""
    out = []
    for s in range(2):
        a = t.ankle[:, s]
        v = np.linalg.norm(np.gradient(t.ball[:, s], axis=0), axis=1) * t.fps
        low = a[:, 1] < np.percentile(a[:, 1], 40) + 0.01
        sel = low & (v < 0.3)
        if sel.sum() < 5:
            sel = low
        out.append(float(np.median(a[sel, 1])))
    # Feet of one subject are alike: an estimate far from the other one comes from a foot that never rests.
    if abs(out[0] - out[1]) > 0.03:
        m = min(out)
        out = [m, m]
    return np.array(out)


def fk(q, hips):
    """Canonical forward kinematics. q (F, NJ, 4), hips (F, 3) in metres of the reference body.
    Returns joint positions (F, NJ, 3) and bone tips (F, NJ, 3)."""
    M = quat_to_mat(q)
    F = q.shape[0]
    pos = np.zeros((F, NJ, 3))
    pos[:, 0] = hips
    for j in range(1, NJ):
        p = PARENT[j]
        pos[:, j] = pos[:, p] + M[:, p] @ OFFSET[j]
    tips = pos + np.einsum('fjik,jk->fji', M, BONE)
    return pos, tips


def solve_leg(q, hips, side, ankle_target, knee_hint):
    """Two-bone IK of one canonical leg, in place on q. side 'L' or 'R'.
    The corrections are the smallest rotations from the current thigh and shin orientations, so the
    captured twist is kept. knee_hint (F, 3): any point on the side the knee bends towards."""
    it, ish = IDX['thigh' + side], IDX['shin' + side]
    Mh = quat_to_mat(q[:, 0])
    hip = hips + Mh @ OFFSET[it]
    d = ankle_target - hip
    dist = np.linalg.norm(d, axis=1)
    dist_c = np.clip(dist, 0.2 * LEG, 0.9995 * LEG)
    n = d / np.maximum(dist, 1e-9)[:, None]
    a, bb = THIGH, SHIN
    x = (a * a - bb * bb + dist_c * dist_c) / (2 * dist_c)
    h = np.sqrt(np.maximum(a * a - x * x, 0.0))
    kh = knee_hint - hip
    perp = kh - np.sum(kh * n, axis=1, keepdims=True) * n
    bad = np.linalg.norm(perp, axis=1) < 1e-5
    perp[bad] = np.array([0, 0, 1.0])
    perp = normalize(perp)
    knee = hip + n * x[:, None] + perp * h[:, None]
    ankle = hip + n * dist_c[:, None]
    for idx, new_dir, rest in ((it, knee - hip, BONE[it]), (ish, ankle - knee, BONE[ish])):
        M = quat_to_mat(q[:, idx])
        old = M @ normalize(rest)
        fix = shortest_arc(old, normalize(new_dir))
        q[:, idx] = mat_to_quat(fix @ M)
    return ankle


def level_foot(q, ankle, side, floor_ball=BALL_H, floor_toe=0.012):
    """Pitches the canonical foot and toes up where they would go through the floor. In place on q."""
    jf, jt = IDX['foot' + side], IDX['toes' + side]
    for _ in range(2):
        Mf = quat_to_mat(q[:, jf])
        v = Mf @ BONE[jf]
        L = np.linalg.norm(BONE[jf])
        want_y = np.maximum(v[:, 1], np.minimum(floor_ball - ankle[:, 1], L * 0.98))
        need = want_y > v[:, 1] + 1e-6
        if not np.any(need):
            break
        hor = v.copy(); hor[:, 1] = 0
        hn = np.linalg.norm(hor, axis=1)
        hor = hor / np.maximum(hn, 1e-6)[:, None]
        new = hor * np.sqrt(np.maximum(L * L - want_y ** 2, 0))[:, None]
        new[:, 1] = want_y
        fix = shortest_arc(normalize(v[need]), normalize(new[need]))
        q[need, jf] = mat_to_quat(fix @ Mf[need])
    Mf = quat_to_mat(q[:, jf])
    ball = ankle + Mf @ BONE[jf]
    # Toes: the capture's toe joints are unreliable, so they follow the foot and bend up where the heel is
    # raised over a ball of the foot that is on (or near) the floor.
    sole = Mf @ np.array([0.0, 0.0, 1.0])
    down = np.maximum(0.0, -np.arcsin(np.clip(sole[:, 1], -1, 1)))
    w = np.clip((0.10 - ball[:, 1]) / 0.06, 0.0, 1.0)
    w = w * w * (3 - 2 * w)
    bend = np.minimum(w * down, np.radians(60.0))
    qb = np.stack([np.sin(-bend / 2), np.zeros_like(bend), np.zeros_like(bend), np.cos(-bend / 2)], axis=1)
    q[:, jt] = quat_mul(q[:, jf], qb)
    Mt = quat_to_mat(q[:, jt])
    v = Mt @ BONE[jt]
    want_y = np.maximum(v[:, 1], np.minimum(floor_toe - ball[:, 1], TOE_LEN * 0.98))
    need = want_y > v[:, 1] + 1e-6
    if np.any(need):
        hor = v.copy(); hor[:, 1] = 0
        hor = hor / np.maximum(np.linalg.norm(hor, axis=1), 1e-6)[:, None]
        new = hor * np.sqrt(np.maximum(TOE_LEN ** 2 - want_y ** 2, 0))[:, None]
        new[:, 1] = want_y
        fix = shortest_arc(normalize(v[need]), normalize(new[need]))
        q[need, jt] = mat_to_quat(fix @ Mt[need])
    return ball
