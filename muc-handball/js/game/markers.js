// Markers drawn in the 3D scene: who the user controls (ring on the floor + pointer above the head),
// who would receive a pass, and where the shot is aimed in the goal mouth.
import * as THREE from 'three';

const BOOST = 2.6; // unlit colours are scene-referred: the court exposure is about 0.5

function flat(color, opacity, depthTest = true) {
  const material = new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, depthTest, side: THREE.DoubleSide, fog: false });
  material.color.set(color).multiplyScalar(BOOST);
  return material;
}

/**
 * @param {THREE.Scene} scene
 * @param {{ accent?: string }} [options] accent: the club's accent colour
 * @returns {{ update: Function, hide: Function, dispose: Function }}
 */
export function createMarkers(scene, { accent = '#ffc93c' } = {}) {
  const group = new THREE.Group();
  group.name = 'markers';
  scene.add(group);
  const disposables = [];
  const mesh = (geometry, material, order) => {
    const m = new THREE.Mesh(geometry, material);
    m.renderOrder = order;
    m.frustumCulled = false;
    m.visible = false;
    group.add(m);
    disposables.push(geometry, material);
    return m;
  };

  // The controlled player: a ring on the floor and a pointer above the head.
  const ringGeo = new THREE.RingGeometry(0.46, 0.58, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = mesh(ringGeo, flat(accent, 0.95), 5);
  const haloGeo = new THREE.RingGeometry(0.3, 0.46, 48);
  haloGeo.rotateX(-Math.PI / 2);
  const halo = mesh(haloGeo, flat(accent, 0.22), 4);
  const pointerGeo = new THREE.ConeGeometry(0.13, 0.24, 4);
  pointerGeo.rotateX(Math.PI);
  const pointer = mesh(pointerGeo, flat(accent, 1), 6);

  // The pass target: a thin broken ring.
  const dashes = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.RingGeometry(0.5, 0.58, 10, 1, i * Math.PI / 2 + 0.25, Math.PI / 2 - 0.5);
    g.rotateX(-Math.PI / 2);
    dashes.push(g);
  }
  const target = new THREE.Group();
  const targetMaterial = flat('#ffffff', 0.9);
  disposables.push(targetMaterial);
  for (const g of dashes) {
    const m = new THREE.Mesh(g, targetMaterial);
    m.renderOrder = 5;
    m.frustumCulled = false;
    target.add(m);
    disposables.push(g);
  }
  target.visible = false;
  group.add(target);

  // The aim in the goal mouth: a ring and a dot facing along the court, always visible.
  const aim = new THREE.Group();
  const aimMaterial = flat('#ffffff', 0.95, false);
  const aimDotMaterial = flat(accent, 1, false);
  const aimRingGeo = new THREE.RingGeometry(0.17, 0.215, 32);
  const aimDotGeo = new THREE.CircleGeometry(0.055, 16);
  disposables.push(aimMaterial, aimDotMaterial, aimRingGeo, aimDotGeo);
  const aimRing = new THREE.Mesh(aimRingGeo, aimMaterial);
  const aimDot = new THREE.Mesh(aimDotGeo, aimDotMaterial);
  aimRing.renderOrder = 20;
  aimDot.renderOrder = 21;
  aimRing.frustumCulled = false;
  aimDot.frustumCulled = false;
  aim.add(aimRing, aimDot);
  aim.rotation.y = Math.PI / 2;
  aim.visible = false;
  group.add(aim);

  const head = new THREE.Vector3();
  let clock = 0;

  return {
    /**
     * @param {object} snap the snapshot being shown
     * @param {object[]} athletes the 14 athletes (headPosition)
     * @param {number} dt seconds
     * @param {boolean} [show] false hides everything (replays, menus, demo matches)
     */
    update(snap, athletes, dt, show = true) {
      clock += dt;
      const u = snap && snap.user;
      const live = show && u && u.id >= 0 && snap.match.userTeam >= 0 && u.context !== 'none';
      const me = live ? snap.players[u.id] : null;
      ring.visible = halo.visible = !!me;
      pointer.visible = !!me && u.context !== 'shooter'; // the thrower of a 7 m fills the foreground
      if (me) {
        const pulse = 1 + 0.05 * Math.sin(clock * 6);
        ring.position.set(me.x, 0.025, me.z);
        ring.scale.set(pulse, 1, pulse);
        halo.position.set(me.x, 0.02, me.z);
        const a = athletes[u.id];
        if (a) a.headPosition(head); else head.set(me.x, me.y + me.height + 0.1, me.z);
        pointer.position.set(head.x, head.y + 0.26 + 0.035 * Math.sin(clock * 5), head.z);
        pointer.rotation.y = clock * 2.2;
      }
      const t = me && me.hasBall && u.passTargetId >= 0 && (u.context === 'attack' || u.context === 'restart') && !u.charging ? snap.players[u.passTargetId] : null;
      target.visible = !!t;
      if (t) {
        target.position.set(t.x, 0.03, t.z);
        target.rotation.y = clock * 1.4;
      }
      const showAim = !!(live && u.aim && (u.charging || u.context === 'shooter'));
      aim.visible = showAim;
      if (showAim) {
        const side = u.aim.x >= 0 ? 1 : -1;
        aim.position.set(u.aim.x - side * 0.12, u.aim.y, u.aim.z);
        const s = u.charging ? 1.25 - 0.4 * Math.min(1, u.charge) : 1.1;
        aimRing.scale.setScalar(s);
      }
    },
    hide() { ring.visible = halo.visible = pointer.visible = target.visible = aim.visible = false; },
    dispose() {
      scene.remove(group);
      for (const d of disposables) d.dispose();
    },
  };
}
