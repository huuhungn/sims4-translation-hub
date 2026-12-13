import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '@/lib/env';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { OllamaError } from '@/lib/errors';
import { TtlCache } from '@/lib/ttl-cache';
import { getRedisConnection } from '@/lib/queue';
import { ChatOllama } from '@langchain/ollama';

export type ChatProviderName = 'ollama' | 'openmodel' | '9router';

export interface RuntimeChatProviderOverride {
  provider: ChatProviderName;
  providerOrder: ChatProviderName[];
  updatedAt: string;
}

export interface CrossEncoderRerankResult {
  scores: number[];
  latencyMs: number;
  fallbackReason?: string | null;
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
// Digest per model tag from the last /api/tags check; changes when `ollama pull` replaces the weights.
const verifiedModelDigests = new Map<string, string>();

function sleep(ms: number): Promise<void> {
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

type OllamaChatSlotWaiter = {
  label: string;
  priority?: LocalAiPriority;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  timeout: NodeJS.Timeout | null;
  abort: () => void;
};

/**
 * interactive: a person is waiting on the result (a single workspace suggestion).
 * background: bulk translation, evaluation, indexing and other queued work.
 */
export type LocalAiPriority = 'interactive' | 'background';

const localAiPriorityStorage = new AsyncLocalStorage<LocalAiPriority>();

/** Runs `task` so that every local Ollama chat or embedding call inside it waits in the given lane. */
export function runWithLocalAiPriority<T>(priority: LocalAiPriority, task: () => Promise<T>): Promise<T> {
  return localAiPriorityStorage.run(priority, task);
}

export function getLocalAiPriority(): LocalAiPriority {
  return localAiPriorityStorage.getStore() ?? 'background';
}

/** Interactive waiters go ahead of every queued background waiter; each lane stays first-come, first-served. */
function enqueueLocalAiWaiter(waiters: OllamaChatSlotWaiter[], waiter: OllamaChatSlotWaiter): void {
  if (waiter.priority !== 'interactive') {
    waiters.push(waiter);
    return;
  }
  const firstBackgroundIndex = waiters.findIndex((queued) => queued.priority !== 'interactive');
  waiters.splice(firstBackgroundIndex < 0 ? waiters.length : firstBackgroundIndex, 0, waiter);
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

function normalizeChatProviderName(value: string): ChatProviderName | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === '9router' || normalized === 'ninerouter' || normalized === 'nine-router') {
    return '9router';
  }
  if (normalized === 'openmodel' || normalized === 'ollama') {
    return normalized;
  }
  return null;
}

const CHAT_PROVIDER_OVERRIDE_DIR = join(process.cwd(), '.omx', 'state');
const CHAT_PROVIDER_OVERRIDE_PATH = join(CHAT_PROVIDER_OVERRIDE_DIR, 'ai-chat-provider.json');

function normalizeProviderOrder(values: string[]): ChatProviderName[] {
  const configuredProviders = values
    .map(normalizeChatProviderName)
    .filter((provider): provider is ChatProviderName => Boolean(provider));
  const providers: ChatProviderName[] = configuredProviders.length > 0 ? configuredProviders : ['ollama'];
  if (!providers.includes('ollama')) {
    providers.push('ollama');
  }
  return Array.from(new Set<ChatProviderName>(providers));
}

export function getRuntimeChatProviderOverridePath(): string {
  return CHAT_PROVIDER_OVERRIDE_PATH;
}

export function readRuntimeChatProviderOverride(): RuntimeChatProviderOverride | null {
  if (!existsSync(CHAT_PROVIDER_OVERRIDE_PATH)) {
    return null;
  }

  try {
    const parsed = JSON.parse(readFileSync(CHAT_PROVIDER_OVERRIDE_PATH, 'utf8')) as {
      provider?: unknown;
      providerOrder?: unknown;
      updatedAt?: unknown;
    };
    const rawOrder = Array.isArray(parsed.providerOrder) ? parsed.providerOrder : [parsed.provider];
    const validOrder = rawOrder.filter((value): value is string => typeof value === 'string');
    if (validOrder.length === 0) {
      return null;
    }

    const providerOrder = normalizeProviderOrder(validOrder);
    const provider = providerOrder[0] ?? 'ollama';
    return {
      provider,
      providerOrder,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch (error) {
    console.warn('[ai-provider] Ignoring invalid chat provider override:', getErrorMessage(error));
    return null;
  }
}

export function writeRuntimeChatProviderOverride(provider: ChatProviderName): RuntimeChatProviderOverride {
  const providerOrder = provider === 'ollama'
    ? normalizeProviderOrder(['ollama'])
    : normalizeProviderOrder([provider, 'ollama']);
  const override: RuntimeChatProviderOverride = {
    provider: providerOrder[0] ?? 'ollama',
    providerOrder,
    updatedAt: new Date().toISOString(),
  };
  mkdirSync(CHAT_PROVIDER_OVERRIDE_DIR, { recursive: true });
  writeFileSync(CHAT_PROVIDER_OVERRIDE_PATH, `${JSON.stringify(override, null, 2)}\n`, 'utf8');
  return override;
}

export function getConfiguredChatProviderOrder(): ChatProviderName[] {
  const runtimeOverride = readRuntimeChatProviderOverride();
  if (runtimeOverride) {
    return runtimeOverride.providerOrder;
  }
  return normalizeProviderOrder(env.AI_CHAT_PROVIDER_ORDER.split(','));
}

export function getConfiguredChatRuntimeModelName(ollamaFallbackModelName?: string | null): string {
  const primaryProvider = getConfiguredChatProviderOrder()[0];
  if (primaryProvider === '9router') {
    return env.NINEROUTER_CHAT_MODEL;
  }
  if (primaryProvider === 'openmodel') {
    return env.OPENMODEL_CHAT_MODEL;
  }
  return ollamaFallbackModelName?.trim() || env.OLLAMA_CHAT_MODEL;
}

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

export function getOpenModelBaseUrl(): string {
  return env.OPENMODEL_BASE_URL.trim().replace(/\/+$/, '') || 'https://api.openmodel.ai/v1';
}

export function getNineRouterBaseUrl(): string {
  return env.NINEROUTER_BASE_URL.trim().replace(/\/+$/, '') || 'http://localhost:20128/v1';
}

function createTimeoutFetch(timeoutMs: number, upstreamSignal?: AbortSignal): typeof fetch {
  return async (input, init = {}) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error(`AI provider request timed out after ${timeoutMs}ms.`)), timeoutMs);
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
  // Thinking models (gemma4, qwen3) think by default in Ollama: ~2,000 extra tokens per call and empty answers. Opt in only.
  // Models with named levels (gpt-oss: low/medium/high) cannot turn it off; Ollama then uses their lowest level.
  const think = options.think ?? false;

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
      think: input.think ?? false, // see getChatModel: thinking is opt-in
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
