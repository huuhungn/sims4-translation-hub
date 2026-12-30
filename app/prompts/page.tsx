'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Save, AlertCircle, CheckCircle2, Cpu, FileJson, Info, Server, RotateCcw, Eye, Database, Play, ExternalLink, Loader2, Ban, Trash2, Clipboard } from 'lucide-react';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { CoverageRow } from '@/components/prompts/CoverageRow';
import { DictionaryMetricTile } from '@/components/prompts/DictionaryMetricTile';
import { DictionaryMissingSampleDrilldown } from '@/components/prompts/DictionaryMissingSampleDrilldown';
import { GlossaryOperationsCard } from '@/components/prompts/GlossaryOperationsCard';
import { PreflightChecklist } from '@/components/prompts/PreflightChecklist';
import { PromptDiffCard } from '@/components/prompts/PromptDiffCard';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';
import {
  DEFAULT_EVALUATION_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  PROMPT_RECOMMENDED_VERSION,
  PROMPT_TONE_STYLES,
  applyPromptToneStyle,
  upgradeFallbackPromptToRecommendedV41,
} from '@/lib/prompt-defaults';
import { buildPromptQualityDiagnostics } from '@/lib/prompt-diagnostics';
import { formatAge, formatMetricPercent, getMetricNumber } from './_lib/metrics';
import { findPromptForModel, formatChatProviderName, formatChatProviderOrder } from './_lib/prompt-models';
import type {
  ChatProviderName,
  ContextPreview,
  DictionaryIndexStatus,
  DictionaryMetricTone,
  DictionaryReindexResponse,
  DictionaryResetScope,
  OllamaModelsPayload,
  PreflightChecklistItem,
  PromptTemplate,
  PromptsPageMessage,
  RagHealthReport,
} from './_lib/types';

export default function PromptsPage() {
  const [activeField, setActiveField] = useState<'evaluation' | 'fallback'>('fallback');
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [promptConfigLoaded, setPromptConfigLoaded] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [runtimeModelInfo, setRuntimeModelInfo] = useState<{
    configuredChatModel: string;
    evaluationChatModel: string;
    translationDraftModel: string;
    translationDraftProfile: string;
    chatProviderOrder: ChatProviderName[];
    activeChatProvider: ChatProviderName | null;
    runtimeChatModel: string;
    evaluationRuntimeModel: string;
    translationDraftRuntimeModel: string;
    ollamaChatModel: string;
    ollamaReachable: boolean;
    ollamaError: string | null;
  }>({
    configuredChatModel: '',
    evaluationChatModel: '',
    translationDraftModel: '',
    translationDraftProfile: 'auto',
    chatProviderOrder: ['ollama'],
    activeChatProvider: 'ollama',
    runtimeChatModel: '',
    evaluationRuntimeModel: '',
    translationDraftRuntimeModel: '',
    ollamaChatModel: '',
    ollamaReachable: false,
    ollamaError: null,
  });
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [evalPrompt, setEvalPrompt] = useState('');
  const [fallbackPrompt, setFallbackPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [copyingRuntimePrompt, setCopyingRuntimePrompt] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [indexLoading, setIndexLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [ragHealthLoading, setRagHealthLoading] = useState(false);
  const [runningQualityEval, setRunningQualityEval] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);
  const [resettingDictionary, setResettingDictionary] = useState(false);
  const [retryingDictionaryFailures, setRetryingDictionaryFailures] = useState(false);
  const [resetDialogScope, setResetDialogScope] = useState<DictionaryResetScope | null>(null);
  const [resetConfirmationText, setResetConfirmationText] = useState('');
  const [contextPreview, setContextPreview] = useState<ContextPreview | null>(null);
  const [dictionaryIndex, setDictionaryIndex] = useState<DictionaryIndexStatus | null>(null);
  const [ragHealth, setRagHealth] = useState<RagHealthReport | null>(null);
  const [lastReindexJob, setLastReindexJob] = useState<{
    id: string | null;
    batchLimit: number;
    queuedAt: string;
  } | null>(null);
  const [message, setMessage] = useState<PromptsPageMessage | null>(null);
  const evaluationRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const promptVariables = [
    '{englishText}',
    '{sourceMeta}',
    '{formatRules}',
    '{glossaryText}',
    '{approvedMemory}',
    '{crossLocaleExactReferences}',
    '{dictionaryContext}',
    '{qualityHintsText}',
    '{candidateMemory}',
    '{pronounContext}',
    '{gameKnowledgeContext}',
    '{context}',
    '{contextText}',
    '{format_instructions}',
  ];

  const selectModel = (p: PromptTemplate) => {
    setSelectedModel(p.modelName);
    setEvalPrompt(p.evaluationPrompt);
    setFallbackPrompt(p.fallbackPrompt);
    setMessage(null);
  };

  const loadPromptForTargetModel = useCallback((modelName: string, promptRows = prompts) => {
    setSelectedModel(modelName);
    const existing = findPromptForModel(modelName, promptRows);
    if (existing) {
      setEvalPrompt(existing.evaluationPrompt);
      setFallbackPrompt(existing.fallbackPrompt);
      return;
    }
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
  }, [prompts]);

  const refreshPrompts = useCallback(async () => {
    const response = await fetch('/api/prompts');
    const data = await response.json();
    if (data.success) {
      setPrompts(data.data);
    }
    return data;
  }, []);

  useEffect(() => {
    Promise.all([
      fetch('/api/prompts').then((res) => res.json()),
      fetch('/api/ollama/models').then((res) => res.json()),
    ])
      .then(([promptData, modelData]: [{ success: boolean; data?: PromptTemplate[] }, OllamaModelsPayload]) => {
        const loadedPrompts: PromptTemplate[] = promptData.success ? (promptData.data ?? []) : [];
        const loadedModels: string[] = modelData.success ? (modelData.models ?? []) : [];
        const configuredChatModel = modelData.configuredChatModel || '';
        const evaluationChatModel = modelData.evaluationChatModel || configuredChatModel;
        const translationDraftModel = modelData.translationDraftModel || configuredChatModel;
        const runtimeChatModel = modelData.runtimeChatModel || configuredChatModel;
        const evaluationRuntimeModel = modelData.evaluationRuntimeModel || runtimeChatModel;
        const translationDraftRuntimeModel = modelData.translationDraftRuntimeModel || runtimeChatModel;

        setPrompts(loadedPrompts);
        setRuntimeModelInfo({
          configuredChatModel,
          evaluationChatModel,
          translationDraftModel,
          translationDraftProfile: modelData.translationDraftProfile || 'auto',
          chatProviderOrder: modelData.chatProviderOrder ?? ['ollama'],
          activeChatProvider: modelData.activeChatProvider ?? 'ollama',
          runtimeChatModel,
          evaluationRuntimeModel,
          translationDraftRuntimeModel,
          ollamaChatModel: modelData.ollamaChatModel || configuredChatModel,
          ollamaReachable: modelData.ollamaReachable ?? false,
          ollamaError: modelData.ollamaError ?? null,
        });
        setAvailableModels([
          ...new Set([
            configuredChatModel,
            evaluationChatModel,
            translationDraftModel,
            runtimeChatModel,
            evaluationRuntimeModel,
            translationDraftRuntimeModel,
            ...loadedModels,
            ...loadedPrompts.map((prompt) => prompt.modelName),
          ].filter((model): model is string => typeof model === 'string' && model.length > 0)),
        ]);
        setPromptConfigLoaded(true);

        const initialModel = configuredChatModel || loadedModels[0] || '';
        setSelectedModel(initialModel);
        const existing = findPromptForModel(initialModel, loadedPrompts);
        if (existing) {
          setEvalPrompt(existing.evaluationPrompt);
          setFallbackPrompt(existing.fallbackPrompt);
        } else {
          setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
          setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        }
      })
      .catch(() => {
        setSelectedModel('');
        setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
        setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        setPromptConfigLoaded(true);
      });
  }, []);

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

  const runRagQualityEval = async () => {
    setRunningQualityEval(true);
    try {
      const response = await fetch('/api/ai/rag-quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 50, persist: true }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không chạy được chấm điểm chất lượng RAG.' });
        return;
      }

      const evaluatedCases = Number(data.data?.evaluatedCases ?? 0);
      const seededCases = Number(data.data?.seededCases ?? 0);
      const latestRunId = data.data?.latestRun?.id;
      setMessage({
        type: evaluatedCases > 0 ? 'success' : 'error',
        text: evaluatedCases > 0
          ? `Đã chấm điểm chất lượng RAG xong: ${evaluatedCases.toLocaleString('vi-VN')} trường hợp, ${seededCases.toLocaleString('vi-VN')} trường hợp khởi tạo${latestRunId ? `, lượt chạy #${latestRunId}` : ''}.`
          : 'Đã chấm điểm chất lượng RAG xong nhưng không có trường hợp nào để chấm. Hãy duyệt bản dịch và bổ sung bộ nhớ đã duyệt, rồi chạy lại chấm điểm chất lượng.',
      });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không chạy được chấm điểm chất lượng RAG.' });
    } finally {
      setRunningQualityEval(false);
    }
  };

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

  const handleSave = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Cần nhập tên mô hình.' });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evalPrompt,
          fallbackPrompt: fallbackPrompt,
        })
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Đã lưu prompt. Quy trình sẽ áp dụng thay đổi ngay.' });
        void refreshPrompts();
        void loadRagHealth({ silent: true });
      } else {
        setMessage({ type: 'error', text: data.error || 'Không lưu được.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Lỗi mạng.' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 5000);
    }
  };

  const resetToRecommendedPrompt = () => {
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
    setMessage({ type: 'success', text: `Đã nạp bản đề xuất ${PROMPT_RECOMMENDED_VERSION}. Bấm Lưu cấu hình để áp dụng cho mô hình này.` });
  };

  const applyBalancedToneStyle = () => {
    setFallbackPrompt((current) => applyPromptToneStyle(current, 'balanced'));
    setMessage({ type: 'success', text: `Đã thêm giọng văn ${PROMPT_TONE_STYLES.balanced.label}. Bấm Lưu cấu hình để áp dụng cho mô hình này.` });
  };

  const applyRecommendedPromptVersion = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Cần nhập tên mô hình trước khi áp dụng prompt đề xuất.' });
      return;
    }

    setSaving(true);
    try {
      const evaluationPromptToSave = evalPrompt.trim().length > 0 ? evalPrompt : DEFAULT_EVALUATION_PROMPT;
      const fallbackPromptToSave = upgradeFallbackPromptToRecommendedV41(fallbackPrompt);
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evaluationPromptToSave,
          fallbackPrompt: fallbackPromptToSave,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Không áp dụng được bản đề xuất ${PROMPT_RECOMMENDED_VERSION}.` });
        return;
      }

      setEvalPrompt(evaluationPromptToSave);
      setFallbackPrompt(fallbackPromptToSave);
      await refreshPrompts();
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Đã áp dụng bản đề xuất dự phòng ${PROMPT_RECOMMENDED_VERSION} và giữ nguyên prompt chấm điểm của mô hình này. Điểm hiện có có thể đã cũ; hãy chấm điểm lại trước khi tin vào phương án đề xuất hoặc tự động duyệt.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Không áp dụng được bản đề xuất ${PROMPT_RECOMMENDED_VERSION}.` });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const createRuntimePromptConfigFromAlias = async () => {
    const runtimeModel = runtimeModelInfo.configuredChatModel;
    const aliasPrompt = findPromptForModel(runtimeModel, prompts);
    if (!runtimeModel || !aliasPrompt || aliasPrompt.modelName === runtimeModel) {
      setMessage({ type: 'error', text: 'Không có prompt bí danh nào để sao chép sang mô hình đang chạy.' });
      return;
    }

    setCopyingRuntimePrompt(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: runtimeModel,
          evaluationPrompt: aliasPrompt.evaluationPrompt,
          fallbackPrompt: aliasPrompt.fallbackPrompt,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Không tạo được cấu hình prompt cho ${runtimeModel}.` });
        return;
      }

      const refreshed = await refreshPrompts();
      const refreshedPrompts: PromptTemplate[] = refreshed.success ? (refreshed.data ?? []) : [];
      loadPromptForTargetModel(runtimeModel, refreshedPrompts);
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Đã tạo cấu hình prompt cho ${runtimeModel} từ ${aliasPrompt.modelName}. Prompt lúc chạy giờ khớp chính xác với mô hình.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Không tạo được cấu hình prompt cho ${runtimeModel}.` });
    } finally {
      setCopyingRuntimePrompt(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const loadContextPreview = async () => {
    setPreviewLoading(true);
    try {
      const response = await fetch('/api/ai/context-preview');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không tải được bản xem trước ngữ cảnh.' });
        return;
      }

      setContextPreview(data.data);
    } catch {
      setMessage({ type: 'error', text: 'Không tải được bản xem trước ngữ cảnh.' });
    } finally {
      setPreviewLoading(false);
    }
  };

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

  const openDictionaryResetDialog = (scope: DictionaryResetScope) => {
    setResetConfirmationText('');
    setResetDialogScope(scope);
    setMessage(null);
  };

  const closeDictionaryResetDialog = () => {
    if (resettingDictionary) return;
    setResetDialogScope(null);
    setResetConfirmationText('');
  };

  const resetDictionaryVectorIndex = async (scope: DictionaryResetScope, confirmation: string) => {
    const expectedConfirmation = scope === 'all'
      ? 'RESET_DICTIONARY_VECTOR_INDEX'
      : (dictionaryIndex?.embeddingModel ?? '');
    if (confirmation !== expectedConfirmation) return;

    setResettingDictionary(true);
    setMessage(null);
    try {
      const response = await fetch('/api/dictionary/reference-reindex/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          model: dictionaryIndex?.embeddingModel,
          confirmation,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không đặt lại được dữ liệu vector từ điển.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Đã đặt lại vector từ điển: đã xóa ${Number(data.data?.embeddingsDeleted ?? 0).toLocaleString('vi-VN')} embedding, ${Number(data.data?.failuresDeleted ?? 0).toLocaleString('vi-VN')} lỗi, ${Number(data.data?.runsDeleted ?? 0).toLocaleString('vi-VN')} lượt chạy.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
      setResetDialogScope(null);
      setResetConfirmationText('');
    } catch {
      setMessage({ type: 'error', text: 'Không đặt lại được dữ liệu vector từ điển.' });
    } finally {
      setResettingDictionary(false);
    }
  };

  const tooltipClassName =
    'absolute left-0 top-full z-20 mt-2 hidden w-80 rounded-2xl border border-border bg-white/95 p-4 text-xs font-medium normal-case tracking-normal text-muted-foreground shadow-xl backdrop-blur group-hover:block group-focus-within:block';

  const insertVariable = (variable: string) => {
    const targetField = activeField === 'evaluation' ? evaluationRef.current : fallbackRef.current;
    const currentValue = activeField === 'evaluation' ? evalPrompt : fallbackPrompt;
    const setter = activeField === 'evaluation' ? setEvalPrompt : setFallbackPrompt;

    if (!targetField) {
      setter((current) => `${current}${current.length > 0 ? '\n' : ''}${variable}`);
      return;
    }

    const start = targetField.selectionStart ?? currentValue.length;
    const end = targetField.selectionEnd ?? currentValue.length;
    const nextValue = `${currentValue.slice(0, start)}${variable}${currentValue.slice(end)}`;
    setter(nextValue);

    window.requestAnimationFrame(() => {
      const nextCaret = start + variable.length;
      targetField.focus();
      targetField.setSelectionRange(nextCaret, nextCaret);
    });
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
  const scoreFreshness = preflight?.scoreFreshness ?? null;
  const staleScoreCount = scoreFreshness?.staleCandidateScores ?? 0;
  const scoredCandidateCount = scoreFreshness?.candidateScores ?? 0;
  const scoreFreshnessDetail = staleScoreCount > 0
    ? `${staleScoreCount.toLocaleString('vi-VN')} phương án đã chấm cần chấm lại`
    : `${scoredCandidateCount.toLocaleString('vi-VN')} phương án đã chấm còn mới`;
  const scoreFreshnessDescription = staleScoreCount > 0
    ? 'Điểm được tạo bằng prompt chấm điểm, phiên bản hoặc mô hình cũ hơn. Việc này không ảnh hưởng vector từ điển/RAG, nhưng hãy chấm điểm lại phương án trước khi tin vào phương án đề xuất hoặc tự động duyệt.'
    : 'Điểm khớp với prompt chấm điểm, phiên bản bộ chấm và mô hình chat hiện tại.';
  const ragQuality = preflight?.ragQuality ?? null;
  const ragQualityEvalActionText = ragQuality
    ? ragQuality.evaluationCases.total > 0
      ? 'Chạy các chỉ số chất lượng bằng chứng có giới hạn và lưu lượt chấm/trace mới nhất cho Tình trạng RAG.'
      : 'Hãy duyệt bản dịch và bổ sung bộ nhớ đã duyệt, rồi chạy chấm điểm chất lượng.'
    : 'Chạy Kiểm tra trước để tải trạng thái chất lượng RAG.';
  const memoryTrustState = preflight?.memoryTrustState ?? 'bootstrap';
  const memoryTrustReasons = preflight?.memoryTrustReasons ?? [];
  const recommendedNextActions = preflight?.recommendedNextActions ?? [];
  const latestRagMetrics = ragQuality?.latestMetrics?.metrics ?? null;
  const recallAtSelected = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'recallAtSelected') : null;
  const approvedEvidenceCoverage = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'approvedEvidenceCoverage') : null;
  const warningRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'warningRate') : null;
  const qualityWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'qualityWarningRate') ?? warningRate
    : null;
  const operationalWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'operationalWarningRate') ?? getMetricNumber(latestRagMetrics, 'rerankFallbackRate')
    : null;
  const rerankFallbackRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'rerankFallbackRate') : null;
  const ollamaBusyWarning = preflight?.warnings?.find((warning) =>
    warning.startsWith('Ollama busy due to AI Tasks')
  );
  const preflightItems: PreflightChecklistItem[] = preflight
    ? [
        {
          label: 'Embedding Ollama',
          ok: preflight.ollama.ok,
          detail: preflight.ollama.ok
            ? `${preflight.ollama.embeddingModel} sẵn sàng${
                preflight.ollama.observedEmbeddingDimensions
                  ? ` (${preflight.ollama.observedEmbeddingDimensions.toLocaleString('vi-VN')}d)`
                  : ''
              }${preflight.ollama.embeddingSmokeTest === false ? (ollamaBusyWarning ? ', bỏ qua kiểm tra nhanh vì Tác vụ AI đang bận' : ', kiểm tra nhanh thất bại') : ''}`
            : preflight.ollama.error ?? 'Mô hình embedding chưa sẵn sàng',
          description: preflight.ollama.expectedEmbeddingDimensions
            ? `Số chiều vector mong đợi: ${preflight.ollama.expectedEmbeddingDimensions.toLocaleString('vi-VN')}.`
            : undefined,
        },
        {
          label: 'Worker từ điển Docker',
          ok: preflight.dictionaryWorker.ok,
          detail: preflight.dictionaryWorker.ok
            ? `Tín hiệu gần nhất: ${formatAge(preflight.dictionaryWorker.ageMs)}`
            : preflight.dictionaryWorker.error ?? 'Không có tín hiệu từ worker',
        },
        {
          label: 'Hàng đợi từ điển rảnh',
          ok:
            Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            ) +
              preflight.dictionaryQueue.queueHealth.waiting +
              (preflight.dictionaryQueue.queueHealth.delayed ?? 0) ===
            0,
          detail:
            `${Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            )} đang chạy gây chặn, ` +
            `${(preflight.dictionaryQueue.queueHealth.waiting + (preflight.dictionaryQueue.queueHealth.delayed ?? 0)).toLocaleString('vi-VN')} đang chờ` +
            `${preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ? `, ${preflight.dictionaryIndexRuns.resetAvailability.staleActiveJobs.toLocaleString('vi-VN')} bản ghi dừng đã cũ` : ''}`,
          description: preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs
            ? 'Các dòng BullMQ đang chạy đã được yêu cầu dừng mà không có lượt chạy lưu bền hiện tại sẽ bị bỏ qua khi Tiếp tục/Lập chỉ mục lại.'
            : undefined,
        },
        {
          label: 'Bảng thuật ngữ',
          ok: preflight.glossary.totalEntries > 0,
          detail:
            `${preflight.glossary.totalEntries.toLocaleString('vi-VN')} thuật ngữ, ${preflight.glossary.lockedEntries.toLocaleString('vi-VN')} bị khóa` +
            `${preflight.glossary.excludedEntries ? `, ${preflight.glossary.excludedEntries.toLocaleString('vi-VN')} bị loại trừ` : ''}`,
          description: preflight.glossary.recentExcludedTerms?.length
            ? `Thuật ngữ bị loại trừ vẫn được lưu lại nhưng không bao giờ được áp dụng. Mới loại trừ gần đây: ${preflight.glossary.recentExcludedTerms.join(', ')}.`
            : undefined,
        },
        {
          label: 'Bộ nhớ đã duyệt',
          ok: preflight.semanticMemory.semanticMemoryRows > 0 || preflight.semanticMemory.approvedTranslations === 0,
          detail: `${preflight.semanticMemory.semanticMemoryRows.toLocaleString('vi-VN')} dòng bộ nhớ, ${preflight.semanticMemory.approvedTranslations.toLocaleString('vi-VN')} chuỗi đã duyệt`,
        },
        {
          label: 'Độ tin cậy bộ nhớ',
          ok: memoryTrustState === 'trusted',
          detail:
            memoryTrustState === 'trusted'
              ? 'Cổng RAG tin cậy đang bật'
              : 'Chế độ khởi động: tự động duyệt theo điểm đang được kiểm tra, cổng bằng chứng nghiêm ngặt chưa bật',
          description:
            memoryTrustState === 'trusted'
              ? 'Tự động duyệt cần bằng chứng mạnh từ bộ nhớ đã duyệt.'
              : memoryTrustReasons[0] ?? 'Chất lượng bằng chứng, độ phủ bộ nhớ đã duyệt hoặc chỉ số chất lượng đã lưu vẫn cần xem lại.',
        },
        {
          label: 'Độ mới của điểm',
          ok: staleScoreCount === 0,
          detail: scoreFreshnessDetail,
          description: scoreFreshnessDescription,
        },
        {
          label: 'Chất lượng RAG',
          ok: (ragQuality?.evaluationCases.total ?? 0) > 0,
          detail: ragQuality
            ? ragQuality.latestMetrics
              ? `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString('vi-VN')} trace | ${ragQuality.evaluationCases.total.toLocaleString('vi-VN')} trường hợp chấm | lượt chạy mới nhất #${ragQuality.latestMetrics.runId}`
              : `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString('vi-VN')} trace | ${ragQuality.evaluationCases.total.toLocaleString('vi-VN')} trường hợp chấm | chưa có lượt chấm được lưu`
            : 'Không có số liệu chất lượng RAG',
          description: ragQuality
            ? ragQuality.latestMetrics
              ? `Đã lưu chỉ số lúc ${new Date(ragQuality.latestMetrics.createdAt).toLocaleString('vi-VN')}. Cảnh báo chất lượng ${formatMetricPercent(qualityWarningRate)}, cảnh báo vận hành ${formatMetricPercent(operationalWarningRate)}, rerank dự phòng ${formatMetricPercent(rerankFallbackRate)}.`
              : `Chưa có trường hợp/lượt chấm, cần xử lý. Rerank: ${ragQuality.rerank.strategy}, giới hạn thời gian ${ragQuality.rerank.timeoutMs.toLocaleString('vi-VN')}ms.`
            : undefined,
        },
      ]
    : [];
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
  const resetRequiredPhrase = resetDialogScope === 'all'
    ? 'RESET_DICTIONARY_VECTOR_INDEX'
    : (dictionaryIndex?.embeddingModel ?? '');
  const resetConfirmationMatches = Boolean(resetDialogScope && resetConfirmationText.trim() === resetRequiredPhrase);
  const resetDialogCopy = resetDialogScope === 'all'
    ? {
        title: 'Đặt lại toàn bộ vector từ điển',
        eyebrow: 'Xóa dữ liệu vector, không xóa các dòng từ điển gốc',
        description:
          'Dùng khi lược đồ embedding, phiên bản bộ làm sạch hoặc trạng thái hàng đợi/lượt chạy cần dựng lại sạch từ đầu.',
        confirmLabel: 'Đặt lại toàn bộ',
        scopeRows: [
          'Xóa mọi embedding tham khảo của từ điển.',
          'Xóa các lượt lập chỉ mục lại đã lưu và bản ghi lỗi theo từng nguồn.',
          'Dọn các tác vụ lập chỉ mục lại từ điển đang chờ, bị hoãn, đã hoàn tất và thất bại.',
          'Giữ nguyên các dòng từ điển gốc đã nhập và dữ liệu bản dịch.',
        ],
      }
    : {
        title: 'Đặt lại mô hình embedding hiện tại',
        eyebrow: dictionaryIndex?.embeddingModel ?? 'Mô hình hiện tại',
        description:
          'Dùng khi chỉ cần dựng lại kết quả của mô hình embedding hiện tại mà vẫn giữ nguyên lịch sử lượt chạy.',
        confirmLabel: 'Đặt lại mô hình',
        scopeRows: [
          `Xóa embedding của ${dictionaryIndex?.embeddingModel ?? 'mô hình đã chọn'}.`,
          'Xóa bản ghi lỗi của mô hình embedding đó.',
          'Giữ nguyên các lượt lập chỉ mục lại đã lưu và lịch sử hàng đợi.',
          'Giữ nguyên các dòng từ điển gốc đã nhập và dữ liệu bản dịch.',
        ],
      };
  const resetDialogBlocked = Boolean(dictionaryResetAvailability && !dictionaryResetAvailability.canReset);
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
  const promptDiagnostics = promptConfigLoaded
    ? buildPromptQualityDiagnostics({
        evaluationPrompt: evalPrompt,
        fallbackPrompt,
      })
    : null;
  const promptHealthPass = Boolean(
    promptDiagnostics &&
      promptDiagnostics.evaluation.missingCount === 0 &&
      promptDiagnostics.fallback.missingCount === 0
  );
  const promptIsCustomSafe = Boolean(
    promptHealthPass && promptDiagnostics?.recommendedDiff.differsFromRecommended
  );
  const runtimePromptConfig = prompts.find((prompt) => prompt.modelName === runtimeModelInfo.configuredChatModel) ?? null;
  const runtimePromptAlias = runtimePromptConfig ? null : findPromptForModel(runtimeModelInfo.configuredChatModel, prompts);
  const selectedPromptConfig = prompts.find((prompt) => prompt.modelName === selectedModel) ?? null;
  const selectedPromptAlias = selectedPromptConfig ? null : findPromptForModel(selectedModel, prompts);
  const translateGemmaInstalled = availableModels.some((model) => model.toLowerCase().startsWith('translategemma'));
  const draftUsesTranslateGemma = runtimeModelInfo.translationDraftModel.toLowerCase().startsWith('translategemma');
  const activeChatProviderLabel = formatChatProviderName(runtimeModelInfo.activeChatProvider);
  const chatProviderOrderText = formatChatProviderOrder(runtimeModelInfo.chatProviderOrder);
  const modelRoleCards = [
    {
      label: 'Mô hình chat đang chạy',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.runtimeChatModel,
      detail: `Thứ tự nhà cung cấp: ${chatProviderOrderText}. Khóa tra cứu prompt vẫn là ${runtimeModelInfo.configuredChatModel}.`,
      tone: 'blue' as const,
    },
    {
      label: 'Chấm điểm',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.evaluationRuntimeModel,
      detail: `Mô hình chấm điểm chất lượng. Khóa prompt chấm điểm/dự phòng: ${runtimeModelInfo.evaluationChatModel}.`,
      tone: 'emerald' as const,
    },
    {
      label: 'Bản nháp mặc định',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.translationDraftRuntimeModel,
      detail: draftUsesTranslateGemma
        ? `Bản nháp dịch bằng AI dùng cấu hình ${runtimeModelInfo.translationDraftProfile}. Khóa prompt bản nháp: ${runtimeModelInfo.translationDraftModel}.`
        : `Bản nháp dịch bằng AI dùng luồng prompt RAG thông thường. Khóa prompt bản nháp/dự phòng: ${runtimeModelInfo.translationDraftModel}.`,
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
    {
      label: 'Ollama dự phòng/RAG',
      provider: runtimeModelInfo.ollamaReachable ? 'Ollama sẵn sàng' : 'Ollama có cảnh báo',
      model: runtimeModelInfo.ollamaChatModel,
      detail: runtimeModelInfo.ollamaReachable
        ? 'Chat dự phòng cục bộ và khóa lưu prompt. Embedding/rerank của RAG vẫn chạy trên Ollama.'
        : `Không truy cập được tag dự phòng/RAG cục bộ từ route này${runtimeModelInfo.ollamaError ? `: ${runtimeModelInfo.ollamaError}` : '.'}`,
      tone: runtimeModelInfo.ollamaReachable ? 'slate' as const : 'amber' as const,
    },
    {
      label: 'TranslateGemma',
      provider: draftUsesTranslateGemma ? 'Nhà cung cấp bản nháp' : 'Tùy chọn',
      model: translateGemmaInstalled ? 'translategemma:12b' : 'chưa cài',
      detail: draftUsesTranslateGemma
        ? 'Đang bật làm bộ tạo bản nháp mặc định.'
        : 'Đã cài/sẵn có, chỉ dùng làm bộ tạo phương án khi bật thủ công.',
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
  ];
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
      {resetDialogScope ? (
        <WorkspaceConfirmDialog
          isOpen
          title={resetDialogCopy.title}
          description={resetDialogCopy.description}
          confirmLabel={resetDialogCopy.confirmLabel}
          confirming={resettingDictionary}
          confirmDisabled={resetDialogBlocked || !resetConfirmationMatches}
          error={message?.type === 'error' ? message.text : null}
          tone={resetDialogScope === 'all' ? 'danger' : 'warning'}
          onCancel={closeDictionaryResetDialog}
          onConfirm={() => void resetDictionaryVectorIndex(resetDialogScope, resetConfirmationText.trim())}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Embedding</div>
                <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryIndex?.embeddingRows ?? 0).toLocaleString('vi-VN')}</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Lỗi</div>
                <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryFailureSummary?.totalFailures ?? 0).toLocaleString('vi-VN')}</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Hàng đợi</div>
                <div className="mt-1 text-lg font-black text-foreground">
                  {Number(dictionaryResetAvailability?.activeJobs ?? 0).toLocaleString('vi-VN')} đang chạy / {Number(dictionaryResetAvailability?.queuedJobs ?? 0).toLocaleString('vi-VN')} đang chờ
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
              <div className="text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">{resetDialogCopy.eyebrow}</div>
              <div className="mt-3 grid gap-2 text-sm font-semibold leading-6 text-foreground sm:grid-cols-2">
                {resetDialogCopy.scopeRows.map((row) => (
                  <div key={row} className="flex gap-2">
                    <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{row}</span>
                  </div>
                ))}
              </div>
            </div>

            {resetDialogBlocked ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold leading-6 text-amber-900">
                <div className="font-black">Chưa thể đặt lại cho đến khi hàng đợi từ điển rảnh.</div>
                <div className="mt-1 space-y-1 text-xs">
                  {(dictionaryResetAvailability?.blockers ?? []).map((blocker) => (
                    <div key={blocker}>{blocker}</div>
                  ))}
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="dictionary-reset-confirmation" className="text-sm font-black text-foreground">
                Nhập cụm xác nhận này
              </label>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
                <span className="min-w-0 break-all font-mono text-sm font-bold text-foreground">{resetRequiredPhrase}</span>
                <button
                  type="button"
                  onClick={() => {
                    setResetConfirmationText(resetRequiredPhrase);
                    document.getElementById('dictionary-reset-confirmation')?.focus();
                  }}
                  disabled={resettingDictionary || resetDialogBlocked || !resetRequiredPhrase}
                  className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-1 text-xs font-bold text-foreground transition hover:border-ring/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Điền cụm xác nhận
                </button>
              </div>
              <input
                id="dictionary-reset-confirmation"
                value={resetConfirmationText}
                onChange={(event) => setResetConfirmationText(event.target.value)}
                disabled={resettingDictionary || resetDialogBlocked}
                autoComplete="off"
                spellCheck={false}
                className={cn(
                  'mt-3 w-full rounded-xl border bg-background px-4 py-3 font-mono text-sm font-semibold text-foreground outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-60',
                  resetConfirmationText.length > 0 && !resetConfirmationMatches ? 'border-rose-300' : 'border-border'
                )}
                placeholder={resetDialogScope === 'all' ? 'RESET_DICTIONARY_VECTOR_INDEX' : dictionaryIndex?.embeddingModel}
              />
              {resetConfirmationText.length > 0 && !resetConfirmationMatches ? (
                <div className="mt-2 text-xs font-semibold text-rose-700">Cụm xác nhận chưa khớp chính xác.</div>
              ) : null}
            </div>
          </div>
        </WorkspaceConfirmDialog>
      ) : null}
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

        <div className="rounded-2xl border border-border bg-muted/80 p-5">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Biến prompt có thể chèn</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {promptVariables.map((variable) => (
              <button
                key={variable}
                type="button"
                onClick={() => insertVariable(variable)}
                className="inline-flex items-center rounded-full border border-blue-200 bg-card px-3 py-1.5 text-xs font-bold tracking-wide text-blue-700 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:bg-blue-50"
              >
                {variable}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Biến được chèn vào ô văn bản đang chọn, hoặc nối vào cuối prompt đang mở nếu không có con trỏ.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm font-black uppercase tracking-widest text-foreground">
              <Cpu className="h-4 w-4 text-muted-foreground" /> Vai trò mô hình lúc chạy
            </div>
            <p className="text-xs font-semibold leading-5 text-muted-foreground">
              Đây là cài đặt lúc chạy lấy từ biến môi trường/cấu hình. Sửa cấu hình prompt không đổi mô hình hay nhà cung cấp đang dùng.
            </p>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {modelRoleCards.map((role) => (
              <div
                key={role.label}
                className={cn(
                  'rounded-xl border bg-muted/60 p-4',
                  role.tone === 'blue' && 'border-blue-200 bg-blue-50/70',
                  role.tone === 'emerald' && 'border-emerald-200 bg-emerald-50/70',
                  role.tone === 'amber' && 'border-amber-200 bg-amber-50/70'
                )}
              >
                <div className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">{role.label}</div>
                <div className="mt-2 text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">{role.provider}</div>
                <div className="mt-2 break-all font-mono text-sm font-black text-foreground">{role.model}</div>
                <div className="mt-2 text-xs font-semibold leading-5 text-muted-foreground">{role.detail}</div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-bold text-foreground mb-3 uppercase tracking-widest">
            <Cpu className="w-4 h-4 text-muted-foreground" /> Cấu hình prompt đang sửa
          </label>
          <p className="mb-3 text-xs font-semibold leading-5 text-muted-foreground">
            Chọn mô hình có prompt bạn muốn sửa. Đây là nơi lưu prompt, không phải chỗ đổi mô hình lúc chạy.
          </p>
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
            <select
              value={selectedModel}
              onChange={(e) => {
                loadPromptForTargetModel(e.target.value);
              }}
              className="flex-1 rounded-xl border-border shadow-sm focus:border-blue-500 focus:ring-blue-500 text-base p-3.5 font-mono bg-muted font-semibold text-foreground cursor-pointer appearance-none"
              style={{ backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`, backgroundPosition: 'right 0.5rem center', backgroundRepeat: 'no-repeat', backgroundSize: '1.5em 1.5em', paddingRight: '2.5rem' }}
            >
              <option value="" disabled>Chọn mô hình prompt…</option>
              {selectedModel && !availableModels.includes(selectedModel) ? (
                <option value={selectedModel}>{selectedModel}</option>
              ) : null}
              {availableModels.map(model => (
                <option key={model} value={model}>{model}</option>
              ))}
            </select>

            <div className="flex min-w-0 flex-wrap items-center gap-2 xl:max-w-[48%]">
              <span className="mr-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Cấu hình prompt trong DB:</span>
              {prompts.map(p => (
                <button
                  key={p.id}
                  onClick={() => selectModel(p)}
                  className={cn("px-4 py-3 border rounded-xl text-xs font-bold transition-colors shadow-sm text-left",
                    selectedModel === p.modelName ? "bg-secondary text-foreground border-foreground/30" : "bg-card text-muted-foreground hover:bg-muted border-border"
                  )}
                >
                  <span className="font-mono">{p.modelName}</span>
                  {runtimePromptAlias?.modelName === p.modelName ? (
                    <span className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-800">
                      bí danh của {runtimeModelInfo.configuredChatModel}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
          {selectedPromptAlias ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              Đang sửa <span className="font-mono">{selectedModel}</span> bằng bí danh prompt đã lưu{' '}
              <span className="font-mono">{selectedPromptAlias.modelName}</span>. Lúc chạy đã dùng bí danh này.
            </div>
          ) : null}
          {runtimePromptAlias ? (
            <div className="mt-3 flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-900 sm:flex-row sm:items-center sm:justify-between">
              <div>
                Khóa prompt <span className="font-mono">{runtimeModelInfo.configuredChatModel}</span> đang đọc bí danh prompt{' '}
                <span className="font-mono">{runtimePromptAlias.modelName}</span>.
              </div>
              <button
                type="button"
                onClick={() => void createRuntimePromptConfigFromAlias()}
                disabled={copyingRuntimePrompt}
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-blue-300 bg-card px-3 py-1.5 text-xs font-black uppercase tracking-widest text-blue-800 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {copyingRuntimePrompt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Tạo cấu hình riêng cho {runtimeModelInfo.configuredChatModel}
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-muted/70 p-4">
          <button
            type="button"
            onClick={resetToRecommendedPrompt}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-foreground shadow-sm transition hover:bg-muted"
          >
            <RotateCcw className="h-4 w-4" />
            Đặt lại về bản đề xuất {PROMPT_RECOMMENDED_VERSION}
          </button>
          <button
            type="button"
            onClick={() => void applyRecommendedPromptVersion()}
            disabled={saving || !selectedModel}
            className={actionButtonClass('emerald')}
            title={`Lưu bản đề xuất dự phòng ${PROMPT_RECOMMENDED_VERSION} cho mô hình đã chọn và giữ nguyên prompt chấm điểm của nó.`}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Áp dụng bản đề xuất {PROMPT_RECOMMENDED_VERSION}
          </button>
          <button
            type="button"
            onClick={loadContextPreview}
            disabled={previewLoading || ragHealthLoading}
            title={
              ragHealthLoading
                ? 'Kiểm tra trước đang chạy. Chờ xong rồi mới tải bản xem trước ngữ cảnh.'
                : 'Tải bản xem trước mẫu của gói ngữ cảnh AI.'
            }
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:opacity-60"
          >
            <Eye className="h-4 w-4" />
            {previewLoading ? 'Đang tải bản xem trước…' : 'Xem trước ngữ cảnh'}
          </button>
          <span className="text-xs font-medium text-muted-foreground">
            Đặt lại chỉ đổi văn bản trong khung soạn thảo. Prompt đã lưu không bị ghi đè cho đến khi bạn lưu cấu hình.
          </span>
        </div>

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

            <div className="rounded-2xl border border-rose-200/70 bg-rose-500/5 p-4">
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-rose-700">Vùng nguy hiểm</div>
              <div className="mt-1 text-sm font-bold text-foreground">Công cụ đặt lại vector</div>
              <p className="mt-2 text-xs font-medium leading-5 text-muted-foreground">
                Thao tác đặt lại cần xác nhận chính xác và bị chặn khi hàng đợi từ điển đang chạy.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openDictionaryResetDialog('model')}
                  disabled={resettingDictionary || !dictionaryIndex || !dictionaryResetAvailability?.canReset}
                  aria-label="Mở hộp xác nhận đặt lại mô hình embedding hiện tại"
                  title="Xóa vector của mô hình embedding hiện tại sau khi xác nhận chính xác"
                  className={actionButtonClass('orange')}
                >
                  {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Đặt lại mô hình
                </button>
                <button
                  type="button"
                  onClick={() => openDictionaryResetDialog('all')}
                  disabled={resettingDictionary || !dictionaryResetAvailability?.canReset}
                  aria-label="Mở hộp xác nhận đặt lại toàn bộ vector từ điển"
                  title="Xóa toàn bộ bộ đệm vector từ điển, lượt chạy, lỗi và tác vụ lập chỉ mục đang chờ sau khi xác nhận chính xác"
                  className={actionButtonClass('rose')}
                >
                  {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Đặt lại toàn bộ
                </button>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-blue-700">Chất lượng RAG</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  Chỉ số chấm điểm tách riêng khỏi Kiểm tra trước
                </div>
                <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                  {ragQualityEvalActionText}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void runRagQualityEval()}
                disabled={runningQualityEval || Boolean(qualityEvalDisabledReason)}
                aria-label="Chạy chấm điểm chất lượng RAG"
                title={qualityEvalDisabledReason ?? 'Gọi POST /api/ai/rag-quality với giới hạn 50 và lưu lượt chấm cùng các trace.'}
                className={actionButtonClass('blue')}
              >
                {runningQualityEval ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {runningQualityEval ? 'Đang chấm điểm…' : 'Chấm điểm chất lượng'}
              </button>
            </div>
            {qualityEvalDisabledReason ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
                {qualityEvalDisabledReason}
              </div>
            ) : null}
            {preflight ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Độ tin cậy bộ nhớ</div>
                  <div
                    className={cn(
                      'mt-1 text-sm font-black uppercase tracking-[0.12em]',
                      memoryTrustState === 'trusted' ? 'text-emerald-700' : 'text-amber-700'
                    )}
                  >
                    {memoryTrustState}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Bộ nhớ đã duyệt</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    {preflight.semanticMemory.semanticMemoryRows.toLocaleString('vi-VN')} / {preflight.semanticMemory.approvedTranslations.toLocaleString('vi-VN')}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Trường hợp chấm</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    {(ragQuality?.evaluationCases.total ?? 0).toLocaleString('vi-VN')}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Chỉ số mới nhất</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    R {formatMetricPercent(recallAtSelected)} / C {formatMetricPercent(approvedEvidenceCoverage)} / QW {formatMetricPercent(qualityWarningRate)} / OW {formatMetricPercent(operationalWarningRate)}
                  </div>
                </div>
              </div>
            ) : null}
            {memoryTrustState === 'bootstrap' && (memoryTrustReasons.length > 0 || recommendedNextActions.length > 0) ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
                <div className="font-black uppercase tracking-[0.14em]">Mức sẵn sàng khởi động</div>
                {memoryTrustReasons.slice(0, 3).map((reason) => (
                  <div key={reason} className="mt-1">{reason}</div>
                ))}
                {recommendedNextActions.slice(0, 3).map((action) => (
                  <div key={action} className="mt-1 text-amber-800">Tiếp theo: {action}</div>
                ))}
              </div>
            ) : null}
            {ragQuality?.latestMetrics ? (
              <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-800">
                Lượt chạy mới nhất #{ragQuality.latestMetrics.runId}: {ragQuality.latestMetrics.evaluatedCases.toLocaleString('vi-VN')} trường hợp, lưu lúc {new Date(ragQuality.latestMetrics.createdAt).toLocaleString('vi-VN')}.
              </div>
            ) : null}
          </div>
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

        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-indigo-600">Tình trạng prompt</div>
              <h2 className="mt-1 text-lg font-black text-foreground">
                {promptConfigLoaded && promptDiagnostics
                  ? `Danh sách kiểm tra an toàn của bản đề xuất ${promptDiagnostics.recommendedVersion}`
                  : 'Đang kiểm tra tình trạng prompt…'}
              </h2>
              <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                Các mục này kiểm tra khái niệm an toàn của bộ chấm và đầu vào ngữ cảnh dự phòng. Prompt tùy chỉnh vẫn có thể an toàn dù khác văn bản đề xuất.
              </p>
            </div>
            <span className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em]',
              !promptConfigLoaded
                ? 'border-blue-200 bg-blue-50 text-blue-700'
                : promptHealthPass
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            )}>
              {!promptConfigLoaded ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : promptHealthPass ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5" />
              )}
              {!promptConfigLoaded
                ? 'Đang kiểm tra'
                : promptIsCustomSafe
                  ? 'Tùy chỉnh, an toàn'
                  : promptHealthPass
                    ? 'Prompt đạt'
                    : 'Prompt có cảnh báo'}
            </span>
          </div>

          {promptConfigLoaded && promptDiagnostics ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Khái niệm an toàn khi chấm điểm</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {promptDiagnostics.evaluation.requiredConcepts.map((item) => (
                    <span
                      key={item.key}
                      title={item.detail}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] font-black',
                        item.ok
                          ? 'border-emerald-200 bg-background text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      )}
                    >
                      {item.ok ? 'Đạt' : 'Thiếu'} | {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Đầu vào dự phòng</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {promptDiagnostics.fallback.requiredPlaceholders.map((item) => (
                    <span
                      key={item.key}
                      title={item.detail}
                      className={cn(
                        'rounded-full border px-2.5 py-1 font-mono text-[11px] font-black',
                        item.ok
                          ? 'border-emerald-200 bg-background text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      )}
                    >
                      {item.ok ? 'Đạt' : 'Thiếu'} {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Dấu vân tay prompt đang dùng</div>
                <div className="mt-2 space-y-1 text-xs font-semibold leading-5 text-muted-foreground">
                  <div>
                    Phiên bản:{' '}
                    <span className="font-mono font-black text-foreground">
                      {scoreFreshness?.evaluationVersion ?? 'Chạy Kiểm tra trước'}
                    </span>
                  </div>
                  <div>
                    Hash:{' '}
                    <span className="font-mono font-black text-foreground">
                      {scoreFreshness?.promptHash ? scoreFreshness.promptHash.slice(0, 12) : 'Chạy Kiểm tra trước'}
                    </span>
                  </div>
                  <div>
                    Độ mới của điểm:{' '}
                    <span className={cn('font-black', staleScoreCount > 0 ? 'text-amber-700' : 'text-emerald-700')}>
                      {scoreFreshnessDetail}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
              Đang kiểm tra tình trạng prompt. Cảnh báo thiếu khái niệm sẽ ẩn cho đến khi cấu hình prompt đang dùng tải xong.
            </div>
          )}

          {promptDiagnostics?.warnings.length ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {promptDiagnostics.warnings.slice(0, 4).map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
            </div>
          ) : null}
          {promptIsCustomSafe ? (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold leading-5 text-emerald-800">
              Mô hình này dùng prompt tùy chỉnh, nhưng đã có đủ mọi khái niệm an toàn và đầu vào dự phòng bắt buộc.
            </div>
          ) : null}

          {promptDiagnostics ? (
            <details className="mt-3 rounded-xl border border-border bg-muted/20 px-4 py-3">
              <summary className="cursor-pointer text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                Xem trước khác biệt so với prompt đề xuất
              </summary>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <PromptDiffCard label="Prompt chấm điểm" diff={promptDiagnostics.recommendedDiff.evaluation} />
                <PromptDiffCard label="Prompt dịch dự phòng" diff={promptDiagnostics.recommendedDiff.fallback} />
              </div>
            </details>
          ) : null}
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-indigo-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Prompt chấm điểm
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Thông tin prompt chấm điểm"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-500">Chấm điểm</div>
                  <div className="mt-2 leading-relaxed">
                    Dùng để chấm điểm và chọn bản dịch tốt nhất trong các phương án đã có.
                  </div>
                </div>
              </div>
            </div>
            <textarea
              ref={evaluationRef}
              rows={16}
              value={evalPrompt}
              onChange={(e) => setEvalPrompt(e.target.value)}
              onFocus={() => setActiveField('evaluation')}
              className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-emerald-800 shadow-inner resize-none focus:border-indigo-500 focus:ring-indigo-500"
              spellCheck={false}
            />
          </div>

          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-emerald-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Prompt dịch dự phòng
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Thông tin prompt dịch dự phòng"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-500">Dịch mới</div>
                  <div className="mt-2 leading-relaxed">
                    Dùng để tạo bản dịch mới khi chưa có phương án phù hợp.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={applyBalancedToneStyle}
                title="Thêm hoặc làm mới phần giọng văn trung tính, thân thiện trong prompt này"
                className="ml-auto inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
              >
                Giọng văn {PROMPT_TONE_STYLES.balanced.label}
              </button>
            </div>
            <textarea
              ref={fallbackRef}
              rows={16}
              value={fallbackPrompt}
              onChange={(e) => setFallbackPrompt(e.target.value)}
              onFocus={() => setActiveField('fallback')}
              className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-blue-800 shadow-inner resize-none focus:border-emerald-500 focus:ring-emerald-500"
              spellCheck={false}
            />
          </div>
        </div>

        {contextPreview?.contextPack && (
          <section className="rounded-2xl border border-border bg-muted/60 p-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Xem trước gói ngữ cảnh AI</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  #{contextPreview.translation?.id} {contextPreview.translation?.instanceId}
                </div>
              </div>
              <span className="rounded-full border border-border bg-card px-3 py-1 text-xs font-bold text-muted-foreground">
                {contextPreview.translation?.dlcTag ?? 'BASE_GAME'}
              </span>
            </div>
            <div className="mt-4 rounded-xl border border-blue-500/20 bg-blue-500/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-[0.16em] text-blue-700">Bằng chứng RAG được chọn</div>
                  <div className="mt-1 text-xs font-semibold text-blue-900">
                    {contextPreview.contextPack.retrievalTrace?.retrievalVersion ?? 'sims4-rag-v1'} |{' '}
                    {contextPreview.contextPack.retrievalTrace?.latencyMs?.toLocaleString('vi-VN') ?? '0'}ms |{' '}
                    {contextPreview.contextPack.rerankUsed || contextPreview.contextPack.retrievalTrace?.rerank?.used ? 'Có dùng LLM rerank' : 'Kết hợp lai'}
                  </div>
                </div>
                {contextPreview.contextPack.evidenceWarnings?.length ? (
                  <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-800">
                    {contextPreview.contextPack.evidenceWarnings.length} cảnh báo
                  </span>
                ) : (
                  <span className="rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-emerald-800">
                    Bằng chứng sạch
                  </span>
                )}
              </div>
              {contextPreview.contextPack.selectedEvidence?.length ? (
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {contextPreview.contextPack.selectedEvidence.slice(0, 6).map((item) => (
                    <div key={item.id} className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-black uppercase tracking-[0.12em] text-muted-foreground">
                        <span>{item.kind} / {item.trustLevel}</span>
                        {typeof item.fusionScore === 'number' ? <span>{Math.round(item.fusionScore * 100)}%</span> : null}
                      </div>
                      <div className="mt-1 text-xs font-bold text-foreground">{item.sourceLabel}</div>
                      <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {item.vietnameseText ?? item.referenceText}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-dashed border-border bg-background px-3 py-2 text-xs text-muted-foreground">
                  Không có bằng chứng có cấu trúc nào được chọn cho bản xem trước này.
                </div>
              )}
              {contextPreview.contextPack.evidenceWarnings?.length ? (
                <div className="mt-3 text-xs font-semibold text-amber-800">
                  Cảnh báo: {contextPreview.contextPack.evidenceWarnings.join(', ')}
                </div>
              ) : null}
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
              {[
                ['Siêu dữ liệu nguồn', contextPreview.contextPack.sourceMeta],
                ['Quy tắc định dạng', contextPreview.contextPack.formatRules],
                ['Bảng thuật ngữ', contextPreview.contextPack.glossaryText],
                ['Bộ nhớ đã duyệt', contextPreview.contextPack.approvedMemory],
                ['Tham khảo khớp chính xác từ ngôn ngữ khác', contextPreview.contextPack.crossLocaleExactReferences],
                ['Ngữ cảnh từ điển ngữ nghĩa', contextPreview.contextPack.dictionaryContext],
                ['Bộ nhớ phương án', contextPreview.contextPack.candidateMemory],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border border-border bg-background p-3">
                  <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
                  <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-foreground">{value}</pre>
                </div>
              ))}
            </div>
          </section>
        )}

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
