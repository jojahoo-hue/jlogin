# mocap-bake : la bibliothèque de mouvements du jeu

Cet outil fabrique `assets/motion/motion.bin`, `assets/motion/motion.json` et `assets/motion/CREDITS-CMU.md`
à partir de captures de mouvement de vraies personnes. Le jeu ne lit que ces trois fichiers : l'outil ne
tourne jamais dans le navigateur.

## Source des données

- Base : CMU Graphics Lab Motion Capture Database (Carnegie Mellon University), http://mocap.cs.cmu.edu/
- Fichiers lus : la conversion BVH de Bruce Hahne (cgspeed), « The Motionbuilder-friendly BVH Conversion
  Release of CMU's Motion Capture Database », 2 548 séquences rangées en `data/<sujet>/<sujet>_<essai>.bvh`.
- L'index des séquences (`cmu-mocap-index-text.txt`) et le fichier `READMEFIRST.txt` accompagnent cette
  conversion : ils décrivent le squelette, les noms d'articulations et les droits d'usage.

## Droits d'usage

Le site de CMU indique : « This data is free for use in research and commercial projects worldwide. »
Le fichier `READMEFIRST.txt` de la conversion BVH précise que CMU ne pose aucune restriction d'usage et que
l'auteur de la conversion n'en ajoute aucune. CMU demande en retour la mention suivante, reproduite dans
`assets/motion/CREDITS-CMU.md` :

> The data used in this project was obtained from mocap.cs.cmu.edu.
> The database was created with funding from NSF EIA-0196217.

Cette mention doit rester livrée avec le site (page de crédits ou fichier ci-dessus).

## Relancer la fabrication

Il faut Python 3 et numpy, rien d'autre. Depuis la racine du site :

```sh
python3 -I tools/mocap-bake/bake.py --src <dossier des .bvh> --out assets/motion --repo <clone git de la conversion BVH>
```

- `--src` : dossier où se trouvent (ou seront déposées) les séquences `NN_MM.bvh` utilisées.
- `--repo` : facultatif. Si une séquence manque dans `--src`, elle est extraite du clone avec
  `git show HEAD:data/<sujet>/<séquence>.bvh` (lecture seule).
- `--list` : affiche la table des mouvements sans rien calculer.
- `--only walk,jog` : calcule seulement ces mouvements, pour un essai, sans écrire les fichiers.

Le résultat est déterministe : relancer la commande sur les mêmes séquences redonne les mêmes fichiers, à
l'octet près. Après toute modification, lancer `node --test tests/motion.library.test.mjs` et regarder les
planches de `dev/motion.html` (`?sheet=<nom>&n=12`, `?all=1`, `?clip=<nom>&t=<secondes>`).

Les fichiers BVH sont des données téléchargées : l'outil les lit comme du texte et n'exécute rien de ce
qu'ils contiennent. L'option `-I` de Python évite de charger du code depuis le dossier courant.

## Ce que fait l'outil

| Fichier | Rôle |
|---|---|
| `bvh.py` | lecteur BVH minimal (hiérarchie, canaux, images) et cinématique directe |
| `xform.py` | rotations et quaternions avec numpy, lissage |
| `canon.py` | squelette canonique de 22 articulations, passage du squelette CMU à ce squelette, jambes et pieds |
| `process.py` | cap, contacts des pieds, pieds verrouillés, bouclage, normalisation de la phase |
| `clips.py` | la table : quelle séquence, quelles images, quels instants clés pour chaque mouvement |
| `bake.py` | ligne de commande, écriture des fichiers |

Étapes, pour chaque mouvement :

1. Lecture de la séquence. La première image des fichiers est une pose en T artificielle : elle est écartée.
   Les fichiers annoncent tous 120 images par seconde, mais les sujets 33, 34, 139, 141 et 143 ont été
   capturés à 60 : la durée des phases de vol (chute libre) le montre, et l'outil en tient compte
   (`FPS60_SUBJECTS` dans `clips.py`).
2. Lissage léger (gaussien, écart type de 10 ms) pour retirer le tremblement sans retirer la vie.
3. Passage au squelette canonique. Pour chaque articulation, on garde la rotation, dans le repère du
   personnage, qui mène de la pose en T de référence à la pose courante. La pose de repos des fichiers CMU
   n'est pas cette pose en T (jambes écartées de 20 degrés, tête relevée) : la différence est compensée.
   Les orteils sont recalculés (ceux de la capture ne sont pas fiables), et un pied dont l'orientation à
   plat est visiblement fausse est recalé.
4. Mise à l'échelle par la longueur de jambe : les longueurs sont exprimées en hauteurs de hanche.
5. Orientation : le personnage regarde ou avance vers +Z, sa gauche est vers +X, Y est la verticale.
6. Pieds : détection des appuis, pied verrouillé au sol pendant chaque appui (aucun glissement), bassin
   abaissé si une jambe tendue n'atteint pas son appui, aucun pied sous le sol.
7. Cycles de locomotion : sur place, bouclés sans raccord visible, et recalés pour que la phase avance
   linéairement avec le pied gauche qui se pose à 0 et le droit à 0,5. Vitesse, longueur de foulée et
   intervalles d'appui sont mesurés sur la capture.
8. Écriture : 30 ou 60 images par seconde, positions du bassin en flottants 32 bits, rotations en
   quaternions compressés sur 6 octets.

La bibliothèque est construite pour un droitier. Le chargeur (`js/game/render/athlete/motion/library.js`)
fournit le mouvement miroir pour les gauchers.

## Quelle capture est devenue quel mouvement

Total actuel : 27 mouvements, 287 Ko (limite fixée : 600 Ko).

| Nom | Mouvement | Type | Séquence CMU | Images source | Durée | Vitesse | Instants clés |
|---|---|---|---|---|---|---|---|
| `walk` | marche | cycle | 07_01 | 63 à 194 | 1,09 s | 1,49 m/s |   |
| `jog` | trot | cycle | 16_35 | 4 à 101 | 0,81 s | 2,93 m/s |   |
| `run` | course | cycle | 09_09 | 42 à 132 | 0,75 s | 3,57 m/s |   |
| `runFast` | course rapide | cycle | 127_08 | 46 à 123 | 0,64 s | 4,98 m/s |   |
| `backpedal` | pas en arrière | cycle | 09_12 | 1600 à 1729 | 1,07 s | 1,13 m/s |   |
| `sideLeft` | pas chassés vers la gauche (posture défensive basse, bras écartés) | cycle | 102_28 | 196 à 244 | 0,40 s | 2,99 m/s |   |
| `sideRight` | pas chassés vers la droite (posture défensive basse, bras écartés) | cycle | 102_27 | 85 à 140 | 0,46 s | 3,08 m/s |   |
| `dribbleWalk` | dribble en marchant, main droite | cycle | 06_04 (miroir) | 156 à 283 | 1,06 s | 1,48 m/s |   |
| `dribbleRun` | dribble en pleine course, main droite | cycle | 102_05 | 14 à 91 | 0,64 s | 5,04 m/s |   |
| `ready` | position d'attente sportive, avec ses balancements | cycle | 77_03 | 388 à 912 | 4,37 s |  |   |
| `guard` | garde défensive basse, bras écartés (pose fixe) | pose | 102_24 | 214 à 216 | 0,00 s |  |   |
| `throwStep` | tir en appui puissant par-dessus l'épaule, avec un pas sur le pied gauche | action | 124_01 | 385 à 500 | 0,96 s |  | cock 0,33 s, plant 0,38 s, release 0,50 s |
| `throwStand` | tir ou passe par-dessus l'épaule, les deux pieds au sol | action | 141_11 | 497 à 575 | 1,30 s |  | cock 0,37 s, release 0,57 s |
| `passUnder` | passe par en dessous | action | 124_12 | 575 à 715 | 1,17 s |  | release 0,58 s |
| `catchChest` | réception à deux mains devant le visage, ballon ramené à la poitrine | action | 141_11 | 440 à 497 | 0,95 s |  | contact 0,50 s |
| `catchHigh` | réception à deux mains au-dessus de la tête, avec un petit saut | action | 34_02 | 796 à 850 | 0,90 s |  | contact 0,33 s |
| `jumpOneFoot` | saut en course, impulsion pied gauche, réception pied droit | action | 127_25 | 15 à 190 | 1,46 s |  | takeoff 0,40 s, apex 0,67 s, land 0,99 s |
| `jumpReach` | deux pas d'élan, saut, bras droit tendu vers le haut | action | 124_06 | 255 à 500 | 2,04 s |  | takeoff 0,93 s, apex 1,30 s, land 1,68 s |
| `jumpBlock` | saut sur place, les deux bras levés (contre) | action | 124_05 | 330 à 500 | 1,42 s |  | takeoff 0,42 s, apex 0,68 s, land 0,95 s |
| `jumpTwoFoot` | saut vertical à pieds joints avec réception | action | 16_04 | 95 à 295 | 1,67 s |  | takeoff 0,54 s, apex 0,83 s, land 1,14 s |
| `slideLeft` | déplacement défensif en diagonale, vers l'avant gauche | action | 102_24 | 20 à 216 | 1,63 s |  |   |
| `slideRight` | déplacement défensif en diagonale, vers l'avant droit | action | 102_25 | 40 à 250 | 1,75 s |  |   |
| `squatLow` | flexion complète et remontée (parade basse du gardien) | action | 13_29 | 3820 à 4130 | 2,58 s |  | bottom 1,33 s |
| `getUpSide` | se relever, couché sur le côté | action | 140_03 | 220 à 760 | 4,50 s |  | up 4,00 s |
| `getUpFront` | se relever, couché sur le ventre | action | 140_01 | 250 à 620 | 3,08 s |  | up 2,58 s |
| `celebrate` | joie : course sautillante, les deux bras levés | action | 142_09 | 1480 à 1700 | 1,83 s |  |   |
| `dejected` | déception : tête basse, main au visage | action | 79_71 | 100 à 520 | 3,50 s |  |   |

Les vitesses sont celles d'un corps de référence de 1,80 m. Les instants clés sont comptés depuis le début
du mouvement : `cock` (bras armé), `plant` (pose du pied d'appui), `release` (lâcher), `contact`
(ballon dans les mains), `takeoff` (impulsion), `apex` (sommet), `land` (réception), `bottom` (point bas),
`up` (debout).

## Mouvements absents ou imparfaits

La base CMU ne contient pas de handball. Les mouvements viennent du baseball, du basket, du football
américain et d'exercices. Ce qui manque ou reste approximatif :

- pas de tir en suspension de handball : `jumpOneFoot` donne les jambes (impulsion pied gauche, genoux
  groupés car le sujet franchit un obstacle), `jumpReach` donne un saut avec le bras droit levé, et le bras
  de tir doit venir de `throwStep` ;
- pas de tir avec trois pas d'élan, pas de dribble sur place, pas de fente latérale de gardien ;
- pas de sprint : la course la plus rapide est à 5 m/s (un sprint de handballeur dépasse 7 m/s) ;
- le pas en arrière est une marche (1,1 m/s), pas un recul rapide ;
- `throwStand` et `catchChest` viennent du sujet 141, dont les pieds sont mal calibrés : ses deux pieds sont
  posés d'autorité (pied avant à plat, pied arrière sur la pointe) ;
- les clavicules et les doigts ne portent aucune donnée dans ces fichiers.

Pour ajouter un mouvement : repérer la séquence dans l'index, l'ajouter à `clips.py`, relancer la
fabrication, regarder la planche de profil et de face, puis compléter les tests.
