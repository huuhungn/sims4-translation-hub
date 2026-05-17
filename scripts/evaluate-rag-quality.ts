import { loadLocalEnvFile } from '../lib/load-local-env';

type CalibrationCase = {
  caseId: string;
  source: string;
  candidate: string;
  expectedMin?: number;
  expectedMax?: number;
  glossaryMatches?: Array<{ englishTerm: string; vietnameseTerm: string }>;
  expectedRiskFlag?: string;
};

function readNumberArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function buildPerfectDraft() {
  return {
    score: 100,
    rubric: {
      meaningAccuracy: 100,
      vietnameseNaturalness: 100,
      terminologyConsistency: 100,
      simsTone: 100,
      formatIntegrity: 100,
      contextFit: 100,
    },
    reasoning: 'Calibration baseline score.',
  };
}

async function runScoreCalibration() {
  const { finalizeCandidateEvaluation } = await import('../services/evaluation.service');
  const cases: CalibrationCase[] = [
    {
      caseId: 'hot-sauce-best',
      source: 'Hot Sauce',
      candidate: 'Tương Ớt',
      expectedMin: 95,
    },
    {
      caseId: 'hot-sauce-literal',
      source: 'Hot Sauce',
      candidate: 'Sốt nóng',
      expectedMax: 35,
      expectedRiskFlag: 'literal_mistranslation',
    },
    {
      caseId: 'roof-preserve-separator',
      source: 'Roof - Flat Round',
      candidate: 'Mái Nhà - Phẳng Tròn',
      expectedMin: 95,
    },
    {
      caseId: 'roof-missing-separator',
      source: 'Roof - Flat Round',
      candidate: 'Mái Nhà Phẳng Tròn',
      expectedMax: 65,
      expectedRiskFlag: 'format_mismatch',
    },
    {
      caseId: 'title-case-label',
      source: 'Invalid Diagonal Intersection.',
      candidate: 'Giao Điểm Đường Chéo Không Hợp Lệ.',
      expectedMin: 95,
    },
    {
      caseId: 'proper-noun-preserve',
      source: 'Kevin',
      candidate: 'Kevin',
      expectedMin: 90,
    },
    {
      caseId: 'glossary-same-as-source',
      source: '4-6 Sims',
      candidate: '4-6 Sims',
      expectedMin: 90,
      glossaryMatches: [{ englishTerm: 'Sims', vietnameseTerm: 'Sims' }],
    },
    {
      caseId: 'generic-source-copy',
      source: 'Earn §10,000',
      candidate: 'Earn §10,000',
      expectedMax: 20,
      expectedRiskFlag: 'source_copy',
    },
    {
      caseId: 'missing-linebreak',
      source: 'First\\n\\nSecond',
      candidate: 'Thứ Nhất Thứ Hai',
      expectedMax: 65,
      expectedRiskFlag: 'format_mismatch',
    },
  ];

  const rows = cases.map((item) => {
    const result = finalizeCandidateEvaluation(item.source, item.candidate, buildPerfectDraft(), {
      glossaryMatches: item.glossaryMatches,
    });
    const passedMin = item.expectedMin === undefined || result.scorePercent >= item.expectedMin;
    const passedMax = item.expectedMax === undefined || result.scorePercent <= item.expectedMax;
    const passedRisk =
      item.expectedRiskFlag === undefined || result.riskFlags.includes(item.expectedRiskFlag as never);
    return {
      caseId: item.caseId,
      score: result.scorePercent,
      verdict: result.qualityVerdict,
      risks: result.riskFlags.join(','),
      format: result.formatStatus,
      passed: passedMin && passedMax && passedRisk,
    };
  });

  console.log('[rag-quality] Completed scoring calibration dry-run.');
  console.table(rows);
  const failed = rows.filter((row) => !row.passed);
  if (failed.length > 0) {
    throw new Error(`Scoring calibration failed for ${failed.map((row) => row.caseId).join(', ')}`);
  }
}

async function main() {
  loadLocalEnvFile();
  const limit = Math.min(readNumberArg('limit', 50), 200);
  const persist = process.argv.includes('--persist');
  const ragOnly = process.argv.includes('--rag-only');
  const skipCalibration = process.argv.includes('--skip-calibration') || ragOnly;
  const { runRagQualityEvaluation } = await import('../services/rag-retrieval.service');
  const report = await runRagQualityEvaluation({ limit, persist });
  if (!skipCalibration) {
    await runScoreCalibration();
  }

  console.log(`[rag-quality] Completed bounded retrieval evaluation${ragOnly ? ' (RAG-only benchmark mode)' : ''}.`);
  console.log(JSON.stringify({
    retrievalVersion: report.retrievalVersion,
    checkedAt: report.checkedAt,
    requestedLimit: report.requestedLimit,
    evaluatedCases: report.evaluatedCases,
    seededCases: report.seededCases,
    persistedTraces: report.persistedTraces,
    metrics: report.metrics,
  }, null, 2));

  const sourceLatencyP50 = report.metrics.sourceLatencyP50Ms ?? {};
  const sourceLatencyP95 = report.metrics.sourceLatencyP95Ms ?? {};
  const latencyRows = Object.keys({
    ...sourceLatencyP50,
    ...sourceLatencyP95,
  }).map((source) => ({
    source,
    p50Ms: sourceLatencyP50[source] ?? 0,
    p95Ms: sourceLatencyP95[source] ?? 0,
  }));
  if (latencyRows.length > 0) {
    console.table(latencyRows);
  }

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
