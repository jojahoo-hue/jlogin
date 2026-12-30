// Studio viewer logic behind dev/body.html: neutral three-point light, grey backdrop, fixed views.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeRoster } from '../../../sim/contracts.js';
import { createBodyFactory } from './index.js';
import { applyPose } from './poses.js';

const FOV = 22;

function buildStage(scene, renderer, floors) {
  scene.background = new THREE.Color(0x8b8e92);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xfff4e8, 3.0);
  key.position.set(2.6, 4.2, 4.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 3;
  const c = key.shadow.camera;
  c.left = -floors.half; c.right = floors.half; c.top = floors.top; c.bottom = floors.bottom; c.near = 0.5; c.far = 20;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdde8ff, 0.9);
  fill.position.set(-4, 2.2, 3.2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 2.2);
  rim.position.set(-1.6, 3.6, -4.5);
  scene.add(rim);
  const mat = new THREE.MeshStandardMaterial({ color: 0x8b8e92, roughness: 0.95, metalness: 0 });
  for (const y of floors.ys) {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(floors.width, floors.depth), mat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = y;
    floor.receiveShadow = true;
    scene.add(floor);
  }
  return key;
}

function frame(camera, target, extent, aspect, yaw, pitch, zoom) {
  const half = (extent / 2) / zoom;
  const tan = Math.tan((FOV / 2) * Math.PI / 180);
  const dist = Math.max(half / tan, half / (tan * aspect));
  const cy = Math.cos(pitch);
  camera.position.set(target.x + Math.sin(yaw) * cy * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * cy * dist);
  camera.near = Math.max(0.05, dist - 6);
  camera.far = dist + 30;
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

/**
 * @param {{canvas: HTMLCanvasElement, info: HTMLElement, params: URLSearchParams}} o
 */
export async function runStudio({ canvas, info, params }) {
  const cat = params.get('cat') === 'M' ? 'M' : 'F';
  const quality = params.get('quality') || 'high';
  const detail = Math.max(0, Math.min(2, parseInt(params.get('detail') || '0', 10) || 0));
  const view = params.get('view') || 'front';
  const pose = params.get('pose') || 'rest';
  const lineup = params.get('lineup') === '1';
  const seed = parseInt(params.get('seed') || '1', 10) || 1;
  const id = Math.max(0, Math.min(13, parseInt(params.get('id') || '1', 10) || 0));
  const deg = (k, d) => (parseFloat(params.get(k) ?? d) || 0) * Math.PI / 180;
  const zoom = parseFloat(params.get('zoom') || '1') || 1;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
  const roster = makeRoster(cat, seed);
  const factory = await createBodyFactory({ category: cat, quality });
  const bodies = [];
  let target = new THREE.Vector3();
  let extent = 2;
  let yaw = 0;
  let pitch = 0;

  if (lineup) {
    const rowGap = 2.3;
    for (const entry of roster) {
      const body = factory.create(entry);
      const col = entry.id % 7;
      body.object3d.position.set((col - 3) * 0.86, entry.team === 0 ? 0 : -rowGap, 0);
      body.setDetail(detail);
      applyPose(body, pose === 'rest' ? 'a' : pose, entry.hand === 'L');
      scene.add(body.object3d);
      bodies.push(body);
    }
    buildStage(scene, renderer, { half: 4.2, top: 3.2, bottom: -4.6, ys: [0, -rowGap], width: 7.4, depth: 2.2 });
    const tallest = Math.max(...roster.map((e) => e.height));
    target.set(0, (tallest + 0.04 - rowGap) / 2, 0);
    extent = rowGap + tallest + 0.14;
    pitch = deg('pitch', 4);
    yaw = deg('yaw', 0);
  } else {
    const entry = roster[id];
    const body = factory.create(entry);
    body.setDetail(detail);
    applyPose(body, pose, entry.hand === 'L');
    scene.add(body.object3d);
    bodies.push(body);
    buildStage(scene, renderer, { half: 2.2, top: 2.6, bottom: -2.2, ys: [0], width: 30, depth: 30 });
    const m = body.metrics;
    const h = m.height;
    const lifted = body.root.position.y;
    const views = {
      front: [[0, h * 0.5 + lifted * 0.5, 0], h * 1.12 + lifted, 0, 3],
      side: [[0, h * 0.5 + lifted * 0.5, 0], h * 1.12 + lifted, 90, 3],
      back: [[0, h * 0.5 + lifted * 0.5, 0], h * 1.12 + lifted, 180, 3],
      three: [[0, h * 0.5 + lifted * 0.5, 0], h * 1.14 + lifted, 35, 6],
      face: [[0, m.eyeHeight - 0.025 + lifted, 0.02], 0.34, 14, 0],
      hands: [null, 0.36, 60, 10],
      feet: [[0, 0.11, 0.06], 0.62, 28, 14],
    };
    const v = views[view] || views.front;
    if (v[0]) target.set(v[0][0], v[0][1], v[0][2]);
    else body.bones.middle_01_l.getWorldPosition(target);
    extent = v[1];
    yaw = deg('yaw', v[2]);
    pitch = deg('pitch', v[3]);
  }

  function draw() {
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 720;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    frame(camera, target, extent, camera.aspect, yaw, pitch, zoom);
    renderer.render(scene, camera);
    const r = renderer.info.render;
    window.__stats = { triangles: r.triangles, calls: r.calls, athletes: bodies.length, perAthlete: bodies[0].triangles() };
  }
  draw();
  if (params.get('ui') === '0') {
    info.style.display = 'none';
  } else if (lineup) {
    info.textContent = `Effectif ${cat}, graine ${seed}, détail ${detail}, qualité ${quality}`;
  } else {
    const e = roster[id];
    info.textContent = `${cat} n° ${e.number} ${e.role}, ${e.height.toFixed(2)} m, coiffure ${e.look.hair}, détail ${detail} (${bodies[0].triangles()} triangles), qualité ${quality}`;
  }
  window.addEventListener('resize', draw);
  window.__bodies = bodies;
  window.__factory = factory;
  window.__renderer = renderer;
  window.__ready = true;
}
