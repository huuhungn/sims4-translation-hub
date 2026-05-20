import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { ilike } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

type Severity = 'ok' | 'needs_review' | 'approved_review';

type TermConfig = {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceMatcher?: (text: string) => boolean;
  variantPatterns: Array<{
    label: string;
    pattern: RegExp;
  }>;
};

type AffectedRow = {
  id: number;
  instanceId: string;
  status: string;
  pack: string;
  severity: Severity;
  variant: string | null;
  sourcePreview: string;
  vietnamesePreview: string;
};

type TermAuditResult = {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceHits: number;
  canonicalPresent: number;
  canonicalMissing: number;
  approvedReview: number;
  needsReview: number;
  variantCounts: Record<string, number>;
  samples: AffectedRow[];
};

const DEFAULT_SAMPLE_LIMIT = 20;
const CORE_TERMS: TermConfig[] = [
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

function parseArgs() {
  const args = process.argv.slice(2);
  const getValue = (name: string): string | null => {
    const index = args.indexOf(name);
    if (index === -1) return null;
    return args[index + 1] ?? null;
  };
  const sampleLimit = Number(getValue('--sample-limit') ?? DEFAULT_SAMPLE_LIMIT);
  return {
    sampleLimit: Number.isFinite(sampleLimit) && sampleLimit > 0 ? Math.min(Math.floor(sampleLimit), 200) : DEFAULT_SAMPLE_LIMIT,
    output: getValue('--output'),
  };
}

function hasSimsLotUsage(text: string): boolean {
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

function previewText(value: string, maxLength = 180): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength - 1)}…` : compact;
}

function targetHasCanonical(targetText: string, canonical: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(canonical)}([^\\p{L}\\p{N}_]|$)`, 'iu').test(targetText);
}

function termAppearsInSource(term: string, text: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(term)}([^\\p{L}\\p{N}_]|$)`, 'iu').test(text);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function classifyRow(config: TermConfig, row: {
  id: number;
  instanceId: string;
  status: string;
  dlcTag: string | null;
  englishText: string;
  vietnameseText: string;
}): { canonicalPresent: boolean; variant: string | null; severity: Severity; affectedRow: AffectedRow } {
  const canonicalPresent = targetHasCanonical(row.vietnameseText, config.canonicalVietnamese);
  const variant = config.variantPatterns.find((candidate) => candidate.pattern.test(row.vietnameseText))?.label ?? null;
  const severity: Severity = canonicalPresent ? 'ok' : row.status === 'approved' ? 'approved_review' : 'needs_review';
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
    },
  };
}

async function auditTerm(config: TermConfig, sampleLimit: number): Promise<TermAuditResult> {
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
    .where(ilike(translations.englishText, `%${config.englishTerm}%`));

  const sourceRows = rows.filter((row) =>
    config.sourceMatcher ? config.sourceMatcher(row.englishText) : termAppearsInSource(config.englishTerm, row.englishText)
  );
  const variantCounts: Record<string, number> = {};
  let canonicalPresent = 0;
  let approvedReview = 0;
  let needsReview = 0;
  const affectedRows: AffectedRow[] = [];

  for (const row of sourceRows) {
    const result = classifyRow(config, row);
    if (result.canonicalPresent) {
      canonicalPresent += 1;
    }
    if (result.severity === 'approved_review') {
      approvedReview += 1;
    }
    if (result.severity === 'needs_review') {
      needsReview += 1;
    }
    if (result.variant) {
      variantCounts[result.variant] = (variantCounts[result.variant] ?? 0) + 1;
    }
    if (result.severity !== 'ok') {
      affectedRows.push(result.affectedRow);
    }
  }
  const samples = affectedRows
    .sort((left, right) => {
      const severityRank: Record<Severity, number> = { approved_review: 0, needs_review: 1, ok: 2 };
      return severityRank[left.severity] - severityRank[right.severity] || left.id - right.id;
    })
    .slice(0, sampleLimit);

  return {
    englishTerm: config.englishTerm,
    canonicalVietnamese: config.canonicalVietnamese,
    sourceHits: sourceRows.length,
    canonicalPresent,
    canonicalMissing: sourceRows.length - canonicalPresent,
    approvedReview,
    needsReview,
    variantCounts,
    samples,
  };
}

function renderReport(results: TermAuditResult[]): string {
  const now = new Date().toISOString();
  const lines = [
    '# Glossary Impact Audit',
    '',
    `Generated: ${now}`,
    '',
    'This report is read-only. It does not update translations, approvals, or glossary rows.',
    '',
  ];

  for (const result of results) {
    lines.push(
      `## ${result.englishTerm} -> ${result.canonicalVietnamese}`,
      '',
      `- Source hits: ${result.sourceHits}`,
      `- Canonical present: ${result.canonicalPresent}`,
      `- Canonical missing: ${result.canonicalMissing}`,
      `- Approved rows needing review: ${result.approvedReview}`,
      `- Non-approved rows needing review: ${result.needsReview}`,
      `- Variants: ${Object.entries(result.variantCounts).map(([label, count]) => `${label}=${count}`).join(', ') || 'none'}`,
      ''
    );

    if (result.samples.length === 0) {
      lines.push('No sampled rows need follow-up.', '');
      continue;
    }

    lines.push('| Row | Status | Pack | Severity | Variant | Source | Vietnamese |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const sample of result.samples) {
      lines.push(
        `| ${sample.id} | ${sample.status} | ${sample.pack} | ${sample.severity} | ${sample.variant ?? ''} | ${escapeMarkdownTable(sample.sourcePreview)} | ${escapeMarkdownTable(sample.vietnamesePreview)} |`
      );
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function escapeMarkdownTable(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

async function main() {
  const args = parseArgs();
  const results = await Promise.all(CORE_TERMS.map((term) => auditTerm(term, args.sampleLimit)));
  const defaultOutput = path.join(
    process.cwd(),
    '.omx',
    'reports',
    `glossary-impact-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.md`
  );
  const outputPath = path.resolve(args.output ?? defaultOutput);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderReport(results), 'utf8');

  console.log('Glossary impact audit complete.');
  for (const result of results) {
    console.log(
      `${result.englishTerm}: ${result.sourceHits} source hits, ${result.canonicalMissing} missing canonical, ${result.samples.length} sampled follow-up row(s).`
    );
  }
  console.log(`Report: ${outputPath}`);
}

main().catch((error) => {
  console.error('Glossary impact audit failed:', error);
  process.exit(1);
});
