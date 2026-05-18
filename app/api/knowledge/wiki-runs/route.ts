import { NextRequest } from 'next/server';
import { desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { gameKnowledgeBase, gameKnowledgeSourceObservations, sourceImportRuns } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

const limitSchema = z.coerce.number().int().min(1).max(100).default(20);
const includeSupersededSchema = z.enum(['1', 'true', 'yes']);

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getSummaryString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' ? value : null;
}

function getSummaryNumber(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isSupersededWikiRun(summary: Record<string, unknown>): boolean {
  return typeof summary.supersededBy === 'string';
}

function getWikiRunFingerprint(run: {
  processedCount: number;
  summary: Record<string, unknown>;
}): string {
  const sourceLabel = getSummaryString(run.summary, 'sourceLabel') ?? 'unknown_source';
  const apiMode = getSummaryString(run.summary, 'apiMode') ?? 'local';
  const pageCount = getSummaryNumber(run.summary, 'pageCount') ?? 'n/a';
  const chunkCount = getSummaryNumber(run.summary, 'chunkCount') ?? run.processedCount;
  const maxRevisionId = getSummaryNumber(run.summary, 'maxRevisionId') ?? 'n/a';
  const maxRevisionTimestamp =
    getSummaryString(run.summary, 'maxRevisionTimestamp') ??
    getSummaryString(run.summary, 'dumpTimestamp') ??
    'n/a';

  return [
    sourceLabel,
    apiMode,
    pageCount,
    chunkCount,
    maxRevisionId,
    maxRevisionTimestamp,
  ].join('|');
}

function getWikiRunBadge(run: {
  pendingVectorRefresh: boolean;
  summary: Record<string, unknown>;
}): 'Complete' | 'Delta' | 'Limited' | 'Incomplete' | 'Needs Embed' | 'Legacy' | 'Superseded' {
  if (isSupersededWikiRun(run.summary)) return 'Superseded';
  if (run.pendingVectorRefresh) return 'Needs Embed';

  const coverageStatus = getSummaryString(run.summary, 'coverageStatus');
  const sourceLabel = getSummaryString(run.summary, 'sourceLabel');
  const apiMode = getSummaryString(run.summary, 'apiMode');
  if (coverageStatus === 'complete') return 'Complete';
  if (coverageStatus === 'delta') return 'Delta';
  if (coverageStatus === 'limited') return 'Limited';
  if (sourceLabel === 'local_xml_dump') return 'Complete';
  if (!coverageStatus && sourceLabel === 'sims_fandom_api' && apiMode === 'full') return 'Legacy';
  return 'Incomplete';
}

export async function GET(request: NextRequest) {
  try {
    const limit = limitSchema.parse(request.nextUrl.searchParams.get('limit') ?? undefined);
    const includeSupersededParam = request.nextUrl.searchParams.get('includeSuperseded');
    const includeSuperseded = includeSupersededParam !== null &&
      includeSupersededSchema.safeParse(includeSupersededParam).success;
    const [rows, databaseRows, sourceMixRows, coverageRows, observationRows] = await Promise.all([
      db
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
        .where(sql`${sourceImportRuns.sourceKind} = 'knowledge' and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'`)
        .orderBy(desc(sourceImportRuns.createdAt))
        .limit(includeSuperseded ? limit : 100),
      db.execute<{
        database_name: string;
        active_wiki_rows: number;
        active_tuning_rows: number;
        pending_wiki_embeddings: number;
        pending_tuning_embeddings: number;
        latest_wiki_revision_timestamp: string | null;
      }>(sql`
        select
          current_database() as database_name,
          count(*) filter (
            where ${gameKnowledgeBase.sourceType} = 'wiki'
              and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
          )::int as active_wiki_rows,
          count(*) filter (
            where ${gameKnowledgeBase.sourceType} = 'tuning'
              and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
          )::int as active_tuning_rows,
          count(*) filter (
            where ${gameKnowledgeBase.sourceType} = 'wiki'
              and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
              and ${gameKnowledgeBase.embedding} is null
          )::int as pending_wiki_embeddings,
          count(*) filter (
            where ${gameKnowledgeBase.sourceType} = 'tuning'
              and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
              and ${gameKnowledgeBase.embedding} is null
          )::int as pending_tuning_embeddings,
          max(${gameKnowledgeBase.wikiRevisionTimestamp})::text as latest_wiki_revision_timestamp
        from ${gameKnowledgeBase}
      `),
      db.execute<{
        source_label: string;
        source_confidence: string;
        rows: number;
      }>(sql`
        select
          coalesce(${gameKnowledgeBase.canonicalSourceLabel}, ${sourceImportRuns.summary}->>'sourceLabel', 'unknown') as source_label,
          coalesce(${gameKnowledgeBase.sourceConfidence}, 'unknown') as source_confidence,
          count(*)::int as rows
        from ${gameKnowledgeBase}
        left join ${sourceImportRuns}
          on ${sourceImportRuns.id} = ${gameKnowledgeBase.lastImportRunId}
        where ${gameKnowledgeBase.sourceType} = 'wiki'
          and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
        group by 1, 2
        order by rows desc
      `),
      db.execute<{
        source_confidence: string;
        rows: number;
      }>(sql`
        select
          coalesce(${gameKnowledgeBase.sourceConfidence}, 'unknown') as source_confidence,
          count(*)::int as rows
        from ${gameKnowledgeBase}
        where ${gameKnowledgeBase.sourceType} = 'wiki'
          and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
        group by 1
        order by rows desc
      `),
      db.execute<{
        source_label: string;
        coverage_state: string;
        rows: number;
      }>(sql`
        select
          ${gameKnowledgeSourceObservations.sourceLabel} as source_label,
          ${gameKnowledgeSourceObservations.coverageState} as coverage_state,
          count(*)::int as rows
        from ${gameKnowledgeSourceObservations}
        group by 1, 2
        order by rows desc
      `),
    ]);

    const runs = rows.map((row) => {
      const summary = asObject(row.summary);
      return {
        ...row,
        summary,
        badge: getWikiRunBadge({
          pendingVectorRefresh: row.pendingVectorRefresh,
          summary,
        }),
        fingerprint: getWikiRunFingerprint({
          processedCount: row.processedCount,
          summary,
        }),
        needsEmbed: row.pendingVectorRefresh,
        supersededBy: getSummaryString(summary, 'supersededBy'),
      };
    }).filter((run) => includeSuperseded || !run.supersededBy).slice(0, limit);

    const latestLocalDumpTimestamp = rows
      .map((row) => asObject(row.summary))
      .map((summary) => getSummaryString(summary, 'dumpTimestamp'))
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;
    const database = databaseRows[0] ?? {
      database_name: 'unknown',
      active_wiki_rows: 0,
      active_tuning_rows: 0,
      pending_wiki_embeddings: 0,
      pending_tuning_embeddings: 0,
      latest_wiki_revision_timestamp: null,
    };

    return ok({
      runs,
      database: {
        name: database.database_name,
        physicalDatabaseCount: 1,
        note: 'This panel lists wiki import runs recorded inside the current Postgres database; it does not list separate databases.',
        activeWikiRows: database.active_wiki_rows,
        activeTuningRows: database.active_tuning_rows,
        pendingWikiEmbeddings: database.pending_wiki_embeddings,
        pendingTuningEmbeddings: database.pending_tuning_embeddings,
        latestWikiRevisionTimestamp: database.latest_wiki_revision_timestamp,
        latestLocalDumpTimestamp,
        activeWikiSourceMix: sourceMixRows.map((row) => ({
          sourceLabel: row.source_label,
          sourceConfidence: row.source_confidence,
          rows: row.rows,
        })),
        currentCoverage: coverageRows.map((row) => ({
          sourceConfidence: row.source_confidence,
          rows: row.rows,
        })),
        sourceObservationCoverage: observationRows.map((row) => ({
          sourceLabel: row.source_label,
          coverageState: row.coverage_state,
          rows: row.rows,
        })),
      },
    });
  } catch (error) {
    return fail(error);
  }
}
