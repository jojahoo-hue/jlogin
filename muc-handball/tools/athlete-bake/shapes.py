"""Shape space of the athletes: one reference body per category (F, M) plus morph axes.

A MakeHuman body is the base mesh plus a weighted sum of targets. We keep, for each category, a
reference athlete (young adult, athletic) and a list of axes (dense displacement fields over the
19,158 base vertices). The runtime adds `weight * axis` for each axis, so every player has an
individual build and face."""

import os

import numpy as np

import mh


class Source:
    """Access to the two read-only copies of the MakeHuman data."""

    def __init__(self, repo_data, dist_data):
        self.repo = repo_data
        self.dist = dist_data
        self.base = mh.read_obj(os.path.join(repo_data, '3dobjs', 'base.obj'))
        if len(self.base.coord) != mh.N_BASE:
            raise ValueError('unexpected base mesh')
        self._targets = {}
        self.used_targets = []  # provenance log
        self.used_files = []  # (relative path, 'repo' | 'dist')

    def target(self, rel):
        if rel not in self._targets:
            path = os.path.join(self.repo, 'targets', rel + '.target')
            self._targets[rel] = mh.target_dense(path)
            self.used_targets.append('targets/' + rel + '.target')
        return self._targets[rel]

    def group_faces(self, name):
        gi = self.base.group_names.index(name)
        sel = self.base.groups == gi
        return self.base.faces[sel], self.base.fuvs[sel]


# Face controls: (name, target for positive values, target for negative values or None, amplitude).
# Left/right pairs are applied together (symmetric faces; asymmetry is not what makes a face read).
FACE_CONTROLS = [
    ('head-oval', ['head/head-oval'], None, 0.7),
    ('head-round', ['head/head-round'], None, 0.6),
    ('head-square', ['head/head-square'], None, 0.6),
    ('head-rect', ['head/head-rectangular'], None, 0.6),
    ('head-triangle', ['head/head-invertedtriangular'], ['head/head-triangular'], 0.5),
    ('head-diamond', ['head/head-diamond'], None, 0.5),
    ('head-fat', ['head/head-fat-incr'], ['head/head-fat-decr'], 0.45),
    ('head-depth', ['head/head-scale-depth-incr'], ['head/head-scale-depth-decr'], 0.45),
    ('forehead', ['forehead/forehead-scale-vert-incr'], ['forehead/forehead-scale-vert-decr'], 0.35),
    ('forehead-nubian', ['forehead/forehead-nubian-incr'], ['forehead/forehead-nubian-decr'], 0.5),
    ('temple', ['forehead/forehead-temple-incr'], ['forehead/forehead-temple-decr'], 0.5),
    ('brow-height', ['eyebrows/eyebrows-trans-up'], ['eyebrows/eyebrows-trans-down'], 0.5),
    ('brow-angle', ['eyebrows/eyebrows-angle-up'], ['eyebrows/eyebrows-angle-down'], 0.22),
    ('eye-size', ['eyes/l-eye-scale-incr', 'eyes/r-eye-scale-incr'], ['eyes/l-eye-scale-decr', 'eyes/r-eye-scale-decr'], 0.4),
    ('eye-spacing', ['eyes/l-eye-trans-out', 'eyes/r-eye-trans-out'], ['eyes/l-eye-trans-in', 'eyes/r-eye-trans-in'], 0.45),
    ('eye-height', ['eyes/l-eye-trans-up', 'eyes/r-eye-trans-up'], ['eyes/l-eye-trans-down', 'eyes/r-eye-trans-down'], 0.4),
    ('eye-slant', ['eyes/l-eye-corner2-up', 'eyes/r-eye-corner2-up'], ['eyes/l-eye-corner2-down', 'eyes/r-eye-corner2-down'], 0.5),
    ('eye-open', ['eyes/l-eye-height2-incr', 'eyes/r-eye-height2-incr'], ['eyes/l-eye-height2-decr', 'eyes/r-eye-height2-decr'], 0.4),
    ('eye-fold', ['eyes/l-eye-eyefold-down', 'eyes/r-eye-eyefold-down'], ['eyes/l-eye-eyefold-up', 'eyes/r-eye-eyefold-up'], 0.5),
    ('nose-width', ['nose/nose-scale-horiz-incr'], ['nose/nose-scale-horiz-decr'], 0.7),
    ('nose-length', ['nose/nose-scale-vert-incr'], ['nose/nose-scale-vert-decr'], 0.5),
    ('nose-depth', ['nose/nose-scale-depth-incr'], ['nose/nose-scale-depth-decr'], 0.6),
    ('nose-flare', ['nose/nose-flaring-incr'], ['nose/nose-flaring-decr'], 0.7),
    ('nose-bridge', ['nose/nose-width2-incr'], ['nose/nose-width2-decr'], 0.6),
    ('nose-curve', ['nose/nose-curve-convex'], ['nose/nose-curve-concave'], 0.5),
    ('nose-tip', ['nose/nose-point-up'], ['nose/nose-point-down'], 0.5),
    ('nose-volume', ['nose/nose-volume-incr'], ['nose/nose-volume-decr'], 0.5),
    ('mouth-width', ['mouth/mouth-scale-horiz-incr'], ['mouth/mouth-scale-horiz-decr'], 0.6),
    ('mouth-height', ['mouth/mouth-trans-up'], ['mouth/mouth-trans-down'], 0.4),
    ('lip-upper', ['mouth/mouth-upperlip-volume-incr'], ['mouth/mouth-upperlip-volume-decr'], 0.7),
    ('lip-lower', ['mouth/mouth-lowerlip-volume-incr'], ['mouth/mouth-lowerlip-volume-decr'], 0.7),
    ('mouth-corners', ['mouth/mouth-angles-up'], ['mouth/mouth-angles-down'], 0.35),
    ('cheek-bones', ['cheek/l-cheek-bones-incr', 'cheek/r-cheek-bones-incr'], ['cheek/l-cheek-bones-decr', 'cheek/r-cheek-bones-decr'], 0.7),
    ('cheek-volume', ['cheek/l-cheek-volume-incr', 'cheek/r-cheek-volume-incr'], ['cheek/l-cheek-volume-decr', 'cheek/r-cheek-volume-decr'], 0.5),
    ('chin-width', ['chin/chin-width-incr'], ['chin/chin-width-decr'], 0.6),
    ('chin-height', ['chin/chin-height-incr'], ['chin/chin-height-decr'], 0.5),
    ('chin-prominent', ['chin/chin-prominent-incr'], ['chin/chin-prominent-decr'], 0.5),
    ('jaw', ['chin/chin-bones-incr'], ['chin/chin-bones-decr'], 0.45),
    ('jaw-drop', ['chin/chin-jaw-drop-incr'], ['chin/chin-jaw-drop-decr'], 0.4),
    ('ear-size', ['ears/l-ear-scale-incr', 'ears/r-ear-scale-incr'], ['ears/l-ear-scale-decr', 'ears/r-ear-scale-decr'], 0.5),
    ('ear-wing', ['ears/l-ear-wing-incr', 'ears/r-ear-wing-incr'], ['ears/l-ear-wing-decr', 'ears/r-ear-wing-decr'], 0.4),
    ('neck-width', ['neck/neck-scale-horiz-incr'], ['neck/neck-scale-horiz-decr'], 0.5),
]

# Body controls: (name, positive targets, negative targets, nominal amplitude); the runtime decides the value
# from the roster entry (role, height, look.muscle) and a little randomness.
BODY_CONTROLS = [
    ('shoulders', ['measure/measure-shoulder-dist-incr'], ['measure/measure-shoulder-dist-decr'], 0.6),
    ('vshape', ['torso/torso-vshape-incr'], ['torso/torso-vshape-decr'], 0.5),
    ('hips', ['hip/hip-scale-horiz-incr'], ['hip/hip-scale-horiz-decr'], 0.5),
    ('legs', ['measure/measure-upperleg-height-incr', 'measure/measure-lowerleg-height-incr'],
     ['measure/measure-upperleg-height-decr', 'measure/measure-lowerleg-height-decr'], 0.5),
    ('calves', ['measure/measure-calf-circ-incr'], ['measure/measure-calf-circ-decr'], 0.5),
    ('thighs', ['measure/measure-thigh-circ-incr'], ['measure/measure-thigh-circ-decr'], 0.5),
    ('arms', ['measure/measure-upperarm-circ-incr'], ['measure/measure-upperarm-circ-decr'], 0.5),
    ('glutes', ['buttocks/buttocks-volume-incr'], ['buttocks/buttocks-volume-decr'], 0.5),
]


# Detail targets added to the reference athlete of each category: a slightly smaller head and longer
# legs than the MakeHuman default (athletic proportions), softer features for the women.
# A relaxed eye: the upper lid rests on the top of the iris (the neutral MakeHuman eye is wide open and
# stares). A fraction of the "eye closed" expression, baked into the reference face.
EYE_REST = {'F': 0.13, 'M': 0.06}

REF_DETAILS = {
    'F': [
        ('head/head-scale-vert-decr', 0.16), ('head/head-scale-horiz-decr', 0.16), ('head/head-scale-depth-decr', 0.16),
        ('measure/measure-upperleg-height-incr', 0.18), ('measure/measure-lowerleg-height-incr', 0.18),
        ('chin/chin-bones-decr', 0.35), ('chin/chin-width-decr', 0.25), ('neck/neck-scale-horiz-decr', 0.35),
        ('mouth/mouth-upperlip-volume-incr', 0.2), ('mouth/mouth-lowerlip-volume-incr', 0.2),
        ('eyes/l-eye-scale-incr', 0.2), ('eyes/r-eye-scale-incr', 0.2),
        ('eyebrows/eyebrows-trans-up', 0.2), ('cheek/l-cheek-bones-incr', 0.2), ('cheek/r-cheek-bones-incr', 0.2),
        ('nose/nose-scale-horiz-decr', 0.12),
        ('expression/units/caucasian/eye-left-closure', EYE_REST['F']), ('expression/units/caucasian/eye-right-closure', EYE_REST['F']),
    ],
    'M': [
        ('head/head-scale-vert-decr', 0.16), ('head/head-scale-horiz-decr', 0.16), ('head/head-scale-depth-decr', 0.16),
        ('measure/measure-upperleg-height-incr', 0.15), ('measure/measure-lowerleg-height-incr', 0.15),
        ('measure/measure-shoulder-dist-incr', 0.15),
        ('expression/units/caucasian/eye-left-closure', EYE_REST['M']), ('expression/units/caucasian/eye-right-closure', EYE_REST['M']),
    ],
}


def category_model(src, cat):
    """-> dict(ref=float[N,3] in dm, axes=[(name, delta)], controls=[dict])."""
    g = 'female' if cat == 'F' else 'male'
    t = src.target
    base = src.base.coord
    african = t(f'macrodetails/african-{g}-young')
    caucasian = t(f'macrodetails/caucasian-{g}-young')
    asian = t(f'macrodetails/asian-{g}-young')
    muscle = t(f'macrodetails/universal-{g}-young-maxmuscle-averageweight')
    lean = t(f'macrodetails/universal-{g}-young-averagemuscle-minweight')
    heavy = t(f'macrodetails/universal-{g}-young-averagemuscle-maxweight')
    tall = t(f'macrodetails/height/{g}-young-averagemuscle-averageweight-maxheight')
    ideal = t(f'macrodetails/proportions/{g}-young-averagemuscle-averageweight-idealproportions')

    # Reference athlete: mostly African-Caribbean features, clearly trained, lean.
    ref = base + 0.80 * african + 0.14 * caucasian + 0.06 * asian
    ref = ref + (0.42 if cat == 'F' else 0.72) * muscle + 0.12 * lean + 0.35 * ideal
    for rel, w in REF_DETAILS[cat]:
        ref = ref + w * t(rel)
    if cat == 'F':
        # Sports-bra silhouette: smaller, firmer bust than the default.
        ref = ref + 0.45 * t('breast/female-young-averagemuscle-averageweight-mincup-averagefirmness')
        ref = ref + 0.5 * t('breast/female-young-averagemuscle-averageweight-averagecup-maxfirmness')

    axes = []
    controls = []

    def add_axis(name, delta):
        axes.append((name, delta))
        return len(axes) - 1

    def add_control(name, kind, pos, neg, amp):
        c = {'name': name, 'kind': kind, 'pos': add_axis(name + '+', pos), 'amp': amp}
        if neg is not None:
            c['neg'] = add_axis(name + '-', neg)
        controls.append(c)

    add_control('muscle', 'macro', muscle, None, 1.0)
    add_control('weight', 'macro', heavy, lean, 1.0)
    add_control('mixed', 'macro', caucasian - african, None, 1.0)
    add_control('tall', 'macro', tall, None, 1.0)
    for name, pos, neg, amp in BODY_CONTROLS:
        add_control(name, 'body', sum(t(p) for p in pos), None if neg is None else sum(t(p) for p in neg), amp)
    for name, pos, neg, amp in FACE_CONTROLS:
        add_control(name, 'face', sum(t(p) for p in pos), None if neg is None else sum(t(p) for p in neg), amp)
    return {'ref': ref, 'axes': axes, 'controls': controls}
