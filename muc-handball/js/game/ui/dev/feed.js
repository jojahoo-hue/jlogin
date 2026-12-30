// Fake snapshot and event stream for dev/ui.html: a scripted walk through a match (and through a
// 7 m shoot-out) that exercises every state of the HUD without the simulation or the 3D scene.
// The snapshots respect the contract (validateSnapshot is run by the dev page).

import {
  makeRoster, pointAtGoalDistance, PHASE, RESTART, EVT, BALL_STATE, STANCE, ARM, THROW, BALLS,
} from '../../sim/contracts.js';

const TEAMS = [{ name: 'MUC Handball', short: 'MUC' }, { name: 'Visiteurs', short: 'VIS' }];
const ATTACK = { LW: [16.6, -8.7], LB: [10.4, -5.8], CB: [9.4, 0.3], RB: [10.4, 5.8], RW: [16.6, 8.7], PV: [13.3, 1.2] };
const DEF_Z = { LW: 7.6, LB: 4.4, CB: 1.5, RB: -1.5, RW: -7.6, PV: -4.4 };

function makeSnapshot(mode) {
  const roster = makeRoster('F', 1);
  return {
    tick: 0,
    time: 0,
    match: {
      mode, phase: PHASE.INTRO, restart: null, half: 1, clock: 0, clockRunning: false, realTimeLeft: 120,
      score: [0, 0], dir: [1, -1], possession: -1, passiveWarning: false, passesLeft: null, suspensions: [],
      teams: TEAMS.map((t) => ({ ...t })), userTeam: 0, penalties: null,
    },
    ball: { x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: BALL_STATE.DEAD, holder: -1, lastTouch: -1, radius: BALLS.F.radius },
    players: roster.map((r) => ({
      id: r.id, team: r.team, role: r.role, number: r.number, height: r.height, hand: r.hand,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0,
      stance: STANCE.FREE, stanceT: 0, stanceDur: 0, arm: ARM.FREE, armT: 0, armDur: 0, throwKind: THROW.OVER,
      aimX: 0, aimY: 1.2, aimZ: 0, dribblePhase: 0, gaitPhase: 0, hasBall: false, controlled: false, onCourt: true,
    })),
    user: { id: -1, context: 'none', charging: false, charge: 0, stepsUsed: 0, holdLeft: null, passTargetId: -1, aim: null },
    stats: {
      teams: [{ shots: 0, goals: 0, saves: 0, turnovers: 0, fouls: 0 }, { shots: 0, goals: 0, saves: 0, turnovers: 0, fouls: 0 }],
      user: { goals: 0, shots: 0, passes: 0, steals: 0, blocks: 0, saves: 0 },
    },
  };
}

/** Places both teams: `att` attacks in a 3-3 against a 6-0. */
function layout(S, att) {
  const dir = S.match.dir[att];
  const tmp = { x: 0, z: 0 };
  for (const p of S.players) {
    p.y = 0; p.vx = 0; p.vz = 0; p.vy = 0; p.stance = STANCE.FREE; p.arm = ARM.FREE; p.hasBall = false; p.armT = 0; p.stanceT = 0;
    if (p.role === 'GK') {
      p.x = (p.team === att ? -dir : dir) * 19.1;
      p.z = 0;
      p.facing = p.x > 0 ? Math.PI : 0;
      p.stance = STANCE.GK_READY;
    } else if (p.team === att) {
      p.x = ATTACK[p.role][0] * dir;
      p.z = ATTACK[p.role][1];
      p.facing = dir > 0 ? 0 : Math.PI;
    } else {
      pointAtGoalDistance(dir * 10, DEF_Z[p.role] * 1.4, dir, 6.7, tmp);
      p.x = tmp.x;
      p.z = tmp.z;
      p.facing = dir > 0 ? Math.PI : 0;
      p.stance = STANCE.DEFEND;
    }
  }
}

function give(S, id, arm = ARM.CARRY) {
  for (const p of S.players) { p.hasBall = false; if (p.arm === ARM.CARRY || p.arm === ARM.DRIBBLE || p.arm === ARM.WINDUP) p.arm = ARM.FREE; }
  const b = S.ball;
  if (id < 0) { b.holder = -1; b.state = BALL_STATE.FLIGHT; return; }
  const p = S.players[id];
  p.hasBall = true;
  p.arm = arm;
  b.holder = id; b.lastTouch = id; b.state = BALL_STATE.HELD;
  b.x = p.x + Math.cos(p.facing) * 0.3; b.z = p.z + Math.sin(p.facing) * 0.3 + 0.25; b.y = 1.15;
  b.vx = 0; b.vy = 0; b.vz = 0;
  S.match.possession = p.team;
}

function control(S, id, context) {
  for (const p of S.players) p.controlled = p.id === id;
  S.user.id = id;
  S.user.context = context;
  S.user.charging = false; S.user.charge = 0; S.user.stepsUsed = 0; S.user.holdLeft = null; S.user.passTargetId = -1; S.user.aim = null;
}

function restart(S, kind, team, takerId, x, z) {
  S.match.phase = PHASE.RESTART;
  S.match.clockRunning = false;
  S.match.restart = { kind, team, x, z, takerId, timeLeft: 3 };
}

function play(S) {
  S.match.phase = PHASE.PLAY;
  S.match.restart = null;
  S.match.clockRunning = true;
}

// Each scene: { name, label, dur, shot (best moment for a still), enter(S, c) } where
// c.emit(type, payload), c.at(time, fn), and c.tick = (t, dt) => {} for continuous changes.
const MATCH = [
  {
    name: 'intro', label: 'Entrée des équipes', dur: 1.4, shot: 0.6,
    enter(S) { layout(S, 0); S.match.phase = PHASE.INTRO; control(S, -1, 'none'); give(S, 3); },
  },
  {
    name: 'engagement', label: 'Engagement (relance par toi)', dur: 2.4, shot: 1.0,
    enter(S, c) {
      layout(S, 0); S.players[3].x = 0; S.players[3].z = 0; give(S, 3); control(S, 3, 'restart');
      restart(S, RESTART.THROW_OFF, 0, 3, 0, 0);
      c.emit(EVT.RESTART, { kind: RESTART.THROW_OFF, team: 0, x: 0, z: 0 });
      c.at(0.5, () => c.emit(EVT.WHISTLE, { kind: 'start' }));
      c.tick = (t) => { S.match.restart.timeLeft = Math.max(0, 3 - t); S.user.passTargetId = 2; };
    },
  },
  {
    name: 'attack', label: 'Attaque : dribble, passe, pas', dur: 3.6, shot: 3.0,
    enter(S, c) {
      layout(S, 0); play(S); give(S, 3, ARM.DRIBBLE); control(S, 3, 'attack'); S.user.passTargetId = 4;
      c.emit(EVT.POSSESSION, { team: 0 });
      c.at(0.5, () => c.emit(EVT.BOUNCE, { x: S.ball.x, y: 0.09, z: S.ball.z, speed: 3.5 }));
      c.at(1.0, () => c.emit(EVT.BOUNCE, { x: S.ball.x, y: 0.09, z: S.ball.z, speed: 3.5 }));
      c.at(1.4, () => { give(S, -1); c.emit(EVT.RELEASE, { by: 3, kind: 'pass', x: 9.4, y: 1.5, z: 0.3, vx: 2, vy: 1, vz: 14, speed: 14 }); S.stats.user.passes++; });
      c.at(1.75, () => {
        give(S, 4); control(S, 4, 'attack'); S.user.holdLeft = 3; S.user.passTargetId = 6;
        c.emit(EVT.CATCH, { by: 4 }); c.emit(EVT.CONTROL, { id: 4 });
      });
      c.tick = (t) => {
        if (S.user.id === 3) S.players[3].dribblePhase = (t / 0.52) % 1;
        if (S.user.id === 4) {
          S.user.holdLeft = Math.max(0, 3 - (t - 1.75));
          S.user.stepsUsed = t > 2.7 ? 2 : t > 2.25 ? 1 : 0;
          S.players[4].x = 10.4 + Math.max(0, t - 2) * 1.6;
        }
      };
    },
  },
  {
    name: 'charge', label: 'Tir en préparation (jauge)', dur: 1.4, shot: 0.78,
    enter(S, c) {
      layout(S, 0); play(S); S.players[4].x = 12.6; give(S, 4, ARM.WINDUP); control(S, 4, 'attack');
      S.user.stepsUsed = 2; S.user.holdLeft = 1.8; S.user.charging = true;
      S.user.aim = { x: 20, y: 1.55, z: -1.05 };
      c.at(0.55, () => { c.emit(EVT.JUMP, { by: 4 }); S.players[4].stance = STANCE.JUMP; });
      c.tick = (t) => {
        S.user.charge = Math.min(1, t / 0.9);
        S.user.stepsUsed = t > 0.5 ? 3 : 2;
        S.user.holdLeft = Math.max(0, 1.8 - t);
        S.players[4].y = t > 0.55 ? Math.max(0, 3.3 * (t - 0.55) - 4.9 * (t - 0.55) ** 2) : 0;
      };
    },
  },
  {
    name: 'goal', label: 'But pour le club', dur: 3.4, shot: 0.9,
    enter(S, c) {
      layout(S, 0); play(S); S.players[4].x = 13.4; give(S, -1); control(S, 4, 'attack');
      S.ball.x = 15; S.ball.y = 1.9; S.ball.z = 3; S.ball.lastTouch = 4;
      c.emit(EVT.RELEASE, { by: 4, kind: 'shot', x: 14, y: 2.5, z: 5, vx: 22, vy: -2, vz: -9, speed: 24.2 });
      S.stats.user.shots++; S.stats.teams[0].shots++;
      c.at(0.22, () => {
        S.ball.x = 20.6; S.ball.y = 0.9; S.ball.z = -1; S.ball.state = BALL_STATE.DEAD;
        c.emit(EVT.NET, { side: 1, x: 20.6, y: 1.2, z: -1, vx: 20, vy: -3, vz: -8 });
        S.match.score[0]++; S.stats.user.goals++; S.stats.teams[0].goals++;
        S.match.phase = PHASE.GOAL; S.match.clockRunning = false; control(S, -1, 'none');
        S.players[4].stance = STANCE.CELEBRATE;
        c.emit(EVT.WHISTLE, { kind: 'goal' });
        c.emit(EVT.GOAL, { team: 0, scorer: 4, score: S.match.score.slice(), speedKmh: 87 });
      });
    },
  },
  {
    name: 'defence', label: 'Défense, arrêt du gardien', dur: 3.4, shot: 2.1,
    enter(S, c) {
      layout(S, 1); play(S); give(S, 10, ARM.DRIBBLE); control(S, 3, 'defence');
      c.emit(EVT.POSSESSION, { team: 1 });
      c.at(1.3, () => { give(S, -1); S.ball.x = -12; S.ball.z = 0; S.ball.y = 2; S.ball.lastTouch = 10; c.emit(EVT.RELEASE, { by: 10, kind: 'shot', x: -11, y: 2.4, z: 0, vx: -21, vy: 0, vz: 2, speed: 21 }); S.stats.teams[1].shots++; });
      c.at(1.62, () => { S.ball.x = -18.4; S.ball.z = 0.4; S.ball.y = 1.3; S.ball.state = BALL_STATE.LOOSE; S.ball.lastTouch = 0; c.emit(EVT.SAVE, { by: 0, x: -18.6, y: 1.4, z: 0.5, limb: 'hand', held: false }); S.stats.teams[0].saves++; });
    },
  },
  {
    name: 'violation', label: 'Marcher (faute adverse)', dur: 3.2, shot: 1.0,
    enter(S, c) {
      layout(S, 1); give(S, 3); control(S, 3, 'restart');
      S.players[3].x = -11.2; S.players[3].z = 1.5;
      restart(S, RESTART.FREE_THROW, 0, 3, -11.2, 1.5);
      S.stats.teams[1].turnovers++;
      c.emit(EVT.VIOLATION, { kind: 'steps', by: 10, team: 1 });
      c.emit(EVT.WHISTLE, { kind: 'stop' });
      c.emit(EVT.RESTART, { kind: RESTART.FREE_THROW, team: 0, x: -11.2, z: 1.5 });
      c.tick = (t) => { S.match.restart.timeLeft = Math.max(0, 3 - Math.max(0, t - 0.8)); S.user.passTargetId = 2; };
    },
  },
  {
    name: 'foul', label: 'Faute et 2 minutes', dur: 3.4, shot: 1.0,
    enter(S, c) {
      layout(S, 0); give(S, 3); control(S, 3, 'restart');
      restart(S, RESTART.FREE_THROW, 0, 3, 11, 0.3);
      S.match.suspensions = [{ id: 9, left: 120 }]; S.players[9].onCourt = false; S.stats.teams[1].fouls++;
      c.emit(EVT.FOUL, { by: 9, on: 3, sanction: 'freeThrow', x: 11, z: 0.3 });
      c.emit(EVT.FOUL, { by: 9, on: 3, sanction: 'twoMinutes', x: 11, z: 0.3 });
      c.emit(EVT.WHISTLE, { kind: 'stop' });
      c.emit(EVT.RESTART, { kind: RESTART.FREE_THROW, team: 0, x: 11, z: 0.3 });
      c.tick = (t) => { S.match.restart.timeLeft = Math.max(0, 3 - Math.max(0, t - 0.8)); S.match.suspensions[0].left = 120 - t * 15; };
    },
  },
  {
    name: 'passive', label: 'Avertissement jeu passif', dur: 4.2, shot: 1.0,
    enter(S, c) {
      layout(S, 0); play(S); give(S, 2, ARM.DRIBBLE); control(S, 2, 'attack'); S.user.passTargetId = 3;
      S.match.passiveWarning = true; S.match.passesLeft = 4;
      S.match.suspensions = [{ id: 9, left: 62 }];
      c.emit(EVT.PASSIVE_WARNING, { team: 0 });
      c.at(2.0, () => { S.match.passesLeft = 3; });
      c.at(3.0, () => { S.match.passesLeft = 2; });
      c.at(4.1, () => { S.match.passiveWarning = false; S.match.passesLeft = null; S.match.suspensions = []; S.players[9].onCourt = true; });
      c.tick = (t) => { S.players[2].dribblePhase = (t / 0.52) % 1; };
    },
  },
  {
    name: 'seven', label: 'Jet de 7 mètres', dur: 3.2, shot: 1.0,
    enter(S, c) {
      layout(S, 0); give(S, 6); control(S, 6, 'restart');
      S.players[6].x = 13; S.players[6].z = 0;
      restart(S, RESTART.SEVEN_METRE, 0, 6, 13, 0);
      c.emit(EVT.FOUL, { by: 10, on: 6, sanction: 'sevenMetre', x: 14, z: 0.5 });
      c.emit(EVT.WHISTLE, { kind: 'stop' });
      c.emit(EVT.RESTART, { kind: RESTART.SEVEN_METRE, team: 0, x: 13, z: 0 });
      c.tick = (t) => { S.match.restart.timeLeft = Math.max(0, 3 - Math.max(0, t - 0.8)); };
    },
  },
  {
    name: 'post', label: 'Poteau', dur: 2.2, shot: 0.6,
    enter(S, c) {
      layout(S, 0); play(S); give(S, -1); control(S, 6, 'attack'); S.ball.x = 19; S.ball.y = 1.5; S.ball.z = 1.5; S.ball.lastTouch = 6;
      c.emit(EVT.RELEASE, { by: 6, kind: 'shot', x: 13, y: 2.2, z: 0, vx: 22, vy: 0, vz: 4, speed: 22.5 });
      c.at(0.25, () => c.emit(EVT.POST, { x: 20, y: 1.6, z: 1.52, speed: 21 }));
    },
  },
  {
    name: 'concede', label: 'But encaissé', dur: 3.2, shot: 0.9,
    enter(S, c) {
      layout(S, 1); play(S); give(S, -1); control(S, 3, 'defence'); S.ball.x = -15; S.ball.y = 1.6; S.ball.z = 1; S.ball.lastTouch = 12;
      c.emit(EVT.RELEASE, { by: 12, kind: 'shot', x: -13, y: 2.3, z: 2, vx: -20, vy: -2, vz: -3, speed: 20.4 });
      c.at(0.25, () => {
        S.ball.x = -20.6; S.ball.y = 0.6; S.ball.z = 0.8; S.ball.state = BALL_STATE.DEAD;
        c.emit(EVT.NET, { side: -1, x: -20.6, y: 0.9, z: 0.8, vx: -19, vy: -3, vz: -2 });
        S.match.score[1]++; S.stats.teams[1].goals++; S.stats.teams[1].shots++;
        S.match.phase = PHASE.GOAL; S.match.clockRunning = false; control(S, -1, 'none');
        c.emit(EVT.WHISTLE, { kind: 'goal' });
        c.emit(EVT.GOAL, { team: 1, scorer: 12, score: S.match.score.slice(), speedKmh: 73 });
      });
    },
  },
  {
    name: 'half', label: 'Mi-temps', dur: 3.6, shot: 1.0,
    enter(S, c) {
      layout(S, 0); give(S, -1); S.ball.state = BALL_STATE.DEAD; S.ball.x = 0; S.ball.z = 0; S.ball.y = 0.09; control(S, -1, 'none');
      S.match.phase = PHASE.HALF_TIME; S.match.restart = null; S.match.clockRunning = false; S.match.possession = -1;
      c.emit(EVT.WHISTLE, { kind: 'end' });
      c.emit(EVT.HALF_TIME, { score: S.match.score.slice() });
    },
  },
  {
    name: 'second', label: 'Fin de match serrée', dur: 3.0, shot: 1.5,
    enter(S, c) {
      S.match.half = 2; S.match.dir = [-1, 1];
      layout(S, 0); play(S); give(S, 3, ARM.DRIBBLE); control(S, 3, 'attack'); S.user.passTargetId = 2;
      c.tick = (t) => { S.players[3].dribblePhase = (t / 0.52) % 1; };
    },
  },
  {
    name: 'full', label: 'Fin du match', dur: 4.0, shot: 1.0,
    enter(S, c) {
      layout(S, 0); give(S, -1); S.ball.state = BALL_STATE.DEAD; S.ball.y = 0.09; control(S, -1, 'none');
      S.match.phase = PHASE.FULL_TIME; S.match.restart = null; S.match.clockRunning = false; S.match.possession = -1;
      c.emit(EVT.WHISTLE, { kind: 'end' });
      c.emit(EVT.FULL_TIME, { score: S.match.score.slice(), stats: JSON.parse(JSON.stringify(S.stats)) });
    },
  },
];

function penSetup(S, shooterTeam, round, results, role) {
  S.match.dir = [1, -1];
  layout(S, shooterTeam);
  const shooter = shooterTeam === 0 ? 3 : 10;
  const sp = S.players[shooter];
  sp.x = S.match.dir[shooterTeam] * 13; sp.z = 0;
  give(S, shooter);
  S.match.penalties = { round, shooterTeam, results: results.map((r) => r.slice()), userRole: role };
  S.match.score = results.map((r) => r.filter(Boolean).length);
  restart(S, RESTART.SEVEN_METRE, shooterTeam, shooter, sp.x, 0);
  control(S, role === 'shooter' ? shooter : 0, role);
  return shooter;
}

const PENALTIES = [
  {
    name: 'pen-shoot', label: '7 m : tu tires', dur: 2.8, shot: 1.9,
    enter(S, c) {
      penSetup(S, 0, 2, [[true], [false]], 'shooter');
      c.emit(EVT.RESTART, { kind: RESTART.SEVEN_METRE, team: 0, x: 13, z: 0 });
      c.at(0.5, () => c.emit(EVT.WHISTLE, { kind: 'start' }));
      c.tick = (t) => {
        S.user.holdLeft = Math.max(0, 3 - Math.max(0, t - 0.5));
        S.user.charging = t > 1.2; S.user.charge = Math.min(1, Math.max(0, t - 1.2) / 0.9);
        if (S.user.charging) S.players[3].arm = ARM.WINDUP;
        S.user.aim = { x: 20, y: 1.7, z: 1.1 };
      };
    },
  },
  {
    name: 'pen-goal', label: '7 m : marqué', dur: 3.2, shot: 0.9,
    enter(S, c) {
      penSetup(S, 0, 2, [[true], [false]], 'shooter'); give(S, -1); S.ball.x = 16; S.ball.y = 1.6; S.ball.z = 0.5; S.ball.lastTouch = 3;
      S.match.phase = PHASE.PLAY; S.match.restart = null;
      c.emit(EVT.RELEASE, { by: 3, kind: 'shot', x: 13.5, y: 2.2, z: 0, vx: 23, vy: -1, vz: 4, speed: 23.6 });
      c.at(0.25, () => {
        S.ball.x = 20.6; S.ball.y = 1.2; S.ball.z = 1.1; S.ball.state = BALL_STATE.DEAD;
        c.emit(EVT.NET, { side: 1, x: 20.6, y: 1.4, z: 1.1, vx: 21, vy: -1, vz: 4 });
        S.match.score[0]++; S.stats.user.goals++; S.match.phase = PHASE.GOAL; control(S, -1, 'none');
        S.match.penalties.results[0].push(true);
        c.emit(EVT.WHISTLE, { kind: 'goal' });
        c.emit(EVT.GOAL, { team: 0, scorer: 3, score: S.match.score.slice(), speedKmh: 85 });
        c.emit(EVT.PENALTY_RESULT, { team: 0, scored: true, round: 2 });
      });
    },
  },
  {
    name: 'pen-keep', label: '7 m : tu gardes le but', dur: 2.6, shot: 1.2,
    enter(S, c) {
      penSetup(S, 1, 2, [[true, true], [false]], 'keeper');
      c.emit(EVT.RESTART, { kind: RESTART.SEVEN_METRE, team: 1, x: -13, z: 0 });
      c.at(0.5, () => c.emit(EVT.WHISTLE, { kind: 'start' }));
    },
  },
  {
    name: 'pen-save', label: '7 m : arrêté', dur: 2.8, shot: 0.8,
    enter(S, c) {
      penSetup(S, 1, 2, [[true, true], [false]], 'keeper'); give(S, -1); S.ball.x = -16; S.ball.y = 1.4; S.ball.z = -0.4; S.ball.lastTouch = 10;
      S.match.phase = PHASE.PLAY; S.match.restart = null;
      c.emit(EVT.RELEASE, { by: 10, kind: 'shot', x: -13.5, y: 2.2, z: 0, vx: -21, vy: -1, vz: -3, speed: 21.2 });
      c.at(0.25, () => {
        S.ball.x = -18.8; S.ball.z = -0.8; S.ball.state = BALL_STATE.LOOSE; S.ball.lastTouch = 0;
        S.players[0].stance = STANCE.DIVE; S.stats.user.saves++;
        c.emit(EVT.SAVE, { by: 0, x: -19, y: 1.1, z: -0.9, limb: 'hand', held: false });
        S.match.penalties.results[1].push(false);
        c.emit(EVT.PENALTY_RESULT, { team: 1, scored: false, round: 2 });
      });
    },
  },
  {
    name: 'pen-end', label: '7 m : fin de la séance', dur: 4, shot: 1.0,
    enter(S, c) {
      penSetup(S, 1, 5, [[true, true, false, true, true], [false, false, true, true, false]], 'keeper');
      give(S, -1); S.ball.state = BALL_STATE.DEAD; S.ball.y = 0.09;
      S.match.score = [4, 2]; S.match.phase = PHASE.FULL_TIME; S.match.restart = null; control(S, -1, 'none');
      c.emit(EVT.WHISTLE, { kind: 'end' });
      c.emit(EVT.FULL_TIME, { score: [4, 2], stats: JSON.parse(JSON.stringify(S.stats)) });
    },
  },
];

export const SCENES = Object.freeze({ match: MATCH, penalties: PENALTIES });

/**
 * @param {{mode?: 'match'|'penalties'}} [opts]
 * @returns {{snapshot: object, scene: function(): object, sceneTime: function(): number,
 *            step: function(number): object[], jump: function(string): object[], scenes: object[]}}
 */
export function createFeed({ mode = 'match' } = {}) {
  const scenes = SCENES[mode] || MATCH;
  let S = makeSnapshot(mode);
  let index = -1;
  let t = 0;
  let queue = [];
  let timed = [];
  let ctx = null;

  const emit = (type, payload) => queue.push({ type, tick: S.tick, ...payload });

  function enter(i) {
    index = i % scenes.length;
    if (index === 0) { S = makeSnapshot(mode); feed.snapshot = S; }
    t = 0;
    timed = [];
    ctx = { emit, at: (time, fn) => timed.push({ time, fn }), tick: null };
    scenes[index].enter(S, ctx);
    timed.sort((a, b) => a.time - b.time);
    if (ctx.tick) ctx.tick(0, 0);
  }

  function clock() {
    const m = S.match;
    if (m.mode !== 'match') return;
    const name = scenes[index].name;
    if (m.phase === PHASE.HALF_TIME || m.phase === PHASE.FULL_TIME) { m.clock = 1800; m.realTimeLeft = 0; return; }
    if (name === 'second') { m.realTimeLeft = Math.max(0, 9 - t); m.clock = 1800 - m.realTimeLeft * 15; return; }
    // Scripted clock: each scene lands on a plausible minute of the half.
    const base = 75 + (index / scenes.length) * 1700;
    m.clock = Math.min(1790, base + (m.clockRunning ? t * 15 : 0));
    m.realTimeLeft = 120 - m.clock / 15;
  }

  /** Advances the script by dt seconds and returns the events that happened. */
  function step(dt) {
    if (index < 0) enter(0);
    t += dt;
    S.tick += Math.max(1, Math.round(dt * 60));
    S.time += dt;
    while (timed.length && timed[0].time <= t) timed.shift().fn();
    if (ctx.tick) ctx.tick(t, dt);
    if (t >= scenes[index].dur) enter(index + 1);
    clock();
    const events = queue;
    queue = [];
    return events;
  }

  /** Replays the script silently up to the start of a scene; returns that scene's opening events. */
  function jump(name) {
    const target = scenes.findIndex((s) => s.name === name);
    if (target < 0) return [];
    index = -1;
    queue = [];
    enter(0);
    let events = queue;
    queue = [];
    let guard = 0;
    while (index !== target && guard++ < 100000) events = step(1 / 30);
    clock();
    return events;
  }

  const feed = { snapshot: S, scene: () => scenes[index < 0 ? 0 : index], sceneTime: () => t, step, jump, scenes };
  return feed;
}
