// ANIM: loading the motion library (assets/motion) does not hang. A download that stalls is given up after a
// time without a single byte, and the error names the file, so that the game's fallback can act (world.js
// goes on with the stand-in players when the factory of the athletes rejects).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadMotionLibrary, MOTION_STALL_MS } from '../js/game/render/athlete/motion/library.js';

const dir = new URL('../assets/motion/', import.meta.url);
const FILES = { 'motion.json': fs.readFileSync(new URL('motion.json', dir)), 'motion.bin': fs.readFileSync(new URL('motion.bin', dir)) };
const nameOf = (url) => String(url).split('/').pop();

/** Replaces fetch for the time of one test. `how(name)`: 'ok' | 'never' | 'stall' | 'slow' | a status number. */
async function withFetch(how, run) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = (url, init = {}) => {
    const name = nameOf(url);
    const mode = how(name);
    const rec = { name, aborted: false };
    seen.push(rec);
    const signal = init.signal;
    if (signal) signal.addEventListener('abort', () => { rec.aborted = true; });
    const abortError = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    if (mode === 'never') return new Promise((resolve, reject) => { if (signal) signal.addEventListener('abort', () => reject(abortError())); });
    if (typeof mode === 'number') return Promise.resolve(new Response('no', { status: mode }));
    const bytes = FILES[name];
    if (mode === 'ok') return Promise.resolve(new Response(bytes));
    // A body that comes in pieces: 'slow' keeps coming (a piece every 15 ms), 'stall' stops after the first piece.
    let sent = 0, timer = 0;
    const piece = Math.ceil(bytes.length / 8);
    const body = new ReadableStream({
      start(c) { if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); try { c.error(abortError()); } catch { /* closed */ } }); },
      pull(c) {
        if (sent > 0 && mode === 'stall') return new Promise(() => {});
        return new Promise((resolve) => {
          timer = setTimeout(() => {
            c.enqueue(new Uint8Array(bytes.subarray(sent, sent + piece)));
            sent += piece;
            if (sent >= bytes.length) c.close();
            resolve();
          }, sent === 0 ? 0 : 15);
        });
      },
    });
    return Promise.resolve(new Response(body));
  };
  try { return await run(seen); } finally { globalThis.fetch = real; }
}

test('the motion library loads from its two files', async () => {
  await withFetch(() => 'ok', async () => {
    const lib = await loadMotionLibrary('http://site.test/assets/motion');
    assert.ok(lib.clips.run && lib.clips.throwStep && lib.joints.length > 15);
  });
  assert.ok(MOTION_STALL_MS >= 8000 && MOTION_STALL_MS <= 30000, 'the wait for a byte is of the order of the other assets');
});

test('a download of motion.bin that never answers is given up, and the error names the file', async () => {
  await withFetch((name) => (name === 'motion.bin' ? 'never' : 'ok'), async (seen) => {
    const t0 = Date.now();
    await assert.rejects(loadMotionLibrary('http://site.test/assets/motion/', { stallMs: 60 }), (e) => {
      assert.match(e.message, /motion\.bin/);
      assert.match(e.message, /no data for/);
      assert.equal(e.file, 'motion.bin');
      assert.equal(e.stalled, true);
      return true;
    });
    assert.ok(Date.now() - t0 < 1500, `gave up after ${Date.now() - t0} ms`);
    assert.ok(seen.find((r) => r.name === 'motion.bin').aborted, 'the request was aborted, not left open');
  });
});

test('a download that stops in the middle is given up; one that is slow but keeps coming is not', async () => {
  await withFetch((name) => (name === 'motion.bin' ? 'stall' : 'ok'), async (seen) => {
    await assert.rejects(loadMotionLibrary('http://site.test/assets/motion/', { stallMs: 60 }), /motion\.bin could not be loaded \(no data for/);
    assert.ok(seen.find((r) => r.name === 'motion.bin').aborted);
  });
  await withFetch((name) => (name === 'motion.json' ? 'stall' : 'ok'), async () => {
    await assert.rejects(loadMotionLibrary('http://site.test/assets/motion/', { stallMs: 60 }), /motion\.json could not be loaded \(no data for/);
  });
  // Eight pieces 15 ms apart: longer in all than the 60 ms without a byte, and fine.
  await withFetch(() => 'slow', async () => {
    const lib = await loadMotionLibrary('http://site.test/assets/motion/', { stallMs: 60 });
    assert.ok(lib.clips.run);
  });
});

test('a missing file, a broken file and a caller who gives up each say which file and why', async () => {
  await withFetch((name) => (name === 'motion.bin' ? 404 : 'ok'), async (seen) => {
    await assert.rejects(loadMotionLibrary('http://site.test/assets/motion/'), /motion\.bin could not be loaded \(HTTP 404\) from http:\/\/site\.test\/assets\/motion\/motion\.bin/);
    assert.equal(seen.length, 2);
  });
  const real = FILES['motion.json'];
  FILES['motion.json'] = Buffer.from('<!doctype html><title>404</title>');
  try {
    await withFetch(() => 'ok', async () => {
      await assert.rejects(loadMotionLibrary('http://site.test/assets/motion/'), /motion\.json is not valid JSON/);
    });
  } finally { FILES['motion.json'] = real; }
  await withFetch(() => 'never', async (seen) => {
    const ctl = new AbortController();
    const p = loadMotionLibrary('http://site.test/assets/motion/', { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 20);
    await assert.rejects(p, (e) => e.name === 'AbortError' && /motion\.(json|bin)/.test(e.message));
    assert.ok(seen.every((r) => r.aborted), 'both requests were aborted');
  });
});
