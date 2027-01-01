// The few words the integration layer itself must be able to say over the game: a failure line
// over the menu ("the download failed, try again"), a way back out of a match that is loading, and
// the label of a replay. Plain DOM with inline styles in the colours of css/game.css, so that they
// show even when that stylesheet is late.
const FONT = "'Barlow Condensed', 'Arial Narrow', 'Roboto Condensed', sans-serif";
const NAVY = '#0a1b33';
const SUN = '#ffc93c';
const SAFE_TOP = 'max(env(safe-area-inset-top, 0px), 10px)';
const SAFE_BOTTOM = 'max(env(safe-area-inset-bottom, 0px), 8px)';
const SAFE_LEFT = 'max(env(safe-area-inset-left, 0px), 12px)';

function make(tag, css, attrs = {}) {
  const node = document.createElement(tag);
  node.style.cssText = css;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * @param {HTMLElement} container the game container (positioned)
 * @returns {{showMessage: function(string, number=): void, hideMessage: function(): void,
 *            showBack: function(string, function(): void): void, hideBack: function(): void,
 *            setTag: function(string): void, dispose: function(): void}}
 */
export function createNotice(container) {
  // Above the menus (z-index 30 in css/game.css): the line must be read over the main menu. At
  // the bottom, in the middle: the one place where the main menu has nothing to press.
  const message = make('div', `position:absolute;z-index:40;left:50%;bottom:${SAFE_BOTTOM};transform:translateX(-50%);display:none;box-sizing:border-box;width:max-content;max-width:min(52%,30em);padding:.5em 1em;background:${SUN};color:${NAVY};font:700 clamp(14px,1.6vmin + 8px,19px)/1.25 ${FONT};letter-spacing:.02em;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none`, { role: 'alert', class: 'mh-notice' });
  const back = make('button', `position:absolute;z-index:40;left:${SAFE_LEFT};top:${SAFE_TOP};display:none;box-sizing:border-box;min-width:7.5em;min-height:46px;padding:0 1.2em;border:0;background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 2px rgba(255,255,255,.55);color:#fff;font:700 clamp(14px,1.6vmin + 8px,19px) ${FONT};letter-spacing:.08em;text-transform:uppercase;cursor:pointer;touch-action:manipulation;pointer-events:auto`, { type: 'button', class: 'mh-notice-back' });
  // Under the menus, over the picture: the HUD is hidden while a replay plays.
  const tag = make('div', `position:absolute;z-index:12;left:${SAFE_LEFT};top:${SAFE_TOP};display:none;padding:.18em .8em .2em;background:${SUN};color:${NAVY};font:italic 800 clamp(13px,1.6vmin + 7px,19px)/1.2 ${FONT};letter-spacing:.09em;text-transform:uppercase;transform:skewX(-9deg);pointer-events:none`, { class: 'mh-notice-tag', 'aria-hidden': 'true' });
  container.append(tag, message, back);
  let timer = 0;
  let onBack = null;

  back.addEventListener('click', (e) => { e.preventDefault(); back.blur(); if (onBack) onBack(); });
  // The menus listen to the keys on window and would take Enter away from this button.
  back.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });

  function hideMessage() {
    clearTimeout(timer);
    timer = 0;
    message.style.display = 'none';
    message.textContent = '';
  }

  return {
    /** Shows one line over everything for `ms` milliseconds (announced to screen readers). */
    showMessage(text, ms = 14000) {
      hideMessage();
      if (!text) return;
      message.textContent = text;
      message.style.display = 'block';
      timer = setTimeout(hideMessage, ms);
    },
    hideMessage,
    /** Shows a button in the top left corner (a way out of a loading that lasts). */
    showBack(label, handler) {
      onBack = handler;
      if (back.textContent !== label) back.textContent = label;
      back.style.display = 'block';
    },
    hideBack() {
      onBack = null;
      back.style.display = 'none';
    },
    /** A label in the top left corner of the picture ('' removes it). */
    setTag(text) {
      if (tag.textContent !== (text || '')) tag.textContent = text || '';
      tag.style.display = text ? 'block' : 'none';
    },
    dispose() {
      hideMessage();
      onBack = null;
      message.remove();
      back.remove();
      tag.remove();
    },
  };
}
