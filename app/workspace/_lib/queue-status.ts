import type { WorkspaceAiQueueState as WorkspaceRowAiQueueState } from '@/components/workspace/WorkspaceListRow';
import type { WorkspaceDisplayStatus, WorkspaceListItem } from '@/contracts/workspace';
import type { QueueStatusItem } from '@/hooks/workspace/useWorkspaceQueueState';
import type { QueueCompletionTask } from './types';

export function getQueueCompletionRefreshKey(task: Pick<QueueCompletionTask, 'taskKind' | 'translationId' | 'suggestionId' | 'jobId'>): string {
  return `${task.taskKind}:${task.translationId}:${task.suggestionId ?? 'none'}:${task.jobId ?? 'no-job'}`;
}

export function shouldRefreshOptionsForQueueTask(taskKind: QueueCompletionTask['taskKind']): boolean {
  return taskKind === 'generation' || taskKind === 'evaluation' || taskKind === 'batch_translate' || taskKind === 'unknown';
}

export function isQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.state === 'queued' || item?.state === 'generating';
}

export function isEvaluationQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.taskKind === 'evaluation' && isQueueItemBusy(item);
}

export function isGenerationQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.taskKind === 'generation' && isQueueItemBusy(item);
}

function readQueueProgress(progress: unknown): { stage: string | null; completed: number | null; total: number | null } {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    return { stage: null, completed: null, total: null };
  }

  const record = progress as { stage?: unknown; completed?: unknown; total?: unknown };
  const completed = Number(record.completed);
  const total = Number(record.total);
  return {
    stage: typeof record.stage === 'string' ? record.stage : null,
    completed: Number.isFinite(completed) ? completed : null,
    total: Number.isFinite(total) ? total : null,
  };
}

function getEvaluationQueueLabel(item: QueueStatusItem | null | undefined): string | null {
  if (!item || item.taskKind !== 'evaluation') return null;
  if (item.state === 'queued') return 'Chấm điểm đang chờ';
  if (item.state !== 'generating') return null;

  const progress = readQueueProgress(item.progress);
  if (
    progress.stage === 'recording_scores' &&
    progress.completed !== null &&
    progress.total !== null &&
    progress.total > 0
  ) {
    return `Đang chấm phương án ${Math.min(progress.completed + 1, progress.total)}/${progress.total}`;
  }
  if (progress.stage === 'evaluating_options_batch' && progress.total !== null && progress.total > 0) {
    return `Đang chấm ${progress.total} phương án`;
  }
  return 'Đang chấm điểm';
}

export function getQueueStatusLabel(item: QueueStatusItem | null | undefined): string | null {
  if (!item) return null;
  if (item.taskKind === 'evaluation') return getEvaluationQueueLabel(item);
  if (item.taskKind === 'batch_translate') {
    return item.state === 'queued' ? 'Dịch đang chờ' : item.state === 'generating' ? 'Đang dịch' : null;
  }
  if (item.taskKind === 'generation') {
    return item.state === 'queued' ? 'Tạo gợi ý đang chờ' : item.state === 'generating' ? 'Đang tạo gợi ý' : null;
  }
  return item.state === 'queued' ? 'Đang chờ' : item.state === 'generating' ? 'Đang chạy' : null;
}

export function normalizeQueueSuggestionId(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** Only an untranslated row becomes `ai_suggested`: a refine never changes the status, and the generate action sets its own. */
export function getDisplayStatusForQueueItem(
  item: Pick<QueueStatusItem, 'taskKind' | 'state' | 'suggestionId'>,
  current: WorkspaceDisplayStatus
): WorkspaceDisplayStatus {
  const generates = item.taskKind === 'generation' && item.state !== 'failed' && normalizeQueueSuggestionId(item.suggestionId);
  return generates && current === 'not_translated' ? 'ai_suggested' : current;
}

/** The change a queue item makes to its row in the list. */
export function getQueueItemRowPatch(item: QueueStatusItem, row: Pick<WorkspaceListItem, 'displayStatus'>): Partial<WorkspaceListItem> {
  const suggestionId = normalizeQueueSuggestionId(item.suggestionId);
  return {
    aiProcessing: isQueueItemBusy(item),
    aiProcessingSuggestionId: suggestionId,
    ...(item.taskKind === 'generation' && suggestionId ? { hasSuggestions: true } : {}),
    displayStatus: getDisplayStatusForQueueItem(item, row.displayStatus),
  };
}

export function getWorkspaceRowQueueState(item: QueueStatusItem | null): WorkspaceRowAiQueueState | undefined {
  if (!item) return undefined;
  if (item.state === 'completed') return 'idle';
  if (item.taskKind === 'evaluation' && item.state === 'generating') return 'evaluating';
  return item.state;
}
