// Scripted sequences for the development viewer and the tests: those of sim/demo.js (a frozen file), and two
// over-arm throws from the floor that it does not have and that a match is full of, driven the way the
// simulation drives them (measured in real matches: sim/actions.js beginPass, a wind-up of 0.23 s from a carried
// ball, a swing of 0.36 s, the aim on the chest of a team-mate 10 to 18 m away):
//   gkThrow   the goalkeeper who has the ball runs out at 3.6 m/s, slows to about 1 m/s in the wind-up and throws
//   longPass  a back who stands throws to a team-mate 13 m away, straight in front (the passer has turned to the aim)
// Browser and Node. Not imported by the game.
import { ARM, STANCE, THROW, BALL_STATE, BALLS } from '../../../../sim/contracts.js';
import { advanceHeldBall, makeHeldState, isReleaseTick } from '../../../../sim/body.js';
import { makeDemo, DEMOS } from '../../../../sim/demo.js';

const G = 9.81;
const approach = (v, target, rate, dt) => (v < target ? Math.min(target, v + rate * dt) : Math.max(target, v - rate * dt));

const EXTRA = {
  gkThrow: {
    duration: 2.6, role: 'GK', speed: 19,
    init(P) { P.x = -3.2; P.vx = 3.6; P.aimX = 15; P.aimY = 1.26; P.aimZ = 0.3; },
    update(t, dt, P, at) {
      if (at(0.8)) { P.arm = ARM.WINDUP; P.armT = 0; P.armDur = 0; }
      if (at(1.03)) { P.arm = ARM.THROW; P.armT = 0; P.armDur = 0.36; }
      if (t > 0.8) P.vx = approach(P.vx, t > 1.03 ? 0 : 1.03, 11.2, dt);
    },
  },
  longPass: {
    duration: 2.6, role: 'LB', speed: 18,
    init(P) { P.x = 0; P.aimX = 13; P.aimY = 1.26; P.aimZ = 0; },
    update(t, dt, P, at) {
      if (at(0.8)) { P.arm = ARM.WINDUP; P.armT = 0; P.armDur = 0; }
      if (at(1.03)) { P.arm = ARM.THROW; P.armT = 0; P.armDur = 0.36; }
    },
  },
};

export const DEV_DEMOS = Object.freeze([...DEMOS, ...Object.keys(EXTRA)]);

/**
 * @param {string} name one of DEV_DEMOS
 * @param {{category?: 'F'|'M', height?: number, hand?: 'R'|'L'}} opts
 * @returns {{name: string, duration: number, step(dt?: number): {t: number, player: object, ball: object}}} as makeDemo of sim/demo.js
 */
export function makeDevDemo(name, opts = {}) {
  const def = EXTRA[name];
  if (!def) return makeDemo(name, opts);
  const category = opts.category === 'M' ? 'M' : 'F';
  const R = BALLS[category].radius;
  const P = {}, b = { radius: R }, held = makeHeldState();
  let t = 0, prev = 0;
  const at = (time) => prev < time && t >= time;
  function reset() {
    Object.assign(P, {
      id: 4, team: 0, role: def.role, number: 9, height: opts.height || (category === 'M' ? 1.88 : 1.75), hand: opts.hand || 'R',
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0, stance: STANCE.FREE, stanceT: 0, stanceDur: 0,
      arm: ARM.CARRY, armT: 0, armDur: 0, throwKind: THROW.OVER, aimX: 9, aimY: 1.4, aimZ: 0, dribblePhase: 0,
      hasBall: true, controlled: false, onCourt: true,
    });
    Object.assign(b, { x: 30, y: R, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: BALL_STATE.DEAD, holder: -1, lastTouch: -1 });
    held.valid = false;
    t = 0; prev = -1e-9;
    def.init(P);
  }
  reset();
  return {
    name, duration: def.duration,
    step(dt = 1 / 60) {
      prev = t; t += dt;
      if (t >= def.duration) reset();
      P.stanceT += dt; P.armT += dt;
      def.update(t, dt, P, at);
      if (P.arm === ARM.THROW && P.armT >= P.armDur) { P.arm = ARM.FREE; P.armT = 0; P.armDur = 0; }
      P.x += P.vx * dt; P.z += P.vz * dt;
      if (P.hasBall) {
        advanceHeldBall(held, P, R, dt, b);
        b.state = BALL_STATE.HELD; b.holder = P.id; b.lastTouch = P.id;
        b.vx = P.vx; b.vy = 0; b.vz = P.vz;
        if (isReleaseTick(P, dt)) {
          P.hasBall = false; held.valid = false;
          // (the ball arrives at the aim: a flat throw, as the simulation throws a pass)
          const time = Math.max(0.05, Math.hypot(P.aimX - b.x, P.aimY - b.y, P.aimZ - b.z) / def.speed);
          b.vx = (P.aimX - b.x) / time; b.vz = (P.aimZ - b.z) / time; b.vy = (P.aimY - b.y + 0.5 * G * time * time) / time;
          b.state = BALL_STATE.FLIGHT; b.holder = -1; b.wx = 0; b.wy = 0; b.wz = -18;
        }
      } else if (b.state === BALL_STATE.FLIGHT) {
        b.vy -= G * dt;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        if (b.y < R) { b.y = R; b.vy = -b.vy * 0.78; b.vx *= 0.92; b.vz *= 0.92; if (Math.abs(b.vy) < 0.4) b.vy = 0; }
      }
      return { t, player: P, ball: b };
    },
  };
}
