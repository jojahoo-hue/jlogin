"""Binary packing of the baked athletes: one .bin per (category, level) plus a JSON manifest."""

import numpy as np


class BinWriter:
    def __init__(self):
        self.chunks = []
        self.size = 0

    def add(self, array, dtype):
        """Appends an array (4-byte aligned) -> [byte offset, element count]."""
        a = np.ascontiguousarray(np.asarray(array).astype(dtype))
        pad = (-self.size) % 4
        if pad:
            self.chunks.append(b'\0' * pad)
            self.size += pad
        off = self.size
        b = a.tobytes()
        self.chunks.append(b)
        self.size += len(b)
        return [off, int(a.size)]

    def write(self, path):
        with open(path, 'wb') as f:
            for c in self.chunks:
                f.write(c)
        return self.size


def quantise_positions(pos):
    """float (n,3) -> uint16 (n,3) with [min, scale] so that p = min + q * scale."""
    lo = pos.min(axis=0)
    hi = pos.max(axis=0)
    scale = np.maximum(hi - lo, 1e-9) / 65535.0
    q = np.floor((pos - lo) / scale + 0.5)
    return np.clip(q, 0, 65535).astype(np.uint16), [float(x) for x in lo], [float(x) for x in scale]


def encode_delta(writer, delta, threshold=1.0e-4, step=2.5e-4):
    """Stores a displacement field (n,3) in metres. Returns None when it is negligible.
    Dense or sparse, 8 or 16 bits, whichever is smaller for the wanted precision."""
    mag = np.abs(delta).max(axis=1)
    sel = np.where(mag > threshold)[0]
    if len(sel) == 0:
        return None
    n = len(delta)
    peak = float(np.abs(delta).max())
    bits = 8 if peak / 127.0 <= step else 16
    qmax = 127 if bits == 8 else 32767
    scale = peak / qmax
    dtype = np.int8 if bits == 8 else np.int16
    bytes_per = 3 if bits == 8 else 6
    dense = n * bytes_per <= len(sel) * (bytes_per + 2)
    out = {'bits': bits, 'scale': scale}
    if dense:
        q = np.floor(delta / scale + 0.5)
        out['dense'] = writer.add(q.reshape(-1), dtype)
    else:
        q = np.floor(delta[sel] / scale + 0.5)
        out['idx'] = writer.add(sel, np.uint16)
        out['val'] = writer.add(q.reshape(-1), dtype)
    return out
