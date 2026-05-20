import { existsSync } from 'node:fs';
import { env } from '@/lib/env';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { OllamaError } from '@/lib/errors';
import { ChatOllama } from '@langchain/ollama';

export interface CrossEncoderRerankResult {
  scores: number[];
  latencyMs: number;
}

const MODEL_CHECK_TTL_MS = 5 * 60 * 1000;
const MODEL_CHECK_ATTEMPTS = 3;
const MODEL_CHECK_TIMEOUT_MS = 15_000;
const MODEL_CHECK_RETRY_BASE_MS = 500;

type ModelCheckCacheEntry = {
  verifiedAt: number;
  promise?: Promise<void>;
};

const modelCheckCache = new Map<string, ModelCheckCacheEntry>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type OllamaChatSlotWaiter = {
  label: string;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  timeout: NodeJS.Timeout | null;
  abort: () => void;
};

const ollamaChatSlotWaiters: OllamaChatSlotWaiter[] = [];
let activeOllamaChatSlots = 0;

function getOllamaChatConcurrency(): number {
  const parsed = Number(env.OLLAMA_CHAT_MAX_CONCURRENT);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

export function getOllamaChatSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
} {
  return {
    active: activeOllamaChatSlots,
    waiting: ollamaChatSlotWaiters.length,
    maxConcurrent: getOllamaChatConcurrency(),
  };
}

export function getAiJobOllamaChatQueueTimeoutMs(): number | null {
  const configured = Number(env.AI_JOB_OLLAMA_CHAT_QUEUE_TIMEOUT_MS);
  if (Number.isFinite(configured) && configured <= 0) {
    return null;
  }

  const configuredTimeout = Number.isFinite(configured) ? Math.floor(configured) : 0;
  const evaluationTimeout = Number(env.EVALUATION_LLM_TIMEOUT_MS);
  const derivedTimeout = Number.isFinite(evaluationTimeout)
    ? Math.floor(evaluationTimeout) * 10
    : 15 * 60_000;

  return Math.max(15 * 60_000, derivedTimeout, configuredTimeout);
}

export function getAiJobLlmTimeoutMs(): number {
  const configured = Number(env.AI_JOB_LLM_TIMEOUT_MS);
  if (Number.isFinite(configured) && configured >= 15_000) {
    return Math.floor(configured);
  }

  return Math.max(15_000, Math.floor(Number(env.EVALUATION_LLM_TIMEOUT_MS) || 0));
}

function removeOllamaChatWaiter(waiter: OllamaChatSlotWaiter): void {
  const index = ollamaChatSlotWaiters.indexOf(waiter);
  if (index >= 0) {
    ollamaChatSlotWaiters.splice(index, 1);
  }
  if (waiter.timeout) {
    clearTimeout(waiter.timeout);
  }
  waiter.signal?.removeEventListener('abort', waiter.abort);
}

function normalizeOllamaChatQueueTimeoutMs(value: number | null | undefined): number | null {
  const timeoutMs = Number(value ?? env.OLLAMA_CHAT_QUEUE_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return null;
  }

  return Math.max(1_000, Math.floor(timeoutMs));
}

function releaseOllamaChatSlot(): void {
  activeOllamaChatSlots = Math.max(0, activeOllamaChatSlots - 1);
  drainOllamaChatSlots();
}

function grantOllamaChatSlot(waiter: OllamaChatSlotWaiter): void {
  removeOllamaChatWaiter(waiter);
  activeOllamaChatSlots += 1;
  waiter.resolve(releaseOllamaChatSlot);
}

function drainOllamaChatSlots(): void {
  const maxConcurrent = getOllamaChatConcurrency();
  while (activeOllamaChatSlots < maxConcurrent && ollamaChatSlotWaiters.length > 0) {
    const waiter = ollamaChatSlotWaiters[0];
    if (!waiter) return;
    grantOllamaChatSlot(waiter);
  }
}

async function acquireOllamaChatSlot(input: {
  label?: string;
  signal?: AbortSignal;
  queueTimeoutMs?: number | null;
} = {}): Promise<() => void> {
  if (input.signal?.aborted) {
    throw input.signal.reason ?? new OllamaError('Ollama chat request was canceled before it started.');
  }

  if (activeOllamaChatSlots < getOllamaChatConcurrency()) {
    activeOllamaChatSlots += 1;
    return releaseOllamaChatSlot;
  }

  const label = input.label ?? 'Ollama chat request';
  const queueTimeoutMs = normalizeOllamaChatQueueTimeoutMs(input.queueTimeoutMs);

  return new Promise((resolve, reject) => {
    const waiter: OllamaChatSlotWaiter = {
      label,
      resolve,
      reject,
      signal: input.signal,
      timeout: null,
      abort: () => {
        removeOllamaChatWaiter(waiter);
        reject(input.signal?.reason ?? new OllamaError(`${label} was canceled while waiting for the local Ollama chat slot.`));
      },
    };

    if (queueTimeoutMs !== null) {
      waiter.timeout = setTimeout(() => {
        removeOllamaChatWaiter(waiter);
        reject(new OllamaError(`${label} waited ${queueTimeoutMs}ms for the local Ollama chat slot. Try again after current AI work finishes.`));
      }, queueTimeoutMs);
    }

    input.signal?.addEventListener('abort', waiter.abort, { once: true });
    ollamaChatSlotWaiters.push(waiter);
  });
}

export async function runWithOllamaChatSlot<T>(
  task: () => Promise<T>,
  options: {
    label?: string;
    signal?: AbortSignal;
    queueTimeoutMs?: number | null;
    onAcquired?: () => void | Promise<void>;
  } = {}
): Promise<T> {
  const release = await acquireOllamaChatSlot(options);
  try {
    await unloadEmbeddingModelBeforeChat(options.label);
    await options.onAcquired?.();
    return await task();
  } finally {
    release();
  }
}

async function unloadEmbeddingModelBeforeChat(label?: string): Promise<void> {
  if (env.OLLAMA_UNLOAD_EMBED_BEFORE_CHAT !== '1') {
    return;
  }

  if (!env.OLLAMA_EMBED_MODEL || env.OLLAMA_EMBED_MODEL === getEvaluationChatModelName() || env.OLLAMA_EMBED_MODEL === env.OLLAMA_CHAT_MODEL) {
    return;
  }

  try {
    const ollamaFetch = createOllamaFetch(env.OLLAMA_MODEL_UNLOAD_TIMEOUT_MS, { useFallbackBaseUrls: true });
    const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.OLLAMA_EMBED_MODEL,
        prompt: '',
        stream: false,
        keep_alive: 0,
      }),
    });

    if (!response.ok) {
      console.warn(
        `[Ollama] Failed to unload embedding model before chat${label ? ` (${label})` : ''}: ${response.status} ${response.statusText}`
      );
    }
  } catch (error) {
    console.warn(
      `[Ollama] Failed to unload embedding model before chat${label ? ` (${label})` : ''}.`,
      error
    );
  }
}

function normalizeBaseUrl(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

function isDockerRuntime(): boolean {
  return process.env.RUNNING_IN_DOCKER === '1' || existsSync('/.dockerenv');
}

function getOllamaBaseUrlCandidates(useFallbackBaseUrls = true): string[] {
  const configuredBaseUrl = normalizeBaseUrl(env.OLLAMA_BASE_URL);
  const fallbackBaseUrls = env.OLLAMA_FALLBACK_BASE_URLS
    .split(',')
    .map(normalizeBaseUrl)
    .filter((value): value is string => Boolean(value));
  const candidates =
    configuredBaseUrl
      ? [configuredBaseUrl, ...(useFallbackBaseUrls ? fallbackBaseUrls : [])]
      : fallbackBaseUrls;

  if (useFallbackBaseUrls && !isDockerRuntime() && configuredBaseUrl?.includes('host.docker.internal')) {
    candidates.unshift('http://127.0.0.1:11434', 'http://localhost:11434');
  }

  return Array.from(new Set(candidates));
}

function getModelCheckCacheKey(modelName: string): string {
  return `${getOllamaBaseUrlCandidates().join('|')}|${modelName}`;
}

function getFetchUrl(input: RequestInfo | URL): URL | null {
  try {
    if (typeof input === 'string' || input instanceof URL) {
      return new URL(input);
    }

    return new URL(input.url);
  } catch {
    return null;
  }
}

function withBaseUrl(url: URL, baseUrl: string): string {
  const base = new URL(baseUrl);
  const nextUrl = new URL(url.toString());
  nextUrl.protocol = base.protocol;
  nextUrl.host = base.host;
  return nextUrl.toString();
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function createTimeoutFetch(timeoutMs: number, upstreamSignal?: AbortSignal): typeof fetch {
  return async (input, init = {}) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error(`Ollama request timed out after ${timeoutMs}ms.`)), timeoutMs);
    const abortFromUpstream = () => controller.abort(upstreamSignal?.reason);

    if (upstreamSignal?.aborted) {
      controller.abort(upstreamSignal.reason);
    } else {
      upstreamSignal?.addEventListener('abort', abortFromUpstream, { once: true });
    }

    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
      upstreamSignal?.removeEventListener('abort', abortFromUpstream);
    }
  };
}

export function createOllamaFetch(timeoutMs = env.OLLAMA_TIMEOUT_MS, options: {
  useFallbackBaseUrls?: boolean;
} = {}): typeof fetch {
  const normalizedTimeoutMs = Math.max(5_000, timeoutMs);

  return async (input, init = {}) => {
    const upstreamSignal = init.signal ?? undefined;
    const originalUrl = getFetchUrl(input);
    const baseUrlCandidates = originalUrl
      ? getOllamaBaseUrlCandidates(options.useFallbackBaseUrls !== false)
      : [];
    const requestUrls =
      originalUrl && baseUrlCandidates.length > 0
        ? baseUrlCandidates.map((baseUrl) => withBaseUrl(originalUrl, baseUrl))
        : [input];
    let lastError: unknown;

    for (const requestUrl of requestUrls) {
      if (upstreamSignal?.aborted) {
        throw upstreamSignal.reason ?? new OllamaError('Ollama request was aborted by the caller.');
      }

      try {
        return await createTimeoutFetch(normalizedTimeoutMs, upstreamSignal)(requestUrl, init);
      } catch (error) {
        lastError = error;
      }
    }

    const triedUrls = requestUrls.map((value) => value.toString()).join(', ');
    throw new OllamaError(
      `Could not connect to Ollama. Tried: ${triedUrls}. Last error: ${getErrorMessage(lastError)}`,
      lastError
    );
  };
}

async function fetchOllamaTagsWithRetry(): Promise<{ models: Array<{ name: string }> }> {
  const ollamaFetch = createOllamaFetch(Math.min(env.OLLAMA_TIMEOUT_MS, MODEL_CHECK_TIMEOUT_MS));
  let lastError: unknown;

  for (let attempt = 1; attempt <= MODEL_CHECK_ATTEMPTS; attempt += 1) {
    try {
      const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/tags`);

      if (!response.ok) {
        throw new OllamaError(`Failed to fetch Ollama tags: ${response.status} ${response.statusText}`);
      }

      return await response.json() as { models: Array<{ name: string }> };
    } catch (error) {
      lastError = error;
      if (attempt < MODEL_CHECK_ATTEMPTS) {
        await sleep(MODEL_CHECK_RETRY_BASE_MS * attempt);
      }
    }
  }

  if (lastError instanceof OllamaError) {
    throw lastError;
  }

  throw new OllamaError(
    `Could not connect to Ollama at ${env.OLLAMA_BASE_URL} after ${MODEL_CHECK_ATTEMPTS} attempts. Ensure Ollama is running.`,
    lastError
  );
}

/**
 * Validates if a required model exists in the configured Ollama instance.
 * Throws a descriptive error if the model is missing or if Ollama is unreachable.
 * @param modelName The name of the model to check (e.g., 'nous-hermes2:latest')
 */
export async function verifyModelExists(modelName: string): Promise<void> {
  const cacheKey = getModelCheckCacheKey(modelName);
  const cached = modelCheckCache.get(cacheKey);
  const now = Date.now();

  if (cached?.verifiedAt && now - cached.verifiedAt < MODEL_CHECK_TTL_MS) {
    return;
  }

  if (cached?.promise) {
    return cached.promise;
  }

  const promise = (async () => {
    const data = await fetchOllamaTagsWithRetry();
    const modelExists = data.models.some((m) => m.name === modelName);

    if (!modelExists) {
      throw new OllamaError(
        `Model '${modelName}' is not available locally. ` +
        `Please run: \`ollama pull ${modelName}\` on your Ollama host.`
      );
    }

    modelCheckCache.set(cacheKey, {
      verifiedAt: Date.now(),
    });
  })();

  modelCheckCache.set(cacheKey, {
    verifiedAt: cached?.verifiedAt ?? 0,
    promise,
  });

  try {
    return await promise;
  } catch (error) {
    modelCheckCache.delete(cacheKey);
    throw error;
  }
}

let chatModelCache: {
  instance: ChatOllama;
  modelName: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  useFallbackBaseUrls: boolean;
  numPredict?: number;
  format?: string | Record<string, unknown>;
  think?: boolean;
} | null = null;

/**
 * Creates and returns a configured LangChain ChatOllama instance.
 * The instance is cached and reused across calls for the same model config.
 * Performs a defensive check to ensure the model exists before initialization.
 */
export async function getChatModel(options: {
  timeoutMs?: number;
  maxRetries?: number;
  useFallbackBaseUrls?: boolean;
  numPredict?: number;
  modelName?: string;
  format?: string | Record<string, unknown>;
  think?: boolean;
} = {}): Promise<ChatOllama> {
  const modelName = options.modelName?.trim() || env.OLLAMA_CHAT_MODEL;
  await verifyModelExists(modelName);
  const timeoutMs = Math.max(5_000, options.timeoutMs ?? env.OLLAMA_TIMEOUT_MS);
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const useFallbackBaseUrls = options.useFallbackBaseUrls !== false;
  const numPredict = options.numPredict;
  const format = options.format;
  const think = options.think;

  if (
    chatModelCache &&
    chatModelCache.modelName === modelName &&
    chatModelCache.baseUrl === env.OLLAMA_BASE_URL &&
    chatModelCache.timeoutMs === timeoutMs &&
    chatModelCache.maxRetries === maxRetries &&
    chatModelCache.useFallbackBaseUrls === useFallbackBaseUrls &&
    chatModelCache.numPredict === numPredict &&
    chatModelCache.format === format &&
    chatModelCache.think === think
  ) {
    return chatModelCache.instance;
  }

  const instance = new ChatOllama({
    baseUrl: env.OLLAMA_BASE_URL,
    model: modelName,
    temperature: 0.1, // Low temperature for deterministic evaluation
    numPredict,
    format,
    think,
    maxRetries,
    fetch: createOllamaFetch(timeoutMs, { useFallbackBaseUrls }),
  });

  chatModelCache = {
    instance,
    modelName,
    baseUrl: env.OLLAMA_BASE_URL,
    timeoutMs,
    maxRetries,
    useFallbackBaseUrls,
    numPredict,
    format,
    think,
  };

  return instance;
}

export async function invokeOllamaChatText(input: {
  prompt: string;
  timeoutMs?: number;
  useFallbackBaseUrls?: boolean;
  numPredict?: number;
  modelName?: string;
  format?: string | Record<string, unknown>;
  think?: boolean;
  signal?: AbortSignal;
}): Promise<string> {
  const modelName = input.modelName?.trim() || env.OLLAMA_CHAT_MODEL;
  await verifyModelExists(modelName);

  const timeoutMs = Math.max(5_000, input.timeoutMs ?? env.OLLAMA_TIMEOUT_MS);
  const ollamaFetch = createOllamaFetch(timeoutMs, {
    useFallbackBaseUrls: input.useFallbackBaseUrls !== false,
  });
  const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    signal: input.signal,
    body: JSON.stringify({
      model: modelName,
      stream: false,
      format: input.format,
      think: input.think,
      messages: [
        {
          role: 'user',
          content: input.prompt,
        },
      ],
      options: {
        temperature: 0.1,
        num_predict: input.numPredict,
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new OllamaError(`Ollama chat failed: ${response.status} ${response.statusText}. ${body}`);
  }

  const data = await response.json() as {
    message?: {
      content?: unknown;
    };
    response?: unknown;
  };
  const content = data.message?.content ?? data.response;
  return typeof content === 'string' ? content.trim() : String(content ?? '').trim();
}

export function getConfiguredEvaluationChatModelName(): string {
  return getEvaluationChatModelName();
}

let rerankModelCache: {
  instance: ChatOllama;
  modelName: string;
  baseUrl: string;
} | null = null;

/**
 * Creates and returns a configured LangChain ChatOllama instance for the reranker model.
 */
export async function getRerankModel(): Promise<ChatOllama> {
  await verifyModelExists(env.OLLAMA_RERANK_MODEL);

  if (
    rerankModelCache &&
    rerankModelCache.modelName === env.OLLAMA_RERANK_MODEL &&
    rerankModelCache.baseUrl === env.OLLAMA_BASE_URL
  ) {
    return rerankModelCache.instance;
  }

  const instance = new ChatOllama({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_RERANK_MODEL,
    temperature: 0.0, // Reranking must be deterministic
    maxRetries: 2,
    fetch: createOllamaFetch(),
  });

  rerankModelCache = {
    instance,
    modelName: env.OLLAMA_RERANK_MODEL,
    baseUrl: env.OLLAMA_BASE_URL,
  };

  return instance;
}

function computeCosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;

  // Map cosine similarity from [-1, 1] to [0, 1]
  return Math.max(0, Math.min(1, (dotProduct / denominator + 1) / 2));
}

const RERANK_TIMEOUT_MS = 6_000;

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
  const model = input.model ?? env.OLLAMA_RERANK_MODEL;
  const timeoutMs = input.timeoutMs ?? RERANK_TIMEOUT_MS;
  const ollamaFetch = createOllamaFetch(timeoutMs);

  if (input.passages.length === 0) {
    return { scores: [], latencyMs: Date.now() - startedAt };
  }

  await verifyModelExists(model);

  // Batch embed: query + all passages in a single request
  const allTexts = [input.query, ...input.passages];
  const response = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: allTexts,
      keep_alive: env.OLLAMA_EMBED_KEEP_ALIVE,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new OllamaError(
      `Cross-encoder rerank failed: ${response.status} ${response.statusText}. ${body}`
    );
  }

  const data = (await response.json()) as { embeddings?: number[][] };
  const embeddings = data.embeddings;

  if (!embeddings || embeddings.length !== allTexts.length) {
    throw new OllamaError(
      `Cross-encoder rerank returned ${embeddings?.length ?? 0} embeddings, expected ${allTexts.length}.`
    );
  }

  // First embedding is the query, rest are passages
  const queryVector = embeddings[0];
  const scores = embeddings.slice(1).map((passageVector) =>
    computeCosineSimilarity(queryVector, passageVector)
  );

  return {
    scores,
    latencyMs: Date.now() - startedAt,
  };
}
