import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedWorkspaceScope, TranslationStatus, WorkspaceEmptyReason } from '@/types';

export interface WorkspaceListItemHook {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
  translatedText: string;
  instanceId: string;
  dlcTag: string;
  sourceScopeKind: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  confidenceScore: number | null;
  version: number;
  lastEditedBy: string;
  updatedAt: string;
  fileId: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
}

type WorkspaceListResponse = {
  success: boolean;
  data?: WorkspaceListItemHook[];
  total?: number;
  filteredTotal?: number;
  scopeTotal?: number;
  nextCursor?: number | null;
  hasMore?: boolean;
  emptyReason?: WorkspaceEmptyReason;
  resolvedScope?: ResolvedWorkspaceScope;
  error?: { message?: string };
};

export type WorkspaceListState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'empty'; emptyReason: WorkspaceEmptyReason }
  | { kind: 'refetching' }
  | { kind: 'error'; message: string };

export function useWorkspaceList(input: {
  projectId: string | null;
  fileId: string | null;
  packs?: string[];
  status?: string;
  search?: string;
  refreshToken?: number;
  limit?: number;
}) {
  const limit = input.limit ?? 100;
  const [items, setItems] = useState<WorkspaceListItemHook[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [scopeTotal, setScopeTotal] = useState(0);
  const [emptyReason, setEmptyReason] = useState<WorkspaceEmptyReason>('none');
  const [resolvedScope, setResolvedScope] = useState<ResolvedWorkspaceScope | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [listState, setListState] = useState<WorkspaceListState>({ kind: 'idle' });
  const [optimisticProcessingIds, setOptimisticProcessingIds] = useState<string[]>([]);
  const requestAbortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);
  const itemsRef = useRef<WorkspaceListItemHook[]>([]);
  const hasMountedRefreshRef = useRef(false);
  const lastRefreshScopeKeyRef = useRef<string | null>(null);
  const scopeKey =
    input.projectId && input.fileId
      ? `${input.projectId}:${input.fileId}:${input.packs?.join(',') ?? 'all-packs'}:${input.status ?? 'all'}:${input.search?.trim() ?? ''}`
      : null;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const loadPage = useCallback(
    async (cursor: number | null, append: boolean, reason: 'scope' | 'refresh' | 'append') => {
      if (!input.projectId || !input.fileId) {
        requestAbortRef.current?.abort();
        startTransition(() => {
          setItems([]);
          setTotalItems(0);
          setScopeTotal(0);
          setNextCursor(null);
          setHasMore(false);
          setEmptyReason('none');
          setResolvedScope(null);
          setListState({ kind: 'idle' });
        });
        return;
      }

      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;

      if (reason === 'append') {
        loadingMoreRef.current = true;
      } else if (reason === 'refresh' && itemsRef.current.length > 0) {
        setListState({ kind: 'refetching' });
      } else {
        setListState({ kind: 'loading' });
      }

      try {
        const params = new URLSearchParams({
          projectId: input.projectId,
          fileId: input.fileId,
          limit: String(limit),
        });

        if (input.status && input.status !== 'all') {
          params.set('status', input.status);
        }

        if (input.packs !== undefined) {
          params.set('packs', input.packs.join(','));
        }

        if (input.search?.trim()) {
          params.set('search', input.search.trim());
        }

        if (cursor) {
          params.set('cursor', String(cursor));
        }

        const response = await fetch(`/api/workspace/strings?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = (await response.json()) as WorkspaceListResponse;

        if (!response.ok || !payload.success || !payload.data || !payload.resolvedScope) {
          throw new Error(payload.error?.message || 'Failed to load workspace strings.');
        }

        const nextItems = payload.data;
        const nextFilteredTotal = payload.filteredTotal ?? payload.total ?? nextItems.length;
        const nextScopeTotal = payload.scopeTotal ?? nextFilteredTotal;
        const nextEmptyReason =
          nextItems.length === 0 ? payload.emptyReason ?? (nextScopeTotal > 0 ? 'filtered' : 'truly_empty') : 'none';

        startTransition(() => {
          setItems((current) => (append ? [...current, ...nextItems] : nextItems));
          setTotalItems(nextFilteredTotal);
          setScopeTotal(nextScopeTotal);
          setResolvedScope(payload.resolvedScope ?? null);
          setNextCursor(payload.nextCursor ?? null);
          setHasMore(Boolean(payload.hasMore));
          setEmptyReason(nextEmptyReason);
          setListState(
            nextItems.length > 0 ? { kind: 'ready' } : { kind: 'empty', emptyReason: nextEmptyReason }
          );
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }

        const message =
          error instanceof Error ? error.message : 'Failed to load workspace strings.';
        setListState({ kind: 'error', message });
      } finally {
        if (reason === 'append') {
          loadingMoreRef.current = false;
        }
      }
    },
    [input.fileId, input.packs, input.projectId, input.search, input.status, limit]
  );

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      void loadPage(null, false, 'scope');
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
      requestAbortRef.current?.abort();
    };
  }, [loadPage, scopeKey]);

  useEffect(() => {
    if (!scopeKey || input.refreshToken === undefined) {
      lastRefreshScopeKeyRef.current = scopeKey;
      return;
    }

    if (lastRefreshScopeKeyRef.current !== scopeKey) {
      lastRefreshScopeKeyRef.current = scopeKey;
      hasMountedRefreshRef.current = true;
      return;
    }

    if (!hasMountedRefreshRef.current) {
      hasMountedRefreshRef.current = true;
      return;
    }

    const kickoff = window.setTimeout(() => {
      void loadPage(null, false, 'refresh');
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
    };
  }, [input.refreshToken, loadPage, scopeKey]);

  const loadMore = useCallback(async () => {
    if (listState.kind !== 'ready' || !hasMore || !nextCursor || loadingMoreRef.current) {
      return;
    }

    await loadPage(nextCursor, true, 'append');
  }, [hasMore, listState.kind, loadPage, nextCursor]);

  const processingIds = useMemo(
    () => [...new Set([...optimisticProcessingIds])],
    [optimisticProcessingIds]
  );

  const listLoading = listState.kind === 'loading';
  const listRefetching = listState.kind === 'refetching';
  const listError = listState.kind === 'error' ? listState.message : null;

  return {
    items,
    setItems,
    totalItems,
    scopeTotal,
    emptyReason,
    resolvedScope,
    nextCursor,
    hasMore,
    listLoading,
    listRefetching,
    listError,
    listState,
    optimisticProcessingIds,
    setOptimisticProcessingIds,
    loadMore,
    removeItem: (id: string) =>
      startTransition(() => {
        setItems((current) => current.filter((item) => item.id !== id));
        setOptimisticProcessingIds((current) => current.filter((value) => value !== id));
        setTotalItems((current) => Math.max(0, current - 1));
        setScopeTotal((current) => Math.max(0, current - 1));
      }),
    removeItems: (ids: string[]) =>
      startTransition(() => {
        const deleted = new Set(ids);
        setItems((current) => current.filter((item) => !deleted.has(item.id)));
        setOptimisticProcessingIds((current) => current.filter((value) => !deleted.has(value)));
        setTotalItems((current) => Math.max(0, current - ids.length));
        setScopeTotal((current) => Math.max(0, current - ids.length));
      }),
    markProcessing: (ids: string[]) =>
      startTransition(() => {
        setOptimisticProcessingIds((current) => [...new Set([...current, ...ids])]);
      }),
    clearProcessing: (ids: string[]) =>
      startTransition(() => {
        const remove = new Set(ids);
        setOptimisticProcessingIds((current) => current.filter((value) => !remove.has(value)));
      }),
    replaceItem: (id: string, patch: Partial<WorkspaceListItemHook>) =>
      startTransition(() => {
        setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      }),
    processingIds,
    refresh: () => loadPage(null, false, 'refresh'),
  };
}
