// Run: npm run check:review-signal-sql-parity (needs Postgres from DATABASE_URL; read-only, touches no table)
// Runs the server filter SQL on the shared fixtures and checks each answer against the expected row badges. The source is
// built the way the workspace queries build it: the current lot51 English, else the saved translations.english_text.
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { buildReviewSignalWhere } from '../services/workspace-review-signal-sql';
import { REVIEW_SIGNAL_FIXTURES } from './review-signal-filters.fixtures';

async function main() {
  const mismatches: string[] = [];
  await db.transaction(
    async (tx) => {
      for (const fixture of REVIEW_SIGNAL_FIXTURES) {
        const source = sql`coalesce(v.current_english, v.saved_english)`;
        const rows = (await tx.execute(sql`
          select
            ${buildReviewSignalWhere('long_target', source, sql`v.target`)} as long_target,
            ${buildReviewSignalWhere('same_as_source', source, sql`v.target`)} as same_as_source
          from (values (${fixture.source}::text, ${fixture.savedEnglish ?? null}::text, ${fixture.target}::text))
            as v(current_english, saved_english, target)
        `)) as unknown as Array<{ long_target: boolean; same_as_source: boolean }>;
        const fromSql = rows[0];
        if (
          Boolean(fromSql.long_target) !== fixture.expect.includes('long_target') ||
          Boolean(fromSql.same_as_source) !== fixture.expect.includes('same_as_source')
        ) {
          mismatches.push(`${JSON.stringify(fixture)}: sql ${JSON.stringify(fromSql)}`);
        }
      }
    },
    { accessMode: 'read only' }
  );

  assert.deepEqual(mismatches, [], `server filter and row badges disagree:\n${mismatches.join('\n')}`);
  console.log(`review signal SQL parity passed (${REVIEW_SIGNAL_FIXTURES.length} fixtures)`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
