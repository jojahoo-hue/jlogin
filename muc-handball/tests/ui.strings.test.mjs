// The French text of the game UI (js/game/ui/strings.js), checked without a browser: wording that
// must stay neutral (the women's team is the default and the same lines serve both teams), the
// labels the integration layer relies on, and the typographic rules of SPEC 1.5.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, formatTip } from '../js/game/ui/strings.js';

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
