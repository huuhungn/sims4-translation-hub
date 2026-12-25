import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type QueryPrimitive = string | number | boolean | null | undefined;
export type QueryValue = QueryPrimitive | QueryPrimitive[];

export type ApiErrorPayload = {
  code?: string;
  message?: string;
  details?: unknown;
};

export type ApiEnvelope = {
  success?: boolean;
  data?: unknown;
  error?: ApiErrorPayload;
  [key: string]: unknown;
};

export type Sims4HubClientOptions = {
  baseUrl?: string;
  editorId?: string;
  adminPassword?: string;
  timeoutMs?: number;
};

export class Sims4HubHttpError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = 'Sims4HubHttpError';
    this.status = status;
    this.payload = payload;
  }
}

export class Sims4HubClient {
  private readonly baseUrl: string;
  private readonly editorId: string;
  private readonly adminPassword?: string;
  private readonly timeoutMs: number;

  constructor(options: Sims4HubClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.SIMS4_HUB_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
    this.editorId = options.editorId ?? process.env.SIMS4_MCP_EDITOR_ID ?? 'admin@sims4.local';
    this.adminPassword =
      options.adminPassword ??
      process.env.SIMS4_MCP_ADMIN_PASSWORD ??
      process.env.ADMIN_PASSWORD ??
      readRepoEnvValue('ADMIN_PASSWORD');
    this.timeoutMs = options.timeoutMs ?? parsePositiveInt(process.env.SIMS4_MCP_TIMEOUT_MS, 30000);
  }

  async get(path: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope> {
    return this.request('GET', path, { query });
  }

  async post(path: string, body?: unknown, query?: Record<string, QueryValue>): Promise<ApiEnvelope> {
    return this.request('POST', path, { body, query });
  }

  async patch(path: string, body?: unknown, query?: Record<string, QueryValue>): Promise<ApiEnvelope> {
    return this.request('PATCH', path, { body, query });
  }

  async delete(path: string, query?: Record<string, QueryValue>): Promise<ApiEnvelope> {
    return this.request('DELETE', path, { query });
  }

  runtimeInfo() {
    return {
      baseUrl: this.baseUrl,
      editorId: this.editorId,
      hasAdminAuth: Boolean(this.adminPassword),
      timeoutMs: this.timeoutMs,
    };
  }

  private async request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options: { body?: unknown; query?: Record<string, QueryValue> } = {}
  ): Promise<ApiEnvelope> {
    const url = new URL(`${this.baseUrl}${path}`);
    appendQuery(url, options.query);

    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-editor-id': this.editorId,
    };

    if (this.adminPassword) {
      const encoded = Buffer.from(`admin:${this.adminPassword}`).toString('base64');
      headers.authorization = `Basic ${encoded}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const init: RequestInit = { method, headers, signal: controller.signal };
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Sims4HubHttpError(
          `Sims 4 Translation Hub request timed out after ${this.timeoutMs}ms at ${url.origin}. Check app/worker health or increase SIMS4_MCP_TIMEOUT_MS.`,
          0,
          serializeUnknown(error)
        );
      }

      throw new Sims4HubHttpError(
        `Could not reach Sims 4 Translation Hub at ${url.origin}. Start the Next.js app or set SIMS4_HUB_BASE_URL.`,
        0,
        serializeUnknown(error)
      );
    } finally {
      clearTimeout(timeout);
    }

    const payload = await readPayload(response);
    const envelope = normalizeEnvelope(payload);
    if (!response.ok || envelope.success === false) {
      const message = envelope.error?.message ?? `Sims 4 Hub API request failed with HTTP ${response.status}.`;
      throw new Sims4HubHttpError(message, response.status, payload);
    }

    return envelope;
  }
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function appendQuery(url: URL, query?: Record<string, QueryValue>) {
  if (!query) return;

  for (const [key, rawValue] of Object.entries(query)) {
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    const cleanValues = values.filter((value): value is Exclude<QueryPrimitive, null | undefined> => {
      return value !== undefined && value !== null && value !== '';
    });

    if (cleanValues.length === 0) continue;

    url.searchParams.set(key, cleanValues.map(String).join(','));
  }
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { success: response.ok, data: text };
  }
}

function normalizeEnvelope(payload: unknown): ApiEnvelope {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return payload as ApiEnvelope;
  }

  return { success: true, data: payload };
}

function serializeUnknown(error: unknown): unknown {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }

  return error;
}

function readRepoEnvValue(name: string): string | undefined {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(moduleDir, '../../..', '.env'),
  ];

  for (const filePath of candidates) {
    try {
      const text = readFileSync(filePath, 'utf8');
      const line = text
        .split(/\r?\n/)
        .find((entry) => entry.trim().startsWith(`${name}=`));
      if (!line) continue;

      const value = line
        .slice(line.indexOf('=') + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (value) {
        // stderr only: stdout carries the MCP protocol.
        console.error(
          `[sims4-hub-mcp] ${name} was read from ${filePath}. This fallback is deprecated: pass SIMS4_MCP_ADMIN_PASSWORD in the MCP client env.`
        );
      }
      return value;
    } catch {
      // Missing .env files are normal when clients inject env directly.
    }
  }

  return undefined;
}
