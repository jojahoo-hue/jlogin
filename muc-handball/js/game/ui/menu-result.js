// The result screen. This is where the site does its job: the excitement of the match is turned
// into an invitation to come and play for real, so the call to action is the main element.

import { STRINGS } from './strings.js';
import { el, icon } from './dom.js';
import { button } from './menu-screens.js';

const DEFAULT_SHORTS = ['MUC', 'VIS'];

function num(v) {
  return Number.isFinite(v) ? v : 0;
}

/** Picks the sentence that links what just happened on screen to the real court. */
function personalLine(result, outcome) {
  const L = STRINGS.result.ctaLines;
  const u = (result.stats && result.stats.user) || {};
  if (outcome === 'watched') return L.watched;
  if (result.mode === 'penalties' && num(u.saves) > 0 && num(u.saves) >= num(u.goals)) return L.keeper(num(u.saves));
  if (num(u.goals) > 0) return L.scored(num(u.goals));
  if (outcome === 'win') return L.won;
  if (outcome === 'draw') return L.draw;
  return L.lost;
}

/**
 * @param {{mode: string, score: number[], won: ?boolean, stats: object, penalties: ?object, teams?: {short: string}[], watched?: boolean}} result
 * @param {{join: function(): void, replay: function(): void, menu: function(): void}} act
 */
export function buildResult(result, act) {
  const R = STRINGS.result;
  const score = Array.isArray(result.score) ? result.score : [0, 0];
  const shorts = [0, 1].map((i) => (result.teams && result.teams[i] && result.teams[i].short) || DEFAULT_SHORTS[i]);
  const watched = result.watched === true || result.won === null || result.won === undefined;
  const isPen = result.mode === 'penalties';
  let outcome = 'watched';
  if (!watched) outcome = result.won ? 'win' : score[0] === score[1] ? 'draw' : 'lose';
  let headline = R.over;
  if (outcome === 'win') headline = isPen ? R.shootoutWin : R.win;
  else if (outcome === 'lose') headline = isPen ? R.shootoutLose : R.lose;
  else if (outcome === 'draw') headline = R.draw;

  // ---- left: what happened ---------------------------------------------------------------------
  const scoreRow = el('div', 'mh-res-score', [
    el('span', 'mh-res-team mh-t0', shorts[0]),
    el('b', 'mh-res-n', String(num(score[0]))),
    el('i', 'mh-res-sep'),
    el('b', 'mh-res-n', String(num(score[1]))),
    el('span', 'mh-res-team mh-t1', shorts[1]),
  ]);
  scoreRow.setAttribute('aria-label', `${shorts[0]} ${num(score[0])}, ${shorts[1]} ${num(score[1])}`);

  const left = el('div', 'mh-res-left', [
    el('div', 'mh-res-k', isPen ? STRINGS.hud.shootout : STRINGS.hud.fullTime),
    el('h2', `mh-res-h is-${outcome}`, headline),
    scoreRow,
  ]);

  if (isPen && result.penalties && Array.isArray(result.penalties.results)) {
    const rows = el('div', 'mh-res-pens');
    for (let t = 0; t < 2; t++) {
      const list = result.penalties.results[t] || [];
      rows.append(el('div', `mh-pens-row mh-t${t}`, [
        el('span', 'mh-pens-short', shorts[t]),
        el('span', 'mh-pens-dots', list.map((ok) => el('i', `mh-pen ${ok ? 'is-in' : 'is-out'}`))),
      ]));
    }
    left.append(rows);
  }

  const teams = result.stats && Array.isArray(result.stats.teams) ? result.stats.teams : null;
  if (teams && !isPen) {
    const table = el('div', 'mh-res-stats', null, { role: 'table', 'aria-label': R.statsTitle });
    for (const k of ['shots', 'saves', 'turnovers']) {
      const a = num(teams[0] && teams[0][k]);
      const b = num(teams[1] && teams[1][k]);
      const total = Math.max(1, a + b);
      const bar = el('i', 'mh-res-bar');
      bar.style.setProperty('--mh-f', (a / total).toFixed(3));
      table.append(el('div', 'mh-res-row', [
        el('b', '', String(a)),
        el('span', 'mh-res-rl', [R.stats[k], bar]),
        el('b', '', String(b)),
      ], { role: 'row' }));
    }
    left.append(table);
  }

  const u = result.stats && result.stats.user;
  if (u && !watched) {
    const order = isPen ? ['goals', 'saves'] : ['goals', 'shots', 'passes', 'steals', 'blocks'];
    const chips = order.filter((k) => num(u[k]) > 0).map((k) => el('span', 'mh-res-chip', [el('b', '', String(num(u[k]))), ` ${R.userStats[k][num(u[k]) > 1 ? 1 : 0]}`]));
    if (chips.length) left.append(el('div', 'mh-res-you', [el('span', 'mh-res-youk', R.you), el('div', 'mh-res-chips', chips)]));
  }

  // ---- right: the invitation ---------------------------------------------------------------------
  const join = button(R.ctaButton, 'mh-b-join', act.join, icon(['M5 12h13', 'M13 6l6 6-6 6'], '0 0 24 24', 'mh-icon mh-icon-line'));
  const right = el('div', 'mh-res-right', [
    el('div', 'mh-cta', [
      el('i', 'mh-cta-arc'),
      el('div', 'mh-cta-k', R.ctaKicker),
      el('h3', 'mh-cta-t', R.ctaTitle),
      el('p', 'mh-cta-p', personalLine(result, outcome)),
      el('p', 'mh-cta-s', R.ctaText),
      join,
    ]),
    el('div', 'mh-res-actions', [
      button(R.replay, 'mh-b-ghost', act.replay),
      button(R.menu, 'mh-b-ghost', act.menu),
    ]),
  ]);

  const node = el('div', 'mh-screen mh-result', [left, right]);
  node.dataset.outcome = outcome;
  return { name: 'result', node, focus: join };
}
