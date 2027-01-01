// Plain textures that stand in for a skin, hair or scalp file that could not be downloaded: the
// match is played with flat skin tones and simple eyes and eyebrows rather than not at all.
import * as THREE from 'three';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(c, colorSpace) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = colorSpace;
  return t;
}

const toSrgb = (x) => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));

/**
 * A skin atlas of one colour, the mean of the real one (so the tints of the roster stay right),
 * with two simple eyes where the eye texture sits.
 * @param {number[]} mean linear RGB, manifest skin[].mean
 * @param {number[]} eyeRect [u0, v0, u1, v1]
 * @returns {THREE.Texture}
 */
export function plainSkin(mean, eyeRect) {
  const S = 256;
  const c = canvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = `rgb(${mean.map(toSrgb).join(',')})`;
  g.fillRect(0, 0, S, S);
  const x0 = eyeRect[0] * S;
  const y0 = (1 - eyeRect[3]) * S;
  const w = (eyeRect[2] - eyeRect[0]) * S;
  const h = (eyeRect[3] - eyeRect[1]) * S;
  g.fillStyle = '#c4c4bf';
  g.fillRect(x0, y0, w, h);
  // The two eyeballs of the atlas: upper right and lower left of the square.
  for (const [cx, cy] of [[0.717, 0.327], [0.31, 0.708]]) {
    const x = x0 + cx * w;
    const y = y0 + cy * h;
    const ball = g.createRadialGradient(x, y, 0, x, y, 0.33 * w);
    ball.addColorStop(0, '#e2e0db');
    ball.addColorStop(0.7, '#cfccc6');
    ball.addColorStop(1, '#8e8a86');
    g.fillStyle = ball;
    g.beginPath(); g.arc(x, y, 0.33 * w, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#4e321f';
    g.beginPath(); g.arc(x, y, 0.115 * w, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#0b0908';
    g.beginPath(); g.arc(x, y, 0.048 * w, 0, Math.PI * 2); g.fill();
  }
  return finish(c, THREE.SRGBColorSpace);
}

/**
 * An atlas of eyebrow cards of one grey (tinted per athlete like the real one): a plain arched
 * stroke in each eyebrow tile, nothing in the eyelash tiles. Hair itself does not read this atlas.
 * @param {{meanLinear?: number}} info manifest.hair
 * @returns {THREE.Texture}
 */
export function plainHairAtlas(info = {}) {
  // Layout of tools/athlete-bake/textures.py: 4 x 4 tiles, eyebrows in the first three columns.
  const W = 256;
  const H = 64;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const grey = toSrgb(info.meanLinear ?? 0.2);
  // The whole atlas carries the colour (transparent): the edge of a stroke does not darken.
  g.fillStyle = `rgba(${grey},${grey},${grey},0.004)`;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = `rgb(${grey},${grey},${grey})`;
  g.lineCap = 'round';
  const tw = W / 4;
  const th = H / 4;
  g.lineWidth = th * 0.34;
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 4; row++) {
      const x = col * tw;
      const y = row * th;
      g.beginPath();
      g.moveTo(x + tw * 0.08, y + th * 0.64);
      g.quadraticCurveTo(x + tw * 0.45, y + th * 0.1, x + tw * 0.92, y + th * 0.56);
      g.stroke();
    }
  }
  return finish(c, THREE.SRGBColorSpace);
}

/**
 * A scalp mask drawn from the geometry: the hair shells are the scalp patch of the skin mesh and
 * keep its texture coordinates, so their footprint in the atlas is where the hair grows. The
 * hairline is the edge of the patch, a little lower and harder than the painted one.
 * @param {Object<string, object>} parts decoded parts of one level
 * @returns {THREE.Texture}
 */
export function plainScalpMask(parts) {
  const S = 256;
  const c = canvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  g.lineWidth = 1;
  for (const p of Object.values(parts)) {
    if (!p.hair || !p.ext || (p.hair.mode !== 1 && p.hair.mode !== 3)) continue;
    const uv = p.uv;
    const idx = p.index;
    g.beginPath();
    for (let t = 0; t < idx.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = idx[t + k] * 2;
        const x = (uv[i] / 65535) * S;
        const y = (1 - uv[i + 1] / 65535) * S;
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
    }
    g.fill();
    g.stroke(); // closes the hairline cracks between triangles
  }
  return finish(c, THREE.NoColorSpace);
}
