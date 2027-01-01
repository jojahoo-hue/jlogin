// =====================================================================================
//  CONFIGURATION DU CLUB : le seul fichier à modifier pour mettre le site à jour.
// =====================================================================================
//
//  Mode d'emploi (voir aussi README.md) :
//   - Chaque ligne a la forme   nom: 'valeur',   Change seulement ce qui est entre les apostrophes.
//   - Une apostrophe dans un texte s'écrit  \'  (exemple : 'Séance d\'essai').
//   - Si, après une modification, les boutons « Jouer » et le formulaire disparaissent de la page, une apostrophe
//     ou une virgule manque dans ce fichier : reprends la dernière ligne modifiée.
//   - Une valeur vide ('' ou []) fait disparaître la partie correspondante de la page.
//     Le site n'affiche jamais une information que le club n'a pas donnée.
//   - Les lignes marquées « À CONFIRMER PAR LE CLUB » viennent de sources publiques : vérifie-les.
//
// Code comments are in English, the notes for the club are in French.

export const CLUB = {
  // ---------------------------------------------------------------------------------
  // Identité
  // ---------------------------------------------------------------------------------
  name: 'Martinique Université Club Handball',
  short: 'MUC',
  federation: 'Fédération Française de Handball',

  // ---------------------------------------------------------------------------------
  // Aperçu
  // ---------------------------------------------------------------------------------
  // true = un bandeau « Aperçu : informations à confirmer par le club » reste affiché en haut de la page
  // et au-dessus du jeu. Quand le bureau du club a relu et validé les textes, les horaires, les tarifs et
  // les contacts, écris false (sans apostrophes) : le bandeau disparaît.
  preview: true,

  // ---------------------------------------------------------------------------------
  // Lieu d'entraînement et de match
  // ---------------------------------------------------------------------------------
  place: {
    venue: 'Hall des sports du campus universitaire de Schœlcher',
    campus: 'Université des Antilles',
    postcode: '97233',
    city: 'Schœlcher',
    near: 'à quelques minutes de Fort-de-France',
    // Lien vers une carte (OpenStreetMap, Google Maps...). Vide = pas de bouton « Voir sur une carte ».
    mapUrl: '',
  },

  // ---------------------------------------------------------------------------------
  // Moyens de contact publics
  // ---------------------------------------------------------------------------------
  contact: {
    // À CONFIRMER PAR LE CLUB : adresse relevée dans des sources publiques.
    email: 'muchandball972@gmail.com',
    // Non connu : à remplir par le club (exemple : '0696 00 00 00'). Vide = non affiché.
    phone: '',
    // Page Facebook publiée par le club.
    facebook: 'https://www.facebook.com/p/Martinique-Universit%C3%A9-Club-Handball-100061523032243/',
    // Page HelloAsso du club (adhésion en ligne).
    helloasso: 'https://www.helloasso.com/associations/martinique-universite-club-handball',
    // Non connu : à remplir si le club a un compte (adresse complète de la page).
    instagram: '',
  },

  // ---------------------------------------------------------------------------------
  // Formulaire « Écris au club »
  // ---------------------------------------------------------------------------------
  // Le site n'envoie rien lui-même : il prépare un message que le visiteur envoie depuis sa
  // propre messagerie. « to » est l'adresse qui reçoit ces messages.
  // Vide = on utilise contact.email. Si les deux sont vides, le formulaire propose seulement
  // de copier le message et renvoie vers Facebook / HelloAsso.
  form: {
    to: '',
    subject: 'Envie de jouer au handball',
  },

  // ---------------------------------------------------------------------------------
  // Équipes et vie du club
  // ---------------------------------------------------------------------------------
  // À CONFIRMER PAR LE CLUB pour la saison en cours : équipes vues dans des listes publiques.
  teamsSeen: ['seniors féminines', 'seniors masculins', 'moins de 15 ans', 'moins de 13 ans'],

  // Horaires d'entraînement : NON CONNUS, à remplir par le club. Vide = la page invite à demander.
  // Exemple :
  //   trainings: [
  //     { group: 'École de hand (6 à 10 ans)', when: 'mercredi, 14 h à 15 h 30' },
  //     { group: 'Seniors féminines', when: 'mardi et jeudi, 19 h à 20 h 30' },
  //   ],
  trainings: [],

  // Tarifs : NON CONNUS, à remplir par le club. Texte libre, vide = la page invite à demander.
  // Exemple : 'Cotisation annuelle, licence comprise : jeunes 000 €, adultes 000 €.'
  fees: '',

  // ---------------------------------------------------------------------------------
  // Le jeu
  // ---------------------------------------------------------------------------------
  // Noms des deux équipes dans le jeu (l'adversaire est imaginaire).
  gameTeams: [
    { name: 'MUC Handball', short: 'MUC' },
    { name: 'Visiteurs', short: 'VIS' },
  ],

  // Couleurs des tenues dans le jeu : [club, visiteurs].
  // À CONFIRMER PAR LE CLUB : les vraies couleurs du club ne sont pas connues, celles-ci sont
  // un choix par défaut (bleu roi et jaune soleil). Format : code couleur web '#rrggbb'.
  kits: [
    {
      shirt: '#0b5cad', shirtAccent: '#ffc93c', shorts: '#0a1b33', socks: '#ffffff', number: '#ffffff',
      gkShirt: '#ffc93c', gkAccent: '#0a1b33', label: 'MUC',
    },
    {
      shirt: '#f4f4f1', shirtAccent: '#c8102e', shorts: '#c8102e', socks: '#f4f4f1', number: '#c8102e',
      gkShirt: '#1f8a4c', gkAccent: '#f4f4f1', label: 'VIS',
    },
  ],

  // Messages qui défilent sur les panneaux lumineux autour du terrain, dans le jeu.
  boardMessages: [
    'MUC HANDBALL',
    'VIENS JOUER AU HANDBALL',
    'REJOINS LE CLUB',
    'SÉANCE D\'ESSAI : DEMANDE AU CLUB',
    'SCHŒLCHER, CAMPUS UNIVERSITAIRE',
  ],

  // ---------------------------------------------------------------------------------
  // Image d'affiche du jeu (en haut de la page)
  // ---------------------------------------------------------------------------------
  // Le site est livré avec une photographie du jeu. Pour en changer, remplace le fichier par une image de
  // même format (paysage, environ 1600 × 900) qui garde son sujet dans le tiers droit : le titre s'écrit à
  // gauche (voir le commentaire au-dessus des règles « has-poster » dans css/site.css).
  // Si tu vides cette ligne (''), la page affiche son illustration dessinée.
  poster: 'assets/site/poster.jpg',
};
