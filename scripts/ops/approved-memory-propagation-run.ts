import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { listOpsJobs, type OpsJobStatus } from '../../services/ops.service';

type RunArgs = {
  baseUrl: string;
  limit: number;
  sourceMemoryLimit: number;
  startAfterId: number | null;
  dryRun: boolean;
  skipQueueCheck: boolean;
  reportPath: string | null;
  jsonReportPath: string | null;
};

type ExactApprovedMemoryRow = {
  id: number;
  englishText: string;
  vietnameseText: string;
  status: string;
  approvedPeerId: number;
  approvedPeerUpdatedAt: string | null;
};

type SourceApprovedMemoryRow = {
  id: number;
  englishText: string;
  currentVietnameseText: string;
  approvedVietnameseText: string;
  approvedPeerId: number;
  approvedPeerUpdatedAt: string | null;
};

type BulkApproveResponse = {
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
  exactMatchCount: number;
  approvedCount: number;
  skippedCount: number;
  sourceMemoryCandidateCount: number;
  exactRows: ExactApprovedMemoryRow[];
  sourceMemoryRows: SourceApprovedMemoryRow[];
  markdownPath: string;
  jsonPath: string;
};

const REPORT_DIR = path.join('.omx', 'reports');
const LIVE_STATUSES: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'paused'];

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

function parseArgs(argv = process.argv.slice(2)): RunArgs {
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    limit: Math.max(1, Math.min(1000, readNumber(argv, '--limit') ?? 500)),
    sourceMemoryLimit: Math.max(0, Math.min(1000, readNumber(argv, '--source-memory-limit') ?? 50)),
    startAfterId: readNumber(argv, '--start-after-id'),
    dryRun: argv.includes('--dry-run'),
    skipQueueCheck: argv.includes('--skip-queue-check'),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

function timestampSlug(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function defaultReportPath(slug: string): string {
  return path.join(REPORT_DIR, `approved-memory-propagation-${slug}.md`);
}

function defaultJsonReportPath(slug: string): string {
  return path.join(REPORT_DIR, `approved-memory-propagation-${slug}.json`);
}

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  return password
    ? {
        authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
        'x-editor-id': 'codex@sims4.local',
      }
    : { 'x-editor-id': 'codex@sims4.local' };
}

async function apiPost<T>(args: RunArgs, pathname: string, body: unknown): Promise<T> {
  const response = await fetch(`${args.baseUrl}${pathname}`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? payload?.message ?? `POST ${pathname} failed with ${response.status}`);
  }
  return payload.data as T;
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
    throw new Error(`Queues are not idle; propagation skipped. Live jobs: ${summary}`);
  }
}

async function listExactApprovedMemoryRows(args: RunArgs): Promise<ExactApprovedMemoryRow[]> {
  const startClause = args.startAfterId ? sql`and target.id > ${args.startAfterId}` : sql``;
  const result = await db.execute(sql`
    with approved_pairs as (
      select distinct on (english_text, vietnamese_text)
        id as approved_peer_id,
        english_text,
        vietnamese_text,
        updated_at as approved_peer_updated_at
      from translations
      where status = 'approved'
      order by english_text, vietnamese_text, updated_at desc, id desc
    )
    select
      target.id,
      target.english_text as "englishText",
      target.vietnamese_text as "vietnameseText",
      target.status,
      approved_pairs.approved_peer_id as "approvedPeerId",
      approved_pairs.approved_peer_updated_at as "approvedPeerUpdatedAt"
    from translations target
    join approved_pairs
      on approved_pairs.english_text = target.english_text
     and approved_pairs.vietnamese_text = target.vietnamese_text
    where target.status <> 'approved'
      ${startClause}
    order by target.id asc
    limit ${args.limit}
  `);

  return rowsFromExecute<ExactApprovedMemoryRow>(result);
}

async function listSourceApprovedMemoryRows(args: RunArgs): Promise<SourceApprovedMemoryRow[]> {
  if (args.sourceMemoryLimit <= 0) return [];
  const startClause = args.startAfterId ? sql`and target.id > ${args.startAfterId}` : sql``;
  const result = await db.execute(sql`
    with approved_source as (
      select distinct on (english_text)
        id as approved_peer_id,
        english_text,
        vietnamese_text as approved_vietnamese_text,
        updated_at as approved_peer_updated_at
      from translations
      where status = 'approved'
      order by english_text, updated_at desc, id desc
    )
    select
      target.id,
      target.english_text as "englishText",
      target.vietnamese_text as "currentVietnameseText",
      approved_source.approved_vietnamese_text as "approvedVietnameseText",
      approved_source.approved_peer_id as "approvedPeerId",
      approved_source.approved_peer_updated_at as "approvedPeerUpdatedAt"
    from translations target
    join approved_source
      on approved_source.english_text = target.english_text
    where target.status <> 'approved'
      and target.vietnamese_text <> approved_source.approved_vietnamese_text
      ${startClause}
    order by target.id asc
    limit ${args.sourceMemoryLimit}
  `);

  return rowsFromExecute<SourceApprovedMemoryRow>(result);
}

async function approveExactRows(args: RunArgs, rows: ExactApprovedMemoryRow[]): Promise<BulkApproveResponse> {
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

  for (let index = 0; index < rows.length; index += 1000) {
    const chunk = rows.slice(index, index + 1000);
    const response = await apiPost<BulkApproveResponse>(args, '/api/workspace/strings/bulk-approve', {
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
    '# Approved Memory Propagation Run',
    '',
    `Generated: ${report.generatedAt}`,
    `Dry run: ${report.dryRun ? 'yes' : 'no'}`,
    `Limit: ${report.limit}`,
    `Start after ID: ${report.startAfterId ?? 'none'}`,
    '',
    '## Summary',
    '',
    `- Exact source+Vietnamese approved-memory matches: ${report.exactMatchCount}`,
    `- Approved via Workspace bulk approve API: ${report.approvedCount}`,
    `- Skipped: ${report.skippedCount}`,
    `- Source-only approved-memory candidates sampled: ${report.sourceMemoryCandidateCount}`,
    '',
    '## Exact Matches',
    '',
  ];

  if (report.exactRows.length === 0) {
    lines.push('- none');
  } else {
    for (const row of report.exactRows.slice(0, 200)) {
      lines.push(
        `- #${row.id} matched approved #${row.approvedPeerId}: ${compact(row.englishText, 90)} -> ${compact(row.vietnameseText, 90)}`
      );
    }
    if (report.exactRows.length > 200) {
      lines.push(`- ... ${report.exactRows.length - 200} more`);
    }
  }

  lines.push('', '## Source-Only Approved Memory Candidates', '');
  if (report.sourceMemoryRows.length === 0) {
    lines.push('- none');
  } else {
    for (const row of report.sourceMemoryRows) {
      lines.push(`- #${row.id} source matches approved #${row.approvedPeerId}: ${compact(row.englishText, 90)}`);
      lines.push(`  - current: ${compact(row.currentVietnameseText, 120)}`);
      lines.push(`  - approved memory: ${compact(row.approvedVietnameseText, 120)}`);
    }
  }

  lines.push(
    '',
    '## Notes',
    '',
    '- This run never calls LLMs and never writes directly to the database.',
    '- Exact propagation approves only rows whose source text and Vietnamese text already match an approved row.',
    '- Source-only rows are report-only; evaluate or manually review before changing them.'
  );

  return `${lines.join('\n')}\n`;
}

async function writeReports(report: RunReport) {
  await mkdir(path.dirname(report.markdownPath), { recursive: true });
  await mkdir(path.dirname(report.jsonPath), { recursive: true });
  await writeFile(report.markdownPath, buildMarkdownReport(report), 'utf8');
  await writeFile(report.jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

async function main() {
  loadLocalEnvFile();
  const args = parseArgs();
  if (!args.dryRun && !args.skipQueueCheck) {
    await assertQueuesIdle();
  }

  const slug = timestampSlug();
  const exactRows = await listExactApprovedMemoryRows(args);
  const sourceMemoryRows = await listSourceApprovedMemoryRows(args);
  const bulkResult = await approveExactRows(args, exactRows);
  const report: RunReport = {
    generatedAt: new Date().toISOString(),
    dryRun: args.dryRun,
    limit: args.limit,
    startAfterId: args.startAfterId,
    exactMatchCount: exactRows.length,
    approvedCount: bulkResult.approvedCount,
    skippedCount: bulkResult.skippedCount,
    sourceMemoryCandidateCount: sourceMemoryRows.length,
    exactRows,
    sourceMemoryRows,
    markdownPath: args.reportPath ?? defaultReportPath(slug),
    jsonPath: args.jsonReportPath ?? defaultJsonReportPath(slug),
  };

  await writeReports(report);
  console.log(`[approved-memory-propagation] exact=${report.exactMatchCount} approved=${report.approvedCount} dryRun=${report.dryRun ? 'yes' : 'no'}`);
  console.log(`[approved-memory-propagation] source-memory-candidates=${report.sourceMemoryCandidateCount}`);
  console.log(`[approved-memory-propagation] report=${report.markdownPath}`);
  console.log(`[approved-memory-propagation] json=${report.jsonPath}`);
  process.exit(0);
}

main().catch((error) => {
  console.error('[approved-memory-propagation] failed', error);
  process.exit(1);
});
