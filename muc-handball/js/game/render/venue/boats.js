// On the bay: yoles rondes under sail (the Martinican racing boats: a slender keel-less hull,
// one or two large rectangular spritsails, the crew leaning out to windward on long poles) and a
// few boats at anchor. Far away and back-lit: pre-lit colours, no lighting cost.
import * as THREE from 'three';
import { SEA_LEVEL, beam, box, makeRandom, mergeGeometries, paint } from './shared.js';

const SAILS = ['#e8323c', '#ffd034', '#1f8fe5', '#19b7a5', '#ff7a1a', '#f6f3ea', '#8c3fd1', '#12a150', '#f25fa3'];

/** A double-ended hull of the given length along X, painted. */
function hull(length, beamWidth, depth, color, stripe) {
  const P = [];
  const C = [];
  const c0 = new THREE.Color(color);
  const c1 = new THREE.Color(stripe);
  const n = 8;
  const section = (i) => {
    const t = i / n;
    const b = beamWidth / 2 * Math.pow(Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, t))), 0.7);
    const x = (t - 0.5) * length;
    const rise = 0.35 * depth * Math.pow(Math.abs(t - 0.5) * 2, 3);
    return [[x, depth * 0.55 + rise, -b], [x, -depth * 0.1 + rise, -b * 0.8], [x, -depth * 0.45 + rise, 0], [x, -depth * 0.1 + rise, b * 0.8], [x, depth * 0.55 + rise, b]];
  };
  for (let i = 0; i < n; i++) {
    const a = section(i);
    const b = section(i + 1);
    for (let j = 0; j < 4; j++) {
      const col = j === 0 || j === 3 ? c1 : c0;
      for (const v of [a[j], b[j], b[j + 1], a[j], b[j + 1], a[j + 1]]) { P.push(v[0], v[1], v[2]); C.push(col.r, col.g, col.b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.computeVertexNormals();
  return g;
}

/** A four-cornered sail with a little belly, in two colour blocks, glowing when back-lit. */
function sail(tack, throat, peak, clew, colorLow, colorHigh, belly) {
  const P = [];
  const C = [];
  const lo = new THREE.Color(colorLow).multiplyScalar(1.9);
  const hi = new THREE.Color(colorHigh).multiplyScalar(1.9);
  const n = 4;
  const at = (u, v) => {
    const k = Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * belly;
    return [
      (tack[0] * (1 - u) + clew[0] * u) * (1 - v) + (throat[0] * (1 - u) + peak[0] * u) * v,
      (tack[1] * (1 - u) + clew[1] * u) * (1 - v) + (throat[1] * (1 - u) + peak[1] * u) * v,
      (tack[2] * (1 - u) + clew[2] * u) * (1 - v) + (throat[2] * (1 - u) + peak[2] * u) * v - k,
    ];
  };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const col = j >= n / 2 ? hi : lo;
      const shade = 0.8 + 0.2 * (i / n);
      for (const [u, v] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) {
        P.push(...at(u / n, v / n));
        C.push(col.r * shade, col.g * shade, col.b * shade);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.computeVertexNormals();
  return g;
}

function yoleGeometry(rnd) {
  const parts = [];
  const pick = () => SAILS[Math.floor(rnd() * SAILS.length)];
  parts.push(hull(10.5, 1.9, 1.0, pick(), '#f6f3ea'));
  const spar = '#6b4a2b';
  // main mast and its spritsail
  parts.push(beam(0.6, 0.3, 0, 0.2, 8.4, 0, 0.11, spar));
  parts.push(beam(0.6, 1.0, 0, -4.6, 9.6, 0, 0.07, spar)); // sprit
  parts.push(sail([0.5, 1.0, 0], [0.25, 8.2, 0], [-4.6, 9.6, 0], [-5.6, 1.5, 0], pick(), pick(), 0.7));
  if (rnd() < 0.6) { // second, smaller sail forward
    parts.push(beam(3.7, 0.3, 0, 3.5, 6.3, 0, 0.09, spar));
    parts.push(beam(3.7, 0.9, 0, 0.9, 7.0, 0, 0.06, spar));
    parts.push(sail([3.65, 0.9, 0], [3.5, 6.1, 0], [0.9, 7.0, 0], [0.8, 1.3, 0], pick(), pick(), 0.5));
  }
  // the crew out on the poles, to windward (+Z)
  for (let i = 0; i < 5; i++) {
    const x = -2.6 + i * 1.25;
    parts.push(beam(x, 0.75, -0.3, x, 1.25, 3.1, 0.07, spar));
    parts.push(paint(new THREE.BoxGeometry(0.38, 0.75, 0.4).translate(x, 1.55, 2.9), '#2a211c'));
    if (i % 2 === 0) parts.push(paint(new THREE.BoxGeometry(0.38, 0.7, 0.4).translate(x + 0.3, 1.35, 1.9), '#3a2a22'));
  }
  parts.push(paint(new THREE.BoxGeometry(0.4, 0.8, 0.4).translate(-4.6, 1.0, 0.2), '#2a211c')); // helm
  return mergeGeometries(parts);
}

function anchoredGeometry(rnd, count) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    const x = -150 + rnd() * 330;
    const z = -62 - rnd() * 70;
    const yaw = 0.35 + (rnd() - 0.5) * 0.3; // all swing to the same wind
    const len = 6 + rnd() * 5;
    const g = [hull(len, len * 0.28, 1.2, rnd() < 0.5 ? '#f4f1ea' : SAILS[Math.floor(rnd() * SAILS.length)], '#27425e')];
    if (len > 8) {
      g.push(beam(0.4, 0.5, 0, 0.4, len * 1.05, 0, 0.1, '#d8d5cf'));
      g.push(beam(0.4, 1.5, 0, -len * 0.38, 1.5, 0, 0.09, '#d8d5cf'));
      g.push(box(len * 0.32, 0.5, len * 0.16, 0.3, 0.95, 0, '#e9e6de'));
    } else {
      g.push(box(1.2, 0.9, 1.0, -len * 0.2, 1.0, 0, '#e9e6de'));
    }
    const boat = mergeGeometries(g);
    boat.rotateY(yaw).translate(x, SEA_LEVEL + 0.1, z);
    parts.push(boat);
  }
  return mergeGeometries(parts);
}

/**
 * @param {object} pipeline
 * @returns {{ group: THREE.Group, update: (dt: number, time: number) => void, dispose: () => void }}
 */
export function createBoats(pipeline) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'boats';
  const rnd = makeRandom(17);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const yoles = [];
  for (let i = 0; i < tier.yoles; i++) {
    const mesh = new THREE.Mesh(yoleGeometry(rnd), material);
    // a regatta strung out across the bay, reaching towards the sunset
    const lane = i / Math.max(1, tier.yoles - 1);
    yoles.push({
      mesh, x0: -190 + lane * 330 + (rnd() - 0.5) * 30, z0: -95 - ((i * 5) % 7) / 7 * 250 - rnd() * 20,
      heading: -0.25 + (rnd() - 0.5) * 0.35, speed: 0.7 + rnd() * 0.5, phase: rnd() * 6.28, heel: 0.16 + rnd() * 0.1,
    });
    group.add(mesh);
  }
  const anchored = new THREE.Mesh(anchoredGeometry(rnd, tier.boats), material);
  group.add(anchored);

  return {
    group,
    update(dt, time) {
      for (const y of yoles) {
        const travel = ((y.speed * time + 400) % 800) - 400;
        const x = y.x0 + Math.cos(y.heading) * travel * 0.25;
        const z = y.z0 + Math.sin(y.heading) * travel * 0.25;
        y.mesh.position.set(x, SEA_LEVEL + 0.25 + 0.1 * Math.sin(time * 0.9 + y.phase), z);
        y.mesh.rotation.set(-(y.heel + 0.03 * Math.sin(time * 0.7 + y.phase)), -y.heading, 0.03 * Math.sin(time * 1.1 + y.phase), 'YXZ');
      }
    },
    dispose() {
      for (const y of yoles) y.mesh.geometry.dispose();
      anchored.geometry.dispose();
      material.dispose();
    },
  };
}
