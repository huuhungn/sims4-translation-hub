import { asc, sql, type SQL } from 'drizzle-orm';
import type { db } from '@/db';
import { translationArchive, translations, translationVersions } from '@/db/schema';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Locks the `translations` rows of a delete in id order (same order for every caller, so overlapping deletes cannot
 * deadlock) and returns their ids. A row it had to wait for is checked against `where` again.
 */
export async function lockTranslationsForDelete(tx: Transaction, where: SQL): Promise<number[]> {
  const rows = await tx
    .select({ id: translations.id })
    .from(translations)
    .where(where)
    .orderBy(asc(translations.id))
    .for('update');
  return rows.map((row) => row.id);
}

/** Matches a list of ids of any length: one text parameter, so the limit of 65,534 parameters does not apply. */
export function translationIdIn(ids: number[]): SQL {
  return sql`${translations.id} = any(${`{${ids.join(',')}}`}::int[])`;
}

/**
 * Copies rows and their versions into `translation_archive`. Call it in the delete transaction, after the rows are
 * locked `FOR UPDATE` and before the DELETE: the lock keeps an edit from adding a version that the delete would remove
 * without a copy.
 */
export async function archiveLockedTranslations(tx: Transaction, ids: number[], deletedBy: string): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`
    insert into ${translationArchive} (translation_id, translation, versions, deleted_by)
    select ${translations.id}, to_jsonb(${translations}), coalesce((
      select jsonb_agg(to_jsonb(${translationVersions}) order by ${translationVersions.version})
      from ${translationVersions}
      where ${translationVersions.translationId} = ${translations.id}
    ), '[]'::jsonb), ${deletedBy}
    from ${translations}
    where ${translationIdIn(ids)}
    order by ${translations.id}
  `);
}
