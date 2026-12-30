import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  countWorkspaceStrings,
  listWorkspaceStrings,
  type WorkspaceAiScoreFilter,
  type WorkspaceContentFilter,
  WORKSPACE_CONTENT_FILTERS,
  WORKSPACE_SORTS,
} from '@/services/workspace.service';
import { DatabaseError, formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

const WORKSPACE_COUNT_DEDUPE_TTL_MS = 5000;
const WORKSPACE_LIST_DEDUPE_TTL_MS = 2000;

type WorkspaceCountsPayload = Awaited<ReturnType<typeof countWorkspaceStrings>>;
type WorkspaceListPayload = Awaited<ReturnType<typeof listWorkspaceStrings>>;

type WorkspaceRequestCacheEntry<T> = {
  expiresAt: number;
  promise: Promise<T>;
};

const countRequestCache = new Map<string, WorkspaceRequestCacheEntry<WorkspaceCountsPayload>>();
const listRequestCache = new Map<string, WorkspaceRequestCacheEntry<WorkspaceListPayload>>();

function compactRequestCache<T>(cache: Map<string, WorkspaceRequestCacheEntry<T>>, now = Date.now()) {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
    }
  }
}

function getWorkspaceRequestWithDedupe<T>(
  cache: Map<string, WorkspaceRequestCacheEntry<T>>,
  key: string,
  ttlMs: number,
  load: () => Promise<T>
) {
  const now = Date.now();
  compactRequestCache(cache, now);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  const promise = load();
  cache.set(key, {
    expiresAt: Number.POSITIVE_INFINITY,
    promise,
  });

  promise.then(
    () => {
      const current = cache.get(key);
      if (current?.promise !== promise) return;
      current.expiresAt = Date.now() + ttlMs;
      windowlessSetTimeout(() => {
        const latest = cache.get(key);
        if (latest?.promise === promise && latest.expiresAt <= Date.now()) {
          cache.delete(key);
        }
      }, ttlMs);
    },
    () => {
      if (cache.get(key)?.promise === promise) {
        cache.delete(key);
      }
    }
  );

  return promise;
}

function getWorkspaceCountsWithDedupe(key: string, load: () => Promise<WorkspaceCountsPayload>) {
  return getWorkspaceRequestWithDedupe(countRequestCache, key, WORKSPACE_COUNT_DEDUPE_TTL_MS, load);
}

function getWorkspaceListWithDedupe(key: string, load: () => Promise<WorkspaceListPayload>) {
  return getWorkspaceRequestWithDedupe(listRequestCache, key, WORKSPACE_LIST_DEDUPE_TTL_MS, load);
}

function windowlessSetTimeout(callback: () => void, ms: number) {
  const timeout = setTimeout(callback, ms);
  if (typeof timeout === 'object' && 'unref' in timeout && typeof timeout.unref === 'function') {
    timeout.unref();
  }
}

function isTransientWorkspaceCountError(error: unknown): boolean {
  if (!(error instanceof DatabaseError)) return false;
  const original = error.originalError instanceof Error ? error.originalError : null;
  const text = `${error.message}\n${original?.message ?? ''}`;
  return /shared memory|dynamic shared area|No space left on device|timeout|canceling statement|could not serialize|deadlock/i.test(text);
}

const WORKSPACE_STATUS_FILTERS = [
  'pending',
  'ai_translated',
  'human_edited',
  'approved',
  'rejected',
  'needs_review',
  'not_translated',
  'draft',
  'ai_suggested',
] as const;

const WORKSPACE_SOURCE_STATE_FILTERS = [
  'active',
  'missing',
  'changed',
  'new',
  'target_new',
  'target_changed',
  'target_candidate_added',
  'target_unchanged',
] as const;

const searchSchema = z.object({
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
  packs: z.string().trim().optional(),
  status: z.enum(WORKSPACE_STATUS_FILTERS).optional(),
  sourceState: z.enum(WORKSPACE_SOURCE_STATE_FILTERS).optional(),
  aiScore: z.enum(['all', 'evaluated', 'pending', 'high_confidence', 'low_confidence']).optional(),
  content: z.enum(WORKSPACE_CONTENT_FILTERS).optional(),
  sort: z.enum(WORKSPACE_SORTS).optional(),
  search: z.string().trim().max(300).optional(),
  cursor: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
  deferCounts: z.enum(['1', 'true']).optional(),
  countsOnly: z.enum(['1', 'true']).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const parsed = searchSchema.parse({
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      packs: request.nextUrl.searchParams.get('packs') ?? undefined,
      status: request.nextUrl.searchParams.get('status') || undefined,
      sourceState: request.nextUrl.searchParams.get('sourceState') || undefined,
      aiScore: request.nextUrl.searchParams.get('aiScore') || undefined,
      content: request.nextUrl.searchParams.get('content') || undefined,
      sort: request.nextUrl.searchParams.get('sort') || undefined,
      search: request.nextUrl.searchParams.get('search') || undefined,
      cursor: request.nextUrl.searchParams.get('cursor') || undefined,
      page: request.nextUrl.searchParams.get('page') || undefined,
      limit: request.nextUrl.searchParams.get('limit') || undefined,
      pageSize: request.nextUrl.searchParams.get('pageSize') || undefined,
      deferCounts: request.nextUrl.searchParams.get('deferCounts') || undefined,
      countsOnly: request.nextUrl.searchParams.get('countsOnly') || undefined,
    });

    const queryInput = {
      projectId: parsed.projectId,
      fileId: parsed.fileId,
      packs: parsed.packs !== undefined
        ? parsed.packs.split(',').map((pack) => pack.trim()).filter(Boolean)
        : undefined,
      status: parsed.status,
      sourceState: parsed.sourceState,
      aiScore: parsed.aiScore as WorkspaceAiScoreFilter | undefined,
      content: parsed.content as WorkspaceContentFilter | undefined,
      sort: parsed.sort,
      editorId: await resolveRequestActor(request),
      search: parsed.search,
      limit: parsed.limit ?? parsed.pageSize,
    };

    if (parsed.countsOnly !== undefined) {
      try {
        const counts = await getWorkspaceCountsWithDedupe(request.nextUrl.searchParams.toString(), () =>
          countWorkspaceStrings(queryInput)
        );
        return NextResponse.json({ success: true, ...counts, countsOnly: true });
      } catch (error) {
        if (isTransientWorkspaceCountError(error)) {
          return NextResponse.json({
            success: true,
            countsOnly: true,
            countsUnavailable: true,
            countsUnavailableReason: 'Workspace exact counts are temporarily unavailable; the visible list remains usable.',
          });
        }
        throw error;
      }
    }

    const result = await getWorkspaceListWithDedupe(
      `${queryInput.editorId}|${request.nextUrl.searchParams.toString()}`,
      () =>
        listWorkspaceStrings({
          ...queryInput,
          cursor: parsed.cursor,
          page: parsed.page,
          deferCounts: parsed.deferCounts !== undefined,
        })
    );
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
