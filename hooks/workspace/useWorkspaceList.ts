import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedWorkspaceScope, TranslationStatus, WorkspaceEmptyReason } from '@/types';

export type WorkspaceDisplayStatus =
  | 'not_translated'
  | 'draft'
  | 'ai_suggested'
  | 'needs_review'
  | 'approved'
  | 'rejected';

export interface WorkspaceListItemHook {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
  sourceLifecycle: 'active' | 'missing';
  sourceMissingSince: string | null;
  sourceContentChanged: boolean;
  previousSourceText: string | null;
  currentSourceText: string;
  sourceChangeSummary: {
    changed: boolean;
    missing: boolean;
    previousText: string | null;
    currentText: string;
  };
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
  displayStatus: WorkspaceDisplayStatus;
  hasSuggestions: boolean;
  aiProcessing: boolean;
  aiProcessingSuggestionId: number | null;
  humanDraftSuggestionId: number | null;
  humanDraftText: string | null;
  suggestionCount: number;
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
  nextCursor?: string | null;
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

const WORKSPACE_LIST_TIMEOUT_MS = 15000;

export function useWorkspaceList(input: {
  projectId: string | null;
  fileId: string | null;
  packs?: string[];
  status?: string;
  sourceState?: 'active' | 'missing' | 'changed';
  search?: string;
  refreshToken?: number;
  limit?: number;
}) {
  const limit = input.limit ?? 100;
  const packsKey = input.packs === undefined ? 'all-packs' : input.packs.join(',');
  const hasPacksParam = input.packs !== undefined;
  const searchKey = input.search?.trim() ?? '';
  const statusKey = input.status ?? 'all';
  const sourceStateKey = input.sourceState ?? 'all';
  const [items, setItems] = useState<WorkspaceListItemHook[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [scopeTotal, setScopeTotal] = useState(0);
  const [emptyReason, setEmptyReason] = useState<WorkspaceEmptyReason>('none');
  const [resolvedScope, setResolvedScope] = useState<ResolvedWorkspaceScope | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [listState, setListState] = useState<WorkspaceListState>({ kind: 'idle' });
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [optimisticProcessingIds, setOptimisticProcessingIds] = useState<string[]>([]);
  const requestAbortRef = useRef<AbortController | null>(null);
  const requestSequenceRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const itemsRef = useRef<WorkspaceListItemHook[]>([]);
  const emptyReasonRef = useRef<WorkspaceEmptyReason>('none');
  const hasMountedRefreshRef = useRef(false);
  const lastRefreshScopeKeyRef = useRef<string | null>(null);
  const scopeKey =
    input.projectId && input.fileId
      ? `${input.projectId}:${input.fileId}:${packsKey}:${statusKey}:${sourceStateKey}:${searchKey}`
      : null;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    emptyReasonRef.current = emptyReason;
  }, [emptyReason]);

  const loadPage = useCallback(
    async (cursor: string | null, append: boolean, reason: 'scope' | 'refresh' | 'append') => {
      if (!input.projectId || !input.fileId) {
        requestSequenceRef.current += 1;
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
          setHasLoadedOnce(false);
        });
        return;
      }

      const requestId = requestSequenceRef.current + 1;
      requestSequenceRef.current = requestId;
      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, WORKSPACE_LIST_TIMEOUT_MS);

      if (reason === 'append') {
        loadingMoreRef.current = true;
      } else if ((reason === 'refresh' || reason === 'scope') && (itemsRef.current.length > 0 || emptyReasonRef.current !== 'none')) {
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

        if (statusKey !== 'all') {
          params.set('status', statusKey);
        }

        if (input.sourceState) {
          params.set('sourceState', input.sourceState);
        }

        if (hasPacksParam) {
          params.set('packs', packsKey);
        }

        if (searchKey) {
          params.set('search', searchKey);
        }

        if (cursor) {
          params.set('cursor', cursor);
        }

        const response = await fetch(`/api/workspace/strings?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = (await response.json()) as WorkspaceListResponse;

        if (requestSequenceRef.current !== requestId) {
          return;
        }

        if (!response.ok || !payload.success || !payload.data || !payload.resolvedScope) {
          throw new Error(payload.error?.message || 'Failed to load workspace strings.');
        }

        const nextItems = payload.data;
        const nextFilteredTotal = payload.filteredTotal ?? payload.total ?? nextItems.length;
        const nextScopeTotal = payload.scopeTotal ?? nextFilteredTotal;
        const nextEmptyReason =
          nextItems.length === 0 ? payload.emptyReason ?? (nextScopeTotal > 0 ? 'filtered' : 'truly_empty') : 'none';

        startTransition(() => {
          if (requestSequenceRef.current !== requestId) return;
          setItems((current) => (append ? [...current, ...nextItems] : nextItems));
          setTotalItems(nextFilteredTotal);
          setScopeTotal(nextScopeTotal);
          setResolvedScope(payload.resolvedScope ?? null);
          setNextCursor(payload.nextCursor ?? null);
          setHasMore(Boolean(payload.hasMore));
          setEmptyReason(nextEmptyReason);
          setHasLoadedOnce(true);
          setListState(
            nextItems.length > 0 ? { kind: 'ready' } : { kind: 'empty', emptyReason: nextEmptyReason }
          );
        });
      } catch (error) {
        if (requestSequenceRef.current !== requestId) {
          return;
        }

        if (error instanceof Error && error.name === 'AbortError' && !timedOut) {
          return;
        }

        const message =
          timedOut
            ? 'Workspace strings request timed out. The page is still usable; retry the workspace load.'
            : error instanceof Error
              ? error.message
              : 'Failed to load workspace strings.';
        setListState({ kind: 'error', message });
      } finally {
        window.clearTimeout(timeout);
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
        if (reason === 'append' && requestSequenceRef.current === requestId) {
          loadingMoreRef.current = false;
        }
      }
    },
    [hasPacksParam, input.fileId, input.projectId, input.sourceState, limit, packsKey, searchKey, statusKey]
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
    () => [
      ...new Set([
        ...items.filter((item) => item.aiProcessing).map((item) => item.id),
        ...optimisticProcessingIds,
      ]),
    ],
    [items, optimisticProcessingIds]
  );

  const listLoading = listState.kind === 'loading';
  const listRefetching = listState.kind === 'refetching';
  const listError = listState.kind === 'error' ? listState.message : null;
  const removeItem = useCallback(
    (id: string) =>
      startTransition(() => {
        setItems((current) => current.filter((item) => item.id !== id));
        setOptimisticProcessingIds((current) => current.filter((value) => value !== id));
        setTotalItems((current) => Math.max(0, current - 1));
        setScopeTotal((current) => Math.max(0, current - 1));
      }),
    []
  );
  const removeItems = useCallback(
    (ids: string[]) =>
      startTransition(() => {
        const deleted = new Set(ids);
        setItems((current) => current.filter((item) => !deleted.has(item.id)));
        setOptimisticProcessingIds((current) => current.filter((value) => !deleted.has(value)));
        setTotalItems((current) => Math.max(0, current - ids.length));
        setScopeTotal((current) => Math.max(0, current - ids.length));
      }),
    []
  );
  const markProcessing = useCallback(
    (ids: string[]) =>
      startTransition(() => {
        setOptimisticProcessingIds((current) => [...new Set([...current, ...ids])]);
      }),
    []
  );
  const clearProcessing = useCallback(
    (ids: string[]) =>
      startTransition(() => {
        const remove = new Set(ids);
        setOptimisticProcessingIds((current) => current.filter((value) => !remove.has(value)));
      }),
    []
  );
  const replaceItem = useCallback(
    (id: string, patch: Partial<WorkspaceListItemHook>) =>
      startTransition(() => {
        const patchEntries = Object.entries(patch);
        if (patchEntries.length === 0) return;

        setItems((current) => {
          let changed = false;
          const nextItems = current.map((item) => {
            if (item.id !== id) return item;
            const hasPatchChange = patchEntries.some(
              ([key, value]) => item[key as keyof WorkspaceListItemHook] !== value
            );
            if (!hasPatchChange) return item;
            changed = true;
            return { ...item, ...patch };
          });

          return changed ? nextItems : current;
        });
      }),
    []
  );
  const refresh = useCallback(() => loadPage(null, false, 'refresh'), [loadPage]);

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
    hasLoadedOnce,
    optimisticProcessingIds,
    setOptimisticProcessingIds,
    loadMore,
    removeItem,
    removeItems,
    markProcessing,
    clearProcessing,
    replaceItem,
    processingIds,
    refresh,
  };
}
