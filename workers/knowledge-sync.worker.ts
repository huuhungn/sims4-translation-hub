import { spawn } from 'node:child_process';
import { Job, Worker } from 'bullmq';
import {
  getRedisConnection,
  KNOWLEDGE_SYNC_QUEUE_NAME,
  type KnowledgeSyncJobData,
} from '@/lib/queue';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import { env } from '@/lib/env';
import {
  clearCompletedKnowledgePendingVectorRefresh,
  getGameKnowledgeStats,
  processEmbeddingBatch,
} from '@/services/game-knowledge.service';

const DEFAULT_WIKI_DUMP_PATH = 'Sims4_XML/ALL XML/sims_pages_current.xml';
const DEFAULT_XML_ROOT = 'Sims4_XML/ALL XML';
const DEFAULT_STBL_PATH = 'Sims4_XML/ALL XML/Reference - All Strings.txt';

type ScriptProgressContext = {
  job: Job<KnowledgeSyncJobData>;
  stage: string;
  action: KnowledgeSyncJobData['action'];
  extra?: Record<string, unknown>;
};

function getScriptLogLines(chunk: unknown): string[] {
  return String(chunk)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function runTsxScript(scriptPath: string, args: string[], progress?: ScriptProgressContext): Promise<void> {
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  return new Promise((resolve, reject) => {
    const child = spawn(npxBin, ['tsx', scriptPath, ...args], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', (chunk) => {
      process.stdout.write(`[KnowledgeSync] ${String(chunk)}`);
      if (!progress) return;
      for (const line of getScriptLogLines(chunk)) {
        void progress.job.updateProgress({
          stage: progress.stage,
          action: progress.action,
          ...(progress.extra ?? {}),
          scriptPath,
          lastLog: line,
          lastLogAt: new Date().toISOString(),
        });
      }
    });
    child.stderr.on('data', (chunk) => {
      process.stderr.write(`[KnowledgeSync] ${String(chunk)}`);
      if (!progress) return;
      for (const line of getScriptLogLines(chunk)) {
        void progress.job.updateProgress({
          stage: progress.stage,
          action: progress.action,
          ...(progress.extra ?? {}),
          scriptPath,
          lastLog: line,
          lastLogAt: new Date().toISOString(),
          stream: 'stderr',
        });
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${scriptPath} exited with code ${code}`));
      }
    });
  });
}

async function embedPendingRows(job: Job<KnowledgeSyncJobData>, batchSize: number, jobId: string) {
  let processed = 0;
  let failed = 0;
  const failedIds = new Set<number>();
  const batchPlan = buildAdaptiveBatchPlan(batchSize);
  let batchPlanIndex = 0;
  let currentBatchSize = batchPlan[batchPlanIndex] ?? batchSize;
  let timeoutCount = 0;
  let lastFallbackReason = '';
  const embedStartedAt = Date.now();

  const buildEmbeddingProgress = (statsBefore: Awaited<ReturnType<typeof getGameKnowledgeStats>>) => {
    const remaining = Math.max(0, statsBefore.unembedded - failedIds.size);
    const elapsedMinutes = Math.max(1 / 60, (Date.now() - embedStartedAt) / 60000);
    const rowsPerMinute = processed > 0 ? processed / elapsedMinutes : 0;

    return {
      stage: 'embedding_changed_missing',
      processed,
      failed,
      remaining,
      total: statsBefore.total,
      skippedThisRun: failedIds.size,
      currentBatchSize,
      batchStrategy: 'adaptive',
      timeoutCount,
      lastFallbackReason,
      rowsPerMinute: Number(rowsPerMinute.toFixed(2)),
      etaSeconds: rowsPerMinute > 0 ? Math.ceil((remaining / rowsPerMinute) * 60) : 0,
    };
  };

  for (;;) {
    await assertJobNotCancelled(KNOWLEDGE_SYNC_QUEUE_NAME, jobId);
    const statsBefore = await getGameKnowledgeStats();
    const progress = buildEmbeddingProgress(statsBefore);
    await job.updateProgress(progress);

    if (progress.remaining <= 0) {
      break;
    }

    const batch = await processEmbeddingBatch(currentBatchSize, {
      excludeIds: [...failedIds],
      perRowFallback: currentBatchSize <= 10,
    });

    if (batch.batchErrorCode) {
      const nextBatchSize = batchPlan[batchPlanIndex + 1];
      if (nextBatchSize) {
        batchPlanIndex++;
        const previousBatchSize = currentBatchSize;
        currentBatchSize = nextBatchSize;
        if (batch.batchErrorCode === 'ollama_timeout') {
          timeoutCount++;
        }
        lastFallbackReason = `Batch size ${previousBatchSize} ${batch.batchErrorCode === 'ollama_timeout' ? 'timed out' : 'failed'}; reduced to ${currentBatchSize}.`;
        await job.updateProgress({
          ...buildEmbeddingProgress(statsBefore),
          currentBatchSize,
          lastFallbackReason,
          batchErrorMessage: batch.batchErrorMessage ?? '',
        });
        continue;
      }
    }

    processed += batch.processed;
    failed += batch.failed;
    for (const failedId of batch.failedIds) {
      failedIds.add(failedId);
    }

    if (batch.processed === 0) {
      break;
    }
  }

  return {
    processed,
    failed,
    batchStrategy: 'adaptive',
    currentBatchSize,
    timeoutCount,
    lastFallbackReason,
  };
}

function buildAdaptiveBatchPlan(requestedBatchSize: number): number[] {
  const requested = Math.max(1, Math.min(100, Math.floor(requestedBatchSize)));
  return [...new Set([requested, 20, 10].filter((value) => value <= requested))]
    .sort((a, b) => b - a);
}

export const knowledgeSyncWorker = new Worker<KnowledgeSyncJobData>(
  KNOWLEDGE_SYNC_QUEUE_NAME,
  async (job: Job<KnowledgeSyncJobData>) => {
    const jobId = String(job.id ?? '');
    const action = job.data.action;
    const batchSize = Math.max(1, Math.min(100, job.data.batchSize ?? 10));
    const wikiDumpPath = job.data.wikiDumpPath?.trim() || DEFAULT_WIKI_DUMP_PATH;
    const wikiSince = job.data.wikiSince?.trim();
    const wikiLimit = job.data.wikiLimit;
    const wikiNamespaceScope = job.data.wikiNamespaceScope === 'fanon' ? 'fanon' : 'main';
    const xmlRoot = job.data.xmlRoot?.trim() || DEFAULT_XML_ROOT;
    const stblPath = job.data.stblPath?.trim() || DEFAULT_STBL_PATH;

    try {
      await assertJobNotCancelled(KNOWLEDGE_SYNC_QUEUE_NAME, jobId);
      await job.updateProgress({ stage: 'starting', action, wikiDumpPath, xmlRoot });

      if (action === 'dry_run' || action === 'upsert_all' || action === 'upsert_and_embed') {
        const dryRunArg = action === 'dry_run' ? ['--dry-run'] : [];

        await job.updateProgress({ stage: 'parsing_wiki', action, wikiDumpPath });
        await runTsxScript(
          'scripts/etl/parse-wiki-dump.ts',
          ['--dump', wikiDumpPath, ...dryRunArg],
          { job, stage: 'parsing_wiki', action, extra: { wikiDumpPath } }
        );

        await assertJobNotCancelled(KNOWLEDGE_SYNC_QUEUE_NAME, jobId);
        await job.updateProgress({ stage: 'parsing_tuning', action, xmlRoot, stblPath });
        await runTsxScript(
          'scripts/etl/parse-tuning-xmls.ts',
          ['--root', xmlRoot, '--stbl', stblPath, ...dryRunArg],
          { job, stage: 'parsing_tuning', action, extra: { xmlRoot, stblPath } }
        );
      }

      if (action === 'sync_wiki_delta' || action === 'sync_wiki_full' || action === 'sync_wiki_delta_and_embed') {
        const syncArgs = ['--mode', action === 'sync_wiki_full' ? 'full' : 'delta'];
        syncArgs.push('--scope', wikiNamespaceScope);
        if (action !== 'sync_wiki_full' && wikiSince) {
          syncArgs.push('--since', wikiSince);
        }
        if (wikiLimit && wikiLimit > 0) {
          syncArgs.push('--limit', String(wikiLimit));
        }

        await job.updateProgress({
          stage: 'syncing_wiki_api',
          action,
          mode: action === 'sync_wiki_full' ? 'full' : 'delta',
          wikiSince,
          wikiLimit,
          wikiNamespaceScope,
        });
        await runTsxScript(
          'scripts/etl/sync-sims-fandom-api.ts',
          syncArgs,
          {
            job,
            stage: 'syncing_wiki_api',
            action,
            extra: {
              mode: action === 'sync_wiki_full' ? 'full' : 'delta',
              wikiSince,
              wikiLimit,
              wikiNamespaceScope,
            },
          }
        );
      }

      let embedResult = { processed: 0, failed: 0 };
      if (action === 'embed_changed' || action === 'upsert_and_embed' || action === 'sync_wiki_delta_and_embed') {
        embedResult = await embedPendingRows(job, batchSize, jobId);
      }

      const stats = await getGameKnowledgeStats();
      const pendingVectorRefreshCleared = action === 'embed_changed' ||
        action === 'upsert_and_embed' ||
        action === 'sync_wiki_delta_and_embed'
          ? await clearCompletedKnowledgePendingVectorRefresh(stats)
          : { wikiRunsCleared: 0, tuningRunsCleared: 0 };
      await clearJobCancellation(KNOWLEDGE_SYNC_QUEUE_NAME, jobId);
      await job.updateProgress({ stage: 'completed', action, stats, embedResult, pendingVectorRefreshCleared });
      return { action, stats, embedResult, pendingVectorRefreshCleared };
    } catch (error) {
      if (isJobCancellationError(error)) {
        job.discard();
        await clearJobCancellation(KNOWLEDGE_SYNC_QUEUE_NAME, jobId);
      }

      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: Math.max(1, env.WORKER_CONCURRENCY),
  }
);

knowledgeSyncWorker.on('completed', (job) => {
  console.log(`[KnowledgeSync] Job ${job.id} completed successfully.`);
});

knowledgeSyncWorker.on('failed', (job, err) => {
  console.error(`[KnowledgeSync] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(`[KnowledgeSync] Registered worker on queue: ${KNOWLEDGE_SYNC_QUEUE_NAME}`);
