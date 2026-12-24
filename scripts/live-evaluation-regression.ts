import '../lib/env-loader-config';
import { sql, type SQL } from 'drizzle-orm';
import { loadLocalEnvFile } from '../lib/env-loader';

const DEFAULT_TRANSLATION_IDS = [23881, 23879, 46780, 46762, 23895];
const ENGLISH_HEAVY_REGRESSION_TRANSLATION_ID = 23881;
const ENGLISH_HEAVY_REGRESSION_OPTION_KEY = 'SUG-437228';
const BROAD_PROFILE_MIN_SOURCE_LENGTH = 120;
const BROAD_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 1000;
const BROAD_PROFILE_DEFAULT_CHUNK_SIZE = 1;
const BROAD_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 60_000;
const QUALITY_SMALL_PROFILE_MIN_SOURCE_LENGTH = 250;
const QUALITY_SMALL_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 700;
const QUALITY_SMALL_PROFILE_DEFAULT_CHUNK_SIZE = 1;
const QUALITY_SMALL_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 120_000;
const MEDIUM_PROFILE_MIN_SOURCE_LENGTH = 500;
const MEDIUM_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 899;
const MEDIUM_PROFILE_DEFAULT_CHUNK_SIZE = 1;
const MEDIUM_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 180_000;
const HARDCASE_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 1500;
const HARDCASE_PROFILE_DEFAULT_CHUNK_SIZE = 1;
const HARDCASE_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 120_000;
const HARDCASE_ANCHOR_TRANSLATION_IDS = [23881];
const STRESS_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 12_000;
const STRESS_PROFILE_DEFAULT_CHUNK_SIZE = 1;
const STRESS_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 90_000;
const BROAD_PROFILE_PATTERNS = [
  'long_dlc_description',
  'multiline_or_tags',
  'placeholder_syntax',
  'legal_or_help_text',
  'glossary_locked_terms',
] as const;
const MEDIUM_PROFILE_PATTERNS = [
  'long_dlc_description',
  'multiline_or_tags',
  'placeholder_syntax',
  'glossary_locked_terms',
] as const;
const QUALITY_SMALL_PROFILE_PATTERNS = [
  'moderate_dlc_description',
  'multiline_or_tags',
  'placeholder_syntax',
  'glossary_locked_terms',
] as const;
const HARDCASE_PROFILE_PATTERNS = [
  'source_copy_english_heavy',
  'placeholder_syntax',
  'multiline_or_tags',
  'section_symbol',
  'glossary_locked_terms',
  'dlc_flavor_text',
] as const;

type RegressionProfile = 'core' | 'quality-small' | 'medium' | 'broad' | 'hardcase' | 'stress';
type EvaluationMode = 'quality' | 'balanced' | 'latency' | 'deep';

type BroadRegressionRow = {
  translationId: number;
  pattern: string;
  sourceLength: number;
  sourcePreview: string;
};

type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
  message?: string;
  error?: { message?: string };
};

type OpsJobRow = {
  id: string;
  kind: string;
  status: string;
  createdAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  translationIds?: number[];
  progress?: unknown;
  returnValue?: unknown;
  failedReason?: string | null;
};
type OpsJobStatus = 'completed' | 'failed' | 'active' | 'waiting' | 'delayed';
const TERMINAL_JOB_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);

type OpsJobDetail = {
  job: OpsJobRow & { returnValue?: unknown };
  batchTranslations: Array<{
    translationId: number;
    workspaceHref: string;
    scores: Array<Record<string, unknown>>;
    options: Array<Record<string, unknown>>;
  }>;
  scores: Array<Record<string, unknown>>;
};

type Args = {
  baseUrl: string;
  profile: RegressionProfile;
  ids: number[];
  explicitIds: boolean;
  limit: number;
  chunkSize: number | null;
  maxSourceLength: number | null;
  rowTimeoutMs: number | null;
  evaluationMode: EvaluationMode;
  approve: boolean;
  queue: boolean;
  poll: boolean;
  timeoutMs: number;
  intervalMs: number;
  broadRows: BroadRegressionRow[];
};

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const readValue = (name: string): string | null => {
    const index = args.indexOf(name);
    if (index === -1) return null;
    return args[index + 1] ?? null;
  };

  const readNumber = (name: string): number | null => {
    const value = readValue(name);
    if (value === null) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const profileValue = readValue('--profile');
  const profile: RegressionProfile =
    profileValue === 'stress'
      ? 'stress'
      : profileValue === 'hardcase'
        ? 'hardcase'
      : profileValue === 'broad'
        ? 'broad'
        : profileValue === 'quality-small'
          ? 'quality-small'
        : profileValue === 'medium'
          ? 'medium'
          : 'core';
  const idsValue = readValue('--ids');
  const ids = (idsValue ?? (profile === 'core' ? DEFAULT_TRANSLATION_IDS.join(',') : ''))
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  const defaultLimit = profile === 'quality-small' ? 5 : profile === 'medium' ? 10 : 20;
  const limit = Math.max(1, Math.min(50, Number(readValue('--limit') ?? defaultLimit)));
  const defaultChunkSize =
    profile === 'stress'
      ? STRESS_PROFILE_DEFAULT_CHUNK_SIZE
      : profile === 'hardcase'
        ? HARDCASE_PROFILE_DEFAULT_CHUNK_SIZE
      : profile === 'quality-small'
        ? QUALITY_SMALL_PROFILE_DEFAULT_CHUNK_SIZE
      : profile === 'medium'
        ? MEDIUM_PROFILE_DEFAULT_CHUNK_SIZE
      : profile === 'broad'
        ? BROAD_PROFILE_DEFAULT_CHUNK_SIZE
        : null;
  const defaultMaxSourceLength =
    profile === 'stress'
      ? STRESS_PROFILE_DEFAULT_MAX_SOURCE_LENGTH
      : profile === 'hardcase'
        ? HARDCASE_PROFILE_DEFAULT_MAX_SOURCE_LENGTH
      : profile === 'quality-small'
        ? QUALITY_SMALL_PROFILE_DEFAULT_MAX_SOURCE_LENGTH
      : profile === 'medium'
        ? MEDIUM_PROFILE_DEFAULT_MAX_SOURCE_LENGTH
      : profile === 'broad'
        ? BROAD_PROFILE_DEFAULT_MAX_SOURCE_LENGTH
        : null;
  const defaultRowTimeoutMs =
    profile === 'stress'
      ? STRESS_PROFILE_DEFAULT_ROW_TIMEOUT_MS
      : profile === 'hardcase'
        ? HARDCASE_PROFILE_DEFAULT_ROW_TIMEOUT_MS
      : profile === 'quality-small'
        ? QUALITY_SMALL_PROFILE_DEFAULT_ROW_TIMEOUT_MS
      : profile === 'medium'
        ? MEDIUM_PROFILE_DEFAULT_ROW_TIMEOUT_MS
      : profile === 'broad'
        ? BROAD_PROFILE_DEFAULT_ROW_TIMEOUT_MS
        : null;
  const requestedChunkSize = readNumber('--chunk-size');
  const requestedMaxSourceLength = readNumber('--max-source-length');
  const requestedRowTimeoutMs = readNumber('--row-timeout-ms');
  const approveRequested = args.includes('--approve');
  const defaultEvaluationMode: EvaluationMode =
    profile === 'broad' || profile === 'hardcase' || profile === 'stress'
      ? 'latency'
      : 'quality';
  const evaluationMode: EvaluationMode = args.includes('--latency')
    ? 'latency'
    : args.includes('--deep')
      ? 'deep'
    : args.includes('--balanced')
      ? 'balanced'
      : args.includes('--quality')
        ? 'quality'
        : defaultEvaluationMode;

  return {
    baseUrl: (readValue('--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    profile,
    ids: ids.length > 0 ? ids : profile === 'core' ? DEFAULT_TRANSLATION_IDS : [],
    explicitIds: idsValue !== null,
    limit,
    chunkSize: requestedChunkSize === null
      ? defaultChunkSize
      : Math.max(1, Math.min(100, Math.floor(requestedChunkSize))),
    maxSourceLength: requestedMaxSourceLength === null
      ? defaultMaxSourceLength
      : Math.max(profile === 'medium' ? MEDIUM_PROFILE_MIN_SOURCE_LENGTH : profile === 'quality-small' ? QUALITY_SMALL_PROFILE_MIN_SOURCE_LENGTH : BROAD_PROFILE_MIN_SOURCE_LENGTH, Math.floor(requestedMaxSourceLength)),
    rowTimeoutMs: requestedRowTimeoutMs === null
      ? defaultRowTimeoutMs
      : Math.max(10_000, Math.min(10 * 60_000, Math.floor(requestedRowTimeoutMs))),
    evaluationMode,
    approve: evaluationMode === 'deep' || profile === 'stress' || profile === 'medium' || profile === 'quality-small' || profile === 'hardcase'
      ? false
      : approveRequested || profile === 'core',
    queue: args.includes('--queue'),
    poll: args.includes('--poll'),
    timeoutMs: Number(readValue('--timeout-ms') ?? 15 * 60 * 1000),
    intervalMs: Number(readValue('--interval-ms') ?? 5000),
    broadRows: [],
  };
}

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return {};
  return {
    authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
  };
}

async function apiFetch<T>(args: Args, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${args.baseUrl}${path}`, {
    ...init,
    headers: {
      ...authHeaders(),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const payload = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new Error(payload.error?.message ?? payload.message ?? `HTTP ${response.status} from ${path}`);
  }
  return payload.data;
}

async function queueEvaluation(args: Args) {
  return apiFetch<{
    requestedCount: number;
    eligibleCount: number;
    queuedCount: number;
    skippedCount: number;
    chunkCount: number;
  }>(args, '/api/workspace/evaluate', {
    method: 'POST',
    body: JSON.stringify({
      translationIds: args.ids,
      autoApprove: args.approve,
      forceApprove: args.approve,
      ...(args.chunkSize ? { chunkSize: args.chunkSize } : {}),
      ...(args.rowTimeoutMs ? { rowTimeoutMs: args.rowTimeoutMs } : {}),
      evaluationMode: args.evaluationMode,
    }),
  });
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

async function queueEvaluationInScriptChunks(args: Args) {
  if (!args.chunkSize || args.chunkSize >= args.ids.length) {
    return queueEvaluation(args);
  }

  const chunks = chunkArray(args.ids, args.chunkSize);
  const totals = {
    requestedCount: 0,
    eligibleCount: 0,
    queuedCount: 0,
    skippedCount: 0,
    chunkCount: 0,
  };

  for (const chunk of chunks) {
    const queued = await queueEvaluation({ ...args, ids: chunk });
    totals.requestedCount += queued.requestedCount;
    totals.eligibleCount += queued.eligibleCount;
    totals.queuedCount += queued.queuedCount;
    totals.skippedCount += queued.skippedCount;
    totals.chunkCount += queued.chunkCount;
  }

  return totals;
}

type DbExecute = {
  execute: (query: SQL) => Promise<unknown>;
};

function normalizeBroadRows(rows: unknown): BroadRegressionRow[] {
  return Array.isArray(rows)
    ? rows.flatMap((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
        const record = row as Record<string, unknown>;
        const translationId = Number(record.translation_id ?? record.translationId);
        const sourceLength = Number(record.source_length ?? record.sourceLength);
        const pattern = typeof record.pattern === 'string' ? record.pattern : 'unknown';
        const sourcePreview = typeof record.source_preview === 'string'
          ? record.source_preview
          : typeof record.sourcePreview === 'string'
            ? record.sourcePreview
            : '';
        if (!Number.isInteger(translationId) || translationId <= 0) return [];
        return [{
          translationId,
          pattern,
          sourceLength: Number.isFinite(sourceLength) ? sourceLength : 0,
          sourcePreview,
        }];
      })
    : [];
}

async function queryBroadPatternRows(
  db: DbExecute,
  pattern: string,
  condition: SQL,
  limit: number,
  options: {
    minSourceLength: number;
    maxSourceLength: number;
    excludeBoilerplate: boolean;
    excludeLegalAndLicenseBoilerplate: boolean;
  }
): Promise<BroadRegressionRow[]> {
  const rows = await db.execute(sql`
    select
      id as translation_id,
      ${pattern}::text as pattern,
      length(english_text)::int as source_length,
      left(regexp_replace(english_text, '\\s+', ' ', 'g'), 180) as source_preview
    from translations
    where target_locale = 'Vietnamese'
      and status <> 'approved'
      and length(trim(english_text)) > 0
      and length(english_text) between ${options.minSourceLength} and ${options.maxSourceLength}
      and (${options.excludeBoilerplate
        ? sql`not (english_text ilike any(array[
        '%license agreement%',
        '%redistribution and use%',
        '%copyright%',
        '%for use of openSSL%',
        '%for use of python%'
      ]))`
        : sql`true`})
      and (${options.excludeLegalAndLicenseBoilerplate
        ? sql`not (english_text ilike any(array[
        '%license%',
        '%copyright%',
        '%privacy%',
        '%user agreement%',
        '%terms of service%',
        '%redistribution and use%',
        '%for use of openSSL%',
        '%for use of python%'
      ]))`
        : sql`true`})
      and (
        jsonb_array_length(coalesce(candidates, '[]'::jsonb)) > 0
        or nullif(trim(coalesce(ai_suggestion, '')), '') is not null
        or nullif(trim(coalesce(vietnamese_text, '')), '') is not null
      )
      and (${condition})
    order by length(english_text) desc, updated_at desc, id desc
    limit ${limit}
  `);
  return normalizeBroadRows(rows);
}

async function queryKnownTranslationRows(
  db: DbExecute,
  ids: number[],
  pattern: string
): Promise<BroadRegressionRow[]> {
  if (ids.length === 0) return [];
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const orderCases = sql.join(ids.map((id, index) => sql`when ${id} then ${index}`), sql` `);
  const rows = await db.execute(sql`
    select
      id as translation_id,
      ${pattern}::text as pattern,
      length(english_text)::int as source_length,
      left(regexp_replace(english_text, '\\s+', ' ', 'g'), 180) as source_preview
    from translations
    where id in (${idList})
    order by case id ${orderCases} else 999 end
  `);
  return normalizeBroadRows(rows);
}

async function selectProfileRegressionRows(
  profile: Exclude<RegressionProfile, 'core'>,
  limit: number,
  maxSourceLength: number
): Promise<BroadRegressionRow[]> {
  loadLocalEnvFile();
  const { db } = await import('../db');
  const patterns =
    profile === 'quality-small'
      ? QUALITY_SMALL_PROFILE_PATTERNS
      : profile === 'medium'
      ? MEDIUM_PROFILE_PATTERNS
      : profile === 'hardcase'
        ? HARDCASE_PROFILE_PATTERNS
        : BROAD_PROFILE_PATTERNS;
  const perPatternLimit = Math.max(3, Math.ceil(limit / patterns.length) + 2);
  const excludeBoilerplate = profile === 'broad' || profile === 'medium' || profile === 'quality-small' || profile === 'hardcase';
  const queryOptions = {
    minSourceLength: profile === 'medium'
      ? MEDIUM_PROFILE_MIN_SOURCE_LENGTH
      : profile === 'quality-small'
        ? QUALITY_SMALL_PROFILE_MIN_SOURCE_LENGTH
        : BROAD_PROFILE_MIN_SOURCE_LENGTH,
    maxSourceLength,
    excludeBoilerplate,
    excludeLegalAndLicenseBoilerplate: profile === 'medium' || profile === 'quality-small' || profile === 'hardcase',
  };
  if (profile === 'stress') {
    const stressGroups = await Promise.all([
      queryBroadPatternRows(
        db,
        'stress_legal_license',
        sql`length(english_text) >= 1500 or english_text ilike any(array['%license%', '%copyright%', '%redistribution and use%', '%terms of service%', '%privacy%'])`,
        perPatternLimit,
        queryOptions
      ),
      queryBroadPatternRows(
        db,
        'stress_long_dlc',
        sql`length(english_text) >= 1500 and coalesce(dlc_tag, source_scope_key, '') <> ''`,
        perPatternLimit,
        queryOptions
      ),
    ]);
    const selected: BroadRegressionRow[] = [];
    const seen = new Set<number>();
    for (const row of stressGroups.flat()) {
      if (seen.has(row.translationId)) continue;
      seen.add(row.translationId);
      selected.push(row);
      if (selected.length >= limit) return selected;
    }
    return selected;
  }

  if (profile === 'hardcase') {
    const hardcaseGroups = await Promise.all([
      queryKnownTranslationRows(db, HARDCASE_ANCHOR_TRANSLATION_IDS, 'source_copy_english_heavy'),
      queryBroadPatternRows(
        db,
        'placeholder_syntax',
        sql`english_text ~ '\\{[0-9][^}]*\\}'`,
        perPatternLimit,
        queryOptions
      ),
      queryBroadPatternRows(
        db,
        'multiline_or_tags',
        sql`english_text like '%' || chr(10) || '%' or english_text ~ '<[^>]+>'`,
        perPatternLimit,
        queryOptions
      ),
      queryBroadPatternRows(
        db,
        'section_symbol',
        sql`english_text like '%§%'`,
        perPatternLimit,
        queryOptions
      ),
      queryBroadPatternRows(
        db,
        'glossary_locked_terms',
        sql`english_text ilike any(array['%Sims%', '%WooHoo%', '%CAS%', '%Build Mode%', '%Live Mode%', '%Aspiration%', '%Lifestyle%'])`,
        perPatternLimit,
        queryOptions
      ),
      queryBroadPatternRows(
        db,
        'dlc_flavor_text',
        sql`length(english_text) >= 180 and coalesce(dlc_tag, source_scope_key, '') <> ''`,
        perPatternLimit,
        queryOptions
      ),
    ]);
    const selected: BroadRegressionRow[] = [];
    const seen = new Set<number>();
    for (const row of hardcaseGroups.flat()) {
      if (seen.has(row.translationId)) continue;
      seen.add(row.translationId);
      selected.push(row);
      if (selected.length >= limit) return selected;
    }
    return selected;
  }

  const profileGroups = [
    queryBroadPatternRows(
      db,
      profile === 'quality-small' ? 'moderate_dlc_description' : 'long_dlc_description',
      profile === 'quality-small'
        ? sql`length(english_text) between ${QUALITY_SMALL_PROFILE_MIN_SOURCE_LENGTH} and ${QUALITY_SMALL_PROFILE_DEFAULT_MAX_SOURCE_LENGTH} and coalesce(dlc_tag, source_scope_key, '') <> ''`
        : sql`length(english_text) >= 220 and coalesce(dlc_tag, source_scope_key, '') <> ''`,
      perPatternLimit,
      queryOptions
    ),
    queryBroadPatternRows(
      db,
      'multiline_or_tags',
      sql`english_text like '%' || chr(10) || '%' or english_text ~ '<[^>]+>'`,
      perPatternLimit,
      queryOptions
    ),
    queryBroadPatternRows(
      db,
      'placeholder_syntax',
      sql`english_text ~ '\\{[0-9][^}]*\\}'`,
      perPatternLimit,
      queryOptions
    ),
    ...(profile === 'medium' || profile === 'quality-small'
      ? []
      : [
          queryBroadPatternRows(
            db,
            'legal_or_help_text',
            sql`english_text ilike any(array['%legal%', '%privacy%', '%user agreement%', '%terms of service%', '%help%', '%tutorial%'])`,
            perPatternLimit,
            queryOptions
          ),
        ]),
    queryBroadPatternRows(
      db,
      'glossary_locked_terms',
      sql`english_text ilike any(array['%Sims%', '%WooHoo%', '%CAS%', '%Build Mode%', '%Live Mode%', '%Aspiration%', '%Lifestyle%'])`,
      perPatternLimit,
      queryOptions
    ),
  ];
  const groups = await Promise.all(profileGroups);

  const selected: BroadRegressionRow[] = [];
  const seen = new Set<number>();
  for (const row of groups.flat()) {
    if (seen.has(row.translationId)) continue;
    seen.add(row.translationId);
    selected.push(row);
    if (selected.length >= limit) return selected;
  }

  if (selected.length < limit) {
    const fallback = await queryBroadPatternRows(
      db,
      'long_fallback',
      sql`length(english_text) >= ${BROAD_PROFILE_MIN_SOURCE_LENGTH}`,
      limit * 2,
      queryOptions
    );
    for (const row of fallback) {
      if (seen.has(row.translationId)) continue;
      seen.add(row.translationId);
      selected.push(row);
      if (selected.length >= limit) break;
    }
  }

  return selected;
}

async function listEvaluationJobs(args: Args, status?: OpsJobStatus, limit = 200): Promise<OpsJobRow[]> {
  const params = new URLSearchParams({
    kind: 'evaluation',
    limit: String(Math.max(1, Math.min(200, limit))),
  });
  if (status) params.set('status', status);
  const data = await apiFetch<{ jobs: OpsJobRow[] }>(args, `/api/ops/jobs?${params.toString()}`, {
    cache: 'no-store',
  });
  return data.jobs;
}

async function getJobDetail(args: Args, jobId: string): Promise<OpsJobDetail> {
  return apiFetch<OpsJobDetail>(args, `/api/ops/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
}

function idsOverlap(row: OpsJobRow, targetIds: Set<number>): boolean {
  return (row.translationIds ?? []).some((id) => targetIds.has(id));
}

function createdAfter(row: OpsJobRow, sinceMs: number): boolean {
  if (!row.createdAt) return false;
  const createdMs = new Date(row.createdAt).getTime();
  return Number.isFinite(createdMs) && createdMs >= sinceMs - 60_000;
}

function isTerminal(status: string): boolean {
  return TERMINAL_JOB_STATUSES.has(status as OpsJobStatus);
}

function uniqueJobs(jobs: OpsJobRow[]): OpsJobRow[] {
  const byId = new Map<string, OpsJobRow>();
  for (const job of jobs) byId.set(job.id, job);
  return [...byId.values()];
}

async function waitForRegressionJobs(args: Args, queuedAtMs: number, expectedJobCount: number): Promise<OpsJobRow[]> {
  const targetIds = new Set(args.ids);
  const effectiveTimeoutMs = getEffectivePollTimeoutMs(args);
  const deadline = Date.now() + effectiveTimeoutMs;
  let latest: OpsJobRow[] = [];
  const statusesToPoll: OpsJobStatus[] = ['completed', 'failed', 'active', 'waiting', 'delayed'];
  const listLimit = Math.min(200, Math.max(expectedJobCount + 20, 50));

  while (Date.now() < deadline) {
    const statusRows = await Promise.all(statusesToPoll.map((status) => listEvaluationJobs(args, status, listLimit)));
    latest = uniqueJobs(statusRows.flat())
      .filter((job) => idsOverlap(job, targetIds) && createdAfter(job, queuedAtMs))
      .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));

    const covered = new Set(latest.flatMap((job) => job.translationIds ?? []).filter((id) => targetIds.has(id)));
    const allTargetsCovered = args.ids.every((id) => covered.has(id));
    const allTerminal = latest.length >= expectedJobCount && latest.every((job) => isTerminal(job.status));
    if (allTargetsCovered && allTerminal) return latest;

    const statusSummary = latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none found yet';
    console.log(`[wait] evaluation jobs: ${statusSummary}`);
    await new Promise((resolve) => setTimeout(resolve, Math.max(1000, args.intervalMs)));
  }

  throw new Error(`Timed out waiting for live evaluation jobs. Last seen: ${latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none'}`);
}

function getEffectivePollTimeoutMs(args: Args): number {
  const requestedTimeoutMs = Math.max(30_000, args.timeoutMs);
  if (!args.poll || args.evaluationMode !== 'quality') return requestedTimeoutMs;

  const rowTimeoutMs = args.rowTimeoutMs ?? (
    args.profile === 'medium'
      ? MEDIUM_PROFILE_DEFAULT_ROW_TIMEOUT_MS
      : args.profile === 'quality-small'
        ? QUALITY_SMALL_PROFILE_DEFAULT_ROW_TIMEOUT_MS
        : null
  );
  if (!rowTimeoutMs || args.ids.length === 0) return requestedTimeoutMs;

  const estimatedSequentialBudgetMs = args.ids.length * rowTimeoutMs + Math.min(5 * 60_000, Math.max(60_000, args.ids.length * 15_000));
  return Math.max(requestedTimeoutMs, estimatedSequentialBudgetMs);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readApprovalResults(value: unknown): Array<Record<string, unknown>> {
  const record = readRecord(value);
  const raw = record?.approvalResults;
  return Array.isArray(raw) ? raw.flatMap<Record<string, unknown>>((item) => readRecord(item) ?? []) : [];
}

function collectApprovalResults(detail: OpsJobDetail): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  return [
    ...readApprovalResults(detail.job.progress),
    ...readApprovalResults(detail.job.returnValue),
  ].filter((result) => {
    const key = `${String(result.translationId ?? '')}:${String(result.approvalStatus ?? '')}:${String(result.autoApprovedOptionKey ?? '')}:${String(result.blockedReason ?? '')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readApprovalSummary(detail: OpsJobDetail): unknown {
  return readRecord(detail.job.returnValue)?.approvalSummary ?? readRecord(detail.job.progress)?.approvalSummary ?? null;
}

function readReturnNumber(detail: OpsJobDetail, key: string): number {
  const value = Number(readRecord(detail.job.returnValue)?.[key]);
  return Number.isFinite(value) ? value : 0;
}

function scoreNumber(score: Record<string, unknown>): number | null {
  for (const key of ['absoluteScore', 'scorePercent', 'score']) {
    const value = Number(score[key]);
    if (Number.isFinite(value)) return key === 'score' && value <= 10 ? value * 10 : value;
  }
  return null;
}

function topScores(scores: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return [...scores]
    .sort((a, b) => {
      const aRank = Number(a.rank ?? a.scoreRank ?? 9999);
      const bRank = Number(b.rank ?? b.scoreRank ?? 9999);
      return aRank - bRank;
    })
    .slice(0, 3);
}

function formatScore(score: Record<string, unknown>): string {
  const optionKey = String(score.optionKey ?? 'unknown');
  const value = scoreNumber(score);
  const flags = Array.isArray(score.riskFlags) ? score.riskFlags.join(',') || 'none' : 'none';
  const groundingWarnings = Array.isArray(score.groundingWarnings) ? score.groundingWarnings.length : 0;
  const evidenceWarnings = Array.isArray(score.evidenceWarnings) ? score.evidenceWarnings.join(',') || 'none' : 'none';
  const operationalWarnings = Array.isArray(score.operationalWarnings) ? score.operationalWarnings.join(',') || 'none' : 'none';
  const blocked = typeof score.autoApproveBlockedReason === 'string' ? ` blocked=${score.autoApproveBlockedReason}` : '';
  const fallback = typeof score.llmFallbackReason === 'string' ? ` fallback=${score.llmFallbackReason}` : '';
  return [
    `${optionKey} score=${value ?? 'unknown'}`,
    `eligible=${String(score.autoApproveEligible ?? 'unknown')}`,
    `language=${String(score.languageStatus ?? 'unknown')}`,
    `format=${String(score.formatStatus ?? 'unknown')}`,
    `rag=${String(score.ragTrustLevel ?? 'unknown')}`,
    `flags=${flags}`,
    `evidenceWarnings=${evidenceWarnings}`,
    `operationalWarnings=${operationalWarnings}`,
    `groundingWarnings=${groundingWarnings}`,
  ].join(' ') + blocked + fallback;
}

function defaultMaxSourceLengthForProfile(profile: RegressionProfile): number {
  if (profile === 'stress') return STRESS_PROFILE_DEFAULT_MAX_SOURCE_LENGTH;
  if (profile === 'hardcase') return HARDCASE_PROFILE_DEFAULT_MAX_SOURCE_LENGTH;
  if (profile === 'quality-small') return QUALITY_SMALL_PROFILE_DEFAULT_MAX_SOURCE_LENGTH;
  if (profile === 'medium') return MEDIUM_PROFILE_DEFAULT_MAX_SOURCE_LENGTH;
  return BROAD_PROFILE_DEFAULT_MAX_SOURCE_LENGTH;
}

function getDetailScoresForTranslation(detail: OpsJobDetail, translationId: number): Array<Record<string, unknown>> {
  const batchItem = detail.batchTranslations.find((item) => item.translationId === translationId);
  if (batchItem) return batchItem.scores;
  return (detail.job.translationIds ?? []).includes(translationId) ? detail.scores : [];
}

function assertEnglishHeavyRegressionBlocked(details: OpsJobDetail[]): void {
  for (const detail of details) {
    const scores = getDetailScoresForTranslation(detail, ENGLISH_HEAVY_REGRESSION_TRANSLATION_ID);
    const regressionScore = scores.find((score) => score.optionKey === ENGLISH_HEAVY_REGRESSION_OPTION_KEY);
    if (!regressionScore) continue;

    const value = scoreNumber(regressionScore);
    const eligible = regressionScore.autoApproveEligible === true;
    const recommended = regressionScore.isRecommended === true || Number(regressionScore.rank ?? regressionScore.scoreRank) === 1;
    if ((value ?? 0) > 30 || eligible || recommended) {
      throw new Error(
        `${ENGLISH_HEAVY_REGRESSION_OPTION_KEY} regression failed: score=${value}, eligible=${eligible}, recommended=${recommended}`
      );
    }
  }
}

function assertAllTargetsReported(args: Args, details: OpsJobDetail[]): void {
  const reportedIds = new Set(
    details.flatMap((detail) =>
      collectApprovalResults(detail)
        .map((result) => Number(result.translationId))
        .filter((translationId) => Number.isInteger(translationId) && translationId > 0)
    )
  );
  const missing = args.ids.filter((translationId) => !reportedIds.has(translationId));
  if (missing.length > 0) {
    throw new Error(`Evaluation regression did not report per-row approval results for: ${missing.join(', ')}`);
  }
}

function assertAllTargetsScored(args: Args, details: OpsJobDetail[]): void {
  const missing = args.ids.filter((translationId) =>
    details.every((detail) => getDetailScoresForTranslation(detail, translationId).length === 0)
  );
  if (missing.length > 0) {
    throw new Error(`Evaluation regression did not record scores for: ${missing.join(', ')}`);
  }
}

async function main() {
  const parsedArgs = parseArgs();
  const broadRows =
    parsedArgs.profile !== 'core' && !parsedArgs.explicitIds
      ? await selectProfileRegressionRows(
          parsedArgs.profile,
          parsedArgs.limit,
          parsedArgs.maxSourceLength ?? defaultMaxSourceLengthForProfile(parsedArgs.profile)
        )
      : [];
  const args = {
    ...parsedArgs,
    ids: broadRows.length > 0 ? broadRows.map((row) => row.translationId) : parsedArgs.ids,
    broadRows,
  };

  if (args.ids.length === 0) {
    throw new Error('No translation IDs were selected for evaluation regression.');
  }

  console.log(`Live evaluation regression profile: ${args.profile}`);
  console.log(`Live evaluation regression target: ${args.ids.join(', ')}`);
  console.log(`Mode: ${args.approve ? 'Evaluate + Approve' : 'Evaluate only'}`);
  console.log(`Base URL: ${args.baseUrl}`);
  console.log(`Chunk size: ${args.chunkSize ?? 'server default'}`);
  console.log(`Max source length: ${args.maxSourceLength ?? 'none'}`);
  console.log(`Row timeout: ${args.rowTimeoutMs ? `${args.rowTimeoutMs}ms` : 'server default'}`);
  console.log(`Evaluation mode: ${args.evaluationMode}`);
  if (args.broadRows.length > 0) {
    console.log(`${args.profile} profile rows:`);
    for (const row of args.broadRows) {
      console.log(`- ${row.pattern} #${row.translationId} len=${row.sourceLength}: ${row.sourcePreview}`);
    }
  }

  if (!args.queue) {
    console.log('Dry report only. No evaluation job was queued.');
    console.log(args.profile !== 'core' && !args.approve
      ? `Run with --queue --poll to queue evaluate-only ${args.profile} regression. Add --approve only when intentionally testing broad approval. Quality-small, medium, hardcase, and stress refuse approval.`
      : 'Run with --queue --poll to queue Evaluate + Approve and wait for completion.');
    return;
  }

  const queuedAtMs = Date.now();
  const queued = await queueEvaluationInScriptChunks(args);
  console.log(`Queued ${args.approve ? 'Evaluate + Approve' : 'Evaluate only'}: requested=${queued.requestedCount}, eligible=${queued.eligibleCount}, queued=${queued.queuedCount}, skipped=${queued.skippedCount}, chunks=${queued.chunkCount}`);
  if (!args.poll) {
    console.log('Queue submitted. Re-run with --poll to wait and print per-row results.');
    return;
  }
  const effectivePollTimeoutMs = getEffectivePollTimeoutMs(args);
  if (effectivePollTimeoutMs > Math.max(30_000, args.timeoutMs)) {
    console.log(`Poll timeout extended to ${effectivePollTimeoutMs}ms for quality-mode sequential row budgets.`);
  }

  const jobs = await waitForRegressionJobs(args, queuedAtMs, queued.chunkCount);
  const details = await Promise.all(jobs.map((job) => getJobDetail(args, job.id)));
  for (const detail of details) {
    console.log(`\nJob ${detail.job.id} status=${detail.job.status} durationMs=${detail.job.durationMs ?? 'unknown'}`);
    console.log(`approvalSummary=${JSON.stringify(readApprovalSummary(detail))}`);
    console.log(`sourceCircuitSummary=${JSON.stringify(readRecord(detail.job.returnValue)?.sourceCircuitSummary ?? readRecord(detail.job.progress)?.sourceCircuitSummary ?? null)}`);
    for (const result of collectApprovalResults(detail)) {
      console.log(`approvalResult=${JSON.stringify(result)}`);
    }
    for (const translationId of args.ids) {
      const scores = getDetailScoresForTranslation(detail, translationId);
      if (scores.length === 0) continue;
      const broadMeta = args.broadRows.find((row) => row.translationId === translationId);
      console.log(`translation ${translationId}${broadMeta ? ` [${broadMeta.pattern}]` : ''}: ${topScores(scores).map(formatScore).join(' | ')}`);
      const regression = scores.find((score) => score.optionKey === ENGLISH_HEAVY_REGRESSION_OPTION_KEY);
      if (regression) {
        console.log(`translation ${translationId} regression option: ${formatScore(regression)}`);
      }
    }
  }

  assertEnglishHeavyRegressionBlocked(details);
  if (args.approve) {
    assertAllTargetsReported(args, details);
  } else {
    assertAllTargetsScored(args, details);
  }
  const failedCount = details.reduce((sum, detail) => sum + readReturnNumber(detail, 'failedCount'), 0);
  if (failedCount > 0) {
    throw new Error(`Evaluation regression completed with failed row count ${failedCount}.`);
  }
  if (jobs.some((job) => job.status === 'failed')) {
    throw new Error(`At least one evaluation job failed: ${jobs.filter((job) => job.status === 'failed').map((job) => `${job.id}:${job.failedReason ?? 'unknown'}`).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
