import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForEvaluation } from '@/services/translation.service';
import { clearWorkspaceEvaluationScores, listWorkspaceOptions } from '@/services/translation-suggestions.service';
import { formatErrorResponse } from '@/lib/errors';
import { collectTranslationIdsFromJob, getEvaluationRunJobId } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  translationIds: z.array(z.number().int().positive()).min(1).max(1000),
});

type EvaluationQueueLike = {
  getJobs?: (types?: string[], start?: number, end?: number, asc?: boolean) => Promise<Array<{
    id?: string | number | null;
    data?: unknown;
    getState?: () => Promise<string>;
  }>>;
  add: (name: string, data: { translationId: number }, options: { jobId: string }) => Promise<unknown>;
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

async function enqueueEvaluationJob(evaluationQueue: EvaluationQueueLike, translationId: number): Promise<void> {
  await evaluationQueue.add('evaluate', { translationId }, { jobId: getEvaluationRunJobId(translationId) });
}

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.parse(await request.json());
    const uniqueIds = [...new Set(parsed.translationIds)];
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
    let queuedCount = 0;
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

      await enqueueEvaluationJob(evaluationQueue, translation.id);
      liveEvaluationIds.add(translation.id);
      queuedCount += 1;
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
