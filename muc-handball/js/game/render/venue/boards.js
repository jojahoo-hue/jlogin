// LED perimeter boards along the far touch line: scrolling messages in the club colours.
import * as THREE from 'three';
import { LAYER_REFLECT, box, canvasTexture, mergeGeometries } from './shared.js';

const LENGTH = 44;
const HEIGHT = 0.9;
const Z = -12.35;
const FONT = '800 italic 74px "Barlow Condensed", "Arial Narrow", sans-serif';

function draw(g, w, h, messages, colors) {
  g.fillStyle = colors.back;
  g.fillRect(0, 0, w, h);
  g.font = FONT;
  g.textBaseline = 'middle';
  // lay the messages out one after another, then stretch the gaps so that the strip loops exactly
  const widths = messages.map((m) => g.measureText(m).width);
  const cycle = [];
  let used = 0;
  let i = 0;
  while (used + widths[i % messages.length] + 90 < w || cycle.length < messages.length) {
    cycle.push(i % messages.length);
    used += widths[i % messages.length];
    i++;
    if (cycle.length > 40) break;
  }
  const squeeze = Math.min(1, (w - 50 * cycle.length) / used); // too much text: narrow the letters, never overlap
  const gap = Math.max(50, (w - used * squeeze) / cycle.length);
  let x = gap / 2;
  cycle.forEach((k, n) => {
    g.fillStyle = n % 2 ? colors.text : colors.alt;
    g.fillText(messages[k], x, h / 2 + 3, widths[k] * squeeze);
    x += widths[k] * squeeze + gap;
    g.fillStyle = colors.alt;
    g.beginPath();
    g.arc(x - gap / 2, h / 2, 9, 0, Math.PI * 2);
    g.fill();
  });
  g.fillStyle = colors.alt;
  g.fillRect(0, 0, w, 5);
  g.fillRect(0, h - 5, w, 5);
}

/**
 * @param {object} pipeline
 * @param {{ kits?: object[], boardMessages?: string[], clubShort?: string }} options
 * @returns {{ group: THREE.Group, ready: Promise<void>, update: (dt: number, time: number) => void, dispose: () => void }}
 */
export function createBoards(pipeline, { kits, boardMessages, clubShort } = {}) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'boards';
  const kit = (kits && kits[0]) || {};
  const colors = { back: kit.shorts || '#0a1b33', text: '#ffffff', alt: kit.shirtAccent || '#ffc93c' };
  const fallback = [`${clubShort || 'MUC'} HANDBALL`, 'VIENS JOUER AU HANDBALL', 'REJOINS LE CLUB'];
  const messages = (Array.isArray(boardMessages) ? boardMessages : []).map((m) => String(m).trim().toUpperCase()).filter(Boolean);
  const list = messages.length ? messages : fallback;
  const width = tier.hdr ? 4096 : 2048;
  // always laid out on a 4096 px wide strip; the low tier stores it at half the horizontal resolution
  const paintStrip = (g) => {
    g.setTransform(width / 4096, 0, 0, 1, 0, 0);
    draw(g, 4096, 96, list, colors);
  };
  const texture = canvasTexture(width, 96, paintStrip, { repeat: true, anisotropy: tier.anisotropy });

  // the display itself is emissive: brighter than white paper in the shade, readable in the sun
  const face = new THREE.Mesh(new THREE.PlaneGeometry(LENGTH, HEIGHT), new THREE.MeshBasicMaterial({ map: texture, color: new THREE.Color(2.4, 2.4, 2.4) }));
  face.position.set(0, HEIGHT / 2 + 0.06, Z + 0.071);
  face.layers.enable(LAYER_REFLECT);
  const body = new THREE.Mesh(
    mergeGeometries([box(LENGTH + 0.1, HEIGHT + 0.1, 0.14, 0, HEIGHT / 2 + 0.05, Z, '#15181c'), box(LENGTH + 0.1, 0.05, 0.4, 0, 0.025, Z - 0.1, '#15181c')]),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
  );
  body.castShadow = true;
  body.layers.enable(LAYER_REFLECT);
  group.add(body, face);

  // redraw with the site's own font once it is available (self-hosted, no third-party request)
  let disposed = false;
  const ready = (async () => {
    try {
      if (typeof FontFace === 'undefined' || !document.fonts) return;
      const url = new URL('../../../../assets/fonts/barlow-condensed-latin-800-italic.woff2', import.meta.url);
      const fontFace = new FontFace('Barlow Condensed', `url("${url.href}")`, { weight: '800', style: 'italic' });
      document.fonts.add(await fontFace.load());
      if (disposed) return;
      paintStrip(texture.image.getContext('2d'));
      texture.needsUpdate = true;
    } catch (e) {
      // the fallback font stays
    }
  })();

  return {
    group, ready,
    update(dt, time) { texture.offset.x = (time * 0.014) % 1; },
    dispose() {
      disposed = true;
      face.geometry.dispose();
      face.material.dispose();
      body.geometry.dispose();
      body.material.dispose();
      texture.dispose();
    },
  };
}
