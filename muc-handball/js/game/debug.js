// Debug handle of the game (SPEC 5.8): window.__game. The tests and the screenshot scripts use it
// to reach precise moments without waiting on timers.
import { DT } from './session.js';

const FOV = { goalLeft: 58, goalRight: 58, tv: 40, tvLow: 38, seaView: 36, scenic: 34, reverse: 42, flyStart: 30 };

/**
 * @param {object} G the game's internal state
 * @param {object} api functions of main.js: advance, draw, enterCamera, skip, startMatch, toMenu, governor, frozen
 * @returns {function(): void} removes the handle
 */
export function installDebug(G, api) {
  const ndc = { x: 0, y: 0, depth: 0 };
  const handle = {
    /** True once a frame of the requested state has been drawn. */
    get ready() { return G.ready; },
    /** The latest simulation snapshot, as presented (null outside a match). */
    snapshot() { return G.session ? G.session.latest : null; },
    /**
     * Advances the game by n frames of 1/60 s, deterministically (one simulation tick each while a
     * match is played; a replay advances its own clock), then draws once.
     * @param {number} [n]
     * @param {boolean} [render] false skips the draw
     */
    stepFrames(n = 1, render = true) {
      for (let i = 0; i < n; i++) api.advance(DT, true);
      if (render) api.draw(DT);
      return handle.info();
    },
    /**
     * Replaces the controls. A simulation Input ({ moveX, moveZ, a, b, aimH?, aimV? }, in the
     * simulation's own axes) is used as it is; a pad ({ sx, sy, a, b }, screen axes) goes through the
     * gameplay camera like the real stick. null gives the controls back.
     */
    setInput(input) { G.inputOverride = input || null; },
    /**
     * Forces a camera: an anchor name of the venue (the camera then follows the ball), or
     * { at: {x, y, z}, look?: {x, y, z}, fov? }, or null / 'auto' to give it back to the director.
     */
    setCamera(mode) {
      if (!mode || mode === 'auto' || mode === 'broadcast') G.cameraOverride = null;
      else if (typeof mode === 'string') {
        const at = G.world && G.world.venue.anchors[mode];
        if (!at) return false;
        G.cameraOverride = { at, fov: FOV[mode] || 40 };
      } else if (mode.at) G.cameraOverride = { at: mode.at, look: mode.look, fov: mode.fov || 40 };
      api.enterCamera(true);
      if (G.director) G.director.update(0, {});
      G.dirty = true;
      return true;
    },
    /** Skips the intro or the replay being shown. */
    skip() { api.skip(); },
    /** Starts a match without the menu: { mode, category, difficulty, halfSeconds, demo }. */
    start(choice) { G.state = 'menu'; return api.startMatch(choice || {}); },
    menu() { api.toMenu(); },
    /** Draws the current state again (after a resize or a camera change). */
    render() {
      if (G.director) {
        // (a replay looks at the ball of its tape, not at the live one, which lies in the net)
        const taped = G.replay ? G.tape.ballAt(G.replay.clock.time) : null;
        G.director.update(0, taped ? { subject: taped, ball: taped } : G.session ? { ball: (G.shown || G.session.latest).ball } : {});
      }
      api.draw(0);
    },
    info() {
      const s = G.session;
      const m = s ? s.latest.match : null;
      const d = G.director;
      const out = {
        state: G.state, paused: G.paused, blocked: G.blocked, lost: G.lost, rebuilding: !!G.rebuilding, frozen: !!api.frozen, frames: G.frames,
        fine: G.world ? G.world.fineCount : 0,
        quality: G.world ? G.world.quality : null,
        render: G.world ? G.world.info() : null,
        governor: api.governor.state(),
        tick: s ? s.latest.tick : 0,
        time: s ? s.latest.time : 0,
        phase: m ? m.phase : null,
        score: m ? m.score.slice() : null,
        half: m ? m.half : 0,
        context: s ? s.latest.user.context : null,
        replay: G.replay ? { camera: G.replay.camera.name, progress: G.replay.clock.progress, time: G.replay.clock.time, view: G.replay.camera.view || null } : null,
        camera: d ? { mode: d.mode, fov: d.fov, look: d.look, x: d.position.x, y: d.position.y, z: d.position.z, tx: d.target.x, ty: d.target.y, tz: d.target.z } : null,
      };
      if (s && d) {
        const b = (G.replay && G.tape.ballAt(G.replay.clock.time)) || (G.shown || s.latest).ball;
        d.project(b, ndc);
        out.ball = { x: b.x, y: b.y, z: b.z, ndcX: ndc.x, ndcY: ndc.y, visible: ndc.depth > 0 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 };
      }
      return out;
    },
    /** Internal state, for the tests only. */
    internals: G,
  };
  window.__game = handle;
  return () => { if (window.__game === handle) { try { delete window.__game; } catch (e) { window.__game = undefined; } } };
}
