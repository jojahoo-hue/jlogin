"""Small rotation helpers on numpy arrays. Quaternions are (x, y, z, w); matrices act on column vectors."""
import numpy as np


def normalize(v, axis=-1):
    n = np.linalg.norm(v, axis=axis, keepdims=True)
    return v / np.where(n < 1e-12, 1.0, n)


def rot_x(deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], dtype=float)


def rot_y(a):
    """Rotation matrix about +Y for an angle in radians (scalar or array (F,))."""
    a = np.asarray(a, dtype=float)
    c, s = np.cos(a), np.sin(a)
    m = np.zeros(a.shape + (3, 3))
    m[..., 0, 0] = c; m[..., 0, 2] = s; m[..., 1, 1] = 1; m[..., 2, 0] = -s; m[..., 2, 2] = c
    return m


def shortest_arc(a, b):
    """Rotation matrices taking unit vectors a to unit vectors b by the smallest rotation. Shapes (..., 3)."""
    a = normalize(np.asarray(a, dtype=float))
    b = normalize(np.asarray(b, dtype=float))
    a, b = np.broadcast_arrays(a, b)
    v = np.cross(a, b)
    c = np.sum(a * b, axis=-1)
    out = np.zeros(a.shape[:-1] + (3, 3))
    k = np.zeros(a.shape[:-1] + (3, 3))
    k[..., 0, 1] = -v[..., 2]; k[..., 0, 2] = v[..., 1]
    k[..., 1, 0] = v[..., 2]; k[..., 1, 2] = -v[..., 0]
    k[..., 2, 0] = -v[..., 1]; k[..., 2, 1] = v[..., 0]
    f = 1.0 / np.maximum(1.0 + c, 1e-9)
    out[:] = np.eye(3)
    out += k + (k @ k) * f[..., None, None]
    # Opposite vectors: turn half a revolution about any perpendicular axis.
    opp = c < -1.0 + 1e-9
    if np.any(opp):
        aa = a[opp]
        ref = np.where(np.abs(aa[..., :1]) < 0.9, np.array([1.0, 0, 0]), np.array([0, 1.0, 0]))
        ax = normalize(np.cross(aa, ref))
        out[opp] = 2 * ax[..., :, None] * ax[..., None, :] - np.eye(3)
    return out


def mat_to_quat(m):
    """(..., 3, 3) -> (..., 4) xyzw, w >= 0."""
    m = np.asarray(m, dtype=float)
    q = np.empty(m.shape[:-2] + (4,))
    t = m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2]
    q[..., 3] = np.sqrt(np.maximum(0.0, 1 + t)) / 2
    q[..., 0] = np.sqrt(np.maximum(0.0, 1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2])) / 2
    q[..., 1] = np.sqrt(np.maximum(0.0, 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2])) / 2
    q[..., 2] = np.sqrt(np.maximum(0.0, 1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2])) / 2
    # Signs from the largest component for numerical safety.
    big = np.argmax(q, axis=-1)
    sx = np.sign(m[..., 2, 1] - m[..., 1, 2]); sy = np.sign(m[..., 0, 2] - m[..., 2, 0]); sz = np.sign(m[..., 1, 0] - m[..., 0, 1])
    sxy = np.sign(m[..., 0, 1] + m[..., 1, 0]); sxz = np.sign(m[..., 0, 2] + m[..., 2, 0]); syz = np.sign(m[..., 1, 2] + m[..., 2, 1])
    one = np.ones_like(sx)
    fix = lambda s: np.where(s == 0, 1.0, s)
    sx, sy, sz, sxy, sxz, syz = map(fix, (sx, sy, sz, sxy, sxz, syz))
    signs = np.stack([
        np.stack([one, sxy, sxz, sx], axis=-1),   # x largest
        np.stack([sxy, one, syz, sy], axis=-1),   # y largest
        np.stack([sxz, syz, one, sz], axis=-1),   # z largest
        np.stack([sx, sy, sz, one], axis=-1),     # w largest
    ], axis=-2)
    sel = np.take_along_axis(signs, big[..., None, None], axis=-2)[..., 0, :]
    q = q * sel
    q = np.where(q[..., 3:4] < 0, -q, q)
    return normalize(q)


def quat_to_mat(q):
    q = normalize(np.asarray(q, dtype=float))
    x, y, z, w = q[..., 0], q[..., 1], q[..., 2], q[..., 3]
    m = np.empty(q.shape[:-1] + (3, 3))
    m[..., 0, 0] = 1 - 2 * (y * y + z * z); m[..., 0, 1] = 2 * (x * y - z * w); m[..., 0, 2] = 2 * (x * z + y * w)
    m[..., 1, 0] = 2 * (x * y + z * w); m[..., 1, 1] = 1 - 2 * (x * x + z * z); m[..., 1, 2] = 2 * (y * z - x * w)
    m[..., 2, 0] = 2 * (x * z - y * w); m[..., 2, 1] = 2 * (y * z + x * w); m[..., 2, 2] = 1 - 2 * (x * x + y * y)
    return m


def quat_mul(a, b):
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack([
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz], axis=-1)


def quat_conj(q):
    return q * np.array([-1.0, -1.0, -1.0, 1.0])


def quat_continuous(q):
    """Flips signs along axis 0 so that successive quaternions stay in the same hemisphere."""
    q = q.copy()
    d = np.sum(q[1:] * q[:-1], axis=-1)
    flip = np.cumprod(np.where(d < 0, -1.0, 1.0), axis=0)
    q[1:] *= flip[..., None]
    return q


def quat_slerp(a, b, t):
    """Spherical interpolation, broadcasting; t scalar or array matching the leading shape."""
    a = np.asarray(a, dtype=float); b = np.asarray(b, dtype=float)
    t = np.asarray(t, dtype=float)[..., None] if np.ndim(t) else t
    d = np.sum(a * b, axis=-1, keepdims=True)
    b = np.where(d < 0, -b, b)
    d = np.clip(np.abs(d), 0, 1)
    th = np.arccos(d)
    s = np.sin(th)
    small = s < 1e-6
    s = np.where(small, 1.0, s)
    wa = np.where(small, 1 - t, np.sin((1 - t) * th) / s)
    wb = np.where(small, t, np.sin(t * th) / s)
    return normalize(wa * a + wb * b)


def quat_pow(q, t):
    """q ** t for unit quaternions (rotation scaled by t); t broadcastable to q[..., 0]."""
    q = np.where(q[..., 3:4] < 0, -q, q)
    v = q[..., :3]
    n = np.linalg.norm(v, axis=-1)
    ang = 2 * np.arctan2(n, q[..., 3])
    ax = v / np.where(n < 1e-12, 1.0, n)[..., None]
    h = ang * t / 2
    return np.concatenate([ax * np.sin(h)[..., None], np.cos(h)[..., None]], axis=-1)


def gaussian_smooth(x, sigma):
    """Gaussian filter along axis 0 with edge replication. sigma in samples; 0 disables."""
    if sigma <= 0:
        return x
    r = max(1, int(np.ceil(3 * sigma)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = [(r, r)] + [(0, 0)] * (x.ndim - 1)
    xp = np.pad(x, pad, mode='edge')
    out = np.zeros_like(x, dtype=float)
    for i, w in enumerate(k):
        out += w * xp[i:i + x.shape[0]]
    return out


def smooth_quats(q, sigma):
    """Light low-pass on a quaternion track (F, ..., 4): filter the components, renormalise."""
    if sigma <= 0:
        return q
    return normalize(gaussian_smooth(quat_continuous(q), sigma))


def sample_linear(x, t):
    """Linear interpolation of x (F, ...) at fractional frame indices t (N,)."""
    t = np.clip(np.asarray(t, dtype=float), 0, x.shape[0] - 1)
    i0 = np.minimum(np.floor(t).astype(int), x.shape[0] - 2) if x.shape[0] > 1 else np.zeros(len(t), dtype=int)
    f = (t - i0).reshape((-1,) + (1,) * (x.ndim - 1))
    i1 = np.minimum(i0 + 1, x.shape[0] - 1)
    return x[i0] * (1 - f) + x[i1] * f


def sample_quats(q, t):
    """Slerp sampling of a continuous quaternion track (F, J, 4) at fractional frames t (N,)."""
    t = np.clip(np.asarray(t, dtype=float), 0, q.shape[0] - 1)
    i0 = np.minimum(np.floor(t).astype(int), max(0, q.shape[0] - 2))
    i1 = np.minimum(i0 + 1, q.shape[0] - 1)
    f = (t - i0)
    return quat_slerp(q[i0], q[i1], np.broadcast_to(f[:, None], q[i0].shape[:-1]))
