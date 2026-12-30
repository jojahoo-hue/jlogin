"""Texture baking: skin atlases (with the eye texture packed into an unused area) and the atlas of the
eyebrow and eyelash cards."""

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from parts import EYE_RECT

HAIR_ATLAS = (1024, 256)  # width, height in pixels: eyebrows and eyelashes only (hair is geometry + a generated pattern)
# Slots (x, y, width, height) in pixels: six eyebrow shapes, then the eyelashes.
STRIP_SLOTS = {'brow0': (0, 0, 256, 128), 'brow1': (256, 0, 256, 128), 'brow2': (512, 0, 256, 128),
               'brow3': (0, 128, 256, 128), 'brow4': (256, 128, 256, 128), 'brow5': (512, 128, 256, 128),
               'lashes': (768, 0, 256, 256)}
PAD = 4
BROW_GROW = 5  # pixels of the atlas slot by which eyebrow strokes are thickened, each way


def strip_rect(slot):
    """Rectangle (u0, v0, u1, v1; v up) of a slot of the atlas, padding excluded."""
    w, h = HAIR_ATLAS
    x, y, sw, sh = STRIP_SLOTS[slot]
    return ((x + PAD) / w, 1 - (y + sh - PAD) / h, (x + sw - PAD) / w, 1 - (y + PAD) / h)


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def _uv_mask(size, uv, tris, grow):
    img = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(img)
    px = uv[:, 0] * size
    py = (1 - uv[:, 1]) * size
    for a, b, c in tris:
        d.polygon([(px[a], py[a]), (px[b], py[b]), (px[c], py[c])], fill=255, outline=255)
    for _ in range(grow // 2):
        img = img.filter(ImageFilter.MaxFilter(5))
    return np.asarray(img) > 0


def _uv_field(size, uv, tris, values):
    """Per-vertex values rasterised into texture space (0..1 image, interpolated inside the triangles)."""
    img = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(img)
    px = uv[:, 0] * size
    py = (1 - uv[:, 1]) * size
    order = np.argsort(values[tris].mean(axis=1))
    for a, b, c in tris[order]:
        v = float(values[[a, b, c]].mean())
        if v > 0:
            d.polygon([(px[a], py[a]), (px[b], py[b]), (px[c], py[c])], fill=int(v * 255), outline=int(v * 255))
    img = img.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(size / 256))
    return np.asarray(img).astype(np.float64) / 255.0


IRIS_CENTRES = ((296.6, 725.5), (722.6, 303.5))  # pixels in the 1024 px source eye texture
IRIS_RADIUS = 118.0


def prepare_eye(eye_png, up_dirs=None):
    """The MakeHuman eye texture repainted for a face seen from a few metres: a brown iris with a dark
    rim and a lighter lower half, an ivory sclera (never pure white) that darkens and reddens towards
    the corners, the shadow of the upper lid and lashes across the top of the eyeball, and a small
    catchlight. up_dirs: for each eyeball, the texture-space directions (v up) of "up" on the face and
    of "up and towards the key light" as (du, dv, lu, lv), or None for no lid shadow and no catchlight."""
    im = np.asarray(Image.open(eye_png).convert('RGB')).astype(np.float64) / 255.0
    lin = srgb_to_linear(im)
    h, w = lin.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    k = w / 1024.0
    out = lin.copy()
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    for i, (cx, cy) in enumerate(IRIS_CENTRES):
        d = np.hypot(xx - cx * k, yy - cy * k) / (IRIS_RADIUS * k)
        near = d < 2.9
        iris = np.clip((1.05 - d) / 0.09, 0, 1)
        up = np.zeros_like(d)
        if up_dirs is not None and up_dirs[i] is not None:
            du, dv, lu, lv = up_dirs[i]
            up = ((xx - cx * k) * du - (yy - cy * k) * dv) / (IRIS_RADIUS * k)
        # Iris: fibres from the source luminance, pupil, dark rim, lighter where the light comes out.
        fibre = np.clip(lum / 0.09, 0.35, 2.0)
        body = np.array([0.095, 0.042, 0.018])[None, None, :] * (0.55 + 0.45 * fibre[..., None])
        glow = 1 + 0.55 * np.clip(-up * 0.9 + 0.1, 0, 1) * _smooth(d, 0.35, 0.8)
        rim = 1 - 0.8 * _smooth(d, 0.72, 1.0)
        pupil = _smooth(d, 0.30, 0.40)
        brown = body * (glow * rim * (0.04 + 0.96 * pupil))[..., None]
        # Sclera: ivory, darker and a little red towards the corners.
        far = _smooth(d, 1.15, 2.6)
        sclera = lin * (0.92 - 0.30 * far)[..., None] * (np.array([1.0, 0.95, 0.90])[None, None, :] * (1 - far[..., None])
                                                         + np.array([1.0, 0.80, 0.74])[None, None, :] * far[..., None])
        mixed = sclera * (1 - iris[..., None]) + brown * iris[..., None]
        if up_dirs is not None and up_dirs[i] is not None:
            # The upper lid and its lashes shade the top of the eyeball: without it the eyes stare.
            mixed = mixed * (1 - 0.72 * _smooth(up, -0.25, 1.0))[..., None]
        out = np.where(near[..., None], mixed, out)
        if up_dirs is not None and up_dirs[i] is not None:
            px = cx * k + lu * IRIS_RADIUS * k * 0.36
            py = cy * k - lv * IRIS_RADIUS * k * 0.36
            spot = np.exp(-0.5 * (np.hypot(xx - px, yy - py) / (IRIS_RADIUS * k * 0.10)) ** 2)
            out = out + (np.array([0.95, 0.96, 1.0])[None, None, :] - out) * np.clip(spot * 1.1, 0, 1)[..., None]
    return Image.fromarray((linear_to_srgb(out) * 255 + 0.5).astype(np.uint8))


def sample_texture(png, uv, size=512):
    """Linear RGB of a texture at texture coordinates (v up), from a reduced copy."""
    im = Image.open(png).convert('RGB').resize((size, size), Image.BOX)
    lin = srgb_to_linear(np.asarray(im).astype(np.float64) / 255.0)
    x = np.clip((uv[:, 0] * size).astype(np.int64), 0, size - 1)
    y = np.clip(((1 - uv[:, 1]) * size).astype(np.int64), 0, size - 1)
    return lin[y, x]


def scalp_field(dark_png, uv, tris, pos, allowed, skin_lum, grow=0.08):
    """Where the scalp is, in texture space (0..1 image at the size of the source texture): the painted
    hair of the dark skin texture, inside the head area (allowed: per-vertex mask), with the hairline
    brought down by `grow` decimetres. -> (field, texels of painted hair outside it to clean to skin)."""
    img = Image.open(dark_png).convert('RGB')
    size = img.size[0]
    lum = srgb_to_linear(np.asarray(img).astype(np.float64) / 255.0) @ np.array([0.2126, 0.7152, 0.0722])
    # The head area with a margin: texture seams run over the skull and must not show.
    inside = np.asarray(Image.fromarray(_uv_mask(size, uv, tris[allowed[tris].any(axis=1)], 0))
                        .filter(ImageFilter.MaxFilter(2 * (size // 128) + 1)))
    m = np.clip((0.62 - lum / skin_lum) / 0.30, 0, 1) * inside
    t = tris[allowed[tris].all(axis=1)]
    e1, e2 = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]
    area_uv = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) * size * size
    area_3d = np.linalg.norm(np.cross(pos[t[:, 1]] - pos[t[:, 0]], pos[t[:, 2]] - pos[t[:, 0]]), axis=1)
    px_per_dm = float(np.median(np.sqrt(area_uv / np.maximum(area_3d, 1e-9))))
    im = Image.fromarray((m * 255).astype(np.uint8))
    im = im.filter(ImageFilter.GaussianBlur(size / 700))  # strands of the painted hair close up
    k = int(round(grow * px_per_dm))
    if k > 0:
        im = im.filter(ImageFilter.MaxFilter(2 * k + 1))
    # A smooth ramp across the hairline, about 6 texels of the runtime mask wide: the shader puts the
    # hairline on its middle and breaks it up with fine noise (no stair steps in close-ups).
    im = im.filter(ImageFilter.GaussianBlur(size / 180))
    # The limit of the head area is a polygon: soft where it crosses skin (ears, temples), untouched
    # along the borders of the texture islands.
    unused = ~_uv_mask(size, uv, tris, 0)
    soft = np.asarray(Image.fromarray(((inside | unused) * 255).astype(np.uint8))
                      .filter(ImageFilter.GaussianBlur(size / 220))).astype(np.float64) / 255.0
    field = np.clip(np.asarray(im).astype(np.float64) / 255.0, 0, 1) * soft
    # Painted hair left just outside the head area (around the ears) is cleaned to plain skin.
    small = size // 4
    k = 2 * int(round(0.13 * px_per_dm / 4)) + 1
    ring = np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).resize((small, small), Image.BILINEAR)
                      .filter(ImageFilter.MaxFilter(k)).resize((size, size), Image.BILINEAR)).astype(np.float64) / 255.0
    dark = np.clip((0.92 - lum / skin_lum) / 0.12, 0, 1)
    clean = np.asarray(Image.fromarray((np.clip(ring * dark, 0, 1) * 255).astype(np.uint8))
                       .filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(size / 500))).astype(np.float64) / 255.0
    return field, np.clip(clean * 1.5, 0, 1)


def write_scalp_mask(field, path, size=512):
    """The scalp field as a small greyscale image, sampled by the skin shader."""
    im = Image.fromarray((field * 255 + 0.5).astype(np.uint8)).resize((size, size), Image.LANCZOS)
    im.save(path, 'PNG', optimize=True)
    return os.path.basename(path)


def bake_skin(src_png, eye_img, uv, tris, face_vertices, field, out_base, sizes=(2048, 1024), quality=88, clean=None):
    """Writes <out_base>-<size>.jpg. Unused areas are flattened to the mean skin colour (smaller files,
    no dark bleeding in the mipmaps, no stray marks); the eye texture goes into EYE_RECT.
    face_vertices: mask of the vertices used to measure the mean skin colour; field: scalp_field().
    The painted hair of the scalp becomes skin with the same grain: the runtime tints the scalp of
    each athlete (shaved, cropped, under a hair mesh). Returns (files, mean linear skin colour)."""
    img = Image.open(src_png).convert('RGB')
    size = img.size[0]
    rgb = np.asarray(img).astype(np.float64) / 255.0
    used = _uv_mask(size, uv, tris, 24)
    wide = np.asarray(Image.fromarray((field * 255).astype(np.uint8)).resize((size, size), Image.BILINEAR)
                      .filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(3))).astype(np.float64) / 255.0
    wide = np.clip(wide * 2.0, 0, 1)
    if clean is not None:  # clean: more texels to turn into plain skin (scalp_field)
        extra = np.asarray(Image.fromarray((clean * 255).astype(np.uint8)).resize((size, size), Image.BILINEAR)).astype(np.float64) / 255.0
        wide = np.maximum(wide, extra)
    measure = _uv_mask(size, uv, tris[face_vertices[tris].all(axis=1)], 0) & (wide < 0.02)
    lin = srgb_to_linear(rgb)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    med = np.median(lum[measure])
    good = measure & (lum > 0.55 * med) & (lum < 1.8 * med)
    mean_lin = lin[good].mean(axis=0)
    core = wide > 0.98
    grain = np.clip((lum / max(float(lum[core].mean()), 1e-6)) ** 0.5, 0.75, 1.3)
    lin = lin * (1 - wide[..., None]) + mean_lin * grain[..., None] * wide[..., None]
    out = linear_to_srgb(np.clip(lin, 0, 1))
    out[~used] = linear_to_srgb(mean_lin)
    res = Image.fromarray((out * 255 + 0.5).astype(np.uint8))
    u0, v0, u1, v1 = EYE_RECT
    x0, x1 = int(round(u0 * size)), int(round(u1 * size))
    y0, y1 = int(round((1 - v1) * size)), int(round((1 - v0) * size))
    pad = 8
    res.paste(eye_img.resize((x1 - x0 + 2 * pad, y1 - y0 + 2 * pad), Image.LANCZOS), (x0 - pad, y0 - pad))
    res.paste(eye_img.resize((x1 - x0, y1 - y0), Image.LANCZOS), (x0, y0))
    files = {}
    for s in sizes:
        im = res if s == size else res.resize((s, s), Image.LANCZOS)
        path = f'{out_base}-{s}.jpg'
        im.save(path, 'JPEG', quality=quality, optimize=True, progressive=True)
        files[str(s)] = os.path.basename(path)
    return files, [float(x) for x in mean_lin]


# Tiles whose source reads as wire at game sizes: flatter luminance, denser alpha (gamma, alpha gain).


def _uv_interp(size, uv, tris, values):
    """Per-vertex values interpolated inside the triangles, in texture space (v up).
    -> (float image [size, size, k], bool mask of covered texels)."""
    values = np.asarray(values, dtype=np.float64)
    if values.ndim == 1:
        values = values[:, None]
    out = np.zeros((size, size, values.shape[1]))
    mask = np.zeros((size, size), dtype=bool)
    px = uv[:, 0] * size
    py = (1 - uv[:, 1]) * size
    for a, b, c in tris:
        x0, x1 = int(np.floor(min(px[a], px[b], px[c]))) - 1, int(np.ceil(max(px[a], px[b], px[c]))) + 1
        y0, y1 = int(np.floor(min(py[a], py[b], py[c]))) - 1, int(np.ceil(max(py[a], py[b], py[c]))) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
        if x1 <= x0 or y1 <= y0:
            continue
        den = (py[b] - py[c]) * (px[a] - px[c]) + (px[c] - px[b]) * (py[a] - py[c])
        if abs(den) < 1e-12:
            continue
        yy, xx = np.mgrid[y0:y1, x0:x1] + 0.5
        wa = ((py[b] - py[c]) * (xx - px[c]) + (px[c] - px[b]) * (yy - py[c])) / den
        wb = ((py[c] - py[a]) * (xx - px[c]) + (px[a] - px[c]) * (yy - py[c])) / den
        wc = 1 - wa - wb
        inside = (wa >= -0.08) & (wb >= -0.08) & (wc >= -0.08)  # a little past the edges: no gaps
        if not inside.any():
            continue
        w3 = np.clip(np.stack([wa, wb, wc], axis=-1), 0, 1)
        w3 /= w3.sum(axis=-1, keepdims=True)
        val = w3 @ values[[a, b, c]]
        out[y0:y1, x0:x1][inside] = val[inside]
        mask[y0:y1, x0:x1] |= inside
    return out, mask


def _crop_box(im, margin=6):
    a = np.asarray(im)[..., 3]
    ys, xs = np.where(a > 8)
    return (max(int(xs.min()) - margin, 0), max(int(ys.min()) - margin, 0),
            min(int(xs.max()) + margin + 1, im.size[0]), min(int(ys.max()) + margin + 1, im.size[1]))


def strip_crop(path):
    """Used rectangle (u0, v0, u1, v1; v up) of an eyebrow or eyelash texture."""
    im = Image.open(path).convert('RGBA')
    x0, y0, x1, y1 = _crop_box(im)
    return (x0 / im.size[0], 1 - y1 / im.size[1], x1 / im.size[0], 1 - y0 / im.size[1])


def _smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lash_alpha(im, lash):
    """Eyelashes that read at match distance: the sparse hairs of the source become a dense dark line
    along the upper lid (what draws an eye), fraying into the source hairs; the lower lashes, which
    turn into grey dots once alpha tested, are left out.
    lash: (uv, tris, t, upper) with t = 0 at the lid .. 1 at the tips and upper = 1 on the upper lid."""
    uv, tris, t, upper = lash
    size = im.size[0]
    field, mask = _uv_interp(size, uv, tris, np.stack([t, upper], axis=1))
    a0 = im.getchannel('A')
    hairs = np.asarray(a0.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.2))).astype(np.float64) / 255.0
    tt = field[..., 0]
    band = 1 - _smooth(tt, 0.2, 0.46)
    alpha = np.clip(band + hairs * 1.3 * (1 - _smooth(tt, 0.5, 0.95)), 0, 1) * mask * (field[..., 1] > 0.5)
    return Image.fromarray((alpha * 255 + 0.5).astype(np.uint8))


def bake_hair_atlas(strip_sources, out_path, lash=None, quality=86):
    """Eyebrow and eyelash cards in one greyscale atlas with alpha (WebP).
    strip_sources: {slot: png path}; lash: see lash_alpha()."""
    w, h = HAIR_ATLAS
    atlas = Image.new('RGBA', (w, h), (118, 118, 118, 0))
    for slot, path in strip_sources.items():
        im = Image.open(path).convert('RGBA')
        x0, y0, x1, y1 = _crop_box(im)
        if slot == 'lashes' and lash is not None:
            im.putalpha(lash_alpha(im, lash))
        crop = im.crop((x0, y0, x1, y1))
        arr = np.asarray(crop).astype(np.float64) / 255.0
        sx, sy, sw, sh = STRIP_SLOTS[slot]
        if slot.startswith('brow'):
            # A full, soft eyebrow: the source strokes are a few thin wisps, which read as a pencil
            # line once alpha tested. Grow them across the brow, then blur. The alpha keeps a ramp
            # from the core to the edge: the runtime thins each athlete's eyebrows along it.
            small = crop.resize((sw - 2 * PAD, sh - 2 * PAD), Image.LANCZOS)
            a = np.asarray(small.getchannel('A')).astype(np.float64) / 255.0
            grown = a.copy()
            for dy in range(1, BROW_GROW + 1):
                f = 1 - 0.5 * dy / BROW_GROW
                grown[dy:] = np.maximum(grown[dy:], a[:-dy] * f)
                grown[:-dy] = np.maximum(grown[:-dy], a[dy:] * f)
            soft = np.asarray(Image.fromarray((np.clip(grown * 1.5, 0, 1) * 255).astype(np.uint8))
                              .filter(ImageFilter.GaussianBlur(2.2))).astype(np.float64) / 255.0
            alpha = np.clip(soft * 1.35, 0, 1)
            # Tone: the strokes of the source stay a little darker than what was grown between them.
            fine = np.asarray(small.getchannel('A').filter(ImageFilter.GaussianBlur(0.7))).astype(np.float64) / 255.0
            lum = 0.2 * (1.25 - 0.5 * np.clip(fine * 1.4, 0, 1))
        else:
            small = crop.resize((sw - 2 * PAD, sh - 2 * PAD), Image.LANCZOS)
            alpha = np.asarray(small.getchannel('A')).astype(np.float64) / 255.0
            lum = np.full(alpha.shape, 0.2)
        g = linear_to_srgb(lum)
        out = np.dstack([g, g, g, alpha])
        atlas.paste(Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA'), (sx + PAD, sy + PAD))
    atlas.save(out_path, 'WEBP', quality=quality, method=6, exact=True)
