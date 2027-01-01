// Body contact between the ball carrier and an engaged defender: the ball poked loose from a
// dribble, the attack stopped by a free throw, a clear chance destroyed (7 m), charging.

import { ARM, STANCE, EVT, PHASE, RESTART, COURT, goalDistance } from './contracts.js';
import { PLAN, emit, setArm, setAim, hyp, userActive } from './state.js';
import { knockLoose } from './handling.js';
import { startRestart, freeThrowSpot, suspend } from './rules.js';
import { segDist, _seg } from './team.js';

const _pt = { x: 0, z: 0 };

function defensiveFoul(M, d, c) {
  const side = M.dir[c.team];
  const gd = goalDistance(c.x, c.z, side);
  let clear = false;
  if (gd < 8.2 && (c.plan === PLAN.SHOT || gd < 7.2)) {
    // A clear chance: nobody else between the attacker and the goal, and the foul does not come
    // from a defender standing squarely in front.
    let others = 0;
    for (let i = d.team * 7 + 1; i < d.team * 7 + 7; i++) {
      const o = M.players[i];
      if (i === d.id || !o.onCourt) continue;
      const lat = segDist(o.x, o.z, c.x, c.z, side * COURT.halfLength, 0);
      if (lat < 1.0 && _seg.t > 0.02) others++;
    }
    const gl = hyp(side * COURT.halfLength - c.x, c.z) || 1;
    const dl = hyp(d.x - c.x, d.z - c.z) || 1;
    const front = (((side * COURT.halfLength - c.x) / gl) * (d.x - c.x) + (-c.z / gl) * (d.z - c.z)) / dl;
    clear = others === 0 && (front < 0.75 || c.plan === PLAN.SHOT);
  }
  const two = M.rng() < (clear ? 0.3 : 0.05);
  M.stats.teams[d.team].fouls++;
  emit(M, EVT.FOUL, { by: d.id, on: c.id, sanction: clear ? 'sevenMetre' : 'freeThrow', x: c.x, z: c.z });
  if (two) {
    emit(M, EVT.FOUL, { by: d.id, on: c.id, sanction: 'twoMinutes', x: c.x, z: c.z });
    suspend(M, d);
  }
  if (clear) {
    M.ext.sevenMetres++;
    startRestart(M, RESTART.SEVEN_METRE, c.team, 0, 0, { taker: c.id });
  } else {
    M.ext.freeThrows++;
    freeThrowSpot(M, c.team, c.x, c.z, _pt);
    startRestart(M, RESTART.FREE_THROW, c.team, _pt.x, _pt.z, { taker: c.id });
  }
}

function chargingFoul(M, c, d) {
  M.stats.teams[c.team].fouls++;
  emit(M, EVT.FOUL, { by: c.id, on: d.id, sanction: 'freeThrow', x: c.x, z: c.z });
  M.ext.freeThrows++;
  freeThrowSpot(M, d.team, c.x, c.z, _pt);
  startRestart(M, RESTART.FREE_THROW, d.team, _pt.x, _pt.z, { cause: 'offensiveFoul' });
}

/** One tick of contact logic (only while the ball is in play and held by a court player). */
export function updateContacts(M, dt) {
  if (M.phase !== PHASE.PLAY) return;
  const b = M.ball;
  if (b.holder < 0) return;
  const c = M.players[b.holder];
  if (c.isGK) return;
  let who = null;
  for (let i = (1 - c.team) * 7 + 1; i < (1 - c.team) * 7 + 7; i++) {
    const d = M.players[i];
    if (!d.onCourt || !d.engage || d.y > 0) continue;
    const dx = c.x - d.x;
    const dz = c.z - d.z;
    const dist = hyp(dx, dz);
    if (dist > 0.3 * (c.scale + d.scale) + 0.24) continue;
    if (Math.cos(d.facing) * dx + Math.sin(d.facing) * dz < 0.2 * dist) continue;
    who = d;
    break;
  }
  if (!who) {
    c.contactT = 0;
    c.contactBy = -1;
    return;
  }
  const first = c.contactBy !== who.id;
  if (first) { c.contactBy = who.id; c.contactT = 0; c.stealT = 0; }
  c.contactT += dt;
  if (c.y > 0 || c.arm === ARM.THROW) return; // in the air or already throwing: play on
  const sk = M.skill[who.team];
  const userDef = who.controlled && M.userTeam === who.team;
  if (first) {
    // Charging: a fast attacker running into a defender who stands still.
    const dl = hyp(who.x - c.x, who.z - c.z) || 1;
    const closing = ((c.vx - who.vx) * (who.x - c.x) + (c.vz - who.vz) * (who.z - c.z)) / dl;
    if (closing > 4.3 && hyp(who.vx, who.vz) < 1.0 && who.stance === STANCE.DEFEND && who.stanceT > 0.4 && M.rng() < 0.45) {
      chargingFoul(M, c, who);
      return;
    }
  }
  if (c.arm === ARM.DRIBBLE) {
    // (the arm is back from whatever it did before: a second reach in the tick the first one ends would put the
    // hand back at the hip in no time)
    if (c.contactT >= 0.1 && who.arm === ARM.FREE && who.armT >= 0.15 && c.stealT === 0) {
      setArm(who, ARM.REACH, 0.2);
      who.armHold = 0.45;
      setAim(who, b.x, Math.max(0.5, b.y), b.z);
      c.stealT = 1;
    } else if (c.stealT === 1 && who.arm === ARM.REACH && who.armT >= 0.2) {
      c.stealT = 2;
      const prob = sk.stealProb + (userDef ? M.userSkill.stealBonus : 0);
      const r = M.rng();
      if (r < prob) {
        const dl = hyp(who.x - c.x, who.z - c.z) || 1;
        // The ball squirts sideways, away from both players.
        const sx = -(who.z - c.z) / dl;
        const sz = (who.x - c.x) / dl;
        const sgn = M.rng() < 0.5 ? 1 : -1;
        knockLoose(M, c, c.vx * 0.3 + sx * sgn * 2.5 - ((who.x - c.x) / dl) * -1.2, 1.5, c.vz * 0.3 + sz * sgn * 2.5 - ((who.z - c.z) / dl) * -1.2, 'steal');
        emit(M, EVT.STEAL, { by: who.id, from: c.id });
        if (userDef && userActive(M)) M.stats.user.steals++;
      } else if (r < prob + sk.foulRate * 0.45) {
        defensiveFoul(M, who, c);
      }
    } else if (c.stealT === 2 && c.contactT > 0.9) {
      c.contactT = 0; c.stealT = 0; // still stuck together: try again
    }
    return;
  }
  // Ball in hand on the ground: the defender holds the attacker up.
  if (c.contactT > 0.35 && c.stealT !== 3) {
    c.stealT = 3;
    if (M.rng() < sk.foulRate) defensiveFoul(M, who, c);
  } else if (c.stealT === 3 && c.contactT > 1.0) {
    c.contactT = 0.1; c.stealT = 0;
  }
}
