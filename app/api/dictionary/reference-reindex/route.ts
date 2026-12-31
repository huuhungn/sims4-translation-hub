import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import {
  buildDictionaryReferenceMissingDiagnostics,
  getDictionaryReferenceMissingDiagnosticsSamples,
  getDictionaryReferenceIndexOperationalStatus,
  getDictionaryReferenceIndexStatus,
  scheduleDictionaryReferenceReindexAll,
} from '@/services/dictionary-reference-memory.service';
import { listOpsJobs } from '@/services/ops.service';
import {
  assertDictionaryReferenceReindexPreflight,
  getRagHealthReport,
} from '@/services/rag-health.service';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

const reindexSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  mode: z.enum(['new', 'resume', 'stale']).optional().default('new'),
  runId: z.string().trim().min(1).optional(),
});

function serializeQueuedJob(job: unknown) {
  if (!job || typeof job !== 'object') {
    return null;
  }

  const record = job as {
    id?: string | number | null;
    name?: string;
    data?: unknown;
    opts?: unknown;
  };

  return {
    id: record.id === undefined || record.id === null ? null : String(record.id),
    name: record.name ?? 'dictionary-reference-index',
    data: record.data ?? null,
    opts: record.opts ?? null,
  };
}

export async function GET() {
  try {
    const [status, queueStatus, preflight, operationalStatus] = await Promise.all([
      getDictionaryReferenceIndexStatus(),
      listOpsJobs({ kind: 'dictionary_reference_index', limit: 20 }),
      getRagHealthReport(),
      getDictionaryReferenceIndexOperationalStatus(),
    ]);

    const dictionaryQueueHealth = queueStatus.queueHealth as typeof queueStatus.queueHealth & { delayed?: number };
    const queueHasActiveWork =
      dictionaryQueueHealth.active + dictionaryQueueHealth.waiting + (dictionaryQueueHealth.delayed ?? 0) > 0;
    const missingDiagnostics = buildDictionaryReferenceMissingDiagnostics({
      status,
      operationalStatus,
      queueHasActiveWork,
    });
    missingDiagnostics.samples = await getDictionaryReferenceMissingDiagnosticsSamples(5);

    return ok({
      ...status,
      queueStatus,
      preflight,
      operationalStatus,
      currentRun: operationalStatus.currentRun,
      latestRun: operationalStatus.latestRun,
      resumableRun: operationalStatus.resumableRun,
      effectiveProgress: operationalStatus.effectiveProgress,
      missingDiagnostics,
      failureBreakdown: operationalStatus.failureSummary.byErrorCode,
      failureSummary: operationalStatus.failureSummary,
      resetAvailability: operationalStatus.resetAvailability,
      activeBatch: queueStatus.jobs.find((job) => job.status === 'active') ?? null,
    });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, reindexSchema);
    const preflight = await assertDictionaryReferenceReindexPreflight();
    const scheduled = await scheduleDictionaryReferenceReindexAll({
      limit: body.limit,
      mode: body.mode,
      runId: body.runId,
    });
    const [status, queueStatus, operationalStatus] = await Promise.all([
      getDictionaryReferenceIndexStatus(),
      listOpsJobs({ kind: 'dictionary_reference_index', limit: 20 }),
      getDictionaryReferenceIndexOperationalStatus(),
    ]);

    return ok({
      queued: true,
      queue: 'dictionary-reference-index',
      job: serializeQueuedJob(scheduled.job),
      run: scheduled.run,
      batchLimit: body.limit ?? env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE,
      preflight,
      status: {
        ...status,
        queueStatus,
        operationalStatus,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
