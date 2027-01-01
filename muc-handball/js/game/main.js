// The game: assembles the simulation, the rendered world, the camera director, the replays, the
// HUD, the menus, the controls and the audio into something a visitor can play.
//
//   const game = await launchGame(container, { club: CLUB, onExit, onJoin });
//   game.destroy();
//
// Flow: loading -> main menu -> (loading) -> intro -> match or 7 m -> result -> onJoin(result).
// The loop is a fixed-step simulation (60 Hz) shown interpolated between its two latest ticks.
import { detectQuality } from './render/pipeline.js';
import { createHud, createMenus, createControls, createAudio, STRINGS } from './ui/index.js';
import { EVT, PHASE, QUALITY, makeRoster } from './sim/contracts.js';
import { createWorld, describeError } from './world.js';
import { createDirector, chooseReplayCamera, broadcastView, resultStar } from './camera.js';
import { createTape, createReplayClock, replayShots } from './replay.js';
import { createSession, DT } from './session.js';
import { createStepper, createGovernor } from './timing.js';
import { installDebug } from './debug.js';
import { promptSnapshot } from './snapshots.js';
import { createImmersive } from './immersive.js';
import { createNotice } from './notice.js';
import { RESULT_DELAY, CANVAS_STYLE, LOAD_STALL_MS, NOTICE, nextFrame, sanitizeChoice, rememberedCategory, meteredConnection, crowdBump } from './options.js';

/**
 * Starts the game inside `container` (a positioned, sized element that the game fills).
 * @param {HTMLElement} container
 * @param {object} [options]
 * @param {object} [options.club] CLUB of js/config.js (gameTeams, kits, boardMessages)
 * @param {function(): void} [options.onExit] the visitor leaves the game
 * @param {function(object): void} [options.onJoin] the call to action of the result screen
 * @param {boolean|object} [options.autostart] skip the main menu; an object gives the choice
 *        { mode, category, difficulty, halfSeconds, demo }
 * @param {'low'|'medium'|'high'|'ultra'} [options.quality] forces a tier (default: the visitor's setting, else detection)
 * @param {object} [options.debug] development switches of dev/game.html: { seed, t, freeze, cam, athletes, bot, governor, intro, touch, rcam }
 * @returns {Promise<{destroy: function(): void}>} resolves when the first screen is drawn
 */
export async function launchGame(container, options = {}) {
  if (!container || !container.appendChild) throw new Error('launchGame: a container element is required');
  const club = options.club || {};
  const debug = options.debug || {};
  const teams = Array.isArray(club.gameTeams) && club.gameTeams.length === 2 ? club.gameTeams : [{ name: 'MUC Handball', short: 'MUC' }, { name: 'Visiteurs', short: 'VIS' }];
  const baseSeed = Number.isFinite(debug.seed) ? debug.seed | 0 : 1 + Math.floor(Math.random() * 9000);
  const frozen = !!debug.freeze;

  const G = {
    state: 'boot', // boot | menu | loading | intro | play | replay | result
    stateTime: 0,
    paused: false, blocked: false, hidden: typeof document !== 'undefined' && document.hidden, lost: false,
    destroyed: false,
    world: null, director: null, session: null, tape: null, replay: null, preview: null,
    choice: sanitizeChoice(typeof options.autostart === 'object' ? options.autostart : {}),
    matches: 0, token: 0, crowd: 0.3, crowdBump: 0,
    inputOverride: null, cameraOverride: null, bot: null,
    dirty: true, ready: false, raf: 0, lastNow: 0, frames: 0, resultShown: false, penaltyRole: '', shown: null, introLive: false,
    lookName: 'court', scorer: -1, resultFrame: undefined, resultStar: -1, idle: true, lastSeat: '',
    rebuilding: false, rebuildAgain: false, wantQuality: '', pendingStart: null, load: null, touched: false, preloadCategory: '',
  };

  // ---- DOM ------------------------------------------------------------------------------------
  const previousPosition = container.style.position;
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const previousBackground = container.style.background;
  container.style.background = '#0a1b33';
  let canvas = null;
  function makeCanvas() {
    const c = document.createElement('canvas');
    c.className = 'mh-canvas';
    c.style.cssText = CANVAS_STYLE;
    c.setAttribute('aria-hidden', 'true');
    container.prepend(c);
    c.addEventListener('webglcontextlost', onContextLost);
    return c;
  }

  // ---- UI -------------------------------------------------------------------------------------
  const menus = createMenus(container, {
    // "Jouer" is the visitor's gesture: the moment a phone may go fullscreen and turn to landscape.
    onStart: (o) => { if (G.state === 'menu') { immersive.enter(); startMatch(sanitizeChoice(o)); } },
    onResume: () => setPaused(false),
    onRestart: () => { if (G.session || G.state === 'result') { immersive.enter(); menus.hide(); startMatch(G.choice); } },
    onQuit: () => { if (typeof options.onExit === 'function') { immersive.leave(); options.onExit(); } else if (G.state !== 'menu') toMenu(); },
    onMenu: () => toMenu(),
    onJoin: (result) => { immersive.leave(); if (typeof options.onJoin === 'function') options.onJoin(result); else console.info('[game] onJoin', result && result.score); },
    onSettings: (s) => applySettings(s),
  });
  const settings = menus.getSettings();
  const audio = createAudio();
  audio.setMuted(!settings.sound);
  const immersive = createImmersive(container);
  const notice = createNotice(container);
  let hud = null;
  let controls = null;
  /** Label of a loading step: a key of STRINGS.loading.steps when the UI has it, its generic label otherwise. */
  const step = (key) => (STRINGS.loading.steps && STRINGS.loading.steps[key] ? key : STRINGS.loading.default);
  const words = (key) => (STRINGS.notice && STRINGS.notice[key]) || NOTICE[key];
  menus.showLoading(0.04, step('venue'));

  const governor = createGovernor({
    apply: (s) => {
      if (!G.world) return;
      G.world.pipeline.setRenderScale(s.scale);
      G.world.venue.setReflection(s.reflection);
      G.dirty = true;
    },
  });
  const stepper = createStepper(DT, 4);

  function resolveQuality(wanted) {
    if (QUALITY.includes(options.quality)) return options.quality;
    if (QUALITY.includes(wanted)) return wanted;
    return detectQuality();
  }

  // ---- size, visibility, pause ----------------------------------------------------------------
  function resize() {
    if (G.destroyed || !G.world) return;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    G.world.setSize(w, h, window.devicePixelRatio || 1);
    G.director.setViewport(w, h);
    G.resultFrame = undefined; // the result screen is laid out again
    G.dirty = true;
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (observer) observer.observe(container);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  const inMatch = () => G.state === 'intro' || G.state === 'play' || G.state === 'replay';

  function setPaused(on) {
    if (G.paused === on) return;
    G.paused = on;
    if (on) audio.suspend(); else { audio.resume(); G.lastNow = 0; stepper.reset(); }
  }
  function pauseWithMenu() {
    if (!inMatch() || G.paused || menus.isOpen()) return;
    setPaused(true);
    menus.showPause();
  }
  function onVisibility() {
    G.hidden = document.hidden;
    if (G.hidden && !debug.bot && !G.choice.demo) pauseWithMenu();
    if (!G.hidden) { G.lastNow = 0; stepper.reset(); }
  }
  document.addEventListener('visibilitychange', onVisibility);

  // ---- world ----------------------------------------------------------------------------------
  async function buildWorld(quality) {
    canvas = makeCanvas();
    const world = await createWorld({ canvas, quality, club });
    if (G.destroyed) { world.dispose(); return null; }
    G.world = world;
    G.director = createDirector({ camera: world.pipeline.camera, anchors: world.venue.anchors, sun: world.venue.sun });
    governor.reset();
    resize();
    // The boards wait for their font and repaint by themselves when it comes: a font that stalls
    // must not keep the game on its loading screen.
    await Promise.race([world.venue.ready, new Promise((r) => { setTimeout(r, 2500); })]).catch((e) => console.warn('[game] venue', describeError(e)));
    return world;
  }

  function dropWorld() {
    if (canvas) canvas.removeEventListener('webglcontextlost', onContextLost);
    if (G.world) G.world.dispose();
    G.world = null;
    if (canvas) canvas.remove();
    canvas = null;
  }

  const contextGone = (world) => { try { return world.pipeline.renderer.getContext().isContextLost(); } catch (e) { return true; } };

  /**
   * A lost WebGL context or a new quality tier: build everything again on a fresh canvas. One
   * rebuild runs at a time. Whatever happens meanwhile (another quality choice, the context lost
   * again, the visitor asking for the menu or for a new match) is remembered and served when the
   * world is back: the rebuild never depends on the match flow, and G.lost always ends false.
   * @param {string} [quality] the tier wanted; omitted: the tier wanted so far
   */
  async function rebuildWorld(quality) {
    if (quality) G.wantQuality = quality;
    G.lost = true;
    if (G.rebuilding) { G.rebuildAgain = true; return; }
    G.rebuilding = true;
    if (G.state === 'loading' && !G.pendingStart) {
      // The match being loaded starts again on the new world (same match: same seed).
      G.pendingStart = G.choice;
      G.matches = Math.max(0, G.matches - 1);
    }
    G.token++; // whatever the old world was loading is void
    endLoadWatch();
    let failures = 0;
    let rounds = 0;
    let world = null;
    for (;;) {
      G.rebuildAgain = false;
      dropWorld();
      const wanted = G.wantQuality || resolveQuality();
      try {
        world = await buildWorld(wanted);
        if (!world || G.destroyed) { G.rebuilding = false; return; }
        const s = G.session;
        if (s && !G.rebuildAgain) await world.loadAthletes({ category: s.options.category, roster: s.roster, key: s.rosterKey, prefer: debug.athletes });
        if (!G.destroyed && !G.rebuildAgain) await world.precompile();
        if (G.destroyed) { G.rebuilding = false; return; }
        // A second loss of the context, or another tier chosen, while this world was being built.
        if ((G.rebuildAgain || contextGone(world) || wanted !== G.wantQuality) && ++rounds < 6) continue;
        if (contextGone(world)) throw new Error('the WebGL context keeps being lost');
        break;
      } catch (e) {
        if (G.destroyed) { G.rebuilding = false; return; }
        if (++failures > 2) {
          G.rebuilding = false;
          console.error('[game] the 3D scene could not be rebuilt', e);
          if (typeof options.onExit === 'function') { immersive.leave(); options.onExit(); }
          return;
        }
        await new Promise((r) => { setTimeout(r, 700 * failures); });
        if (G.destroyed) { G.rebuilding = false; return; }
      }
    }
    G.rebuilding = false;
    G.lost = false;
    if (G.pendingStart) {
      const choice = G.pendingStart;
      G.pendingStart = null;
      startMatch(choice);
      return;
    }
    if (G.state === 'loading' || G.state === 'boot') { toMenu(); return; }
    if (G.session) {
      // The match goes on where it was; a replay in progress is dropped with its tape.
      G.tape = createTape({ poseSize: world.poseSize });
      if (world.athletes.length === 14) world.setCastVisible(true);
      if (G.replay) endReplay();
      world.present(G.session.latest, 0);
    }
    syncCloseUps();
    enterCamera(true);
    G.dirty = true;
    if (!G.session && G.state === 'menu') preload();
  }

  function onContextLost(event) {
    event.preventDefault();
    if (G.destroyed || !G.world) return;
    if (G.rebuilding) { G.rebuildAgain = true; return; } // the world being built has lost its context too
    if (G.lost) return;
    G.lost = true;
    setTimeout(() => { if (!G.destroyed) rebuildWorld(); }, 350);
  }

  function applySettings(s) {
    audio.setMuted(!s.sound);
    if (!G.world && !G.rebuilding) return;
    const quality = resolveQuality(s.quality === 'auto' ? undefined : s.quality);
    if (quality !== G.wantQuality) rebuildWorld(quality);
  }

  // ---- cameras --------------------------------------------------------------------------------
  /** Puts the director in the mode the current state calls for. */
  function enterCamera(cut) {
    const d = G.director;
    if (!d) return;
    if (G.cameraOverride) { d.setMode('fixed', G.cameraOverride); return; }
    const s = G.session;
    if (G.state === 'intro') d.setMode('intro');
    else if (G.state === 'result') d.setMode('result');
    else if (G.state === 'replay' && G.replay) d.setMode('replay', { at: G.replay.camera });
    else if (s && (G.state === 'play')) {
      if (s.options.mode === 'penalties') {
        const pen = s.latest.match.penalties;
        const role = pen && pen.userRole === 'keeper' ? 'keeper' : 'shooter';
        G.penaltyRole = role;
        d.setMode('penalty', { role, side: s.turned ? -1 : 1 });
      } else d.setMode('broadcast');
    } else d.setMode('menu');
    if (cut) d.cut();
  }

  /**
   * Where the result screen leaves room for a player: the band left of its invitation card, as a
   * position across the picture (-1 left edge, 1 right edge). null when the screen is not laid out
   * in two columns (narrow window: it covers everything) or cannot be measured.
   */
  function measureResultFrame() {
    const card = container.querySelector('.mh-res-right');
    if (!card) return null;
    const box = container.getBoundingClientRect();
    const r = card.getBoundingClientRect();
    if (!(box.width > 0) || !(r.width > 0)) return null;
    const left = (r.left - box.left) / box.width;
    if (left < 0.3 || left > 0.8) return null;
    return { x: 2 * (left - 0.07) - 1 };
  }

  function cameraView() {
    const s = G.session;
    if (!s) return {};
    const snap = G.shown || s.latest;
    const m = snap.match;
    const view = broadcastView(snap, G.scorer);
    if (G.state === 'result') {
      // The team that won has the picture (the home team after a draw).
      const first = m.score[1] > m.score[0] ? 8 : 1;
      let x = 0;
      let z = 0;
      for (let i = first; i < first + 6; i++) { x += snap.players[i].x; z += snap.players[i].z; }
      view.subject = { x: x / 6, y: 1.2, z: z / 6 };
      view.players = snap.players;
      // The result screen is up: one of the winners is shown in the room it leaves, beside the card.
      if (G.resultShown && !G.cameraOverride) {
        if (G.resultFrame === undefined && G.stateTime >= RESULT_DELAY + 0.25) {
          G.resultFrame = measureResultFrame();
          if (G.resultStar < 0) G.resultStar = resultStar(snap.players, first);
        }
        if (G.resultFrame && G.resultStar >= 0) { view.frame = G.resultFrame; view.star = snap.players[G.resultStar]; }
      }
    }
    return view;
  }

  /** Close-up states (intro cuts, replays, result scene, 7 m views) show the finest bodies near the lens. */
  function syncCloseUps() {
    if (!G.world) return;
    const s = G.session;
    const close = !!s && ((G.state === 'intro' && !G.introLive) || G.state === 'replay' || G.state === 'result' || (G.state === 'play' && s.options.mode === 'penalties'));
    G.world.setCloseUps(close);
    // Close-ups are another workload than open play: the governor keeps what it learned of each,
    // and changes the resolution on this cut, where it is not seen.
    governor.setKind(close ? 'close' : 'play');
  }

  /**
   * True when nobody reads the picture: it has just cut, the ball is dead and the visitor has nothing
   * to aim, or the result card covers the scene. The governor looks for its level then (timing.js).
   */
  function quietMoment() {
    if (G.director && G.director.sinceCut < 0.3) return true;
    if (G.state === 'result') return G.resultShown;
    const s = G.session;
    if (!s || G.state === 'replay' || (G.state === 'intro' && !G.introLive)) return false;
    return s.latest.match.phase !== PHASE.PLAY && (s.options.mode !== 'penalties' || G.idle);
  }

  // ---- match ----------------------------------------------------------------------------------
  /**
   * Loads the bodies of the next match while the visitor reads the menu: the team chosen in the
   * menu (it follows a change of team at once). On a first visit this is a guess: it is not made
   * on a connection that the browser reports as metered or slow.
   */
  function preload() {
    if (!G.world || G.lost || G.session || G.state !== 'menu' || debug.preload === false) return;
    if (G.matches === 0 && !G.touched && meteredConnection()) return;
    const category = G.matches > 0 && !G.touched ? G.choice.category : rememberedCategory(menus);
    if (G.preloadCategory && G.preloadCategory !== category) G.world.abandonLoading(); // the other team's bodies are not waited for
    G.preloadCategory = category;
    const seed = baseSeed + G.matches;
    const token = G.token;
    G.world.loadAthletes({ category, roster: makeRoster(category, seed), key: `${category}:${seed}`, prefer: debug.athletes })
      .then(() => {
        if (token !== G.token || G.destroyed || G.state !== 'menu' || !G.world || G.lost || G.world.athleteKey.indexOf(`${category}:${seed}|`) !== 0) return;
        // The teams wait at their throw-off places behind the menu.
        G.preview = createSession({ ...G.choice, category, seed, teams, demo: true }).latest;
        G.world.setCastVisible(true);
        return G.world.precompile();
      })
      .catch((e) => console.warn('[game] preload:', describeError(e)));
  }

  /** A tap in the main menu: the team shown as chosen is now the visitor's own choice. */
  function onMenuClick(e) {
    if (G.state !== 'menu' || G.destroyed) return;
    if (e && e.target && e.target.closest && e.target.closest('.mh-notice-back')) return; // "Retour" itself: the visitor has just stopped the downloads
    G.touched = true;
    setTimeout(() => { if (G.state === 'menu' && !G.destroyed && rememberedCategory(menus) !== G.preloadCategory) { G.preview = null; if (G.world) G.world.setCastVisible(false); preload(); } }, 0);
  }
  container.addEventListener('click', onMenuClick);

  // ---- a match that is loading: signs of life, a way back, a limit ------------------------------
  function endLoadWatch() {
    const w = G.load;
    G.load = null;
    notice.hideBack();
    if (!w) return;
    clearInterval(w.timer);
    if (w.observer) { try { w.observer.disconnect(); } catch (e) { /* gone */ } }
  }

  const stallMs = debug.stall > 0 ? debug.stall : LOAD_STALL_MS;
  function beginLoadWatch(token) {
    endLoadWatch();
    const now = performance.now();
    const w = { token, start: now, last: now, tick: now, shown: 0.1, timer: 0, observer: null };
    // Every file that arrives is a sign of life, whatever the loaders report themselves.
    try {
      w.observer = new PerformanceObserver(() => { w.last = performance.now(); });
      w.observer.observe({ type: 'resource' });
    } catch (e) { w.observer = null; }
    w.timer = setInterval(() => {
      if (G.load !== w) return;
      if (token !== G.token || G.state !== 'loading' || G.destroyed) { endLoadWatch(); return; }
      const t = performance.now();
      if (t - w.tick > 2000) w.last += t - w.tick; // the page slept (tab hidden, phone locked): not a stall
      w.tick = t;
      if (t - w.start > 1500) notice.showBack(words('back'), cancelLoading);
      // (the bar itself follows the bytes received, see startMatch: it says nothing that is not true)
      if (t - w.last > stallMs) failMatch(new Error(`nothing arrived for ${Math.round(stallMs / 1000)} s`), token);
    }, 250);
    G.load = w;
  }

  /**
   * The visitor's way out of a match that is loading ("Retour", Escape). The downloads stop there:
   * nothing more is fetched until the visitor touches the menu again (see onMenuClick) or plays.
   */
  function cancelLoading() {
    if (G.state !== 'loading' || !G.load || G.destroyed) return;
    if (G.world) G.world.abandonLoading();
    G.preloadCategory = '';
    toMenu({ preload: false });
  }
  function onLoadingKey(e) {
    if (e.key === 'Escape' && G.state === 'loading' && G.load) { e.preventDefault(); cancelLoading(); }
  }
  window.addEventListener('keydown', onLoadingKey);

  /** The match cannot start (a file is missing, the download stalled): back to the menu, and say so. */
  function failMatch(e, token = G.token) {
    if (token !== G.token || G.destroyed) return;
    console.error(`[game] the match could not start: ${describeError(e)}`);
    if (G.world) G.world.abandonLoading();
    toMenu({ preload: false });
    notice.showMessage(words('loadFailed'), 90000); // it stays until the visitor tries again
  }

  async function startMatch(choice) {
    if (G.destroyed || (!G.world && !G.lost)) return;
    const token = ++G.token;
    endLoadWatch();
    notice.hideMessage();
    notice.setTag('');
    G.choice = choice;
    G.state = 'loading';
    G.stateTime = 0;
    G.preview = null;
    G.session = G.shown = G.replay = null;
    G.resultShown = G.introLive = G.paused = false;
    G.scorer = -1;
    G.lastSeat = '';
    G.resultFrame = undefined;
    G.resultStar = -1;
    G.pendingStart = null;
    // Nothing of the match before (a replay cut short by "Recommencer") may leak into this one:
    // neither its depth of field, nor its captions and goal splash (their timers are wall-clock).
    if (G.world) { G.world.pipeline.setDepthOfField({ enabled: false }); G.world.setCloseUps(false); }
    if (hud && G.matches > 0) {
      if (typeof hud.clear === 'function') hud.clear();
      else { hud.dispose(); hud = createHud(container, { teams, kits: club.kits }); } // an older HUD: a new one
    }
    audio.unlock();
    audio.resume();
    menus.showLoading(0.1, step('teams'));
    if (hud) hud.setVisible(false);
    if (controls) { controls.setContext('none'); controls.setSkippable(false); }
    if (G.lost) { G.pendingStart = choice; return; } // the world is being rebuilt: it starts this match when it is back
    const seed = baseSeed + G.matches;
    G.matches++;
    let bot = null;
    if (debug.bot && !choice.demo) {
      try {
        const kit = await import('./sim/testkit.js');
        const maker = (choice.mode === 'penalties' ? kit.PENALTY_BOTS : kit.BOTS)[debug.bot];
        if (typeof maker === 'function') bot = maker(seed);
      } catch (e) { console.warn('[game] bot', e); }
    }
    if (token !== G.token || G.destroyed) return;
    const session = createSession({ ...choice, seed, teams }, { bot });
    if (hud && typeof hud.setCategory === 'function') hud.setCategory(session.options.category); // names of the positions
    beginLoadWatch(token);
    try {
      if (G.preloadCategory && G.preloadCategory !== session.options.category) G.world.abandonLoading();
      G.preloadCategory = session.options.category;
      await G.world.loadAthletes({
        category: session.options.category, roster: session.roster, key: session.rosterKey, prefer: debug.athletes,
        onProgress: (v) => {
          if (token !== G.token || G.state !== 'loading' || !G.load) return;
          G.load.last = performance.now(); // bytes or bodies: a sign of life
          G.load.shown = Math.max(G.load.shown, 0.1 + 0.75 * v);
          menus.showLoading(G.load.shown, step('teams'));
        },
      });
      if (token !== G.token || G.destroyed) return;
      G.world.setCastVisible(true);
      G.world.present(session.latest, 0, { markers: false });
      menus.showLoading(0.9, step('warmup'));
      await nextFrame();
      if (token !== G.token || G.destroyed) return;
      await G.world.precompile();
    } catch (e) {
      failMatch(e, token);
      return;
    }
    if (token !== G.token || G.destroyed) return;
    endLoadWatch();
    immersive.awake(true);
    G.session = session;
    G.shown = session.latest;
    G.tape = createTape({ poseSize: G.world.poseSize });
    stepper.reset();
    hud.setVisible(true);
    hud.update(promptSnapshot(session.latest));
    menus.hide();
    const skipIntro = session.options.mode === 'penalties' || debug.intro === false || debug.t > 0;
    G.state = skipIntro ? 'play' : 'intro';
    G.stateTime = 0;
    syncCloseUps();
    hud.setVisible(skipIntro);
    controls.setContext('none');
    controls.setSkippable(!skipIntro);
    enterCamera(true);
    if (debug.t > 0) fastForward(debug.t);
    G.lastNow = 0;
    G.dirty = true;
  }

  /** Simulates `seconds` at once: only the last few seconds are animated and recorded. */
  function fastForward(seconds) {
    const total = Math.round(seconds / DT);
    const shown = Math.min(total, 300);
    for (let i = 0; i < total - shown && !G.session.finished; i++) {
      const input = G.session.hasBot ? G.session.inputFromBot() : null;
      G.session.step(input);
      G.session.dropReplay();
    }
    hud.update(promptSnapshot(G.session.latest));
    G.world.present(G.session.latest, 0);
    enterCamera(true);
    for (let i = 0; i < shown; i++) advance(DT, true);
  }

  function toMenu(opts = {}) {
    G.token++;
    endLoadWatch();
    notice.hideMessage();
    notice.setTag('');
    immersive.awake(false);
    G.session = null;
    G.replay = null;
    G.shown = null;
    G.pendingStart = null;
    G.state = 'menu';
    G.stateTime = 0;
    G.paused = false;
    G.touched = false;
    audio.resume();
    if (hud) hud.setVisible(false);
    if (controls) { controls.setContext('none'); controls.setSkippable(false); }
    governor.setKind('menu'); // not measured: a search of the match that was left waits for the next one
    if (G.world) {
      G.world.setCloseUps(false);
      G.world.pipeline.setDepthOfField({ enabled: false });
      G.world.setCastVisible(false);
    }
    enterCamera(true);
    menus.showMain(G.matches > 0 ? { mode: G.choice.mode, category: G.choice.category, difficulty: G.choice.difficulty, halfSeconds: G.choice.halfSeconds } : undefined);
    if (opts.preload !== false) preload();
    G.dirty = true;
  }

  function handleEvents(events, snap) {
    for (const e of events) {
      hud.onEvent(e, snap);
      audio.onEvent(e, snap);
      if (e.type === EVT.NET) {
        G.world.venue.netImpact(e.side, e.x, e.y, e.z, e.vx, e.vy, e.vz);
        G.tape.mark(snap.time, e);
      } else if (e.type === EVT.GOAL) G.scorer = e.scorer;
      G.crowdBump = Math.max(G.crowdBump, crowdBump(e));
    }
  }

  function stepOnce(pad) {
    const s = G.session;
    let input = null;
    if (G.state === 'result') input = null; // the final signal has sounded: nobody plays any more
    else if (G.inputOverride) input = G.inputOverride.moveX !== undefined ? G.inputOverride : s.inputFromPad(G.inputOverride, G.director.basis());
    else if (s.hasBot) input = s.inputFromBot();
    else if (!s.demo && pad) input = s.inputFromPad(pad, G.director.basis());
    const events = s.step(input);
    if (events.length) handleEvents(events, s.latest);
  }

  function startReplay(r) {
    const range = G.tape.range();
    const from = Math.max(range.start + 0.02, r.releaseTime - 1.5);
    const to = Math.min(range.end, r.goalTime + 0.6);
    if (to - from < 0.9 || G.tape.count < 8) return false;
    const path = []; // where the ball goes: the seat is judged on everything it will have to follow
    for (let t = from; t <= to; t += 0.1) { const b = G.tape.ballAt(t); path.push({ x: b.x, y: b.y, z: b.z }); }
    const timing = { from, to, slowFrom: r.releaseTime - 0.3, speed: 0.75, slowSpeed: 0.34 };
    // The seat is judged on the pictures it will show from the first to the last (camera.js).
    const camera = chooseReplayCamera({
      anchors: G.world.venue.anchors, sun: G.world.venue.sun, side: r.side, shooter: r.shooter, players: r.players, shooterId: r.shooterId, variety: r.index + (debug.rcam | 0), path,
      shots: replayShots(r.track, timing), releaseTime: r.releaseTime, shooterHand: r.shooterHand,
      aspect: Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight), viewHeight: Math.max(1, container.clientHeight),
      previous: G.lastSeat, // two replays in a row are not filmed from the same place
    });
    G.lastSeat = camera.name;
    G.replay = { clock: createReplayClock(timing), camera, info: r };
    G.state = 'replay';
    G.stateTime = 0;
    syncCloseUps();
    notice.setTag(STRINGS.hud.replay || '');
    hud.setVisible(false);
    controls.setContext('none');
    controls.setSkippable(true);
    enterCamera(true);
    presentReplay(0); // its first picture is drawn in this very frame, not the live scene without its HUD
    return true;
  }

  /** Shows the replay `dt` seconds further: the tape, the net, the camera on the ball, the depth of field. */
  function presentReplay(dt) {
    const clock = G.replay.clock;
    const before = clock.advance(dt);
    for (const m of G.tape.marksBetween(before, clock.time)) {
      const e = m.event;
      if (e.type === EVT.NET) G.world.venue.netImpact(e.side, e.x, e.y, e.z, e.vx, e.vy, e.vz);
    }
    G.world.showTape(G.tape, clock.time, dt * clock.rate);
    const ball = G.tape.ballAt(clock.time);
    G.director.update(dt, { subject: ball, ball });
    G.world.pipeline.setDepthOfField({ enabled: true, focus: G.director.focusDistance, aperture: 0.3 });
  }

  function endReplay() {
    if (!G.replay) return;
    G.replay = null;
    G.state = 'play';
    G.stateTime = 0;
    syncCloseUps();
    notice.setTag('');
    G.world.pipeline.setDepthOfField({ enabled: false });
    hud.setVisible(true);
    controls.setSkippable(false);
    stepper.reset();
    if (G.session) { G.world.present(G.session.latest, 0); G.shown = G.session.latest; }
    enterCamera(true);
    G.director.update(0, cameraView()); // the live scene is never drawn from the replay's seat, not even once
  }

  function skip() {
    if (G.state === 'intro') G.director.skipIntro();
    else if (G.state === 'replay') endReplay();
  }

  // ---- one frame of game time -----------------------------------------------------------------
  /**
   * Advances everything by dt seconds. With `fixed`, exactly one simulation tick is run and shown
   * (deterministic stepping for the tests and the screenshots).
   */
  function advance(dt, fixed) {
    const world = G.world;
    const d = G.director;
    if (!world || !d || G.lost) return;
    G.stateTime += dt;
    G.frames++;
    const s = G.session;
    if (G.state === 'replay' && G.replay) {
      presentReplay(dt);
      if (G.replay.clock.done) endReplay();
    } else if (s && (G.state === 'intro' || G.state === 'play' || G.state === 'result')) {
      const running = G.state !== 'intro' || d.introOnCourt;
      if (G.state === 'intro' && running && !G.introLive) {
        G.introLive = true;
        syncCloseUps();
        hud.setVisible(true);
        controls.setSkippable(false);
      }
      let pad = null;
      if (running) {
        pad = controls.read();
        const n = fixed ? 1 : stepper.advance(dt);
        for (let i = 0; i < n; i++) stepOnce(G.state === 'result' ? null : pad);
      } else controls.read();
      const snap = running ? s.blend(fixed ? 1 : stepper.alpha()) : s.latest;
      G.shown = snap;
      world.present(snap, dt, { markers: G.state === 'play' || (G.state === 'intro' && running) });
      if (running) world.capture(G.tape, snap.time, snap.ball);
      const told = promptSnapshot(s.latest);
      hud.update(told);
      G.idle = told.user.context === 'none';
      if (G.state !== 'result') controls.setContext(running ? told.user.context : 'none');
      if (G.state === 'intro' && d.introDone) {
        G.state = 'play';
        G.introLive = false;
        syncCloseUps();
        hud.setVisible(true);
        controls.setSkippable(false);
        enterCamera(false);
      }
      if (G.state === 'play') {
        const pen = s.latest.match.penalties;
        if (pen && !G.cameraOverride) {
          const role = pen.userRole === 'keeper' ? 'keeper' : 'shooter';
          if (role !== G.penaltyRole && s.latest.match.phase === PHASE.RESTART) enterCamera(true);
        }
        const r = s.takeReplay();
        if (r && !startReplay(r)) s.dropReplay(r); // (not shown: it does not count for the spacing of the replays)
        if (s.finished && G.state === 'play') {
          G.state = 'result';
          G.stateTime = 0;
          syncCloseUps();
          controls.setContext('none');
          enterCamera(true);
        }
      }
      if (G.state === 'result' && !G.resultShown && G.stateTime >= RESULT_DELAY) {
        G.resultShown = true;
        menus.showResult(s.result());
      }
      // The crowd follows the game: louder near the goals and after the big moments.
      G.crowdBump = Math.max(0, G.crowdBump - dt * 0.22);
      const near = Math.max(0, (Math.abs(snap.ball.x) - 9) / 11);
      const level = Math.min(1, 0.28 + 0.3 * near + 0.6 * G.crowdBump);
      if (Math.abs(level - G.crowd) > 0.02) { G.crowd = level; world.venue.setCrowd(level); audio.setCrowd(level); }
      if (G.state !== 'replay') d.update(dt, cameraView());
    } else {
      if (G.preview && world.athletes.length === 14) world.present(G.preview, dt, { markers: false }); else world.idle(dt);
      d.update(dt, {});
    }
    if (d.look !== G.lookName) { G.lookName = d.look; world.pipeline.setLook(d.look); }
  }

  function draw(dt) {
    if (!G.world || G.lost) return;
    G.world.render(dt);
    G.dirty = false;
    if (!G.ready && G.state !== 'boot' && G.state !== 'loading') {
      G.ready = true;
      window.__ready = true;
    }
  }

  function frame(now) {
    if (G.destroyed) return;
    G.raf = requestAnimationFrame(frame);
    const raw = G.lastNow ? Math.max(0, (now - G.lastNow) / 1000) : 1 / 60;
    const dt = Math.min(0.25, raw);
    G.lastNow = now;
    if (G.hidden || G.lost || !G.world) return;
    // A phone held upright hides the match behind the rotate hint: the match waits. The menus stay alive.
    const still = G.paused || frozen || (G.blocked && (inMatch() || G.state === 'result'));
    if (still) {
      if (G.dirty && !G.lost) { if (G.director) G.director.update(0, cameraView()); draw(0); }
      return;
    }
    if (debug.governor !== false && (inMatch() || G.state === 'result')) governor.sample(raw, quietMoment());
    advance(dt, false);
    draw(dt);
  }

  // ---- boot -----------------------------------------------------------------------------------
  let detach = () => {};
  function destroy() {
    if (G.destroyed) return;
    G.destroyed = true;
    G.token++;
    cancelAnimationFrame(G.raf);
    if (observer) observer.disconnect();
    window.removeEventListener('resize', resize);
    window.removeEventListener('orientationchange', resize);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('keydown', onLoadingKey);
    container.removeEventListener('click', onMenuClick);
    endLoadWatch();
    detach();
    G.session = null;
    immersive.dispose();
    notice.dispose();
    if (controls) controls.dispose();
    if (hud) hud.dispose();
    menus.dispose();
    audio.dispose();
    try { dropWorld(); } catch (e) { console.warn('[game] dispose', e); }
    if (canvas) { canvas.remove(); canvas = null; }
    container.style.position = previousPosition;
    container.style.background = previousBackground;
  }

  try {
    await nextFrame(); // let the loading screen paint before the heavy work
    if (G.destroyed) return { destroy };
    G.wantQuality = resolveQuality(settings.quality === 'auto' ? undefined : settings.quality);
    const world = await buildWorld(G.wantQuality);
    if (!world) return { destroy };
    menus.showLoading(0.6, step('lights'));
    await nextFrame();
    await world.precompile();
    if (G.destroyed) return { destroy };
    hud = createHud(container, { teams, kits: club.kits });
    hud.setVisible(false);
    controls = createControls(container, { forceTouch: debug.touch === true });
    controls.onPause(pauseWithMenu);
    controls.onSkip(skip);
    controls.onBlocked((b) => { G.blocked = !!b; if (!b) { G.lastNow = 0; stepper.reset(); } });
    detach = installDebug(G, {
      advance, draw, enterCamera, skip, governor, frozen,
      startMatch: (c) => startMatch(sanitizeChoice(c)),
      toMenu,
    });
    G.raf = requestAnimationFrame(frame);
    if (options.autostart) {
      await startMatch(G.choice);
      if (debug.cam) window.__game.setCamera(debug.cam);
    } else toMenu();
    advance(0, false);
    draw(0);
  } catch (e) {
    destroy();
    throw e;
  }
  return { destroy };
}
