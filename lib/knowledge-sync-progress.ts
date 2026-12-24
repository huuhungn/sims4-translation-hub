export type KnowledgeSyncPhase =
  | 'idle'
  | 'queued'
  | 'parsing_wiki'
  | 'parsing_tuning'
  | 'syncing_wiki_api'
  | 'upserting'
  | 'embedding'
  | 'completed'
  | 'failed';

export type KnowledgeSyncUiProgress = {
  phase: KnowledgeSyncPhase;
  action: string | null;
  jobId: string | null;
  processed: number | null;
  total: number | null;
  remaining: number | null;
  failed: number;
  skippedThisRun: number;
  rate: string;
  etaSeconds: string;
  currentBatchSize: number | null;
  batchStrategy: string | null;
  timeoutCount: number;
  lastFallbackReason: string;
  lastLog: string;
  counterLabel: string | null;
  isDeterminate: boolean;
};

export function readKnowledgeProgressString(
  progress: Record<string, unknown> | null,
  key: string
): string {
  const value = progress?.[key];
  return typeof value === 'string' ? value : '';
}

export function readKnowledgeProgressNumber(
  progress: Record<string, unknown> | null,
  key: string
): number | null {
  const value = progress?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeKnowledgeSyncPhase(
  stage: string,
  status?: string | null
): KnowledgeSyncPhase {
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';

  switch (stage) {
    case 'starting':
      return 'queued';
    case 'parsing_wiki':
      return 'parsing_wiki';
    case 'parsing_tuning':
      return 'parsing_tuning';
    case 'syncing_wiki_api':
      return 'syncing_wiki_api';
    case 'embedding_changed_missing':
      return 'embedding';
    case 'completed':
      return 'completed';
    default:
      return status === 'waiting' || status === 'delayed' || status === 'active' ? 'queued' : 'idle';
  }
}

export function getKnowledgeSyncPhaseLabel(phase: KnowledgeSyncPhase): string {
  switch (phase) {
    case 'queued':
      return 'Queued';
    case 'parsing_wiki':
      return 'Parsing Wiki';
    case 'parsing_tuning':
      return 'Parsing XML';
    case 'syncing_wiki_api':
      return 'Syncing Wiki API';
    case 'upserting':
      return 'Upserting';
    case 'embedding':
      return 'Embedding';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    default:
      return 'Idle';
  }
}

type KnowledgeSyncParsedLog = Pick<
  KnowledgeSyncUiProgress,
  'processed' | 'total' | 'remaining' | 'counterLabel' | 'isDeterminate'
> & { phase?: KnowledgeSyncPhase };

export function parseKnowledgeSyncLogLine(line: string): KnowledgeSyncParsedLog | null {
  const wikiDumpMatch = line.match(/\[progress\]\s+([\d,]+)\s+pages scanned,\s+([\d,]+)\s+accepted,\s+([\d,]+)\s+skipped/i);
  if (wikiDumpMatch) {
    const scanned = parseCount(wikiDumpMatch[1]);
    const accepted = parseCount(wikiDumpMatch[2]);
    const skipped = parseCount(wikiDumpMatch[3]);
    return {
      processed: scanned,
      total: null,
      remaining: null,
      counterLabel: `${formatLogCount(scanned)} pages scanned, ${formatLogCount(accepted)} accepted, ${formatLogCount(skipped)} skipped`,
      isDeterminate: false,
      phase: 'parsing_wiki',
    };
  }

  const tuningMatch = line.match(/\[progress\]\s+([\d,]+)\s+XML files scanned,\s+([\d,]+)\s+with strings/i);
  if (tuningMatch) {
    const scanned = parseCount(tuningMatch[1]);
    const accepted = parseCount(tuningMatch[2]);
    return {
      processed: scanned,
      total: null,
      remaining: null,
      counterLabel: `${formatLogCount(scanned)} XML files scanned, ${formatLogCount(accepted)} with strings`,
      isDeterminate: false,
      phase: 'parsing_tuning',
    };
  }

  const upsertMatch = line.match(/\[upsert\]\s+([\d,]+)\/([\d,]+)\s+chunks processed/i);
  if (upsertMatch) {
    const processed = parseCount(upsertMatch[1]);
    const total = parseCount(upsertMatch[2]);
    return {
      processed,
      total,
      remaining: Math.max(0, total - processed),
      counterLabel: `${formatLogCount(processed)}/${formatLogCount(total)} chunks upserted`,
      isDeterminate: total > 0,
      phase: 'upserting',
    };
  }

  const apiFetchMatch = line.match(/Fetched\s+([\d,]+)\s+page\(s\), built\s+([\d,]+)\s+chunk\(s\)/i);
  if (apiFetchMatch) {
    const pages = parseCount(apiFetchMatch[1]);
    const chunks = parseCount(apiFetchMatch[2]);
    return {
      processed: chunks,
      total: null,
      remaining: null,
      counterLabel: `${formatLogCount(pages)} pages fetched, ${formatLogCount(chunks)} chunks built`,
      isDeterminate: false,
      phase: 'syncing_wiki_api',
    };
  }

  const apiFullProgressMatch = line.match(/\[progress\]\s+([\d,]+)\s+API full page\(s\) fetched/i);
  if (apiFullProgressMatch) {
    const pages = parseCount(apiFullProgressMatch[1]);
    return {
      processed: pages,
      total: null,
      remaining: null,
      counterLabel: `${formatLogCount(pages)} API full pages fetched`,
      isDeterminate: false,
      phase: 'syncing_wiki_api',
    };
  }

  const apiRevisionProgressMatch = line.match(/\[progress\]\s+([\d,]+)\/([\d,]+)\s+API revision page\(s\) fetched/i);
  if (apiRevisionProgressMatch) {
    const processed = parseCount(apiRevisionProgressMatch[1]);
    const total = parseCount(apiRevisionProgressMatch[2]);
    return {
      processed,
      total,
      remaining: Math.max(0, total - processed),
      counterLabel: `${formatLogCount(processed)}/${formatLogCount(total)} API revision pages fetched`,
      isDeterminate: total > 0,
      phase: 'syncing_wiki_api',
    };
  }

  const recentChangeProgressMatch = line.match(/\[progress\]\s+([\d,]+)\s+recent change page reference\(s\) found/i);
  if (recentChangeProgressMatch) {
    const refs = parseCount(recentChangeProgressMatch[1]);
    return {
      processed: refs,
      total: null,
      remaining: null,
      counterLabel: `${formatLogCount(refs)} recent change page references found`,
      isDeterminate: false,
      phase: 'syncing_wiki_api',
    };
  }

  const savedMatch = line.match(/Saved\s+([\d,]+)\s+new,\s+([\d,]+)\s+changed,\s+([\d,]+)\s+unchanged;\s+marked\s+([\d,]+)\s+missing/i);
  if (savedMatch) {
    const inserted = parseCount(savedMatch[1]);
    const changed = parseCount(savedMatch[2]);
    const unchanged = parseCount(savedMatch[3]);
    const missing = parseCount(savedMatch[4]);
    const processed = inserted + changed + unchanged;
    return {
      processed,
      total: processed,
      remaining: 0,
      counterLabel: `${formatLogCount(inserted)} new, ${formatLogCount(changed)} changed, ${formatLogCount(unchanged)} unchanged, ${formatLogCount(missing)} missing`,
      isDeterminate: processed > 0,
      phase: 'upserting',
    };
  }

  return null;
}

export function buildKnowledgeSyncUiProgress(input: {
  jobId?: string | null;
  status?: string | null;
  progress?: Record<string, unknown> | null;
  rate?: string;
  etaSeconds?: string;
}): KnowledgeSyncUiProgress {
  const progress = input.progress ?? null;
  const stage = readKnowledgeProgressString(progress, 'stage');
  const lastLog = readKnowledgeProgressString(progress, 'lastLog');
  const parsedLog = lastLog ? parseKnowledgeSyncLogLine(lastLog) : null;
  const phase = parsedLog?.phase ?? normalizeKnowledgeSyncPhase(stage, input.status);
  const total = readKnowledgeProgressNumber(progress, 'total');
  const remaining = readKnowledgeProgressNumber(progress, 'remaining');
  const processed = readKnowledgeProgressNumber(progress, 'processed');
  const failed = readKnowledgeProgressNumber(progress, 'failed') ?? 0;
  const skippedThisRun = readKnowledgeProgressNumber(progress, 'skippedThisRun') ?? 0;
  const action = readKnowledgeProgressString(progress, 'action') || null;
  const currentBatchSize = readKnowledgeProgressNumber(progress, 'currentBatchSize');
  const batchStrategy = readKnowledgeProgressString(progress, 'batchStrategy') || null;
  const timeoutCount = readKnowledgeProgressNumber(progress, 'timeoutCount') ?? 0;
  const lastFallbackReason = readKnowledgeProgressString(progress, 'lastFallbackReason');
  const workerRowsPerMinute = readKnowledgeProgressNumber(progress, 'rowsPerMinute');
  const workerEtaSeconds = readKnowledgeProgressNumber(progress, 'etaSeconds');
  const rate = workerRowsPerMinute !== null ? workerRowsPerMinute.toFixed(2) : input.rate ?? '0';
  const etaSeconds = workerEtaSeconds !== null ? String(workerEtaSeconds) : input.etaSeconds ?? '0';

  if (phase === 'embedding' && total !== null && remaining !== null) {
    return {
      phase,
      action,
      jobId: input.jobId ?? null,
      processed: Math.max(0, total - remaining),
      total,
      remaining,
      failed,
      skippedThisRun,
      rate,
      etaSeconds,
      currentBatchSize,
      batchStrategy,
      timeoutCount,
      lastFallbackReason,
      lastLog,
      counterLabel: `${formatLogCount(Math.max(0, total - remaining))}/${formatLogCount(total)} embedded, ${formatLogCount(remaining)} remaining`,
      isDeterminate: total > 0,
    };
  }

  return {
    phase,
    action,
    jobId: input.jobId ?? null,
    processed: parsedLog?.processed ?? processed,
    total: parsedLog?.total ?? total,
    remaining: parsedLog?.remaining ?? remaining,
    failed,
    skippedThisRun,
    rate,
    etaSeconds,
    currentBatchSize,
    batchStrategy,
    timeoutCount,
    lastFallbackReason,
    lastLog,
    counterLabel: parsedLog?.counterLabel ?? null,
    isDeterminate: parsedLog?.isDeterminate ?? (total !== null && total > 0),
  };
}

/** For the English counter labels taken from the job log. */
function formatLogCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('en-US');
}

export function formatKnowledgeCount(value: number | null | undefined): string {
  return Math.max(0, Math.round(value ?? 0)).toLocaleString('vi-VN');
}

function parseCount(raw: string): number {
  return Number.parseInt(raw.replace(/,/g, ''), 10) || 0;
}
