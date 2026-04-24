import type { Job, Worker } from 'bullmq';
import { loadLocalEnvFile } from './lib/load-local-env';

type UnknownJob = Job<unknown, unknown, string>;
type ProcessQueue = 'eval' | 'semantic' | 'batch';

const ALL_PROCESS_QUEUES: ProcessQueue[] = ['eval', 'semantic', 'batch'];

function formatDurationMs(startedAt: number): string {
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  return `${(elapsedMs / 1000).toFixed(1)}s`;
}

function describeJob(workerLabel: string, job: UnknownJob): string {
  const payload =
    job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;

  if (workerLabel === 'AI Eval Worker' && payload) {
    return `translation=${String(payload.translationId ?? 'unknown')}`;
  }

  if (workerLabel === 'Semantic Index Worker' && payload) {
    return `translation=${String(payload.translationId ?? 'unknown')} action=${String(payload.action ?? 'unknown')}`;
  }

  if (workerLabel === 'Batch Translate Worker' && payload) {
    const translationIds = Array.isArray(payload.translationIds)
      ? payload.translationIds.map((value) => String(value)).join(',')
      : 'unknown';
    return `translations=${translationIds}`;
  }

  return JSON.stringify(job.data);
}

function summarizeResult(result: unknown): string {
  if (!result || typeof result !== 'object') {
    return 'done';
  }

  const payload = result as Record<string, unknown>;

  if (typeof payload.fetched === 'number') {
    return `fetched ${payload.fetched} strings`;
  }

  if (payload.skipped === true && typeof payload.reason === 'string') {
    return `skipped (${payload.reason})`;
  }

  if (typeof payload.action === 'string') {
    return `action=${payload.action}`;
  }

  if (typeof payload.bestScore === 'number') {
    return `score=${payload.bestScore}`;
  }

  return 'done';
}

function attachWorkerLogging<T>(workerLabel: string, worker: Worker<T, unknown, string>): void {
  const startedByJobId = new Map<string, number>();

  worker.on('active', (job) => {
    startedByJobId.set(job.id ?? String(job.name), Date.now());
    console.log(`[${workerLabel}] Job ${job.id} active: ${describeJob(workerLabel, job)}.`);
  });

  worker.on('completed', (job, result) => {
    const startedAt = startedByJobId.get(job.id ?? String(job.name)) ?? Date.now();
    startedByJobId.delete(job.id ?? String(job.name));
    console.log(
      `[${workerLabel}] Job ${job.id} completed: ${summarizeResult(result)} in ${formatDurationMs(startedAt)}.`
    );
  });

  worker.on('failed', (job, err) => {
    const jobKey = job?.id ?? (job ? String(job.name) : 'unknown');
    const startedAt = startedByJobId.get(jobKey) ?? Date.now();
    startedByJobId.delete(jobKey);
    const context = job ? describeJob(workerLabel, job) : 'unknown job context';
    console.error(
      `[${workerLabel}] Job ${job?.id ?? 'unknown'} failed: ${context}. ${err.message} (${formatDurationMs(startedAt)}).`
    );
  });

  worker.on('error', (err) => {
    console.error(`[${workerLabel}] Worker error:`, err);
  });
}

function parseProcessQueues(rawValue: string | undefined): {
  requested: string;
  activeQueues: ProcessQueue[];
  unknownQueues: string[];
} {
  const normalized = rawValue?.trim().toLowerCase();

  if (!normalized || normalized === 'all') {
    return {
      requested: rawValue?.trim() || 'all',
      activeQueues: [...ALL_PROCESS_QUEUES],
      unknownQueues: [],
    };
  }

  const tokens = normalized
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const activeQueueSet = new Set<ProcessQueue>();
  const unknownQueues: string[] = [];

  for (const token of tokens) {
    if (ALL_PROCESS_QUEUES.includes(token as ProcessQueue)) {
      activeQueueSet.add(token as ProcessQueue);
      continue;
    }

    unknownQueues.push(token);
  }

  const activeQueues = ALL_PROCESS_QUEUES.filter((queue) => activeQueueSet.has(queue));

  if (activeQueues.length === 0) {
    throw new Error(
      `PROCESS_QUEUES="${rawValue}" did not include any supported queue selectors. Use one of: ${ALL_PROCESS_QUEUES.join(', ')} or "all".`
    );
  }

  return {
    requested: rawValue ?? '',
    activeQueues,
    unknownQueues,
  };
}

async function main() {
  loadLocalEnvFile();

  console.log('Starting BullMQ background worker standalone process...');
  const queueSelection = parseProcessQueues(process.env.PROCESS_QUEUES);
  const skippedQueues = ALL_PROCESS_QUEUES.filter(
    (queue) => !queueSelection.activeQueues.includes(queue)
  );

  console.log(`[Worker Bootstrap] PROCESS_QUEUES=${queueSelection.requested}`);
  console.log(
    `[Worker Bootstrap] Active queues: ${queueSelection.activeQueues.join(', ')}`
  );
  console.log(
    `[Worker Bootstrap] Skipped queues: ${skippedQueues.length > 0 ? skippedQueues.join(', ') : 'none'}`
  );

  if (queueSelection.unknownQueues.length > 0) {
    console.warn(
      `[Worker Bootstrap] Ignoring unknown queue selectors: ${queueSelection.unknownQueues.join(', ')}`
    );
  }

  const startedWorkers: Array<{
    label: string;
    worker: Worker<unknown, unknown, string>;
  }> = [];

  if (queueSelection.activeQueues.includes('eval')) {
    const { evaluationWorker } = await import('./workers/evaluation.worker');
    attachWorkerLogging('AI Eval Worker', evaluationWorker);
    startedWorkers.push({
      label: 'AI evaluation',
      worker: evaluationWorker as Worker<unknown, unknown, string>,
    });
    console.log('[Worker Bootstrap] Registered AI evaluation worker.');
  }

  if (queueSelection.activeQueues.includes('semantic')) {
    const { semanticIndexWorker } = await import('./workers/semantic-index.worker');
    attachWorkerLogging('Semantic Index Worker', semanticIndexWorker);
    startedWorkers.push({
      label: 'semantic index',
      worker: semanticIndexWorker as Worker<unknown, unknown, string>,
    });
    console.log('[Worker Bootstrap] Registered semantic index worker.');
  }

  if (queueSelection.activeQueues.includes('batch')) {
    const { batchTranslateWorker } = await import('./workers/batch-translate.worker');
    attachWorkerLogging('Batch Translate Worker', batchTranslateWorker);
    startedWorkers.push({
      label: 'batch translate',
      worker: batchTranslateWorker as Worker<unknown, unknown, string>,
    });
    console.log('[Worker Bootstrap] Registered batch translate worker.');
  }

  const gracefulShutdown = async () => {
    console.log('Shutting down worker...');
    await Promise.all(
      startedWorkers.map(({ worker }) => worker.close())
    );

    process.exit(0);
  };

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

main().catch((error) => {
  console.error('[Worker Bootstrap] Failed to start.', error);
  process.exit(1);
});
