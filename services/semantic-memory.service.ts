import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, projects, semanticTranslationMemory, translations } from '@/db/schema';
import { DatabaseError, NotFoundError } from '@/lib/errors';
import { env } from '@/lib/env';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { getSemanticIndexQueue } from '@/lib/queue';
import { getEmbeddingsModel } from './context.service';
import type { ProjectKind, SemanticTranslationMatch, SourceScopeKind } from '@/types';

export interface SemanticMemoryListOptions {
  q?: string;
  projectKind?: ProjectKind;
  projectId?: string;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string;
  page?: number;
  pageSize?: number;
  sort?: 'updatedAt' | 'englishText' | 'vietnameseText';
  direction?: 'asc' | 'desc';
}

export type SemanticIndexJobAction = 'sync' | 'remove';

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

async function queueSemanticJob(translationId: number, action: SemanticIndexJobAction): Promise<void> {
  try {
    const semanticIndexQueue = getSemanticIndexQueue();
    await semanticIndexQueue.add(
      'semantic-index',
      { translationId, action },
      {
        jobId: `semantic-${action}-${translationId}-${Date.now()}`,
      }
    );
  } catch (error) {
    console.error(`[SemanticMemory] Failed to queue ${action} job for translation ${translationId}`, error);
  }
}

export async function scheduleSemanticSync(translationId: number): Promise<void> {
  await queueSemanticJob(translationId, 'sync');
}

export async function scheduleSemanticRemoval(translationId: number): Promise<void> {
  await queueSemanticJob(translationId, 'remove');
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

    const trimmedEnglish = translation.englishText.trim();
    const trimmedVietnamese = translation.vietnameseText.trim();
    if (!trimmedEnglish || !trimmedVietnamese) {
      await removeSemanticMemoryByTranslationId(translationId);
      return { action: 'removed' };
    }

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

    const embeddings = await getEmbeddingsModel();
    const embedding = await embeddings.embedQuery(trimmedEnglish);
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

function buildSelect(vectorString: string) {
  const distance = sql<number>`${semanticTranslationMemory.embedding} <=> ${vectorString}::vector(1024)`;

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
  }
  ): Promise<SemanticTranslationMatch[]> {
  try {
    const limit = Math.max(1, options?.limit ?? 5);
    const candidateLimit = Math.max(limit * 3, limit + 5);
    const embeddings = await getEmbeddingsModel();
    const queryVector = await embeddings.embedQuery(englishText);
    const vectorString = `[${queryVector.join(',')}]`;
    const distance = sql<number>`${semanticTranslationMemory.embedding} <=> ${vectorString}::vector(1024)`;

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
    throw new DatabaseError('Failed to retrieve semantic translation matches', error);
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
      const wildcard = `%${q}%`;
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
      db.select({ total: count() }).from(semanticTranslationMemory).where(whereExpr),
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
