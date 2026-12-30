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
import { createWorld } from './world.js';
import { createDirector, chooseReplayCamera } from './camera.js';
import { createTape, createReplayClock } from './replay.js';
import { createSession, DT } from './session.js';
import { createStepper, createGovernor } from './timing.js';
import { installDebug } from './debug.js';
import { RESULT_DELAY, CANVAS_STYLE, nextFrame, sanitizeChoice, rememberedCategory } from './options.js';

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
    lookName: 'court', scorer: -1, scorerView: { x: 0, y: 1.1, z: 0, vx: 0, vy: 0, vz: 0, holder: -1 },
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
    onStart: (o) => { if (G.state === 'menu') startMatch(sanitizeChoice(o)); },
    onResume: () => setPaused(false),
    onRestart: () => { if (G.session || G.state === 'result') { menus.hide(); startMatch(G.choice); } },
    onQuit: () => { if (typeof options.onExit === 'function') options.onExit(); else if (G.state !== 'menu') toMenu(); },
    onMenu: () => toMenu(),
    onJoin: (result) => { if (typeof options.onJoin === 'function') options.onJoin(result); else console.info('[game] onJoin', result && result.score); },
    onSettings: (s) => applySettings(s),
  });
  const settings = menus.getSettings();
  const audio = createAudio();
  audio.setMuted(!settings.sound);
  let hud = null;
  let controls = null;
  const loadingLabel = STRINGS.loading.default;
  menus.showLoading(0.04, loadingLabel);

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
    await world.venue.ready;
    return world;
  }

  function dropWorld() {
    if (canvas) canvas.removeEventListener('webglcontextlost', onContextLost);
    if (G.world) G.world.dispose();
    G.world = null;
    if (canvas) canvas.remove();
    canvas = null;
  }

  /** A lost WebGL context or a new quality tier: build everything again on a fresh canvas. */
  async function rebuildWorld(quality, attempt = 0) {
    const token = ++G.token;
    const state = G.state;
    G.lost = true;
    dropWorld();
    try {
      const world = await buildWorld(quality);
      if (!world || token !== G.token) return;
      if (G.session) {
        await world.loadAthletes({ category: G.session.options.category, roster: G.session.roster, key: G.session.rosterKey, prefer: debug.athletes });
        if (token !== G.token || G.destroyed) return;
        G.tape = createTape({ poseSize: world.poseSize });
        world.setCastVisible(true);
        if (G.replay) endReplay();
      }
      await world.precompile();
      if (token !== G.token || G.destroyed) return;
      G.lost = false;
      G.state = state === 'replay' ? 'play' : state;
      enterCamera(true);
      if (G.session) world.present(G.session.latest, 0);
      G.dirty = true;
      if (!G.session && G.state === 'menu') preload();
    } catch (e) {
      if (attempt < 2 && !G.destroyed) {
        await new Promise((r) => { setTimeout(r, 700 * (attempt + 1)); });
        if (token === G.token && !G.destroyed) await rebuildWorld(quality, attempt + 1);
        return;
      }
      console.error('[game] the 3D scene could not be rebuilt', e);
      if (typeof options.onExit === 'function') options.onExit();
    }
  }

  function onContextLost(event) {
    event.preventDefault();
    if (G.destroyed || G.lost || !G.world) return;
    const quality = G.world.quality;
    G.lost = true;
    setTimeout(() => { if (!G.destroyed) rebuildWorld(quality); }, 350);
  }

  function applySettings(s) {
    audio.setMuted(!s.sound);
    if (!G.world || G.lost) return;
    const quality = resolveQuality(s.quality === 'auto' ? undefined : s.quality);
    if (quality !== G.world.quality) rebuildWorld(quality);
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

  function cameraView() {
    const s = G.session;
    if (!s) return {};
    const snap = G.shown || s.latest;
    const m = snap.match;
    const view = { ball: snap.ball, dir: m.possession >= 0 ? m.dir[m.possession] : 0 };
    if (m.phase === PHASE.GOAL && G.scorer >= 0) {
      // The ball lies in the net: the picture belongs to the scorer.
      const p = snap.players[G.scorer];
      G.scorerView.x = p.x; G.scorerView.z = p.z; G.scorerView.vx = p.vx; G.scorerView.vz = p.vz; G.scorerView.holder = p.id;
      view.ball = G.scorerView;
      view.dir = 0;
    }
    if (G.state === 'result') {
      let x = 0;
      let z = 0;
      for (let i = 1; i < 7; i++) { x += snap.players[i].x; z += snap.players[i].z; }
      view.subject = { x: x / 6, y: 1.2, z: z / 6 };
      view.players = snap.players;
    }
    return view;
  }

  // ---- match ----------------------------------------------------------------------------------
  /** Loads the bodies of the next match while the visitor reads the menu. */
  function preload() {
    if (!G.world || G.session || debug.preload === false) return;
    const category = rememberedCategory();
    const seed = baseSeed + G.matches;
    const token = G.token;
    G.world.loadAthletes({ category, roster: makeRoster(category, seed), key: `${category}:${seed}`, prefer: debug.athletes })
      .then(() => {
        if (token !== G.token || G.destroyed || G.state !== 'menu' || !G.world) return;
        // The teams wait at their throw-off places behind the menu.
        G.preview = createSession({ ...G.choice, category, seed, teams, demo: true }).latest;
        G.world.setCastVisible(true);
        return G.world.precompile();
      })
      .catch((e) => console.warn('[game] preload', e));
  }

  async function startMatch(choice) {
    if (G.destroyed || !G.world) return;
    const token = ++G.token;
    G.choice = choice;
    G.state = 'loading';
    G.stateTime = 0;
    G.preview = null;
    G.replay = null;
    G.resultShown = false;
    G.introLive = false;
    G.scorer = -1;
    G.paused = false;
    audio.unlock();
    audio.resume();
    menus.showLoading(0.1, loadingLabel);
    if (hud) hud.setVisible(false);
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
    try {
      await G.world.loadAthletes({
        category: session.options.category, roster: session.roster, key: session.rosterKey, prefer: debug.athletes,
        onProgress: (v) => { if (token === G.token && G.state === 'loading') menus.showLoading(0.1 + 0.75 * v, loadingLabel); },
      });
      if (token !== G.token || G.destroyed) return;
      G.world.setCastVisible(true);
      G.world.present(session.latest, 0, { markers: false });
      menus.showLoading(0.9, loadingLabel);
      await nextFrame();
      if (token !== G.token || G.destroyed) return;
      await G.world.precompile();
    } catch (e) {
      if (token !== G.token || G.destroyed) return;
      console.error('[game] the match could not start', e);
      toMenu();
      return;
    }
    if (token !== G.token || G.destroyed) return;
    G.session = session;
    G.shown = session.latest;
    G.tape = createTape({ poseSize: G.world.poseSize });
    stepper.reset();
    hud.setVisible(true);
    hud.update(session.latest);
    menus.hide();
    const skipIntro = session.options.mode === 'penalties' || debug.intro === false || debug.t > 0;
    G.state = skipIntro ? 'play' : 'intro';
    G.stateTime = 0;
    G.world.setCloseUps(!skipIntro);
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
    hud.update(G.session.latest);
    G.world.present(G.session.latest, 0);
    enterCamera(true);
    for (let i = 0; i < shown; i++) advance(DT, true);
  }

  function toMenu() {
    G.token++;
    G.session = null;
    G.replay = null;
    G.shown = null;
    G.state = 'menu';
    G.stateTime = 0;
    G.paused = false;
    audio.resume();
    if (hud) hud.setVisible(false);
    if (controls) { controls.setContext('none'); controls.setSkippable(false); }
    if (G.world) {
      G.world.setCloseUps(false);
      G.world.pipeline.setDepthOfField({ enabled: false });
      G.world.setCastVisible(false);
    }
    enterCamera(true);
    menus.showMain(G.matches > 0 ? { mode: G.choice.mode, category: G.choice.category, difficulty: G.choice.difficulty, halfSeconds: G.choice.halfSeconds } : undefined);
    preload();
    G.dirty = true;
  }

  function handleEvents(events, snap) {
    for (const e of events) {
      hud.onEvent(e, snap);
      audio.onEvent(e, snap);
      if (e.type === EVT.NET) {
        G.world.venue.netImpact(e.side, e.x, e.y, e.z, e.vx, e.vy, e.vz);
        G.tape.mark(snap.time, e);
      } else if (e.type === EVT.GOAL) { G.crowdBump = 1; G.scorer = e.scorer; }
      else if (e.type === EVT.SAVE || e.type === EVT.POST || e.type === EVT.BLOCK) G.crowdBump = Math.max(G.crowdBump, 0.7);
      else if (e.type === EVT.RELEASE && e.kind === 'shot') G.crowdBump = Math.max(G.crowdBump, 0.35);
      else if (e.type === EVT.FULL_TIME) G.crowdBump = 1;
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
    const to = Math.min(range.end, r.goalTime + 0.85);
    if (to - from < 0.9 || G.tape.count < 8) return false;
    const camera = chooseReplayCamera({
      anchors: G.world.venue.anchors, sun: G.world.venue.sun, side: r.side, shooter: r.shooter, players: r.players, shooterId: r.shooterId, variety: r.index + (debug.rcam | 0),
    });
    G.replay = { clock: createReplayClock({ from, to, slowFrom: r.releaseTime - 0.3, speed: 0.75, slowSpeed: 0.3 }), camera, info: r };
    G.state = 'replay';
    G.stateTime = 0;
    G.world.setCloseUps(true);
    hud.setVisible(false);
    controls.setContext('none');
    controls.setSkippable(true);
    enterCamera(true);
    return true;
  }

  function endReplay() {
    if (!G.replay) return;
    G.replay = null;
    G.state = 'play';
    G.stateTime = 0;
    G.world.setCloseUps(false);
    G.world.pipeline.setDepthOfField({ enabled: false });
    hud.setVisible(true);
    controls.setSkippable(false);
    stepper.reset();
    if (G.session) { G.world.present(G.session.latest, 0); G.shown = G.session.latest; }
    enterCamera(true);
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
      const clock = G.replay.clock;
      const before = clock.advance(dt);
      for (const m of G.tape.marksBetween(before, clock.time)) {
        const e = m.event;
        if (e.type === EVT.NET) world.venue.netImpact(e.side, e.x, e.y, e.z, e.vx, e.vy, e.vz);
      }
      world.showTape(G.tape, clock.time, dt * clock.rate);
      const ball = G.tape.ballAt(clock.time);
      d.update(dt, { subject: ball, ball });
      world.pipeline.setDepthOfField({ enabled: true, focus: d.focusDistance, aperture: 0.3 });
      if (clock.done) endReplay();
    } else if (s && (G.state === 'intro' || G.state === 'play' || G.state === 'result')) {
      const running = G.state !== 'intro' || d.introOnCourt;
      if (G.state === 'intro' && running && !G.introLive) {
        G.introLive = true;
        world.setCloseUps(false);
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
      hud.update(s.latest);
      if (G.state !== 'result') controls.setContext(running ? s.latest.user.context : 'none');
      if (G.state === 'intro' && d.introDone) {
        G.state = 'play';
        G.introLive = false;
        world.setCloseUps(false);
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
        if (r && !startReplay(r)) s.dropReplay();
        if (s.finished && G.state === 'play') {
          G.state = 'result';
          G.stateTime = 0;
          world.setCloseUps(true);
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
    const still = G.paused || G.blocked || frozen;
    if (still) {
      if (G.dirty && !G.lost) { if (G.director) G.director.update(0, cameraView()); draw(0); }
      return;
    }
    if (debug.governor !== false && (inMatch() || G.state === 'result')) governor.sample(raw);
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
    detach();
    G.session = null;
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
    const world = await buildWorld(resolveQuality(settings.quality === 'auto' ? undefined : settings.quality));
    if (!world) return { destroy };
    menus.showLoading(0.6, loadingLabel);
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
