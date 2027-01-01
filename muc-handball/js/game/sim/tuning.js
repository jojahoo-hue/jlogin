// Numbers that shape the feel of the match: speeds by category and role, skills by difficulty.
// Difficulty scales reaction delays, errors and probabilities, never running speed.

/** Skill profile of an AI team. */
export const SKILL = Object.freeze({
  easy: Object.freeze({
    defLag: 0.5, // seconds of lag of the defensive block behind the ball
    antic: 0, // how much the block anticipates the receiver of a pass in flight (0..1)
    stepOut: 0.55, // how far the nearest defender steps out (0..1)
    blockProb: 0.2, // probability that a defender in the lane jumps to block
    blockDelay: 0.26,
    stealProb: 0.1,
    iceptProb: 0.12,
    foulRate: 0.5,
    gkDelay: 0.3, // reaction time after the release
    gkRead: 0.12, // probability of reading the shooter before the release
    gkNoise: 0.26, // metres of error on the predicted impact point
    gkDive: 3.6, // lateral speed of a dive, m/s
    passErr: 0.03, // radians
    shotErr: 0.04, // radians
    laneNeed: 0.35, // clearance (m) an AI passer wants around the pass lane
    shootThr: 0.7, // shot quality wanted at the start of an attack
    think: 0.6, // seconds a carrier looks before deciding
  }),
  normal: Object.freeze({
    defLag: 0.32,
    antic: 0.25,
    stepOut: 0.8,
    blockProb: 0.3,
    blockDelay: 0.18,
    stealProb: 0.18,
    iceptProb: 0.3,
    foulRate: 0.7,
    gkDelay: 0.26,
    gkRead: 0.25,
    gkNoise: 0.14,
    gkDive: 4.2,
    passErr: 0.018,
    shotErr: 0.027,
    laneNeed: 0.6,
    shootThr: 0.74,
    think: 0.5,
  }),
  hard: Object.freeze({
    defLag: 0.2,
    antic: 0.55,
    stepOut: 1.0,
    blockProb: 0.5,
    blockDelay: 0.13,
    stealProb: 0.26,
    iceptProb: 0.5,
    foulRate: 0.8,
    gkDelay: 0.26,
    gkRead: 0.3,
    gkNoise: 0.12,
    gkDive: 4.6,
    passErr: 0.012,
    shotErr: 0.021,
    laneNeed: 0.8,
    shootThr: 0.76,
    think: 0.42,
  }),
});

/** What the human player gets, by difficulty. */
export const USER = Object.freeze({
  easy: Object.freeze({ shotErr: 0.02, aimAssist: 1, autoPass: true, plant: true, stealBonus: 0.3, blockBonus: 0.35, passErr: 0.006 }),
  normal: Object.freeze({ shotErr: 0.018, aimAssist: 0.5, autoPass: false, plant: true, stealBonus: 0.15, blockBonus: 0.15, passErr: 0.01 }),
  hard: Object.freeze({ shotErr: 0.026, aimAssist: 0, autoPass: false, plant: false, stealBonus: 0.05, blockBonus: 0, passErr: 0.014 }),
});

/**
 * Skill names for [team 0, team 1]. With a human on team 0, the opponents get the chosen
 * difficulty and the human's team-mates the mirrored one, so that "easy" is easy on both ends.
 */
export function teamSkills(difficulty, userTeam) {
  if (userTeam < 0) return [difficulty, difficulty];
  const mate = difficulty === 'easy' ? 'hard' : 'normal';
  return userTeam === 0 ? [mate, difficulty] : [difficulty, mate];
}

export const CATEGORY = Object.freeze({
  F: Object.freeze({ sprint: 6.9, shot: 20.5, shotMin: 17, pass: 12.5, longPass: 16.5 }),
  M: Object.freeze({ sprint: 7.6, shot: 24.5, shotMin: 20, pass: 13.5, longPass: 18 }),
});

const ROLE_SPEED = { GK: 0.78, LW: 1.05, RW: 1.05, LB: 1.0, CB: 1.0, RB: 1.0, PV: 0.94 };

/** Top speed (m/s) of a player without the ball. */
export function topSpeed(category, role) {
  return CATEGORY[category].sprint * (ROLE_SPEED[role] || 1);
}

export const MOVE = Object.freeze({
  accel: 8.0, // m/s2 when speeding up or changing direction
  brake: 11.0,
  plantBrake: 20.0,
  turnRest: 9.5, // rad/s when standing
  turnRun: 4.2, // rad/s at full speed
  ballFactor: 0.9, // top speed with the ball
  sideFactor: 0.62, // side-stepping compared with running forward
  backFactor: 0.5,
  defendTop: 4.6, // m/s in the defensive stance
});

export const JUMP = Object.freeze({
  shotVy: 3.3,
  shotDur: 0.67,
  shotKeep: 0.78, // share of the run-up speed kept at take-off
  blockVy: 2.6,
  blockDur: 0.53,
  throwAt: 0.155, // the throw starts this long after take-off: release at the apex
  autoAt: 0.4, // a held shot is forced out this long after take-off
});

export const RULES = Object.freeze({
  holdLimit: 3.0,
  autoPassAt: 2.4,
  restartLimit: 3.0,
  circle: 3.0, // m the opponents keep from a throw (they step out of that circle themselves, see motion.js)
  circleWait: 2.4, // s of preparation after which a throw is whistled even with an opponent still inside it
  goalPause: 2.2,
  halfPause: 4.2, // (the half-time card of the HUD stays 4.2 s: the second half is not whistled under it)
  halfCut: 1.0, // s after the half-time whistle: the teams are on their new ends (a cut, under the half-time card)
  passiveWarn: 17, // seconds of possession without a shot before the forewarning
  passivePasses: 4,
  suspension: 120, // displayed seconds
});
