"""The 53-bone game rig, defined from the CC0 default MakeHuman rig.

Each game bone takes its head and tail from joints of the default rig (a joint is the mean of a few
base-mesh vertices, so it follows every morph) and the summed vertex weights of the default bones it
replaces. Every default bone ends up in exactly one game bone."""

import numpy as np

import mh

FINGERS = (('thumb', 1), ('index', 2), ('middle', 3), ('ring', 4), ('pinky', 5))


def _build():
    bones = []  # (name, parent, head joint spec, tail joint spec, default bones merged)

    def add(name, parent, head, tail, sources):
        bones.append((name, parent, head, tail, list(sources)))

    add('Root', None, None, None, [])
    add('pelvis', 'Root', 'spine05____head', 'spine05____tail', ['root', 'spine05', 'pelvis.L', 'pelvis.R'])
    add('spine_01', 'pelvis', 'spine04____head', 'spine04____tail', ['spine04'])
    add('spine_02', 'spine_01', 'spine03____head', 'spine03____tail', ['spine03'])
    add('spine_03', 'spine_02', 'spine02____head', 'spine01____tail', ['spine02', 'spine01', 'breast.L', 'breast.R'])
    add('neck_01', 'spine_03', 'neck01____head', 'neck03____tail', ['neck01', 'neck02', 'neck03'])
    add('head', 'neck_01', 'head____head', 'head____tail', ['head', '*face*'])
    for s, S in (('l', 'L'), ('r', 'R')):
        add(f'clavicle_{s}', 'spine_03', f'clavicle.{S}____head', f'shoulder01.{S}____tail', [f'clavicle.{S}', f'shoulder01.{S}'])
        add(f'upperarm_{s}', f'clavicle_{s}', f'upperarm01.{S}____head', f'upperarm02.{S}____tail', [f'upperarm01.{S}', f'upperarm02.{S}'])
        add(f'lowerarm_{s}', f'upperarm_{s}', f'lowerarm01.{S}____head', f'lowerarm02.{S}____tail', [f'lowerarm01.{S}', f'lowerarm02.{S}'])
        add(f'hand_{s}', f'lowerarm_{s}', f'wrist.{S}____head', f'finger3-1.{S}____head',
            [f'wrist.{S}'] + [f'metacarpal{k}.{S}' for k in range(1, 5)])
        for fname, k in FINGERS:
            parent = f'hand_{s}'
            for seg in (1, 2, 3):
                add(f'{fname}_0{seg}_{s}', parent, f'finger{k}-{seg}.{S}____head', f'finger{k}-{seg}.{S}____tail', [f'finger{k}-{seg}.{S}'])
                parent = f'{fname}_0{seg}_{s}'
    for s, S in (('l', 'L'), ('r', 'R')):
        add(f'thigh_{s}', 'pelvis', f'upperleg01.{S}____head', f'upperleg02.{S}____tail', [f'upperleg01.{S}', f'upperleg02.{S}'])
        add(f'calf_{s}', f'thigh_{s}', f'lowerleg01.{S}____head', f'lowerleg02.{S}____tail', [f'lowerleg01.{S}', f'lowerleg02.{S}'])
        add(f'foot_{s}', f'calf_{s}', f'foot.{S}____head', (f'toe2-1.{S}____head', f'toe3-1.{S}____head'), [f'foot.{S}'])
        toes = [f'toe{a}-{b}.{S}' for a in range(1, 6) for b in range(1, 4) if not (a == 1 and b == 3)]
        add(f'ball_{s}', f'foot_{s}', (f'toe2-1.{S}____head', f'toe3-1.{S}____head'), (f'toe2-3.{S}____tail', f'toe3-3.{S}____tail'), toes)
    return bones


GAME_BONES = _build()
BONE_NAMES = [b[0] for b in GAME_BONES]
BONE_PARENTS = [None if b[1] is None else BONE_NAMES.index(b[1]) for b in GAME_BONES]
assert len(BONE_NAMES) == 53


class Rig:
    def __init__(self, skeleton, weights):
        self.joints = skeleton['joints']
        default_bones = skeleton['bones']
        # Map every default bone to a game bone.
        owner = {}
        for gi, (_, _, _, _, sources) in enumerate(GAME_BONES):
            for s in sources:
                if s != '*face*':
                    if s not in default_bones:
                        raise ValueError('unknown default bone ' + s)
                    owner[s] = gi
        head_i = BONE_NAMES.index('head')

        def resolve(b):  # bones not listed inherit from their closest listed ancestor (face bones -> head)
            seen = b
            while seen not in owner:
                seen = default_bones[seen]['parent']
                if seen is None:
                    return head_i
            return owner[seen]

        self.owner = {b: resolve(b) for b in default_bones}
        for b in default_bones:
            if b not in owner and self.owner[b] != head_i:
                raise ValueError(f'default bone {b} is not mapped')
        w = np.zeros((mh.N_BASE, len(GAME_BONES)), dtype=np.float32)
        for bone, (idx, val) in weights.items():
            np.add.at(w[:, self.owner[bone]], idx, val)
        self.raw_sum = w.sum(axis=1)
        s = self.raw_sum.copy()
        s[s == 0] = 1
        self.weights = w / s[:, None]  # (N_BASE, 53) normalised

    def joint(self, base, spec):
        if isinstance(spec, tuple):
            return np.mean([self.joint(base, s) for s in spec], axis=0)
        return base[self.joints[spec]].mean(axis=0)

    def bone_points(self, base):
        """Heads and tails of the 53 bones on a (morphed) base mesh, in its units -> (53, 2, 3)."""
        out = np.zeros((len(GAME_BONES), 2, 3))
        for i, (name, _, head, tail, _) in enumerate(GAME_BONES):
            if head is None:
                continue
            out[i, 0] = self.joint(base, head)
            out[i, 1] = self.joint(base, tail)
        # Root: on the floor under the midpoint of the ankles; the runtime moves it to the real sole level.
        ankles = (out[BONE_NAMES.index('foot_l'), 0] + out[BONE_NAMES.index('foot_r'), 0]) / 2
        floor = base[:mh.BODY_END, 1].min()
        out[0, 0] = (ankles[0], floor, ankles[2])
        out[0, 1] = (ankles[0], floor + 1.0, ankles[2])
        return out


def top4(weights):
    """(n, 53) -> (indices uint8 (n,4), weights uint8 (n,4) summing to 255)."""
    n = weights.shape[0]
    order = np.argsort(-weights, axis=1)[:, :4]
    w = np.take_along_axis(weights, order, axis=1).astype(np.float64)
    w[w < 0] = 0
    s = w.sum(axis=1)
    if np.any(s <= 0):
        raise ValueError(f'{int((s <= 0).sum())} vertices without bone weights')
    w /= s[:, None]
    q = np.floor(w * 255 + 0.5).astype(np.int64)
    # Fix rounding so that each row sums to exactly 255 (adjust the largest weight).
    q[:, 0] += 255 - q.sum(axis=1)
    if q.min() < 0 or q.max() > 255:
        raise ValueError('weight quantisation failed')
    idx = order.astype(np.uint8)
    idx[q == 0] = 0
    return idx, q.astype(np.uint8)
