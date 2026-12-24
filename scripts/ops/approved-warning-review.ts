import '../../lib/env-loader-config';
import { printDbTarget } from '../../lib/env-loader';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildApprovedQualityAudit, type ApprovedQualityFinding } from './approved-quality-sweep';

export type ApprovedWarningReviewCategory =
  | 'acceptable_preserved_name'
  | 'acceptable_loanword'
  | 'acceptable_stylized_text'
  | 'score_metadata_only'
  | 'needs_manual_edit'
  | 'needs_ai_translate'
  | 'needs_deep_evaluate'
  | 'audit_false_positive';

export type ApprovedWarningRecommendedAction =
  | 'keep'
  | 'manual_edit'
  | 'ai_translate'
  | 'quality_evaluate'
  | 'deep_evaluate'
  | 'tighten_audit_rule';

export type ApprovedWarningReviewRow = {
  translationId: number;
  reasons: string[];
  reviewCategory: ApprovedWarningReviewCategory;
  recommendedAction: ApprovedWarningRecommendedAction;
  sourcePreview: string;
  approvedPreview: string;
  candidateScoreState: 'current' | 'missing' | 'stale' | 'not_scored_or_unknown';
  workspaceHref: string;
  languageStatus: string;
  formatStatus: string;
  riskFlags: string[];
  lockedMissing: string[];
  note: string;
};

export type ApprovedWarningReviewReport = {
  generatedAt: string;
  auditedCount: number;
  warningCount: number;
  severeCount: number;
  categoryCounts: Array<{ category: ApprovedWarningReviewCategory; count: number }>;
  recommendedActionCounts: Array<{ action: ApprovedWarningRecommendedAction; count: number }>;
  reasonCounts: Array<{ reason: string; count: number }>;
  rows: ApprovedWarningReviewRow[];
  markdownPath: string | null;
  jsonPath: string | null;
};

type ReviewArgs = {
  reportPath: string | null;
  json: boolean;
};

const SCORE_ONLY_REASONS = new Set(['missing_candidate_score', 'stale_candidate_score']);
const LANGUAGE_REASONS = new Set(['mixed_language', 'english_dominant']);
const NAME_CONNECTORS = new Set(['and', 'de', 'del', 'of', 'the', 'van', 'von']);
const SENTENCE_STOPWORDS = new Set([
  'a',
  'all',
  'and',
  'are',
  'before',
  'can',
  'create',
  'customize',
  'game',
  'in',
  'into',
  'is',
  'make',
  'moving',
  'neighborhood',
  'personality',
  'review',
  'sim',
  'sims',
  'the',
  'their',
  'this',
  'to',
]);
const ACCEPTED_LOANWORD_TOKENS = new Set([
  'bar',
  'beta',
  'camera',
  'cas',
  'cafe',
  'coffee',
  'debug',
  'dlc',
  'dj',
  'flash',
  'gym',
  'legacy',
  'loft',
  'menu',
  'nocc',
  'spa',
  'sul',
  'the',
  'sims',
  'vip',
]);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  return args[index + 1] ?? null;
}

export function parseApprovedWarningReviewArgs(argv = process.argv.slice(2)): ReviewArgs {
  return {
    reportPath: readValue(argv, '--report'),
    json: argv.includes('--json'),
  };
}

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0110\u0111]/g, 'd')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/g, '');
}

function getLatinWords(value: string): string[] {
  return value.match(/[\p{Script=Latin}][\p{Script=Latin}'\u2019.-]*/gu) ?? [];
}

function getLatinTokens(value: string): string[] {
  return getLatinWords(value).map(normalizeToken).filter(Boolean);
}

function getNameFragments(value: string): string[] {
  return getLatinWords(value)
    .flatMap((word) => word.split(/[.'\u2019-]+/g))
    .map(normalizeToken)
    .filter((token) => token.length >= 4 && !SENTENCE_STOPWORDS.has(token));
}

function hasVietnameseMarks(value: string): boolean {
  const decomposed = value.normalize('NFD');
  return /[\u0300-\u036f]/u.test(decomposed) || /[\u0102\u0103\u0110\u0111\u00c2\u00e2\u00ca\u00ea\u00d4\u00f4\u01a0\u01a1\u01af\u01b0]/u.test(value);
}

function hasOnlyScoreMetadataReasons(reasons: string[]): boolean {
  return reasons.length > 0 && reasons.every((reason) => SCORE_ONLY_REASONS.has(reason));
}

function hasScoreMetadataReason(reasons: string[]): boolean {
  return reasons.some((reason) => SCORE_ONLY_REASONS.has(reason));
}

function keepOrRefreshScore(finding: ApprovedQualityFinding): ApprovedWarningRecommendedAction {
  return hasScoreMetadataReason(finding.reasons) ? 'quality_evaluate' : 'keep';
}

function scoreRefreshSuffix(finding: ApprovedQualityFinding): string {
  return hasScoreMetadataReason(finding.reasons) ? ' Refresh score metadata before relying on this as review evidence.' : '';
}

function hasLanguageReason(reasons: string[]): boolean {
  return reasons.some((reason) => LANGUAGE_REASONS.has(reason));
}

function isTitleLikeWord(word: string): boolean {
  const cleaned = word.replace(/[.'\u2019-]/g, '');
  return /^[A-Z][a-z]+(?:[A-Z][A-Za-z]+)*$/.test(cleaned) || /^[A-Z0-9]{2,}$/.test(cleaned);
}

function isLikelyProperNamePhrase(value: string): boolean {
  const text = normalizedText(value);
  if (!text || text.length > 96 || /[.!?;:]/.test(text)) return false;
  const words = getLatinWords(text);
  if (words.length === 0 || words.length > 7) return false;
  let strongNameWords = 0;
  for (const word of words) {
    const token = normalizeToken(word);
    if (!token) return false;
    if (NAME_CONNECTORS.has(token)) continue;
    if (token === 'sims' && strongNameWords > 0) continue;
    if (SENTENCE_STOPWORDS.has(token)) return false;
    if (!isTitleLikeWord(word)) return false;
    strongNameWords += 1;
  }
  return strongNameWords > 0;
}

function isLikelyStylizedText(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const source = normalizedText(finding.sourcePreview);
  const approved = normalizedText(finding.approvedPreview);
  if (!source || source !== approved) return false;
  if (/^[\[\]<>~\s\w&.-]+$/u.test(source) && /[~_[\]<>]/u.test(source)) return true;
  const hasLowercase = /[a-z]/.test(source);
  return !hasLowercase && source.length <= 80 && /[A-Z]/.test(source) && /[!?.,]/.test(source);
}

function isLikelyPreservedName(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const source = normalizedText(finding.sourcePreview);
  const approved = normalizedText(finding.approvedPreview);
  if (!source || source.length > 120) return false;
  if (source === approved) return isLikelyProperNamePhrase(source);

  const approvedTokens = new Set(getLatinTokens(approved));
  const sourceWords = getLatinWords(source);
  return sourceWords.some((word) => isTitleLikeWord(word) && approvedTokens.has(normalizeToken(word)));
}

function isLikelyLoanwordWarning(finding: Pick<ApprovedQualityFinding, 'approvedPreview'>): boolean {
  if (!hasVietnameseMarks(finding.approvedPreview)) return false;
  return getLatinTokens(finding.approvedPreview).some((token) => ACCEPTED_LOANWORD_TOKENS.has(token));
}

function isLocalizedNumericLabel(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const source = normalizedText(finding.sourcePreview);
  const approved = normalizedText(finding.approvedPreview);
  if (!source || source.length > 64 || !hasVietnameseMarks(approved)) return false;
  const sourceNumbers = source.match(/\d+(?:[.,x]\d+)?[kK]?/g) ?? [];
  if (sourceNumbers.length === 0) return false;
  return sourceNumbers.every((value) => approved.toLocaleLowerCase('en-US').includes(value.toLocaleLowerCase('en-US')));
}

function isLocalizedCreditLine(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const source = normalizedText(finding.sourcePreview);
  const approved = normalizedText(finding.approvedPreview).toLocaleLowerCase('vi-VN');
  if (!/\b(performed|written|published|composed)\s+by\b/i.test(source)) return false;
  return /(trình bày|biểu diễn|sáng tác|phát hành|được trình bày|được sáng tác)/i.test(approved);
}

function sharesNameFragment(source: string, approved: string): boolean {
  const approvedTokens = new Set(getLatinTokens(approved));
  return getNameFragments(source).some((token) => approvedTokens.has(token));
}

function isLocalizedGeographicName(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const approved = normalizedText(finding.approvedPreview);
  if (!hasVietnameseMarks(approved)) return false;
  if (!/(quần đảo|đảo|núi|vịnh|hồ|sông|đường|thung lũng)/i.test(approved)) return false;
  return sharesNameFragment(finding.sourcePreview, approved);
}

function isLocalizedProductOrBrandName(finding: Pick<ApprovedQualityFinding, 'sourcePreview' | 'approvedPreview'>): boolean {
  const approved = normalizedText(finding.approvedPreview);
  if (!hasVietnameseMarks(approved)) return false;
  return sharesNameFragment(finding.sourcePreview, approved);
}

function candidateScoreState(finding: ApprovedQualityFinding): ApprovedWarningReviewRow['candidateScoreState'] {
  if (finding.reasons.includes('missing_candidate_score')) return 'missing';
  if (finding.reasons.includes('stale_candidate_score') || finding.staleCandidateScore) return 'stale';
  if (finding.reasons.some((reason) => reason.includes('not_scored'))) return 'not_scored_or_unknown';
  return 'current';
}

export function classifyApprovedWarningFinding(finding: ApprovedQualityFinding): {
  reviewCategory: ApprovedWarningReviewCategory;
  recommendedAction: ApprovedWarningRecommendedAction;
  note: string;
} {
  if (hasOnlyScoreMetadataReasons(finding.reasons)) {
    return {
      reviewCategory: 'score_metadata_only',
      recommendedAction: 'quality_evaluate',
      note: 'Approved text has no current matching score; re-evaluate for evidence, not because text is known bad.',
    };
  }

  if (finding.reasons.includes('low_information_approved_text')) {
    if (isLikelyStylizedText(finding) || isLikelyProperNamePhrase(finding.approvedPreview)) {
      return {
        reviewCategory: 'acceptable_stylized_text',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Short approved text appears intentional or non-translatable.${scoreRefreshSuffix(finding)}`,
      };
    }
    return {
      reviewCategory: 'needs_manual_edit',
      recommendedAction: 'manual_edit',
      note: 'Approved text is very short; check whether the source needs a fuller Vietnamese label.',
    };
  }

  if (finding.reasons.includes('locked_glossary_missing')) {
    return {
      reviewCategory: 'needs_manual_edit',
      recommendedAction: 'manual_edit',
      note: 'Locked glossary warning remains; inspect whether the canonical term is required in context.',
    };
  }

  if (finding.reasons.includes('source_copy')) {
    if (isLikelyStylizedText(finding)) {
      return {
        reviewCategory: 'acceptable_stylized_text',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Source-copy warning is likely a stylized name or non-translatable marker.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLikelyPreservedName(finding)) {
      return {
        reviewCategory: 'acceptable_preserved_name',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Source-copy warning is likely an intended proper name.${scoreRefreshSuffix(finding)}`,
      };
    }
    return {
      reviewCategory: 'needs_ai_translate',
      recommendedAction: 'ai_translate',
      note: 'Source-copy warning is not obviously a proper name; generate or edit a safer Vietnamese option.',
    };
  }

  if (hasLanguageReason(finding.reasons)) {
    if (isLocalizedCreditLine(finding)) {
      return {
        reviewCategory: 'acceptable_preserved_name',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Music/credit metadata is localized while preserving song, artist, and writer names.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLocalizedGeographicName(finding)) {
      return {
        reviewCategory: 'acceptable_preserved_name',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Geographic name is localized while preserving the official place name.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLocalizedNumericLabel(finding)) {
      return {
        reviewCategory: 'acceptable_stylized_text',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Short label preserves required numbers or dimensions while localizing the words.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLikelyLoanwordWarning(finding)) {
      return {
        reviewCategory: 'acceptable_loanword',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Mixed/English warning is likely caused by accepted Sims/venue/UI loanwords.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLikelyPreservedName(finding)) {
      return {
        reviewCategory: 'acceptable_preserved_name',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Mixed/English warning is likely caused by preserved proper names.${scoreRefreshSuffix(finding)}`,
      };
    }
    if (isLocalizedProductOrBrandName(finding)) {
      return {
        reviewCategory: 'acceptable_preserved_name',
        recommendedAction: keepOrRefreshScore(finding),
        note: `Product or brand-style name is partially localized while preserving the named term.${scoreRefreshSuffix(finding)}`,
      };
    }
    return {
      reviewCategory: 'needs_deep_evaluate',
      recommendedAction: 'deep_evaluate',
      note: 'Language warning is not obviously acceptable; inspect with deeper evidence before editing.',
    };
  }

  return {
    reviewCategory: 'audit_false_positive',
    recommendedAction: 'tighten_audit_rule',
    note: 'Warning reason does not map to an actionable translation issue; add a narrow audit fixture if repeated.',
  };
}

function countBy<T extends string, K extends string>(values: T[], key: K): Array<Record<K, T> & { count: number }> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([value, count]) => ({ [key]: value, count }) as Record<K, T> & { count: number });
}

function buildWorkspaceHref(translationId: number): string {
  return `/workspace?focusTranslationId=${translationId}&focusSource=approved_warning_review`;
}

function toReviewRow(finding: ApprovedQualityFinding): ApprovedWarningReviewRow {
  const classification = classifyApprovedWarningFinding(finding);
  return {
    translationId: finding.translationId,
    reasons: finding.reasons,
    reviewCategory: classification.reviewCategory,
    recommendedAction: classification.recommendedAction,
    sourcePreview: finding.sourcePreview,
    approvedPreview: finding.approvedPreview,
    candidateScoreState: candidateScoreState(finding),
    workspaceHref: buildWorkspaceHref(finding.translationId),
    languageStatus: finding.languageStatus,
    formatStatus: finding.formatStatus,
    riskFlags: finding.riskFlags,
    lockedMissing: finding.lockedMissing,
    note: classification.note,
  };
}

function buildMarkdownReport(report: ApprovedWarningReviewReport): string {
  const lines: string[] = [
    '# Approved Warning Review',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '## Counts',
    '',
    `- Audited: ${report.auditedCount}`,
    `- Warnings: ${report.warningCount}`,
    `- Severe: ${report.severeCount}`,
    '',
    '## Categories',
    '',
    ...report.categoryCounts.map((item) => `- ${item.category}: ${item.count}`),
    '',
    '## Recommended Actions',
    '',
    ...report.recommendedActionCounts.map((item) => `- ${item.action}: ${item.count}`),
    '',
    '## Reasons',
    '',
    ...report.reasonCounts.map((item) => `- ${item.reason}: ${item.count}`),
    '',
    '## Rows',
    '',
  ];

  for (const row of report.rows) {
    lines.push(
      `### #${row.translationId} - ${row.reviewCategory}`,
      `Reasons: ${row.reasons.join(', ')}`,
      `Action: ${row.recommendedAction}`,
      `Score state: ${row.candidateScoreState}`,
      `Workspace: ${row.workspaceHref}`,
      `Source: ${row.sourcePreview}`,
      `Approved: ${row.approvedPreview}`,
      row.lockedMissing.length > 0 ? `Locked missing: ${row.lockedMissing.join('; ')}` : 'Locked missing: none',
      `Note: ${row.note}`,
      ''
    );
  }

  return `${lines.join('\n')}\n`;
}

async function writeReports(report: ApprovedWarningReviewReport, requestedPath: string | null): Promise<ApprovedWarningReviewReport> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const markdownPath = requestedPath ?? path.join('.omx', 'reports', `approved-warning-review-${stamp}.md`);
  const jsonPath = markdownPath.replace(/\.md$/i, '.json');
  await mkdir(path.dirname(markdownPath), { recursive: true });
  const reportWithPaths = { ...report, markdownPath, jsonPath };
  await writeFile(markdownPath, buildMarkdownReport(reportWithPaths), 'utf8');
  await writeFile(jsonPath, `${JSON.stringify(reportWithPaths, null, 2)}\n`, 'utf8');
  return reportWithPaths;
}

export async function buildApprovedWarningReviewReport(args: ReviewArgs = parseApprovedWarningReviewArgs()): Promise<ApprovedWarningReviewReport> {
  const audit = await buildApprovedQualityAudit({
    includePasses: false,
  });
  const warningFindings = audit.findings.filter((finding) => finding.severity === 'warning');
  const rows = warningFindings.map(toReviewRow).sort((left, right) => {
    const categoryOrder = left.reviewCategory.localeCompare(right.reviewCategory);
    return categoryOrder !== 0 ? categoryOrder : left.translationId - right.translationId;
  });
  const report: ApprovedWarningReviewReport = {
    generatedAt: new Date().toISOString(),
    auditedCount: audit.auditedCount,
    warningCount: warningFindings.length,
    severeCount: audit.severeCount,
    categoryCounts: countBy(rows.map((row) => row.reviewCategory), 'category'),
    recommendedActionCounts: countBy(rows.map((row) => row.recommendedAction), 'action'),
    reasonCounts: audit.topReasons,
    rows,
    markdownPath: null,
    jsonPath: null,
  };
  return writeReports(report, args.reportPath);
}

async function main() {
  printDbTarget();
  const args = parseApprovedWarningReviewArgs();
  const report = await buildApprovedWarningReviewReport(args);
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(JSON.stringify({
    auditedCount: report.auditedCount,
    warningCount: report.warningCount,
    severeCount: report.severeCount,
    categoryCounts: report.categoryCounts,
    recommendedActionCounts: report.recommendedActionCounts,
    markdownPath: report.markdownPath,
    jsonPath: report.jsonPath,
  }, null, 2));
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/approved-warning-review.ts')) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
