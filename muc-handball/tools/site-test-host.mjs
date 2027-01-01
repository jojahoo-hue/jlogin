// Static server that behaves like an ordinary host: Last-Modified + ETag, 304 on revalidation, gzip for text,
// no Cache-Control (browsers then use heuristic freshness). Logs every request: { url, status, bytes, t }.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const TEXT = /\.(html|js|css|json|svg|txt|md)$/;
const zcache = new Map();
export function startServer(root, { gzip = true, cache = 'heuristic', port = 0 } = {}) {
  const base = path.resolve(root); const log = []; const t0 = Date.now();
  const srv = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0].split('#')[0]); if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.stat(file, (e, st) => {
      if (e || !st.isFile()) { log.push({ url: req.url, status: 404, bytes: 0, t: Date.now() - t0 }); res.writeHead(404); res.end('not found'); return; }
      const etag = `"${st.size}-${Math.floor(st.mtimeMs)}"`;
      const h = { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' };
      if (cache === 'heuristic') { h['last-modified'] = new Date(Date.now() - 30 * 86400e3).toUTCString(); h.etag = etag; }
      else if (cache === 'etag') { h.etag = etag; h['cache-control'] = 'no-cache'; }
      else if (cache === 'none') { h['cache-control'] = 'no-store'; }
      if (cache !== 'none' && req.headers['if-none-match'] === etag) { log.push({ url: req.url, status: 304, bytes: 0, t: Date.now() - t0 }); res.writeHead(304, h); res.end(); return; }
      if (cache === 'heuristic' && req.headers['if-modified-since']) { log.push({ url: req.url, status: 304, bytes: 0, t: Date.now() - t0 }); res.writeHead(304, h); res.end(); return; }
      let data = fs.readFileSync(file);
      if (gzip && TEXT.test(file) && /gzip/.test(req.headers['accept-encoding'] || '')) {
        const k = file + etag; if (!zcache.has(k)) zcache.set(k, zlib.gzipSync(data, { level: 9 })); data = zcache.get(k);
        h['content-encoding'] = 'gzip'; h.vary = 'Accept-Encoding';
      }
      h['content-length'] = data.length;
      log.push({ url: req.url, status: 200, bytes: data.length, t: Date.now() - t0 });
      res.writeHead(200, h); res.end(data);
    });
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, log, reset: () => { log.length = 0; }, close: () => new Promise((x) => { srv.closeAllConnections?.(); srv.close(x); }) })));
}
