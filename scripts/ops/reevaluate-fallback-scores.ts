import '../../lib/env-loader-config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { loadLocalEnvFile, printDbTarget } from '../../lib/env-loader';
import { listOpsJobs, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import type { CandidateScore } from '../../types';

type ReevaluateFallbackArgs = {
  dryRun: boolean;
  queue: boolean;
  poll: boolean;
  limit: number | null;
  chunkSize: number;
  rowTimeoutMs: number;
  timeoutMs: number;
  intervalMs: number;
  baseUrl: string;
  reportPath: string | null;
  markNotScored: boolean;
};

type FallbackScoreRow = {
  translationId: number;
  status: string;
  fallbackScoreCount: number;
  notScoredCount: number;
  bestFallbackScorePercent: number | null;
  sampleReason: string | null;
};

type EvaluationQueueResponse = {
  requestedCount: number;
  eligibleCount: number;
  queuedCount: number;
  skippedCount: number;
  chunkCount: number;
};

type ReevaluateFallbackSummary = {
  dryRun: boolean;
  queue: boolean;
  poll: boolean;
  targetCount: number;
  statusBreakdown: Array<{ status: string; rows: number }>;
  queuedCount: number;
  skippedCount: number;
  completedJobs: number;
  failedJobs: number;
  markedNotScoredRows: number;
  markedNotScoredScores: number;
  reportPath: string | null;
  samples: FallbackScoreRow[];
  startedAt: string;
  finishedAt: string;
};

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed']);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

function readNumber(args: string[], name: string): number | null {
  const raw = readValue(args, name);
  if (raw === null) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseReevaluateFallbackArgs(argv = process.argv.slice(2)): ReevaluateFallbackArgs {
  const queue = argv.includes('--queue');
  return {
    dryRun: argv.includes('--dry-run') || !queue,
    queue,
    poll: argv.includes('--poll'),
    limit: readNumber(argv, '--limit'),
    chunkSize: Math.max(1, Math.min(50, Math.floor(readNumber(argv, '--chunk-size') ?? 1))),
    rowTimeoutMs: Math.max(10_000, Math.min(24 * 60 * 60_000, Math.floor(readNumber(argv, '--row-timeout-ms') ?? 600_000))),
    timeoutMs: Math.max(10_000, Math.min(24 * 60 * 60_000, Math.floor(readNumber(argv, '--timeout-ms') ?? 12 * 60 * 60_000))),
    intervalMs: Math.max(1000, Math.min(60_000, Math.floor(readNumber(argv, '--interval-ms') ?? 5000))),
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    reportPath: readValue(argv, '--report'),
    markNotScored: argv.includes('--mark-not-scored'),
  };
}

function rawCandidateScorePercent(score: CandidateScore): number | null {
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

export function isFallbackScoreNeedingReevaluation(score: CandidateScore): boolean {
  const reason = score.llmFallbackReason ?? score.qualityFallbackReason ?? null;
  if (!reason) return false;
  if (score.scoreStatus === 'not_scored') return false;
  const scorePercent = rawCandidateScorePercent(score);
  return scorePercent !== null && scorePercent <= 1;
}

function isNotScored(score: CandidateScore): boolean {
  return score.scoreStatus === 'not_scored';
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function getBestScoredCandidate(scores: CandidateScore[]): CandidateScore | null {
  const scored = scores.filter((score) => score.scoreStatus !== 'not_scored');
  return scored.sort((left, right) => (rawCandidateScorePercent(right) ?? -1) - (rawCandidateScorePercent(left) ?? -1))[0] ?? null;
}

async function markLegacyFallbackScoresNotScored(limit: number | null): Promise<{ rows: number; scores: number }> {
  const rows = await db
    .select({
      id: translations.id,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .orderBy(asc(translations.id));

  let markedRows = 0;
  let markedScores = 0;
  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    if (scores.length === 0) continue;
    let changed = false;
    const nextScores = scores.map((score) => {
      if (!isFallbackScoreNeedingReevaluation(score)) return score;
      changed = true;
      markedScores += 1;
      return {
        ...score,
        scoreStatus: 'not_scored' as const,
        autoApproveEligible: false,
        blockedReason:
          // @ts-expect-error refactor-baseline(W0-03): stored score JSON may carry a legacy blockedReason; reading autoApproveBlockedReason instead would change the written row.
          score.blockedReason ??
          'The evaluator did not return a usable score; retry evaluation before approval.',
      };
    });
    if (!changed) continue;
    const best = getBestScoredCandidate(nextScores);
    await db
      .update(translations)
      .set({
        candidateScores: nextScores,
        confidenceScore: best?.score ?? null,
        evaluationReason: best?.reasoning ?? null,
        updatedAt: new Date(),
      })
      .where(eq(translations.id, row.id));
    markedRows += 1;
    if (limit !== null && markedRows >= limit) break;
  }
  return { rows: markedRows, scores: markedScores };
}

function statusBreakdown(rows: FallbackScoreRow[]): Array<{ status: string; rows: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  return [...counts.entries()]
    .map(([status, count]) => ({ status, rows: count }))
    .sort((left, right) => left.status.localeCompare(right.status));
}

async function listFallbackScoreRows(limit: number | null): Promise<FallbackScoreRow[]> {
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .orderBy(asc(translations.id));

  const result: FallbackScoreRow[] = [];
  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const fallbackScores = scores.filter(isFallbackScoreNeedingReevaluation);
    if (fallbackScores.length === 0) continue;
    result.push({
      translationId: row.id,
      status: row.status,
      fallbackScoreCount: fallbackScores.length,
      notScoredCount: scores.filter(isNotScored).length,
      bestFallbackScorePercent: Math.max(...fallbackScores.map((score) => rawCandidateScorePercent(score) ?? 0)),
      sampleReason: fallbackScores[0]?.qualityFallbackReason ?? fallbackScores[0]?.llmFallbackReason ?? null,
    });
    if (limit !== null && result.length >= limit) break;
  }
  return result;
}

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  return password
    ? { authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}` }
    : {};
}

async function apiPost<T>(args: ReevaluateFallbackArgs, pathName: string, body: unknown): Promise<T> {
  const response = await fetch(`${args.baseUrl}${pathName}`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json() as { success: boolean; data?: T; error?: { message?: string }; message?: string };
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new Error(payload.error?.message ?? payload.message ?? `HTTP ${response.status} from ${pathName}`);
  }
  return payload.data;
}

function idsOverlap(row: OpsJobRow, targetIds: Set<number>): boolean {
  return row.translationIds.some((id) => targetIds.has(id));
}

function createdAfter(row: OpsJobRow, sinceMs: number): boolean {
  if (!row.createdAt) return false;
  const createdMs = new Date(row.createdAt).getTime();
  return Number.isFinite(createdMs) && createdMs >= sinceMs - 60_000;
}

async function waitForEvaluationJobs(input: {
  targetIds: number[];
  queuedAtMs: number;
  timeoutMs: number;
  intervalMs: number;
  expectedJobCount: number;
}): Promise<OpsJobRow[]> {
  const targetIds = new Set(input.targetIds);
  const deadline = Date.now() + input.timeoutMs;
  let latest: OpsJobRow[] = [];
  const statuses: OpsJobStatus[] = ['completed', 'failed', 'active', 'waiting', 'delayed'];
  const listLimit = Math.min(200, Math.max(input.expectedJobCount + 20, 50));
  while (Date.now() < deadline) {
    const statusRows = await Promise.all(
      statuses.map((status) => listOpsJobs({ kind: 'evaluation', status, limit: listLimit }))
    );
    latest = statusRows
      .flatMap((result) => result.jobs)
      .filter((job) => idsOverlap(job, targetIds) && createdAfter(job, input.queuedAtMs))
      .sort((left, right) => String(left.createdAt ?? '').localeCompare(String(right.createdAt ?? '')));
    const covered = new Set(latest.flatMap((job) => job.translationIds).filter((id) => targetIds.has(id)));
    const allCovered = input.targetIds.every((id) => covered.has(id));
    const allTerminal = latest.length >= input.expectedJobCount && latest.every((job) => TERMINAL_JOB_STATUSES.has(job.status));
    if (allCovered && allTerminal) return latest;
    await new Promise((resolve) => setTimeout(resolve, input.intervalMs));
  }
  throw new Error(`Timed out waiting for fallback re-evaluation jobs. Last seen: ${latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none'}`);
}

function buildMarkdownReport(summary: ReevaluateFallbackSummary): string {
  return [
    '# Fallback Score Re-Evaluation',
    '',
    `Started: ${summary.startedAt}`,
    `Finished: ${summary.finishedAt}`,
    `Mode: ${summary.queue ? 'queue' : 'audit'}${summary.dryRun ? ' (dry-run)' : ''}`,
    `Targets: ${summary.targetCount}`,
    `Queued: ${summary.queuedCount}`,
    `Skipped: ${summary.skippedCount}`,
    `Completed jobs: ${summary.completedJobs}`,
    `Failed jobs: ${summary.failedJobs}`,
    `Marked not scored rows: ${summary.markedNotScoredRows}`,
    `Marked not scored scores: ${summary.markedNotScoredScores}`,
    '',
    '## Status Breakdown',
    ...summary.statusBreakdown.map((item) => `- ${item.status}: ${item.rows}`),
    '',
    '## Samples',
    ...summary.samples.slice(0, 50).map((row) =>
      `- #${row.translationId} [${row.status}] fallbackScores=${row.fallbackScoreCount}, bestFallback=${row.bestFallbackScorePercent ?? 'n/a'}, reason=${row.sampleReason ?? 'n/a'}`
    ),
    '',
  ].join('\n');
}

async function writeReport(summary: ReevaluateFallbackSummary): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = summary.reportPath ?? path.join('.omx', 'reports', `reevaluate-fallback-scores-${stamp}.md`);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, buildMarkdownReport({ ...summary, reportPath: outputPath }), 'utf8');
  return outputPath;
}

export async function runReevaluateFallbackScores(args: ReevaluateFallbackArgs): Promise<ReevaluateFallbackSummary> {
  loadLocalEnvFile();
  const startedAt = new Date().toISOString();
  const rows = await listFallbackScoreRows(args.limit);
  let queuedCount = 0;
  let skippedCount = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let markedNotScoredRows = 0;
  let markedNotScoredScores = 0;

  if (args.queue && rows.length > 0) {
    const targetIds = rows.map((row) => row.translationId);
    const queuedAtMs = Date.now();
    const response = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
      translationIds: targetIds,
      autoApprove: false,
      forceApprove: false,
      chunkSize: args.chunkSize,
      rowTimeoutMs: args.rowTimeoutMs,
      evaluationMode: 'quality',
    });
    queuedCount = response.queuedCount;
    skippedCount = response.skippedCount;
    if (args.poll && response.chunkCount > 0) {
      const jobs = await waitForEvaluationJobs({
        targetIds,
        queuedAtMs,
        timeoutMs: args.timeoutMs,
        intervalMs: args.intervalMs,
        expectedJobCount: response.chunkCount,
      });
      completedJobs = jobs.filter((job) => job.status === 'completed').length;
      failedJobs = jobs.filter((job) => job.status === 'failed').length;
    }
  }

  if (args.markNotScored || (args.queue && args.poll && failedJobs === 0)) {
    const marked = await markLegacyFallbackScoresNotScored(args.limit);
    markedNotScoredRows = marked.rows;
    markedNotScoredScores = marked.scores;
  }

  const summary: ReevaluateFallbackSummary = {
    dryRun: args.dryRun,
    queue: args.queue,
    poll: args.poll,
    targetCount: rows.length,
    statusBreakdown: statusBreakdown(rows),
    queuedCount,
    skippedCount,
    completedJobs,
    failedJobs,
    markedNotScoredRows,
    markedNotScoredScores,
    reportPath: null,
    samples: rows.slice(0, 100),
    startedAt,
    finishedAt: new Date().toISOString(),
  };
  const reportPath = await writeReport(summary);
  return { ...summary, reportPath };
}

async function main() {
  printDbTarget();
  const summary = await runReevaluateFallbackScores(parseReevaluateFallbackArgs());
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failedJobs > 0) process.exitCode = 1;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/reevaluate-fallback-scores.ts')) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
