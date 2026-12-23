"""Œuvres originales : chaque pièce a ses propres paramètres, tirés d'une graine.

- la graine vient de la date, donc chaque pièce est reproductible ;
- les familles tournent : la moins récemment utilisée passe en premier ;
- une pièce trop proche d'une ancienne (même famille) est refusée et retirée ;
- la recette complète est conservée dans gallery/originaux/registre.json.

    python -m mathart.cli original --count 3
"""

import hashlib
import json
import math
import os
import random

import numpy as np

from mathart._svg import path, save_svg, svg_doc

GRID = 24                 # finesse de l'empreinte visuelle
SEUIL = 0.93              # au-delà, deux pièces sont jugées trop proches
ESSAIS = 60
REGISTRE = "registre.json"

# (fond, couleurs)
PALETTES = {
    "encre": ("#fbfaf6", ["#1b1b1b", "#1b1b1b", "#8c2f1b"]),
    "terre": ("#f4ead8", ["#7a2e12", "#c1692b", "#2f2a26"]),
    "indigo": ("#f3f4f8", ["#1d2a5b", "#3f5fa8", "#b3872f"]),
    "nuit": ("#10121c", ["#e9d8a6", "#ee9b00", "#94d2bd"]),
    "foret": ("#f2f3ea", ["#1f3d2b", "#5b7f3a", "#b5651d"]),
    "braise": ("#17100e", ["#f2c14e", "#f0702b", "#d8d2c4"]),
}


def _close(x, y):
    return np.append(x, x[0]), np.append(y, y[0])


# Chaque famille : tirer(rng) -> paramètres ; tracer(p) -> [(x, y, n° couleur)]

def _p_rosace(r):
    return {"branches": r.randint(5, 17),
            "couches": [{"rayon": round(r.uniform(.25, 1), 3),
                         "creux": round(r.uniform(.12, .75), 3),
                         "acuite": round(r.uniform(.6, 3), 2),
                         "phase": r.choice([0, .5])}
                        for _ in range(r.randint(5, 10))]}


def _t_rosace(p):
    t = np.linspace(0, 2 * np.pi, 2400, endpoint=False)
    out = []
    for i, c in enumerate(p["couches"]):
        w = np.abs(np.cos(p["branches"] * t / 2 + c["phase"] * np.pi)) ** c["acuite"]
        rad = c["rayon"] * (1 - c["creux"] * (1 - w))
        out.append((*_close(rad * np.cos(t), rad * np.sin(t)), i))
    return out


def _p_maurer(r):
    n = r.randint(2, 11)
    d = r.choice([k for k in range(17, 180) if math.gcd(k, 360) == 1])
    return {"n": n, "d": d, "contour": r.random() < .7}


def _t_maurer(p):
    k = np.arange(361) * math.radians(p["d"])
    s = np.sin(p["n"] * k)
    out = [(s * np.cos(k), s * np.sin(k), 0)]
    if p["contour"]:
        t = np.linspace(0, 2 * np.pi, 2400)
        s = np.sin(p["n"] * t)
        out.append((s * np.cos(t), s * np.sin(t), 2))
    return out


def _p_superformule(r):
    return {"m": r.randint(3, 16), "n1": round(r.uniform(.4, 6), 2),
            "n2": round(r.uniform(.5, 9), 2), "n3": round(r.uniform(.5, 9), 2),
            "echos": r.randint(8, 24), "torsion": round(r.uniform(-.9, .9), 3)}


def _t_superformule(p):
    t = np.linspace(0, 2 * np.pi, 1800, endpoint=False)
    q = p["m"] * t / 4
    rad = (np.abs(np.cos(q)) ** p["n2"] + np.abs(np.sin(q)) ** p["n3"]) ** (-1 / p["n1"])
    rad = rad / rad.max()
    out = []
    for i in range(p["echos"]):
        f = (i + 1) / p["echos"]
        a = t + p["torsion"] * (1 - f)
        out.append((*_close(f * rad * np.cos(a), f * rad * np.sin(a)), i))
    return out


def _p_harmonographe(r):
    a, b = r.choice([(2, 3), (3, 4), (3, 5), (4, 5), (5, 6), (5, 7), (1, 2), (5, 8)])
    return {"fx": [a, b], "fy": [b, a],
            "desaccord": [round(r.uniform(-.012, .012), 4) for _ in range(4)],
            "phases": [round(r.uniform(0, 2 * math.pi), 3) for _ in range(4)],
            "amortissement": round(r.uniform(.006, .02), 4)}


def _t_harmonographe(p):
    t = np.linspace(0, 150, 9000)
    e = np.exp(-p["amortissement"] * t)
    ph, de = p["phases"], p["desaccord"]
    x = e * (np.sin((p["fx"][0] + de[0]) * t + ph[0]) + np.sin((p["fx"][1] + de[1]) * t + ph[1]))
    y = e * (np.sin((p["fy"][0] + de[2]) * t + ph[2]) + np.sin((p["fy"][1] + de[3]) * t + ph[3]))
    return [(x, y, 0)]


def _p_epicycles(r):
    s = r.randint(3, 11)
    ks = r.sample([k for k in range(-4, 5) if k], 2)
    return {"symetrie": s, "frequences": [1] + [1 + s * k for k in ks],
            "amplitudes": [1, round(r.uniform(.25, .8), 3), round(r.uniform(.1, .5), 3)],
            "echos": r.randint(3, 9), "derive": round(r.uniform(.1, .7), 3)}


def _t_epicycles(p):
    t = np.linspace(0, 2 * np.pi, 3000, endpoint=False)
    out = []
    for i in range(p["echos"]):
        u = i / max(1, p["echos"] - 1)
        z = sum(a * (1 - p["derive"] * u if j else 1) * np.exp(1j * f * t)
                for j, (f, a) in enumerate(zip(p["frequences"], p["amplitudes"])))
        out.append((*_close(z.real, z.imag), i))
    return out


def _p_phyllotaxie(r):
    return {"angle": round(r.choice([137.508, 99.502, 77.955, 151.136]) + r.uniform(-.6, .6), 3),
            "graines": r.randint(180, 520), "cotes": r.choice([3, 4, 5, 6, 24]),
            "taille": round(r.uniform(.5, 1.05), 3), "croissance": round(r.uniform(.45, .7), 3)}


def _t_phyllotaxie(p):
    out, n = [], p["graines"]
    a = np.linspace(0, 2 * np.pi, p["cotes"] + 1)
    for k in range(1, n + 1):
        th, rad = math.radians(p["angle"]) * k, (k / n) ** p["croissance"]
        s = p["taille"] * (.35 + .65 * rad) / math.sqrt(n) * 1.1
        out.append((rad * math.cos(th) + s * np.cos(a + th),
                    rad * math.sin(th) + s * np.sin(a + th), k % 3))
    return out


def _p_courants(r):
    return {"tourbillons": [[round(r.uniform(-.75, .75), 3), round(r.uniform(-.75, .75), 3),
                             round(r.choice([-1, 1]) * r.uniform(.4, 1.4), 3)]
                            for _ in range(r.randint(3, 6))],
            "puits": round(r.uniform(-.25, .25), 3), "lignes": r.randint(90, 170)}


def _t_courants(p):
    n = p["lignes"]
    k = np.arange(n) + .5
    x = np.sqrt(k / n) * np.cos(2.399963 * k)
    y = np.sqrt(k / n) * np.sin(2.399963 * k)

    def champ(x, y):
        vx, vy = p["puits"] * x, p["puits"] * y
        for a, b, s in p["tourbillons"]:
            dx, dy = x - a, y - b
            q = dx * dx + dy * dy + .03
            vx, vy = vx - s * dy / q, vy + s * dx / q
        m = np.hypot(vx, vy) + 1e-9
        return vx / m, vy / m

    X, Y = [x], [y]
    for _ in range(130):
        a, b = champ(x, y)
        a, b = champ(x + .006 * a, y + .006 * b)
        x, y = x + .012 * a, y + .012 * b
        X.append(x)
        Y.append(y)
    X, Y = np.array(X), np.array(Y)
    out = []
    for i in range(n):
        dehors = np.nonzero(np.hypot(X[:, i], Y[:, i]) > 1)[0]
        fin = dehors[0] if len(dehors) else len(X)
        if fin > 8:
            out.append((X[:fin, i], Y[:fin, i], i))
    t = np.linspace(0, 2 * np.pi, 400)
    return out + [(np.cos(t), np.sin(t), 0)]


FAMILLES = {
    "rosace": (_p_rosace, _t_rosace),
    "maurer": (_p_maurer, _t_maurer),
    "superformule": (_p_superformule, _t_superformule),
    "harmonographe": (_p_harmonographe, _t_harmonographe),
    "epicycles": (_p_epicycles, _t_epicycles),
    "phyllotaxie": (_p_phyllotaxie, _t_phyllotaxie),
    "courants": (_p_courants, _t_courants),
}


def tracer(famille, params):
    """Courbes centrées et mises à l'échelle dans le disque unité."""
    courbes = FAMILLES[famille][1](params)
    m = max(float(np.hypot(x, y).max()) for x, y, _ in courbes) or 1.0
    return [(x / m, y / m, c) for x, y, c in courbes]


def empreinte(courbes):
    """Densité du trait sur une grille, indépendante des couleurs."""
    g = np.zeros((GRID, GRID))
    for x, y, _ in courbes:
        d = np.append(0, np.cumsum(np.hypot(np.diff(x), np.diff(y))))
        s = np.linspace(0, d[-1], max(2, int(d[-1] * GRID * 2)))
        i = np.clip(((np.interp(s, d, x) + 1) / 2 * GRID).astype(int), 0, GRID - 1)
        j = np.clip(((np.interp(s, d, y) + 1) / 2 * GRID).astype(int), 0, GRID - 1)
        np.add.at(g, (j, i), 1)
    g = np.sqrt(g)
    return np.round(g / g.max() * 15).astype(int)


def _hex(e):
    return "".join("%x" % v for v in e.ravel())


def proximite(a, b):
    """1.0 = même image ; compare deux empreintes hexadécimales."""
    u, v = (np.array([int(c, 16) for c in s], float) for s in (a, b))
    u, v = u - u.mean(), v - v.mean()
    n = np.linalg.norm(u) * np.linalg.norm(v)
    return float(u @ v / n) if n else 1.0


def rendre(piece, size, out_dir):
    fond, couleurs = PALETTES[piece["palette"]]
    r, elems = size * .44, []
    for x, y, c in tracer(piece["famille"], piece["params"]):
        d = "M" + "L".join(f"{size/2 + a*r:.1f},{size/2 - b*r:.1f}" for a, b in zip(x, y))
        elems.append(path(d, fill="none", stroke=couleurs[c % len(couleurs)],
                          stroke_width=f"{size * piece['trait']:.2f}",
                          stroke_linejoin="round", stroke_linecap="round"))
    return save_svg(svg_doc(size, elems, bg=fond), out_dir, piece["id"] + ".svg")


def lire_registre(out_dir):
    chemin = os.path.join(out_dir, REGISTRE)
    if not os.path.exists(chemin):
        return []
    with open(chemin, encoding="utf-8") as f:
        return json.load(f)


def _chercher(famille, date, registre):
    """Première variation assez dense et assez nouvelle, ou None si la famille est épuisée."""
    anciennes = [p["empreinte"] for p in registre if p["famille"] == famille]
    for essai in range(ESSAIS):
        graine = f"{date}/{len(registre)}/{famille}/{essai}"
        rng = random.Random(graine)
        params = FAMILLES[famille][0](rng)
        emp = empreinte(tracer(famille, params))
        if (emp > 0).mean() < .15:
            continue
        proche = max((proximite(_hex(emp), a) for a in anciennes), default=0.0)
        if proche < SEUIL:
            return famille, graine, rng, params, emp, proche
    return None


def creer(date, count=3, size=1400, out_dir="gallery/originaux"):
    """Crée `count` pièces nouvelles et les inscrit au registre."""
    registre, neuves = lire_registre(out_dir), []
    for _ in range(count):
        rang = {p["famille"]: i for i, p in enumerate(registre)}
        rng0 = random.Random(f"{date}/{len(registre)}")
        ordre = sorted(FAMILLES, key=lambda f: (rang.get(f, -1), rng0.random()))
        choix = next(filter(None, (_chercher(f, date, registre) for f in ordre)), None)
        if choix is None:
            print("Plus aucune famille ne donne de pièce assez nouvelle.")
            break
        famille, graine, rng, params, emp, proche = choix
        code = hashlib.sha256(graine.encode()).hexdigest()[:6]
        piece = {"id": f"{date}-{famille}-{code}", "date": date, "famille": famille,
                 "graine": graine, "params": params, "palette": rng.choice(sorted(PALETTES)),
                 "trait": round(rng.uniform(.0014, .0026), 5),
                 "proximite_max": round(proche, 3), "empreinte": _hex(emp)}
        rendre(piece, size, out_dir)
        registre.append(piece)
        neuves.append(piece)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, REGISTRE), "w", encoding="utf-8") as f:
        json.dump(registre, f, ensure_ascii=False, indent=1)
        f.write("\n")
    return neuves
