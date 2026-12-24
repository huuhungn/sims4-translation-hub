// Run: npm run test:review-signal-filters
// CI has no database, so this test pins the behaviour the server filter must match (the fixtures, run through the row
// badge logic) and checks the SQL is built from the same rules. The real-Postgres comparison of the SQL with these
// fixtures is npm run check:review-signal-sql-parity (local only, needs the stack up).
import assert from 'node:assert/strict';
import { readModuleSource } from './_lib/module-source';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { getReviewSignals, LONG_MIN_CHARS, LONG_RATIO, TOKEN_PATTERN } from '../domain/review-signals/review-signals';
import {
  buildReviewSignalWhere,
  JS_TRIM_CHARACTERS,
  WORKSPACE_CONTENT_FILTERS,
} from '../services/workspace-review-signal-sql';
import { WORKSPACE_CONTENT_FILTER_OPTIONS } from '../hooks/workspace/useWorkspaceScope';
import { fixtureRowSource, REVIEW_SIGNAL_FIXTURES } from './review-signal-filters.fixtures';

// 1. The fixtures' expected answers are what the row badges show (NBSP, upper-case Vietnamese, changed English).
for (const fixture of REVIEW_SIGNAL_FIXTURES) {
  const kinds = getReviewSignals(fixtureRowSource(fixture), fixture.target).map((signal) => signal.kind);
  assert.deepEqual(kinds, fixture.expect, JSON.stringify(fixture));
}

// 2. The SQL trims exactly the characters JS trim() removes: every BMP code point, both ways.
const trimmed = new Set<string>();
for (let code = 0; code <= 0xffff; code++) {
  const char = String.fromCharCode(code);
  if (code >= 0xd800 && code <= 0xdfff) continue;
  if (`${char}x${char}`.trim() === 'x') trimmed.add(char);
}
assert.deepEqual([...JS_TRIM_CHARACTERS].sort(), [...trimmed].sort());

// 3. The SQL uses the shared rules and constants.
const dialect = new PgDialect();
const same = dialect.sqlToQuery(buildReviewSignalWhere('same_as_source', sql`v.src`, sql`v.tgt`));
assert.match(same.sql, /normalize\(v\.src, NFC\)/);
assert.match(same.sql, /normalize\(v\.tgt, NFC\)/);
assert.match(same.sql, /lower\(btrim\(/);
assert.doesNotMatch(same.sql, /\\s/, 'no Postgres \\s: it misses NBSP');
assert.ok(same.params.includes(JS_TRIM_CHARACTERS));
assert.ok(same.params.includes(TOKEN_PATTERN.source), 'same_as_source strips the shared game-token pattern');
assert.ok(same.params.includes('[[:alpha:]]{2}'), 'same_as_source needs two letters, like the badge');

const long = dialect.sqlToQuery(buildReviewSignalWhere('long_target', sql`v.src`, sql`v.tgt`));
assert.ok(long.params.includes(TOKEN_PATTERN.source), 'long_target leaves game tokens out of the length');
assert.ok(long.params.includes(LONG_MIN_CHARS), 'long_target uses the shared minimum length');
assert.ok(long.params.includes(LONG_RATIO), 'long_target uses the shared ratio');
// Each visible length is computed once per row.
assert.equal(long.sql.match(/regexp_replace\(/g)?.length, 2);

// Without an explicit target the filter reads what the row shows: saved Vietnamese text, else the AI suggestion.
const defaultTarget = dialect.sqlToQuery(buildReviewSignalWhere('same_as_source', sql`v.src`));
assert.match(defaultTarget.sql, /coalesce\(nullif\("translations"\."vietnamese_text", ''\), "translations"\."ai_suggestion"\)/);

// 4. Both query paths filter on the source the row shows: the current lot51 text, else the saved English.
const service = readModuleSource('services/workspace.service.ts').replace(/\r\n/g, '\n'); // Windows checkouts use CRLF
const rowSource = 'sql`coalesce(${lot51StringSources.value}, ${translations.englishText})`';
assert.equal(service.split(`buildContentWhere(\n      scope.content,\n      ${rowSource}\n    )`).length - 1, 2);
assert.ok(service.includes(`sourceText: sql<string>${rowSource.slice(3)}`), 'the row source the badge reads');

// 5. One list of values everywhere: the service, the client hook, and the three routes that accept a content filter.
assert.deepEqual([...WORKSPACE_CONTENT_FILTER_OPTIONS], [...WORKSPACE_CONTENT_FILTERS]);
for (const route of [
  'app/api/workspace/strings/route.ts',
  'app/api/workspace/batch-translate/route.ts',
  'app/api/workspace/evaluate/route.ts',
]) {
  assert.match(readModuleSource(route), /content: z\.enum\(WORKSPACE_CONTENT_FILTERS\)/, route);
}

// The workspace page offers both filters, so the list is filtered on the server rather than in the browser.
const page = readModuleSource('app/workspace/page.tsx');
assert.match(page, /id: 'long_target'/);
assert.match(page, /id: 'same_as_source'/);

console.log(`review signal filter tests passed (${REVIEW_SIGNAL_FIXTURES.length} fixtures)`);
