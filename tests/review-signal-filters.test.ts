// Run: npm run test:review-signal-filters
// Checks without a database that the server filters for "long target" and "same as English" are built from the same
// rules as the row badges. The real-Postgres parity check is npm run check:review-signal-sql-parity (needs the stack up).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { LONG_MIN_CHARS, LONG_RATIO, TOKEN_PATTERN } from '../components/workspace/review-signals';
import { buildReviewSignalWhere, WORKSPACE_CONTENT_FILTERS } from '../services/workspace-review-signal-sql';
import { WORKSPACE_CONTENT_FILTER_OPTIONS } from '../hooks/workspace/useWorkspaceScope';

const dialect = new PgDialect();

const same = dialect.sqlToQuery(buildReviewSignalWhere('same_as_source', sql`v.src`, sql`v.tgt`));
assert.match(same.sql, /normalize\(coalesce\(v\.src, ''\), NFC\)/);
assert.match(same.sql, /normalize\(coalesce\(v\.tgt, ''\), NFC\)/);
assert.match(same.sql, /lower\(.*\) = lower\(/);
assert.ok(same.params.includes(TOKEN_PATTERN.source), 'same_as_source strips the shared game-token pattern');
assert.ok(same.params.includes('[[:alpha:]]{2}'), 'same_as_source needs two letters, like the badge');

const long = dialect.sqlToQuery(buildReviewSignalWhere('long_target', sql`v.src`, sql`v.tgt`));
assert.match(long.sql, /char_length\(/);
assert.ok(long.params.includes(TOKEN_PATTERN.source), 'long_target leaves game tokens out of the length');
assert.ok(long.params.includes(LONG_MIN_CHARS), 'long_target uses the shared minimum length');
assert.ok(long.params.includes(LONG_RATIO), 'long_target uses the shared ratio');

// Without an explicit target the filter reads what the row shows: saved Vietnamese text, else the AI suggestion.
const defaultTarget = dialect.sqlToQuery(buildReviewSignalWhere('same_as_source', sql`v.src`));
assert.match(defaultTarget.sql, /coalesce\(nullif\("translations"\."vietnamese_text", ''\), "translations"\."ai_suggestion"\)/);

// One list of values everywhere: the service, the client hook, and the three routes that accept a content filter.
assert.deepEqual([...WORKSPACE_CONTENT_FILTER_OPTIONS], [...WORKSPACE_CONTENT_FILTERS]);
for (const route of [
  'app/api/workspace/strings/route.ts',
  'app/api/workspace/batch-translate/route.ts',
  'app/api/workspace/evaluate/route.ts',
]) {
  assert.match(readFileSync(route, 'utf8'), /content: z\.enum\(WORKSPACE_CONTENT_FILTERS\)/, route);
}

// The workspace page offers both filters, so the list is filtered on the server rather than in the browser.
const page = readFileSync('app/workspace/page.tsx', 'utf8');
assert.match(page, /id: 'long_target'/);
assert.match(page, /id: 'same_as_source'/);

console.log('review signal filter tests passed');
