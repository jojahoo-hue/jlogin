# athlete-bake : fabrication des corps des joueurs

Cet outil hors ligne transforme les données libres du projet **MakeHuman** en fichiers compacts que le
jeu charge dans le navigateur (`assets/athletes/`). Il n'est pas utilisé par le site en production :
on ne le relance que pour modifier les corps, les tenues, les coiffures ou les niveaux de détail.

## Données sources et licence

- Origine : projet MakeHuman (www.makehumancommunity.org), dépôt
  `makehumancommunity/makehuman` (dossier `makehuman/data/`) et données de la distribution officielle
  MakeHuman 1.1.1 (paquet `makehuman-data`, dossier `usr/share/makehuman/data/`) pour les peaux, les
  cheveux, les sourcils, les cils et les chaussures.
- Licence : les ressources graphiques de MakeHuman (maillage de base, cibles de morphing, textures,
  vêtements) sont publiées sous **CC0 1.0 Universal** (domaine public), voir la section C du
  `LICENSE.md` du dépôt. Le **code** de MakeHuman est sous AGPL : il n'est ni copié ni traduit ici,
  l'outil lit seulement les formats de données (`.obj`, `.target`, `.mhskel`, `.mhw`, `.mhclo`,
  `.npz`, `.png`).
- La liste exacte des fichiers utilisés, avec leur provenance, est écrite à chaque exécution dans
  `assets/athletes/LICENSE-MakeHuman-CC0.md`.
- Ce qui n'est **pas** repris : les textures des chaussures (elles portent des motifs qui rappellent
  des marques), les textures de vêtements, les poses. Les tenues, les numéros, les tresses, les locks
  et le chignon sont fabriqués par nous.

Les données téléchargées ne sont que lues, jamais exécutées : lancer Python avec `-I`, garder les
scripts hors des dossiers de données, et les fichiers `.npz` sont ouverts sans `pickle`.

## Relancer la fabrication

Prérequis : Python 3.10 ou plus récent, `numpy` et `Pillow` (avec la prise en charge de WebP).

```sh
python3 -I tools/athlete-bake/bake.py \
  --repo-data /chemin/vers/makehuman/makehuman/data \
  --dist-data /chemin/vers/makehuman-1.1.1/usr/share/makehuman/data \
  --out assets/athletes
```

Options : `--only F` ou `--only M` pour une seule catégorie (le manifeste existant est complété),
`--no-textures` pour ne refaire que la géométrie. Compter une à deux minutes pour les deux catégories.

Puis vérifier :

```sh
node --test tests/body.assets.test.mjs tests/body.render.test.mjs
```

et regarder le résultat dans `dev/body.html` (par exemple `?cat=F&lineup=1`,
`?cat=M&id=9&view=face`, `?cat=F&id=2&pose=throw&view=three`).

## Ce que l'outil produit

| Fichier | Contenu |
|---|---|
| `manifest.json` | os, hiérarchie, niveaux, axes de morphologie, tables des coiffures, repères de la tenue |
| `f-l0.bin` … `f-l3.bin`, `m-l0.bin` … | un fichier par catégorie et par niveau de détail : positions, UV, poids de skinning (4 influences), écarts de morphologie quantifiés |
| `f-rig.bin`, `m-rig.bin` | articulations du squelette de jeu (53 os) et leurs écarts par axe |
| `skin-<f|m>-<dark|light>-<2048|1024>.jpg` | peau (deux textures de base par catégorie, teintées par joueur) avec les yeux |
| `scalp-<f|m>.png` | masque du cuir chevelu (cheveux ras, racines) |
| `hair.webp` | atlas des cheveux, sourcils et cils (niveaux de gris et transparence, teintés par joueur) |
| `LICENSE-MakeHuman-CC0.md` | licence et provenance exacte |

Budgets vérifiés par les tests : 12 Mo au plus pour le dossier, 6 Mo au plus téléchargés pour un
match (une catégorie), 2,5 Mo au plus pour le niveau de qualité `low`.

## Organisation du code

| Module | Rôle |
|---|---|
| `mh.py` | lecture des formats MakeHuman |
| `shapes.py` | athlète de référence par catégorie et axes de morphologie (visage, carrure, taille) |
| `rig.py` | squelette de jeu à 53 os, poids de skinning |
| `regions.py` | coordonnées le long des membres, repères des vêtements |
| `parts.py` | peau, yeux, pièces liées au corps (sourcils, cils, chaussures) |
| `garments.py` | maillot, short, pantalon du gardien, chaussettes : découpe, drapé, UV |
| `hairstyles.py` | coiffures (tresses collées, locks, chignon, queue de cheval, afro, court) |
| `decimate.py` | niveaux de détail par effondrement d'arêtes |
| `textures.py` | textures de peau, yeux, masque du cuir chevelu, atlas des cheveux |
| `pack.py` | écriture binaire et quantification |
| `provenance.py` | fichier de licence et de provenance |
| `bake.py` | point d'entrée |

Pour changer une silhouette ou un visage : `shapes.py` (`REF_DETAILS`, `FACE_CONTROLS`,
`BODY_CONTROLS`). Pour la coupe des tenues : `regions.py` (hauteurs des ourlets) et `garments.py`
(`Outfit`). Pour le nombre de triangles : `BUDGET` et `TIERS` dans `bake.py`.
