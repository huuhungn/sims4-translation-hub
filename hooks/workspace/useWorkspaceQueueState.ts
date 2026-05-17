import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CandidateScore } from '@/types';

export type WorkspaceAiQueueState = 'idle' | 'queued' | 'generating' | 'failed' | 'completed';

export type QueueStatusItem = {
  translationId: number;
  rowId: string;
  suggestionId: number | null;
  taskKind?: 'generation' | 'evaluation' | 'batch_translate';
  state: Exclude<WorkspaceAiQueueState, 'idle'>;
  errorMessage: string | null;
  suggestedText?: string | null;
  suggestion?: {
    id: number;
    rawId?: number;
    optionKey?: string;
    kind?: 'suggestion';
    translationId: number;
    suggestedText: string;
    text?: string;
    source: 'ai';
    sourceLabel?: string;
    status: 'ready' | 'processing' | 'failed';
    errorMessage: string | null;
    completedAt: string | null;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    score?: number | null;
    scorePercent?: number | null;
    scoreReasoning?: string | null;
    scoreRank?: number | null;
    isRecommended?: boolean;
    rubric?: CandidateScore['rubric'];
    riskFlags?: CandidateScore['riskFlags'];
    languageStatus?: CandidateScore['languageStatus'];
    formatStatus?: CandidateScore['formatStatus'];
    autoApproveEligible?: boolean;
    autoApproveBlockedReason?: string | null;
    evaluationVersion?: string;
    promptHash?: string | null;
    modelName?: string | null;
    contextPackHash?: string | null;
    evaluatedAt?: string | null;
    isScoreStale?: boolean;
  } | null;
  jobId: string | null;
  updatedAt: string | null;
  processedOn?: string | null;
  ageMs?: number | null;
  isLongRunning?: boolean;
  progress?: unknown | null;
};

type WorkspaceQueueStatusResponse = {
  success: boolean;
  data?: QueueSnapshotState;
};

export type QueueSnapshotState = {
  activeIds: number[];
  totalActive: number;
  totalWaiting: number;
  activeCount?: number;
  longRunningCount?: number;
  longRunningWarningMs?: number;
  processingCount: number;
  queuedCount: number;
  completedCount: number;
  failedCount: number;
  summary: {
    processingCount: number;
    queuedCount: number;
    completedCount: number;
    failedCount: number;
    totalActive: number;
    activeCount?: number;
    longRunningCount?: number;
    longRunningWarningMs?: number;
    orphanedProcessingCount?: number;
  };
  items: QueueStatusItem[];
};

const EMPTY_SNAPSHOT: QueueSnapshotState = {
  activeIds: [],
  totalActive: 0,
  totalWaiting: 0,
  activeCount: 0,
  longRunningCount: 0,
  longRunningWarningMs: 5 * 60 * 1000,
  processingCount: 0,
  queuedCount: 0,
  completedCount: 0,
  failedCount: 0,
  summary: {
    processingCount: 0,
    queuedCount: 0,
    completedCount: 0,
    failedCount: 0,
    totalActive: 0,
    activeCount: 0,
    longRunningCount: 0,
    longRunningWarningMs: 5 * 60 * 1000,
  },
  items: [],
};
const QUEUE_POLL_TIMEOUT_MS = 7000;
const MAX_TRACKED_QUEUE_IDS = 250;

function getQueueStatePriority(state: QueueStatusItem['state']): number {
  if (state === 'generating') return 4;
  if (state === 'queued') return 3;
  if (state === 'failed') return 2;
  return 1;
}

function isTerminalQueueState(state: QueueStatusItem['state']): boolean {
  return state === 'failed' || state === 'completed';
}

function compareQueueUpdatedAt(left: string | null, right: string | null): number {
  return String(left ?? '').localeCompare(String(right ?? ''));
}

function shouldReplaceQueueItem(current: QueueStatusItem, next: QueueStatusItem): boolean {
  const currentIsTerminal = isTerminalQueueState(current.state);
  const nextIsTerminal = isTerminalQueueState(next.state);
  const updatedAtComparison = compareQueueUpdatedAt(next.updatedAt, current.updatedAt);

  if (currentIsTerminal && nextIsTerminal) {
    if (updatedAtComparison !== 0) {
      return updatedAtComparison > 0;
    }

    return getQueueStatePriority(next.state) > getQueueStatePriority(current.state);
  }

  const currentPriority = getQueueStatePriority(current.state);
  const nextPriority = getQueueStatePriority(next.state);
  return nextPriority > currentPriority || (nextPriority === currentPriority && updatedAtComparison > 0);
}

function parseTranslationIdFromRowId(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^target:(\d+)$/.exec(value.trim());
  if (!match) return null;

  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizePositiveInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeNonNegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeBoolean(value: unknown): boolean {
  return value === true;
}

function normalizeQueueProgress(value: unknown): unknown | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  return null;
}

function normalizeQueueProgressForState(
  state: QueueStatusItem['state'],
  value: unknown
): unknown | null {
  const progress = normalizeQueueProgress(value);
  if (state !== 'queued' || !progress || typeof progress !== 'object' || Array.isArray(progress)) {
    return progress;
  }

  const stage = (progress as { stage?: unknown }).stage;
  if (stage === 'failed' || stage === 'completed' || stage === 'stopped') {
    return null;
  }

  return progress;
}

function normalizeQueueSuggestion(
  value: unknown,
  fallbackTranslationId: number
): QueueStatusItem['suggestion'] {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<NonNullable<QueueStatusItem['suggestion']>>;
  const id = Number(record.id);
  const translationId = Number(record.translationId);
  const resolvedTranslationId =
    Number.isInteger(translationId) && translationId > 0 ? translationId : fallbackTranslationId;
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(resolvedTranslationId) || resolvedTranslationId <= 0) {
    return null;
  }

  const suggestedText =
    typeof record.suggestedText === 'string'
      ? record.suggestedText
      : typeof record.text === 'string'
        ? record.text
        : '';
  const status =
    record.status === 'ready' || record.status === 'processing' || record.status === 'failed'
      ? record.status
      : 'processing';
  const now = new Date().toISOString();

  return {
    id,
    rawId: normalizePositiveInteger(record.rawId) ?? id,
    optionKey: typeof record.optionKey === 'string' ? record.optionKey : `suggestion:${id}`,
    kind: 'suggestion',
    translationId: resolvedTranslationId,
    suggestedText,
    text: typeof record.text === 'string' ? record.text : suggestedText,
    source: 'ai',
    sourceLabel: typeof record.sourceLabel === 'string' ? record.sourceLabel : 'AI Suggestion',
    status,
    errorMessage: typeof record.errorMessage === 'string' ? record.errorMessage : null,
    completedAt: typeof record.completedAt === 'string' ? record.completedAt : null,
    createdBy: typeof record.createdBy === 'string' ? record.createdBy : 'system',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : now,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : now,
    score: typeof record.score === 'number' ? record.score : null,
    scorePercent: typeof record.scorePercent === 'number' ? record.scorePercent : null,
    scoreReasoning: typeof record.scoreReasoning === 'string' ? record.scoreReasoning : null,
    scoreRank: typeof record.scoreRank === 'number' ? record.scoreRank : null,
    isRecommended: record.isRecommended === true,
    rubric: record.rubric,
    riskFlags: record.riskFlags,
    languageStatus: record.languageStatus,
    formatStatus: record.formatStatus,
    autoApproveEligible: record.autoApproveEligible,
    autoApproveBlockedReason:
      typeof record.autoApproveBlockedReason === 'string' ? record.autoApproveBlockedReason : null,
    evaluationVersion: typeof record.evaluationVersion === 'string' ? record.evaluationVersion : undefined,
    promptHash: typeof record.promptHash === 'string' ? record.promptHash : null,
    modelName: typeof record.modelName === 'string' ? record.modelName : null,
    contextPackHash: typeof record.contextPackHash === 'string' ? record.contextPackHash : null,
    evaluatedAt: typeof record.evaluatedAt === 'string' ? record.evaluatedAt : null,
    isScoreStale: record.isScoreStale === true,
  };
}

function normalizeQueueStatusItem(item: unknown): QueueStatusItem | null {
  if (!item || typeof item !== 'object') return null;
  const record = item as Partial<QueueStatusItem>;
  const rowId = typeof record.rowId === 'string' ? record.rowId : null;
  const translationId = Number(record.translationId);
  const resolvedTranslationId =
    Number.isInteger(translationId) && translationId > 0
      ? translationId
      : parseTranslationIdFromRowId(rowId);
  if (resolvedTranslationId === null || !Number.isInteger(resolvedTranslationId) || resolvedTranslationId <= 0) {
    return null;
  }
  const state = record.state;
  if (state !== 'queued' && state !== 'generating' && state !== 'failed' && state !== 'completed') {
    return null;
  }

  return {
    translationId: resolvedTranslationId,
    rowId: rowId ?? `target:${resolvedTranslationId}`,
    suggestionId: normalizePositiveInteger(record.suggestionId),
    taskKind:
      record.taskKind === 'generation' || record.taskKind === 'evaluation' || record.taskKind === 'batch_translate'
        ? record.taskKind
        : undefined,
    state,
    errorMessage: typeof record.errorMessage === 'string' ? record.errorMessage : null,
    suggestedText: typeof record.suggestedText === 'string' ? record.suggestedText : null,
    suggestion: normalizeQueueSuggestion(record.suggestion, resolvedTranslationId),
    jobId: record.jobId === null || record.jobId === undefined ? null : String(record.jobId),
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null,
    processedOn: typeof record.processedOn === 'string' ? record.processedOn : null,
    ageMs: normalizeNonNegativeInteger(record.ageMs),
    isLongRunning: normalizeBoolean(record.isLongRunning),
    progress: normalizeQueueProgressForState(state, record.progress),
  };
}

function normalizeQueueSnapshot(value: unknown): QueueSnapshotState {
  if (!value || typeof value !== 'object') return EMPTY_SNAPSHOT;
  const record = value as Partial<QueueSnapshotState>;
  const items = Array.isArray(record.items)
    ? record.items.map(normalizeQueueStatusItem).filter((item): item is QueueStatusItem => item !== null)
    : [];
  const derivedActiveIds = items
    .filter((item) => item.state === 'queued' || item.state === 'generating')
    .map((item) => item.translationId);
  const activeIds = Array.isArray(record.activeIds)
    ? record.activeIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
    : derivedActiveIds;
  const processingCount =
    normalizeNonNegativeInteger(record.processingCount) ?? items.filter((item) => item.state === 'generating').length;
  const queuedCount =
    normalizeNonNegativeInteger(record.queuedCount) ?? items.filter((item) => item.state === 'queued').length;
  const completedCount =
    normalizeNonNegativeInteger(record.completedCount) ?? items.filter((item) => item.state === 'completed').length;
  const failedCount =
    normalizeNonNegativeInteger(record.failedCount) ?? items.filter((item) => item.state === 'failed').length;
  const totalActive = normalizeNonNegativeInteger(record.totalActive) ?? processingCount;
  const totalWaiting = normalizeNonNegativeInteger(record.totalWaiting) ?? queuedCount;
  const activeCount = normalizeNonNegativeInteger(record.activeCount) ?? processingCount;
  const longRunningCount =
    normalizeNonNegativeInteger(record.longRunningCount) ?? items.filter((item) => item.isLongRunning).length;
  const longRunningWarningMs = normalizeNonNegativeInteger(record.longRunningWarningMs) ?? 5 * 60 * 1000;

  return {
    activeIds,
    totalActive,
    totalWaiting,
    activeCount,
    longRunningCount,
    longRunningWarningMs,
    processingCount,
    queuedCount,
    completedCount,
    failedCount,
    summary: {
      processingCount: normalizeNonNegativeInteger(record.summary?.processingCount) ?? processingCount,
      queuedCount: normalizeNonNegativeInteger(record.summary?.queuedCount) ?? queuedCount,
      completedCount: normalizeNonNegativeInteger(record.summary?.completedCount) ?? completedCount,
      failedCount: normalizeNonNegativeInteger(record.summary?.failedCount) ?? failedCount,
      totalActive: normalizeNonNegativeInteger(record.summary?.totalActive) ?? processingCount + queuedCount,
      activeCount: normalizeNonNegativeInteger(record.summary?.activeCount) ?? activeCount,
      longRunningCount: normalizeNonNegativeInteger(record.summary?.longRunningCount) ?? longRunningCount,
      longRunningWarningMs: normalizeNonNegativeInteger(record.summary?.longRunningWarningMs) ?? longRunningWarningMs,
      orphanedProcessingCount: normalizeNonNegativeInteger(record.summary?.orphanedProcessingCount) ?? undefined,
    },
    items,
  };
}

function snapshotFingerprint(snapshot: QueueSnapshotState): string {
  return JSON.stringify({
    activeIds: snapshot.activeIds,
    totalActive: snapshot.totalActive,
    totalWaiting: snapshot.totalWaiting,
    processingCount: snapshot.processingCount,
    queuedCount: snapshot.queuedCount,
    completedCount: snapshot.completedCount,
    failedCount: snapshot.failedCount,
    longRunningCount: snapshot.longRunningCount ?? 0,
    orphanedProcessingCount: snapshot.summary.orphanedProcessingCount ?? 0,
    items: snapshot.items.map((item) => [
      item.translationId,
      item.suggestionId,
      item.taskKind,
      item.state,
      item.errorMessage,
      item.suggestedText,
      item.suggestion?.suggestedText,
      item.suggestion?.updatedAt,
      item.updatedAt,
      item.isLongRunning ? 'long' : 'normal',
      Math.floor((item.ageMs ?? 0) / 60000),
      typeof item.progress === 'number' ? Math.round(item.progress) : JSON.stringify(item.progress ?? null),
    ]),
  });
}

function getBusyTranslationIds(snapshot: QueueSnapshotState): number[] {
  const aiBusyIds = snapshot.items
    .filter((item) => item.state === 'queued' || item.state === 'generating')
    .map((item) => item.translationId);

  return [...new Set([...snapshot.activeIds, ...aiBusyIds])];
}

export function useWorkspaceQueueState() {
  const [processingIds, setProcessingIds] = useState<number[]>([]);
  const [queueSnapshot, setQueueSnapshot] = useState<QueueSnapshotState>(EMPTY_SNAPSHOT);
  const [isPolling, setIsPolling] = useState(false);
  const [queueUnavailable, setQueueUnavailable] = useState(false);
  const intervalRef = useRef<number | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollingInFlightRef = useRef(false);
  const trackedTranslationIdsRef = useRef<Set<number>>(new Set());
  const queueSnapshotRef = useRef<QueueSnapshotState>(EMPTY_SNAPSHOT);

  const pruneTrackedTranslationIds = useCallback(() => {
    if (trackedTranslationIdsRef.current.size <= MAX_TRACKED_QUEUE_IDS) return;
    trackedTranslationIdsRef.current = new Set([...trackedTranslationIdsRef.current].slice(-MAX_TRACKED_QUEUE_IDS));
  }, []);

  const stopPolling = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    pollingInFlightRef.current = false;
    setIsPolling(false);
  }, []);

  const poll = useCallback(async () => {
    if (pollingInFlightRef.current) {
      return;
    }

    pollingInFlightRef.current = true;
    const controller = new AbortController();
    pollAbortRef.current?.abort();
    pollAbortRef.current = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, QUEUE_POLL_TIMEOUT_MS);

    try {
      const trackedIds = [...trackedTranslationIdsRef.current];
      const response = await fetch('/api/workspace/queue-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ translationIds: trackedIds.slice(-MAX_TRACKED_QUEUE_IDS) }),
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = (await response.json()) as WorkspaceQueueStatusResponse;
      if (!response.ok || !payload.success || !payload.data) {
        setQueueUnavailable(true);
        return;
      }

      const nextSnapshot = normalizeQueueSnapshot(payload.data);
      const currentFingerprint = snapshotFingerprint(queueSnapshotRef.current);
      const nextFingerprint = snapshotFingerprint(nextSnapshot);
      const busyIds = getBusyTranslationIds(nextSnapshot);
      const hasActiveAiWork = nextSnapshot.processingCount + nextSnapshot.queuedCount > 0;

      for (const item of nextSnapshot.items) {
        if (item.state === 'queued' || item.state === 'generating') {
          trackedTranslationIdsRef.current.add(item.translationId);
        } else {
          trackedTranslationIdsRef.current.delete(item.translationId);
        }
      }
      pruneTrackedTranslationIds();

      setQueueUnavailable(false);
      if (currentFingerprint !== nextFingerprint) {
        queueSnapshotRef.current = nextSnapshot;
        setQueueSnapshot(nextSnapshot);
        setProcessingIds(busyIds);
      }

      if (!hasActiveAiWork && nextSnapshot.totalActive === 0 && nextSnapshot.totalWaiting === 0) {
        stopPolling();
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return;
      }

      setQueueUnavailable(true);
      // Queue polling should never interrupt editing.
    } finally {
      window.clearTimeout(timeout);
      if (pollAbortRef.current === controller) {
        pollAbortRef.current = null;
      }
      pollingInFlightRef.current = false;
    }
  }, [pruneTrackedTranslationIds, stopPolling]);

  const resumePolling = useCallback(() => {
    if (intervalRef.current === null) {
      intervalRef.current = window.setInterval(() => {
        void poll();
      }, 2500);
    }

    setIsPolling(true);
    void poll();
  }, [poll]);

  const trackTranslationIds = useCallback(
    (ids: Array<number | null | undefined>) => {
      let added = false;
      for (const id of ids) {
        if (Number.isInteger(id) && (id as number) > 0 && !trackedTranslationIdsRef.current.has(id as number)) {
          trackedTranslationIdsRef.current.add(id as number);
          added = true;
        }
      }
      pruneTrackedTranslationIds();

      if (added || ids.length > 0) {
        resumePolling();
      }
    },
    [pruneTrackedTranslationIds, resumePolling]
  );

  const queueItemsByTranslationId = useMemo(() => {
    const map = new Map<number, QueueStatusItem>();
    for (const item of queueSnapshot.items) {
      const current = map.get(item.translationId);
      if (!current) {
        map.set(item.translationId, item);
        continue;
      }

      if (shouldReplaceQueueItem(current, item)) {
        map.set(item.translationId, item);
      }
    }
    return map;
  }, [queueSnapshot.items]);

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      resumePolling();
    }, 0);
    return () => {
      window.clearTimeout(kickoff);
      stopPolling();
    };
  }, [resumePolling, stopPolling]);

  return {
    processingIds,
    setProcessingIds,
    queueSnapshot,
    queueItemsByTranslationId,
    queueUnavailable,
    isPolling,
    resumePolling,
    stopPolling,
    trackTranslationIds,
  };
}
