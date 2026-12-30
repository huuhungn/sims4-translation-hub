import '../../lib/env-loader-config';
import { loadLocalEnvFile, printDbTarget } from '../../lib/env-loader';
import { runFullGameAutomation, type EvaluationMode, type RunArgs } from '../../services/ops/full-game-automation';
import { parseFlags, readNumber, readValue } from './_lib/cli';

const DEFAULT_LIMIT = 1000;
const DEFAULT_WINDOW_SIZE = 25;
const DEFAULT_TRANSLATE_CHUNK_SIZE = 3;
const DEFAULT_EVALUATE_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 180_000;

function parseEvaluationMode(raw: string | null): EvaluationMode {
  return raw === 'quality' || raw === 'balanced' || raw === 'latency' || raw === 'deep' ? raw : 'quality';
}

function parseMaxLlmOptions(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(1, Math.min(12, Math.floor(parsed)));
}

export function parseArgs(args = process.argv.slice(2)): RunArgs {
  const argv = parseFlags(
    args,
    ['--base-url', '--run-id', '--resume', '--limit', '--start-after-id', '--window-size', '--translate-chunk-size',
     '--evaluate-chunk-size', '--max-llm-options', '--row-timeout-ms', '--evaluation-mode', '--timeout-ms',
     '--interval-ms', '--deep-review-limit', '--report', '--json-report'],
    ['--poll', '--clear-stop', '--stop-after-window', '--include-approved-warnings'],
  );
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    runId: readValue(argv, '--run-id'),
    resume: readValue(argv, '--resume'),
    limit: Math.max(1, Math.min(10000, readNumber(argv, '--limit') ?? DEFAULT_LIMIT)),
    startAfterId: readNumber(argv, '--start-after-id'),
    windowSize: Math.max(1, Math.min(50, readNumber(argv, '--window-size') ?? DEFAULT_WINDOW_SIZE)),
    translateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--translate-chunk-size') ?? DEFAULT_TRANSLATE_CHUNK_SIZE)),
    evaluateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--evaluate-chunk-size') ?? DEFAULT_EVALUATE_CHUNK_SIZE)),
    maxLlmOptions: parseMaxLlmOptions(readValue(argv, '--max-llm-options')),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    evaluationMode: parseEvaluationMode(readValue(argv, '--evaluation-mode')),
    poll: argv.has('--poll'),
    clearStop: argv.has('--clear-stop'),
    stopAfterWindow: argv.has('--stop-after-window'),
    timeoutMs: Math.max(60_000, readNumber(argv, '--timeout-ms') ?? 2 * 60 * 60_000),
    intervalMs: Math.max(1000, readNumber(argv, '--interval-ms') ?? 5000),
    includeApprovedWarnings: argv.has('--include-approved-warnings'),
    deepReviewLimit: Math.max(0, Math.min(50, readNumber(argv, '--deep-review-limit') ?? 0)),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

async function main() {
  loadLocalEnvFile();
  printDbTarget();
  await runFullGameAutomation(parseArgs());
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/full-game-automation-run.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[full-game-automation] failed', error);
    process.exit(1);
  });
}
