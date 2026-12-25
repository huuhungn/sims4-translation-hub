import { env } from '@/lib/env';
import { EVALUATION_QUEUE_NAME, getRedisConnection } from '@/lib/queue';
import {
  createRagSourceCircuitBreaker,
  type RagSourceCircuitBreaker,
  type RagSourceCircuitSnapshot,
} from '@/services/rag-retrieval.service';

const EVALUATION_RAG_CIRCUIT_THRESHOLDS = {
  approved_memory: env.EVALUATION_APPROVED_MEMORY_CIRCUIT_THRESHOLD,
  dictionary_vector_lexical: 3,
  cross_encoder_rerank: 2,
} as const;
const EVALUATION_RUN_CIRCUIT_TTL_SECONDS = 12 * 60 * 60;

export function createEvaluationRagSourceCircuitBreaker(initialSnapshot?: Partial<RagSourceCircuitSnapshot> | null): RagSourceCircuitBreaker {
  return createRagSourceCircuitBreaker({
    thresholds: EVALUATION_RAG_CIRCUIT_THRESHOLDS,
    initialSnapshot: initialSnapshot ?? undefined,
  });
}

export function normalizeRunCircuitKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 120);
}

function getRunCircuitRedisKey(runCircuitKey: string): string {
  return `${EVALUATION_QUEUE_NAME}:run-circuit:${runCircuitKey}`;
}

function isRagCircuitSnapshot(value: unknown): value is Partial<RagSourceCircuitSnapshot> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<RagSourceCircuitSnapshot>;
  return Boolean(record.timeoutCounts || record.openSources || record.lastWarnings);
}

export async function loadRunCircuitSnapshot(runCircuitKey: string | null): Promise<Partial<RagSourceCircuitSnapshot> | null> {
  if (!runCircuitKey) return null;
  try {
    const raw = await getRedisConnection().get(getRunCircuitRedisKey(runCircuitKey));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRagCircuitSnapshot(parsed) ? parsed : null;
  } catch (error) {
    console.warn(`[Worker] Failed to load evaluation run circuit '${runCircuitKey}'.`, error);
    return null;
  }
}

export async function persistRunCircuitSnapshot(
  runCircuitKey: string | null,
  sourceCircuitBreaker: RagSourceCircuitBreaker
): Promise<RagSourceCircuitSnapshot> {
  const snapshot = sourceCircuitBreaker.snapshot();
  if (!runCircuitKey) return snapshot;
  try {
    await getRedisConnection().set(
      getRunCircuitRedisKey(runCircuitKey),
      JSON.stringify(snapshot),
      'EX',
      EVALUATION_RUN_CIRCUIT_TTL_SECONDS
    );
  } catch (error) {
    console.warn(`[Worker] Failed to persist evaluation run circuit '${runCircuitKey}'.`, error);
  }
  return snapshot;
}
