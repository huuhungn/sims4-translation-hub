import '../../lib/env-loader-config';
import { printDbTarget } from '../../lib/env-loader';
import { buildApprovedWarningReviewReport, type ReviewArgs } from '../../services/ops/approved-warning-review';
import { parseFlags, readValue } from './_lib/cli';

export { classifyApprovedWarningFinding } from '../../services/ops/approved-warning-review';

export function parseApprovedWarningReviewArgs(args = process.argv.slice(2)): ReviewArgs {
  const argv = parseFlags(args, ['--report'], ['--json']);
  return {
    reportPath: readValue(argv, '--report'),
    json: argv.has('--json'),
  };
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
