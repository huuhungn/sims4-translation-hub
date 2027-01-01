// Edits per day, per pack and the list of text changes on seed versions: Vietnamese days, approvals and unchanged
// saves left out, the previous text of a row, and paging by version id.
import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from '@/db';
import { translationVersions } from '@/db/schema';
import { getDailyEdits, getEditsByPack, getPackActivity, listTextChanges } from '@/services/activity.service';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations, spend } from './seed';

registerTestDatabaseHooks();

async function seedVersions() {
  const [city, base, status] = await seedTranslations([
    { dlcTag: 'EP03', englishText: 'Lot', vietnameseText: 'Lô đất', lastEditedAt: new Date('2026-12-31T17:30:00Z') },
    { dlcTag: 'BASE_GAME', englishText: 'Undo', vietnameseText: 'Hoàn tác', lastEditedAt: new Date('2026-12-01T00:00:00Z') },
    { dlcTag: 'EP04', englishText: 'Pet', vietnameseText: 'Thú cưng', lastEditedAt: new Date('2026-12-31T18:00:00Z') },
  ]);
  const version = (translationId: number, n: number, vietnameseText: string, editSource: string, at: string) => ({
    translationId, version: n, vietnameseText, editSource, editedBy: 'editor@test', createdAt: new Date(at),
  });
  spend(9);
  const rows = await db.insert(translationVersions).values([
    version(city.id, 1, 'Lô', 'autosave', '2026-12-31T16:59:00Z'), // 23:59 on 31 December in Vietnam
    version(city.id, 2, 'Lô đất', 'autosave', '2026-12-31T17:30:00Z'), // 00:30 on 1 January
    version(city.id, 3, 'Lô đất', 'approve', '2026-12-31T17:31:00Z'),
    version(base.id, 1, 'Hoàn tác', 'autosave', '2026-12-31T18:00:00Z'),
    version(base.id, 2, 'Hoàn tác', 'autosave', '2026-12-31T18:01:00Z'), // a save that changed nothing
    // Status changes and the copy of the old text before an edit count nowhere.
    version(status.id, 1, 'Thú nuôi', 'pre_autosave', '2026-12-31T18:02:00Z'),
    version(status.id, 2, 'Thú nuôi', 'bulk_unapprove', '2026-12-31T18:03:00Z'),
    version(status.id, 3, 'Thú nuôi', 'bulk_approve_undo', '2026-12-31T18:04:00Z'),
    version(status.id, 4, 'Thú nuôi', 'auto_approve_demotion', '2026-12-31T18:05:00Z'),
  ]).returning({ id: translationVersions.id });
  return { city, base, ids: rows.map((row) => row.id) };
}

test('edits count on their day in Vietnam, without approvals', async () => {
  await seedVersions();
  assert.deepEqual(await getDailyEdits('2026-12-31', '2027-01-01'), [
    { day: '2026-12-31', count: 1 },
    { day: '2027-01-01', count: 3 },
  ]);
  assert.deepEqual(await getEditsByPack('2027-01-01', '2027-01-01'), [{ pack: 'BASE_GAME', count: 2 }, { pack: 'EP03', count: 1 }]);
  assert.deepEqual(await getPackActivity('2027-01-01', '2027-01-01'), [
    { pack: 'BASE_GAME', rows: 1, recent: 1 },
    { pack: 'EP03', rows: 1, recent: 1 },
    { pack: 'EP04', rows: 1, recent: 0 },
  ]);
});

test('a change shows the text before it, and saves without a change are left out', async () => {
  const { city, ids } = await seedVersions();
  const all = await listTextChanges({ from: '2026-12-31', to: '2027-01-01' });
  assert.deepEqual(all.changes.map((row) => [row.id, row.previousText, row.text]), [
    [ids[3], null, 'Hoàn tác'],
    [ids[1], 'Lô', 'Lô đất'],
    [ids[0], null, 'Lô'],
  ]);
  assert.equal(all.nextBefore, null);
  assert.equal(all.changes[1].at, '00:30 01/01/2027');

  const first = await listTextChanges({ from: '2026-12-31', to: '2027-01-01', limit: 2 });
  assert.equal(first.nextBefore, ids[1]);
  const second = await listTextChanges({ from: '2026-12-31', to: '2027-01-01', limit: 2, before: ids[1] });
  assert.deepEqual(second.changes.map((row) => row.id), [ids[0]]);

  const pack = await listTextChanges({ from: '2026-12-31', to: '2027-01-01', pack: 'EP03' });
  assert.deepEqual([...new Set(pack.changes.map((row) => row.translationId))], [city.id]);
});
