import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { getWorkspaceAiSuggestionIdFromJob, isWorkspaceQueueJob } from '@/lib/workspace-queue-utils';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const { getEvaluationQueue, getWorkspaceAiGenerationQueue, getWorkspaceBatchTranslateQueue, getWorkspaceBulkAiQueue } = await import('@/lib/queue');
    const evaluationQueue = getEvaluationQueue();
    const workspaceAiGenerationQueue = getWorkspaceAiGenerationQueue();
    const workspaceBatchTranslateQueue = getWorkspaceBatchTranslateQueue();
    const workspaceBulkAiQueue = getWorkspaceBulkAiQueue();

    const [
      activeJobs,
      waitingJobs,
      delayedJobs,
      aiActiveJobs,
      aiWaitingJobs,
      aiDelayedJobs,
      batchActiveJobs,
      batchWaitingJobs,
      batchDelayedJobs,
      bulkActiveJobs,
      bulkWaitingJobs,
      bulkDelayedJobs,
    ] = await Promise.all([
      evaluationQueue.getJobs(['active']),
      evaluationQueue.getJobs(['waiting']),
      evaluationQueue.getJobs(['delayed']),
      workspaceAiGenerationQueue.getJobs(['active']),
      workspaceAiGenerationQueue.getJobs(['waiting']),
      workspaceAiGenerationQueue.getJobs(['delayed']),
      workspaceBatchTranslateQueue.getJobs(['active']),
      workspaceBatchTranslateQueue.getJobs(['waiting']),
      workspaceBatchTranslateQueue.getJobs(['delayed']),
      workspaceBulkAiQueue.getJobs(['active']),
      workspaceBulkAiQueue.getJobs(['waiting']),
      workspaceBulkAiQueue.getJobs(['delayed']),
    ]);

    const cancellableJobs = [...waitingJobs, ...delayedJobs, ...aiWaitingJobs, ...aiDelayedJobs, ...batchWaitingJobs, ...batchDelayedJobs, ...bulkWaitingJobs, ...bulkDelayedJobs].filter(
      (job) => isWorkspaceQueueJob(job)
    );
    const activeUntouchedCount = [...activeJobs, ...aiActiveJobs, ...batchActiveJobs, ...bulkActiveJobs].filter((job) =>
      isWorkspaceQueueJob(job)
    ).length;
    const queuedAiSuggestionIds = [...aiWaitingJobs, ...aiDelayedJobs]
      .map(getWorkspaceAiSuggestionIdFromJob)
      .filter((value): value is number => value !== null);
    const failingAiSuggestionIds = [...new Set(queuedAiSuggestionIds)];

    await Promise.all(cancellableJobs.map((job) => job.remove()));
    let failedSuggestionCount = 0;
    if (failingAiSuggestionIds.length > 0) {
      const { failProcessingAiSuggestion } = await import('@/services/translation-suggestions.service');
      const failedSuggestions = await Promise.all(
        failingAiSuggestionIds.map((suggestionId) =>
          failProcessingAiSuggestion({
            suggestionId,
            reason: 'AI generation was canceled before the worker started.',
            failedBy: 'system',
          })
        )
      );
      failedSuggestionCount = failedSuggestions.filter(Boolean).length;
    }

    return NextResponse.json({
      success: true,
      data: {
        cancelledQueuedCount: cancellableJobs.length,
        cancelledCount: cancellableJobs.length,
        activeUntouchedCount,
        failedSuggestionCount,
        orphanedProcessingSuggestionCount: 0,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
