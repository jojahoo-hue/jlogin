# Documents de travail du chantier

Ce dossier contient les documents techniques utilisés pendant la construction du site et du jeu.
Ils sont en anglais et ne servent pas au fonctionnement du site : on peut mettre le site en ligne
sans ce dossier.

| Élément | Contenu |
|---|---|
| `SPEC.md` | Le cahier des charges : règles du jeu, découpage en modules, contrats entre modules, cibles de sensation de jeu |
| `THREE_R188_NOTES.md`, `THREE_R188_NOTES_DETAILS.md` | Les pièges du moteur 3D (three.js 0.188) rencontrés et la façon de les éviter |
| `notes/` | Les notes de chaque module : ce qui a été fait, ce qui reste fragile, comment reprendre |
| `reports/` | Les comptes rendus des passes de construction, de relecture, de correction et de vérification |

## À savoir avant de lire

- Les chemins qui commencent par `/tmp/claude-0/...` désignent un dossier de travail temporaire qui
  n'existe plus. Les scripts et les images cités à ces endroits ont disparu avec lui ; seuls les
  constats et les chiffres restent utiles. Le script de vérification de la page a été conservé dans
  `tools/site-test.mjs`.
- Les comptes rendus décrivent l'état du code au moment où ils ont été écrits. Un défaut signalé dans
  un compte rendu ancien peut avoir été corrigé depuis : les plus récents sont `derniere-*.json`,
  `retouches-*.json` et les vérifications (`verification-livraison.json`, puis
  `verification-retouches.json`).
- La simulation rejoue exactement le même match d'une fois sur l'autre dans un même moteur, mais
  Node et le navigateur s'écartent par arrondis au bout de quelques minutes de jeu (le score final
  peut différer). Un test qui prévoit dans Node ce que jouera le navigateur ne doit donc porter que
  sur le début d'un match.
- Pour reprendre le travail : lire `SPEC.md`, puis la note du module concerné, puis lancer
  `node --test tests/*.test.mjs` à la racine du site (environ six minutes) avant toute modification.

## Montrer le jeu seul

`node tools/demo/build.mjs <dossier de sortie>` (à lancer depuis la racine du site) fabrique une
démonstration du jeu seul : la page `tools/demo/demo.html`, le programme du jeu, le moteur 3D, les
joueurs, les mouvements et les polices, soit environ 130 fichiers et 10 Mo. Les équipes y portent des
noms neutres (« DOM » contre « VIS ») et le nom du club n'apparaît nulle part, ni à l'écran ni dans
les fichiers : la démonstration peut donc être montrée avant que le club ait validé le site. Le site
lui-même n'est pas modifié. Si une ligne du jeu que la démonstration reformule a changé, la
fabrication s'arrête et nomme cette ligne : il suffit alors de mettre à jour la liste `EDITS` du script.
