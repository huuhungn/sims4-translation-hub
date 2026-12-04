import { db } from '@/db';
import { glossary, translations } from '@/db/schema';
import { ilike, inArray, sql } from 'drizzle-orm';
import { getExcludedTermsByProject, normalizeGlossaryTermKey } from '@/lib/glossary-status';
import { buildProtectedSyntaxAudit } from '@/lib/translation-review-audit';
import type { CandidateScore, TranslationStatus } from '@/types';

export type GlossaryImpactSeverity = 'ok' | 'needs_review' | 'approved_review';

export type GlossaryImpactTermConfig = {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceMatcher?: (text: string) => boolean;
  variantPatterns: Array<{
    label: string;
    pattern: RegExp;
  }>;
};

export type GlossaryImpactSampleRow = {
  id: number;
  instanceId: string;
  status: string;
  pack: string;
  severity: GlossaryImpactSeverity;
  variant: string | null;
  sourcePreview: string;
  vietnamesePreview: string;
  workspaceHref: string;
  evaluationEvidence?: GlossaryImpactEvaluationEvidence | null;
};

export type GlossaryImpactRecommendedAction =
  | 'keep'
  | 'edit_candidate'
  | 'generate_ai_translate'
  | 'deep_evaluate_again'
  | 'manual_review';

export type GlossaryImpactEvaluationEvidence = {
  scoreState: 'scored' | 'not_scored' | 'missing';
  latestMode: CandidateScore['evaluationMode'] | 'unknown';
  thinkingEnabled: boolean | null;
  optionKey: string | null;
  scorePercent: number | null;
  scoreStatus: CandidateScore['scoreStatus'] | 'missing';
  qualityVerdict: CandidateScore['qualityVerdict'] | null;
  recommendedTextPreview: string | null;
  hardBlockers: string[];
  glossaryLockedMissing: string[];
  protectedSyntaxStatus: 'pass' | 'mismatch';
  groundingWarnings: string[];
  qualityWarnings: string[];
  operationalWarnings: string[];
  timedOutSources: string[];
  skippedOptionalSources: string[];
  durationMs: number | null;
  recommendedNextAction: GlossaryImpactRecommendedAction;
};

export type GlossaryImpactTermResult = {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceHits: number;
  canonicalPresent: number;
  canonicalMissing: number;
  approvedReview: number;
  needsReview: number;
  variantCounts: Record<string, number>;
  approvedIssueRowIds: number[];
  needsReviewRowIds: number[];
  samples: GlossaryImpactSampleRow[];
};

export type GlossaryImpactAuditResult = {
  generatedAt: string;
  sampleLimit: number;
  terms: GlossaryImpactTermResult[];
  totals: {
    sourceHits: number;
    canonicalPresent: number;
    canonicalMissing: number;
    approvedReview: number;
    needsReview: number;
    approvedIssueRowIds: number[];
  };
};

export type GlossaryImpactAuditOptions = {
  sampleLimit?: number;
  terms?: string[];
  statuses?: string[];
  includeEvidence?: boolean;
};

const DEFAULT_SAMPLE_LIMIT = 20;
const MAX_SAMPLE_LIMIT = 200;
const HARD_BLOCKER_FLAGS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
]);

export const CORE_GLOSSARY_IMPACT_TERMS: GlossaryImpactTermConfig[] = [
  {
    englishTerm: 'Moodlet',
    canonicalVietnamese: 'Moodlet',
    variantPatterns: [
      { label: 'Tâm Trạng', pattern: /\bTâm\s+Trạng\b/iu },
      { label: 'Cảm Xúc', pattern: /\bCảm\s+Xúc\b/iu },
      { label: 'Cảm xúc', pattern: /\bcảm\s+xúc\b/iu },
    ],
  },
  {
    englishTerm: 'Trait',
    canonicalVietnamese: 'Đặc Điểm',
    variantPatterns: [
      { label: 'unchanged Trait', pattern: /\bTrait\b/iu },
      { label: 'tính cách', pattern: /\btính\s+cách\b/iu },
    ],
  },
  {
    englishTerm: 'Aspiration',
    canonicalVietnamese: 'Khát Vọng',
    variantPatterns: [
      { label: 'unchanged Aspiration', pattern: /\bAspiration\b/iu },
      { label: 'mục tiêu', pattern: /\bmục\s+tiêu\b/iu },
      { label: 'nguyện vọng', pattern: /\bnguyện\s+vọng\b/iu },
    ],
  },
  {
    englishTerm: 'Lot',
    canonicalVietnamese: 'Lô Đất',
    sourceMatcher: hasSimsLotUsage,
    variantPatterns: [
      { label: 'unchanged Lot', pattern: /\bLot\b/iu },
      { label: 'khu đất', pattern: /\bkhu\s+đất\b/iu },
      { label: 'lô without đất', pattern: /\blô\b(?!\s+đất)/iu },
    ],
  },
];

export function hasSimsLotUsage(text: string): boolean {
  for (const match of text.matchAll(/\bLots?\b/gi)) {
    const index = match.index ?? 0;
    const before = text.slice(Math.max(0, index - 16), index);
    const after = text.slice(index + match[0].length, index + match[0].length + 16);
    if (/\ba\s+$/i.test(before)) continue;
    if (/^\s+of\b/i.test(after)) continue;
    return true;
  }
  return false;
}

export function termAppearsInSource(term: string, text: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(term)}([^\\p{L}\\p{N}_]|$)`, 'iu').test(text);
}

export function targetHasCanonical(targetText: string, canonical: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(canonical)}([^\\p{L}\\p{N}_]|$)`, 'iu').test(targetText);
}

export function buildGlossaryImpactWorkspaceHref(row: {
  id: number;
  instanceId?: string | null;
  dlcTag?: string | null;
}): string {
  const params = new URLSearchParams({
    focusTranslationId: String(row.id),
    focusSource: 'glossary_review',
  });
  if (row.instanceId) params.set('focusInstanceId', row.instanceId);
  if (row.dlcTag) params.set('focusPack', row.dlcTag);
  return `/workspace?${params.toString()}`;
}

export function formatGlossaryImpactRecommendedAction(action: GlossaryImpactRecommendedAction): string {
  switch (action) {
    case 'keep':
      return 'Keep current candidate unless human review disagrees.';
    case 'edit_candidate':
      return 'Edit or replace the candidate, then evaluate again.';
    case 'generate_ai_translate':
      return 'Generate a new AI suggestion before evaluation.';
    case 'deep_evaluate_again':
      return 'Run Deep Evaluate again; no reliable score is available.';
    case 'manual_review':
      return 'Manual review recommended before approval.';
  }
}

export async function getGlossaryImpactAudit(
  options: GlossaryImpactAuditOptions = {}
): Promise<GlossaryImpactAuditResult> {
  const sampleLimit = normalizeSampleLimit(options.sampleLimit);
  const excludedByProject = await loadExcludedCoreTermsByProject();
  const selectedTerms = selectTerms(options.terms);
  const terms = await Promise.all(
    selectedTerms.map((term) => auditTerm(term, {
      excludedByProject,
      sampleLimit,
      statuses: normalizeStatuses(options.statuses),
      includeEvidence: Boolean(options.includeEvidence),
    }))
  );

  const approvedIssueRowIds = uniqueSorted(terms.flatMap((term) => term.approvedIssueRowIds));
  return {
    generatedAt: new Date().toISOString(),
    sampleLimit,
    terms,
    totals: {
      sourceHits: terms.reduce((sum, term) => sum + term.sourceHits, 0),
      canonicalPresent: terms.reduce((sum, term) => sum + term.canonicalPresent, 0),
      canonicalMissing: terms.reduce((sum, term) => sum + term.canonicalMissing, 0),
      approvedReview: terms.reduce((sum, term) => sum + term.approvedReview, 0),
      needsReview: terms.reduce((sum, term) => sum + term.needsReview, 0),
      approvedIssueRowIds,
    },
  };
}

export function renderGlossaryImpactAuditMarkdown(result: GlossaryImpactAuditResult): string {
  const lines = [
    '# Glossary Impact Audit',
    '',
    `Generated: ${result.generatedAt}`,
    '',
    'This report is read-only. It does not update translations, approvals, or glossary rows.',
    '',
    `Approved rows needing review: ${result.totals.approvedReview}`,
    `Non-approved rows needing review: ${result.totals.needsReview}`,
    '',
  ];

  for (const term of result.terms) {
    lines.push(
      `## ${term.englishTerm} -> ${term.canonicalVietnamese}`,
      '',
      `- Source hits: ${term.sourceHits}`,
      `- Canonical present: ${term.canonicalPresent}`,
      `- Canonical missing: ${term.canonicalMissing}`,
      `- Approved rows needing review: ${term.approvedReview}`,
      `- Non-approved rows needing review: ${term.needsReview}`,
      `- Variants: ${Object.entries(term.variantCounts).map(([label, count]) => `${label}=${count}`).join(', ') || 'none'}`,
      ''
    );

    if (term.samples.length === 0) {
      lines.push('No sampled rows need follow-up.', '');
      continue;
    }

    lines.push('| Row | Status | Pack | Severity | Variant | Score | Mode | Hard blockers | Glossary | Format | Grounding | Operational | Timeout | Next action | Source | Vietnamese |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const sample of term.samples) {
      const evidence = sample.evaluationEvidence;
      lines.push(
        `| ${sample.id} | ${sample.status} | ${sample.pack} | ${sample.severity} | ${sample.variant ?? ''} | ${formatEvidenceScore(evidence)} | ${evidence?.latestMode ?? ''} | ${formatEvidenceList(evidence?.hardBlockers)} | ${formatEvidenceList(evidence?.glossaryLockedMissing)} | ${evidence?.protectedSyntaxStatus ?? ''} | ${formatEvidenceList(evidence?.groundingWarnings)} | ${formatEvidenceList(evidence?.operationalWarnings)} | ${formatEvidenceList(evidence?.timedOutSources)} | ${evidence ? formatGlossaryImpactRecommendedAction(evidence.recommendedNextAction) : ''} | ${escapeMarkdownTable(sample.sourcePreview)} | ${escapeMarkdownTable(sample.vietnamesePreview)} |`
      );
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

// Core terms a project's glossary marks as excluded are not enforced there, so that project's rows are not audited for them.
async function loadExcludedCoreTermsByProject(): Promise<Map<string, Set<string>>> {
  const rows = await db
    .select({ projectId: glossary.projectId, englishTerm: glossary.englishTerm, status: glossary.status })
    .from(glossary)
    .where(inArray(
      sql`lower(btrim(${glossary.englishTerm}))`,
      CORE_GLOSSARY_IMPACT_TERMS.map((term) => normalizeGlossaryTermKey(term.englishTerm))
    ));
  return getExcludedTermsByProject(rows);
}

async function auditTerm(
  config: GlossaryImpactTermConfig,
  options: {
    excludedByProject: Map<string, Set<string>>;
    sampleLimit: number;
    statuses: TranslationStatus[] | null;
    includeEvidence: boolean;
  }
): Promise<GlossaryImpactTermResult> {
  const rows = await db
    .select({
      id: translations.id,
      projectId: translations.projectId,
      instanceId: translations.instanceId,
      status: translations.status,
      dlcTag: translations.dlcTag,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      candidates: translations.candidates,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(
      options.statuses?.length
        ? inArray(translations.status, options.statuses)
        : ilike(translations.englishText, `%${config.englishTerm}%`)
    );

  const maybeTermRows = options.statuses?.length
    ? rows.filter((row) => row.englishText.toLowerCase().includes(config.englishTerm.toLowerCase()))
    : rows;
  const termKey = normalizeGlossaryTermKey(config.englishTerm);
  const sourceRows = maybeTermRows
    .filter((row) => !(row.projectId && options.excludedByProject.get(row.projectId)?.has(termKey)))
    .filter((row) =>
      config.sourceMatcher ? config.sourceMatcher(row.englishText) : termAppearsInSource(config.englishTerm, row.englishText)
    );

  const variantCounts: Record<string, number> = {};
  let canonicalPresent = 0;
  const affectedRows: GlossaryImpactSampleRow[] = [];

  for (const row of sourceRows) {
    const result = classifyRow(config, row, options.includeEvidence);
    if (result.canonicalPresent) {
      canonicalPresent += 1;
    }
    if (result.variant) {
      variantCounts[result.variant] = (variantCounts[result.variant] ?? 0) + 1;
    }
    if (result.severity !== 'ok') {
      affectedRows.push(result.affectedRow);
    }
  }

  affectedRows.sort((left, right) => {
    const severityRank: Record<GlossaryImpactSeverity, number> = {
      approved_review: 0,
      needs_review: 1,
      ok: 2,
    };
    return severityRank[left.severity] - severityRank[right.severity] || left.id - right.id;
  });

  const approvedIssueRows = affectedRows.filter((row) => row.severity === 'approved_review');
  const needsReviewRows = affectedRows.filter((row) => row.severity === 'needs_review');

  return {
    englishTerm: config.englishTerm,
    canonicalVietnamese: config.canonicalVietnamese,
    sourceHits: sourceRows.length,
    canonicalPresent,
    canonicalMissing: sourceRows.length - canonicalPresent,
    approvedReview: approvedIssueRows.length,
    needsReview: needsReviewRows.length,
    variantCounts,
    approvedIssueRowIds: approvedIssueRows.map((row) => row.id),
    needsReviewRowIds: needsReviewRows.map((row) => row.id),
    samples: affectedRows.slice(0, options.sampleLimit),
  };
}

function classifyRow(config: GlossaryImpactTermConfig, row: {
  id: number;
  instanceId: string;
  status: string;
  dlcTag: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
}, includeEvidence: boolean): { canonicalPresent: boolean; variant: string | null; severity: GlossaryImpactSeverity; affectedRow: GlossaryImpactSampleRow } {
  const canonicalPresent = targetHasCanonical(row.vietnameseText, config.canonicalVietnamese);
  const variant = config.variantPatterns.find((candidate) => candidate.pattern.test(row.vietnameseText))?.label ?? null;
  const severity: GlossaryImpactSeverity = canonicalPresent ? 'ok' : row.status === 'approved' ? 'approved_review' : 'needs_review';
  const affectedRow: GlossaryImpactSampleRow = {
    id: row.id,
    instanceId: row.instanceId,
    status: row.status,
    pack: row.dlcTag ?? 'BASE_GAME',
    severity,
    variant,
    sourcePreview: previewText(row.englishText),
    vietnamesePreview: previewText(row.vietnameseText),
    workspaceHref: buildGlossaryImpactWorkspaceHref(row),
  };
  if (includeEvidence) {
    affectedRow.evaluationEvidence = buildEvaluationEvidence({
      englishTerm: config.englishTerm,
      canonicalVietnamese: config.canonicalVietnamese,
      sourceText: row.englishText,
      currentVietnameseText: row.vietnameseText,
      hasCandidateOptions: hasGlossaryReviewCandidateOptions(row),
      candidateScores: row.candidateScores,
    });
  }
  return {
    canonicalPresent,
    variant,
    severity,
    affectedRow,
  };
}

function buildEvaluationEvidence(input: {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceText: string;
  currentVietnameseText: string;
  hasCandidateOptions: boolean;
  candidateScores: CandidateScore[] | null;
}): GlossaryImpactEvaluationEvidence | null {
  const scores = normalizeCandidateScores(input.candidateScores);
  if (scores.length === 0) {
    const audit = buildProtectedSyntaxAudit(input.sourceText, input.currentVietnameseText);
    return {
      scoreState: 'missing',
      latestMode: 'unknown',
      thinkingEnabled: null,
      optionKey: null,
      scorePercent: null,
      scoreStatus: 'missing',
      qualityVerdict: null,
      recommendedTextPreview: null,
      hardBlockers: audit.status === 'mismatch' ? ['format_mismatch'] : [],
      glossaryLockedMissing: [input.englishTerm],
      protectedSyntaxStatus: audit.status,
      groundingWarnings: [],
      qualityWarnings: [],
      operationalWarnings: [],
      timedOutSources: [],
      skippedOptionalSources: [],
      durationMs: null,
      recommendedNextAction: input.hasCandidateOptions ? 'deep_evaluate_again' : 'generate_ai_translate',
    };
  }

  const selected = selectBestEvidenceScore(scores);
  const percent = getScorePercent(selected);
  const protectedSyntax = buildProtectedSyntaxAudit(input.sourceText, selected.text || input.currentVietnameseText);
  const candidateGlossaryMissing = targetHasCanonical(selected.text, input.canonicalVietnamese) ? [] : [input.englishTerm];
  const hardBlockers = collectHardBlockers(selected, protectedSyntax.status);
  const operationalWarnings = collectOperationalWarnings(selected);
  const timedOutSources = collectTimedOutSources(operationalWarnings);
  const skippedOptionalSources = collectSkippedOptionalSources(operationalWarnings);
  const scoreState = isNotScored(selected) ? 'not_scored' : 'scored';

  return {
    scoreState,
    latestMode: selected.evaluationMode ?? 'unknown',
    thinkingEnabled: typeof selected.thinkingEnabled === 'boolean' ? selected.thinkingEnabled : null,
    optionKey: selected.id ?? null,
    scorePercent: scoreState === 'scored' ? percent : null,
    scoreStatus: selected.scoreStatus ?? scoreState,
    qualityVerdict: selected.qualityVerdict ?? null,
    recommendedTextPreview: previewText(selected.text),
    hardBlockers,
    glossaryLockedMissing: candidateGlossaryMissing,
    protectedSyntaxStatus: protectedSyntax.status,
    groundingWarnings: selected.groundingWarnings ?? [],
    qualityWarnings: selected.qualityWarnings ?? [],
    operationalWarnings,
    timedOutSources,
    skippedOptionalSources,
    durationMs: getScoreDurationMs(selected),
    recommendedNextAction: recommendNextAction({
      scoreState,
      scorePercent: percent,
      hardBlockers,
      glossaryLockedMissing: candidateGlossaryMissing,
      groundingWarnings: selected.groundingWarnings ?? [],
      operationalWarnings,
      hasCandidateOptions: input.hasCandidateOptions,
    }),
  };
}

function hasGlossaryReviewCandidateOptions(row: {
  aiSuggestion: string | null;
  candidates: string[] | null;
}): boolean {
  if (typeof row.aiSuggestion === 'string' && row.aiSuggestion.trim().length > 0) return true;
  return Array.isArray(row.candidates) && row.candidates.some((candidate) =>
    typeof candidate === 'string' && candidate.trim().length > 0
  );
}

function normalizeCandidateScores(value: CandidateScore[] | null | undefined): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore =>
    Boolean(score && typeof score === 'object' && typeof score.id === 'string' && typeof score.text === 'string')
  );
}

function selectBestEvidenceScore(scores: CandidateScore[]): CandidateScore {
  const byDeep = scores.filter((score) => score.evaluationMode === 'deep');
  const candidates = byDeep.length > 0 ? byDeep : scores;
  return [...candidates].sort((left, right) => {
    const leftScored = isNotScored(left) ? 0 : 1;
    const rightScored = isNotScored(right) ? 0 : 1;
    if (leftScored !== rightScored) return rightScored - leftScored;
    return (getScorePercent(right) ?? -1) - (getScorePercent(left) ?? -1);
  })[0] ?? scores[0];
}

function getScorePercent(score: CandidateScore): number | null {
  if (isNotScored(score)) return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function isNotScored(score: CandidateScore): boolean {
  const percent =
    typeof score.absoluteScore === 'number'
      ? score.absoluteScore
      : typeof score.scorePercent === 'number'
        ? score.scorePercent
        : score.score * 10;
  return score.scoreStatus === 'not_scored' ||
    (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && Number.isFinite(percent) && percent <= 1);
}

function collectHardBlockers(score: CandidateScore, protectedSyntaxStatus: 'pass' | 'mismatch'): string[] {
  const blockers = new Set<string>();
  for (const flag of score.riskFlags ?? []) {
    if (HARD_BLOCKER_FLAGS.has(flag)) blockers.add(flag);
  }
  if (protectedSyntaxStatus === 'mismatch' || score.formatStatus === 'mismatch') {
    blockers.add('format_mismatch');
  }
  if (score.languageStatus === 'source_copy') {
    blockers.add('source_copy');
  }
  if (score.languageStatus === 'english') {
    blockers.add('english_dominant');
  }
  for (const warning of score.groundingWarnings ?? []) {
    if (warning) blockers.add('grounding_hallucination');
  }
  return [...blockers];
}

function collectOperationalWarnings(score: CandidateScore): string[] {
  const warnings = new Set<string>();
  for (const warning of score.operationalWarnings ?? []) warnings.add(warning);
  for (const warning of score.evidenceWarnings ?? []) {
    if (
      warning.startsWith('source_timeout:') ||
      warning.startsWith('source_failed:') ||
      warning.startsWith('source_circuit_open:') ||
      warning === 'llm_rerank_fallback'
    ) {
      warnings.add(warning);
    }
  }
  if (score.llmFallbackReason) warnings.add(score.llmFallbackReason);
  if (score.qualityFallbackReason) warnings.add(score.qualityFallbackReason);
  return [...warnings];
}

function collectTimedOutSources(warnings: string[]): string[] {
  return [
    ...new Set(warnings
      .filter((warning) => warning.startsWith('source_timeout:'))
      .map((warning) => warning.split(':')[1])
      .filter(Boolean)),
  ];
}

function collectSkippedOptionalSources(warnings: string[]): string[] {
  return [
    ...new Set(warnings
      .filter((warning) => warning.startsWith('source_circuit_open:'))
      .map((warning) => warning.split(':')[1])
      .filter(Boolean)),
  ];
}

function getScoreDurationMs(score: CandidateScore): number | null {
  if (typeof score.totalMs === 'number' && Number.isFinite(score.totalMs)) return score.totalMs;
  if (typeof score.llmEvalMs === 'number' && Number.isFinite(score.llmEvalMs)) {
    return (score.contextBuildMs ?? 0) + score.llmEvalMs + (score.retryMs ?? 0) + (score.finalizeMs ?? 0);
  }
  return null;
}

function recommendNextAction(input: {
  scoreState: 'scored' | 'not_scored' | 'missing';
  scorePercent: number | null;
  hardBlockers: string[];
  glossaryLockedMissing: string[];
  groundingWarnings: string[];
  operationalWarnings: string[];
  hasCandidateOptions?: boolean;
}): GlossaryImpactRecommendedAction {
  if (input.scoreState === 'missing') {
    return input.hasCandidateOptions ? 'deep_evaluate_again' : 'generate_ai_translate';
  }
  if (input.scoreState === 'not_scored') return 'deep_evaluate_again';
  if (input.hardBlockers.length > 0 || input.glossaryLockedMissing.length > 0) return 'edit_candidate';
  if (input.groundingWarnings.length > 0) return 'manual_review';
  if (input.operationalWarnings.length > 0) return 'manual_review';
  if ((input.scorePercent ?? 0) >= 90) return 'keep';
  if ((input.scorePercent ?? 0) < 50) return 'generate_ai_translate';
  return 'manual_review';
}

function normalizeSampleLimit(sampleLimit: number | undefined): number {
  if (!Number.isFinite(sampleLimit) || !sampleLimit || sampleLimit <= 0) {
    return DEFAULT_SAMPLE_LIMIT;
  }
  return Math.min(Math.floor(sampleLimit), MAX_SAMPLE_LIMIT);
}

function normalizeStatuses(statuses: string[] | undefined): TranslationStatus[] | null {
  const validStatuses = new Set<TranslationStatus>([
    'pending',
    'needs_review',
    'ai_translated',
    'human_edited',
    'approved',
    'rejected',
  ]);
  const normalized = [
    ...new Set((statuses ?? []).map((status) => status.trim()).filter((status): status is TranslationStatus =>
      validStatuses.has(status as TranslationStatus)
    )),
  ];
  return normalized.length > 0 ? normalized : null;
}

function selectTerms(terms: string[] | undefined): GlossaryImpactTermConfig[] {
  const normalized = new Set((terms ?? []).map((term) => term.trim().toLowerCase()).filter(Boolean));
  if (normalized.size === 0) return CORE_GLOSSARY_IMPACT_TERMS;
  return CORE_GLOSSARY_IMPACT_TERMS.filter((term) => normalized.has(term.englishTerm.toLowerCase()));
}

function previewText(value: string, maxLength = 180): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength - 1)}…` : compact;
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((left, right) => left - right);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeMarkdownTable(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatEvidenceScore(evidence: GlossaryImpactEvaluationEvidence | null | undefined): string {
  if (!evidence) return '';
  if (evidence.scoreState !== 'scored') return evidence.scoreState;
  return evidence.scorePercent === null ? 'scored' : `${Math.round(evidence.scorePercent)}/100`;
}

function formatEvidenceList(values: string[] | null | undefined): string {
  if (!values?.length) return '';
  return values.map(escapeMarkdownTable).join(', ');
}
