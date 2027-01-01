// Phone comforts asked for from a user gesture: fullscreen, landscape lock, screen kept awake.
// Everything here is optional: a browser that lacks one of them (iOS Safari has no element
// fullscreen and no orientation lock) simply keeps the page as it is, without any message.

/**
 * @param {HTMLElement} container the element the game fills
 * @returns {{enter: function(): void, leave: function(): void, awake: function(boolean): void, dispose: function(): void}}
 */
export function createImmersive(container) {
  let sentinel = null;
  let wantAwake = false;
  let disposed = false;

  const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
  const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

  function lockLandscape() {
    try {
      const o = window.screen && window.screen.orientation;
      if (!o || typeof o.lock !== 'function') return;
      const p = o.lock('landscape');
      if (p && typeof p.catch === 'function') p.catch(() => {}); // not supported, or not allowed here
    } catch (e) { /* not supported */ }
  }

  /**
   * Fullscreen, then landscape: a phone held upright with its rotation locked turns the game by
   * itself (Android). Must be called inside a tap or a key press. Phones and tablets only: on a
   * desktop the game stays in its page, and Escape stays the pause key.
   */
  function enter() {
    if (disposed || !coarse()) return;
    try {
      if (fullscreenElement()) { lockLandscape(); return; }
      const request = container.requestFullscreen || container.webkitRequestFullscreen;
      if (typeof request !== 'function') return;
      const p = request.call(container, { navigationUI: 'hide' });
      if (p && typeof p.then === 'function') p.then(lockLandscape, () => {}); else lockLandscape();
    } catch (e) { /* refused: the rotate hint of the controls remains */ }
  }

  /** Gives the screen back (the visitor leaves the game). */
  function leave() {
    try {
      const o = window.screen && window.screen.orientation;
      if (o && typeof o.unlock === 'function') o.unlock();
    } catch (e) { /* nothing was locked */ }
    try {
      if (fullscreenElement() !== container) return;
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof exit !== 'function') return;
      const p = exit.call(document);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* already out */ }
  }

  function release() {
    const s = sentinel;
    sentinel = null;
    if (s) { try { const p = s.release(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* gone */ } }
  }

  function acquire() {
    if (disposed || !wantAwake || sentinel || document.hidden) return;
    let p = null;
    try { if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') p = navigator.wakeLock.request('screen'); } catch (e) { p = null; }
    if (!p || typeof p.then !== 'function') return;
    p.then((s) => {
      if (disposed || !wantAwake || sentinel) { try { s.release().catch(() => {}); } catch (e) { /* gone */ } return; }
      sentinel = s;
      if (s.addEventListener) s.addEventListener('release', () => { if (sentinel === s) sentinel = null; });
    }, () => {});
  }

  /** Keeps the screen on while a match is shown (a watched match or a replay needs no touch). */
  function awake(on) {
    wantAwake = !!on;
    if (wantAwake) acquire(); else release();
  }

  // The browser drops the wake lock when the tab is hidden: take it again when the visitor is back.
  const onVisibility = () => { if (!document.hidden) acquire(); };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    enter,
    leave,
    awake,
    dispose() {
      if (disposed) return;
      wantAwake = false;
      release();
      leave();
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
