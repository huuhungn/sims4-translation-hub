import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnvWithLocal, printDbTarget } from '../../lib/env-loader';

loadEnvWithLocal();
printDbTarget();

const DEFAULT_SAMPLE_LIMIT = 20;

type Args = {
  sampleLimit: number;
  output: string | null;
  json: boolean;
  includeEvidence: boolean;
  terms?: string[];
  statuses?: string[];
};

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const getValue = (name: string): string | null => {
    const index = args.indexOf(name);
    if (index === -1) return null;
    return args[index + 1] ?? null;
  };
  const hasFlag = (name: string): boolean => args.includes(name);
  const sampleLimit = Number(getValue('--sample-limit') ?? DEFAULT_SAMPLE_LIMIT);
  return {
    sampleLimit: Number.isFinite(sampleLimit) && sampleLimit > 0 ? Math.min(Math.floor(sampleLimit), 200) : DEFAULT_SAMPLE_LIMIT,
    output: getValue('--output'),
    json: hasFlag('--json'),
    includeEvidence: hasFlag('--include-evidence'),
    terms: parseCsv(getValue('--terms')),
    statuses: parseCsv(getValue('--status')),
  };
}

function parseCsv(value: string | null): string[] | undefined {
  const values = value?.split(',').map((part) => part.trim()).filter(Boolean) ?? [];
  return values.length > 0 ? values : undefined;
}

async function main() {
  const args = parseArgs();
  const {
    getGlossaryImpactAudit,
    renderGlossaryImpactAuditMarkdown,
  } = await import('../../services/glossary-impact-audit.service');
  const result = await getGlossaryImpactAudit({
    sampleLimit: args.sampleLimit,
    terms: args.terms,
    statuses: args.statuses,
    includeEvidence: args.includeEvidence,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const defaultOutput = path.join(
    process.cwd(),
    '.omx',
    'reports',
    `glossary-impact-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.md`
  );
  const outputPath = path.resolve(args.output ?? defaultOutput);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderGlossaryImpactAuditMarkdown(result), 'utf8');

  console.log('Glossary impact audit complete.');
  for (const term of result.terms) {
    console.log(
      `${term.englishTerm}: ${term.sourceHits} source hits, ${term.canonicalMissing} missing canonical, ${term.samples.length} sampled follow-up row(s).`
    );
  }
  console.log(`Approved rows needing review: ${result.totals.approvedReview.toLocaleString()}`);
  console.log(`Report: ${outputPath}`);
}

main().catch((error) => {
  console.error('Glossary impact audit failed:', error);
  process.exit(1);
});
