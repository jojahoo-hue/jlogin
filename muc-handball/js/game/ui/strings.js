// Every user-visible French string of the game UI lives here (SPEC 1.5: informal "tu", real
// accents, a non-breaking space before : ; ! ?, no em dash and no en dash).
// NB = non-breaking space, written explicitly so that editors cannot lose it.
// The women's team is the default and the same lines serve both teams: nothing here may name the
// player, a team-mate or an opponent in the masculine (tests/ui.strings.test.mjs watches for it).

const NB = '\u00a0';

export const STRINGS = Object.freeze({
  brand: Object.freeze({
    title: 'MUC Handball',
    kicker: 'Le jeu',
    tagline: 'Entre sur le terrain.',
  }),

  // Names of the positions, as a French club says them for each team: the women's team is the
  // default. Read them through roleName(role, category).
  roles: Object.freeze({
    F: Object.freeze({
      GK: 'Gardienne',
      LW: 'Ailière gauche',
      LB: 'Arrière gauche',
      CB: 'Demi-centre',
      RB: 'Arrière droite',
      RW: 'Ailière droite',
      PV: 'Pivot',
    }),
    M: Object.freeze({
      GK: 'Gardien',
      LW: 'Ailier gauche',
      LB: 'Arrière gauche',
      CB: 'Demi-centre',
      RB: 'Arrière droit',
      RW: 'Ailier droit',
      PV: 'Pivot',
    }),
  }),

  hud: Object.freeze({
    half: Object.freeze(['1re mi-temps', '2e mi-temps']),
    halfShort: Object.freeze(['MT 1', 'MT 2']),
    shootout: 'Séance de 7 mètres',
    round: (n) => `Tir ${n}`,
    suddenDeath: 'Mort subite',
    number: (n) => `n°${NB}${n}`,
    forTeam: (short) => `pour ${short}`,
    speed: (kmh) => `${kmh}${NB}km/h`,
    steps: 'Pas',
    hold: '3 s',
    power: 'Puissance',
    powerMax: 'Maxi' + NB + '!',
    passive: 'Jeu passif',
    passesLeft: (n) => (n > 1 ? `${n} passes` : n === 1 ? '1 passe' : 'Tire' + NB + '!'),
    suspension: '2 min',
    you: 'Toi',
    yourTurnShoot: 'À toi de tirer',
    yourTurnKeep: 'À toi d’arrêter',
    // Second line of the 7 m prompt: what to do, said once and left on screen.
    shootHow: 'Vise un coin, dose ta force, relâche',
    // An early press is kept by the simulation (1.5 s): the side may be chosen from the whistle on.
    keepHow: 'Dès le coup de sifflet, choisis ton côté',
    watch: 'Match de démonstration',
    skip: 'Passer',
    replay: 'Ralenti',
    pause: 'Pause',
    restart: Object.freeze({
      throwOff: 'Engagement',
      throwIn: 'Remise en jeu',
      goalkeeperThrow: 'Renvoi',
      freeThrow: 'Jet franc',
      sevenMetre: 'Jet de 7 mètres',
    }),
    violation: Object.freeze({
      steps: Object.freeze(['Marcher', 'Plus de 3 pas avec le ballon en main']),
      threeSeconds: Object.freeze(['3 secondes', 'Ballon gardé trop longtemps sans jouer']),
      doubleDribble: Object.freeze(['Reprise de dribble', 'On ne redribble pas après avoir repris le ballon']),
      goalArea: Object.freeze(['Zone', 'On ne pose pas le pied dans la zone des 6 m']),
      passive: Object.freeze(['Jeu passif', 'L’attaque n’a pas tenté sa chance à temps']),
    }),
    foul: Object.freeze({
      freeThrow: Object.freeze(['Faute', 'Accrochage en défense']),
      sevenMetre: Object.freeze(['Jet de 7 mètres', 'Occasion nette stoppée par une faute']),
      twoMinutes: Object.freeze(['2 minutes', 'Exclusion temporaire']),
    }),
    goal: 'But' + NB + '!',
    goalAgainst: 'But encaissé',
    save: 'Arrêt' + NB + '!',
    saveHeld: 'Arrêt, ballon capté' + NB + '!',
    block: 'Contre' + NB + '!',
    post: 'Poteau' + NB + '!',
    steal: 'Ballon récupéré',
    intercept: 'Interception' + NB + '!',
    out: 'Sortie',
    passiveWarning: Object.freeze(['Avertissement', 'Jeu passif' + NB + ': il faut tirer vite']),
    halfTime: 'Mi-temps',
    // Second line of the half-time card: the teams come back on the other side.
    changeEnds: 'On change de côté',
    fullTime: 'Fin du match',
    shootoutEnd: 'Fin de la séance',
    kickoff: 'C’est parti' + NB + '!',
    secondHalf: 'Reprise',
    penScored: 'Marqué' + NB + '!',
    penMissed: 'Manqué',
    penSaved: 'Arrêté' + NB + '!',
    penConceded: 'Encaissé',
  }),

  // Names of the two buttons, by situation. [B, A]
  buttons: Object.freeze({
    attack: Object.freeze(['TIR', 'PASSE']),
    restart: Object.freeze(['TIR', 'PASSE']),
    defence: Object.freeze(['CONTRE', 'CHANGER']),
    shooter: Object.freeze(['TIR', '']),
    keeper: Object.freeze(['ARRÊT', '']),
    none: Object.freeze(['', '']),
  }),
  buttonHints: Object.freeze({
    attack: Object.freeze(['maintiens, relâche', '']),
    restart: Object.freeze(['', '']),
    defence: Object.freeze(['maintiens' + NB + ': défendre', 'de poste']),
    shooter: Object.freeze(['maintiens, relâche', '']),
    keeper: Object.freeze(['choisis ton côté', '']),
    none: Object.freeze(['', '']),
  }),

  keys: Object.freeze({
    kbd: Object.freeze({ b: 'Espace', a: 'Maj', move: 'Flèches', pause: 'Échap', skip: 'Entrée' }),
    pad: Object.freeze({ b: 'X', a: 'A', move: 'Stick', pause: 'Start', skip: 'Y' }),
    touch: Object.freeze({ b: 'TIR', a: 'PASSE', move: 'Stick', pause: 'II', skip: 'Passer' }),
  }),

  // One-time coaching lines. {b} and {a} are replaced by the name of the button on the device in
  // use (touch: the label written on the button; keyboard: the key; gamepad: the face button).
  tips: Object.freeze({
    attack: 'Maintiens {b} pour armer ton tir, relâche pour tirer. {a} pour passer.',
    charging: 'Vise avec {move} pendant que tu armes.',
    defence: 'Maintiens {b} pour défendre face au ballon. Un appui bref' + NB + ': tu sautes au contre.',
    restart: 'À toi de relancer' + NB + ': {a} pour passer, {b} pour tirer.',
    shooter: 'Vise avec {move}, maintiens {b} pour doser, relâche pour tirer.',
    keeper: 'Choisis ton côté avec {move} et appuie sur {b}. Tu peux le faire dès le coup de sifflet' + NB + ': tu plonges quand le ballon part.',
    steps: '3 pas maximum' + NB + ': tire ou passe maintenant' + NB + '!',
  }),
  moveNames: Object.freeze({ touch: 'le stick', kbd: 'les flèches', pad: 'le stick' }),

  rotate: Object.freeze({
    title: 'Tourne ton téléphone',
    text: 'Le match se joue à l’horizontale.',
    locked: 'L’écran ne tourne pas' + NB + '? Désactive le verrouillage de la rotation dans les réglages rapides de ton téléphone.',
    menu: 'Pause',
    short: 'Tourne ton téléphone pour jouer',
  }),

  // Notices of the integration layer (js/game/main.js shows them outside the menus).
  notice: Object.freeze({
    loadFailed: 'Le chargement a échoué. Vérifie ta connexion, puis réessaie.',
    back: 'Retour',
  }),

  menu: Object.freeze({
    play: 'Jouer',
    watch: 'Regarder un match',
    help: 'Comment jouer',
    settings: 'Réglages',
    quit: 'Retour au site',
    back: 'Retour',
    close: 'Fermer',
    mode: 'Mode',
    modes: Object.freeze({ match: 'Match', penalties: '7 mètres' }),
    modeHints: Object.freeze({
      match: '7 contre 7, deux mi-temps, les vraies règles.',
      penalties: 'Cinq tirs chacun' + NB + ': tu tires, puis tu gardes le but.',
    }),
    category: 'Équipe',
    categories: Object.freeze({ F: 'Féminine', M: 'Masculine' }),
    difficulty: 'Niveau',
    difficulties: Object.freeze({ easy: 'Découverte', normal: 'Club', hard: 'Compétition' }),
    difficultyHints: Object.freeze({
      easy: 'Pour apprendre, avec des aides.',
      normal: 'Le vrai jeu, équilibré.',
      hard: 'Défense serrée, buts bien gardés.',
    }),
    duration: 'Durée',
    durations: Object.freeze([
      Object.freeze({ value: 60, label: '2 × 1 min' }),
      Object.freeze({ value: 120, label: '2 × 2 min' }),
      Object.freeze({ value: 240, label: '2 × 4 min' }),
    ]),
  }),

  pause: Object.freeze({
    title: 'Pause',
    resume: 'Reprendre',
    restart: 'Recommencer',
    quit: 'Quitter le match',
  }),

  settings: Object.freeze({
    title: 'Réglages',
    quality: 'Qualité d’image',
    qualities: Object.freeze({ auto: 'Auto', low: 'Légère', medium: 'Moyenne', high: 'Haute', ultra: 'Ultra' }),
    qualityHint: 'Auto choisit selon ton appareil. Si l’image saccade, descends d’un cran.',
    sound: 'Son',
    sounds: Object.freeze({ on: 'Activé', off: 'Coupé' }),
  }),

  loading: Object.freeze({
    title: 'Préparation du terrain',
    default: 'Chargement',
    // What is being prepared, step by step. menus.showLoading(p, label) accepts one of these keys
    // (or any ready-made text) as its label.
    steps: Object.freeze({
      venue: 'Le terrain et les tribunes',
      lights: 'Les lumières',
      teams: 'Les deux équipes',
      warmup: 'Échauffement',
      ready: 'C’est prêt',
    }),
    tipLabel: 'Bon à savoir',
    tips: Object.freeze([
      'Maintiens le tir pour armer, relâche pour tirer. Plus tu attends, plus ça part fort.',
      'Cours vers le but en armant' + NB + ': le saut part tout seul, pour un tir en suspension.',
      '3 pas ballon en main, pas un de plus. Ensuite' + NB + ': passe, tir ou dribble.',
      'La zone des 6 m protège le but. On tire avant d’y poser le pied.',
      'En défense, reste face au ballon et lève les bras.',
    ]),
  }),

  help: Object.freeze({
    title: 'Comment jouer',
    tabs: Object.freeze({ controls: 'Les commandes', rules: 'Les règles en bref' }),
    devices: Object.freeze({ touch: 'Tactile', kbd: 'Clavier', pad: 'Manette' }),
    attack: 'En attaque',
    defence: 'En défense',
    rows: Object.freeze({
      move: 'Te déplacer',
      shoot: 'Tirer',
      pass: 'Passer',
      aim: 'Viser',
      contain: 'Défendre',
      block: 'Contrer',
      switch: 'Changer de poste',
      pause: 'Pause',
    }),
    how: Object.freeze({
      touch: Object.freeze({
        move: 'Pouce gauche' + NB + ': le stick apparaît où tu poses le doigt',
        shoot: 'Maintiens TIR, relâche',
        pass: 'Touche PASSE',
        aim: 'Stick pendant que tu armes',
        contain: 'Maintiens CONTRE',
        block: 'Appui bref sur CONTRE',
        switch: 'Touche CHANGER',
        pause: 'Bouton pause, en haut à droite',
      }),
      kbd: Object.freeze({
        move: 'Flèches ou ZQSD',
        shoot: 'Maintiens Espace, relâche',
        pass: 'Maj',
        aim: 'Flèches pendant que tu armes',
        contain: 'Maintiens Espace',
        block: 'Appui bref sur Espace',
        switch: 'Maj',
        pause: 'Échap',
      }),
      pad: Object.freeze({
        move: 'Stick gauche',
        shoot: 'Maintiens X, relâche',
        pass: 'A',
        aim: 'Stick pendant que tu armes',
        contain: 'Maintiens X',
        block: 'Appui bref sur X',
        switch: 'A',
        pause: 'Start',
      }),
    }),
    jumpShot: 'Astuce' + NB + ': arme ton tir en courant vers le but. Le saut part au troisième pas, relâche en l’air pour un tir en suspension.',
    rules: Object.freeze([
      Object.freeze(['Le but', 'Le ballon doit franchir entièrement la ligne, entre les poteaux.']),
      Object.freeze(['3 pas', 'Ballon en main, tu as droit à 3 pas. Ensuite, passe, tire ou dribble.']),
      Object.freeze(['3 secondes', 'Tu ne peux pas garder le ballon plus de 3 secondes sans jouer.']),
      Object.freeze(['La zone', 'On ne marche pas dans les 6 m devant le but. Tu peux sauter au-dessus, si tu tires avant de retomber.']),
      Object.freeze(['Le dribble', 'Une fois le ballon repris en main, tu ne peux plus redribbler.']),
      Object.freeze(['Jeu passif', 'Une attaque qui ne tente rien finit par rendre le ballon.']),
      Object.freeze(['Les fautes', 'Jet franc à l’endroit de la faute. Sur une occasion nette' + NB + ': jet de 7 mètres.']),
      Object.freeze(['Aux 7 mètres', 'Au tir, tu as 3 secondes. Dans le but, choisis ton côté dès le coup de sifflet.']),
    ]),
  }),

  result: Object.freeze({
    win: 'Victoire' + NB + '!',
    lose: 'Défaite',
    draw: 'Match nul',
    // Title of a watched match (nobody won or lost). The small line above it already says
    // "Fin du match" (hud.fullTime): the two must differ.
    over: 'Score final',
    shootoutWin: 'Séance gagnée' + NB + '!',
    shootoutLose: 'Séance perdue',
    statsTitle: 'Le match en chiffres',
    stats: Object.freeze({
      shots: 'Tirs',
      goals: 'Buts',
      saves: 'Arrêts',
      turnovers: 'Pertes de balle',
      fouls: 'Fautes',
    }),
    you: 'Ta feuille de match',
    // [singular, plural]
    userStats: Object.freeze({
      goals: Object.freeze(['but', 'buts']),
      shots: Object.freeze(['tir', 'tirs']),
      passes: Object.freeze(['passe', 'passes']),
      steals: Object.freeze(['ballon gagné', 'ballons gagnés']),
      blocks: Object.freeze(['contre', 'contres']),
      saves: Object.freeze(['arrêt', 'arrêts']),
    }),
    // The call to action: the reason the site exists.
    ctaKicker: 'Et maintenant, en vrai',
    ctaTitle: 'Viens jouer avec nous',
    ctaLines: Object.freeze({
      scored: (n) => (n > 1
        ? `${n} buts à l’écran. Sur un vrai terrain, chaque but se fête à sept.`
        : 'Un but à l’écran. Sur un vrai terrain, il se fête à sept.'),
      won: 'Tu as le sens du jeu. Il ne manque que le ballon dans ta main.',
      lost: 'Sur un vrai terrain, tu as toujours six partenaires avec toi.',
      draw: 'Match serré. En vrai, c’est toute une équipe qui fait la différence.',
      watched: 'Tu as vu le jeu. Maintenant, imagine le ballon dans ta main.',
      keeper: (n) => (n > 1 ? `${n} arrêts. Une équipe cherche toujours quelqu’un dans les buts.` : 'Un bel arrêt. Une équipe cherche toujours quelqu’un dans les buts.'),
    }),
    ctaText: 'Que tu débutes ou que tu joues déjà, tu peux demander une séance d’essai au club.',
    ctaButton: 'Je veux essayer le handball',
    replay: 'Rejouer',
    menu: 'Menu',
  }),
});

/**
 * Name of a position for the team on the court.
 * @param {string} role one of ROLE (GK, LW, LB, CB, RB, RW, PV)
 * @param {'F'|'M'} [category] the women's team when absent or unknown
 * @returns {string} '' for an unknown role
 */
export function roleName(role, category) {
  const names = category === 'M' ? STRINGS.roles.M : STRINGS.roles.F;
  return names[role] || '';
}

/**
 * Replaces {b}, {a} and {move} in a coaching line by the names used on the current device.
 * @param {string} text one of STRINGS.tips
 * @param {'touch'|'kbd'|'pad'} mode input device in use
 * @param {string} [context] user context, picks the touch labels (attack, defence...)
 * @returns {string}
 */
export function formatTip(text, mode, context = 'attack') {
  let b;
  let a;
  if (mode === 'touch') {
    const labels = STRINGS.buttons[context] || STRINGS.buttons.attack;
    b = labels[0] || STRINGS.buttons.attack[0];
    a = labels[1] || STRINGS.buttons.attack[1];
  } else {
    const k = STRINGS.keys[mode] || STRINGS.keys.kbd;
    b = k.b;
    a = k.a;
  }
  const move = STRINGS.moveNames[mode] || STRINGS.moveNames.kbd;
  return text.replace('{b}', b).replace('{a}', a).replace('{move}', move);
}
