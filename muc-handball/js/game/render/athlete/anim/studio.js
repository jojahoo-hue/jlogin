// Studio viewer behind dev/athlete.html: animated athletes on a neutral set, for judging motion
// on stills (single frames and contact sheets). Deterministic: every picture is produced by
// simulating from t = 0 with a fixed step.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeRoster, COURT } from '../../../sim/contracts.js';
import { makeDevDemo as makeDemo, DEV_DEMOS as DEMOS } from './dev/demos.js';
import { createAthleteFactory } from '../index.js';

const DT = 1 / 60;

function ballTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f2efe6'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#e0a11b';
  for (let i = 0; i < 4; i++) g.fillRect(i * 64 + 6, 0, 26, 128);
  g.fillStyle = '#1f4fa3';
  g.fillRect(0, 54, 256, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildStage(scene, renderer, size) {
  scene.background = new THREE.Color(0x8d9094);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xfff2e2, 3.0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.015;
  key.shadow.radius = 3;
  scene.add(key);
  scene.add(key.target);
  const fill = new THREE.DirectionalLight(0xdde8ff, 0.9);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 1.8);
  scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color: 0x8d9094, roughness: 0.95, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  return { key, fill, rim, floor };
}

function courtLines() {
  // Minimal court markings so that match stills read: outline, centre line, goal areas, goals.
  const pts = [];
  const seg = (a, b, c, d) => pts.push(a, 0.004, b, c, 0.004, d);
  const L = COURT.halfLength, W = COURT.halfWidth;
  seg(-L, -W, L, -W); seg(L, -W, L, W); seg(L, W, -L, W); seg(-L, W, -L, -W); seg(0, -W, 0, W);
  for (const side of [-1, 1]) {
    for (const r of [COURT.areaRadius, COURT.freeThrowRadius]) {
      let px = null, pz = null;
      for (let i = 0; i <= 48; i++) {
        const a = (-Math.PI / 2) + (Math.PI * i) / 48;
        const cz = Math.sin(a) >= 0 ? COURT.goalHalfWidth : -COURT.goalHalfWidth;
        const x = side * (L - Math.cos(a) * r), z = cz + Math.sin(a) * r;
        if (px !== null && Math.abs(z) <= W && Math.abs(pz) <= W) seg(px, pz, x, z);
        px = x; pz = z;
      }
    }
    const g = COURT.goalHalfWidth, h = COURT.goalHeight;
    pts.push(side * L, 0, -g, side * L, h, -g, side * L, h, -g, side * L, h, g, side * L, h, g, side * L, 0, g);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf4f4f0 }));
}

const VIEWS = { side: [0, 4], front: [90, 4], back: [-90, 4], three: [38, 10], rear: [-142, 10], top: [0, 88], low: [28, 1] };

/**
 * @param {{canvas: HTMLCanvasElement, info: HTMLElement, labels: HTMLElement, params: URLSearchParams}} o
 */
export async function runStudio({ canvas, info, labels, params }) {
  const cat = params.get('cat') === 'M' ? 'M' : 'F';
  const quality = params.get('quality') || 'medium';
  const detail = Math.max(0, Math.min(2, parseInt(params.get('detail') || '1', 10) || 0));
  const num = (k, d) => { const v = parseFloat(params.get(k)); return Number.isFinite(v) ? v : d; };
  const seed = num('seed', 1) | 0;
  const view = params.get('view') || 'side';
  const hand = params.get('hand') === 'L' ? 'L' : 'R';
  const zoom = num('zoom', 1);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const lights = buildStage(scene, renderer, 120);
  const factory = await createAthleteFactory({ category: cat, quality });
  // (the close-up level of the bodies arrives after the factory: a picture at detail 0 waits for it, as dev/body.html does)
  if (detail === 0 && factory.bodies && factory.bodies.closeUps) await factory.bodies.closeUps;
  const roster = makeRoster(cat, seed);
  const ballGeo = new THREE.SphereGeometry(1, 24, 16);
  const ballMat = new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.6, metalness: 0 });
  const makeBall = () => { const m = new THREE.Mesh(ballGeo, ballMat); m.castShadow = true; return m; };
  const athletes = [];
  const tags = [];
  let target = new THREE.Vector3(0, 0.95, 0);
  let extentX = 2.4, extentY = 2.3;
  const [vy, vp] = VIEWS[view] || VIEWS.side;
  // Yaw 0 looks from +Z (the TV side) towards -Z: a player running towards +X is seen from the right side.
  const yaw = (num('yaw', vy) * Math.PI) / 180;
  const pitch = (num('pitch', vp) * Math.PI) / 180;
  const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw); // screen right in world space

  function entryFor(i, opts = {}) {
    const base = roster[opts.id ?? Math.max(0, Math.min(13, num('id', 3) | 0))]; // (id: another player, so another variant of a celebration)
    return { ...base, ...opts.entry };
  }
  function addAthlete(entry) {
    const a = factory.create(entry);
    a.setDetail(detail);
    const holder = new THREE.Group();
    holder.add(a.object3d);
    scene.add(holder);
    const rec = { athlete: a, holder, ball: makeBall() };
    holder.add(rec.ball);
    athletes.push(rec);
    return rec;
  }
  function placeBall(rec, b) {
    rec.ball.visible = !!b && Math.abs(b.x) < 29;
    if (!b) return;
    rec.ball.scale.setScalar(b.radius);
    rec.ball.position.set(b.x, b.y, b.z);
  }
  /** Runs a demo from 0 to t on one athlete. */
  function playDemo(rec, name, t, opts) {
    const demo = makeDemo(name, { category: cat, hand, height: opts.height });
    let st = null;
    const n = Math.max(1, Math.round(t / DT));
    for (let i = 0; i < n; i++) {
      st = demo.step(DT);
      rec.athlete.update(st.player, st.ball, DT);
    }
    placeBall(rec, st.ball);
    return st;
  }

  const mode = params.get('sheet') ? 'sheet' : params.get('clip') ? 'clip' : params.get('clipsheet') ? 'clipsheet' : params.get('lineup') === '1' ? 'lineup' : params.get('match') === '1' ? 'match' : 'demo';
  let text = '';

  if (mode === 'demo') {
    const name = DEMOS.includes(params.get('demo')) ? params.get('demo') : 'idle';
    const t = num('t', 1);
    const entry = entryFor(0, { entry: { hand } });
    const rec = addAthlete(entry);
    const st = playDemo(rec, name, t, { height: entry.height });
    target.set(st.player.x, 0.95 * (entry.height / 1.8) + st.player.y * 0.6, st.player.z);
    extentY = 2.5 + st.player.y;
    extentX = extentY;
    text = `${name} t=${t.toFixed(2)} s, ${cat}, stance ${st.player.stance}, arm ${st.player.arm}`;
  } else if (mode === 'sheet') {
    const name = DEMOS.includes(params.get('sheet')) ? params.get('sheet') : 'run';
    const n = Math.max(2, Math.min(16, num('n', 10) | 0));
    const dur = makeDemo(name, { category: cat }).duration;
    const from = num('from', 0.1), to = Math.min(num('to', dur - 0.05), dur - 0.02);
    const dx = num('dx', 1.15);
    const travel = params.get('travel') === '1';
    const entry = entryFor(0, { entry: { hand } });
    let maxY = 0;
    for (let i = 0; i < n; i++) {
      const t = from + ((to - from) * i) / (n - 1);
      const rec = addAthlete(entry);
      const st = playDemo(rec, name, t, { height: entry.height });
      const slot = (i - (n - 1) / 2) * dx;
      if (travel) rec.holder.position.set(rightX * slot * 0, 0, rightZ * slot * 0);
      else rec.holder.position.set(rightX * slot - st.player.x, 0, rightZ * slot - st.player.z);
      maxY = Math.max(maxY, st.player.y);
      tags.push({ x: travel ? st.player.x : rightX * slot, z: travel ? st.player.z : rightZ * slot, text: `${t.toFixed(2)}` });
    }
    if (travel) {
      const a = tags[0], b = tags[tags.length - 1];
      target.set((a.x + b.x) / 2, 0.95, (a.z + b.z) / 2);
      extentX = Math.abs((b.x - a.x) * rightX + (b.z - a.z) * rightZ) + 2.2;
    } else {
      target.set(0, 0.95, 0);
      extentX = n * dx + 0.4;
    }
    extentY = 2.35 + maxY;
    target.y = extentY / 2 - 0.12;
    text = `${name} ${from.toFixed(2)}..${to.toFixed(2)} s, ${cat}, vue ${view}`;
  } else if (mode === 'clip' || mode === 'clipsheet') {
    const name = params.get('clip') || params.get('clipsheet');
    const clip = factory.library.clips[name];
    if (!clip) throw new Error(`clip inconnu : ${name}`);
    const n = mode === 'clip' ? 1 : Math.max(2, Math.min(16, num('n', 10) | 0));
    const dx = num('dx', 1.15);
    const mirror = params.get('mirror') === '1';
    const entry = entryFor(0, {});
    for (let i = 0; i < n; i++) {
      const t = mode === 'clip' ? num('t', 0) : (clip.duration * i) / (clip.kind === 'cycle' ? n : n - 1);
      const rec = addAthlete(entry);
      rec.athlete.debugClip(name, t, mirror, params.get('travel') === '1');
      rec.ball.visible = false;
      const slot = (i - (n - 1) / 2) * dx;
      rec.athlete.object3d.rotation.y = Math.PI / 2;
      rec.holder.position.set(rightX * slot, 0, rightZ * slot);
      tags.push({ x: rightX * slot, z: rightZ * slot, text: t.toFixed(2) });
    }
    extentX = n * dx + 0.6;
    extentY = 2.4;
    target.set(0, extentY / 2 - 0.12, 0);
    text = `clip ${name} (${clip.kind}, ${clip.duration.toFixed(2)} s)`;
  } else if (mode === 'lineup') {
    for (const entry of roster) {
      const rec = addAthlete(entry);
      const demo = makeDemo(entry.role === 'GK' ? 'gkReady' : 'idle', { category: cat, hand: entry.hand, height: entry.height });
      let st = null;
      for (let i = 0; i < 40 + entry.id * 7; i++) { st = demo.step(DT); st.player.facing = Math.PI / 2; st.player.vz = 0; st.player.z = 0; rec.athlete.update(st.player, st.ball, DT); }
      rec.ball.visible = false;
      rec.holder.position.set((entry.id % 7 - 3) * 0.95, 0, entry.team === 0 ? 1.1 : -1.1);
    }
    target.set(0, 0.9, 0);
    extentX = 7.4; extentY = 3.4;
    text = `Effectif ${cat}`;
  } else {
    // A seeded AI match played on all the athletes up to time t.
    const { createMatch } = await import('../../../sim/index.js');
    const t = num('t', 6);
    const match = createMatch({ mode: params.get('mode') === 'penalties' ? 'penalties' : 'match', seed, category: cat, userTeam: -1, difficulty: params.get('difficulty') || 'normal' });
    const recs = match.roster.map((e) => addAthlete(e));
    const shared = makeBall();
    scene.add(shared);
    for (const r of recs) r.ball.visible = false;
    let snap = match.snapshot();
    const n = Math.round(t / DT);
    for (let i = 0; i < n; i++) {
      match.step();
      snap = match.snapshot();
      for (let k = 0; k < 14; k++) recs[k].athlete.update(snap.players[k], snap.ball, DT);
    }
    shared.scale.setScalar(snap.ball.radius);
    shared.position.set(snap.ball.x, snap.ball.y, snap.ball.z);
    scene.add(courtLines());
    const focus = params.get('focus');
    const fp = focus !== null && snap.players[focus | 0] ? snap.players[focus | 0] : snap.ball;
    target.set(fp.x, 1.0, fp.z);
    extentY = num('span', 7);
    extentX = extentY * 1.6;
    window.__snap = snap;
    text = `match seed ${seed} t=${t.toFixed(2)} s, phase ${snap.match.phase}, score ${snap.match.score.join('-')}`;
  }

  const ortho = mode === 'sheet' || mode === 'clipsheet' || params.get('ortho') === '1';
  const camera = ortho ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200) : new THREE.PerspectiveCamera(24, 1, 0.1, 300);

  function draw() {
    const w = canvas.clientWidth || 960;
    const h = canvas.clientHeight || 540;
    renderer.setSize(w, h, false);
    const aspect = w / h;
    const halfH = Math.max(extentY / 2, extentX / 2 / aspect) / zoom;
    const dist = ortho ? 40 : halfH / Math.tan((12 * Math.PI) / 180);
    const cp = Math.cos(pitch);
    camera.position.set(target.x + Math.sin(yaw) * cp * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * cp * dist);
    if (ortho) { camera.left = -halfH * aspect; camera.right = halfH * aspect; camera.top = halfH; camera.bottom = -halfH; } else { camera.aspect = aspect; camera.near = Math.max(0.1, dist - 30); camera.far = dist + 80; }
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    // Lights follow the view: key from the front-right of the camera, rim from behind.
    const span = Math.max(extentX, extentY) * 0.75 + 3;
    lights.key.position.set(target.x + Math.sin(yaw + 0.7) * 9, 11, target.z + Math.cos(yaw + 0.7) * 9);
    lights.key.target.position.copy(target);
    const sc = lights.key.shadow.camera;
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span; sc.near = 0.5; sc.far = 40;
    sc.updateProjectionMatrix();
    lights.fill.position.set(target.x + Math.sin(yaw - 0.9) * 8, 4, target.z + Math.cos(yaw - 0.9) * 8);
    lights.rim.position.set(target.x - Math.sin(yaw + 0.3) * 8, 7, target.z - Math.cos(yaw + 0.3) * 8);
    renderer.render(scene, camera);
    if (labels) {
      labels.textContent = '';
      const v = new THREE.Vector3();
      for (const tag of tags) {
        v.set(tag.x, -0.06, tag.z).project(camera);
        const el = document.createElement('div');
        el.className = 'tag';
        el.textContent = tag.text;
        el.style.left = `${((v.x + 1) / 2) * w}px`;
        el.style.top = `${((1 - v.y) / 2) * h}px`;
        labels.appendChild(el);
      }
    }
  }
  draw();
  if (params.get('ui') === '0') info.style.display = 'none';
  else info.textContent = text;
  window.addEventListener('resize', draw);
  window.__athletes = athletes.map((r) => r.athlete);
  window.__factory = factory;
  window.__ready = true;
}
