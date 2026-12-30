import '../../lib/env-loader-config';
import { printDbTarget } from '../../lib/env-loader';
import { runApprovedQualitySweep, type SweepArgs } from '../../services/ops/approved-quality-sweep';
import { type Flags, parseFlags, readValue } from './_lib/cli';

// The library part lives in services/ops/; importers of this file keep their names.
export {
  approvedRowsQuery,
  buildApprovedQualityAudit,
  classifyApprovedQualityRow,
  isApprovedQualityGlossaryEntryRelevantForSource,
  shouldDowngradeApprovedLanguageGuard,
  type ApprovedQualityFinding,
} from '../../services/ops/approved-quality-audit';

const DEFAULT_REPAIR_LIMIT = 200;
const DEFAULT_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RUNTIME_MINUTES = 8 * 60;

function readNumber<Name extends string>(flags: Flags<Name>, name: NoInfer<Name>): number | null {
  const value = readValue(flags, name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseSweepArgs(args = process.argv.slice(2)): SweepArgs {
  const argv = parseFlags(
    args,
    ['--limit', '--repair-limit', '--chunk-size', '--row-timeout-ms', '--max-runtime-minutes', '--base-url',
     '--report'],
    ['--repair', '--dry-run'],
  );
  const repair = argv.has('--repair');
  return {
    dryRun: argv.has('--dry-run') || !repair,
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

async function main() {
  printDbTarget();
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
