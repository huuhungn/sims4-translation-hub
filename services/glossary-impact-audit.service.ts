import { db } from '@/db';
import { translations } from '@/db/schema';
import { ilike, inArray } from 'drizzle-orm';
import type { TranslationStatus } from '@/types';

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
};

const DEFAULT_SAMPLE_LIMIT = 20;
const MAX_SAMPLE_LIMIT = 200;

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
  });
  if (row.instanceId) params.set('focusInstanceId', row.instanceId);
  if (row.dlcTag) params.set('focusPack', row.dlcTag);
  return `/workspace?${params.toString()}`;
}

export async function getGlossaryImpactAudit(
  options: GlossaryImpactAuditOptions = {}
): Promise<GlossaryImpactAuditResult> {
  const sampleLimit = normalizeSampleLimit(options.sampleLimit);
  const selectedTerms = selectTerms(options.terms);
  const terms = await Promise.all(
    selectedTerms.map((term) => auditTerm(term, {
      sampleLimit,
    statuses: normalizeStatuses(options.statuses),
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

    lines.push('| Row | Status | Pack | Severity | Variant | Source | Vietnamese |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const sample of term.samples) {
      lines.push(
        `| ${sample.id} | ${sample.status} | ${sample.pack} | ${sample.severity} | ${sample.variant ?? ''} | ${escapeMarkdownTable(sample.sourcePreview)} | ${escapeMarkdownTable(sample.vietnamesePreview)} |`
      );
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

async function auditTerm(
  config: GlossaryImpactTermConfig,
  options: {
    sampleLimit: number;
    statuses: TranslationStatus[] | null;
  }
): Promise<GlossaryImpactTermResult> {
  const rows = await db
    .select({
      id: translations.id,
      instanceId: translations.instanceId,
      status: translations.status,
      dlcTag: translations.dlcTag,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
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
  const sourceRows = maybeTermRows.filter((row) =>
    config.sourceMatcher ? config.sourceMatcher(row.englishText) : termAppearsInSource(config.englishTerm, row.englishText)
  );

  const variantCounts: Record<string, number> = {};
  let canonicalPresent = 0;
  const affectedRows: GlossaryImpactSampleRow[] = [];

  for (const row of sourceRows) {
    const result = classifyRow(config, row);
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
}): { canonicalPresent: boolean; variant: string | null; severity: GlossaryImpactSeverity; affectedRow: GlossaryImpactSampleRow } {
  const canonicalPresent = targetHasCanonical(row.vietnameseText, config.canonicalVietnamese);
  const variant = config.variantPatterns.find((candidate) => candidate.pattern.test(row.vietnameseText))?.label ?? null;
  const severity: GlossaryImpactSeverity = canonicalPresent ? 'ok' : row.status === 'approved' ? 'approved_review' : 'needs_review';
  return {
    canonicalPresent,
    variant,
    severity,
    affectedRow: {
      id: row.id,
      instanceId: row.instanceId,
      status: row.status,
      pack: row.dlcTag ?? 'BASE_GAME',
      severity,
      variant,
      sourcePreview: previewText(row.englishText),
      vietnamesePreview: previewText(row.vietnameseText),
      workspaceHref: buildGlossaryImpactWorkspaceHref(row),
    },
  };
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
