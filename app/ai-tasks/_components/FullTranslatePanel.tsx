'use client';

import { Bot, Eye, Loader2, PauseCircle, RefreshCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatDate,
  formatDuration,
  formatFullTranslateActionCounts,
  formatFullTranslateProgress,
  getFullTranslateHealthBlocker,
  getFullTranslateJobMessage,
  getFullTranslateJobRunId,
  getFullTranslateJobStage,
  getFullTranslateReportManualReviewCount,
  getStatusLabel,
} from '../_lib/job-format';
import { asRecord, readRecordNumber } from '../_lib/payload-readers';
import type { FullTranslateStatusSnapshot, RagOllamaHealthReport } from '../_lib/types';

export function FullTranslatePanel(props: {
  status: FullTranslateStatusSnapshot | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  stopBusy: boolean;
  ragHealth: RagOllamaHealthReport | null;
  onStart: () => void;
  onSafeStop: () => void;
  onRefresh: () => void;
  onOpenJob: (jobId: string) => void;
}) {
  const liveJob = props.status?.liveJob ?? null;
  const latestJob = props.status?.latestJob ?? null;
  const state = props.status?.latestState ?? null;
  const report = props.status?.latestReport ?? null;
  const stopRequest = props.status?.latestStopRequest ?? null;
  const defaults = props.status?.defaults ?? null;
  const jobToOpen = liveJob ?? latestJob;
  const runId = getFullTranslateJobRunId(liveJob) ?? state?.runId ?? getFullTranslateJobRunId(latestJob);
  const liveProgress = asRecord(liveJob?.progress);
  const stage = getFullTranslateJobStage(liveJob);
  const message = getFullTranslateJobMessage(liveJob);
  const runtimeMs =
    readRecordNumber(liveProgress, 'elapsedMs') ??
    (liveJob?.status === 'active' ? liveJob.ageMs ?? null : latestJob?.durationMs ?? latestJob?.ageMs ?? null);
  const isRunning = Boolean(liveJob);
  const healthBlocker = getFullTranslateHealthBlocker(props.ragHealth);
  const stopRequested = Boolean(stopRequest);
  const canStart = !props.busy && !isRunning && !healthBlocker;
  const canSafeStop = isRunning && !stopRequested && !props.stopBusy;
  const startLabel = isRunning ? 'Đang chạy' : state?.canResume ? 'Tiếp tục Dịch toàn bộ' : 'Dịch toàn bộ';
  const runStatus = isRunning
    ? stopRequested
      ? 'Sẽ dừng sau cửa sổ hiện tại'
      : getStatusLabel(liveJob?.status ?? 'active')
    : state?.stopReason
      ? 'Đã dừng'
      : state?.done
        ? 'Hoàn tất'
        : state?.canResume
          ? 'Sẵn sàng tiếp tục'
          : 'Sẵn sàng';
  const approvedCount = report?.approvedCount ?? state?.approvedCount ?? 0;
  const skippedCount = report?.skippedApprovalCount ?? state?.skippedApprovalCount ?? 0;
  const failedCount = report?.failedJobCount ?? state?.failedJobCount ?? 0;
  const manualReviewCount = getFullTranslateReportManualReviewCount(report);

  return (
    <section className="rounded-xl border border-border bg-card px-4 py-4 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-blue-700">
            <Bot className="h-4 w-4" />
            Dịch toàn bộ
          </div>
          <p className="mt-1 text-sm font-semibold text-muted-foreground">
            Tự động hóa toàn bộ game có kiểm soát: dịch, chấm điểm, soát sâu, rồi chỉ duyệt phương án tốt nhất đủ điều kiện.
          </p>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">
            {runId ? `Lượt chạy ${runId}` : 'Chưa có lượt chạy nào được tạo từ giao diện'}
            {runtimeMs ? ` | thời gian chạy ${formatDuration(runtimeMs)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={props.onStart}
            disabled={!canStart}
            title={healthBlocker ?? undefined}
            className={cn(
              'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isRunning
                ? 'border-blue-500/25 bg-blue-500/10 text-blue-700 disabled:cursor-wait'
                : healthBlocker
                  ? 'border-rose-500/25 bg-rose-500/10 text-rose-800 disabled:cursor-not-allowed'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 disabled:cursor-wait disabled:opacity-70'
            )}
          >
            {props.busy || isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
            {startLabel}
          </button>
          {isRunning ? (
            <button
              type="button"
              onClick={props.onSafeStop}
              disabled={!canSafeStop}
              className={cn(
                'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                stopRequested
                  ? 'border-amber-500/25 bg-amber-500/10 text-amber-800 disabled:cursor-wait'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 disabled:cursor-wait disabled:opacity-70'
              )}
            >
              {props.stopBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />}
              {stopRequested ? 'Đã yêu cầu dừng' : 'Dừng an toàn'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={props.onRefresh}
            disabled={props.loading}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCcw className={cn('h-4 w-4', props.loading ? 'animate-spin' : '')} />
            Làm mới lượt chạy
          </button>
          {jobToOpen ? (
            <button
              type="button"
              onClick={() => props.onOpenJob(jobToOpen.id)}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-blue-500/25 bg-blue-500/10 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Eye className="h-4 w-4" />
              Mở tác vụ
            </button>
          ) : null}
        </div>
      </div>

      {props.error ? (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
          {props.error}
        </div>
      ) : null}

      {healthBlocker ? (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
          Dịch toàn bộ bị chặn cho đến khi nhà cung cấp hoạt động lại bình thường. {healthBlocker}
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <div className={cn('rounded-lg border px-3 py-3', isRunning ? 'border-blue-500/25 bg-blue-500/10 text-blue-800' : 'border-border bg-muted/30 text-foreground')}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Trạng thái lượt chạy</div>
          <div className="mt-1 truncate text-sm font-black">{runStatus}</div>
          <div className="mt-1 text-xs font-semibold opacity-85">
            {stage ? stage.replace(/_/g, ' ') : state?.done ? 'đã hoàn tất' : 'rảnh'}
          </div>
          {message ? <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">{message}</div> : null}
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Tiến độ</div>
          <div className="mt-1 text-sm font-black text-foreground">{formatFullTranslateProgress(state, report)}</div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            Vị trí tiếp theo {state?.nextIndex ?? 0} | cửa sổ {state?.windowSize ?? defaults?.windowSize ?? '-'}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Duyệt có kiểm soát</div>
          <div className="mt-1 text-sm font-black text-foreground">Đã duyệt {approvedCount.toLocaleString('vi-VN')}</div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {skippedCount.toLocaleString('vi-VN')} bị bỏ qua do bộ kiểm tra/độ tin cậy
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Hàng đợi soát</div>
          <div className="mt-1 text-sm font-black text-foreground">{manualReviewCount.toLocaleString('vi-VN')} cần soát thủ công</div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {failedCount.toLocaleString('vi-VN')} bản ghi tác vụ thất bại
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Mặc định của lượt chạy</div>
          <div className="mt-1 text-sm font-black text-foreground">
            {defaults ? `${defaults.evaluationMode}, ${defaults.maxLlmOptions} phương án LLM` : '-'}
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {defaults ? `dịch ${defaults.translateChunkSize}, chấm điểm ${defaults.evaluateChunkSize}, mỗi dòng ${formatDuration(defaults.rowTimeoutMs)}` : 'Đang tải…'}
          </div>
        </div>
      </div>

      {(state?.stopReason || report?.stopReason) ? (
        <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900">
          Lý do dừng: {state?.stopReason ?? report?.stopReason}
        </div>
      ) : null}

      {stopRequest ? (
        <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900">
          Đã yêu cầu dừng an toàn lúc {formatDate(stopRequest.requestedAt)}. Cửa sổ/điểm lưu hiện tại sẽ chạy xong trước khi lượt chạy tạm dừng.
        </div>
      ) : null}

      {report ? (
        <div className="mt-3 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs font-semibold text-muted-foreground">
          Báo cáo mới nhất {report.generatedAt ? `tạo lúc ${formatDate(report.generatedAt)}` : 'đã tải'} | {formatFullTranslateActionCounts(report)}
        </div>
      ) : null}
    </section>
  );
}
