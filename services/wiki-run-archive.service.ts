import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { sourceImportRuns } from '@/db/schema';

export type WikiRunArchiveOptions = {
  dryRun?: boolean;
  keepRecentDeltas?: number;
};

export type WikiRunArchiveUpdate = {
  id: string;
  canonicalId: string;
  reason: 'duplicate_wiki_run_fingerprint' | 'archive_superseded_wiki_run_policy';
  fingerprint: string;
  bucket: string;
  createdAt: Date;
};

export type WikiRunArchiveResult = {
  dryRun: boolean;
  scanned: number;
  archived: number;
  duplicateGroups: number;
  kept: number;
  updates: WikiRunArchiveUpdate[];
};

export type WikiRunPruneOptions = {
  dryRun?: boolean;
  olderThanDays?: number;
  keepRecentDeltas?: number;
};

export type WikiRunPruneCandidate = {
  id: string;
  bucket: string;
  fingerprint: string;
  createdAt: Date;
  supersededBy: string;
};

export type WikiRunPruneResult = {
  dryRun: boolean;
  scanned: number;
  pruned: number;
  olderThanDays: number;
  keepRecentDeltas: number;
  cutoff: string;
  candidates: WikiRunPruneCandidate[];
};

type WikiRunRow = {
  id: string;
  processedCount: number;
  pendingVectorRefresh: boolean;
  summary: unknown;
  createdAt: Date;
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readNumber(summary: Record<string, unknown>, key: string): number | string {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 'n/a';
}

export function getWikiRunFingerprint(input: {
  processedCount: number;
  summary: Record<string, unknown>;
}): string {
  return [
    readString(input.summary, 'sourceLabel') ?? 'unknown_source',
    readString(input.summary, 'apiMode') ?? 'local',
    readNumber(input.summary, 'pageCount'),
    readNumber(input.summary, 'chunkCount') === 'n/a'
      ? input.processedCount
      : readNumber(input.summary, 'chunkCount'),
    readNumber(input.summary, 'maxRevisionId'),
    readString(input.summary, 'maxRevisionTimestamp') ??
      readString(input.summary, 'dumpTimestamp') ??
      'n/a',
  ].join('|');
}

function getWikiRunBucket(row: WikiRunRow): string {
  const summary = asObject(row.summary);
  const sourceLabel = readString(summary, 'sourceLabel');
  const apiMode = readString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'local_dump';
  if (sourceLabel === 'sims_fandom_api' && apiMode === 'full') return 'api_full';
  if (sourceLabel === 'sims_fandom_api' && apiMode === 'delta') return 'api_delta';
  return 'unknown';
}

function readSupersededBy(row: WikiRunRow): string | null {
  return readString(asObject(row.summary), 'supersededBy');
}

export async function archiveSupersededWikiRuns(options: WikiRunArchiveOptions = {}): Promise<WikiRunArchiveResult> {
  const dryRun = options.dryRun ?? false;
  const keepRecentDeltas = Math.max(1, options.keepRecentDeltas ?? 3);
  const rows = await db
    .select({
      id: sourceImportRuns.id,
      processedCount: sourceImportRuns.processedCount,
      pendingVectorRefresh: sourceImportRuns.pendingVectorRefresh,
      summary: sourceImportRuns.summary,
      createdAt: sourceImportRuns.createdAt,
    })
    .from(sourceImportRuns)
    .where(sql`${sourceImportRuns.sourceKind} = 'knowledge' and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'`)
    .orderBy(desc(sourceImportRuns.createdAt));

  const activeRows = rows.filter((row) => typeof asObject(row.summary).supersededBy !== 'string');
  const keepIds = new Set<string>();
  const canonicalByBucket = new Map<string, string>();
  const bucketCounts = new Map<string, number>();
  const groups = new Map<string, WikiRunRow[]>();

  for (const row of activeRows) {
    const bucket = getWikiRunBucket(row);
    const seen = bucketCounts.get(bucket) ?? 0;
    bucketCounts.set(bucket, seen + 1);

    if (bucket === 'local_dump' || bucket === 'api_full') {
      if (seen === 0) {
        keepIds.add(row.id);
        canonicalByBucket.set(bucket, row.id);
      }
    } else if (bucket === 'api_delta') {
      if (seen < keepRecentDeltas) {
        keepIds.add(row.id);
        if (seen === 0) canonicalByBucket.set(bucket, row.id);
      }
    } else {
      keepIds.add(row.id);
      if (seen === 0) canonicalByBucket.set(bucket, row.id);
    }

    const fingerprint = getWikiRunFingerprint({
      processedCount: row.processedCount,
      summary: asObject(row.summary),
    });
    const group = groups.get(fingerprint) ?? [];
    group.push(row);
    groups.set(fingerprint, group);
  }

  const duplicateGroups = [...groups.values()].filter((group) => group.length > 1).length;
  const duplicateCanonicalById = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    const canonical = group[0];
    if (!canonical) continue;
    for (const row of group.slice(1)) {
      duplicateCanonicalById.set(row.id, canonical.id);
    }
  }

  const updates: WikiRunArchiveUpdate[] = [];
  const seenUpdateIds = new Set<string>();
  for (const row of activeRows) {
    if (keepIds.has(row.id) && !duplicateCanonicalById.has(row.id)) continue;

    const summary = asObject(row.summary);
    const fingerprint = getWikiRunFingerprint({
      processedCount: row.processedCount,
      summary,
    });
    const bucket = getWikiRunBucket(row);
    const duplicateCanonicalId = duplicateCanonicalById.get(row.id);
    const canonicalId = duplicateCanonicalId ?? canonicalByBucket.get(bucket) ?? activeRows[0]?.id ?? row.id;
    const reason = duplicateCanonicalId
      ? 'duplicate_wiki_run_fingerprint'
      : 'archive_superseded_wiki_run_policy';

    if (canonicalId === row.id || seenUpdateIds.has(row.id)) continue;
    seenUpdateIds.add(row.id);

    updates.push({
      id: row.id,
      canonicalId,
      reason,
      fingerprint,
      bucket,
      createdAt: row.createdAt,
    });
  }

  const now = new Date().toISOString();
  if (!dryRun) {
    for (const update of updates) {
      const row = activeRows.find((candidate) => candidate.id === update.id);
      if (!row) continue;
      const summary = asObject(row.summary);
      await db
        .update(sourceImportRuns)
        .set({
          summary: {
            ...summary,
            supersededBy: update.canonicalId,
            supersededAt: now,
            supersededReason: update.reason,
            supersededFingerprint: update.fingerprint,
            archivedBy: 'archive_superseded_wiki_runs',
          },
          updatedAt: new Date(),
        })
        .where(eq(sourceImportRuns.id, update.id));
    }
  }

  return {
    dryRun,
    scanned: rows.length,
    archived: updates.length,
    duplicateGroups,
    kept: activeRows.length - updates.length,
    updates,
  };
}

export async function pruneArchivedWikiRuns(options: WikiRunPruneOptions = {}): Promise<WikiRunPruneResult> {
  const dryRun = options.dryRun ?? true;
  const olderThanDays = Math.max(1, Math.min(3650, options.olderThanDays ?? 30));
  const keepRecentDeltas = Math.max(1, Math.min(50, options.keepRecentDeltas ?? 5));
  const cutoffDate = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);

  const rows = await db
    .select({
      id: sourceImportRuns.id,
      processedCount: sourceImportRuns.processedCount,
      pendingVectorRefresh: sourceImportRuns.pendingVectorRefresh,
      summary: sourceImportRuns.summary,
      createdAt: sourceImportRuns.createdAt,
    })
    .from(sourceImportRuns)
    .where(sql`${sourceImportRuns.sourceKind} = 'knowledge' and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'`)
    .orderBy(desc(sourceImportRuns.createdAt));

  const keepIds = new Set<string>();
  const latestByBucket = new Map<string, string>();
  const deltaGroups = new Map<string, WikiRunRow[]>();

  for (const row of rows) {
    const bucket = getWikiRunBucket(row);
    if ((bucket === 'local_dump' || bucket === 'api_full') && !latestByBucket.has(bucket)) {
      latestByBucket.set(bucket, row.id);
      keepIds.add(row.id);
    }

    if (bucket === 'api_delta') {
      const fingerprint = getWikiRunFingerprint({
        processedCount: row.processedCount,
        summary: asObject(row.summary),
      });
      const group = deltaGroups.get(fingerprint) ?? [];
      group.push(row);
      deltaGroups.set(fingerprint, group);
    }
  }

  const latestDeltaGroups = [...deltaGroups.values()]
    .sort((left, right) => right[0]!.createdAt.getTime() - left[0]!.createdAt.getTime())
    .slice(0, keepRecentDeltas);
  for (const group of latestDeltaGroups) {
    for (const row of group) keepIds.add(row.id);
  }

  const candidates = rows
    .filter((row) => {
      const supersededBy = readSupersededBy(row);
      return Boolean(supersededBy) && row.createdAt < cutoffDate && !keepIds.has(row.id);
    })
    .map((row) => ({
      id: row.id,
      bucket: getWikiRunBucket(row),
      fingerprint: getWikiRunFingerprint({
        processedCount: row.processedCount,
        summary: asObject(row.summary),
      }),
      createdAt: row.createdAt,
      supersededBy: readSupersededBy(row) ?? 'unknown',
    }));

  if (!dryRun && candidates.length > 0) {
    await db
      .delete(sourceImportRuns)
      .where(inArray(sourceImportRuns.id, candidates.map((candidate) => candidate.id)));
  }

  return {
    dryRun,
    scanned: rows.length,
    pruned: candidates.length,
    olderThanDays,
    keepRecentDeltas,
    cutoff: cutoffDate.toISOString(),
    candidates,
  };
}
