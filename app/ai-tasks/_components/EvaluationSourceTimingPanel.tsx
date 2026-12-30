'use client';

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { formatDuration, formatTimingSourceList, getEvaluationTimingWorkspaceHref } from '../_lib/job-format';
import type { EvaluationRowTimingReport, OpsJobDetail } from '../_lib/types';
import { JobDetailPanel } from './JobDetailPanel';

export function EvaluationSourceTimingPanel(props: {
  detail: OpsJobDetail | null;
  reports: EvaluationRowTimingReport[];
}) {
  const reports = props.reports;
  const timedOutSources = [...new Set(reports.flatMap((report) => report.timedOutSources ?? []))];
  const skippedOptionalSources = [...new Set(reports.flatMap((report) => report.skippedOptionalSources ?? []))];
  const fallbackCount = reports.filter((report) => report.fallbackReason).length;

  if (reports.length === 0) {
    return <JobDetailPanel title="Dòng chậm / Thời gian theo nguồn" value="Chưa ghi nhận thời gian theo nguồn cho từng dòng." />;
  }

  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">Dòng chậm / Thời gian theo nguồn</div>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">
            Đã ghi nhận {reports.length} dòng. Dòng dự phòng: {fallbackCount}. Nguồn quá thời gian: {formatTimingSourceList(timedOutSources)}. Nguồn tùy chọn bị bỏ qua sau khi quá thời gian: {formatTimingSourceList(skippedOptionalSources)}.
          </p>
        </div>
      </div>
      <div className="mt-3 grid gap-2">
        {reports.slice(0, 8).map((report) => {
          const href = getEvaluationTimingWorkspaceHref(props.detail, report.translationId);
          const timedOut = formatTimingSourceList(report.timedOutSources);
          const skipped = formatTimingSourceList(report.skippedOptionalSources);
          return (
            <div key={report.translationId} className="rounded-lg border border-border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-black text-foreground">Dòng #{report.translationId}</div>
                <Link
                  href={href}
                  className="inline-flex min-h-8 items-center gap-1 rounded-md border border-border bg-secondary px-2 py-1 text-xs font-bold text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Không gian dịch <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
              <div className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
                <span>Tổng: {formatDuration(report.durationMs ?? null)}</span>
                <span>Ngữ cảnh: {formatDuration(report.contextBuildMs ?? null)}</span>
                <span>RAG: {formatDuration(report.ragOnlyMs ?? null)}</span>
                <span>Bộ nhớ đã duyệt: {formatDuration(report.approvedMemoryMs ?? null)}</span>
                <span>Vector từ điển: {formatDuration(report.dictionaryVectorMs ?? null)}</span>
                <span>Rerank: {formatDuration(report.rerankMs ?? null)}</span>
                <span>LLM chấm điểm: {formatDuration(report.llmEvalMs ?? null)}</span>
                <span>Thử lại: {formatDuration(report.retryMs ?? null)}</span>
                <span>Chế độ: {report.evaluationMode ?? 'không rõ'}</span>
                <span>Suy luận: {report.thinkingEnabled === undefined ? '-' : report.thinkingEnabled ? 'bật' : 'tắt'}</span>
                <span>LLM đã chấm: {typeof report.llmScoredOptionCount === 'number' ? report.llmScoredOptionCount : '-'}</span>
                <span>Gợi ý đại từ: {report.pronounAdvisoryUsed === undefined ? '-' : report.pronounAdvisoryUsed ? 'đã dùng' : 'bỏ qua'}</span>
                <span>Thử lại: {report.retrySkipped === undefined ? '-' : report.retrySkipped ? 'bỏ qua' : 'cho phép'}</span>
              </div>
              <div className="mt-2 space-y-1 text-xs leading-5 text-foreground/80">
                <div><span className="font-bold text-muted-foreground">Lý do dự phòng:</span> {report.fallbackReason ?? 'Không có'}</div>
                <div><span className="font-bold text-muted-foreground">Dự phòng chất lượng:</span> {report.qualityFallbackReason ?? 'Không có'}</div>
                <div><span className="font-bold text-muted-foreground">Mạch bộ nhớ đã duyệt:</span> {report.approvedMemoryCircuitOpen ? 'mở' : 'đóng'}</div>
                <div><span className="font-bold text-muted-foreground">Nguồn quá thời gian:</span> {timedOut}</div>
                <div><span className="font-bold text-muted-foreground">Nguồn tùy chọn bị bỏ qua sau khi quá thời gian:</span> {skipped}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
