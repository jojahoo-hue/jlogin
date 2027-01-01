// Procedural audio of the match: everything is synthesised with WebAudio, there is no audio file.
// The module listens to the simulation's events and plays the hall: whistle, ball, post, net,
// shoes, the stand, the sea behind the open side.

import { EVT, PHASE } from '../sim/contracts.js';
import { KEEPER_TOUCH } from '../snapshots.js';
import { createEngine } from './engine.js';
import { createAmbience } from './ambience.js';
import { VOICES } from './voices.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const panOf = (x) => (Number.isFinite(x) ? clamp(x / 28, -0.65, 0.65) : 0);

/**
 * Creates the audio of the game. Nothing sounds, and no AudioContext exists, before the first user
 * gesture (browser autoplay rules): call `unlock()` from a click or key handler, or simply let the
 * module catch the first gesture on the page by itself.
 * @param {{context?: BaseAudioContext, autoUnlock?: boolean}} [opts] `context` runs the whole graph on
 *        a given context (an OfflineAudioContext in the tests); `autoUnlock: false` disables the
 *        module's own gesture listeners.
 * @returns {{unlock: function(): boolean, onEvent: function(object, object=): void,
 *            setCrowd: function(number): void, setMuted: function(boolean): void,
 *            suspend: function(): void, resume: function(): void, dispose: function(): void,
 *            play: function(string, object=, number=): void, state: function(): string}}
 */
export function createAudio(opts = {}) {
  const external = !!opts.context;
  let ctx = opts.context || null;
  let E = null;
  let ambience = null;
  let muted = false;
  let paused = false; // suspend() was called (game paused)
  // A portrait phone shows the rotate hint over a waiting game: the controls say so (`mh-blocked`).
  let blocked = typeof document !== 'undefined' && !opts.context && !!document.querySelector('.mh-root[data-mh-blocked]');
  let disposed = false;
  let crowd = 0.3;
  let activity = 0; // recent ball and body events: drives the shoe squeaks
  let timer = 0;
  let lastSqueak = 0;
  let listening = false;

  function build() {
    E = createEngine(ctx);
    ambience = createAmbience(E, opts.mix);
    ambience.setCrowd(crowd);
    E.master.gain.value = muted ? 0 : 1;
    if (!external) timer = setInterval(tick, 130);
  }

  const hidden = () => typeof document !== 'undefined' && document.hidden;

  function applyRunState() {
    if (!ctx || external || disposed) return;
    const shouldRun = !paused && !blocked && !hidden();
    if (shouldRun && ctx.state === 'suspended') ctx.resume().catch(() => {});
    else if (!shouldRun && ctx.state === 'running') ctx.suspend().catch(() => {});
  }

  /**
   * Starts the audio. Must run inside a user gesture the first time.
   * @returns {boolean} true when the audio exists
   */
  function unlock() {
    if (disposed) return false;
    if (!ctx) {
      const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      if (!AC) return false;
      // Creating a context before any gesture only earns a console warning: wait for one.
      const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
      if (ua && !ua.hasBeenActive) return false;
      try {
        ctx = new AC({ latencyHint: 'interactive' });
      } catch (e) {
        ctx = null;
        return false;
      }
      // A fresh context can start by itself a moment later: hold it to the wanted state.
      ctx.addEventListener('statechange', onState);
      build();
    }
    applyRunState();
    // Keep catching gestures until the context has really run once: a context that was created
    // while the game had to stay quiet (portrait, pause) may need a later gesture to start.
    if (ctx.state === 'running') stopListening();
    return true;
  }
  function onState() {
    if (!ctx || disposed) return;
    if (ctx.state === 'running') stopListening();
    applyRunState();
  }

  const onGesture = () => { unlock(); };
  function startListening() {
    if (listening || external || opts.autoUnlock === false || typeof window === 'undefined') return;
    listening = true;
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) window.addEventListener(type, onGesture, true);
  }
  function stopListening() {
    if (!listening) return;
    listening = false;
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) window.removeEventListener(type, onGesture, true);
  }
  const onVisibility = () => applyRunState();
  const onBlocked = (e) => { blocked = !!(e && e.detail && e.detail.blocked); applyRunState(); };
  if (!external && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('mh-blocked', onBlocked);
  }
  startListening();
  if (external) build();

  /** Shoes: the busier the play, the more they squeak. */
  function tick() {
    if (!E || ctx.state !== 'running') return;
    activity *= 0.9;
    if (activity < 0.06) return;
    const now = ctx.currentTime;
    if (now - lastSqueak > 0.25 && E.rand() < activity * 0.2) {
      lastSqueak = now;
      VOICES.squeak(E, now + 0.01, { level: 0.35 + E.rand() * 0.5, pan: E.rand() * 1.2 - 0.6 });
    }
  }

  /**
   * Plays one voice by name (dev sound board, tests).
   * @param {string} name whistle | bounce | post | net | catch | swish | squeak | land | contact | buzzer | uiTick | cheer | groan | applause
   * @param {object} [params]
   * @param {number} [when] seconds from now
   */
  function play(name, params = {}, when = 0) {
    if (!E) return;
    const t = ctx.currentTime + Math.max(0, when) + 0.005;
    if (name === 'cheer') ambience.cheer(t, params.amount);
    else if (name === 'groan') ambience.groan(t, params.amount);
    else if (name === 'applause') ambience.applause(t, params.amount, params.dur);
    else if (VOICES[name]) VOICES[name](E, t, params);
  }

  /**
   * Turns a simulation event into sound.
   * @param {object} e Event
   * @param {object} [s] Snapshot after the event (teams of the players involved)
   */
  function onEvent(e, s) {
    if (!E || !e || (!external && ctx.state !== 'running')) return;
    const t = ctx.currentTime + 0.005;
    const teamOf = (id) => (s && s.players && s.players[id] ? s.players[id].team : -1);
    const xOf = (id) => (s && s.players && s.players[id] ? s.players[id].x : NaN);
    const home = s && s.match && s.match.userTeam === 1 ? 1 : 0; // the stand supports the user's club
    const live = !s || !s.match || s.match.phase === PHASE.PLAY;
    switch (e.type) {
      case EVT.WHISTLE:
        VOICES.whistle(E, t, { kind: e.kind });
        break;
      case EVT.BOUNCE:
        VOICES.bounce(E, t, { speed: e.speed, pan: panOf(e.x) });
        if (live) activity = Math.max(activity, 0.7);
        break;
      case EVT.POST:
        VOICES.post(E, t, { speed: e.speed, pan: panOf(e.x) });
        ambience.groan(t + 0.12, 0.55);
        break;
      case EVT.NET:
        VOICES.net(E, t, { speed: Math.hypot(e.vx || 0, e.vy || 0, e.vz || 0), pan: panOf(e.x) });
        break;
      case EVT.CATCH:
        VOICES.catch(E, t, { hard: 0.35, pan: panOf(xOf(e.by)) });
        activity = Math.max(activity, 0.8);
        break;
      case EVT.RELEASE:
        VOICES.swish(E, t, { speed: e.kind === 'shot' ? e.speed : (e.speed || 10) * 0.55, pan: panOf(e.x) });
        activity = 1;
        if (e.kind === 'shot') ambience.cheer(t, 0.22);
        break;
      case KEEPER_TOUCH:
        // The ball on the goalkeeper's hands: the slap, and nothing from the stand, which does not
        // know yet whether the ball stays out (the session says so with the save event, or never).
        VOICES.catch(E, t, { hard: e.held ? 0.8 : 1.1, pan: panOf(e.x) });
        break;
      case EVT.SAVE:
        if (!e.touched) VOICES.catch(E, t, { hard: e.held ? 0.8 : 1.1, pan: panOf(e.x) }); // (its touch was not heard apart)
        if (teamOf(e.by) === home) { ambience.cheer(t + 0.08, 0.55); ambience.applause(t + 0.3, 0.4, 1.6); } else ambience.groan(t + 0.1, 0.7);
        break;
      case EVT.BLOCK:
        VOICES.catch(E, t, { hard: 0.9, pan: panOf(e.x) });
        if (teamOf(e.by) === home) ambience.cheer(t + 0.08, 0.4); else ambience.groan(t + 0.1, 0.45);
        break;
      case EVT.GOAL:
        if (e.team === home) { ambience.cheer(t + 0.05, 1); ambience.applause(t + 0.5, 0.9, 4.5); } else { ambience.groan(t + 0.05, 0.8); ambience.applause(t + 0.9, 0.18, 1.8); }
        break;
      case EVT.JUMP:
        if (E.rand() < 0.7) VOICES.squeak(E, t, { level: 0.8, pan: panOf(xOf(e.by)) });
        activity = 1;
        break;
      case EVT.LAND:
        VOICES.land(E, t, { pan: panOf(xOf(e.by)) });
        if (E.rand() < 0.5) VOICES.squeak(E, t + 0.05, { level: 0.6, pan: panOf(xOf(e.by)) });
        break;
      case EVT.FOUL:
        VOICES.contact(E, t, { pan: panOf(e.x) });
        ambience.groan(t + 0.15, 0.5);
        break;
      case EVT.STEAL:
      case EVT.INTERCEPT:
        VOICES.catch(E, t, { hard: 0.5, pan: panOf(xOf(e.by)) });
        if (teamOf(e.by) === home) ambience.cheer(t + 0.05, 0.4);
        activity = 1;
        break;
      case EVT.FUMBLE:
        VOICES.catch(E, t, { hard: 0.25, pan: panOf(xOf(e.by)) });
        break;
      case EVT.VIOLATION:
        ambience.groan(t + 0.2, e.team === home ? 0.4 : 0.25);
        break;
      case EVT.HALF_TIME:
        VOICES.buzzer(E, t, { dur: 0.9 });
        ambience.applause(t + 0.4, 0.6, 3.5);
        break;
      case EVT.FULL_TIME:
        VOICES.buzzer(E, t, { dur: 1.3 });
        ambience.applause(t + 0.5, 0.85, 6);
        ambience.cheer(t + 0.5, 0.6);
        break;
      case EVT.POSSESSION:
      case EVT.CONTROL:
        if (live) activity = Math.max(activity, 0.6);
        break;
      default:
        break;
    }
  }

  /** @param {number} level crowd agitation 0..1 */
  function setCrowd(level) {
    crowd = clamp(Number(level) || 0, 0, 1);
    if (ambience) ambience.setCrowd(crowd);
  }

  function setMuted(b) {
    muted = !!b;
    if (E) E.master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
  }

  /** Game paused: the hall goes quiet. */
  function suspend() { paused = true; applyRunState(); }
  function resume() { paused = false; applyRunState(); }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopListening();
    clearInterval(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') window.removeEventListener('mh-blocked', onBlocked);
    if (ctx && !external) ctx.removeEventListener('statechange', onState);
    if (ambience) ambience.stop();
    if (ctx && !external && ctx.state !== 'closed') ctx.close().catch(() => {});
    ctx = null; E = null; ambience = null;
  }

  return {
    unlock, onEvent, setCrowd, setMuted, suspend, resume, dispose, play,
    /** 'off' before the first gesture, then the AudioContext state. */
    state: () => (ctx ? ctx.state : 'off'),
  };
}
