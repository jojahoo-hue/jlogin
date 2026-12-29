// Outils de test navigateur (Playwright + Chromium headless, WebGL logiciel).
// Usage dans un script :
//   import { withPage } from './browser.mjs';
//   await withPage({ root: '..', urlPath: '/index.html' }, async (page, ctx) => { ... });
// Le serveur statique est demarre et arrete automatiquement.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** Demarre un serveur statique sur 127.0.0.1 (port libre par defaut). */
export function startServer(root, port = 0) {
  const base = path.resolve(root);
  const srv = http.createServer((req, res) => {
    let rel = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(base, rel);
    if (file !== base && !file.startsWith(base + path.sep)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    srv.listen(port, '127.0.0.1', () => {
      const p = srv.address().port;
      resolve({ srv, port: p, url: `http://127.0.0.1:${p}`, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

// Messages du pilote logiciel sans interet pour nous.
const NOISE = [/GPU stall due to ReadPixels/, /GL Driver Message/, /Automatic fallback to software WebGL/];

/**
 * Ouvre une page et appelle fn(page, ctx). ctx.logs contient erreurs et avertissements console.
 * opts: { root, urlPath, width, height, dpr, device, args, timeout }
 *   device: nom Playwright (ex. 'Pixel 7', 'Pixel 7 landscape', 'iPhone 14 landscape').
 */
export async function withPage(opts, fn) {
  const {
    root, urlPath = '/', width = 1280, height = 720, dpr = 1, device = null, args = [], timeout = 120000,
  } = opts;
  const { chromium, devices } = require('playwright');
  const server = await startServer(root);
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...args] });
  const logs = [];
  try {
    let ctxOpts = { viewport: { width, height }, deviceScaleFactor: dpr };
    if (device) {
      if (!devices[device]) throw new Error(`Appareil Playwright inconnu : ${device}`);
      ctxOpts = { ...devices[device] };
    }
    const context = await browser.newContext(ctxOpts);
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.on('console', (m) => {
      const t = m.type();
      if (t !== 'error' && t !== 'warning') return;
      const text = m.text();
      if (NOISE.some((re) => re.test(text))) return;
      logs.push(`[${t}] ${text}`);
    });
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e.stack || e}`));
    page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText || ''}`));
    page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
    await page.goto(server.url + urlPath, { waitUntil: 'load' });
    return await fn(page, { logs, server, context, browser });
  } finally {
    await browser.close();
    await server.close();
  }
}

/** Attend que la page signale window.__ready === true (ou echoue apres timeout ms). */
export async function waitReady(page, timeout = 90000) {
  await page.waitForFunction(() => window.__ready === true, null, { timeout });
}
