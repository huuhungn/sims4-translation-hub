import { NextRequest } from 'next/server';
import { desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { sourceImportRuns } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

const limitSchema = z.coerce.number().int().min(1).max(100).default(20);
const includeSupersededSchema = z.enum(['1', 'true', 'yes']).optional();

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
    const includeSuperseded = includeSupersededSchema.safeParse(
      request.nextUrl.searchParams.get('includeSuperseded') ?? undefined
    ).success;
    const rows = await db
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
      .limit(includeSuperseded ? limit : 100);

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

    return ok({ runs });
  } catch (error) {
    return fail(error);
  }
}
