# mathart : création et publication

## Principe

Deux dépôts séparés. L'atelier reste privé, seul le choix final devient public.

    jlogin (privé)                          mathart-galerie (public)
    ┌──────────────────────────┐            ┌─────────────────────┐
    │ tâche quotidienne        │            │ index.html          │
    │  → gallery/originaux/    │  vitrine   │ oeuvres/*.svg       │ → GitHub Pages
    │  → registre.json         │ ─────────► │                     │ → ton domaine
    │ selection.txt (ton choix)│   dist/    └─────────────────────┘
    └──────────────────────────┘

`dist/` ne contient que la page et les œuvres listées dans `selection.txt`.
Les fichiers personnels (`CLAUDE.md`, `context/`) n'y passent jamais.

## Originalité

`python -m mathart.cli original --count 3`

- 7 familles, à tour de rôle ; paramètres, palette et trait tirés pour chaque pièce.
- Une pièce trop proche d'une ancienne de la même famille est refusée.
- `registre.json` garde la recette : toute pièce peut être refaite, en plus grand si besoin.
- Les tracés sacrés (Sri Yantra, Métatron, Fleur de vie) gardent leur géométrie
  exacte et ne sont plus régénérés chaque jour.

## Étapes

1. Passer `jlogin` en privé (GitHub > Settings > General > Danger Zone).
2. Fusionner cette branche.
3. Remplacer les deux tâches quotidiennes par une seule : 3 œuvres par jour.
4. Chaque semaine, choisir 2 ou 3 œuvres et les inscrire dans `selection.txt`.
5. Créer le dépôt public `mathart-galerie`, y copier `dist/`, activer Pages
   (Settings > Pages > Deploy from a branch).
6. Automatiser la copie seulement après une première publication réussie à la main.
7. Brancher un nom de domaine.

Un SVG affiché en ligne peut être téléchargé par tous. Pour des œuvres à vendre
(pochoirs, tirages, NFT), publier un aperçu PNG et garder le SVG ici.
