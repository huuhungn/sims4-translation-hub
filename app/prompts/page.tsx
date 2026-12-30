'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clipboard,
  Database,
  ExternalLink,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Server,
} from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { ContextPreviewPanel } from '@/components/prompts/ContextPreviewPanel';
import { CoverageRow } from '@/components/prompts/CoverageRow';
import { DictionaryDangerZone } from '@/components/prompts/DictionaryDangerZone';
import { DictionaryMetricTile } from '@/components/prompts/DictionaryMetricTile';
import { DictionaryMissingSampleDrilldown } from '@/components/prompts/DictionaryMissingSampleDrilldown';
import { DictionaryResetDialog } from '@/components/prompts/DictionaryResetDialog';
import { GlossaryOperationsCard } from '@/components/prompts/GlossaryOperationsCard';
import { PreflightChecklist } from '@/components/prompts/PreflightChecklist';
import { PromptEditorPanel } from '@/components/prompts/PromptEditorPanel';
import { PromptHealthPanel } from '@/components/prompts/PromptHealthPanel';
import { PromptTextFields } from '@/components/prompts/PromptTextFields';
import { RagQualityPanel } from '@/components/prompts/RagQualityPanel';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { PROMPT_RECOMMENDED_VERSION } from '@/lib/prompt-defaults';
import { cn } from '@/lib/utils';
import { formatChatProviderName } from './_lib/prompt-models';
import { buildPreflightItems } from './_lib/rag-health';
import type {
  DictionaryIndexStatus,
  DictionaryMetricTone,
  DictionaryReindexResponse,
  PromptsPageMessage,
  RagHealthReport,
} from './_lib/types';
import { useContextPreview } from './_lib/useContextPreview';
import { useDictionaryReset } from './_lib/useDictionaryReset';
import { usePromptEditor } from './_lib/usePromptEditor';

export default function PromptsPage() {
  const [indexLoading, setIndexLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [ragHealthLoading, setRagHealthLoading] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);
  const [retryingDictionaryFailures, setRetryingDictionaryFailures] = useState(false);
  const [dictionaryIndex, setDictionaryIndex] = useState<DictionaryIndexStatus | null>(null);
  const [ragHealth, setRagHealth] = useState<RagHealthReport | null>(null);
  const [lastReindexJob, setLastReindexJob] = useState<{
    id: string | null;
    batchLimit: number;
    queuedAt: string;
  } | null>(null);
  const [message, setMessage] = useState<PromptsPageMessage | null>(null);
  const loadDictionaryIndexStatus = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) {
      setIndexLoading(true);
    }

    try {
      const response = await fetch('/api/dictionary/reference-reindex');
      const data = await response.json();
      if (data.success) {
        setDictionaryIndex(data.data);
        if (data.data?.preflight) {
          setRagHealth(data.data.preflight);
        }
      }
    } catch {
      // Status is diagnostic; prompt editing should remain usable if it fails.
    } finally {
      if (!options.silent) {
        setIndexLoading(false);
      }
    }
  }, []);

  const loadRagHealth = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) {
      setRagHealthLoading(true);
    }

    try {
      const response = await fetch('/api/ai/rag-health');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không tải được tình trạng RAG.' });
        return null;
      }

      setRagHealth(data.data);
      setDictionaryIndex((current) => ({
        ...(current ?? data.data.dictionaryIndex),
        ...data.data.dictionaryIndex,
        operationalStatus: data.data.dictionaryIndexRuns,
      }));
      if (!options.silent) {
        setMessage({
          type: data.data.canQueueDictionaryReindex ? 'success' : 'error',
          text: data.data.canQueueDictionaryReindex
            ? 'Kiểm tra trước đã đạt. Có thể xếp hàng lập chỉ mục lại từ điển an toàn.'
            : `Kiểm tra trước bị chặn: ${data.data.blockers?.join(' | ') || 'một hoặc nhiều mục kiểm tra thất bại.'}`,
        });
      }
      return data.data as RagHealthReport;
    } catch {
      setMessage({ type: 'error', text: 'Không tải được tình trạng RAG.' });
      return null;
    } finally {
      if (!options.silent) {
        setRagHealthLoading(false);
      }
    }
  }, []);

  const promptEditor = usePromptEditor({ loadRagHealth, setMessage });
  const { runtimeModelInfo, saving, handleSave } = promptEditor;
  const { contextPreview, previewLoading, loadContextPreview } = useContextPreview(setMessage);
  const dictionaryReset = useDictionaryReset({
    dictionaryIndex,
    loadDictionaryIndexStatus,
    loadRagHealth,
    setMessage,
  });

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadDictionaryIndexStatus();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadDictionaryIndexStatus]);

  const dictionaryQueueActive = dictionaryIndex?.queueStatus?.queueHealth.active ?? 0;
  const dictionaryQueueWaiting = dictionaryIndex?.queueStatus?.queueHealth.waiting ?? 0;
  const dictionaryQueueDelayed = dictionaryIndex?.queueStatus?.queueHealth.delayed ?? 0;

  useEffect(() => {
    if (dictionaryQueueActive + dictionaryQueueWaiting + dictionaryQueueDelayed <= 0) {
      return;
    }

    const interval = window.setInterval(() => {
      void loadDictionaryIndexStatus({ silent: true });
    }, 4000);

    return () => window.clearInterval(interval);
  }, [
    dictionaryQueueActive,
    dictionaryQueueDelayed,
    dictionaryQueueWaiting,
    loadDictionaryIndexStatus,
  ]);

  const queueDictionaryReindex = async (mode: 'new' | 'resume' | 'stale' = 'new', runId?: string) => {
    setReindexing(true);
    try {
      const preflight = await loadRagHealth({ silent: true });
      if (!preflight?.canQueueDictionaryReindex) {
        setMessage({
          type: 'error',
          text: preflight?.blockers?.length
            ? `Lập chỉ mục lại bị chặn: ${preflight.blockers.join(' | ')}`
            : 'Lập chỉ mục lại bị chặn: kiểm tra trước RAG không đạt.',
        });
        return;
      }

      const response = await fetch('/api/dictionary/reference-reindex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, runId }),
      });
      const data = (await response.json()) as DictionaryReindexResponse;
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không xếp hàng được lập chỉ mục lại từ điển.' });
        return;
      }

      if (data.data?.status) {
        setDictionaryIndex(data.data.status);
      }
      if (data.data?.preflight) {
        setRagHealth(data.data.preflight);
      }
      setLastReindexJob({
        id: data.data?.job?.id ?? null,
        batchLimit: data.data?.batchLimit ?? 25,
        queuedAt: new Date().toISOString(),
      });
      setMessage({
        type: 'success',
        text:
          mode === 'resume'
            ? 'Đã xếp hàng tiếp tục lập chỉ mục vector từ điển. Bảng này sẽ tự làm mới khi tác vụ đang chạy.'
            : 'Đã xếp hàng lập chỉ mục lại vector từ điển. Bảng này sẽ tự làm mới khi tác vụ đang chạy.',
      });
      void loadDictionaryIndexStatus({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không xếp hàng được lập chỉ mục lại từ điển.' });
    } finally {
      setReindexing(false);
    }
  };

  const stopDictionaryRun = async (runId: string) => {
    setStoppingRun(true);
    try {
      const response = await fetch(`/api/dictionary/reference-reindex/runs/${encodeURIComponent(runId)}/stop`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không dừng được lượt lập chỉ mục lại từ điển.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Đã yêu cầu dừng lập chỉ mục lại từ điển: đã báo dừng ${Number(data.data?.activeJobsSignaled ?? 0).toLocaleString('vi-VN')} lô xử lý đang chạy, đã gỡ ${Number(data.data?.queuedJobsRemoved ?? 0).toLocaleString('vi-VN')} lô xử lý đang chờ.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không dừng được lượt lập chỉ mục lại từ điển.' });
    } finally {
      setStoppingRun(false);
    }
  };

  const copyDictionaryFailureIds = async () => {
    const failures = dictionaryOperations?.failureSummary?.recentFailures ?? ragHealth?.failureSummary?.recentFailures ?? [];
    try {
      await navigator.clipboard.writeText(failures.map((failure) => failure.sourceId).join('\n'));
      setMessage({ type: 'success', text: `Đã sao chép ${failures.length.toLocaleString('vi-VN')} ID nguồn lỗi gần đây.` });
    } catch {
      setMessage({ type: 'error', text: 'Không sao chép được ID nguồn lỗi.' });
    }
  };

  const copyDictionaryFailureJson = async () => {
    const failures = dictionaryOperations?.failureSummary?.recentFailures ?? ragHealth?.failureSummary?.recentFailures ?? [];
    try {
      await navigator.clipboard.writeText(JSON.stringify(failures, null, 2));
      setMessage({ type: 'success', text: `Đã sao chép ${failures.length.toLocaleString('vi-VN')} bản ghi lỗi gần đây dạng JSON.` });
    } catch {
      setMessage({ type: 'error', text: 'Không sao chép được JSON lỗi.' });
    }
  };

  const retryDictionaryNanFailures = async () => {
    setRetryingDictionaryFailures(true);
    try {
      const response = await fetch('/api/dictionary/reference-reindex/failures/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          errorCode: 'embedding_non_finite',
          retryable: false,
          limit: 100,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không thử lại được các nguồn từ điển bị cách ly.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Đã xếp hàng thử lại cho ${Number(data.data?.queuedCount ?? 0).toLocaleString('vi-VN')} nguồn NaN bị cách ly.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không thử lại được các nguồn từ điển bị cách ly.' });
    } finally {
      setRetryingDictionaryFailures(false);
    }
  };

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
  const dictionaryOperations = dictionaryIndex?.operationalStatus ?? ragHealth?.dictionaryIndexRuns ?? null;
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
  const preflightItems = buildPreflightItems(preflight);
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
  const activeChatProviderLabel = formatChatProviderName(runtimeModelInfo.activeChatProvider);
  const describeDictionaryFailure = (errorCode: string): string => {
    if (errorCode === 'embedding_non_finite') {
      return 'Ollama/mô hình trả về NaN sau mọi đầu vào dự phòng; nguồn này bị cách ly và không ghi vector nào.';
    }
    if (errorCode === 'skipped_low_information') {
      return 'Nguồn này chỉ chứa tag, placeholder hoặc token định dạng nên được bỏ qua có chủ đích khi tìm kiếm vector.';
    }
    return 'Nguồn này được theo dõi riêng để lượt lập chỉ mục lại tiếp tục mà không làm hỏng dữ liệu vector.';
  };

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-8 relative z-10">
      <DictionaryResetDialog
        dictionaryReset={dictionaryReset}
        dictionaryIndex={dictionaryIndex}
        dictionaryFailureSummary={dictionaryFailureSummary}
        dictionaryResetAvailability={dictionaryResetAvailability}
        message={message}
      />
      <header className="border-b border-border pb-6 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Thiết kế prompt</h1>
          <p className="text-muted-foreground mt-2 text-sm max-w-xl font-medium">Tinh chỉnh logic chấm điểm và ràng buộc dự phòng ngay khi đang chạy, không cần triển khai lại worker.</p>
        </div>
        <div
          className="hidden max-w-sm items-center gap-2 rounded-lg border border-badge-blue-border bg-badge-blue px-3 py-1.5 text-sm font-semibold text-badge-blue-foreground shadow-sm sm:flex"
          title={`${activeChatProviderLabel}: ${runtimeModelInfo.runtimeChatModel}`}
        >
          <Server className="w-4 h-4" />
          Chat: {activeChatProviderLabel}
        </div>
      </header>

      <details className="rounded-2xl border border-badge-blue-border bg-badge-blue p-5 text-sm text-badge-blue-foreground shadow-sm">
        <summary className="flex cursor-pointer items-center gap-3 font-bold outline-none transition hover:text-badge-blue-foreground/80 focus-visible:ring-4 focus-visible:ring-ring/15">
          <AlertCircle className="h-5 w-5 text-badge-blue-foreground/70" />
          Tra cứu biến prompt
          <span className="text-xs font-semibold text-badge-blue-foreground/70">Mở khi sửa token ngữ cảnh trong prompt</span>
        </summary>
        <p className="mt-3 pl-8 text-badge-blue-foreground/90 opacity-90">Bản đề xuất {PROMPT_RECOMMENDED_VERSION} tách các mức tin cậy: <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{approvedMemory}"}</code> là bộ nhớ tiếng Việt đã duyệt, độ tin cậy cao, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{crossLocaleExactReferences}"}</code> là giọng văn/ngữ cảnh chỉ để tham khảo từ các ngôn ngữ khác của cùng instance, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{dictionaryContext}"}</code> là ngữ cảnh ngữ nghĩa từ Dictionary Explorer, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{qualityHintsText}"}</code> đưa gợi ý của bộ chấm/người soát vào khi dịch bằng AI, và <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{candidateMemory}"}</code> là ngữ cảnh tải lên/lịch sử chưa duyệt. Các biến cũ <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{context}"}</code> và <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{contextText}"}</code> vẫn dùng được.</p>
      </details>

      <div className="bg-card p-8 rounded-3xl border border-border shadow-sm space-y-8">
        <div className="flex flex-col gap-2 border-b border-border pb-5">
          <div className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Cấu hình prompt</div>
          <div className="text-sm font-semibold text-muted-foreground">
            Cấu hình mô hình, biến prompt và xem trước ngữ cảnh. Các thao tác vector từ điển được gom riêng ở bên dưới.
          </div>
        </div>

        <AdminInfoCallout title="Thứ tự ngữ cảnh AI" tone="slate">
          Không gian dịch và prompt dùng các mức tin cậy theo thứ tự: thuật ngữ khóa, bộ nhớ ngữ nghĩa đã duyệt, tham khảo khớp chính xác, ngữ cảnh vector từ điển, rồi đến ngữ cảnh phương án/lịch sử. Từ điển/ngôn ngữ khác và bản tải lên chưa duyệt chỉ để tham khảo; tự động duyệt tin cậy cần bằng chứng mạnh từ bộ nhớ đã duyệt.
        </AdminInfoCallout>

        <PromptEditorPanel
          promptEditor={promptEditor}
          previewLoading={previewLoading}
          ragHealthLoading={ragHealthLoading}
          loadContextPreview={loadContextPreview}
        />

        <section className="rounded-2xl border border-border bg-background p-5 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
                {hasDictionaryIndexWork ? <Loader2 className="h-5 w-5 animate-spin" /> : <Database className="h-5 w-5" />}
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Chỉ mục vector từ điển</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  {indexLoading || !dictionaryIndex
                    ? 'Đang kiểm tra trạng thái chỉ mục…'
                    : `${currentIndexedSources.toLocaleString('vi-VN')} embedding hiện hành | ${staleIndexedSources.toLocaleString('vi-VN')} đã cũ | ${(dictionaryEffectiveProgress?.pendingSources ?? dictionaryIndex.missingSources).toLocaleString('vi-VN')} đang chờ`}
                </div>
                {dictionaryIndex && (
                  <div className="mt-1 text-xs font-medium text-muted-foreground">
                    {dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ vector hiện hành | {dictionaryIndex.embeddingModel} | {currentSanitizerVersion} | Ngôn ngữ vector: {dictionaryVectorLocaleLabel}
                  </div>
                )}
                <p className="mt-2 max-w-2xl text-xs leading-5 text-muted-foreground">
                  Lập chỉ mục lại sẽ tạo embedding vector cho các ngôn ngữ đã chọn trong Dictionary Explorer để bước tạo bản dịch/chấm điểm lấy được ngữ cảnh tham khảo theo ngữ nghĩa. Tham khảo từ điển khớp chính xác trong cùng instance vẫn dùng mọi dòng từ điển, không cần embedding vector.
                  {dictionaryIndex?.totalDictionaryRows && dictionaryIndex.totalDictionaryRows !== dictionaryIndex.dictionaryRows
                    ? ` ${dictionaryIndex.dictionaryRows.toLocaleString('vi-VN')}/${dictionaryIndex.totalDictionaryRows.toLocaleString('vi-VN')} dòng từ điển lập chỉ mục vector được theo phạm vi ngôn ngữ hiện tại.`
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadDictionaryIndexStatus()}
                disabled={indexLoading || ragHealthLoading}
                title={
                  ragHealthLoading
                    ? 'Kiểm tra trước đang chạy. Chờ xong rồi mới làm mới trạng thái.'
                    : 'Làm mới trạng thái chỉ mục vector từ điển.'
                }
                className={actionButtonClass('neutral')}
              >
                <RotateCcw className="h-4 w-4" />
                Làm mới trạng thái
              </button>
              <button
                type="button"
                onClick={() => void loadRagHealth()}
                disabled={Boolean(promptDiagnosticsBusyReason)}
                title={promptDiagnosticsBusyReason ?? 'Chạy kiểm tra trước cho Ollama, hàng đợi, vector từ điển, chất lượng RAG và độ sẵn sàng của bộ nhớ.'}
                className={actionButtonClass('blue')}
              >
                {ragHealthLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {ragHealthLoading ? 'Đang kiểm tra trước…' : 'Kiểm tra trước'}
              </button>
              <button
                type="button"
                onClick={() => void queueDictionaryReindex('new')}
                disabled={
                  reindexing ||
                  hasDictionaryIndexWork ||
                  !dictionaryIndex ||
                  dictionaryIndex.dictionaryRows === 0 ||
                  !canQueueByPreflight ||
                  Boolean(dictionaryQueueDisabledReason)
                }
                title={dictionaryQueueDisabledReason ?? 'Xếp hàng một tác vụ lập chỉ mục lại vector từ điển có lưu bền.'}
                className={actionButtonClass('emerald')}
              >
                {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {hasDictionaryIndexWork ? 'Đang lập chỉ mục lại' : reindexing ? 'Đang xếp hàng…' : 'Xếp hàng lập chỉ mục lại từ điển'}
              </button>
              {resumableDictionaryRun ? (
                <button
                  type="button"
                  onClick={() => void queueDictionaryReindex('resume', resumableDictionaryRun.runId)}
                  disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
                  title={dictionaryQueueDisabledReason ?? 'Tiếp tục lượt lập chỉ mục lại từ điển đã dừng.'}
                  className={actionButtonClass('amber')}
                >
                  {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Tiếp tục
                </button>
              ) : null}
              {dictionaryIndex && staleIndexedSources > 0 ? (
                <button
                  type="button"
                  onClick={() => void queueDictionaryReindex('stale')}
                  disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
                  title={dictionaryQueueDisabledReason ?? 'Chỉ làm mới các vector từ điển đã cũ.'}
                  className={actionButtonClass('blue')}
                >
                  {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Chỉ làm mới phần đã cũ
                </button>
              ) : null}
              {hasStoppableDictionaryRun && currentDictionaryRun ? (
                <button
                  type="button"
                  onClick={() => void stopDictionaryRun(currentDictionaryRun.runId)}
                  disabled={stoppingRun || currentDictionaryRun.status === 'stopping'}
                  className={actionButtonClass('rose')}
                >
                  {stoppingRun ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                  Dừng lượt chạy
                </button>
              ) : null}
              <a
                href={latestDictionaryJob?.id ? `/ai-tasks?kind=dictionary_reference_index&jobId=${encodeURIComponent(latestDictionaryJob.id)}` : '/ai-tasks?kind=dictionary_reference_index'}
                className={actionButtonClass('blue')}
              >
                <ExternalLink className="h-4 w-4" />
                Tác vụ AI
              </a>
            </div>
          </div>
          <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
            Dùng Tiếp tục khi một lượt chạy đã dừng hoặc bị treo: lượt chạy tiếp từ vị trí đã lưu và không dựng lại các vector đã có. Xếp hàng lập chỉ mục lại từ điển sẽ bắt đầu một lượt chạy mới cho các dòng nguồn còn lại mà không cần Đặt lại toàn bộ.
          </div>
          {staleStopRequestedActiveJobs > 0 ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {staleStopRequestedActiveJobs.toLocaleString('vi-VN')} bản ghi tác vụ BullMQ đang chạy đã được yêu cầu dừng vẫn còn, nhưng lượt chạy từ điển đã dừng. Tiếp tục/Lập chỉ mục lại không còn bị chặn; tác vụ cũ vẫn giữ khóa hủy và sẽ được dọn sau khi worker phục hồi hoặc đối soát tác vụ treo.
            </div>
          ) : null}
          {dictionaryQueueDisabledReason ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {dictionaryQueueDisabledReason}
            </div>
          ) : null}
          {dictionaryIndex && (
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-500',
                  dictionaryIndex.isVectorReady ? 'bg-emerald-500' : 'bg-amber-500'
                )}
                style={{ width: `${Math.max(0, Math.min(100, dictionaryIndex.coveragePercent))}%` }}
              />
            </div>
          )}
          <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <DictionaryMetricTile
              label="Embedding hiện hành"
              value={indexLoading || !dictionaryIndex ? 'Đang kiểm tra…' : currentIndexedSources.toLocaleString('vi-VN')}
              description={dictionaryIndex ? `${dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ` : 'Đang tải trạng thái chỉ mục…'}
              tone="emerald"
            />
            <DictionaryMetricTile
              label="Đang chờ"
              value={dictionaryPendingSources.toLocaleString('vi-VN')}
              description="Chưa lập chỉ mục vector"
              tone={dictionaryPendingSources > 0 ? 'amber' : 'emerald'}
            />
            <DictionaryMetricTile
              label="Hàng đợi"
              value={dictionaryQueueState}
              description={`${blockingActiveDictionaryJobs.toLocaleString('vi-VN')} đang chạy gây chặn / ${(dictionaryQueueHealth.waiting + dictionaryDelayedJobs).toLocaleString('vi-VN')} đang chờ${staleStopRequestedActiveJobs > 0 ? ` / ${staleStopRequestedActiveJobs.toLocaleString('vi-VN')} lệnh dừng đã cũ` : ''}`}
              tone={dictionaryQueueTone}
            />
            <DictionaryMetricTile
              label="Lượt chạy"
              value={dictionaryRunState}
              description={displayDictionaryRun ? `Cập nhật ${new Date(displayDictionaryRun.updatedAt).toLocaleString('vi-VN')}` : 'Chưa có lượt chạy nào được lưu'}
              tone={dictionaryRunTone}
            />
            <DictionaryMetricTile
              label="Dòng không có vector"
              value={`${dictionaryQuarantinedSources.toLocaleString('vi-VN')} bị cách ly / ${dictionarySkippedSources.toLocaleString('vi-VN')} bỏ qua`}
              description={dictionarySkipDescription}
              tone={dictionaryQuarantinedSources > 0 ? 'rose' : 'slate'}
            />
          </div>
          {dictionarySkippedSources > 0 || dictionaryQuarantinedSources > 0 ? (
            <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
              Dòng không có vector được theo dõi riêng, ngoài các vector truy xuất. Dòng bị cách ly là dòng không qua được kiểm tra vector nên không được ghi; dòng bỏ qua là dòng được bỏ qua có chủ đích, thường vì chỉ chứa placeholder/tag hoặc lượt chạy đã xử lý.
            </div>
          ) : null}

          <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.45fr)]">
            <GlossaryOperationsCard
              dictionaryIndex={dictionaryIndex}
              ragHealth={ragHealth}
              dictionaryQueueState={dictionaryQueueState}
              dictionaryQueueTone={dictionaryQueueTone}
              loadRagHealth={loadRagHealth}
              setMessage={setMessage}
            />

            <DictionaryDangerZone
              dictionaryReset={dictionaryReset}
              dictionaryIndex={dictionaryIndex}
              dictionaryResetAvailability={dictionaryResetAvailability}
            />
          </div>

          <RagQualityPanel
            preflight={preflight}
            qualityEvalDisabledReason={qualityEvalDisabledReason}
            loadRagHealth={loadRagHealth}
            setMessage={setMessage}
          />
          {(preflight || dictionaryEffectiveProgress || displayDictionaryRun || dictionaryFailureSummary || dictionaryIndex?.byVersion?.length || dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length) ? (
            <details
              className="mt-5 rounded-2xl border border-border bg-muted/20 p-4"
              open={dictionaryDiagnosticsShouldOpen}
            >
              <summary className="cursor-pointer list-none text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground outline-none transition hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/15">
                Chẩn đoán
                <span className="ml-3 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
                  kiểm tra trước, lỗi, độ phủ, phiên bản
                </span>
              </summary>
              <div className="mt-4 space-y-4">
          {preflight ? (
            <PreflightChecklist
              checkedAt={preflight.checkedAt}
              canQueue={preflight.canQueueDictionaryReindex}
              blockers={preflight.blockers}
              recommendations={preflight.recommendations}
              items={preflightItems}
            />
          ) : null}
          {dictionaryResetAvailability && !dictionaryResetAvailability.canReset ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              {dictionaryResetAvailability.blockers.map((blocker) => (
                <div key={blocker}>{blocker}</div>
              ))}
            </div>
          ) : null}
          <div className="mt-4 grid gap-2 sm:grid-cols-4">
            {[
              ['Đang chạy', dictionaryQueueHealth.active, 'text-blue-700 bg-blue-50 border-blue-200'],
              ['Đang chờ', dictionaryQueueHealth.waiting + dictionaryDelayedJobs, 'text-amber-700 bg-amber-50 border-amber-200'],
              ['Hoàn tất', dictionaryQueueHealth.completed, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
              ['Thất bại', dictionaryQueueHealth.failed, 'text-rose-700 bg-rose-50 border-rose-200'],
            ].map(([label, value, className]) => (
              <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
                <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
                <div className="mt-1 text-lg font-black">{Number(value).toLocaleString('vi-VN')}</div>
              </div>
            ))}
          </div>
          {dictionaryEffectiveProgress ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
              {[
                ['Embedding hiện hành', currentIndexedSources, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
                ['Embedding đã cũ', staleIndexedSources, 'text-sky-700 bg-sky-50 border-sky-200'],
                ['Bị cách ly', dictionaryEffectiveProgress.quarantinedSources, 'text-rose-700 bg-rose-50 border-rose-200'],
                ['Dòng bỏ qua', dictionaryEffectiveProgress.lowInformationSources + dictionaryEffectiveProgress.skippedRunSources, 'text-slate-700 bg-slate-50 border-slate-200'],
                ['Đang chờ lập chỉ mục', dictionaryEffectiveProgress.pendingSources, 'text-amber-700 bg-amber-50 border-amber-200'],
                ['Đã xử lý thực tế', dictionaryEffectiveProgress.processedEffective, 'text-blue-700 bg-blue-50 border-blue-200'],
              ].map(([label, value, className]) => (
                <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
                  <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
                  <div className="mt-1 text-lg font-black">{Number(value).toLocaleString('vi-VN')}</div>
                </div>
              ))}
            </div>
          ) : null}
          {displayDictionaryRun ? (
            <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                    Lượt lập chỉ mục lại đã lưu
                  </div>
                  <div className="mt-1 text-sm font-black text-foreground">
                    {hasStaleQueuedDictionaryRunRecord
                      ? 'Bản ghi chờ đã cũ'
                      : currentDictionaryRun
                        ? 'Lượt chạy hiện tại'
                        : 'Lượt chạy gần nhất'}: {displayDictionaryRun.status.toUpperCase()}
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-muted-foreground">{displayDictionaryRun.runId}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-background">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-500',
                    displayDictionaryRun.status === 'completed'
                      ? 'bg-emerald-500'
                      : displayDictionaryRun.status === 'paused' || displayDictionaryRun.status === 'stopping'
                        ? 'bg-amber-500'
                        : displayDictionaryRun.status === 'failed'
                          ? 'bg-rose-500'
                          : 'bg-blue-500'
                  )}
                  style={{ width: `${Math.max(0, Math.min(100, displayDictionaryRun.progressPercent))}%` }}
                />
              </div>
              <div className="mt-3 grid gap-2 text-xs font-semibold text-muted-foreground sm:grid-cols-3">
                <div>Phạm vi ngôn ngữ: {displayDictionaryRun.localeScope}</div>
                <div>Đã xử lý: {displayDictionaryRun.processed.toLocaleString('vi-VN')} / {displayDictionaryRun.totalSources.toLocaleString('vi-VN')}</div>
                <div>Đã lập chỉ mục: {displayDictionaryRun.indexed.toLocaleString('vi-VN')} | Bỏ qua: {displayDictionaryRun.skipped.toLocaleString('vi-VN')} | Thất bại: {displayDictionaryRun.failed.toLocaleString('vi-VN')}</div>
                <div>Vị trí: <span className="font-mono">{displayDictionaryRun.cursor ?? 'không có'}</span></div>
                <div>Cập nhật: {new Date(displayDictionaryRun.updatedAt).toLocaleString('vi-VN')}</div>
                <div>Kích thước lô: {displayDictionaryRun.batchSize.toLocaleString('vi-VN')}</div>
              </div>
              {displayDictionaryRun.skipped > 0 ? (
                <div className="mt-3 rounded-xl border border-border bg-background px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
                  Dòng bỏ qua không phải bản dịch lỗi. Chúng được theo dõi riêng với các lần ghi vector, thường vì nguồn ít thông tin, không lập chỉ mục được cho tìm kiếm ngữ nghĩa, hoặc đã an toàn để bỏ qua trong lượt chạy hiện tại.
                </div>
              ) : null}
              {displayDictionaryRun.stoppedReason ? (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
                  {displayDictionaryRun.stoppedReason}
                </div>
              ) : null}
            </div>
          ) : null}
          {dictionaryFailureSummary && dictionaryFailureSummary.totalFailures > 0 ? (
            <div className={cn('mt-4 rounded-2xl border p-4 text-xs font-semibold', dictionaryFailurePanelClass)}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className={cn('text-[11px] font-black uppercase tracking-[0.18em]', dictionaryFailureHeadingClass)}>
                  Mẫu nguồn bị cách ly
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void retryDictionaryNanFailures()}
                    disabled={retryingDictionaryFailures || dictionaryFailureSummary.quarantinedFailures === 0}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50', dictionaryFailureButtonClass)}
                  >
                    {retryingDictionaryFailures ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                    Thử lại NaN
                  </button>
                  <button
                    type="button"
                    onClick={copyDictionaryFailureIds}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
                  >
                    <Clipboard className="h-3.5 w-3.5" />
                    Sao chép ID nguồn
                  </button>
                  <button
                    type="button"
                    onClick={copyDictionaryFailureJson}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
                  >
                    <Clipboard className="h-3.5 w-3.5" />
                    Sao chép JSON lỗi
                  </button>
                </div>
              </div>
              <div className="mt-2 leading-5">
                {dictionaryFailureSummary.totalFailures.toLocaleString('vi-VN')} lỗi theo nguồn đang theo dõi, {dictionaryFailureSummary.quarantinedFailures.toLocaleString('vi-VN')} nguồn bị cách ly không thể thử lại.
                {' '}
                Một lô lập chỉ mục lại vẫn có thể hoàn tất khi bỏ qua các dòng này; nhờ vậy lượt chạy tiếp tục thay vì làm hỏng cả hàng đợi.
              </div>
              <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-900">
                Các mẫu này không làm bẩn cơ sở dữ liệu vector. Embedding chỉ được ghi sau khi vector hữu hạn qua được kiểm tra, nên lỗi NaN bị cách ly và các dòng ít thông tin được bỏ qua có chủ đích.
              </div>
              <div className="mt-3 space-y-2">
                {dictionaryFailureSummary.recentFailures.slice(0, 5).map((failure) => (
                  <div key={`${failure.sourceId}-${failure.lastSeenAt}`} className="rounded-xl border border-rose-200 bg-background px-3 py-2">
                    <div className="font-mono text-[11px] text-foreground">{failure.sourceId}</div>
                    <div className="mt-1">
                      {failure.errorCode} | {failure.locale} | {failure.pack} | số lần thử {failure.attempts}
                    </div>
                    <div className="mt-1 text-muted-foreground">{describeDictionaryFailure(failure.errorCode)}</div>
                    <div className="mt-1 text-rose-700">Phiên bản: {failure.embeddingInputVersion ?? 'cũ/không rõ'}</div>
                    {failure.embeddingTextPreview ? (
                      <div className="mt-1 text-rose-700">Đầu vào embedding: {failure.embeddingTextPreview}</div>
                    ) : null}
                    {failure.sourceTextPreview ? (
                      <div className="mt-1 text-muted-foreground">Nguồn thô: {failure.sourceTextPreview}</div>
                    ) : null}
                    {failure.sanitizerWarnings?.length ? (
                      <div className="mt-1 text-muted-foreground">Bộ làm sạch: {failure.sanitizerWarnings.join(', ')}</div>
                    ) : null}
                    <div className="mt-1 text-rose-700">{failure.errorMessage}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {dictionaryIndex?.byVersion?.length ? (
            <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Phiên bản đầu vào embedding</div>
                <div className="font-mono text-[11px] font-semibold text-muted-foreground">{currentSanitizerVersion}</div>
              </div>
              <div className="mt-3 space-y-2">
                {dictionaryIndex.byVersion.slice(0, 6).map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3 text-xs">
                    <span className={cn('min-w-0 truncate font-bold', row.isCurrent ? 'text-emerald-700' : 'text-sky-700')}>
                      {row.isCurrent ? 'Hiện hành' : 'Đã cũ'}: {row.key}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-muted-foreground">
                      {row.indexedSources.toLocaleString('vi-VN')} nguồn / {row.embeddingRows.toLocaleString('vi-VN')} dòng
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {dictionaryIndex ? (
            <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-900">
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-sky-700">Chiến lược ngôn ngữ từ điển</div>
              <div className="mt-2">
                Phạm vi chỉ mục vector: <span className="font-mono font-black">{dictionaryVectorLocaleLabel}</span>. Các ngôn ngữ khác trong từ điển vẫn dùng được, nhưng chỉ làm tham khảo chéo ngôn ngữ trong cùng instance.
              </div>
              <div className="mt-1">
                Dòng ngôn ngữ chỉ để tham khảo: <span className="font-mono font-black">{dictionaryReferenceOnlyLocaleRows.toLocaleString('vi-VN')}</span>. Các dòng này giúp làm rõ giọng văn, Simlish hoặc ý đồ bản địa hóa chính thức, nhưng không thể tăng độ tin cậy tự động duyệt nếu không có bộ nhớ tiếng Việt đã duyệt.
              </div>
            </div>
          ) : null}
          {dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length ? (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Độ phủ vector theo ngôn ngữ</div>
                <div className="mt-3 space-y-2">
                  {(dictionaryIndex.byLocale ?? []).slice(0, 8).map((row) => (
                    <CoverageRow key={row.key} row={row} />
                  ))}
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Độ phủ theo pack</div>
                <div className="mt-3 space-y-2">
                  {(dictionaryIndex.byPack ?? []).slice(0, 8).map((row) => (
                    <CoverageRow key={row.key} row={row} />
                  ))}
                </div>
              </div>
            </div>
          ) : null}
              </div>
            </details>
          ) : null}
          {lastReindexJob ? (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
              Đã xếp hàng yêu cầu lập chỉ mục lại lúc {new Date(lastReindexJob.queuedAt).toLocaleString('vi-VN')}
              {lastReindexJob.id ? ` | Tác vụ: ${lastReindexJob.id}` : ''}
              {' | '}
              Kích thước lô: {lastReindexJob.batchLimit.toLocaleString('vi-VN')}
            </div>
          ) : null}
          {latestDictionaryJob ? (
            <div className="mt-3 rounded-xl border border-border bg-muted px-4 py-3 text-xs font-semibold text-muted-foreground">
              Tác vụ lập chỉ mục gần nhất: <span className="font-mono text-foreground">{latestDictionaryJob.id}</span> | Trạng thái: {latestDictionaryJobCompletedWithQuarantines ? 'hoàn tất, có mục bị cách ly' : latestDictionaryJob.status}
              {latestDictionaryJob.attemptsMade !== undefined ? ` | Số lần thử: ${latestDictionaryJob.attemptsMade}` : ''}
              {latestDictionaryProgress?.fetched !== undefined
                ? ` | Lô: đã xử lý ${(latestDictionaryProgress.processed ?? 0).toLocaleString('vi-VN')} / ${latestDictionaryProgress.fetched.toLocaleString('vi-VN')}`
                : ''}
              {latestDictionaryProgress?.failed ? ` | Lỗi trong lô: ${latestDictionaryProgress.failed.toLocaleString('vi-VN')}` : ''}
              {latestDictionaryProgress?.stoppedEarly ? ' | Tạm dừng sớm' : ''}
              {latestDictionaryProgress?.currentSourceId ? ` | Nguồn hiện tại: ${latestDictionaryProgress.currentSourceId}` : ''}
            </div>
          ) : null}
          {latestDictionaryJobCompletedWithQuarantines ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              Tác vụ này được đánh dấu hoàn tất vì lô đã chạy xong và cách ly các dòng embedding lỗi theo nguồn thay vì dừng cả lượt lập chỉ mục lại. Hãy xem các mẫu bị cách ly bên dưới, rồi chỉ xóa/thử lại sau khi đã đổi mô hình embedding hoặc bộ làm sạch.
            </div>
          ) : null}
          {latestDictionaryProgress?.stoppedEarly ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              Lập chỉ mục lại tạm dừng: {latestDictionaryProgress.stoppedReason ?? 'Một lô gặp lỗi embedding lặp lại.'}
            </div>
          ) : null}
          {latestDictionaryJob?.status === 'failed' ? (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800">
              Lần lập chỉ mục lại gần nhất thất bại: {latestDictionaryJob.failedReason ?? latestDictionaryJob.previousAttemptError ?? 'Không có chi tiết lỗi.'}
            </div>
          ) : null}
          {dictionaryIndex && dictionaryRawMissingSources > 0 && (
            <div
              className={cn(
                'mt-4 rounded-xl border px-4 py-3 text-xs font-semibold',
                dictionaryPendingSources > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-800'
              )}
            >
              <div className="font-black uppercase tracking-[0.14em]">
                {dictionaryPendingSources > 0 ? 'Vì sao còn chờ' : 'Phân tích dòng thiếu thô'}
              </div>
              <div className="mt-2">
                {dictionaryPendingSources > 0
                  ? `${dictionaryPendingSources.toLocaleString('vi-VN')} dòng nguồn từ điển vẫn cần lập chỉ mục vector. Độ phủ thô cũng báo ${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng chưa được phủ.`
                  : `${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng từ điển thô nằm ngoài độ phủ vector hiện tại, nhưng số đang chờ thực tế là 0. Các dòng này đã được bỏ qua, ít thông tin, bị cách ly, chỉ đã cũ, hoặc không cần xử lý trong luồng lập chỉ mục lại hiện tại.`}
              </div>
              {dictionaryMissingActionHint ? (
                <div className="mt-2 rounded-lg border border-current/20 bg-background/70 px-3 py-2 text-[11px] font-black uppercase tracking-[0.1em]">
                  {dictionaryMissingActionHint}
                </div>
              ) : null}
              {dictionaryMissingDiagnostics ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ['Chờ lập chỉ mục', dictionaryMissingDiagnostics.pendingIndexableSources],
                    ['Bỏ qua vì ít thông tin', dictionaryMissingDiagnostics.lowInformationSources],
                    ['Bị cách ly', dictionaryMissingDiagnostics.quarantinedSources],
                    ['Lỗi có thể thử lại', dictionaryMissingDiagnostics.retryableFailureSources],
                    ['Phiên bản đã cũ', dictionaryMissingDiagnostics.staleVersionSources],
                    ['Bỏ qua khi lập chỉ mục', dictionaryMissingDiagnostics.skippedRunSources],
                    ['Lượt chạy đang hoạt động', currentDictionaryRunLooksActive ? 1 : 0],
                    ['Lượt chạy hiện tại', dictionaryMissingDiagnostics.currentRunStatus ? 1 : 0],
                    ['Bản ghi chờ đã cũ', hasStaleQueuedDictionaryRunRecord ? 1 : 0],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-lg border border-current/20 bg-background/70 px-3 py-2">
                      <div className="text-[10px] font-black uppercase tracking-[0.12em] opacity-80">{label}</div>
                      <div className="mt-1 font-mono text-sm font-black">
                        {label === 'Lượt chạy hiện tại'
                          ? (dictionaryMissingDiagnostics.currentRunStatus ?? 'không có')
                          : Number(value).toLocaleString('vi-VN')}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              <DictionaryMissingSampleDrilldown samples={dictionaryMissingDiagnostics?.samples} />
            </div>
          )}
          {dictionaryIndex && dictionaryPendingSources === 0 && dictionaryIndex.dictionaryRows > 0 && !hasDictionaryIndexWork ? (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
              Việc lập vector từ điển đã cập nhật đầy đủ. Bước tạo bản dịch/chấm điểm có thể tự dùng các tham khảo vector từ điển hiện có.
              {dictionaryRawMissingSources > 0
                ? ` Độ phủ thô vẫn liệt kê ${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng không cần xử lý, nhưng không còn việc lập chỉ mục lại nào cho các nguồn đang dùng.`
                : ''}
            </div>
          ) : null}
        </section>

        <PromptHealthPanel promptEditor={promptEditor} preflight={preflight} />

        <PromptTextFields promptEditor={promptEditor} />

        <ContextPreviewPanel contextPreview={contextPreview} />

        <div className="flex items-center justify-between pt-6 border-t border-border">
          <div className="h-6">
            {message && (
              <span className={cn("text-sm font-bold px-4 py-2 rounded-lg",
                message.type === 'success' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-rose-50 text-rose-600 border border-rose-100'
              )}>
                {message.text}
              </span>
            )}
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-[0_2px_15px_rgb(var(--primary)/0.24)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
          </button>
        </div>
      </div>
    </div>
  );
}
