// Public athlete API used by the game: a realistic body (BODY module) moved by real captured motion
// (MOTION module) under procedural control (ANIM module), driven by the simulation's snapshots.
//
//   const factory = await createAthleteFactory({ quality, category, kits });
//   const athlete = factory.create(rosterEntry);  scene.add(athlete.object3d);
//   athlete.update(playerSnap, ballSnap, dt);     // every rendered frame
import { createBodyFactory } from './body/index.js';
import { loadMotionLibrary } from './motion/library.js';
import { checkLibrary } from './anim/clips.js';
import { wrapBody, POSE_SIZE } from './anim/athlete.js';

/**
 * @param {object} o
 * @param {'low'|'medium'|'high'|'ultra'} [o.quality]
 * @param {'F'|'M'} [o.category]
 * @param {object[]} [o.kits] [kit0, kit1], see the body factory
 * @param {string|URL} [o.assetsBase] URL of assets/athletes/ (the motion library is read from ../motion/)
 * @param {function(number, number): void} [o.onProgress] (bytes received, bytes expected) of the body files, see the body factory
 * @param {AbortSignal} [o.signal] gives up the downloads of the bodies (the promise rejects with an 'AbortError')
 * @param {number} [o.stallMs] a body file is given up when no byte has arrived for this long
 * @returns {Promise<{create: Function, dispose: Function, poseSize: number}>}
 */
export async function createAthleteFactory({ quality = 'medium', category = 'F', kits, assetsBase, onProgress, signal, stallMs } = {}) {
  let motionBase;
  if (assetsBase) {
    const doc = typeof document !== 'undefined' && document.baseURI ? document.baseURI : import.meta.url;
    let base = new URL(String(assetsBase), doc);
    if (!base.pathname.endsWith('/')) base = new URL(`${base.pathname}/`, base);
    motionBase = new URL('../motion/', base);
  } else {
    motionBase = new URL('../../../../assets/motion/', import.meta.url);
  }
  const [bodies, library] = await Promise.all([
    createBodyFactory({ category, quality, kits, assetsBase, onProgress, signal, stallMs }),
    loadMotionLibrary(motionBase),
  ]);
  checkLibrary(library);
  const athletes = new Set();

  /**
   * Builds one athlete from a roster entry (makeRoster: id, role, number, height, hand, look).
   */
  function create(entry) {
    const body = bodies.create(entry);
    const athlete = wrapBody(body, library, entry);
    const dispose = athlete.dispose;
    athlete.dispose = () => { athletes.delete(athlete); dispose(); };
    athletes.add(athlete);
    return athlete;
  }

  return {
    create,
    poseSize: POSE_SIZE,
    library,
    bodies,
    dispose() {
      for (const a of [...athletes]) a.dispose();
      bodies.dispose();
    },
  };
}
