// Run: npm run check:visibility-sql-parity (needs Postgres from DATABASE_URL; touches no real table)
// Runs the ORDER BY score SQL on the shared fixtures and checks each number against scoreStringVisibility. A temp table
// shadows game_string_contexts inside one transaction that is rolled back, so the real table is never read or written.
// (Postgres refuses CREATE TEMP TABLE in a read-only transaction, hence the rollback.)
import assert from 'node:assert/strict';
import { sql, TransactionRollbackError } from 'drizzle-orm';
import { db } from '../db';
import { buildVisibilityScoreSql } from '../services/workspace-visibility';
import { VISIBILITY_FIXTURES } from './workspace-visibility.fixtures';

async function main() {
  const mismatches: string[] = [];
  await db
    .transaction(async (tx) => {
      await tx.execute(sql`create temp table game_string_contexts (string_key text primary key, contexts jsonb not null) on commit drop`);
      for (const [index, fixture] of VISIBILITY_FIXTURES.entries()) {
        const key = `0x${index.toString(16).toUpperCase().padStart(8, '0')}`;
        if (fixture.uses) {
          await tx.execute(sql`insert into game_string_contexts values (${key}, ${JSON.stringify(fixture.uses)}::jsonb)`);
        }
        const rows = (await tx.execute(sql`
          select ${buildVisibilityScoreSql({ scope: sql`v.scope`, text: sql`v.text`, contexts: sql`g.contexts` })} as score
          from (values (${fixture.scope}::text, ${fixture.text}::text, ${key}::text)) as v(scope, text, key)
          left join game_string_contexts g on g.string_key = v.key
        `)) as unknown as Array<{ score: number }>;
        if (Number(rows[0].score) !== fixture.score) mismatches.push(`${fixture.name}: sql ${rows[0].score}, expected ${fixture.score}`);
      }
      tx.rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof TransactionRollbackError)) throw error;
    });

  assert.deepEqual(mismatches, [], `ORDER BY score and scoreStringVisibility disagree:\n${mismatches.join('\n')}`);
  console.log(`visibility SQL parity passed (${VISIBILITY_FIXTURES.length} fixtures)`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
