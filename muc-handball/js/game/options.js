// Small helpers of main.js: the visitor's choice, constants, how loud the crowd gets.
import { EVT } from './sim/contracts.js';

export const RESULT_DELAY = 2.6; // seconds between the final signal and the result screen
export const CANVAS_STYLE = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none';
/** Resolves after the browser has painted once (or shortly after, in a tab that does not paint). */
export const nextFrame = () => new Promise((resolve) => {
  let done = false;
  const go = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(() => setTimeout(go, 0));
  setTimeout(go, 150);
});

/** A valid match choice from whatever was given. */
export function sanitizeChoice(c = {}) {
  return {
    mode: c.mode === 'penalties' ? 'penalties' : 'match',
    category: c.category === 'M' ? 'M' : 'F',
    difficulty: ['easy', 'normal', 'hard'].includes(c.difficulty) ? c.difficulty : 'easy',
    halfSeconds: Number(c.halfSeconds) > 0 ? Number(c.halfSeconds) : 120,
    demo: !!c.demo,
  };
}

/** The category the visitor chose last time (the menus store it): only used to preload the right bodies. */
export function rememberedCategory() {
  try {
    const raw = JSON.parse(localStorage.getItem('muc-hb-choice') || 'null');
    return raw && raw.category === 'M' ? 'M' : 'F';
  } catch (e) {
    return 'F';
  }
}

/** How much an event lifts the crowd, 0..1 (the level then decays by itself). */
export function crowdBump(e) {
  if (e.type === EVT.GOAL || e.type === EVT.FULL_TIME) return 1;
  if (e.type === EVT.SAVE || e.type === EVT.POST || e.type === EVT.BLOCK) return 0.7;
  if (e.type === EVT.RELEASE && e.kind === 'shot') return 0.35;
  return 0;
}
