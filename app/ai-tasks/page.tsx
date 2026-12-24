'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  Clock3,
  Clipboard,
  Code2,
  Database,
  ExternalLink,
  Eye,
  FileJson,
  Info,
  Layers,
  Loader2,
  PauseCircle,
  RefreshCcw,
  RotateCcw,
  Search,
  TimerReset,
  X,
  XCircle,
} from 'lucide-react';
import { ModalDialog } from '@/components/admin/ModalDialog';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { cn } from '@/lib/utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';

type OpsJobKind =
  | 'evaluation'
  | 'batch_translate'
  | 'bulk_ai'
  | 'single_ai_generation'
  | 'semantic_index'
  | 'dictionary_reference_index'
  | 'knowledge_sync';
type JobTab = 'all' | 'active' | 'queued' | 'completed' | 'stopped' | 'failed';

type OpsJobRow = {
  id: string;
  queueName: string;
  kind: OpsJobKind;
  name: string;
  status: string;
  attemptsMade: number;
  progress: unknown;
  data: unknown;
  failedReason: string | null;
  createdAt: string | null;
  processedAt: string | null;
  finishedAt: string | null;
  translationIds?: number[];
  suggestionId?: number | null;
  ageMs?: number | null;
  durationMs?: number | null;
  isLongRunning?: boolean;
  isStaleActive?: boolean;
  staleReason?: string | null;
  previousAttemptError?: string | null;
  cancelRequested?: boolean;
  cancelRequest?: {
    jobId: string;
    queueName: string;
    reason: string;
    requestedAt: string;
  } | null;
  canCancel?: boolean;
  canRequestStop?: boolean;
  dictionaryReindexRunId?: string | null;
  canStopDictionaryReindexRun?: boolean;
  canRetry?: boolean;
};

type DetailTab = 'summary' | 'scores' | 'rag' | 'raw';

type OpsJobTranslationDetail = {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  dlcTag: string | null;
  categoryTag: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: string;
  confidenceScore: number | null;
  evaluationReason: string | null;
  evaluatedAt: string | null;
  candidateScores: unknown[];
};

type OpsJobOptionDetail = {
  optionKey: string;
  kind: 'suggestion' | 'history';
  source: string;
  sourceLabel: string;
  suggestedText: string;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: 'excellent' | 'usable' | 'weak' | 'bad';
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
  riskFlags?: string[];
  languageStatus?: string;
  formatStatus?: string;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
};

type OpsJobScoreDetail = {
  optionKey: string | null;
  kind: 'suggestion' | 'history' | null;
  source: string | null;
  sourceLabel: string | null;
  text: string;
  scoreStatus?: 'scored' | 'not_scored';
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score: number;
  scorePercent: number | null;
  absoluteScore: number | null;
  relativeRank: number | null;
  qualityVerdict?: 'excellent' | 'usable' | 'weak' | 'bad';
  rank: number;
  reasoning: string;
  rubric: unknown;
  riskFlags?: string[];
  groundingWarnings?: string[];
  languageStatus?: string;
  formatStatus?: string;
  isRecommended: boolean;
  autoApproveEligible: boolean;
  autoApproveBlockedReason: string | null;
  contextCompleteness?: 'complete' | 'degraded_safe' | 'degraded_review_required';
  contextProfile?: 'compact_label' | 'normal_ui' | 'long_marketing_or_tagged';
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: 'llm_stream_error' | 'llm_timeout' | 'parse_error' | 'row_timeout';
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  evidenceWarnings?: string[];
  sourceCacheStats?: Record<string, {
    cacheHit?: boolean;
    latencyMs?: number;
    sourceTier?: string;
  }>;
};

function isOpsScoreNotScored(score: OpsJobScoreDetail): boolean {
  if (score.isNotScored || score.scoreStatus === 'not_scored') return true;
  const rawScore =
    typeof score.absoluteScore === 'number'
      ? score.absoluteScore
      : typeof score.scorePercent === 'number'
        ? score.scorePercent
        : score.score * 10;
  return Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore <= 1;
}

function formatNotScoredCategory(category: OpsJobScoreDetail['notScoredReasonCategory']): string {
  if (category === 'llm_stream_error') return 'Chưa chấm điểm: lỗi luồng LLM';
  if (category === 'llm_timeout') return 'Chưa chấm điểm: LLM quá thời gian';
  if (category === 'parse_error') return 'Chưa chấm điểm: lỗi phân tích kết quả';
  if (category === 'row_timeout') return 'Chưa chấm điểm: dòng quá thời gian';
  return 'Chưa chấm điểm';
}

function formatOpsScoreLabel(score: OpsJobScoreDetail): string {
  return isOpsScoreNotScored(score)
    ? 'Chưa chấm điểm'
    : `Điểm AI ${score.absoluteScore ?? score.scorePercent ?? score.score * 10}/100`;
}

type EvaluationApprovalResult = {
  translationId: number;
  recommendedOptionKey: string | null;
  autoApprovedOptionKey: string | null;
  approvalStatus: 'approved' | 'blocked' | 'skipped';
  blockedReason: string | null;
  timing?: EvaluationRowTimingReport;
};

type EvaluationRowTimingReport = {
  translationId: number;
  durationMs?: number;
  contextBuildMs?: number;
  ragOnlyMs?: number;
  approvedMemoryMs?: number;
  dictionaryVectorMs?: number;
  rerankMs?: number;
  gameKnowledgeMs?: number;
  llmEvalMs?: number;
  retryMs?: number;
  fallbackReason?: string | null;
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  thinkingEnabled?: boolean;
  pronounAdvisoryUsed?: boolean;
  llmScoredOptionCount?: number;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  approvedMemoryCircuitOpen?: boolean;
  timedOutSources?: string[];
  skippedOptionalSources?: string[];
};

type EvaluationApprovalSummary = {
  approved: number;
  blocked: number;
  skipped: number;
};

type EvaluationSummaryDisplay = {
  progressText: string;
  approvedLabel: string;
  blockedLabel: string;
  skippedLabel: string;
  skippedTone: 'neutral' | 'scored';
};

type RagSourceCircuitSummary = {
  threshold: number | null;
  thresholds: Record<string, number>;
  timeoutCounts: Record<string, number>;
  openSources: string[];
  lastWarnings: Record<string, string>;
};

type OpsJobDetail = {
  job: OpsJobRow & {
    returnValue: unknown;
    stacktrace: string[];
  };
  translation: OpsJobTranslationDetail | null;
  batchTranslations: Array<{
    translationId: number;
    workspaceHref: string;
    translation: OpsJobTranslationDetail | null;
    options: OpsJobOptionDetail[];
    scores: OpsJobScoreDetail[];
    generatedText: string | null;
    validationWarnings: string[];
  }>;
  options: OpsJobOptionDetail[];
  scores: OpsJobScoreDetail[];
  rag: {
    contextPack: unknown | null;
    dictionaryIndex: {
      dictionaryRows: number;
      embeddingRows: number;
      indexedSources: number;
      missingSources: number;
      coveragePercent: number;
      embeddingModel: string;
      isVectorReady: boolean;
    } | null;
    dictionaryOperations?: {
      effectiveProgress?: {
        pendingSources: number;
        processedEffective: number;
        effectiveProcessedPercent: number;
      };
    } | null;
  };
  debugBundle: unknown;
};

type OpsJobDetailResponse = {
  success: boolean;
  data?: OpsJobDetail;
  error?: { message?: string };
};

type OpsJobsResponse = {
  success: boolean;
  data?: {
    jobs: OpsJobRow[];
    total: number;
    limit: number;
    longRunningWarningMs?: number;
    queueHealth: {
      active: number;
      waiting: number;
      failed: number;
      completed: number;
    };
  };
  error?: { message?: string };
};

type QueueCancelResponse = {
  success: boolean;
  data?: {
    cancelledQueuedCount?: number;
    cancelledCount: number;
    activeUntouchedCount?: number;
    failedSuggestionCount?: number;
  };
  error?: { message?: string };
};

type ClearJobsResponse = {
  success: boolean;
  data?: {
    totalRemoved: number;
    limitPerQueueStatus: number;
  };
  error?: { message?: string };
};

type RagHealthStatus = 'ok' | 'degraded' | 'timeout' | 'skipped_busy' | 'unknown';
type ChatProviderSetting = '9router' | 'openmodel' | 'ollama';

type RagHealthSourceStats = {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  timeoutCount: number;
  skippedCount: number;
};

type RagOllamaHealthReport = {
  checkedAt: string;
  blockers?: string[];
  warnings?: string[];
  ollama: {
    ok: boolean;
    baseUrl: string;
    embeddingModel: string;
    expectedEmbeddingDimensions: number;
    observedEmbeddingDimensions: number | null;
    modelExists: boolean;
    embeddingSmokeTest: boolean;
    latencyMs: number | null;
    error: string | null;
    ragSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
  };
  ollamaChat?: {
    ok: boolean;
    status: RagHealthStatus;
    baseUrl: string;
    providerOrder?: Array<ChatProviderSetting | string>;
    activeProvider?: ChatProviderSetting | null;
    chatModel: string;
    generalChatModel?: string;
    evaluationChatModel?: string;
    usesDedicatedEvaluationModel?: boolean;
    modelExists: boolean;
    chatSmokeTest: boolean;
    latencyMs: number | null;
    skippedReason: string | null;
    error: string | null;
    localChatSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
    openModel?: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots?: {
        active: number;
        waiting: number;
        maxConcurrent: number;
        requestsPerMinute?: number;
        windowSeconds?: number;
      };
    };
    nineRouter?: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots?: {
        active: number;
        waiting: number;
        maxConcurrent: number;
        requestsPerMinute?: number;
        windowSeconds?: number;
      };
    };
    loadedModelStatus?: 'loaded' | 'not_loaded' | 'unknown';
  };
  ragQuality?: {
    rerank: {
      enabled: boolean;
      strategy: string;
      timeoutMs: number;
      modelName: string;
    };
  };
  evaluationDiagnostics?: {
    recentJobCount: number;
    queueHealth: {
      active: number;
      waiting: number;
      failed: number;
      completed: number;
    };
    localChatSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
    evaluationQueue?: {
      active: number;
      waiting: number;
    };
    timeoutCounts: Record<string, number>;
    timeoutSourceLeader?: { source: string; count: number } | null;
    openCircuitCounts: Record<string, number>;
    fallbackRows: number;
    rowTimeoutRows: number;
    qualityFallbackRows?: number;
    latencyFallbackRows?: number;
    approvedMemorySkippedRows?: number;
    sourceLatency: Record<string, RagHealthSourceStats>;
    slowestRows: Array<{
      translationId: number;
      jobId: string;
      status: string;
      durationMs: number;
      evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
      thinkingEnabled?: boolean;
      fallbackReason: string | null;
      qualityFallbackReason?: string | null;
      timedOutSources: string[];
      skippedOptionalSources: string[];
    }>;
  };
  retrievalTraceDiagnostics?: {
    traceCount: number;
    latestAt: string | null;
    timeoutCounts: Record<string, number>;
    skippedCounts: Record<string, number>;
    sourceLatency: Record<string, RagHealthSourceStats>;
    rerankFallbacks: number;
  };
  cacheDiagnostics?: {
    checkedAt: string;
    sources: Record<string, {
      hits: number;
      misses: number;
      total: number;
      hitRate: number;
      cacheable: boolean;
    }>;
  };
  recommendations?: string[];
};

type RagHealthResponse = {
  success: boolean;
  data?: RagOllamaHealthReport;
  error?: { message?: string };
};

type RagOllamaWarmupResult = {
  warmedAt: string;
  baseUrl: string;
  chat: {
    ok: boolean;
    status: RagHealthStatus;
    chatModel: string;
    generalChatModel: string;
    evaluationChatModel: string;
    usesDedicatedEvaluationModel: boolean;
    modelExists: boolean;
    latencyMs: number | null;
    error: string | null;
  };
  embed: {
    ok: boolean;
    embeddingModel: string;
    modelExists: boolean;
    observedEmbeddingDimensions: number | null;
    latencyMs: number | null;
    error: string | null;
  };
};

type RagOllamaWarmupSnapshot = {
  before: {
    chatLatencyMs: number | null;
    embedLatencyMs: number | null;
  };
  after: RagOllamaWarmupResult;
};

type RagOllamaWarmupResponse = {
  success: boolean;
  data?: RagOllamaWarmupResult;
  error?: { message?: string };
};

type FullTranslateRunStateSummary = {
  runId: string;
  createdAt: string | null;
  updatedAt: string | null;
  selectedCount: number;
  processedCount: number;
  pendingCount: number;
  nextIndex: number;
  windowSize: number | null;
  hasInFlightWindow: boolean;
  approvedCount: number;
  skippedApprovalCount: number;
  failedJobCount: number;
  stopReason: string | null;
  done: boolean;
  canResume: boolean;
  statePath: string;
  reportPath: string;
  jsonReportPath: string;
};

type FullTranslateReportSummary = {
  runId?: string;
  generatedAt?: string;
  selectedCount?: number;
  processedCount?: number;
  pendingFutureCount?: number;
  approvedCount?: number;
  skippedApprovalCount?: number;
  failedJobCount?: number;
  stopReason?: string | null;
  actionCounts?: Record<string, number>;
  manualReviewRows?: unknown[];
};

type FullTranslateStopRequest = {
  runId: string;
  mode: 'after_current_window';
  reason: string;
  requestedAt: string;
  requestedBy: string;
};

type FullTranslateDefaults = {
  limit: number;
  windowSize: number;
  translateChunkSize: number;
  evaluateChunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: 'quality' | 'balanced' | 'latency' | 'deep';
  maxLlmOptions: number;
  deepReviewLimit: number;
};

type FullTranslateStatusSnapshot = {
  liveJob: OpsJobRow | null;
  latestJob: OpsJobRow | null;
  latestState: FullTranslateRunStateSummary | null;
  latestReport: FullTranslateReportSummary | null;
  latestStopRequest: FullTranslateStopRequest | null;
  defaults: FullTranslateDefaults;
};

type FullTranslateStatusResponse = {
  success: boolean;
  message?: string;
  data?: FullTranslateStatusSnapshot;
  error?: { message?: string };
};

type FullTranslateStartResponse = {
  success: boolean;
  message?: string;
  data?: {
    queued: boolean;
    existingJobId?: string;
    jobId: string;
    runId: string | null;
    resumed: boolean;
    status: FullTranslateStatusSnapshot;
  };
  error?: { message?: string };
};

type FullTranslateStopResponse = {
  success: boolean;
  message?: string;
  data?: {
    stopRequested: boolean;
    runId: string | null;
    stopRequest: FullTranslateStopRequest | null;
    status: FullTranslateStatusSnapshot;
  };
  error?: { message?: string };
};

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

function getKindLabel(kind: string): string {
  if (kind === 'evaluation') return 'Chấm điểm phương án';
  if (kind === 'single_ai_generation') return 'Gợi ý AI';
  if (kind === 'batch_translate') return 'Dịch hàng loạt';
  if (kind === 'bulk_ai') return 'AI hàng loạt';
  if (kind === 'semantic_index') return 'Chỉ mục ngữ nghĩa';
  if (kind === 'dictionary_reference_index') return 'Chỉ mục từ điển';
  if (kind === 'knowledge_sync') return 'Đồng bộ tri thức';
  return kind;
}

function getStatusLabel(status: string): string {
  if (status === 'active') return 'Đang chạy';
  if (status === 'waiting') return 'Đang chờ';
  if (status === 'delayed') return 'Bị hoãn';
  if (status === 'completed') return 'Hoàn tất';
  if (status === 'failed') return 'Thất bại';
  if (status === 'paused') return 'Tạm dừng';
  return status || 'Không rõ';
}

function formatDate(value: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleString('vi-VN');
}

function JobRowOpenMenu(props: { translationIds: number[] }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const uniqueIds = useMemo(() => [...new Set(props.translationIds)], [props.translationIds]);
  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);
  const filteredIds = useMemo(() => {
    const normalizedQuery = query.trim();
    const matches = normalizedQuery
      ? uniqueIds.filter((translationId) => String(translationId).includes(normalizedQuery))
      : uniqueIds;
    return matches.slice(0, 50);
  }, [query, uniqueIds]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeMenu, open]);

  if (uniqueIds.length === 0) return null;
  if (uniqueIds.length === 1) {
    return (
      <Link
        href={buildWorkspaceFocusHref({ translationId: uniqueIds[0] })}
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Không gian dịch
      </Link>
    );
  }

  return (
    <div ref={menuRef} className="relative inline-block text-left">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            setOpen(true);
          }
        }}
        className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Mở dòng…
        <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-black text-muted-foreground">
          {uniqueIds.length.toLocaleString('vi-VN')}
        </span>
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-border bg-popover p-3 shadow-xl">
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-muted-foreground">
            <Search className="h-3.5 w-3.5" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm ID bản dịch"
              className="min-w-0 flex-1 bg-transparent py-2 text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>
          <div className="mt-2 max-h-80 space-y-1 overflow-y-auto pr-1">
            {filteredIds.length > 0 ? (
              filteredIds.map((translationId) => (
                <Link
                  key={translationId}
                  href={buildWorkspaceFocusHref({ translationId })}
                  onClick={closeMenu}
                  className="flex min-h-9 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs font-bold text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono">#{translationId}</span>
                  <ExternalLink className="h-3 w-3 text-muted-foreground" />
                </Link>
              ))
            ) : (
              <div className="rounded-lg border border-border bg-muted px-3 py-3 text-xs font-semibold text-muted-foreground">
                Không có ID dòng nào khớp.
              </div>
            )}
          </div>
          {uniqueIds.length > 50 && !query.trim() ? (
            <div className="mt-2 text-[11px] font-semibold text-muted-foreground">
              Đang hiện 50 dòng đầu. Tìm theo ID để thu hẹp lô.
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatDuration(value: number | null | undefined): string {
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

function formatLatency(value: number | null | undefined): string {
  if (!Number.isFinite(value) || value === null || value === undefined || value < 0) return '-';
  if (value < 1000) return `${Math.round(value)}ms`;
  return formatDuration(value);
}

function formatPercent(value: number | null | undefined): string {
  if (!Number.isFinite(value) || value === null || value === undefined || value < 0) return '-';
  return `${Math.round(value * 100)}%`;
}

function getHealthStatusTone(status: RagHealthStatus | null | undefined, ok?: boolean): string {
  if (status === 'ok' || ok) return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800';
  if (status === 'skipped_busy' || status === 'unknown') return 'border-amber-500/25 bg-amber-500/10 text-amber-800';
  if (status === 'timeout' || status === 'degraded' || ok === false) return 'border-rose-500/25 bg-rose-500/10 text-rose-800';
  return 'border-border bg-muted text-muted-foreground';
}

function formatProviderName(provider: string | null | undefined): string {
  if (provider === '9router') return '9Router';
  if (provider === 'openmodel') return 'OpenModel';
  if (provider === 'ollama') return 'Ollama';
  return 'Không rõ';
}

function formatProviderOrder(providers: Array<string | null | undefined> | undefined): string {
  const ordered = (providers ?? []).map(formatProviderName).filter((provider) => provider !== 'Không rõ');
  return ordered.length > 0 ? ordered.join(' -> ') : 'Chưa cấu hình';
}

function getFullTranslateHealthBlocker(health: RagOllamaHealthReport | null): string | null {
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

function getTopCountEntry(record: Record<string, number> | undefined): [string, number] | null {
  const entries = Object.entries(record ?? {}).filter(([, value]) => Number.isFinite(value) && value > 0);
  entries.sort((left, right) => right[1] - left[1]);
  return entries[0] ?? null;
}

function getHighestP95Entry(record: Record<string, RagHealthSourceStats> | undefined): [string, RagHealthSourceStats] | null {
  const entries = Object.entries(record ?? {}).filter(([, value]) => typeof value.p95Ms === 'number');
  entries.sort((left, right) => (right[1].p95Ms ?? 0) - (left[1].p95Ms ?? 0));
  return entries[0] ?? null;
}

function formatSourceName(source: string): string {
  if (source === 'approved_memory') return 'Bộ nhớ đã duyệt';
  if (source === 'dictionary_vector_lexical') return 'Vector từ điển';
  if (source === 'cross_encoder_rerank') return 'Cross-encoder';
  if (source === 'game_knowledge') return 'Tri thức game';
  return source.replace(/_/g, ' ');
}

function readProgressNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const parsed = Number((value as Record<string, unknown>)[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function readApprovalSummary(value: unknown): EvaluationApprovalSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const summary = record.approvalSummary;
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    const summaryRecord = summary as Record<string, unknown>;
    const approved = Number(summaryRecord.approved);
    const blocked = Number(summaryRecord.blocked);
    const skipped = Number(summaryRecord.skipped);
    if ([approved, blocked, skipped].every(Number.isFinite)) {
      return { approved, blocked, skipped };
    }
  }

  const approved = Number(record.approvedCount);
  const blocked = Number(record.blockedCount);
  const skipped = Number(record.skippedCount);
  if ([approved, blocked, skipped].every(Number.isFinite)) {
    return { approved, blocked, skipped };
  }
  return null;
}

function readApprovalResults(value: unknown): EvaluationApprovalResult[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const raw = Array.isArray(record.approvalResults) ? record.approvalResults : [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const itemRecord = item as Record<string, unknown>;
    const translationId = Number(itemRecord.translationId);
    const approvalStatus = itemRecord.approvalStatus;
    if (!Number.isFinite(translationId)) return [];
    if (approvalStatus !== 'approved' && approvalStatus !== 'blocked' && approvalStatus !== 'skipped') return [];
    return [{
      translationId,
      recommendedOptionKey: typeof itemRecord.recommendedOptionKey === 'string' ? itemRecord.recommendedOptionKey : null,
      autoApprovedOptionKey: typeof itemRecord.autoApprovedOptionKey === 'string' ? itemRecord.autoApprovedOptionKey : null,
      approvalStatus,
      blockedReason: typeof itemRecord.blockedReason === 'string' ? itemRecord.blockedReason : null,
    }];
  });
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}

function readNumberRecord(value: unknown): Record<string, number> {
  const record = asRecord(value);
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record)
      .map(([key, raw]) => [key, Number(raw)] as const)
      .filter(([, parsed]) => Number.isFinite(parsed))
  );
}

function readStringRecord(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
}

function readRagSourceCircuitSummary(value: unknown): RagSourceCircuitSummary | null {
  const record = asRecord(value);
  const summary = asRecord(record?.runCircuitSummary ?? record?.sourceCircuitSummary ?? value);
  if (!summary) return null;

  const threshold = Number(summary.threshold);
  const parsed: RagSourceCircuitSummary = {
    threshold: Number.isFinite(threshold) ? threshold : null,
    thresholds: readNumberRecord(summary.thresholds),
    timeoutCounts: readNumberRecord(summary.timeoutCounts),
    openSources: readStringArray(summary.openSources),
    lastWarnings: readStringRecord(summary.lastWarnings),
  };

  const hasData =
    parsed.threshold !== null ||
    Object.keys(parsed.thresholds).length > 0 ||
    Object.keys(parsed.timeoutCounts).length > 0 ||
    parsed.openSources.length > 0 ||
    Object.keys(parsed.lastWarnings).length > 0;
  return hasData ? parsed : null;
}

function formatTimedOutSources(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((source) => asRecord(source))
    .filter((source): source is Record<string, unknown> => Boolean(source))
    .map((source) => {
      const label = typeof source.label === 'string' ? source.label : 'unknown';
      const tier = typeof source.sourceTier === 'string' ? source.sourceTier : 'unknown';
      const timeout = typeof source.sourceTimeoutMs === 'number' ? `${formatDuration(source.sourceTimeoutMs)}` : 'unknown timeout';
      const warning = typeof source.warning === 'string' ? ` | ${source.warning}` : '';
      return `${label} (${tier}, ${timeout})${warning}`;
    });
}

function collectScoreWarnings(
  scores: OpsJobScoreDetail[],
  key: 'qualityWarnings' | 'operationalWarnings' | 'evidenceWarnings'
): string[] {
  return [...new Set(scores.flatMap((score) => Array.isArray(score[key]) ? score[key] ?? [] : []))];
}

function buildScoreSourceCacheStats(scores: OpsJobScoreDetail[]): Record<string, unknown> {
  const stats: Record<string, unknown> = {};
  for (const score of scores) {
    for (const [source, value] of Object.entries(score.sourceCacheStats ?? {})) {
      if (!stats[source]) {
        stats[source] = value;
      }
    }
  }
  return stats;
}

function buildRagSourceHealthDetail(detail: OpsJobDetail | null): Record<string, unknown> | null {
  if (!detail) return null;

  const contextPack = asRecord(detail.rag.contextPack ?? null);
  const retrievalPlan = asRecord(contextPack?.retrievalPlan ?? null);
  const latencyBreakdown = asRecord(contextPack?.latencyBreakdown ?? null);
  const budgetProfile = asRecord(retrievalPlan?.budgetProfile ?? null);
  const progressCircuit = readRagSourceCircuitSummary(detail.job.progress);
  const returnCircuit = readRagSourceCircuitSummary(detail.job.returnValue);
  const sourceCircuitSummary = returnCircuit ?? progressCircuit;
  const timedOutSources = formatTimedOutSources(contextPack?.timedOutSources);
  const skippedOptionalSources = readStringArray(contextPack?.skippedOptionalSources);
  const qualityWarnings = [
    ...new Set([...readStringArray(contextPack?.qualityWarnings), ...collectScoreWarnings(detail.scores, 'qualityWarnings')]),
  ];
  const operationalWarnings = [
    ...new Set([...readStringArray(contextPack?.operationalWarnings), ...collectScoreWarnings(detail.scores, 'operationalWarnings')]),
  ];
  const evidenceWarnings = collectScoreWarnings(detail.scores, 'evidenceWarnings');
  const contextCompleteness =
    typeof contextPack?.contextCompleteness === 'string'
      ? contextPack.contextCompleteness
      : detail.scores.find((score) => score.contextCompleteness)?.contextCompleteness ?? null;
  const contextProfile =
    typeof contextPack?.contextProfile === 'string'
      ? contextPack.contextProfile
      : detail.scores.find((score) => score.contextProfile)?.contextProfile ?? null;
  const scoreSourceCacheStats = buildScoreSourceCacheStats(detail.scores);
  const degradedSignals = [
    ...new Set([...timedOutSources, ...skippedOptionalSources, ...qualityWarnings, ...operationalWarnings, ...evidenceWarnings]),
  ];

  if (
    detail.job.kind !== 'evaluation' &&
    !sourceCircuitSummary &&
    !budgetProfile &&
    timedOutSources.length === 0 &&
    skippedOptionalSources.length === 0 &&
    qualityWarnings.length === 0 &&
    operationalWarnings.length === 0 &&
    evidenceWarnings.length === 0 &&
    Object.keys(scoreSourceCacheStats).length === 0
  ) {
    return null;
  }

  return {
    contextCompleteness,
    contextProfile,
    sourceCircuitSummary: sourceCircuitSummary ?? 'Chưa ghi nhận tóm tắt mạch chấm điểm.',
    timeoutCounts: sourceCircuitSummary?.timeoutCounts ?? {},
    openCircuits: sourceCircuitSummary?.openSources ?? [],
    lastWarningPerSource: sourceCircuitSummary?.lastWarnings ?? {},
    skippedOptionalSources,
    timedOutSources,
    budgetProfile: budgetProfile ?? 'Gói ngữ cảnh này chưa ghi nhận hồ sơ ngân sách chấm điểm.',
    latencyBreakdown: latencyBreakdown ?? 'Chưa ghi nhận phân tích độ trễ.',
    qualityWarnings,
    operationalWarnings,
    evidenceWarnings,
    sourceCacheStats: Object.keys(scoreSourceCacheStats).length > 0 ? scoreSourceCacheStats : 'Chưa lưu thống kê cache nguồn.',
    degradedContextReason: degradedSignals.join('; ') || 'Chưa ghi nhận lý do RAG suy giảm.',
  };
}

function readRecordNumber(record: Record<string, unknown> | null, key: string): number | null {
  const parsed = Number(record?.[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function collectReturnTimingRecords(value: unknown): Array<Record<string, unknown>> {
  const record = asRecord(value);
  if (!record) return [];
  const results = Array.isArray(record.results)
    ? record.results.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
  return [record, ...results];
}

function readTimingNumber(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): number | null {
  const fromProgress = readRecordNumber(progress, key);
  if (fromProgress !== null) return fromProgress;
  for (const record of returnRecords) {
    const fromReturn = readRecordNumber(record, key);
    if (fromReturn !== null) return fromReturn;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return value;
    }
  }
  return null;
}

function readTimingString(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): string | null {
  const fromProgress = progress?.[key];
  if (typeof fromProgress === 'string' && fromProgress.trim()) return fromProgress;
  for (const record of returnRecords) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

function isEvaluateOnlyJob(job: Pick<OpsJobRow, 'kind' | 'data'>): boolean {
  if (job.kind !== 'evaluation') return false;
  const data = asRecord(job.data);
  return data?.autoApprove === false;
}

function getEvaluationSummaryDisplay(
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

function readTimingBoolean(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): boolean | null {
  const fromProgress = progress?.[key];
  if (typeof fromProgress === 'boolean') return fromProgress;
  for (const record of returnRecords) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function buildEvaluationTimingDetail(detail: OpsJobDetail | null): Record<string, unknown> | null {
  if (!detail || detail.job.kind !== 'evaluation') return null;

  const progress = asRecord(detail.job.progress ?? null);
  const returnRecords = collectReturnTimingRecords(detail.job.returnValue);
  const scores = detail.scores.length > 0
    ? detail.scores
    : detail.batchTranslations.flatMap((item) => item.scores);

  const timing = {
    contextBuild: formatDuration(readTimingNumber(progress, returnRecords, scores, 'contextBuildMs')),
    ollamaQueueWait: formatDuration(readTimingNumber(progress, returnRecords, scores, 'ollamaQueueWaitMs')),
    llmEvaluation: formatDuration(readTimingNumber(progress, returnRecords, scores, 'llmEvalMs')),
    parse: formatDuration(readTimingNumber(progress, returnRecords, scores, 'parseMs')),
    retry: formatDuration(readTimingNumber(progress, returnRecords, scores, 'retryMs')),
    finalize: formatDuration(readTimingNumber(progress, returnRecords, scores, 'finalizeMs')),
    total: formatDuration(
      readTimingNumber(progress, returnRecords, scores, 'totalMs') ??
        detail.job.durationMs ??
        detail.job.ageMs
    ),
    llmAttemptCount: readTimingNumber(progress, returnRecords, scores, 'llmAttemptCount') ?? 0,
    llmScoredOptionCount: readTimingNumber(progress, returnRecords, scores, 'llmScoredOptionCount') ?? 0,
    deterministicScoredOptionCount:
      readTimingNumber(progress, returnRecords, scores, 'deterministicScoredOptionCount') ?? 0,
    missingLlmOptionCount: readTimingNumber(progress, returnRecords, scores, 'missingLlmOptionCount') ?? 0,
    fallbackReason: readTimingString(progress, returnRecords, scores, 'llmFallbackReason') ?? 'None',
    evaluationMode: readTimingString(progress, returnRecords, scores, 'evaluationMode') ?? 'unknown',
    pronounAdvisoryUsed: readTimingBoolean(progress, returnRecords, scores, 'pronounAdvisoryUsed') ?? null,
    retrySkipped: readTimingBoolean(progress, returnRecords, scores, 'retrySkipped') ?? null,
    qualityFallbackReason: readTimingString(progress, returnRecords, scores, 'qualityFallbackReason') ?? 'None',
  };

  const hasRecordedTiming =
    Object.values(timing).some((value) => typeof value === 'string' && value !== '-' && value !== 'None') ||
    timing.llmAttemptCount > 0 ||
    timing.llmScoredOptionCount > 0 ||
    timing.deterministicScoredOptionCount > 0 ||
    timing.missingLlmOptionCount > 0;

  return hasRecordedTiming ? timing : null;
}

function normalizeRowTimingReport(value: unknown): EvaluationRowTimingReport | null {
  const record = asRecord(value);
  if (!record) return null;
  const translationId = Number(record.translationId);
  if (!Number.isFinite(translationId)) return null;
  const readMs = (key: keyof EvaluationRowTimingReport): number | undefined => {
    const parsed = Number(record[key]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  };
  return {
    translationId,
    durationMs: readMs('durationMs'),
    contextBuildMs: readMs('contextBuildMs'),
    ragOnlyMs: readMs('ragOnlyMs'),
    approvedMemoryMs: readMs('approvedMemoryMs'),
    dictionaryVectorMs: readMs('dictionaryVectorMs'),
    rerankMs: readMs('rerankMs'),
    gameKnowledgeMs: readMs('gameKnowledgeMs'),
    llmEvalMs: readMs('llmEvalMs'),
    retryMs: readMs('retryMs'),
    fallbackReason: typeof record.fallbackReason === 'string' ? record.fallbackReason : null,
    evaluationMode:
      record.evaluationMode === 'quality' || record.evaluationMode === 'balanced' || record.evaluationMode === 'latency' || record.evaluationMode === 'deep'
        ? record.evaluationMode
        : undefined,
    thinkingEnabled: typeof record.thinkingEnabled === 'boolean' ? record.thinkingEnabled : undefined,
    pronounAdvisoryUsed: typeof record.pronounAdvisoryUsed === 'boolean' ? record.pronounAdvisoryUsed : undefined,
    llmScoredOptionCount: readMs('llmScoredOptionCount'),
    retrySkipped: typeof record.retrySkipped === 'boolean' ? record.retrySkipped : undefined,
    qualityFallbackReason: typeof record.qualityFallbackReason === 'string' ? record.qualityFallbackReason : null,
    approvedMemoryCircuitOpen: typeof record.approvedMemoryCircuitOpen === 'boolean' ? record.approvedMemoryCircuitOpen : undefined,
    timedOutSources: readStringArray(record.timedOutSources),
    skippedOptionalSources: readStringArray(record.skippedOptionalSources),
  };
}

function readEvaluationRowTimingReports(detail: OpsJobDetail | null): EvaluationRowTimingReport[] {
  if (!detail || detail.job.kind !== 'evaluation') return [];
  const progressRecord = asRecord(detail.job.progress ?? null);
  const returnRecord = asRecord(detail.job.returnValue ?? null);
  const fromReturn = Array.isArray(returnRecord?.rowTimingReports) ? returnRecord.rowTimingReports : [];
  const fromProgress = Array.isArray(progressRecord?.rowTimingReports) ? progressRecord.rowTimingReports : [];
  const fromResults = Array.isArray(returnRecord?.results)
    ? returnRecord.results
        .map((item) => asRecord(item))
        .map((item) => item?.rowTiming)
    : [];
  const fromApprovals = [
    ...(Array.isArray(returnRecord?.approvalResults) ? returnRecord.approvalResults : []),
    ...(Array.isArray(progressRecord?.approvalResults) ? progressRecord.approvalResults : []),
  ]
    .map((item) => asRecord(item))
    .map((item) => item?.timing);

  const byTranslationId = new Map<number, EvaluationRowTimingReport>();
  for (const report of [...fromProgress, ...fromReturn, ...fromResults, ...fromApprovals]) {
    const normalized = normalizeRowTimingReport(report);
    if (!normalized) continue;
    byTranslationId.set(normalized.translationId, {
      ...byTranslationId.get(normalized.translationId),
      ...normalized,
    });
  }
  return [...byTranslationId.values()].sort(
    (left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0)
  );
}

function getEvaluationTimingWorkspaceHref(detail: OpsJobDetail | null, translationId: number): string {
  const batchMatch = detail?.batchTranslations.find((item) => item.translationId === translationId);
  return batchMatch?.workspaceHref ?? buildWorkspaceFocusHref({ translationId });
}

function formatTimingSourceList(values: string[] | undefined): string {
  return values && values.length > 0 ? values.join(', ') : 'không có';
}

function formatApprovalSummary(summary: EvaluationApprovalSummary | null, evaluateOnly = false): string | null {
  if (!summary) return null;
  return getEvaluationSummaryDisplay(summary, evaluateOnly).progressText;
}

function formatStoppedJobProgress(job: OpsJobRow): string {
  const completed = readProgressNumber(job.progress, 'completed');
  const total = readProgressNumber(job.progress, 'total');
  if (completed !== null && total !== null && total > 0) {
    return `Đã dừng sau ${completed}/${total} dòng`;
  }
  return 'Người dùng đã dừng';
}

function formatJobProgress(job: OpsJobRow): string {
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

function jobProgressPercent(job: OpsJobRow): number | null {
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

function matchesTab(job: OpsJobRow, tab: JobTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'queued') return job.status === 'waiting' || job.status === 'delayed';
  if (tab === 'stopped') return isStoppedJob(job);
  if (tab === 'failed') return job.status === 'failed' && !isStoppedJob(job);
  return job.status === tab;
}

function statusClassName(job: OpsJobRow): string {
  if (isStoppedJob(job)) return 'border-badge-slate-border bg-badge-slate text-badge-slate-foreground';
  if (job.cancelRequested) return 'border-orange-500/30 bg-orange-500/10 text-orange-700';
  if (job.status === 'failed') return 'border-rose-500/30 bg-rose-500/10 text-rose-700';
  if (job.status === 'completed') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700';
  if (job.status === 'waiting' || job.status === 'delayed') return 'border-amber-500/30 bg-amber-500/10 text-amber-800';
  if (job.isLongRunning) return 'border-orange-500/30 bg-orange-500/10 text-orange-700';
  if (job.status === 'active') return 'border-blue-500/30 bg-blue-500/10 text-blue-700';
  return 'border-border bg-card text-muted-foreground';
}

function getErrorMessage(payload: { error?: { message?: string } }, fallback: string): string {
  return payload.error?.message || fallback;
}

function isStoppedJob(job: OpsJobRow): boolean {
  return job.status === 'failed' && /stopped by user|stop requested by user|cancelled by user|canceled by user/i.test(job.failedReason ?? '');
}

function getJobStatusLabel(job: OpsJobRow): string {
  if (isStoppedJob(job)) return 'Đã dừng';
  if (job.cancelRequested) return 'Đã yêu cầu dừng';
  if (job.isStaleActive) return 'Bị treo / Dừng và thử lại';
  if (job.isLongRunning) return 'Chạy chậm';
  return getStatusLabel(job.status);
}

function isMutableQueueStatus(status: string): boolean {
  return status === 'active' || status === 'waiting' || status === 'delayed';
}

function isActionableQueueJob(job: Pick<OpsJobRow, 'status' | 'cancelRequested'>): boolean {
  return !job.cancelRequested && isMutableQueueStatus(job.status);
}

function canShowJobStopRequest(job: OpsJobRow): boolean {
  return Boolean(job.canRequestStop && isActionableQueueJob(job));
}

function canShowDictionaryRunStop(job: OpsJobRow): boolean {
  return Boolean(
    job.kind === 'dictionary_reference_index' &&
      job.dictionaryReindexRunId &&
      job.canStopDictionaryReindexRun &&
      isActionableQueueJob(job)
  );
}

function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'string') return value;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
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

const DETAIL_TABS: Array<{ value: DetailTab; label: string; icon: typeof Info }> = [
  { value: 'summary', label: 'Tóm tắt', icon: Info },
  { value: 'scores', label: 'Điểm', icon: Layers },
  { value: 'rag', label: 'Ngữ cảnh RAG', icon: Database },
  { value: 'raw', label: 'JSON thô', icon: FileJson },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readRecordString(record: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function getFullTranslateJobRunId(job: OpsJobRow | null): string | null {
  const data = asRecord(job?.data);
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'runId') ?? readRecordString(data, 'runId');
}

function getFullTranslateJobMessage(job: OpsJobRow | null): string | null {
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'message') ?? readRecordString(progress, 'stage');
}

function getFullTranslateJobStage(job: OpsJobRow | null): string | null {
  const progress = asRecord(job?.progress);
  return readRecordString(progress, 'stage');
}

function getFullTranslateReportManualReviewCount(report: FullTranslateReportSummary | null): number {
  return Array.isArray(report?.manualReviewRows) ? report.manualReviewRows.length : 0;
}

function formatFullTranslateProgress(state: FullTranslateRunStateSummary | null, report: FullTranslateReportSummary | null): string {
  const selected = state?.selectedCount ?? report?.selectedCount ?? 0;
  const processed = state?.processedCount ?? report?.processedCount ?? 0;
  const pending = state?.pendingCount ?? report?.pendingFutureCount ?? Math.max(0, selected - processed);
  if (selected <= 0) return 'Chưa chọn lượt chạy nào';
  return `Đã xử lý ${processed.toLocaleString('vi-VN')} / ${selected.toLocaleString('vi-VN')}, còn chờ ${pending.toLocaleString('vi-VN')}`;
}

function formatFullTranslateActionCounts(report: FullTranslateReportSummary | null): string {
  const entries = Object.entries(report?.actionCounts ?? {})
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4);
  if (entries.length === 0) return 'Chưa có tóm tắt thao tác';
  return entries.map(([key, value]) => `${key.replace(/_/g, ' ')}: ${value.toLocaleString('vi-VN')}`).join(' | ');
}

function getFailureSourceIds(failureSummary: Record<string, unknown> | null): string[] {
  const failures = failureSummary?.recentFailures;
  if (!Array.isArray(failures)) return [];

  return failures
    .map((failure) => asRecord(failure)?.sourceId)
    .filter((sourceId): sourceId is string => typeof sourceId === 'string' && sourceId.length > 0);
}

function buildSourceOptionsBundle(detail: OpsJobDetail | null) {
  if (!detail) return null;
  if (detail.batchTranslations.length > 0) {
    return {
      job: {
        id: detail.job.id,
        kind: detail.job.kind,
        translationIds: detail.job.translationIds ?? [],
      },
      batchTranslations: detail.batchTranslations.map((item) => ({
        translationId: item.translationId,
        translation: item.translation
          ? {
              id: item.translation.id,
              instanceId: item.translation.instanceId,
              pack: item.translation.dlcTag ?? item.translation.sourceScopeKey,
              sourceScope: `${item.translation.sourceScopeKind}:${item.translation.sourceScopeKey}`,
              englishText: item.translation.englishText,
              currentVietnameseText: item.translation.vietnameseText,
              aiSuggestion: item.translation.aiSuggestion,
              status: item.translation.status,
            }
          : null,
        validationWarnings: item.validationWarnings,
        options: item.options.map((option) => ({
          optionKey: option.optionKey,
          source: option.sourceLabel,
          vietnameseText: option.suggestedText,
          scorePercent: option.scorePercent ?? null,
          absoluteScore: option.absoluteScore ?? null,
          relativeRank: option.relativeRank ?? null,
          qualityVerdict: option.qualityVerdict,
          score: option.score ?? null,
          reasoning: option.scoreReasoning ?? null,
          riskFlags: option.riskFlags ?? [],
          languageStatus: option.languageStatus ?? null,
          formatStatus: option.formatStatus ?? null,
          autoApproveEligible: Boolean(option.autoApproveEligible),
          autoApproveBlockedReason: option.autoApproveBlockedReason ?? null,
        })),
        scores: item.scores,
      })),
    };
  }

  return {
    translation: detail.translation
      ? {
          id: detail.translation.id,
          instanceId: detail.translation.instanceId,
          pack: detail.translation.dlcTag ?? detail.translation.sourceScopeKey,
          sourceScope: `${detail.translation.sourceScopeKind}:${detail.translation.sourceScopeKey}`,
          englishText: detail.translation.englishText,
        }
      : null,
    options: detail.options.map((option) => ({
      optionKey: option.optionKey,
      source: option.sourceLabel,
      vietnameseText: option.suggestedText,
      scorePercent: option.scorePercent ?? null,
      absoluteScore: option.absoluteScore ?? null,
      relativeRank: option.relativeRank ?? null,
      qualityVerdict: option.qualityVerdict,
      score: option.score ?? null,
      reasoning: option.scoreReasoning ?? null,
      riskFlags: option.riskFlags ?? [],
      languageStatus: option.languageStatus ?? null,
      formatStatus: option.formatStatus ?? null,
      autoApproveEligible: Boolean(option.autoApproveEligible),
      autoApproveBlockedReason: option.autoApproveBlockedReason ?? null,
    })),
  };
}

function getDictionaryReindexRunIdFromDetail(detail: OpsJobDetail | null): string | null {
  if (!detail || detail.job.kind !== 'dictionary_reference_index') return null;
  if (detail.job.dictionaryReindexRunId) return detail.job.dictionaryReindexRunId;
  const data = asRecord(detail.job.data);
  const runId = data?.runId;
  if (typeof runId === 'string' && runId.trim().length > 0) return runId;

  const id = detail.job.id;
  const rootPrefix = 'dictionary-reference-index-reindex_all-';
  if (id.startsWith(rootPrefix) && id.endsWith('-root')) {
    return id.slice(rootPrefix.length, -'-root'.length) || null;
  }

  const batchPrefix = 'dictionary-reference-index-reindex-';
  const uuidSuffix = /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (id.startsWith(batchPrefix) && uuidSuffix.test(id)) {
    return id.slice(batchPrefix.length).replace(uuidSuffix, '') || null;
  }

  return null;
}

function buildLlmDebugBundle(detail: OpsJobDetail | null): string {
  if (!detail) return 'No AI task detail loaded.';

  const translation = detail.translation;
  const dictionaryOperations = asRecord(detail.rag.dictionaryOperations ?? null);
  const contextPack = asRecord(detail.rag.contextPack ?? null);
  const ragSourceHealth = buildRagSourceHealthDetail(detail);
  const qualityWarnings = Array.isArray(contextPack?.qualityWarnings)
    ? contextPack.qualityWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const operationalWarnings = Array.isArray(contextPack?.operationalWarnings)
    ? contextPack.operationalWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const timedOutSources = Array.isArray(contextPack?.timedOutSources)
    ? contextPack.timedOutSources
        .map((source) => asRecord(source))
        .filter((source): source is Record<string, unknown> => Boolean(source))
        .map((source) => {
          const label = typeof source.label === 'string' ? source.label : 'unknown';
          const tier = typeof source.sourceTier === 'string' ? source.sourceTier : 'unknown';
          const timeout = typeof source.sourceTimeoutMs === 'number' ? `${formatDuration(source.sourceTimeoutMs)}` : 'unknown timeout';
          const warning = typeof source.warning === 'string' ? ` | ${source.warning}` : '';
          return `${label} (${tier}, ${timeout})${warning}`;
        })
    : [];
  const contextCompleteness =
    typeof contextPack?.contextCompleteness === 'string' ? contextPack.contextCompleteness : 'unknown';
  const contextProfile = typeof contextPack?.contextProfile === 'string' ? contextPack.contextProfile : 'unknown';
  const latencyBreakdown = asRecord(contextPack?.latencyBreakdown ?? null);
  const retrievalPlan = asRecord(contextPack?.retrievalPlan ?? null);
  const skippedOptionalSources = Array.isArray(contextPack?.skippedOptionalSources)
    ? contextPack.skippedOptionalSources.filter((source): source is string => typeof source === 'string')
    : [];
  const cacheHits = Array.isArray(contextPack?.cacheHits)
    ? contextPack.cacheHits.filter((source): source is string => typeof source === 'string')
    : [];
  const latencySummary = latencyBreakdown
    ? Object.entries(latencyBreakdown)
        .filter(([, value]) => typeof value === 'number')
        .map(([key, value]) => `${key}: ${formatDuration(value as number)}`)
        .join(' | ')
    : 'unknown';
  const dictionaryRunId = getDictionaryReindexRunIdFromDetail(detail);
  const batchSourceLines = detail.batchTranslations.length > 0
    ? detail.batchTranslations
        .map((item, index) => {
          const t = item.translation;
          return [
            `### Batch item ${index + 1} | Translation ID ${item.translationId}`,
            t ? `Instance ID: ${t.instanceId}` : 'Instance ID: unknown',
            t ? `Scope: ${t.sourceScopeKind}:${t.sourceScopeKey}` : null,
            t ? `Pack: ${t.dlcTag ?? t.sourceScopeKey}` : null,
            item.validationWarnings.length > 0 ? `Validation warnings: ${item.validationWarnings.join('; ')}` : 'Validation warnings: none',
            'English:',
            t?.englishText ?? 'No translation source was found for this batch item.',
            'AI suggestion:',
            item.generatedText ?? t?.aiSuggestion ?? 'No generated text recorded.',
          ].filter(Boolean).join('\n');
        })
        .join('\n\n')
    : null;
  const batchScoreLines = detail.batchTranslations.length > 0
    ? detail.batchTranslations
        .map((item, index) => {
          const scored = item.scores.length > 0
            ? item.scores.map((score) => {
                const risks = (score.riskFlags ?? []).length > 0 ? (score.riskFlags ?? []).join(', ') : 'none';
                return [
                  `#### Score ${score.optionKey ?? `rank-${score.rank}`} | ${formatOpsScoreLabel(score)}`,
                  `Language: ${score.languageStatus ?? 'unknown'} | Format: ${score.formatStatus ?? 'unknown'} | Risks: ${risks}`,
                  score.autoApproveBlockedReason ? `Blocked: ${score.autoApproveBlockedReason}` : null,
                  'Vietnamese:',
                  score.text,
                  'Reasoning:',
                  score.reasoning || 'No reasoning recorded.',
                ].filter(Boolean).join('\n');
              }).join('\n\n')
            : item.options.map((option) => [
                `#### Option ${option.optionKey} | ${option.sourceLabel}`,
                option.suggestedText,
                option.absoluteScore != null || option.scorePercent != null
                  ? `Score: ${option.absoluteScore ?? option.scorePercent}/100`
                  : 'Score: not evaluated',
              ].join('\n')).join('\n\n');
          return [
            `### Batch item ${index + 1} | Translation ID ${item.translationId}`,
            scored || 'No options were recorded.',
          ].join('\n');
        })
        .join('\n\n')
    : null;
  const scoreLines = batchScoreLines ?? (detail.scores.length > 0
    ? detail.scores
        .map((score) => {
          const risks = (score.riskFlags ?? []).length > 0 ? (score.riskFlags ?? []).join(', ') : 'none';
          const blocked = score.autoApproveBlockedReason ? `\nBlocked: ${score.autoApproveBlockedReason}` : '';
          const scoreTiming = [
            typeof score.contextBuildMs === 'number' ? `context ${formatDuration(score.contextBuildMs)}` : null,
            typeof score.ollamaQueueWaitMs === 'number' ? `ollama wait ${formatDuration(score.ollamaQueueWaitMs)}` : null,
            typeof score.llmEvalMs === 'number' ? `LLM ${formatDuration(score.llmEvalMs)}` : null,
            typeof score.parseMs === 'number' ? `parse ${formatDuration(score.parseMs)}` : null,
            typeof score.retryMs === 'number' ? `retry ${formatDuration(score.retryMs)}` : null,
            typeof score.finalizeMs === 'number' ? `finalize ${formatDuration(score.finalizeMs)}` : null,
            typeof score.totalMs === 'number' ? `total ${formatDuration(score.totalMs)}` : null,
          ].filter(Boolean).join(' | ');
          return [
            `### Option ${score.optionKey ?? `rank-${score.rank}`} | Rank ${score.rank} | ${formatOpsScoreLabel(score)}`,
            `Source: ${score.sourceLabel ?? score.source ?? 'unknown'}`,
            `Language: ${score.languageStatus ?? 'unknown'} | Format: ${score.formatStatus ?? 'unknown'} | Context: ${score.contextCompleteness ?? 'unknown'} | Profile: ${score.contextProfile ?? 'unknown'} | Risks: ${risks}`,
            scoreTiming ? `Timing: ${scoreTiming}` : null,
            typeof score.deterministicOnly === 'boolean' ? `Deterministic only: ${score.deterministicOnly ? 'yes' : 'no'}` : null,
            typeof score.llmAttemptCount === 'number' ? `LLM attempts: ${score.llmAttemptCount}` : null,
            typeof score.llmScoredOptionCount === 'number' ? `LLM-scored options: ${score.llmScoredOptionCount}` : null,
            typeof score.deterministicScoredOptionCount === 'number' ? `Deterministic-scored options: ${score.deterministicScoredOptionCount}` : null,
            typeof score.missingLlmOptionCount === 'number' ? `Missing LLM options: ${score.missingLlmOptionCount}` : null,
            score.llmFallbackReason ? `LLM fallback: ${score.llmFallbackReason}` : null,
            isOpsScoreNotScored(score) ? `Not scored reason: ${score.notScoredReason ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'retry evaluation'}` : null,
            `Auto-approve eligible: ${score.autoApproveEligible ? 'yes' : 'no'}${blocked}`,
            'Vietnamese:',
            score.text,
            'Reasoning:',
            score.reasoning || 'No reasoning recorded.',
            'Rubric JSON:',
            formatDetailValue(score.rubric),
          ].filter((line): line is string => line !== null).join('\n');
        })
        .join('\n\n')
    : detail.options
        .map((option) => [
          `### Option ${option.optionKey} | ${option.sourceLabel}`,
          option.suggestedText,
          option.absoluteScore != null || option.scorePercent != null
            ? `Score: ${option.absoluteScore ?? option.scorePercent}/100`
            : 'Score: not evaluated',
          option.scoreReasoning ? `Reasoning: ${option.scoreReasoning}` : null,
        ].filter(Boolean).join('\n'))
        .join('\n\n'));

  return [
    '# Sims 4 Translation Hub AI Task Debug Bundle',
    '',
    '## Job',
    `Job ID: ${detail.job.id}`,
    `Queue: ${detail.job.queueName}`,
    `Kind: ${detail.job.kind}`,
    `Status: ${getJobStatusLabel(detail.job)}`,
    `Runtime: ${formatDuration(detail.job.status === 'waiting' || detail.job.status === 'delayed' ? 0 : (detail.job.durationMs ?? detail.job.ageMs ?? 0))}`,
    detail.job.failedReason ? `${isStoppedJob(detail.job) ? 'Stop reason' : 'Failed reason'}: ${detail.job.failedReason}` : null,
    detail.job.previousAttemptError ? `Previous attempt warning: ${detail.job.previousAttemptError}` : null,
    dictionaryRunId ? `Dictionary reindex run ID: ${dictionaryRunId}` : null,
    '',
    '## Source',
    batchSourceLines ??
    (translation
      ? [
          `Translation ID: ${translation.id}`,
          `Instance ID: ${translation.instanceId}`,
          `Scope: ${translation.sourceScopeKind}:${translation.sourceScopeKey}`,
          `Pack: ${translation.dlcTag ?? translation.sourceScopeKey}`,
          'English:',
          translation.englishText,
        ].join('\n')
      : 'No translation source was found for this job.'),
    '',
    '## Candidate Scores / Options',
    scoreLines || 'No options were recorded.',
    '',
    '## RAG Reliability',
    `RAG source health: ${ragSourceHealth ? formatDetailValue(ragSourceHealth) : 'No RAG source health recorded.'}`,
    `Context completeness: ${contextCompleteness}`,
    `Context profile: ${contextProfile}`,
    `Retrieval plan: ${retrievalPlan ? formatDetailValue(retrievalPlan) : 'unknown'}`,
    `Latency breakdown: ${latencySummary}`,
    `Skipped optional source after timeout: ${skippedOptionalSources.length > 0 ? skippedOptionalSources.join(', ') : 'none'}`,
    `Cache hits: ${cacheHits.length > 0 ? cacheHits.join(', ') : 'none'}`,
    `Quality warnings: ${qualityWarnings.length > 0 ? qualityWarnings.join('; ') : 'none'}`,
    `Operational warnings: ${operationalWarnings.length > 0 ? operationalWarnings.join('; ') : 'none'}`,
    timedOutSources.length > 0 ? ['Timed out sources:', ...timedOutSources.map((source) => `- ${source}`)].join('\n') : 'Timed out sources: none',
    '',
    '## RAG Context JSON',
    formatDetailValue(detail.rag.contextPack ?? null),
    '',
    '## Dictionary Reindex Run JSON',
    formatDetailValue(dictionaryOperations ?? null),
    '',
    '## Raw Debug JSON',
    formatDetailValue(detail.debugBundle ?? detail),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function getDetailTabPayload(detail: OpsJobDetail | null, tab: DetailTab): unknown {
  if (!detail) return null;
  if (tab === 'summary') {
    return {
      job: detail.job,
      translation: detail.translation,
      batchTranslations: detail.batchTranslations,
      dictionaryIndex: detail.rag.dictionaryIndex,
    };
  }
  if (tab === 'scores') {
    return {
      translation: detail.translation
        ? {
            id: detail.translation.id,
            instanceId: detail.translation.instanceId,
            englishText: detail.translation.englishText,
          }
        : null,
      scores: detail.scores,
      options: detail.options,
      batchTranslations: detail.batchTranslations,
    };
  }
  if (tab === 'rag') return detail.rag;
  return detail;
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

function JobDetailDrawer(props: {
  jobId: string | null;
  detail: OpsJobDetail | null;
  activeTab: DetailTab;
  loading: boolean;
  error: string | null;
  onTabChange: (tab: DetailTab) => void;
  onClose: () => void;
  onRefresh: () => void | undefined;
  onCopy: (label: string, value: unknown) => void;
  /** Result of the last action, also shown here because the page behind the open dialog is inert. */
  message: { type: 'success' | 'error'; text: string } | null;
  onStopDictionaryRun: (runId: string) => void;
  busyAction: string | null;
}) {
  if (!props.jobId) return null;

  const selectedTabPayload = getDetailTabPayload(props.detail, props.activeTab);
  const sourceOptionsBundle = buildSourceOptionsBundle(props.detail);
  const contextPack = asRecord(props.detail?.rag.contextPack ?? null);
  const dictionaryIndex = props.detail?.rag.dictionaryIndex ?? null;
  const dictionaryEffectiveProgress = props.detail?.rag.dictionaryOperations?.effectiveProgress ?? null;
  const dictionaryRunId = getDictionaryReindexRunIdFromDetail(props.detail);
  const dictionaryOperations = asRecord(props.detail?.rag.dictionaryOperations ?? null);
  const failureSummary = asRecord(dictionaryOperations?.failureSummary ?? null);
  const failureSourceIds = getFailureSourceIds(failureSummary);
  const ragSourceHealth = buildRagSourceHealthDetail(props.detail);
  const evaluationTiming = buildEvaluationTimingDetail(props.detail);
  const evaluationRowTimingReports = readEvaluationRowTimingReports(props.detail);
  const canStopDictionaryRun = Boolean(
    dictionaryRunId &&
      props.detail &&
      canShowDictionaryRunStop(props.detail.job)
  );
  const approvalSummary = props.detail
    ? readApprovalSummary(props.detail.job.progress) ?? readApprovalSummary(props.detail.job.returnValue)
    : null;
  const detailEvaluateOnly = props.detail ? isEvaluateOnlyJob(props.detail.job) : false;
  const approvalResults = props.detail
    ? [
        ...readApprovalResults(props.detail.job.progress),
        ...readApprovalResults(props.detail.job.returnValue),
      ].filter((result, index, all) =>
        all.findIndex((candidate) => candidate.translationId === result.translationId) === index
      )
    : [];

  return (
    <ModalDialog
      labelledBy="ai-job-detail-title"
      closeOnBackdrop
      onClose={props.onClose}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-[980px] border-l border-border bg-background text-foreground shadow-2xl backdrop:bg-black/55"
    >
      <div className="flex h-full flex-col">
        <header className="border-b border-border px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-blue-700">
                <Code2 className="h-4 w-4" />
                Chi tiết tác vụ AI
              </div>
              <h2 id="ai-job-detail-title" className="mt-2 truncate font-mono text-lg font-black text-foreground">{props.jobId}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Gói gỡ lỗi có thể sao chép để phân tích bằng LLM: điểm chấm, ngữ cảnh RAG và trạng thái hàng đợi thô.
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng chi tiết tác vụ AI"
              onClick={props.onClose}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={props.onRefresh}
              disabled={props.loading}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCcw className={cn('h-3.5 w-3.5', props.loading ? 'animate-spin' : '')} />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('JSON của thẻ đang chọn', selectedTabPayload)}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép JSON của thẻ
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('gói gỡ lỗi LLM', buildLlmDebugBundle(props.detail))}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép gói LLM
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('bản tiếng Anh và phương án', sourceOptionsBundle)}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 text-xs font-bold text-purple-700 transition hover:bg-purple-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép bản tiếng Anh/phương án
            </button>
            {dictionaryRunId ? (
              <>
                {canStopDictionaryRun ? (
                  <button
                    type="button"
                    onClick={() => props.onStopDictionaryRun(dictionaryRunId)}
                    disabled={props.busyAction === `stop-run:${dictionaryRunId}`}
                    aria-label={`Dừng lượt lập lại chỉ mục từ điển đang chạy ${dictionaryRunId}`}
                    title="Dừng lượt lập lại chỉ mục từ điển bền vững đang chạy, không phải dòng lịch sử đã hoàn tất."
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-bold text-orange-700 transition hover:bg-orange-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {props.busyAction === `stop-run:${dictionaryRunId}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                    Dừng lượt chạy hiện tại
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => props.onCopy('tóm tắt lỗi từ điển', failureSummary)}
                  disabled={!failureSummary}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Sao chép lỗi
                </button>
                <button
                  type="button"
                  onClick={() => props.onCopy('ID nguồn bị lỗi của từ điển', failureSourceIds.join('\n'))}
                  disabled={failureSourceIds.length === 0}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Sao chép ID lỗi
                </button>
              </>
            ) : null}
          </div>
          {props.message ? (
            <div role="status" className={cn('mt-3 text-sm font-semibold', props.message.type === 'error' ? 'text-rose-700' : 'text-emerald-700')}>
              {props.message.text}
            </div>
          ) : null}
        </header>

        <div className="border-b border-border px-4 py-3">
          <div className="flex flex-wrap gap-2">
            {DETAIL_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = props.activeTab === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => props.onTabChange(tab.value)}
                  className={cn(
                    'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive
                      ? 'border-blue-500/35 bg-blue-500/15 text-blue-700'
                      : 'border-border bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {props.loading && !props.detail ? (
            <div className="flex min-h-60 flex-col items-center justify-center text-muted-foreground">
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-blue-700" />
              Đang tải dữ liệu chi tiết tác vụ AI…
            </div>
          ) : props.error ? (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700">
              {props.error}
            </div>
          ) : !props.detail ? (
            <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
              Chưa tải chi tiết tác vụ.
            </div>
          ) : props.activeTab === 'summary' ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <DetailField label="Trạng thái" value={getJobStatusLabel(props.detail.job)} />
              <DetailField label="Loại" value={getKindLabel(props.detail.job.kind)} />
              <DetailField label="Thời gian chạy" value={formatDuration(props.detail.job.status === 'waiting' || props.detail.job.status === 'delayed' ? 0 : (props.detail.job.durationMs ?? props.detail.job.ageMs ?? 0))} />
              <DetailField label="Số lần thử" value={String(props.detail.job.attemptsMade)} />
              {dictionaryRunId ? <DetailField label="Lượt chạy từ điển" value={dictionaryRunId} /> : null}
              <DetailField label="Tạo lúc" value={formatDate(props.detail.job.createdAt)} />
              <DetailField label="Kết thúc lúc" value={formatDate(props.detail.job.finishedAt)} />
              <DetailField
                label="Bản dịch"
                value={
                  props.detail.batchTranslations.length > 0
                    ? `${props.detail.batchTranslations.length} dòng trong lô`
                    : props.detail.translation
                      ? `#${props.detail.translation.id} ${props.detail.translation.instanceId}`
                      : '-'
                }
              />
              {approvalSummary ? (
                <DetailField
                  label={detailEvaluateOnly ? 'Kết quả chấm điểm' : 'Kết quả duyệt'}
                  value={formatApprovalSummary(approvalSummary, detailEvaluateOnly) ?? '-'}
                />
              ) : null}
              {isStoppedJob(props.detail.job) ? (
                <DetailField
                  label="Tiến độ khi dừng"
                  value={formatStoppedJobProgress(props.detail.job)}
                />
              ) : null}
              <DetailField
                label="Chỉ mục vector từ điển"
                value={
                  dictionaryIndex
                    ? dictionaryEffectiveProgress
                      ? `${dictionaryEffectiveProgress.effectiveProcessedPercent.toFixed(2)}% thực tế (${dictionaryEffectiveProgress.pendingSources.toLocaleString('vi-VN')} đang chờ, ${dictionaryIndex.missingSources.toLocaleString('vi-VN')} còn thiếu thô) ${dictionaryIndex.embeddingModel}`
                      : `${dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ thô (${dictionaryIndex.indexedSources}/${dictionaryIndex.dictionaryRows}) ${dictionaryIndex.embeddingModel}`
                    : '-'
                }
              />
              {props.detail.job.previousAttemptError ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Cảnh báo lần chạy trước" value={props.detail.job.previousAttemptError} />
                </div>
              ) : null}
              {props.detail.job.staleReason ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Cảnh báo tác vụ treo" value={props.detail.job.staleReason} />
                </div>
              ) : null}
              {ragSourceHealth ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Tình trạng nguồn RAG" value={ragSourceHealth} />
                </div>
              ) : null}
              {evaluationTiming ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Thời gian chấm điểm" value={evaluationTiming} />
                </div>
              ) : null}
              {evaluationRowTimingReports.length > 0 ? (
                <div className="lg:col-span-2">
                  <EvaluationSourceTimingPanel detail={props.detail} reports={evaluationRowTimingReports} />
                </div>
              ) : null}
              {props.detail.batchTranslations.length > 0 ? (
                <div className="lg:col-span-2">
                  <BatchTranslationsDetail items={props.detail.batchTranslations} />
                </div>
              ) : (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Bản tiếng Anh" value={props.detail.translation?.englishText ?? 'Không tìm thấy bản tiếng Anh cho tác vụ này.'} />
                </div>
              )}
              {approvalResults.length > 0 ? (
                <div className="lg:col-span-2">
                  <ApprovalResultsDetail
                    items={approvalResults}
                    batchTranslations={props.detail.batchTranslations}
                    approveRequested={!detailEvaluateOnly}
                  />
                </div>
              ) : null}
            </div>
          ) : props.activeTab === 'scores' ? (
            <ScoresDetail scores={props.detail.scores} options={props.detail.options} />
          ) : props.activeTab === 'rag' ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="lg:col-span-2">
                <JobDetailPanel title="Tình trạng nguồn RAG" value={ragSourceHealth ?? 'Chưa ghi nhận tình trạng nguồn RAG.'} />
              </div>
              <div className="lg:col-span-2">
                <JobDetailPanel title="Thời gian chấm điểm" value={evaluationTiming ?? 'Chưa ghi nhận thời gian chấm điểm.'} />
              </div>
              <div className="lg:col-span-2">
                <EvaluationSourceTimingPanel detail={props.detail} reports={evaluationRowTimingReports} />
              </div>
              <JobDetailPanel title="Chỉ mục từ điển" value={dictionaryIndex ?? 'Không có trạng thái chỉ mục từ điển.'} />
              <JobDetailPanel title="Thông tin nguồn" value={contextPack?.sourceMeta ?? 'Không có'} />
              <JobDetailPanel title="Quy tắc định dạng" value={contextPack?.formatRules ?? 'Không có'} />
              <JobDetailPanel title="Thuật ngữ khóa" value={contextPack?.glossaryText ?? 'Không có'} />
              <JobDetailPanel title="Bộ nhớ đã duyệt" value={contextPack?.approvedMemory ?? 'Không có'} />
              <JobDetailPanel title="Ngữ cảnh từ điển" value={contextPack?.dictionaryContext ?? 'Không có'} />
              <JobDetailPanel title="Bộ nhớ ứng viên" value={contextPack?.candidateMemory ?? 'Không có'} />
              <JobDetailPanel title="Ngữ cảnh đại từ" value={contextPack?.pronounContext ?? 'Không có'} />
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              <JobDetailPanel title="Tác vụ" value={props.detail.job} />
              <JobDetailPanel title="Dữ liệu đầu vào" value={props.detail.job.data} />
              <JobDetailPanel title="Tiến độ" value={props.detail.job.progress} />
              <JobDetailPanel title="Giá trị trả về" value={props.detail.job.returnValue} />
              <div className="lg:col-span-2">
                <JobDetailPanel title="JSON chi tiết đầy đủ" value={props.detail} />
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}

function BatchTranslationsDetail(props: {
  items: OpsJobDetail['batchTranslations'];
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">Các dòng trong lô</div>
          <div className="mt-1 text-sm font-semibold text-foreground">
            {props.items.length.toLocaleString('vi-VN')} bản dịch trong tác vụ này
          </div>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {props.items.map((item) => (
          <div key={item.translationId} className="rounded-lg border border-border bg-background p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-xs font-black text-muted-foreground">#{item.translationId}</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  {item.translation?.instanceId ?? 'Không rõ instance'}
                </div>
                <div className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                  {item.translation?.englishText ?? 'Không tìm thấy bản tiếng Anh cho mục này trong lô.'}
                </div>
              </div>
              <Link
                href={item.workspaceHref}
                className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở
              </Link>
            </div>
            {item.generatedText ? (
              <div className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2 text-xs leading-5 text-foreground/80">
                {item.generatedText}
              </div>
            ) : null}
            {item.validationWarnings.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {item.validationWarnings.map((warning) => (
                  <RiskBadge key={warning} label={warning} />
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function ApprovalResultsDetail(props: {
  items: EvaluationApprovalResult[];
  batchTranslations: OpsJobDetail['batchTranslations'];
  approveRequested: boolean;
}) {
  const workspaceHrefByTranslationId = new Map(
    props.batchTranslations.map((item) => [item.translationId, item.workspaceHref])
  );
  const needsAttention = props.items.filter((item) =>
    props.approveRequested ? item.approvalStatus !== 'approved' : item.approvalStatus === 'blocked'
  );
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">
        {props.approveRequested ? 'Kết quả duyệt sau chấm điểm' : 'Kết quả chỉ chấm điểm'}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {props.items.map((item) => {
          const workspaceHref =
            workspaceHrefByTranslationId.get(item.translationId) ??
            buildWorkspaceFocusHref({ translationId: item.translationId });
          const displayStatus =
            !props.approveRequested && item.approvalStatus === 'skipped'
              ? 'Đã chấm điểm'
              : { approved: 'Đã duyệt', blocked: 'Bị chặn', skipped: 'Bỏ qua' }[item.approvalStatus];
          return (
            <Link
              key={`${item.translationId}:${item.approvalStatus}`}
              href={workspaceHref}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-black transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                item.approvalStatus === 'approved'
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                  : item.approvalStatus === 'blocked'
                    ? 'border-amber-500/25 bg-amber-500/10 text-amber-800'
                    : props.approveRequested
                      ? 'border-border bg-muted text-muted-foreground'
                      : 'border-blue-500/25 bg-blue-500/10 text-blue-700'
              )}
            >
              #{item.translationId} {displayStatus}
              <ExternalLink className="h-3 w-3" />
            </Link>
          );
        })}
      </div>
      {needsAttention.length > 0 ? (
        <div className="mt-3 space-y-2">
          {needsAttention.map((item) => {
            const workspaceHref =
              workspaceHrefByTranslationId.get(item.translationId) ??
              buildWorkspaceFocusHref({ translationId: item.translationId });
            return (
              <div
                key={item.translationId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900"
              >
                <span>
                  #{item.translationId}: {item.blockedReason ?? (item.approvalStatus === 'blocked' ? 'Bị chặn bởi bộ kiểm tra chấm điểm.' : props.approveRequested ? 'Worker chấm điểm đã bỏ qua.' : 'Chỉ chấm điểm; lượt chạy này không yêu cầu duyệt.')}
                </span>
                <Link
                  href={workspaceHref}
                  className="inline-flex min-h-9 items-center gap-1 rounded-md border border-amber-700/20 bg-background/70 px-2 py-1 font-black text-amber-900 transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Mở
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function ScoresDetail(props: {
  scores: OpsJobDetail['scores'];
  options: OpsJobDetail['options'];
}) {
  if (props.scores.length === 0) {
    return (
      <div className="grid gap-3">
        <div className="rounded-lg border border-border bg-card px-4 py-4 text-sm text-muted-foreground">
          Tác vụ này chưa có điểm AI nào được lưu. Vẫn có thể sao chép các phương án bên dưới làm ngữ cảnh nguồn.
        </div>
        {props.options.map((option) => (
          <JobDetailPanel
            key={option.optionKey}
            title={`${option.optionKey} - ${option.sourceLabel}`}
            value={option.suggestedText}
          />
        ))}
      </div>
    );
  }

  const notScoredCount = props.scores.filter(isOpsScoreNotScored).length;
  const scoredCount = props.scores.length - notScoredCount;

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs font-bold text-muted-foreground">
        Đã chấm điểm {scoredCount}, chưa chấm điểm {notScoredCount}
      </div>
      {props.scores.map((score) => (
        <div key={`${score.optionKey ?? score.text}:${score.rank}`} className="rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-black text-muted-foreground">
                Hạng #{score.rank}
              </span>
              <span className={cn(
                'rounded-full border px-2 py-0.5 text-xs font-black',
                isOpsScoreNotScored(score)
                  ? 'border-slate-300 bg-slate-100 text-slate-700'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
              )}>
                {formatOpsScoreLabel(score)}
              </span>
              {score.isRecommended ? (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-black text-amber-800">
                  Đề xuất
                </span>
              ) : null}
              {score.optionKey ? (
                <span className="rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-xs font-black text-blue-700">
                  {score.optionKey}
                </span>
              ) : null}
            </div>
            <div className="text-xs font-semibold text-muted-foreground">{score.sourceLabel ?? score.source ?? 'Không rõ nguồn'}</div>
          </div>

          <div className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 text-sm font-semibold text-foreground">
            {score.text}
          </div>
          {isOpsScoreNotScored(score) ? (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900">
              <span className="font-black">{formatNotScoredCategory(score.notScoredReasonCategory)}:</span>{' '}
              {score.notScoredReason ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'Bộ chấm điểm không trả về điểm dùng được.'}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(score.riskFlags ?? []).length > 0 ? (
              (score.riskFlags ?? []).map((flag) => <RiskBadge key={flag} label={flag} />)
            ) : (
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-700">
                không có cờ rủi ro
              </span>
            )}
            {score.languageStatus ? <RiskBadge label={`language:${score.languageStatus}`} /> : null}
            {score.formatStatus ? <RiskBadge label={`format:${score.formatStatus}`} /> : null}
          </div>

          {(score.groundingWarnings ?? []).length > 0 ? (
            <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
              Cảnh báo đối chiếu nguồn: {(score.groundingWarnings ?? []).join(', ')}
            </div>
          ) : null}

          {score.autoApproveBlockedReason ? (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800">
              {score.autoApproveBlockedReason}
            </div>
          ) : null}

          <div className="mt-3">
            <JobDetailPanel
              title="Thời gian chấm điểm"
              value={{
                contextBuild: formatDuration(score.contextBuildMs),
                ollamaQueueWait: formatDuration(score.ollamaQueueWaitMs),
                llmEvaluation: formatDuration(score.llmEvalMs),
                parse: formatDuration(score.parseMs),
                retry: formatDuration(score.retryMs),
                finalize: formatDuration(score.finalizeMs),
                total: formatDuration(score.totalMs),
                mode: score.evaluationMode ?? 'unknown',
                taskId: score.evaluationJobId ?? 'unknown',
                taskName: score.evaluationJobName ?? 'unknown',
                taskQueuedAt: score.evaluationJobCreatedAt ?? 'unknown',
                runCircuitKey: score.evaluationRunCircuitKey ?? 'none',
                thinking: score.thinkingEnabled === true ? 'enabled' : score.thinkingEnabled === false ? 'disabled' : 'unknown',
                llmAttemptCount: score.llmAttemptCount ?? 0,
                llmScoredOptionCount: score.llmScoredOptionCount ?? 0,
                deterministicScoredOptionCount: score.deterministicScoredOptionCount ?? 0,
                missingLlmOptionCount: score.missingLlmOptionCount ?? 0,
                fallbackReason: score.llmFallbackReason ?? 'None',
                deepEvaluateReason: score.deepEvaluateReason ?? 'None',
              }}
            />
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <JobDetailPanel title="Lập luận" value={score.reasoning} />
            <JobDetailPanel title="Tiêu chí chấm" value={score.rubric ?? 'Chưa ghi nhận tiêu chí chấm.'} />
          </div>
        </div>
      ))}
    </div>
  );
}

function DetailField(props: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">{props.label}</div>
      <div className="mt-2 break-words text-sm font-semibold text-foreground">{props.value}</div>
    </div>
  );
}

function RiskBadge(props: { label: string }) {
  const risky = !props.label.includes('pass') && !props.label.includes('vietnamese');
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-xs font-bold',
        risky
          ? 'border-amber-500/25 bg-amber-500/10 text-amber-800'
          : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
      )}
    >
      {props.label}
    </span>
  );
}

function FullTranslatePanel(props: {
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

function RagOllamaHealthPanel(props: {
  health: RagOllamaHealthReport | null;
  loading: boolean;
  error: string | null;
  warmupLoading: boolean;
  lastWarmup: RagOllamaWarmupSnapshot | null;
  chatProviderSwitching: ChatProviderSetting | null;
  onRefresh: () => void;
  onWarmup: () => void;
  onSetChatProvider: (provider: ChatProviderSetting) => void;
  onOpenJob: (jobId: string) => void;
}) {
  const evaluationDiagnostics = props.health?.evaluationDiagnostics;
  const retrievalTraceDiagnostics = props.health?.retrievalTraceDiagnostics;
  const chat = props.health?.ollamaChat;
  const embed = props.health?.ollama;
  const topEvaluationTimeout = evaluationDiagnostics?.timeoutSourceLeader
    ? [evaluationDiagnostics.timeoutSourceLeader.source, evaluationDiagnostics.timeoutSourceLeader.count] as const
    : getTopCountEntry(evaluationDiagnostics?.timeoutCounts);
  const topTraceTimeout = getTopCountEntry(retrievalTraceDiagnostics?.timeoutCounts);
  const topLatency =
    getHighestP95Entry(evaluationDiagnostics?.sourceLatency) ??
    getHighestP95Entry(retrievalTraceDiagnostics?.sourceLatency);
  const cacheSources = props.health?.cacheDiagnostics?.sources ?? {};
  const cacheSourceValues = Object.values(cacheSources);
  const cacheTotal = cacheSourceValues.reduce((sum, source) => sum + (source.total ?? 0), 0);
  const cacheHits = cacheSourceValues.reduce((sum, source) => sum + (source.hits ?? 0), 0);
  const cacheHitRate = cacheTotal > 0 ? cacheHits / cacheTotal : null;
  const approvedMemoryCache = cacheSources.approved_memory;
  const dictionaryCache = cacheSources.dictionary_vector_lexical;
  const rerankCache = cacheSources.cross_encoder_rerank;
  const slowestRows = evaluationDiagnostics?.slowestRows ?? [];
  const activeChatProvider = chat?.activeProvider ?? null;
  const canUseNineRouter = chat?.nineRouter?.configured === true;
  const activeChatModel = chat?.chatModel;
  const providerOrderText = formatProviderOrder(chat?.providerOrder);
  const rerankModel = props.health?.ragQuality?.rerank.modelName ?? 'Chưa báo cáo';
  const rerankFallbacks = retrievalTraceDiagnostics?.rerankFallbacks ?? 0;
  const ragProviderStatus: RagHealthStatus = embed?.ok
    ? rerankFallbacks > 0
      ? 'unknown'
      : 'ok'
    : embed
      ? 'degraded'
      : 'unknown';
  const healthSummary = topEvaluationTimeout
    ? `${formatSourceName(topEvaluationTimeout[0])}: ${topEvaluationTimeout[1]} lần quá thời gian`
    : topTraceTimeout
      ? `${formatSourceName(topTraceTimeout[0])}: ${topTraceTimeout[1]} lần trace quá thời gian`
      : 'Gần đây không có nguồn nào quá thời gian';

  return (
    <section className="rounded-xl border border-border bg-card px-4 py-4 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-blue-700">
            <Activity className="h-4 w-4" />
            Tình trạng nhà cung cấp AI
          </div>
          <p className="mt-1 text-sm font-semibold text-muted-foreground">
            Tình trạng nhà cung cấp chat và các thành phần RAG cục bộ lấy từ `/api/ai/rag-health`; chỉ để tham khảo, không thay đổi quy tắc tự động duyệt.
          </p>
          {props.health?.checkedAt ? (
            <p className="mt-1 text-xs font-semibold text-muted-foreground">
              Kiểm tra lúc {formatDate(props.health.checkedAt)}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={props.onWarmup}
            disabled={props.warmupLoading}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bot className={cn('h-4 w-4', props.warmupLoading ? 'animate-pulse' : '')} />
            Làm nóng mô hình
          </button>
          <button
            type="button"
            onClick={props.onRefresh}
            disabled={props.loading}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCcw className={cn('h-4 w-4', props.loading ? 'animate-spin' : '')} />
            Làm mới tình trạng
          </button>
        </div>
      </div>

      {props.error ? (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
          {props.error}
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7">
        <div className={cn('rounded-lg border px-3 py-3', getHealthStatusTone(chat?.status, chat?.ok))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Nhà cung cấp chat</div>
          <div className="mt-1 truncate text-sm font-black">{formatProviderName(activeChatProvider)}</div>
          <div className="mt-1 text-xs font-semibold">
            {chat ? `${activeChatModel ?? 'Không rõ mô hình'} | ${chat.status.replace(/_/g, ' ')} | ${formatLatency(chat.latencyMs)}` : 'Chưa tải'}
          </div>
          <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
            Thứ tự: {providerOrderText}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(['9router', 'ollama'] as const).map((provider) => {
              const active = activeChatProvider === provider;
              const switching = props.chatProviderSwitching === provider;
              const disabled = Boolean(props.chatProviderSwitching) || active || (provider === '9router' && !canUseNineRouter);
              return (
                <button
                  key={provider}
                  type="button"
                  onClick={() => props.onSetChatProvider(provider)}
                  disabled={disabled}
                  className={cn(
                    'inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md border px-2 py-1 text-[11px] font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
                    active
                      ? 'border-current bg-white/40 text-current'
                      : 'border-current/25 bg-white/20 hover:bg-white/35'
                  )}
                  title={provider === '9router' ? 'Dùng 9Router để chat/chấm điểm/dịch, dự phòng bằng Ollama' : 'Chỉ dùng Ollama cục bộ để chat/chấm điểm/dịch'}
                >
                  {switching ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                  {formatProviderName(provider)}
                </button>
              );
            })}
          </div>
          {chat?.nineRouter ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              9Router: {chat.nineRouter.configured
                ? `${chat.nineRouter.modelName} | ${chat.nineRouter.status.replace(/_/g, ' ')} | ${formatLatency(chat.nineRouter.latencyMs)} | lượt ${chat.nineRouter.slots?.active ?? 0}/${chat.nineRouter.slots?.maxConcurrent ?? 1}, đang chờ ${chat.nineRouter.slots?.waiting ?? 0} | rpm ${chat.nineRouter.slots?.requestsPerMinute ?? 30}/${chat.nineRouter.slots?.windowSeconds ?? 60}s`
                : 'chưa cấu hình'}
            </div>
          ) : null}
          {chat?.openModel && chat.providerOrder?.includes('openmodel') ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              OpenModel: {chat.openModel.configured
                ? `${chat.openModel.modelName} | ${chat.openModel.status.replace(/_/g, ' ')} | ${formatLatency(chat.openModel.latencyMs)} | lượt ${chat.openModel.slots?.active ?? 0}/${chat.openModel.slots?.maxConcurrent ?? 1}, đang chờ ${chat.openModel.slots?.waiting ?? 0} | rpm ${chat.openModel.slots?.requestsPerMinute ?? 9}/${chat.openModel.slots?.windowSeconds ?? 60}s`
                : 'chưa cấu hình'}
            </div>
          ) : null}
          {chat?.loadedModelStatus ? (
            <div className="mt-1 text-[11px] font-semibold opacity-85">
              Mô hình đã nạp: {chat.loadedModelStatus.replace(/_/g, ' ')} | lượt cục bộ {chat.localChatSlots?.active ?? 0}/{chat.localChatSlots?.maxConcurrent ?? 1}, đang chờ {chat.localChatSlots?.waiting ?? 0}
            </div>
          ) : null}
          {chat?.usesDedicatedEvaluationModel ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              Mô hình chấm điểm riêng; chat chung dùng {chat.generalChatModel}.
            </div>
          ) : (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              Giống mô hình chat chung.
            </div>
          )}
          {chat?.skippedReason || chat?.error ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">{chat.skippedReason ?? chat.error}</div>
          ) : null}
        </div>
        <div className={cn('rounded-lg border px-3 py-3', getHealthStatusTone(ragProviderStatus))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Nhà cung cấp RAG</div>
          <div className="mt-1 truncate text-sm font-black">Ollama</div>
          <div className="mt-1 text-xs font-semibold">
            Embed: {embed?.embeddingModel ?? 'Đang kiểm tra…'}
          </div>
          <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
            Rerank: {rerankModel}
          </div>
          <div className="mt-1 text-[11px] font-semibold opacity-85">
            Kiểm tra nhanh embedding: {embed ? (embed.embeddingSmokeTest ? 'đạt' : 'thất bại') : 'chưa tải'} | rerank dự phòng {rerankFallbacks.toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] font-semibold opacity-85">
            Lượt RAG {embed?.ragSlots?.active ?? 0}/{embed?.ragSlots?.maxConcurrent ?? 1}, đang chờ {embed?.ragSlots?.waiting ?? 0}
          </div>
        </div>
        <div className={cn('rounded-lg border px-3 py-3', embed ? getHealthStatusTone(embed.ok ? 'ok' : 'degraded', embed.ok) : getHealthStatusTone('unknown'))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Mô hình embedding</div>
          <div className="mt-1 truncate text-sm font-black">{embed?.embeddingModel ?? 'Đang kiểm tra…'}</div>
          <div className="mt-1 text-xs font-semibold">
            {embed ? `${embed.ok ? 'ổn' : 'suy giảm'} | ${formatLatency(embed.latencyMs)} | số chiều ${embed.observedEmbeddingDimensions ?? '-'} / ${embed.expectedEmbeddingDimensions}` : 'Chưa tải'}
          </div>
          {embed?.error ? <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">{embed.error}</div> : null}
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Chấm điểm gần đây</div>
          <div className="mt-1 text-sm font-black text-foreground">
            {(evaluationDiagnostics?.recentJobCount ?? 0).toLocaleString('vi-VN')} tác vụ
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {(evaluationDiagnostics?.fallbackRows ?? 0).toLocaleString('vi-VN')} dòng dự phòng | {(evaluationDiagnostics?.rowTimeoutRows ?? 0).toLocaleString('vi-VN')} dòng quá thời gian
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Hàng đợi: {evaluationDiagnostics?.evaluationQueue?.active ?? evaluationDiagnostics?.queueHealth.active ?? 0} đang chạy, {evaluationDiagnostics?.evaluationQueue?.waiting ?? evaluationDiagnostics?.queueHealth.waiting ?? 0} đang chờ | lượt cục bộ {evaluationDiagnostics?.localChatSlots?.active ?? 0}/{evaluationDiagnostics?.localChatSlots?.maxConcurrent ?? 1}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Dự phòng chất lượng: {(evaluationDiagnostics?.qualityFallbackRows ?? 0).toLocaleString('vi-VN')} | Dự phòng độ trễ: {(evaluationDiagnostics?.latencyFallbackRows ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Bỏ qua bộ nhớ đã duyệt: {(evaluationDiagnostics?.approvedMemorySkippedRows ?? 0).toLocaleString('vi-VN')}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Nguồn quá thời gian nhiều nhất</div>
          <div className="mt-1 truncate text-sm font-black text-foreground">{healthSummary}</div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            Rerank dự phòng trong trace: {(retrievalTraceDiagnostics?.rerankFallbacks ?? 0).toLocaleString('vi-VN')}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Độ trễ nguồn p95</div>
          <div className="mt-1 truncate text-sm font-black text-foreground">
            {topLatency ? `${formatSourceName(topLatency[0])}: ${formatLatency(topLatency[1].p95Ms)}` : 'Chưa có mẫu'}
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {topLatency ? `${topLatency[1].samples.toLocaleString('vi-VN')} mẫu` : 'Chạy chấm điểm để thu thập mẫu'}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Tỉ lệ trúng cache</div>
          <div className="mt-1 text-sm font-black text-foreground">
            {formatPercent(cacheHitRate)}
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {cacheTotal > 0 ? `${cacheHits.toLocaleString('vi-VN')} / ${cacheTotal.toLocaleString('vi-VN')} lượt kiểm tra nguồn` : 'Chưa có mẫu cache'}
          </div>
          <div className="mt-1 space-y-0.5 text-[11px] font-semibold text-muted-foreground">
            <div>Bộ nhớ đã duyệt: {formatPercent(approvedMemoryCache?.hitRate)}</div>
            <div>Từ điển: {formatPercent(dictionaryCache?.hitRate)}</div>
            <div>Rerank: {rerankCache?.cacheable === false ? 'không cache được' : formatPercent(rerankCache?.hitRate)}</div>
          </div>
        </div>
      </div>

      {props.lastWarmup ? (
        <div className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800">
          <div className="font-black uppercase tracking-[0.16em]">Lần làm nóng Ollama gần nhất</div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Chat: {formatLatency(props.lastWarmup.before.chatLatencyMs)} -&gt; {formatLatency(props.lastWarmup.after.chat.latencyMs)}
              {props.lastWarmup.after.chat.status === 'skipped_busy'
                ? ` (bỏ qua: ${props.lastWarmup.after.chat.error ?? 'đang bận'})`
                : props.lastWarmup.after.chat.ok
                  ? ''
                  : ` (${props.lastWarmup.after.chat.error ?? 'thất bại'})`}
            </span>
            <span>
              Embed: {formatLatency(props.lastWarmup.before.embedLatencyMs)} -&gt; {formatLatency(props.lastWarmup.after.embed.latencyMs)}
              {props.lastWarmup.after.embed.ok ? '' : ` (${props.lastWarmup.after.embed.error ?? 'thất bại'})`}
            </span>
            <span>Lúc {formatDate(props.lastWarmup.after.warmedAt)}</span>
          </div>
        </div>
      ) : null}

      {slowestRows.length > 0 ? (
        <div className="mt-4 rounded-lg border border-border bg-muted/20 p-3">
          <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">Dòng chạy chậm gần đây</div>
          <div className="grid gap-2 xl:grid-cols-2">
            {slowestRows.slice(0, 4).map((row) => (
              <div key={`${row.jobId}:${row.translationId}`} className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-xs font-black text-foreground">#{row.translationId}</div>
                  <div className="text-xs font-bold text-muted-foreground">{formatLatency(row.durationMs)}</div>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
                  Chế độ: {row.evaluationMode ?? 'không rõ'} | Suy luận: {row.thinkingEnabled === true ? 'bật' : row.thinkingEnabled === false ? 'tắt' : 'không rõ'} | Dự phòng: {row.qualityFallbackReason ?? row.fallbackReason ?? 'không có'} | Quá thời gian: {formatTimingSourceList(row.timedOutSources)}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link
                    href={buildWorkspaceFocusHref({ translationId: row.translationId })}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-secondary px-2 py-1 text-[11px] font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Không gian dịch <ExternalLink className="h-3 w-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => props.onOpenJob(row.jobId)}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-1 text-[11px] font-bold text-blue-700 transition hover:bg-blue-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Chi tiết tác vụ
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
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

function JobDetailPanel(props: { title: string; value: unknown }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">{props.title}</div>
      <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-foreground/80">
        {formatDetailValue(props.value)}
      </pre>
    </div>
  );
}

function EvaluationSourceTimingPanel(props: {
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
