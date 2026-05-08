import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForEvaluation } from '@/services/translation.service';
import { clearWorkspaceEvaluationScores, listWorkspaceOptions } from '@/services/translation-suggestions.service';
import { formatErrorResponse } from '@/lib/errors';
import { getEvaluationJobId } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  translationIds: z.array(z.number().int().positive()).min(1).max(1000),
});

type EvaluationQueueLike = {
  getJob: (jobId: string) => Promise<{
    getState: () => Promise<string>;
    remove: () => Promise<void>;
  } | null | undefined>;
  add: (name: string, data: { translationId: number }, options: { jobId: string }) => Promise<unknown>;
};

async function enqueueEvaluationJob(evaluationQueue: EvaluationQueueLike, translationId: number): Promise<boolean> {
  const jobId = getEvaluationJobId(translationId);
  const existingJob = await evaluationQueue.getJob(jobId);

  if (!existingJob) {
    await evaluationQueue.add('evaluate', { translationId }, { jobId });
    return true;
  }

  const state = await existingJob.getState();
  if (state === 'completed' || state === 'failed') {
    await existingJob.remove().catch(() => undefined);
    await evaluationQueue.add('evaluate', { translationId }, { jobId });
    return true;
  }

  return false;
}

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.parse(await request.json());
    const uniqueIds = [...new Set(parsed.translationIds)];
    const { getEvaluationQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();

    const legacyEligibleTranslations = await listTranslationsForEvaluation(uniqueIds);
    const legacyEligibleIds = new Set(legacyEligibleTranslations.map((translation) => translation.id));
    const optionEligibleIds = new Set<number>();

    await Promise.all(
      uniqueIds.map(async (translationId) => {
        try {
          const options = await listWorkspaceOptions(translationId);
          if (options.some((option) => option.status === 'ready' && option.suggestedText.trim().length > 0)) {
            optionEligibleIds.add(translationId);
          }
        } catch {
          // Keep bulk evaluation resilient; invalid/deleted rows are simply not eligible.
        }
      })
    );

    const eligibleTranslations = [...new Set([...legacyEligibleIds, ...optionEligibleIds])].map((id) => ({ id }));
    let queuedCount = 0;
    let clearedEvaluationCount = 0;

    for (const translation of eligibleTranslations) {
      if (optionEligibleIds.has(translation.id)) {
        const cleared = await clearWorkspaceEvaluationScores({
          translationId: translation.id,
          clearedBy: getEditorId(request),
        });
        clearedEvaluationCount += cleared.clearedCount;
      }

      const queued = await enqueueEvaluationJob(evaluationQueue, translation.id);
      if (queued) {
        queuedCount += 1;
      }
    }

    return NextResponse.json({
      success: true,
      message: `Queued ${queuedCount} evaluation jobs.`,
      data: {
        requestedCount: uniqueIds.length,
        eligibleCount: eligibleTranslations.length,
        queuedCount,
        skippedCount: uniqueIds.length - queuedCount,
        clearedEvaluationCount,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
