import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnvWithLocal, printDbTarget } from '../../lib/env-loader';
import { parseFlags, readValue } from './_lib/cli';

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
  const flags = parseFlags(
    process.argv.slice(2),
    ['--sample-limit', '--output', '--terms', '--status'],
    ['--json', '--include-evidence'],
  );
  const sampleLimit = Number(readValue(flags, '--sample-limit') ?? DEFAULT_SAMPLE_LIMIT);
  return {
    sampleLimit: Number.isFinite(sampleLimit) && sampleLimit > 0 ? Math.min(Math.floor(sampleLimit), 200) : DEFAULT_SAMPLE_LIMIT,
    output: readValue(flags, '--output'),
    json: flags.has('--json'),
    includeEvidence: flags.has('--include-evidence'),
    terms: parseCsv(readValue(flags, '--terms')),
    statuses: parseCsv(readValue(flags, '--status')),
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
