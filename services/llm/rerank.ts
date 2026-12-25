import { createHash } from 'node:crypto';
import { env } from '@/lib/env';
import { OllamaError } from '@/lib/errors';
import { TtlCache } from '@/lib/ttl-cache';
import {
  LOCAL_MODEL_NOT_CONFIGURED_MESSAGE,
  verifiedModelDigests,
  verifyModelExists,
} from '@/services/llm/chat-invoke';
import { createOllamaFetch } from '@/services/llm/provider-config';
import { runWithOllamaRagSlot } from '@/services/llm/slot-pool';

export interface CrossEncoderRerankResult {
  scores: number[];
  latencyMs: number;
  fallbackReason?: string | null;
}

function computeCosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
    dotProduct += left * right;
    normA += left * left;
    normB += right * right;
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;

  // Map cosine similarity from [-1, 1] to [0, 1]
  return Math.max(0, Math.min(1, (dotProduct / denominator + 1) / 2));
}

const RERANK_TIMEOUT_MS = 6_000;

function sanitizeRerankText(value: string): string {
  const sanitized = value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2_000);
  return sanitized || 'empty rerank text';
}

function tokenizeRerankText(value: string): Set<string> {
  return new Set(
    sanitizeRerankText(value)
      .toLowerCase()
      .split(/[^a-z0-9]+/g)
      .filter((token) => token.length >= 2)
  );
}

function computeLexicalRerankScores(query: string, passages: string[]): number[] {
  const queryTokens = tokenizeRerankText(query);
  return passages.map((passage) => {
    const passageTokens = tokenizeRerankText(passage);
    if (queryTokens.size === 0 || passageTokens.size === 0) return 0;
    let overlap = 0;
    for (const token of queryTokens) {
      if (passageTokens.has(token)) overlap += 1;
    }
    return overlap / Math.max(queryTokens.size, passageTokens.size);
  });
}

function isNonFiniteEmbeddingError(value: string): boolean {
  return /unsupported value:\s*NaN|non-finite|contains NaN|incorrect header check/i.test(value);
}

function hasFiniteEmbeddingVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => Number.isFinite(item));
}

// Rerank passages repeat across strings (the same glossary terms and approved lines), so their vectors are
// kept for a while. Float32Array halves memory: 2,000 vectors of 4,096 dimensions take about 32 MB.
const RERANK_VECTOR_CACHE_TTL_MS = 30 * 60 * 1000;
const RERANK_VECTOR_CACHE_MAX_ENTRIES = 2_000;
const rerankVectorCache = new TtlCache<Float32Array>(RERANK_VECTOR_CACHE_TTL_MS, RERANK_VECTOR_CACHE_MAX_ENTRIES);
const rerankVectorStats = { cachedTexts: 0, embeddedTexts: 0, ollamaCalls: 0 };

/** Rerank texts served from the vector cache versus embedded by Ollama since this process started. */
export function getRerankVectorCacheStats(): typeof rerankVectorStats {
  return { ...rerankVectorStats };
}

// The digest keeps vectors from older weights of the same tag from being compared with new ones.
function getRerankVectorCacheKey(model: string, text: string): string {
  const digest = verifiedModelDigests.get(model) ?? 'unknown-digest';
  return `${model}@${digest}:${createHash('sha256').update(text).digest('hex')}`;
}

/**
 * Rerank passages using cross-encoder embedding similarity.
 * Embeds the query and all passages in a batch call to /api/embed,
 * then computes cosine similarity between the query vector and each passage vector.
 * This replaces the old ChatOllama-based approach that was architecturally incorrect.
 */
export async function rerankWithCrossEncoder(input: {
  query: string;
  passages: string[];
  model?: string;
  timeoutMs?: number;
}): Promise<CrossEncoderRerankResult> {
  const startedAt = Date.now();

  if (input.passages.length === 0) {
    return { scores: [], latencyMs: Date.now() - startedAt };
  }
  if (!(input.model ?? env.OLLAMA_RERANK_MODEL)?.trim()) {
    throw new OllamaError(LOCAL_MODEL_NOT_CONFIGURED_MESSAGE);
  }

  const model = input.model ?? env.OLLAMA_RERANK_MODEL;
  // Reads /api/tags at most once per MODEL_CHECK_TTL_MS and refreshes the digest used in cache keys; it never loads the model.
  await verifyModelExists(model);
  const sanitizedQuery = sanitizeRerankText(input.query);
  const sanitizedPassages = input.passages.map(sanitizeRerankText);
  const allTexts = [sanitizedQuery, ...sanitizedPassages];
  const cacheKeys = allTexts.map((text) => getRerankVectorCacheKey(model, text));
  const vectors: Array<ArrayLike<number> | undefined> = cacheKeys.map((key) => rerankVectorCache.get(key));
  const scoreFromVectors = (): CrossEncoderRerankResult => {
    const queryVector = vectors[0]!;
    return {
      scores: vectors.slice(1).map((passageVector) =>
        passageVector ? computeCosineSimilarity(queryVector, passageVector) : 0
      ),
      latencyMs: Date.now() - startedAt,
      fallbackReason: null,
    };
  };

  // Every text cached: no slot wait and no model load.
  if (vectors.every(Boolean)) {
    rerankVectorStats.cachedTexts += allTexts.length;
    return scoreFromVectors();
  }

  return await runWithOllamaRagSlot(
    async () => {
      const timeoutMs = input.timeoutMs ?? RERANK_TIMEOUT_MS;
      const ollamaFetch = createOllamaFetch(timeoutMs);

      // Batch embed only the texts that are not cached yet, in a single request.
      const missingIndexes = allTexts.map((_, index) => index).filter((index) => !vectors[index]);
      const missingTexts = missingIndexes.map((index) => allTexts[index]);
      rerankVectorStats.cachedTexts += allTexts.length - missingTexts.length;
      rerankVectorStats.embeddedTexts += missingTexts.length;
      rerankVectorStats.ollamaCalls += 1;
      const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          input: missingTexts,
          keep_alive: env.OLLAMA_EMBED_KEEP_ALIVE,
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        if (isNonFiniteEmbeddingError(body)) {
          return {
            scores: computeLexicalRerankScores(sanitizedQuery, sanitizedPassages),
            latencyMs: Date.now() - startedAt,
            fallbackReason: `Cross-encoder returned non-finite embeddings; used deterministic lexical rerank fallback.`,
          };
        }
        throw new OllamaError(
          `Cross-encoder rerank failed: ${response.status} ${response.statusText}. ${body}`
        );
      }

      const data = (await response.json()) as { embeddings?: number[][] };
      const embeddings = data.embeddings;

      if (!embeddings || embeddings.length !== missingTexts.length) {
        throw new OllamaError(
          `Cross-encoder rerank returned ${embeddings?.length ?? 0} embeddings, expected ${missingTexts.length}.`
        );
      }

      missingIndexes.forEach((textIndex, embeddingIndex) => {
        const vector = embeddings[embeddingIndex];
        // Non-finite vectors are neither cached nor scored: the query falls back below, a passage scores 0.
        if (!hasFiniteEmbeddingVector(vector)) return;
        const stored = Float32Array.from(vector);
        rerankVectorCache.set(cacheKeys[textIndex], stored);
        vectors[textIndex] = stored;
      });

      // First vector is the query, the rest are passages
      if (!vectors[0]) {
        return {
          scores: computeLexicalRerankScores(sanitizedQuery, sanitizedPassages),
          latencyMs: Date.now() - startedAt,
          fallbackReason: `Cross-encoder returned a non-finite query embedding; used deterministic lexical rerank fallback.`,
        };
      }
      return scoreFromVectors();
    },
    { label: 'Ollama cross-encoder rerank' }
  );
}
