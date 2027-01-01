"""Last step of a bake: the quality tiers, the size of every file, and the manifests the game reads.

The game never reads `manifest.json` itself (that one describes both categories and serves the
tools and the tests). It downloads `manifest-f.json` or `manifest-m.json`: the same content with
one category only, so that a visitor who plays the women's team downloads nothing of the men's.

    python3 manifest.py <folder>     rewrites the tiers, the sizes and the three manifests of an
                                     existing bake (no source data needed)
"""

import json
import os
import sys

# Which level each quality tier shows for body.setDetail(0 | 1 | 2): close-up, play, far. The game
# only asks for 0 (close-ups) and 1 above `low`, and for 0 and 2 on `low`: a tier lists no level
# that it never shows, because every listed level is downloaded. The level of detail 0 is fetched
# in the background once the others have arrived (the match does not wait for it).
TIERS = {'ultra': [0, 1, 1], 'high': [0, 1, 1], 'medium': [0, 2, 2], 'low': [2, 3, 3]}
SKIN_SIZE = {'ultra': 2048, 'high': 2048, 'medium': 1024, 'low': 1024}


def category_files(entry):
    """Every file a category entry points to."""
    files = [entry['rig']['file'], entry['scalpMask']]
    files += [level['file'] for level in entry['levels']]
    for variant in entry['skin']:
        files += list(variant['files'].values())
    return files


def slim_name(cat):
    return f'manifest-{cat.lower()}.json'


def write_manifests(out_dir, manifest):
    """Completes the manifest (tiers, bytes) and writes manifest.json and one manifest per category."""
    manifest['tiers'] = TIERS
    manifest['skinSize'] = SKIN_SIZE
    size = lambda name: os.path.getsize(os.path.join(out_dir, name))  # noqa: E731
    shared = [manifest['hair']['file']]
    # Sizes in bytes: the loader reports its progress against them (the length announced by a server
    # is the compressed one, or is missing).
    manifest['bytes'] = {}
    for name in shared + [f for entry in manifest['categories'].values() for f in category_files(entry)]:
        manifest['bytes'][name] = size(name)

    def dump(name, data):
        with open(os.path.join(out_dir, name), 'w', encoding='utf-8') as f:
            json.dump(data, f, separators=(',', ':'))

    dump('manifest.json', manifest)
    for cat, entry in manifest['categories'].items():
        slim = dict(manifest)
        slim['categories'] = {cat: entry}
        slim['bytes'] = {name: manifest['bytes'][name] for name in shared + category_files(entry)}
        dump(slim_name(cat), slim)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with open(os.path.join(sys.argv[1], 'manifest.json'), 'r', encoding='utf-8') as fh:
        write_manifests(sys.argv[1], json.load(fh))
    print('manifests written in', sys.argv[1])
