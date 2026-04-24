import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';
import { AppError, DatabaseError } from '@/lib/errors';
import { collectTranslationIdsFromJob } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  translationIds: z.array(z.number().int().positive()).min(1).max(1000),
});

const CHUNK_SIZE = 20;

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
    const uniqueIds = [...new Set(parsed.translationIds)];
    stage = 'queue-init';
    const { getEvaluationQueue, getWorkspaceBatchTranslateQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();
    console.log('[API /workspace/batch-translate POST] Requested ids:', uniqueIds);

    stage = 'queue-read';
    const [batchJobs, evalJobs] = await Promise.all([
      workspaceBatchTranslateQueue.getJobs(['active', 'waiting', 'delayed']),
      evaluationQueue.getJobs(['active', 'waiting', 'delayed']),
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
    for (const job of [...batchJobs, ...evalJobs]) {
      for (const translationId of collectTranslationIdsFromJob(job)) {
        queuedIds.add(translationId);
      }
    }

    const eligibleRows = candidateRows.filter((row) => !queuedIds.has(row.id));
    const acceptedIds = eligibleRows.map((row) => row.id);
    const chunks = chunkArray(acceptedIds, CHUNK_SIZE);
    console.log('[API /workspace/batch-translate POST] Accepted ids:', acceptedIds);
    console.log('[API /workspace/batch-translate POST] Chunk count:', chunks.length);

    stage = 'enqueue';
    for (const [index, chunk] of chunks.entries()) {
      try {
        await workspaceBatchTranslateQueue.add(
          'batch-translate',
          { translationIds: chunk },
          {
            jobId: `batch-translate:chunk:${Date.now()}:${index}:${chunk.join('-')}`,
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
