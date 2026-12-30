// Small DOM helpers shared by the HUD, the menus and the controls.

const CSS_URL = new URL('../../../css/game.css', import.meta.url);

/**
 * Creates an element.
 * @param {string} tag
 * @param {string} [cls] class attribute
 * @param {string|Node|Array<string|Node>} [content] text or children
 * @param {Object<string, string>} [attrs]
 * @returns {HTMLElement}
 */
export function el(tag, cls, content, attrs) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (content !== undefined && content !== null) {
    const list = Array.isArray(content) ? content : [content];
    for (const c of list) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  if (attrs) for (const k of Object.keys(attrs)) node.setAttribute(k, attrs[k]);
  return node;
}

/** Inline SVG from a path description (icons are drawn here, no image file). */
export function icon(paths, viewBox = '0 0 24 24', cls = 'mh-icon') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of Array.isArray(paths) ? paths : [paths]) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/**
 * Makes sure css/game.css is loaded in the document, whatever page embeds the game.
 * A page may link it itself (recommended, avoids a flash): the sheet defines `--mh-css: 1`.
 */
export function ensureStyles() {
  if (typeof document === 'undefined') return;
  if (document.querySelector('link[data-mh-css]')) return;
  const probe = getComputedStyle(document.documentElement).getPropertyValue('--mh-css');
  if (probe && probe.trim() === '1') return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = CSS_URL.href;
  link.setAttribute('data-mh-css', '');
  document.head.append(link);
}

/**
 * Input device currently in use on this root: 'touch' | 'kbd' | 'pad'.
 * The controls write it (`setInputMode`); the HUD and the menus read it and listen to `mh-input`.
 * @param {HTMLElement} root
 */
export function getInputMode(root) {
  const m = root && root.dataset ? root.dataset.mhInput : '';
  if (m === 'touch' || m === 'kbd' || m === 'pad') return m;
  return defaultInputMode();
}

/** Best guess before any input: a coarse primary pointer means a touch device. */
export function defaultInputMode() {
  try {
    if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return 'touch';
  } catch (e) { /* old browsers */ }
  return 'kbd';
}

/** Records the device in use on the root and tells the listeners. */
export function setInputMode(root, mode) {
  if (!root || root.dataset.mhInput === mode) return;
  root.dataset.mhInput = mode;
  root.dispatchEvent(new CustomEvent('mh-input', { detail: { mode } }));
}

/** Reads a small JSON object from localStorage; never throws. */
export function loadPrefs(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...fallback };
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? { ...fallback, ...v } : { ...fallback };
  } catch (e) {
    return { ...fallback };
  }
}

/** Writes a small JSON object to localStorage; never throws. */
export function savePrefs(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
}

/** mm:ss */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
