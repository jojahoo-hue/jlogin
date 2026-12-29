// Canonical scripted sequences: one player (and a ball) going through every animation state
// exactly the way the simulation drives them. Used by the development viewers and by the tests,
// and as living documentation of the action timelines described in contracts.js.
//
//   const demo = makeDemo('jumpShot', { category: 'F' });
//   const { player, ball, t } = demo.step(1 / 60);   // loops for ever
//
// FROZEN FILE (shared reference). The real simulation does not import it.

import { ARM, STANCE, THROW, BALL_STATE, BALLS } from './contracts.js';
import { advanceHeldBall, makeHeldState, isReleaseTick, reachInfo, blockHand, localToWorld, worldToLocal, canGather, GATHER_RATE, HOLD } from './body.js';

const G = 9.81;

function basePlayer(opts) {
  return {
    id: 4, team: 0, role: opts.role || 'CB', number: opts.number || 9,
    height: opts.height || (opts.category === 'M' ? 1.88 : 1.75), hand: opts.hand || 'R',
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0,
    stance: STANCE.FREE, stanceT: 0, stanceDur: 0,
    arm: ARM.FREE, armT: 0, armDur: 0, throwKind: THROW.OVER,
    aimX: 9, aimY: 1.4, aimZ: 0, dribblePhase: 0,
    hasBall: false, controlled: false, onCourt: true,
  };
}

function setStance(P, stance, dur = 0) { P.stance = stance; P.stanceT = 0; P.stanceDur = dur; }
function setArm(P, arm, dur = 0, kind) { P.arm = arm; P.armT = 0; P.armDur = dur; if (kind) P.throwKind = kind; }
function aim(P, x, y, z) { P.aimX = x; P.aimY = y; P.aimZ = z; }
const approach = (v, target, rate, dt) => (v < target ? Math.min(target, v + rate * dt) : Math.max(target, v - rate * dt));

// Throws the ball from (b.x, b.y, b.z) so that it reaches (x, y, z) after `time` seconds.
function launch(b, x, y, z, time) {
  b.vx = (x - b.x) / time;
  b.vz = (z - b.z) / time;
  b.vy = (y - b.y + 0.5 * G * time * time) / time;
  b.state = BALL_STATE.FLIGHT;
  b.holder = -1;
  b.wx = 0; b.wy = 0; b.wz = -18;
}

const locomotion = (v, duration = 3) => ({
  duration,
  init(P) { P.x = -v * duration * 0.5; P.vx = v; },
  update() {},
});

function shotDemo(kind, target, speed) {
  return {
    duration: 3,
    init(P, b, s) { P.x = -4; P.vx = 4; P.hasBall = true; setArm(P, ARM.DRIBBLE); aim(P, ...target); s.speed = speed; s.period = 0.48; },
    update(t, dt, P, b, s, at) {
      if (at(0.6)) s.pickup = true; // gather the ball at the top of its bounce
      if (at(0.8)) setArm(P, ARM.WINDUP, 0, kind);
      if (at(1.1)) setArm(P, ARM.THROW, 0.36 - (kind === THROW.SIDE ? 0.04 : 0), kind);
      if (t > 0.62) P.vx = approach(P.vx, t > 1.25 ? 0 : 1.2, 9, dt);
      if (P.arm === ARM.THROW && P.armT >= P.armDur) setArm(P, ARM.FREE);
    },
  };
}

function saveDemo(local, opts) {
  // local = [f, u, r] of the point where the ball is stopped, in reference units for the keeper.
  return {
    duration: 3.4,
    init(P, b, s) { P.role = 'GK'; setStance(P, STANCE.GK_READY); s.speed = 22; },
    update(t, dt, P, b, s, at) {
      if (at(1.0)) {
        const T = localToWorld(P, local[0], local[1], local[2]);
        s.T = T;
        b.x = 9; b.y = 2.0; b.z = 0.6;
        launch(b, T.x, T.y, T.z, 0.4);
      }
      if (at(opts.react || 1.2)) {
        aim(P, s.T.x, s.T.y, s.T.z);
        setArm(P, ARM.REACH, opts.reach || 0.17);
        if (opts.dive) { setStance(P, STANCE.DIVE, opts.dive.dur); P.vz = opts.dive.vz; P.vy = opts.dive.vy; }
      }
      if (P.arm === ARM.REACH && b.state === BALL_STATE.FLIGHT) {
        const ri = reachInfo(P);
        if (Math.hypot(b.x - ri.x, b.y - ri.y, b.z - ri.z) < b.radius + ri.radius + 0.03) {
          b.vx = 4; b.vy = 2.5; b.vz = (local[2] >= 0 ? 1 : -1) * 3.5; b.state = BALL_STATE.LOOSE;
        }
      }
      if (P.stance === STANCE.DIVE && P.stanceT >= P.stanceDur && P.y <= 0) {
        setStance(P, STANCE.DOWN, opts.down || 0.8); P.vz = 0; setArm(P, ARM.FREE);
      }
      if (P.stance === STANCE.DOWN) { if (P.stanceT >= P.stanceDur) setStance(P, STANCE.GK_READY); }
      if (P.stance === STANCE.GK_READY && t > 1.6) {
        if (P.arm === ARM.REACH && P.armT > 0.5) setArm(P, ARM.FREE);
        P.vz = Math.abs(P.z) > 0.05 ? -Math.sign(P.z) * 1.3 : 0; // walk back to the middle
      }
    },
  };
}

const DEFS = {
  idle: { duration: 4, init() {}, update() {} },
  walk: locomotion(1.4, 4),
  run: locomotion(4.5),
  sprint: locomotion(7.5, 2.4),
  backpedal: { duration: 3, init(P) { P.x = 3.5; P.vx = -2.4; }, update() {} },
  dribble: {
    duration: 3,
    init(P, b, s) { P.x = -7.5; P.vx = 5; P.hasBall = true; setArm(P, ARM.DRIBBLE); s.period = 0.46; },
    update() {},
  },
  carry: {
    duration: 3,
    init(P) { P.x = -3; P.vx = 4; P.hasBall = true; setArm(P, ARM.CARRY); },
    update(t, dt, P) { if (t > 0.75) P.vx = approach(P.vx, 0, 10, dt); },
  },
  setShot: shotDemo(THROW.OVER, [9, 1.55, 0.9], 23),
  hipShot: shotDemo(THROW.SIDE, [9, 0.4, 0.8], 21),
  jumpShot: {
    duration: 3.2,
    init(P, b, s) { P.x = -6; P.vx = 5.5; P.hasBall = true; setArm(P, ARM.DRIBBLE); aim(P, 8, 1.7, -1.0); s.speed = 25; s.period = 0.44; },
    update(t, dt, P, b, s, at) {
      if (at(0.7)) s.pickup = true;
      if (at(1.02)) setArm(P, ARM.WINDUP, 0, THROW.OVER);
      if (at(1.15)) { setStance(P, STANCE.JUMP, 0.67); P.vy = 3.3; P.vx = 4.2; }
      if (at(1.29)) setArm(P, ARM.THROW, 0.36, THROW.OVER);
      if (P.stance === STANCE.JUMP && P.y <= 0 && P.stanceT > 0.1) setStance(P, STANCE.FREE);
      if (P.stance === STANCE.FREE && t > 1.5) P.vx = approach(P.vx, 0, 9, dt);
      if (P.arm === ARM.THROW && P.armT >= P.armDur) setArm(P, ARM.FREE);
    },
  },
  pass: {
    duration: 2.4,
    init(P, b, s) { P.x = -2; P.vx = 2; P.hasBall = true; setArm(P, ARM.CARRY); aim(P, 4, 1.3, 5); s.speed = 15; },
    update(t, dt, P, b, s, at) {
      if (at(0.6)) setArm(P, ARM.THROW, 0.22, THROW.PUSH);
      if (P.arm === ARM.THROW && P.armT >= P.armDur) setArm(P, ARM.FREE);
    },
  },
  catch: {
    duration: 3.2,
    init(P, b, s) { s.speed = 14; },
    update(t, dt, P, b, s, at, held) {
      const c = localToWorld(P, HOLD.catch[0], HOLD.catch[1], HOLD.catch[2] * (P.hand === 'L' ? -1 : 1));
      if (at(0.35)) { b.x = 9; b.y = 1.5; b.z = 0; launch(b, c.x, c.y, c.z, 0.65); }
      if (at(0.82)) { aim(P, c.x, c.y, c.z); setArm(P, ARM.CATCH); }
      if (at(1.0)) {
        P.hasBall = true; setArm(P, ARM.CARRY);
        // On a catch the held-ball state starts from where the ball actually is.
        worldToLocal(P, b.x, b.y, b.z, held.local); held.valid = true;
      }
      if (at(2.0)) { aim(P, 9, 1.4, 0); setArm(P, ARM.THROW, 0.22, THROW.PUSH); }
      if (P.arm === ARM.THROW && P.armT >= P.armDur) setArm(P, ARM.FREE);
    },
  },
  defend: {
    duration: 4.8,
    init(P) { setStance(P, STANCE.DEFEND); aim(P, 6, 1.5, 0); },
    update(t, dt, P) { P.vz = 2.4 * Math.sin((2 * Math.PI * t) / 2.4); },
  },
  block: {
    duration: 3,
    init(P) { setStance(P, STANCE.DEFEND); aim(P, 7, 1.9, 0); },
    update(t, dt, P, b, s, at) {
      if (at(0.95)) { b.x = 7; b.y = 1.9; b.z = 0.1; const h = localToWorld(P, 0.12, 2.3, 0.05); launch(b, h.x, h.y, h.z, 0.3); }
      if (at(1.0)) setArm(P, ARM.BLOCK);
      if (at(1.05)) { setStance(P, STANCE.JUMP, 0.53); P.vy = 2.6; }
      if (P.arm === ARM.BLOCK && b.state === BALL_STATE.FLIGHT) {
        for (const side of [1, -1]) {
          const h = blockHand(P, side);
          if (Math.hypot(b.x - h.x, b.y - h.y, b.z - h.z) < b.radius + 0.16) { b.vx = 5; b.vy = 2.5; b.vz = 1.5; b.state = BALL_STATE.LOOSE; }
        }
      }
      if (P.stance === STANCE.JUMP && P.y <= 0 && P.stanceT > 0.1) setStance(P, STANCE.DEFEND);
      if (at(1.75)) setArm(P, ARM.FREE);
    },
  },
  gkReady: {
    duration: 4,
    init(P) { P.role = 'GK'; setStance(P, STANCE.GK_READY); },
    update(t, dt, P) { P.vz = 0.9 * Math.sin(Math.PI * t); },
  },
  gkSaveHigh: saveDemo([0.25, 1.85, 1.05], {}),
  gkSaveLow: saveDemo([0.2, 0.22, -0.95], { dive: { dur: 0.3, vz: -1.4, vy: 0 }, down: 0.7 }),
  gkDive: saveDemo([0.15, 1.35, -2.05], { react: 1.15, reach: 0.22, dive: { dur: 0.5, vz: -4.6, vy: 2.4 }, down: 0.9 }),
  celebrate: {
    duration: 3.2,
    init(P) { setStance(P, STANCE.CELEBRATE, 3.2); P.vx = 2; },
    update(t, dt, P) { if (t > 1.5) P.vx = approach(P.vx, 0, 4, dt); },
  },
  dejected: { duration: 3.2, init(P) { setStance(P, STANCE.DEJECTED, 3.2); }, update() {} },
};

export const DEMOS = Object.freeze(Object.keys(DEFS));

/**
 * @param {string} name one of DEMOS
 * @param {{category?: 'F'|'M', height?: number, hand?: 'R'|'L', number?: number}} opts
 */
export function makeDemo(name, opts = {}) {
  const def = DEFS[name];
  if (!def) throw new Error(`Unknown demo: ${name}`);
  const category = opts.category === 'M' ? 'M' : 'F';
  const R = BALLS[category].radius;
  const o = { ...opts, category };
  const P = basePlayer(o);
  const b = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: BALL_STATE.DEAD, holder: -1, lastTouch: -1, radius: R };
  const held = makeHeldState();
  let s = {};
  let t = 0;
  let prev = 0;
  const at = (time) => prev < time && t >= time;

  function reset() {
    Object.assign(P, basePlayer(o));
    Object.assign(b, { x: 30, y: R, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: BALL_STATE.DEAD, holder: -1, lastTouch: -1 });
    held.valid = false;
    s = {};
    t = 0; prev = -1e-9;
    def.init(P, b, s);
  }
  reset();

  return {
    name,
    duration: def.duration,
    /** Advances the demo by dt seconds (use 1/60) and returns the live objects. */
    step(dt = 1 / 60) {
      prev = t;
      t += dt;
      if (t >= def.duration) reset();
      P.stanceT += dt;
      P.armT += dt;
      def.update(t, dt, P, b, s, at, held);

      P.x += P.vx * dt;
      P.z += P.vz * dt;
      if (P.y > 0 || P.vy > 0) {
        P.vy -= G * dt;
        P.y += P.vy * dt;
        if (P.y <= 0) { P.y = 0; P.vy = 0; }
      }

      if (P.hasBall) {
        if (P.arm === ARM.DRIBBLE) {
          P.dribblePhase = (P.dribblePhase + ((s.pickup ? GATHER_RATE : 1) * dt) / (s.period || 0.5)) % 1;
          if (s.pickup && canGather(P)) { setArm(P, ARM.CARRY); s.pickup = false; }
        }
        advanceHeldBall(held, P, R, dt, b);
        b.state = BALL_STATE.HELD; b.holder = P.id; b.lastTouch = P.id;
        b.vx = P.vx; b.vy = 0; b.vz = P.vz;
        if (isReleaseTick(P, dt)) {
          P.hasBall = false;
          held.valid = false;
          const d = Math.hypot(P.aimX - b.x, P.aimY - b.y, P.aimZ - b.z);
          launch(b, P.aimX, P.aimY, P.aimZ, Math.max(0.05, d / (s.speed || 20)));
        }
      } else if (b.state === BALL_STATE.FLIGHT || b.state === BALL_STATE.LOOSE) {
        b.vy -= G * dt;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        if (b.y < R) { b.y = R; b.vy = -b.vy * 0.78; b.vx *= 0.92; b.vz *= 0.92; if (Math.abs(b.vy) < 0.4) b.vy = 0; }
      }
      return { t, player: P, ball: b };
    },
  };
}
