// Regulation goals (3 m x 2 m inside, 8 cm square posts in 20 cm bands) with nets that bulge
// where the ball hits them and settle, and the ball-stop nets behind both ends.
import * as THREE from 'three';
import { COURT } from '../../sim/contracts.js';
import { LAYER_REFLECT, box, beam, canvasTexture, mergeGeometries } from './shared.js';
import { FLOOR } from './court.js';

const P = COURT.postSize;
const TOP = COURT.goalHeight + P; // 2.08
const SIDE = COURT.goalHalfWidth + P; // 1.58
const RED = '#c8202b';
const WHITE = '#f4f2ec';

function frameGeometry() {
  const parts = [];
  const cy = COURT.goalHeight + P / 2;
  const cx = COURT.halfLength - P / 2;
  for (const k of [-1, 1]) {
    const z = k * (COURT.goalHalfWidth + P / 2);
    parts.push(box(P, 0.28, P, cx, TOP - 0.14, z, RED)); // corner band
    for (let i = 0; i < 9; i++) parts.push(box(P, 0.2, P, cx, TOP - 0.28 - 0.1 - i * 0.2, z, i % 2 ? RED : WHITE));
    parts.push(box(P, P, 0.2, cx, cy, k * (SIDE - 0.18), RED)); // rest of the 28 cm corner band on the bar
    // rear frame: thin tubes carrying the net
    const xt = COURT.halfLength + COURT.goalDepthTop;
    const xb = COURT.halfLength + COURT.goalDepthBottom;
    const zt = k * (SIDE - 0.02);
    parts.push(beam(COURT.halfLength, TOP - 0.02, zt, xt, TOP - 0.02, zt, 0.035, '#d9d6cf'));
    parts.push(beam(xt, TOP - 0.02, zt, xb, 0.02, zt, 0.035, '#d9d6cf'));
    parts.push(beam(COURT.halfLength, 0.02, zt, xb, 0.02, zt, 0.035, '#d9d6cf'));
  }
  for (let i = 0; i < 13; i++) parts.push(box(P, P, 0.2, cx, cy, -1.2 + i * 0.2, i % 2 ? RED : WHITE));
  parts.push(beam(COURT.halfLength + COURT.goalDepthBottom, 0.02, -SIDE, COURT.halfLength + COURT.goalDepthBottom, 0.02, SIDE, 0.035, '#d9d6cf'));
  parts.push(beam(COURT.halfLength + COURT.goalDepthTop, TOP - 0.02, -SIDE, COURT.halfLength + COURT.goalDepthTop, TOP - 0.02, SIDE, 0.035, '#d9d6cf'));
  return mergeGeometries(parts);
}

/** One net panel as a grid between four corners (a: u0v0, b: u1v0, c: u0v1, d: u1v1). */
function panel(out, a, b, c, d, nu, nv, cell) {
  const base = out.position.length / 3;
  const lu = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const lv = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const v = j / nv;
      for (let k = 0; k < 3; k++) out.position.push((a[k] * (1 - u) + b[k] * u) * (1 - v) + (c[k] * (1 - u) + d[k] * u) * v);
      out.uv.push(u * lu / cell, v * lv / cell);
      out.pin.push(Math.sqrt(Math.max(0, 16 * u * (1 - u) * v * (1 - v))));
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const p = base + j * (nu + 1) + i;
      out.index.push(p, p + 1, p + nu + 1, p + 1, p + nu + 2, p + nu + 1);
    }
  }
}

function netGeometry() {
  const out = { position: [], uv: [], pin: [], index: [] };
  const x0 = COURT.halfLength;
  const xt = x0 + COURT.goalDepthTop;
  const xb = x0 + COURT.goalDepthBottom;
  const cell = 0.1;
  panel(out, [xt, TOP, -SIDE], [xt, TOP, SIDE], [xb, 0, -SIDE], [xb, 0, SIDE], 14, 9, cell); // back
  panel(out, [x0, TOP, -SIDE], [x0, TOP, SIDE], [xt, TOP, -SIDE], [xt, TOP, SIDE], 14, 3, cell); // top
  for (const k of [-1, 1]) panel(out, [x0, TOP, k * SIDE], [xt, TOP, k * SIDE], [x0, 0, k * SIDE], [xb, 0, k * SIDE], 4, 9, cell); // sides
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out.position), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.uv), 2));
  g.setIndex(out.index);
  g.computeVertexNormals();
  return { geometry: g, rest: new Float32Array(out.position), pin: new Float32Array(out.pin) };
}

/**
 * @param {object} pipeline
 * @returns {{ group: THREE.Group, impact: Function, update: Function, dispose: Function }}
 */
export function createGoals(pipeline) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'goals';
  const mesh = canvasTexture(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 7;
    g.strokeRect(0, 0, w, h);
  }, { repeat: true, anisotropy: tier.anisotropy });
  const frameMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1 });
  const netMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, map: mesh, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9, alphaTest: 0.03 });
  const frameGeo = frameGeometry();
  const goals = [];
  for (const side of [-1, 1]) {
    const goal = new THREE.Group();
    goal.scale.x = side; // geometry is built for the goal at x = +20 and mirrored for the other
    const frame = new THREE.Mesh(frameGeo, frameMaterial);
    frame.castShadow = true;
    frame.receiveShadow = true;
    frame.layers.enable(LAYER_REFLECT);
    const net = netGeometry();
    const netMesh = new THREE.Mesh(net.geometry, netMaterial);
    netMesh.layers.enable(LAYER_REFLECT);
    netMesh.frustumCulled = false;
    netMesh.renderOrder = 2;
    goal.add(frame, netMesh);
    group.add(goal);
    goals.push({ side, net, impacts: [], moving: true });
  }
  // a mirrored group flips the triangle winding: the frame must be drawn double sided
  frameMaterial.side = THREE.DoubleSide;

  // ball-stop nets behind both ends
  const stopMap = mesh.clone();
  stopMap.repeat.set(18 / 0.14, 5.5 / 0.14);
  const stopMaterial = new THREE.MeshStandardMaterial({ color: 0xe8efe8, map: stopMap, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9 });
  const stopGeometry = new THREE.PlaneGeometry(18, 5.5).rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(stopGeometry, stopMaterial);
    m.position.set(side * (FLOOR.halfX + 0.85), 2.75, 0);
    m.renderOrder = 1;
    group.add(m);
  }

  function deform(goal, time) {
    const { rest, pin, geometry } = goal.net;
    const pos = geometry.attributes.position.array;
    const n = pin.length;
    for (let i = 0; i < n; i++) {
      const w = pin[i];
      const x = rest[i * 3];
      const y = rest[i * 3 + 1];
      const z = rest[i * 3 + 2];
      // loose hang and a light breathing in the trade wind
      let dx = w * (0.05 + 0.018 * Math.sin(time * 1.7 + z * 2.1 + y * 2.7 + goal.side));
      let dy = -w * 0.03;
      let dz = 0;
      for (const h of goal.impacts) {
        const d2 = (x - h.x) * (x - h.x) + (y - h.y) * (y - h.y) + (z - h.z) * (z - h.z);
        const k = h.amp * h.env * Math.exp(-d2 / 0.62) * w;
        dx += h.dx * k;
        dy += h.dy * k;
        dz += h.dz * k;
      }
      pos[i * 3] = x + dx;
      pos[i * 3 + 1] = y + dy;
      pos[i * 3 + 2] = z + dz;
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return {
    group,
    /** The net of the goal at x = side * 20 bulges at (x, y, z) along the ball velocity, then settles. */
    impact(side, x, y, z, vx, vy, vz) {
      const goal = goals[side > 0 ? 1 : 0];
      const speed = Math.hypot(vx, vy, vz) || 1;
      // into the mirrored local frame of the goal; a net only bulges outwards
      const lx = Math.max(0.25, Math.abs(vx) / speed);
      goal.impacts.push({ x: Math.abs(x), y, z, dx: lx, dy: vy / speed, dz: vz / speed, amp: Math.min(0.75, Math.max(0.16, speed * 0.034)), t: 0, env: 0 });
      if (goal.impacts.length > 4) goal.impacts.shift();
    },
    update(dt, time) {
      for (const goal of goals) {
        for (const h of goal.impacts) {
          h.t += dt;
          h.env = (1 - Math.exp(-h.t * 45)) * Math.exp(-h.t * 2.6) * (0.62 + 0.38 * Math.cos(h.t * 10.5));
        }
        goal.impacts = goal.impacts.filter((h) => h.t < 2.6);
        deform(goal, time);
      }
    },
    dispose() {
      frameGeo.dispose();
      stopGeometry.dispose();
      for (const goal of goals) goal.net.geometry.dispose();
      frameMaterial.dispose();
      netMaterial.dispose();
      stopMaterial.dispose();
      mesh.dispose();
      stopMap.dispose();
    },
  };
}
