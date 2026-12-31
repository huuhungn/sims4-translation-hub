import { db } from '@/db';
import { translationMemory, translations } from '@/db/schema';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { toHexInstanceId } from '@/domain/stbl/instance-key';
import { DatabaseError } from '@/lib/errors';
import type { CommunityTmEntry } from '@/lib/community-tm-import';
import { currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';

// Imported community pairs live in translation_memory as unreviewed reference rows. Nothing else reads this table,
// so they never reach approved translations, semantic memory or RAG.
const COMMUNITY_TM_CATEGORY_PREFIX = 'community:';
const BATCH_SIZE = 1000;
// The unique (english_term, vietnamese_term) btree entry has to stay under Postgres' ~2.7 KB limit.
const MAX_PAIR_BYTES = 2000;

export type CommunityTmMatch = {
  id: number;
  englishText: string;
  vietnameseText: string;
  /** Origin label, e.g. "community:MyMod.dct". */
  label: string;
};

function buildCommunityTmCategory(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.replace(/\p{Cc}/gu, '').trim() || 'upload';
  return `${COMMUNITY_TM_CATEGORY_PREFIX}${base.slice(0, 80)}`;
}

// The form getCommunityTmMatches looks up.
function normalizeSourceText(text: string): string {
  return text.replace(/\r/g, '').trim();
}

/** English by entry key, for the keys whose rows all have the same current source text. */
async function loadUnambiguousSources(keys: Set<string>): Promise<Map<string, string>> {
  const texts = new Map<string, Set<string>>();
  const instanceIds = Array.from(keys, (key) => toHexInstanceId(`0x${key}`));
  for (let offset = 0; offset < instanceIds.length; offset += BATCH_SIZE) {
    const rows = await db
      .select({ instanceId: translations.instanceId, sourceText: currentSourceTextAtReviewSql() })
      .from(translations)
      .where(inArray(translations.instanceId, instanceIds.slice(offset, offset + BATCH_SIZE)));
    for (const row of rows) {
      const key = row.instanceId.slice(2).toLowerCase();
      texts.set(key, (texts.get(key) ?? new Set()).add(normalizeSourceText(row.sourceText ?? '')));
    }
  }

  const sources = new Map<string, string>();
  for (const [key, values] of texts) {
    if (values.size === 1) sources.set(key, [...values][0]);
  }
  return sources;
}

export async function importCommunityTmEntries(
  entries: CommunityTmEntry[],
  filename: string
): Promise<{ inserted: number; skipped: number }> {
  const category = buildCommunityTmCategory(filename);
  const keysToResolve = new Set<string>();
  for (const entry of entries) {
    if (entry.source === undefined) keysToResolve.add(entry.key);
  }

  let inserted = 0;
  try {
    const sourcesByKey = await loadUnambiguousSources(keysToResolve);
    const seen = new Set<string>();
    const rows: Array<typeof translationMemory.$inferInsert> = [];
    for (const entry of entries) {
      const source = entry.source ?? sourcesByKey.get(entry.key);
      if (!source || source === entry.target) continue;
      const key = `${source}\u0000${entry.target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (Buffer.byteLength(source) + Buffer.byteLength(entry.target) > MAX_PAIR_BYTES) continue;
      rows.push({ englishTerm: source, vietnameseTerm: entry.target, category, isApproved: false });
    }

    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      const result = await db
        .insert(translationMemory)
        .values(rows.slice(offset, offset + BATCH_SIZE))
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
  const text = normalizeSourceText(sourceText);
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
