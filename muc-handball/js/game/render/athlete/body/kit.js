// Kit atlas: one canvas texture per team. The atlas is a 4 x 4 grid of tiles: a front and a back
// jersey panel for each of the 7 players (so numbers are plain texture, no shader work), plus one
// "misc" tile for court players (sleeves, shorts, socks, shoes) and one for the goalkeeper.
import * as THREE from 'three';

const GRID = 4;
const FRONT0 = 0;
const BACK0 = 7;
const MISC_FIELD = 14;
const MISC_GK = 15;
const FONT_FAMILY = 'MUC Kit Numbers';
let fontPromise = null;

/** Loads the self-hosted number font once; resolves to the CSS font-family list to use. */
export function loadKitFont() {
  if (!fontPromise) {
    fontPromise = (async () => {
      const fallback = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';
      try {
        if (typeof FontFace === 'undefined' || typeof document === 'undefined') return fallback;
        const url = new URL('../../../../../assets/fonts/barlow-condensed-latin-800-normal.woff2', import.meta.url);
        const face = new FontFace(FONT_FAMILY, `url("${url.href}") format("woff2")`, { weight: '800', style: 'normal' });
        await face.load();
        document.fonts.add(face);
        return `"${FONT_FAMILY}", ${fallback}`;
      } catch (e) {
        return fallback;
      }
    })();
  }
  return fontPromise;
}

function shade(css, k) {
  const c = new THREE.Color(css);
  c.multiplyScalar(k);
  return `#${c.getHexString()}`;
}

function luminance(css) {
  const c = new THREE.Color(css);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * @param {object} o
 * @param {object} o.kit { shirt, shirtAccent, shorts, socks, number, gkShirt, gkAccent, label }
 * @param {number} o.size atlas size in pixels (1024 or 2048)
 * @param {object} o.layout manifest.kit (misc rectangles)
 * @param {{neck: number[][][], metres: number[]}} o.guides neckline of the front and back panels
 *   (points [u, v] sorted by u) and the size in metres of one panel
 * @param {string} o.font CSS font-family list
 * @param {number} o.anisotropy
 */
export function createKitAtlas({ kit, size, layout, guides, font, anisotropy = 4 }) {
  const metres = guides.metres;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const T = size / GRID;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  const slots = new Map(); // 'number|gk' -> slot

  // Fine knit pattern laid over every panel (only reads in close-ups).
  const knit = document.createElement('canvas');
  knit.width = 4;
  knit.height = 4;
  const kc = knit.getContext('2d');
  kc.fillStyle = 'rgba(0,0,0,0.10)';
  kc.fillRect(0, 0, 1, 1);
  kc.fillRect(2, 2, 1, 1);
  kc.fillStyle = 'rgba(255,255,255,0.05)';
  kc.fillRect(1, 3, 1, 1);
  kc.fillRect(3, 1, 1, 1);
  const knitPattern = ctx.createPattern(knit, 'repeat');

  // Tile-local drawing: (u, v) in 0..1 with v up, like the texture coordinates of the mesh.
  function inTile(tile, draw) {
    const c = tile % GRID;
    const r = Math.floor(tile / GRID);
    ctx.save();
    ctx.beginPath();
    ctx.rect(c * T, r * T, T, T);
    ctx.clip();
    ctx.translate(c * T, (r + 1) * T);
    ctx.scale(T, -T);
    draw();
    ctx.restore();
  }
  const rect = (u0, v0, u1, v1, fill) => { ctx.fillStyle = fill; ctx.fillRect(u0, v0, u1 - u0, v1 - v0); };

  function knitOver(tile) {
    const c = tile % GRID;
    const r = Math.floor(tile / GRID);
    ctx.save();
    ctx.fillStyle = knitPattern;
    ctx.fillRect(c * T, r * T, T, T);
    ctx.restore();
  }

  // Text of a given physical cap height (metres), undistorted on the body.
  function text(str, u, v, capHeight, fill, stroke) {
    const px = (capHeight / metres[1]) * T; // glyph height in canvas pixels
    ctx.save();
    ctx.translate(u, v);
    ctx.scale((1 / T) * (metres[1] / metres[0]), -1 / T);
    ctx.font = `800 ${Math.round(px / 0.7)}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if (stroke) {
      ctx.lineWidth = Math.max(2, px * 0.09);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = stroke;
      ctx.strokeText(str, 0, px * 0.5);
    }
    ctx.fillStyle = fill;
    ctx.fillText(str, 0, px * 0.5);
    ctx.restore();
  }

  function paintPanel(tile, shirt, accent, back, number, numberColor) {
    inTile(tile, () => {
      rect(0, 0, 1, 1, shirt);
      // Tonal diagonal bands: an original, quiet design that survives distance.
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = luminance(shirt) > 0.4 ? shade(shirt, 0.82) : shade(shirt, 1.45);
      for (let i = -2; i < 8; i++) {
        ctx.beginPath();
        const x = i * 0.2;
        ctx.moveTo(x, 0); ctx.lineTo(x + 0.07, 0); ctx.lineTo(x + 0.47, 1); ctx.lineTo(x + 0.40, 1);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // Side panels and a hem band in the accent colour.
      // The panels taper out under the arm: nothing reaches the shoulder seam.
      const poly = (pts, fill) => {
        ctx.beginPath();
        pts.forEach(([u, v], i) => (i ? ctx.lineTo(u, v) : ctx.moveTo(u, v)));
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };
      for (const side of [0, 1]) {
        const x = (u) => (side ? 1 - u : u);
        poly([[x(0), 0], [x(0.135), 0], [x(0.135), 0.46], [x(0), 0.60]], shade(shirt, 0.75));
        poly([[x(0), 0], [x(0.115), 0], [x(0.115), 0.45], [x(0), 0.57]], accent);
      }
      rect(0, 0.0, 1, 0.055, shade(shirt, 0.88));
      // Collar: a band along the real neckline of the panel.
      const neck = guides.neck[back ? 1 : 0];
      if (neck && neck.length > 2) {
        ctx.beginPath();
        ctx.moveTo(-0.05, neck[0][1]);
        for (const [u, v] of neck) ctx.lineTo(u, v);
        ctx.lineTo(1.05, neck[neck.length - 1][1]);
        // A ribbed band about 1.5 cm wide (half of the stroke lies outside the cloth), with a dark
        // seam under it: the edge reads crisp at any distance.
        ctx.lineJoin = 'round';
        ctx.lineWidth = 0.062;
        ctx.strokeStyle = shade(shirt, 0.6);
        ctx.stroke();
        ctx.lineWidth = 0.05;
        ctx.strokeStyle = accent;
        ctx.stroke();
      }
      const outline = luminance(numberColor) > 0.5 ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.7)';
      if (back) {
        text(String(number), 0.5, 0.60, 0.24, numberColor, outline);
      } else {
        if (kit.label) text(String(kit.label), 0.5, 0.735, 0.05, numberColor, null);
        text(String(number), 0.5, 0.545, 0.115, numberColor, outline);
      }
    });
    knitOver(tile);
  }

  function paintMisc(tile, gk) {
    const m = layout.misc;
    const shirt = gk ? kit.gkShirt : kit.shirt;
    const accent = gk ? kit.gkAccent : kit.shirtAccent;
    const lower = gk ? (kit.gkTrousers || '#15171c') : kit.shorts;
    inTile(tile, () => {
      rect(0, 0, 1, 1, lower);
      // Shorts or trousers: side stripes at a quarter and three quarters of the turn.
      let r = m.shorts;
      let w = r[2] - r[0];
      rect(0, 0, 1, 0.5, lower);
      for (const c of [0.25, 0.75]) {
        rect(r[0] + (c - 0.035) * w, 0, r[0] + (c + 0.035) * w, 0.5, accent);
        rect(r[0] + (c - 0.008) * w, 0, r[0] + (c + 0.008) * w, 0.5, lower);
      }
      // Hem: a stitched band, then the dark lining seen inside a leg (the lowest rows; the hem
      // return of the mesh is mapped there).
      if (!gk) {
        const sv = (v) => r[1] + (r[3] - r[1]) * v;
        rect(0, sv(0.06), 1, sv(0.085), shade(lower, 0.8));
        rect(0, 0, 1, sv(0.045), shade(lower, 0.3));
      }
      // Sleeve: cuff band at the hem (low v).
      r = m.sleeve;
      rect(0, 0.5, 0.5, 1, shirt);
      rect(0, 0.5, 0.5, r[1] + (r[3] - r[1]) * 0.10, accent);
      rect(0, r[1] + (r[3] - r[1]) * 0.10, 0.5, r[1] + (r[3] - r[1]) * 0.125, shade(shirt, 0.7));
      // Sock: two bands under the top (high v).
      r = m.sock;
      rect(0.5, 0.5, 0.745, 1, kit.socks);
      const sh = r[3] - r[1];
      rect(0.5, r[3] - sh * 0.19, 0.745, r[3] - sh * 0.13, accent);
      rect(0.5, r[3] - sh * 0.29, 0.745, r[3] - sh * 0.25, accent);
      // Ribbed cuff at the top: slightly darker, with a seam under it.
      rect(0.5, r[3] - sh * 0.085, 0.745, 1, shade(kit.socks, 0.9));
      rect(0.5, r[3] - sh * 0.095, 0.745, r[3] - sh * 0.085, shade(kit.socks, 0.72));
      // Court shoe (our own design): dark upper, accent heel and side band, laces, light midsole,
      // gum sole. The layout of the shoe mesh: upper as a fan with the toe at the bottom centre and
      // the heel in the top corners, sole as a separate island above it.
      r = m.shoe;
      const sx = (u) => r[0] + (r[2] - r[0]) * u;
      const sy = (v) => r[1] + (r[3] - r[1]) * v;
      const upper = kit.shoes || (gk ? '#f1f1ee' : '#191b21');
      const light = luminance(upper) > 0.4;
      rect(0.745, 0.5, 1, 1, upper);
      // Heel counters.
      for (const side of [0, 1]) {
        ctx.beginPath();
        const x0 = side ? 1.0 : 0.0;
        const dir = side ? -1 : 1;
        ctx.moveTo(sx(x0), sy(0.40));
        ctx.lineTo(sx(x0 + dir * 0.20), sy(0.46));
        ctx.lineTo(sx(x0 + dir * 0.26), sy(0.72));
        ctx.lineTo(sx(x0), sy(0.72));
        ctx.closePath();
        ctx.fillStyle = accent;
        ctx.fill();
        // One broad slanted side band.
        ctx.beginPath();
        ctx.moveTo(sx(0.5 + dir * -0.20), sy(0.50));
        ctx.lineTo(sx(0.5 + dir * -0.26), sy(0.50));
        ctx.lineTo(sx(0.5 + dir * -0.36), sy(0.22));
        ctx.lineTo(sx(0.5 + dir * -0.28), sy(0.19));
        ctx.closePath();
        ctx.fill();
      }
      // Tongue and laces.
      rect(sx(0.43), sy(0.27), sx(0.57), sy(0.66), shade(upper, light ? 0.8 : 1.6));
      ctx.strokeStyle = light ? '#3a3a3a' : '#f2f2ee';
      ctx.lineWidth = (r[3] - r[1]) * 0.012;
      for (let i = 0; i < 5; i++) {
        const v = 0.31 + i * 0.075;
        ctx.beginPath();
        ctx.moveTo(sx(0.41), sy(v));
        ctx.lineTo(sx(0.59), sy(v + 0.03));
        ctx.stroke();
      }
      // Midsole and toe bumper: a band along the outer edge of the fan.
      const edge = [[0.03, 0.69], [0.10, 0.52], [0.20, 0.30], [0.30, 0.13], [0.40, 0.04], [0.50, 0.005], [0.60, 0.04], [0.70, 0.13], [0.80, 0.30], [0.90, 0.52], [0.97, 0.72]];
      ctx.beginPath();
      edge.forEach(([u, v], i) => (i ? ctx.lineTo(sx(u), sy(v)) : ctx.moveTo(sx(u), sy(v))));
      ctx.lineWidth = (r[2] - r[0]) * 0.11;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ecebe6';
      ctx.stroke();
      // Sole.
      rect(0.745, sy(0.725), 1, 1, kit.sole || '#8a6a45');
    });
    knitOver(tile);
  }

  paintMisc(MISC_FIELD, false);
  paintMisc(MISC_GK, true);

  return {
    texture,
    canvas,
    /**
     * Reserves (and paints) the panels of a player. Returns the slot index 0..6.
     */
    slotFor(number, gk) {
      const key = `${number}|${gk ? 1 : 0}`;
      if (slots.has(key)) return slots.get(key);
      const slot = slots.size % 7;
      slots.set(key, slot);
      const shirt = gk ? kit.gkShirt : kit.shirt;
      const accent = gk ? kit.gkAccent : kit.shirtAccent;
      const numberColor = gk ? (kit.gkNumber || (luminance(shirt) > 0.45 ? '#111111' : '#ffffff')) : kit.number;
      paintPanel(FRONT0 + slot, shirt, accent, false, number, numberColor);
      paintPanel(BACK0 + slot, shirt, accent, true, number, numberColor);
      texture.needsUpdate = true;
      return slot;
    },
    /** Maps a tile-local texture coordinate (uint16) of a kit vertex to the atlas. */
    mapUv(zone, slot, gk, u, v, out, o) {
      const tile = zone === 0 ? FRONT0 + slot : zone === 1 ? BACK0 + slot : gk ? MISC_GK : MISC_FIELD;
      const c = tile % GRID;
      const r = Math.floor(tile / GRID);
      out[o] = Math.round((c * 65535 + u) / GRID);
      out[o + 1] = Math.round(65535 - ((r + 1) * 65535 - v) / GRID);
    },
    dispose() {
      texture.dispose();
    },
  };
}
