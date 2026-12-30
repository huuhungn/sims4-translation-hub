import { and, asc, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { dictionaryReferenceEmbeddings, lot51StringSources } from '@/db/schema';
import { env } from '@/lib/env';
import {
  EMBEDDING_VECTOR_ANN_DIMENSIONS,
  EMBEDDING_VECTOR_ANN_SQL_TYPE,
  EMBEDDING_VECTOR_SQL_TYPE,
} from '@/lib/embedding-config';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { isJobCancellationError } from '@/lib/job-cancellation';
import { buildDictionaryEmbeddingInput, compactDictionaryTextForEmbedding } from './embedding-input';
import { embedDictionaryReferenceText } from './indexer.service';
import { getCrossLocaleReferenceLocaleRank, normalizeLimit } from './locale-config';
import { getActiveDictionarySourceFilter, getCurrentEmbeddingVersionFilter } from './runs.service';

export interface DictionaryReferenceMatch {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  text: string;
  distance: number | null;
  matchType: 'exact_instance' | 'vector' | 'lexical';
}

export async function getExactDictionaryReferences(input: {
  instanceId: string;
  pack?: string | null;
  limit?: number;
}): Promise<DictionaryReferenceMatch[]> {
  const limit = normalizeLimit(input.limit, 12, 50);
  const candidateLimit = Math.max(limit * 3, 50);
  const whereExpr = input.pack
    ? and(eq(lot51StringSources.instanceId, input.instanceId), eq(lot51StringSources.pack, input.pack), getActiveDictionarySourceFilter())
    : and(eq(lot51StringSources.instanceId, input.instanceId), getActiveDictionarySourceFilter());

  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
    })
    .from(lot51StringSources)
    .where(whereExpr)
    .orderBy(
      input.pack ? sql`case when ${lot51StringSources.pack} = ${input.pack} then 0 else 1 end` : asc(lot51StringSources.pack),
      asc(lot51StringSources.lang)
    )
    .limit(candidateLimit);

  return rows
    .sort((left, right) => {
      if (input.pack) {
        const leftPackRank = left.pack === input.pack ? 0 : 1;
        const rightPackRank = right.pack === input.pack ? 0 : 1;
        if (leftPackRank !== rightPackRank) return leftPackRank - rightPackRank;
      } else {
        const packSort = left.pack.localeCompare(right.pack);
        if (packSort !== 0) return packSort;
      }

      const localeRankSort =
        getCrossLocaleReferenceLocaleRank(left.locale) - getCrossLocaleReferenceLocaleRank(right.locale);
      if (localeRankSort !== 0) return localeRankSort;

      return left.locale.localeCompare(right.locale) || left.sourceId.localeCompare(right.sourceId);
    })
    .slice(0, limit)
    .map((row) => ({
      ...row,
      distance: null,
      matchType: 'exact_instance',
    }));
}

type DictionaryReferenceVectorRow = Omit<DictionaryReferenceMatch, 'matchType'> & { distance: number };

function buildPgVectorLiteral(values: number[]): string {
  return `[${values.join(',')}]`;
}

function buildDictionaryReferenceFullDistanceSql(vectorString: string) {
  return sql<number>`${dictionaryReferenceEmbeddings.embedding} <=> ${vectorString}::${sql.raw(
    EMBEDDING_VECTOR_SQL_TYPE
  )}`;
}

function buildDictionaryReferenceAnnDistanceSql(vectorString: string) {
  return sql<number>`subvector(${dictionaryReferenceEmbeddings.embedding}, 1, ${sql.raw(
    String(EMBEDDING_VECTOR_ANN_DIMENSIONS)
  )})::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)} <=> ${vectorString}::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)}`;
}

function rerankDictionaryReferenceRows(rows: DictionaryReferenceVectorRow[]): DictionaryReferenceVectorRow[] {
  return rows.filter((row) => Number.isFinite(row.distance)).sort((left, right) => left.distance - right.distance);
}

function buildDictionaryReferenceSelect(vectorString: string, extraWhere?: SQL<unknown>) {
  const distance = buildDictionaryReferenceFullDistanceSql(vectorString);

  return db
    .select({
      sourceId: dictionaryReferenceEmbeddings.sourceId,
      instanceId: dictionaryReferenceEmbeddings.instanceId,
      instanceIdShort: dictionaryReferenceEmbeddings.instanceIdShort,
      pack: dictionaryReferenceEmbeddings.pack,
      locale: dictionaryReferenceEmbeddings.locale,
      text: dictionaryReferenceEmbeddings.text,
      distance,
    })
    .from(dictionaryReferenceEmbeddings)
    .where(
      and(
        eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
        getCurrentEmbeddingVersionFilter(),
        sql`exists (
          select 1
          from "lot51_string_sources" lss
          where lss."id" = ${dictionaryReferenceEmbeddings.sourceId}
            and coalesce(lss."source_lifecycle", 'active') = 'active'
        )`,
        extraWhere
      )
    );
}

function buildLexicalDictionaryTerms(englishText: string): string[] {
  return compactDictionaryTextForEmbedding(englishText)
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 4)
    .filter((term, index, all) => all.indexOf(term) === index)
    .slice(0, 8);
}

function shouldUseLexicalDictionaryPreflight(englishText: string, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const compactText = compactDictionaryTextForEmbedding(englishText);
  return compactText.length <= 140 || terms.length <= 4;
}

function hasEnoughLexicalDictionaryPreflightMatches(
  matches: DictionaryReferenceMatch[],
  limit: number,
  termCount: number
): boolean {
  if (termCount <= 1) return false;
  const requiredMatches = Math.min(limit, Math.max(2, Math.min(4, termCount + 1)));
  return matches.length >= requiredMatches;
}

function shouldBlendLexicalDictionaryMatches(matches: DictionaryReferenceMatch[], limit: number): boolean {
  if (matches.length < limit) return true;
  const bestDistance = matches.find((match) => match.matchType === 'vector')?.distance;
  return typeof bestDistance !== 'number' || !Number.isFinite(bestDistance) || bestDistance > 0.08;
}

function countLexicalTermCoverage(text: string, terms: string[]): number {
  const normalized = compactDictionaryTextForEmbedding(text).toLowerCase();
  return terms.reduce((total, term) => (
    normalized.includes(term.toLowerCase()) ? total + 1 : total
  ), 0);
}

function shouldKeepTopVectorBeforeLexical(match: DictionaryReferenceMatch | undefined, terms: string[]): boolean {
  if (!match || match.matchType !== 'vector') return false;
  if (typeof match.distance === 'number' && Number.isFinite(match.distance) && match.distance <= 0.08) {
    return true;
  }

  return countLexicalTermCoverage(match.text, terms) >= Math.min(3, Math.ceil(terms.length * 0.4));
}

async function getLexicalDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit: number;
  excludeSourceIds?: Set<string>;
}): Promise<DictionaryReferenceMatch[]> {
  const terms = buildLexicalDictionaryTerms(input.englishText);
  if (terms.length === 0) return [];

  const textMatches = or(...terms.map((term) => ilike(lot51StringSources.value, `%${term}%`)));
  const lexicalScore = sql<number>`(${sql.join(
    terms.map((term) => sql`case when ${lot51StringSources.value} ilike ${`%${term}%`} then 1 else 0 end`),
    sql` + `
  )})`;
  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
      lexicalScore,
    })
    .from(lot51StringSources)
    .where(
      and(
        eq(lot51StringSources.lang, 'English'),
        getActiveDictionarySourceFilter(),
        input.pack ? eq(lot51StringSources.pack, input.pack) : undefined,
        textMatches
      )
    )
    .orderBy(desc(lexicalScore), sql`length(${lot51StringSources.value}) asc`, asc(lot51StringSources.pack), asc(lot51StringSources.id))
    .limit(Math.max(input.limit * 8, 40));

  const seen = input.excludeSourceIds ?? new Set<string>();
  const matches: DictionaryReferenceMatch[] = [];
  const minimumLexicalScore = Math.min(2, terms.length);
  for (const row of rows) {
    if (Number(row.lexicalScore ?? 0) < minimumLexicalScore) continue;
    if (seen.has(row.sourceId)) continue;
    seen.add(row.sourceId);
    matches.push({
      sourceId: row.sourceId,
      instanceId: row.instanceId,
      instanceIdShort: row.instanceIdShort,
      pack: row.pack,
      locale: row.locale,
      text: row.text,
      distance: null,
      matchType: 'lexical',
    });
    if (matches.length >= input.limit) break;
  }

  return matches;
}

export async function getDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<DictionaryReferenceMatch[]> {
  try {
    const limit = normalizeLimit(input.limit, 8, 30);
    const candidateLimit = Math.min(Math.max(limit * 20, 120), 600);
    const queryInput = buildDictionaryEmbeddingInput({
      value: input.englishText,
      pack: input.pack ?? 'BASE_GAME',
      lang: 'English',
    });
    if (queryInput.lowInformation) {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit,
      });
    }

    const lexicalTerms = buildLexicalDictionaryTerms(input.englishText);
    let prefetchedLexicalRows: DictionaryReferenceMatch[] = [];
    if (shouldUseLexicalDictionaryPreflight(input.englishText, lexicalTerms)) {
      prefetchedLexicalRows = await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: Math.min(limit, 6),
      });
      if (hasEnoughLexicalDictionaryPreflightMatches(prefetchedLexicalRows, limit, lexicalTerms.length)) {
        return prefetchedLexicalRows.slice(0, limit);
      }
    }

    const queryEmbedding = await embedDictionaryReferenceText(queryInput, {
      reuseStoredVector: true,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
    });
    const vectorString = buildPgVectorLiteral(queryEmbedding.embedding);
    const annVectorString = buildPgVectorLiteral(queryEmbedding.embedding.slice(0, EMBEDDING_VECTOR_ANN_DIMENSIONS));
    const annDistance = buildDictionaryReferenceAnnDistanceSql(annVectorString);
    const seen = new Set<string>();
    const results: DictionaryReferenceMatch[] = [];

    const appendVectorRows = (rows: DictionaryReferenceVectorRow[]) => {
      for (const row of rows) {
        if (!isRelevantVectorDistance(row.distance)) continue;
        if (seen.has(row.sourceId)) continue;
        seen.add(row.sourceId);
        results.push({ ...row, matchType: 'vector' });
        if (results.length >= limit) break;
      }
    };

    if (input.pack) {
      const preferredRows = await buildDictionaryReferenceSelect(vectorString, eq(dictionaryReferenceEmbeddings.pack, input.pack))
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(preferredRows));
    }

    if (results.length < limit) {
      const fallbackRows = await buildDictionaryReferenceSelect(vectorString)
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(fallbackRows));
    }

    if (shouldBlendLexicalDictionaryMatches(results, limit)) {
      if (results.length >= limit && shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms)) {
        return results;
      }
      const lexicalRows = prefetchedLexicalRows.length > 0
        ? prefetchedLexicalRows.filter((match) => !seen.has(match.sourceId)).slice(0, Math.min(limit, 4))
        : await getLexicalDictionaryReferenceMatches({
          englishText: input.englishText,
          pack: input.pack,
          limit: Math.min(limit, 4),
          excludeSourceIds: seen,
        });
      if (lexicalRows.length > 0) {
        const strongVectorPrefix = shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms) ? results.slice(0, 1) : [];
        const lexicalSeen = new Set(strongVectorPrefix.map((match) => match.sourceId));
        const blended = [...strongVectorPrefix];

        for (const match of lexicalRows) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }
        for (const match of results) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }

        return blended.slice(0, limit);
      }
    }

    return results;
  } catch (error) {
    if (input.signal?.aborted || isJobCancellationError(error)) {
      throw error;
    }
    console.warn('[DictionaryReference] Failed to retrieve vector dictionary references.', error instanceof Error ? error.message : String(error));
    try {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: normalizeLimit(input.limit, 8, 30),
      });
    } catch (fallbackError) {
      console.warn(
        '[DictionaryReference] Failed to retrieve lexical dictionary references.',
        fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      );
      return [];
    }
  }
}
