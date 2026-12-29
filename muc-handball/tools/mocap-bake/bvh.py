"""Minimal BVH reader (text only: nothing in the file is ever executed).

parse(path) returns a Bvh object with the joint hierarchy and the frames as a numpy array;
Bvh.fk() gives the global rotation matrices and positions of every joint for every frame.

BVH convention: the channels of a joint are applied in the order they are listed, as intrinsic
rotations, i.e. for 'Zrotation Yrotation Xrotation' the local matrix is Rz @ Ry @ Rx (column
vectors). The CMU conversion used here has every joint in that order, 120 frames per second, and
its FIRST frame is an artificial T-pose that is not part of the capture.
"""
import numpy as np

MAX_BYTES = 64 * 1024 * 1024


class Bvh:
    def __init__(self):
        self.names = []      # joint names; end sites are named '<parent>_End'
        self.parents = []    # parent index, -1 for the root
        self.offsets = []    # rest offset from the parent (file units)
        self.channels = []   # per joint: list of (channel name, column index)
        self.frame_time = 1.0 / 120.0
        self.frames = None   # (F, C) float64

    def index(self, name):
        return self.names.index(name)

    def fk(self, frames=None):
        """Global rotations R (F, J, 3, 3) and positions P (F, J, 3) in file units and file axes."""
        fr = self.frames if frames is None else frames
        F = fr.shape[0]
        J = len(self.names)
        R = np.zeros((F, J, 3, 3))
        P = np.zeros((F, J, 3))
        for j in range(J):
            loc = np.broadcast_to(np.eye(3), (F, 3, 3)).copy()
            pos = np.broadcast_to(np.asarray(self.offsets[j], dtype=float), (F, 3)).copy()
            for name, col in self.channels[j]:
                v = fr[:, col]
                if name.endswith('position'):
                    pos[:, 'XYZ'.index(name[0])] = v  # root translation replaces the offset
                else:
                    loc = loc @ _axis_rot(name[0], np.radians(v))
            p = self.parents[j]
            if p < 0:
                R[:, j] = loc
                P[:, j] = pos
            else:
                R[:, j] = R[:, p] @ loc
                P[:, j] = P[:, p] + np.einsum('fij,fj->fi', R[:, p], pos)
        return R, P


def _axis_rot(axis, a):
    c, s = np.cos(a), np.sin(a)
    m = np.zeros((a.shape[0], 3, 3))
    if axis == 'X':
        m[:, 0, 0] = 1; m[:, 1, 1] = c; m[:, 1, 2] = -s; m[:, 2, 1] = s; m[:, 2, 2] = c
    elif axis == 'Y':
        m[:, 1, 1] = 1; m[:, 0, 0] = c; m[:, 0, 2] = s; m[:, 2, 0] = -s; m[:, 2, 2] = c
    elif axis == 'Z':
        m[:, 2, 2] = 1; m[:, 0, 0] = c; m[:, 0, 1] = -s; m[:, 1, 0] = s; m[:, 1, 1] = c
    else:
        raise ValueError('bad rotation axis ' + axis)
    return m


def parse(path):
    """Reads a BVH file. Raises ValueError on anything unexpected."""
    with open(path, 'rb') as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError('BVH file too large')
    text = raw.decode('ascii', errors='replace')
    cut = text.find('MOTION')
    if cut < 0 or not text.lstrip().startswith('HIERARCHY'):
        raise ValueError('not a BVH file')
    tok = text[:cut].split()
    b = Bvh()
    stack = []
    col = 0
    i = 1
    pending = None
    while i < len(tok):
        t = tok[i]
        if t in ('ROOT', 'JOINT'):
            pending = tok[i + 1]
            i += 2
        elif t == 'End':
            pending = (b.names[stack[-1]] + '_End') if stack else 'End'
            i += 2
        elif t == '{':
            b.names.append(pending)
            b.parents.append(stack[-1] if stack else -1)
            b.offsets.append([0.0, 0.0, 0.0])
            b.channels.append([])
            stack.append(len(b.names) - 1)
            i += 1
        elif t == '}':
            stack.pop()
            i += 1
        elif t == 'OFFSET':
            b.offsets[stack[-1]] = [float(tok[i + 1]), float(tok[i + 2]), float(tok[i + 3])]
            i += 4
        elif t == 'CHANNELS':
            n = int(tok[i + 1])
            if n < 0 or n > 6:
                raise ValueError('bad channel count')
            for k in range(n):
                name = tok[i + 2 + k]
                if name[0] not in 'XYZ' or name[1:] not in ('position', 'rotation'):
                    raise ValueError('bad channel ' + name)
                b.channels[stack[-1]].append((name, col))
                col += 1
            i += 2 + n
        else:
            raise ValueError('unexpected token in hierarchy: ' + t[:20])
    lines = text[cut:].split('\n')
    nframes = None
    start = None
    for k, line in enumerate(lines[:6]):
        s = line.strip()
        if s.startswith('Frames:'):
            nframes = int(s.split(':')[1])
        elif s.startswith('Frame Time:'):
            b.frame_time = float(s.split(':')[1])
            start = k + 1
    if nframes is None or start is None:
        raise ValueError('missing frame header')
    data = np.array(' '.join(lines[start:]).split(), dtype=np.float64)
    if data.size < nframes * col:
        raise ValueError('truncated motion data')
    b.frames = data[: nframes * col].reshape(nframes, col)
    if not np.all(np.isfinite(b.frames)):
        raise ValueError('non finite motion data')
    return b
