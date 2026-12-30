// Referee messages, the goal splash and the half-time / full-time card of the HUD.
// Events of the simulation come in; short broadcast-style captions come out.

import { EVT, RESTART } from '../sim/contracts.js';
import { STRINGS } from './strings.js';
import { el, icon } from './dom.js';

// A referee whistle: round body with its hole, mouthpiece to the right, two sound marks.
const WHISTLE_ICON = [
  'M9.5 9H22v4.2h-6.6A6.5 6.5 0 1 1 9.5 9zM9.5 13a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z',
  'M6.2 2.2l1.3 3.4-1.5.6-1.3-3.4zM11.3 1.6l-.4 3.7-1.6-.2.4-3.7zM1.9 5.7l2.9 2.2-1 1.3-2.9-2.2z',
];

const PRIO_MINOR = 0; // save, block, post, steal
const PRIO_RESTART = 1;
const PRIO_MAJOR = 2; // violation, foul, warning

/**
 * @param {{teams: {name: string, short: string}[]}} opts
 * @returns {{element: HTMLElement, onEvent: function(object, object): void, clear: function(): void, dispose: function(): void}}
 */
export function createMessages({ teams }) {
  const title = el('div', 'mh-msg-title');
  const sub = el('div', 'mh-msg-sub');
  const chips = el('div', 'mh-msg-chips');
  const msg = el('div', 'mh-msg', [
    el('div', 'mh-msg-mark', icon(WHISTLE_ICON)),
    el('div', 'mh-msg-body', [title, sub]),
    chips,
  ], { role: 'status', 'aria-live': 'polite' });

  const goalWord = el('div', 'mh-goal-word', STRINGS.hud.goal);
  const goalTeam = el('span', 'mh-goal-team');
  const goalWho = el('span', 'mh-goal-who');
  const goalSpeed = el('span', 'mh-goal-speed');
  const goal = el('div', 'mh-goal', [
    goalWord,
    el('div', 'mh-goal-info', [goalTeam, goalWho, goalSpeed]),
  ]);

  const cardTitle = el('div', 'mh-card-title');
  const cardScore = el('div', 'mh-card-score');
  const card = el('div', 'mh-card', [cardTitle, cardScore]);

  const element = el('div', 'mh-msgs', [msg, goal, card]);

  let current = null; // { prio, t0, awaitsRestart }
  let msgTimer = 0;
  let goalTimer = 0;
  let cardTimer = 0;
  let lastSaveAt = -1e9;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const tone = (s, benefitTeam) => {
    const ut = s && s.match ? s.match.userTeam : -1;
    if (ut < 0 || benefitTeam < 0) return 'neutral';
    return benefitTeam === ut ? 'good' : 'bad';
  };

  function teamChip(team, text) {
    return el('span', `mh-chip mh-t${team}`, text);
  }

  function show(o) {
    const t = now();
    if (current && current.prio > o.prio && t - current.t0 < current.ttl) return false;
    current = { prio: o.prio, t0: t, ttl: o.ttl, awaitsRestart: !!o.awaitsRestart };
    title.textContent = o.title;
    sub.textContent = o.sub || '';
    sub.classList.toggle('is-empty', !o.sub);
    chips.textContent = '';
    if (o.chips) for (const c of o.chips) chips.append(c);
    msg.dataset.tone = o.tone || 'neutral';
    msg.classList.toggle('is-minor', o.prio === PRIO_MINOR);
    msg.classList.remove('is-on');
    void msg.offsetWidth; // restart the entrance animation
    msg.classList.add('is-on');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msg.classList.remove('is-on'); current = null; }, o.ttl);
    return true;
  }

  function extend(extra) {
    if (!current) return;
    current.ttl = Math.max(current.ttl, now() - current.t0 + extra);
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msg.classList.remove('is-on'); current = null; }, extra);
  }

  function showGoal(e, s) {
    const p = s && s.players ? s.players[e.scorer] : null;
    const ut = s && s.match ? s.match.userTeam : -1;
    goal.className = `mh-goal mh-t${e.team}${ut < 0 || e.team === ut ? ' is-ours' : ' is-theirs'}`;
    goalTeam.textContent = teams[e.team] ? teams[e.team].short : '';
    goalWho.textContent = p ? `${STRINGS.hud.number(p.number)} · ${STRINGS.roles[p.role] || ''}` : '';
    goalSpeed.textContent = e.speedKmh > 0 ? STRINGS.hud.speed(e.speedKmh) : '';
    goalSpeed.classList.toggle('is-empty', !(e.speedKmh > 0));
    goal.classList.remove('is-on', 'is-out');
    void goal.offsetWidth;
    goal.classList.add('is-on');
    clearTimeout(goalTimer);
    goalTimer = setTimeout(() => goal.classList.remove('is-on'), 2900);
    // A goal ends whatever the referee was saying.
    clearTimeout(msgTimer);
    msg.classList.remove('is-on');
    current = null;
  }

  /** The splash steps aside as soon as the game moves on (the next throw is being set up). */
  function endGoal() {
    if (!goal.classList.contains('is-on')) return;
    clearTimeout(goalTimer);
    goal.classList.remove('is-on');
    goal.classList.add('is-out');
  }

  function showCard(text, score, ttl) {
    cardTitle.textContent = text;
    cardScore.textContent = '';
    if (score) {
      cardScore.append(
        el('span', 'mh-card-team mh-t0', teams[0].short),
        el('b', '', String(score[0])),
        el('i', 'mh-card-sep'),
        el('b', '', String(score[1])),
        el('span', 'mh-card-team mh-t1', teams[1].short),
      );
    }
    void card.offsetWidth;
    card.classList.add('is-on');
    clearTimeout(cardTimer);
    cardTimer = setTimeout(() => card.classList.remove('is-on'), ttl);
  }

  /**
   * @param {object} e Event of the simulation
   * @param {object} s Snapshot (used for numbers, roles and the user's point of view)
   */
  function onEvent(e, s) {
    const H = STRINGS.hud;
    const players = (s && s.players) || [];
    const short = (t) => (teams[t] ? teams[t].short : '');
    switch (e.type) {
      case EVT.RESTART: {
        const name = H.restart[e.kind] || '';
        endGoal();
        if (!name) break;
        const chip = teamChip(e.team, H.forTeam(short(e.team)));
        if (current && current.awaitsRestart && now() - current.t0 < 1500) {
          // "Jet de 7 mètres" is already the headline of the foul that earned it.
          if (name !== title.textContent) chips.append(el('span', 'mh-chip mh-chip-next', name));
          chips.append(chip);
          extend(2400);
        } else if (e.kind !== RESTART.SEVEN_METRE || !(s && s.match && s.match.mode === 'penalties')) {
          show({ title: name, chips: [chip], tone: 'neutral', prio: PRIO_RESTART, ttl: 1900 });
        }
        break;
      }
      case EVT.VIOLATION: {
        const v = H.violation[e.kind];
        if (v) show({ title: v[0], sub: v[1], tone: tone(s, 1 - e.team), prio: PRIO_MAJOR, ttl: 3000, awaitsRestart: true });
        break;
      }
      case EVT.FOUL: {
        const f = H.foul[e.sanction];
        const by = players[e.by];
        if (!f) break;
        if (e.sanction === 'twoMinutes' && current && current.prio === PRIO_MAJOR && now() - current.t0 < 1500) {
          chips.append(el('span', 'mh-chip mh-chip-red', `${f[0]}${by ? ' ' + H.number(by.number) : ''}`));
          extend(3000);
          break;
        }
        const sub2 = e.sanction === 'twoMinutes' && by ? `${f[1]} ${H.number(by.number)}` : f[1];
        show({ title: f[0], sub: sub2, tone: by ? tone(s, 1 - by.team) : 'neutral', prio: PRIO_MAJOR, ttl: 3000, awaitsRestart: true });
        break;
      }
      case EVT.PASSIVE_WARNING:
        show({ title: H.passiveWarning[0], sub: H.passiveWarning[1], tone: tone(s, 1 - e.team), prio: PRIO_MAJOR, ttl: 2600 });
        break;
      case EVT.GOAL:
        showGoal(e, s);
        break;
      case EVT.SAVE: {
        const p = players[e.by];
        lastSaveAt = now();
        if (p) show({ title: e.held ? H.saveHeld : H.save, chips: [teamChip(p.team, short(p.team))], tone: tone(s, p.team), prio: PRIO_MINOR, ttl: 1500 });
        break;
      }
      case EVT.BLOCK: {
        const p = players[e.by];
        if (p) show({ title: H.block, chips: [teamChip(p.team, short(p.team))], tone: tone(s, p.team), prio: PRIO_MINOR, ttl: 1400 });
        break;
      }
      case EVT.POST:
        show({ title: H.post, tone: 'neutral', prio: PRIO_MINOR, ttl: 1300 });
        break;
      case EVT.STEAL:
      case EVT.INTERCEPT: {
        const p = players[e.by];
        if (p) show({ title: e.type === EVT.STEAL ? H.steal : H.intercept, chips: [teamChip(p.team, short(p.team))], tone: tone(s, p.team), prio: PRIO_MINOR, ttl: 1400 });
        break;
      }
      case EVT.PENALTY_RESULT: {
        if (e.scored) break; // the goal splash already said it
        const ut = s && s.match ? s.match.userTeam : -1;
        const saved = now() - lastSaveAt < 2500;
        const mine = ut >= 0 && e.team === ut;
        const credit = saved ? 1 - e.team : e.team; // a save belongs to the keeper's team
        show({
          title: saved ? H.penSaved : H.penMissed,
          chips: [teamChip(credit, short(credit))],
          tone: ut < 0 ? 'neutral' : mine ? 'bad' : 'good',
          prio: PRIO_MAJOR,
          ttl: 2000,
        });
        break;
      }
      case EVT.HALF_TIME:
        showCard(H.halfTime, e.score, 4200);
        break;
      case EVT.FULL_TIME:
        showCard(s && s.match && s.match.mode === 'penalties' ? H.shootoutEnd : H.fullTime, e.score, 6000);
        break;
      default:
        break;
    }
  }

  function clear() {
    clearTimeout(msgTimer);
    clearTimeout(goalTimer);
    clearTimeout(cardTimer);
    msg.classList.remove('is-on');
    goal.classList.remove('is-on', 'is-out');
    card.classList.remove('is-on');
    current = null;
  }

  return { element, onEvent, clear, dispose: clear };
}
