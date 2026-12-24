'use client';

import { useMemo, useState, type Ref } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Loader2,
  RefreshCcw,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { QueueStatusItem } from '@/hooks/workspace/useWorkspaceQueueState';

type WorkspaceQueueTrackerProps = {
  processingCount: number;
  queuedCount: number;
  completedCount: number;
  failedCount: number;
  longRunningCount?: number;
  longRunningWarningMs?: number;
  items?: QueueStatusItem[];
  unavailable?: boolean;
  cancelling?: boolean;
  cancelButtonRef?: Ref<HTMLButtonElement>;
  onCancelQueued?: () => void;
  onRefresh?: () => void;
};

function toSafeCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function getTaskKindLabel(kind: QueueStatusItem['taskKind']): string {
  if (kind === 'evaluation') return 'Chấm điểm phương án';
  if (kind === 'batch_translate') return 'Dịch hàng loạt';
  return 'Gợi ý AI';
}

function getTaskStateLabel(state: QueueStatusItem['state']): string {
  if (state === 'generating') return 'Đang chạy';
  if (state === 'queued') return 'Đang chờ';
  if (state === 'failed') return 'Thất bại';
  return 'Hoàn tất';
}

function formatUpdatedAt(value: string | null): string {
  if (!value) return 'Không có thời gian';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Không có thời gian';
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatDuration(value: number | null | undefined): string | null {
  if (!Number.isFinite(value) || !value || value < 0) return null;
  const totalSeconds = Math.max(1, Math.floor(value / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes <= 0) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds}s`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function readProgressNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const parsed = Number((value as Record<string, unknown>)[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function formatProgressLabel(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `${Math.round(Math.max(0, Math.min(100, value)))}%`;
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const completed = readProgressNumber(value, 'completed');
  const total = readProgressNumber(value, 'total');
  const stage = typeof record.stage === 'string' ? record.stage.replace(/_/g, ' ') : null;

  if (completed !== null && total !== null && total > 0) {
    return stage ? `${stage}: ${completed}/${total}` : `${completed}/${total}`;
  }

  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }

  return stage;
}

function getProgressPercent(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(100, value));
  }

  const completed = readProgressNumber(value, 'completed');
  const total = readProgressNumber(value, 'total');
  if (completed === null || total === null || total <= 0) return null;

  return Math.max(0, Math.min(100, (completed / total) * 100));
}

export function WorkspaceQueueTracker(props: WorkspaceQueueTrackerProps) {
  const {
    processingCount,
    queuedCount,
    completedCount,
    failedCount,
    longRunningCount,
    longRunningWarningMs,
    items = [],
    unavailable = false,
    cancelling = false,
    cancelButtonRef,
    onCancelQueued,
    onRefresh,
  } = props;
  const [expanded, setExpanded] = useState(false);
  const safeProcessingCount = toSafeCount(processingCount);
  const safeQueuedCount = toSafeCount(queuedCount);
  const safeCompletedCount = toSafeCount(completedCount);
  const safeFailedCount = toSafeCount(failedCount);
  const visible = unavailable || safeProcessingCount + safeQueuedCount + safeFailedCount > 0;
  const taskItems = useMemo(
    () =>
      items
        .filter((item) => item && Number.isInteger(item.translationId) && item.translationId > 0)
        .slice(0, 25),
    [items]
  );
  const derivedLongRunningCount = taskItems.filter((item) => item.isLongRunning).length;
  const safeLongRunningCount = toSafeCount(longRunningCount ?? derivedLongRunningCount);
  const warningMinutes = Math.max(1, Math.round(toSafeCount(longRunningWarningMs ?? 5 * 60 * 1000) / 60000));
  const shouldShowCancelQueued = Boolean(onCancelQueued) && safeQueuedCount > 0;
  const canCancelQueued = shouldShowCancelQueued && !cancelling;

  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[70] w-[min(90vw,24rem)] max-w-[calc(100vw-2.5rem)]">
      <div className="pointer-events-auto flex w-full flex-col items-end">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className={cn(
            'flex max-w-full flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-xs font-bold uppercase tracking-wide shadow-xl backdrop-blur-xl transition hover:bg-card',
            safeFailedCount > 0
              ? 'border-rose-300 bg-rose-50/95 text-rose-700 shadow-rose-200/40'
              : unavailable
                ? 'border-amber-300 bg-amber-50/95 text-amber-800 shadow-amber-200/40'
                : 'border-blue-400/30 bg-background/90 text-foreground shadow-foreground/10'
          )}
          aria-expanded={expanded}
        >
          <span className="inline-flex items-center gap-2 text-sm normal-case tracking-normal">
            <Bot className="h-4 w-4 text-blue-700" />
            Tác vụ AI
          </span>
          {unavailable ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-500/15 px-2.5 py-1 text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />
              Hàng đợi chậm
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700">
            <Loader2 className={cn('h-3.5 w-3.5', safeProcessingCount > 0 ? 'animate-spin' : '')} />
            {safeProcessingCount} đang chạy
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-amber-800">
            <Clock3 className="h-3.5 w-3.5" />
            {safeQueuedCount} đang chờ
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {safeCompletedCount} hoàn tất
          </span>
          {safeFailedCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/15 px-2.5 py-1 text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              {safeFailedCount} thất bại
            </span>
          ) : null}
          {safeLongRunningCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-500/15 px-2.5 py-1 text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />
              {safeLongRunningCount} chậm
            </span>
          ) : null}
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>

        {expanded ? (
          <div className="mt-2 w-full rounded-lg border border-border bg-card/95 p-3 text-foreground shadow-2xl shadow-foreground/10 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold">Quản lý tác vụ AI</div>
                <div className="text-xs text-muted-foreground">Tác vụ đang chạy vẫn hiện ở đây trong khi bạn vẫn sửa được Không gian dịch.</div>
              </div>
              <div className="flex items-center gap-2">
                {onRefresh ? (
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-xs font-bold text-secondary-foreground transition hover:border-primary/30 hover:bg-accent"
                  >
                    <RefreshCcw className="h-3.5 w-3.5" />
                    Làm mới
                  </button>
                ) : null}
                {shouldShowCancelQueued ? (
                  <button
                    ref={cancelButtonRef}
                    type="button"
                    onClick={() => onCancelQueued?.()}
                    disabled={!canCancelQueued}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-wait disabled:opacity-70"
                  >
                    {cancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                    {cancelling ? 'Đang dừng…' : 'Dừng tác vụ đang chờ'}
                  </button>
                ) : null}
              </div>
            </div>

            {unavailable ? (
              <div className="mt-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800">
                Yêu cầu trạng thái hàng đợi đang chậm. Bạn vẫn sửa được bình thường.
              </div>
            ) : null}
            {safeProcessingCount > 0 && safeQueuedCount === 0 ? (
              <div className="mt-3 rounded-lg border border-blue-400/20 bg-blue-500/10 px-3 py-2 text-xs text-blue-700">
                {safeProcessingCount} tác vụ đang chạy. Nút dừng tác vụ đang chờ chỉ hiện khi còn tác vụ chờ.
              </div>
            ) : null}
            {safeLongRunningCount > 0 ? (
              <div className="mt-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800">
                {safeLongRunningCount} tác vụ đã chạy quá {warningMinutes} phút. Đây chỉ là cảnh báo; các tác vụ vẫn tiếp tục chạy.
              </div>
            ) : null}

            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
              {taskItems.length === 0 ? (
                <div className="rounded-lg border border-border bg-muted/60 px-3 py-3 text-sm text-muted-foreground">
                  Chưa có tác vụ AI nào đang hoạt động.
                </div>
              ) : (
                taskItems.map((item) => {
                  const progressLabel = formatProgressLabel(item.progress);
                  const progressPercent = getProgressPercent(item.progress);
                  const ageLabel = formatDuration(item.ageMs);

                  return (
                    <div
                      key={`${item.translationId}:${item.suggestionId ?? 'none'}:${item.taskKind ?? 'unknown'}`}
                      className={cn(
                        'rounded-lg border bg-muted/55 px-3 py-2',
                        item.isLongRunning ? 'border-amber-400/30' : 'border-border'
                      )}
                    >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-foreground">
                          {getTaskKindLabel(item.taskKind)} #{item.translationId}
                        </div>
                        <div className="mt-1 truncate text-xs text-muted-foreground">
                          {item.jobId ? `Tác vụ ${item.jobId}` : item.suggestionId ? `Gợi ý ${item.suggestionId}` : item.rowId}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-1 text-[11px] font-bold uppercase tracking-wide',
                          item.state === 'generating'
                            ? 'border-blue-400/30 bg-blue-500/10 text-blue-700'
                            : item.state === 'queued'
                              ? 'border-amber-400/30 bg-amber-500/10 text-amber-800'
                              : item.state === 'failed'
                                ? 'border-rose-400/30 bg-rose-500/10 text-rose-700'
                                : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
                        )}
                      >
                        {item.isLongRunning ? 'Chạy chậm' : getTaskStateLabel(item.state)}
                      </span>
                    </div>
                    {item.state === 'generating' && (ageLabel || progressLabel) ? (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{progressLabel ?? 'Đang chạy'}</span>
                          {ageLabel ? <span className="shrink-0">{ageLabel}</span> : null}
                        </div>
                        {progressPercent !== null ? (
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                'h-full rounded-full transition-all',
                                item.isLongRunning ? 'bg-amber-300' : 'bg-blue-300'
                              )}
                              style={{ width: `${progressPercent}%` }}
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {item.errorMessage ? (
                      <div className="mt-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1.5 text-xs text-rose-700">
                        {item.errorMessage}
                      </div>
                    ) : null}
                    <div className="mt-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                      Cập nhật {formatUpdatedAt(item.updatedAt)}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
