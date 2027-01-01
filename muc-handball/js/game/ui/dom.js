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

// ---- the stylesheet ------------------------------------------------------------------------
// Without css/game.css the menus are plain boxes behind the canvas: a visitor would face a bare
// court with nothing to press. So the sheet is watched: while it is not applied (still loading,
// stalled, missing) a few emergency rules keep every screen visible and usable; a failed request
// is tried once more; and stylesReady() tells a host page how it ended.

const CSS_RETRY_MS = 1200;
const CSS_STALL_MS = 15000;
// Layout only, system fonts, the club's navy and yellow. Kept short on purpose: it is what a
// visitor sees for a moment on a slow line, or for the whole visit when the sheet never comes.
const FALLBACK_CSS = `
.mh-layer,.mh-rotate{position:absolute;inset:0;overflow:hidden;box-sizing:border-box;font:400 16px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;color:#fff;text-align:left;pointer-events:none}
.mh-layer *,.mh-rotate *{box-sizing:border-box}
.mh-layer.is-hidden,.mh-layer.is-covered{visibility:hidden}
.mh-icon{width:1.3em;height:1.3em;fill:currentColor;flex:none}
.mh-icon-line{fill:none;stroke:currentColor;stroke-width:2.4}
.mh-hud{z-index:10}.mh-controls{z-index:20}.mh-rotate{z-index:25;display:none}.mh-menus{z-index:30;display:none;overflow:auto;pointer-events:auto;padding:12px 16px;background:rgba(10,27,51,.94)}
.mh-menus.is-open{display:block}
.mh-menus-rot,.mh-art,.mh-help-dev,.mh-dev{display:none}
.mh-menus button{min-height:44px;margin:3px;padding:6px 14px;border:2px solid #fff;border-radius:4px;background:transparent;color:#fff;font:600 16px system-ui,sans-serif}
.mh-menus .mh-b-primary,.mh-menus .mh-seg-b.is-on,.mh-menus .mh-tab.is-on{background:#ffc93c;border-color:#ffc93c;color:#0a1b33}
.mh-menus .mh-b-join{background:#0a1b33;color:#fff}
.mh-cta{margin:10px 0;padding:12px;background:#ffc93c;color:#0a1b33}
.mh-title,.mh-res-h,.mh-cta-t,.mh-brand-t{margin:6px 0;font-size:1.5em;font-weight:800}
.mh-opt-l{display:block;margin-top:8px;font-weight:700}
.mh-load-bar{position:relative;height:10px;margin:8px 0;background:rgba(255,255,255,.2);overflow:hidden}
.mh-load-fill{position:absolute;inset:0;background:#ffc93c;transform:scaleX(0);transform-origin:left}
.mh-corner{position:absolute;left:10px;top:8px}
.mh-sb{display:flex;gap:6px;padding:4px 8px;background:#0a1b33;font-weight:700}
.mh-sb-team{display:flex;gap:6px}
.mh-pens,.mh-passive,.mh-prompt,.mh-user-status,.mh-ring,.mh-keys-row.is-off,.mh-keys.is-off,.mh-hud[data-input='touch'] .mh-keys{display:none}
.mh-hud.is-pens .mh-pens,.mh-passive.is-on,.mh-user-status.is-on,.mh-ring.is-on{display:flex}
.mh-prompt.is-on{display:block}
.mh-prompt{position:absolute;left:50%;top:8px;transform:translateX(-50%);padding:4px 10px;background:#ffc93c;color:#0a1b33;font-weight:700}
.mh-prompt-h{display:block;font-weight:400}
.mh-msgs{position:absolute;inset:0}
.mh-msg,.mh-goal,.mh-card,.mh-tip,.mh-user,.mh-power{position:absolute;left:50%;transform:translateX(-50%);padding:6px 12px;background:#0a1b33;opacity:0}
.mh-msg.is-on,.mh-goal.is-on,.mh-card.is-on,.mh-tip.is-on,.mh-user.is-on,.mh-power.is-on{opacity:1}
.mh-msg{top:56px;display:flex;gap:8px}.mh-msg-mark,.mh-msg-sub.is-empty,.mh-card-note.is-empty{display:none}
.mh-goal{top:20%;font-size:2em;font-weight:800}.mh-card{top:26%;text-align:center}
.mh-tip{left:auto;right:10px;top:60px;max-width:24%;transform:none}.mh-tip-i{display:none}
.mh-sb-half,.mh-user-role,.mh-steps-l{margin:0 .35em}
.mh-user{bottom:8px}.mh-power{bottom:48px;width:12em}
.mh-power-bar{position:relative;height:10px;background:rgba(255,255,255,.25)}
.mh-power-fill{position:absolute;inset:0;background:#ffc93c;clip-path:inset(0 calc((1 - var(--mh-f,0))*100%) 0 0)}
.mh-keys{position:absolute;right:10px;bottom:8px;padding:4px 8px;background:#0a1b33}
.mh-key{padding:0 6px;background:#fff;color:#0a1b33;border-radius:3px}
.mh-stick-zone{position:absolute;left:0;top:20%;bottom:0;width:46%;display:none;pointer-events:auto;touch-action:none}
.mh-controls.is-touch .mh-stick-zone{display:block}
.mh-stick{position:absolute;left:84px;top:calc(100% - 78px);width:120px;height:120px;margin:-60px 0 0 -60px;border:2px solid #fff;border-radius:50%}
.mh-stick-knob{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:#fff}
.mh-btns{display:none}.mh-controls.is-touch .mh-btns{display:block}
.mh-btn{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:50%;pointer-events:auto;touch-action:none;font-weight:800}
.mh-btn-b{right:14px;bottom:14px;width:84px;height:84px;background:#ffc93c;color:#0a1b33}
.mh-btn-a{right:108px;bottom:50px;width:70px;height:70px;background:#0b5cad;color:#fff}
.mh-btn-h{font-size:10px;font-weight:400}.mh-btn-face{display:none}
.mh-btn.is-off,.mh-controls[data-context='none'] .mh-btn,.mh-controls[data-context='none'] .mh-stick{visibility:hidden;pointer-events:none}
.mh-pause{position:absolute;top:8px;right:10px;width:44px;height:44px;padding:0;border:0;background:#0a1b33;color:#fff;pointer-events:auto}
.mh-skip{position:absolute;right:max(14px,env(safe-area-inset-right,0px));bottom:max(10px,env(safe-area-inset-bottom,0px));display:none;min-height:46px;padding:0 16px;border:0;background:#0a1b33;color:#fff;pointer-events:auto}
.mh-controls.can-skip .mh-skip{display:block}
@media (orientation:portrait) and (pointer:coarse),(orientation:portrait) and (max-width:540px){.mh-rotate{display:block;padding:30% 24px;text-align:center;background:#0a1b33;pointer-events:auto}.mh-rotate.is-covered{visibility:hidden}.mh-rotate-b{min-height:48px;margin-top:16px;padding:0 20px}}
`;

let stylesPromise = null;

/** True when the rules of css/game.css are applied to this document (the sheet defines `--mh-css: 1`). */
function stylesApplied() {
  const probe = getComputedStyle(document.documentElement).getPropertyValue('--mh-css');
  return !!probe && probe.trim() === '1';
}

/**
 * Makes sure css/game.css is loaded in the document, whatever page embeds the game, and watches
 * the request. A page may link the sheet itself (recommended, avoids a flash); when that link has
 * failed or has not arrived, the game still opens with its emergency rules.
 * @returns {Promise<boolean>} true once the sheet is applied; false when it could not be loaded
 *          (after one more attempt) or has stalled: the emergency rules then stay in place.
 */
export function ensureStyles() {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (stylesApplied()) {
    const left = document.querySelector('style[data-mh-css-fallback]');
    if (left) left.remove();
    return Promise.resolve(true);
  }
  if (stylesPromise && !stylesPromise.failed) return stylesPromise; // a failed attempt is made again at the next launch
  const promise = new Promise((resolve) => {
    let fallback = document.querySelector('style[data-mh-css-fallback]');
    if (!fallback) {
      fallback = document.createElement('style');
      fallback.setAttribute('data-mh-css-fallback', '');
      fallback.textContent = FALLBACK_CSS;
      document.head.append(fallback);
    }
    // A link written by the page: without its rules by now it is late or broken, and a broken one
    // tells nobody. It is left alone and doubled by a request of our own, which the browser
    // serves from the same download when the first is only late.
    const pages = document.querySelector('link[data-mh-css]:not([data-mh-css="ui"])');
    let settled = false;
    let stall = 0;
    const finish = (ok) => {
      if (ok) fallback.remove(); // also after a "stalled" verdict, when the sheet arrives at last
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      if (!ok) {
        promise.failed = true;
        console.warn('[game] css/game.css is not applied: the interface keeps its emergency styles');
      }
      resolve(ok);
    };
    const request = (attempt) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      const url = new URL(CSS_URL.href);
      if (attempt > 0) url.searchParams.set('essai', String(attempt));
      link.href = url.href;
      link.setAttribute('data-mh-css', 'ui');
      const failed = () => {
        link.remove();
        if (settled) return;
        if (attempt === 0) setTimeout(() => request(1), CSS_RETRY_MS); else finish(false);
      };
      link.addEventListener('load', () => {
        if (pages && pages.isConnected && pages.sheet) link.remove(); // the page's own link made it: one copy is enough
        // "Loaded" is not "applied": a server may answer a missing file with a page of its own.
        if (stylesApplied()) finish(true); else failed();
      });
      link.addEventListener('error', failed);
      document.head.append(link);
    };
    stall = setTimeout(() => finish(false), CSS_STALL_MS);
    request(0);
  });
  stylesPromise = promise;
  return promise;
}

/**
 * How the stylesheet ended, for a host page that prefers to wait: same promise as ensureStyles().
 * @returns {Promise<boolean>}
 */
export function stylesReady() {
  return ensureStyles();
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
