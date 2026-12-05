import { db } from '@/db';
import { translationMemory } from '@/db/schema';
import { and, eq, like, sql } from 'drizzle-orm';
import { DatabaseError } from '@/lib/errors';
import type { CommunityTmEntry } from '@/lib/community-tm-import';

// Imported community pairs live in translation_memory as unreviewed reference rows. Nothing else reads this table,
// so they never reach approved translations, semantic memory or RAG.
export const COMMUNITY_TM_CATEGORY_PREFIX = 'community:';
const INSERT_BATCH_SIZE = 1000;
// The unique (english_term, vietnamese_term) btree entry has to stay under Postgres' ~2.7 KB limit.
const MAX_PAIR_BYTES = 2000;

export type CommunityTmMatch = {
  id: number;
  englishText: string;
  vietnameseText: string;
  /** Origin label, e.g. "community:MyMod.dct". */
  label: string;
};

export function buildCommunityTmCategory(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.replace(/\p{Cc}/gu, '').trim() || 'upload';
  return `${COMMUNITY_TM_CATEGORY_PREFIX}${base.slice(0, 80)}`;
}

export async function importCommunityTmEntries(
  entries: CommunityTmEntry[],
  filename: string
): Promise<{ inserted: number; skipped: number }> {
  const category = buildCommunityTmCategory(filename);
  const seen = new Set<string>();
  const rows: Array<typeof translationMemory.$inferInsert> = [];
  for (const entry of entries) {
    const key = `${entry.source}\u0000${entry.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (Buffer.byteLength(entry.source) + Buffer.byteLength(entry.target) > MAX_PAIR_BYTES) continue;
    rows.push({ englishTerm: entry.source, vietnameseTerm: entry.target, category, isApproved: false });
  }

  let inserted = 0;
  try {
    for (let offset = 0; offset < rows.length; offset += INSERT_BATCH_SIZE) {
      const result = await db
        .insert(translationMemory)
        .values(rows.slice(offset, offset + INSERT_BATCH_SIZE))
        .onConflictDoNothing({ target: [translationMemory.englishTerm, translationMemory.vietnameseTerm] })
        .returning({ id: translationMemory.id });
      inserted += result.length;
    }
  } catch (error) {
    throw new DatabaseError('Failed to import community translation memory', error);
  }

  return { inserted, skipped: entries.length - inserted };
}

/**
 * Community reference pairs for a source text: exact English match on the indexed column first; only when that finds
 * nothing, a case-insensitive exact match (lower() has no index, so that fallback scans the table).
 */
export async function getCommunityTmMatches(sourceText: string, limit = 5): Promise<CommunityTmMatch[]> {
  const text = sourceText.replace(/\r/g, '').trim();
  if (!text) return [];

  const select = () =>
    db
      .select({
        id: translationMemory.id,
        englishText: translationMemory.englishTerm,
        vietnameseText: translationMemory.vietnameseTerm,
        label: translationMemory.category,
      })
      .from(translationMemory);
  const communityOnly = like(translationMemory.category, `${COMMUNITY_TM_CATEGORY_PREFIX}%`);

  try {
    let rows = await select().where(and(eq(translationMemory.englishTerm, text), communityOnly)).limit(limit);
    if (rows.length === 0) {
      rows = await select()
        .where(and(sql`lower(${translationMemory.englishTerm}) = ${text.toLowerCase()}`, communityOnly))
        .limit(limit);
    }
    return rows;
  } catch (error) {
    console.error('[CommunityTm] Failed to load community reference matches', error);
    return [];
  }
}
