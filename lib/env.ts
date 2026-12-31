import { z } from 'zod';
import { ADMIN_SESSION_SECRET_MIN_LENGTH } from './admin-session';

/**
 * Zod schema for all environment variables.
 * Validates types and provides sensible defaults at startup.
 */
export const envSchema = z.object({
  // Database
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),

  // Redis
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),

  // Ollama
  OLLAMA_BASE_URL: z.string().default('http://localhost:11434'),
  OLLAMA_FALLBACK_BASE_URLS: z.string().default('http://127.0.0.1:11434,http://localhost:11434,http://host.docker.internal:11434'),
  AI_CHAT_PROVIDER_ORDER: z.string().default('ollama'),
  // Local models are opt-in: an empty name turns the AI feature off and model calls fail with a clear error.
  OLLAMA_CHAT_MODEL: z.string().default(''),
  EVALUATION_CHAT_MODEL: z.string().default(''),
  TRANSLATION_DRAFT_MODEL: z.string().default(''),
  TRANSLATION_DRAFT_PROFILE: z.enum(['auto', 'default', 'translategemma']).default('default'),
  TRANSLATION_MASK_PROTECTED_SYNTAX: z.enum(['0', '1']).default('0'),
  OPENMODEL_API_KEY: z.string().default(''),
  OPENMODEL_BASE_URL: z.string().default('https://api.openmodel.ai/v1'),
  OPENMODEL_CHAT_MODEL: z.string().default('deepseek-v4-flash'),
  OPENMODEL_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(120_000),
  OPENMODEL_CHAT_MAX_CONCURRENT: z.coerce.number().int().min(1).max(10).default(1),
  OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(10).default(9),
  OPENMODEL_CHAT_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(600_000),
  NINEROUTER_API_KEY: z.string().default(''),
  NINEROUTER_BASE_URL: z.string().default('http://localhost:20128/v1'),
  NINEROUTER_CHAT_MODEL: z.string().default('Cloud-Free'),
  NINEROUTER_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(120_000),
  NINEROUTER_CHAT_MAX_CONCURRENT: z.coerce.number().int().min(1).max(10).default(2),
  NINEROUTER_CHAT_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(120).default(30),
  NINEROUTER_CHAT_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(600_000),
  OLLAMA_RERANK_MODEL: z.string().default(''),
  OLLAMA_EMBED_MODEL: z.string().default(''),
  OLLAMA_EMBED_KEEP_ALIVE: z.string().default('30m'),
  OLLAMA_UNLOAD_EMBED_BEFORE_CHAT: z.enum(['0', '1']).default('1'),
  OLLAMA_MODEL_UNLOAD_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(10_000),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(5000).default(120_000),
  OLLAMA_CHAT_MAX_CONCURRENT: z.coerce.number().int().min(1).max(10).default(1),
  OLLAMA_CHAT_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(600_000),
  OLLAMA_RAG_MAX_CONCURRENT: z.coerce.number().int().min(1).max(10).default(1),
  OLLAMA_RAG_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(600_000),
  AI_JOB_OLLAMA_CHAT_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(0).default(12 * 60 * 60 * 1000),
  AI_JOB_LLM_TIMEOUT_MS: z.coerce.number().int().min(15_000).default(12 * 60 * 60 * 1000),
  BATCH_TRANSLATE_CHUNK_SIZE: z.coerce.number().int().min(1).max(50).default(3),
  BATCH_TRANSLATE_CONTEXT_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  BATCH_TRANSLATE_FALLBACK_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
  BATCH_TRANSLATE_LLM_TIMEOUT_MS: z.coerce.number().int().min(60_000).default(600_000),
  BATCH_TRANSLATE_BATCH_RETRY_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(1),
  BATCH_TRANSLATE_FALLBACK_ROW_TIMEOUT_MS: z.coerce.number().int().min(60_000).default(600_000),
  OLLAMA_HEALTH_TIMEOUT_MS: z.coerce.number().int().min(1000).default(5_000),
  OLLAMA_WARMUP_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(60_000),
  OLLAMA_EMBED_SMOKE_TIMEOUT_MS: z.coerce.number().int().min(5000).default(30_000),
  OLLAMA_BUSY_HEALTH_MODE: z.enum(['warn', 'strict']).default('warn'),
  DICTIONARY_REFERENCE_VECTOR_LOCALES: z.string().default('English'),
  DICTIONARY_REFERENCE_EMBED_TIMEOUT_MS: z.coerce.number().int().min(5000).default(30_000),
  DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(25),
  DICTIONARY_REFERENCE_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(3).default(1),
  DICTIONARY_REFERENCE_JOB_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(1),
  DICTIONARY_REFERENCE_JOB_LOCK_DURATION_MS: z.coerce.number().int().min(30_000).default(180_000),
  DICTIONARY_REFERENCE_STALLED_INTERVAL_MS: z.coerce.number().int().min(30_000).default(60_000),
  DICTIONARY_REFERENCE_WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(5_000).default(15_000),
  DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS: z.coerce.number().int().min(30_000).default(90_000),
  DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD: z.enum(['0', '1']).default('0'),
  DICTIONARY_REFERENCE_AUTO_INDEX_MAX_JOBS_PER_CHUNK: z.coerce.number().int().min(0).max(500).default(50),

  // AI Evaluation
  AI_CONFIDENCE_THRESHOLD: z.coerce.number().int().min(1).max(10).default(7),
  AUTO_APPROVE_THRESHOLD: z.coerce.number().int().min(1).max(10).default(8),
  AUTO_APPROVE_MIN_SCORE_PERCENT: z.coerce.number().int().min(1).max(100).default(95),
  EVALUATION_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(5),
  EVALUATION_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
  EVALUATION_QUALITY_CONCURRENCY: z.coerce.number().int().min(0).max(10).default(0),
  EVALUATION_DEEP_CONCURRENCY: z.coerce.number().int().min(0).max(10).default(0),
  EVALUATION_LLM_TIMEOUT_MS: z.coerce.number().int().min(15_000).default(12 * 60 * 60 * 1000),
  EVALUATION_DEFAULT_MODE: z.enum(['quality', 'balanced', 'latency', 'deep']).default('quality'),
  EVALUATION_QUALITY_ROW_TIMEOUT_MS: z.coerce.number().int().min(30_000).default(180_000),
  EVALUATION_QUALITY_LONG_ROW_MIN_LENGTH: z.coerce.number().int().min(500).default(2_500),
  EVALUATION_QUALITY_MAX_LLM_OPTIONS: z.coerce.number().int().min(1).max(12).default(2),
  EVALUATION_DEEP_ROW_TIMEOUT_MS: z.coerce.number().int().min(60_000).default(600_000),
  EVALUATION_DEEP_MAX_LLM_OPTIONS: z.coerce.number().int().min(1).max(12).default(5),
  EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH: z.coerce.number().int().min(100).default(700),
  EVALUATION_LONG_ROW_MIN_LENGTH: z.coerce.number().int().min(100).default(700),
  EVALUATION_LONG_ROW_LLM_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(15_000),
  EVALUATION_APPROVED_MEMORY_CIRCUIT_THRESHOLD: z.coerce.number().int().min(1).default(2),
  EVALUATION_STALE_ACTIVE_MS: z.coerce.number().int().min(30_000).default(180_000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(2),
  // run-worker.ts parses these two itself, so any string passes here.
  PROCESS_QUEUES: z.string().default('all'),
  ALLOW_LOCAL_DICTIONARY_WORKER: z.string().default('0'),
  RAG_SOURCE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(8_000),
  RAG_TRACE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  RAG_TRUST_MIN_MEMORY_ROWS: z.coerce.number().int().nonnegative().default(50),
  RAG_TRUST_MIN_EVAL_CASES: z.coerce.number().int().nonnegative().default(50),
  RAG_TRUST_MIN_RECALL_AT_SELECTED: z.coerce.number().min(0).max(1).default(0.6),
  RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE: z.coerce.number().min(0).max(1).default(0.6),
  RAG_TRUST_MAX_WARNING_RATE: z.coerce.number().min(0).max(1).default(0.5),

  // App
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ADMIN_PASSWORD: z.string().min(1, 'ADMIN_PASSWORD is required for the dashboard'),
  ADMIN_SESSION_SECRET: z
    .string()
    .min(ADMIN_SESSION_SECRET_MIN_LENGTH, `ADMIN_SESSION_SECRET must have at least ${ADMIN_SESSION_SECRET_MIN_LENGTH} characters`),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parse and validate environment variables.
 * Throws a formatted error listing all invalid fields at once.
 */
function validateEnv(): Env {
  // Bypass validation during Next.js build time
  if (process.env.SKIP_ENV_VALIDATION === '1' || process.env.npm_lifecycle_event === 'build') {
    return process.env as unknown as Env;
  }

  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  x ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    throw new Error(
      `\nInvalid environment variables:\n${formatted}\n\n` +
        'See .env.example for reference.\n'
    );
  }

  return result.data;
}

export const env = validateEnv();
