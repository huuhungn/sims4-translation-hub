import type {
  DictionaryIndexOperationalStatus,
  DictionaryIndexStatus,
  DictionaryMetricTone,
  RagHealthReport,
} from './types';

// Everything the dictionary index panel shows that is derived from the loaded status, computed once per render.
export function buildDictionaryIndexView({
  dictionaryIndex,
  ragHealth,
  dictionaryOperations,
  indexLoading,
  ragHealthLoading,
  previewLoading,
}: {
  dictionaryIndex: DictionaryIndexStatus | null;
  ragHealth: RagHealthReport | null;
  dictionaryOperations: DictionaryIndexOperationalStatus | null;
  indexLoading: boolean;
  ragHealthLoading: boolean;
  previewLoading: boolean;
}) {
  const dictionaryQueueHealth = dictionaryIndex?.queueStatus?.queueHealth ?? {
    active: 0,
    waiting: 0,
    delayed: 0,
    failed: 0,
    completed: 0,
  };
  const dictionaryQueueJobs = dictionaryIndex?.queueStatus?.jobs ?? [];
  const dictionaryDelayedJobs = dictionaryQueueHealth.delayed ?? 0;
  const latestDictionaryJob = dictionaryQueueJobs[0] ?? null;
  const currentDictionaryRun = dictionaryOperations?.currentRun ?? null;
  const latestDictionaryRun = dictionaryOperations?.latestRun ?? null;
  const displayDictionaryRun = currentDictionaryRun ?? latestDictionaryRun;
  const resumableDictionaryRun = dictionaryOperations?.resumableRun ?? null;
  const dictionaryFailureSummary = dictionaryOperations?.failureSummary ?? ragHealth?.failureSummary ?? null;
  const dictionaryEffectiveProgress =
    dictionaryIndex?.effectiveProgress ??
    dictionaryOperations?.effectiveProgress ??
    ragHealth?.dictionaryIndexRuns?.effectiveProgress ??
    null;
  const sanitizerSummary = dictionaryIndex?.sanitizerSummary ?? ragHealth?.dictionaryIndex?.sanitizerSummary ?? null;
  const currentIndexedSources =
    dictionaryIndex?.currentIndexedSources ??
    sanitizerSummary?.currentIndexedSources ??
    dictionaryEffectiveProgress?.indexedSources ??
    dictionaryIndex?.indexedSources ??
    0;
  const staleIndexedSources =
    dictionaryIndex?.staleSources ??
    sanitizerSummary?.staleSources ??
    0;
  const currentSanitizerVersion =
    dictionaryIndex?.embeddingInputVersion ??
    sanitizerSummary?.currentVersion ??
    ragHealth?.dictionaryIndex?.embeddingInputVersion ??
    'dictionary-embedding-text-hygiene-v5';
  const dictionaryVectorLocales = dictionaryIndex?.isAllLocaleVectorIndex
    ? ['mọi ngôn ngữ trong từ điển']
    : dictionaryIndex?.vectorLocales?.length
      ? dictionaryIndex.vectorLocales
      : ['English'];
  const dictionaryVectorLocaleLabel = dictionaryVectorLocales.join(', ');
  const dictionaryReferenceOnlyLocaleRows = dictionaryIndex
    ? Math.max(0, (dictionaryIndex.totalDictionaryRows ?? dictionaryIndex.dictionaryRows) - dictionaryIndex.dictionaryRows)
    : 0;
  const dictionaryResetAvailability =
    dictionaryIndex?.resetAvailability ??
    dictionaryOperations?.resetAvailability ??
    ragHealth?.dictionaryIndexRuns?.resetAvailability ??
    null;
  const stopRequestedActiveDictionaryJobs = dictionaryQueueJobs.filter(
    (job) => job.status === 'active' && job.cancelRequested
  ).length;
  const staleStopRequestedActiveJobs = Math.max(
    dictionaryResetAvailability?.staleActiveJobs ?? 0,
    currentDictionaryRun ? 0 : stopRequestedActiveDictionaryJobs
  );
  const blockingActiveDictionaryJobs = Math.max(0, dictionaryQueueHealth.active - staleStopRequestedActiveJobs);
  const hasDictionaryIndexWork =
    blockingActiveDictionaryJobs + dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0;
  const latestDictionaryProgress =
    latestDictionaryJob?.progress && typeof latestDictionaryJob.progress === 'object'
      ? latestDictionaryJob.progress as {
          processed?: number;
          fetched?: number;
          indexed?: number;
          skipped?: number;
          failed?: number;
          currentSourceId?: string | null;
          stoppedEarly?: boolean;
          stoppedReason?: string;
        }
      : null;
  const retryableDictionaryFailures = dictionaryFailureSummary?.retryableFailures ?? 0;
  const quarantinedDictionaryFailures = dictionaryFailureSummary?.quarantinedFailures ?? 0;
  const latestDictionaryJobCompletedWithQuarantines =
    latestDictionaryJob?.status === 'completed' &&
    ((latestDictionaryProgress?.failed ?? 0) > 0 || quarantinedDictionaryFailures > 0);
  const dictionaryFailurePanelTone = retryableDictionaryFailures > 0 ? 'rose' : 'amber';
  const dictionaryFailurePanelClass =
    dictionaryFailurePanelTone === 'rose'
      ? 'border-rose-200 bg-rose-50 text-rose-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';
  const dictionaryFailureHeadingClass =
    dictionaryFailurePanelTone === 'rose' ? 'text-rose-700' : 'text-amber-700';
  const dictionaryFailureButtonClass =
    dictionaryFailurePanelTone === 'rose'
      ? 'border-rose-200 text-rose-700 hover:bg-rose-100'
      : 'border-amber-200 text-amber-700 hover:bg-amber-100';
  const preflight = ragHealth ?? dictionaryIndex?.preflight ?? null;
  const canQueueByPreflight = preflight?.canQueueDictionaryReindex !== false;
  const ollamaUnavailableReason = preflight?.ollama.ok === false
    ? `Mô hình embedding Ollama chưa sẵn sàng: ${preflight.ollama.error ?? 'kiểm tra nhanh embedding thất bại.'}`
    : null;
  const preflightBlockedReason = preflight?.blockers?.length
    ? `Kiểm tra trước bị chặn: ${preflight.blockers.join(' | ')}`
    : null;
  const promptDiagnosticsBusyReason = ragHealthLoading
    ? 'Kiểm tra trước đang chạy. Chờ xong rồi mới chạy thao tác chẩn đoán khác.'
    : previewLoading
      ? 'Đang tải Xem trước ngữ cảnh. Chờ xong rồi mới chạy Kiểm tra trước hoặc xếp hàng tác vụ vector.'
      : indexLoading
        ? 'Đang làm mới trạng thái. Chờ xong rồi mới chạy Kiểm tra trước hoặc xếp hàng tác vụ vector.'
        : null;
  const dictionaryQueueDisabledReason = promptDiagnosticsBusyReason ?? ollamaUnavailableReason ?? (
    preflight && !preflight.canQueueDictionaryReindex
      ? preflightBlockedReason ?? 'Kiểm tra trước đang chặn các thao tác hàng đợi từ điển.'
      : null
  );
  const qualityEvalDisabledReason = !preflight
    ? 'Chạy Kiểm tra trước để tải trạng thái chất lượng RAG.'
    : promptDiagnosticsBusyReason ?? ollamaUnavailableReason;
  const dictionaryRawMissingSources = dictionaryIndex?.missingSources ?? 0;
  const dictionaryPendingSources =
    dictionaryEffectiveProgress?.pendingSources ??
    dictionaryIndex?.missingDiagnostics?.effectivePendingSources ??
    dictionaryIndex?.missingDiagnostics?.pendingIndexableSources ??
    dictionaryRawMissingSources;
  const dictionaryQuarantinedSources = dictionaryEffectiveProgress?.quarantinedSources ?? quarantinedDictionaryFailures;
  const dictionaryLowInformationSources = dictionaryEffectiveProgress?.lowInformationSources ?? 0;
  const dictionaryMissingDiagnostics = dictionaryIndex?.missingDiagnostics ?? null;
  const currentDictionaryRunStatus = currentDictionaryRun?.status ?? null;
  const currentDictionaryRunLooksActive = Boolean(
    currentDictionaryRunStatus &&
      ['queued', 'running', 'stopping'].includes(currentDictionaryRunStatus) &&
      (dictionaryMissingDiagnostics?.queueHasActiveWork ?? hasDictionaryIndexWork)
  );
  const hasStaleQueuedDictionaryRunRecord = Boolean(
    dictionaryMissingDiagnostics?.staleQueuedRunRecord ??
      (currentDictionaryRunStatus &&
        ['queued', 'running', 'stopping'].includes(currentDictionaryRunStatus) &&
        !hasDictionaryIndexWork)
  );
  const dictionaryMissingActionHint = dictionaryMissingDiagnostics
    ? dictionaryMissingDiagnostics.queuedOrRunning && currentDictionaryRunLooksActive
      ? 'Bước tiếp theo: chờ lượt chạy vector từ điển hiện tại xong rồi mới lập chỉ mục lại.'
      : dictionaryMissingDiagnostics.queuedOrRunning && hasStaleQueuedDictionaryRunRecord
        ? 'Không thấy tác vụ lập chỉ mục lại nào đang chạy. Hãy làm mới trạng thái; nếu bản ghi chờ đã cũ này vẫn còn, hãy đối soát hoặc bắt đầu lượt lập chỉ mục lại mới khi sẵn sàng.'
      : dictionaryMissingDiagnostics.pendingIndexableSources > 0
        ? 'Bước tiếp theo: chạy hoặc tiếp tục lập chỉ mục lại từ điển khi embedding Ollama sẵn sàng.'
        : dictionaryMissingDiagnostics.retryableFailureSources > 0 || dictionaryMissingDiagnostics.quarantinedSources > 0
          ? 'Bước tiếp theo: xem lại lỗi từ điển, rồi thử lại các dòng có thể thử lại/bị cách ly.'
          : dictionaryMissingDiagnostics.staleVersionSources > 0
            ? 'Bước tiếp theo: lập chỉ mục lại để làm mới các dòng có mô hình vector đã cũ.'
            : dictionaryMissingDiagnostics.lowInformationSources > 0 || dictionaryMissingDiagnostics.skippedRunSources > 0
              ? 'Chưa cần xử lý gì với các dòng ít thông tin hoặc được bỏ qua có chủ đích.'
              : 'Hiện không cần xử lý vector bị thiếu.'
    : null;
  const dictionaryRunSkippedSources = dictionaryEffectiveProgress?.skippedRunSources ?? 0;
  const dictionarySkippedSources = dictionaryLowInformationSources + dictionaryRunSkippedSources;
  const dictionarySkipDescription =
    dictionaryQuarantinedSources > 0
      ? 'Vector lỗi bị chặn trước khi ghi'
      : dictionarySkippedSources > 0
        ? 'Dòng ít thông tin hoặc đã an toàn'
        : 'Không có ngoại lệ vector';
  const dictionaryQueueState = blockingActiveDictionaryJobs > 0
    ? 'Đang chạy'
    : dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0
      ? 'Đang chờ'
      : staleStopRequestedActiveJobs > 0
        ? 'Đang dọn lệnh dừng'
      : dictionaryQueueHealth.failed > 0
        ? 'Cần soát'
        : 'Rảnh';
  const dictionaryQueueTone: DictionaryMetricTone = blockingActiveDictionaryJobs > 0
    ? 'blue'
    : dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0
      ? 'amber'
      : staleStopRequestedActiveJobs > 0
        ? 'amber'
      : dictionaryQueueHealth.failed > 0
        ? 'rose'
        : 'emerald';
  const hasStoppableDictionaryRun = Boolean(
    currentDictionaryRun &&
      hasDictionaryIndexWork &&
      ['queued', 'running', 'stopping'].includes(currentDictionaryRun.status)
  );
  const dictionaryRunState = currentDictionaryRun
    ? currentDictionaryRun.status
    : resumableDictionaryRun
      ? 'stopped'
      : latestDictionaryRun?.status ?? 'none';
  const dictionaryRunTone: DictionaryMetricTone = currentDictionaryRun
    ? 'blue'
    : dictionaryRunState === 'completed'
      ? 'emerald'
      : dictionaryRunState === 'failed'
        ? 'rose'
        : dictionaryRunState === 'stopped' || dictionaryRunState === 'stopping' || dictionaryRunState === 'paused'
          ? 'amber'
          : 'slate';
  const dictionaryDiagnosticsShouldOpen = Boolean(
    dictionaryFailureSummary?.totalFailures ||
    latestDictionaryJob?.status === 'failed' ||
    latestDictionaryProgress?.stoppedEarly
  );

  return {
    dictionaryQueueHealth,
    dictionaryDelayedJobs,
    latestDictionaryJob,
    currentDictionaryRun,
    displayDictionaryRun,
    resumableDictionaryRun,
    dictionaryFailureSummary,
    dictionaryEffectiveProgress,
    currentIndexedSources,
    staleIndexedSources,
    currentSanitizerVersion,
    dictionaryVectorLocaleLabel,
    dictionaryReferenceOnlyLocaleRows,
    dictionaryResetAvailability,
    staleStopRequestedActiveJobs,
    blockingActiveDictionaryJobs,
    hasDictionaryIndexWork,
    latestDictionaryProgress,
    latestDictionaryJobCompletedWithQuarantines,
    dictionaryFailurePanelClass,
    dictionaryFailureHeadingClass,
    dictionaryFailureButtonClass,
    preflight,
    canQueueByPreflight,
    promptDiagnosticsBusyReason,
    dictionaryQueueDisabledReason,
    qualityEvalDisabledReason,
    dictionaryRawMissingSources,
    dictionaryPendingSources,
    dictionaryQuarantinedSources,
    dictionaryMissingDiagnostics,
    currentDictionaryRunLooksActive,
    hasStaleQueuedDictionaryRunRecord,
    dictionaryMissingActionHint,
    dictionarySkippedSources,
    dictionarySkipDescription,
    dictionaryQueueState,
    dictionaryQueueTone,
    hasStoppableDictionaryRun,
    dictionaryRunState,
    dictionaryRunTone,
    dictionaryDiagnosticsShouldOpen,
  };
}

export type DictionaryIndexView = ReturnType<typeof buildDictionaryIndexView>;
