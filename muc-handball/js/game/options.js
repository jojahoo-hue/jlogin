// Small helpers of main.js: the visitor's choice, constants.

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
