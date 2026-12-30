"""Texture baking: skin atlases (with the eye texture packed into an unused area) and the hair atlas."""

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from parts import EYE_RECT

HAIR_ATLAS = (1024, 1152)  # width, height in pixels
HAIR_TILE = 512
HAIR_TILES = {'afro01': (0, 0), 'proc': (1, 0), 'ponytail01': (0, 1), 'short04': (1, 1)}
STRIP_SLOTS = {'brow0': 0, 'brow1': 1, 'brow2': 2, 'lashes': 3}  # 256 x 128 slots under the tiles
PAD = 4
BROW_GROW = 5  # pixels of the atlas slot by which eyebrow strokes are thickened, each way


def hair_rect(name):
    """Rectangle (u0, v0, u1, v1) of a hair tile in the atlas (v up), padding excluded."""
    w, h = HAIR_ATLAS
    col, row = HAIR_TILES[name]
    x0, y0 = col * HAIR_TILE + PAD, row * HAIR_TILE + PAD
    x1, y1 = (col + 1) * HAIR_TILE - PAD, (row + 1) * HAIR_TILE - PAD
    return (x0 / w, 1 - y1 / h, x1 / w, 1 - y0 / h)


def strip_rect(slot):
    w, h = HAIR_ATLAS
    i = STRIP_SLOTS[slot]
    x0, y0 = i * 256 + PAD, 2 * HAIR_TILE + PAD
    x1, y1 = (i + 1) * 256 - PAD, h - PAD
    return (x0 / w, 1 - y1 / h, x1 / w, 1 - y0 / h)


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
    """The MakeHuman eye texture with a dark brown iris, a shaded sclera and a painted catchlight.
    up_dirs: for each eyeball, the texture-space direction (du, dv with v up) of "up and towards the
    key light" on the face, or None for no catchlight."""
    im = np.asarray(Image.open(eye_png).convert('RGB')).astype(np.float64) / 255.0
    lin = srgb_to_linear(im)
    h, w = lin.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    k = w / 1024.0
    out = lin.copy()
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    for i, (cx, cy) in enumerate(IRIS_CENTRES):
        d = np.hypot(xx - cx * k, yy - cy * k) / (IRIS_RADIUS * k)
        near = d < 2.6
        iris = np.clip((1.06 - d) / 0.08, 0, 1)
        # Dark brown iris with its fibres (from the source luminance), darker rim.
        fibre = np.clip(lum / 0.09, 0.0, 2.2)
        brown = np.array([0.085, 0.040, 0.018])[None, None, :] * fibre[..., None]
        rim = 1 - 0.55 * np.clip((d - 0.78) / 0.25, 0, 1)
        brown = brown * rim[..., None]
        # Sclera: a little darker and warmer, shaded towards the lids.
        shade = 0.74 - 0.34 * np.clip((d - 1.10) / 1.0, 0, 1)
        sclera = lin * shade[..., None] * np.array([1.0, 0.93, 0.86])[None, None, :]
        mixed = sclera * (1 - iris[..., None]) + brown * iris[..., None]
        if up_dirs is not None and up_dirs[i] is not None:
            # The upper lid shades the top of the eyeball: without it the eyes stare.
            du, dv = up_dirs[i]
            up = ((xx - cx * k) * du - (yy - cy * k) * dv) / (IRIS_RADIUS * k)
            mixed = mixed * (1 - 0.38 * np.clip((up - 0.15) / 1.0, 0, 1))[..., None]
        out = np.where(near[..., None], mixed, out)
        if up_dirs is not None and up_dirs[i] is not None:
            px = cx * k + du * IRIS_RADIUS * k * 0.42
            py = cy * k - dv * IRIS_RADIUS * k * 0.42
            spot = np.exp(-0.5 * (np.hypot(xx - px, yy - py) / (IRIS_RADIUS * k * 0.09)) ** 2)
            out = out + (np.array([0.9, 0.92, 0.95])[None, None, :] - out) * (spot * 0.6)[..., None]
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
HAIR_TONE = {'afro01': (0.28, 2.6)}


def _grey_alpha(path, size, used=None, tone=(0.62, 1.0)):
    im = Image.open(path).convert('RGBA')
    a = np.asarray(im).astype(np.float64) / 255.0
    if used is not None:
        uv, tris = used
        a[..., 3] *= _uv_mask(im.size[0], uv, tris, 6)
    lum = srgb_to_linear(a[..., :3]) @ np.array([0.2126, 0.7152, 0.0722])
    alpha = a[..., 3]
    wsum = alpha.sum()
    mean = (lum * alpha).sum() / max(wsum, 1e-9)
    lum = lum / max(mean, 1e-6)
    lum = np.clip(0.2 * lum ** tone[0], 0, 1)  # normalised around 0.2, baked highlights compressed
    alpha = np.clip(alpha * tone[1], 0, 1)
    # Bleed the luminance of opaque pixels into transparent ones (no dark fringes when filtered).
    g = linear_to_srgb(lum)
    g = np.where(alpha > 0.02, g, linear_to_srgb(0.2))
    out = np.dstack([g, g, g, alpha])
    res = Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA')
    return res.resize(size, Image.LANCZOS)


def _noise(rng, h, w, sx, sy):
    """Smooth noise in 0..1 with feature sizes sx, sy (pixels)."""
    n = rng.random((max(2, h // sy + 2), max(2, w // sx + 2)))
    im = Image.fromarray((n * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(im).astype(np.float64) / 255.0


def paint_proc_tile(size, strips):
    """Our own hair patterns (greyscale, opaque): a plait for braids, a matted rope for locks, combed
    strands for the bun. strips: {name: (u0, v0, u1, v1)} inside the tile, v up."""
    rng = np.random.default_rng(11)
    lum = np.full((size, size), 0.2)
    for name, (u0, v0, u1, v1) in strips.items():
        x0, x1 = int(u0 * size), int(u1 * size)
        y0, y1 = int((1 - v1) * size), int((1 - v0) * size)
        h, w = y1 - y0, x1 - x0
        yy, xx = np.mgrid[0:h, 0:w]
        across = (yy + 0.5) / h  # 0..1 across the strand
        if name == 'plait':
            period = w / 22.0
            side = np.where(across < 0.5, 1.0, -1.0)
            phase = xx / period + side * (across - 0.5) * 1.6 + np.where(across < 0.5, 0.0, 0.5)
            knot = 0.5 + 0.5 * np.cos(2 * np.pi * phase)
            edge = np.sin(np.pi * across) ** 0.6
            centre = 1 - 0.55 * np.exp(-((across - 0.5) / 0.07) ** 2)
            pat = (0.18 + 0.82 * knot ** 0.8) * edge * centre
            pat *= 0.85 + 0.3 * _noise(rng, h, w, 3, 2)
        elif name == 'lock':
            twist = 0.5 + 0.5 * np.cos(2 * np.pi * (xx / (w / 14.0) + across * 0.9))
            pat = (0.45 + 0.35 * twist) * np.sin(np.pi * across) ** 0.5
            pat *= 0.55 + 0.9 * _noise(rng, h, w, 4, 3) * _noise(rng, h, w, 9, 2)
        else:
            pat = 0.35 + 0.9 * _noise(rng, h, w, 40, 2) * (0.6 + 0.8 * _noise(rng, h, w, 6, 1))
            pat *= 0.8 + 0.4 * np.sin(np.pi * across)
        pat = pat / pat.mean() * 0.2
        # Bleed the pattern a few pixels around the strip so that filtering stays clean.
        pad = 3
        lum[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad] = float(pat.mean())
        lum[y0:y1, x0:x1] = pat
    g = linear_to_srgb(np.clip(lum, 0, 1))
    out = np.dstack([g, g, g, np.ones_like(g)])
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA')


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


def bake_hair_atlas(dist, hair_names, strip_sources, out_path, used=None, proc_strips=None, quality=84):
    """Greyscale hair, eyebrow and eyelash textures in one atlas with alpha (WebP).
    strip_sources: {slot: png path} for the eyebrow and eyelash slots.
    used: {hair name: (uv, tris)}; texels no triangle uses are made transparent (stray marks removed)."""
    w, h = HAIR_ATLAS
    atlas = Image.new('RGBA', (w, h), (118, 118, 118, 0))
    for name in hair_names:
        folder = os.path.join(dist, 'hair', name)
        tex = [f for f in os.listdir(folder) if f.endswith('_diffuse.png')][0]
        col, row = HAIR_TILES[name]
        inner = HAIR_TILE - 2 * PAD
        im = _grey_alpha(os.path.join(folder, tex), (inner, inner), (used or {}).get(name), HAIR_TONE.get(name, (0.62, 1.0)))
        atlas.paste(im, (col * HAIR_TILE + PAD, row * HAIR_TILE + PAD))
    if proc_strips:
        col, row = HAIR_TILES['proc']
        inner = HAIR_TILE - 2 * PAD
        atlas.paste(paint_proc_tile(inner, proc_strips), (col * HAIR_TILE + PAD, row * HAIR_TILE + PAD))
    for slot, path in strip_sources.items():
        im = Image.open(path).convert('RGBA')
        x0, y0, x1, y1 = _crop_box(im)
        crop = im.crop((x0, y0, x1, y1))
        arr = np.asarray(crop).astype(np.float64) / 255.0
        g = np.full(arr.shape[:2], float(linear_to_srgb(0.2)))
        out = np.dstack([g, g, g, arr[..., 3]])
        crop = Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA')
        i = STRIP_SLOTS[slot]
        crop = crop.resize((256 - 2 * PAD, 128 - 2 * PAD), Image.LANCZOS)
        if slot.startswith('brow'):
            # A full, soft eyebrow: the source strokes are a few thin wisps, which read as a pencil
            # line once alpha tested. Grow them across the brow, then blur.
            a = np.asarray(crop.getchannel('A')).astype(np.float64) / 255.0
            grown = a.copy()
            for dy in range(1, BROW_GROW + 1):
                f = 1 - 0.5 * dy / BROW_GROW
                grown[dy:] = np.maximum(grown[dy:], a[:-dy] * f)
                grown[:-dy] = np.maximum(grown[:-dy], a[dy:] * f)
            alpha = Image.fromarray((np.clip(grown * 1.5, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6))
            crop.putalpha(alpha.point(lambda v: min(255, int(v * 1.35))))
        atlas.paste(crop, (i * 256 + PAD, 2 * HAIR_TILE + PAD))
    atlas.save(out_path, 'WEBP', quality=quality, method=6)
