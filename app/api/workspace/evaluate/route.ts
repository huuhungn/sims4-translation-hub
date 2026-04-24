import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTranslationsForEvaluation } from '@/services/translation.service';
import { formatErrorResponse } from '@/lib/errors';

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
  const jobId = `eval:translation:${translationId}`;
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

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.parse(await request.json());
    const uniqueIds = [...new Set(parsed.translationIds)];
    const { getEvaluationQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();

    const eligibleTranslations = await listTranslationsForEvaluation(uniqueIds);
    let queuedCount = 0;

    for (const translation of eligibleTranslations) {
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
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
