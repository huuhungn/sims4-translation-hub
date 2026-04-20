import { z } from 'zod';

/**
 * Zod schema for all environment variables.
 * Validates types and provides sensible defaults at startup.
 * Any missing required variable will throw a descriptive error.
 */
const envSchema = z.object({
  // ── Database ──────────────────────────────────────────────
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),

  // ── Redis ─────────────────────────────────────────────────
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // ── Ollama (LLM) ─────────────────────────────────────────
  OLLAMA_BASE_URL: z.string().default('http://localhost:11434'),
  OLLAMA_CHAT_MODEL: z.string().default('gemma4:latest'),
  OLLAMA_EMBED_MODEL: z.string().default('bge-m3:latest'),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(5000).default(120_000),

  // ── AI Evaluation ─────────────────────────────────────────
  AI_CONFIDENCE_THRESHOLD: z.coerce.number().int().min(1).max(10).default(7),
  EVALUATION_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  EVALUATION_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(5),

  // ── App ───────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ADMIN_PASSWORD: z.string().min(1, 'ADMIN_PASSWORD is required for the dashboard'),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parse and validate environment variables.
 * Throws a formatted error listing ALL invalid fields at once
 * so the developer can fix them in a single pass.
 */
function validateEnv(): Env {
  // Bypass validation during Next.js build time
  if (process.env.SKIP_ENV_VALIDATION === '1' || process.env.npm_lifecycle_event === 'build') {
    return process.env as unknown as Env;
  }

  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  ✗ ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    throw new Error(
      `\n❌ Invalid environment variables:\n${formatted}\n\n` +
        'See .env.example for reference.\n'
    );
  }

  return result.data;
}

export const env = validateEnv();
