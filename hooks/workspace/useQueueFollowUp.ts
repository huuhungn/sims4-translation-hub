import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  getQueueCompletionRefreshKey,
  normalizeQueueSuggestionId,
  shouldRefreshOptionsForQueueTask,
} from '@/app/workspace/_lib/queue-status';
import { normalizeWorkspaceOption, upsertWorkspaceOption } from '@/app/workspace/_lib/suggestion-options';
import type {
  ProgressToastState,
  QueueCompletionTask,
  WorkspaceConfirmDialogState,
} from '@/app/workspace/_lib/types';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { QueueStatusItem, useWorkspaceQueueState } from '@/hooks/workspace/useWorkspaceQueueState';

/** Follows the AI queue: the progress message, the rows and options a finished job changed, and stopping the waiting jobs. */
export function useQueueFollowUp({
  detail,
  detailQueueItem,
  queueSnapshot,
  processingIdSet,
  allWorkspaceSelectedRef,
  setDetail,
  setSuggestions,
  setSelectedIds,
  setAllWorkspaceSelected,
  setConfirmDialog,
  setSuccessMessage,
  replaceItem,
  clearProcessing,
  refreshDetail,
  refreshSuggestions,
  resumeQueuePolling,
}: {
  detail: WorkspaceDetail | null;
  detailQueueItem: QueueStatusItem | null;
  queueSnapshot: ReturnType<typeof useWorkspaceQueueState>['queueSnapshot'];
  processingIdSet: Set<string>;
  allWorkspaceSelectedRef: RefObject<boolean>;
  setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
  setSuggestions: Dispatch<SetStateAction<WorkspaceSuggestion[]>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  replaceItem: (id: string, patch: Partial<WorkspaceListItem>) => void;
  clearProcessing: (ids: string[]) => void;
  refreshDetail: () => void;
  refreshSuggestions: () => void;
  resumeQueuePolling: () => void;
}) {
  const [cancellingQueue, setCancellingQueue] = useState(false);
  const [progressToast, setProgressToast] = useState<ProgressToastState | null>(null);
  const progressToastRef = useRef<ProgressToastState | null>(null);
  const detailRef = useRef<WorkspaceDetail | null>(null);
  const handledQueueCompletionRef = useRef<Set<string>>(new Set());
  const detailQueueLifecycleRef = useRef<QueueCompletionTask | null>(null);

  useEffect(() => {
    detailRef.current = detail as WorkspaceDetail | null;
  }, [detail]);

  useEffect(() => {
    progressToastRef.current = progressToast;
  }, [progressToast]);

  useEffect(() => {
    if (!allWorkspaceSelectedRef.current) {
      setSelectedIds((current) => current.filter((id) => !processingIdSet.has(id)));
    }

    const currentToast = progressToastRef.current;
    if (!currentToast?.visible) {
      return;
    }

    const inFlight = queueSnapshot.processingCount + queueSnapshot.queuedCount;
    const trackedRowIds = new Set(currentToast.trackedIds);
    const remainingTracked = currentToast.trackedIds.filter((id) => processingIdSet.has(id)).length;
    const failed = queueSnapshot.items.filter((item) => {
      const rowId = item.rowId || `target:${item.translationId}`;
      return item.state === 'failed' && trackedRowIds.has(rowId);
    }).length;
    const completed = Math.max(0, currentToast.total - remainingTracked - failed);
    const hasSeenQueue = currentToast.hasSeenQueue || inFlight > 0;

    if (hasSeenQueue && inFlight === 0) {
      setProgressToast(null);
      setSelectedIds([]);
      setAllWorkspaceSelected(false);
      if (failed > 0) {
        setSuccessMessage(
          `AI xử lý xong: ${completed}/${currentToast.total} hoàn tất, ${failed} thất bại.`
        );
      } else {
        setSuccessMessage(`AI xử lý xong: ${currentToast.total}/${currentToast.total} hoàn tất.`);
      }
      return;
    }

    setProgressToast({
      ...currentToast,
      completed,
      active: queueSnapshot.processingCount,
      pending: queueSnapshot.queuedCount,
      failed,
      hasSeenQueue,
    });
  }, [allWorkspaceSelectedRef, processingIdSet, queueSnapshot, setAllWorkspaceSelected, setSelectedIds, setSuccessMessage]);

  useEffect(() => {
    let shouldRefreshActiveOptions = false;
    const activeTranslationId = detailRef.current?.translationId ?? null;

    for (const item of queueSnapshot.items) {
      const rowId = item.rowId || `target:${item.translationId}`;
      const isBusy = item.state === 'queued' || item.state === 'generating';
      const isTerminal = item.state === 'completed' || item.state === 'failed';
      const queueSuggestionId = normalizeQueueSuggestionId(item.suggestionId);
      const queuePatch: Partial<WorkspaceListItem> = {
        aiProcessing: isBusy,
        aiProcessingSuggestionId: queueSuggestionId,
      };

      if (item.taskKind === 'generation' && queueSuggestionId) {
        queuePatch.hasSuggestions = true;
        if (item.state !== 'failed') {
          queuePatch.displayStatus = 'ai_suggested';
        }
      }

      replaceItem(rowId, queuePatch);
      if (isTerminal) {
        clearProcessing([rowId]);
      }

      if (item.suggestion) {
        const option = normalizeWorkspaceOption({
          id: item.suggestion.id,
          rawId: item.suggestion.rawId ?? item.suggestion.id,
          optionKey: item.suggestion.optionKey ?? `suggestion:${item.suggestion.id}`,
          kind: item.suggestion.kind ?? 'suggestion',
          translationId: item.suggestion.translationId,
          suggestedText: item.suggestion.suggestedText,
          text: item.suggestion.text ?? item.suggestion.suggestedText,
          source: item.suggestion.source,
          sourceLabel: item.suggestion.sourceLabel ?? 'AI Suggestion',
          status: item.suggestion.status,
          errorMessage: item.suggestion.errorMessage,
          completedAt: item.suggestion.completedAt,
          createdBy: item.suggestion.createdBy,
          createdAt: item.suggestion.createdAt,
          updatedAt: item.suggestion.updatedAt,
          score: item.suggestion.score,
          scorePercent: item.suggestion.scorePercent,
          scoreReasoning: item.suggestion.scoreReasoning,
          scoreRank: item.suggestion.scoreRank,
          isRecommended: item.suggestion.isRecommended,
          rubric: item.suggestion.rubric,
          riskFlags: item.suggestion.riskFlags,
          languageStatus: item.suggestion.languageStatus,
          formatStatus: item.suggestion.formatStatus,
          autoApproveEligible: item.suggestion.autoApproveEligible,
          autoApproveBlockedReason: item.suggestion.autoApproveBlockedReason,
          evaluationVersion: item.suggestion.evaluationVersion,
          promptHash: item.suggestion.promptHash,
          modelName: item.suggestion.modelName,
          contextPackHash: item.suggestion.contextPackHash,
          evaluatedAt: item.suggestion.evaluatedAt,
          isScoreStale: item.suggestion.isScoreStale,
        });

        setSuggestions((current) => {
          if (activeTranslationId !== item.translationId) return current;
          return upsertWorkspaceOption(current, option);
        });
        setDetail((current) => {
          if (current?.translationId !== item.translationId) return current;

          const nextDisplayStatus =
            current.displayStatus === 'approved' || item.state === 'failed'
              ? current.displayStatus
              : 'ai_suggested';
          const nextOptions = upsertWorkspaceOption(current.options ?? [], option);
          const hasStateChange =
            current.aiProcessing !== isBusy ||
            current.aiProcessingSuggestionId !== queueSuggestionId ||
            current.hasSuggestions !== true ||
            current.displayStatus !== nextDisplayStatus ||
            nextOptions !== current.options;

          return hasStateChange
            ? {
                ...current,
                aiProcessing: isBusy,
                aiProcessingSuggestionId: queueSuggestionId,
                hasSuggestions: true,
                displayStatus: nextDisplayStatus,
                options: nextOptions,
              }
            : current;
        });
      } else {
        setDetail((current) => {
          if (current?.translationId !== item.translationId) return current;
          if (current.aiProcessing === isBusy && current.aiProcessingSuggestionId === queueSuggestionId) {
            return current;
          }

          return {
            ...current,
            aiProcessing: isBusy,
            aiProcessingSuggestionId: queueSuggestionId,
          };
        });
      }

      const completionTask: QueueCompletionTask = {
        translationId: item.translationId,
        taskKind: item.taskKind ?? 'unknown',
        state: item.state,
        suggestionId: queueSuggestionId,
        jobId: item.jobId,
      };
      const completionKey = getQueueCompletionRefreshKey(completionTask);
      if (
        activeTranslationId === item.translationId &&
        shouldRefreshOptionsForQueueTask(completionTask.taskKind) &&
        isTerminal &&
        !handledQueueCompletionRef.current.has(completionKey)
      ) {
        handledQueueCompletionRef.current.add(completionKey);
        shouldRefreshActiveOptions = true;
      }
    }

    if (shouldRefreshActiveOptions) {
      refreshSuggestions();
      refreshDetail();
    }
  }, [clearProcessing, queueSnapshot.items, refreshDetail, refreshSuggestions, replaceItem, setDetail, setSuggestions]);

  useEffect(() => {
    const activeTranslationId = detail?.translationId ?? null;
    const currentTask = detailQueueItem
      ? {
          translationId: detailQueueItem.translationId,
          taskKind: (detailQueueItem.taskKind ?? 'unknown') as
            | 'generation'
            | 'evaluation'
            | 'batch_translate'
            | 'unknown',
          state: detailQueueItem.state,
          suggestionId: normalizeQueueSuggestionId(detailQueueItem.suggestionId),
          jobId: detailQueueItem.jobId,
        }
      : null;
    const previousTask = detailQueueLifecycleRef.current;

    if (currentTask && (currentTask.state === 'queued' || currentTask.state === 'generating')) {
      handledQueueCompletionRef.current.delete(getQueueCompletionRefreshKey(currentTask));
    }

    if (
      previousTask &&
      activeTranslationId === previousTask.translationId &&
      (previousTask.state === 'queued' || previousTask.state === 'generating') &&
      shouldRefreshOptionsForQueueTask(previousTask.taskKind)
    ) {
      const currentStillBusy =
        currentTask?.translationId === previousTask.translationId &&
        (currentTask.state === 'queued' || currentTask.state === 'generating');

      if (!currentStillBusy) {
        const completionKey = getQueueCompletionRefreshKey(previousTask);
        if (!handledQueueCompletionRef.current.has(completionKey)) {
          handledQueueCompletionRef.current.add(completionKey);
          refreshSuggestions();
          refreshDetail();
        }
      }
    }

    detailQueueLifecycleRef.current = currentTask;
  }, [detail?.translationId, detailQueueItem, refreshDetail, refreshSuggestions]);

  const handleCancelRemaining = async () => {
    if (cancellingQueue) return;

    if (queueSnapshot.queuedCount <= 0) {
      setSuccessMessage(
        queueSnapshot.processingCount > 0
          ? `${queueSnapshot.processingCount} tác vụ AI đang chạy. Chỉ dừng được tác vụ đang chờ.`
          : 'Không có tác vụ AI nào đang chờ.'
      );
      resumeQueuePolling();
      return;
    }

    setConfirmDialog({
      action: 'cancel-remaining',
      title: 'Dừng các tác vụ AI đang chờ?',
      description: 'Chỉ gỡ các tác vụ AI đang chờ hoặc bị hoãn. Tác vụ đang chạy vẫn giữ nguyên.',
      confirmLabel: 'Dừng tác vụ đang chờ',
      tone: 'warning',
    });
  };

  return {
    cancellingQueue,
    setCancellingQueue,
    setProgressToast,
    handleCancelRemaining,
  };
}
