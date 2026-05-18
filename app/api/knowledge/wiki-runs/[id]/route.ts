import { NextRequest } from 'next/server';
import { desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { gameKnowledgeBase, gameKnowledgeSourceObservations, sourceImportRuns } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';
import { NotFoundError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().uuid(),
});

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function compactKnowledgeRow(row: {
  id: number;
  title: string;
  sourceKey: string;
  sourceUrl: string | null;
  canonicalSourceLabel: string | null;
  canonicalSourceMode: string | null;
  sourceConfidence: string | null;
  wikiRevisionId: number | null;
  wikiRevisionTimestamp: Date | null;
  contextKind: string | null;
  chunkIndex: number;
  totalChunks: number;
  knowledgeLifecycle: string;
  lastImportState: string;
  summary: string;
}) {
  return {
    id: row.id,
    title: row.title,
    sourceKey: row.sourceKey,
    sourceUrl: row.sourceUrl,
    canonicalSourceLabel: row.canonicalSourceLabel,
    canonicalSourceMode: row.canonicalSourceMode,
    sourceConfidence: row.sourceConfidence,
    wikiRevisionId: row.wikiRevisionId,
    wikiRevisionTimestamp: row.wikiRevisionTimestamp,
    contextKind: row.contextKind,
    chunkIndex: row.chunkIndex,
    totalChunks: row.totalChunks,
    knowledgeLifecycle: row.knowledgeLifecycle,
    lastImportState: row.lastImportState,
    summaryPreview: row.summary.slice(0, 260),
  };
}

function compactSummarySample(value: unknown, index: number) {
  const sample = asObject(value);
  const title = readString(sample.title) ?? 'Unknown wiki page';
  const summaryPreview = readString(sample.summaryPreview) ?? readString(sample.summary) ?? '';

  return {
    id: -(index + 1),
    title,
    sourceKey: readString(sample.sourceKey) ?? `wiki:${title}`,
    sourceUrl: readString(sample.sourceUrl),
    canonicalSourceLabel: readString(sample.canonicalSourceLabel),
    canonicalSourceMode: readString(sample.canonicalSourceMode),
    sourceConfidence: readString(sample.sourceConfidence),
    wikiRevisionId: readNumber(sample.revisionId) ?? readNumber(sample.wikiRevisionId),
    wikiRevisionTimestamp: readString(sample.revisionTimestamp) ?? readString(sample.wikiRevisionTimestamp),
    contextKind: readString(sample.contextKind),
    chunkIndex: readNumber(sample.chunkIndex) ?? 0,
    totalChunks: readNumber(sample.totalChunks) ?? 1,
    knowledgeLifecycle: readString(sample.lifecycleState) ?? readString(sample.knowledgeLifecycle) ?? 'active',
    lastImportState: readString(sample.lastImportState) ?? readString(sample.lifecycleState) ?? 'unknown',
    summaryPreview,
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    const titleQuery = request.nextUrl.searchParams.get('title')?.trim() ?? '';

    const [run] = await db
      .select({
        id: sourceImportRuns.id,
        mode: sourceImportRuns.mode,
        receivedCount: sourceImportRuns.receivedCount,
        processedCount: sourceImportRuns.processedCount,
        insertedCount: sourceImportRuns.insertedCount,
        changedCount: sourceImportRuns.changedCount,
        unchangedCount: sourceImportRuns.unchangedCount,
        missingCount: sourceImportRuns.missingCount,
        pendingVectorRefresh: sourceImportRuns.pendingVectorRefresh,
        summary: sourceImportRuns.summary,
        createdAt: sourceImportRuns.createdAt,
        updatedAt: sourceImportRuns.updatedAt,
      })
      .from(sourceImportRuns)
      .where(
        sql`${sourceImportRuns.id} = ${params.id}
          and ${sourceImportRuns.sourceKind} = 'knowledge'
          and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'`
      )
      .limit(1);

    if (!run) {
      throw new NotFoundError('Wiki import run', params.id);
    }

    const summary = asObject(run.summary);
    const summaryImportedSamples = asArray(summary.sampleImportedPages).map(compactSummarySample);
    const summaryStateCounts = asObject(summary.stateCounts);
    const summaryContextKindCounts = asObject(summary.contextKindCounts);
    const hasSummaryStateCounts = Object.keys(summaryStateCounts).length > 0;
    const hasSummaryContextKindCounts = Object.keys(summaryContextKindCounts).length > 0;
    const summaryMaxRevisionTimestamp = readString(summary.maxRevisionTimestamp);
    const summaryMaxRevisionId = readNumber(summary.maxRevisionId);

    const runScope = sql`${gameKnowledgeBase.sourceType} = 'wiki'
      and ${gameKnowledgeBase.lastImportRunId} = ${params.id}`;

    const [stateCounts, contextKindCounts, latestRevisionRows, importedRows] = await Promise.all([
      db
        .select({
          state: gameKnowledgeBase.lastImportState,
          count: sql<number>`count(*)::int`,
        })
        .from(gameKnowledgeBase)
        .where(runScope)
        .groupBy(gameKnowledgeBase.lastImportState),
      db
        .select({
          contextKind: gameKnowledgeBase.contextKind,
          count: sql<number>`count(*)::int`,
        })
        .from(gameKnowledgeBase)
        .where(runScope)
        .groupBy(gameKnowledgeBase.contextKind),
      db
        .select({
          maxRevisionTimestamp: sql<Date | null>`max(${gameKnowledgeBase.wikiRevisionTimestamp})`,
          maxRevisionId: sql<number | null>`max(${gameKnowledgeBase.wikiRevisionId})::int`,
        })
        .from(gameKnowledgeBase)
        .where(runScope),
      db
        .select({
          id: gameKnowledgeBase.id,
          title: gameKnowledgeBase.title,
          sourceKey: gameKnowledgeBase.sourceKey,
          sourceUrl: gameKnowledgeBase.sourceUrl,
          canonicalSourceLabel: gameKnowledgeBase.canonicalSourceLabel,
          canonicalSourceMode: gameKnowledgeBase.canonicalSourceMode,
          sourceConfidence: gameKnowledgeBase.sourceConfidence,
          wikiRevisionId: gameKnowledgeBase.wikiRevisionId,
          wikiRevisionTimestamp: gameKnowledgeBase.wikiRevisionTimestamp,
          contextKind: gameKnowledgeBase.contextKind,
          chunkIndex: gameKnowledgeBase.chunkIndex,
          totalChunks: gameKnowledgeBase.totalChunks,
          knowledgeLifecycle: gameKnowledgeBase.knowledgeLifecycle,
          lastImportState: gameKnowledgeBase.lastImportState,
          summary: gameKnowledgeBase.summary,
        })
        .from(gameKnowledgeBase)
        .where(runScope)
        .orderBy(desc(gameKnowledgeBase.updatedAt))
        .limit(50),
    ]);

    let titleLookup: {
      query: string;
      matches: ReturnType<typeof compactKnowledgeRow>[];
      observations: Array<{
        sourceKey: string;
        chunkIndex: number;
        totalChunks: number;
        sourceLabel: string;
        sourceMode: string;
        coverageState: string;
        title: string;
        sourceUrl: string | null;
        wikiRevisionId: number | null;
        wikiRevisionTimestamp: Date | null;
        contextKind: string | null;
        summaryPreview: string;
      }>;
    } | null = null;
    if (titleQuery) {
      const like = `%${titleQuery}%`;
      const sourceKeyLike = `%wiki:${titleQuery}%`;
      const lookupRows = await db
        .select({
          id: gameKnowledgeBase.id,
          title: gameKnowledgeBase.title,
          sourceKey: gameKnowledgeBase.sourceKey,
          sourceUrl: gameKnowledgeBase.sourceUrl,
          canonicalSourceLabel: gameKnowledgeBase.canonicalSourceLabel,
          canonicalSourceMode: gameKnowledgeBase.canonicalSourceMode,
          sourceConfidence: gameKnowledgeBase.sourceConfidence,
          wikiRevisionId: gameKnowledgeBase.wikiRevisionId,
          wikiRevisionTimestamp: gameKnowledgeBase.wikiRevisionTimestamp,
          contextKind: gameKnowledgeBase.contextKind,
          chunkIndex: gameKnowledgeBase.chunkIndex,
          totalChunks: gameKnowledgeBase.totalChunks,
          knowledgeLifecycle: gameKnowledgeBase.knowledgeLifecycle,
          lastImportState: gameKnowledgeBase.lastImportState,
          summary: gameKnowledgeBase.summary,
        })
        .from(gameKnowledgeBase)
        .where(
          sql`${gameKnowledgeBase.sourceType} = 'wiki'
            and (
              ${gameKnowledgeBase.title} ilike ${like}
              or ${gameKnowledgeBase.sourceKey} ilike ${sourceKeyLike}
              or ${gameKnowledgeBase.sourceUrl} ilike ${like}
            )`
        )
        .orderBy(desc(gameKnowledgeBase.wikiRevisionTimestamp), desc(gameKnowledgeBase.updatedAt))
        .limit(20);

      const observationRows = await db
        .select({
          sourceKey: gameKnowledgeSourceObservations.sourceKey,
          chunkIndex: gameKnowledgeSourceObservations.chunkIndex,
          totalChunks: gameKnowledgeSourceObservations.totalChunks,
          sourceLabel: gameKnowledgeSourceObservations.sourceLabel,
          sourceMode: gameKnowledgeSourceObservations.sourceMode,
          coverageState: gameKnowledgeSourceObservations.coverageState,
          title: gameKnowledgeSourceObservations.title,
          sourceUrl: gameKnowledgeSourceObservations.sourceUrl,
          wikiRevisionId: gameKnowledgeSourceObservations.wikiRevisionId,
          wikiRevisionTimestamp: gameKnowledgeSourceObservations.wikiRevisionTimestamp,
          contextKind: gameKnowledgeSourceObservations.contextKind,
          summary: gameKnowledgeSourceObservations.summary,
        })
        .from(gameKnowledgeSourceObservations)
        .where(
          sql`${gameKnowledgeSourceObservations.title} ilike ${like}
            or ${gameKnowledgeSourceObservations.sourceKey} ilike ${sourceKeyLike}
            or ${gameKnowledgeSourceObservations.sourceUrl} ilike ${like}`
        )
        .orderBy(
          desc(gameKnowledgeSourceObservations.wikiRevisionTimestamp),
          desc(gameKnowledgeSourceObservations.updatedAt)
        )
        .limit(40);

      titleLookup = {
        query: titleQuery,
        matches: lookupRows.map(compactKnowledgeRow),
        observations: observationRows.map((row) => ({
          sourceKey: row.sourceKey,
          chunkIndex: row.chunkIndex,
          totalChunks: row.totalChunks,
          sourceLabel: row.sourceLabel,
          sourceMode: row.sourceMode,
          coverageState: row.coverageState,
          title: row.title,
          sourceUrl: row.sourceUrl,
          wikiRevisionId: row.wikiRevisionId,
          wikiRevisionTimestamp: row.wikiRevisionTimestamp,
          contextKind: row.contextKind,
          summaryPreview: row.summary.slice(0, 220),
        })),
      };
    }

    return ok({
      run: {
        ...run,
        summary,
      },
      counters: {
        byState: hasSummaryStateCounts
          ? summaryStateCounts
          : Object.fromEntries(stateCounts.map((row) => [row.state, row.count])),
        byContextKind: hasSummaryContextKindCounts
          ? summaryContextKindCounts
          : Object.fromEntries(
              contextKindCounts.map((row) => [row.contextKind ?? 'unknown', row.count])
            ),
        counterSource: hasSummaryStateCounts || hasSummaryContextKindCounts ? 'summary' : 'current_db',
        latestRevision: {
          ...(latestRevisionRows[0] ?? {
            maxRevisionTimestamp: null,
            maxRevisionId: null,
          }),
          maxRevisionTimestamp: summaryMaxRevisionTimestamp ?? latestRevisionRows[0]?.maxRevisionTimestamp ?? null,
          maxRevisionId: summaryMaxRevisionId ?? latestRevisionRows[0]?.maxRevisionId ?? null,
        },
      },
      samples: {
        importedPages: summaryImportedSamples.length > 0
          ? summaryImportedSamples
          : importedRows.map(compactKnowledgeRow),
        sampleSource: summaryImportedSamples.length > 0 ? 'summary' : 'current_db',
      },
      titleLookup,
    });
  } catch (error) {
    return fail(error);
  }
}
