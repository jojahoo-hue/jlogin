// The download half of the BODY runtime, against a real HTTP server (no browser): what a match
// waits for and what follows, byte counts, and how each kind of failure ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUALITY } from '../js/game/sim/contracts.js';
import { fetchBytes, loadAthleteData, manifestName, planLevels, STALL_MS } from '../js/game/render/athlete/body/assets.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/athletes');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const size = (f) => fs.statSync(path.join(dir, f)).size;

/**
 * A server of assets/athletes/ that can misbehave: rules[name] = 404 | 'silent' (never answers) |
 * 'half' (sends half of the file, then nothing) | 'slow' (the whole file, a piece every 60 ms).
 */
async function serve(rules = {}) {
  const seen = [];
  const open = new Set();
  const srv = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '');
    seen.push(name);
    const rule = rules[name];
    if (rule === 'silent') return;
    let data;
    try { data = fs.readFileSync(path.join(dir, name)); } catch (e) { data = null; }
    if (rule === 404 || !data) { res.writeHead(404); res.end('gone'); return; }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    if (rule === 'half') { res.write(data.subarray(0, data.length >> 1)); return; }
    if (rule === 'slow') {
      const step = Math.ceil(data.length / 8);
      let o = 0;
      const t = setInterval(() => {
        res.write(data.subarray(o, o + step));
        o += step;
        if (o >= data.length) { clearInterval(t); res.end(); }
      }, 60);
      res.on('close', () => clearInterval(t));
      return;
    }
    res.end(data);
  });
  srv.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return {
    base: new URL(`http://127.0.0.1:${srv.address().port}/`),
    seen,
    close: () => new Promise((r) => { for (const s of open) s.destroy(); srv.close(r); }),
  };
}

test('a tier waits for the levels a match shows; its close-up level comes afterwards', () => {
  assert.deepEqual(planLevels([0, 2, 2]), { first: [2], later: [0] });
  assert.deepEqual(planLevels([2, 3, 3]), { first: [3], later: [2] });
  assert.deepEqual(planLevels([3, 3, 3]), { first: [3], later: [] });
  for (const q of QUALITY) {
    const { first, later } = planLevels(manifest.tiers[q]);
    assert.equal(first.length, 1, `${q}: one level before the match`);
    assert.deepEqual(later, [manifest.tiers[q][0]], `${q}: the close-up level is not waited for`);
    for (const entry of Object.values(manifest.categories)) {
      assert.ok(size(entry.levels[first[0]].file) < 0.45 * size(entry.levels[later[0]].file) || q === 'low', `${q}: the level of the match is the light one`);
    }
  }
});

test('fetchBytes: the bytes, and their count as they arrive', async () => {
  const s = await serve({ 'f-l3.bin': 'slow' });
  try {
    const pieces = [];
    const buf = await fetchBytes(new URL('f-l3.bin', s.base), { onBytes: (n) => pieces.push(n) });
    assert.equal(buf.byteLength, size('f-l3.bin'));
    assert.deepEqual(Buffer.from(buf), fs.readFileSync(path.join(dir, 'f-l3.bin')));
    assert.equal(pieces.reduce((a, n) => a + n, 0), size('f-l3.bin'));
    assert.ok(pieces.length >= 4, `progress is reported while the file arrives (${pieces.length} pieces)`);
  } finally { await s.close(); }
});

test('fetchBytes: every failure is an Error that names the file, and every wait has an end', async () => {
  assert.ok(STALL_MS >= 15000 && STALL_MS <= 45000, 'the default wait: long enough for a phone, shorter than the patience of the game');
  const s = await serve({ 'f-l2.bin': 404, 'f-l3.bin': 'silent', 'f-l1.bin': 'half', 'f-rig.bin': 'slow' });
  try {
    await assert.rejects(fetchBytes(new URL('f-l2.bin', s.base)), (e) => e instanceof Error && /f-l2\.bin: HTTP 404/.test(e.message));
    // The server accepts the request and says nothing.
    let t0 = Date.now();
    await assert.rejects(fetchBytes(new URL('f-l3.bin', s.base), { stallMs: 400 }), (e) => e instanceof Error && e.name !== 'AbortError' && /f-l3\.bin: nothing received for/.test(e.message));
    assert.ok(Date.now() - t0 < 3000);
    // Half of the file, then silence.
    t0 = Date.now();
    const got = [];
    await assert.rejects(fetchBytes(new URL('f-l1.bin', s.base), { stallMs: 400, onBytes: (n) => got.push(n) }), /f-l1\.bin: nothing received for/);
    assert.ok(Date.now() - t0 < 3000);
    assert.equal(got.reduce((a, n) => a + n, 0), size('f-l1.bin') >> 1, 'the half that came was counted');
    // Slow but alive: 8 pieces 60 ms apart take longer than the wait, and the file arrives.
    const rig = await fetchBytes(new URL('f-rig.bin', s.base), { stallMs: 300 });
    assert.equal(rig.byteLength, size('f-rig.bin'));
    // The caller gives up.
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 100);
    await assert.rejects(fetchBytes(new URL('f-l3.bin', s.base), { signal: ctl.signal }), (e) => e.name === 'AbortError' && /f-l3\.bin/.test(e.message));
    // Nobody listens at that address.
    await assert.rejects(fetchBytes('http://127.0.0.1:9/f-l0.bin', { stallMs: 2000 }), (e) => e instanceof Error && /f-l0\.bin: /.test(e.message));
  } finally { await s.close(); }
});

for (const quality of ['low', 'medium', 'high']) {
  test(`loadAthleteData ${quality}: only the files of the category, the close-up level on request`, async () => {
    const s = await serve();
    try {
      const entry = manifest.categories.M;
      const tier = manifest.tiers[quality];
      let bytes = 0;
      let told = null;
      const data = await loadAthleteData(s.base, 'M', quality, { onBytes: (n) => { bytes += n; }, onManifest: (m) => { told = m; } });
      const match = entry.levels[tier[1]].file;
      const close = entry.levels[tier[0]].file;
      assert.deepEqual([...s.seen].sort(), [manifestName('M'), entry.rig.file, match].sort(), 'nothing else is requested');
      assert.ok(s.seen.every((f) => !/^(f-|skin-f|scalp-f)/.test(f) && f !== 'manifest.json'));
      assert.deepEqual([...data.levels.keys()], [tier[1]]);
      assert.deepEqual(data.firstLevels, [tier[1]]);
      assert.deepEqual(data.laterLevels, [tier[0]]);
      assert.equal(data.firstBytes, size(entry.rig.file) + size(match));
      assert.equal(told.firstBytes, data.firstBytes);
      assert.equal(bytes, size(manifestName('M')) + data.firstBytes, 'every byte was counted');
      assert.ok(data.levels.get(tier[1]).parts.skin.nv > 300);
      // The background half.
      let later = 0;
      const job = data.loadLater({ onBytes: (n) => { later += n; } });
      assert.equal(data.loadLater(), job, 'asked twice, fetched once');
      await job;
      assert.equal(later, size(close));
      assert.deepEqual(s.seen.filter((f) => f === close).length, 1);
      assert.deepEqual([...data.levels.keys()].sort(), [tier[0], tier[1]].sort());
      assert.ok(data.levels.get(tier[0]).parts.skin.nv > data.levels.get(tier[1]).parts.skin.nv);
    } finally { await s.close(); }
  });
}

test('loadAthleteData: a geometry file or a manifest that fails rejects, naming the file', async () => {
  let s = await serve({ 'f-l2.bin': 404 });
  try {
    await assert.rejects(loadAthleteData(s.base, 'F', 'medium'), /f-l2\.bin: HTTP 404/);
  } finally { await s.close(); }
  s = await serve({ 'f-rig.bin': 'silent' });
  try {
    await assert.rejects(loadAthleteData(s.base, 'F', 'medium', { stallMs: 400 }), /f-rig\.bin: nothing received for/);
  } finally { await s.close(); }
  s = await serve({ [manifestName('F')]: 404 });
  try {
    await assert.rejects(loadAthleteData(s.base, 'F', 'medium'), /manifest-f\.json: HTTP 404/);
  } finally { await s.close(); }
  // The close-up level fails after the match has its data: the match data stays good.
  s = await serve({ 'f-l0.bin': 404 });
  try {
    const data = await loadAthleteData(s.base, 'F', 'medium');
    await assert.rejects(data.loadLater(), /f-l0\.bin: HTTP 404/);
    assert.deepEqual([...data.levels.keys()], [2]);
  } finally { await s.close(); }
});
