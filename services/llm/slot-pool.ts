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

const ollamaChatSlotWaiters: OllamaChatSlotWaiter[] = [];
let activeOllamaChatSlots = 0;
const openModelChatSlotWaiters: OllamaChatSlotWaiter[] = [];
let activeOpenModelChatSlots = 0;
const nineRouterChatSlotWaiters: OllamaChatSlotWaiter[] = [];
let activeNineRouterChatSlots = 0;
const ollamaRagSlotWaiters: OllamaChatSlotWaiter[] = [];
let activeOllamaRagSlots = 0;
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

function getOpenModelChatConcurrency(): number {
  const parsed = Number(env.OPENMODEL_CHAT_MAX_CONCURRENT);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

function getOpenModelChatRequestsPerMinute(): number {
  const parsed = Number(env.OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(10, Math.floor(parsed)) : 9;
}

function getNineRouterChatConcurrency(): number {
  const parsed = Number(env.NINEROUTER_CHAT_MAX_CONCURRENT);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 2;
}

function getNineRouterChatRequestsPerMinute(): number {
  const parsed = Number(env.NINEROUTER_CHAT_MAX_REQUESTS_PER_MINUTE);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 30;
}

export function getOpenModelChatSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
  requestsPerMinute: number;
  windowSeconds: number;
} {
  return {
    active: activeOpenModelChatSlots,
    waiting: openModelChatSlotWaiters.length,
    maxConcurrent: getOpenModelChatConcurrency(),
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
    active: activeNineRouterChatSlots,
    waiting: nineRouterChatSlotWaiters.length,
    maxConcurrent: getNineRouterChatConcurrency(),
    requestsPerMinute: getNineRouterChatRequestsPerMinute(),
    windowSeconds: 60,
  };
}

function getOllamaRagConcurrency(): number {
  const parsed = Number(env.OLLAMA_RAG_MAX_CONCURRENT);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

export function getOllamaRagSlotSnapshot(): {
  active: number;
  waiting: number;
  maxConcurrent: number;
} {
  return {
    active: activeOllamaRagSlots,
    waiting: ollamaRagSlotWaiters.length,
    maxConcurrent: getOllamaRagConcurrency(),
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

function removeOpenModelChatWaiter(waiter: OllamaChatSlotWaiter): void {
  const index = openModelChatSlotWaiters.indexOf(waiter);
  if (index >= 0) {
    openModelChatSlotWaiters.splice(index, 1);
  }
  if (waiter.timeout) {
    clearTimeout(waiter.timeout);
  }
  waiter.signal?.removeEventListener('abort', waiter.abort);
}

function removeNineRouterChatWaiter(waiter: OllamaChatSlotWaiter): void {
  const index = nineRouterChatSlotWaiters.indexOf(waiter);
  if (index >= 0) {
    nineRouterChatSlotWaiters.splice(index, 1);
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

function normalizeOpenModelChatQueueTimeoutMs(value: number | null | undefined): number | null {
  const timeoutMs = Number(value ?? env.OPENMODEL_CHAT_QUEUE_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return null;
  }

  return Math.max(1_000, Math.floor(timeoutMs));
}

function normalizeNineRouterChatQueueTimeoutMs(value: number | null | undefined): number | null {
  const timeoutMs = Number(value ?? env.NINEROUTER_CHAT_QUEUE_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return null;
  }

  return Math.max(1_000, Math.floor(timeoutMs));
}

function normalizeOllamaRagQueueTimeoutMs(value: number | null | undefined): number | null {
  const timeoutMs = Number(value ?? env.OLLAMA_RAG_QUEUE_TIMEOUT_MS);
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
      priority: getLocalAiPriority(),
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
    enqueueLocalAiWaiter(ollamaChatSlotWaiters, waiter);
  });
}

function releaseOpenModelChatSlot(): void {
  activeOpenModelChatSlots = Math.max(0, activeOpenModelChatSlots - 1);
  drainOpenModelChatSlots();
}

function grantOpenModelChatSlot(waiter: OllamaChatSlotWaiter): void {
  removeOpenModelChatWaiter(waiter);
  activeOpenModelChatSlots += 1;
  waiter.resolve(releaseOpenModelChatSlot);
}

function drainOpenModelChatSlots(): void {
  const maxConcurrent = getOpenModelChatConcurrency();
  while (activeOpenModelChatSlots < maxConcurrent && openModelChatSlotWaiters.length > 0) {
    const waiter = openModelChatSlotWaiters[0];
    if (!waiter) return;
    grantOpenModelChatSlot(waiter);
  }
}

async function acquireOpenModelChatSlot(input: {
  label?: string;
  signal?: AbortSignal;
  queueTimeoutMs?: number | null;
} = {}): Promise<() => void> {
  if (input.signal?.aborted) {
    throw input.signal.reason ?? new OllamaError('OpenModel chat request was canceled before it started.');
  }

  if (activeOpenModelChatSlots < getOpenModelChatConcurrency()) {
    activeOpenModelChatSlots += 1;
    return releaseOpenModelChatSlot;
  }

  const label = input.label ?? 'OpenModel chat request';
  const queueTimeoutMs = normalizeOpenModelChatQueueTimeoutMs(input.queueTimeoutMs);

  return new Promise((resolve, reject) => {
    const waiter: OllamaChatSlotWaiter = {
      label,
      resolve,
      reject,
      signal: input.signal,
      timeout: null,
      abort: () => {
        removeOpenModelChatWaiter(waiter);
        reject(input.signal?.reason ?? new OllamaError(`${label} was canceled while waiting for the OpenModel chat slot.`));
      },
    };

    if (queueTimeoutMs !== null) {
      waiter.timeout = setTimeout(() => {
        removeOpenModelChatWaiter(waiter);
        reject(new OllamaError(`${label} waited ${queueTimeoutMs}ms for the OpenModel chat slot. Try again after current AI work finishes.`));
      }, queueTimeoutMs);
    }

    input.signal?.addEventListener('abort', waiter.abort, { once: true });
    openModelChatSlotWaiters.push(waiter);
  });
}

function releaseNineRouterChatSlot(): void {
  activeNineRouterChatSlots = Math.max(0, activeNineRouterChatSlots - 1);
  drainNineRouterChatSlots();
}

function grantNineRouterChatSlot(waiter: OllamaChatSlotWaiter): void {
  removeNineRouterChatWaiter(waiter);
  activeNineRouterChatSlots += 1;
  waiter.resolve(releaseNineRouterChatSlot);
}

function drainNineRouterChatSlots(): void {
  const maxConcurrent = getNineRouterChatConcurrency();
  while (activeNineRouterChatSlots < maxConcurrent && nineRouterChatSlotWaiters.length > 0) {
    const waiter = nineRouterChatSlotWaiters[0];
    if (!waiter) return;
    grantNineRouterChatSlot(waiter);
  }
}

async function acquireNineRouterChatSlot(input: {
  label?: string;
  signal?: AbortSignal;
  queueTimeoutMs?: number | null;
} = {}): Promise<() => void> {
  if (input.signal?.aborted) {
    throw input.signal.reason ?? new OllamaError('9Router chat request was canceled before it started.');
  }

  if (activeNineRouterChatSlots < getNineRouterChatConcurrency()) {
    activeNineRouterChatSlots += 1;
    return releaseNineRouterChatSlot;
  }

  const label = input.label ?? '9Router chat request';
  const queueTimeoutMs = normalizeNineRouterChatQueueTimeoutMs(input.queueTimeoutMs);

  return new Promise((resolve, reject) => {
    const waiter: OllamaChatSlotWaiter = {
      label,
      resolve,
      reject,
      signal: input.signal,
      timeout: null,
      abort: () => {
        removeNineRouterChatWaiter(waiter);
        reject(input.signal?.reason ?? new OllamaError(`${label} was canceled while waiting for the 9Router chat slot.`));
      },
    };

    if (queueTimeoutMs !== null) {
      waiter.timeout = setTimeout(() => {
        removeNineRouterChatWaiter(waiter);
        reject(new OllamaError(`${label} waited ${queueTimeoutMs}ms for the 9Router chat slot. Try again after current AI work finishes.`));
      }, queueTimeoutMs);
    }

    input.signal?.addEventListener('abort', waiter.abort, { once: true });
    nineRouterChatSlotWaiters.push(waiter);
  });
}

async function waitForOpenModelRateLimit(input: {
  label?: string;
  signal?: AbortSignal;
} = {}): Promise<void> {
  const limit = getOpenModelChatRequestsPerMinute();
  const redis = getRedisConnection();
  const label = input.label ?? 'OpenModel chat request';

  while (true) {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new OllamaError(`${label} was canceled before it reached the OpenModel rate limiter.`);
    }

    const now = Date.now();
    const member = `${now}:${process.pid}:${Math.random().toString(36).slice(2)}`;
    const waitMs = Number(
      await redis.eval(
        OPENMODEL_RATE_LIMIT_SCRIPT,
        1,
        OPENMODEL_RATE_LIMIT_KEY,
        limit,
        now,
        OPENMODEL_RATE_LIMIT_WINDOW_MS,
        member
      )
    );

    if (!Number.isFinite(waitMs) || waitMs <= 0) return;
    await sleepWithAbort(Math.min(waitMs + 50, OPENMODEL_RATE_LIMIT_WINDOW_MS), input.signal, label);
  }
}

async function waitForNineRouterRateLimit(input: {
  label?: string;
  signal?: AbortSignal;
} = {}): Promise<void> {
  const limit = getNineRouterChatRequestsPerMinute();
  const redis = getRedisConnection();
  const label = input.label ?? '9Router chat request';

  while (true) {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new OllamaError(`${label} was canceled before it reached the 9Router rate limiter.`);
    }

    const now = Date.now();
    const member = `${now}:${process.pid}:${Math.random().toString(36).slice(2)}`;
    const waitMs = Number(
      await redis.eval(
        OPENMODEL_RATE_LIMIT_SCRIPT,
        1,
        NINEROUTER_RATE_LIMIT_KEY,
        limit,
        now,
        OPENMODEL_RATE_LIMIT_WINDOW_MS,
        member
      )
    );

    if (!Number.isFinite(waitMs) || waitMs <= 0) return;
    await sleepWithAbort(Math.min(waitMs + 50, OPENMODEL_RATE_LIMIT_WINDOW_MS), input.signal, label);
  }
}

function removeOllamaRagWaiter(waiter: OllamaChatSlotWaiter): void {
  const index = ollamaRagSlotWaiters.indexOf(waiter);
  if (index >= 0) {
    ollamaRagSlotWaiters.splice(index, 1);
  }
  if (waiter.timeout) {
    clearTimeout(waiter.timeout);
  }
  waiter.signal?.removeEventListener('abort', waiter.abort);
}

function releaseOllamaRagSlot(): void {
  activeOllamaRagSlots = Math.max(0, activeOllamaRagSlots - 1);
  drainOllamaRagSlots();
}

function grantOllamaRagSlot(waiter: OllamaChatSlotWaiter): void {
  removeOllamaRagWaiter(waiter);
  activeOllamaRagSlots += 1;
  waiter.resolve(releaseOllamaRagSlot);
}

function drainOllamaRagSlots(): void {
  const maxConcurrent = getOllamaRagConcurrency();
  while (activeOllamaRagSlots < maxConcurrent && ollamaRagSlotWaiters.length > 0) {
    const waiter = ollamaRagSlotWaiters[0];
    if (!waiter) return;
    grantOllamaRagSlot(waiter);
  }
}

async function acquireOllamaRagSlot(input: {
  label?: string;
  signal?: AbortSignal;
  queueTimeoutMs?: number | null;
} = {}): Promise<() => void> {
  if (input.signal?.aborted) {
    throw input.signal.reason ?? new OllamaError('Ollama RAG request was canceled before it started.');
  }

  if (activeOllamaRagSlots < getOllamaRagConcurrency()) {
    activeOllamaRagSlots += 1;
    return releaseOllamaRagSlot;
  }

  const label = input.label ?? 'Ollama RAG request';
  const queueTimeoutMs = normalizeOllamaRagQueueTimeoutMs(input.queueTimeoutMs);

  return new Promise((resolve, reject) => {
    const waiter: OllamaChatSlotWaiter = {
      label,
      priority: getLocalAiPriority(),
      resolve,
      reject,
      signal: input.signal,
      timeout: null,
      abort: () => {
        removeOllamaRagWaiter(waiter);
        reject(input.signal?.reason ?? new OllamaError(`${label} was canceled while waiting for the local Ollama RAG slot.`));
      },
    };

    if (queueTimeoutMs !== null) {
      waiter.timeout = setTimeout(() => {
        removeOllamaRagWaiter(waiter);
        reject(new OllamaError(`${label} waited ${queueTimeoutMs}ms for the local Ollama RAG slot. Try again after current local RAG work finishes.`));
      }, queueTimeoutMs);
    }

    input.signal?.addEventListener('abort', waiter.abort, { once: true });
    enqueueLocalAiWaiter(ollamaRagSlotWaiters, waiter);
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
  const release = await acquireOpenModelChatSlot(options);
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
  const release = await acquireNineRouterChatSlot(options);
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
  const release = await acquireOllamaRagSlot(options);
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
