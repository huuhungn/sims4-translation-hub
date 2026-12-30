import { useCallback, useEffect, useState } from 'react';
import type { DictionaryIndexStatus, DictionaryReindexResponse, RagHealthReport, SetPromptsPageMessage } from './types';

export function useDictionaryIndex(setMessage: SetPromptsPageMessage) {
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
  }, [setMessage]);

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

  const dictionaryOperations = dictionaryIndex?.operationalStatus ?? ragHealth?.dictionaryIndexRuns ?? null;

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

  return {
    dictionaryIndex,
    ragHealth,
    dictionaryOperations,
    lastReindexJob,
    indexLoading,
    ragHealthLoading,
    reindexing,
    stoppingRun,
    retryingDictionaryFailures,
    loadDictionaryIndexStatus,
    loadRagHealth,
    queueDictionaryReindex,
    stopDictionaryRun,
    copyDictionaryFailureIds,
    copyDictionaryFailureJson,
    retryDictionaryNanFailures,
  };
}
