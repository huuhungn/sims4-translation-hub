import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { asc, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { translationSuggestions, translations } from '../../db/schema';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { listOpsJobs, type OpsJobKind, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import type { CandidateScore } from '../../types';

type Args = {
  baseUrl: string;
  limit: number;
  models: string[];
  chunkSize: number;
  evaluateChunkSize: number;
  rowTimeoutMs: number;
  timeoutMs: number;
  intervalMs: number;
  reportPath: string | null;
  jsonReportPath: string | null;
};

type SelectedRow = {
  id: number;
  status: string;
  englishText: string;
  sourcePreview: string;
};

type SuggestionSnapshot = {
  id: number;
  translationId: number;
  suggestedText: string;
};

type ModelSuggestion = SuggestionSnapshot & {
  modelName: string;
};

type RowReport = {
  translationId: number;
  status: string;
  sourcePreview: string;
  byModel: Array<{
    modelName: string;
    suggestionId: number | null;
    suggestionPreview: string | null;
    scorePercent: number | null;
    scoreStatus: CandidateScore['scoreStatus'] | 'missing';
    hardBlockers: string[];
    protectedSyntax: CandidateScore['formatStatus'] | null;
    languageStatus: CandidateScore['languageStatus'] | null;
    recommendedAction: 'candidate_good' | 'manual_review' | 'retry_or_deep_evaluate' | 'missing_candidate';
  }>;
};

type Report = {
  runId: string;
  generatedAt: string;
  models: string[];
  selectedCount: number;
  evaluatedCount: number;
  rowReports: RowReport[];
  aggregate: Record<string, {
    generated: number;
    scored: number;
    notScored: number;
    hardBlocked: number;
    protectedSyntaxFailures: number;
    averageScorePercent: number | null;
  }>;
};

const REPORT_DIR = path.join('.omx', 'reports');
const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_LIMIT = 50;
const DEFAULT_ROW_TIMEOUT_MS = 180_000;
const TERMINAL_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);
const HARD_BLOCKERS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
  'glossary_locked_missing',
]);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

function readNumber(args: string[], name: string): number | null {
  const raw = readValue(args, name);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

export function parseArgs(argv = process.argv.slice(2)): Args {
  const models = uniqueValues((readValue(argv, '--models') ?? process.env.OLLAMA_CHAT_MODEL ?? '').split(','));
  if (models.length === 0) {
    throw new Error('Pass --models <a,b> or set OLLAMA_CHAT_MODEL.');
  }
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
    limit: Math.max(1, Math.min(200, readNumber(argv, '--limit') ?? DEFAULT_LIMIT)),
    models,
    chunkSize: Math.max(1, Math.min(10, readNumber(argv, '--chunk-size') ?? 5)),
    evaluateChunkSize: Math.max(1, Math.min(10, readNumber(argv, '--evaluate-chunk-size') ?? 1)),
    rowTimeoutMs: Math.max(30_000, Math.min(600_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    timeoutMs: Math.max(60_000, Math.min(24 * 60 * 60_000, readNumber(argv, '--timeout-ms') ?? 12 * 60 * 60_000)),
    intervalMs: Math.max(1000, Math.min(60_000, readNumber(argv, '--interval-ms') ?? 5000)),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  return password
    ? {
        authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
        'x-editor-id': 'admin@sims4.local',
      }
    : { 'x-editor-id': 'admin@sims4.local' };
}

async function apiPost<T>(args: Args, route: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${args.baseUrl}${route}`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `POST ${route} failed with HTTP ${response.status}`);
  }
  return (payload?.data ?? payload) as T;
}

async function fetchOllamaModels(): Promise<string[]> {
  const baseUrls = uniqueValues([
    process.env.OLLAMA_BASE_URL?.trim() || 'http://localhost:11434',
    ...(process.env.OLLAMA_FALLBACK_BASE_URLS ?? '').split(','),
  ]);
  let lastError: unknown = null;
  for (const baseUrl of baseUrls) {
    try {
      const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/tags`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json() as { models?: Array<{ name?: unknown; model?: unknown }> };
      return (payload.models ?? []).map((model) => String(model.name ?? model.model ?? '').trim()).filter(Boolean);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not read Ollama model list.');
}

async function assertModelsAvailable(models: string[]): Promise<void> {
  const available = new Set(await fetchOllamaModels());
  const missing = models.filter((model) => !available.has(model));
  if (missing.length > 0) {
    throw new Error(`Missing Ollama model(s): ${missing.join(', ')}. Run ollama pull for missing models before A/B testing.`);
  }
}

async function waitForQueueIdle(args: Args): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    const batches = await Promise.all([
      listOpsJobs({ kind: 'evaluation', limit: 100 }),
      listOpsJobs({ kind: 'batch_translate', limit: 100 }),
      listOpsJobs({ kind: 'single_ai_generation', limit: 100 }),
      listOpsJobs({ kind: 'bulk_ai', limit: 100 }),
    ]);
    const live = batches.flatMap((batch) => batch.jobs).filter((job) =>
      job.status === 'active' || job.status === 'waiting' || job.status === 'delayed' || job.status === 'paused'
    );
    if (live.length === 0) return;
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for queue idle: ${live.map((job) => `${job.kind}:${job.id}:${job.status}`).join(', ')}`);
    }
    console.log(`[translation-draft-ab] waiting for ${live.length} live AI job(s).`);
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

function intersects(job: OpsJobRow, ids: Set<number>): boolean {
  return (job.translationIds ?? []).some((id) => ids.has(id));
}

async function waitForJobs(args: Args, kind: OpsJobKind, targetIds: number[], sinceMs: number): Promise<OpsJobRow[]> {
  const ids = new Set(targetIds);
  const startedAt = Date.now();
  let lastLogAt = 0;
  while (true) {
    const batch = await listOpsJobs({ kind, limit: 200 });
    const jobs = batch.jobs.filter((job) => {
      if (!intersects(job, ids)) return false;
      const createdAtMs = job.createdAt ? Date.parse(job.createdAt) : 0;
      return Number.isFinite(createdAtMs) && createdAtMs >= sinceMs - 2000;
    });
    const terminalIds = new Set<number>();
    for (const job of jobs) {
      if (!TERMINAL_STATUSES.has(job.status as OpsJobStatus)) continue;
      for (const id of job.translationIds ?? []) {
        if (ids.has(id)) terminalIds.add(id);
      }
    }
    const now = Date.now();
    if (now - lastLogAt > 60_000 || terminalIds.size === targetIds.length) {
      console.log(`[translation-draft-ab] ${kind}: ${terminalIds.size}/${targetIds.length} ids terminal.`);
      lastLogAt = now;
    }
    if (terminalIds.size >= targetIds.length) return jobs;
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for ${kind} jobs.`);
    }
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

async function selectRows(limit: number): Promise<SelectedRow[]> {
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
    })
    .from(translations)
    .where(sql`${translations.status} in ('needs_review', 'not_translated', 'ai_translated')`)
    .orderBy(asc(translations.id))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    englishText: row.englishText,
    sourcePreview: compact(row.englishText, 140),
  }));
}

async function listSuggestions(ids: number[]): Promise<SuggestionSnapshot[]> {
  if (ids.length === 0) return [];
  return await db
    .select({
      id: translationSuggestions.id,
      translationId: translationSuggestions.translationId,
      suggestedText: translationSuggestions.suggestedText,
    })
    .from(translationSuggestions)
    .where(inArray(translationSuggestions.translationId, ids));
}

async function loadCandidateScoreRows(ids: number[]): Promise<Array<{
  id: number;
  status: string;
  englishText: string;
  candidateScores: CandidateScore[] | null;
}>> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(inArray(translations.id, ids));

  return rows.map((row) => ({
    ...row,
    candidateScores: Array.isArray(row.candidateScores) ? row.candidateScores as CandidateScore[] : null,
  }));
}

function compact(value: string | null | undefined, max = 100): string {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max - 1)}...` : normalized;
}

function scoreForSuggestion(scores: CandidateScore[] | null, suggestion: SuggestionSnapshot | null): CandidateScore | null {
  if (!suggestion || !scores) return null;
  const direct = scores.find((score) => score.id === `SUG-${suggestion.id}`);
  if (direct) return direct;
  return scores.find((score) => score.text.trim() === suggestion.suggestedText.trim()) ?? null;
}

function hardBlockers(score: CandidateScore | null): string[] {
  if (!score) return [];
  const blockers = new Set<string>();
  for (const flag of score.riskFlags ?? []) {
    if (HARD_BLOCKERS.has(String(flag))) blockers.add(String(flag));
  }
  if (score.formatStatus === 'mismatch') blockers.add('format_mismatch');
  if (score.languageStatus === 'english' || score.languageStatus === 'source_copy') blockers.add(score.languageStatus);
  return [...blockers];
}

function recommendedAction(score: CandidateScore | null, suggestion: SuggestionSnapshot | null): RowReport['byModel'][number]['recommendedAction'] {
  if (!suggestion) return 'missing_candidate';
  if (!score || score.scoreStatus === 'not_scored') return 'retry_or_deep_evaluate';
  if (hardBlockers(score).length > 0 || (score.scorePercent ?? 0) < 75) return 'manual_review';
  return 'candidate_good';
}

async function runModel(args: Args, modelName: string, ids: number[]): Promise<ModelSuggestion[]> {
  const before = await listSuggestions(ids);
  const beforeIds = new Set(before.map((suggestion) => suggestion.id));
  const queuedAtMs = Date.now();
  const response = await apiPost<{ acceptedIds: number[]; acceptedCount: number; chunkCount: number }>(
    args,
    '/api/workspace/batch-translate',
    {
      translationIds: ids,
      chunkSize: args.chunkSize,
      draftModelName: modelName,
    }
  );
  if (response.acceptedCount > 0) {
    await waitForJobs(args, 'batch_translate', response.acceptedIds, queuedAtMs);
  }
  const after = await listSuggestions(ids);
  return after
    .filter((suggestion) => !beforeIds.has(suggestion.id))
    .map((suggestion) => ({ ...suggestion, modelName }));
}

async function evaluateRows(args: Args, ids: number[], runId: string): Promise<void> {
  const queuedAtMs = Date.now();
  await apiPost(args, '/api/workspace/evaluate', {
    translationIds: ids,
    autoApprove: false,
    forceApprove: false,
    chunkSize: args.evaluateChunkSize,
    rowTimeoutMs: args.rowTimeoutMs,
    evaluationMode: 'quality',
    runCircuitKey: runId,
  });
  await waitForJobs(args, 'evaluation', ids, queuedAtMs);
}

function buildReport(runId: string, args: Args, rows: SelectedRow[], generated: ModelSuggestion[], scoredRows: Awaited<ReturnType<typeof loadCandidateScoreRows>>): Report {
  const generatedByModelAndRow = new Map<string, SuggestionSnapshot>();
  for (const suggestion of generated) {
    generatedByModelAndRow.set(`${suggestion.modelName}:${suggestion.translationId}`, suggestion);
  }
  const scoredById = new Map(scoredRows.map((row) => [row.id, row]));
  const aggregate: Report['aggregate'] = Object.fromEntries(args.models.map((model) => [
    model,
    {
      generated: 0,
      scored: 0,
      notScored: 0,
      hardBlocked: 0,
      protectedSyntaxFailures: 0,
      averageScorePercent: null,
    },
  ]));
  const scoreSums = new Map<string, { sum: number; count: number }>();

  const rowReports: RowReport[] = rows.map((row) => {
    const scored = scoredById.get(row.id);
    return {
      translationId: row.id,
      status: row.status,
      sourcePreview: row.sourcePreview,
      byModel: args.models.map((modelName) => {
        const suggestion = generatedByModelAndRow.get(`${modelName}:${row.id}`) ?? null;
        const score = scoreForSuggestion(scored?.candidateScores ?? null, suggestion);
        const blockers = hardBlockers(score);
        const bucket = aggregate[modelName];
        if (bucket) {
          if (suggestion) bucket.generated += 1;
          if (score && score.scoreStatus !== 'not_scored') {
            bucket.scored += 1;
            const percent = score.scorePercent ?? score.score * 10;
            const current = scoreSums.get(modelName) ?? { sum: 0, count: 0 };
            current.sum += percent;
            current.count += 1;
            scoreSums.set(modelName, current);
          }
          if (score?.scoreStatus === 'not_scored') bucket.notScored += 1;
          if (blockers.length > 0) bucket.hardBlocked += 1;
          if (score?.formatStatus === 'mismatch') bucket.protectedSyntaxFailures += 1;
        }

        return {
          modelName,
          suggestionId: suggestion?.id ?? null,
          suggestionPreview: suggestion ? compact(suggestion.suggestedText, 140) : null,
          scorePercent: score?.scorePercent ?? null,
          scoreStatus: score?.scoreStatus ?? (score ? 'scored' : 'missing'),
          hardBlockers: blockers,
          protectedSyntax: score?.formatStatus ?? null,
          languageStatus: score?.languageStatus ?? null,
          recommendedAction: recommendedAction(score, suggestion),
        };
      }),
    };
  });

  for (const [modelName, stats] of scoreSums) {
    const bucket = aggregate[modelName];
    if (bucket && stats.count > 0) {
      bucket.averageScorePercent = Math.round((stats.sum / stats.count) * 10) / 10;
    }
  }

  return {
    runId,
    generatedAt: new Date().toISOString(),
    models: args.models,
    selectedCount: rows.length,
    evaluatedCount: scoredRows.length,
    rowReports,
    aggregate,
  };
}

async function writeReport(args: Args, report: Report): Promise<{ markdownPath: string; jsonPath: string }> {
  await mkdir(REPORT_DIR, { recursive: true });
  const markdownPath = args.reportPath ?? path.join(REPORT_DIR, `translation-draft-model-ab-${report.runId}.md`);
  const jsonPath = args.jsonReportPath ?? path.join(REPORT_DIR, `translation-draft-model-ab-${report.runId}.json`);
  const lines = [
    '# Translation Draft Model A/B Report',
    '',
    `Run ID: ${report.runId}`,
    `Generated: ${report.generatedAt}`,
    `Selected rows: ${report.selectedCount}`,
    `Models: ${report.models.join(', ')}`,
    '',
    '## Aggregate',
    '',
    ...Object.entries(report.aggregate).map(([modelName, stats]) =>
      `- ${modelName}: generated=${stats.generated}, scored=${stats.scored}, notScored=${stats.notScored}, ` +
      `hardBlocked=${stats.hardBlocked}, protectedSyntaxFailures=${stats.protectedSyntaxFailures}, avgScore=${stats.averageScorePercent ?? 'n/a'}`
    ),
    '',
    '## Rows',
    '',
    ...report.rowReports.flatMap((row) => [
      `### #${row.translationId} (${row.status})`,
      '',
      `Source: ${row.sourcePreview}`,
      '',
      ...row.byModel.map((model) =>
        `- ${model.modelName}: score=${model.scorePercent ?? model.scoreStatus}, action=${model.recommendedAction}, ` +
        `blockers=${model.hardBlockers.join(', ') || 'none'}, suggestion=${model.suggestionPreview ?? 'none'}`
      ),
      '',
    ]),
  ];
  await writeFile(markdownPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return { markdownPath, jsonPath };
}

async function main() {
  loadLocalEnvFile();
  const args = parseArgs();
  if (args.models.length < 2) {
    throw new Error('Provide at least two models with --models modelA,modelB.');
  }
  await assertModelsAvailable(args.models);
  await waitForQueueIdle(args);

  const rows = await selectRows(args.limit);
  if (rows.length === 0) {
    throw new Error('No eligible needs-review/not-translated rows found for A/B testing.');
  }
  const ids = rows.map((row) => row.id);
  const runId = `draft-ab-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const generated: ModelSuggestion[] = [];

  for (const model of args.models) {
    console.log(`[translation-draft-ab] generating ${ids.length} row(s) with ${model}.`);
    generated.push(...await runModel(args, model, ids));
    await waitForQueueIdle(args);
  }

  console.log(`[translation-draft-ab] evaluating ${ids.length} row(s) with quality evaluator.`);
  await evaluateRows(args, ids, runId);
  await waitForQueueIdle(args);

  const scoredRows = await loadCandidateScoreRows(ids);
  const report = buildReport(runId, args, rows, generated, scoredRows);
  const paths = await writeReport(args, report);
  console.log(`[translation-draft-ab] report=${paths.markdownPath}`);
  console.log(`[translation-draft-ab] json=${paths.jsonPath}`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/translation-draft-model-ab.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[translation-draft-ab] failed', error);
    process.exit(1);
  });
}

