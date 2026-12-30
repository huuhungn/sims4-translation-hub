import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import { asRecord, readApprovalSummary, readProgressNumber, readRecordString } from './payload-readers';
import type {
  EvaluationApprovalSummary,
  EvaluationSummaryDisplay,
  FullTranslateReportSummary,
  FullTranslateRunStateSummary,
  JobTab,
  OpsJobDetail,
  OpsJobRow,
  OpsJobScoreDetail,
  RagHealthSourceStats,
  RagHealthStatus,
  RagOllamaHealthReport,
} from './types';

export function isOpsScoreNotScored(score: OpsJobScoreDetail): boolean {
  if (score.isNotScored || score.scoreStatus === 'not_scored') return true;
  const rawScore =
    typeof score.absoluteScore === 'number'
      ? score.absoluteScore
      : typeof score.scorePercent === 'number'
        ? score.scorePercent
        : score.score * 10;
  return Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore <= 1;
}

export function formatNotScoredCategory(category: OpsJobScoreDetail['notScoredReasonCategory']): string {
  if (category === 'llm_stream_error') return 'Chưa chấm điểm: lỗi luồng LLM';
  if (category === 'llm_timeout') return 'Chưa chấm điểm: LLM quá thời gian';
  if (category === 'parse_error') return 'Chưa chấm điểm: lỗi phân tích kết quả';
  if (category === 'row_timeout') return 'Chưa chấm điểm: dòng quá thời gian';
  return 'Chưa chấm điểm';
}

export function formatOpsScoreLabel(score: OpsJobScoreDetail): string {
  return isOpsScoreNotScored(score)
    ? 'Chưa chấm điểm'
    : `Điểm AI ${score.absoluteScore ?? score.scorePercent ?? score.score * 10}/100`;
}

export function getKindLabel(kind: string): string {
  if (kind === 'evaluation') return 'Chấm điểm phương án';
  if (kind === 'single_ai_generation') return 'Gợi ý AI';
  if (kind === 'batch_translate') return 'Dịch hàng loạt';
  if (kind === 'bulk_ai') return 'AI hàng loạt';
  if (kind === 'semantic_index') return 'Chỉ mục ngữ nghĩa';
  if (kind === 'dictionary_reference_index') return 'Chỉ mục từ điển';
  if (kind === 'knowledge_sync') return 'Đồng bộ tri thức';
  return kind;
}

export function getStatusLabel(status: string): string {
  if (status === 'active') return 'Đang chạy';
  if (status === 'waiting') return 'Đang chờ';
  if (status === 'delayed') return 'Bị hoãn';
  if (status === 'completed') return 'Hoàn tất';
  if (status === 'failed') return 'Thất bại';
  if (status === 'paused') return 'Tạm dừng';
  return status || 'Không rõ';
}

export function formatDate(value: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleString('vi-VN');
}

export function formatDuration(value: number | null | undefined): string {
  if (!Number.isFinite(value) || !value || value < 0) return '-';
  const totalSeconds = Math.max(1, Math.floor(value / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes <= 0) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds}s`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

export function formatLatency(value: number | null | undefined): string {
  if (!Number.isFinite(value) || value === null || value === undefined || value < 0) return '-';
  if (value < 1000) return `${Math.round(value)}ms`;
  return formatDuration(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (!Number.isFinite(value) || value === null || value === undefined || value < 0) return '-';
  return `${Math.round(value * 100)}%`;
}

export function getHealthStatusTone(status: RagHealthStatus | null | undefined, ok?: boolean): string {
  if (status === 'ok' || ok) return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800';
  if (status === 'skipped_busy' || status === 'unknown') return 'border-amber-500/25 bg-amber-500/10 text-amber-800';
  if (status === 'timeout' || status === 'degraded' || ok === false) return 'border-rose-500/25 bg-rose-500/10 text-rose-800';
  return 'border-border bg-muted text-muted-foreground';
}

export function formatProviderName(provider: string | null | undefined): string {
  if (provider === '9router') return '9Router';
  if (provider === 'openmodel') return 'OpenModel';
  if (provider === 'ollama') return 'Ollama';
  return 'Không rõ';
}

export function formatProviderOrder(providers: Array<string | null | undefined> | undefined): string {
  const ordered = (providers ?? []).map(formatProviderName).filter((provider) => provider !== 'Không rõ');
  return ordered.length > 0 ? ordered.join(' -> ') : 'Chưa cấu hình';
}

export function getFullTranslateHealthBlocker(health: RagOllamaHealthReport | null): string | null {
  if (!health) return null;
  if (!health.ollama.ok) {
    return `Không dùng được Ollama embedding: ${health.ollama.error ?? 'kiểm tra tình trạng thất bại'}`;
  }
  if (!health.ollamaChat?.ok) {
    const providerName = formatProviderName(health.ollamaChat?.activeProvider ?? health.ollamaChat?.providerOrder?.[0]);
    return `Không dùng được chat ${providerName}: ${health.ollamaChat?.error ?? health.ollamaChat?.skippedReason ?? 'kiểm tra tình trạng thất bại'}`;
  }
  return null;
}

export function getTopCountEntry(record: Record<string, number> | undefined): [string, number] | null {
  const entries = Object.entries(record ?? {}).filter(([, value]) => Number.isFinite(value) && value > 0);
  entries.sort((left, right) => right[1] - left[1]);
  return entries[0] ?? null;
}

export function getHighestP95Entry(record: Record<string, RagHealthSourceStats> | undefined): [string, RagHealthSourceStats] | null {
  const entries = Object.entries(record ?? {}).filter(([, value]) => typeof value.p95Ms === 'number');
  entries.sort((left, right) => (right[1].p95Ms ?? 0) - (left[1].p95Ms ?? 0));
  return entries[0] ?? null;
}

export function formatSourceName(source: string): string {
  if (source === 'approved_memory') return 'Bộ nhớ đã duyệt';
  if (source === 'dictionary_vector_lexical') return 'Vector từ điển';
  if (source === 'cross_encoder_rerank') return 'Cross-encoder';
  if (source === 'game_knowledge') return 'Tri thức game';
  return source.replace(/_/g, ' ');
}

export function isEvaluateOnlyJob(job: Pick<OpsJobRow, 'kind' | 'data'>): boolean {
  if (job.kind !== 'evaluation') return false;
  const data = asRecord(job.data);
  return data?.autoApprove === false;
}

export function getEvaluationSummaryDisplay(
  summary: EvaluationApprovalSummary,
  evaluateOnly: boolean
): EvaluationSummaryDisplay {
  if (evaluateOnly) {
    const scored = summary.approved + summary.blocked + summary.skipped;
    return {
      progressText: `Đã chấm điểm ${scored}, không yêu cầu duyệt`,
      approvedLabel: 'Đã duyệt 0',
      blockedLabel: 'Bị chặn 0',
      skippedLabel: `Đã chấm điểm ${scored}`,
      skippedTone: 'scored',
    };
  }

  return {
    progressText: `Đã duyệt ${summary.approved}, bị chặn ${summary.blocked}, bỏ qua ${summary.skipped}`,
    approvedLabel: `Đã duyệt ${summary.approved}`,
    blockedLabel: `Bị chặn ${summary.blocked}`,
    skippedLabel: `Bỏ qua ${summary.skipped}`,
    skippedTone: 'neutral',
  };
}

export function getEvaluationTimingWorkspaceHref(detail: OpsJobDetail | null, translationId: number): string {
  const batchMatch = detail?.batchTranslations.find((item) => item.translationId === translationId);
  return batchMatch?.workspaceHref ?? buildWorkspaceFocusHref({ translationId });
}

export function formatTimingSourceList(values: string[] | undefined): string {
  return values && values.length > 0 ? values.join(', ') : 'không có';
}

export function formatApprovalSummary(summary: EvaluationApprovalSummary | null, evaluateOnly = false): string | null {
  if (!summary) return null;
  return getEvaluationSummaryDisplay(summary, evaluateOnly).progressText;
}

export function formatStoppedJobProgress(job: OpsJobRow): string {
  const completed = readProgressNumber(job.progress, 'completed');
  const total = readProgressNumber(job.progress, 'total');
  if (completed !== null && total !== null && total > 0) {
    return `Đã dừng sau ${completed}/${total} dòng`;
  }
  return 'Người dùng đã dừng';
}

export function formatJobProgress(job: OpsJobRow): string {
  if (isStoppedJob(job)) {
    return formatStoppedJobProgress(job);
  }

  if (job.cancelRequested) {
    return 'Đã yêu cầu dừng. Đang chờ worker tới điểm dừng an toàn.';
  }

  if (job.status === 'completed') {
    const approvalSummary =
      job.kind === 'evaluation'
        ? formatApprovalSummary(readApprovalSummary(job.progress), isEvaluateOnlyJob(job))
        : null;
    return approvalSummary ?? 'Hoàn tất';
  }

  if (job.status === 'failed') {
    return job.failedReason ? 'Thất bại' : 'Dừng do lỗi';
  }

  if (typeof job.progress === 'number' && Number.isFinite(job.progress)) {
    return `${Math.round(Math.max(0, Math.min(100, job.progress)))}%`;
  }

  if (!job.progress || typeof job.progress !== 'object' || Array.isArray(job.progress)) return '-';
  const record = job.progress as Record<string, unknown>;
  const completed = readProgressNumber(job.progress, 'completed');
  const total = readProgressNumber(job.progress, 'total');
  const stage = typeof record.stage === 'string' ? record.stage.replace(/_/g, ' ') : null;
  const approvalSummary =
    job.kind === 'evaluation'
      ? formatApprovalSummary(readApprovalSummary(job.progress), isEvaluateOnlyJob(job))
      : null;
  if (approvalSummary && (record.stage === 'completed' || record.stage === 'finalizing')) {
    return approvalSummary;
  }

  if (
    job.kind === 'evaluation' &&
    job.status === 'active' &&
    record.stage === 'building_context' &&
    completed === 0
  ) {
    return total && total > 0 ? `Đang dựng ngữ cảnh RAG (0/${total})` : 'Đang dựng ngữ cảnh RAG';
  }

  if (
    job.kind === 'evaluation' &&
    job.status === 'active' &&
    (record.stage === 'waiting_for_chat_slot' || record.stage === 'waiting_for_ollama_slot') &&
    completed === 0
  ) {
    const timeoutMs = readProgressNumber(job.progress, 'expectedTimeoutMs');
    const timeoutText = timeoutMs ? `; giới hạn ${formatDuration(timeoutMs)}` : '';
    return `Đang chờ lượt từ nhà cung cấp chat${timeoutText}`;
  }

  if (
    job.kind === 'evaluation' &&
    job.status === 'active' &&
    record.stage === 'evaluating_options_batch' &&
    completed === 0
  ) {
    const timeoutMs = readProgressNumber(job.progress, 'expectedTimeoutMs');
    const timeoutText = timeoutMs ? `; giới hạn ${formatDuration(timeoutMs)}` : '';
    return `Lô LLM đang chạy${timeoutText}`;
  }

  if (completed !== null && total !== null && total > 0) {
    return stage ? `${stage} (${completed}/${total})` : `${completed}/${total}`;
  }

  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }

  return stage ?? '-';
}

export function jobProgressPercent(job: OpsJobRow): number | null {
  if (isStoppedJob(job) || job.cancelRequested) {
    return null;
  }

  if (job.status === 'completed') {
    return 100;
  }

  if (job.status === 'failed') {
    return null;
  }

  if (typeof job.progress === 'number' && Number.isFinite(job.progress)) {
    return Math.max(0, Math.min(100, job.progress));
  }

  const completed = readProgressNumber(job.progress, 'completed');
  const total = readProgressNumber(job.progress, 'total');
  if (completed === null || total === null || total <= 0) return null;

  return Math.max(0, Math.min(100, (completed / total) * 100));
}

export function matchesTab(job: OpsJobRow, tab: JobTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'queued') return job.status === 'waiting' || job.status === 'delayed';
  if (tab === 'stopped') return isStoppedJob(job);
  if (tab === 'failed') return job.status === 'failed' && !isStoppedJob(job);
  return job.status === tab;
}

export function statusClassName(job: OpsJobRow): string {
  if (isStoppedJob(job)) return 'border-badge-slate-border bg-badge-slate text-badge-slate-foreground';
  if (job.cancelRequested) return 'border-orange-500/30 bg-orange-500/10 text-orange-700';
  if (job.status === 'failed') return 'border-rose-500/30 bg-rose-500/10 text-rose-700';
  if (job.status === 'completed') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700';
  if (job.status === 'waiting' || job.status === 'delayed') return 'border-amber-500/30 bg-amber-500/10 text-amber-800';
  if (job.isLongRunning) return 'border-orange-500/30 bg-orange-500/10 text-orange-700';
  if (job.status === 'active') return 'border-blue-500/30 bg-blue-500/10 text-blue-700';
  return 'border-border bg-card text-muted-foreground';
}

export function isStoppedJob(job: OpsJobRow): boolean {
  return job.status === 'failed' && /stopped by user|stop requested by user|cancelled by user|canceled by user/i.test(job.failedReason ?? '');
}

export function getJobStatusLabel(job: OpsJobRow): string {
  if (isStoppedJob(job)) return 'Đã dừng';
  if (job.cancelRequested) return 'Đã yêu cầu dừng';
  if (job.isStaleActive) return 'Bị treo / Dừng và thử lại';
  if (job.isLongRunning) return 'Chạy chậm';
  return getStatusLabel(job.status);
}

export function isMutableQueueStatus(status: string): boolean {
  return status === 'active' || status === 'waiting' || status === 'delayed';
}

export function isActionableQueueJob(job: Pick<OpsJobRow, 'status' | 'cancelRequested'>): boolean {
  return !job.cancelRequested && isMutableQueueStatus(job.status);
}

export function canShowJobStopRequest(job: OpsJobRow): boolean {
  return Boolean(job.canRequestStop && isActionableQueueJob(job));
}

export function canShowDictionaryRunStop(job: OpsJobRow): boolean {
  return Boolean(
    job.kind === 'dictionary_reference_index' &&
      job.dictionaryReindexRunId &&
      job.canStopDictionaryReindexRun &&
      isActionableQueueJob(job)
  );
}

export function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'string') return value;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function getFullTranslateJobRunId(job: OpsJobRow | null): string | null {
  const data = asRecord(job?.data);
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'runId') ?? readRecordString(data, 'runId');
}

export function getFullTranslateJobMessage(job: OpsJobRow | null): string | null {
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'message') ?? readRecordString(progress, 'stage');
}

export function getFullTranslateJobStage(job: OpsJobRow | null): string | null {
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'stage');
}

export function getFullTranslateReportManualReviewCount(report: FullTranslateReportSummary | null): number {
  return Array.isArray(report?.manualReviewRows) ? report.manualReviewRows.length : 0;
}

export function formatFullTranslateProgress(state: FullTranslateRunStateSummary | null, report: FullTranslateReportSummary | null): string {
  const selected = state?.selectedCount ?? report?.selectedCount ?? 0;
  const processed = state?.processedCount ?? report?.processedCount ?? 0;
  const pending = state?.pendingCount ?? report?.pendingFutureCount ?? Math.max(0, selected - processed);
  if (selected <= 0) return 'Chưa chọn lượt chạy nào';
  return `Đã xử lý ${processed.toLocaleString('vi-VN')} / ${selected.toLocaleString('vi-VN')}, còn chờ ${pending.toLocaleString('vi-VN')}`;
}

export function formatFullTranslateActionCounts(report: FullTranslateReportSummary | null): string {
  const entries = Object.entries(report?.actionCounts ?? {})
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4);
  if (entries.length === 0) return 'Chưa có tóm tắt thao tác';
  return entries.map(([key, value]) => `${key.replace(/_/g, ' ')}: ${value.toLocaleString('vi-VN')}`).join(' | ');
}
