// Logic of dev/ui.html: shows every screen of the UI module without the 3D game.
//   ?screen=hud|main|pause|result|help|settings|loading|sounds
//   &touch=1            force the touch controls        &input=kbd|pad|touch   force the device hints
//   &mode=penalties     the 7 m shoot-out script        &scene=<name>          freeze on one scene
//   &t=<seconds>        time inside the scene           &run=1                 keep animating after the jump
//   &result=win|lose|draw|pens|watched                  &tab=rules             help tab
// With no parameter the page lists everything.

import { validateSnapshot } from '../../sim/contracts.js';
import { createHud, createMenus, createControls, createAudio } from '../index.js';
import { createFeed, SCENES } from './feed.js';
import { createBackdrop } from './backdrop.js';

const q = new URLSearchParams(location.search);
const screen = q.get('screen');
const root = document.getElementById('game');
const logBox = document.getElementById('log');

function log(text) {
  if (!logBox) return;
  logBox.textContent = text;
  logBox.classList.add('is-on');
  clearTimeout(log.timer);
  log.timer = setTimeout(() => logBox.classList.remove('is-on'), 2500);
}

function index() {
  const list = document.getElementById('index');
  list.hidden = false;
  root.hidden = true;
  const add = (title, links) => {
    const h = document.createElement('h2');
    h.textContent = title;
    const ul = document.createElement('ul');
    for (const [label, href] of links) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = href; a.textContent = label.replace(/ ([:;!?])/g, '\u00a0$1');
      li.append(a); ul.append(li);
    }
    list.append(h, ul);
  };
  add('Écrans', [
    ['Match complet en boucle (clavier)', '?screen=hud'],
    ['Match complet en boucle (tactile)', '?screen=hud&touch=1'],
    ['Séance de 7 mètres en boucle', '?screen=hud&mode=penalties&touch=1'],
    ['Menu principal', '?screen=main'], ['Pause', '?screen=pause'], ['Aide : commandes', '?screen=help'], ['Aide : règles', '?screen=help&tab=rules'],
    ['Réglages', '?screen=settings'], ['Chargement', '?screen=loading'],
    ['Résultat : victoire', '?screen=result&result=win'], ['Résultat : défaite', '?screen=result&result=lose'], ['Résultat : nul', '?screen=result&result=draw'],
    ['Résultat : 7 mètres', '?screen=result&result=pens'], ['Résultat : match regardé', '?screen=result&result=watched'],
    ['Sons (table de mixage)', '?screen=sounds'],
  ]);
  add('Scènes du match (figées)', SCENES.match.map((s) => [s.label, `?screen=hud&scene=${s.name}`]));
  add('Scènes des 7 mètres (figées)', SCENES.penalties.map((s) => [s.label, `?screen=hud&mode=penalties&scene=${s.name}`]));
}

const SAMPLE_STATS = {
  teams: [{ shots: 21, goals: 14, saves: 9, turnovers: 6, fouls: 4 }, { shots: 19, goals: 11, saves: 6, turnovers: 8, fouls: 5 }],
  user: { goals: 5, shots: 8, passes: 23, steals: 2, blocks: 1, saves: 0 },
};
const RESULTS = {
  win: { mode: 'match', score: [14, 11], won: true, stats: SAMPLE_STATS, penalties: null },
  lose: { mode: 'match', score: [9, 13], won: false, stats: { teams: SAMPLE_STATS.teams, user: { goals: 0, shots: 4, passes: 17, steals: 1, blocks: 0, saves: 0 } }, penalties: null },
  draw: { mode: 'match', score: [12, 12], won: false, stats: { teams: SAMPLE_STATS.teams, user: { goals: 1, shots: 5, passes: 20, steals: 0, blocks: 2, saves: 0 } }, penalties: null },
  pens: {
    mode: 'penalties', score: [4, 2], won: true, stats: { teams: SAMPLE_STATS.teams, user: { goals: 4, shots: 5, passes: 0, steals: 0, blocks: 0, saves: 3 } },
    penalties: { round: 5, shooterTeam: 1, results: [[true, true, false, true, true], [false, false, true, true, false]], userRole: 'keeper' },
  },
  watched: { mode: 'match', score: [10, 12], won: null, watched: true, stats: SAMPLE_STATS, penalties: null },
};

async function fontsReady() {
  if (!document.fonts || !document.fonts.load) return;
  const faces = ['400 16px Barlow', 'italic 400 16px Barlow', '500 16px Barlow', '600 16px Barlow',
    '600 16px "Barlow Condensed"', '700 16px "Barlow Condensed"', '800 16px "Barlow Condensed"', 'italic 800 16px "Barlow Condensed"'];
  try { await Promise.all(faces.map((f) => document.fonts.load(f))); } catch (e) { /* the page still works with fallbacks */ }
}

function soundBoard(audio) {
  const board = document.getElementById('sounds');
  board.hidden = false;
  const items = [
    ['Sifflet : engagement', () => audio.play('whistle', { kind: 'start' })], ['Sifflet : arrêt', () => audio.play('whistle', { kind: 'stop' })],
    ['Sifflet : but', () => audio.play('whistle', { kind: 'goal' })], ['Sifflet : fin', () => audio.play('whistle', { kind: 'end' })],
    ['Rebond doux', () => audio.play('bounce', { speed: 3 })], ['Rebond fort', () => audio.play('bounce', { speed: 11 })],
    ['Poteau', () => audio.play('post', { speed: 22 })], ['Filet', () => audio.play('net', { speed: 22 })],
    ['Réception', () => audio.play('catch', { hard: 0.4 })], ['Arrêt du gardien', () => audio.play('catch', { hard: 1.1 })],
    ['Tir', () => audio.play('swish', { speed: 25 })], ['Chaussure', () => audio.play('squeak', { level: 1 })],
    ['Réception au sol', () => audio.play('land')], ['Contact', () => audio.play('contact')], ['Sirène de table', () => audio.play('buzzer')],
    ['Clameur', () => audio.play('cheer', { amount: 1 })], ['Déception', () => audio.play('groan', { amount: 0.8 })], ['Applaudissements', () => audio.play('applause', { amount: 0.9, dur: 3 })],
    ['Public calme', () => audio.setCrowd(0.15)], ['Public tendu', () => audio.setCrowd(0.6)], ['Public debout', () => audio.setCrowd(1)],
  ];
  for (const [label, fn] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => { audio.unlock(); fn(); });
    board.append(b);
  }
}

async function main() {
  if (!screen) { index(); window.__ready = true; return; }
  const forceTouch = q.get('touch') === '1';
  const input = q.get('input');
  if (input) root.dataset.mhInput = input;
  const mode = q.get('mode') === 'penalties' ? 'penalties' : 'match';
  const feed = createFeed({ mode });
  const backdrop = createBackdrop(document.getElementById('backdrop'));
  const audio = createAudio();
  const hud = createHud(root, { teams: feed.snapshot.match.teams });
  const controls = createControls(root, { forceTouch });
  let paused = false;
  const menus = createMenus(root, {
    onStart: (o) => { log(`onStart ${JSON.stringify(o)}`); menus.hide(); paused = false; },
    onResume: () => { log('onResume'); paused = false; },
    onRestart: () => { log('onRestart'); menus.hide(); feed.jump(feed.scenes[0].name); paused = false; },
    onQuit: () => log('onQuit'),
    onMenu: () => { log('onMenu'); menus.showMain(); },
    onJoin: (r) => log(`onJoin ${JSON.stringify(r.score)}`),
    onSettings: (o) => { log(`onSettings ${JSON.stringify(o)}`); audio.setMuted(!o.sound); },
  });
  audio.setMuted(!menus.getSettings().sound);
  controls.onPause(() => { paused = true; menus.showPause(); log('pause'); });
  controls.onSkip(() => log('skip'));
  window.__ui = { hud, menus, controls, audio, feed, problems: [] };

  const deliver = (events) => { for (const e of events) { hud.onEvent(e, feed.snapshot); audio.onEvent(e, feed.snapshot); } };
  const check = () => { const p = validateSnapshot(feed.snapshot); if (p.length) window.__ui.problems.push(...p); };
  const frame = () => {
    const s = feed.snapshot;
    hud.update(s);
    controls.setContext(s.user.context);
    controls.setSkippable(s.match.phase === 'intro');
    controls.read();
    audio.setCrowd(s.match.phase === 'goal' ? 0.9 : s.match.phase === 'play' ? 0.5 : 0.3);
    backdrop.draw(s);
  };

  const sceneName = q.get('scene');
  let frozen = false;
  if (screen !== 'hud') { deliver(feed.jump(mode === 'penalties' ? 'pen-shoot' : 'attack')); for (let i = 0; i < 80; i++) feed.step(1 / 30); frozen = true; }
  if (screen === 'hud' && sceneName) {
    const sc = feed.scenes.find((x) => x.name === sceneName);
    if (sc) {
      deliver(feed.jump(sceneName));
      const until = q.has('t') ? Number(q.get('t')) : sc.shot;
      for (let t = 0; t < until - 1e-6; t += 1 / 60) { hud.update(feed.snapshot); deliver(feed.step(1 / 60)); check(); }
      frozen = q.get('run') !== '1';
    }
  }
  frame();

  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!frozen && !paused) { deliver(feed.step(dt)); check(); }
    frame();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  if (screen === 'main') menus.showMain();
  else if (screen === 'pause') menus.showPause();
  else if (screen === 'help') {
    menus.showHelp();
    if (q.get('tab') === 'rules') { const tabs = root.querySelectorAll('.mh-tab'); if (tabs[1]) tabs[1].click(); }
  } else if (screen === 'settings') menus.showSettings();
  else if (screen === 'loading') menus.showLoading(Number(q.get('p') || 0.62), 'Préparation des joueuses');
  else if (screen === 'result') menus.showResult(RESULTS[q.get('result')] || RESULTS.win);
  else if (screen === 'sounds') soundBoard(audio);

  await fontsReady();
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
}

main();
