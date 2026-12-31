import '../../lib/env-loader-config';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { freshScoreSql } from '../../domain/evaluation/freshness';
import { loadLocalEnvFile, printDbTarget } from '../../lib/env-loader';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '../../lib/evaluation-metadata';
import { getConfiguredEvaluationChatModelName } from '../../services/ollama.service';
import { getActivePrompts } from '../../services/prompt.service';
import { listOpsJobs } from '../../services/ops.service';
import { unprotectedStatusSql } from '../../services/translation-status-sql';
import { parseFlags, readNumber, readValue } from './_lib/cli';
import { apiPost } from './_lib/hub-client';
import { REPORT_DIR, timestampSlug, writeReportPair } from './_lib/reports';
import { LIVE_STATUSES } from './_lib/run-state';

type RunArgs = {
  baseUrl: string;
  limit: number;
  startAfterId: number | null;
  dryRun: boolean;
  skipQueueCheck: boolean;
  reportPath: string | null;
  jsonReportPath: string | null;
};

type EligibleRow = {
  id: number;
  status: string;
  englishText: string;
  scoreId: string;
  scorePercent: number | null;
  modelName: string | null;
};

type BulkApproveBestResponse = {
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
};

type RunReport = {
  generatedAt: string;
  dryRun: boolean;
  limit: number;
  startAfterId: number | null;
  freshness: {
    evaluationVersion: string;
    promptHash: string;
    modelName: string;
  };
  eligibleCount: number;
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
  rows: EligibleRow[];
  markdownPath: string;
  jsonPath: string;
};

const EDITOR_ID = 'codex@sims4.local';

function parseArgs(args = process.argv.slice(2)): RunArgs {
  const argv = parseFlags(
    args,
    ['--base-url', '--limit', '--start-after-id', '--report', '--json-report'],
    ['--apply', '--dry-run', '--skip-queue-check'],
  );
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    limit: Math.max(1, Math.min(5000, readNumber(argv, '--limit') ?? 500)),
    startAfterId: readNumber(argv, '--start-after-id'),
    // Writes only when asked: without --apply the run is a dry run.
    dryRun: !argv.has('--apply') || argv.has('--dry-run'),
    skipQueueCheck: argv.has('--skip-queue-check'),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

function defaultReportPath(slug: string): string {
  return path.join(REPORT_DIR, `approve-current-eligible-${slug}.md`);
}

function defaultJsonReportPath(slug: string): string {
  return path.join(REPORT_DIR, `approve-current-eligible-${slug}.json`);
}

function rowsFromExecute<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

function compact(value: string, maxLength = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 3)}...`;
}

async function assertQueuesIdle() {
  const liveJobs = [];
  for (const status of LIVE_STATUSES) {
    const snapshot = await listOpsJobs({ status, limit: 20 });
    liveJobs.push(...snapshot.jobs);
  }
  if (liveJobs.length > 0) {
    const summary = liveJobs
      .slice(0, 5)
      .map((job) => `${job.kind}:${job.status}:${job.id}`)
      .join(', ');
    throw new Error(`Queues are not idle; current eligible approval skipped. Live jobs: ${summary}`);
  }
}

async function getFreshness() {
  const prompts = await getActivePrompts();
  return {
    evaluationVersion: EVALUATION_VERSION,
    promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
    modelName: getConfiguredEvaluationChatModelName(),
  };
}

async function listEligibleRows(args: RunArgs, freshness: Awaited<ReturnType<typeof getFreshness>>): Promise<EligibleRow[]> {
  const startClause = args.startAfterId ? sql`and target.id > ${args.startAfterId}` : sql``;
  const result = await db.execute(sql`
    select
      target.id,
      target.status,
      target.english_text as "englishText",
      best_score.value ->> 'id' as "scoreId",
      case
        when best_score.value ->> 'score' ~ '^[0-9]+(\\.[0-9]+)?$'
          then (best_score.value ->> 'score')::float
        else null
      end as "scorePercent",
      best_score.value ->> 'modelName' as "modelName"
    from translations target
    cross join lateral jsonb_array_elements(coalesce(target.candidate_scores, '[]'::jsonb)) as best_score(value)
    where ${unprotectedStatusSql(sql`target.status`)}
      and ${freshScoreSql(sql, 'best_score.value', 'target.english_text', freshness, '\n      and ')}
      and coalesce((best_score.value ->> 'autoApproveEligible')::boolean, false) = true
      and case
        when best_score.value ->> 'rank' ~ '^[0-9]+$'
          then (best_score.value ->> 'rank')::int = 1
        else false
      end
      ${startClause}
    order by target.id asc
    limit ${args.limit}
  `);

  return rowsFromExecute<EligibleRow>(result);
}

async function approveRows(args: RunArgs, rows: EligibleRow[]): Promise<BulkApproveBestResponse> {
  if (args.dryRun || rows.length === 0) {
    return {
      requestedCount: rows.length,
      approvedCount: 0,
      skippedCount: args.dryRun ? rows.length : 0,
      approvedIds: [],
    };
  }

  const approvedIds: number[] = [];
  let requestedCount = 0;
  let approvedCount = 0;
  let skippedCount = 0;

  for (let index = 0; index < rows.length; index += 500) {
    const chunk = rows.slice(index, index + 500);
    const response = await apiPost<BulkApproveBestResponse>(args.baseUrl, EDITOR_ID, '/api/workspace/strings/bulk-approve-best', {
      ids: chunk.map((row) => row.id),
    });
    requestedCount += response.requestedCount;
    approvedCount += response.approvedCount;
    skippedCount += response.skippedCount;
    approvedIds.push(...response.approvedIds);
  }

  return { requestedCount, approvedCount, skippedCount, approvedIds };
}

function buildMarkdownReport(report: RunReport): string {
  const lines = [
    '# Approve Current Eligible Run',
    '',
    `Generated: ${report.generatedAt}`,
    `Dry run: ${report.dryRun ? 'yes' : 'no'}`,
    `Limit: ${report.limit}`,
    `Start after ID: ${report.startAfterId ?? 'none'}`,
    '',
    '## Freshness',
    '',
    `- Evaluation version: ${report.freshness.evaluationVersion}`,
    `- Prompt hash: ${report.freshness.promptHash}`,
    `- Model: ${report.freshness.modelName}`,
    '',
    '## Summary',
    '',
    `- Current rank-1 eligible rows: ${report.eligibleCount}`,
    `- Requested through guarded bulk approve API: ${report.requestedCount}`,
    `- Approved: ${report.approvedCount}`,
    `- Skipped by guard: ${report.skippedCount}`,
    '',
    '## Rows',
    '',
  ];

  if (report.rows.length === 0) {
    lines.push('- none');
  } else {
    for (const row of report.rows.slice(0, 300)) {
      const marker = report.approvedIds.includes(row.id) ? 'approved' : report.dryRun ? 'dry-run' : 'skipped';
      lines.push(`- #${row.id} ${marker}: score=${row.scorePercent ?? 'unknown'} option=${row.scoreId} source=${compact(row.englishText, 100)}`);
    }
    if (report.rows.length > 300) {
      lines.push(`- ... ${report.rows.length - 300} more`);
    }
  }

  lines.push(
    '',
    '## Notes',
    '',
    '- This fast-lane never calls LLMs and never writes directly to the database.',
    '- Approval is delegated to /api/workspace/strings/bulk-approve-best, so existing hard guards and semantic sync behavior remain authoritative.',
    '- Use this after evaluation/stale-score runs to convert already-scored safe rows without another LLM pass.'
  );

  return `${lines.join('\n')}\n`;
}

async function main() {
  loadLocalEnvFile();
  printDbTarget();
  const args = parseArgs();
  if (!args.dryRun && !args.skipQueueCheck) {
    await assertQueuesIdle();
  }

  const freshness = await getFreshness();
  const slug = timestampSlug();
  const rows = await listEligibleRows(args, freshness);
  const approval = await approveRows(args, rows);
  const report: RunReport = {
    generatedAt: new Date().toISOString(),
    dryRun: args.dryRun,
    limit: args.limit,
    startAfterId: args.startAfterId,
    freshness,
    eligibleCount: rows.length,
    requestedCount: approval.requestedCount,
    approvedCount: approval.approvedCount,
    skippedCount: approval.skippedCount,
    approvedIds: approval.approvedIds,
    rows,
    markdownPath: args.reportPath ?? defaultReportPath(slug),
    jsonPath: args.jsonReportPath ?? defaultJsonReportPath(slug),
  };

  await writeReportPair(report.markdownPath, buildMarkdownReport(report), report.jsonPath, report);
  console.log(`[approve-current-eligible] eligible=${report.eligibleCount} approved=${report.approvedCount} dryRun=${report.dryRun ? 'yes' : 'no'}`);
  console.log(`[approve-current-eligible] report=${report.markdownPath}`);
  console.log(`[approve-current-eligible] json=${report.jsonPath}`);
  process.exit(0);
}

main().catch((error) => {
  console.error('[approve-current-eligible] failed', error);
  process.exit(1);
});
