// The varnished floor of the venue in a real browser (headless Chromium, software WebGL), through
// the venue viewer dev/venue.html: what the varnish adds to the picture stays bounded. A fill light
// draws no highlight (it used to lay a white column across the floor for the replay seats on the sea
// side), the streak of the low sun stays golden at the exposure of the court, and the broadcast
// picture is as bright as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage, waitReady } from '../tools/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Lower 55 % of the picture (the floor: the viewer is opened without figures), at 160 x 90.
// fillHighlight: the most any pixel gains (luma, 0..255) from the fill light called 'bounce';
// top*: mean of the brightest 2 % of these pixels; meanLuma: all of them.
const MEASURE = `(() => {
  const { pipeline, venue } = window.__venue;
  const grab = () => {
    venue.update(0, 12); pipeline.render(0);
    const w = 160, h = 90, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(pipeline.renderer.domElement, 0, 0, w, h);
    return { d: g.getImageData(0, 0, w, h).data, w, h };
  };
  let bounce = null; pipeline.scene.traverse((o) => { if (o.isLight && o.name === 'bounce') bounce = o; });
  if (!bounce) return { error: 'no fill light named bounce' };
  const a = grab();
  const keep = bounce.intensity; bounce.intensity = 0; const b = grab(); bounce.intensity = keep;
  const from = Math.floor(a.h * 0.45) * a.w * 4;
  let n = 0, maxDiff = 0; const lum = [];
  for (let i = from; i < a.d.length; i += 4) {
    n++;
    const la = 0.2126 * a.d[i] + 0.7152 * a.d[i + 1] + 0.0722 * a.d[i + 2];
    const lb = 0.2126 * b.d[i] + 0.7152 * b.d[i + 1] + 0.0722 * b.d[i + 2];
    maxDiff = Math.max(maxDiff, la - lb);
    lum.push([la, a.d[i], a.d[i + 2]]);
  }
  lum.sort((p, q) => q[0] - p[0]);
  const top = lum.slice(0, Math.ceil(n / 50));
  const mean = (k) => top.reduce((s, p) => s + p[k], 0) / top.length;
  return { fillHighlight: maxDiff, topLuma: mean(0), topRed: mean(1), topBlue: mean(2), meanLuma: lum.reduce((s, p) => s + p[0], 0) / n, look: pipeline.info().look };
})()`;

async function measure(quality, view) {
  return withPage({ root, urlPath: `/dev/venue.html?quality=${quality}&dummies=0&${view}`, width: 320, height: 180, timeout: 240000 }, async (page, ctx) => {
    await waitReady(page, 240000);
    const r = await page.evaluate(MEASURE);
    assert.deepEqual(ctx.logs, [], 'no console error, no three.js warning');
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.look, 'court', 'measured at the exposure of the court');
    return r;
  });
}

for (const quality of ['low', 'high']) {
  test(`floor, ${quality} tier: a fill light draws no highlight on the varnish (seat on the sea side, looking at the stand)`, { timeout: 300000 }, async () => {
    const r = await measure(quality, 'at3=0,4.8,-13.9&look3=0,1.3,0&fov=30');
    // 95 before the fix (a white column), about 4 after: the diffuse part of the fill only.
    assert.ok(r.fillHighlight < 20, `the fill light adds at most its diffuse part to the floor (${r.fillHighlight.toFixed(1)} of 255)`);
  });

  test(`floor, ${quality} tier: the streak of the sun stays golden at the exposure of the court (high corner seat, looking west)`, { timeout: 300000 }, async () => {
    const r = await measure(quality, 'at3=-22.4,4.8,11.4&look3=-8,1.3,-4&fov=15.5');
    // before the bound: luma 223 to 226 with blue at 181 to 188 (nearly white); after: about 190 with blue near 152
    assert.ok(r.topLuma < 208, `the brightest part of the floor is not a white hole (luma ${r.topLuma.toFixed(0)})`);
    assert.ok(r.topLuma > 165, `the streak is still bright (luma ${r.topLuma.toFixed(0)})`);
    assert.ok(r.topRed - r.topBlue > 45, `the streak is golden (red ${r.topRed.toFixed(0)}, blue ${r.topBlue.toFixed(0)})`);
  });

  test(`floor, ${quality} tier: the broadcast picture is not darker for it`, { timeout: 300000 }, async () => {
    const r = await measure(quality, 'cam=tv');
    // 131.7 (low) and 126.1 (high) before the bound, the same within 0.2 after it
    assert.ok(r.meanLuma > 120, `the floor seen from the platform keeps its light (mean luma ${r.meanLuma.toFixed(1)})`);
    assert.ok(r.topLuma > 168, `and its sunlit part keeps its brightness (luma ${r.topLuma.toFixed(0)})`);
    assert.ok(r.fillHighlight < 20, `no highlight of the fill light from there either (${r.fillHighlight.toFixed(1)})`);
  });
}
