// Development viewer of the venue (dev/venue.html). Not used by the game.
//   ?cam=tv|tvLow|goalLeft|corner|fly|sea|penalty|net|scenic|reverse|sun  &quality=low|medium|high|ultra
//   &look=court|silhouette  &t=<seconds>  &dummies=0  &dof=<focus metres>  &scale=<render scale>
//   &crowd=<0..1>  &hit=1 (a ball in the net)  &live=1 (animate)
import * as THREE from 'three';
import { createPipeline, createVenue, createBall, detectQuality, LAYER_REFLECT } from '../pipeline.js';
import { QUALITY } from '../../sim/contracts.js';

const P = new URLSearchParams(location.search);
const quality = QUALITY.includes(P.get('quality')) ? P.get('quality') : detectQuality();
const canvas = document.getElementById('view');
const pipeline = createPipeline(canvas, { quality });
const venue = createVenue(pipeline, {
  quality, clubShort: 'MUC',
  boardMessages: ['MUC HANDBALL', 'REJOINS LE CLUB', 'VIENS ESSAYER LE HANDBALL', 'FILLES ET GARÇONS, DÈS 6 ANS'],
});
const ball = createBall(pipeline, { category: 'F' });

// ---- neutral placeholder figures (plain grey, human size) ----
function figureGeometry(h) {
  const parts = [];
  const add = (g, x, y, z, rz = 0) => { g.rotateZ(rz); g.translate(x, y, z); parts.push(g.toNonIndexed()); };
  const s = h / 1.8;
  add(new THREE.CapsuleGeometry(0.075 * s, 0.72 * s, 3, 8), -0.11 * s, 0.44 * s, 0);
  add(new THREE.CapsuleGeometry(0.075 * s, 0.72 * s, 3, 8), 0.11 * s, 0.44 * s, 0);
  add(new THREE.CapsuleGeometry(0.16 * s, 0.38 * s, 3, 10), 0, 1.2 * s, 0);
  add(new THREE.CapsuleGeometry(0.05 * s, 0.56 * s, 3, 6), -0.27 * s, 1.16 * s, 0, -0.12);
  add(new THREE.CapsuleGeometry(0.05 * s, 0.56 * s, 3, 6), 0.27 * s, 1.16 * s, 0, 0.12);
  add(new THREE.SphereGeometry(0.105 * s, 12, 10), 0, 1.69 * s, 0);
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) { pos.set(g.attributes.position.array, o); nor.set(g.attributes.normal.array, o); o += g.attributes.position.count * 3; g.dispose(); }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
const SPOTS = [
  [18.9, 0.3, 1.74], [13.6, -3.2, 1.8], [13.2, 0.4, 1.86], [13.7, 3.6, 1.78], [15.6, -6.6, 1.72], [15.4, 6.9, 1.75],
  [10.2, -5.2, 1.82], [9.4, 0.2, 1.9], [10.6, 5.0, 1.77], [16.4, -8.9, 1.7], [12.6, 8.6, 1.73], [13.9, 1.9, 1.84],
  [2.5, -6.5, 1.8], [-4.0, 2.5, 1.76], [-18.8, -0.2, 1.8], [-9, -3, 1.82],
];
const dummies = new THREE.Group();
const contacts = [];
if (P.get('dummies') !== '0') {
  const material = new THREE.MeshStandardMaterial({ color: 0x8c8c8c, roughness: 0.75 });
  SPOTS.forEach(([x, z, h], i) => {
    const m = new THREE.Mesh(figureGeometry(h), material);
    m.position.set(x, 0, z);
    m.rotation.y = i * 1.3;
    m.castShadow = true;
    m.receiveShadow = true;
    m.layers.enable(LAYER_REFLECT);
    dummies.add(m);
    const c = Math.cos(m.rotation.y) * 0.11;
    const s = Math.sin(m.rotation.y) * 0.11;
    contacts.push(x - c, z + s, 0.17, 0.75, x + c, z - s, 0.17, 0.75, x, z, 0.5, 0.3);
  });
  pipeline.scene.add(dummies);
}
const ballPos = P.get('hit') ? { x: 20.75, y: 1.2, z: 0.6 } : { x: 11.2, y: 0.0875, z: -1.4 };
ball.update({ ...ballPos, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, radius: 0.0875 }, 0);
if (!P.get('hit')) contacts.push(ballPos.x, ballPos.z, 0.11, 0.8);
venue.setContacts(new Float32Array(contacts), contacts.length / 4);
if (P.get('hit')) { venue.netImpact(1, 20.75, 1.2, 0.6, 14, -1, 2); for (let i = 0; i < 5; i++) venue.update(1 / 60, i / 60); }
if (P.has('crowd')) venue.setCrowd(+P.get('crowd'));

// ---- cameras ----
const A = venue.anchors;
const CAMS = {
  tv: { at: A.tv, look: [5, 1.0, -4.2], fov: 40 },
  tvLow: { at: A.tvLow, look: [6, 1.1, -3], fov: 38 },
  goalLeft: { at: A.goalLeft, look: [-12, 0.6, 0], fov: 58 },
  goalRight: { at: A.goalRight, look: [12, 0.6, 0], fov: 58 },
  corner: { at: A.cornerNE, look: [8, 1.0, -1], fov: 40 },
  fly: { at: A.flyStart, look: [0, 2, 0], fov: 30 },
  flyEnd: { at: A.flyEnd, look: [4, 1, -2], fov: 40 },
  sea: { at: A.seaView, look: [-30, 1.3, -40], fov: 36 },
  penalty: { at: A.penaltyShooter, look: [20, 1.1, 0], fov: 44 },
  keeper: { at: A.penaltyKeeper, look: [13, 1.2, 0], fov: 50 },
  penaltyLeft: { at: A.penaltyShooterLeft, look: [-20, 1.1, 0], fov: 44 },
  net: { at: { x: 15.4, y: 1.5, z: 3.6 }, look: [20.3, 1.15, -0.2], fov: 34 },
  scenic: { at: A.scenic, look: [4, 2.5, -4], fov: 34 },
  reverse: { at: A.reverse, look: [2, 1.2, 8], fov: 42 },
  sun: { at: { x: -14, y: 1.25, z: 6.5 }, look: [10, 1.6, -7], fov: 36 },
};
const name = CAMS[P.get('cam')] && CAMS[P.get('cam')].at ? P.get('cam') : 'tv';
const cam = CAMS[name];
pipeline.camera.fov = +P.get('fov') || cam.fov;
pipeline.camera.position.set(cam.at.x, cam.at.y, cam.at.z);
const lookAt = P.has('look3') ? P.get('look3').split(',').map(Number) : cam.look; // &look3=x,y,z overrides the target
if (P.has('at3')) pipeline.camera.position.fromArray(P.get('at3').split(',').map(Number));
pipeline.camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
pipeline.setLook(P.get('look') || (name === 'sun' ? 'silhouette' : 'court'));
if (P.has('dof')) pipeline.setDepthOfField({ enabled: true, focus: +P.get('dof'), aperture: +(P.get('aperture') || 0.5) });

function resize() {
  pipeline.setSize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  if (P.has('scale')) pipeline.setRenderScale(+P.get('scale'));
}
window.addEventListener('resize', resize);
resize();

function frameStats() {
  const w = 160;
  const h = 90;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0;
  let white = 0;
  let black = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    if (d[i] >= 250 && d[i + 1] >= 250 && d[i + 2] >= 250) white++;
    if (d[i] <= 5 && d[i + 1] <= 5 && d[i + 2] <= 5) black++;
  }
  const n = d.length / 4;
  return { meanLuma: +(sum / n).toFixed(3), clippedWhitePercent: +(100 * white / n).toFixed(2), crushedBlackPercent: +(100 * black / n).toFixed(2) };
}

let time = +(P.get('t') || 12);
async function start() {
  await (venue.ready || Promise.resolve());
  const t0 = performance.now();
  await pipeline.precompile();
  const compileMs = performance.now() - t0;
  venue.update(0, time);
  pipeline.render(0);
  const t1 = performance.now();
  venue.update(1 / 60, time);
  pipeline.render(1 / 60);
  const gl = pipeline.renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  window.__info = { ...pipeline.info(), compileMs: Math.round(compileMs), frameMs: Math.round(performance.now() - t1), budget: pipeline.tier.budget, stats: frameStats(), glError: gl.getError() };
  window.__venue = { pipeline, venue, ball };
  window.__ready = true;
  if (P.get('live')) {
    let last = performance.now();
    pipeline.renderer.setAnimationLoop((now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time += dt;
      venue.update(dt, time);
      pipeline.render(dt);
    });
  }
}
start();
