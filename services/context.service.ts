import { createHash } from 'node:crypto';
import { db } from '@/db';
import { translationContexts } from '@/db/schema';
import { env } from '@/lib/env';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { sql, eq } from 'drizzle-orm';
import { DatabaseError, OllamaError } from '@/lib/errors';
import { createOllamaFetch, LOCAL_MODEL_NOT_CONFIGURED_MESSAGE, runWithOllamaRagSlot } from './ollama.service';

/**
 * Generates embeddings for the provided text and saves it to the database
 * if it doesn't already exist for the given instanceId.
 */
export async function saveTranslationContext(
  instanceId: string,
  englishText: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  const existing = await db
    .select({ id: translationContexts.id })
    .from(translationContexts)
    .where(eq(translationContexts.instanceId, instanceId))
    .limit(1);

  if (existing.length > 0) return;

  const queryVector = await embedTextWithOllama(englishText);

  await db.insert(translationContexts).values({
    instanceId,
    englishText,
    embedding: queryVector,
    metadata,
  });
}

const EMBEDDING_CACHE_TTL_MS = 5 * 60 * 1000;
const EMBEDDING_CACHE_MAX_SIZE = 512;

type EmbeddingCacheEntry = {
  vector: number[];
  cachedAt: number;
};

const embeddingCache = new Map<string, EmbeddingCacheEntry>();
const embeddingInFlight = new Map<string, Promise<number[]>>();

function getEmbeddingCacheKey(text: string): string {
  const fullTextHash = createHash('sha256').update(text).digest('hex');
  return `${env.OLLAMA_EMBED_MODEL}:${fullTextHash}`;
}

function requireEmbedModel(): void {
  if (!env.OLLAMA_EMBED_MODEL?.trim()) {
    throw new OllamaError(LOCAL_MODEL_NOT_CONFIGURED_MESSAGE);
  }
}

function pruneEmbeddingCache(): void {
  if (embeddingCache.size <= EMBEDDING_CACHE_MAX_SIZE) return;
  const now = Date.now();
  for (const [key, entry] of embeddingCache) {
    if (now - entry.cachedAt > EMBEDDING_CACHE_TTL_MS || embeddingCache.size > EMBEDDING_CACHE_MAX_SIZE) {
      embeddingCache.delete(key);
    }
  }
}

export async function embedBatchWithOllama(
  texts: string[],
  timeoutMs = env.OLLAMA_TIMEOUT_MS,
  options: { signal?: AbortSignal } = {}
): Promise<number[][]> {
  requireEmbedModel();
  return await runWithOllamaRagSlot(
    () => embedBatchWithOllamaUnqueued(texts, timeoutMs, options),
    {
      label: `Ollama embedding batch (${texts.length} text${texts.length === 1 ? '' : 's'})`,
      signal: options.signal,
    }
  );
}

async function embedBatchWithOllamaUnqueued(
  texts: string[],
  timeoutMs = env.OLLAMA_TIMEOUT_MS,
  options: { signal?: AbortSignal } = {}
): Promise<number[][]> {
  const ollamaFetch = createOllamaFetch(timeoutMs);
  const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/embed`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    signal: options.signal,
    body: JSON.stringify({
      model: env.OLLAMA_EMBED_MODEL,
      input: texts,
      keep_alive: env.OLLAMA_EMBED_KEEP_ALIVE,
    }),
  });

  if (!response.ok) {
    const message = await response.text().catch(() => response.statusText);
    throw new OllamaError(`Failed to embed batch with Ollama: ${message}`);
  }

  const data = await response.json() as {
    embeddings?: unknown;
  };

  if (!Array.isArray(data.embeddings)) {
    throw new OllamaError('Ollama embedding response did not contain embeddings array.');
  }

  return data.embeddings as number[][];
}

const embeddingStats = { memoryHits: 0, storedHits: 0, storedLookupErrors: 0, ollamaCalls: 0 };

/** Where query embeddings came from since this process started. */
export function getEmbeddingSourceStats(): typeof embeddingStats {
  return { ...embeddingStats };
}

/** A stored vector is reused only when it has the active model's full dimension and only finite values. */
export function isReusableStoredEmbedding(vector: unknown): vector is number[] {
  return (
    Array.isArray(vector) &&
    vector.length === EMBEDDING_VECTOR_DIMENSIONS &&
    vector.every((value) => typeof value === 'number' && Number.isFinite(value))
  );
}

export type StoredEmbeddingLookup = () => Promise<number[] | null | undefined>;

/**
 * Embeds text with Ollama. `storedVector` may return a vector already saved in the
 * database for exactly this text and model; using it skips the Ollama call, which on a
 * small GPU also avoids reloading the embedding model after a chat call unloaded it.
 */
export async function embedTextWithOllama(
  text: string,
  timeoutMs = env.OLLAMA_TIMEOUT_MS,
  options: { signal?: AbortSignal; storedVector?: StoredEmbeddingLookup } = {}
): Promise<number[]> {
  requireEmbedModel();
  const cacheKey = getEmbeddingCacheKey(text);
  const cached = embeddingCache.get(cacheKey);
  const now = Date.now();

  if (cached && now - cached.cachedAt < EMBEDDING_CACHE_TTL_MS) {
    embeddingStats.memoryHits += 1;
    return cached.vector;
  }

  const computeEmbedding = async () => {
    if (options.storedVector) {
      try {
        const stored = await options.storedVector();
        if (isReusableStoredEmbedding(stored)) {
          embeddingStats.storedHits += 1;
          embeddingCache.set(cacheKey, { vector: stored, cachedAt: Date.now() });
          pruneEmbeddingCache();
          return stored;
        }
      } catch (error) {
        // A failed lookup only costs the saving; Ollama below still answers.
        embeddingStats.storedLookupErrors += 1;
        console.warn(`[Embedding] Stored vector lookup failed, embedding with Ollama: ${getErrorMessage(error)}`);
      }
    }

    embeddingStats.ollamaCalls += 1;
    try {
      const vector = await runWithOllamaRagSlot(
        () => embedTextWithOllamaEmbedEndpoint(text, timeoutMs, options),
        {
          label: 'Ollama text embedding',
          signal: options.signal,
        }
      );
      embeddingCache.set(cacheKey, { vector, cachedAt: Date.now() });
      pruneEmbeddingCache();
      return vector;
    } catch (error) {
      if (!isOllamaNonFiniteEmbeddingError(error)) {
        throw error;
      }

      try {
        const vector = await runWithOllamaRagSlot(
          () => embedTextWithOllamaLegacyEmbeddingsEndpoint(text, timeoutMs, options),
          {
            label: 'Ollama legacy text embedding',
            signal: options.signal,
          }
        );
        embeddingCache.set(cacheKey, { vector, cachedAt: Date.now() });
        pruneEmbeddingCache();
        return vector;
      } catch (fallbackError) {
        throw new OllamaError(
          `Failed to embed text with Ollama after /api/embed and /api/embeddings fallback. ` +
            `Primary error: ${getErrorMessage(error)}. Last error: ${getErrorMessage(fallbackError)}`,
          fallbackError
        );
      }
    }
  };

  if (!options.signal) {
    const inFlight = embeddingInFlight.get(cacheKey);
    if (inFlight) return inFlight;

    const promise = computeEmbedding();
    embeddingInFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      embeddingInFlight.delete(cacheKey);
    }
  }

  try {
    return await computeEmbedding();
  } catch (error) {
    throw error;
  }
}

async function embedTextWithOllamaEmbedEndpoint(
  text: string,
  timeoutMs = env.OLLAMA_TIMEOUT_MS,
  options: { signal?: AbortSignal } = {}
): Promise<number[]> {
  const ollamaFetch = createOllamaFetch(timeoutMs);
  const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/embed`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    signal: options.signal,
    body: JSON.stringify({
      model: env.OLLAMA_EMBED_MODEL,
      input: text,
      keep_alive: env.OLLAMA_EMBED_KEEP_ALIVE,
    }),
  });

  if (!response.ok) {
    const message = await response.text().catch(() => response.statusText);
    throw new OllamaError(`Failed to embed text with Ollama: ${message}`);
  }

  const data = await response.json() as {
    embeddings?: unknown;
    embedding?: unknown;
  };
  const embedding = Array.isArray(data.embeddings) ? data.embeddings[0] : data.embedding;

  if (!Array.isArray(embedding)) {
    throw new OllamaError('Ollama embedding response did not contain an embedding vector.');
  }

  const vector = embedding.map((value) => Number(value));
  const invalidIndex = vector.findIndex((value) => !Number.isFinite(value));
  if (invalidIndex >= 0) {
    throw new OllamaError(`Ollama embedding response contains a non-finite value at index ${invalidIndex}.`);
  }

  return vector;
}

async function embedTextWithOllamaLegacyEmbeddingsEndpoint(
  text: string,
  timeoutMs = env.OLLAMA_TIMEOUT_MS,
  options: { signal?: AbortSignal } = {}
): Promise<number[]> {
  const ollamaFetch = createOllamaFetch(timeoutMs);
  const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    signal: options.signal,
    body: JSON.stringify({
      model: env.OLLAMA_EMBED_MODEL,
      prompt: text,
      keep_alive: env.OLLAMA_EMBED_KEEP_ALIVE,
    }),
  });

  if (!response.ok) {
    const message = await response.text().catch(() => response.statusText);
    throw new OllamaError(`Failed to embed text with Ollama legacy endpoint: ${message}`);
  }

  const data = await response.json() as {
    embedding?: unknown;
  };
  const embedding = data.embedding;

  if (!Array.isArray(embedding)) {
    throw new OllamaError('Ollama legacy embedding response did not contain an embedding vector.');
  }

  const vector = embedding.map((value) => Number(value));
  const invalidIndex = vector.findIndex((value) => !Number.isFinite(value));
  if (invalidIndex >= 0) {
    throw new OllamaError(`Ollama legacy embedding response contains a non-finite value at index ${invalidIndex}.`);
  }

  return vector;
}

function isOllamaNonFiniteEmbeddingError(error: unknown): boolean {
  return /unsupported value:\s*NaN|non-finite value|contains NaN|contains a non-finite value/i.test(getErrorMessage(error));
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export interface ContextResult {
  englishText: string;
  distance: number;
}

/**
 * Retrieves the most semantically similar context documents from the database
 * using pgvector cosine distance.
 *
 * @param englishText The source text to embed and search for
 * @param limit The number of top results to return
 * @returns Array of matching context texts
 */
export async function getTranslationContext(
  englishText: string,
  limit: number = 3
): Promise<ContextResult[]> {
  try {
    const queryVector = await embedTextWithOllama(englishText);

    // Format vector for postgres driver: '[1.1, 2.2, ...]'
    const vectorString = `[${queryVector.join(',')}]`;

    // Perform cosine distance search (<=> operator)
    // Ordered by distance ASC (lower distance = higher similarity)
    const results = await db
      .select({
        englishText: translationContexts.englishText,
        // Drizzle trick for distance: sql\`${column} <=> ${vectorString}\`
        distance: sql<number>`${translationContexts.embedding} <=> ${vectorString}::vector(4096)`,
      })
      .from(translationContexts)
      .orderBy(sql`${translationContexts.embedding} <=> ${vectorString}::vector(4096)`)
      .limit(limit);

    return results.filter((result) => isRelevantVectorDistance(result.distance));
  } catch (error) {
    throw new DatabaseError(
      `Failed to retrieve translation context for text: "${englishText}"`,
      error
    );
  }
}
