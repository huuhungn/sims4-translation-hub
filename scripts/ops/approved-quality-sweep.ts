import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { glossary, translations } from '../../db/schema';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { EVALUATION_VERSION, buildEvaluationPromptHash, isCandidateScoreStale, type EvaluationFreshnessContext } from '../../lib/evaluation-metadata';
import { getEvaluationChatModelName } from '../../lib/evaluation-model';
import { buildTranslationReviewAudit, type ReviewGlossaryEntry } from '../../lib/translation-review-audit';
import { inspectTranslationCandidate } from '../../services/evaluation.service';
import { getActivePrompts } from '../../services/prompt.service';
import { getOpsJobDetail, listOpsJobs, type OpsJobKind, type OpsJobRow } from '../../services/ops.service';
import type { CandidateScore } from '../../types';

type ApprovedSweepReason =
  | 'empty_approved_text'
  | 'low_information_approved_text'
  | 'source_copy'
  | 'english_dominant'
  | 'mixed_language'
  | 'protected_syntax_mismatch'
  | 'locked_glossary_missing'
  | 'missing_candidate_score'
  | 'stale_candidate_score';

type ApprovedSweepSeverity = 'pass' | 'warning' | 'severe';

type ApprovedSweepRow = {
  id: number;
  projectId: string | null;
  sourceScopeKey: string;
  dlcTag: string | null;
  englishText: string;
  vietnameseText: string;
  candidateScores: CandidateScore[] | null;
};

export type ApprovedQualityFinding = {
  translationId: number;
  severity: ApprovedSweepSeverity;
  reasons: ApprovedSweepReason[];
  severeReasons: ApprovedSweepReason[];
  warningReasons: ApprovedSweepReason[];
  sourcePreview: string;
  approvedPreview: string;
  languageStatus: string;
  formatStatus: string;
  riskFlags: string[];
  lockedMissing: string[];
  autoApproveBlockedReason: string | null;
  staleCandidateScore: boolean;
  needsRepair: boolean;
};

type SweepArgs = {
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

const DEFAULT_REPAIR_LIMIT = 200;
const DEFAULT_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RUNTIME_MINUTES = 8 * 60;
const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed']);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  return args[index + 1] ?? null;
}

function readNumber(args: string[], name: string): number | null {
  const value = readValue(args, name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseSweepArgs(argv = process.argv.slice(2)): SweepArgs {
  const repair = argv.includes('--repair');
  return {
    dryRun: argv.includes('--dry-run') || !repair,
    repair,
    limit: readNumber(argv, '--limit'),
    repairLimit: Math.max(1, Math.min(1000, Math.floor(readNumber(argv, '--repair-limit') ?? DEFAULT_REPAIR_LIMIT))),
    chunkSize: Math.max(1, Math.min(100, Math.floor(readNumber(argv, '--chunk-size') ?? DEFAULT_CHUNK_SIZE))),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, Math.floor(readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS))),
    maxRuntimeMinutes: Math.max(1, Math.min(24 * 60, Math.floor(readNumber(argv, '--max-runtime-minutes') ?? DEFAULT_MAX_RUNTIME_MINUTES))),
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    reportPath: readValue(argv, '--report'),
  };
}

function preview(value: string, maxLength = 180): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
}

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function hasVietnameseSignal(value: string): boolean {
  return /[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/iu.test(value);
}

function isShortLabelLike(value: string): boolean {
  const text = normalizedText(value);
  if (!text || text.length > 64) return false;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 7) return false;
  return !/[.!?。！？]/u.test(text);
}

function shouldDowngradeLanguageGuardForShortLabel(sourceText: string, targetText: string): boolean {
  if (!isShortLabelLike(sourceText) || !isShortLabelLike(targetText)) return false;
  if (normalizedText(sourceText).toLocaleLowerCase('en-US') === normalizedText(targetText).toLocaleLowerCase('vi-VN')) {
    return true;
  }
  return hasVietnameseSignal(targetText);
}

function shouldDowngradeLanguageGuard(input: {
  flag: string;
  sourceText: string;
  targetText: string;
}): boolean {
  if (shouldDowngradeLanguageGuardForShortLabel(input.sourceText, input.targetText)) return true;
  if (input.flag === 'source_copy') return false;
  return hasVietnameseSignal(input.targetText);
}

function normalizeGlossaryTerm(value: string): string {
  return normalizedText(value).toLocaleLowerCase('vi-VN');
}

function isSameAsSourceLockedTerm(entry: ReviewGlossaryEntry): boolean {
  return normalizeGlossaryTerm(entry.englishTerm) === normalizeGlossaryTerm(entry.vietnameseTerm);
}

function findMatchingCandidateScore(row: ApprovedSweepRow): CandidateScore | null {
  const approvedText = normalizedText(row.vietnameseText);
  if (!approvedText) return null;
  return (row.candidateScores ?? []).find((score) => normalizedText(score.text) === approvedText) ?? null;
}

function addUnique<T>(items: T[], item: T): void {
  if (!items.includes(item)) items.push(item);
}

export function classifyApprovedQualityRow(input: {
  row: ApprovedSweepRow;
  glossaryEntries: ReviewGlossaryEntry[];
  freshness: EvaluationFreshnessContext | null;
}): ApprovedQualityFinding {
  const targetText = input.row.vietnameseText ?? '';
  const glossaryMatches = input.glossaryEntries.map((entry) => ({
    englishTerm: entry.englishTerm,
    vietnameseTerm: entry.vietnameseTerm,
  }));
  const safety = inspectTranslationCandidate(input.row.englishText, targetText, { glossaryMatches });
  const reviewAudit = buildTranslationReviewAudit({
    sourceText: input.row.englishText,
    targetText,
    glossaryEntries: input.glossaryEntries,
  });
  const severeReasons: ApprovedSweepReason[] = [];
  const warningReasons: ApprovedSweepReason[] = [];

  if (!targetText.trim()) addUnique(severeReasons, 'empty_approved_text');
  if (targetText.trim().length > 0 && targetText.trim().length < 3) {
    addUnique(warningReasons, 'low_information_approved_text');
  }

  for (const flag of safety.riskFlags) {
    const downgradeLanguageGuard = shouldDowngradeLanguageGuard({
      flag,
      sourceText: input.row.englishText,
      targetText,
    });
    if (flag === 'source_copy') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'source_copy');
    if (flag === 'english_dominant') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'english_dominant');
    if (flag === 'mixed_language') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'mixed_language');
  }

  if (safety.formatStatus === 'mismatch' || reviewAudit.protectedSyntax.status === 'mismatch') {
    addUnique(severeReasons, 'protected_syntax_mismatch');
  }
  const lockedMissingSameAsSource = reviewAudit.glossaryAudit.lockedMissing.filter(isSameAsSourceLockedTerm);
  const lockedMissingActionable = reviewAudit.glossaryAudit.lockedMissing.filter((entry) => !isSameAsSourceLockedTerm(entry));
  if (lockedMissingActionable.length > 0) {
    addUnique(severeReasons, 'locked_glossary_missing');
  }
  if (lockedMissingSameAsSource.length > 0) {
    addUnique(warningReasons, 'locked_glossary_missing');
  }

  const matchingScore = findMatchingCandidateScore(input.row);
  const staleCandidateScore = Boolean(matchingScore && isCandidateScoreStale(matchingScore, input.freshness));
  if (!matchingScore) addUnique(warningReasons, 'missing_candidate_score');
  if (staleCandidateScore) addUnique(warningReasons, 'stale_candidate_score');

  const reasons = [...severeReasons, ...warningReasons];
  const severity: ApprovedSweepSeverity =
    severeReasons.length > 0 ? 'severe' : warningReasons.length > 0 ? 'warning' : 'pass';

  return {
    translationId: input.row.id,
    severity,
    reasons,
    severeReasons,
    warningReasons,
    sourcePreview: preview(input.row.englishText),
    approvedPreview: preview(targetText),
    languageStatus: safety.languageStatus,
    formatStatus: safety.formatStatus,
    riskFlags: safety.riskFlags,
    lockedMissing: reviewAudit.glossaryAudit.lockedMissing.map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`),
    autoApproveBlockedReason: safety.autoApproveBlockedReason,
    staleCandidateScore,
    needsRepair: severeReasons.length > 0,
  };
}

async function buildFreshnessContext(): Promise<EvaluationFreshnessContext | null> {
  try {
    const prompts = await getActivePrompts();
    return {
      evaluationVersion: EVALUATION_VERSION,
      promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
      modelName: getEvaluationChatModelName(),
    };
  } catch (error) {
    console.warn('[approved-quality-sweep] Failed to build prompt freshness context.', error);
    return null;
  }
}

async function listApprovedRows(limit: number | null): Promise<ApprovedSweepRow[]> {
  const query = db
    .select({
      id: translations.id,
      projectId: translations.projectId,
      sourceScopeKey: translations.sourceScopeKey,
      dlcTag: translations.dlcTag,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(eq(translations.status, 'approved'))
    .orderBy(asc(translations.id));

  const rows = limit ? await query.limit(limit) : await query;
  return rows.map((row) => ({
    ...row,
    candidateScores: (row.candidateScores as CandidateScore[] | null) ?? null,
  }));
}

async function loadGlossaryEntries(projectIds: Array<string | null>): Promise<Map<string, ReviewGlossaryEntry[]>> {
  const ids = [...new Set(projectIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const rows = await db
    .select({
      id: glossary.id,
      projectId: glossary.projectId,
      englishTerm: glossary.englishTerm,
      vietnameseTerm: glossary.vietnameseTerm,
      rulesContext: glossary.rulesContext,
      isLocked: glossary.isLocked,
    })
    .from(glossary)
    .where(inArray(glossary.projectId, ids));

  const byProject = new Map<string, ReviewGlossaryEntry[]>();
  for (const row of rows) {
    const entries = byProject.get(row.projectId) ?? [];
    entries.push({
      id: row.id,
      englishTerm: row.englishTerm,
      vietnameseTerm: row.vietnameseTerm,
      rulesContext: row.rulesContext,
      isLocked: row.isLocked,
    });
    byProject.set(row.projectId, entries);
  }
  return byProject;
}

function buildReasonCounts(findings: ApprovedQualityFinding[]): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    for (const reason of finding.reasons) {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((left, right) => right.count - left.count || left.reason.localeCompare(right.reason));
}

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

function readApprovalResults(value: unknown): Array<Record<string, unknown>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const raw = (value as { approvalResults?: unknown }).approvalResults;
  return Array.isArray(raw)
    ? raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
    : [];
}

async function runRepair(args: SweepArgs, findings: ApprovedQualityFinding[]): Promise<{
  repairQueuedCount: number;
  reapprovedCount: number;
  manualReviewCount: number;
  failedCount: number;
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
    };
  }

  const timeoutMs = args.maxRuntimeMinutes * 60_000;
  const translateQueuedAt = Date.now();
  const translateResponse = await apiPost<BatchTranslateQueueResponse>(args, '/api/workspace/batch-translate', { translationIds: targetIds });
  await waitForJobs({
    kind: 'batch_translate',
    targetIds: translateResponse.acceptedIds,
    queuedAtMs: translateQueuedAt,
    timeoutMs,
    intervalMs: 5000,
    expectedJobCount: translateResponse.chunkCount,
  });

  const evalQueuedAt = Date.now();
  const evalResponse = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
    translationIds: targetIds,
    autoApprove: true,
    forceApprove: true,
    chunkSize: args.chunkSize,
    rowTimeoutMs: args.rowTimeoutMs,
  });
  const evalJobs = await waitForJobs({
    kind: 'evaluation',
    targetIds,
    queuedAtMs: evalQueuedAt,
    timeoutMs,
    intervalMs: 5000,
    expectedJobCount: evalResponse.chunkCount,
    requireFullCoverage: evalResponse.queuedCount === targetIds.length,
  });

  let reapprovedCount = 0;
  let manualReviewCount = 0;
  const failedCount = evalJobs.filter((job) => job.status === 'failed').length;

  for (const job of evalJobs) {
    if (job.status === 'failed') continue;
    const detail = await getOpsJobDetail(job.id);
    const results = [
      ...readApprovalResults(detail.job.progress),
      ...readApprovalResults(detail.job.returnValue),
    ];
    for (const result of results) {
      if (result.approvalStatus === 'approved') reapprovedCount += 1;
      if (result.approvalStatus === 'blocked' || result.approvalStatus === 'skipped') manualReviewCount += 1;
    }
  }

  return {
    repairQueuedCount: targetIds.length,
    reapprovedCount,
    manualReviewCount,
    failedCount,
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
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = requestedPath ?? path.join('.omx', 'reports', `approved-quality-sweep-${stamp}.md`);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, buildMarkdownReport({ ...summary, reportPath: outputPath }), 'utf8');
  return outputPath;
}

export async function runApprovedQualitySweep(args: SweepArgs): Promise<SweepSummary> {
  loadLocalEnvFile();
  const startedAt = new Date().toISOString();
  const [rows, freshness] = await Promise.all([
    listApprovedRows(args.limit),
    buildFreshnessContext(),
  ]);
  const glossaryByProject = await loadGlossaryEntries(rows.map((row) => row.projectId));
  const findings = rows.map((row) =>
    classifyApprovedQualityRow({
      row,
      glossaryEntries: row.projectId ? glossaryByProject.get(row.projectId) ?? [] : [],
      freshness,
    })
  );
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
    topReasons: buildReasonCounts(flagged),
    examples: [...severe, ...warningOnly].slice(0, 20),
    reportPath: null,
    startedAt,
    finishedAt,
  };
  const reportPath = await writeReport(summary, args.reportPath);
  return { ...summary, reportPath };
}

async function main() {
  const args = parseSweepArgs();
  const summary = await runApprovedQualitySweep(args);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failedCount > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/approved-quality-sweep.ts')) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
