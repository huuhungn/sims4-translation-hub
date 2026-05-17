import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { translationSuggestions } from '@/db/schema';
import { formatErrorResponse } from '@/lib/errors';
import { env } from '@/lib/env';
import {
  collectTranslationIdsFromJob,
  getWorkspaceAiSuggestionIdFromJob,
  type WorkspaceQueueTaskKind,
} from '@/lib/workspace-queue-utils';
import { failProcessingAiSuggestion } from '@/services/translation-suggestions.service';
import { sanitizeOpsJobProgressForState } from '@/services/ops.service';

export const dynamic = 'force-dynamic';

type AiQueueState = 'queued' | 'generating' | 'failed' | 'completed';

type QueueJobLike = {
  id?: string | number | null;
  data?: unknown;
  failedReason?: string;
  progress?: unknown;
  timestamp?: number;
  processedOn?: number;
  finishedOn?: number;
};

type QueueStatusItem = {
  translationId: number;
  rowId: string;
  suggestionId: number | null;
  taskKind: WorkspaceQueueTaskKind;
  state: AiQueueState;
  errorMessage: string | null;
  suggestedText?: string | null;
  suggestion?: {
    id: number;
    rawId: number;
    optionKey: string;
    kind: 'suggestion';
    translationId: number;
    suggestedText: string;
    text: string;
    source: 'ai';
    sourceLabel: string;
    status: 'ready' | 'processing' | 'failed';
    errorMessage: string | null;
    completedAt: string | null;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  jobId: string | null;
  updatedAt: string | null;
  processedOn?: string | null;
  ageMs?: number | null;
  isLongRunning?: boolean;
  progress?: unknown | null;
};

const STATE_PRIORITY: Record<AiQueueState, number> = {
  generating: 4,
  queued: 3,
  failed: 2,
  completed: 1,
};
const ORPHANED_PROCESSING_GRACE_MS = 2 * 60 * 1000;
const MAX_TRACKED_TRANSLATION_IDS = 250;
const ORPHANED_PROCESSING_FAILURE_REASON =
  'AI generation was marked failed because no live queue job was found for this processing placeholder.';

function isTerminalState(state: AiQueueState): boolean {
  return state === 'failed' || state === 'completed';
}

function normalizeTranslationIds(value: unknown): number[] {
  const raw =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : [];
  return [
    ...new Set(
      raw
        .map((value) => Number(String(value).trim()))
        .filter((value) => Number.isInteger(value) && value > 0)
    ),
  ].slice(0, MAX_TRACKED_TRANSLATION_IDS);
}

function parseTranslationIds(request: NextRequest): number[] {
  return normalizeTranslationIds(request.nextUrl.searchParams.get('translationIds'));
}

async function parseTranslationIdsBody(request: NextRequest): Promise<number[]> {
  try {
    const body = (await request.json()) as { translationIds?: unknown } | null;
    return normalizeTranslationIds(body?.translationIds);
  } catch {
    return [];
  }
}

function toIso(value?: number): string | null {
  return value ? new Date(value).toISOString() : null;
}

function getQueueJobDiagnostics(job: QueueJobLike, state: AiQueueState, now: number) {
  const processedOn = toIso(job.processedOn);
  const startedAtMs = job.processedOn ?? job.timestamp;
  const ageMs =
    state === 'generating' && typeof startedAtMs === 'number' && Number.isFinite(startedAtMs)
      ? Math.max(0, now - startedAtMs)
      : null;

  return {
    processedOn,
    ageMs,
    isLongRunning: ageMs !== null && ageMs >= env.EVALUATION_STALE_ACTIVE_MS,
    progress: sanitizeOpsJobProgressForState(
      job.progress,
      state === 'queued' ? 'waiting' : state === 'generating' ? 'active' : state
    ),
  };
}

function dateToIso(value: Date | null): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

function readAiJobPayload(job: QueueJobLike): { translationId: number | null; suggestionId: number | null } {
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;
  const translationId = Number(payload?.translationId);

  return {
    translationId: Number.isInteger(translationId) && translationId > 0 ? translationId : null,
    suggestionId: getWorkspaceAiSuggestionIdFromJob(job),
  };
}

function addQueueItem(items: Map<number, QueueStatusItem>, item: QueueStatusItem) {
  const current = items.get(item.translationId);
  if (!current) {
    items.set(item.translationId, item);
    return;
  }

  const currentUpdatedAt = String(current?.updatedAt ?? '');
  const nextUpdatedAt = String(item.updatedAt ?? '');
  const bothTerminal = isTerminalState(current.state) && isTerminalState(item.state);
  if (bothTerminal) {
    const updatedAtDelta = nextUpdatedAt.localeCompare(currentUpdatedAt);
    if (updatedAtDelta > 0 || (updatedAtDelta === 0 && STATE_PRIORITY[item.state] > STATE_PRIORITY[current.state])) {
      items.set(item.translationId, item);
    }
    return;
  }

  if (
    STATE_PRIORITY[item.state] > STATE_PRIORITY[current.state] ||
    (STATE_PRIORITY[item.state] === STATE_PRIORITY[current.state] &&
      ((item.suggestionId && !current.suggestionId) ||
        (item.suggestedText && !current.suggestedText) ||
        nextUpdatedAt.localeCompare(currentUpdatedAt) > 0))
  ) {
    items.set(item.translationId, item);
  }
}

function collectAiJobs(
  items: Map<number, QueueStatusItem>,
  jobs: QueueJobLike[],
  state: AiQueueState,
  trackedTranslationIds: Set<number>,
  taskKind: WorkspaceQueueTaskKind,
  now: number
) {
  for (const job of jobs) {
    const { translationId, suggestionId } = readAiJobPayload(job);
    const translationIds = collectTranslationIdsFromJob(job);
    const ids = translationIds.length > 0 ? translationIds : translationId ? [translationId] : [];
    for (const id of ids) {
      if (
        (state === 'completed' || state === 'failed') &&
        (trackedTranslationIds.size === 0 || !trackedTranslationIds.has(id))
      ) {
        continue;
      }

      addQueueItem(items, {
        translationId: id,
        rowId: `target:${id}`,
        suggestionId,
        taskKind,
        state,
        errorMessage: state === 'failed' ? job.failedReason || 'AI generation failed.' : null,
        suggestedText: null,
        suggestion: null,
        jobId: job.id === undefined || job.id === null ? null : String(job.id),
        updatedAt: toIso(job.finishedOn) ?? toIso(job.processedOn) ?? toIso(job.timestamp),
        ...getQueueJobDiagnostics(job, state, now),
      });
    }
  }
}

function collectBatchJobs(
  items: Map<number, QueueStatusItem>,
  jobs: QueueJobLike[],
  state: AiQueueState,
  trackedTranslationIds: Set<number>,
  now: number
) {
  for (const job of jobs) {
    for (const translationId of collectTranslationIdsFromJob(job)) {
      if (
        (state === 'completed' || state === 'failed') &&
        (trackedTranslationIds.size === 0 || !trackedTranslationIds.has(translationId))
      ) {
        continue;
      }

      addQueueItem(items, {
        translationId,
        rowId: `target:${translationId}`,
        suggestionId: null,
        taskKind: 'batch_translate',
        state,
        errorMessage: state === 'failed' ? job.failedReason || 'Batch AI translation failed.' : null,
        suggestedText: null,
        suggestion: null,
        jobId: job.id === undefined || job.id === null ? null : String(job.id),
        updatedAt: toIso(job.finishedOn) ?? toIso(job.processedOn) ?? toIso(job.timestamp),
        ...getQueueJobDiagnostics(job, state, now),
      });
    }
  }
}

async function collectDbBackedAiSuggestions(
  items: Map<number, QueueStatusItem>,
  trackedTranslationIds: number[],
  liveAiSuggestionIds: Set<number>
): Promise<number> {
  const whereClause =
    trackedTranslationIds.length > 0
      ? and(eq(translationSuggestions.source, 'ai'), inArray(translationSuggestions.translationId, trackedTranslationIds))
      : and(eq(translationSuggestions.source, 'ai'), eq(translationSuggestions.status, 'processing'));

  const rows = await db
    .select({
      id: translationSuggestions.id,
      translationId: translationSuggestions.translationId,
      status: translationSuggestions.status,
      errorMessage: translationSuggestions.errorMessage,
      suggestedText: translationSuggestions.suggestedText,
      source: translationSuggestions.source,
      createdBy: translationSuggestions.createdBy,
      createdAt: translationSuggestions.createdAt,
      updatedAt: translationSuggestions.updatedAt,
      completedAt: translationSuggestions.completedAt,
    })
    .from(translationSuggestions)
    .where(whereClause)
    .orderBy(desc(translationSuggestions.updatedAt), desc(translationSuggestions.id))
    .limit(trackedTranslationIds.length > 0 ? 500 : 100);

  const seen = new Set<number>();
  const orphanedCutoff = Date.now() - ORPHANED_PROCESSING_GRACE_MS;
  let orphanedProcessingCount = 0;

  for (const row of rows) {
    const isOrphanedProcessing =
      row.status === 'processing' &&
      !liveAiSuggestionIds.has(row.id) &&
      row.updatedAt instanceof Date &&
      row.updatedAt.getTime() < orphanedCutoff;
    let status = row.status;
    let errorMessage = row.errorMessage;
    let completedAt = row.completedAt;
    let updatedAt = row.updatedAt;

    if (isOrphanedProcessing) {
      orphanedProcessingCount += 1;
      const failed = await failProcessingAiSuggestion({
        suggestionId: row.id,
        reason: ORPHANED_PROCESSING_FAILURE_REASON,
        failedBy: 'system',
      });

      if (failed) {
        status = failed.status;
        errorMessage = failed.errorMessage;
        completedAt = failed.completedAt;
        updatedAt = failed.updatedAt;
      } else {
        const now = new Date();
        status = 'failed';
        errorMessage = errorMessage || ORPHANED_PROCESSING_FAILURE_REASON;
        completedAt = now;
        updatedAt = now;
      }
    }

    if (seen.has(row.translationId)) continue;
    seen.add(row.translationId);

    const existing = items.get(row.translationId);

    const state: AiQueueState =
      status === 'failed' ? 'failed' : status === 'ready' ? 'completed' : 'queued';
    if (
      existing &&
      ((state === 'queued' && isTerminalState(existing.state)) ||
        STATE_PRIORITY[existing.state] > STATE_PRIORITY[state] ||
        (STATE_PRIORITY[existing.state] === STATE_PRIORITY[state] && state === 'queued'))
    ) {
      continue;
    }
    const suggestedText = typeof row.suggestedText === 'string' ? row.suggestedText : '';
    const createdAtIso = dateToIso(row.createdAt) ?? new Date().toISOString();
    const updatedAtIso = dateToIso(updatedAt) ?? createdAtIso;
    const completedAtIso = dateToIso(completedAt);

    const dbBackedItem: QueueStatusItem = {
      translationId: row.translationId,
      rowId: `target:${row.translationId}`,
      suggestionId: row.id,
      taskKind: 'generation',
      state,
      errorMessage: status === 'failed' ? errorMessage || 'AI generation failed.' : null,
      suggestedText: status === 'ready' ? suggestedText : null,
      suggestion: {
        id: row.id,
        rawId: row.id,
        optionKey: `suggestion:${row.id}`,
        kind: 'suggestion',
        translationId: row.translationId,
        suggestedText,
        text: suggestedText,
        source: 'ai',
        sourceLabel: 'AI Suggestion',
        status: status === 'ready' || status === 'failed' ? status : 'processing',
        errorMessage,
        completedAt: completedAtIso,
        createdBy: row.createdBy ?? 'system',
        createdAt: createdAtIso,
        updatedAt: updatedAtIso,
      },
      jobId: null,
      updatedAt: completedAtIso ?? updatedAtIso,
    };

    const canEnrichCompletedQueueItem =
      existing &&
      existing.state === 'completed' &&
      state === 'completed' &&
      !existing.suggestion &&
      (existing.suggestionId === null || existing.suggestionId === row.id);

    if (canEnrichCompletedQueueItem) {
      items.set(row.translationId, {
        ...existing,
        suggestionId: existing.suggestionId ?? row.id,
        suggestedText: dbBackedItem.suggestedText,
        suggestion: dbBackedItem.suggestion,
      });
      continue;
    }

    addQueueItem(items, dbBackedItem);
  }

  return orphanedProcessingCount;
}

async function buildQueueStatusResponse(trackedTranslationIds: number[]) {
    const trackedTranslationIdSet = new Set(trackedTranslationIds);
    const { getEvaluationQueue, getWorkspaceAiGenerationQueue, getWorkspaceBatchTranslateQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceAiGenerationQueue = getWorkspaceAiGenerationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();

    const [
      activeJobs,
      waitingJobs,
      delayedJobs,
      failedJobs,
      completedJobs,
      aiActiveJobs,
      aiWaitingJobs,
      aiDelayedJobs,
      aiFailedJobs,
      aiCompletedJobs,
      batchActiveJobs,
      batchWaitingJobs,
      batchDelayedJobs,
      batchFailedJobs,
      batchCompletedJobs,
    ] = await Promise.all([
      evaluationQueue.getJobs(['active']),
      evaluationQueue.getJobs(['waiting']),
      evaluationQueue.getJobs(['delayed']),
      evaluationQueue.getJobs(['failed']),
      trackedTranslationIds.length > 0 ? evaluationQueue.getJobs(['completed']) : Promise.resolve([]),
      workspaceAiGenerationQueue.getJobs(['active']),
      workspaceAiGenerationQueue.getJobs(['waiting']),
      workspaceAiGenerationQueue.getJobs(['delayed']),
      workspaceAiGenerationQueue.getJobs(['failed']),
      trackedTranslationIds.length > 0 ? workspaceAiGenerationQueue.getJobs(['completed']) : Promise.resolve([]),
      workspaceBatchTranslateQueue.getJobs(['active']),
      workspaceBatchTranslateQueue.getJobs(['waiting']),
      workspaceBatchTranslateQueue.getJobs(['delayed']),
      workspaceBatchTranslateQueue.getJobs(['failed']),
      trackedTranslationIds.length > 0 ? workspaceBatchTranslateQueue.getJobs(['completed']) : Promise.resolve([]),
    ]);

    const now = Date.now();
    const items = new Map<number, QueueStatusItem>();
    collectAiJobs(items, completedJobs, 'completed', trackedTranslationIdSet, 'evaluation', now);
    collectAiJobs(items, failedJobs, 'failed', trackedTranslationIdSet, 'evaluation', now);
    collectAiJobs(items, waitingJobs, 'queued', trackedTranslationIdSet, 'evaluation', now);
    collectAiJobs(items, delayedJobs, 'queued', trackedTranslationIdSet, 'evaluation', now);
    collectAiJobs(items, activeJobs, 'generating', trackedTranslationIdSet, 'evaluation', now);
    collectAiJobs(items, aiCompletedJobs, 'completed', trackedTranslationIdSet, 'generation', now);
    collectAiJobs(items, aiFailedJobs, 'failed', trackedTranslationIdSet, 'generation', now);
    collectAiJobs(items, aiWaitingJobs, 'queued', trackedTranslationIdSet, 'generation', now);
    collectAiJobs(items, aiDelayedJobs, 'queued', trackedTranslationIdSet, 'generation', now);
    collectAiJobs(items, aiActiveJobs, 'generating', trackedTranslationIdSet, 'generation', now);
    collectBatchJobs(items, batchWaitingJobs, 'queued', trackedTranslationIdSet, now);
    collectBatchJobs(items, batchDelayedJobs, 'queued', trackedTranslationIdSet, now);
    collectBatchJobs(items, batchActiveJobs, 'generating', trackedTranslationIdSet, now);
    collectBatchJobs(items, batchFailedJobs, 'failed', trackedTranslationIdSet, now);
    collectBatchJobs(items, batchCompletedJobs, 'completed', trackedTranslationIdSet, now);
    const liveAiSuggestionIds = new Set(
      [...aiActiveJobs, ...aiWaitingJobs, ...aiDelayedJobs]
        .map(getWorkspaceAiSuggestionIdFromJob)
        .filter((value): value is number => value !== null)
    );
    const orphanedProcessingCount = await collectDbBackedAiSuggestions(
      items,
      trackedTranslationIds,
      liveAiSuggestionIds
    );

    const queueItems = [...items.values()].sort((left, right) => {
      const priorityDelta = STATE_PRIORITY[right.state] - STATE_PRIORITY[left.state];
      if (priorityDelta !== 0) return priorityDelta;
      return String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''));
    });

    const processingCount = queueItems.filter((item) => item.state === 'generating').length;
    const queuedCount = queueItems.filter((item) => item.state === 'queued').length;
    const failedCount = queueItems.filter((item) => item.state === 'failed').length;
    const completedCount = queueItems.filter((item) => item.state === 'completed').length;
    const longRunningCount = queueItems.filter((item) => item.isLongRunning).length;
    const activeIds = queueItems
      .filter((item) => item.state === 'generating' || item.state === 'queued')
      .map((item) => item.translationId);

    return NextResponse.json({
      success: true,
      data: {
        activeIds,
        activeCount: processingCount,
        longRunningCount,
        longRunningWarningMs: env.EVALUATION_STALE_ACTIVE_MS,
        totalActive: processingCount,
        totalWaiting: queuedCount,
        processingCount,
        queuedCount,
        completedCount,
        failedCount,
        summary: {
          processingCount,
          queuedCount,
          completedCount,
          failedCount,
          activeCount: processingCount,
          longRunningCount,
          longRunningWarningMs: env.EVALUATION_STALE_ACTIVE_MS,
          totalActive: processingCount + queuedCount,
          orphanedProcessingCount,
        },
        items: queueItems,
      },
    });
}

export async function GET(request: NextRequest) {
  try {
    return await buildQueueStatusResponse(parseTranslationIds(request));
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(request: NextRequest) {
  try {
    return await buildQueueStatusResponse(await parseTranslationIdsBody(request));
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
