// The rendered world of the game: pipeline + venue + ball + 14 athletes + markers + contact shadows.
// It shows snapshots and recorded poses; it knows nothing about rules, menus or input.
import * as THREE from 'three';
import { createPipeline, createVenue, createBall, LAYER_REFLECT } from './render/pipeline.js';
import { createMarkers } from './markers.js';
import { createStandinFactory } from './standin.js';

const DEFAULT_BOARDS = ['MUC HANDBALL', 'VIENS JOUER AU HANDBALL', 'REJOINS LE CLUB'];
const CONTACTS_PER_ATHLETE = 3;
/**
 * Close-ups: athletes who look nearer than this may show detail 0. Metres as seen through a 36
 * degree lens: the long lens of a replay brings a player 18 m away as close as 6.5 m, and it is
 * the size in the picture that shows a coarse head, not the distance.
 */
const FINE_RANGE = 9;
const NORMAL_LENS = Math.tan((18 * Math.PI) / 180);
const ahead = new THREE.Vector3();
const toward = new THREE.Vector3();
let halfView = 1;
let lens = 1;
/**
 * How many athletes may show detail 0 at once, per tier, nearest first. On `low` detail 0 is a
 * 4,000 triangle mesh; on the others it is the 26,000 to 34,000 triangle one, which a phone
 * (`medium`) can afford for the few players a close-up is about.
 */
const FINE_LIMIT = { low: 14, medium: 4, high: 8, ultra: 14 };
/** Share of the loading bar that follows the bytes of the body files; the factory is ready at 0.35. */
const BYTES_SHARE = 0.33;

const nextTask = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Loads the factory of the animated athletes (ANIM module). Kept in one place so that a failure
 * of that module can never prevent the game from opening.
 */
async function loadRealFactory(options) {
  const mod = await import('./render/athlete/index.js');
  if (!mod || typeof mod.createAthleteFactory !== 'function') throw new Error('createAthleteFactory is missing');
  const factory = await mod.createAthleteFactory(options);
  if (!factory || typeof factory.create !== 'function' || !(factory.poseSize > 0)) throw new Error('athlete factory is incomplete');
  return factory;
}

/** A readable reason for the console: loaders sometimes reject with a bare DOM event (an image that failed). */
export function describeError(e) {
  if (e && e.message) return String(e.message);
  if (e && e.type && e.target) return `${e.type} event on ${e.target.currentSrc || e.target.src || e.target.href || e.target.tagName || 'a resource'}`;
  return String(e);
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas sized by CSS
 * @param {'low'|'medium'|'high'|'ultra'} o.quality
 * @param {object} [o.club] CLUB of the site config (kits, gameTeams, boardMessages)
 * @returns {Promise<object>} the world
 */
export async function createWorld({ canvas, quality, club = {} }) {
  const kits = Array.isArray(club.kits) && club.kits.length === 2 ? club.kits : undefined;
  const teams = Array.isArray(club.gameTeams) && club.gameTeams.length === 2 ? club.gameTeams : [{ short: 'MUC' }, { short: 'VIS' }];
  const pipeline = createPipeline(canvas, { quality });
  let venue = null;
  let ball = null;
  let markers = null;
  try {
    venue = createVenue(pipeline, {
      quality: pipeline.quality, kits, clubShort: teams[0].short,
      boardMessages: Array.isArray(club.boardMessages) && club.boardMessages.length ? club.boardMessages : DEFAULT_BOARDS,
    });
    ball = createBall(pipeline, { category: 'F' });
    markers = createMarkers(pipeline.scene, { accent: (kits && kits[0] && kits[0].shirtAccent) || '#ffc93c' });
  } catch (e) {
    if (markers) markers.dispose();
    if (ball) ball.dispose();
    if (venue) venue.dispose();
    pipeline.dispose();
    throw e;
  }
  ball.object3d.visible = false;

  const contacts = new Float32Array((14 * CONTACTS_PER_ATHLETE + 1) * 4);
  const footL = new THREE.Vector3();
  const footR = new THREE.Vector3();
  const cam = new THREE.Vector3();
  const fineNow = new Uint8Array(14);
  const nearIndex = new Uint8Array(14);
  const nearDist = new Float32Array(14);
  let nearCount = 0;
  let factory = null;
  let athletes = [];
  let athleteKey = '';
  let kind = 'none';
  let fallbackReason = '';
  let time = 0;
  let disposed = false;
  let closeUps = false;
  let loading = null;

  function dropAthletes() {
    for (const a of athletes) { pipeline.scene.remove(a.object3d); try { a.dispose(); } catch (e) { console.warn('[game] athlete.dispose', e); } }
    athletes = [];
    if (factory) { try { factory.dispose(); } catch (e) { console.warn('[game] factory.dispose', e); } }
    factory = null;
    athleteKey = '';
    kind = 'none';
  }

  function baseDetail() { return pipeline.quality === 'low' ? 2 : 1; }

  function writeContacts(snap) {
    let n = 0;
    for (let i = 0; i < athletes.length; i++) {
      const a = athletes[i];
      a.footPositions(footL, footR);
      for (let k = 0; k < 2; k++) {
        const f = k ? footR : footL;
        const lift = Math.max(0, f.y - 0.1);
        const o = n * 4;
        contacts[o] = f.x; contacts[o + 1] = f.z;
        contacts[o + 2] = 0.16 + lift * 0.25;
        contacts[o + 3] = 0.78 * Math.max(0, 1 - lift / 0.45);
        n++;
      }
      // a soft blob under the body, fading as the player leaves the floor
      const y = a.object3d.position.y;
      const o = n * 4;
      contacts[o] = (footL.x + footR.x) / 2; contacts[o + 1] = (footL.z + footR.z) / 2;
      contacts[o + 2] = 0.5 + y * 0.3;
      contacts[o + 3] = 0.3 * Math.max(0.25, 1 - y / 1.2);
      n++;
    }
    if (ball.object3d.visible) {
      const p = ball.object3d.position;
      const r = (snap && snap.ball && snap.ball.radius) || 0.09;
      const lift = Math.max(0, p.y - r);
      const o = n * 4;
      contacts[o] = p.x; contacts[o + 1] = p.z;
      contacts[o + 2] = 0.11 + lift * 0.12;
      contacts[o + 3] = 0.8 * Math.max(0, 1 - lift / 1.6);
      n++;
    }
    venue.setContacts(contacts, n);
  }

  /**
   * Detail of every athlete for the frame about to be drawn. In close-ups (intro, replays, result
   * scene, 7 m views) the athletes near the lens get detail 0, the best mesh their tier has
   * downloaded: on a phone too, a face filmed from 6 m must be a face. A tier below `high` limits
   * how many (FINE_LIMIT), nearest first, to keep its frame time.
   */
  function applyDetail() {
    const base = baseDetail();
    const limit = closeUps ? FINE_LIMIT[pipeline.quality] || 0 : 0;
    const camera = pipeline.camera;
    cam.copy(camera.position);
    nearCount = 0;
    if (limit > 0) {
      camera.getWorldDirection(ahead);
      // Half the diagonal of the picture, plus the width of a body: who stands outside is not seen.
      const t = Math.tan((camera.fov * Math.PI) / 360);
      halfView = Math.atan(t * Math.hypot(1, camera.aspect || 1.78)) + 0.21;
      lens = Math.min(1.25, t / NORMAL_LENS);
    }
    for (let i = 0; i < athletes.length; i++) {
      const a = athletes[i];
      const was = fineNow[i];
      fineNow[i] = 0;
      if (limit === 0 || !a.object3d.visible) continue;
      toward.copy(a.object3d.position);
      toward.y += 1;
      toward.sub(cam);
      const d = toward.length();
      // Hysteresis: an athlete standing at the limit does not flicker between two meshes.
      if (d * lens >= (was ? FINE_RANGE + 1 : FINE_RANGE)) continue;
      if (d > 2.5 && Math.acos(Math.min(1, toward.dot(ahead) / d)) > halfView + (was ? 0.09 : 0)) continue; // beside or behind the lens
      nearIndex[nearCount] = i; nearDist[nearCount] = d; nearCount++;
    }
    for (let n = 0; n < Math.min(limit, nearCount); n++) {
      let best = n;
      for (let k = n + 1; k < nearCount; k++) if (nearDist[k] < nearDist[best]) best = k;
      const ti = nearIndex[n]; nearIndex[n] = nearIndex[best]; nearIndex[best] = ti;
      const td = nearDist[n]; nearDist[n] = nearDist[best]; nearDist[best] = td;
      fineNow[nearIndex[n]] = 1;
    }
    for (let i = 0; i < athletes.length; i++) athletes[i].setDetail(fineNow[i] ? 0 : base);
  }

  const world = {
    pipeline, venue, ball,
    get quality() { return pipeline.quality; },
    get athletes() { return athletes; },
    /** 'real' (ANIM module), 'standin', or 'none' before the athletes are loaded. */
    get athleteKind() { return kind; },
    /** Why the stand-ins replaced the real athletes ('' when they did not). */
    get fallbackReason() { return fallbackReason; },
    get poseSize() { return factory ? factory.poseSize : 0; },
    get athleteKey() { return athleteKey; },

    /**
     * Builds the 14 athletes of a roster (no-op when they are already there).
     * @param {object} o
     * @param {'F'|'M'} o.category
     * @param {object[]} o.roster from makeRoster / match.roster
     * @param {string} o.key identifies the roster (category + seed)
     * @param {'real'|'standin'} [o.prefer]
     * @param {function(number): void} [o.onProgress] 0..1: up to a third follows the bytes of the body
     *   files as they arrive, the rest the fourteen bodies as they are built
     */
    loadAthletes({ category, roster, key, prefer = 'real', onProgress }) {
      const full = `${key}|${prefer}`;
      if (athleteKey === full && athletes.length === 14) { if (onProgress) onProgress(1); return Promise.resolve(); }
      if (loading && loading.key === full) { loading.listeners.push(onProgress); return loading.promise; }
      const job = { key: full, listeners: [onProgress], promise: null, cancel: new AbortController() };
      const progress = (v) => { for (const f of job.listeners) if (f) f(v); };
      // The bytes really received move the bar (never backwards: the stand-ins read the same files again).
      let received = 0;
      const followBytes = () => {
        // Until the manifest is read the body factory knows no total and reports (n, n): that is not the end.
        let known = false;
        return (loaded, total) => {
          if (!known && !(total > loaded)) return;
          known = true;
          const v = BYTES_SHARE * Math.min(1, loaded / total);
          if (v > received && loading === job) { received = v; progress(v); }
        };
      };
      // A load that is overtaken is thrown away when it ends: its downloads stop now.
      if (loading) loading.cancel.abort();
      const previous = loading ? loading.promise.catch(() => {}) : Promise.resolve();
      job.promise = previous.then(async () => {
        const stale = () => disposed || loading !== job;
        if (stale()) return; // given up while it waited for the load before it
        dropAthletes();
        const options = { quality: pipeline.quality, category, kits, signal: job.cancel.signal };
        /** Creates the 14 athletes of a factory; null when the job was overtaken. */
        const build = async (made, from, to) => {
          const list = [];
          try {
            for (let i = 0; i < 14; i++) {
              const a = made.create(roster[i]);
              a.object3d.traverse((o) => { o.layers.enable(LAYER_REFLECT); });
              a.object3d.visible = false;
              pipeline.scene.add(a.object3d);
              list.push(a);
              progress(from + (to - from) * (i + 1) / 14);
              if (i % 2 === 1) await nextTask(); // let the loading screen breathe
              if (stale()) break;
            }
          } catch (e) {
            for (const a of list) { pipeline.scene.remove(a.object3d); a.dispose(); }
            throw e;
          }
          if (stale()) { for (const a of list) { pipeline.scene.remove(a.object3d); a.dispose(); } return null; }
          return list;
        };
        let made = null;
        let list = null;
        let madeKind = 'standin';
        fallbackReason = '';
        if (prefer !== 'standin') {
          try {
            made = await loadRealFactory({ ...options, onProgress: followBytes() });
            if (stale()) { made.dispose(); return; }
            progress(0.35);
            list = await build(made, 0.35, 0.95);
            if (!list) { made.dispose(); return; }
            madeKind = 'real';
          } catch (e) {
            // The game must open whatever happens in the animation module.
            if (made) { try { made.dispose(); } catch (err) { /* already broken */ } }
            made = null;
            list = null;
            if (stale()) return;
            fallbackReason = describeError(e);
            console.warn(`[game] real athletes unavailable, using stand-ins: ${fallbackReason}`);
          }
        }
        if (!list) {
          made = await createStandinFactory({ ...options, onProgress: followBytes() });
          if (stale()) { made.dispose(); return; }
          progress(0.35);
          try { list = await build(made, 0.35, 0.95); } catch (e) { made.dispose(); throw e; }
          if (!list) { made.dispose(); return; }
        }
        factory = made;
        athletes = list;
        kind = madeKind;
        athleteKey = full;
        applyDetail();
        progress(1);
      }).finally(() => { if (loading === job) loading = null; });
      loading = job;
      return job.promise;
    },

    /**
     * Gives up the load in progress (a download that stalled, a visitor who went back or chose the
     * other team): its downloads are aborted, its promise resolves without a word, whatever it had
     * built is thrown away, and the next loadAthletes() does not wait for it.
     */
    abandonLoading() {
      const job = loading;
      loading = null;
      if (job) job.cancel.abort();
    },

    /** How many athletes show detail 0 in the frame just prepared (tests, budgets). */
    get fineCount() { let n = 0; for (let i = 0; i < athletes.length; i++) n += fineNow[i]; return n; },

    /** Shows or hides the players and the ball (menus before the first match). */
    setCastVisible(on) {
      for (const a of athletes) a.object3d.visible = on;
      ball.object3d.visible = on;
    },

    /** Close-up cameras (intro, replays, result, 7 m) use the most detailed bodies near the lens. */
    setCloseUps(on) { closeUps = !!on; },

    /**
     * Shows a snapshot and advances every animation by dt seconds (dt may be 0).
     * @param {object} snap the (blended) Snapshot to show
     * @param {number} dt seconds
     * @param {{ markers?: boolean }} [options]
     */
    present(snap, dt, options = {}) {
      time += dt;
      for (let i = 0; i < athletes.length; i++) athletes[i].update(snap.players[i], snap.ball, dt);
      ball.update(snap.ball, dt);
      markers.update(snap, athletes, dt, options.markers !== false && athletes.length === 14);
      writeContacts(snap);
      venue.update(dt, time);
    },

    /** Animates the place alone (menus, loading, pause backdrop). */
    idle(dt) {
      time += dt;
      markers.hide();
      venue.update(dt, time);
    },

    /** Records what is shown now on a pose tape. */
    capture(tape, at, ballSnap) {
      if (athletes.length === 14) tape.record(at, athletes, ballSnap, ball.spin);
    },

    /**
     * Shows an instant of a pose tape (replays).
     * @param {object} tape
     * @param {number} at tape time
     * @param {number} dt seconds of venue animation (crowd, sea, nets)
     */
    showTape(tape, at, dt) {
      time += dt;
      if (athletes.length === 14) tape.apply(at, athletes, ball);
      markers.hide();
      writeContacts(null);
      venue.update(dt, time);
    },

    /** @param {number} width CSS px @param {number} height CSS px @param {number} pixelRatio */
    setSize(width, height, pixelRatio) { pipeline.setSize(width, height, pixelRatio); },

    /** Compiles every program of what is in the scene now (behind the loading screen). */
    async precompile() {
      const hidden = athletes.filter((a) => !a.object3d.visible);
      for (const a of hidden) a.object3d.visible = true;
      const ballHidden = !ball.object3d.visible;
      ball.object3d.visible = true;
      try { await pipeline.precompile(); } finally {
        for (const a of hidden) a.object3d.visible = false;
        if (ballHidden) ball.object3d.visible = false;
      }
    },

    render(dt) {
      applyDetail();
      pipeline.render(dt);
    },

    info() {
      return { ...pipeline.info(), athletes: kind, athleteCount: athletes.length, fallbackReason };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (loading) loading.cancel.abort(); // nobody is left to show what was on its way
      dropAthletes();
      markers.dispose();
      ball.dispose();
      venue.dispose();
      // After a context loss there is no context left to release: three.js would warn about it.
      const r = pipeline.renderer;
      try { if (r.getContext().isContextLost()) r.forceContextLoss = () => {}; } catch (e) { /* no context at all */ }
      pipeline.dispose();
    },
  };
  return world;
}
