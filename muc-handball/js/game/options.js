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

/**
 * The category the visitor chose last time: only used to prepare the right bodies. Older menus have
 * no getChoice(); their stored choice is read instead.
 * @param {object} [menus] the menus of js/game/ui
 */
export function rememberedCategory(menus) {
  try {
    if (menus && typeof menus.getChoice === 'function') return menus.getChoice().category === 'M' ? 'M' : 'F';
    const raw = JSON.parse(localStorage.getItem('muc-hb-choice') || 'null');
    return raw && raw.category === 'M' ? 'M' : 'F';
  } catch (e) {
    return 'F';
  }
}

/** True when the browser says that bytes are dear or slow: nothing is then downloaded on a guess. */
export function meteredConnection() {
  try {
    const c = navigator.connection;
    return !!c && (c.saveData === true || /^(slow-2g|2g|3g)$/.test(String(c.effectiveType || '')));
  } catch (e) {
    return false;
  }
}

/** A match that is loading gives up after this long without a sign of life from the downloads. */
export const LOAD_STALL_MS = 45000;

/**
 * Words of the integration layer's own notices. The UI module owns every other string
 * (js/game/ui/strings.js): an entry of the same name under STRINGS.notice wins over these.
 */
export const NOTICE = Object.freeze({
  loadFailed: 'Le chargement a échoué. Vérifie ta connexion, puis réessaie.',
  back: 'Retour',
});

/** How much an event lifts the crowd, 0..1 (the level then decays by itself). */
export function crowdBump(e) {
  if (e.type === EVT.GOAL || e.type === EVT.FULL_TIME) return 1;
  if (e.type === EVT.SAVE || e.type === EVT.POST || e.type === EVT.BLOCK) return 0.7;
  if (e.type === EVT.RELEASE && e.kind === 'shot') return 0.35;
  return 0;
}
