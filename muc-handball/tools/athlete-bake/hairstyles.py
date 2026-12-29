"""Hairstyles of the roster (`look.hair`), from the MakeHuman hair meshes plus a few procedural shapes."""

import numpy as np

import parts
import textures

ATLAS_HAIR = ['afro01', 'braid01', 'ponytail01', 'short04']


def _mh_hair(src, rig, name, part_name):
    return parts.build_bound(src, rig, f'hair/{name}', name, part_name, uv_rect=textures.hair_rect(name))


def build(src, rig, reg, cat, plist):
    """Appends the hair parts of a category to plist; returns {look.hair value: part name or None}."""
    made = {}

    def add(name, part_name):
        if part_name not in made:
            made[part_name] = _mh_hair(src, rig, name, part_name)
            plist.append(made[part_name])
        return part_name

    if cat == 'F':
        return {
            'braids': add('braid01', 'hair_braids'),
            'ponytail': add('ponytail01', 'hair_ponytail'),
            'bun': 'hair_ponytail',
            'afro': add('afro01', 'hair_afro'),
            'short': add('short04', 'hair_short'),
            'shaved': None, 'locks': 'hair_braids', 'fade': 'hair_short',
        }
    return {
        'short': add('short04', 'hair_short'),
        'afro': add('afro01', 'hair_afro'),
        'locks': 'hair_afro',
        'fade': 'hair_short',
        'shaved': None,
        'braids': 'hair_afro', 'bun': 'hair_short', 'ponytail': 'hair_short',
    }
