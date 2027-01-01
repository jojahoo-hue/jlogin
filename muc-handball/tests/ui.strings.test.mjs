// The French text of the game UI (js/game/ui/strings.js), checked without a browser: wording that
// must stay neutral (the women's team is the default and the same lines serve both teams), the
// labels the integration layer relies on, and the typographic rules of SPEC 1.5.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, formatTip, roleName } from '../js/game/ui/strings.js';
import { HALF_CARD_MS } from '../js/game/ui/hud-messages.js';
import { RULES } from '../js/game/sim/tuning.js';
import { ROLES } from '../js/game/sim/contracts.js';

/** Every string reachable from STRINGS, with its path; functions are called with sample counts. */
function allStrings() {
  const out = [];
  const walk = (v, path) => {
    if (typeof v === 'string') out.push([path, v]);
    else if (typeof v === 'function') for (const n of [0, 1, 3]) walk(v(n), `${path}(${n})`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k);
  };
  walk(STRINGS, '');
  return out;
}

test('no line names the player, a team-mate or an opponent in the masculine', () => {
  // Words that only fit a man: the same hints and the same call to action are shown to the women's team.
  const masculine = /(^|[^\p{L}])(joueurs?|tireurs?|gardiens?|défenseurs?|attaquants?|coéquipiers?|porteurs?|jamais seuls?|es seuls?|débutants?|confirmés?)(?![\p{L}])/iu;
  const hits = allStrings().filter(([path, s]) => !path.startsWith('roles.') && masculine.test(s));
  assert.deepEqual(hits, [], `masculine wording: ${JSON.stringify(hits)}`);
});

test('the result title of a watched match differs from the "Fin du match" line above it', () => {
  assert.notEqual(STRINGS.result.over.toLowerCase(), STRINGS.hud.fullTime.toLowerCase());
  for (const k of ['win', 'lose', 'draw', 'shootoutWin', 'shootoutLose']) {
    assert.notEqual(STRINGS.result[k].toLowerCase(), STRINGS.hud.fullTime.toLowerCase(), k);
    assert.notEqual(STRINGS.result[k].toLowerCase(), STRINGS.hud.shootout.toLowerCase(), k);
  }
});

test('labels asked by the integration layer: replay and loading steps', () => {
  assert.equal(STRINGS.hud.replay, 'Ralenti');
  assert.equal(typeof STRINGS.loading.default, 'string');
  const steps = STRINGS.loading.steps;
  assert.deepEqual(Object.keys(steps), ['venue', 'lights', 'teams', 'warmup', 'ready']);
  for (const k of Object.keys(steps)) assert.ok(steps[k].length >= 4 && steps[k].length <= 30, `${k}: "${steps[k]}" fits the loading row`);
  assert.equal(new Set(Object.values(steps)).size, 5, 'five different labels');
});

test('typography: no long dash, a non-breaking space before high punctuation, tips fully resolved', () => {
  for (const [path, s] of allStrings()) {
    assert.ok(!/[\u2013\u2014]/.test(s), `${path}: dash in "${s}"`);
    assert.ok(!/ [:;!?]/.test(s), `${path}: plain space before punctuation in "${s}"`);
  }
  for (const name of Object.keys(STRINGS.tips)) {
    for (const mode of ['touch', 'kbd', 'pad']) {
      for (const context of ['attack', 'defence', 'shooter', 'keeper']) {
        const text = formatTip(STRINGS.tips[name], mode, context);
        assert.ok(!/[{}]/.test(text), `${name}/${mode}/${context}: "${text}"`);
      }
    }
  }
});

test('positions are named for the team on the court: feminine forms for the women, the default', () => {
  assert.deepEqual({ ...STRINGS.roles.F }, { GK: 'Gardienne', LW: 'Ailière gauche', LB: 'Arrière gauche', CB: 'Demi-centre', RB: 'Arrière droite', RW: 'Ailière droite', PV: 'Pivot' });
  assert.deepEqual({ ...STRINGS.roles.M }, { GK: 'Gardien', LW: 'Ailier gauche', LB: 'Arrière gauche', CB: 'Demi-centre', RB: 'Arrière droit', RW: 'Ailier droit', PV: 'Pivot' });
  for (const role of ROLES) {
    assert.ok(STRINGS.roles.F[role] && STRINGS.roles.M[role], `role ${role} has a name for both teams`);
    assert.equal(roleName(role, 'F'), STRINGS.roles.F[role]);
    assert.equal(roleName(role, 'M'), STRINGS.roles.M[role]);
    assert.equal(roleName(role), STRINGS.roles.F[role], 'the women\'s team is the default');
    assert.ok(!/(ailier|gardien|droit)(\s|$)/i.test(STRINGS.roles.F[role]), `masculine form for the women: ${STRINGS.roles.F[role]}`);
  }
  assert.equal(roleName('XX', 'F'), '');
});

test('the notices of the integration layer live here, and the half-time card lasts as long as the pause', () => {
  assert.equal(STRINGS.notice.loadFailed, 'Le chargement a échoué. Vérifie ta connexion, puis réessaie.');
  assert.equal(STRINGS.notice.back, 'Retour');
  assert.ok(STRINGS.hud.changeEnds.length > 5 && STRINGS.hud.changeEnds.length <= 24, 'a short line for the half-time card');
  // The second half must not be whistled under the card, and the card must not leave long before it.
  assert.equal(HALF_CARD_MS, Math.round(RULES.halfPause * 1000));
});

test('shoot-out, in goal: the hints say that a side may be chosen from the whistle on', () => {
  for (const text of [STRINGS.hud.keepHow, STRINGS.tips.keeper, STRINGS.help.rules[7][1]]) {
    assert.match(text, /dès le coup de sifflet/i, text);
    assert.ok(!/s’arme/.test(text), `still asks to wait for the wind-up: ${text}`);
  }
});
