import { NextRequest } from 'next/server';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { gameKnowledgeBase, gameKnowledgeSourceObservations, sourceImportRuns } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';
import { buildWikiSourceUrl, SIMS_FANDOM_API_URL } from '@/lib/context-provider/wiki';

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
  const namespaceScope = getSummaryString(run.summary, 'namespaceScope') ?? inferNamespaceScope(sourceLabel);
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
    namespaceScope,
    pageCount,
    chunkCount,
    maxRevisionId,
    maxRevisionTimestamp,
  ].join('|');
}

function getWikiRunDisplayGroupKey(run: {
  processedCount: number;
  summary: Record<string, unknown>;
}): string {
  const sourceLabel = getSummaryString(run.summary, 'sourceLabel') ?? 'unknown_source';
  const apiMode = getSummaryString(run.summary, 'apiMode') ?? 'local';
  const namespaceScope = getSummaryString(run.summary, 'namespaceScope') ?? inferNamespaceScope(sourceLabel);
  const pageCount = getSummaryNumber(run.summary, 'pageCount') ?? 'n/a';
  const chunkCount = getSummaryNumber(run.summary, 'chunkCount') ?? run.processedCount;
  if (isSimsFandomApiSource(sourceLabel) && apiMode === 'delta') {
    return [
      sourceLabel,
      apiMode,
      namespaceScope,
      getSummaryString(run.summary, 'since') ?? 'unknown_since',
      pageCount,
      chunkCount,
    ].join('|');
  }
  return getWikiRunFingerprint(run);
}

function getWikiRunBucket(summary: Record<string, unknown>): 'local_dump' | 'api_full' | 'api_delta' | 'unknown' {
  const sourceLabel = getSummaryString(summary, 'sourceLabel');
  const apiMode = getSummaryString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'local_dump';
  if (isSimsFandomApiSource(sourceLabel) && apiMode === 'full') return 'api_full';
  if (isSimsFandomApiSource(sourceLabel) && apiMode === 'delta') return 'api_delta';
  return 'unknown';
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
  if (!coverageStatus && isSimsFandomApiSource(sourceLabel) && apiMode === 'full') return 'Legacy';
  return 'Incomplete';
}

type RecentChangeForFreshness = {
  title: string;
  timestamp: string;
  revisionId: number | null;
  namespaceId: number | null;
};

type WikiFreshness = {
  status: 'up_to_date' | 'behind' | 'needs_delta' | 'unknown';
  latestDbRevisionTimestamp: string | null;
  latestRecentChangeTimestamp: string | null;
  latestRecentChangeTitle: string | null;
  latestRecentChangeRevisionId: number | null;
  behindSeconds: number | null;
  checkedAt: string;
  error?: string;
  namespaceScope: 'main';
  namespaceIds: number[];
  excludedRecentChanges: RecentChangeForFreshness[];
  stalePages: Array<{
    title: string;
    apiRevisionId: number | null;
    apiTimestamp: string;
    dbRevisionId: number | null;
    dbTimestamp: string | null;
    sourceUrl: string;
  }>;
};

function isSimsFandomApiSource(sourceLabel: string | null | undefined): boolean {
  return sourceLabel === 'sims_fandom_api' || sourceLabel === 'sims_fandom_api_fanon';
}

function inferNamespaceScope(sourceLabel: string | null | undefined): 'main' | 'fanon' | 'unknown' {
  if (sourceLabel === 'sims_fandom_api_fanon') return 'fanon';
  if (sourceLabel === 'sims_fandom_api') return 'main';
  return 'unknown';
}

function isRecentChange(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseRecentChangesPayload(payload: unknown): RecentChangeForFreshness[] {
  const root = isRecentChange(payload) ? payload : {};
  const query = isRecentChange(root.query) ? root.query : {};
  const recentchanges = Array.isArray(query.recentchanges) ? query.recentchanges : [];
  return recentchanges
    .filter(isRecentChange)
    .map((change) => ({
      title: typeof change.title === 'string' ? change.title : '',
      timestamp: typeof change.timestamp === 'string' ? change.timestamp : '',
      revisionId: typeof change.revid === 'number' ? change.revid : null,
      namespaceId: typeof change.ns === 'number' ? change.ns : null,
    }))
    .filter((change) => change.title && change.timestamp);
}

async function fetchRecentChanges(params: Record<string, string>): Promise<RecentChangeForFreshness[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const searchParams = new URLSearchParams({
      action: 'query',
      list: 'recentchanges',
      rclimit: '10',
      rcshow: '!bot',
      rcprop: 'title|timestamp|ids|flags',
      format: 'json',
      formatversion: '2',
      ...params,
    });
    const response = await fetch(`${SIMS_FANDOM_API_URL}?${searchParams.toString()}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'sims4-translation-hub-wiki-freshness/1.0',
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new Error(`MediaWiki recentchanges failed with HTTP ${response.status}`);
    }
    const payload = await response.json() as unknown;
    return parseRecentChangesPayload(payload);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchRecentChangesForFreshness(): Promise<{
  main: RecentChangeForFreshness[];
  excludedNonMain: RecentChangeForFreshness[];
}> {
  const [main, allRecent] = await Promise.all([
    fetchRecentChanges({ rcnamespace: '0' }),
    fetchRecentChanges({}),
  ]);
  const excludedNonMain = allRecent
    .filter((change) => change.namespaceId !== null && change.namespaceId !== 0)
    .slice(0, 5);
  return { main, excludedNonMain };
}

function computeFreshnessStatus(behindSeconds: number | null): WikiFreshness['status'] {
  if (behindSeconds === null) return 'unknown';
  if (behindSeconds <= 5 * 60) return 'up_to_date';
  if (behindSeconds <= 60 * 60) return 'behind';
  return 'needs_delta';
}

async function buildWikiFreshness(latestDbRevisionTimestamp: string | null): Promise<WikiFreshness> {
  const checkedAt = new Date().toISOString();
  try {
    const recentChangeScope = await fetchRecentChangesForFreshness();
    const recentChanges = recentChangeScope.main;
    const latest = recentChanges[0] ?? null;
    const latestDbTime = latestDbRevisionTimestamp ? new Date(latestDbRevisionTimestamp).getTime() : Number.NaN;
    const latestApiTime = latest?.timestamp ? new Date(latest.timestamp).getTime() : Number.NaN;
    const behindSeconds = Number.isFinite(latestDbTime) && Number.isFinite(latestApiTime)
      ? Math.max(0, Math.floor((latestApiTime - latestDbTime) / 1000))
      : null;

    const titles = [...new Set(recentChanges.map((change) => change.title))];
    const dbRows = titles.length > 0
      ? await db
          .select({
            title: gameKnowledgeBase.title,
            dbRevisionId: sql<number | null>`max(${gameKnowledgeBase.wikiRevisionId})::int`,
            dbTimestamp: sql<string | null>`max(${gameKnowledgeBase.wikiRevisionTimestamp})::text`,
          })
          .from(gameKnowledgeBase)
          .where(and(
            eq(gameKnowledgeBase.sourceType, 'wiki'),
            eq(gameKnowledgeBase.knowledgeLifecycle, 'active'),
            inArray(gameKnowledgeBase.title, titles)
          ))
          .groupBy(gameKnowledgeBase.title)
      : [];
    const byTitle = new Map(dbRows.map((row) => [row.title, row]));
    const stalePages = recentChanges
      .map((change) => {
        const existing = byTitle.get(change.title);
        const dbRevisionId = existing?.dbRevisionId ?? null;
        const dbTimestamp = existing?.dbTimestamp ?? null;
        const dbTime = dbTimestamp ? new Date(dbTimestamp).getTime() : Number.NaN;
        const apiTime = new Date(change.timestamp).getTime();
        const isStale =
          !existing ||
          (change.revisionId !== null && (dbRevisionId ?? 0) < change.revisionId) ||
          (Number.isFinite(apiTime) && (!Number.isFinite(dbTime) || dbTime < apiTime));
        return isStale
          ? {
              title: change.title,
              apiRevisionId: change.revisionId,
              apiTimestamp: change.timestamp,
              dbRevisionId,
              dbTimestamp,
              sourceUrl: buildWikiSourceUrl(change.title),
            }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .slice(0, 5);

    return {
      status: computeFreshnessStatus(behindSeconds),
      latestDbRevisionTimestamp,
      latestRecentChangeTimestamp: latest?.timestamp ?? null,
      latestRecentChangeTitle: latest?.title ?? null,
      latestRecentChangeRevisionId: latest?.revisionId ?? null,
      behindSeconds,
      checkedAt,
      namespaceScope: 'main',
      namespaceIds: [0],
      excludedRecentChanges: recentChangeScope.excludedNonMain,
      stalePages,
    };
  } catch (error) {
    return {
      status: 'unknown',
      latestDbRevisionTimestamp,
      latestRecentChangeTimestamp: null,
      latestRecentChangeTitle: null,
      latestRecentChangeRevisionId: null,
      behindSeconds: null,
      checkedAt,
      error: error instanceof Error ? error.message : String(error),
      namespaceScope: 'main',
      namespaceIds: [0],
      excludedRecentChanges: [],
      stalePages: [],
    };
  }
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
          max(${gameKnowledgeBase.wikiRevisionTimestamp}) filter (
            where coalesce(${gameKnowledgeBase.canonicalSourceLabel}, 'sims_fandom_api') <> 'sims_fandom_api_fanon'
          )::text as latest_wiki_revision_timestamp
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

    const allRuns = rows.map((row) => {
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
        displayGroupKey: getWikiRunDisplayGroupKey({
          processedCount: row.processedCount,
          summary,
        }),
        bucket: getWikiRunBucket(summary),
        needsEmbed: row.pendingVectorRefresh,
        supersededBy: getSummaryString(summary, 'supersededBy'),
      };
    });

    const activeRuns = allRuns.filter((run) => !run.supersededBy);
    const groupedRuns = new Map<string, typeof allRuns>();
    for (const run of activeRuns) {
      const key = run.displayGroupKey;
      const group = groupedRuns.get(key) ?? [];
      group.push(run);
      groupedRuns.set(key, group);
    }

    const groups = [...groupedRuns.entries()]
      .map(([key, group]) => {
        const latest = group[0]!;
        const createdTimes = group.map((run) => new Date(run.createdAt).getTime()).filter(Number.isFinite);
        return {
          key,
          bucket: latest.bucket,
          namespaceScope: getSummaryString(latest.summary, 'namespaceScope') ?? inferNamespaceScope(getSummaryString(latest.summary, 'sourceLabel')),
          latest,
          historyCount: group.length,
          runIds: group.map((run) => run.id),
          minCreatedAt: new Date(Math.min(...createdTimes)).toISOString(),
          maxCreatedAt: new Date(Math.max(...createdTimes)).toISOString(),
          latestRevisionId: getSummaryNumber(latest.summary, 'maxRevisionId'),
          latestRevisionTimestamp: getSummaryString(latest.summary, 'maxRevisionTimestamp'),
        };
      })
      .sort((left, right) => new Date(right.latest.createdAt).getTime() - new Date(left.latest.createdAt).getTime());

    const latestApiFull = groups.find((group) => group.bucket === 'api_full');
    const latestLocalDump = groups.find((group) => group.bucket === 'local_dump');
    const latestDeltas = groups.filter((group) => group.bucket === 'api_delta').slice(0, 3);
    const unknownGroups = groups.filter((group) => group.bucket === 'unknown');
    const defaultGroups = [...latestDeltas, latestLocalDump, latestApiFull, ...unknownGroups]
      .filter((group): group is NonNullable<typeof group> => Boolean(group))
      .filter((group, index, array) => array.findIndex((candidate) => candidate.key === group.key) === index)
      .slice(0, limit);

    const runs = includeSuperseded
      ? allRuns.slice(0, limit)
      : defaultGroups.map((group) => group.latest);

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
    const wikiFreshness = await buildWikiFreshness(database.latest_wiki_revision_timestamp);

    return ok({
      runs,
      groups: includeSuperseded ? groups : defaultGroups,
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
        wikiFreshness,
        activeWikiSourceMix: sourceMixRows.map((row) => ({
          sourceLabel: row.source_label,
          sourceConfidence: row.source_confidence,
          namespaceScope: inferNamespaceScope(row.source_label),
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
