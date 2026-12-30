import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';
import { WORKSPACE_CONTENT_FILTERS } from '@/services/workspace.service';
import { AppError, DatabaseError } from '@/lib/errors';
import { collectTranslationIdsFromJob, getBatchTranslateJobId, getWorkspaceBulkAiJobId } from '@/lib/workspace-queue-utils';
import type { WorkspaceBulkFilterScopeData } from '@/lib/queue';
import { env } from '@/lib/env';
import { resolveRequestActor } from '@/lib/request-actor';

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
  chunkSize: z.number().int().positive().max(50).optional(),
  draftModelName: z.string().trim().min(1).max(120).nullable().optional(),
}).refine((value) => Boolean(value.selection || value.translationIds?.length), {
  message: 'Provide translationIds or selection.',
});

function normalizeDraftModelName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed || null;
}

function getRequestedChunkSize(value: number | undefined): number {
  const fallback = Number(env.BATCH_TRANSLATE_CHUNK_SIZE);
  const chunkSize = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(1, Math.min(50, Math.floor(chunkSize)));
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }

  return chunks;
}

function getNestedErrorMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return undefined;
}

export async function POST(request: NextRequest) {
  let stage: 'parse' | 'queue-init' | 'queue-read' | 'db-query' | 'enqueue' = 'parse';

  try {
    const parsed = requestSchema.parse(await request.json());
    const draftModelName = normalizeDraftModelName(parsed.draftModelName);
    const selection = parsed.selection ?? {
      mode: 'ids' as const,
      translationIds: parsed.translationIds ?? [],
    };

    if (selection.mode === 'filter') {
      const chunkSize = getRequestedChunkSize(parsed.chunkSize);
      stage = 'queue-init';
      const { getWorkspaceBulkAiQueue } = await import('@/lib/queue');
      const queue = getWorkspaceBulkAiQueue();
      const jobId = getWorkspaceBulkAiJobId('batch-translate');
      await queue.add(
        'workspace-bulk-ai',
        {
          operation: 'batch_translate',
          filters: selection.filters as WorkspaceBulkFilterScopeData,
          requestedAt: new Date().toISOString(),
          requestedBy: await resolveRequestActor(request),
          chunkSize,
          draftModelName,
        },
        { jobId }
      );

      return NextResponse.json({
        success: true,
        data: {
          bulkQueued: true,
          bulkJobId: jobId,
          acceptedCount: 0,
          acceptedIds: [],
          skippedCount: 0,
          chunkCount: 0,
        },
      });
    }

    const uniqueIds = [...new Set(selection.translationIds)];
    const chunkSize = getRequestedChunkSize(parsed.chunkSize);
    stage = 'queue-init';
    const { getEvaluationQueue, getWorkspaceAiGenerationQueue, getWorkspaceBatchTranslateQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceAiGenerationQueue = getWorkspaceAiGenerationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();
    console.log('[API /workspace/batch-translate POST] Requested ids:', uniqueIds);

    stage = 'queue-read';
    const [batchJobs, evalJobs, aiJobs] = await Promise.all([
      workspaceBatchTranslateQueue.getJobs(['active', 'waiting', 'delayed']),
      evaluationQueue.getJobs(['active', 'waiting', 'delayed']),
      workspaceAiGenerationQueue.getJobs(['active', 'waiting', 'delayed']),
    ]).catch((error) => {
      console.error('[API /workspace/batch-translate POST] Queue inspection failed.', { stage, error });
      throw error;
    });

    stage = 'db-query';
    const candidateRows = await listTranslationsForBatchTranslation(uniqueIds).catch((error) => {
      console.error('[API /workspace/batch-translate POST] Candidate query failed.', {
        stage,
        requestedIds: uniqueIds,
        error,
      });
      throw error;
    });

    const queuedIds = new Set<number>();
    for (const job of [...batchJobs, ...evalJobs, ...aiJobs]) {
      for (const translationId of collectTranslationIdsFromJob(job)) {
        queuedIds.add(translationId);
      }
    }

    const eligibleRows = candidateRows.filter((row) => !queuedIds.has(row.id));
    const acceptedIds = eligibleRows.map((row) => row.id);
    const chunks = chunkArray(acceptedIds, chunkSize);
    console.log('[API /workspace/batch-translate POST] Accepted ids:', acceptedIds);
    console.log('[API /workspace/batch-translate POST] Chunk count:', chunks.length);

    stage = 'enqueue';
    for (const [index, chunk] of chunks.entries()) {
      try {
        await workspaceBatchTranslateQueue.add(
          'batch-translate',
          { translationIds: chunk, taskKind: 'batch_translate', draftModelName },
          {
            jobId: getBatchTranslateJobId(index, chunk),
          }
        );
      } catch (error) {
        console.error('[API /workspace/batch-translate POST] Enqueue failed.', {
          stage,
          chunkIndex: index,
          chunk,
          error,
        });
        throw error;
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        acceptedCount: acceptedIds.length,
        acceptedIds,
        skippedCount: uniqueIds.length - acceptedIds.length,
        chunkCount: chunks.length,
        chunkSize,
      },
    });
  } catch (error) {
    const status =
      error instanceof z.ZodError
        ? 400
        : error instanceof AppError
          ? error.statusCode
          : 500;
    const code =
      error instanceof z.ZodError
        ? 'VALIDATION_ERROR'
        : error instanceof AppError
          ? error.code
          : 'INTERNAL_ERROR';
    const message =
      error instanceof z.ZodError
        ? error.issues.map((issue) => issue.message).join('; ')
        : error instanceof Error
          ? error.message
          : 'Unknown batch translation error';
    const nestedMessage =
      error instanceof DatabaseError ? getNestedErrorMessage(error.originalError) : undefined;

    console.error('[API /workspace/batch-translate POST] Request failed.', {
      stage,
      status,
      code,
      message,
      nestedMessage,
      error,
    });

    return NextResponse.json(
      {
        success: false,
        error: {
          code,
          message,
          debug: {
            stage,
            name: error instanceof Error ? error.name : 'UnknownError',
            stack: error instanceof Error ? error.stack : undefined,
            originalErrorMessage: nestedMessage,
          },
        },
      },
      { status }
    );
  }
}
