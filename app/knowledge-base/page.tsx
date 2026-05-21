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
    label: 'Dry Run',
    shortLabel: 'Dry Run',
    description: 'Parse local wiki dump and tuning XML without writing rows or embeddings.',
    group: 'secondary',
  },
  upsert_all: {
    label: 'Upsert Local Sources',
    shortLabel: 'Upsert',
    description: 'Merge local wiki dump and tuning XML into the knowledge base without embedding.',
    group: 'advanced',
  },
  embed_changed: {
    label: 'Embed Pending',
    shortLabel: 'Embed',
    description: 'Generate vectors for active rows that do not have embeddings yet.',
    group: 'secondary',
  },
  upsert_and_embed: {
    label: 'Full Sync',
    shortLabel: 'Full Sync',
    description: 'Baseline from local wiki dump and tuning XML, then embed pending rows.',
    group: 'primary',
  },
  sync_wiki_delta: {
    label: 'Wiki Delta Only',
    shortLabel: 'Wiki Delta',
    description: 'Fetch recent Fandom wiki changes as merge-only rows without embedding.',
    group: 'advanced',
  },
  sync_wiki_full: {
    label: 'Wiki Full Snapshot',
    shortLabel: 'Wiki Full',
    description: 'Advanced full API crawl. May mark old wiki rows missing.',
    group: 'advanced',
  },
  sync_wiki_delta_and_embed: {
    label: 'Delta + Embed',
    shortLabel: 'Delta + Embed',
    description: 'Recommended routine update: fetch recent wiki changes, then embed pending rows.',
    group: 'primary',
  },
};

const PHASE_STEPS: Array<{ phase: KnowledgeSyncPhase; label: string }> = [
  { phase: 'queued', label: 'Queued' },
  { phase: 'parsing_wiki', label: 'Parsing' },
  { phase: 'upserting', label: 'Upserting' },
  { phase: 'embedding', label: 'Embedding' },
  { phase: 'completed', label: 'Done' },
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
    throw new Error(payload?.error?.message ?? 'Failed to load Knowledge sync status.');
  }
  return payload.data as KnowledgeSyncStatus;
}

async function fetchWikiRuns(limit = 8, includeSuperseded = false): Promise<WikiRunsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (includeSuperseded) params.set('includeSuperseded', '1');
  const response = await fetch(`/api/knowledge/wiki-runs?${params.toString()}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? 'Failed to load Wiki import audit.');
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
    throw new Error(payload?.error?.message ?? 'Failed to prune archived wiki runs.');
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
    throw new Error(payload?.error?.message ?? 'Failed to load Wiki import run detail.');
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
            ? ` ETA ${formatElapsed(Number(nextProgress.etaSeconds) * 1000)}.`
            : '';
          addLog(
            `${label}: embedded ${formatKnowledgeCount(nextProgress.processed)}/${formatKnowledgeCount(nextProgress.total)}, ${formatKnowledgeCount(nextProgress.remaining)} remaining, failed ${formatKnowledgeCount(nextProgress.failed)}, skipped ${formatKnowledgeCount(nextProgress.skippedThisRun)}.${etaText}`,
            'progress'
          );
        } else if (stage && Date.now() - lastHeartbeatAt > 30000) {
          lastHeartbeatAt = Date.now();
          addLog(`${label}: still ${getKnowledgeSyncPhaseLabel(nextProgress.phase)} (${formatElapsed(Date.now() - startedAt)} elapsed)`, 'progress');
        }

        if (status === 'completed') {
          queuedJobIdRef.current = null;
          setIsRunning(false);
          const statusPayload = await fetchKnowledgeStatus();
          setStats(statusPayload.stats);
          setProgress(buildKnowledgeSyncUiProgress({ jobId, status: 'completed', progress: rawProgress }));
          setAuditRefreshNonce((value) => value + 1);
          addLog(`${label} completed.`, 'success');
          return;
        }

        if (status === 'failed') {
          queuedJobIdRef.current = null;
          setIsRunning(false);
          const statusPayload = await fetchKnowledgeStatus();
          setStats(statusPayload.stats);
          setProgress(buildKnowledgeSyncUiProgress({ jobId, status: 'failed', progress: rawProgress }));
          setAuditRefreshNonce((value) => value + 1);
          addLog(`${label} failed. Check AI Tasks Details for the debug bundle.`, 'error');
          return;
        }
      } catch {
        addLog(`Could not poll ${label} status. AI Tasks still has the authoritative state.`, 'warning');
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
          latestJob.action ? ACTION_META[latestJob.action].label : 'Knowledge Sync'
        );
      } else if (!queuedJobIdRef.current) {
        setIsRunning(false);
        setProgress(buildIdleProgress(status.stats));
      }
    } catch {
      addLog('Failed to load Knowledge sync status.', 'warning');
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
    addLog(`Queueing Knowledge Base ${meta.label}...`, 'info');
    addLog(meta.description, action === 'sync_wiki_full' ? 'warning' : 'info');
    if (action.startsWith('sync_wiki_')) {
      addLog(
        `${options.wikiNamespaceScope === 'fanon' ? 'Fanon namespace sync' : 'Main namespace sync'} uses sims.fandom.com/api.php. Delta mode is merge-only.`,
        'info'
      );
    } else {
      addLog('Default wiki dump: Sims4_XML/ALL XML/sims_pages_current.xml', 'info');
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
        throw new Error(payload?.error?.message ?? 'Failed to queue Knowledge sync.');
      }

      const jobId = String(payload?.data?.jobId ?? '');
      queuedJobIdRef.current = jobId || null;
      setIsRunning(Boolean(jobId));
      setProgress(buildKnowledgeSyncUiProgress({
        jobId,
        status: 'waiting',
        progress: { stage: 'starting', action },
      }));
      addLog(`${meta.label} queued as job ${jobId || '(unknown)'}. Track details in AI Tasks.`, 'success');
      if (jobId) {
        void pollQueuedJobStatus(jobId, meta.label);
      }
    } catch (error) {
      addLog(error instanceof Error ? error.message : 'Failed to queue Knowledge sync.', 'error');
    }
  };

  const stopEmbedding = async () => {
    addLog('Stop requested for the current Knowledge sync job.', 'warning');
    try {
      if (queuedJobIdRef.current) {
        await fetch(`/api/ops/jobs/${encodeURIComponent(queuedJobIdRef.current)}/cancel`, { method: 'POST' });
      }
      queuedJobIdRef.current = null;
      setIsRunning(false);
      await refreshKnowledgeStatus();
    } catch {
      addLog('Failed to dispatch stop command.', 'error');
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
          <div className="text-xs font-black uppercase tracking-[0.2em] text-[#0086CE]">System Module</div>
          <h1 className="text-4xl font-black tracking-tight text-[#0F445B]">Knowledge Base Sync</h1>
          <p className="max-w-2xl text-base font-medium text-[#4A6B7C]">
            Sync local tuning, wiki knowledge, and vector embeddings for RAG context.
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
                <h2 className="text-2xl font-black tracking-tight text-[#0F445B]">Vector Core</h2>
                <p className="text-sm font-bold text-[#648496]">RAG Ingestion Engine</p>
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-2xl border-2 border-[#F0F6F9] bg-[#F8FAFC] p-6">
                <div className="flex items-center justify-between mb-5">
                  <div className="flex items-center gap-2">
                    <Layers className="h-5 w-5 text-[#0086CE]" />
                    <span className="text-sm font-black text-[#4A6B7C]">Pending Embeddings</span>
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
                  <span className="text-[#648496]">{formatKnowledgeCount(activeProgress.processed)} Embedded</span>
                  <span className="text-[#7DCC3B] drop-shadow-sm">
                    {activeProgress.isDeterminate ? `${percentage}%` : getKnowledgeSyncPhaseLabel(activeProgress.phase)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <MetricTile label="Active Rows" value={formatKnowledgeCount(stats.total)} />
                <MetricTile label="Embedded" value={formatKnowledgeCount(stats.embedded)} />
                <MetricTile label="Tuning" value={formatKnowledgeCount(stats.tuning)} />
                <MetricTile label="Wiki" value={formatKnowledgeCount(stats.wiki)} />
              </div>

              <div className={`grid grid-cols-2 gap-4 transition-all duration-500 ${progress && isRunning ? 'opacity-100 translate-y-0' : 'opacity-50 translate-y-1'}`}>
                <MetricTile icon={<Activity className="h-4 w-4 text-[#0086CE]" />} label="Rows/min" value={activeProgress.rate} />
                <MetricTile icon={<RefreshCcw className="h-4 w-4 text-[#0086CE]" />} label="ETA" value={Number(activeProgress.etaSeconds) > 0 ? formatElapsed(Number(activeProgress.etaSeconds) * 1000) : '0s'} />
              </div>

              <div className={`grid grid-cols-2 gap-4 transition-all duration-500 ${progress && isRunning ? 'opacity-100 translate-y-0' : 'opacity-50 translate-y-1'}`}>
                <MetricTile label="Batch" value={activeProgress.currentBatchSize ? String(activeProgress.currentBatchSize) : 'auto'} />
                <MetricTile label="Timeouts" value={formatKnowledgeCount(activeProgress.timeoutCount)} />
              </div>

              <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Current Phase</div>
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
                      title="Resume embedding only for active knowledge rows that still lack vectors."
                      className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-[#F0F9FF] px-4 py-3 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-white"
                    >
                      <Cpu className="h-4 w-4 text-[#0086CE]" />
                      Resume Embed ({formatKnowledgeCount(stats.unembedded)})
                    </button>
                  )}
                  <ActionGroup
                    title="Recommended"
                    actions={groupedActions.primary}
                    onAction={queueKnowledgeSync}
                  />
                  <ActionGroup
                    title="Utilities"
                    actions={groupedActions.secondary}
                    onAction={queueKnowledgeSync}
                    compact
                  />
                  <ActionGroup
                    title="Advanced"
                    actions={groupedActions.advanced}
                    onAction={queueKnowledgeSync}
                    compact
                    warningAction="sync_wiki_full"
                  />
                  <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-3">
                    <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">
                      Advanced optional source
                    </div>
                    <button
                      type="button"
                      onClick={() => void queueKnowledgeSync('sync_wiki_delta_and_embed', { wikiNamespaceScope: 'fanon' })}
                      title="Fetch Fanon namespace 112 as clearly labeled reference context. It does not replace main wiki canon."
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#DDD6FE] bg-white px-3 py-3 text-sm font-black text-[#5B21B6] transition hover:border-[#8B5CF6] hover:bg-[#F5F3FF]"
                    >
                      <RefreshCcw className="h-4 w-4 text-[#7C3AED]" />
                      Fanon Delta + Embed
                    </button>
                    <p className="mt-2 text-[11px] font-semibold leading-4 text-[#64748B]">
                      Optional namespace 112. Imported rows are labeled Fanon reference and do not increase approval trust.
                    </p>
                  </div>
                </div>
              ) : (
                <button
                  onClick={stopEmbedding}
                  className="group relative flex w-full items-center justify-center gap-3 rounded-2xl bg-[#EF4444] px-6 py-5 text-xl font-black text-white shadow-[0_6px_0_#B91C1C] transition-all hover:-translate-y-1 hover:bg-[#F87171] active:translate-y-[4px] active:shadow-[0_2px_0_#B91C1C]"
                >
                  <Square className="h-6 w-6 fill-current" />
                  <span>Stop Job</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-3xl border border-[#BDE0F5] bg-[#EAF5FC] p-6 shadow-sm">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-[#0086CE]">
              <Server className="h-5 w-5" /> System Note
            </h3>
            <p className="text-sm font-medium leading-relaxed text-[#0F445B]">
              Queue status is authoritative. Embedding uses the local Ollama model and may continue running if the browser disconnects.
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
                <span className="font-mono text-xs font-black tracking-wider text-[#0F445B] uppercase">Knowledge Sync Log</span>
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
                <p className="font-black text-lg tracking-tight">System standing by.</p>
                <p className="font-medium mt-2">Choose a sync action to start.</p>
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
              <h2 className="text-xl font-black">Confirm Wiki Full Snapshot</h2>
            </div>
            <p className="mb-5 text-sm font-medium leading-relaxed text-[#4A6B7C]">
              Wiki Full crawls all main-namespace pages from the Fandom API and may mark old wiki rows missing. Use it for a deliberate full rebuild, not for routine updates.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setConfirmWikiFullOpen(false)}
                className="rounded-xl border border-[#CBD5E1] px-4 py-2 text-sm font-black text-[#334155] transition hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setConfirmWikiFullOpen(false);
                  void queueKnowledgeSync('sync_wiki_full', { confirmFullSnapshot: true });
                }}
                className="rounded-xl bg-[#F59E0B] px-4 py-2 text-sm font-black text-white transition hover:bg-[#D97706]"
              >
                Run Wiki Full Snapshot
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
  if (!value) return 'unknown';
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
  if (!value) return 'unknown';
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
  return totalChunks > 1 ? `${totalChunks.toLocaleString()} RAG chunks indexed` : null;
}

function formatFreshnessLag(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'unknown';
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
      return 'Up to date';
    case 'behind':
      return 'Behind';
    case 'needs_delta':
      return 'Needs Delta';
    default:
      return 'Unknown';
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

function getWikiRunLabel(summary: Record<string, unknown>): string {
  const sourceLabel = readSummaryString(summary, 'sourceLabel');
  const apiMode = readSummaryString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'Local Wiki Dump';
  if (sourceLabel === 'sims_fandom_api_fanon' && apiMode === 'full') return 'Fanon Full Snapshot';
  if (sourceLabel === 'sims_fandom_api_fanon' && apiMode === 'delta') return 'Fanon Wiki Delta';
  if (apiMode === 'full') return 'Wiki Full Snapshot';
  if (apiMode === 'delta') return 'Wiki Delta';
  return 'Wiki Import';
}

function formatSourceConfidence(value: string | null | undefined): string {
  switch (value) {
    case 'api_current':
      return 'API current';
    case 'fanon_reference':
      return 'Fanon reference';
    case 'dump_fallback':
      return 'Dump fallback';
    case 'api_missing_preserved':
      return 'API missing, dump preserved';
    case 'local_xml_dump':
      return 'Local Wiki Dump';
    case 'sims_fandom_api':
      return 'Sims Fandom API';
    case 'sims_fandom_api_fanon':
      return 'Sims Fandom Fanon';
    default:
      return value ? value.replace(/_/g, ' ') : 'Unknown';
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
  if (!text) return 'None available.';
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
  if (!audit) return 'No target text available for audit.';
  const blockers = audit.reviewBlockers.length > 0 ? audit.reviewBlockers.join(', ') : 'none';
  const lockedMissing =
    audit.glossaryAudit.lockedMissing.length > 0
      ? audit.glossaryAudit.lockedMissing.map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`).join('; ')
      : 'none';
  return [
    `Protected syntax: ${audit.protectedSyntax.status}`,
    `Missing syntax: ${audit.protectedSyntax.missing.length > 0 ? audit.protectedSyntax.missing.join(', ') : 'none'}`,
    `Unexpected syntax: ${audit.protectedSyntax.unexpected.length > 0 ? audit.protectedSyntax.unexpected.join(', ') : 'none'}`,
    `Locked glossary missing: ${lockedMissing}`,
    `Review blockers: ${blockers}`,
  ].join('\n');
}

function formatMetricPercent(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${Math.round(value * 100)}%`
    : 'n/a';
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
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : 'n/a';
}

function metricPassLabel(ok: boolean): string {
  return ok ? 'Pass' : 'Needs work';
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
        'Failed to load RAG maintenance status.'
      ));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load RAG maintenance status.');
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
        'Failed to queue approved memory backfill.'
      );
      setNotice(`Backfill Approved Memory queued for up to ${limit.toLocaleString()} approved translation(s).`);
      await loadStatus();
    } catch (backfillError) {
      setError(backfillError instanceof Error ? backfillError.message : 'Failed to queue approved memory backfill.');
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
        'Failed to run RAG quality evaluation.'
      );
      setNotice('RAG Quality run completed and persisted.');
      await loadStatus();
    } catch (qualityError) {
      setError(qualityError instanceof Error ? qualityError.message : 'Failed to run RAG quality evaluation.');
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
    ? `Run #${latestMetrics.runId} | ${latestMetrics.evaluatedCases.toLocaleString()} case(s) | ${formatAuditDate(latestMetrics.createdAt)}`
    : 'No persisted run';
  const evaluationCaseCount =
    latestMetrics?.evaluatedCases ?? status?.ragQuality?.evaluationCases?.total ?? 0;
  const missingApprovedMemory =
    status?.semanticBackfill?.missingApprovedMemory ??
    status?.semanticMemory?.missingApprovedMemory ??
    0;
  const thresholdChecks = [
    {
      label: `Missing memory ${missingApprovedMemory.toLocaleString()}`,
      ok: missingApprovedMemory <= 0,
      detail: '0 required',
    },
    {
      label: `Recall ${recallAtSelected}`,
      ok: recallAtSelectedValue !== null && recallAtSelectedValue >= thresholds.minRecallAtSelected,
      detail: `min ${formatMetricThreshold(thresholds.minRecallAtSelected)}`,
    },
    {
      label: `Approved evidence ${approvedEvidenceCoverage}`,
      ok:
        approvedEvidenceCoverageValue !== null &&
        approvedEvidenceCoverageValue >= thresholds.minApprovedEvidenceCoverage,
      detail: `min ${formatMetricThreshold(thresholds.minApprovedEvidenceCoverage)}`,
    },
    {
      label: `Quality warnings ${qualityWarningRate}`,
      ok: qualityWarningRateValue !== null && qualityWarningRateValue <= thresholds.maxWarningRate,
      detail: `max ${formatMetricThreshold(thresholds.maxWarningRate)}`,
    },
    {
      label: `Eval cases ${evaluationCaseCount.toLocaleString()}`,
      ok: evaluationCaseCount >= thresholds.minEvalCases,
      detail: `min ${thresholds.minEvalCases.toLocaleString()}`,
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
          <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">RAG Maintenance</div>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-[#0F445B]">Memory and Quality Health</h2>
          <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-[#4A6B7C]">
            Run existing maintenance actions from one place: approved memory backfill and persisted RAG quality checks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCcw className={`h-4 w-4 text-[#0086CE] ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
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
        <MetricTile label="Missing Memory" value={formatKnowledgeCount(missingApprovedMemory)} />
        <MetricTile label="Quality Warnings" value={qualityWarningRate} />
        <MetricTile label="Operational Warnings" value={operationalWarningRate} />
        <MetricTile label="Recall@Selected" value={recallAtSelected} />
        <MetricTile label="Approved Evidence" value={approvedEvidenceCoverage} />
      </div>

      <div className="mt-4 rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="text-[11px] font-black uppercase tracking-[0.18em] text-[#648496]">
              Latest persisted RAG quality run
            </div>
            <div className="mt-1 text-sm font-black text-[#0F445B]">{latestRunLabel}</div>
          </div>
          <MetricStatusPill
            ok={thresholdChecks.every((item) => item.ok)}
            label={thresholdChecks.every((item) => item.ok) ? 'Health pass' : 'Needs review'}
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
          title={missingApprovedMemory > 0 ? 'Queue approved translation semantic memory backfill.' : 'Approved semantic memory is current.'}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-[#F0F9FF] px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Database className={`h-4 w-4 text-[#0086CE] ${isBackfilling ? 'animate-pulse' : ''}`} />
          Backfill Approved Memory
        </button>
        <button
          type="button"
          onClick={() => void runRagQuality()}
          disabled={isRunningQuality}
          title="Run and persist a bounded RAG quality evaluation using existing approved cases."
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Activity className={`h-4 w-4 text-[#0086CE] ${isRunningQuality ? 'animate-pulse' : ''}`} />
          Run RAG Quality
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-[#E5F0F6] bg-white p-4">
        <div className="text-[11px] font-black uppercase tracking-[0.18em] text-[#648496]">Top Issues</div>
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
            No RAG maintenance issues reported by the latest health check.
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
      setError('Enter a translation id or an instance id.');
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
        'Failed to load RAG debug bundle.'
      );
      const resolvedTranslationId = debugBundle.translation?.id;

      let contextPreview: Partial<RagQualityLabResult> | null = null;
      if (resolvedTranslationId) {
        contextPreview = await readApiData<Partial<RagQualityLabResult>>(
          await fetch(`/api/ai/context-preview?translationId=${encodeURIComponent(String(resolvedTranslationId))}`, {
            cache: 'no-store',
          }),
          'Failed to load context preview.'
        ).catch(() => null);
      }

      const ragQuality = await readApiData<Record<string, unknown>>(
        await fetch('/api/ai/rag-quality?limit=20', { cache: 'no-store' }),
        'Failed to load RAG quality report.'
      ).catch(() => null);

      setResult({
        ...debugBundle,
        contextPack: contextPreview?.contextPack ?? debugBundle.contextPack,
        renderedFallbackPrompt: contextPreview?.renderedFallbackPrompt ?? debugBundle.renderedFallbackPrompt,
        ragQuality,
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to run RAG Quality Lab.');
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
        <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">RAG Quality Lab</div>
        <h2 className="text-2xl font-black tracking-tight text-[#0F445B]">Context Trace</h2>
        <p className="max-w-3xl text-sm font-medium leading-6 text-[#4A6B7C]">
          Check one translation against the existing context preview, debug bundle, glossary, and RAG quality telemetry.
        </p>
      </div>

      <form onSubmit={runLab} className="grid gap-3 lg:grid-cols-[1fr_1fr_160px_auto]">
        <input
          value={translationId}
          onChange={(event) => setTranslationId(event.target.value)}
          placeholder="Translation ID"
          className="rounded-xl border border-[#CBD5E1] px-3 py-2 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
        />
        <input
          value={instanceId}
          onChange={(event) => setInstanceId(event.target.value)}
          placeholder="Instance ID, if no translation ID"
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
          {isLoading ? 'Tracing...' : 'Trace RAG'}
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
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Source Text</div>
            <div className="text-sm font-semibold leading-6 text-[#0F445B]">
              {result.translation?.englishText ?? 'Unknown source text'}
            </div>
            <div className="mt-3 text-xs font-bold text-[#648496]">
              Translation #{result.translation?.id ?? 'unknown'} · {result.translation?.instanceId ?? 'unknown'} · {result.translation?.dlcTag ?? 'no pack'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Review Audit Summary</div>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {renderAuditSummary(reviewAudit)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Candidates / Scores</div>
            <div className="space-y-2">
              {options.slice(0, 4).map((option) => (
                <div key={option.id} className="rounded-xl border border-[#E5F0F6] bg-white p-3 text-xs font-semibold text-[#4A6B7C]">
                  <div className="font-black text-[#0F445B]">
                    Option {option.id}
                    {option.isRecommended ? ' · recommended' : ''}
                    {option.autoApproveEligible ? ' · auto-approve eligible' : ''}
                  </div>
                  <div className="mt-1">{option.suggestedText ?? '(empty)'}</div>
                </div>
              ))}
              {options.length === 0 && candidateScores.length === 0 && (
                <div className="text-sm font-bold text-[#648496]">No options or candidate scores found.</div>
              )}
              {candidateScores.slice(0, 4).map((score, index) => (
                <div key={`${score.id ?? 'score'}-${index}`} className="text-xs font-bold text-[#648496]">
                  Rank {score.rank ?? index + 1}: {score.score ?? 'n/a'} · {score.id ?? 'candidate'}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Retrieved Wiki / Tuning Context</div>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {firstLines(result.contextPack?.gameKnowledgeContext ?? result.contextPack?.dictionaryContext, 1600)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Glossary / Locked Terms</div>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold leading-5 text-[#334155]">
              {firstLines(result.contextPack?.glossaryText, 1600)}
            </pre>
          </div>

          <div className="rounded-2xl border border-[#E5F0F6] bg-white p-4 lg:col-span-2">
            <div className="mb-2 text-xs font-black uppercase tracking-wider text-[#648496]">Selected Evidence / Trace</div>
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
                <div className="text-sm font-bold text-[#648496]">No selected evidence in the debug bundle.</div>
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
      setError(loadError instanceof Error ? loadError.message : 'Failed to load Wiki import run detail.');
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
      setError(loadError instanceof Error ? loadError.message : 'Failed to load Wiki import audit.');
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
    (selectedRun?.badge === 'Legacy' ? 'legacy/unknown' : 'unknown');
  const wikiArticlesValue = siteArticles === null ? 'n/a' : formatKnowledgeCount(siteArticles);
  const sampleSourceLabel = detail?.samples.sampleSource === 'summary'
    ? 'Historical Sample'
    : 'Current DB Sample';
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
        throw new Error(payload?.error?.message ?? 'Failed to archive superseded wiki runs.');
      }
      const archived = Number(payload.data?.archived ?? 0);
      setAuditNotice(archived > 0 ? `Archived ${archived.toLocaleString()} superseded wiki run(s).` : 'No superseded wiki runs needed archiving.');
      await loadRuns();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : 'Failed to archive superseded wiki runs.');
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
          ? `${result.pruned.toLocaleString()} archived wiki run(s) are eligible for pruning.`
          : 'No archived wiki runs are old enough to prune.'
      );
    } catch (pruneError) {
      setError(pruneError instanceof Error ? pruneError.message : 'Failed to preview archived wiki run pruning.');
    } finally {
      setIsPruning(false);
    }
  };

  const pruneArchivedRuns = async () => {
    const typed = window.prompt('Type PRUNE_ARCHIVED_WIKI_RUNS to delete old archived wiki run history. Canonical RAG rows and source observations are not deleted.');
    if (typed !== 'PRUNE_ARCHIVED_WIKI_RUNS') {
      setAuditNotice('Prune cancelled; confirmation text did not match.');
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
      setAuditNotice(`Pruned ${Number(result.pruned ?? 0).toLocaleString()} archived wiki run(s).`);
      await loadRuns();
    } catch (pruneError) {
      setError(pruneError instanceof Error ? pruneError.message : 'Failed to prune archived wiki run history.');
    } finally {
      setIsPruning(false);
    }
  };

  return (
    <div className="rounded-3xl border border-[#E5F0F6] bg-white p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] lg:col-span-12">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.18em] text-[#0086CE]">Wiki Import Runs</div>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-[#0F445B]">Fandom Coverage Audit</h2>
          <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-[#4A6B7C]">
            These cards are import-run history inside one active Postgres database, not separate databases.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => void archiveSupersededRuns()}
            disabled={isArchiving || isLoading}
            title="Hide older duplicate/policy-superseded wiki import runs. This does not delete RAG rows, source ledger, embeddings, or the database volume."
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Database className={`h-4 w-4 text-[#0086CE] ${isArchiving ? 'animate-pulse' : ''}`} />
            Archive Superseded Runs
          </button>
          <button
            onClick={() => void loadRuns()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BDE0F5] bg-white px-4 py-2 text-sm font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF]"
          >
            <RefreshCcw className={`h-4 w-4 text-[#0086CE] ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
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
          No wiki import runs have been recorded yet.
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-4">
            {databaseSummary && (
              <div className="rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#0369A1]">
                  <Database className="h-4 w-4" />
                  Active Database
                </div>
                <div className="text-sm font-black text-[#0F445B]">{databaseSummary.name}</div>
                <div className="mt-2 text-xs font-bold leading-5 text-[#4A6B7C]">
                  One physical DB. Active wiki rows: {formatKnowledgeCount(databaseSummary.activeWikiRows)}.
                  Pending wiki embeddings: {formatKnowledgeCount(databaseSummary.pendingWikiEmbeddings)}.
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
                    <div className="text-xs font-black uppercase tracking-wider text-[#648496]">Wiki Freshness</div>
                    <div className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-[#94A3B8]">
                      Main namespace only
                    </div>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${getFreshnessClassName(databaseSummary.wikiFreshness.status)}`}>
                    {getFreshnessLabel(databaseSummary.wikiFreshness.status)}
                  </span>
                </div>
                <div className="text-xs font-bold leading-5 text-[#4A6B7C]">
                  DB latest: {formatWikiTimestamp(databaseSummary.wikiFreshness.latestDbRevisionTimestamp)}
                  <br />
                  RecentChanges: {formatWikiTimestamp(databaseSummary.wikiFreshness.latestRecentChangeTimestamp)}
                  {databaseSummary.wikiFreshness.latestRecentChangeTitle
                    ? ` (${databaseSummary.wikiFreshness.latestRecentChangeTitle})`
                    : ''}
                  <br />
                  Lag: {formatFreshnessLag(databaseSummary.wikiFreshness.behindSeconds)}
                </div>
                {(databaseSummary.wikiFreshness.excludedRecentChanges?.length ?? 0) > 0 && (
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-black uppercase tracking-wider text-[#7C3AED]">
                      Excluded non-main changes
                    </div>
                    {databaseSummary.wikiFreshness.excludedRecentChanges?.slice(0, 3).map((change) => (
                      <a
                        key={`${change.title}:${change.revisionId ?? change.timestamp}`}
                        href={`https://sims.fandom.com/wiki/${encodeURIComponent(change.title.replace(/ /g, '_')).replace(/%2F/g, '/')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-1 text-[11px] font-bold leading-5 text-[#5B21B6] hover:underline"
                      >
                        {change.title}: ns {change.namespaceId ?? 'unknown'} / rev {change.revisionId ?? 'unknown'} / {formatWikiTimestamp(change.timestamp)}
                      </a>
                    ))}
                  </div>
                )}
                {databaseSummary.wikiFreshness.error && (
                  <div className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[11px] font-bold text-[#92400E]">
                    Freshness check failed: {databaseSummary.wikiFreshness.error}
                  </div>
                )}
                {databaseSummary.wikiFreshness.stalePages.length > 0 && (
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-black uppercase tracking-wider text-[#B91C1C]">Stale vs RecentChanges</div>
                    {databaseSummary.wikiFreshness.stalePages.slice(0, 3).map((page) => (
                      <a
                        key={`${page.title}:${page.apiRevisionId ?? page.apiTimestamp}`}
                        href={page.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] font-bold leading-5 text-[#B91C1C] hover:underline"
                      >
                        {page.title}: API rev {page.apiRevisionId ?? 'unknown'} / DB rev {page.dbRevisionId ?? 'missing'}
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
                {showRunHistory ? 'Hide archived history' : 'Show archived history'}
              </button>
            )}
            {runs.length > 0 && (
              <details className="rounded-2xl border border-[#E5F0F6] bg-white p-3">
                <summary className="cursor-pointer text-xs font-black uppercase tracking-wider text-[#0F445B]">
                  Advanced run cleanup
                </summary>
                <p className="mt-2 text-xs font-semibold leading-5 text-[#648496]">
                  Prune deletes only old archived rows from import-run history. It does not delete canonical RAG rows,
                  source observations, embeddings, or Docker volumes.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void previewPruneArchivedRuns()}
                    disabled={isPruning || isLoading}
                    className="rounded-xl border border-[#BDE0F5] bg-[#F8FAFC] px-3 py-2 text-xs font-black text-[#0F445B] transition hover:border-[#0086CE] hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Preview prune
                  </button>
                  <button
                    type="button"
                    onClick={() => void pruneArchivedRuns()}
                    disabled={isPruning || isLoading || !(prunePreview?.pruned && prunePreview.pruned > 0)}
                    className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-black text-[#B91C1C] transition hover:border-[#EF4444] hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Prune archived run history
                  </button>
                </div>
                {prunePreview ? (
                  <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] font-bold leading-5 text-[#4A6B7C]">
                    Eligible: {Number(prunePreview.pruned ?? 0).toLocaleString()} / scanned {Number(prunePreview.scanned ?? 0).toLocaleString()}.
                    Cutoff: {formatAuditDate(prunePreview.cutoff ?? null)}. Keeps latest Full API, latest Dump, and latest 5 Delta groups.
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
                    {run.badge}
                  </span>
                  <span className="text-[11px] font-bold text-[#648496]">{formatAuditDate(run.createdAt)}</span>
                </div>
                <div className="text-sm font-black text-[#0F445B]">
                  {getWikiRunLabel(run.summary)}
                </div>
                <div className="mt-1 text-xs font-bold text-[#648496]">
                  {formatKnowledgeCount(run.processedCount)} chunks, {formatKnowledgeCount(run.missingCount)} missing
                </div>
                {readSummaryString(run.summary, 'namespaceScope') && (
                  <div className="mt-2 inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-bold text-[#64748B]">
                    namespace: {readSummaryString(run.summary, 'namespaceScope')}
                  </div>
                )}
                {run.supersededBy && (
                  <div className="mt-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-bold text-[#64748B]">
                    Superseded by {run.supersededBy.slice(0, 8)}
                  </div>
                )}
                {!isHistoryCard && historyCount > 1 && (
                  <div className="mt-2 rounded-lg border border-[#BDE0F5] bg-white px-2 py-1 text-[11px] font-bold text-[#4A6B7C]">
                    Latest of {historyCount} similar runs
                  </div>
                )}
              </button>
            ))}
          </div>

          <div className="space-y-5 lg:col-span-8">
            <div className="grid gap-3 sm:grid-cols-4">
              <MetricTile label="Coverage" value={coverageStatus} />
              <MetricTile label="Pages" value={formatKnowledgeCount(pageCount)} />
              <MetricTile label="Chunks" value={formatKnowledgeCount(chunkCount ?? selectedRun?.processedCount ?? 0)} />
              <MetricTile label="Wiki Articles" value={wikiArticlesValue} />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <MetricTile label="Latest Revision" value={maxRevisionId ? String(maxRevisionId) : 'unknown'} />
              <MetricTile label="Latest Wiki Time" value={formatWikiTimestamp(maxRevisionTimestamp)} />
              <MetricTile label="Marked Missing" value={formatKnowledgeCount(selectedRun?.missingCount ?? 0)} />
            </div>

            {databaseSummary && (
              <div className="grid gap-3 sm:grid-cols-3">
                <MetricTile label="Current DB Wiki Time" value={formatWikiTimestamp(databaseSummary.latestWikiRevisionTimestamp)} />
                <MetricTile label="Local Dump Time" value={formatAuditDate(databaseSummary.latestLocalDumpTimestamp)} />
                <MetricTile label="Pending by Source" value={`wiki ${formatKnowledgeCount(databaseSummary.pendingWikiEmbeddings)} / tuning ${formatKnowledgeCount(databaseSummary.pendingTuningEmbeddings)}`} />
              </div>
            )}

            {databaseSummary && (
              <div className="rounded-2xl border border-[#E5F0F6] bg-[#F8FAFC] p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Current Coverage</div>
                <div className="flex flex-wrap gap-2">
                  {currentCoverage.length > 0 ? (
                    currentCoverage.map((item) => (
                      <span key={item.sourceConfidence} className="rounded-full border border-[#BDE0F5] bg-white px-3 py-1 text-xs font-black text-[#0F445B]">
                        {formatSourceConfidence(item.sourceConfidence)}: {formatKnowledgeCount(item.rows)}
                      </span>
                    ))
                  ) : (
                    <span className="text-sm font-bold text-[#648496]">Coverage ledger has not been populated yet.</span>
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
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#648496]">Context Kind Distribution</div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(detail.counters.byContextKind).length > 0 ? (
                    Object.entries(detail.counters.byContextKind).map(([kind, count]) => (
                      <span key={kind} className="rounded-full border border-[#BDE0F5] bg-white px-3 py-1 text-xs font-black text-[#0F445B]">
                        {kind}: {formatKnowledgeCount(count)}
                      </span>
                    ))
                  ) : (
                    <span className="text-sm font-bold text-[#648496]">No context-kind counters for this run.</span>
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
                  placeholder="Check title, e.g. The Sims 4: Growing Together"
                  className="w-full rounded-xl border border-[#CBD5E1] py-2 pl-9 pr-3 text-sm font-bold text-[#0F445B] outline-none transition focus:border-[#0086CE]"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedRunId || isLoading}
                className="rounded-xl bg-[#0086CE] px-4 py-2 text-sm font-black text-white transition hover:bg-[#0075B4] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Check Title
              </button>
            </form>

            {detail?.titleLookup && (
              <div className="rounded-2xl border border-[#BDE0F5] bg-[#F0F9FF] p-4">
                <div className="mb-3 text-xs font-black uppercase tracking-wider text-[#0369A1]">
                  Title Lookup: {detail.titleLookup.query}
                </div>
                {titleLookupMatches.length > 0 ? (
                  <div className="space-y-2">
                    {titleLookupMatches.slice(0, 5).map((match) => (
                      <WikiSampleRow key={match.id} sample={match} />
                    ))}
                  </div>
                ) : (
                  <div className="text-sm font-bold text-[#0369A1]">No active wiki chunks matched that title.</div>
                )}
                {titleLookupObservations.length > 0 && (
                  <div className="mt-4 rounded-xl border border-[#BDE0F5] bg-white p-3">
                    <div className="mb-2 text-[11px] font-black uppercase tracking-wider text-[#0369A1]">Source Observations</div>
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
                              rev {observation.wikiRevisionId ?? 'unknown'} - {formatWikiTimestamp(observation.wikiRevisionTimestamp)}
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
                      Legacy run has no durable summary sample; showing current row ownership.
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {importedPageSamples.slice(0, 5).map((sample) => (
                    <WikiSampleRow key={sample.id} sample={sample} />
                  ))}
                  {importedPageSamples.length === 0 && (
                    <div className="text-sm font-bold text-[#648496]">No imported sample rows for this run.</div>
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
          {sample.contextKind ?? 'unknown'}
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
          rev {sample.wikiRevisionId ?? 'unknown'} - {formatWikiTimestamp(sample.wikiRevisionTimestamp)}
        </span>
        {sample.sourceUrl && (
          <a
            href={sample.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-black text-[#0086CE] hover:underline"
          >
            Source <ExternalLink className="h-3 w-3" />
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
