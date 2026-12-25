import { env } from '@/lib/env';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { OllamaError } from '@/lib/errors';
import { getRedisConnection } from '@/lib/queue';
import { enqueueLocalAiWaiter, getLocalAiPriority, type OllamaChatSlotWaiter } from '@/services/llm/local-ai-priority';
import { createOllamaFetch } from '@/services/llm/provider-config';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepWithAbort(ms: number, signal: AbortSignal | undefined, label: string): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) {
    throw signal.reason ?? new OllamaError(`${label} was canceled while waiting for the OpenModel rate limit.`);
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(signal.reason ?? new OllamaError(`${label} was canceled while waiting for the OpenModel rate limit.`));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const OPENMODEL_RATE_LIMIT_WINDOW_MS = 60_000;
const OPENMODEL_RATE_LIMIT_KEY = 'sims4:openmodel:chat:rpm';
const NINEROUTER_RATE_LIMIT_KEY = 'sims4:9router:chat:rpm';
const OPENMODEL_RATE_LIMIT_SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[2] - ARGV[3])
local count = redis.call('ZCARD', KEYS[1])
if count < tonumber(ARGV[1]) then
  redis.call('ZADD', KEYS[1], ARGV[2], ARGV[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[3] + 5000)
  return 0
end
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
if oldest[2] then
  return math.max(1, tonumber(oldest[2]) + tonumber(ARGV[3]) - tonumber(ARGV[2]))
end
return 1000
`;

function atLeastOne(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

type SlotRequest = {
  label?: string;
  signal?: AbortSignal;
  queueTimeoutMs?: number | null;
};

/** The getters read `env` on every call. `name` and `busyWith` only word the refusals. */
function createSlotPool(config: {
  name: string;
  slotName: string;
  busyWith: string;
  order: 'priority' | 'fifo';
  maxConcurrent: () => number;
  queueTimeoutMs: () => number;
}) {
  const waiters: OllamaChatSlotWaiter[] = [];
  let active = 0;

  function remove(waiter: OllamaChatSlotWaiter): void {
    const index = waiters.indexOf(waiter);
    if (index >= 0) {
      waiters.splice(index, 1);
    }
    if (waiter.timeout) {
      clearTimeout(waiter.timeout);
    }
    waiter.signal?.removeEventListener('abort', waiter.abort);
  }

  function release(): void {
    active = Math.max(0, active - 1);
    const maxConcurrent = config.maxConcurrent();
    while (active < maxConcurrent && waiters.length > 0) {
      const waiter = waiters[0];
      remove(waiter);
      active += 1;
      waiter.resolve(release);
    }
  }

  function normalizeQueueTimeoutMs(value: number | null | undefined): number | null {
    const timeoutMs = Number(value ?? config.queueTimeoutMs());
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return null;
    }

    return Math.max(1_000, Math.floor(timeoutMs));
  }

  async function acquire(input: SlotRequest = {}): Promise<() => void> {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new OllamaError(`${config.name} request was canceled before it started.`);
    }

    if (active < config.maxConcurrent()) {
      active += 1;
      return release;
    }

    const label = input.label ?? `${config.name} request`;
    const queueTimeoutMs = normalizeQueueTimeoutMs(input.queueTimeoutMs);

    return new Promise((resolve, reject) => {
      const waiter: OllamaChatSlotWaiter = {
        label,
        priority: getLocalAiPriority(),
        resolve,
        reject,
        signal: input.signal,
        timeout: null,
        abort: () => {
          remove(waiter);
          reject(input.signal?.reason ?? new OllamaError(`${label} was canceled while waiting for the ${config.slotName}.`));
        },
      };

      if (queueTimeoutMs !== null) {
        waiter.timeout = setTimeout(() => {
          remove(waiter);
          reject(new OllamaError(`${label} waited ${queueTimeoutMs}ms for the ${config.slotName}. Try again after current ${config.busyWith} finishes.`));
        }, queueTimeoutMs);
      }

      input.signal?.addEventListener('abort', waiter.abort, { once: true });
      if (config.order === 'priority') {
        enqueueLocalAiWaiter(waiters, waiter);
      } else {
        waiters.push(waiter);
      }
    });
  }

  return {
    acquire,
    snapshot: () => ({ active, waiting: waiters.length, maxConcurrent: config.maxConcurrent() }),
  };
}

const ollamaChatPool = createSlotPool({
  name: 'Ollama chat',
  slotName: 'local Ollama chat slot',
  busyWith: 'AI work',
  order: 'priority',
  maxConcurrent: () => atLeastOne(env.OLLAMA_CHAT_MAX_CONCURRENT, 1),
  queueTimeoutMs: () => env.OLLAMA_CHAT_QUEUE_TIMEOUT_MS,
});

const openModelChatPool = createSlotPool({
  name: 'OpenModel chat',
  slotName: 'OpenModel chat slot',
  busyWith: 'AI work',
  order: 'fifo',
  maxConcurrent: () => atLeastOne(env.OPENMODEL_CHAT_MAX_CONCURRENT, 1),
  queueTimeoutMs: () => env.OPENMODEL_CHAT_QUEUE_TIMEOUT_MS,
});

const nineRouterChatPool = createSlotPool({
  name: '9Router chat',
  slotName: '9Router chat slot',
  busyWith: 'AI work',
  order: 'fifo',
  maxConcurrent: () => atLeastOne(env.NINEROUTER_CHAT_MAX_CONCURRENT, 2),
  queueTimeoutMs: () => env.NINEROUTER_CHAT_QUEUE_TIMEOUT_MS,
});

const ollamaRagPool = createSlotPool({
  name: 'Ollama RAG',
  slotName: 'local Ollama RAG slot',
  busyWith: 'local RAG work',
  order: 'priority',
  maxConcurrent: () => atLeastOne(env.OLLAMA_RAG_MAX_CONCURRENT, 1),
  queueTimeoutMs: () => env.OLLAMA_RAG_QUEUE_TIMEOUT_MS,
});

export function getOllamaChatSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
} {
  return ollamaChatPool.snapshot();
}

function getOpenModelChatRequestsPerMinute(): number {
  return Math.min(10, atLeastOne(env.OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE, 9));
}

function getNineRouterChatRequestsPerMinute(): number {
  return atLeastOne(env.NINEROUTER_CHAT_MAX_REQUESTS_PER_MINUTE, 30);
}

export function getOpenModelChatSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
  requestsPerMinute: number;
  windowSeconds: number;
} {
  return {
    ...openModelChatPool.snapshot(),
    requestsPerMinute: getOpenModelChatRequestsPerMinute(),
    windowSeconds: 60,
  };
}

export function getNineRouterChatSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
  requestsPerMinute: number;
  windowSeconds: number;
} {
  return {
    ...nineRouterChatPool.snapshot(),
    requestsPerMinute: getNineRouterChatRequestsPerMinute(),
    windowSeconds: 60,
  };
}

export function getOllamaRagSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
} {
  return ollamaRagPool.snapshot();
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

function createRateLimiter(config: { name: string; key: string; requestsPerMinute: () => number }) {
  return async (input: { label?: string; signal?: AbortSignal } = {}): Promise<void> => {
    const limit = config.requestsPerMinute();
    const redis = getRedisConnection();
    const label = input.label ?? `${config.name} chat request`;

    while (true) {
      if (input.signal?.aborted) {
        throw input.signal.reason ?? new OllamaError(`${label} was canceled before it reached the ${config.name} rate limiter.`);
      }

      const now = Date.now();
      const member = `${now}:${process.pid}:${Math.random().toString(36).slice(2)}`;
      const waitMs = Number(
        await redis.eval(
          OPENMODEL_RATE_LIMIT_SCRIPT,
          1,
          config.key,
          limit,
          now,
          OPENMODEL_RATE_LIMIT_WINDOW_MS,
          member
        )
      );

      if (!Number.isFinite(waitMs) || waitMs <= 0) return;
      await sleepWithAbort(Math.min(waitMs + 50, OPENMODEL_RATE_LIMIT_WINDOW_MS), input.signal, label);
    }
  };
}

const waitForOpenModelRateLimit = createRateLimiter({
  name: 'OpenModel',
  key: OPENMODEL_RATE_LIMIT_KEY,
  requestsPerMinute: getOpenModelChatRequestsPerMinute,
});

const waitForNineRouterRateLimit = createRateLimiter({
  name: '9Router',
  key: NINEROUTER_RATE_LIMIT_KEY,
  requestsPerMinute: getNineRouterChatRequestsPerMinute,
});

export async function runWithOllamaChatSlot<T>(
  task: () => Promise<T>,
  options: {
    label?: string;
    signal?: AbortSignal;
    queueTimeoutMs?: number | null;
    onAcquired?: () => void | Promise<void>;
  } = {}
): Promise<T> {
  const release = await ollamaChatPool.acquire(options);
  try {
    await unloadEmbeddingModelBeforeChat(options.label);
    await options.onAcquired?.();
    return await task();
  } finally {
    release();
  }
}

export async function runWithOpenModelChatSlot<T>(
  task: () => Promise<T>,
  options: {
    label?: string;
    signal?: AbortSignal;
    queueTimeoutMs?: number | null;
    onAcquired?: () => void | Promise<void>;
  } = {}
): Promise<T> {
  await waitForOpenModelRateLimit({ label: options.label, signal: options.signal });
  const release = await openModelChatPool.acquire(options);
  try {
    await options.onAcquired?.();
    return await task();
  } finally {
    release();
  }
}

export async function runWithNineRouterChatSlot<T>(
  task: () => Promise<T>,
  options: {
    label?: string;
    signal?: AbortSignal;
    queueTimeoutMs?: number | null;
    onAcquired?: () => void | Promise<void>;
  } = {}
): Promise<T> {
  await waitForNineRouterRateLimit({ label: options.label, signal: options.signal });
  const release = await nineRouterChatPool.acquire(options);
  try {
    await options.onAcquired?.();
    return await task();
  } finally {
    release();
  }
}

export async function runWithOllamaRagSlot<T>(
  task: () => Promise<T>,
  options: {
    label?: string;
    signal?: AbortSignal;
    queueTimeoutMs?: number | null;
  } = {}
): Promise<T> {
  const release = await ollamaRagPool.acquire(options);
  try {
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
