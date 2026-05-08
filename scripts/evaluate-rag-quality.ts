import { loadLocalEnvFile } from '../lib/load-local-env';

function readNumberArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function main() {
  loadLocalEnvFile();
  const limit = Math.min(readNumberArg('limit', 50), 200);
  const persist = process.argv.includes('--persist');
  const { runRagQualityEvaluation } = await import('../services/rag-retrieval.service');
  const report = await runRagQualityEvaluation({ limit, persist });

  console.log('[rag-quality] Completed bounded retrieval evaluation.');
  console.log(JSON.stringify({
    retrievalVersion: report.retrievalVersion,
    checkedAt: report.checkedAt,
    requestedLimit: report.requestedLimit,
    evaluatedCases: report.evaluatedCases,
    seededCases: report.seededCases,
    persistedTraces: report.persistedTraces,
    metrics: report.metrics,
  }, null, 2));

  if (report.samples.length > 0) {
    console.table(report.samples.map((sample) => ({
      caseId: sample.caseId,
      translationId: sample.translationId,
      hit: sample.hit,
      selectedKinds: sample.selectedKinds.join(','),
      warnings: sample.warnings.join(','),
      expectedPreview: sample.expectedPreview,
      bestEvidencePreview: sample.bestEvidencePreview,
    })));
  }
}

main().catch((error) => {
  console.error('[rag-quality] Failed.', error);
  process.exit(1);
});
