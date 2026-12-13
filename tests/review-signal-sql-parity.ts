// Run: npm run check:review-signal-sql-parity (needs Postgres from DATABASE_URL; read-only, touches no table)
// Runs the server filter SQL on fixed text pairs and compares each answer with getReviewSignals, the row badge logic.
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { getReviewSignals } from '../components/workspace/review-signals';
import { buildReviewSignalWhere } from '../services/workspace-review-signal-sql';
import { REVIEW_SIGNAL_FIXTURES } from './review-signal-filters.fixtures';

async function main() {
  const mismatches: string[] = [];
  await db.transaction(
    async (tx) => {
      for (const [source, target] of REVIEW_SIGNAL_FIXTURES) {
        const rows = (await tx.execute(sql`
          select
            ${buildReviewSignalWhere('long_target', sql`v.src`, sql`v.tgt`)} as long_target,
            ${buildReviewSignalWhere('same_as_source', sql`v.src`, sql`v.tgt`)} as same_as_source
          from (values (${source}::text, ${target}::text)) as v(src, tgt)
        `)) as unknown as Array<{ long_target: boolean; same_as_source: boolean }>;
        const kinds = new Set(getReviewSignals(source, target).map((signal) => signal.kind));
        const fromSql = rows[0];
        if (Boolean(fromSql.long_target) !== kinds.has('long_target') || Boolean(fromSql.same_as_source) !== kinds.has('same_as_source')) {
          mismatches.push(
            `${JSON.stringify(source)} -> ${JSON.stringify(target)}: sql ${JSON.stringify(fromSql)}, badges ${JSON.stringify([...kinds])}`
          );
        }
      }
    },
    { accessMode: 'read only' }
  );

  assert.deepEqual(mismatches, [], `server filter and row badges disagree:\n${mismatches.join('\n')}`);
  console.log(`review signal SQL parity passed (${REVIEW_SIGNAL_FIXTURES.length} pairs)`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
