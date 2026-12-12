import assert from 'node:assert/strict';
import { formatGameStringContext, normalizeGameStringKey } from '../lib/game-string-context';

assert.equal(normalizeGameStringKey('0x9b467b30'), '0x9B467B30');
assert.equal(normalizeGameStringKey('0XEB006'), '0x000EB006');
assert.equal(normalizeGameStringKey('EB006'), '0x000EB006');
assert.equal(normalizeGameStringKey('0x123456789'), null);
assert.equal(normalizeGameStringKey('not hex'), null);

assert.deepEqual(formatGameStringContext(null), []);
assert.deepEqual(formatGameStringContext({ contexts: [], genderSlots: [], genderLocales: [] }), []);

const buff = { pack: 'EP01', kind: 'tuning' as const, class: 'Buff', type: 'buff', name: 'Buff_Happy', field: 'buff_name' };
const lines = formatGameStringContext({
  contexts: [
    buff,
    { ...buff }, // duplicate uses collapse
    { pack: 'BG', kind: 'catalog', class: 'CatalogObject', type: 'object', name: '', field: 'catalog_name' },
    { pack: 'BG', kind: 'simdata', class: 'Objective', type: '', name: 'obj_1', field: 'tooltip' },
    { pack: 'BG', kind: 'simdata', class: 'Objective', type: '', name: 'obj_2', field: 'tooltip' },
  ],
  genderSlots: [0],
  genderLocales: ['FRE_FR', 'POL_PL', 'FRE_FR'],
});
assert.equal(
  lines[0],
  'gameUsage: buff_name of Buff Buff_Happy (EP01); Build/Buy object name; tooltip of Objective obj_1 (BG) (+1 more)'
);
assert.match(lines[1], /^genderHint: FRE_FR, POL_PL split this string by the gender of Sim 0; pick Vietnamese wording that fits either gender/);

// With a pronoun token of that slot in the source, the hint offers the branch pair the syntax check accepts.
const withPronoun = formatGameStringContext(
  { contexts: [], genderSlots: [0, 1], genderLocales: ['FRE_FR'] },
  '{0.SimFirstName} hugs {0.SimPronounObjective}'
);
assert.match(withPronoun[0], /write \{M0\.…\}\{F0\.…\} in place of that Sim's pronoun token\.$/);
assert.ok(!withPronoun[0].includes('{M1.'));

// Catalog entries found by the raw key scan name their kind instead of a field.
assert.deepEqual(
  formatGameStringContext({
    contexts: [{ pack: 'EP01', kind: 'catalog', class: 'wall pattern', type: 'D5F0F921', name: '', field: 'catalog_text' }],
    genderSlots: [],
    genderLocales: [],
  }),
  ['gameUsage: wall pattern text (name, description or unlock hint)']
);

console.log('game-string-context tests passed');
