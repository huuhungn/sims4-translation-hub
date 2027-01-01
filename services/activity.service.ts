import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { addDays, HUB_TIME_ZONE } from '@/lib/activity-calendar';
import { DatabaseError } from '@/lib/errors';

// A status change writes a version with the text it found, and pre_autosave keeps the old text before an edit: no edits.
const IS_EDIT = sql`v.edit_source not in
  ('approve', 'bulk_approve', 'bulk_approve_undo', 'unapprove', 'bulk_unapprove', 'auto_approve_demotion', 'pre_autosave')`;

const inDays = (from: string, to: string) => sql`
  v.created_at >= (${from}::date)::timestamp at time zone ${HUB_TIME_ZONE}
  and v.created_at < (${addDays(to, 1)}::date)::timestamp at time zone ${HUB_TIME_ZONE}`;

/** Edits per day, days without an edit left out. */
export async function getDailyEdits(from: string, to: string): Promise<Array<{ day: string; count: number }>> {
  try {
    const rows = await db.execute<{ day: string; count: number }>(sql`
      select to_char(v.created_at at time zone ${HUB_TIME_ZONE}, 'YYYY-MM-DD') as day, count(*)::int as count
      from translation_versions v
      where ${inDays(from, to)} and ${IS_EDIT}
      group by 1 order by 1`);
    return [...rows];
  } catch (error) {
    throw new DatabaseError('Failed to count edits per day', error);
  }
}

export type PackActivity = { pack: string; rows: number; recent: number };

/** Every pack with its rows and how many of them were edited on or after `since`. Rows without a pack are mod rows. */
export async function getPackActivity(since: string, today: string): Promise<PackActivity[]> {
  try {
    const rows = await db.execute<PackActivity>(sql`
      select dlc_tag as pack, count(*)::int as rows,
        count(edited.translation_id)::int as recent
      from translations
      left join (
        select distinct v.translation_id from translation_versions v where ${inDays(since, today)} and ${IS_EDIT}
      ) edited on edited.translation_id = translations.id
      where dlc_tag is not null
      group by dlc_tag
      order by rows desc, dlc_tag`);
    return [...rows];
  } catch (error) {
    throw new DatabaseError('Failed to read the activity per pack', error);
  }
}

export type TextChange = {
  id: number;
  translationId: number;
  instanceId: string;
  pack: string | null;
  englishText: string;
  /** Null for the first text of a row. */
  previousText: string | null;
  text: string;
  at: string;
};

/** Text changes of a range of days, newest first, a page at a time by version id. */
export async function listTextChanges(input: {
  from: string;
  to: string;
  pack?: string;
  before?: number;
  limit?: number;
}): Promise<{ changes: TextChange[]; nextBefore: number | null }> {
  const limit = input.limit ?? 50;
  try {
    const rows = await db.execute<TextChange>(sql`
      select v.id, v.translation_id as "translationId", t.instance_id as "instanceId", t.dlc_tag as pack,
        t.english_text as "englishText", old.vietnamese_text as "previousText", v.vietnamese_text as text,
        to_char(v.created_at at time zone ${HUB_TIME_ZONE}, 'HH24:MI DD/MM/YYYY') as at
      from translation_versions v
      join translations t on t.id = v.translation_id
      left join lateral (
        select o.vietnamese_text from translation_versions o
        where o.translation_id = v.translation_id and o.version < v.version
        order by o.version desc limit 1
      ) old on true
      where ${inDays(input.from, input.to)} and ${IS_EDIT}
        and old.vietnamese_text is distinct from v.vietnamese_text
        ${input.pack ? sql`and t.dlc_tag = ${input.pack}` : sql``}
        ${input.before ? sql`and v.id < ${input.before}` : sql``}
      order by v.id desc
      limit ${limit + 1}`);
    const changes = [...rows];
    const more = changes.length > limit;
    if (more) changes.pop();
    return { changes, nextBefore: more ? changes[changes.length - 1].id : null };
  } catch (error) {
    throw new DatabaseError('Failed to list text changes', error);
  }
}

/** Edits of a range of days per pack, busiest first; null for the rows of mods. */
export async function getEditsByPack(from: string, to: string): Promise<Array<{ pack: string | null; count: number }>> {
  try {
    const rows = await db.execute<{ pack: string | null; count: number }>(sql`
      select t.dlc_tag as pack, count(*)::int as count
      from translation_versions v join translations t on t.id = v.translation_id
      where ${inDays(from, to)} and ${IS_EDIT}
      group by 1 order by 2 desc, 1`);
    return [...rows];
  } catch (error) {
    throw new DatabaseError('Failed to count edits per pack', error);
  }
}
