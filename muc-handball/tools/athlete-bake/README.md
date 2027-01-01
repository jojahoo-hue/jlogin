# athlete-bake : fabrication des corps des joueurs

Cet outil hors ligne transforme les données libres du projet **MakeHuman** en fichiers compacts que le
jeu charge dans le navigateur (`assets/athletes/`). Il n'est pas utilisé par le site en production :
on ne le relance que pour modifier les corps, les tenues, les coiffures ou les niveaux de détail.

## Données sources et licence

- Origine : projet MakeHuman (www.makehumancommunity.org), dépôt
  `makehumancommunity/makehuman` (dossier `makehuman/data/`) et données de la distribution officielle
  MakeHuman 1.1.1 (paquet `makehuman-data`, dossier `usr/share/makehuman/data/`) pour les peaux, les
  sourcils, les cils et les chaussures.
- Licence : les ressources graphiques de MakeHuman (maillage de base, cibles de morphing, textures,
  vêtements) sont publiées sous **CC0 1.0 Universal** (domaine public), voir la section C du
  `LICENSE.md` du dépôt. Le **code** de MakeHuman est sous AGPL : il n'est ni copié ni traduit ici,
  l'outil lit seulement les formats de données (`.obj`, `.target`, `.mhskel`, `.mhw`, `.mhclo`,
  `.npz`, `.png`).
- La liste exacte des fichiers utilisés, avec leur provenance, est écrite à chaque exécution dans
  `assets/athletes/LICENSE-MakeHuman-CC0.md`.
- Ce qui n'est **pas** repris : les cheveux de MakeHuman (ni maillage ni texture), les textures des
  chaussures (elles portent des motifs qui rappellent des marques), les textures de vêtements, les
  poses. Les tenues, les numéros et toutes les coiffures sont fabriqués par nous : la géométrie par
  cet outil, les motifs de boucles, de mèches et de tresses par le navigateur
  (`js/game/render/athlete/body/hairtex.js`), sans aucune image téléchargée.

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
Une fabrication partielle ne lit pas tous les fichiers sources : elle garde le fichier de licence
existant. Avant de livrer, toujours terminer par une fabrication complète (sans option), qui récrit
la liste de provenance.

Puis vérifier :

```sh
node --test tests/body.assets.test.mjs tests/body.loader.test.mjs tests/body.render.test.mjs
```

et regarder le résultat dans `dev/body.html` (par exemple `?cat=F&lineup=1`,
`?cat=M&id=9&view=face`, `?cat=F&id=2&pose=throw&view=three`).

## Ce que l'outil produit

| Fichier | Contenu |
|---|---|
| `manifest.json` | os, hiérarchie, os auxiliaires (`helpers`), niveaux, axes de morphologie, tables des coiffures, repères de la tenue, taille de chaque fichier (`bytes`). Manifeste complet (deux catégories) : il sert aux outils et aux tests, le jeu ne le télécharge pas |
| `manifest-f.json`, `manifest-m.json` | le même contenu pour une seule catégorie : c'est le manifeste que le jeu télécharge (moitié moins lourd, rien de l'autre équipe) |
| `f-l0.bin` … `f-l3.bin`, `m-l0.bin` … | un fichier par catégorie et par niveau de détail : positions, UV, poids de skinning (4 influences), écarts de morphologie quantifiés |
| `f-rig.bin`, `m-rig.bin` | articulations du squelette de jeu (53 os) et leurs écarts par axe |
| `skin-<f|m>-<dark|light>-<2048|1024>.jpg` | peau (deux textures de base par catégorie, teintées par joueur) avec les yeux |
| `scalp-<f|m>.png` | masque du cuir chevelu (cheveux ras, racines) : une rampe douce en travers de la lisière des cheveux, que le shader seuille avec un grain fin |
| `hair.webp` | atlas des sourcils (six formes) et des cils (niveaux de gris et transparence, teintés par joueur) |
| `LICENSE-MakeHuman-CC0.md` | licence et provenance exacte |

Budgets vérifiés par les tests : 12 Mo au plus pour le dossier ; avant que le match puisse commencer,
0,75 Mo au plus en qualité `low`, 1 Mo en `medium`, 1,6 Mo en `high` et `ultra` ; gros plans compris,
1,5 Mo au plus en `low` et 4,5 Mo ailleurs.

## Ce que le jeu télécharge, et quand

`manifest.py` (dernière étape de `bake.py`) fixe les niveaux de chaque qualité (`TIERS`), mesure les
fichiers et écrit les trois manifestes. Sans rien refabriquer, `python3 manifest.py <dossier>` récrit
les niveaux, les tailles et les manifestes d'un dossier existant.

`TIERS` donne, pour chaque qualité, le niveau montré par `setDetail(0)` (gros plan), `setDetail(1)`
(jeu) et `setDetail(2)` (loin). Le jeu ne demande que le gros plan et un seul autre détail : une qualité
ne cite donc que deux niveaux différents, car tout niveau cité est téléchargé (un test le vérifie).

| Qualité | Gros plan | Jeu | Avant le match (équipe féminine) | Ensuite, en arrière-plan |
|---|---|---|---|---|
| `low` | niveau 2 | niveau 3 | 0,55 Mo | 0,37 Mo |
| `medium` | niveau 0 | niveau 2 | 0,69 Mo | 2,05 Mo |
| `high`, `ultra` | niveau 0 | niveau 1 | 1,28 Mo | 2,05 Mo |

Le moteur (`js/game/render/athlete/body/assets.js`, `index.js`) attend le manifeste de la catégorie, le
squelette, le niveau du jeu et les textures, puis rend la main : le match peut commencer. Le niveau des
gros plans arrive ensuite, sans que personne l'attende. Tant qu'il n'est pas là, `setDetail(0)` montre
le niveau du jeu ; une fois arrivé, chaque joueur le prend à son prochain gros plan (jamais au milieu
d'un plan, sauf après 8 secondes pour un gros plan qui ne finit pas, comme le duel à 7 m).

Pannes : chaque téléchargement est abandonné si plus rien n'arrive pendant 30 secondes (`STALL_MS`).
Un fichier de géométrie ou un manifeste qui échoue fait échouer le chargement, avec une erreur qui
nomme le fichier. Une texture qui échoue est remplacée par une texture unie (`plain.js` : peau de la
teinte moyenne avec des yeux simples, sourcils simples, masque du crâne tiré de la géométrie), avec un
avertissement dans la console. Le niveau des gros plans qui échoue laisse le niveau du jeu en gros plan.

## Organisation du code

| Module | Rôle |
|---|---|
| `mh.py` | lecture des formats MakeHuman |
| `shapes.py` | athlète de référence par catégorie et axes de morphologie (visage, carrure, taille) |
| `rig.py` | squelette de jeu à 53 os, poids de skinning |
| `regions.py` | coordonnées le long des membres, repères des vêtements |
| `helpers.py` | os auxiliaires (épaule et hanche à mi-course, torsion répartie, tissu qui pend) et répartition des poids sur ces os |
| `parts.py` | peau, yeux, pièces liées au corps (sourcils, cils, chaussures) |
| `garments.py` | maillot, short, pantalon du gardien, chaussettes : découpe, drapé, UV |
| `hairstyles.py` | coiffures : coques extrudées du crâne (court, dégradé, afro, cheveux tirés), volumes (chignon, queue de cheval), tubes (tresses collées, locks) |
| `decimate.py` | niveaux de détail par effondrement d'arêtes |
| `textures.py` | textures de peau, yeux, masque du cuir chevelu, atlas des sourcils et des cils |
| `pack.py` | écriture binaire et quantification |
| `manifest.py` | niveaux de chaque qualité (`TIERS`), tailles des fichiers, écriture de `manifest.json` et des manifestes par catégorie |
| `provenance.py` | fichier de licence et de provenance |
| `bake.py` | point d'entrée |

## Coiffures

Aucune coiffure n'est une image plaquée sur un casque. `hairstyles.py` fabrique trois sortes de pièces,
toutes dessinées par le même matériau (un seul appel de dessin avec les sourcils et les cils) :

| Sorte | Coiffures | Principe |
|---|---|---|
| coque | court, dégradé, afro, cheveux tirés | la zone du crâne du maillage de peau, plus un vecteur d'extrusion par sommet (`ext`) ; le moteur l'empile en `hair.layers` couches par niveau de détail, découpées par le motif de boucles et par le masque du cuir chevelu |
| volume | chignon, queue de cheval | un noyau (ellipsoïde ou tube) extrudé de la même façon, sans masque |
| tube | tresses collées, locks | un tube par tresse ou par lock, avec ses coordonnées de motif (`huv`) |

Chaque pièce porte dans le manifeste `hair: { mode, curl, layers, hmax }` (`mode` : 1 boucles sur le
crâne, 2 boucles libres, 3 mèches peignées sur le crâne, 5 tresse, 6 lock). Les motifs (hauteur et
pente des boucles, mèches, relief des tresses) sont calculés dans le navigateur par `hairtex.js` ;
`materials.js` s'en sert pour la découpe, la teinte et le relief (chaque boucle a un côté éclairé).

Les locks ne passent pas par le décimateur : `LOCK_LEVELS` donne, pour chaque niveau de détail, la
part de locks gardée, le nombre de points et de côtés et l'épaisseur (moins de locks, plus grosses).
`Builder.add(level=...)` et `Part.lods` servent à cela.

À savoir côté moteur : les cheveux sont découpés par `alphaToCoverage`. three.js crée toujours un
tampon de dessin avec un canal alpha : le maillage des cheveux masque donc ce canal pendant son
dessin (`index.js`), sinon la page se voit à travers chaque bord de mèche.

## Visages des niveaux réduits

La qualité `medium` joue le match avec le niveau 2 et la qualité `low` avec le niveau 3 (voir `TIERS`
dans `manifest.py`). En gros plan, le jeu montre le niveau 0 aux joueurs les plus proches (quatre au
plus en `medium`), le niveau 2 en `low` ; les autres gardent le niveau du jeu, et tous le gardent tant
que le niveau des gros plans n'est pas arrivé. Un visage doit donc rester un visage sur ces niveaux :

- les sourcils existent à tous les niveaux (`BUDGET['brows']` : 192, 96, 48 puis 24 triangles) ;
- `FACE_FEATURES` rend les sommets des paupières et des lèvres plus chers pour le décimateur. Ils sont
  repérés par les poids des os du visage du squelette source (`orbicularis*`, `oris*` dans
  `default_weights.mhw`). Sans cela les paupières s'ouvrent en grand (regard fixe) et la bouche bâille
  dès le niveau 2 ;
- la peau du niveau 2 a 250 triangles de plus (1950) pour payer ces détails sans appauvrir le corps.

Pour juger un réglage : `dev/body.html?view=face&quality=medium&detail=1` (niveau 2) et
`quality=low&detail=2` (niveau 3), sur un homme et sur une femme. Avec `&lazy=1`, la page se dessine
sans attendre le niveau des gros plans, comme un match qui vient de commencer.

## Tenue : col, ourlets

- Col : la rangée `COLLAR_V` de chaque panneau du maillot est l'encolure, et près d'elle la hauteur
  dans la texture est la vraie distance à l'encolure. Le col est donc une bande horizontale en haut du
  panneau (`kit.js`, `guides.collarV`) : même largeur tout autour du cou, pas de marche à la couture
  d'épaule. Les sommets de l'encolure sont ramenés sur le corps le long de leurs arêtes, et le tissu
  s'en écarte suivant des normales lissées.
- Short : une doublure ferme l'ouverture de chaque jambe. Elle remonte de `HEM_RETURN_UP` et finit
  `HEM_RETURN_DEPTH` à l'intérieur de la cuisse : elle coupe la peau franchement, sans ligne
  déchiquetée quand le genou monte.
- Chaussettes : le haut reprend le tour de mollet de ses voisins (`top_fix`), il ne s'évase pas.

## Os auxiliaires

Le squelette de jeu garde ses 53 os. Pour que les épaules, les hanches et la tenue se déforment
comme sur une personne quand un bras monte au-dessus de la tête ou qu'une cuisse se lève,
`helpers.py` ajoute 18 os auxiliaires (9 par côté), décrits dans `manifest.helpers`
(`name`, `parent`, `at`). Les indices de skinning vont donc de 0 à 70. Ces os ne font pas partie
de `body.bones` : le moteur les place lui-même à partir des 53 os, dans
`js/game/render/athlete/body/helpers.js` (`body.finalizePose()`).

| Os | Rôle |
|---|---|
| `h_shoulder`, `h_hip` | la moitié de l'écart du bras ou de la cuisse : le pli de l'épaule et de l'aine ne s'écrase pas |
| `h_upperarm_sw`, `h_thigh_sw` | l'écart sans la torsion, pour le haut du membre |
| `h_upperarm_tw`, `h_elbow`, `h_wrist` | torsion répartie le long du bras et de l'avant-bras |
| `h_sleeve`, `h_short` | manche courte et jambe du short : le tissu pend, se resserre et remonte vers l'articulation |

Les constantes du tissu (longueur de la pente, resserrement, glissement) sont dans `helpers.js`
(`SLEEVE`, `SHORT`). La peau cachée sous la manche et sous le short est coupée un peu plus haut que
l'ourlet (`SLEEVE_SKIN`, `SHORTS_SKIN` dans `regions.py`) et rentrée vers l'axe du membre, pour
qu'elle ne traverse pas le tissu quand il remonte.

Pour changer une silhouette ou un visage : `shapes.py` (`REF_DETAILS`, `FACE_CONTROLS`,
`BODY_CONTROLS`). Pour la coupe des tenues : `regions.py` (hauteurs des ourlets) et `garments.py`
(`Outfit`). Pour le nombre de triangles : `BUDGET` dans `bake.py` et `TIERS` dans `manifest.py`. Pour les yeux et les
sourcils (`BROW_GROW`) : `textures.py`. Le choix des sourcils par catégorie (`BROWS_F`, `BROWS_M`),
la teinte du blanc de l'œil et celle du crâne sous les cheveux : `look.js` côté moteur.

Les autres équipes lisent `assets/athletes` à tout moment : fabriquer dans un dossier temporaire
(`--out` vers un dossier hors du site), lancer les tests, puis remplacer le dossier d'un seul coup.
