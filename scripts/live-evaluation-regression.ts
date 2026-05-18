import 'dotenv/config';

const DEFAULT_TRANSLATION_IDS = [23881, 23879, 46780, 46762, 23895];
const ENGLISH_HEAVY_REGRESSION_TRANSLATION_ID = 23881;
const ENGLISH_HEAVY_REGRESSION_OPTION_KEY = 'SUG-437228';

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
  ids: number[];
  queue: boolean;
  poll: boolean;
  timeoutMs: number;
  intervalMs: number;
};

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const readValue = (name: string): string | null => {
    const index = args.indexOf(name);
    if (index === -1) return null;
    return args[index + 1] ?? null;
  };

  const ids = (readValue('--ids') ?? DEFAULT_TRANSLATION_IDS.join(','))
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);

  return {
    baseUrl: (readValue('--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    ids: ids.length > 0 ? ids : DEFAULT_TRANSLATION_IDS,
    queue: args.includes('--queue'),
    poll: args.includes('--poll'),
    timeoutMs: Number(readValue('--timeout-ms') ?? 15 * 60 * 1000),
    intervalMs: Number(readValue('--interval-ms') ?? 5000),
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
      autoApprove: true,
      forceApprove: true,
    }),
  });
}

async function listEvaluationJobs(args: Args): Promise<OpsJobRow[]> {
  const data = await apiFetch<{ jobs: OpsJobRow[] }>(args, '/api/ops/jobs?kind=evaluation&limit=200', {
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
  return status === 'completed' || status === 'failed';
}

async function waitForRegressionJobs(args: Args, queuedAtMs: number): Promise<OpsJobRow[]> {
  const targetIds = new Set(args.ids);
  const deadline = Date.now() + Math.max(30_000, args.timeoutMs);
  let latest: OpsJobRow[] = [];

  while (Date.now() < deadline) {
    latest = (await listEvaluationJobs(args))
      .filter((job) => idsOverlap(job, targetIds) && createdAfter(job, queuedAtMs))
      .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));

    const covered = new Set(latest.flatMap((job) => job.translationIds ?? []).filter((id) => targetIds.has(id)));
    const allTargetsCovered = args.ids.every((id) => covered.has(id));
    const allTerminal = latest.length > 0 && latest.every((job) => isTerminal(job.status));
    if (allTargetsCovered && allTerminal) return latest;

    const statuses = latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none found yet';
    console.log(`[wait] evaluation jobs: ${statuses}`);
    await new Promise((resolve) => setTimeout(resolve, Math.max(1000, args.intervalMs)));
  }

  throw new Error(`Timed out waiting for live evaluation jobs. Last seen: ${latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none'}`);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readApprovalResults(value: unknown): Array<Record<string, unknown>> {
  const record = readRecord(value);
  const raw = record?.approvalResults;
  return Array.isArray(raw) ? raw.flatMap((item) => readRecord(item) ?? []) : [];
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
  const blocked = typeof score.autoApproveBlockedReason === 'string' ? ` blocked=${score.autoApproveBlockedReason}` : '';
  return `${optionKey} score=${value ?? 'unknown'} eligible=${String(score.autoApproveEligible ?? 'unknown')} flags=${flags}${blocked}`;
}

function getDetailScoresForTranslation(detail: OpsJobDetail, translationId: number): Array<Record<string, unknown>> {
  const batchItem = detail.batchTranslations.find((item) => item.translationId === translationId);
  if (batchItem) return batchItem.scores;
  return detail.scores;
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

async function main() {
  const args = parseArgs();
  console.log(`Live evaluation regression target: ${args.ids.join(', ')}`);
  console.log(`Base URL: ${args.baseUrl}`);

  if (!args.queue) {
    console.log('Dry report only. No evaluation job was queued.');
    console.log('Run with --queue --poll to queue Evaluate + Approve and wait for completion.');
    return;
  }

  const queuedAtMs = Date.now();
  const queued = await queueEvaluation(args);
  console.log(`Queued Evaluate + Approve: requested=${queued.requestedCount}, eligible=${queued.eligibleCount}, queued=${queued.queuedCount}, skipped=${queued.skippedCount}, chunks=${queued.chunkCount}`);
  if (!args.poll) {
    console.log('Queue submitted. Re-run with --poll to wait and print per-row results.');
    return;
  }

  const jobs = await waitForRegressionJobs(args, queuedAtMs);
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
      console.log(`translation ${translationId}: ${topScores(scores).map(formatScore).join(' | ')}`);
      const regression = scores.find((score) => score.optionKey === ENGLISH_HEAVY_REGRESSION_OPTION_KEY);
      if (regression) {
        console.log(`translation ${translationId} regression option: ${formatScore(regression)}`);
      }
    }
  }

  assertEnglishHeavyRegressionBlocked(details);
  assertAllTargetsReported(args, details);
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
