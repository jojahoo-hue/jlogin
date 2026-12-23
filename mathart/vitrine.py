"""Prépare le site public : uniquement les œuvres choisies, rien d'autre du dépôt.

Les identifiants à publier sont listés, un par ligne, dans selection.txt :

    2026-12-23-rosace-4f2a1c | Titre de l'œuvre

    python -m mathart.cli vitrine      # écrit dist/ (index.html + oeuvres/)
"""

import html
import os
import shutil

from mathart.original import lire_registre

PAGE = """<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{titre}</title><style>
body{{margin:0;background:#f7f5f0;color:#1d1b18;font:16px/1.5 Georgia,serif}}
header{{padding:56px 24px 28px;max-width:1200px;margin:auto}}
h1{{font-size:34px;font-weight:400;margin:0}}
main{{display:grid;gap:40px 28px;padding:0 24px 72px;max-width:1200px;margin:auto;
grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}}
figure{{margin:0}}img{{width:100%;display:block}}
figcaption{{padding-top:10px}}small{{color:#6b655c;display:block}}
</style></head><body><header><h1>{titre}</h1></header><main>
{cartes}
</main></body></html>
"""


def lire_selection(chemin):
    choix = []
    with open(chemin, encoding="utf-8") as f:
        for ligne in f:
            ligne = ligne.split("#")[0].strip()
            if ligne:
                ident, _, titre = (s.strip() for s in ligne.partition("|"))
                choix.append((ident, titre))
    return choix


def construire(selection="selection.txt", source="gallery/originaux", out="dist",
               titre="Géométries"):
    connues = {p["id"]: p for p in lire_registre(source)}
    choix = lire_selection(selection)
    inconnues = [i for i, _ in choix if i not in connues]
    if inconnues:
        raise SystemExit("Absentes du registre : " + ", ".join(inconnues))
    images = os.path.join(out, "oeuvres")
    shutil.rmtree(images, ignore_errors=True)
    os.makedirs(images)
    cartes = []
    for ident, nom in choix:
        p = connues[ident]
        shutil.copy(os.path.join(source, ident + ".svg"), images)
        nom = html.escape(nom or p["famille"].capitalize())
        cartes.append(f'<figure><img loading="lazy" src="oeuvres/{ident}.svg" alt="{nom}">'
                      f'<figcaption>{nom}<small>{p["famille"]}, {p["date"]}</small>'
                      f'</figcaption></figure>')
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(PAGE.format(titre=html.escape(titre), cartes="\n".join(cartes)))
    return len(cartes)
