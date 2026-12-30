// Pennants on masts along the sea wall, streaming in the trade wind (it blows from the east, so
// they point west, towards the sun). Plain tapered pennants of one colour: no real flag is reproduced.
import * as THREE from 'three';
import { box, makeRandom, mergeGeometries } from './shared.js';

const MASTS = [[-38, -33.6], [-23, -33.9], [-8, -34.2], [9, -34.3], [25, -34.0], [41, -33.5]];
const COLORS = [0x18a7a0, 0xf26a4b, 0xf7c948, 0xf4efe2, 0xf26a4b, 0x18a7a0];
const HEIGHT = 7.2;

/**
 * @param {object} pipeline
 * @returns {{ group: THREE.Group, update(dt: number, time: number): void, dispose(): void }}
 */
export function createFlags(pipeline) {
  const count = pipeline.tier.yoles > 3 ? MASTS.length : 4;
  const rnd = makeRandom(77);
  const group = new THREE.Group();
  group.name = 'flags';
  const poles = [];
  const cloths = [];
  for (let i = 0; i < count; i++) {
    const [x, z] = MASTS[i];
    poles.push(box(0.09, HEIGHT, 0.09, x, HEIGHT / 2 - 0.3, z, 0xe9e4da));
    const cloth = new THREE.PlaneGeometry(2.3, 1.1, 9, 2).translate(1.15 + 0.06, HEIGHT - 1.05, 0);
    const pos = cloth.attributes.position;
    const flex = new Float32Array(pos.count);
    const phase = new Float32Array(pos.count).fill(rnd() * 6.283);
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      flex[k] = (pos.getX(k) - 0.06) / 2.3; // 0 at the mast, 1 at the fly end
      pos.setY(k, HEIGHT - 1.05 + (pos.getY(k) - (HEIGHT - 1.05)) * (1 - 0.88 * flex[k])); // tapered to a point
      c.set(COLORS[i % COLORS.length]);
      colors.set([c.r, c.g, c.b], k * 3);
    }
    cloth.setAttribute('aFlex', new THREE.BufferAttribute(flex, 1));
    cloth.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    cloth.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    cloth.translate(x, 0, z);
    cloths.push(cloth);
  }
  const poleMesh = new THREE.Mesh(mergeGeometries(poles), new THREE.MeshLambertMaterial({ vertexColors: true }));
  // the cloth keeps its extra attributes: merged by hand
  const total = cloths.reduce((n, g) => n + g.index.count, 0);
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'color', 'aFlex', 'aPhase']) {
    const size = cloths[0].attributes[name].itemSize;
    const data = new Float32Array(total * size);
    let o = 0;
    for (const g of cloths) {
      const a = g.attributes[name];
      for (let k = 0; k < g.index.count; k++) {
        const v = g.index.getX(k);
        for (let s = 0; s < size; s++) data[o++] = a.array[v * size + s];
      }
    }
    merged.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  for (const g of cloths) g.dispose();
  const uTime = { value: 0 };
  // lit by hand (back-lit cloth glows a little): the scene lights would leave the shaded side flat
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color: new THREE.Color(1.25, 1.25, 1.25) });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFlex;\nattribute float aPhase;\nuniform float uFlagTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float fw = aFlex * aFlex;
        float fa = uFlagTime * 7.0 + aPhase - aFlex * 7.5;
        transformed.z += fw * 0.34 * sin( fa ) + aFlex * 0.12 * sin( fa * 0.37 + 1.3 );
        transformed.y += fw * ( 0.1 * cos( fa * 0.9 ) - 0.22 );
        transformed.x -= fw * 0.16 * ( 1.0 + sin( fa * 0.5 ) );`);
  };
  const clothMesh = new THREE.Mesh(merged, material);
  clothMesh.frustumCulled = false;
  group.add(poleMesh, clothMesh);

  return {
    group,
    update(dt, time) { uTime.value = time; },
    dispose() {
      poleMesh.geometry.dispose();
      poleMesh.material.dispose();
      merged.dispose();
      material.dispose();
    },
  };
}
