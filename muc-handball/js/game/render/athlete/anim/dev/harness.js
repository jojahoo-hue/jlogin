// Test harness (Node only): athletes on stand-in bodies, driven by the scripted demos or by a real
// match of the simulation. Shared by tests/anim.*.test.mjs and the development scripts.
import { createNodeBodyFactory, loadLibrarySync } from './node-body.js';
import { wrapBody } from '../athlete.js';
import { makeDevDemo } from './demos.js';
import { makeRoster } from '../../../../sim/contracts.js';

let library = null;
const factories = {};

/** A vector stand-in for headPosition / footPositions. */
export const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } });

/**
 * @param {object} entry roster entry (id, height, hand, role, ...)
 * @param {'F'|'M'} category
 */
export function makeAthlete(entry, category = 'F') {
  if (!library) library = loadLibrarySync();
  const f = factories[category] || (factories[category] = createNodeBodyFactory(category));
  return wrapBody(f(entry), library, entry);
}

/**
 * Runs one loop of a scripted demo at 60 Hz and calls onFrame(frame) after each update.
 * @param {string} name demo name (sim/demo.js, or one of dev/demos.js)
 * @param {{category?: 'F'|'M', hand?: 'R'|'L', dt?: number, id?: number}} opts (id: the player, it seeds the variants)
 * @param {(f: {t: number, i: number, player: object, ball: object, athlete: object, anim: object, dt: number}) => void} onFrame
 */
export function runDemo(name, opts, onFrame) {
  const category = opts.category === 'M' ? 'M' : 'F';
  const hand = opts.hand === 'L' ? 'L' : 'R';
  const dt = opts.dt || 1 / 60;
  const demo = makeDevDemo(name, { category, hand });
  const height = category === 'M' ? 1.88 : 1.75;
  const athlete = makeAthlete({ ...makeRoster(category, 1)[3], id: opts.id ?? 4, height, hand }, category);
  const frame = { t: 0, i: 0, player: null, ball: null, athlete, anim: athlete.anim, dt };
  const n = Math.round(demo.duration / dt) - 2;
  for (let i = 0; i < n; i++) {
    const s = demo.step(dt);
    athlete.update(s.player, s.ball, dt);
    frame.t = s.t; frame.i = i; frame.player = s.player; frame.ball = s.ball;
    if (onFrame) onFrame(frame);
  }
  return athlete;
}
