// The venue: an original open-sided covered court ("plateau sportif couvert") on the shore of the
// bay of Fort-de-France at golden hour. +X is west (the low sun), -Z is south (the bay), the stand
// and the TV camera are on the north side.
import * as THREE from 'three';
import { SUN_DIR, TIERS } from './shared.js';
import { createSkyRig } from './sky.js';
import { createCourt } from './court.js';
import { createStructure } from './structure.js';
import { createGoals } from './goals.js';
import { createLandscape } from './landscape.js';
import { createPalms } from './palms.js';
import { createBoats } from './boats.js';
import { createCrowd } from './crowd.js';
import { createBoards } from './boards.js';
import { createFlags } from './flags.js';
import { createPlayerLight } from './playerlight.js';

/**
 * Named camera positions with a clear view (nothing structural near the lens). The integration
 * layer aims them; the dev viewer shows each one.
 */
const ANCHORS = Object.freeze({
  tv: { x: 0, y: 6.5, z: 17.5 }, // broadcast platform above the stand
  tvLow: { x: 0, y: 2.3, z: 12.6 }, // touch-line camera, in front of the scorer's table
  goalLeft: { x: -23.5, y: 3.5, z: 0 }, // behind and above the goal at x = -20, in front of the ball-stop net
  goalRight: { x: 23.5, y: 3.5, z: 0 },
  cornerNE: { x: -22.4, y: 2.4, z: 11.4 },
  cornerNW: { x: 22.4, y: 2.4, z: 11.4 },
  cornerSE: { x: -22.4, y: 2.0, z: -11.2 },
  cornerSW: { x: 22.4, y: 2.0, z: -11.2 },
  flyStart: { x: -62, y: 12, z: -78 }, // over the bay, looking at the venue
  flyEnd: { x: -9, y: 5.2, z: 15.5 },
  seaView: { x: 17, y: 1.6, z: 11.3 }, // low on the court, along it, towards the bay
  scenic: { x: -40, y: 5.5, z: -50 }, // establishing view from the shore
  reverse: { x: 0, y: 3.4, z: -13.9 }, // from the sea side, towards the stand
  // 7 m throws: behind the shooter, and behind the net facing the shooter. The unsuffixed pair is for
  // the goal at x = +20 (towards the sunset: a back-lit picture); the Left pair, for the goal at
  // x = -20, has the sun behind the camera.
  penaltyShooter: { x: 10.6, y: 1.9, z: 1.5 },
  penaltyKeeper: { x: 22.6, y: 1.9, z: 0.9 },
  penaltyShooterLeft: { x: -10.6, y: 1.9, z: 1.5 },
  penaltyKeeperLeft: { x: -22.6, y: 1.9, z: 0.9 },
  result: { x: 9, y: 2.6, z: 9 },
});

/**
 * Builds the whole place into pipeline.scene.
 * @param {object} pipeline  from createPipeline
 * @param {{ quality?: string, kits?: object[], clubShort?: string, boardMessages?: string[] }} [options]
 *   kits: [home, away] with CSS colours (shirt, shirtAccent, shorts) used for the boards, seats and furniture
 */
export function createVenue(pipeline, options = {}) {
  const { scene } = pipeline;
  const tier = pipeline.tier || TIERS[options.quality] || TIERS.medium;
  const root = new THREE.Group();
  root.name = 'venue';
  scene.add(root);

  const rig = createSkyRig(pipeline);
  const playerLight = createPlayerLight(pipeline);
  const court = createCourt(pipeline);
  const structure = createStructure(pipeline, options);
  const goals = createGoals(pipeline);
  const landscape = createLandscape(pipeline, { skyEnvironment: rig.captureSkyEnvironment() });
  const palms = createPalms(pipeline);
  const boats = createBoats(pipeline);
  const crowd = createCrowd(pipeline);
  const boards = createBoards(pipeline, options);
  const flags = createFlags(pipeline);
  root.add(court.mesh, structure.group, goals.group, landscape.group, palms.group, boats.group, crowd.group, boards.group, flags.group);
  const animated = [goals, landscape, palms, boats, crowd, boards, flags];
  for (const part of animated) part.update(0, 0);

  // lighting environment captured from inside the building, without what moves or is redrawn in the
  // planar reflection
  for (const pre of pipeline.prePasses) pre(pipeline.renderer, 0);
  rig.captureEnvironment([goals.group, crowd.group]);

  return {
    anchors: ANCHORS,
    /** Direction towards the sun (unit vector). */
    sun: SUN_DIR.clone(),
    tier,
    /** Resolves when the board font is loaded and drawn (the venue is usable before). */
    ready: boards.ready,
    /** @param {number} dt seconds @param {number} time seconds since the start (drives every loop) */
    update(dt, time) {
      rig.update(time);
      for (const part of animated) part.update(dt, time);
    },
    /** @param {number} level crowd agitation 0..1 */
    setCrowd(level) { crowd.setLevel(level); },
    /** The net of the goal at x = side * 20 bulges at (x, y, z) along (vx, vy, vz) and settles. */
    netImpact(side, x, y, z, vx, vy, vz) { goals.impact(side, x, y, z, vx, vy, vz); },
    /** @param {Float32Array} data [x, z, radius, strength] per contact @param {number} count */
    setContacts(data, count) { court.setContacts(data, count); },
    /** Planar reflection strength 0..1 (uniform only; for a frame-time governor). */
    setReflection(amount) { court.setReflection(amount); },
    dispose() {
      scene.remove(root);
      for (const part of [court, structure, goals, landscape, palms, boats, crowd, boards, flags]) part.dispose();
      playerLight.dispose();
      rig.dispose();
    },
  };
}
