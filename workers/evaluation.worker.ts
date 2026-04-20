import { Worker, Job } from 'bullmq';
import { redisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import { evaluateTranslationOptions } from '@/services/evaluation.service';
import { getTranslationGroup } from '@/services/translation.service';
import { env } from '@/lib/env';

/**
 * Worker that processes AI Evaluation jobs in the background.
 * Uses strict concurrency limits to prevent the local Ollama instance 
 * from being overwhelmed by simultaneous inference requests.
 */
export const evaluationWorker = new Worker<EvaluationJobData>(
  EVALUATION_QUEUE_NAME,
  async (job: Job<EvaluationJobData>) => {
    const { instanceId } = job.data;
    
    console.log(`[Worker] Processing job ${job.id} for instance ${job.data.instanceId}...`);

    // Fetch the translation group payload
    const group = await getTranslationGroup(instanceId);
    
    if (!group || group.vietnameseOptions.length === 0) {
      console.log(`[Worker] Job ${job.id}: No pending options found for ${instanceId}. Skipping.`);
      return { skipped: true, reason: 'No pending options' };
    }

    // Execute the heavy LLM evaluation
    const result = await evaluateTranslationOptions(
      group.instanceId,
      group.englishText,
      group.vietnameseOptions
    );

    return result;
  },
  {
    connection: redisConnection,
    // Critical: limits the number of parallel LLM inferences
    concurrency: Number(process.env.WORKER_CONCURRENCY) || 5,
  }
);

// --- Event Listeners for logging and monitoring ---

evaluationWorker.on('completed', (job, returnvalue) => {
  console.log(`[Worker] Job ${job.id} completed successfully!`);
});

evaluationWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed (e.g. Ollama timeout or DB error). Reason:`, err.message);
});

console.log(`[Worker] Registered evaluation worker on queue: ${EVALUATION_QUEUE_NAME} (Concurrency: ${Number(process.env.WORKER_CONCURRENCY) || 5})`);
