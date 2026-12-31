import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, projects, semanticTranslationMemory, translations } from '@/db/schema';
import { DatabaseError, NotFoundError, getErrorMessage } from '@/lib/errors';
import { env } from '@/lib/env';
import { containsPattern } from '@/lib/like-pattern';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { getSemanticIndexQueue } from '@/lib/queue';
import { embedTextWithOllama } from './context.service';
import { currentSourceHashAtReviewSql, currentSourceReviewSnapshotSql } from './source-snapshot.service';
import { getPackDisplayName } from '@/lib/sims-reference';
import { generateGenderVariants } from '@/lib/pronoun-patterns';
import type { ProjectKind, SemanticTranslationMatch, SourceScopeKind } from '@/types';

export interface SemanticMemoryListOptions {
  q?: string;
  projectKind?: ProjectKind;
  projectId?: string;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string;
  scopePrefix?: string;
  page?: number;
  pageSize?: number;
  sort?: 'updatedAt' | 'englishText' | 'vietnameseText';
  direction?: 'asc' | 'desc';
}

const SEMANTIC_LEXICAL_STOPWORDS = new Set([
  'about',
  'after',
  'again',
  'also',
  'been',
  'being',
  'because',
  'before',
  'between',
  'could',
  'does',
  'doing',
  'done',
  'either',
  'from',
  'have',
  'having',
  'into',
  'just',
  'keep',
  'like',
  'lots',
  'need',
  'only',
  'really',
  'should',
  'that',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'will',
  'with',
  'without',
  'would',
  'your',
]);
const SEMANTIC_LEXICAL_MIN_OVERLAP = 0.62;
const SEMANTIC_LEXICAL_QUERY_TERM_LIMIT = 12;

function normalizeLexicalText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function extractSemanticLexicalTerms(value: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of normalizeLexicalText(value).match(/[\p{L}\p{N}]{4,}/gu) ?? []) {
    if (SEMANTIC_LEXICAL_STOPWORDS.has(term)) continue;
    if (seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
  }
  return terms;
}

function lexicalOverlapScore(queryTerms: string[], candidateText: string): number {
  if (queryTerms.length === 0) return 0;
  const candidateTerms = new Set(extractSemanticLexicalTerms(candidateText));
  const overlap = queryTerms.filter((term) => candidateTerms.has(term)).length;
  return overlap / queryTerms.length;
}

function lexicalDistanceFromOverlap(overlap: number): number {
  // Keep lexical fallback below exact/vector confidence while still passing relevance.
  return Math.max(0.09, Math.min(0.25, 1 - overlap));
}

export type SemanticIndexJobAction = 'sync' | 'remove';

export type SemanticScheduleResult =
  | {
      status: 'queued';
      queued: true;
      translationId: number;
      action: SemanticIndexJobAction;
      jobId: string | null;
    }
  | {
      status: 'failed';
      queued: false;
      translationId: number;
      action: SemanticIndexJobAction;
      error: string;
    };

function buildSourceHash(input: {
  englishText: string;
  vietnameseText: string;
  projectId: string | null;
  fileId: string | null;
  projectKind: ProjectKind;
  dlcTag: string | null;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  categoryTag: string | null;
  embeddingModel: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        englishText: input.englishText,
        vietnameseText: input.vietnameseText,
        projectId: input.projectId,
        fileId: input.fileId,
        projectKind: input.projectKind,
        dlcTag: input.dlcTag,
        sourceScopeKind: input.sourceScopeKind,
        sourceScopeKey: input.sourceScopeKey,
        categoryTag: input.categoryTag,
        embeddingModel: input.embeddingModel,
      })
    )
    .digest('hex');
}

async function queueSemanticJob(translationId: number, action: SemanticIndexJobAction): Promise<SemanticScheduleResult> {
  try {
    const semanticIndexQueue = getSemanticIndexQueue();
    const job = await semanticIndexQueue.add(
      'semantic-index',
      { translationId, action },
      {
        jobId: `semantic-${action}-${translationId}-${Date.now()}`,
      }
    );
    const jobId =
      job && typeof job === 'object' && 'id' in job && job.id !== undefined && job.id !== null
        ? String(job.id)
        : null;
    return { status: 'queued', queued: true, translationId, action, jobId };
  } catch (error) {
    console.error(`[SemanticMemory] Failed to queue ${action} job for translation ${translationId}`, error);
    return {
      status: 'failed',
      queued: false,
      translationId,
      action,
      error: getErrorMessage(error),
    };
  }
}

export async function scheduleSemanticSync(translationId: number): Promise<SemanticScheduleResult> {
  return await queueSemanticJob(translationId, 'sync');
}

export async function scheduleSemanticRemoval(translationId: number): Promise<SemanticScheduleResult> {
  return await queueSemanticJob(translationId, 'remove');
}

export async function scheduleSemanticBackfillForApprovedTranslations(input: {
  limit?: number;
} = {}): Promise<{
  requestedLimit: number;
  foundMissing: number;
  queuedCount: number;
  failedCount: number;
  results: SemanticScheduleResult[];
}> {
  const requestedLimit =
    input.limit && Number.isFinite(input.limit) && input.limit > 0
      ? Math.min(Math.floor(input.limit), 500)
      : 100;

  try {
    const rows = await db
      .select({ id: translations.id })
      .from(translations)
      .leftJoin(
        semanticTranslationMemory,
        eq(semanticTranslationMemory.translationId, translations.id)
      )
      .where(
        and(
          eq(translations.status, 'approved'),
          isNull(semanticTranslationMemory.id),
          // A row whose source changed after its last edit waits for a review: its Vietnamese may not fit the new text.
          or(
            isNull(translations.sourceContentHashAtLastEdit),
            eq(translations.sourceContentHashAtLastEdit, currentSourceHashAtReviewSql())
          )
        )
      )
      .orderBy(asc(translations.id))
      .limit(requestedLimit);

    const results: SemanticScheduleResult[] = [];
    for (const row of rows) {
      results.push(await scheduleSemanticSync(row.id));
    }

    return {
      requestedLimit,
      foundMissing: rows.length,
      queuedCount: results.filter((result) => result.status === 'queued').length,
      failedCount: results.filter((result) => result.status === 'failed').length,
      results,
    };
  } catch (error) {
    throw new DatabaseError('Failed to queue approved semantic memory backfill', error);
  }
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function scopePrefixWhere(prefix: string) {
  const pattern = `${escapeLikePattern(prefix.trim())}%`;
  return or(
    sql`${projects.name} ILIKE ${pattern} ESCAPE '\\'`,
    sql`${semanticTranslationMemory.sourceScopeKey} ILIKE ${pattern} ESCAPE '\\'`,
    sql`${semanticTranslationMemory.sourceLabel} ILIKE ${pattern} ESCAPE '\\'`
  )!;
}

export async function removeSemanticMemoryByTranslationId(translationId: number): Promise<void> {
  try {
    await db.delete(semanticTranslationMemory).where(eq(semanticTranslationMemory.translationId, translationId));
  } catch (error) {
    throw new DatabaseError(`Failed to remove semantic memory for translation #${translationId}`, error);
  }
}

export async function syncSemanticMemoryForTranslation(translationId: number): Promise<{
  action: 'indexed' | 'removed' | 'skipped';
}> {
  try {
    const [translation] = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        status: translations.status,
        projectId: translations.projectId,
        fileId: translations.fileId,
        projectKind: projects.kind,
        dlcTag: translations.dlcTag,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        sourceLabel: translations.sourceLabel,
        categoryTag: translations.categoryTag,
      })
      .from(translations)
      .leftJoin(projects, eq(translations.projectId, projects.id))
      .where(eq(translations.id, translationId))
      .limit(1);

    if (!translation || translation.status !== 'approved') {
      await removeSemanticMemoryByTranslationId(translationId);
      return { action: 'removed' };
    }

    const trimmedVietnamese = translation.vietnameseText.trim();
    if (!translation.englishText.trim() || !trimmedVietnamese) {
      await removeSemanticMemoryByTranslationId(translationId);
      return { action: 'removed' };
    }

    const [snapshot] = await db
      .update(translations)
      .set(currentSourceReviewSnapshotSql())
      .where(eq(translations.id, translationId))
      .returning({ sourceText: translations.sourceTextAtLastReview });
    // `englishText` is the text at import time. The approved Vietnamese belongs to the current source text.
    const trimmedEnglish = snapshot?.sourceText?.trim() || translation.englishText.trim();

    const sourceHash = buildSourceHash({
      englishText: trimmedEnglish,
      vietnameseText: trimmedVietnamese,
      projectId: translation.projectId,
      fileId: translation.fileId,
      projectKind: translation.projectKind ?? 'vanilla',
      dlcTag: translation.dlcTag,
      sourceScopeKind: translation.sourceScopeKind,
      sourceScopeKey: translation.sourceScopeKey,
      categoryTag: translation.categoryTag,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
    });

    const [existingMemory] = await db
      .select({
        id: semanticTranslationMemory.id,
        sourceHash: semanticTranslationMemory.sourceHash,
      })
      .from(semanticTranslationMemory)
      .where(eq(semanticTranslationMemory.translationId, translationId))
      .limit(1);

    if (existingMemory?.sourceHash === sourceHash) {
      return { action: 'skipped' };
    }

    // No local embedding model configured: keep the source snapshot update above, skip the vector.
    if (!env.OLLAMA_EMBED_MODEL?.trim()) {
      return { action: 'skipped' };
    }

    const packContext = translation.dlcTag && translation.dlcTag !== 'BASE_GAME' ? `[The Sims 4 ${getPackDisplayName(translation.dlcTag)}] ` : '';

    // Check for gender variants
    const genderVariants = generateGenderVariants(trimmedEnglish);
    let textToEmbed = packContext + trimmedEnglish;

    if (genderVariants) {
      // Concatenate male and female variants so the embedding vector represents both contexts
      textToEmbed = `${packContext}${genderVariants.male}\n---\n${packContext}${genderVariants.female}`;
    }

    const embedding = await embedTextWithOllama(textToEmbed);
    const now = new Date();

    await db
      .insert(semanticTranslationMemory)
      .values({
        translationId,
        instanceId: translation.instanceId,
        englishText: trimmedEnglish,
        vietnameseText: trimmedVietnamese,
        projectId: translation.projectId,
        fileId: translation.fileId,
        projectKind: translation.projectKind ?? 'vanilla',
        dlcTag: translation.dlcTag,
        sourceScopeKind: translation.sourceScopeKind,
        sourceScopeKey: translation.sourceScopeKey,
        sourceLabel: translation.sourceLabel,
        categoryTag: translation.categoryTag,
        embedding,
        embeddingModel: env.OLLAMA_EMBED_MODEL,
        sourceHash,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: semanticTranslationMemory.translationId,
        set: {
          instanceId: translation.instanceId,
          englishText: trimmedEnglish,
          vietnameseText: trimmedVietnamese,
          projectId: translation.projectId,
          fileId: translation.fileId,
          projectKind: translation.projectKind ?? 'vanilla',
          dlcTag: translation.dlcTag,
          sourceScopeKind: translation.sourceScopeKind,
          sourceScopeKey: translation.sourceScopeKey,
          sourceLabel: translation.sourceLabel,
          categoryTag: translation.categoryTag,
          embedding,
          embeddingModel: env.OLLAMA_EMBED_MODEL,
          sourceHash,
          updatedAt: now,
        },
      });

    return { action: 'indexed' };
  } catch (error) {
    throw new DatabaseError(`Failed to sync semantic memory for translation #${translationId}`, error);
  }
}

/**
 * Returns the vector saved by syncSemanticMemoryForTranslation for exactly the text a
 * query would embed (same pack prefix, same English, no gender-variant expansion), if any.
 */
async function findStoredSemanticQueryEmbedding(
  trimmedEnglish: string,
  dlcTag: string | null | undefined
): Promise<number[] | null> {
  // Sync embeds both gender variants for such text, so its stored vector differs from the query's.
  if (generateGenderVariants(trimmedEnglish)) return null;
  const isBaseGame = !dlcTag || dlcTag === 'BASE_GAME';
  const [row] = await db
    .select({ embedding: semanticTranslationMemory.embedding })
    .from(semanticTranslationMemory)
    .where(
      and(
        eq(semanticTranslationMemory.englishText, trimmedEnglish),
        eq(semanticTranslationMemory.embeddingModel, env.OLLAMA_EMBED_MODEL),
        isNotNull(semanticTranslationMemory.embedding),
        isBaseGame
          ? or(isNull(semanticTranslationMemory.dlcTag), eq(semanticTranslationMemory.dlcTag, 'BASE_GAME'))
          : eq(semanticTranslationMemory.dlcTag, dlcTag)
      )
    )
    .limit(1);
  return row?.embedding ?? null;
}

function buildSelect(vectorString: string) {
  const distance = sql<number>`${semanticTranslationMemory.embedding} <=> ${vectorString}::vector(4096)`;

  return db
    .select({
      memoryId: semanticTranslationMemory.id,
      translationId: semanticTranslationMemory.translationId,
      instanceId: semanticTranslationMemory.instanceId,
      englishText: semanticTranslationMemory.englishText,
      vietnameseText: semanticTranslationMemory.vietnameseText,
      projectId: semanticTranslationMemory.projectId,
      fileId: semanticTranslationMemory.fileId,
      projectKind: semanticTranslationMemory.projectKind,
      dlcTag: semanticTranslationMemory.dlcTag,
      sourceScopeKind: semanticTranslationMemory.sourceScopeKind,
      sourceScopeKey: semanticTranslationMemory.sourceScopeKey,
      sourceLabel: semanticTranslationMemory.sourceLabel,
      categoryTag: semanticTranslationMemory.categoryTag,
      distance,
    })
    .from(semanticTranslationMemory);
}

function buildExactSelect() {
  return db
    .select({
      memoryId: semanticTranslationMemory.id,
      translationId: semanticTranslationMemory.translationId,
      instanceId: semanticTranslationMemory.instanceId,
      englishText: semanticTranslationMemory.englishText,
      vietnameseText: semanticTranslationMemory.vietnameseText,
      projectId: semanticTranslationMemory.projectId,
      fileId: semanticTranslationMemory.fileId,
      projectKind: semanticTranslationMemory.projectKind,
      dlcTag: semanticTranslationMemory.dlcTag,
      sourceScopeKind: semanticTranslationMemory.sourceScopeKind,
      sourceScopeKey: semanticTranslationMemory.sourceScopeKey,
      sourceLabel: semanticTranslationMemory.sourceLabel,
      categoryTag: semanticTranslationMemory.categoryTag,
      distance: sql<number>`0`,
    })
    .from(semanticTranslationMemory);
}

async function getLexicalSemanticMatches(input: {
  queryTerms: string[];
  whereParts: SQL<unknown>[];
  candidateLimit: number;
}): Promise<SemanticTranslationMatch[]> {
  const queryPredicates = input.queryTerms
    .sort((left, right) => right.length - left.length)
    .slice(0, SEMANTIC_LEXICAL_QUERY_TERM_LIMIT)
    .map((term) => ilike(semanticTranslationMemory.englishText, `%${term}%`));

  if (queryPredicates.length === 0) return [];

  const rows = await buildExactSelect()
    .where(and(...input.whereParts, or(...queryPredicates)!))
    .orderBy(desc(semanticTranslationMemory.updatedAt))
    .limit(Math.max(input.candidateLimit * 6, 40));

  return rows
    .map((row) => ({
      row,
      overlap: lexicalOverlapScore(input.queryTerms, row.englishText),
    }))
    .filter((candidate) => candidate.overlap >= SEMANTIC_LEXICAL_MIN_OVERLAP)
    .map((candidate) => ({
      ...candidate.row,
      distance: lexicalDistanceFromOverlap(candidate.overlap),
    }))
    .sort((left, right) => left.distance - right.distance || right.translationId - left.translationId)
    .slice(0, input.candidateLimit);
}

export async function getSemanticTranslationMatches(
  englishText: string,
  options?: {
    projectId?: string | null;
    projectKind?: ProjectKind;
    dlcTag?: string | null;
    sourceScopeKind?: SourceScopeKind;
    sourceScopeKey?: string | null;
    limit?: number;
    excludeTranslationId?: number;
    preferredTranslationId?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    exactOnly?: boolean;
  }
  ): Promise<SemanticTranslationMatch[]> {
  try {
    const trimmedEnglish = englishText.trim();
    if (!trimmedEnglish) return [];

    const limit = Math.max(1, options?.limit ?? 5);
    const candidateLimit = Math.max(limit * 3, limit + 5);
    const baseWhere =
      options?.excludeTranslationId !== undefined
        ? ne(semanticTranslationMemory.translationId, options.excludeTranslationId)
        : undefined;

    const results: SemanticTranslationMatch[] = [];
    const seen = new Set<number>();

    const appendRows = (rows: SemanticTranslationMatch[]) => {
      for (const row of rows) {
        if (!isRelevantVectorDistance(row.distance)) continue;
        if (seen.has(row.translationId)) continue;
        seen.add(row.translationId);
        results.push(row);
        if (results.length >= limit) break;
      }
    };

    const excludedWhereParts = () =>
      [...seen].map((translationId) => ne(semanticTranslationMemory.translationId, translationId));

    if (options?.preferredTranslationId !== undefined) {
      const preferredRows = await buildExactSelect()
        .where(eq(semanticTranslationMemory.translationId, options.preferredTranslationId))
        .limit(1);
      appendRows(preferredRows);
      if (results.length > 0) {
        return results;
      }
    }

    const exactBaseWhere: SQL<unknown>[] = [
      eq(semanticTranslationMemory.englishText, trimmedEnglish),
      ...(baseWhere ? [baseWhere] : []),
    ];
    const exactPreferredWhere: SQL<unknown>[] = [...exactBaseWhere];

    if (options?.projectKind === 'mod' && options.projectId) {
      exactPreferredWhere.push(eq(semanticTranslationMemory.projectId, options.projectId));
    } else if (options?.sourceScopeKind && options.sourceScopeKey) {
      exactPreferredWhere.push(eq(semanticTranslationMemory.sourceScopeKind, options.sourceScopeKind));
      exactPreferredWhere.push(eq(semanticTranslationMemory.sourceScopeKey, options.sourceScopeKey));
    } else if (options?.dlcTag) {
      exactPreferredWhere.push(eq(semanticTranslationMemory.dlcTag, options.dlcTag));
    }

    const exactPreferredRows = await buildExactSelect()
      .where(and(...exactPreferredWhere))
      .orderBy(desc(semanticTranslationMemory.updatedAt))
      .limit(candidateLimit);
    appendRows(exactPreferredRows);

    if (results.length < limit) {
      const exactFallbackRows = await buildExactSelect()
        .where(and(...exactBaseWhere, ...excludedWhereParts()))
        .orderBy(desc(semanticTranslationMemory.updatedAt))
        .limit(candidateLimit);
      appendRows(exactFallbackRows);
    }

    if (results.length > 0) {
      return results;
    }

    if (options?.exactOnly) {
      return [];
    }

    const queryTerms = extractSemanticLexicalTerms(trimmedEnglish);
    if (queryTerms.length >= 3) {
      if (options?.projectKind === 'mod' && options.projectId) {
        const sameProjectLexicalRows = await getLexicalSemanticMatches({
          queryTerms,
          whereParts: [
            eq(semanticTranslationMemory.projectId, options.projectId),
            ...(baseWhere ? [baseWhere] : []),
          ],
          candidateLimit,
        });
        appendRows(sameProjectLexicalRows);

        if (results.length < limit) {
          const vanillaLexicalRows = await getLexicalSemanticMatches({
            queryTerms,
            whereParts: [
              eq(semanticTranslationMemory.projectKind, 'vanilla'),
              ...(baseWhere ? [baseWhere] : []),
              ...excludedWhereParts(),
            ],
            candidateLimit,
          });
          appendRows(vanillaLexicalRows);
        }

        if (results.length < limit) {
          const otherModLexicalRows = await getLexicalSemanticMatches({
            queryTerms,
            whereParts: [
              eq(semanticTranslationMemory.projectKind, 'mod'),
              ne(semanticTranslationMemory.projectId, options.projectId),
              ...(baseWhere ? [baseWhere] : []),
              ...excludedWhereParts(),
            ],
            candidateLimit,
          });
          appendRows(otherModLexicalRows);
        }

        if (results.length > 0) {
          return results;
        }
      } else {
        const lexicalPreferredWhere = options?.sourceScopeKind && options.sourceScopeKey
          ? [
              eq(semanticTranslationMemory.sourceScopeKind, options.sourceScopeKind),
              eq(semanticTranslationMemory.sourceScopeKey, options.sourceScopeKey),
              ...(baseWhere ? [baseWhere] : []),
            ]
          : options?.dlcTag
            ? [eq(semanticTranslationMemory.dlcTag, options.dlcTag), ...(baseWhere ? [baseWhere] : [])]
            : [];

        if (lexicalPreferredWhere.length > 0) {
          const preferredLexicalRows = await getLexicalSemanticMatches({
            queryTerms,
            whereParts: lexicalPreferredWhere,
            candidateLimit,
          });
          appendRows(preferredLexicalRows);
        }

        if (results.length < limit) {
          const fallbackLexicalWhere = [
            ...(baseWhere ? [baseWhere] : []),
            ...excludedWhereParts(),
          ];
          const fallbackLexicalRows = await getLexicalSemanticMatches({
            queryTerms,
            whereParts: fallbackLexicalWhere,
            candidateLimit,
          });
          appendRows(fallbackLexicalRows);
        }

        if (results.length > 0) {
          return results;
        }
      }
    }

    const packContext = options?.dlcTag && options.dlcTag !== 'BASE_GAME' ? `[The Sims 4 ${getPackDisplayName(options.dlcTag)}] ` : '';
    const queryVector = await embedTextWithOllama(packContext + trimmedEnglish, options?.timeoutMs, {
      signal: options?.signal,
      storedVector: () => findStoredSemanticQueryEmbedding(trimmedEnglish, options?.dlcTag),
    });
    const vectorString = `[${queryVector.join(',')}]`;
    const distance = sql<number>`${semanticTranslationMemory.embedding} <=> ${vectorString}::vector(4096)`;

    if (options?.projectKind === 'mod' && options.projectId) {
      const sameProjectRows = await buildSelect(vectorString)
        .where(
          and(
            eq(semanticTranslationMemory.projectId, options.projectId),
            ...(baseWhere ? [baseWhere] : [])
          )
        )
        .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
        .limit(candidateLimit);
      appendRows(sameProjectRows);

      if (results.length < limit) {
        const vanillaRows = await buildSelect(vectorString)
          .where(
            and(
              eq(semanticTranslationMemory.projectKind, 'vanilla'),
              ...(baseWhere ? [baseWhere] : []),
              ...excludedWhereParts()
            )
          )
          .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
          .limit(candidateLimit);
        appendRows(vanillaRows);
      }

      if (results.length < limit) {
        const otherModRows = await buildSelect(vectorString)
          .where(
            and(
              eq(semanticTranslationMemory.projectKind, 'mod'),
              ne(semanticTranslationMemory.projectId, options.projectId),
              ...(baseWhere ? [baseWhere] : []),
              ...excludedWhereParts()
            )
          )
          .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
          .limit(candidateLimit);
        appendRows(otherModRows);
      }

      return results;
    }

    const preferredRows =
      options?.sourceScopeKind && options?.sourceScopeKey
        ? await buildSelect(vectorString)
            .where(
              and(
                eq(semanticTranslationMemory.sourceScopeKind, options.sourceScopeKind),
                eq(semanticTranslationMemory.sourceScopeKey, options.sourceScopeKey),
                ...(baseWhere ? [baseWhere] : [])
              )
            )
            .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
            .limit(candidateLimit)
        : options?.dlcTag
          ? await buildSelect(vectorString)
              .where(
                and(eq(semanticTranslationMemory.dlcTag, options.dlcTag), ...(baseWhere ? [baseWhere] : []))
              )
              .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
              .limit(candidateLimit)
          : [];

    appendRows(preferredRows);
    if (results.length >= limit) {
      return results;
    }

    const fallbackWhereParts = [];
    if (baseWhere) fallbackWhereParts.push(baseWhere);
    fallbackWhereParts.push(...excludedWhereParts());

    const fallbackRows = await buildSelect(vectorString)
      .where(fallbackWhereParts.length > 0 ? and(...fallbackWhereParts) : undefined)
      .orderBy(distance, desc(semanticTranslationMemory.updatedAt))
      .limit(candidateLimit);

    appendRows(fallbackRows);
    return results;
  } catch (error) {
    if (options?.signal?.aborted) {
      throw options.signal.reason ?? error;
    }
    console.warn('[SemanticMemory] Failed to retrieve semantic matches (Ollama down or DB error). Returning empty context.', error instanceof Error ? error.message : String(error));
    return [];
  }
}

export async function deleteSemanticMemoryRecord(input: {
  memoryId: number;
  deletedBy: string;
}): Promise<{
  id: number;
  translationId: number;
  englishText: string;
  vietnameseText: string;
}> {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: semanticTranslationMemory.id,
          translationId: semanticTranslationMemory.translationId,
          englishText: semanticTranslationMemory.englishText,
          vietnameseText: semanticTranslationMemory.vietnameseText,
        })
        .from(semanticTranslationMemory)
        .where(eq(semanticTranslationMemory.id, input.memoryId))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Semantic memory record', input.memoryId);
      }

      await tx.delete(semanticTranslationMemory).where(eq(semanticTranslationMemory.id, input.memoryId));

      await tx.insert(auditLog).values({
        action: 'workspace.memory.delete',
        entityType: 'semantic_translation_memory',
        entityId: existing.id,
        details: {
          translationId: existing.translationId,
          englishText: existing.englishText,
        },
        performedBy: input.deletedBy,
      });

      return existing;
    });
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(`Failed to delete semantic memory record #${input.memoryId}`, error);
  }
}

export async function listSemanticMemoryRecords(options: SemanticMemoryListOptions = {}) {
  const page = options.page && options.page > 0 ? options.page : 1;
  const pageSize = options.pageSize && options.pageSize > 0 ? Math.min(options.pageSize, 200) : 50;
  const offset = (page - 1) * pageSize;
  const q = options.q?.trim();

  try {
    const whereClauses = [];

    if (q) {
      const wildcard = containsPattern(q);
      whereClauses.push(
        or(
          ilike(semanticTranslationMemory.englishText, wildcard),
          ilike(semanticTranslationMemory.vietnameseText, wildcard)
        )!
      );
    }

    if (options.projectKind) {
      whereClauses.push(eq(semanticTranslationMemory.projectKind, options.projectKind));
    }

    if (options.projectId) {
      whereClauses.push(eq(semanticTranslationMemory.projectId, options.projectId));
    }

    if (options.sourceScopeKind) {
      whereClauses.push(eq(semanticTranslationMemory.sourceScopeKind, options.sourceScopeKind));
    }

    if (options.sourceScopeKey) {
      whereClauses.push(eq(semanticTranslationMemory.sourceScopeKey, options.sourceScopeKey));
    }

    if (options.scopePrefix?.trim()) {
      whereClauses.push(scopePrefixWhere(options.scopePrefix));
    }

    const whereExpr = whereClauses.length > 0 ? and(...whereClauses) : undefined;
    const sortColumn =
      options.sort === 'englishText'
        ? semanticTranslationMemory.englishText
        : options.sort === 'vietnameseText'
          ? semanticTranslationMemory.vietnameseText
          : semanticTranslationMemory.updatedAt;
    const sortDirection = options.direction === 'asc' ? asc : desc;

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: semanticTranslationMemory.id,
          translationId: semanticTranslationMemory.translationId,
          englishText: semanticTranslationMemory.englishText,
          vietnameseText: semanticTranslationMemory.vietnameseText,
          projectId: semanticTranslationMemory.projectId,
          fileId: semanticTranslationMemory.fileId,
          projectKind: semanticTranslationMemory.projectKind,
          dlcTag: semanticTranslationMemory.dlcTag,
          sourceScopeKind: semanticTranslationMemory.sourceScopeKind,
          sourceScopeKey: semanticTranslationMemory.sourceScopeKey,
          sourceLabel: semanticTranslationMemory.sourceLabel,
          updatedAt: semanticTranslationMemory.updatedAt,
          projectName: projects.name,
        })
        .from(semanticTranslationMemory)
        .leftJoin(projects, eq(semanticTranslationMemory.projectId, projects.id))
        .where(whereExpr)
        .orderBy(sortDirection(sortColumn), desc(semanticTranslationMemory.id))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ total: count() })
        .from(semanticTranslationMemory)
        .leftJoin(projects, eq(semanticTranslationMemory.projectId, projects.id))
        .where(whereExpr),
    ]);

    return {
      data: rows,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 1 : Math.ceil(total / pageSize),
    };
  } catch (error) {
    throw new DatabaseError('Failed to list semantic memory records', error);
  }
}

export async function bulkDeleteSemanticMemoryRecords(input: {
  memoryIds: number[];
  deletedBy: string;
}) {
  const memoryIds = [...new Set(input.memoryIds)].filter((value) => Number.isInteger(value) && value > 0);
  if (memoryIds.length === 0) {
    return { deletedIds: [], deletedCount: 0 };
  }

  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: semanticTranslationMemory.id,
          translationId: semanticTranslationMemory.translationId,
          englishText: semanticTranslationMemory.englishText,
        })
        .from(semanticTranslationMemory)
        .where(inArray(semanticTranslationMemory.id, memoryIds));

      if (rows.length === 0) {
        return { deletedIds: [], deletedCount: 0 };
      }

      const deletedIds = rows.map((row) => row.id);
      await tx.delete(semanticTranslationMemory).where(inArray(semanticTranslationMemory.id, deletedIds));

      await tx.insert(auditLog).values({
        action: 'workspace.memory.bulk_delete',
        entityType: 'semantic_translation_memory',
        entityId: null,
        details: {
          deletedIds,
          deletedCount: deletedIds.length,
          translationIds: rows.map((row) => row.translationId),
        },
        performedBy: input.deletedBy,
      });

      return {
        deletedIds,
        deletedCount: deletedIds.length,
      };
    });
  } catch (error) {
    throw new DatabaseError('Failed to bulk delete semantic memory records', error);
  }
}

export async function bulkDeleteSemanticMemoryByTestScopePrefix(input: {
  scopePrefix: 'E2E_';
  deletedBy: string;
}) {
  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: semanticTranslationMemory.id,
          translationId: semanticTranslationMemory.translationId,
          sourceScopeKey: semanticTranslationMemory.sourceScopeKey,
          projectName: projects.name,
        })
        .from(semanticTranslationMemory)
        .leftJoin(projects, eq(semanticTranslationMemory.projectId, projects.id))
        .where(scopePrefixWhere(input.scopePrefix));

      if (rows.length === 0) {
        return {
          deletedIds: [],
          deletedCount: 0,
          scopePrefix: input.scopePrefix,
        };
      }

      const deletedIds = rows.map((row) => row.id);
      await tx.delete(semanticTranslationMemory).where(inArray(semanticTranslationMemory.id, deletedIds));

      await tx.insert(auditLog).values({
        action: 'workspace.memory.bulk_delete_test_scope',
        entityType: 'semantic_translation_memory',
        entityId: null,
        details: {
          deletedIds,
          deletedCount: deletedIds.length,
          scopePrefix: input.scopePrefix,
          translationIds: rows.map((row) => row.translationId),
          projectNames: [...new Set(rows.map((row) => row.projectName).filter(Boolean))],
          sourceScopeKeys: [...new Set(rows.map((row) => row.sourceScopeKey))],
        },
        performedBy: input.deletedBy,
      });

      return {
        deletedIds,
        deletedCount: deletedIds.length,
        scopePrefix: input.scopePrefix,
      };
    });
  } catch (error) {
    throw new DatabaseError(`Failed to bulk delete semantic memory records for ${input.scopePrefix} test scope`, error);
  }
}
