// Dev page only: a rough 2D "broadcast" picture of the snapshot (golden-hour hall, court, players
// as kit-coloured figures) so that the HUD is judged over something as busy as the real scene.

const KIT = [['#0b5cad', '#0a1b33'], ['#f4f4f4', '#c8102e']];
const GK = ['#ffc93c', '#2f9d5a'];

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {{draw: function(object): void}}
 */
export function createBackdrop(canvas) {
  const g = canvas.getContext('2d');
  let W = 0;
  let H = 0;
  let cam = { x: 0, y: 12.5, z: 27, f: 1 };

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.round(r.width * dpr));
    H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    cam.f = H * 1.55;
  }

  // Camera looks towards -Z and down by `tilt`.
  const tilt = 0.44;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  function project(x, y, z) {
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = cam.z - z; // depth before tilt
    const depth = dz * ct - dy * st;
    const up = dy * ct + dz * st;
    const d = Math.max(0.5, depth);
    return [W / 2 + (dx * cam.f) / d, H * 0.36 - (up * cam.f) / d + cam.f * Math.tan(tilt) * 0.0, cam.f / d];
  }

  function poly(points, fill) {
    g.beginPath();
    points.forEach(([x, y, z], i) => { const p = project(x, y, z); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }

  function line(points, colour, width) {
    g.beginPath();
    points.forEach(([x, y, z], i) => { const p = project(x, y, z); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.stroke();
  }

  function arc(side, radius) {
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const a = -Math.PI / 2 + (Math.PI * i) / 40;
      const zc = Math.sin(a) < 0 ? -1.5 : 1.5;
      pts.push([side * (20 - Math.cos(a) * radius), 0, (Math.abs(Math.sin(a)) < 1e-9 ? 0 : zc) + Math.sin(a) * radius]);
    }
    return pts;
  }

  function draw(s) {
    resize();
    cam.x = Math.max(-9, Math.min(9, s.ball.x * 0.55));
    const horizon = project(cam.x, 0, -400)[1];
    let grad = g.createLinearGradient(0, 0, 0, horizon);
    grad.addColorStop(0, '#8d86a8'); grad.addColorStop(0.6, '#e2b7a7'); grad.addColorStop(1, '#f6d7a8');
    g.fillStyle = grad; g.fillRect(0, 0, W, horizon + 1);
    grad = g.createLinearGradient(0, horizon, 0, H);
    grad.addColorStop(0, '#6f97b8'); grad.addColorStop(0.25, '#3f6f96');
    g.fillStyle = grad; g.fillRect(0, horizon, W, H - horizon);
    poly([[-80, 0, -40], [80, 0, -40], [80, 0, -14], [-80, 0, -14]], '#7f9a4d');
    poly([[-80, 0, -14], [80, 0, -14], [80, 0, 40], [-80, 0, 40]], '#d9a37c');
    poly([[-24, 0, -12.2], [24, 0, -12.2], [24, 1, -12.2], [-24, 1, -12.2]], '#0a1b33');
    poly([[-20, 0, -10], [20, 0, -10], [20, 0, 10], [-20, 0, 10]], '#e8ae84');
    for (const side of [-1, 1]) {
      const a = arc(side, 6);
      poly([[side * 20, 0, -1.5], ...a, [side * 20, 0, 1.5]], '#58a6a6');
      line(a, '#ffffff', Math.max(1, H / 300));
      g.setLineDash([H / 60, H / 60]);
      line(arc(side, 9), '#ffffff', Math.max(1, H / 360));
      g.setLineDash([]);
      line([[side * 20, 0, -1.5], [side * 20, 2, -1.5], [side * 20, 2, 1.5], [side * 20, 0, 1.5]], '#d2303f', Math.max(2, H / 150));
    }
    line([[-20, 0, -10], [20, 0, -10], [20, 0, 10], [-20, 0, 10], [-20, 0, -10]], '#ffffff', Math.max(1, H / 300));
    line([[0, 0, -10], [0, 0, 10]], '#ffffff', Math.max(1, H / 300));

    const order = s.players.slice().sort((a, b) => a.z - b.z);
    for (const p of order) {
      if (!p.onCourt) continue;
      const foot = project(p.x, p.y, p.z);
      const head = project(p.x, p.y + p.height, p.z);
      const h = foot[1] - head[1];
      const w = h * 0.26;
      const ground = project(p.x, 0, p.z);
      g.fillStyle = 'rgba(40, 20, 10, .28)';
      g.beginPath(); g.ellipse(ground[0] - h * 0.35, ground[1], h * 0.5, h * 0.07, 0, 0, 7); g.fill();
      const kit = KIT[p.team];
      g.fillStyle = '#5a3a28';
      g.fillRect(foot[0] - w * 0.4, foot[1] - h * 0.48, w * 0.8, h * 0.48);
      g.fillStyle = kit[1];
      g.fillRect(foot[0] - w * 0.5, foot[1] - h * 0.56, w, h * 0.2);
      g.fillStyle = p.role === 'GK' ? GK[p.team] : kit[0];
      g.fillRect(foot[0] - w * 0.55, foot[1] - h * 0.86, w * 1.1, h * 0.34);
      g.fillStyle = '#5a3a28';
      g.beginPath(); g.arc(head[0], head[1] + h * 0.075, h * 0.075, 0, 7); g.fill();
      if (p.controlled) {
        g.strokeStyle = '#ffc93c'; g.lineWidth = Math.max(2, H / 180);
        g.beginPath(); g.ellipse(ground[0], ground[1], h * 0.33, h * 0.09, 0, 0, 7); g.stroke();
      }
    }
    const b = project(s.ball.x, s.ball.y, s.ball.z);
    g.fillStyle = '#f7f1e3';
    g.beginPath(); g.arc(b[0], b[1], Math.max(2, s.ball.radius * b[2]), 0, 7); g.fill();
    g.strokeStyle = '#c8102e'; g.lineWidth = 1; g.stroke();
  }

  return { draw };
}
