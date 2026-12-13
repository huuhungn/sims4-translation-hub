import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForEvaluation } from '@/services/translation.service';
import { WORKSPACE_CONTENT_FILTERS } from '@/services/workspace.service';
import { clearWorkspaceEvaluationScores, listWorkspaceOptions } from '@/services/translation-suggestions.service';
import { formatErrorResponse } from '@/lib/errors';
import { collectTranslationIdsFromJob, getEvaluationChunkJobId, getEvaluationRunJobId, getWorkspaceBulkAiJobId } from '@/lib/workspace-queue-utils';
import { env } from '@/lib/env';
import { normalizeEvaluationMode } from '@/lib/evaluation-mode';
import type { EvaluationJobData, WorkspaceBulkFilterScopeData } from '@/lib/queue';

export const dynamic = 'force-dynamic';

const workspaceStatusSchema = z.enum([
  'pending',
  'ai_translated',
  'human_edited',
  'approved',
  'rejected',
  'needs_review',
  'not_translated',
  'draft',
  'ai_suggested',
]);
const filterScopeSchema = z.object({
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
  packs: z.array(z.string().trim().min(1)).max(200).optional(),
  status: workspaceStatusSchema.optional(),
  sourceState: z.enum([
    'active',
    'missing',
    'changed',
    'new',
    'target_new',
    'target_changed',
    'target_candidate_added',
    'target_unchanged',
  ]).optional(),
  aiScore: z.enum(['all', 'evaluated', 'pending', 'high_confidence', 'low_confidence']).optional(),
  content: z.enum(WORKSPACE_CONTENT_FILTERS).optional(),
  search: z.string().trim().max(300).optional(),
});
const selectionSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('ids'),
    translationIds: z.array(z.number().int().positive()).min(1).max(1000),
  }),
  z.object({
    mode: z.literal('filter'),
    filters: filterScopeSchema,
  }),
]);
const requestSchema = z.object({
  translationIds: z.array(z.number().int().positive()).min(1).max(1000).optional(),
  selection: selectionSchema.optional(),
  autoApprove: z.boolean().optional().default(false),
  forceApprove: z.boolean().optional().default(false),
  chunkSize: z.number().int().min(1).max(100).optional(),
  rowTimeoutMs: z.number().int().min(10_000).max(10 * 60_000).optional(),
  evaluationMode: z.enum(['quality', 'balanced', 'latency', 'deep']).optional(),
  maxLlmOptions: z.number().int().min(1).max(12).optional(),
  runCircuitKey: z.string().trim().min(1).max(120).optional(),
}).refine((value) => Boolean(value.selection || value.translationIds?.length), {
  message: 'Provide translationIds or selection.',
});

type EvaluationQueueLike = {
  getJobs?: (types?: string[], start?: number, end?: number, asc?: boolean) => Promise<Array<{
    id?: string | number | null;
    data?: unknown;
    getState?: () => Promise<string>;
  }>>;
  add: (name: string, data: EvaluationJobData, options: { jobId: string }) => Promise<unknown>;
};

async function listLiveEvaluationTranslationIds(evaluationQueue: EvaluationQueueLike): Promise<Set<number>> {
  const translationIds = new Set<number>();
  const liveJobs = evaluationQueue.getJobs
    ? await evaluationQueue.getJobs(['waiting', 'active', 'delayed', 'paused'], 0, 999, false)
    : [];

  for (const job of liveJobs) {
    for (const translationId of collectTranslationIdsFromJob(job)) {
      translationIds.add(translationId);
    }
  }

  return translationIds;
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.parse(await request.json());
    const evaluationMode = normalizeEvaluationMode(parsed.evaluationMode, env.EVALUATION_DEFAULT_MODE);
    const effectiveAutoApprove = evaluationMode === 'deep' ? false : parsed.autoApprove;
    const effectiveForceApprove = evaluationMode === 'deep' ? false : parsed.forceApprove;
    const selection = parsed.selection ?? {
      mode: 'ids' as const,
      translationIds: parsed.translationIds ?? [],
    };

    if (selection.mode === 'filter') {
      const { getWorkspaceBulkAiQueue } = await import('@/lib/queue');
      const queue = getWorkspaceBulkAiQueue();
      const operation = effectiveAutoApprove && effectiveForceApprove ? 'evaluate_approve' : 'evaluate';
      const jobId = getWorkspaceBulkAiJobId(operation);
      const requestedChunkSize = parsed.chunkSize ?? env.EVALUATION_BATCH_SIZE;
      await queue.add(
        'workspace-bulk-ai',
        {
          operation,
          filters: selection.filters as WorkspaceBulkFilterScopeData,
          requestedAt: new Date().toISOString(),
          requestedBy: getEditorId(request),
          chunkSize: requestedChunkSize,
          autoApprove: effectiveAutoApprove,
          forceApprove: effectiveForceApprove,
          rowTimeoutMs: parsed.rowTimeoutMs,
          evaluationMode,
          maxLlmOptions: parsed.maxLlmOptions,
          runCircuitKey: parsed.runCircuitKey,
        },
        { jobId }
      );

      return NextResponse.json({
        success: true,
        message: `Queued bulk ${operation === 'evaluate_approve' ? 'evaluation + approval' : 'evaluation'} job.`,
        data: {
          bulkQueued: true,
          bulkJobId: jobId,
          requestedCount: 0,
          eligibleCount: 0,
          queuedCount: 0,
          skippedCount: 0,
          clearedEvaluationCount: 0,
          chunkCount: 0,
          autoApprove: effectiveAutoApprove,
          forceApprove: effectiveForceApprove,
          chunkSize: requestedChunkSize,
          rowTimeoutMs: parsed.rowTimeoutMs ?? null,
          evaluationMode,
          maxLlmOptions: parsed.maxLlmOptions ?? null,
          runCircuitKey: parsed.runCircuitKey ?? null,
        },
      });
    }

    const uniqueIds = [...new Set(selection.translationIds)];
    const { getEvaluationQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue() as unknown as EvaluationQueueLike;

    const legacyEligibleTranslations = await listTranslationsForEvaluation(uniqueIds);
    const legacyEligibleIds = new Set(legacyEligibleTranslations.map((translation) => translation.id));
    const optionEligibleIds = new Set<number>();

    await Promise.all(
      uniqueIds.map(async (translationId) => {
        try {
          const options = await listWorkspaceOptions(translationId);
          if (options.some((option) => (option.status === 'ready' || option.status === 'failed') && option.suggestedText.trim().length > 0)) {
            optionEligibleIds.add(translationId);
          }
        } catch {
          // Keep bulk evaluation resilient; invalid/deleted rows are simply not eligible.
        }
      })
    );

    const eligibleTranslations = [...new Set([...legacyEligibleIds, ...optionEligibleIds])].map((id) => ({ id }));
    const liveEvaluationIds = await listLiveEvaluationTranslationIds(evaluationQueue);
    const queueableIds: number[] = [];
    let clearedEvaluationCount = 0;

    for (const translation of eligibleTranslations) {
      if (liveEvaluationIds.has(translation.id)) {
        continue;
      }

      if (optionEligibleIds.has(translation.id)) {
        const cleared = await clearWorkspaceEvaluationScores({
          translationId: translation.id,
          clearedBy: getEditorId(request),
        });
        clearedEvaluationCount += cleared.clearedCount;
      }

      liveEvaluationIds.add(translation.id);
      queueableIds.push(translation.id);
    }

    const requestedChunkSize = parsed.chunkSize ?? env.EVALUATION_BATCH_SIZE;
    const chunks = chunkArray(queueableIds, Math.max(1, requestedChunkSize));
    for (const [index, chunk] of chunks.entries()) {
      await evaluationQueue.add(
        chunk.length === 1 ? 'evaluate' : 'evaluate-chunk',
        chunk.length === 1
          ? {
              translationId: chunk[0],
              autoApprove: effectiveAutoApprove,
              forceApprove: effectiveForceApprove,
              rowTimeoutMs: parsed.rowTimeoutMs,
              evaluationMode,
              maxLlmOptions: parsed.maxLlmOptions,
              runCircuitKey: parsed.runCircuitKey,
              taskKind: 'evaluation',
            }
          : {
              translationIds: chunk,
              autoApprove: effectiveAutoApprove,
              forceApprove: effectiveForceApprove,
              forceReevaluateApproved: effectiveForceApprove,
              rowTimeoutMs: parsed.rowTimeoutMs,
              evaluationMode,
              maxLlmOptions: parsed.maxLlmOptions,
              runCircuitKey: parsed.runCircuitKey,
              taskKind: 'evaluation',
            },
        { jobId: chunk.length === 1 ? getEvaluationRunJobId(chunk[0]) : getEvaluationChunkJobId(index, chunk) }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Queued ${queueableIds.length} evaluation jobs.`,
      data: {
        requestedCount: uniqueIds.length,
        eligibleCount: eligibleTranslations.length,
        queuedCount: queueableIds.length,
        skippedCount: uniqueIds.length - queueableIds.length,
        clearedEvaluationCount,
        chunkCount: chunks.length,
        autoApprove: effectiveAutoApprove,
        forceApprove: effectiveForceApprove,
        chunkSize: requestedChunkSize,
        rowTimeoutMs: parsed.rowTimeoutMs ?? null,
        evaluationMode,
        maxLlmOptions: parsed.maxLlmOptions ?? null,
        runCircuitKey: parsed.runCircuitKey ?? null,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
