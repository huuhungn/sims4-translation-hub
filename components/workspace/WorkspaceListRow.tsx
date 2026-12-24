'use client';

import React from 'react';
import { AlertTriangle, Copy, Hourglass, Languages, Loader2, MoveHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getPackDisplayName } from '@/lib/sims-reference';
import type { TranslationStatus } from '@/types';
import { StatusIcon } from './StatusIcon';
import { getReviewSignals } from './review-signals';

type WorkspaceDisplayStatus = 'not_translated' | 'draft' | 'ai_suggested' | 'needs_review' | 'approved' | 'rejected';
export type WorkspaceAiQueueState = 'idle' | 'queued' | 'generating' | 'evaluating' | 'failed';
type WorkspaceAiTaskKind = 'generation' | 'evaluation' | 'batch_translate';

const displayStatusLabels: Record<WorkspaceDisplayStatus, string> = {
  not_translated: 'Chưa dịch',
  draft: 'Nháp',
  ai_suggested: 'AI gợi ý',
  needs_review: 'Cần soát',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
};

const displayStatusPillClassNames: Record<WorkspaceDisplayStatus, string> = {
  not_translated: 'border-slate-500/35 bg-slate-500/10 text-slate-700',
  draft: 'border-amber-400/40 bg-amber-500/15 text-amber-800',
  ai_suggested: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-700',
  needs_review: 'border-orange-400/40 bg-orange-500/15 text-orange-800',
  approved: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-700',
  rejected: 'border-rose-400/45 bg-rose-500/15 text-rose-700',
};

function normalizeDisplayStatus(status: unknown): WorkspaceDisplayStatus {
  return status === 'not_translated' ||
    status === 'draft' ||
    status === 'ai_suggested' ||
    status === 'needs_review' ||
    status === 'approved' ||
    status === 'rejected'
    ? status
    : 'not_translated';
}

type WorkspaceRowItem = {
  id: string;
  translationId: number | null;
  sourceText: string;
  translatedText: string;
  instanceId: string;
  dlcTag: string;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  displayStatus: WorkspaceDisplayStatus;
  hasSuggestions: boolean;
  version: number;
  sourceLifecycle?: 'active' | 'missing';
  sourceContentChanged?: boolean;
  confidenceScore: number | null;
};

type WorkspaceListRowProps = {
  item: WorkspaceRowItem;
  index: number;
  isActive: boolean;
  isSelected: boolean;
  isProcessing: boolean;
  aiQueueState?: WorkspaceAiQueueState;
  aiTaskKind?: WorkspaceAiTaskKind;
  aiQueueError?: string | null;
  hasSuggestions: boolean;
  isUnsaved: boolean;
  isExternalFocusHighlighted?: boolean;
  onRowSelect: (event: React.MouseEvent<HTMLElement>, id: string, index: number) => void;
  onRowToggleSelect: (id: string, index: number) => void;
  onCopyInstanceId: (instanceId: string) => void;
};

export const WorkspaceListRow = React.memo(function WorkspaceListRow(props: WorkspaceListRowProps) {
  const {
    item,
    index,
    isActive,
    isSelected,
    isProcessing,
    aiQueueState = isProcessing ? 'generating' : 'idle',
    aiTaskKind,
    aiQueueError,
    hasSuggestions,
    isUnsaved,
    isExternalFocusHighlighted = false,
    onRowSelect,
    onRowToggleSelect,
    onCopyInstanceId,
  } = props;
  const packLabel = getPackDisplayName(item.dlcTag) || item.dlcTag || 'BASE_GAME';
  const reviewSignals = getReviewSignals(item.sourceText || item.englishText || '', item.translatedText || item.vietnameseText || item.aiSuggestion || '');
  const displayStatus = normalizeDisplayStatus(item.displayStatus);
  const isQueued = aiQueueState === 'queued';
  const isGenerating = aiQueueState === 'generating' || aiQueueState === 'evaluating';
  const isFailed = aiQueueState === 'failed';
  const isQueueBusy = isQueued || isGenerating || isProcessing;
  const busyLabel =
    aiQueueState === 'evaluating' || aiTaskKind === 'evaluation'
      ? 'Đang chấm điểm'
      : aiTaskKind === 'batch_translate'
        ? 'Đang dịch'
        : 'Đang tạo';
  const accentClassName =
    displayStatus === 'approved'
      ? 'bg-emerald-300'
      : isFailed
        ? 'bg-rose-300'
      : isQueueBusy
        ? 'bg-fuchsia-300'
        : displayStatus === 'ai_suggested'
          ? 'bg-sky-300'
          : displayStatus === 'draft'
            ? 'bg-amber-300'
            : 'bg-muted-foreground';

  return (
    <div>
      <div
        className={cn(
          'group/row relative w-full overflow-hidden rounded-2xl border px-3 py-3 text-left transition-all duration-200',
          isActive
            ? 'border-blue-400/60 bg-blue-500/16 shadow-xl shadow-blue-500/15 ring-1 ring-blue-400/35'
            : 'border-border bg-card hover:border-border hover:bg-secondary',
          isExternalFocusHighlighted && 'border-emerald-400/70 bg-emerald-500/12 shadow-xl shadow-emerald-500/20 ring-2 ring-emerald-400/45',
          isQueueBusy && 'opacity-85',
          isFailed && 'border-rose-500/35'
        )}
      >
        <button
          type="button"
          data-workspace-row={item.id}
          onClick={(event) => onRowSelect(event, item.id, index)}
          className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-label={`Mở dòng ${item.stringKey || item.instanceId}`}
          aria-current={isActive || undefined}
        />
        <span
          className={cn(
            'pointer-events-none absolute inset-y-1 left-0 z-10 w-1 rounded-r-full transition-all duration-200',
            isExternalFocusHighlighted ? 'bg-emerald-300/95' : isActive ? 'bg-blue-300/90' : accentClassName
          )}
        />

        {isExternalFocusHighlighted ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-1 overflow-hidden bg-emerald-200/40">
            <div className="h-full bg-gradient-to-r from-emerald-300 via-sky-300 to-emerald-300" />
          </div>
        ) : null}

        {isQueueBusy && !isExternalFocusHighlighted ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-1 overflow-hidden bg-white/5">
            <div className="h-full bg-gradient-to-r from-fuchsia-400 via-sky-400 to-emerald-400 opacity-80" />
          </div>
        ) : null}

        <div className="pointer-events-none relative z-20 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <label
              className={cn('pointer-events-auto mt-1', isQueueBusy && 'cursor-not-allowed opacity-60')}
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              <input
                type="checkbox"
                checked={isSelected}
                disabled={isQueueBusy}
                onChange={() => onRowToggleSelect(item.id, index)}
                aria-label={`Chọn dòng ${item.stringKey || item.instanceId}`}
                className="h-4 w-4 cursor-pointer rounded border-border bg-secondary text-blue-700 focus:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </label>
            <StatusIcon status={displayStatus} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="group/instance flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground">
                <span className="min-w-0 break-all">{item.stringKey || item.instanceId}</span>
                <span title={packLabel} className="max-w-full truncate rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-foreground/70">
                  {packLabel}
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onCopyInstanceId(item.instanceId);
                  }}
                  className="copy-trigger pointer-events-auto opacity-0 transition-opacity group-hover/instance:opacity-100 text-muted-foreground hover:text-foreground focus-visible:opacity-100"
                  aria-label={`Sao chép Instance ID ${item.instanceId}`}
                  title="Sao chép Instance ID"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <div lang="en" className="mt-1 line-clamp-2 text-sm font-semibold text-foreground">
                {item.sourceText || item.englishText || ''}
              </div>
            </div>
          </div>
          <span className="flex max-w-[46%] flex-wrap items-center justify-end gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wide',
                displayStatusPillClassNames[displayStatus]
              )}
            >
              {displayStatusLabels[displayStatus]}
            </span>
            {isQueued ? (
              <span
                className="inline-flex animate-pulse items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-300/15 px-2 py-0.5 text-[10px] text-amber-800"
                title="Tác vụ AI đang chờ trong hàng đợi."
              >
                <Hourglass className="h-3 w-3" />
                Đang chờ
              </span>
            ) : null}
            {isGenerating || (isProcessing && aiQueueState === 'idle') ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-300/40 bg-fuchsia-300/15 px-2 py-0.5 text-[10px] text-fuchsia-700"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                {busyLabel}
              </span>
            ) : null}
            {isFailed ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-300/15 px-2 py-0.5 text-[10px] text-rose-700"
                title={aiQueueError || 'AI tạo bản dịch thất bại.'}
              >
                <AlertTriangle className="h-3 w-3" />
                Thất bại
              </span>
            ) : null}
            {!isQueueBusy && !isFailed && hasSuggestions ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/40 bg-sky-300/15 px-2 py-0.5 text-[10px] text-sky-700">
                Có gợi ý
              </span>
            ) : null}
            {isUnsaved ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-300/15 px-2 py-0.5 text-[10px] text-amber-800">
                Chưa lưu
              </span>
            ) : null}
            {item.sourceLifecycle === 'missing' ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/45 bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800"
                title="Khóa nguồn này không có trong lần tải lên bản tiếng Anh mới nhất của phạm vi này."
              >
                Mất nguồn
              </span>
            ) : item.sourceContentChanged ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-orange-300/50 bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800"
                title="Bản tiếng Anh đã đổi sau lần lưu điểm bản dịch gần nhất."
              >
                Nguồn đã đổi
              </span>
            ) : null}
            {reviewSignals.map((signal) =>
              signal.kind === 'same_as_source' ? (
                <span
                  key={signal.kind}
                  lang="vi"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900"
                  title="Bản dịch giống hệt bản tiếng Anh. Soát xem đây là tên riêng cần giữ nguyên hay dòng bị sót."
                >
                  <Languages className="h-3 w-3" aria-hidden="true" />
                  VI trùng EN
                </span>
              ) : (
                <span
                  key={signal.kind}
                  lang="vi"
                  className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900"
                  title={`Bản dịch dài gấp ${signal.ratio} lần bản tiếng Anh, có thể tràn khung trong game.`}
                >
                  <MoveHorizontal className="h-3 w-3" aria-hidden="true" />
                  Dài ×{signal.ratio}
                </span>
              )
            )}
            {item.confidenceScore !== null ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                  item.confidenceScore >= 8
                    ? 'border-emerald-300/40 bg-emerald-300/15 text-emerald-700'
                    : 'border-fuchsia-300/40 bg-fuchsia-300/15 text-fuchsia-700'
                )}
                title={`Điểm tin cậy AI: ${item.confidenceScore}/10`}
              >
                Điểm AI: {item.confidenceScore}
              </span>
            ) : null}
          </span>
        </div>

        <div className="pointer-events-none relative z-20 mt-3 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="truncate">{item.translatedText || item.vietnameseText || item.aiSuggestion || 'Chưa có bản dịch'}</span>
        </div>
      </div>
    </div>
  );
});
