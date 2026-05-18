import { fileURLToPath } from 'node:url';
import path from 'node:path';
import dotenv from 'dotenv';
import { archiveSupersededWikiRuns } from '../services/wiki-run-archive.service';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

type Options = {
  dryRun: boolean;
};

function parseArgs(argv: string[]): Options {
  return {
    dryRun: !argv.includes('--write'),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await archiveSupersededWikiRuns({ dryRun: options.dryRun });

  console.log('=== Archive Superseded Wiki Runs ===');
  console.log(`Mode: ${result.dryRun ? 'dry-run' : 'write'}`);
  console.log(`Wiki runs scanned: ${result.scanned.toLocaleString()}`);
  console.log(`Duplicate groups: ${result.duplicateGroups.toLocaleString()}`);
  console.log(`Runs ${result.dryRun ? 'that would be archived' : 'archived'}: ${result.archived.toLocaleString()}`);
  for (const update of result.updates.slice(0, 20)) {
    console.log(`  ${update.id} -> ${update.canonicalId} (${update.reason}, ${update.createdAt.toISOString()})`);
  }
  if (result.updates.length > 20) {
    console.log(`  ... +${result.updates.length - 20} more`);
  }
  if (result.dryRun) {
    console.log('Run with --write to mark older duplicate or policy-superseded runs as superseded. No source rows or embeddings are deleted.');
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
