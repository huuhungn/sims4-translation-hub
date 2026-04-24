import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { collectTranslationIdsFromJob } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { getEvaluationQueue, getWorkspaceBatchTranslateQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();

    const [activeJobs, waitingJobs, batchActiveJobs, batchWaitingJobs] = await Promise.all([
      evaluationQueue.getJobs(['active']),
      evaluationQueue.getJobs(['waiting']),
      workspaceBatchTranslateQueue.getJobs(['active']),
      workspaceBatchTranslateQueue.getJobs(['waiting']),
    ]);

    const activeIdsSet = new Set<number>();
    const collectIds = (jobs: Array<{ id?: string | number | null; data?: unknown }>) => {
      for (const job of jobs) {
        for (const translationId of collectTranslationIdsFromJob(job)) {
          activeIdsSet.add(translationId);
        }
      }
    };

    collectIds(activeJobs);
    collectIds(waitingJobs);
    collectIds(batchActiveJobs);
    collectIds(batchWaitingJobs);

    return NextResponse.json({
      success: true,
      data: {
        activeIds: [...activeIdsSet],
        totalActive: activeJobs.length + batchActiveJobs.length,
        totalWaiting: waitingJobs.length + batchWaitingJobs.length,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
