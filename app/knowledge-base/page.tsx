'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  Info,
  Layers,
  Play,
  RefreshCcw,
  Search,
  Server,
  ShieldAlert,
  Square,
  TerminalSquare,
  XCircle,
} from 'lucide-react';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import {
  buildKnowledgeSyncUiProgress,
  formatKnowledgeCount,
  getKnowledgeSyncPhaseLabel,
  readKnowledgeProgressNumber,
  readKnowledgeProgressString,
  type KnowledgeSyncPhase,
  type KnowledgeSyncUiProgress,
} from '@/lib/knowledge-sync-progress';
import {
  buildTranslationReviewAudit,
  type ReviewGlossaryEntry,
  type TranslationReviewAudit,
} from '@/lib/translation-review-audit';

type KnowledgeSyncAction =
  | 'dry_run'
  | 'upsert_all'
  | 'embed_changed'
  | 'upsert_and_embed'
  | 'sync_wiki_delta'
  | 'sync_wiki_full'
  | 'sync_wiki_delta_and_embed';

type KnowledgeStats = {
  total: number;
  tuning: number;
  wiki: number;
  embedded: number;
  unembedded: number;
  embeddedTuning: number;
  embeddedWiki: number;
  unembeddedTuning: number;
  unembeddedWiki: number;
};

type KnowledgeSyncLatestJob = {
  id: string;
  action: KnowledgeSyncAction | null;
  status: string;
  progress: Record<string, unknown> | null;
};

type KnowledgeSyncStatus = {
  stats: KnowledgeStats;
  latestJob: KnowledgeSyncLatestJob | null;
};

type WikiRunBadge = 'Complete' | 'Delta' | 'Limited' | 'Incomplete' | 'Needs Embed' | 'Legacy' | 'Superseded';

type WikiRunSummary = {
  id: string;
  mode: string;
  receivedCount: number;
  processedCount: number;
  insertedCount: number;
  changedCount: number;
  unchangedCount: number;
  missingCount: number;
  pendingVectorRefresh: boolean;
  summary: Record<string, unknown>;
  badge: WikiRunBadge;
  fingerprint?: string;
  needsEmbed?: boolean;
  supersededBy?: string | null;
  createdAt: string;
  updatedAt: string;
  displayGroupKey?: string;
  bucket?: string;
};

type WikiRunGroup = {
  key: string;
  bucket: string;
  namespaceScope?: string | null;
  latest: WikiRunSummary;
  historyCount: number;
  runIds: string[];
  minCreatedAt: string;
  maxCreatedAt: string;
  latestRevisionId: number | null;
  latestRevisionTimestamp: string | null;
};

type WikiFreshness = {
  status: 'up_to_date' | 'behind' | 'needs_delta' | 'unknown';
  latestDbRevisionTimestamp: string | null;
  latestRecentChangeTimestamp: string | null;
  latestRecentChangeTitle: string | null;
  latestRecentChangeRevisionId: number | null;
  behindSeconds: number | null;
  checkedAt: string;
  error?: string;
  namespaceScope?: 'main';
  namespaceIds?: number[];
  excludedRecentChanges?: Array<{
    title: string;
    timestamp: string;
    revisionId: number | null;
    namespaceId: number | null;
  }>;
  stalePages: Array<{
    title: string;
    apiRevisionId: number | null;
    apiTimestamp: string;
    dbRevisionId: number | null;
    dbTimestamp: string | null;
    sourceUrl: string;
  }>;
};

type WikiRunsDatabaseSummary = {
  name: string;
  physicalDatabaseCount: number;
  note: string;
  activeWikiRows: number;
  activeTuningRows: number;
  pendingWikiEmbeddings: number;
  pendingTuningEmbeddings: number;
  latestWikiRevisionTimestamp: string | null;
  latestLocalDumpTimestamp: string | null;
  wikiFreshness?: WikiFreshness | null;
  activeWikiSourceMix: Array<{
    sourceLabel: string;
    sourceConfidence?: string | null;
    namespaceScope?: string | null;
    rows: number;
  }>;
  currentCoverage?: Array<{
    sourceConfidence: string;
    rows: number;
  }>;
  sourceObservationCoverage?: Array<{
    sourceLabel: string;
    coverageState: string;
    rows: number;
  }>;
};

type WikiRunsResponse = {
  runs: WikiRunSummary[];
  groups?: WikiRunGroup[];
  database: WikiRunsDatabaseSummary | null;
};

type WikiKnowledgeSample = {
  id: number;
  title: string;
  sourceKey: string;
  sourceUrl: string | null;
  canonicalSourceLabel?: string | null;
  canonicalSourceMode?: string | null;
  sourceConfidence?: string | null;
  wikiRevisionId: number | null;
  wikiRevisionTimestamp: string | null;
  contextKind: string | null;
  chunkIndex: number;
  totalChunks: number;
  knowledgeLifecycle: string;
  lastImportState: string;
  summaryPreview: string;
};

type WikiSourceObservation = NonNullable<NonNullable<WikiRunDetail['titleLookup']>['observations']>[number];

type WikiRunPruneResult = {
  dryRun: boolean;
  refused?: boolean;
  message?: string;
  scanned?: number;
  pruned?: number;
  olderThanDays?: number;
  keepRecentDeltas?: number;
  cutoff?: string;
  candidates?: Array<{
    id: string;
    bucket: string;
    createdAt: string;
    supersededBy: string;
  }>;
};

type WikiRunDetail = {
  run: Omit<WikiRunSummary, 'badge'>;
  counters: {
    byState: Record<string, number>;
    byContextKind: Record<string, number>;
    counterSource?: 'summary' | 'current_db';
    latestRevision: {
      maxRevisionTimestamp: string | null;
      maxRevisionId: number | null;
    };
  };
  samples: {
    importedPages: WikiKnowledgeSample[];
    sampleSource?: 'summary' | 'current_db';
  };
  titleLookup: {
    query: string;
    matches: WikiKnowledgeSample[];
    observations?: Array<{
      sourceKey: string;
      chunkIndex: number;
      totalChunks: number;
      sourceLabel: string;
      sourceMode: string;
      coverageState: string;
      title: string;
      sourceUrl: string | null;
      wikiRevisionId: number | null;
      wikiRevisionTimestamp: string | null;
      contextKind: string | null;
      summaryPreview: string;
    }>;
  } | null;
};

type RagQualityLabResult = {
  translation?: {
    id: number;
    instanceId: string;
    dlcTag?: string | null;
    englishText?: string | null;
    vietnameseText?: string | null;
  };
  options?: Array<{
    id: number;
    suggestedText?: string | null;
    score?: number | null;
    scorePercent?: number | null;
    isRecommended?: boolean | null;
    autoApproveEligible?: boolean | null;
  }>;
  candidateScores?: Array<{
    id?: string;
    score?: number;
    rank?: number;
    reasoning?: string;
  }>;
  contextPack?: {
    sourceMeta?: string;
    glossaryText?: string;
    glossaryMatches?: ReviewGlossaryEntry[];
    dictionaryContext?: string;
    gameKnowledgeContext?: string;
    selectedEvidence?: Array<{
      id: string;
      kind: string;
      trustLevel: string;
      sourceLabel: string;
      referenceText: string;
      fusionScore?: number;
    }>;
    evidenceWarnings?: string[];
    qualityWarnings?: string[];
    operationalWarnings?: string[];
  };
  diagnostics?: Record<string, unknown>;
  latestTrace?: Record<string, unknown> | null;
  renderedFallbackPrompt?: string;
  ragQuality?: Record<string, unknown> | null;
};

type RagMaintenanceStatus = {
  blockers?: string[];
  warnings?: string[];
  memoryTrustState?: 'bootstrap' | 'trusted';
  memoryTrustReasons?: string[];
  recommendedNextActions?: string[];
  trustThresholds?: {
    minMemoryRows: number;
    minEvalCases: number;
    minRecallAtSelected: number;
    minApprovedEvidenceCoverage: number;
    maxWarningRate: number;
  };
  semanticBackfill?: {
    recommended: boolean;
    missingApprovedMemory: number;
    suggestedLimit: number;
  };
  semanticMemory?: {
    semanticMemoryRows: number;
    approvedTranslations: number;
    missingApprovedMemory: number;
  };
  ragQuality?: {
    traces?: {
      total: number;
      warningTraces: number;
      latestAt: string | null;
    };
    evaluationCases?: {
      total: number;
      latestUpdatedAt: string | null;
    };
    latestMetrics?: {
      runId: number;
      createdAt: string;
      evaluatedCases: number;
      metrics: Record<string, unknown>;
    } | null;
  };
};

type KnowledgeLog = {
  msg: string;
  type: 'info' | 'success' | 'error' | 'warning' | 'progress';
  time: string;
};

const EMPTY_STATS: KnowledgeStats = {
  total: 0,
  tuning: 0,
  wiki: 0,
  embedded: 0,
  unembedded: 0,
  embeddedTuning: 0,
  embeddedWiki: 0,
  unembeddedTuning: 0,
  unembeddedWiki: 0,
};

const ACTION_META: Record<KnowledgeSyncAction, {
  label: string;
  shortLabel: string;
  description: string;
  group: 'primary' | 'secondary' | 'advanced';
}> = {
  dry_run: {
    label: 'Chạy thử',
    shortLabel: 'Chạy thử',
    description: 'Đọc bản dump wiki cục bộ và tuning XML mà không ghi dòng hay embedding nào.',
    group: 'secondary',
  },
  upsert_all: {
    label: 'Nạp nguồn cục bộ',
    shortLabel: 'Nạp',
    description: 'Gộp bản dump wiki cục bộ và tuning XML vào kho tri thức, không tạo embedding.',
    group: 'advanced',
  },
  embed_changed: {
    label: 'Embed dòng chờ',
    shortLabel: 'Embed',
    description: 'Tạo vector cho các dòng đang dùng chưa có embedding.',
    group: 'secondary',
  },
  upsert_and_embed: {
    label: 'Đồng bộ toàn bộ',
    shortLabel: 'Đồng bộ toàn bộ',
    description: 'Lấy nền từ bản dump wiki cục bộ và tuning XML, rồi embed các dòng đang chờ.',
    group: 'primary',
  },
  sync_wiki_delta: {
    label: 'Chỉ delta wiki',
    shortLabel: 'Delta wiki',
    description: 'Lấy các thay đổi gần đây trên wiki Fandom, chỉ gộp dòng, không tạo embedding.',
    group: 'advanced',
  },
  sync_wiki_full: {
    label: 'Ảnh chụp wiki toàn bộ',
    shortLabel: 'Wiki toàn bộ',
    description: 'Quét toàn bộ qua API (nâng cao). Có thể đánh dấu dòng wiki cũ là bị thiếu.',
    group: 'advanced',
  },
  sync_wiki_delta_and_embed: {
    label: 'Delta + Embed',
    shortLabel: 'Delta + Embed',
    description: 'Cập nhật định kỳ đề xuất: lấy thay đổi wiki gần đây, rồi embed các dòng đang chờ.',
    group: 'primary',
  },
};

const PHASE_STEPS: Array<{ phase: KnowledgeSyncPhase; label: string }> = [
  { phase: 'queued', label: 'Đang chờ' },
  { phase: 'parsing_wiki', label: 'Đang đọc' },
  { phase: 'upserting', label: 'Đang nạp' },
  { phase: 'embedding', label: 'Đang embed' },
  { phase: 'completed', label: 'Hoàn tất' },
];

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function getPhaseStepIndex(phase: KnowledgeSyncPhase): number {
  switch (phase) {
    case 'queued':
      return 0;
    case 'parsing_wiki':
    case 'parsing_tuning':
    case 'syncing_wiki_api':
      return 1;
    case 'upserting':
      return 2;
    case 'embedding':
      return 3;
    case 'completed':
      return 4;
    default:
      return -1;
  }
}

function isRunningStatus(status: string | null | undefined): boolean {
  return status === 'active' || status === 'waiting' || status === 'delayed';
}

async function fetchKnowledgeStatus(): Promise<KnowledgeSyncStatus> {
  const response = await fetch('/api/etl/knowledge-sync', { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? 'Không tải được trạng thái đồng bộ kho tri thức.');
  }
  return payload.data as KnowledgeSyncStatus;
}

async function fetchWikiRuns(limit = 8, includeSuperseded = false): Promise<WikiRunsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (includeSuperseded) params.set('includeSuperseded', '1');
  const response = await fetch(`/api/knowledge/wiki-runs?${params.toString()}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? 'Không tải được kiểm tra nhập wiki.');
  }
  return {
    runs: payload.data.runs as WikiRunSummary[],
    groups: Array.isArray(payload.data.groups) ? (payload.data.groups as WikiRunGroup[]) : undefined,
    database: (payload.data.database ?? null) as WikiRunsDatabaseSummary | null,
  };
}

async function pruneArchivedWikiRuns(input: {
  dryRun: boolean;
  confirm?: string;
  olderThanDays?: number;
  keepRecentDeltas?: number;
}): Promise<WikiRunPruneResult> {
  const response = await fetch('/api/knowledge/wiki-runs/prune-archived', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? 'Không dọn được các lượt chạy wiki đã lưu trữ.');
  }
  return payload.data as WikiRunPruneResult;
}

async function fetchWikiRunDetail(runId: string, title?: string): Promise<WikiRunDetail> {
  const params = new URLSearchParams();
  if (title?.trim()) params.set('title', title.trim());
  const query = params.toString();
  const response = await fetch(`/api/knowledge/wiki-runs/${encodeURIComponent(runId)}${query ? `?${query}` : ''}`, {
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? 'Không tải được chi tiết lượt nhập wiki.');
  }
  return payload.data as WikiRunDetail;
}

function getProgressPercent(progress: KnowledgeSyncUiProgress | null): number {
  if (!progress?.isDeterminate || !progress.total || progress.total <= 0 || progress.processed === null) {
    return 0;
  }
  return Math.min(100, Math.round((progress.processed / progress.total) * 100));
}

function buildIdleProgress(stats: KnowledgeStats): KnowledgeSyncUiProgress {
  return {
    phase: 'idle',
    action: null,
    jobId: null,
    processed: stats.embedded,
    total: stats.total,
    remaining: stats.unembedded,
    failed: 0,
    skippedThisRun: 0,
    rate: '0',
    etaSeconds: '0',
    currentBatchSize: null,
    batchStrategy: null,
    timeoutCount: 0,
    lastFallbackReason: '',
    lastLog: '',
    counterLabel: null,
    isDeterminate: stats.total > 0,
  };
}

export default function KnowledgeBasePage() {
  const [stats, setStats] = useState<KnowledgeStats>(EMPTY_STATS);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<KnowledgeSyncUiProgress | null>(null);
  const [logs, setLogs] = useState<KnowledgeLog[]>([]);
  const [confirmWikiFullOpen, setConfirmWikiFullOpen] = useState(false);
  const [auditRefreshNonce, setAuditRefreshNonce] = useState(0);
  const queuedJobIdRef = useRef<string | null>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const addLog = useCallback((msg: string, type: KnowledgeLog['type'] = 'info') => {
    const time = new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLogs((prev) => [...prev, { msg, type, time }].slice(-100));
  }, []);

  const pollQueuedJobStatus = useCallback(async (jobId: string, label: string) => {
    let lastStage = '';
    let lastLog = '';
    let lastCounterLabel = '';
    let lastFallbackReason = '';
    let lastHeartbeatAt = Date.now();
    let lastEmbeddingLogAt = 0;
    let lastEmbeddingSample: { at: number; remaining: number } | null = null;
    const startedAt = Date.now();

    for (;;) {
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      if (queuedJobIdRef.current !== jobId) return;

      try {
        const response = await fetch(`/api/ops/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
        const payload = await response.json().catch(() => null);
        const job = payload?.data?.job;
        const status = typeof job?.status === 'string' ? job.status : null;
        const rawProgress = job?.progress && typeof job.progress === 'object'
          ? job.progress as Record<string, unknown>
          : null;
        const stage = readKnowledgeProgressString(rawProgress, 'stage');
        const remaining = readKnowledgeProgressNumber(rawProgress, 'remaining');

        let rate = '0';
        let etaSeconds = '0';
        if (stage === 'embedding_changed_missing' && remaining !== null) {
          const now = Date.now();
          if (lastEmbeddingSample && lastEmbeddingSample.remaining > remaining) {
            const rowsDone = lastEmbeddingSample.remaining - remaining;
            const elapsedSeconds = Math.max(1, (now - lastEmbeddingSample.at) / 1000);
            const rowsPerMinute = (rowsDone / elapsedSeconds) * 60;
            rate = rowsPerMinute.toFixed(2);
            etaSeconds = rowsPerMinute > 0 ? String(Math.ceil((remaining / rowsPerMinute) * 60)) : '0';
          }
          lastEmbeddingSample = { at: now, remaining };
        }

        const nextProgress = buildKnowledgeSyncUiProgress({
          jobId,
          status,
          progress: rawProgress,
          rate,
          etaSeconds,
        });
        setProgress(nextProgress);

        if (stage && stage !== lastStage) {
          lastStage = stage;
          lastHeartbeatAt = Date.now();
          addLog(`${label}: ${getKnowledgeSyncPhaseLabel(nextProgress.phase)}`, 'progress');
        }

        if (nextProgress.lastLog && nextProgress.lastLog !== lastLog) {
          lastLog = nextProgress.lastLog;
          lastHeartbeatAt = Date.now();
          addLog(`${label}: ${nextProgress.lastLog}`, 'progress');
        }

        if (nextProgress.counterLabel && nextProgress.counterLabel !== lastCounterLabel) {
          lastCounterLabel = nextProgress.counterLabel;
          lastHeartbeatAt = Date.now();
          addLog(`${label}: ${nextProgress.counterLabel}`, 'progress');
        }

        if (nextProgress.lastFallbackReason && nextProgress.lastFallbackReason !== lastFallbackReason) {
          lastFallbackReason = nextProgress.lastFallbackReason;
          lastHeartbeatAt = Date.now();
          addLog(`${label}: ${nextProgress.lastFallbackReason}`, 'warning');
        }

        if (
          nextProgress.phase === 'embedding' &&
          nextProgress.remaining !== null &&
          Date.now() - lastEmbeddingLogAt > 15000
        ) {
          lastEmbeddingLogAt = Date.now();
          lastHeartbeatAt = lastEmbeddingLogAt;
          const etaText = Number(nextProgress.etaSeconds) > 0
            ? ` Còn khoảng ${formatElapsed(Number(nextProgress.etaSeconds) * 1000)}.`
            : '';
          addLog(
            `${label}: đã embed ${formatKnowledgeCount(nextProgress.processed)}/${formatKnowledgeCount(nextProgress.total)}, còn ${formatKnowledgeCount(nextProgress.remaining)}, thất bại ${formatKnowledgeCount(nextProgress.failed)}, bỏ qua ${formatKnowledgeCount(nextProgress.skippedThisRun)}.${etaText}`,
            'progress'
          );
        } else if (stage && Date.now() - lastHeartbeatAt > 30000) {
          lastHeartbeatAt = Date.now();
          addLog(`${label}: vẫn ${getKnowledgeSyncPhaseLabel(nextProgress.phase)} (đã chạy ${formatElapsed(Date.now() - startedAt)})`, 'progress');
        }

        if (status === 'completed') {
          queuedJobIdRef.current = null;
          setIsRunning(false);
          const statusPayload = await fetchKnowledgeStatus();
          setStats(statusPayload.stats);
          setProgress(buildKnowledgeSyncUiProgress({ jobId, status: 'completed', progress: rawProgress }));
          setAuditRefreshNonce((value) => value + 1);
          addLog(`${label}: hoàn tất.`, 'success');
          return;
        }

        if (status === 'failed') {
          queuedJobIdRef.current = null;
          setIsRunning(false);
          const statusPayload = await fetchKnowledgeStatus();
          setStats(statusPayload.stats);
          setProgress(buildKnowledgeSyncUiProgress({ jobId, status: 'failed', progress: rawProgress }));
          setAuditRefreshNonce((value) => value + 1);
          addLog(`${label}: thất bại. Xem chi tiết trong Tác vụ AI để lấy gói gỡ lỗi.`, 'error');
          return;
        }
      } catch {
        addLog(`Không kiểm tra được trạng thái ${label}. Tác vụ AI vẫn giữ trạng thái chính xác.`, 'warning');
      }
    }
  }, [addLog]);

  const refreshKnowledgeStatus = useCallback(async () => {
    try {
      const status = await fetchKnowledgeStatus();
      setStats(status.stats);
      const latestJob = status.latestJob;
      if (latestJob && isRunningStatus(latestJob.status)) {
        queuedJobIdRef.current = latestJob.id;
        setIsRunning(true);
        setProgress(buildKnowledgeSyncUiProgress({
          jobId: latestJob.id,
          status: latestJob.status,
          progress: latestJob.progress,
        }));
        void pollQueuedJobStatus(
          latestJob.id,
          latestJob.action ? ACTION_META[latestJob.action].label : 'Đồng bộ kho tri thức'
        );
      } else if (!queuedJobIdRef.current) {
        setIsRunning(false);
        setProgress(buildIdleProgress(status.stats));
      }
    } catch {
      addLog('Không tải được trạng thái đồng bộ kho tri thức.', 'warning');
    }
  }, [addLog, pollQueuedJobStatus]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void refreshKnowledgeStatus();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [refreshKnowledgeStatus]);

  const queueKnowledgeSync = async (
    action: KnowledgeSyncAction,
    options: { confirmFullSnapshot?: boolean; wikiNamespaceScope?: 'main' | 'fanon' } = {}
  ) => {
    if (isRunning) return;
    if (action === 'sync_wiki_full' && options.confirmFullSnapshot !== true) {
      setConfirmWikiFullOpen(true);
      return;
    }

    setLogs([]);
    const meta = ACTION_META[action];
    addLog(`Đang đưa ${meta.label} của kho tri thức vào hàng đợi…`, 'info');
    addLog(meta.description, action === 'sync_wiki_full' ? 'warning' : 'info');
    if (action.startsWith('sync_wiki_')) {
      addLog(
        `${options.wikiNamespaceScope === 'fanon' ? 'Đồng bộ namespace Fanon' : 'Đồng bộ namespace chính'} dùng sims.fandom.com/api.php. Chế độ delta chỉ gộp dòng.`,
        'info'
      );
    } else {
      addLog('Bản dump wiki mặc định: Sims4_XML/ALL XML/sims_pages_current.xml', 'info');
    }

    try {
      const response = await fetch('/api/etl/knowledge-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          batchSize: 50,
          confirmFullSnapshot: options.confirmFullSnapshot,
          wikiNamespaceScope: options.wikiNamespaceScope ?? 'main',
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error?.message ?? 'Không đưa được đồng bộ kho tri thức vào hàng đợi.');
      }

      const jobId = String(payload?.data?.jobId ?? '');
      queuedJobIdRef.current = jobId || null;
      setIsRunning(Boolean(jobId));
      setProgress(buildKnowledgeSyncUiProgress({
        jobId,
        status: 'waiting',
        progress: { stage: 'starting', action },
      }));
      addLog(`${meta.label} đã vào hàng đợi với tác vụ ${jobId || '(không rõ)'}. Theo dõi chi tiết trong Tác vụ AI.`, 'success');
      if (jobId) {
        void pollQueuedJobStatus(jobId, meta.label);
      }
    } catch (error) {
      addLog(error instanceof Error ? error.message : 'Không đưa được đồng bộ kho tri thức vào hàng đợi.', 'error');
    }
  };

  const stopEmbedding = async () => {
    addLog('Đã yêu cầu dừng tác vụ đồng bộ kho tri thức hiện tại.', 'warning');
    try {
      if (queuedJobIdRef.current) {
        await fetch(`/api/ops/jobs/${encodeURIComponent(queuedJobIdRef.current)}/cancel`, { method: 'POST' });
      }
      queuedJobIdRef.current = null;
      setIsRunning(false);
      await refreshKnowledgeStatus();
    } catch {
      addLog('Không gửi được lệnh dừng.', 'error');
    }
  };

  const activeProgress = progress ?? buildIdleProgress(stats);
  const percentage = getProgressPercent(activeProgress);
  const pendingEmbeddings = activeProgress.phase === 'embedding' && activeProgress.remaining !== null
    ? activeProgress.remaining
    : stats.unembedded;
  const currentPhaseIndex = getPhaseStepIndex(activeProgress.phase);
  const currentActionLabel = activeProgress.action && ACTION_META[activeProgress.action as KnowledgeSyncAction]
    ? ACTION_META[activeProgress.action as KnowledgeSyncAction].label
    : getKnowledgeSyncPhaseLabel(activeProgress.phase);

  const groupedActions = useMemo(() => ({
    primary: (Object.keys(ACTION_META) as KnowledgeSyncAction[]).filter((action) => ACTION_META[action].group === 'primary'),
    secondary: (Object.keys(ACTION_META) as KnowledgeSyncAction[]).filter((action) => ACTION_META[action].group === 'secondary'),
    advanced: (Object.keys(ACTION_META) as KnowledgeSyncAction[]).filter((action) => ACTION_META[action].group === 'advanced'),
  }), []);

  return (
    <AdminPageShell className="bg-[#F4F7F9]">
      <div className="mb-8 rounded-3xl bg-white p-8 shadow-[0_8px_30px_rgb(0,134,206,0.08)] border border-[#E5F0F6]">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-black uppercase tracking-[0.2em] text-[#0086CE]">Mô-đun hệ thống</div>
          <h1 className="text-4xl font-black tracking-tight text-[#0F445B]">Đồng bộ kho tri thức</h1>
          <p className="max-w-2xl text-base font-medium text-[#4A6B7C]">
            Đồng bộ tuning cục bộ, tri thức wiki và embedding vector cho ngữ cảnh RAG.
          </p>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-4">
          <div className="overflow-hidden rounded-3xl border border-[#E5F0F6] bg-white p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
            <div className="flex items-center gap-4 mb-8">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#00A1FF] to-[#0086CE] shadow-[0_8px_16px_rgb(0,134,206,0.25)]">
                <Database className="h-8 w-8 text-white" />
              </div>
              <div>
                <h2 className="text-2xl font-black tracking-tight text-[#0F445B]">Lõi vector</h2>
                <p className="text-sm font-bold text-[#648496]">Bộ nạp dữ liệu RAG</p>
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-2xl border-2 border-[#F0F6F9] bg-[#F8FAFC] p-6">
                <div className="flex items-center justify-between mb-5">
                  <div className="flex items-center gap-2">
                    <Layers className="h-5 w-5 text-[#0086CE]" />
                    <span className="text-sm font-black text-[#4A6B7C]">Embedding đang chờ</span>
                  </div>
                  <span className="text-4xl font-black tracking-tighter text-[#0F445B]">
                    {formatKnowledgeCount(pendingEmbeddings)}
                  </span>
                </div>

                <div className="relative h-5 w-full overflow-hidden rounded-full bg-[#E2E8F0] shadow-inner">
                  <div
                    className={`absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-[#88D946] to-[#7DCC3B] transition-all duration-500 ease-out shadow-[inset_0_-2px_4px_rgba(0,0,0,0.15)] ${isRunning && !activeProgress.isDeterminate ? 'animate-pulse' : ''}`}
                    style={{ width: activeProgress.isDeterminate ? `${percentage}%` : isRunning ? '40%' : '0%' }}
                  >
                    {isRunning && (
                      <div className="absolute inset-0 w-full animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent via-white/40 to-transparent" />
                    )}
                  </div>
                </div>

                <div className="mt-4 flex justify-between text-sm font-black uppercase tracking-wider">
                  <span className="text-[#648496]">{formatKnowledgeCount(activeProgress.processed)} đã embed</span>
                  <span className="text-[#7DCC3B] drop-shadow-sm">
                    {activeProgress.isDeterminate ? `${percentage}%` : getKnowledgeSyncPhaseLabel(activeProgress.phase)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <MetricTile label="Dòng đang dùng" value={formatKnowledgeCount(stats.total)} />
                <MetricTile label="Đã embed" value={formatKnowledgeCount(stats.embedded)} />
                <MetricTile label="Tuning" value={formatKnowledgeCount(stats.tuning)} />
                <MetricTile label="Wiki" value={formatKnowledgeCount(stats.wiki)} />
              </div>

              <div className={`grid grid-cols-2 gap-4 transition-all duration-500 ${progress && isRunning ? 'opacity-100 translate-y-0' : 'opacity-50 translate-y-1'}`}>
                <MetricTile icon={<Activity className="h-4 w-4 text-[#0086CE]" />} label="Dòng/phút" value={activeProgress.rate} />
                <MetricTile icon={<RefreshCcw className="h-4 w-4 text-[#0086CE]" />} label="Thời gian còn lại" value={Number(activeProgress.etaSeconds) > 0 ? formatElapsed(Number(activeProgress.etaSeconds) * 1000) : '0s'} />
              </div>

              <div className={`grid grid-cols-2 gap-4 transition-all duration-500 ${progress && isRunning ? 'opacity-100 translate-y-0' : 'opacity-50 translate-y-1'}`}>
                <MetricTile label="Lô xử lý" value={activeProgress.currentBatchSize ? String(activeProgress.currentBatchSize) : 'tự động'} />
                <MetricTile label="Quá thời gian" value={formatKnowledgeCount(activeProgress.timeoutCount)} />
              </div>

              <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Giai đoạn hiện tại</div>
                <div className="grid grid-cols-5 gap-2">
                  {PHASE_STEPS.map((step, index) => {
                    const isCurrent = currentPhaseIndex === index;
                    const isDone = currentPhaseIndex > index || activeProgress.phase === 'completed';
                    return (
                      <div key={step.phase} className="flex flex-col items-center gap-2">
                        <div className={`h-2 w-full rounded-full ${isDone ? 'bg-[#7DCC3B]' : isCurrent ? 'bg-[#0086CE]' : 'bg-[#E2E8F0]'}`} />
                        <span className={`text-[10px] font-black uppercase tracking-wide ${isCurrent ? 'text-[#0086CE]' : 'text-[#648496]'}`}>
                          {step.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {activeProgress.counterLabel && (
                  <div className="mt-4 rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs font-bold text-[#4A6B7C]">
                    {activeProgress.counterLabel}
                  </div>
                )}
                {activeProgress.lastFallbackReason && (
                  <div className="mt-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-bold text-[#92400E]">
                    {activeProgress.lastFallbackReason}
                  </div>
                )}
              </div>

              {!isRunning ? (
                <div className="grid gap-4 pt-2">
                  {stats.unembedded > 0 && (
                    <button
                      type="button"
                      onClick={() => void queueKnowledgeSync('embed_changed')}
                      title="Tiếp tục embed chỉ cho các dòng tri thức đang dùng còn thiếu vector."
                      className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-[#F0F9FF] px-4 py-3 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-white"
                    >
                      <Cpu className="h-4 w-4 text-[#0086CE]" />
                      Tiếp tục embed ({formatKnowledgeCount(stats.unembedded)})
                    </button>
                  )}
                  <ActionGroup
                    title="Đề xuất"
                    actions={groupedActions.primary}
                    onAction={queueKnowledgeSync}
                  />
                  <ActionGroup
                    title="Tiện ích"
                    actions={groupedActions.secondary}
                    onAction={queueKnowledgeSync}
                    compact
                  />
                  <ActionGroup
                    title="Nâng cao"
                    actions={groupedActions.advanced}
                    onAction={queueKnowledgeSync}
                    compact
                    warningAction="sync_wiki_full"
                  />
                  <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-3">
                    <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">
                      Nguồn tùy chọn nâng cao
                    </div>
                    <button
                      type="button"
                      onClick={() => void queueKnowledgeSync('sync_wiki_delta_and_embed', { wikiNamespaceScope: 'fanon' })}
                      title="Lấy namespace Fanon 112 làm ngữ cảnh tham khảo có gắn nhãn rõ ràng. Không thay thế nội dung chính thức của wiki chính."
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#DDD6FE] bg-white px-3 py-3 text-sm font-black text-[#5B21B6] transition hover:border-[#8B5CF6] hover:bg-[#F5F3FF]"
                    >
                      <RefreshCcw className="h-4 w-4 text-[#7C3AED]" />
                      Delta Fanon + Embed
                    </button>
                    <p className="mt-2 text-[11px] font-semibold leading-4 text-[#64748B]">
                      Namespace 112 tùy chọn. Dòng nhập vào được gắn nhãn tham khảo Fanon và không làm tăng độ tin cậy khi duyệt.
                    </p>
                  </div>
                </div>
              ) : (
                <button
                  onClick={stopEmbedding}
                  className="group relative flex w-full items-center justify-center gap-3 rounded-2xl bg-[#EF4444] px-6 py-5 text-xl font-black text-white shadow-[0_6px_0_#B91C1C] transition-all hover:-translate-y-1 hover:bg-[#F87171] active:translate-y-[4px] active:shadow-[0_2px_0_#B91C1C]"
                >
                  <Square className="h-6 w-6 fill-current" />
                  <span>Dừng tác vụ</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-3xl border border-[#BDE0F5] bg-[#EAF5FC] p-6 shadow-sm">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-[#0086CE]">
              <Server className="h-5 w-5" /> Ghi chú hệ thống
            </h3>
            <p className="text-sm font-medium leading-relaxed text-[#0F445B]">
              Trạng thái hàng đợi là nguồn chính xác. Việc embed dùng mô hình Ollama cục bộ và có thể vẫn chạy nếu trình duyệt mất kết nối.
            </p>
          </div>
        </div>

        <div className="group flex h-[680px] flex-col overflow-hidden rounded-3xl border border-[#E5F0F6] bg-white shadow-[0_12px_40px_rgb(0,134,206,0.06)] lg:col-span-8">
          <div className="flex items-center justify-between border-b border-[#E5F0F6] bg-[#F8FAFC] px-6 py-5">
            <div className="flex items-center gap-4">
              <div className="flex gap-2">
                <div className="h-3.5 w-3.5 rounded-full bg-[#EF4444] shadow-sm" />
                <div className="h-3.5 w-3.5 rounded-full bg-[#F59E0B] shadow-sm" />
                <div className="h-3.5 w-3.5 rounded-full bg-[#7DCC3B] shadow-sm" />
              </div>
              <div className="ml-4 flex items-center gap-2 rounded-xl bg-white border border-[#E2E8F0] px-4 py-1.5 shadow-sm">
                <TerminalSquare className="h-4 w-4 text-[#0086CE]" />
                <span className="font-mono text-xs font-black tracking-wider text-[#0F445B] uppercase">Nhật ký đồng bộ kho tri thức</span>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {isRunning && (
                <div className="flex items-center gap-2 rounded-full bg-[#EEF9E6] px-3 py-1 border border-[#D5F0C2]">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#7DCC3B] opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#7DCC3B]" />
                  </span>
                  <span className="text-[11px] font-black uppercase tracking-widest text-[#5DA62B]">
                    {currentActionLabel}
                  </span>
                </div>
              )}
              <Cpu className={`h-5 w-5 text-[#0086CE] ${isRunning ? 'animate-pulse' : 'opacity-40'}`} />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 font-mono text-[14px] leading-relaxed tracking-tight text-[#334155] bg-[#FDFDFD]">
            {logs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-[#0086CE] opacity-40">
                <TerminalSquare className="mb-4 h-16 w-16" />
                <p className="font-black text-lg tracking-tight">Hệ thống đang chờ.</p>
                <p className="font-medium mt-2">Chọn một thao tác đồng bộ để bắt đầu.</p>
              </div>
            ) : (
              <div className="space-y-3 pb-4">
                {logs.map((log, i) => (
                  <LogRow key={`${log.time}-${i}`} log={log} />
                ))}
                {isRunning && (
                  <div className="flex gap-4 p-3 rounded-2xl border border-transparent">
                    <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5 opacity-50">
                      <Activity className="h-5 w-5 text-[#0086CE]" />
                    </div>
                    <div className="flex-1 pt-1">
                      <span className="w-2.5 h-4 bg-[#0086CE] animate-pulse inline-block rounded-sm" />
                    </div>
                  </div>
                )}
                <div ref={logsEndRef} />
              </div>
            )}
          </div>
        </div>

        <WikiImportAuditPanel refreshNonce={auditRefreshNonce} />
        <RagMaintenancePanel />
        <RagQualityLabPanel />
      </div>

      {confirmWikiFullOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 px-4">
          <div className="w-full max-w-lg rounded-3xl border border-[#FDE68A] bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-3 text-[#92400E]">
              <ShieldAlert className="h-7 w-7" />
              <h2 className="text-xl font-black">Xác nhận ảnh chụp wiki toàn bộ</h2>
            </div>
            <p className="mb-5 text-sm font-medium leading-relaxed text-[#4A6B7C]">
              Wiki toàn bộ quét mọi trang thuộc namespace chính qua Fandom API và có thể đánh dấu dòng wiki cũ là bị thiếu. Chỉ dùng khi chủ động dựng lại toàn bộ, không dùng cho cập nhật định kỳ.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setConfirmWikiFullOpen(false)}
                className="rounded-xl border border-[#CBD5E1] px-4 py-2 text-sm font-black text-[#334155] transition hover:bg-[#F8FAFC]"
              >
                Hủy
              </button>
              <button
                onClick={() => {
                  setConfirmWikiFullOpen(false);
                  void queueKnowledgeSync('sync_wiki_full', { confirmFullSnapshot: true });
                }}
                className="rounded-xl bg-[#F59E0B] px-4 py-2 text-sm font-black text-white transition hover:bg-[#D97706]"
              >
                Chạy ảnh chụp wiki toàn bộ
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminPageShell>
  );
}

function readSummaryString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' ? value : null;
}

function readSummaryNumber(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readSiteStatisticNumber(
  summary: Record<string, unknown>,
  key: string
): number | null {
  const siteInfo = summary.siteInfo;
  if (!siteInfo || typeof siteInfo !== 'object' || Array.isArray(siteInfo)) return null;
  const statistics = (siteInfo as Record<string, unknown>).statistics;
  if (!statistics || typeof statistics !== 'object' || Array.isArray(statistics)) return null;
  const value = (statistics as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatAuditDate(value: string | null | undefined): string {
  if (!value) return 'không rõ';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-US', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatWikiTimestamp(value: string | null | undefined): string {
  if (!value) return 'không rõ';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toLocaleString('en-US', {
    timeZone: 'UTC',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })} UTC`;
}

function preferRepresentativeSample(
  current: WikiKnowledgeSample | undefined,
  candidate: WikiKnowledgeSample
): WikiKnowledgeSample {
  if (!current) return candidate;
  if (candidate.chunkIndex === 0 && current.chunkIndex !== 0) return candidate;
  if (candidate.chunkIndex < current.chunkIndex) return candidate;
  return current;
}

function getSamplePageKey(sample: WikiKnowledgeSample): string {
  return [
    sample.sourceKey,
    sample.sourceConfidence ?? '',
    sample.wikiRevisionId ?? '',
  ].join(':');
}

function dedupeWikiSamplesByPage(samples: WikiKnowledgeSample[]): WikiKnowledgeSample[] {
  const grouped = new Map<string, WikiKnowledgeSample>();
  for (const sample of samples) {
    const key = getSamplePageKey(sample);
    grouped.set(key, preferRepresentativeSample(grouped.get(key), sample));
  }
  return Array.from(grouped.values());
}

function preferRepresentativeObservation(
  current: WikiSourceObservation | undefined,
  candidate: WikiSourceObservation
): WikiSourceObservation {
  if (!current) return candidate;
  if (candidate.chunkIndex === 0 && current.chunkIndex !== 0) return candidate;
  if (candidate.chunkIndex < current.chunkIndex) return candidate;
  return current;
}

function getObservationPageKey(observation: WikiSourceObservation): string {
  return [
    observation.sourceLabel,
    observation.sourceMode,
    observation.coverageState,
    observation.sourceKey,
    observation.wikiRevisionId ?? '',
  ].join(':');
}

function dedupeWikiObservationsByPage(observations: WikiSourceObservation[]): WikiSourceObservation[] {
  const grouped = new Map<string, WikiSourceObservation>();
  for (const observation of observations) {
    const key = getObservationPageKey(observation);
    grouped.set(key, preferRepresentativeObservation(grouped.get(key), observation));
  }
  return Array.from(grouped.values());
}

function formatChunkCountLabel(totalChunks: number): string | null {
  return totalChunks > 1 ? `Đã lập chỉ mục ${totalChunks.toLocaleString()} đoạn RAG` : null;
}

function formatFreshnessLag(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'không rõ';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function getFreshnessLabel(status: WikiFreshness['status']): string {
  switch (status) {
    case 'up_to_date':
      return 'Đã cập nhật';
    case 'behind':
      return 'Bị chậm';
    case 'needs_delta':
      return 'Cần delta';
    default:
      return 'Không rõ';
  }
}

function getFreshnessClassName(status: WikiFreshness['status']): string {
  switch (status) {
    case 'up_to_date':
      return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]';
    case 'behind':
      return 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]';
    case 'needs_delta':
      return 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]';
    default:
      return 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]';
  }
}

function getBadgeClassName(badge: WikiRunBadge): string {
  switch (badge) {
    case 'Complete':
      return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]';
    case 'Delta':
      return 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]';
    case 'Limited':
      return 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]';
    case 'Needs Embed':
      return 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]';
    case 'Legacy':
      return 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]';
    case 'Superseded':
      return 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]';
    default:
      return 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]';
  }
}

const WIKI_RUN_BADGE_LABELS: Record<WikiRunBadge, string> = {
  Complete: 'Hoàn chỉnh',
  Delta: 'Delta',
  Limited: 'Giới hạn',
  Incomplete: 'Chưa đủ',
  'Needs Embed': 'Cần embed',
  Legacy: 'Cũ',
  Superseded: 'Bị thay thế',
};

function getWikiRunLabel(summary: Record<string, unknown>): string {
  const sourceLabel = readSummaryString(summary, 'sourceLabel');
  const apiMode = readSummaryString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'Bản dump wiki cục bộ';
  if (sourceLabel === 'sims_fandom_api_fanon' && apiMode === 'full') return 'Ảnh chụp Fanon toàn bộ';
  if (sourceLabel === 'sims_fandom_api_fanon' && apiMode === 'delta') return 'Delta wiki Fanon';
  if (apiMode === 'full') return 'Ảnh chụp wiki toàn bộ';
  if (apiMode === 'delta') return 'Delta wiki';
  return 'Nhập wiki';
}

function formatSourceConfidence(value: string | null | undefined): string {
  switch (value) {
    case 'api_current':
      return 'API hiện hành';
    case 'fanon_reference':
      return 'Tham khảo Fanon';
    case 'dump_fallback':
      return 'Dự phòng từ dump';
    case 'api_missing_preserved':
      return 'API thiếu, giữ bản dump';
    case 'local_xml_dump':
      return 'Bản dump wiki cục bộ';
    case 'sims_fandom_api':
      return 'Sims Fandom API';
    case 'sims_fandom_api_fanon':
      return 'Sims Fandom Fanon';
    default:
      return value ? value.replace(/_/g, ' ') : 'Không rõ';
  }
}

async function readApiData<T>(response: Response, fallback: string): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? fallback);
  }
  return payload.data as T;
}

function firstLines(value: string | null | undefined, maxLength = 900): string {
  const text = value?.trim();
  if (!text) return 'Không có.';
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function parseGlossaryTextForAudit(value: string | null | undefined): ReviewGlossaryEntry[] {
  const text = value?.trim();
  if (!text || text === 'None') return [];
  return text
    .split('\n')
    .flatMap((line): ReviewGlossaryEntry[] => {
      const match = line.match(/^\d+\.\s*(.*?)\s*=>\s*(.*?)(?:\s*\|\s*Context:\s*(.*))?$/);
      if (!match) return [];
      const entry: ReviewGlossaryEntry = {
        englishTerm: match[1]?.trim() ?? '',
        vietnameseTerm: match[2]?.trim() ?? '',
        rulesContext: match[3]?.trim() || null,
        isLocked: true,
      };
      return entry.englishTerm && entry.vietnameseTerm ? [entry] : [];
    });
}

function renderAuditSummary(audit: TranslationReviewAudit | null): string {
  if (!audit) return 'Không có bản dịch để kiểm tra.';
  const blockers = audit.reviewBlockers.length > 0 ? audit.reviewBlockers.join(', ') : 'không có';
  const lockedMissing =
    audit.glossaryAudit.lockedMissing.length > 0
      ? audit.glossaryAudit.lockedMissing.map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`).join('; ')
      : 'không có';
  return [
    `Cú pháp được bảo vệ: ${audit.protectedSyntax.status}`,
    `Cú pháp bị thiếu: ${audit.protectedSyntax.missing.length > 0 ? audit.protectedSyntax.missing.join(', ') : 'không có'}`,
    `Cú pháp thừa: ${audit.protectedSyntax.unexpected.length > 0 ? audit.protectedSyntax.unexpected.join(', ') : 'không có'}`,
    `Thiếu thuật ngữ khóa: ${lockedMissing}`,
    `Lý do chặn duyệt: ${blockers}`,
  ].join('\n');
}

function formatMetricPercent(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${Math.round(value * 100)}%`
    : '—';
}

function readMetricNumber(metrics: Record<string, unknown>, key: string): number | null {
  const value = metrics[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatMetricThreshold(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : '—';
}

function metricPassLabel(ok: boolean): string {
  return ok ? 'Đạt' : 'Cần cải thiện';
}

function MetricStatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${
      ok
        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
        : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
    }`}>
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
      {label}
    </span>
  );
}

function getWikiRunFingerprint(run: WikiRunSummary): string {
  if (run.fingerprint) return run.fingerprint;
  const summary = run.summary;
  return [
    readSummaryString(summary, 'sourceLabel') ?? 'unknown_source',
    readSummaryString(summary, 'apiMode') ?? 'local',
    readSummaryNumber(summary, 'pageCount') ?? 'n/a',
    readSummaryNumber(summary, 'chunkCount') ?? run.processedCount,
    readSummaryNumber(summary, 'maxRevisionId') ?? 'n/a',
    readSummaryString(summary, 'maxRevisionTimestamp') ??
      readSummaryString(summary, 'dumpTimestamp') ??
      'n/a',
  ].join('|');
}

function RagMaintenancePanel() {
  const [status, setStatus] = useState<RagMaintenanceStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [isRunningQuality, setIsRunningQuality] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setStatus(await readApiData<RagMaintenanceStatus>(
        await fetch('/api/ai/rag-health', { cache: 'no-store' }),
        'Không tải được trạng thái bảo trì RAG.'
      ));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không tải được trạng thái bảo trì RAG.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [loadStatus]);

  const backfillMemory = async () => {
    setIsBackfilling(true);
    setNotice(null);
    setError(null);
    try {
      const limit = status?.semanticBackfill?.suggestedLimit ?? 100;
      await readApiData<Record<string, unknown>>(
        await fetch('/api/semantic-memory/backfill-approved', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit }),
        }),
        'Không đưa được việc bổ sung bộ nhớ đã duyệt vào hàng đợi.'
      );
      setNotice(`Đã đưa việc bổ sung bộ nhớ đã duyệt vào hàng đợi cho tối đa ${limit.toLocaleString()} bản dịch đã duyệt.`);
      await loadStatus();
    } catch (backfillError) {
      setError(backfillError instanceof Error ? backfillError.message : 'Không đưa được việc bổ sung bộ nhớ đã duyệt vào hàng đợi.');
    } finally {
      setIsBackfilling(false);
    }
  };

  const runRagQuality = async () => {
    setIsRunningQuality(true);
    setNotice(null);
    setError(null);
    try {
      await readApiData<Record<string, unknown>>(
        await fetch('/api/ai/rag-quality', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 50, persist: true }),
        }),
        'Không chạy được chấm điểm chất lượng RAG.'
      );
      setNotice('Lượt chấm chất lượng RAG đã hoàn tất và được lưu.');
      await loadStatus();
    } catch (qualityError) {
      setError(qualityError instanceof Error ? qualityError.message : 'Không chạy được chấm điểm chất lượng RAG.');
    } finally {
      setIsRunningQuality(false);
    }
  };

  const metrics = status?.ragQuality?.latestMetrics?.metrics ?? {};
  const warningRateValue = readMetricNumber(metrics, 'warningRate');
  const operationalWarningRateValue =
    readMetricNumber(metrics, 'operationalWarningRate') ?? readMetricNumber(metrics, 'rerankFallbackRate') ?? 0;
  const qualityWarningRateValue =
    readMetricNumber(metrics, 'qualityWarningRate') ??
    (warningRateValue === null ? null : Math.max(0, warningRateValue - operationalWarningRateValue));
  const recallAtSelectedValue = readMetricNumber(metrics, 'recallAtSelected');
  const approvedEvidenceCoverageValue = readMetricNumber(metrics, 'approvedEvidenceCoverage');
  const qualityWarningRate = formatMetricPercent(qualityWarningRateValue);
  const operationalWarningRate = formatMetricPercent(operationalWarningRateValue);
  const recallAtSelected = formatMetricPercent(recallAtSelectedValue);
  const approvedEvidenceCoverage = formatMetricPercent(approvedEvidenceCoverageValue);
  const thresholds = status?.trustThresholds ?? {
    minMemoryRows: 50,
    minEvalCases: 50,
    minRecallAtSelected: 0.6,
    minApprovedEvidenceCoverage: 0.6,
    maxWarningRate: 0.5,
  };
  const latestMetrics = status?.ragQuality?.latestMetrics ?? null;
  const latestRunLabel = latestMetrics
    ? `Lượt chạy #${latestMetrics.runId} | ${latestMetrics.evaluatedCases.toLocaleString()} ca | ${formatAuditDate(latestMetrics.createdAt)}`
    : 'Chưa có lượt chạy được lưu';
  const evaluationCaseCount =
    latestMetrics?.evaluatedCases ?? status?.ragQuality?.evaluationCases?.total ?? 0;
  const missingApprovedMemory =
    status?.semanticBackfill?.missingApprovedMemory ??
    status?.semanticMemory?.missingApprovedMemory ??
    0;
  const thresholdChecks = [
    {
      label: `Thiếu bộ nhớ ${missingApprovedMemory.toLocaleString()}`,
      ok: missingApprovedMemory <= 0,
      detail: 'yêu cầu 0',
    },
    {
      label: `Độ phủ (recall) ${recallAtSelected}`,
      ok: recallAtSelectedValue !== null && recallAtSelectedValue >= thresholds.minRecallAtSelected,
      detail: `tối thiểu ${formatMetricThreshold(thresholds.minRecallAtSelected)}`,
    },
    {
      label: `Bằng chứng đã duyệt ${approvedEvidenceCoverage}`,
      ok:
        approvedEvidenceCoverageValue !== null &&
        approvedEvidenceCoverageValue >= thresholds.minApprovedEvidenceCoverage,
      detail: `tối thiểu ${formatMetricThreshold(thresholds.minApprovedEvidenceCoverage)}`,
    },
    {
      label: `Cảnh báo chất lượng ${qualityWarningRate}`,
      ok: qualityWarningRateValue !== null && qualityWarningRateValue <= thresholds.maxWarningRate,
      detail: `tối đa ${formatMetricThreshold(thresholds.maxWarningRate)}`,
    },
    {
      label: `Ca chấm điểm ${evaluationCaseCount.toLocaleString()}`,
      ok: evaluationCaseCount >= thresholds.minEvalCases,
      detail: `tối thiểu ${thresholds.minEvalCases.toLocaleString()}`,
    },
  ];
  const topIssues = [
    ...(status?.blockers ?? []),
    ...(status?.warnings ?? []),
    ...(status?.memoryTrustReasons ?? []),
    ...(status?.recommendedNextActions ?? []),
  ].filter((value, index, array) => value && array.indexOf(value) === index);

  return (
    <div className="rounded-3xl border border-[#E5F0F6] bg-white p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] lg:col-span-12">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">Bảo trì RAG</div>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-[#0F445B]">Tình trạng bộ nhớ và chất lượng</h2>
          <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-[#4A6B7C]">
            Chạy các thao tác bảo trì sẵn có ở một chỗ: bổ sung bộ nhớ đã duyệt và kiểm tra chất lượng RAG có lưu kết quả.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCcw className={`h-4 w-4 text-[#0086CE] ${isLoading ? 'animate-spin' : ''}`} />
          Làm mới
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm font-bold text-[#B91C1C]">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-3 text-sm font-bold text-[#0F445B]">
          {notice}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-5">
        <MetricTile label="Thiếu bộ nhớ" value={formatKnowledgeCount(missingApprovedMemory)} />
        <MetricTile label="Cảnh báo chất lượng" value={qualityWarningRate} />
        <MetricTile label="Cảnh báo vận hành" value={operationalWarningRate} />
        <MetricTile label="Recall@Đã chọn" value={recallAtSelected} />
        <MetricTile label="Bằng chứng đã duyệt" value={approvedEvidenceCoverage} />
      </div>

      <div className="mt-4 rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="text-[11px] font-black uppercase tracking-[0.18em] text-[#648496]">
              Lượt chấm chất lượng RAG gần nhất đã lưu
            </div>
            <div className="mt-1 text-sm font-black text-[#0F445B]">{latestRunLabel}</div>
          </div>
          <MetricStatusPill
            ok={thresholdChecks.every((item) => item.ok)}
            label={thresholdChecks.every((item) => item.ok) ? 'Đạt yêu cầu' : 'Cần soát'}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {thresholdChecks.map((item) => (
            <span
              key={item.label}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-black ${
                item.ok
                  ? 'border-[#A7F3D0] bg-white text-[#047857]'
                  : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
              }`}
              title={item.detail}
            >
              {metricPassLabel(item.ok)} | {item.label} ({item.detail})
            </span>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void backfillMemory()}
          disabled={isBackfilling || missingApprovedMemory <= 0}
          title={missingApprovedMemory > 0 ? 'Đưa việc bổ sung bộ nhớ ngữ nghĩa từ bản dịch đã duyệt vào hàng đợi.' : 'Bộ nhớ ngữ nghĩa đã duyệt đang đầy đủ.'}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-[#F0F9FF] px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Database className={`h-4 w-4 text-[#0086CE] ${isBackfilling ? 'animate-pulse' : ''}`} />
          Bổ sung bộ nhớ đã duyệt
        </button>
        <button
          type="button"
          onClick={() => void runRagQuality()}
          disabled={isRunningQuality}
          title="Chạy và lưu một lượt chấm chất lượng RAG có giới hạn, dùng các ca đã duyệt sẵn có."
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Activity className={`h-4 w-4 text-[#0086CE] ${isRunningQuality ? 'animate-pulse' : ''}`} />
          Chấm chất lượng RAG
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-[#E5F0F6] bg-white p-4">
        <div className="text-[11px] font-black uppercase tracking-[0.18em] text-[#648496]">Vấn đề chính</div>
        {topIssues.length > 0 ? (
          <div className="mt-2 space-y-1 text-xs font-bold leading-5 text-[#92400E]">
            {topIssues.slice(0, 4).map((issue) => (
              <div key={issue} className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2">
                {issue}
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#047857]">
            Lần kiểm tra gần nhất không báo vấn đề bảo trì RAG nào.
          </div>
        )}
      </div>

      {status?.warnings?.length ? (
        <div className="mt-4 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs font-bold leading-5 text-[#92400E]">
          {status.warnings.slice(0, 4).join(' | ')}
        </div>
      ) : null}
    </div>
  );
}

function RagQualityLabPanel() {
  const [translationId, setTranslationId] = useState('');
  const [instanceId, setInstanceId] = useState('');
  const [pack, setPack] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RagQualityLabResult | null>(null);

  const runLab = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedTranslationId = translationId.trim();
    const trimmedInstanceId = instanceId.trim();
    const trimmedPack = pack.trim();

    if (!trimmedTranslationId && !trimmedInstanceId) {
      setError('Nhập ID bản dịch hoặc Instance ID.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const debugParams = new URLSearchParams();
      if (trimmedTranslationId) {
        debugParams.set('translationId', trimmedTranslationId);
      } else {
        debugParams.set('instanceId', trimmedInstanceId);
        if (trimmedPack) debugParams.set('pack', trimmedPack);
      }

      const debugBundle = await readApiData<RagQualityLabResult>(
        await fetch(`/api/ai/debug-bundle?${debugParams.toString()}`, { cache: 'no-store' }),
        'Không tải được gói gỡ lỗi RAG.'
      );
      const resolvedTranslationId = debugBundle.translation?.id;

      let contextPreview: Partial<RagQualityLabResult> | null = null;
      if (resolvedTranslationId) {
        contextPreview = await readApiData<Partial<RagQualityLabResult>>(
          await fetch(`/api/ai/context-preview?translationId=${encodeURIComponent(String(resolvedTranslationId))}`, {
            cache: 'no-store',
          }),
          'Không tải được xem trước ngữ cảnh.'
        ).catch(() => null);
      }

      const ragQuality = await readApiData<Record<string, unknown>>(
        await fetch('/api/ai/rag-quality?limit=20', { cache: 'no-store' }),
        'Không tải được báo cáo chất lượng RAG.'
      ).catch(() => null);

      setResult({
        ...debugBundle,
        contextPack: contextPreview?.contextPack ?? debugBundle.contextPack,
        renderedFallbackPrompt: contextPreview?.renderedFallbackPrompt ?? debugBundle.renderedFallbackPrompt,
        ragQuality,
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không chạy được phòng thử chất lượng RAG.');
    } finally {
      setIsLoading(false);
    }
  };

  const evidence = result?.contextPack?.selectedEvidence ?? [];
  const options = result?.options ?? [];
  const candidateScores = result?.candidateScores ?? [];
  const warnings = [
    ...(result?.contextPack?.evidenceWarnings ?? []),
    ...(result?.contextPack?.qualityWarnings ?? []),
    ...(result?.contextPack?.operationalWarnings ?? []),
  ];
  const glossaryEntries = result?.contextPack?.glossaryMatches?.length
    ? result.contextPack.glossaryMatches
    : parseGlossaryTextForAudit(result?.contextPack?.glossaryText);
  const reviewAudit = result?.translation?.englishText && result.translation.vietnameseText
    ? buildTranslationReviewAudit({
        sourceText: result.translation.englishText,
        targetText: result.translation.vietnameseText,
        glossaryEntries,
      })
    : null;

  return (
    <div className="rounded-3xl border border-[#E5F0F6] bg-white p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] lg:col-span-12">
      <div className="mb-5 flex flex-col gap-2">
        <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">Phòng thử chất lượng RAG</div>
        <h2 className="text-2xl font-black tracking-tight text-[#0F445B]">Truy vết ngữ cảnh</h2>
        <p className="max-w-3xl text-sm font-medium leading-6 text-[#4A6B7C]">
          Kiểm tra một bản dịch với xem trước ngữ cảnh, gói gỡ lỗi, bảng thuật ngữ và số liệu chất lượng RAG hiện có.
        </p>
      </div>

      <form onSubmit={runLab} className="grid gap-3 lg:grid-cols-[1fr_1fr_160px_auto]">
        <input
          value={translationId}
          onChange={(event) => setTranslationId(event.target.value)}
          placeholder="ID bản dịch"
          className="rounded-xl border border-[#CBD5E1] px-3 py-2 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
        />
        <input
          value={instanceId}
          onChange={(event) => setInstanceId(event.target.value)}
          placeholder="Instance ID, nếu không có ID bản dịch"
          className="rounded-xl border border-[#CBD5E1] px-3 py-2 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
        />
        <input
          value={pack}
          onChange={(event) => setPack(event.target.value)}
          placeholder="Pack"
          className="rounded-xl border border-[#CBD5E1] px-3 py-2 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
        />
        <button
          type="submit"
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0086CE] px-4 py-2 text-sm font-black text-white transition hover:bg-[#0075B4] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Search className="h-4 w-4" />
          {isLoading ? 'Đang truy vết…' : 'Truy vết RAG'}
        </button>
      </form>

      {error && (
        <div className="mt-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm font-bold text-[#B91C1C]">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Bản tiếng Anh</div>
            <div className="text-sm font-semibold leading-6 text-[#0F445B]">
              {result.translation?.englishText ?? 'Không rõ bản tiếng Anh'}
            </div>
            <div className="mt-3 text-xs font-bold text-[#648496]">
              Bản dịch #{result.translation?.id ?? 'không rõ'} · {result.translation?.instanceId ?? 'không rõ'} · {result.translation?.dlcTag ?? 'không có pack'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Tóm tắt kiểm tra trước khi duyệt</div>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {renderAuditSummary(reviewAudit)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Phương án / điểm</div>
            <div className="space-y-2">
              {options.slice(0, 4).map((option) => (
                <div key={option.id} className="rounded-xl border border-[#E5F0F6] bg-white p-3 text-xs font-semibold text-[#4A6B7C]">
                  <div className="font-black text-[#0F445B]">
                    Phương án {option.id}
                    {option.isRecommended ? ' · đề xuất' : ''}
                    {option.autoApproveEligible ? ' · đủ điều kiện tự động duyệt' : ''}
                  </div>
                  <div className="mt-1">{option.suggestedText ?? '(trống)'}</div>
                </div>
              ))}
              {options.length === 0 && candidateScores.length === 0 && (
                <div className="text-sm font-bold text-[#648496]">Không tìm thấy phương án hay điểm ứng viên nào.</div>
              )}
              {candidateScores.slice(0, 4).map((score, index) => (
                <div key={`${score.id ?? 'score'}-${index}`} className="text-xs font-bold text-[#648496]">
                  Hạng {score.rank ?? index + 1}: {score.score ?? '—'} · {score.id ?? 'ứng viên'}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Ngữ cảnh wiki / tuning đã truy xuất</div>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {firstLines(result.contextPack?.gameKnowledgeContext ?? result.contextPack?.dictionaryContext, 1600)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Bảng thuật ngữ / thuật ngữ khóa</div>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {firstLines(result.contextPack?.glossaryText, 1600)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4 lg:col-span-2">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Bằng chứng đã chọn / truy vết</div>
            <div className="grid gap-3 md:grid-cols-2">
              {evidence.slice(0, 6).map((item) => (
                <div key={item.id} className="rounded-xl border border-[#E5F0F6] bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#4A6B7C]">
                  <div className="font-black text-[#0F445B]">
                    {item.kind} · {item.trustLevel} · {item.sourceLabel}
                  </div>
                  <div className="mt-1">{firstLines(item.referenceText, 320)}</div>
                </div>
              ))}
              {evidence.length === 0 && (
                <div className="text-sm font-bold text-[#648496]">Gói gỡ lỗi không có bằng chứng nào được chọn.</div>
              )}
            </div>
            {warnings.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs font-bold text-[#92400E]">
                {warnings.slice(0, 6).join(' · ')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function WikiImportAuditPanel({ refreshNonce }: { refreshNonce: number }) {
  const [runs, setRuns] = useState<WikiRunSummary[]>([]);
  const [serverRunGroups, setServerRunGroups] = useState<WikiRunGroup[]>([]);
  const [databaseSummary, setDatabaseSummary] = useState<WikiRunsDatabaseSummary | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<WikiRunDetail | null>(null);
  const [titleQuery, setTitleQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isPruning, setIsPruning] = useState(false);
  const [prunePreview, setPrunePreview] = useState<WikiRunPruneResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auditNotice, setAuditNotice] = useState<string | null>(null);
  const [showRunHistory, setShowRunHistory] = useState(false);

  const loadDetail = useCallback(async (runId: string, title = titleQuery) => {
    setIsLoading(true);
    setError(null);
    try {
      setDetail(await fetchWikiRunDetail(runId, title));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không tải được chi tiết lượt nhập wiki.');
    } finally {
      setIsLoading(false);
    }
  }, [titleQuery]);

  const loadRuns = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchWikiRuns(showRunHistory ? 30 : 8, showRunHistory);
      const nextRuns = payload.runs;
      setDatabaseSummary(payload.database);
      setRuns(nextRuns);
      setServerRunGroups(payload.groups ?? []);
      const nextSelectedRunId =
        selectedRunId && nextRuns.some((run) => run.id === selectedRunId)
          ? selectedRunId
          : nextRuns[0]?.id ?? null;
      setSelectedRunId(nextSelectedRunId);
      if (nextSelectedRunId) {
        setDetail(await fetchWikiRunDetail(nextSelectedRunId, titleQuery));
      } else {
        setDetail(null);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không tải được kiểm tra nhập wiki.');
    } finally {
      setIsLoading(false);
    }
  }, [selectedRunId, showRunHistory, titleQuery]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadRuns();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [loadRuns, refreshNonce]);

  const selectedRun = useMemo(
    () => runs.find((run) => run.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );
  const clientRunGroups = useMemo(() => {
    const groups = new Map<string, WikiRunSummary[]>();
    for (const run of runs) {
      const fingerprint = getWikiRunFingerprint(run);
      const group = groups.get(fingerprint) ?? [];
      group.push(run);
      groups.set(fingerprint, group);
    }
    return Array.from(groups.entries()).map(([fingerprint, groupedRuns]) => ({
      fingerprint,
      latest: groupedRuns[0]!,
      runs: groupedRuns,
    }));
  }, [runs]);
  const visibleRunCards = useMemo(
    () =>
      showRunHistory
        ? runs.map((run) => ({
            run,
            historyCount: clientRunGroups.find((group) => group.fingerprint === getWikiRunFingerprint(run))?.runs.length ?? 1,
            isHistoryCard: true,
          }))
        : (serverRunGroups.length > 0
            ? serverRunGroups.map((group) => ({
                run: group.latest,
                historyCount: group.historyCount,
                isHistoryCard: false,
              }))
            : clientRunGroups.map((group) => ({
                run: group.latest,
                historyCount: group.runs.length,
                isHistoryCard: false,
              }))),
    [clientRunGroups, runs, serverRunGroups, showRunHistory]
  );
  const summary = selectedRun?.summary ?? {};
  const maxRevisionTimestamp =
    readSummaryString(summary, 'maxRevisionTimestamp') ??
    detail?.counters.latestRevision.maxRevisionTimestamp ??
    null;
  const maxRevisionId =
    readSummaryNumber(summary, 'maxRevisionId') ??
    detail?.counters.latestRevision.maxRevisionId ??
    null;
  const siteArticles = readSiteStatisticNumber(summary, 'articles');
  const pageCount = readSummaryNumber(summary, 'pageCount');
  const chunkCount = readSummaryNumber(summary, 'chunkCount');
  const coverageStatus =
    readSummaryString(summary, 'coverageStatus') ??
    (selectedRun?.badge === 'Legacy' ? 'cũ/không rõ' : 'không rõ');
  const wikiArticlesValue = siteArticles === null ? '—' : formatKnowledgeCount(siteArticles);
  const sampleSourceLabel = detail?.samples.sampleSource === 'summary'
    ? 'Mẫu lịch sử'
    : 'Mẫu từ DB hiện tại';
  const sourceMix = databaseSummary?.activeWikiSourceMix ?? [];
  const currentCoverage = databaseSummary?.currentCoverage ?? [];
  const observationCoverage = databaseSummary?.sourceObservationCoverage ?? [];
  const titleLookupMatches = detail?.titleLookup
    ? dedupeWikiSamplesByPage(detail.titleLookup.matches)
    : [];
  const titleLookupObservations = detail?.titleLookup?.observations
    ? dedupeWikiObservationsByPage(detail.titleLookup.observations)
    : [];
  const importedPageSamples = detail?.samples.importedPages
    ? dedupeWikiSamplesByPage(detail.samples.importedPages)
    : [];

  const handleSelectRun = (runId: string) => {
    setSelectedRunId(runId);
    void loadDetail(runId);
  };

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selectedRunId) {
      void loadDetail(selectedRunId, titleQuery);
    }
  };

  const archiveSupersededRuns = async () => {
    setIsArchiving(true);
    setError(null);
    setAuditNotice(null);
    try {
      const response = await fetch('/api/knowledge/wiki-runs/archive-superseded', {
        method: 'POST',
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error?.message ?? 'Không lưu trữ được các lượt chạy wiki đã bị thay thế.');
      }
      const archived = Number(payload.data?.archived ?? 0);
      setAuditNotice(archived > 0 ? `Đã lưu trữ ${archived.toLocaleString()} lượt chạy wiki bị thay thế.` : 'Không có lượt chạy wiki bị thay thế nào cần lưu trữ.');
      await loadRuns();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : 'Không lưu trữ được các lượt chạy wiki đã bị thay thế.');
    } finally {
      setIsArchiving(false);
    }
  };

  const previewPruneArchivedRuns = async () => {
    setIsPruning(true);
    setError(null);
    setAuditNotice(null);
    try {
      const result = await pruneArchivedWikiRuns({ dryRun: true, olderThanDays: 30, keepRecentDeltas: 5 });
      setPrunePreview(result);
      setAuditNotice(
        result.pruned && result.pruned > 0
          ? `${result.pruned.toLocaleString()} lượt chạy wiki đã lưu trữ đủ điều kiện để dọn.`
          : 'Chưa có lượt chạy wiki đã lưu trữ nào đủ cũ để dọn.'
      );
    } catch (pruneError) {
      setError(pruneError instanceof Error ? pruneError.message : 'Không xem trước được việc dọn lượt chạy wiki đã lưu trữ.');
    } finally {
      setIsPruning(false);
    }
  };

  const pruneArchivedRuns = async () => {
    const typed = window.prompt('Gõ PRUNE_ARCHIVED_WIKI_RUNS để xóa lịch sử lượt chạy wiki cũ đã lưu trữ. Các dòng RAG chuẩn và quan sát nguồn không bị xóa.');
    if (typed !== 'PRUNE_ARCHIVED_WIKI_RUNS') {
      setAuditNotice('Đã hủy dọn; chuỗi xác nhận không khớp.');
      return;
    }

    setIsPruning(true);
    setError(null);
    setAuditNotice(null);
    try {
      const result = await pruneArchivedWikiRuns({
        dryRun: false,
        confirm: 'PRUNE_ARCHIVED_WIKI_RUNS',
        olderThanDays: 30,
        keepRecentDeltas: 5,
      });
      setPrunePreview(result);
      setAuditNotice(`Đã dọn ${Number(result.pruned ?? 0).toLocaleString()} lượt chạy wiki đã lưu trữ.`);
      await loadRuns();
    } catch (pruneError) {
      setError(pruneError instanceof Error ? pruneError.message : 'Không dọn được lịch sử lượt chạy wiki đã lưu trữ.');
    } finally {
      setIsPruning(false);
    }
  };

  return (
    <div className="rounded-3xl border border-[#E5F0F6] bg-white p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] lg:col-span-12">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">Các lượt nhập wiki</div>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-[#0F445B]">Kiểm tra độ phủ Fandom</h2>
          <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-[#4A6B7C]">
            Các thẻ này là lịch sử lượt nhập trong một cơ sở dữ liệu Postgres đang dùng, không phải các cơ sở dữ liệu riêng.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => void archiveSupersededRuns()}
            disabled={isArchiving || isLoading}
            title="Ẩn các lượt nhập wiki cũ bị trùng hoặc bị thay thế theo chính sách. Không xóa dòng RAG, sổ nguồn, embedding hay volume cơ sở dữ liệu."
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Database className={`h-4 w-4 text-[#0086CE] ${isArchiving ? 'animate-pulse' : ''}`} />
            Lưu trữ lượt chạy bị thay thế
          </button>
          <button
            onClick={() => void loadRuns()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF]"
          >
            <RefreshCcw className={`h-4 w-4 text-[#0086CE] ${isLoading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm font-bold text-[#B91C1C]">
          {error}
        </div>
      )}
      {auditNotice && (
        <div className="mb-4 rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-3 text-sm font-bold text-[#0F445B]">
          {auditNotice}
        </div>
      )}

      {runs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#BDE0F5] bg-[#F8FAFC] p-6 text-sm font-bold text-[#648496]">
          Chưa ghi nhận lượt nhập wiki nào.
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-4">
            {databaseSummary && (
              <div className="rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#0369A1]">
                  <Database className="h-4 w-4" />
                  Cơ sở dữ liệu đang dùng
                </div>
                <div className="text-sm font-black text-[#0F445B]">{databaseSummary.name}</div>
                <div className="mt-2 text-xs font-bold leading-5 text-[#4A6B7C]">
                  Một DB vật lý. Dòng wiki đang dùng: {formatKnowledgeCount(databaseSummary.activeWikiRows)}.
                  Embedding wiki đang chờ: {formatKnowledgeCount(databaseSummary.pendingWikiEmbeddings)}.
                </div>
                {sourceMix.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {sourceMix.slice(0, 4).map((item) => (
                      <span key={`${item.sourceLabel}:${item.sourceConfidence ?? 'unknown'}`} className="rounded-full border border-[#BDE0F5] bg-white px-2.5 py-1 text-[11px] font-black text-[#0F445B]">
                        {formatSourceConfidence(item.sourceConfidence ?? item.sourceLabel)}: {formatKnowledgeCount(item.rows)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            {databaseSummary?.wikiFreshness && (
              <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-black uppercase tracking-wider text-[#648496]">Độ mới của wiki</div>
                    <div className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-[#94A3B8]">
                      Chỉ namespace chính
                    </div>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${getFreshnessClassName(databaseSummary.wikiFreshness.status)}`}>
                    {getFreshnessLabel(databaseSummary.wikiFreshness.status)}
                  </span>
                </div>
                <div className="text-xs font-bold leading-5 text-[#4A6B7C]">
                  Mới nhất trong DB: {formatWikiTimestamp(databaseSummary.wikiFreshness.latestDbRevisionTimestamp)}
                  <br />
                  RecentChanges: {formatWikiTimestamp(databaseSummary.wikiFreshness.latestRecentChangeTimestamp)}
                  {databaseSummary.wikiFreshness.latestRecentChangeTitle
                    ? ` (${databaseSummary.wikiFreshness.latestRecentChangeTitle})`
                    : ''}
                  <br />
                  Độ trễ: {formatFreshnessLag(databaseSummary.wikiFreshness.behindSeconds)}
                </div>
                {(databaseSummary.wikiFreshness.excludedRecentChanges?.length ?? 0) > 0 && (
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-black uppercase tracking-wider text-[#7C3AED]">
                      Thay đổi ngoài namespace chính bị loại
                    </div>
                    {databaseSummary.wikiFreshness.excludedRecentChanges?.slice(0, 3).map((change) => (
                      <a
                        key={`${change.title}:${change.revisionId ?? change.timestamp}`}
                        href={`https://sims.fandom.com/wiki/${encodeURIComponent(change.title.replace(/ /g, '_')).replace(/%2F/g, '/')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-1 text-[11px] font-bold leading-5 text-[#5B21B6] hover:underline"
                      >
                        {change.title}: ns {change.namespaceId ?? 'không rõ'} / rev {change.revisionId ?? 'không rõ'} / {formatWikiTimestamp(change.timestamp)}
                      </a>
                    ))}
                  </div>
                )}
                {databaseSummary.wikiFreshness.error && (
                  <div className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[11px] font-bold text-[#92400E]">
                    Kiểm tra độ mới thất bại: {databaseSummary.wikiFreshness.error}
                  </div>
                )}
                {databaseSummary.wikiFreshness.stalePages.length > 0 && (
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-black uppercase tracking-wider text-[#B91C1C]">Cũ hơn so với RecentChanges</div>
                    {databaseSummary.wikiFreshness.stalePages.slice(0, 3).map((page) => (
                      <a
                        key={`${page.title}:${page.apiRevisionId ?? page.apiTimestamp}`}
                        href={page.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] font-bold leading-5 text-[#B91C1C] hover:underline"
                      >
                        {page.title}: API rev {page.apiRevisionId ?? 'không rõ'} / DB rev {page.dbRevisionId ?? 'thiếu'}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
            {runs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowRunHistory((value) => !value);
                }}
                className="w-full rounded-xl border border-[#BDE0F5] bg-[#F8FAFC] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF]"
              >
                {showRunHistory ? 'Ẩn lịch sử đã lưu trữ' : 'Xem lịch sử đã lưu trữ'}
              </button>
            )}
            {runs.length > 0 && (
              <details className="rounded-2xl border border-[#E5F0F6] bg-white p-3">
                <summary className="cursor-pointer text-xs font-black uppercase tracking-wider text-[#0F445B]">
                  Dọn lượt chạy nâng cao
                </summary>
                <p className="mt-2 text-xs font-semibold leading-5 text-[#648496]">
                  Dọn chỉ xóa các dòng cũ đã lưu trữ trong lịch sử lượt nhập. Không xóa dòng RAG chuẩn,
                  quan sát nguồn, embedding hay volume Docker.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void previewPruneArchivedRuns()}
                    disabled={isPruning || isLoading}
                    className="rounded-xl border border-[#BDE0F5] bg-[#F8FAFC] px-3 py-2 text-xs font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Xem trước việc dọn
                  </button>
                  <button
                    type="button"
                    onClick={() => void pruneArchivedRuns()}
                    disabled={isPruning || isLoading || !(prunePreview?.pruned && prunePreview.pruned > 0)}
                    className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-black text-[#B91C1C] transition hover:border-[#EF4444] hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Dọn lịch sử lượt chạy đã lưu trữ
                  </button>
                </div>
                {prunePreview ? (
                  <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] font-bold leading-5 text-[#4A6B7C]">
                    Đủ điều kiện: {Number(prunePreview.pruned ?? 0).toLocaleString()} / đã quét {Number(prunePreview.scanned ?? 0).toLocaleString()}.
                    Mốc cắt: {formatAuditDate(prunePreview.cutoff ?? null)}. Giữ lại lượt Full API mới nhất, Dump mới nhất và 5 nhóm Delta mới nhất.
                  </div>
                ) : null}
              </details>
            )}
            {visibleRunCards.map(({ run, historyCount, isHistoryCard }) => (
              <button
                key={run.id}
                onClick={() => handleSelectRun(run.id)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  run.id === selectedRunId
                    ? 'border-[#0086CE] bg-[#F0F9FF]'
                    : 'border-[#E5F0F6] bg-white hover:border-[#BDE0F5]'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${getBadgeClassName(run.badge)}`}>
                    {WIKI_RUN_BADGE_LABELS[run.badge] ?? run.badge}
                  </span>
                  <span className="text-[11px] font-bold text-[#648496]">{formatAuditDate(run.createdAt)}</span>
                </div>
                <div className="text-sm font-black text-[#0F445B]">
                  {getWikiRunLabel(run.summary)}
                </div>
                <div className="mt-1 text-xs font-bold text-[#648496]">
                  {formatKnowledgeCount(run.processedCount)} đoạn, {formatKnowledgeCount(run.missingCount)} bị thiếu
                </div>
                {readSummaryString(run.summary, 'namespaceScope') && (
                  <div className="mt-2 inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-bold text-[#64748B]">
                    namespace: {readSummaryString(run.summary, 'namespaceScope')}
                  </div>
                )}
                {run.supersededBy && (
                  <div className="mt-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-bold text-[#64748B]">
                    Bị thay thế bởi {run.supersededBy.slice(0, 8)}
                  </div>
                )}
                {!isHistoryCard && historyCount > 1 && (
                  <div className="mt-2 rounded-lg border border-[#BDE0F5] bg-white px-2 py-1 text-[11px] font-bold text-[#4A6B7C]">
                    Mới nhất trong {historyCount} lượt chạy tương tự
                  </div>
                )}
              </button>
            ))}
          </div>

          <div className="space-y-5 lg:col-span-8">
            <div className="grid gap-3 sm:grid-cols-4">
              <MetricTile label="Độ phủ" value={coverageStatus} />
              <MetricTile label="Trang" value={formatKnowledgeCount(pageCount)} />
              <MetricTile label="Đoạn" value={formatKnowledgeCount(chunkCount ?? selectedRun?.processedCount ?? 0)} />
              <MetricTile label="Bài viết wiki" value={wikiArticlesValue} />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <MetricTile label="Bản sửa mới nhất" value={maxRevisionId ? String(maxRevisionId) : 'không rõ'} />
              <MetricTile label="Thời điểm wiki mới nhất" value={formatWikiTimestamp(maxRevisionTimestamp)} />
              <MetricTile label="Đánh dấu bị thiếu" value={formatKnowledgeCount(selectedRun?.missingCount ?? 0)} />
            </div>

            {databaseSummary && (
              <div className="grid gap-3 sm:grid-cols-3">
                <MetricTile label="Thời điểm wiki trong DB hiện tại" value={formatWikiTimestamp(databaseSummary.latestWikiRevisionTimestamp)} />
                <MetricTile label="Thời điểm bản dump cục bộ" value={formatAuditDate(databaseSummary.latestLocalDumpTimestamp)} />
                <MetricTile label="Đang chờ theo nguồn" value={`wiki ${formatKnowledgeCount(databaseSummary.pendingWikiEmbeddings)} / tuning ${formatKnowledgeCount(databaseSummary.pendingTuningEmbeddings)}`} />
              </div>
            )}

            {databaseSummary && (
              <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Độ phủ hiện tại</div>
                <div className="flex flex-wrap gap-2">
                  {currentCoverage.length > 0 ? (
                    currentCoverage.map((item) => (
                      <span key={item.sourceConfidence} className="rounded-full border border-[#BDE0F5] bg-white px-3 py-1 text-xs font-black text-[#0F445B]">
                        {formatSourceConfidence(item.sourceConfidence)}: {formatKnowledgeCount(item.rows)}
                      </span>
                    ))
                  ) : (
                    <span className="text-sm font-bold text-[#648496]">Sổ độ phủ chưa có dữ liệu.</span>
                  )}
                </div>
                {observationCoverage.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {observationCoverage.slice(0, 6).map((item) => (
                      <span key={`${item.sourceLabel}:${item.coverageState}`} className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-[11px] font-black text-[#4A6B7C]">
                        {getWikiRunLabel({ sourceLabel: item.sourceLabel })} {item.coverageState}: {formatKnowledgeCount(item.rows)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detail && (
              <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Phân bố loại ngữ cảnh</div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(detail.counters.byContextKind).length > 0 ? (
                    Object.entries(detail.counters.byContextKind).map(([kind, count]) => (
                      <span key={kind} className="rounded-full border border-[#BDE0F5] bg-white px-3 py-1 text-xs font-black text-[#0F445B]">
                        {kind}: {formatKnowledgeCount(count)}
                      </span>
                    ))
                  ) : (
                    <span className="text-sm font-bold text-[#648496]">Lượt chạy này không có số đếm loại ngữ cảnh.</span>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSearch} className="flex flex-col gap-3 rounded-2xl border border-[#E5F0F6] bg-white p-4 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#648496]" />
                <input
                  value={titleQuery}
                  onChange={(event) => setTitleQuery(event.target.value)}
                  placeholder="Kiểm tra tiêu đề, ví dụ The Sims 4: Growing Together"
                  className="w-full rounded-xl border border-[#CBD5E1] py-2 pl-9 pr-3 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedRunId || isLoading}
                className="rounded-xl bg-[#0086CE] px-4 py-2 text-sm font-black text-white transition hover:bg-[#0075B4] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Kiểm tra tiêu đề
              </button>
            </form>

            {detail?.titleLookup && (
              <div className="rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#0369A1]">
                  Tra tiêu đề: {detail.titleLookup.query}
                </div>
                {titleLookupMatches.length > 0 ? (
                  <div className="space-y-2">
                    {titleLookupMatches.slice(0, 5).map((match) => (
                      <WikiSampleRow key={match.id} sample={match} />
                    ))}
                  </div>
                ) : (
                  <div className="text-sm font-bold text-[#0369A1]">Không có đoạn wiki đang dùng nào khớp tiêu đề đó.</div>
                )}
                {titleLookupObservations.length > 0 && (
                  <div className="mt-4 rounded-xl border border-[#BDE0F5] bg-white p-3">
                    <div className="mb-2 text-[11px] font-black uppercase tracking-wider text-[#0369A1]">Quan sát nguồn</div>
                    <div className="space-y-2">
                      {titleLookupObservations.slice(0, 6).map((observation) => (
                        <div key={`${observation.sourceLabel}:${observation.sourceKey}:${observation.chunkIndex}`} className="rounded-lg border border-[#E5F0F6] bg-[#F8FAFC] p-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#4A6B7C]">
                            <span className="font-black text-[#0F445B]">{observation.title}</span>
                            <span className="rounded-full bg-white px-2 py-0.5 font-black text-[#0086CE]">
                              {getWikiRunLabel({ sourceLabel: observation.sourceLabel })} / {observation.sourceMode}
                            </span>
                            <span>{observation.coverageState}</span>
                            {formatChunkCountLabel(observation.totalChunks) && (
                              <span>{formatChunkCountLabel(observation.totalChunks)}</span>
                            )}
                            <span>
                              rev {observation.wikiRevisionId ?? 'không rõ'} - {formatWikiTimestamp(observation.wikiRevisionTimestamp)}
                            </span>
                          </div>
                          <div className="mt-1 text-xs font-medium leading-5 text-[#4A6B7C]">{observation.summaryPreview}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {detail && (
              <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black uppercase tracking-wider text-[#648496]">{sampleSourceLabel}</div>
                  {detail.samples.sampleSource === 'current_db' && (
                    <div className="text-[11px] font-bold text-[#92400E]">
                      Lượt chạy cũ không lưu mẫu tóm tắt; đang hiện quyền sở hữu dòng hiện tại.
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {importedPageSamples.slice(0, 5).map((sample) => (
                    <WikiSampleRow key={sample.id} sample={sample} />
                  ))}
                  {importedPageSamples.length === 0 && (
                    <div className="text-sm font-bold text-[#648496]">Lượt chạy này không có dòng mẫu đã nhập.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function WikiSampleRow({ sample }: { sample: WikiKnowledgeSample }) {
  return (
    <div className="rounded-xl border border-[#E5F0F6] bg-white p-3">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-black text-[#0F445B]">{sample.title}</span>
        <span className="rounded-full bg-[#EEF6FB] px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-[#0086CE]">
          {sample.contextKind ?? 'không rõ'}
        </span>
        {sample.sourceConfidence && (
          <span className="rounded-full bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-[#4A6B7C]">
            {formatSourceConfidence(sample.sourceConfidence)}
          </span>
        )}
        {formatChunkCountLabel(sample.totalChunks) && (
          <span className="rounded-full bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-[#4A6B7C]">
            {formatChunkCountLabel(sample.totalChunks)}
          </span>
        )}
        <span className="text-xs font-bold text-[#648496]">
          rev {sample.wikiRevisionId ?? 'không rõ'} - {formatWikiTimestamp(sample.wikiRevisionTimestamp)}
        </span>
        {sample.sourceUrl && (
          <a
            href={sample.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-black text-[#0086CE] hover:underline"
          >
            Nguồn <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      <div className="text-sm font-medium leading-relaxed text-[#4A6B7C]">
        {sample.summaryPreview}
      </div>
    </div>
  );
}

function MetricTile({
  icon,
  label,
  value,
}: {
  icon?: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#648496]">
        {icon}
        {label}
      </div>
      <div className="font-mono text-2xl font-black tracking-tight text-[#0F445B]">{value}</div>
    </div>
  );
}

function ActionGroup({
  title,
  actions,
  onAction,
  compact = false,
  warningAction,
}: {
  title: string;
  actions: KnowledgeSyncAction[];
  onAction: (action: KnowledgeSyncAction) => void;
  compact?: boolean;
  warningAction?: KnowledgeSyncAction;
}) {
  return (
    <div>
      <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">{title}</div>
      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        {actions.map((action) => {
          const meta = ACTION_META[action];
          const isWarning = action === warningAction;
          const Icon = action === 'embed_changed' || action === 'sync_wiki_delta_and_embed'
            ? Cpu
            : action === 'upsert_and_embed'
              ? Play
              : action === 'sync_wiki_full'
                ? Database
                : action === 'dry_run'
                  ? Info
                  : RefreshCcw;
          return (
            <button
              key={action}
              onClick={() => onAction(action)}
              title={meta.description}
              className={`${compact ? 'min-h-12 px-3 py-3 text-sm' : 'min-h-16 px-4 py-4 text-base'} flex items-center justify-center gap-2 rounded-xl border font-black transition ${
                isWarning
                  ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:border-[#F59E0B] hover:bg-[#FEF3C7]'
                  : 'border-[#BDE0F5] bg-white text-[#0F445B] hover:border-[#0086CE] hover:bg-[#F0F9FF]'
              }`}
            >
              <Icon className={`h-4 w-4 ${isWarning ? 'text-[#F59E0B]' : 'text-[#0086CE]'}`} />
              {meta.shortLabel}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LogRow({ log }: { log: KnowledgeLog }) {
  let Icon = Info;
  let iconColor = 'text-[#0086CE]';
  let bgColor = 'bg-white';
  let textColor = 'text-[#334155]';
  let borderColor = 'border-[#E2E8F0]';

  if (log.type === 'error') {
    Icon = XCircle;
    iconColor = 'text-[#EF4444]';
    bgColor = 'bg-[#FEF2F2]';
    textColor = 'text-[#991B1B] font-bold';
    borderColor = 'border-[#FECACA]';
  } else if (log.type === 'warning') {
    Icon = AlertTriangle;
    iconColor = 'text-[#F59E0B]';
    bgColor = 'bg-[#FFFBEB]';
    textColor = 'text-[#B45309] font-bold';
    borderColor = 'border-[#FDE68A]';
  } else if (log.type === 'success') {
    Icon = CheckCircle2;
    iconColor = 'text-[#7DCC3B]';
    bgColor = 'bg-[#F4FCEE]';
    textColor = 'text-[#4D8B21] font-bold';
    borderColor = 'border-[#D9F2C7]';
  } else if (log.type === 'progress') {
    iconColor = 'text-[#0086CE]';
    bgColor = 'bg-[#F0F9FF]';
    textColor = 'text-[#0F445B]';
    borderColor = 'border-[#BAE6FD]';
  }

  return (
    <div className={`flex gap-4 p-3 rounded-2xl border ${bgColor} ${borderColor} transition-all duration-200`}>
      <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5">
        <Icon className={`h-5 w-5 ${iconColor}`} />
        <span className="text-[10px] font-bold text-[#94A3B8] tracking-tighter">{log.time}</span>
      </div>
      <div className={`flex-1 pt-0.5 ${textColor}`}>{log.msg}</div>
    </div>
  );
}
