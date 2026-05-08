import { existsSync } from 'node:fs';
import { env } from '@/lib/env';
import { OllamaError } from '@/lib/errors';
import { ChatOllama } from '@langchain/ollama';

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

function getOllamaBaseUrlCandidates(): string[] {
  const configuredBaseUrl = normalizeBaseUrl(env.OLLAMA_BASE_URL);
  const fallbackBaseUrls = env.OLLAMA_FALLBACK_BASE_URLS
    .split(',')
    .map(normalizeBaseUrl)
    .filter((value): value is string => Boolean(value));
  const candidates = configuredBaseUrl ? [configuredBaseUrl, ...fallbackBaseUrls] : fallbackBaseUrls;

  if (!isDockerRuntime() && configuredBaseUrl?.includes('host.docker.internal')) {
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

export function createOllamaFetch(timeoutMs = env.OLLAMA_TIMEOUT_MS): typeof fetch {
  const normalizedTimeoutMs = Math.max(5_000, timeoutMs);

  return async (input, init = {}) => {
    const upstreamSignal = init.signal ?? undefined;
    const originalUrl = getFetchUrl(input);
    const baseUrlCandidates = originalUrl ? getOllamaBaseUrlCandidates() : [];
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

/**
 * Creates and returns a configured LangChain ChatOllama instance.
 * Performs a defensive check to ensure the model exists before initialization.
 */
export async function getChatModel(): Promise<ChatOllama> {
  await verifyModelExists(env.OLLAMA_CHAT_MODEL);

  return new ChatOllama({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_CHAT_MODEL,
    temperature: 0.1, // Low temperature for deterministic evaluation
    maxRetries: 2,
    fetch: createOllamaFetch(),
  });
}
