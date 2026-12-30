#!/usr/bin/env python3
"""Bakes the motion library of the game from clips of the CMU motion capture database (BVH form).

    python3 -I tools/mocap-bake/bake.py --src <folder with the .bvh clips> --out assets/motion
            [--repo <git clone of the BVH conversion>] [--only name,name] [--list]

The source files are only parsed as text. See README.md (in French) for the provenance, the usage
rights and the table of which capture became which motion (clips.py).
"""
import argparse
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
import bvh  # noqa: E402
import canon as C  # noqa: E402
import clips as table  # noqa: E402

VERSION = 1


def fetch(repo, src, clip):
    path = os.path.join(src, clip + '.bvh')
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    if not repo:
        raise SystemExit('missing source clip %s (give --repo to fetch it)' % path)
    subject = int(clip.split('_')[0])
    blob = 'HEAD:data/%03d/%s.bvh' % (subject, clip)
    data = subprocess.run(['git', '-C', repo, 'show', blob], check=True, capture_output=True).stdout
    with open(path, 'wb') as f:
        f.write(data)
    return path


def encode_quats(q):
    """(N, J, 4) unit quaternions -> uint16 (N, J, 3), 'smallest three' with 15 bits per component."""
    q = q / np.linalg.norm(q, axis=-1, keepdims=True)
    big = np.argmax(np.abs(q), axis=-1)
    sign = np.sign(np.take_along_axis(q, big[..., None], axis=-1))
    sign[sign == 0] = 1
    q = q * sign
    order = np.array([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])[big]
    rest = np.take_along_axis(q, order, axis=-1)
    v = np.clip(np.round((rest / np.sqrt(0.5) * 0.5 + 0.5) * 32767), 0, 32767).astype(np.uint16)
    v[..., 0] |= ((big & 1) << 15).astype(np.uint16)
    v[..., 1] |= ((big >> 1) << 15).astype(np.uint16)
    return v


def intervals(mask, scale, loop):
    """Boolean samples -> [[start, end], ...] in units of `scale` per sample: the foot rests on the floor from
    `start` to `end`, both included (end is the last sample in contact). A looping contact that wraps around the
    end of the period is one interval whose end is larger than the period; a contact that never stops is [0, n]."""
    from process import _runs
    runs = [[int(a), int(b)] for a, b in _runs(mask)]
    n = len(mask)
    if loop and len(runs) == 1 and runs[0] == [0, n]:
        return [[0.0, round(n * scale, 4)]]
    if loop and len(runs) > 1 and runs[0][0] == 0 and runs[-1][1] == n:
        first = runs.pop(0)
        runs[-1][1] = n + first[1]
    if n == 1:
        return [[0.0, 0.0]] if mask[0] else []
    return [[round(a * scale, 4), round((b - 1) * scale, 4)] for a, b in runs if b - 1 > a]


CREDITS = """# Motion capture credits

The motions in `motion.bin` / `motion.json` were cut and processed from the CMU Graphics Lab Motion Capture
Database.

> The data used in this project was obtained from mocap.cs.cmu.edu.
> The database was created with funding from NSF EIA-0196217.

- Database: Carnegie Mellon University Graphics Lab Motion Capture Database, http://mocap.cs.cmu.edu/
- Usage terms, as published on mocap.cs.cmu.edu and quoted in the READMEFIRST.txt of the BVH release: "This data is
  free for use in research and commercial projects worldwide." CMU asks for the acknowledgement above.
- BVH conversion used as the source files: Bruce Hahne (cgspeed), "The Motionbuilder-friendly BVH Conversion Release
  of CMU's Motion Capture Database", www.cgspeed.com, distributed under the same terms.
- Processing (tools/mocap-bake): selection of the frames, light smoothing, re-targeting onto a canonical 22-joint
  skeleton, heading alignment, foot-contact clean-up, loop closure and time normalisation of the gait cycles,
  quantisation. Some clips are left-right mirrored (marked below).

## Source of each motion

| Motion | Kind | CMU clip | Source frames | CMU description |
|---|---|---|---|---|
"""


def credits(meta):
    """Text of CREDITS-CMU.md: the acknowledgement CMU asks for and the source of every clip."""
    rows = []
    for m in meta:
        src = m['source']
        rows.append('| %s | %s | %s%s | %d to %d | %s |' % (
            m['name'], m['kind'], src['clip'], ' (mirrored)' if src.get('mirrored') else '', src['frames'][0], src['frames'][1], src['description']))
    return CREDITS + '\n'.join(rows) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--repo', default=None)
    ap.add_argument('--only', default=None)
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    specs = table.CLIPS
    if args.list:
        for s in specs:
            print('%-16s %-8s %s' % (s['name'], s['src'], s.get('note', '')))
        return
    if args.only:
        keep = set(args.only.split(','))
        specs = [s for s in specs if s['name'] in keep]
    os.makedirs(args.out, exist_ok=True)
    cache = {}
    blobs = []
    meta = []
    offset = 0
    for s in specs:
        if s['src'] not in cache:
            cache[s['src']] = C.convert(bvh.parse(fetch(args.repo, args.src, s['src'])), fps=table.source_fps(s['src']))
            fix = {k: v for k, v in cache[s['src']].foot_fix.items() if v}
            if fix:
                print('  %s: flat-foot calibration (degrees) %s' % (s['src'], fix))
        clip = table.build(s, cache[s['src']])
        q = clip['q']
        hips = clip['hips'] / C.HIP_HEIGHT
        n = q.shape[0]
        assert q.shape[1] == C.NJ and np.all(np.isfinite(q)) and np.all(np.isfinite(hips)), s['name']
        blob = hips.astype('<f4').tobytes() + encode_quats(q).astype('<u2').tobytes()
        loop = clip['kind'] == 'cycle'
        per = (1.0 / n) if loop else (1.0 / clip['fps'])
        m = {
            'name': s['name'], 'kind': clip['kind'], 'frames': n, 'fps': round(clip['fps'], 4),
            'duration': round(clip['duration'], 4), 'offset': offset,
            'speed': round(clip['speed'], 3), 'velocity': [round(v, 3) for v in clip['velocity']],
            'strideLength': round(clip['stride'], 3),
            'contacts': {'L': intervals(clip['contacts'][:, 0], per, loop), 'R': intervals(clip['contacts'][:, 1], per, loop)},
            'events': {k: round(float(v), 4) for k, v in clip.get('events', {}).items()},
            'source': {'clip': s['src'], 'frames': [int(round(x)) for x in clip['src_frames']], 'description': s.get('desc', '')},
        }
        if clip['kind'] == 'oneshot':
            # Net horizontal displacement of the hips over the clip, metres for the reference body.
            m['travel'] = [round(float(clip['hips'][-1, 0] - clip['hips'][0, 0]), 3), round(float(clip['hips'][-1, 2] - clip['hips'][0, 2]), 3)]
        if s.get('mirror'):
            m['source']['mirrored'] = True
        if s.get('note'):
            m['note'] = s['note']
        meta.append(m)
        blobs.append(blob)
        offset += len(blob)
        print('%-18s %-8s %-7s %4d frames %5.2f s  speed %.2f  %6.1f KB  pelvis drop %.3f' % (
            s['name'], s['src'], clip['kind'], n, clip['duration'], clip['speed'], len(blob) / 1024, clip.get('drop', 0.0)))
    lib = {
        'version': VERSION,
        'generator': 'tools/mocap-bake (MUC Handball)',
        'source': 'CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu (BVH conversion by B. Hahne)',
        'hipHeight': C.HIP_HEIGHT,
        'space': 'Y up, the character faces/travels towards +Z, left side towards +X. Lengths in hip heights '
                 '(height of the hip joints above the floor in the T-pose; hipHeight is its value in metres for the '
                 '1.80 m reference body). Rotations: per joint, character-space rotation from the T-pose (xyzw).',
        'tpose': 'Standing straight, legs vertical, feet flat pointing to +Z, arms horizontal along +X/-X, palms down, '
                 'head level. Knees bend about hinge +X, elbows about the hinge given per forearm.',
        'encoding': {'hips': 'float32 x 3 per frame', 'rotations': 'uint16 x 3 per joint per frame, smallest-three, 15 bits',
                     'layout': 'per clip at offset: frames * 12 bytes of hips, then frames * joints * 6 bytes of rotations'},
        'joints': [{
            'name': n, 'parent': C.PARENT[i], 'mirror': C.MIRROR[i],
            'offset': [round(float(v) / C.HIP_HEIGHT, 6) for v in C.OFFSET[i]],
            'dir': [round(float(v), 6) for v in C.BONE[i] / np.linalg.norm(C.BONE[i])],
            'length': round(float(np.linalg.norm(C.BONE[i])) / C.HIP_HEIGHT, 6),
        } for i, n in enumerate(C.NAMES)],
        'hinges': {'forearmL': list(C.ELBOW_AXIS['L']), 'forearmR': list(C.ELBOW_AXIS['R']), 'shinL': list(C.KNEE_AXIS), 'shinR': list(C.KNEE_AXIS)},
        'clips': meta,
    }
    if not args.only:
        with open(os.path.join(args.out, 'motion.bin'), 'wb') as f:
            for bl in blobs:
                f.write(bl)
        with open(os.path.join(args.out, 'motion.json'), 'w') as f:
            json.dump(lib, f, separators=(',', ':'))
        with open(os.path.join(args.out, 'CREDITS-CMU.md'), 'w', encoding='utf-8') as f:
            f.write(credits(meta))
        total = offset + os.path.getsize(os.path.join(args.out, 'motion.json'))
        print('written %d clips, %.1f KB (bin %.1f KB)' % (len(meta), total / 1024, offset / 1024))
    else:
        print('--only: nothing written')


if __name__ == '__main__':
    main()
