import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { isWorkspaceQueueJob } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const { getEvaluationQueue, getWorkspaceBatchTranslateQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();

    const [waitingJobs, delayedJobs, batchWaitingJobs, batchDelayedJobs] = await Promise.all([
      evaluationQueue.getJobs(['waiting']),
      evaluationQueue.getJobs(['delayed']),
      workspaceBatchTranslateQueue.getJobs(['waiting']),
      workspaceBatchTranslateQueue.getJobs(['delayed']),
    ]);

    const cancellableJobs = [...waitingJobs, ...delayedJobs, ...batchWaitingJobs, ...batchDelayedJobs].filter(
      (job) => isWorkspaceQueueJob(job)
    );

    await Promise.all(cancellableJobs.map((job) => job.remove()));

    return NextResponse.json({
      success: true,
      data: {
        cancelledCount: cancellableJobs.length,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
