"""Turns canonical source tracks (canon.convert) into game-ready clips: cut, turn into character space,
scale to the reference body, close loops, normalise the gait phase, re-solve the legs on the canonical
skeleton and pin the feet during their contact intervals."""
import numpy as np
import canon as C
from xform import (rot_y, mat_to_quat, quat_mul, quat_conj, quat_pow, quat_continuous, quat_to_mat,
                   sample_linear, sample_quats, gaussian_smooth, normalize)


# ---------------------------------------------------------------------------------------------
# Foot contacts on the source tracks

def contact_mask(t, side, v_max=0.9, h_max=0.055):
    """Boolean (F,): the ball of the foot is on the floor and nearly still. side 0 left, 1 right."""
    ball = t.ball[:, side]
    v = np.linalg.norm(np.gradient(ball, axis=0), axis=1) * t.fps
    slow = v < 0.3
    base = np.median(ball[slow, 1]) if slow.sum() > 5 else np.percentile(ball[:, 1], 10)
    base = min(base, np.percentile(ball[:, 1], 25))
    m = (v < v_max) & (ball[:, 1] < base + h_max)
    r = t.fps / C.SRC_FPS
    return _clean(m, min_len=max(2, int(round(5 * r))), max_gap=max(1, int(round(4 * r))))


def _clean(m, min_len, max_gap):
    m = m.copy()
    runs = _runs(~m)
    for a, b in runs:  # fill short gaps
        if a > 0 and b < len(m) and b - a <= max_gap:
            m[a:b] = True
    for a, b in _runs(m):  # drop short contacts
        if b - a < min_len:
            m[a:b] = False
    return m


def _runs(m):
    """[start, end) intervals where m is True."""
    d = np.diff(np.concatenate([[0], m.astype(int), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


def strikes(t, side, **kw):
    """Source frames at which the given foot lands (start of each contact interval)."""
    return [a for a, b in _runs(contact_mask(t, side, **kw)) if a > 0]


# ---------------------------------------------------------------------------------------------
# Character space

def heading_of(t, f0, f1, mode):
    """Yaw (radians) of the character's forward axis in the capture frame."""
    f0 = int(round(f0)); f1 = int(round(f1))
    d = t.root[f1] - t.root[f0]
    if mode == 'fwd':
        return float(np.arctan2(d[0], d[2]))
    if mode == 'back':
        return float(np.arctan2(-d[0], -d[2]))
    if mode == 'left':   # travels towards +X of the character
        return float(np.arctan2(-d[2], d[0]))
    if mode == 'right':
        return float(np.arctan2(d[2], -d[0]))
    if mode in ('hips', 'chest', 'body'):
        idx = [C.IDX['hips']] if mode == 'hips' else [C.IDX['upperChest']] if mode == 'chest' else [C.IDX['hips'], C.IDX['upperChest']]
        fw = np.zeros(3)
        for j in idx:
            fw += (quat_to_mat(t.q[f0:f1 + 1, j]) @ np.array([0, 0, 1.0])).mean(axis=0)
        return float(np.arctan2(fw[0], fw[2]))
    raise ValueError('heading mode ' + str(mode))


def to_character(t, frames, yaw, origin):
    """Samples the tracks at fractional source frames and expresses them in character space, in metres
    of the reference body. Returns dict q (N, NJ, 4), hips (N, 3), ankle (N, 2, 3), knee (N, 2, 3), ball (N, 2, 3)."""
    Ry = rot_y(-yaw)
    qy = mat_to_quat(Ry)
    k = C.LEG / t.leg
    q = quat_mul(qy, sample_quats(t.q, frames))
    hm = float(t.ankle_h.mean())
    o = np.array([origin[0], 0.0, origin[1]])

    def pts(p, h):
        p = (sample_linear(p, frames) - o) @ Ry.T
        p = p * k
        p[..., 1] = p[..., 1] - h * k + C.ANKLE_H
        return p

    out = {'q': q, 'hips': pts(t.root, hm), 'k': k}
    for key in ('ankle', 'knee', 'ball'):
        arr = getattr(t, key)
        out[key] = np.stack([pts(arr[:, s], t.ankle_h[s]) for s in range(2)], axis=1)
    out['wrist'] = np.stack([pts(t.wrist[:, s], hm) for s in range(2)], axis=1)
    return out


# ---------------------------------------------------------------------------------------------
# Legs on the canonical skeleton, feet pinned during contact

def _ramp_fill(vals, mask, ramp, loop):
    """vals (N, D) meaningful where mask; elsewhere decay linearly to zero over `ramp` samples from the nearest
    contact boundary value."""
    N = len(mask)
    out = np.zeros_like(vals)
    out[mask] = vals[mask]
    runs = _runs(mask)
    for a, b in runs:
        for r in range(1, ramp + 1):
            w = 1.0 - r / (ramp + 1.0)
            for idx, src in ((a - r, a), (b - 1 + r, b - 1)):
                if loop:
                    idx %= N
                elif idx < 0 or idx >= N:
                    continue
                if not mask[idx]:
                    cand = vals[src] * w
                    if np.linalg.norm(cand) > np.linalg.norm(out[idx]):
                        out[idx] = cand
    return out


def _pelvis_drop(q, hips, target, contacts, loop, reach=0.997, spread=4):
    """How far the pelvis must come down, per frame, for the planted feet to be within reach of straight legs
    (the pelvis drops rather than leaving a foot in the air). Spread over the neighbouring frames."""
    N = q.shape[0]
    Mh = quat_to_mat(q[:, 0])
    need = np.zeros(N)
    for s, side in enumerate('LR'):
        hip = hips + Mh @ C.OFFSET[C.IDX['thigh' + side]]
        d = target[:, s] - hip
        hor = np.hypot(d[:, 0], d[:, 2])
        lmax = reach * C.LEG
        n = -d[:, 1] - np.sqrt(np.maximum(lmax ** 2 - np.minimum(hor, lmax) ** 2, 0.0))
        need = np.maximum(need, np.where(contacts[:, s], np.maximum(n, 0.0), 0.0))
    if need.max() <= 0:
        return need
    pad = np.pad(need, spread * 3, mode='wrap' if loop else 'edge')
    wide = np.max(np.stack([np.roll(pad, k) for k in range(-spread, spread + 1)]), axis=0)
    kern = np.exp(-0.5 * (np.arange(-spread * 2, spread * 2 + 1) / (spread * 0.6)) ** 2)
    out = np.convolve(wide, kern / kern.sum(), mode='same')[spread * 3:spread * 3 + N]
    return np.maximum(out, need)


def solve_feet(ch, contacts, dt, velocity=(0.0, 0.0), loop=False, ramp=4, pin=True):
    """ch: dict from to_character (modified in place: q). contacts: (N, 2) bool. velocity: travel removed from
    an in-place cycle (x, z in m/s): the feet are pinned in the travelling frame.
    Returns ball positions (N, 2, 3) of the final pose."""
    q, hips = ch['q'], ch['hips']
    N = q.shape[0]
    tt = np.arange(N) * dt
    drift = np.stack([velocity[0] * tt, np.zeros(N), velocity[1] * tt], axis=1)
    target = ch['ankle'].copy()
    balls = np.zeros((N, 2, 3))
    ch['drop'] = 0.0
    for it in range(3 if pin else 1):
        drop = _pelvis_drop(q, hips, target, contacts, loop)
        hips[:, 1] -= drop
        ch['drop'] += float(drop.max())
        for s, side in enumerate('LR'):
            ank = C.solve_leg(q, hips, side, target[:, s], ch['knee'][:, s])
            balls[:, s] = C.level_foot(q, ank, side)
        if it == 2 or not pin:
            break
        for s in range(2):
            m = contacts[:, s]
            if not m.any():
                continue
            world = balls[:, s] + drift
            corr = np.zeros((N, 3))
            runs = _runs(m)
            if loop and len(runs) > 1 and runs[0][0] == 0 and runs[-1][1] == N:
                runs = runs[1:-1] + [(runs[-1][0], runs[0][1] + N)]
            for a, b in runs:
                idx = np.arange(a, b) % N
                w = world[idx].copy()
                if b > N:  # interval wrapping around a loop: unwrap the travel
                    w[idx < a] += np.array([velocity[0], 0, velocity[1]]) * (N * dt)
                planted = w.mean(axis=0)
                c = planted - w
                c[:, 1] = min(0.0, C.BALL_H - w[:, 1].min()) if it == 0 else 0.0
                corr[idx] = c
            target[:, s] += _ramp_fill(corr, m, ramp, loop)
    return balls


# ---------------------------------------------------------------------------------------------
# Clips

def _close_loop_quats(q):
    """q (N + 1, J, 4), first and last sample one period apart. Spreads the mismatch over the period."""
    N = q.shape[0] - 1
    err = quat_mul(q[N], quat_conj(q[0]))  # world-space rotation taking the start pose to the end pose
    p = (np.arange(N + 1) / N - 0.5)
    out = np.empty_like(q)
    for j in range(q.shape[1]):
        e = np.broadcast_to(err[j], (N + 1, 4))
        out[:, j] = quat_mul(quat_pow(e, -p), q[:, j])
    return out[:N]


def _close_loop_lin(x):
    N = x.shape[0] - 1
    p = (np.arange(N + 1) / N - 0.5).reshape((-1,) + (1,) * (x.ndim - 1))
    return (x - p * (x[N] - x[0]))[:N]


def loop_error(t, f0, f1):
    """Pose mismatch (radians, mean over joints) between two source frames, yaw and position ignored."""
    a = t.q[int(round(f0))]
    b = t.q[int(round(f1))]
    d = np.abs(np.sum(a * b, axis=-1)).clip(0, 1)
    return float(np.mean(2 * np.arccos(d)))


def make_cycle(t, f0, fr, f1, mode, fps=60, pin=True, lead='L'):
    """Gait cycle between two successive strikes of the same foot at source frames f0 and f1, the other foot
    striking at fr. lead says which foot strikes at f0; the result always has the LEFT strike at phase 0 and the
    RIGHT strike at phase 0.5. Returns a clip dict (in place, closed, phase-normalised)."""
    T = (f1 - f0) / t.fps
    N = 2 * int(round(T * fps / 2))
    p = np.arange(N + 1) / N
    frames = f0 + (f1 - f0) * p + (fr - f0 - (f1 - f0) / 2.0) * np.sin(np.pi * p) ** 2
    yaw = heading_of(t, f0, f1, mode)
    ch = to_character(t, frames, yaw, (t.root[int(round(f0)), 0], t.root[int(round(f0)), 2]))
    hips = ch['hips']
    vel = (hips[N] - hips[0]) / T
    vel[1] = 0
    tt = (p * T)[:, None]
    inplace = lambda x: x - (vel * tt if x.ndim == 2 else (vel * tt)[:, None, :])
    q = _close_loop_quats(quat_continuous(ch['q']))
    out = {'q': q, 'hips': _close_loop_lin(inplace(hips)), 'k': ch['k']}
    for key in ('ankle', 'knee', 'ball'):
        out[key] = _close_loop_lin(inplace(ch[key]))
    cm = np.stack([sample_mask(contact_mask(t, s), frames[:N]) for s in range(2)], axis=1)
    if lead == 'R':  # start the period half a cycle later, at the left strike
        for key in ('q', 'hips', 'ankle', 'knee', 'ball'):
            out[key] = np.roll(out[key], -N // 2, axis=0)
        out['q'] = quat_continuous(out['q'])
        cm = np.roll(cm, -N // 2, axis=0)
    # Centre the in-place cycle on the origin.
    c = out['hips'].mean(axis=0); c[1] = 0
    out['hips'] = out['hips'] - c
    for key in ('ankle', 'knee', 'ball'):
        out[key] = out[key] - c
    dt = T / N
    balls = solve_feet(out, cm, dt, velocity=(vel[0], vel[2]), loop=True, pin=pin)
    return {
        'kind': 'cycle', 'q': out['q'], 'hips': out['hips'], 'fps': N / T, 'duration': T,
        'velocity': [float(vel[0]), float(vel[2])], 'speed': float(np.hypot(vel[0], vel[2])),
        'stride': float(np.hypot(vel[0], vel[2]) * T), 'contacts': cm, 'balls': balls, 'scale': ch['k'], 'drop': out['drop'],
    }


def make_loop(t, f0, f1, mode='body', fps=30, yaw_add=0.0, pin=True):
    """Standing loop (no travel): closed over its whole length, both feet pinned where they stand."""
    T = (f1 - f0) / t.fps
    N = int(round(T * fps))
    frames = f0 + (f1 - f0) * np.arange(N + 1) / N
    yaw = heading_of(t, f0, f1, mode) + yaw_add
    mid = t.root[int(round(f0)):int(round(f1)) + 1].mean(axis=0)
    ch = to_character(t, frames, yaw, (mid[0], mid[2]))
    out = {'q': _close_loop_quats(quat_continuous(ch['q'])), 'hips': _close_loop_lin(ch['hips']), 'k': ch['k']}
    for key in ('ankle', 'knee', 'ball'):
        out[key] = _close_loop_lin(ch[key])
    cm = np.stack([sample_mask(contact_mask(t, s), frames[:N]) for s in range(2)], axis=1)
    balls = solve_feet(out, cm, T / N, loop=True, pin=pin)
    return {'kind': 'cycle', 'q': out['q'], 'hips': out['hips'], 'fps': N / T, 'duration': T, 'velocity': [0.0, 0.0],
            'speed': 0.0, 'stride': 0.0, 'contacts': cm, 'balls': balls, 'scale': ch['k'], 'drop': out['drop']}


def make_oneshot(t, f0, f1, yaw, fps=60, origin_frame=None, pin=True, flat='', toe=''):
    """One-shot action between two source frames. yaw: radians (heading of the character's +Z in the capture).
    flat: sides ('L', 'R' or 'LR') whose foot is known to stay planted for the whole clip; it is then forced flat
    on the floor. toe: sides whose foot stays planted on the ball of the foot, heel raised as the captured ankle
    height says. Both are for captures whose foot rotations are badly calibrated."""
    T = (f1 - f0) / t.fps
    N = int(round(T * fps)) + 1
    frames = f0 + (f1 - f0) * np.arange(N) / (N - 1)
    of = int(round(f0 if origin_frame is None else origin_frame))
    ch = to_character(t, frames, yaw, (t.root[of, 0], t.root[of, 2]))
    ch['q'] = quat_continuous(ch['q'])
    cm = np.stack([sample_mask(contact_mask(t, s), frames) for s in range(2)], axis=1)
    foot_len = float(np.linalg.norm(C.FOOT_VEC))
    rest = np.arcsin((C.ANKLE_H - C.BALL_H) / foot_len)
    for s, side in enumerate('LR'):
        if side not in flat and side not in toe:
            continue
        j = C.IDX['foot' + side]
        sole = quat_to_mat(ch['q'][:, j]) @ np.array([0.0, 0.0, 1.0])
        a = float(np.arctan2(sole[:, 0].mean(), sole[:, 2].mean()))  # heading of the planted foot
        qyaw = np.array([0.0, np.sin(a / 2), 0.0, np.cos(a / 2)])
        if side in flat:
            ch['q'][:, j] = qyaw
            ch['ankle'][:, s, 1] = C.ANKLE_H
        else:
            # Ball of the foot on the floor, heel raised as much as the captured ankle height says.
            h = np.maximum(ch['ankle'][:, s, 1], C.ANKLE_H)
            ch['ankle'][:, s, 1] = h
            th = np.arcsin(np.clip((h - C.BALL_H) / foot_len, -1, 1)) - rest
            qp = np.stack([np.sin(th / 2), np.zeros(N), np.zeros(N), np.cos(th / 2)], axis=1)
            ch['q'][:, j] = quat_mul(qyaw, qp)
        cm[:, s] = True
    balls = solve_feet(ch, cm, T / (N - 1), loop=False, pin=pin)
    return {'kind': 'oneshot', 'q': ch['q'], 'hips': ch['hips'], 'fps': (N - 1) / T, 'duration': T, 'velocity': [0.0, 0.0],
            'speed': 0.0, 'stride': 0.0, 'contacts': cm, 'balls': balls, 'scale': ch['k'], 'f0': f0, 'drop': ch['drop']}


def sample_mask(m, frames):
    idx = np.clip(np.round(frames).astype(int), 0, len(m) - 1)
    return m[idx]
