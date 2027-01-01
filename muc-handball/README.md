# Site du MUC Handball

Ce dossier contient le site du **Martinique Université Club Handball** : une page de présentation du club
et un jeu de handball en 3D qui se joue directement dans le navigateur.

Le site a un seul but : donner envie de venir jouer au club. Le visiteur joue un match, lit pourquoi le
handball vaut le coup, trouve le groupe qui correspond à son âge, puis écrit au club.

Ce document s'adresse à la personne du club qui s'occupe du site. Il n'y a pas besoin de savoir programmer.

---

## 1. Ce que fait le site, et ce qu'il ne fait pas

- **Une seule page** (`index.html`) : le jeu, pourquoi le handball, le club, les groupes par âge,
  l'inscription en trois étapes, le formulaire « Écris au club », les questions fréquentes.
- **Le jeu** s'ouvre en plein écran quand on clique sur « Jouer ». Ses joueuses, ses joueurs et leurs
  mouvements ne sont téléchargés qu'à ce moment-là : la page elle-même reste légère et rapide, même sur
  téléphone. Pour que le jeu s'ouvre vite, le navigateur met de côté son programme (environ 0,6 Mo) pendant
  que le visiteur lit le haut de la page, une fois celle-ci affichée. Il ne le fait pas si le téléphone est
  en économie de données ou si la connexion est lente.
- **Le formulaire n'envoie rien lui-même.** Il prépare un message, puis ouvre la messagerie du visiteur
  (ou lui propose de copier le texte). C'est le visiteur qui appuie sur « Envoyer ». Le club reçoit donc un
  e-mail normal, à l'adresse indiquée dans la configuration.
- **Aucune donnée ne quitte l'appareil du visiteur** : pas de cookie, pas de statistiques, pas de compte,
  aucun service extérieur. Le jeu garde seulement, dans le navigateur du visiteur et sur son appareil, ses
  réglages (qualité de l'image, son), ses choix de match et les conseils déjà affichés. Il n'y a donc, en
  principe, pas de bandeau de consentement à prévoir.
- **Le site n'invente rien sur le club.** Ce qui n'est pas renseigné dans la configuration n'apparaît pas,
  ou la page invite simplement à poser la question au club.

---

## 2. Modifier les informations du club

Tout se passe dans **un seul fichier : `js/config.js`**. Ouvre-le avec un éditeur de texte simple
(Bloc-notes sous Windows, TextEdit en mode « texte brut » sur Mac). N'utilise pas Word.

### Les règles à respecter

1. Chaque ligne ressemble à `nom: 'valeur',`. **Ne change que ce qui est entre les apostrophes.**
2. Garde l'apostrophe au début, l'apostrophe à la fin, et la virgule au bout de la ligne.
3. Si ton texte contient une apostrophe, écris `\'` à la place. Exemple : `'Séance d\'essai le mercredi'`.
4. **Une valeur vide (`''`) fait disparaître la partie correspondante de la page.** C'est voulu : mieux vaut
   ne rien afficher qu'afficher une information fausse.
5. Enregistre le fichier, puis remets-le en ligne (voir la partie 4). Recharge la page pour vérifier.

**Si, après une modification, les boutons « Jouer » et le formulaire ont disparu** et que la partie
« Écris au club » montre seulement un encadré « Pour écrire au club » avec les liens du club, c'est presque
toujours une apostrophe ou une virgule oubliée dans `js/config.js`. Le site se met alors de lui-même dans sa
version simple : tout se lit, le club reste joignable, mais le jeu et le formulaire attendent que le fichier
soit corrigé. Reprends la dernière ligne modifiée, enregistre, recharge la page.

### Ce que tu peux régler

| Dans `js/config.js` | À quoi ça sert | Si c'est vide |
|---|---|---|
| `name`, `short` | Nom complet et nom court du club | (à ne pas vider) |
| `federation` | Fédération d'affiliation | La mention disparaît |
| `preview` | `true` : le bandeau « Aperçu : informations à confirmer par le club » reste affiché. `false` : il disparaît (voir la partie 5) | (écrire `true` ou `false`, sans apostrophes) |
| `place.venue`, `place.campus`, `place.postcode`, `place.city` | Lieu d'entraînement et de match | La ligne « Où ? » disparaît |
| `place.near` | Repère géographique (« à quelques minutes de... ») | La mention disparaît |
| `place.mapUrl` | Lien vers une carte | Pas de lien « Voir sur une carte » |
| `contact.email` | Adresse e-mail publique du club | Le formulaire propose seulement de copier le message |
| `contact.phone` | Téléphone | Non affiché |
| `contact.facebook`, `contact.helloasso`, `contact.instagram` | Liens publics du club | Le lien disparaît |
| `form.to` | Adresse qui reçoit les messages du formulaire | On utilise `contact.email` |
| `form.subject` | Objet des messages reçus | Objet par défaut |
| `teamsSeen` | Équipes que le club a déjà engagées (la page écrit : « Le club a déjà engagé des équipes ... ») | La ligne « Quelles équipes ? » disparaît |
| `trainings` | Horaires d'entraînement par groupe | La page invite à demander au club |
| `fees` | Tarifs (texte libre) | La page invite à demander au club |
| `gameTeams` | Noms des deux équipes dans le jeu (l'adversaire est imaginaire) | (à ne pas vider) |
| `kits` | Couleurs des maillots dans le jeu | (à ne pas vider) |
| `boardMessages` | Messages des panneaux lumineux dans le jeu | Messages par défaut |
| `poster` | Image du jeu affichée en haut de la page (son sujet doit rester dans le tiers droit) | La page affiche son illustration |

### Exemple : ajouter les horaires et le tarif

Dans `js/config.js`, remplace

```js
  trainings: [],
```

par

```js
  trainings: [
    { group: 'École de hand (6 à 10 ans)', when: 'mercredi, 14 h à 15 h 30' },
    { group: 'Seniors féminines', when: 'mardi et jeudi, 19 h à 20 h 30' },
  ],
```

et

```js
  fees: '',
```

par

```js
  fees: 'Cotisation annuelle, licence comprise : jeunes 000 €, adultes 000 €.',
```

Les horaires et le tarif apparaissent alors dans la partie « Le club » et dans les questions fréquentes, à
la place de la phrase qui invite à demander au club. (Les horaires et montants ci-dessus sont des exemples
inventés : mets les vrais.)

### Quelques informations sont aussi écrites dans `index.html`

Pour les rares visiteurs dont le navigateur bloque JavaScript, et pour les moteurs de recherche,
`index.html` contient une copie des informations de base. Si tu changes **le nom du club, le lieu, l'adresse
e-mail ou les liens Facebook et HelloAsso**, cherche aussi l'ancienne valeur dans `index.html` (fonction
« Rechercher » de l'éditeur) et remplace-la. Elle se trouve :

- tout en haut, dans les lignes `<title>`, `<meta name="description" ...>`, `og:site_name`, `og:title` et
  `og:description` (le titre et la phrase qui accompagnent le lien quand on le partage) ;
- dans le texte de la page, entre des balises qui portent `data-club="..."` ;
- dans l'étape 3 de « S'inscrire en trois étapes » (lien HelloAsso) ;
- dans l'encadré de secours « Pour écrire au club » de la partie « Écris au club » (Facebook, HelloAsso,
  e-mail) et dans le pied de page (Facebook, HelloAsso).

Les autres textes de la page (titres, arguments, questions fréquentes) se modifient aussi dans `index.html`.
Ne touche qu'au texte, pas aux balises entre `<` et `>`. Les espaces écrites `&nbsp;` empêchent une coupure
de ligne avant `:`, `;`, `!` et `?` : garde-les.

### L'image du lien partagé et les icônes

Quand quelqu'un partage l'adresse du site, l'aperçu montre `assets/site/partage.jpg`, une vraie image du jeu
(1200 × 630 pixels, moins de 300 Ko). Pour en changer, remplace ce fichier par un autre de même nom et de
mêmes dimensions. L'icône du site existe en trois fichiers du même dossier : `favicon.svg`, `favicon-32.png`
et `apple-touch-icon.png` (180 × 180 pixels, pour l'écran d'accueil des iPhone).

### L'image du jeu en haut de la page

Le site est livré avec une photographie du jeu, `assets/site/poster.jpg` (un tir en suspension), indiquée
dans `js/config.js` :

```js
  poster: 'assets/site/poster.jpg',
```

Pour en changer, remplace ce fichier par un autre de même nom (format paysage, environ 1600 × 900 pixels,
moins de 300 Ko). **La nouvelle image doit garder son sujet dans le tiers droit**, avec un fond calme à
gauche : le titre et les boutons s'écrivent sur la partie gauche, et sur téléphone la page ne montre qu'une
bande de l'image. Le commentaire placé au-dessus des règles `has-poster` dans `css/site.css` donne les
repères de l'image actuelle. Si `poster` est vide (`''`) ou si le fichier manque, le haut de la page montre
une illustration dessinée (un terrain au bord de la mer).

---

## 3. Voir le site sur ton ordinateur avant de le publier

Un double-clic sur `index.html` affiche la page dans sa version simple, **sans les boutons « Jouer » ni le
formulaire** (les navigateurs bloquent les scripts d'une page ouverte directement depuis le disque). Pour
voir le site complet, il faut un petit serveur local. Le plus simple, si Python est installé sur l'ordinateur :

1. ouvre un terminal dans ce dossier ;
2. tape `python3 -m http.server 8000` ;
3. ouvre `http://localhost:8000/` dans le navigateur.

Pour arrêter : `Ctrl + C` dans le terminal.

---

## 4. Mettre le site en ligne

Le site est fait de **fichiers simples** : pas de base de données, pas de PHP, rien à installer sur le
serveur. N'importe quel hébergement de site « statique » convient, gratuit ou payant, y compris un
sous-dossier d'un site existant (par exemple `https://exemple.org/handball/`).

1. Copie sur l'hébergement **le dossier tel quel**, en gardant son organisation :

   | À mettre en ligne | Contenu |
   |---|---|
   | `index.html` | La page |
   | `css/` | La mise en forme |
   | `js/` | La configuration, le script de la page et le jeu |
   | `assets/` | Polices, joueurs, mouvements, images |
   | `vendor/` | Le moteur 3D (three.js) |

   Les dossiers `dev/`, `tests/`, `tools/` et `docs/` ont servi à fabriquer le site. Ils ne sont pas
   nécessaires en ligne.
2. Utilise une adresse en **https** : certains navigateurs limitent le son et le plein écran sans cela.
   Demande aussi à l'hébergeur de **compresser les fichiers texte** (gzip ou brotli ; la plupart le font
   d'office) : le programme du jeu pèse environ 1,9 Mo tel quel et environ 0,6 Mo une fois compressé, et
   c'est lui que le visiteur attend après avoir touché « Jouer ».
3. **Écris l'adresse du site dans `index.html`**, pour que le lien partagé sur Facebook ou WhatsApp s'affiche
   avec l'image du jeu. Ouvre `index.html`, cherche `ADRESSE-DU-SITE` (tout en haut du fichier) et remplace
   `https://ADRESSE-DU-SITE/` par l'adresse du site, terminée par `/`, dans les deux lignes `og:image` et
   `twitter:image`. Exemple : `https://exemple.org/handball/assets/site/partage.jpg`. Tant que ce n'est pas
   fait, le lien partagé s'affiche avec son titre et sa phrase, mais sans image. Juste en dessous, deux autres
   lignes (`canonical` et `og:url`) sont en attente : elles sont facultatives, et le fichier explique comment
   les mettre en service une fois l'adresse écrite.
4. Ouvre l'adresse sur un ordinateur **et** sur un téléphone. Vérifie que la page s'affiche, que le jeu se
   lance, et que le bouton « Ouvrir ma messagerie » prépare bien un message pour la bonne adresse. Envoie-toi
   aussi le lien du site par message pour voir l'aperçu. Facebook garde l'ancien aperçu en mémoire : son
   outil « Sharing Debugger » permet de le faire relire.

Pour une mise à jour, il suffit de renvoyer les fichiers modifiés (le plus souvent `js/config.js` seul).
Si l'ancienne version s'affiche encore, recharge la page en vidant le cache du navigateur.

---

## 5. Ce que le club doit confirmer ou compléter

Le site a été préparé à partir d'informations publiques. **Avant de le diffuser, vérifie ces points dans
`js/config.js`** (ils y sont signalés par « À CONFIRMER PAR LE CLUB » ou « NON CONNU ») :

| Point | État actuel dans le site |
|---|---|
| Adresse e-mail de contact (`contact.email`) | `muchandball972@gmail.com`, relevée dans des sources publiques : **à confirmer**. Si elle n'est pas bonne, les messages du formulaire n'arrivent pas au club. |
| Équipes de la saison en cours (`teamsSeen`) | Seniors féminines, seniors masculins, moins de 15 ans, moins de 13 ans, vues dans des listes publiques : **à confirmer**. La page dit seulement que le club « a déjà engagé » ces équipes, et renvoie vers le club pour les groupes ouverts cette saison. |
| Horaires d'entraînement (`trainings`) | **Non connus**, donc absents : la page invite à les demander |
| Tarifs (`fees`) | **Non connus**, donc absents |
| Téléphone (`contact.phone`) | **Non connu**, donc absent |
| Couleurs du club (`kits`) | **Non connues** : le jeu et la page utilisent un bleu roi et un jaune soleil choisis par défaut |
| Logo du club | **Non connu** : le site utilise un simple monogramme « MUC », qui n'est pas le logo officiel |
| Noms de personnes (dirigeants, entraîneurs) | **Non connus** : le site n'en cite aucun |
| Lien vers une carte (`place.mapUrl`), compte Instagram (`contact.instagram`) | Vides : à remplir si le club le souhaite |
| Groupes réellement ouverts (BabyHand, école de hand, loisir...) | La page présente ce qui existe au handball en France et renvoie vers le club. Si un groupe n'existe pas au club, la page reste exacte, mais tu peux retirer sa case dans `index.html`. |
| Séance d'essai | La page dit qu'elle est possible « en accord avec le club ». À retirer de `index.html` si le club n'en propose pas. |
| Encadré « Ta première séance » | Conseils généraux (short, tee-shirt, chaussures propres pour la salle, de l'eau, prévenir le club avant de venir) : à adapter dans `index.html` si le club a d'autres consignes. |

### Le bandeau « Aperçu », et comment l'enlever

Tant que le bureau du club n'a pas relu la page, un fin bandeau reste affiché tout en haut, sur la page
comme au-dessus du jeu : « Aperçu : informations à confirmer par le club ». Il prévient les visiteurs que
les horaires, les tarifs et les contacts ne sont pas encore validés.

Quand le bureau a validé les textes et que les points du tableau ci-dessus sont confirmés ou complétés :

1. Ouvre `js/config.js` et, dans la partie « Aperçu », remplace `preview: true,` par `preview: false,`
   (sans apostrophes, en gardant la virgule).
2. Enregistre, remets le fichier en ligne, recharge la page : le bandeau a disparu, sur la page et dans le jeu.
3. Facultatif, pour les rares visiteurs dont le navigateur bloque JavaScript (eux voient la copie écrite dans
   `index.html`) : ouvre `index.html`, cherche `data-preview` et supprime les deux lignes qui contiennent ce
   mot (une vers le haut du fichier, une tout en bas).

Pour remettre le bandeau plus tard (nouvelle saison en cours de mise à jour, par exemple), écris de nouveau
`preview: true,`. Si tu avais supprimé les deux lignes de l'étape 3, il ne revient pas : laisse-les en place
si tu penses t'en resservir.

Les informations générales sur la licence (certificat médical pour un adulte, questionnaire de santé pour
un mineur, aide Pass'Sport) correspondent aux règles en vigueur au moment de la création du site. La page
ne donne volontairement ni montant ni date, car ils changent chaque saison : relis ce passage à chaque
rentrée.

---

## 6. Crédits et licences

Le jeu et le site sont originaux, réalisés pour le club. Les joueuses et joueurs du jeu sont imaginaires,
tout comme l'équipe « Visiteurs ». Le site utilise quatre ressources libres :

| Ressource | Licence | Détails |
|---|---|---|
| **three.js**, le moteur 3D | Licence MIT | `vendor/three/LICENSE` |
| **Barlow** et **Barlow Condensed**, les polices de caractères | SIL Open Font License | `assets/fonts/OFL-Barlow.txt` |
| **Modèles de corps MakeHuman**, dont sont dérivés les corps des joueuses et des joueurs | CC0 (domaine public) | `assets/athletes/LICENSE-MakeHuman-CC0.md` |
| **Captures de mouvement** de l'université Carnegie Mellon, dont sont tirés les mouvements | Libres d'usage, avec la mention ci-dessous | `assets/motion/CREDITS-CMU.md` |

Mention demandée par l'université Carnegie Mellon, à reproduire telle quelle, en anglais :

> The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

Ces mentions figurent aussi en bas de la page, dans « Crédits et licences ». Merci de les y laisser, et de
garder en ligne les quatre fichiers de licence cités ci-dessus.

---

## 7. Pour une personne qui développe

Aucune étape de construction : des modules JavaScript natifs, des adresses relatives partout, aucune
dépendance à installer. Fichiers de la page :

- `index.html` : contenu et structure. L'illustration du haut de page est un SVG écrit dans le fichier,
  entre les repères `HERO-SCENE:START` et `HERO-SCENE:END`.
- `css/site.css` : styles de la page (ceux du jeu sont dans `css/game.css`). Ce qui a besoin du script
  (`[data-play]`, `.needs-js`) ne s'affiche que sous `html.js` ; ce qui le remplace (`.no-js`) s'affiche sinon.
  Le petit script en tête de `index.html` pose cette classe et la retire si `js/site.js` n'a pas démarré
  (classe `site-on`) : une erreur dans `js/config.js` ou un fichier manquant donnent la page sans script.
- `js/config.js` : l'objet `CLUB`, lu par la page et transmis au jeu.
- `js/site.js` : applique la configuration (`data-club`, `data-club-if`, `data-club-unless`), ouvre le jeu
  (`import('./game/main.js')` au clic seulement, puis `launchGame(conteneur, { club, onExit, onJoin })`),
  gère le choix du groupe par âge et prépare le message du formulaire. Une fois la page chargée et le
  navigateur au repos, `warmGame()` demande en priorité basse les modules du jeu, le moteur et `css/game.css`
  pour les placer dans le cache du navigateur, sans rien exécuter et sans aucun fichier de `assets/` ; rien
  n'est demandé si le visiteur économise ses données (`saveData`, `prefers-reduced-data`), si sa connexion
  est lente (`effectiveType` 3g ou moins) ou si l'hébergeur interdit de garder les fichiers (`no-store`).
- `vendor/three/three.core.js` et `vendor/three/three.module.js` : les fichiers officiels de three.js 0.188.0
  (paquet npm `three`), réduits avec esbuild 0.25
  (`esbuild <fichier> --minify --format=esm --target=es2020 --legal-comments=inline`), l'en-tête de licence
  conservé. Sous `vendor/three/addons/`, seuls les six fichiers que le jeu importe sont gardés.

Poids des fichiers texte (`.js`, `.css`, `.html`, `.json`), tels quels puis compressés avec `gzip -9` :
le programme du jeu (94 fichiers : 86 modules, 7 fichiers du moteur, `css/game.css`) 1,88 Mo puis 0,58 Mo ;
la page (`index.html`, `css/site.css`, `js/site.js`, `js/config.js`) 0,14 Mo puis 0,04 Mo ; les données
texte d'un match (`manifest-f.json` ou `manifest-m.json`, `motion.json`) 0,12 Mo puis 0,03 Mo.

La documentation technique du jeu est dans `docs/dev/`.
