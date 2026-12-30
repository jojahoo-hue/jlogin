"""Limb coordinates on the base mesh: where a vertex sits along an arm or a leg.

s_arm: 0 at the shoulder joint, 1 at the elbow, 2 at the wrist (beyond: hand).
s_leg: 0 at the hip joint, 1 at the knee, 2 at the ankle (beyond: foot).
They are used to cut garments (sleeve and leg hems) and to remove the skin they cover."""

import numpy as np

from rig import BONE_NAMES

# Hem positions (limb coordinates) and other garment landmarks.
SLEEVE_SHORT = 0.56
SLEEVE_SKIN = 0.26  # arm skin is kept from here: a short sleeve slides up to the shoulder when the arm is raised
SLEEVE_LONG = 1.92
SHORTS_HEM_F = 0.58
SHORTS_HEM_M = 0.70
SHORTS_HEM = SHORTS_HEM_F  # the shortest one
SHORTS_SKIN = 0.19  # thigh skin is kept from this far above the hem (the shorts ride up when the thigh is raised)
TROUSERS_HEM = 1.93
SOCK_TOP = 1.50
SOCK_BOTTOM = 2.02


def _bi(name):
    return BONE_NAMES.index(name)


def chain_param(p, a, b, c):
    """Coordinate of points p along the two-segment chain a -> b -> c (0 at a, 1 at b, 2 at c)."""
    ab = b - a
    bc = c - b
    t1 = ((p - a) @ ab) / (ab @ ab)
    t2 = ((p - b) @ bc) / (bc @ bc)
    # Blend the two parameters around the joint so that the coordinate is continuous.
    s = np.where(t2 > 0, 1 + t2, t1)
    s = np.where((t1 > 1) & (t2 <= 0), 1.0, s)
    return s


class Regions:
    """Region fields on the base vertices for one shape (`base` in dm, `rig` gives joints and weights)."""

    def __init__(self, rig, base):
        self.rig = rig
        self.base = base
        bp = rig.bone_points(base)
        self.bp = bp
        w = rig.weights
        self.arm_w = {}
        self.leg_w = {}
        self.s_arm = {}
        self.s_leg = {}
        self.arm_axis = {}
        self.leg_axis = {}
        for s in ('l', 'r'):
            arm_bones = [i for i, n in enumerate(BONE_NAMES) if n.endswith('_' + s) and not n.startswith(('clavicle', 'thigh', 'calf', 'foot', 'ball'))]
            leg_bones = [_bi(f'thigh_{s}'), _bi(f'calf_{s}'), _bi(f'foot_{s}'), _bi(f'ball_{s}')]
            self.arm_w[s] = w[:, arm_bones].sum(axis=1)
            self.leg_w[s] = w[:, leg_bones].sum(axis=1)
            sh, el, wr = bp[_bi(f'upperarm_{s}'), 0], bp[_bi(f'lowerarm_{s}'), 0], bp[_bi(f'hand_{s}'), 0]
            hp, kn, an = bp[_bi(f'thigh_{s}'), 0], bp[_bi(f'calf_{s}'), 0], bp[_bi(f'foot_{s}'), 0]
            self.s_arm[s] = chain_param(base, sh, el, wr)
            self.s_leg[s] = chain_param(base, hp, kn, an)
            self.arm_axis[s] = (sh, el, wr)
            self.leg_axis[s] = (hp, kn, an)
        self.hip_y = (bp[_bi('thigh_l'), 0, 1] + bp[_bi('thigh_r'), 0, 1]) / 2
        self.neck = bp[_bi('neck_01'), 0]
        self.head = bp[_bi('head'), 0]
        self.spine3 = bp[_bi('spine_03'), 0]
        self.shoulder_y = (bp[_bi('upperarm_l'), 0, 1] + bp[_bi('upperarm_r'), 0, 1]) / 2
        self.chest_y = self.spine3[1] + 0.55 * (self.shoulder_y - self.spine3[1])
        self.knee_y = (bp[_bi('calf_l'), 0, 1] + bp[_bi('calf_r'), 0, 1]) / 2
        # Garment landmarks (dm).
        leg = self.hip_y - self.knee_y
        self.jersey_hem_y = self.hip_y - 0.07 * leg
        self.waist_y = self.hip_y + 0.36 * leg  # top of the shorts (hidden under the jersey)
        # Neckline: a plane through the neck base, lower at the front.
        self.neck_point = self.neck + np.array([0.0, 0.02, 0.0])
        n = np.array([0.0, 1.0, 0.42])
        self.neck_normal = n / np.linalg.norm(n)

    def neck_height(self, p):
        """Signed distance above the neckline plane."""
        return (p - self.neck_point) @ self.neck_normal
