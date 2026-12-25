import { env } from '@/lib/env';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { OllamaError, getErrorMessage } from '@/lib/errors';
import {
  createOllamaFetch,
  createTimeoutFetch,
  getConfiguredChatProviderOrder,
  getConfiguredChatRuntimeModelName,
  getModelCheckCacheKey,
  getNineRouterBaseUrl,
  getOpenModelBaseUrl,
  type ChatProviderName,
} from '@/services/llm/provider-config';
import {
  getAiJobOllamaChatQueueTimeoutMs,
  runWithNineRouterChatSlot,
  runWithOllamaChatSlot,
  runWithOpenModelChatSlot,
  sleep,
} from '@/services/llm/slot-pool';

const MODEL_CHECK_TTL_MS = 5 * 60 * 1000;
const MODEL_CHECK_ATTEMPTS = 3;
const MODEL_CHECK_TIMEOUT_MS = 15_000;
const MODEL_CHECK_RETRY_BASE_MS = 500;

type ModelCheckCacheEntry = {
  verifiedAt: number;
  promise?: Promise<void>;
};

const modelCheckCache = new Map<string, ModelCheckCacheEntry>();
// Digest per model tag from the last /api/tags check; changes when `ollama pull` replaces the weights.
export const verifiedModelDigests = new Map<string, string>();

function getOllamaProviderInput(input: ConfiguredChatInput): ConfiguredChatInput {
  const requestedModelName = input.modelName?.trim();
  if (
    requestedModelName &&
    (requestedModelName === env.OPENMODEL_CHAT_MODEL || requestedModelName === env.NINEROUTER_CHAT_MODEL)
  ) {
    return {
      ...input,
      modelName: getEvaluationChatModelName(),
    };
  }

  return input;
}

async function fetchOllamaTagsWithRetry(): Promise<{ models: Array<{ name: string; digest?: string }> }> {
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

export const LOCAL_MODEL_NOT_CONFIGURED_MESSAGE =
  'No local AI model is configured. Set OLLAMA_CHAT_MODEL / OLLAMA_EMBED_MODEL (and the related *_MODEL variables) to enable AI features.';

/**
 * Validates if a required model exists in the configured Ollama instance.
 * Throws a descriptive error if the model is missing or if Ollama is unreachable.
 * @param modelName The name of the model to check (e.g., 'nous-hermes2:latest')
 */
export async function verifyModelExists(modelName: string): Promise<void> {
  if (!modelName?.trim()) {
    throw new OllamaError(LOCAL_MODEL_NOT_CONFIGURED_MESSAGE);
  }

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
    const model = data.models.find((m) => m.name === modelName);

    if (!model) {
      throw new OllamaError(
        `Model '${modelName}' is not available locally. ` +
        `Please run: \`ollama pull ${modelName}\` on your Ollama host.`
      );
    }

    modelCheckCache.set(cacheKey, {
      verifiedAt: Date.now(),
    });
    if (model.digest) verifiedModelDigests.set(modelName, model.digest);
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
      // Thinking models (gemma4, qwen3) think by default in Ollama: ~2,000 extra tokens per call and empty answers. Opt in only.
      // Models with named levels (gpt-oss: low/medium/high) cannot turn it off; Ollama then uses their lowest level.
      think: input.think ?? false,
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

function extractOpenModelMessageText(data: unknown): string {
  const content = (data as { content?: unknown })?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (typeof part === 'object' && part !== null && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

function parseProviderJsonResponse(text: string): unknown {
  return JSON.parse(text.replace(/\s*data:\s*\[DONE\]\s*$/i, '').trim());
}

function extractOpenAiChatCompletionText(data: unknown): string {
  const message = (data as {
    choices?: Array<{
      message?: {
        content?: unknown;
      };
    }>;
  })?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (typeof part === 'object' && part !== null && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

export async function invokeOpenModelChatText(input: ConfiguredChatInput): Promise<string> {
  const apiKey = env.OPENMODEL_API_KEY.trim();
  if (!apiKey) {
    throw new OllamaError('OpenModel API key is not configured.');
  }

  const maxTokens = Number.isFinite(input.numPredict) && Number(input.numPredict) > 0
    ? Math.floor(Number(input.numPredict))
    : 2048;
  const response = await createTimeoutFetch(
    Math.max(5_000, input.timeoutMs ?? env.OPENMODEL_TIMEOUT_MS),
    input.signal
  )(`${getOpenModelBaseUrl()}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: env.OPENMODEL_CHAT_MODEL,
      max_tokens: maxTokens,
      temperature: 0.1,
      system: input.format ? 'Return only valid JSON. Do not wrap the response in Markdown fences.' : undefined,
      messages: [
        {
          role: 'user',
          content: input.prompt,
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new OllamaError(`OpenModel chat failed: ${response.status} ${response.statusText}. ${body}`);
  }

  const text = extractOpenModelMessageText(await response.json());
  if (!text) {
    throw new OllamaError('OpenModel chat returned an empty response.');
  }
  return text;
}

export async function invokeNineRouterChatText(input: ConfiguredChatInput): Promise<string> {
  const apiKey = env.NINEROUTER_API_KEY.trim();
  if (!apiKey) {
    throw new OllamaError('9Router API key is not configured.');
  }

  const maxTokens = Number.isFinite(input.numPredict) && Number(input.numPredict) > 0
    ? Math.floor(Number(input.numPredict))
    : 2048;
  const messages = [
    input.format
      ? { role: 'system', content: 'Return only valid JSON. Do not wrap the response in Markdown fences.' }
      : null,
    {
      role: 'user',
      content: input.prompt,
    },
  ].filter(Boolean);
  const response = await createTimeoutFetch(
    Math.max(5_000, input.timeoutMs ?? env.NINEROUTER_TIMEOUT_MS),
    input.signal
  )(`${getNineRouterBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: env.NINEROUTER_CHAT_MODEL,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
      response_format: input.format ? { type: 'json_object' } : undefined,
    }),
  });

  const body = await response.text().catch(() => '');
  if (!response.ok) {
    throw new OllamaError(`9Router chat failed: ${response.status} ${response.statusText}. ${body}`);
  }

  const text = extractOpenAiChatCompletionText(parseProviderJsonResponse(body));
  if (!text) {
    throw new OllamaError('9Router chat returned an empty response.');
  }
  return text;
}

export type ConfiguredChatInput = {
  prompt: string;
  timeoutMs?: number;
  useFallbackBaseUrls?: boolean;
  numPredict?: number;
  modelName?: string;
  format?: string | Record<string, unknown>;
  think?: boolean;
  signal?: AbortSignal;
};

export interface ConfiguredChatTextResult {
  text: string;
  provider: ChatProviderName;
  modelName: string;
}

export async function invokeConfiguredChatText(input: ConfiguredChatInput): Promise<string> {
  const result = await invokeConfiguredChatTextWithProvider(input);
  return result.text;
}

export async function invokeConfiguredChatTextWithProvider(input: ConfiguredChatInput): Promise<ConfiguredChatTextResult> {
  const failures: string[] = [];
  let lastError: unknown;

  for (const provider of getConfiguredChatProviderOrder()) {
    try {
      if (provider === '9router') {
        const text = await invokeNineRouterChatText(input);
        return {
          text,
          provider,
          modelName: env.NINEROUTER_CHAT_MODEL,
        };
      }

      if (provider === 'openmodel') {
        const text = await invokeOpenModelChatText(input);
        return {
          text,
          provider,
          modelName: env.OPENMODEL_CHAT_MODEL,
        };
      }

      const ollamaInput = getOllamaProviderInput(input);
      const text = await invokeOllamaChatText(ollamaInput);
      return {
        text,
        provider,
        modelName: getResolvedOllamaChatModelName(ollamaInput),
      };
    } catch (error) {
      lastError = error;
      failures.push(`${provider}: ${getErrorMessage(error)}`);
    }
  }

  throw new OllamaError(`All chat providers failed. ${failures.join(' | ')}`, lastError);
}

export type ConfiguredChatSlotOptions = {
  label?: string;
  queueTimeoutMs?: number | null;
  onQueueWaitStart?: (provider: ChatProviderName) => void | Promise<void>;
  onAcquired?: (provider: ChatProviderName) => void | Promise<void>;
};

export async function invokeConfiguredChatTextWithSlot(
  input: ConfiguredChatInput,
  slotOptions: ConfiguredChatSlotOptions = {}
): Promise<string> {
  const result = await invokeConfiguredChatTextWithSlotResult(input, slotOptions);
  return result.text;
}

export async function invokeConfiguredChatTextWithSlotResult(
  input: ConfiguredChatInput,
  slotOptions: ConfiguredChatSlotOptions = {}
): Promise<ConfiguredChatTextResult> {
  const failures: string[] = [];
  let lastError: unknown;

  for (const provider of getConfiguredChatProviderOrder()) {
    try {
      await slotOptions.onQueueWaitStart?.(provider);
      if (provider === '9router') {
        const text = await runWithNineRouterChatSlot(
          () => invokeNineRouterChatText(input),
          {
            label: slotOptions.label ?? '9Router chat request',
            queueTimeoutMs: slotOptions.queueTimeoutMs ?? env.NINEROUTER_CHAT_QUEUE_TIMEOUT_MS,
            signal: input.signal,
            onAcquired: () => slotOptions.onAcquired?.(provider),
          }
        );
        return {
          text,
          provider,
          modelName: env.NINEROUTER_CHAT_MODEL,
        };
      }

      if (provider === 'openmodel') {
        const text = await runWithOpenModelChatSlot(
          () => invokeOpenModelChatText(input),
          {
            label: slotOptions.label ?? 'OpenModel chat request',
            queueTimeoutMs: slotOptions.queueTimeoutMs ?? env.OPENMODEL_CHAT_QUEUE_TIMEOUT_MS,
            signal: input.signal,
            onAcquired: () => slotOptions.onAcquired?.(provider),
          }
        );
        return {
          text,
          provider,
          modelName: env.OPENMODEL_CHAT_MODEL,
        };
      }

      const ollamaInput = getOllamaProviderInput(input);
      const text = await runWithOllamaChatSlot(
        () => invokeOllamaChatText(ollamaInput),
        {
          label: slotOptions.label ?? 'Ollama chat request',
          queueTimeoutMs: slotOptions.queueTimeoutMs ?? getAiJobOllamaChatQueueTimeoutMs(),
          signal: input.signal,
          onAcquired: () => slotOptions.onAcquired?.(provider),
        }
      );
      return {
        text,
        provider,
        modelName: getResolvedOllamaChatModelName(ollamaInput),
      };
    } catch (error) {
      lastError = error;
      failures.push(`${provider}: ${getErrorMessage(error)}`);
    }
  }

  throw new OllamaError(`All chat providers failed. ${failures.join(' | ')}`, lastError);
}

function getResolvedOllamaChatModelName(input: ConfiguredChatInput): string {
  return input.modelName?.trim() || env.OLLAMA_CHAT_MODEL;
}

export function getConfiguredEvaluationChatModelName(): string {
  return getConfiguredChatRuntimeModelName(getEvaluationChatModelName());
}
