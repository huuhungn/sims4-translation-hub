'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  Clock3,
  Database,
  Eye,
  Loader2,
  PauseCircle,
  RefreshCcw,
  RotateCcw,
  Search,
  TimerReset,
  XCircle,
} from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { cn } from '@/lib/utils';
import { JobRowOpenMenu } from './_components/JobRowOpenMenu';
import {
  canShowDictionaryRunStop,
  canShowJobStopRequest,
  formatDate,
  formatDuration,
  formatJobProgress,
  formatProviderName,
  getEvaluationSummaryDisplay,
  getFullTranslateHealthBlocker,
  getJobStatusLabel,
  getKindLabel,
  isActionableQueueJob,
  isEvaluateOnlyJob,
  isMutableQueueStatus,
  isStoppedJob,
  jobProgressPercent,
  matchesTab,
  statusClassName,
} from './_lib/job-format';
import { readApprovalSummary } from './_lib/payload-readers';
import type {
  ChatProviderSetting,
  ClearJobsResponse,
  DetailTab,
  FullTranslateStartResponse,
  FullTranslateStatusResponse,
  FullTranslateStatusSnapshot,
  FullTranslateStopResponse,
  JobTab,
  OpsJobDetail,
  OpsJobDetailResponse,
  OpsJobKind,
  OpsJobRow,
  OpsJobsResponse,
  QueueCancelResponse,
  RagHealthResponse,
  RagOllamaHealthReport,
  RagOllamaWarmupResponse,
  RagOllamaWarmupSnapshot,
} from './_lib/types';
import { FullTranslatePanel } from './_components/FullTranslatePanel';
import { JobDetailDrawer } from './_components/JobDetailDrawer';
import { RagOllamaHealthPanel } from './_components/RagOllamaHealthPanel';

const POLL_INTERVAL_MS = 3000;
const HEALTH_POLL_INTERVAL_MS = 30000;

const KIND_OPTIONS: Array<{ value: 'all' | OpsJobKind; label: string }> = [
  { value: 'all', label: 'Tất cả hàng đợi AI' },
  { value: 'evaluation', label: 'Chấm điểm phương án' },
  { value: 'single_ai_generation', label: 'Gợi ý AI' },
  { value: 'batch_translate', label: 'Dịch hàng loạt' },
  { value: 'bulk_ai', label: 'AI hàng loạt' },
  { value: 'semantic_index', label: 'Chỉ mục ngữ nghĩa' },
  { value: 'dictionary_reference_index', label: 'Chỉ mục từ điển' },
  { value: 'knowledge_sync', label: 'Đồng bộ tri thức' },
];

const TABS: Array<{ value: JobTab; label: string; icon: typeof Activity }> = [
  { value: 'all', label: 'Tất cả', icon: Bot },
  { value: 'active', label: 'Đang chạy', icon: Activity },
  { value: 'queued', label: 'Đang chờ', icon: Clock3 },
  { value: 'completed', label: 'Hoàn tất', icon: CheckCircle2 },
  { value: 'stopped', label: 'Đã dừng', icon: PauseCircle },
  { value: 'failed', label: 'Thất bại', icon: AlertTriangle },
];

function getErrorMessage(payload: { error?: { message?: string } }, fallback: string): string {
  return payload.error?.message || fallback;
}

async function writeClipboardText(text: string): Promise<void> {
  const normalizedText = text.normalize('NFC');

  if (
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([normalizedText], { type: 'text/plain;charset=utf-8' }),
        }),
      ]);
      return;
    } catch {
      // Some browser contexts expose clipboard.write but still deny it; fall through to simpler paths.
    }
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(normalizedText);
      return;
    } catch {
      // Fall back to the legacy copy path below.
    }
  }

  let copiedViaEvent = false;
  const copyEventHandler = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', normalizedText);
    event.preventDefault();
    copiedViaEvent = true;
  };

  document.addEventListener('copy', copyEventHandler);
  try {
    const copied = document.execCommand('copy');
    if (copied && copiedViaEvent) {
      return;
    }
  } finally {
    document.removeEventListener('copy', copyEventHandler);
  }

  const textarea = document.createElement('textarea');
  textarea.value = normalizedText;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  // Outside an open modal dialog the page is inert, and an inert field cannot be selected.
  (document.querySelector('dialog[open]') ?? document.body).appendChild(textarea);
  textarea.select();

  try {
    const copied = document.execCommand('copy');
    if (!copied) {
      throw new Error('Cách sao chép dự phòng của trình duyệt không chạy được.');
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

export default function AiTasksPage() {
  const [jobs, setJobs] = useState<OpsJobRow[]>([]);
  const [queueHealth, setQueueHealth] = useState({ active: 0, waiting: 0, failed: 0, completed: 0 });
  const [longRunningWarningMs, setLongRunningWarningMs] = useState(5 * 60 * 1000);
  const [activeTab, setActiveTab] = useState<JobTab>('all');
  const [kindFilter, setKindFilter] = useState<'all' | OpsJobKind>('all');
  const [query, setQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDetail, setJobDetail] = useState<OpsJobDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('summary');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [clearMaintenanceArmed, setClearMaintenanceArmed] = useState(false);
  const [ragHealth, setRagHealth] = useState<RagOllamaHealthReport | null>(null);
  const [ragHealthLoading, setRagHealthLoading] = useState(false);
  const [ragHealthError, setRagHealthError] = useState<string | null>(null);
  const [chatProviderSwitching, setChatProviderSwitching] = useState<ChatProviderSetting | null>(null);
  const [ragWarmupLoading, setRagWarmupLoading] = useState(false);
  const [lastRagWarmup, setLastRagWarmup] = useState<RagOllamaWarmupSnapshot | null>(null);
  const [fullTranslateStatus, setFullTranslateStatus] = useState<FullTranslateStatusSnapshot | null>(null);
  const [fullTranslateLoading, setFullTranslateLoading] = useState(false);
  const [fullTranslateError, setFullTranslateError] = useState<string | null>(null);
  const openedJobParamRef = useRef<string | null>(null);

  const loadJobs = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const response = await fetch('/api/ops/jobs?limit=200', { cache: 'no-store', signal });
      const payload = (await response.json()) as OpsJobsResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không tải được danh sách tác vụ AI.'));
      }

      setJobs(payload.data.jobs);
      setQueueHealth(payload.data.queueHealth);
      setLongRunningWarningMs(payload.data.longRunningWarningMs ?? 5 * 60 * 1000);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Không tải được danh sách tác vụ AI.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRagHealth = useCallback(async (signal?: AbortSignal) => {
    setRagHealthLoading(true);
    setRagHealthError(null);
    try {
      const response = await fetch('/api/ai/rag-health', { cache: 'no-store', signal });
      const payload = (await response.json()) as RagHealthResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không tải được tình trạng RAG/Ollama.'));
      }
      setRagHealth(payload.data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setRagHealthError(error instanceof Error ? error.message : 'Không tải được tình trạng RAG/Ollama.');
    } finally {
      setRagHealthLoading(false);
    }
  }, []);

  const loadFullTranslateStatus = useCallback(async (signal?: AbortSignal) => {
    setFullTranslateLoading(true);
    setFullTranslateError(null);
    try {
      const response = await fetch('/api/workspace/full-translate', { cache: 'no-store', signal });
      const payload = (await response.json()) as FullTranslateStatusResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không tải được trạng thái Dịch toàn bộ.'));
      }
      setFullTranslateStatus(payload.data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setFullTranslateError(error instanceof Error ? error.message : 'Không tải được trạng thái Dịch toàn bộ.');
    } finally {
      setFullTranslateLoading(false);
    }
  }, []);

  const warmupRagOllamaModels = useCallback(async () => {
    const before = {
      chatLatencyMs: ragHealth?.ollamaChat?.latencyMs ?? null,
      embedLatencyMs: ragHealth?.ollama?.latencyMs ?? null,
    };
    setRagWarmupLoading(true);
    setRagHealthError(null);
    try {
      const response = await fetch('/api/ai/rag-health/warmup', {
        method: 'POST',
        cache: 'no-store',
      });
      const payload = (await response.json()) as RagOllamaWarmupResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không làm nóng được mô hình Ollama.'));
      }
      setLastRagWarmup({ before, after: payload.data });
      await loadRagHealth();
    } catch (error) {
      setRagHealthError(error instanceof Error ? error.message : 'Không làm nóng được mô hình Ollama.');
    } finally {
      setRagWarmupLoading(false);
    }
  }, [loadRagHealth, ragHealth?.ollama?.latencyMs, ragHealth?.ollamaChat?.latencyMs]);

  const setChatProvider = useCallback(async (provider: ChatProviderSetting) => {
    setChatProviderSwitching(provider);
    setRagHealthError(null);
    try {
      const response = await fetch('/api/ai/chat-provider', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ provider }),
      });
      const payload = (await response.json()) as { success: boolean; error?: { message?: string } };
      if (!response.ok || !payload.success) {
        throw new Error(getErrorMessage(payload, 'Không cập nhật được nhà cung cấp chat.'));
      }

      await loadRagHealth();
      setMessage({
        type: 'success',
        text: `Đã chuyển nhà cung cấp chat sang ${formatProviderName(provider)}.`,
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Không cập nhật được nhà cung cấp chat.';
      setRagHealthError(text);
      setMessage({ type: 'error', text });
    } finally {
      setChatProviderSwitching(null);
    }
  }, [loadRagHealth]);

  useEffect(() => {
    const controller = new AbortController();
    const kickoff = window.setTimeout(() => {
      void loadJobs(controller.signal);
      void loadRagHealth(controller.signal);
      void loadFullTranslateStatus(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(kickoff);
      controller.abort();
    };
  }, [loadFullTranslateStatus, loadJobs, loadRagHealth]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = window.setInterval(() => {
      void loadJobs();
      void loadFullTranslateStatus();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [autoRefresh, loadFullTranslateStatus, loadJobs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = window.setInterval(() => {
      void loadRagHealth();
    }, HEALTH_POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [autoRefresh, loadRagHealth]);

  const loadJobDetail = useCallback(async (jobId: string, signal?: AbortSignal) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const response = await fetch(`/api/ops/jobs/${encodeURIComponent(jobId)}`, {
        cache: 'no-store',
        signal,
      });
      const payload = (await response.json()) as OpsJobDetailResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không tải được chi tiết tác vụ AI.'));
      }

      setJobDetail(payload.data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setDetailError(error instanceof Error ? error.message : 'Không tải được chi tiết tác vụ AI.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openJobDetail = useCallback((job: OpsJobRow) => {
    setMessage(null);
    setSelectedJobId(job.id);
    setJobDetail(null);
    setDetailError(null);
    setDetailTab('summary');
    void loadJobDetail(job.id);
  }, [loadJobDetail]);

  const openJobDetailById = useCallback((jobId: string) => {
    setMessage(null);
    setSelectedJobId(jobId);
    setJobDetail(null);
    setDetailError(null);
    setDetailTab('summary');
    void loadJobDetail(jobId);
  }, [loadJobDetail]);

  useEffect(() => {
    const jobId = new URLSearchParams(window.location.search).get('jobId')?.trim();
    if (!jobId || openedJobParamRef.current === jobId) {
      return;
    }

    openedJobParamRef.current = jobId;
    openJobDetailById(jobId);
  }, [openJobDetailById]);

  const closeJobDetail = useCallback(() => {
    setSelectedJobId(null);
    setJobDetail(null);
    setDetailError(null);
  }, []);

  const copyDetailPayload = useCallback(async (label: string, value: unknown) => {
    try {
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      await writeClipboardText(text);
      setMessage({ type: 'success', text: `Đã sao chép ${label} vào bộ nhớ tạm.` });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : `Không sao chép được ${label}.`,
      });
    }
  }, []);

  const counts = useMemo(() => {
    const queued = jobs.filter((job) => job.status === 'waiting' || job.status === 'delayed').length;
    const stopped = jobs.filter(isStoppedJob).length;
    return {
      all: jobs.length,
      active: jobs.filter((job) => job.status === 'active').length,
      queued,
      completed: jobs.filter((job) => job.status === 'completed').length,
      stopped,
      failed: jobs.filter((job) => job.status === 'failed' && !isStoppedJob(job)).length,
      longRunning: jobs.filter((job) => job.isLongRunning).length,
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const search = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (!matchesTab(job, activeTab)) return false;
      if (kindFilter !== 'all' && job.kind !== kindFilter) return false;
      if (!search) return true;

      const searchable = [
        job.id,
        job.queueName,
        job.kind,
        job.status,
        getJobStatusLabel(job),
        job.name,
        job.failedReason,
        ...(job.translationIds ?? []).map(String),
        job.suggestionId ? String(job.suggestionId) : null,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return searchable.includes(search);
    });
  }, [activeTab, jobs, kindFilter, query]);

  const actOnJob = async (job: OpsJobRow, action: 'retry' | 'cancel') => {
    setBusyAction(`${action}:${job.id}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/ops/jobs/${encodeURIComponent(job.id)}/${action}`, {
        method: 'POST',
      });
      const payload = (await response.json()) as {
        success: boolean;
        data?: {
          canceled?: boolean;
          cancellationRequested?: boolean;
          status?: string;
        };
        error?: { message?: string };
      };
      if (!response.ok || !payload.success) {
        throw new Error(getErrorMessage(payload, action === 'retry' ? 'Không thử lại được tác vụ.' : 'Không hủy được tác vụ.'));
      }

      await loadJobs();
      const text =
        action === 'retry'
          ? 'Đã đưa tác vụ thất bại vào hàng đợi để thử lại.'
          : payload.data?.cancellationRequested
            ? 'Đã yêu cầu dừng. Worker sẽ dừng trước lần ghi an toàn tiếp theo.'
            : payload.data?.canceled
              ? 'Đã hủy tác vụ đang chờ.'
              : `Tác vụ này không cần thay đổi gì (trạng thái: ${payload.data?.status ?? 'không rõ'}).`;
      setMessage({ type: 'success', text });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : action === 'retry' ? 'Không thử lại được tác vụ.' : 'Không hủy được tác vụ.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const startFullTranslate = async () => {
    const healthBlocker = getFullTranslateHealthBlocker(ragHealth);
    if (healthBlocker) {
      setFullTranslateError(healthBlocker);
      setMessage({ type: 'error', text: healthBlocker });
      return;
    }
    setBusyAction('full-translate');
    setMessage(null);
    setFullTranslateError(null);
    try {
      const shouldClearStop = Boolean(fullTranslateStatus?.latestState?.stopReason || fullTranslateStatus?.latestStopRequest);
      const response = await fetch('/api/workspace/full-translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeLatest: true, clearStop: shouldClearStop }),
      });
      const payload = (await response.json()) as FullTranslateStartResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không bắt đầu được Dịch toàn bộ.'));
      }

      setFullTranslateStatus(payload.data.status);
      await loadJobs();
      await loadFullTranslateStatus();
      setMessage({
        type: 'success',
        text:
          payload.data.queued
            ? `Đã đưa ${payload.data.resumed ? 'lượt tiếp tục' : 'lượt chạy'} Dịch toàn bộ vào hàng đợi: ${payload.data.runId ?? payload.data.jobId}.`
            : `Dịch toàn bộ đang chạy với mã ${payload.data.existingJobId ?? payload.data.jobId}.`,
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Không bắt đầu được Dịch toàn bộ.';
      setFullTranslateError(text);
      setMessage({ type: 'error', text });
    } finally {
      setBusyAction(null);
    }
  };

  const safeStopFullTranslate = async () => {
    setBusyAction('full-translate-stop');
    setMessage(null);
    setFullTranslateError(null);
    try {
      const response = await fetch('/api/workspace/full-translate/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Safe stop requested from AI Tasks UI.' }),
      });
      const payload = (await response.json()) as FullTranslateStopResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không gửi được yêu cầu dừng an toàn Dịch toàn bộ.'));
      }

      setFullTranslateStatus(payload.data.status);
      await loadJobs();
      await loadFullTranslateStatus();
      setMessage({
        type: 'success',
        text: payload.message ?? 'Đã yêu cầu dừng an toàn Dịch toàn bộ.',
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Không gửi được yêu cầu dừng an toàn Dịch toàn bộ.';
      setFullTranslateError(text);
      setMessage({ type: 'error', text });
    } finally {
      setBusyAction(null);
    }
  };

  const stopDictionaryRun = async (runId: string) => {
    setBusyAction(`stop-run:${runId}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/dictionary/reference-reindex/runs/${encodeURIComponent(runId)}/stop`, {
        method: 'POST',
      });
      const payload = (await response.json()) as {
        success: boolean;
        data?: { activeJobsSignaled?: number; queuedJobsRemoved?: number; status?: string };
        error?: { message?: string };
      };
      if (!response.ok || !payload.success) {
        throw new Error(getErrorMessage(payload, 'Không dừng được lượt lập lại chỉ mục từ điển.'));
      }

      await loadJobs();
      if (selectedJobId) {
        await loadJobDetail(selectedJobId);
      }
      setMessage({
        type: 'success',
        text: `Đã yêu cầu dừng lượt lập lại chỉ mục từ điển: đã báo dừng ${payload.data?.activeJobsSignaled ?? 0} lô đang chạy, đã gỡ ${payload.data?.queuedJobsRemoved ?? 0} lô đang chờ.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Không dừng được lượt lập lại chỉ mục từ điển.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const stopQueuedJobs = async () => {
    setBusyAction('stop-queued');
    setMessage(null);
    try {
      const response = await fetch('/api/workspace/queue-cancel', { method: 'POST' });
      const payload = (await response.json()) as QueueCancelResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessage(payload, 'Không dừng được các tác vụ đang chờ.'));
      }

      await loadJobs();
      const stopped = payload.data.cancelledQueuedCount ?? payload.data.cancelledCount;
      const active = payload.data.activeUntouchedCount ?? 0;
      setMessage({
        type: 'success',
        text:
          stopped > 0
            ? `Đã dừng ${stopped} tác vụ đang chờ. ${active} tác vụ đang chạy vẫn được giữ nguyên.`
            : `Không có tác vụ nào đang chờ. ${active} tác vụ đang chạy vẫn được giữ nguyên.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Không dừng được các tác vụ đang chờ.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const clearAiTaskMaintenance = async () => {
    if (!clearMaintenanceArmed) {
      setClearMaintenanceArmed(true);
      setMessage({
        type: 'error',
        text: 'Bấm "Xác nhận xóa dữ liệu" để xóa lịch sử hoàn tất/thất bại và các tác vụ chỉ mục từ điển đang chờ. Tác vụ đang chạy được giữ nguyên.',
      });
      return;
    }

    setBusyAction('clear-maintenance');
    setClearMaintenanceArmed(false);
    setMessage(null);
    try {
      const historyResponse = await fetch('/api/ops/jobs/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statuses: ['completed', 'failed'], limit: 50000 }),
      });
      const historyPayload = (await historyResponse.json()) as ClearJobsResponse;
      if (!historyResponse.ok || !historyPayload.success || !historyPayload.data) {
        throw new Error(getErrorMessage(historyPayload, 'Không xóa được lịch sử tác vụ AI.'));
      }

      const indexResponse = await fetch('/api/ops/jobs/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          statuses: ['waiting', 'delayed'],
          kind: 'dictionary_reference_index',
        }),
      });
      const indexPayload = (await indexResponse.json()) as ClearJobsResponse;
      if (!indexResponse.ok || !indexPayload.success || !indexPayload.data) {
        throw new Error(getErrorMessage(indexPayload, 'Không xóa được hàng đợi chỉ mục từ điển.'));
      }

      await loadJobs();
      const totalRemoved = historyPayload.data.totalRemoved + indexPayload.data.totalRemoved;
      setMessage({
        type: 'success',
        text:
          totalRemoved > 0
            ? `Đã xóa ${totalRemoved.toLocaleString('vi-VN')} mục dữ liệu tác vụ AI: ${historyPayload.data.totalRemoved.toLocaleString('vi-VN')} dòng lịch sử hoàn tất/thất bại, ${indexPayload.data.totalRemoved.toLocaleString('vi-VN')} tác vụ chỉ mục từ điển đang chờ.`
            : 'Không có lịch sử hoàn tất/thất bại hay tác vụ chỉ mục từ điển đang chờ nào cần dọn.',
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Không xóa được dữ liệu tác vụ AI.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const queuedCount = counts.queued;
  const warningMinutes = Math.max(1, Math.round(longRunningWarningMs / 60000));

  return (
    <div className="min-h-screen bg-background px-4 py-5 text-foreground md:px-6 lg:px-8">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-5">
        <section className="rounded-xl border border-border bg-card px-5 py-5 shadow-sm">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.24em] text-blue-700">
                <Bot className="h-4 w-4" />
                Vận hành AI
              </div>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">Quản lý tác vụ AI</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                Theo dõi tác vụ AI đang chờ, đang chạy, hoàn tất, đã dừng và thất bại mà không che khung soạn thảo của Không gian dịch.
              </p>
              <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                Nút dừng chỉ hiện với tác vụ đang chạy, đang chờ hoặc bị hoãn. Dòng lịch sử đã dừng và thất bại vẫn có Chi tiết, thao tác gỡ lỗi, và chỉ có Thử lại khi backend đánh dấu là thử lại được.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoRefresh((current) => !current)}
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  autoRefresh
                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-700 hover:bg-blue-500/15'
                    : 'border-border bg-secondary text-secondary-foreground hover:bg-accent'
                )}
              >
                {autoRefresh ? <Activity className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
                {autoRefresh ? 'Đang tự cập nhật' : 'Đã tạm dừng tự cập nhật'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void loadJobs();
                  void loadRagHealth();
                  void loadFullTranslateStatus();
                }}
                disabled={loading}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-sm font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RefreshCcw className={cn('h-4 w-4', loading ? 'animate-spin' : '')} />
                Làm mới
              </button>
              <button
                type="button"
                onClick={() => void stopQueuedJobs()}
                disabled={queuedCount === 0 || busyAction === 'stop-queued'}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {busyAction === 'stop-queued' ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                Dừng tác vụ đang chờ
              </button>
              <button
                type="button"
                onClick={() => void clearAiTaskMaintenance()}
                disabled={busyAction === 'clear-maintenance'}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm font-bold text-amber-800 transition hover:bg-amber-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {busyAction === 'clear-maintenance' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
                {clearMaintenanceArmed ? 'Xác nhận xóa dữ liệu' : 'Xóa dữ liệu tác vụ AI'}
              </button>
            </div>
          </div>
        </section>

        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <SummaryTile title="Đang chạy" value={queueHealth.active} icon={Activity} tone="blue" />
          <SummaryTile title="Đang chờ" value={queueHealth.waiting} icon={Clock3} tone="amber" />
          <SummaryTile title="Hoàn tất" value={queueHealth.completed} icon={CheckCircle2} tone="emerald" />
          <SummaryTile title="Đã dừng" value={counts.stopped} icon={PauseCircle} tone="slate" />
          <SummaryTile title="Thất bại" value={Math.max(0, queueHealth.failed - counts.stopped)} icon={AlertTriangle} tone="rose" />
          <SummaryTile title="Cảnh báo chạy chậm" value={counts.longRunning} icon={TimerReset} tone="orange" />
        </section>

        <FullTranslatePanel
          status={fullTranslateStatus}
          loading={fullTranslateLoading}
          error={fullTranslateError}
          busy={busyAction === 'full-translate'}
          stopBusy={busyAction === 'full-translate-stop'}
          ragHealth={ragHealth}
          onStart={() => void startFullTranslate()}
          onSafeStop={() => void safeStopFullTranslate()}
          onRefresh={() => void loadFullTranslateStatus()}
          onOpenJob={openJobDetailById}
        />

        <RagOllamaHealthPanel
          health={ragHealth}
          loading={ragHealthLoading}
          error={ragHealthError}
          onRefresh={() => void loadRagHealth()}
          warmupLoading={ragWarmupLoading}
          lastWarmup={lastRagWarmup}
          onWarmup={() => void warmupRagOllamaModels()}
          chatProviderSwitching={chatProviderSwitching}
          onSetChatProvider={(provider) => void setChatProvider(provider)}
          onOpenJob={openJobDetailById}
        />

        {message ? (
          <div
            className={cn(
              'rounded-lg border px-4 py-3 text-sm font-semibold',
              message.type === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-700'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
            )}
          >
            {message.text}
          </div>
        ) : null}

        {counts.longRunning > 0 ? (
          <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-4 py-3 text-sm text-orange-800">
            {counts.longRunning} tác vụ đang chạy quá {warningMinutes} phút. Đây chỉ là cảnh báo; tác vụ đang chạy không bị tự động dừng.
          </div>
        ) : null}

        <AdminInfoCallout title="Quy tắc thao tác hàng đợi" tone="slate">
          Nút dừng và hủy chỉ hiện với tác vụ đang chạy, đang chờ hoặc bị hoãn. Dòng lịch sử hoàn tất, đã dừng và thất bại vẫn có Chi tiết, sao chép gỡ lỗi, và Thử lại khi backend đánh dấu tác vụ thử lại được.
        </AdminInfoCallout>

        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="border-b border-border px-4 py-4">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap gap-2">
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const count = counts[tab.value];
                  const isActive = activeTab === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setActiveTab(tab.value)}
                      className={cn(
                        'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isActive
                          ? 'border-blue-500/35 bg-blue-500/15 text-blue-700'
                          : 'border-border bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {tab.label}
                      <span className="rounded-full border border-current/20 px-2 py-0.5 text-xs">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label className="relative block min-w-0 sm:w-80">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <span className="sr-only">Tìm tác vụ</span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Tìm tác vụ, bản dịch, gợi ý…"
                    className="min-h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-blue-500/50 focus:ring-2 focus:ring-blue-500/20"
                  />
                </label>
                <label className="sr-only" htmlFor="ai-task-kind-filter">
                  Loại hàng đợi
                </label>
                <select
                  id="ai-task-kind-filter"
                  value={kindFilter}
                  onChange={(event) => setKindFilter(event.target.value as 'all' | OpsJobKind)}
                  className="min-h-11 rounded-lg border border-border bg-background px-3 text-sm font-semibold text-foreground outline-none transition focus:border-blue-500/50 focus:ring-2 focus:ring-blue-500/20"
                >
                  {KIND_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[1120px] w-full divide-y divide-border text-sm">
              <thead className="bg-muted/40 text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Tác vụ</th>
                  <th className="px-4 py-3">Loại</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3">Tiến độ</th>
                  <th className="px-4 py-3">Thời gian chạy</th>
                  <th className="px-4 py-3">Mốc thời gian</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading && jobs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">
                      <Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin text-blue-700" />
                      Đang tải lịch sử tác vụ AI…
                    </td>
                  </tr>
                ) : filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">
                      Không có tác vụ nào khớp với thẻ hoặc bộ lọc này.
                    </td>
                  </tr>
                ) : (
                  filteredJobs.map((job) => {
                    const percent = jobProgressPercent(job);
                    const translationIds = job.translationIds ?? [];
                    const isWaiting = job.status === 'waiting' || job.status === 'delayed';
                    const runtimeMs = isWaiting ? 0 : (job.durationMs ?? job.ageMs ?? 0);
                    const rowKey = `${job.queueName}:${job.id}`;
                    const canShowSoftStop = canShowJobStopRequest(job);
                    const canShowDictionaryStop = canShowDictionaryRunStop(job);
                    const canCancelJob = Boolean(job.canCancel && isActionableQueueJob(job));
                    const canShowStopRequested = Boolean(job.cancelRequested && isMutableQueueStatus(job.status));
                    const approvalSummary = job.kind === 'evaluation' ? readApprovalSummary(job.progress) : null;
                    const approvalDisplay = approvalSummary
                      ? getEvaluationSummaryDisplay(approvalSummary, isEvaluateOnlyJob(job))
                      : null;
                    return (
                      <tr key={rowKey} className="align-top transition-colors hover:bg-accent/35">
                          <td className="max-w-[300px] px-4 py-3">
                            <div className="truncate font-mono text-xs font-semibold text-foreground/80">{job.id}</div>
                            <div className="mt-1 text-xs text-muted-foreground">{job.queueName}</div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {translationIds.slice(0, 4).map((translationId) => (
                                <span key={translationId} className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                                  #{translationId}
                                </span>
                              ))}
                              {translationIds.length > 4 ? (
                                <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                                  +{translationIds.length - 4}
                                </span>
                              ) : null}
                              {job.suggestionId ? (
                                <span className="rounded-full border border-purple-500/25 bg-purple-500/10 px-2 py-0.5 text-[11px] font-bold text-purple-700">
                                  Gợi ý #{job.suggestionId}
                                </span>
                              ) : null}
                            </div>
                            {job.failedReason ? (
                              <div className={cn('mt-2 line-clamp-2 text-xs', isStoppedJob(job) ? 'text-muted-foreground' : 'text-rose-700')}>
                                {isStoppedJob(job) ? 'Lý do dừng: ' : ''}
                                {job.failedReason}
                              </div>
                            ) : null}
                            {job.previousAttemptError ? (
                              <div className="mt-2 line-clamp-2 text-xs text-amber-800">
                                Cảnh báo lần chạy trước: {job.previousAttemptError}
                              </div>
                            ) : null}
                            {job.cancelRequest ? (
                              <div className="mt-2 line-clamp-2 text-xs text-orange-700">
                                Đã yêu cầu dừng {formatDate(job.cancelRequest.requestedAt)}
                              </div>
                            ) : null}
                            {job.kind === 'dictionary_reference_index' && job.cancelRequested ? (
                              <div className="mt-1 line-clamp-2 text-xs text-amber-800">
                                Nếu lượt chạy bền vững đã dừng, Cài đặt prompt có thể tiếp tục/lập lại chỉ mục trong lúc dòng đang chạy cũ này được dọn.
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 font-semibold text-card-foreground">{getKindLabel(job.kind)}</td>
                          <td className="px-4 py-3">
                            <span className={cn('inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-black uppercase tracking-wide', statusClassName(job))}>
                              {getJobStatusLabel(job)}
                            </span>
                          </td>
                          <td className="max-w-[240px] px-4 py-3">
                            <div className="line-clamp-2 text-xs font-semibold text-foreground/85">{formatJobProgress(job)}</div>
                            {approvalDisplay ? (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-black text-emerald-700">
                                  {approvalDisplay.approvedLabel}
                                </span>
                                <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-black text-amber-800">
                                  {approvalDisplay.blockedLabel}
                                </span>
                                <span
                                  className={cn(
                                    'rounded-full border px-2 py-0.5 text-[11px] font-black',
                                    approvalDisplay.skippedTone === 'scored'
                                      ? 'border-blue-500/25 bg-blue-500/10 text-blue-700'
                                      : 'border-slate-500/25 bg-slate-500/10 text-slate-700'
                                  )}
                                >
                                  {approvalDisplay.skippedLabel}
                                </span>
                              </div>
                            ) : null}
                            {percent !== null ? (
                              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                                <div
                                  className={cn(
                                    'h-full rounded-full transition-all',
                                    job.status === 'completed'
                                      ? 'bg-emerald-400'
                                      : job.isLongRunning
                                        ? 'bg-orange-400'
                                        : 'bg-blue-400'
                                  )}
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            <div className="font-semibold text-foreground/80">{formatDuration(runtimeMs)}</div>
                            {job.status === 'completed' && job.durationMs !== null && job.durationMs !== undefined ? (
                              <div className="mt-1 text-xs text-muted-foreground">Thời lượng hoàn tất</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            <div>Tạo {formatDate(job.createdAt)}</div>
                            <div>Bắt đầu {formatDate(job.processedAt)}</div>
                            <div>Kết thúc {formatDate(job.finishedAt)}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap justify-end gap-2">
                              <JobRowOpenMenu translationIds={translationIds} />
                              {job.canRetry ? (
                                <button
                                  type="button"
                                  disabled={busyAction === `retry:${job.id}`}
                                  onClick={() => void actOnJob(job, 'retry')}
                                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {busyAction === `retry:${job.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                                  Thử lại
                                </button>
                              ) : null}
                              {canCancelJob ? (
                                <button
                                  type="button"
                                  disabled={busyAction === `cancel:${job.id}`}
                                  onClick={() => void actOnJob(job, 'cancel')}
                                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {busyAction === `cancel:${job.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                                  {job.kind === 'evaluation' ? 'Yêu cầu dừng' : 'Hủy tác vụ đang chờ'}
                                </button>
                              ) : null}
                              {canShowSoftStop ? (
                                <button
                                  type="button"
                                  disabled={busyAction === `cancel:${job.id}`}
                                  onClick={() => void actOnJob(job, 'cancel')}
                                  aria-label={`Yêu cầu dừng ${job.id}`}
                                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-bold text-orange-700 transition hover:bg-orange-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {busyAction === `cancel:${job.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                                  Yêu cầu dừng
                                </button>
                              ) : null}
                              {canShowStopRequested ? (
                                <span className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-bold text-orange-700">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  Đã yêu cầu dừng
                                </span>
                              ) : null}
                              {canShowDictionaryStop ? (
                                <button
                                  type="button"
                                  disabled={busyAction === `stop-run:${job.dictionaryReindexRunId}`}
                                  onClick={() => void stopDictionaryRun(job.dictionaryReindexRunId as string)}
                                  aria-label={`Dừng lượt lập lại chỉ mục từ điển đang chạy ${job.dictionaryReindexRunId}`}
                                  title="Dừng lượt lập lại chỉ mục từ điển bền vững đang chạy, không phải dòng lịch sử đã hoàn tất."
                                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-bold text-orange-700 transition hover:bg-orange-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {busyAction === `stop-run:${job.dictionaryReindexRunId}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                                  Dừng lượt chạy hiện tại
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => openJobDetail(job)}
                                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                {job.isStaleActive ? 'Mở gói gỡ lỗi' : 'Chi tiết'}
                              </button>
                            </div>
                          </td>
                        </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <JobDetailDrawer
        jobId={selectedJobId}
        detail={jobDetail}
        activeTab={detailTab}
        loading={detailLoading}
        error={detailError}
        onTabChange={setDetailTab}
        onClose={closeJobDetail}
        onRefresh={() => selectedJobId ? void loadJobDetail(selectedJobId) : undefined}
        onCopy={copyDetailPayload}
        message={message}
        onStopDictionaryRun={(runId) => void stopDictionaryRun(runId)}
        busyAction={busyAction}
      />
    </div>
  );
}

function SummaryTile(props: {
  title: string;
  value: number;
  icon: typeof Activity;
  tone: 'blue' | 'amber' | 'emerald' | 'rose' | 'orange' | 'slate';
}) {
  const Icon = props.icon;
  const toneClassName = {
    blue: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
    amber: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
    emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
    rose: 'border-rose-500/25 bg-rose-500/10 text-rose-700',
    orange: 'border-orange-500/25 bg-orange-500/10 text-orange-700',
    slate: 'border-badge-slate-border bg-badge-slate text-badge-slate-foreground',
  }[props.tone];

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{props.title}</div>
          <div className="mt-2 text-3xl font-black tracking-tight text-foreground">{props.value.toLocaleString('vi-VN')}</div>
        </div>
        <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg border', toneClassName)}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
