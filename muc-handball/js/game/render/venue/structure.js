// The building: terrace, mono-pitch roof opening towards the sea, steel frame, grandstand, team
// benches, scorer's table and the boards at both ends. Everything static is merged by material.
import * as THREE from 'three';
import { LAYER_REFLECT, box, beam, canvasTexture, mergeGeometries, paint } from './shared.js';
import { FLOOR } from './court.js';

/** Roof geometry shared with the camera anchors: the roof rises from the back of the stand to the sea side. */
export const ROOF = Object.freeze({ zBack: 21, zFront: -16.5, yBack: 7.9, yFront: 10.4, halfX: 28, colFront: -15, colBack: 19.6 });

/** Height of the roof underside above the floor at depth z. */
export function roofY(z) {
  return ROOF.yBack + (ROOF.zBack - z) * (ROOF.yFront - ROOF.yBack) / (ROOF.zBack - ROOF.zFront);
}

const FRAME_X = [-28, -20, -12, -4, 4, 12, 20, 28]; // no frame on the view axis of the TV camera
const STEEL = '#e9e4d8';
const CONCRETE = '#b9b4a8';

function trussDepth(t) { return 0.3 + 0.85 * Math.sin(Math.PI * t); }

function buildSteel(parts) {
  const span = ROOF.colBack - ROOF.colFront;
  const panels = 12;
  for (const x of FRAME_X) {
    let prev = null;
    for (let i = 0; i <= panels; i++) {
      const t = i / panels;
      const z = ROOF.colBack - t * span;
      const top = roofY(z) - 0.16;
      const bottom = top - trussDepth(t);
      if (prev) {
        parts.push(beam(x, prev.top, prev.z, x, top, z, 0.16, STEEL, 0.14));
        parts.push(beam(x, prev.bottom, prev.z, x, bottom, z, 0.14, STEEL, 0.12));
        if (i % 2) parts.push(beam(x, prev.bottom, prev.z, x, top, z, 0.07, STEEL));
        else parts.push(beam(x, prev.top, prev.z, x, bottom, z, 0.07, STEEL));
      }
      if (i > 0 && i < panels) parts.push(beam(x, bottom, z, x, top, z, 0.06, STEEL));
      prev = { z, top, bottom };
    }
    // slender columns: sea side (with a forked head) and behind the stand
    const hf = roofY(ROOF.colFront) - 0.5;
    parts.push(box(0.22, hf, 0.22, x, hf / 2, ROOF.colFront, STEEL));
    parts.push(beam(x, hf - 2.6, ROOF.colFront, x, roofY(ROOF.colFront + 2.9) - 0.75, ROOF.colFront + 2.9, 0.1, STEEL));
    parts.push(box(0.5, 0.5, 0.5, x, 0.25, ROOF.colFront, CONCRETE));
    const hb = roofY(ROOF.colBack) - 0.5;
    parts.push(box(0.28, hb, 0.28, x, hb / 2, ROOF.colBack, STEEL));
  }
  // purlins, eave and ridge beams along the length
  for (let i = 0; i <= 12; i++) {
    const z = ROOF.zBack - 0.4 - i * (ROOF.zBack - ROOF.zFront - 0.8) / 12;
    parts.push(box(ROOF.halfX * 2, 0.14, 0.1, 0, roofY(z) - 0.08, z, STEEL));
  }
  parts.push(box(ROOF.halfX * 2 + 0.6, 0.42, 0.12, 0, roofY(ROOF.zFront) - 0.12, ROOF.zFront - 0.05, '#f3efe6'));
  parts.push(box(ROOF.halfX * 2 + 0.6, 0.42, 0.12, 0, roofY(ROOF.zBack) - 0.12, ROOF.zBack + 0.05, '#f3efe6'));
  // sun-breaker slats on both gable ends, from 4.7 m up to the roof
  for (const side of [-1, 1]) {
    for (let y = 4.7; y < 10.1; y += 0.46) {
      const z0 = ROOF.colBack;
      let z1 = ROOF.colFront;
      // stop each slat where it meets the sloping roof
      const zr = ROOF.zBack - (y + 0.35 - ROOF.yBack) * (ROOF.zBack - ROOF.zFront) / (ROOF.yFront - ROOF.yBack);
      const zStart = Math.min(z0, zr);
      if (zStart <= z1 + 1) continue;
      z1 = Math.max(z1, ROOF.colFront);
      parts.push(box(0.05, 0.26, zStart - z1, side * (ROOF.halfX + 0.02), y, (zStart + z1) / 2, '#dcd6c8', 0, 0, side * 0.5));
    }
  }
  // rail at the back of the stand, hand rail of the sea-side walkway
  parts.push(box(37, 0.06, 0.06, 0, 4.35, 18.55, STEEL));
  for (let x = -18; x <= 18; x += 3) parts.push(box(0.05, 1.0, 0.05, x, 3.85, 18.55, STEEL));
}

function buildStand(parts) {
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    const z = 13.7 + r * 0.8;
    const y = 1.0 + r * 0.42;
    parts.push(box(37, y, 0.8, 0, y / 2, z + 0.4, CONCRETE));
    // bench seats in the club colours, in blocks
    for (let b = 0; b < 6; b++) {
      const x = -18 + 0.35 + b * 6.1;
      parts.push(box(5.6, 0.06, 0.34, x + 2.8, y + 0.4, z + 0.52, (b + r) % 3 === 0 ? '#f2b92e' : '#1560b3'));
    }
  }
  parts.push(box(37.4, 4.4, 0.2, 0, 2.2, 18.6, '#a9a498')); // back wall of the stand
  parts.push(box(0.2, 3.3, 5.0, -18.6, 1.65, 16.1, '#a9a498'));
  parts.push(box(0.2, 3.3, 5.0, 18.6, 1.65, 16.1, '#a9a498'));
}

function buildFurniture(parts, kits) {
  const navy = (kits && kits[0] && kits[0].shorts) || '#0a1b33';
  const blue = (kits && kits[0] && kits[0].shirt) || '#0b5cad';
  const yellow = (kits && kits[0] && kits[0].shirtAccent) || '#ffc93c';
  // team benches and scorer's table in the team zone, between the side line run-off and the stand
  for (const side of [-1, 1]) {
    const x = side * 7.2;
    parts.push(box(7.0, 0.06, 0.42, x, 0.45, 12.95, '#e8e3d6'));
    parts.push(box(7.0, 0.36, 0.05, x, 0.78, 13.18, '#e8e3d6'));
    for (let i = -3; i <= 3; i += 2) parts.push(box(0.06, 0.45, 0.4, x + i, 0.225, 12.95, '#55585c'));
  }
  parts.push(box(3.4, 0.05, 0.75, 0, 0.76, 12.85, '#e8e3d6'));
  parts.push(box(3.4, 0.74, 0.04, 0, 0.37, 12.5, blue));
  parts.push(box(3.4, 0.1, 0.045, 0, 0.6, 12.497, yellow));
  // padded boards behind both goal lines
  for (const side of [-1, 1]) {
    parts.push(box(0.14, 0.95, FLOOR.halfZ * 2, side * (FLOOR.halfX + 0.09), 0.475, 0, navy));
    parts.push(box(0.15, 0.12, FLOOR.halfZ * 2, side * (FLOOR.halfX + 0.09), 0.86, 0, yellow));
    // posts of the ball-stop net
    for (const z of [-9, -3, 3, 9]) parts.push(box(0.09, 5.5, 0.09, side * (FLOOR.halfX + 0.85), 2.75, z, '#cfcabd'));
    parts.push(box(0.06, 0.06, 18, side * (FLOOR.halfX + 0.85), 5.5, 0, '#cfcabd'));
  }
}

/**
 * @param {object} pipeline
 * @param {{ kits?: object[] }} options
 * @returns {{ group: THREE.Group, dispose: () => void }}
 */
export function createStructure(pipeline, { kits } = {}) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'structure';

  // steel frame
  const steelParts = [];
  buildSteel(steelParts);
  const steel = new THREE.Mesh(mergeGeometries(steelParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 }));
  steel.castShadow = true;
  steel.receiveShadow = true;
  group.add(steel);

  // roof sheet: pale corrugated underside
  const ribs = canvasTexture(64, 64, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#cfcabd');
    grad.addColorStop(0.5, '#efeadd');
    grad.addColorStop(1, '#cfcabd');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }, { repeat: true, anisotropy: tier.anisotropy });
  ribs.repeat.set(140, 1);
  const length = Math.hypot(ROOF.zBack - ROOF.zFront, ROOF.yFront - ROOF.yBack);
  const roofGeometry = new THREE.BoxGeometry(ROOF.halfX * 2 + 1.2, 0.16, length + 0.8);
  const roof = new THREE.Mesh(roofGeometry, new THREE.MeshStandardMaterial({ map: ribs, roughness: 0.62, metalness: 0.1 }));
  roof.position.set(0, (ROOF.yBack + ROOF.yFront) / 2 + 0.08, (ROOF.zBack + ROOF.zFront) / 2);
  roof.rotation.x = Math.atan2(ROOF.yFront - ROOF.yBack, ROOF.zBack - ROOF.zFront);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // terrace, stand (never in the sun: no need to cast)
  const massParts = [];
  massParts.push(box(64, 0.5, 42, 0, -0.27, 2.5, '#c3beb1'));
  buildStand(massParts);
  const mass = new THREE.Mesh(mergeGeometries(massParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  mass.receiveShadow = true;
  group.add(mass);

  // furniture near the floor: casts, and shows in the floor reflection
  const furnitureParts = [];
  buildFurniture(furnitureParts, kits);
  const furniture = new THREE.Mesh(mergeGeometries(furnitureParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  furniture.castShadow = true;
  furniture.receiveShadow = true;
  furniture.layers.enable(LAYER_REFLECT);
  group.add(furniture);

  // The slats of the sun-side gable let stripes of light through in reality; a solid invisible
  // caster keeps the low sun off the right half of the floor without a shadow map fine enough
  // for 26 cm slats.
  const blocker = new THREE.Mesh(
    paint(new THREE.BoxGeometry(0.05, 5.8, ROOF.colBack - ROOF.colFront).translate(ROOF.halfX + 0.3, 7.6, (ROOF.colBack + ROOF.colFront) / 2), '#ffffff'),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  );
  blocker.castShadow = true;
  blocker.renderOrder = -1;
  group.add(blocker);

  return {
    group,
    dispose() {
      for (const m of [steel, roof, mass, furniture, blocker]) { m.geometry.dispose(); m.material.dispose(); }
      ribs.dispose();
    },
  };
}
