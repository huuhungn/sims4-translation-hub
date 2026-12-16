// Run: npm run test:workspace-visibility
// CI has no database, so this pins the score on the fixtures and checks the SQL is built from the same weights. The
// real-Postgres comparison of the SQL with these fixtures is tests/db/workspace-visibility.db.test.ts (npm run test:db,
// run by the CI db job).
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { WORKSPACE_SORT_OPTIONS } from '../hooks/workspace/useWorkspaceScope';
import {
  buildVisibilityScoreSql,
  parseVisibilityOffset,
  scoreStringVisibility,
  VISIBILITY_WEIGHTS,
  WORKSPACE_SORTS,
} from '../services/workspace-visibility';
import { VISIBILITY_FIXTURES } from './workspace-visibility.fixtures';

// 1. The score on every fixture.
for (const fixture of VISIBILITY_FIXTURES) {
  assert.equal(scoreStringVisibility(fixture), fixture.score, fixture.name);
}

// 2. The order reviewers see: names and notifications of the base game, then pack strings, descriptions, strings the
// game does not use, and internal names last.
const byName = new Map(VISIBILITY_FIXTURES.map((fixture) => [fixture.name, fixture.score]));
const score = (name: string) => byName.get(name) as number;
assert.ok(score('base game interaction name') > score('pack notification'));
assert.ok(score('pack notification') > score('long description'));
assert.ok(score('long description') > score('no game data'));
for (const fixture of VISIBILITY_FIXTURES) {
  if (fixture.name !== 'internal name') assert.ok(score('internal name') < fixture.score, fixture.name);
}

// 3. The SQL reads the same weights and rules.
const query = new PgDialect().sqlToQuery(buildVisibilityScoreSql({ scope: sql`t.scope`, text: sql`t.text`, contexts: sql`g.contexts` }));
for (const pack of VISIBILITY_WEIGHTS.packs) {
  assert.ok(query.params.includes(pack.pattern), pack.pattern);
  assert.match(query.sql, new RegExp(`then ${pack.weight}\\b`));
}
for (const tier of VISIBILITY_WEIGHTS.useTiers) assert.match(query.sql, new RegExp(`then ${tier.weight}\\b|else ${tier.weight}\\b`));
assert.ok(query.params.some((param) => typeof param === 'string' && param.includes('like_regex "name|title" flag "i"')));
assert.match(query.sql, /jsonb_path_exists\(g\.contexts, \$\d+::jsonpath\)/);
assert.match(query.sql, /char_length\(t\.text\) <= 30/);
assert.ok(query.params.includes('^[A-Za-z0-9]+(_[A-Za-z0-9]+)+$'));

// 4. The offset cursor: digits only and small; anything else falls back to the page number.
assert.equal(parseVisibilityOffset('0'), 0);
assert.equal(parseVisibilityOffset('120'), 120);
assert.equal(parseVisibilityOffset('99999999'), 99999999);
for (const bad of ['', '-1', '1.5', '1e20', '100000000000000000000', '100000000', 'abc', undefined]) {
  assert.equal(parseVisibilityOffset(bad), null, String(bad));
}

// 5. The browser's list of sorts matches the server's.
assert.deepEqual([...WORKSPACE_SORT_OPTIONS], [...WORKSPACE_SORTS]);

console.log(`workspace visibility passed (${VISIBILITY_FIXTURES.length} fixtures)`);
