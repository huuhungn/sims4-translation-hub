// W8-10 (db M2): another writer changes one row of a bulk approve or unapprove while the bulk call runs. The other
// writer holds its row lock in an open transaction until the bulk call waits for it, then commits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translations, translationVersions } from '@/db/schema';
import { bulkApproveTranslations, bulkUnapproveTranslations } from '@/services/workspace.service';
import type { TranslationStatus } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

const EDITOR = 'bulk@test';
const OTHER = 'other-editor@test';

async function waitForBlockedQuery() {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const blocked = await db.execute(sql`
      select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'
    `);
    if (blocked.length > 0) return;
    await sleep(25);
  }
  throw new Error('the bulk call never waited for the row lock');
}

/** Three rows in `from`; the second one is saved by another writer (new text, `savedAs`) in the middle of `bulk`. */
async function raceSecondRow<T>(
  from: TranslationStatus,
  savedAs: TranslationStatus,
  bulk: (ids: number[], editedBy: string) => Promise<T>,
) {
  const { rows } = await seedTranslationStatuses([from, from, from]);
  const ids = rows.map((row) => row.id);
  const saved = { version: rows[1].version + 1, vietnameseText: 'Bản lưu cùng lúc' };
  let call!: Promise<PromiseSettledResult<T>>;
  await db.transaction(async (tx) => {
    await tx.update(translations).set({ ...saved, status: savedAs, lastEditedBy: OTHER }).where(eq(translations.id, ids[1]));
    await tx.insert(translationVersions).values({ ...saved, translationId: ids[1], editedBy: OTHER });
    call = Promise.allSettled([bulk(ids, EDITOR)]).then(([settled]) => settled);
    await waitForBlockedQuery();
  });
  const settled = await call;
  const written = await db.select().from(translationVersions).where(eq(translationVersions.editedBy, EDITOR)).orderBy(asc(translationVersions.id));
  return {
    ids,
    settled,
    rows: (await db.select().from(translations).orderBy(asc(translations.id))).map((row) => [row.status, row.version, row.vietnameseText]),
    versions: written.map((row) => [row.translationId, row.version, row.vietnameseText]),
    audits: (await db.select().from(auditLog).where(eq(auditLog.performedBy, EDITOR)).orderBy(asc(auditLog.id))).map((row) => row.entityId),
    jobs: (await recordQueuedJobs()).length,
  };
}

const CASES = [
  { name: 'approve, the row is saved as a draft', from: 'pending', savedAs: 'human_edited', to: 'approved', second: 'written' },
  { name: 'approve, the row is approved by someone else', from: 'pending', savedAs: 'approved', to: 'approved', second: 'skipped' },
  { name: 'unapprove, the row is approved again with a new text', from: 'approved', savedAs: 'approved', to: 'needs_review', second: 'written' },
  { name: 'unapprove, the row is unapproved by someone else', from: 'approved', savedAs: 'needs_review', to: 'needs_review', second: 'skipped' },
] as const;

for (const { name, from, savedAs, to, second } of CASES) {
  test(`bulk ${name}: the row is ${second}, the other rows are written`, async () => {
    const { ids, settled, ...outcome } = await raceSecondRow<object>(from, savedAs, to === 'approved' ? bulkApproveTranslations : bulkUnapproveTranslations);
    assert.equal(settled.status, 'fulfilled');
    const seedText = `Bản dịch ${from}`;
    // A written row keeps the text of the concurrent save, at the next version.
    const secondRow = second === 'written' ? [to, 3, 'Bản lưu cùng lúc'] : [savedAs, 2, 'Bản lưu cùng lúc'];
    assert.deepEqual(outcome.rows, [[to, 2, seedText], secondRow, [to, 2, seedText]]);

    const writtenIds = second === 'written' ? ids : [ids[0], ids[2]];
    assert.deepEqual(outcome.versions, writtenIds.map((id) => (id === ids[1] ? [id, 3, 'Bản lưu cùng lúc'] : [id, 2, seedText])));
    assert.deepEqual(outcome.audits, writtenIds);
    assert.equal(outcome.jobs, writtenIds.length);

    const { updated, skippedCount, previousStatuses } = settled.value as Awaited<ReturnType<typeof bulkApproveTranslations>>;
    assert.deepEqual(updated.map((row) => [row.id, row.status, row.version]), outcome.versions.map(([id, version]) => [id, to, version]));
    assert.equal(skippedCount, ids.length - writtenIds.length);
    // What the undo sends back: the status the approve really replaced, not one read before the wait.
    if (to === 'approved') assert.deepEqual(previousStatuses, writtenIds.map((id) => ({ id, status: id === ids[1] ? savedAs : from })));
  });
}
