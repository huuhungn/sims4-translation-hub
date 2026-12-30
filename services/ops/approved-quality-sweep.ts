import path from 'node:path';
import { loadLocalEnvFile } from '../../lib/env-loader';
import { getOpsJobDetail, listOpsJobs, type OpsJobKind, type OpsJobRow } from '../ops.service';
import { buildApprovedQualityAudit, type ApprovedQualityFinding } from './approved-quality-audit';
import { REPORT_DIR, timestampSlug, writeReportFile } from './reports';

export type SweepArgs = {
  dryRun: boolean;
  repair: boolean;
  limit: number | null;
  repairLimit: number;
  chunkSize: number;
  rowTimeoutMs: number;
  maxRuntimeMinutes: number;
  baseUrl: string;
  reportPath: string | null;
};

type SweepSummary = {
  dryRun: boolean;
  repair: boolean;
  auditedCount: number;
  passedCount: number;
  flaggedCount: number;
  severeCount: number;
  warningCount: number;
  repairQueuedCount: number;
  reapprovedCount: number;
  manualReviewCount: number;
  failedCount: number;
  topReasons: Array<{ reason: string; count: number }>;
  examples: ApprovedQualityFinding[];
  repairDetails: ApprovedSweepRepairDetail[];
  reportPath: string | null;
  startedAt: string;
  finishedAt: string;
};

type BatchTranslateQueueResponse = {
  acceptedCount: number;
  acceptedIds: number[];
  skippedCount: number;
  chunkCount: number;
};

type EvaluationQueueResponse = {
  requestedCount: number;
  eligibleCount: number;
  queuedCount: number;
  skippedCount: number;
  chunkCount: number;
};

type EvaluationApprovalStatus = 'approved' | 'blocked' | 'skipped';

type EvaluationApprovalResult = {
  translationId: number;
  approvalStatus: EvaluationApprovalStatus;
  recommendedOptionKey?: string | null;
  autoApprovedOptionKey?: string | null;
  blockedReason?: string | null;
};

type EvaluationRepairPassResult = {
  queuedCount: number;
  jobIds: Array<string | number>;
  failedCount: number;
  approvedIds: number[];
  blockedOrSkippedIds: number[];
  missingResultIds: number[];
  results: EvaluationApprovalResult[];
};

type ApprovedSweepRepairDetail = {
  translationId: number;
  stage: 'eval_existing' | 'generate_then_eval';
  status: 'reapproved' | 'manual_review' | 'failed';
  reason: string | null;
};

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed']);

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return {};
  return {
    authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
  };
}

async function apiPost<T>(args: SweepArgs, pathName: string, body: unknown): Promise<T> {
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

async function waitForJobs(input: {
  kind: OpsJobKind;
  targetIds: number[];
  queuedAtMs: number;
  timeoutMs: number;
  intervalMs: number;
  expectedJobCount?: number;
  requireFullCoverage?: boolean;
}): Promise<OpsJobRow[]> {
  if (input.expectedJobCount === 0 || input.targetIds.length === 0) {
    return [];
  }
  const targetIds = new Set(input.targetIds);
  const deadline = Date.now() + input.timeoutMs;
  let latest: OpsJobRow[] = [];
  const requireFullCoverage = input.requireFullCoverage ?? true;

  while (Date.now() < deadline) {
    latest = (await listOpsJobs({ kind: input.kind, limit: 200 })).jobs
      .filter((job) => idsOverlap(job, targetIds) && createdAfter(job, input.queuedAtMs))
      .sort((left, right) => String(left.createdAt ?? '').localeCompare(String(right.createdAt ?? '')));
    const covered = new Set(latest.flatMap((job) => job.translationIds).filter((id) => targetIds.has(id)));
    const allCovered = input.targetIds.every((id) => covered.has(id));
    const allTerminal = latest.length > 0 && latest.every((job) => TERMINAL_JOB_STATUSES.has(job.status));
    const enoughJobs = input.expectedJobCount === undefined || latest.length >= input.expectedJobCount;
    if ((!requireFullCoverage || allCovered) && enoughJobs && allTerminal) return latest;
    await new Promise((resolve) => setTimeout(resolve, input.intervalMs));
  }

  throw new Error(`Timed out waiting for ${input.kind} jobs. Last seen: ${latest.map((job) => `${job.id}:${job.status}`).join(', ') || 'none'}`);
}

function readApprovalResults(value: unknown): EvaluationApprovalResult[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const raw = (value as { approvalResults?: unknown }).approvalResults;
  return Array.isArray(raw)
    ? raw.flatMap((item): EvaluationApprovalResult[] => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
        const record = item as Record<string, unknown>;
        const translationId = Number(record.translationId);
        const approvalStatus = record.approvalStatus;
        if (!Number.isInteger(translationId) || translationId <= 0) return [];
        if (approvalStatus !== 'approved' && approvalStatus !== 'blocked' && approvalStatus !== 'skipped') return [];
        return [{
          translationId,
          approvalStatus,
          recommendedOptionKey: typeof record.recommendedOptionKey === 'string' ? record.recommendedOptionKey : null,
          autoApprovedOptionKey: typeof record.autoApprovedOptionKey === 'string' ? record.autoApprovedOptionKey : null,
          blockedReason: typeof record.blockedReason === 'string' ? record.blockedReason : null,
        }];
      })
    : [];
}

async function runRepair(args: SweepArgs, findings: ApprovedQualityFinding[]): Promise<{
  repairQueuedCount: number;
  reapprovedCount: number;
  manualReviewCount: number;
  failedCount: number;
  repairDetails: ApprovedSweepRepairDetail[];
}> {
  const targetIds = findings
    .filter((finding) => finding.needsRepair)
    .slice(0, args.repairLimit)
    .map((finding) => finding.translationId);

  if (args.dryRun || !args.repair || targetIds.length === 0) {
    return {
      repairQueuedCount: 0,
      reapprovedCount: 0,
      manualReviewCount: findings.filter((finding) => finding.needsRepair).length,
      failedCount: 0,
      repairDetails: [],
    };
  }

  const timeoutMs = args.maxRuntimeMinutes * 60_000;
  const repairDetails: ApprovedSweepRepairDetail[] = [];
  const firstPass = await runEvaluationRepairPass({
    args,
    targetIds,
    timeoutMs,
  });
  const approvedIds = new Set(firstPass.approvedIds);
  let failedCount = firstPass.failedCount;

  for (const result of firstPass.results) {
    if (result.approvalStatus === 'approved') {
      repairDetails.push({
        translationId: result.translationId,
        stage: 'eval_existing',
        status: 'reapproved',
        reason: result.autoApprovedOptionKey ?? result.recommendedOptionKey ?? null,
      });
    }
  }

  const generationTargetIds = targetIds.filter((id) => !approvedIds.has(id));

  if (generationTargetIds.length > 0) {
    const translateQueuedAt = Date.now();
    const translateResponse = await apiPost<BatchTranslateQueueResponse>(args, '/api/workspace/batch-translate', { translationIds: generationTargetIds });
    await waitForJobs({
      kind: 'batch_translate',
      targetIds: translateResponse.acceptedIds,
      queuedAtMs: translateQueuedAt,
      timeoutMs,
      intervalMs: 5000,
      expectedJobCount: translateResponse.chunkCount,
      requireFullCoverage: translateResponse.acceptedIds.length === generationTargetIds.length,
    });

    const secondPass = await runEvaluationRepairPass({
      args,
      targetIds: generationTargetIds,
      timeoutMs,
    });
    failedCount += secondPass.failedCount;
    for (const id of secondPass.approvedIds) {
      approvedIds.add(id);
    }
    for (const result of secondPass.results) {
      repairDetails.push({
        translationId: result.translationId,
        stage: 'generate_then_eval',
        status: result.approvalStatus === 'approved' ? 'reapproved' : 'manual_review',
        reason: result.approvalStatus === 'approved'
          ? result.autoApprovedOptionKey ?? result.recommendedOptionKey ?? null
          : result.blockedReason ?? 'Evaluation did not approve a deterministic-safe replacement.',
      });
    }
    for (const id of secondPass.missingResultIds) {
      repairDetails.push({
        translationId: id,
        stage: 'generate_then_eval',
        status: 'manual_review',
        reason: 'No terminal evaluation result was reported after generation.',
      });
    }
  }

  for (const id of generationTargetIds) {
    if (repairDetails.some((detail) => detail.translationId === id)) continue;
    repairDetails.push({
      translationId: id,
      stage: 'generate_then_eval',
      status: 'manual_review',
      reason: 'No safe replacement was approved.',
    });
  }

  const reapprovedCount = approvedIds.size;
  const manualReviewCount = targetIds.filter((id) => !approvedIds.has(id)).length;

  return {
    repairQueuedCount: targetIds.length,
    reapprovedCount,
    manualReviewCount,
    failedCount,
    repairDetails,
  };
}

async function runEvaluationRepairPass(input: {
  args: SweepArgs;
  targetIds: number[];
  timeoutMs: number;
}): Promise<EvaluationRepairPassResult> {
  if (input.targetIds.length === 0) {
    return {
      queuedCount: 0,
      jobIds: [],
      failedCount: 0,
      approvedIds: [],
      blockedOrSkippedIds: [],
      missingResultIds: [],
      results: [],
    };
  }

  const evalQueuedAt = Date.now();
  const evalResponse = await apiPost<EvaluationQueueResponse>(input.args, '/api/workspace/evaluate', {
    translationIds: input.targetIds,
    autoApprove: true,
    forceApprove: true,
    chunkSize: input.args.chunkSize,
    rowTimeoutMs: input.args.rowTimeoutMs,
    evaluationMode: 'quality',
  });
  const evalJobs = await waitForJobs({
    kind: 'evaluation',
    targetIds: input.targetIds,
    queuedAtMs: evalQueuedAt,
    timeoutMs: input.timeoutMs,
    intervalMs: 5000,
    expectedJobCount: evalResponse.chunkCount,
    requireFullCoverage: evalResponse.queuedCount === input.targetIds.length,
  });

  const failedCount = evalJobs.filter((job) => job.status === 'failed').length;
  const results: EvaluationApprovalResult[] = [];

  for (const job of evalJobs) {
    if (job.status === 'failed') continue;
    const detail = await getOpsJobDetail(job.id);
    results.push(
      ...readApprovalResults(detail.job.progress),
      ...readApprovalResults(detail.job.returnValue),
    );
  }

  const resultIds = new Set(results.map((result) => result.translationId));
  const approvedIds = [...new Set(results
    .filter((result) => result.approvalStatus === 'approved')
    .map((result) => result.translationId))];
  const blockedOrSkippedIds = [...new Set(results
    .filter((result) => result.approvalStatus === 'blocked' || result.approvalStatus === 'skipped')
    .map((result) => result.translationId))];
  const missingResultIds = input.targetIds.filter((id) => !resultIds.has(id));

  return {
    queuedCount: evalResponse.queuedCount,
    jobIds: evalJobs.map((job) => job.id),
    failedCount,
    approvedIds,
    blockedOrSkippedIds,
    missingResultIds,
    results,
  };
}

function buildMarkdownReport(summary: SweepSummary): string {
  const lines = [
    '# Approved Quality Sweep',
    '',
    `Started: ${summary.startedAt}`,
    `Finished: ${summary.finishedAt}`,
    `Mode: ${summary.repair ? 'repair' : 'audit'}${summary.dryRun ? ' (dry-run)' : ''}`,
    '',
    '## Counts',
    '',
    `- Audited: ${summary.auditedCount}`,
    `- Passed: ${summary.passedCount}`,
    `- Flagged: ${summary.flaggedCount}`,
    `- Severe: ${summary.severeCount}`,
    `- Warnings only: ${summary.warningCount}`,
    `- Repair queued: ${summary.repairQueuedCount}`,
    `- Reapproved: ${summary.reapprovedCount}`,
    `- Manual review: ${summary.manualReviewCount}`,
    `- Failed: ${summary.failedCount}`,
    '',
    '## Top Reasons',
    '',
    ...(summary.topReasons.length
      ? summary.topReasons.map((item) => `- ${item.reason}: ${item.count}`)
      : ['- none']),
    '',
    '## Repair Details',
    '',
    ...(summary.repairDetails.length
      ? summary.repairDetails.slice(0, 100).map((detail) =>
          `- #${detail.translationId}: ${detail.status} via ${detail.stage}${detail.reason ? ` - ${detail.reason}` : ''}`
        )
      : ['- none']),
    summary.repairDetails.length > 100 ? `- ... ${summary.repairDetails.length - 100} more` : '',
    '',
    '## Examples',
    '',
    ...(summary.examples.length
      ? summary.examples.map((finding) => [
          `### #${finding.translationId} (${finding.severity})`,
          `Reasons: ${finding.reasons.join(', ') || 'none'}`,
          `Source: ${finding.sourcePreview}`,
          `Approved: ${finding.approvedPreview}`,
          '',
        ].join('\n'))
      : ['No flagged examples.']),
  ];
  return `${lines.join('\n')}\n`;
}

async function writeReport(summary: SweepSummary, requestedPath: string | null): Promise<string> {
  const stamp = timestampSlug();
  const outputPath = requestedPath ?? path.join(REPORT_DIR, `approved-quality-sweep-${stamp}.md`);
  await writeReportFile(outputPath, buildMarkdownReport({ ...summary, reportPath: outputPath }));
  return outputPath;
}

export async function runApprovedQualitySweep(args: SweepArgs): Promise<SweepSummary> {
  loadLocalEnvFile();
  const startedAt = new Date().toISOString();
  const audit = await buildApprovedQualityAudit({
    limit: args.limit,
    includePasses: true,
  });
  const findings = audit.findings;
  const flagged = findings.filter((finding) => finding.severity !== 'pass');
  const severe = findings.filter((finding) => finding.severity === 'severe');
  const warningOnly = findings.filter((finding) => finding.severity === 'warning');
  const repair = await runRepair(args, severe);
  const finishedAt = new Date().toISOString();
  const summary: SweepSummary = {
    dryRun: args.dryRun,
    repair: args.repair,
    auditedCount: findings.length,
    passedCount: findings.length - flagged.length,
    flaggedCount: flagged.length,
    severeCount: severe.length,
    warningCount: warningOnly.length,
    repairQueuedCount: repair.repairQueuedCount,
    reapprovedCount: repair.reapprovedCount,
    manualReviewCount: repair.manualReviewCount,
    failedCount: repair.failedCount,
    topReasons: audit.topReasons,
    examples: [...severe, ...warningOnly].slice(0, 20),
    repairDetails: repair.repairDetails,
    reportPath: null,
    startedAt,
    finishedAt,
  };
  const reportPath = await writeReport(summary, args.reportPath);
  return { ...summary, reportPath };
}
