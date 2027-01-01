// Builds a stand-alone demo of the game: the game alone, with neutral team names and without the
// club's name, as a folder that holds only what the demo loads (its page, the code the game really
// imports, its sheet, the 3D engine, the athletes, the motion library and the fonts).
//
//   node tools/demo/build.mjs <output folder>        (from the site's folder)
//
// The site itself is not touched. Every rewording below must apply exactly once: when the game's
// code changes one of these lines, the build stops and names it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '..', '..');
if (!process.argv[2]) {
  console.error('usage: node tools/demo/build.mjs <output folder>');
  process.exit(2);
}
const OUT = path.resolve(process.argv[2]);
if (OUT === SITE || SITE.startsWith(`${OUT}${path.sep}`) || OUT.startsWith(`${SITE}${path.sep}`)) {
  console.error('the output folder must be outside the site folder');
  process.exit(2);
}

// ---- 1. what the game loads: the import graph of js/game/main.js ----------------------------------
function gameModules() {
  const seen = new Set();
  const stack = [path.join(SITE, 'js/game/main.js')];
  const link = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(link)) {
      const spec = match[1] || match[2] || match[3];
      if (spec.startsWith('.')) stack.push(path.resolve(path.dirname(file), spec)); // bare names are the engine (vendor/)
    }
  }
  return [...seen].map((file) => path.relative(SITE, file).split(path.sep).join('/')).sort();
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function copy(rel, as = rel) {
  const to = path.join(OUT, as);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(SITE, rel), to);
  fs.chmodSync(to, 0o644);
}
function copyDir(rel, rename = (name) => name) {
  for (const entry of fs.readdirSync(path.join(SITE, rel), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isSymbolicLink()) throw new Error(`symbolic link: ${child}`);
    if (entry.isDirectory()) copyDir(child, rename);
    else copy(child, `${rel}/${rename(entry.name)}`);
  }
}

const modules = gameModules();
for (const rel of modules) copy(rel);
copy('css/game.css');
copyDir('vendor/three', (name) => (name === 'LICENSE' ? 'LICENSE.txt' : name)); // a host serves a file by its extension
copyDir('assets/athletes');
copyDir('assets/motion');
copyDir('assets/fonts');

// ---- 2. neutral names -------------------------------------------------------------------------------
const EDITS = [
  ['js/game/ui/strings.js', "title: 'MUC Handball',", "title: 'Handball 3D',"],
  ['js/game/ui/strings.js', "quit: 'Retour au site',", "quit: 'Quitter la démo',"],
  ['js/game/ui/menu-screens.js', "el('span', 'mh-brand-muc', 'MUC'), el('span', 'mh-brand-hb', 'Handball')", "el('span', 'mh-brand-a', 'Handball'), el('span', 'mh-brand-hb', '3D')"],
  ['css/game.css', '.mh-brand-muc {', '.mh-brand-a {'],
  ['css/game.css', '/* MUC Handball:', '/* Handball 3D:'],
  ['js/game/ui/menus.js', "'muc-hb-choice'", "'hb3d-choice'"],
  ['js/game/ui/menus.js', "'muc-hb-settings'", "'hb3d-settings'"],
  ['js/game/ui/hud.js', "{ name: 'MUC Handball', short: 'MUC' }", "{ name: 'Domicile', short: 'DOM' }"],
  ['js/game/ui/hud.js', "'muc-hb-tips'", "'hb3d-tips'"],
  ['js/game/ui/menu-result.js', "['MUC', 'VIS']", "['DOM', 'VIS']"],
  ['js/game/world.js', "['MUC HANDBALL', 'VIENS JOUER AU HANDBALL', 'REJOINS LE CLUB']", "['HANDBALL 3D', 'VIENS JOUER AU HANDBALL', 'REJOINS UN CLUB']"],
  ['js/game/world.js', "[{ short: 'MUC' }, { short: 'VIS' }]", "[{ short: 'DOM' }, { short: 'VIS' }]"],
  ['js/game/options.js', "'muc-hb-choice'", "'hb3d-choice'"],
  ['js/game/sim/state.js', "{ name: 'MUC Handball', short: 'MUC' }", "{ name: 'Domicile', short: 'DOM' }"],
  ['js/game/main.js', "{ name: 'MUC Handball', short: 'MUC' }", "{ name: 'Domicile', short: 'DOM' }"],
  ['js/game/render/athlete/body/kit.js', "'MUC Kit Numbers'", "'HB Kit Numbers'"],
  ['js/game/render/athlete/body/index.js', "label: 'MUC'", "label: 'DOM'"],
  ['js/game/render/venue/boards.js', "${clubShort || 'MUC'} HANDBALL", 'HANDBALL 3D'],
  ['js/game/render/venue/palms.js', 'muc-palm-', 'hb-palm-'],
  ['js/game/render/venue/crowd.js', "'muc-crowd-2'", "'hb-crowd-2'"],
  ['js/game/render/venue/court.js', 'muc-court-', 'hb-court-'],
  ['js/game/render/venue/landscape.js', "'muc-sea'", "'hb-sea'"],
  ['js/game/render/venue/index.js', 'bay of Fort-de-France at golden hour', 'bay at golden hour'],
  ['assets/motion/motion.json', '"generator":"tools/mocap-bake (MUC Handball)"', '"generator":"tools/mocap-bake"'],
];
for (const [rel, from, to] of EDITS) {
  const file = path.join(OUT, rel);
  const parts = fs.readFileSync(file, 'utf8').split(from);
  if (parts.length !== 2) {
    console.error(`${rel}: "${from}" found ${parts.length - 1} times, expected 1. Update EDITS in tools/demo/build.mjs.`);
    process.exit(1);
  }
  fs.writeFileSync(file, parts.join(to));
}

// ---- 3. the page --------------------------------------------------------------------------------------
fs.copyFileSync(path.join(HERE, 'demo.html'), path.join(OUT, 'index.html'));

// ---- 4. what is in the folder, and what a reader of its files would still find ------------------------
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else files.push(path.relative(OUT, full).split(path.sep).join('/'));
  }
})(OUT);
files.sort();
const WATCH = [
  ['the club\'s name', /muc(?!h|omp)/gi], // "much" and the engine's "muComp" are not the club
  ['a path of the build machine', /\/tmp\/|\/home\/|\/root\//g],
];
const left = [];
for (const rel of files.filter((f) => /\.(js|css|html|json|md|txt)$/.test(f))) {
  const text = fs.readFileSync(path.join(OUT, rel), 'utf8');
  for (const [what, pattern] of WATCH) {
    const hits = text.match(pattern);
    if (hits) left.push(`${rel}: ${what} (${[...new Set(hits)].join(', ')})`);
  }
}
const bytes = files.reduce((sum, rel) => sum + fs.statSync(path.join(OUT, rel)).size, 0);
console.log(`${files.length} files, ${(bytes / 1048576).toFixed(1)} MB, ${modules.length} modules of the game, in ${OUT}`);
if (left.length) {
  console.error(`still in the demo's files:\n  ${left.join('\n  ')}`);
  process.exit(1);
}
