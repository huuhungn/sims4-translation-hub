import '../../lib/env-loader-config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { desc, inArray, isNotNull } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { loadLocalEnvFile, printDbTarget } from '../../lib/env-loader';
import type { CandidateScore } from '../../types';

type QualityReviewArgs = {
  profile: string;
  limit: number;
  ids: number[];
  reportPath: string | null;
};

type QualityReviewRow = {
  id: number;
  instanceId: string;
  status: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  englishText: string;
  vietnameseText: string;
  evaluatedAt: Date | null;
  candidateScores: CandidateScore[] | null;
};

const KNOWN_QUALITY_TARGETS = new Set([112817, 158911, 158751, 61784, 121509]);
const HARD_BLOCKER_FLAGS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
]);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

function readNumber(args: string[], name: string, fallback: number): number {
  const parsed = Number(readValue(args, name));
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function readIds(args: string[]): number[] {
  const raw = readValue(args, '--ids');
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}

export function parseArgs(argv = process.argv.slice(2)): QualityReviewArgs {
  return {
    profile: readValue(argv, '--profile') ?? 'quality-small',
    limit: Math.max(1, Math.min(500, readNumber(argv, '--limit', 50))),
    ids: readIds(argv),
    reportPath: readValue(argv, '--report'),
  };
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.id === 'string' && typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function scorePercent(score: CandidateScore): number | null {
  if (score.scoreStatus === 'not_scored') return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function bestCandidate(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => score.scoreStatus !== 'not_scored')
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

function collectWarnings(scores: CandidateScore[]): {
  hardBlockers: string[];
  qualityWarnings: string[];
  operationalWarnings: string[];
  groundingWarnings: string[];
} {
  const hardBlockers = new Set<string>();
  const qualityWarnings = new Set<string>();
  const operationalWarnings = new Set<string>();
  const groundingWarnings = new Set<string>();

  for (const score of scores) {
    for (const flag of score.riskFlags ?? []) {
      if (HARD_BLOCKER_FLAGS.has(flag)) hardBlockers.add(flag);
    }
    if (score.formatStatus === 'mismatch') hardBlockers.add('format_mismatch');
    if (score.languageStatus === 'source_copy' || score.languageStatus === 'english') {
      hardBlockers.add(score.languageStatus);
    }
    for (const warning of score.qualityWarnings ?? []) qualityWarnings.add(warning);
    for (const warning of score.operationalWarnings ?? []) operationalWarnings.add(warning);
    for (const warning of score.evidenceWarnings ?? []) {
      if (warning.startsWith('source_timeout:') || warning.startsWith('source_failed:') || warning === 'llm_rerank_fallback') {
        operationalWarnings.add(warning);
      } else {
        qualityWarnings.add(warning);
      }
    }
    for (const warning of score.groundingWarnings ?? []) groundingWarnings.add(warning);
  }

  return {
    hardBlockers: [...hardBlockers],
    qualityWarnings: [...qualityWarnings],
    operationalWarnings: [...operationalWarnings],
    groundingWarnings: [...groundingWarnings],
  };
}

function recommendNextAction(input: {
  best: CandidateScore | null;
  hardBlockers: string[];
  operationalWarnings: string[];
  groundingWarnings: string[];
}): string {
  if (!input.best) return 'Deep Evaluate or generate a new AI suggestion; no scored candidate is available.';
  if (input.hardBlockers.some((flag) => flag !== 'grounding_hallucination')) return 'Fix candidate first, then evaluate again.';
  if (input.groundingWarnings.length > 0 || input.hardBlockers.includes('grounding_hallucination')) {
    return 'Run Deep Evaluate and inspect candidate grounding before approval.';
  }
  if (input.operationalWarnings.length > 0 || input.best.scoreStatus === 'not_scored') {
    return 'Run Deep Evaluate if this row matters; operational evidence was degraded.';
  }
  const percent = scorePercent(input.best) ?? 0;
  if (percent < 75) return 'Review manually or generate a better suggestion before approval.';
  if (percent < 90) return 'Review tone/glossary manually; candidate is usable but not strong.';
  return 'No action required unless human review disagrees with the score.';
}

function distributionBucket(percent: number | null): string {
  if (percent === null) return 'not_scored';
  if (percent >= 90) return '90-100';
  if (percent >= 75) return '75-89';
  if (percent >= 50) return '50-74';
  return '0-49';
}

function preview(value: string, length = 180): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= length ? normalized : `${normalized.slice(0, length - 1)}...`;
}

async function loadRows(args: QualityReviewArgs): Promise<QualityReviewRow[]> {
  const selectShape = {
    id: translations.id,
    instanceId: translations.instanceId,
    status: translations.status,
    sourceScopeKey: translations.sourceScopeKey,
    sourceLabel: translations.sourceLabel,
    englishText: translations.englishText,
    vietnameseText: translations.vietnameseText,
    evaluatedAt: translations.evaluatedAt,
    candidateScores: translations.candidateScores,
  };

  if (args.ids.length > 0) {
    return db
      .select(selectShape)
      .from(translations)
      .where(inArray(translations.id, args.ids))
      .orderBy(desc(translations.evaluatedAt), desc(translations.id));
  }

  return db
    .select(selectShape)
    .from(translations)
    .where(isNotNull(translations.candidateScores))
    .orderBy(desc(translations.evaluatedAt), desc(translations.updatedAt), desc(translations.id))
    .limit(args.limit);
}

function buildReport(args: QualityReviewArgs, rows: QualityReviewRow[]): string {
  const startedAt = new Date().toISOString();
  const buckets = new Map<string, number>();
  const blockerCounts = new Map<string, number>();
  const operationalCounts = new Map<string, number>();
  const rowSummaries = rows.map((row) => {
    const scores = normalizeCandidateScores(row.candidateScores);
    const best = bestCandidate(scores);
    const percent = best ? scorePercent(best) : null;
    const warnings = collectWarnings(scores);
    const bucket = distributionBucket(percent);
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
    for (const blocker of warnings.hardBlockers) blockerCounts.set(blocker, (blockerCounts.get(blocker) ?? 0) + 1);
    for (const warning of warnings.operationalWarnings) operationalCounts.set(warning, (operationalCounts.get(warning) ?? 0) + 1);
    return {
      row,
      best,
      percent,
      ...warnings,
      nextAction: recommendNextAction({
        best,
        hardBlockers: warnings.hardBlockers,
        operationalWarnings: warnings.operationalWarnings,
        groundingWarnings: warnings.groundingWarnings,
      }),
    };
  });

  const lines = [
    `# Evaluation Quality Review`,
    '',
    `Generated: ${startedAt}`,
    `Profile: ${args.profile}`,
    `Rows reviewed: ${rows.length}`,
    `Known sample targets present: ${rowSummaries.filter((item) => KNOWN_QUALITY_TARGETS.has(item.row.id)).map((item) => item.row.id).join(', ') || 'none'}`,
    '',
    `## Score Distribution`,
    '',
    ...['90-100', '75-89', '50-74', '0-49', 'not_scored'].map((bucket) => `- ${bucket}: ${buckets.get(bucket) ?? 0}`),
    '',
    `## Hard Blockers`,
    '',
    ...(blockerCounts.size > 0
      ? [...blockerCounts.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => `- ${key}: ${count}`)
      : ['- none']),
    '',
    `## Operational Warnings`,
    '',
    ...(operationalCounts.size > 0
      ? [...operationalCounts.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => `- ${key}: ${count}`)
      : ['- none']),
    '',
    `## Row Review`,
    '',
  ];

  for (const item of rowSummaries) {
    const knownTarget = KNOWN_QUALITY_TARGETS.has(item.row.id);
    lines.push(
      `### #${item.row.id} ${knownTarget ? '(known target)' : ''}`.trim(),
      '',
      `- Scope: ${item.row.sourceLabel ?? item.row.sourceScopeKey}`,
      `- Status: ${item.row.status}`,
      `- Best option: ${item.best?.id ?? 'none'} (${item.percent === null ? 'not scored' : `${Math.round(item.percent)}/100`})`,
      `- Mode: ${item.best?.evaluationMode ?? 'unknown'}${item.best?.thinkingEnabled ? ' / thinking enabled' : ''}`,
      `- Hard blockers: ${item.hardBlockers.join(', ') || 'none'}`,
      `- Grounding warnings: ${item.groundingWarnings.join(', ') || 'none'}`,
      `- Operational warnings: ${item.operationalWarnings.join(', ') || 'none'}`,
      `- Recommended next action: ${item.nextAction}`,
      `- Source: ${preview(item.row.englishText)}`,
      `- Best text: ${preview(item.best?.text ?? item.row.vietnameseText)}`,
      ''
    );
  }

  return lines.join('\n');
}

async function main() {
  loadLocalEnvFile();
  printDbTarget();
  const args = parseArgs();
  const rows = await loadRows(args);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = args.reportPath ?? path.join('.omx', 'reports', `evaluation-quality-review-${timestamp}.md`);
  const report = buildReport(args, rows);
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, report, 'utf8');
  console.log(JSON.stringify({
    profile: args.profile,
    reviewedRows: rows.length,
    reportPath,
  }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
