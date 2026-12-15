/**
 * glossary-term-suggestions.ts
 *
 * Mines glossary term candidates from the approved English/Vietnamese strings (see lib/glossary-term-miner.ts).
 * Read-only: never touches the glossary table. Without --output it prints the top candidates; with --output it writes
 * a review CSV in the same shape as scripts/etl/extract-glossary-candidates.ts plus the proposed Vietnamese phrase.
 *
 * Usage:
 *   npx tsx scripts/ops/glossary-term-suggestions.ts [--project <uuid>] [--limit 30] [--output file.csv]
 *     [--min-occurrences 8] [--min-rows 5] [--min-case-ratio 0.8] [--min-share 0.5]
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

function csvCell(value: string | number | null): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

async function main() {
  const args = process.argv.slice(2);
  const getValue = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
  };
  const getNumber = (name: string): number | undefined => {
    const value = getValue(name);
    if (value === undefined) return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name} needs a non-negative number`);
    return parsed;
  };

  const { db } = await import('../../db');
  const { glossary, translations } = await import('../../db/schema');
  const { and, eq } = await import('drizzle-orm');
  const { resolveProjectId } = await import('../../services/glossary.service');
  const { mineGlossaryCandidates } = await import('../../lib/glossary-term-miner');

  const projectId = await resolveProjectId(getValue('--project'));
  const existing = await db
    .select({ englishTerm: glossary.englishTerm, sourceVariants: glossary.sourceVariants })
    .from(glossary)
    .where(eq(glossary.projectId, projectId));
  const rows = await db
    .select({ english: translations.englishText, vietnamese: translations.vietnameseText })
    .from(translations)
    .where(and(eq(translations.projectId, projectId), eq(translations.status, 'approved')));

  const candidates = mineGlossaryCandidates(rows, {
    existingTerms: existing.flatMap((row) => [row.englishTerm, ...row.sourceVariants]),
    minOccurrences: getNumber('--min-occurrences'),
    minRows: getNumber('--min-rows'),
    minCaseRatio: getNumber('--min-case-ratio'),
    minShare: getNumber('--min-share'),
  });

  console.log(`Project ${projectId}: ${rows.length} approved rows, ${existing.length} glossary rows.`);
  console.log(`Candidates: ${candidates.length}`);
  const limit = getNumber('--limit') ?? 30;
  for (const [index, c] of candidates.slice(0, limit).entries()) {
    const vi = c.vietnamese ? `${c.vietnamese} (${Math.round((c.viShare ?? 0) * 100)}%)` : '-';
    console.log(`${String(index + 1).padStart(3)}. ${c.term} | ${c.rows} strings, ${c.occurrences}x, case ${c.caseRatio} | ${vi}`);
  }

  const output = getValue('--output');
  if (output) {
    const lines = [
      'term,category,occurrences,source,sample_context,vietnamese,vi_share,rows,case_ratio',
      ...candidates.map((c) =>
        [
          csvCell(c.term),
          csvCell('string_mined'),
          c.occurrences,
          csvCell('approved-strings'),
          csvCell(c.sampleEnglish),
          csvCell(c.vietnamese),
          c.viShare ?? '',
          c.rows,
          c.caseRatio,
        ].join(',')
      ),
    ];
    await writeFile(path.resolve(output), lines.join('\n'), 'utf8');
    console.log(`Written: ${path.resolve(output)}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
