#!/usr/bin/env node
// Capture d'ecran d'une page du site dans Chromium headless (WebGL logiciel).
//
//   node tools/shot.mjs --path /index.html --out /tmp/x.png
//   node tools/shot.mjs --path "/dev/venue.html?quality=high" --out v.png --ready --delay 500
//   node tools/shot.mjs --path /index.html --device "Pixel 7 landscape" --out m.png
//
// Options :
//   --root DIR      dossier servi (defaut : le dossier du site, parent de tools/)
//   --path URL      chemin + query (defaut /index.html)
//   --out FILE      fichier PNG de sortie (obligatoire)
//   --width N --height N --dpr N   fenetre (defaut 1280x720, dpr 1)
//   --device NOM    emulation Playwright (remplace width/height/dpr)
//   --ready         attendre window.__ready === true avant la capture
//   --delay MS      attente supplementaire avant la capture (defaut 300)
//   --eval JS       code execute dans la page avant la capture (peut etre async)
//   --full          capture de la page entiere
//   --timeout MS    delai maximal (defaut 120000)
// Code de sortie 1 si la page a leve une erreur JavaScript ou une requete a echoue.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage, waitReady } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = { root: path.resolve(here, '..'), path: '/index.html', out: null, width: 1280, height: 720, dpr: 1, device: null, ready: false, delay: 300, eval: null, full: false, timeout: 120000 };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === '--root') opt.root = path.resolve(next());
  else if (a === '--path') opt.path = next();
  else if (a === '--out') opt.out = next();
  else if (a === '--width') opt.width = +next();
  else if (a === '--height') opt.height = +next();
  else if (a === '--dpr') opt.dpr = +next();
  else if (a === '--device') opt.device = next();
  else if (a === '--ready') opt.ready = true;
  else if (a === '--delay') opt.delay = +next();
  else if (a === '--eval') opt.eval = next();
  else if (a === '--full') opt.full = true;
  else if (a === '--timeout') opt.timeout = +next();
  else { console.error(`Option inconnue : ${a}`); process.exit(2); }
}
if (!opt.out) { console.error('Il manque --out FILE'); process.exit(2); }

let failed = false;
await withPage({ root: opt.root, urlPath: opt.path, width: opt.width, height: opt.height, dpr: opt.dpr, device: opt.device, timeout: opt.timeout }, async (page, ctx) => {
  if (opt.ready) await waitReady(page, opt.timeout);
  if (opt.eval) {
    const r = await page.evaluate(`(async () => { ${opt.eval} })()`);
    if (r !== undefined) console.log('eval ->', JSON.stringify(r));
  }
  if (opt.delay) await page.waitForTimeout(opt.delay);
  await page.screenshot({ path: opt.out, fullPage: opt.full });
  console.log(`capture : ${opt.out}`);
  if (ctx.logs.length) {
    console.log(`--- console (${ctx.logs.length}) ---`);
    for (const l of ctx.logs.slice(0, 40)) console.log(l.slice(0, 600));
  } else {
    console.log('console : aucune erreur, aucun avertissement');
  }
  failed = ctx.logs.some((l) => l.startsWith('[pageerror]') || l.startsWith('[requestfailed]') || l.startsWith('[http '));
});
process.exit(failed ? 1 : 0);
