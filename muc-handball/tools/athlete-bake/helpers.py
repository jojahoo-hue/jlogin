"""Helper bones: extra bones that the runtime drives from the 53 game bones after they are posed
(body.finalizePose() in js/game/render/athlete/body/helpers.js). They never carry animation.

Why: with plain linear blend skinning a shoulder or a hip that turns by more than a right angle
collapses, a twisting limb pinches like a sweet wrapper, and cloth behaves like a second skin.

  h_shoulder_s, h_hip_s      half of the swing of the upper arm / thigh: the joint region bends in two steps
  h_upperarm_sw_s, h_thigh_sw_s  the swing without the twist: skin near the shoulder / hip does not twist
  h_upperarm_tw_s            swing plus half of the twist (middle of the upper arm)
  h_elbow_s                  the bend of the elbow without the twist of the forearm
  h_wrist_s                  the forearm plus part of the twist of the hand (pronation)
  h_sleeve_s, h_short_s      cloth: follows the swing, hangs under gravity and slides towards the joint
                             when the limb is raised (short sleeves, legs of the shorts)

Every helper sits on a joint of the game rig (`at`), so its rest position follows the morphs."""

import numpy as np

import regions as rg
from rig import BONE_NAMES

NB = len(BONE_NAMES)

# (name, parent, at): the rest position of the helper is the head of the game bone `at`.
HELPERS = []
for _s in 'lr':
    HELPERS += [
        (f'h_shoulder_{_s}', f'clavicle_{_s}', f'upperarm_{_s}'),
        (f'h_upperarm_sw_{_s}', f'clavicle_{_s}', f'upperarm_{_s}'),
        (f'h_upperarm_tw_{_s}', f'h_upperarm_sw_{_s}', f'upperarm_{_s}'),
        (f'h_elbow_{_s}', f'upperarm_{_s}', f'lowerarm_{_s}'),
        (f'h_wrist_{_s}', f'lowerarm_{_s}', f'hand_{_s}'),
        (f'h_hip_{_s}', 'pelvis', f'thigh_{_s}'),
        (f'h_thigh_sw_{_s}', 'pelvis', f'thigh_{_s}'),
        (f'h_sleeve_{_s}', f'h_upperarm_sw_{_s}', f'upperarm_{_s}'),
        (f'h_short_{_s}', f'h_thigh_sw_{_s}', f'thigh_{_s}'),
    ]
HELPER_NAMES = [h[0] for h in HELPERS]
NH = len(HELPERS)
NT = NB + NH


def col(name):
    return BONE_NAMES.index(name) if name in BONE_NAMES else NB + HELPER_NAMES.index(name)


def manifest_entry():
    return [{'name': n, 'parent': p, 'at': a} for n, p, a in HELPERS]


def pad(w):
    """(n, 53) -> (n, 53 + helpers) without any helper weight."""
    if w.shape[1] == NT:
        return w
    out = np.zeros((len(w), NT), dtype=np.float64)
    out[:, :NB] = w
    return out


def _limb_columns(s):
    arm = [i for i, n in enumerate(BONE_NAMES) if n.endswith('_' + s) and not n.startswith(('clavicle', 'thigh', 'calf', 'foot', 'ball'))]
    leg = [col(f'thigh_{s}'), col(f'calf_{s}'), col(f'foot_{s}'), col(f'ball_{s}')]
    return arm, leg


def _insert_half(out, limbs, halves):
    """Puts a half-way bone between the trunk and each limb.

    A vertex that blends "trunk" and "limb" with weights (1 - a, a) becomes a blend of trunk and
    half bone for a <= 0.5, of half bone and limb beyond: the largest angle between two blended
    transforms is halved. The trunk share is split between the two sides in proportion to their limb
    weights, so the result is symmetric where both limbs meet (crotch)."""
    a = [out[:, c].sum(axis=1) for c in limbs]
    total = a[0] + a[1]
    other = np.ones(out.shape[1], dtype=bool)
    for c in limbs:
        other[c] = False
    trunk = out[:, other].sum(axis=1)
    safe = np.maximum(total, 1e-12)
    keep = np.zeros(len(out))
    half = []
    for k in range(2):
        mass = a[k] + trunk * a[k] / safe
        rho = a[k] / np.maximum(mass, 1e-12)
        limb_part = np.clip(2 * rho - 1, 0, 1) * mass
        half.append(np.where(a[k] > 1e-9, np.where(rho <= 0.5, 2 * rho, 2 - 2 * rho) * mass, 0.0))
        keep += np.clip(1 - 2 * rho, 0, 1) * mass
        scale = np.where(a[k] > 1e-9, limb_part / np.maximum(a[k], 1e-12), 1.0)
        out[:, limbs[k]] *= scale[:, None]
    has = total > 1e-9
    f = np.where(has, keep / np.maximum(trunk, 1e-12), 1.0)
    out[:, other] *= f[:, None]
    for k in range(2):
        out[:, halves[k]] += half[k]


def expand(w, pos, reg, cloth=None):
    """Skin weights on the 53 game bones -> weights on game bones + helpers.

    w: (n, 53); pos: (n, 3) rest positions (dm) on the shape of `reg`; cloth: None for skin and
    close-fitting cloth, 'jersey' (short sleeves hang from the sleeve helper) or 'shorts' (the legs
    of the shorts hang from the shorts helper)."""
    out = pad(np.asarray(w, dtype=np.float64).copy())
    arm = {s: _limb_columns(s)[0] for s in 'lr'}
    leg = {s: _limb_columns(s)[1] for s in 'lr'}
    _insert_half(out, [arm['l'], arm['r']], [col('h_shoulder_l'), col('h_shoulder_r')])
    _insert_half(out, [leg['l'], leg['r']], [col('h_hip_l'), col('h_hip_r')])
    for s in 'lr':
        sa = rg.chain_param(pos, *reg.arm_axis[s])
        sl = rg.chain_param(pos, *reg.leg_axis[s])
        ua, la, th = col(f'upperarm_{s}'), col(f'lowerarm_{s}'), col(f'thigh_{s}')
        u = out[:, ua].copy()
        if cloth == 'jersey':
            out[:, col(f'h_sleeve_{s}')] += u
            out[:, ua] = 0
        else:
            f = np.clip((sa - 0.15) / 0.75, 0, 1)
            out[:, col(f'h_upperarm_sw_{s}')] += u * np.clip(1 - 2 * f, 0, 1)
            out[:, col(f'h_upperarm_tw_{s}')] += u * (1 - np.abs(2 * f - 1))
            out[:, ua] = u * np.clip(2 * f - 1, 0, 1)
        lw = out[:, la].copy()
        ke = 1 - np.clip((sa - 1.0) / 0.8, 0, 1)
        kw = np.clip((sa - 1.45) / 0.5, 0, 1)
        out[:, col(f'h_elbow_{s}')] += lw * ke
        out[:, col(f'h_wrist_{s}')] += lw * kw
        out[:, la] = lw * (1 - ke - kw)
        t = out[:, th].copy()
        if cloth == 'shorts':
            out[:, col(f'h_short_{s}')] += t
            out[:, th] = 0
        else:
            f = np.clip((sl - 0.1) / 0.8, 0, 1)
            out[:, col(f'h_thigh_sw_{s}')] += t * (1 - f)
            out[:, th] = t * f
    total = out.sum(axis=1)
    if np.abs(total - 1).max() > 1e-6:
        raise ValueError('helper weights do not sum to 1')
    return out
