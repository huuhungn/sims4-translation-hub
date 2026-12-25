import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '@/lib/env';
import { OllamaError, getErrorMessage } from '@/lib/errors';

export type ChatProviderName = 'ollama' | 'openmodel' | '9router';

export interface RuntimeChatProviderOverride {
  provider: ChatProviderName;
  providerOrder: ChatProviderName[];
  updatedAt: string;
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

export function getModelCheckCacheKey(modelName: string): string {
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

export function getOpenModelBaseUrl(): string {
  return env.OPENMODEL_BASE_URL.trim().replace(/\/+$/, '') || 'https://api.openmodel.ai/v1';
}

export function getNineRouterBaseUrl(): string {
  return env.NINEROUTER_BASE_URL.trim().replace(/\/+$/, '') || 'http://localhost:20128/v1';
}

export function createTimeoutFetch(timeoutMs: number, upstreamSignal?: AbortSignal): typeof fetch {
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
