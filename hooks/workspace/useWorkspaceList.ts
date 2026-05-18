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
  sourceImportState?: string | null;
  targetImportState?: string | null;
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
  countsDeferred?: boolean;
  page?: number;
  pageSize?: number;
  totalPages?: number;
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
const DEFAULT_WORKSPACE_PAGE_SIZE = 50;
const MIN_WORKSPACE_PAGE_SIZE = 10;
const MAX_WORKSPACE_PAGE_SIZE = 500;

function clampWorkspacePageSize(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_WORKSPACE_PAGE_SIZE;
  return Math.min(MAX_WORKSPACE_PAGE_SIZE, Math.max(MIN_WORKSPACE_PAGE_SIZE, Math.floor(value)));
}

export function useWorkspaceList(input: {
  projectId: string | null;
  fileId: string | null;
  packs?: string[];
  status?: string;
  sourceState?:
    | 'active'
    | 'missing'
    | 'changed'
    | 'new'
    | 'target_new'
    | 'target_changed'
    | 'target_candidate_added'
    | 'target_unchanged';
  aiScore?: string;
  content?: string;
  search?: string;
  refreshToken?: number;
  limit?: number;
  pageSize?: number;
  suspend?: boolean;
  deferCounts?: boolean;
}) {
  const [page, setPageState] = useState(1);
  const [pageSize, setPageSizeState] = useState(() => clampWorkspacePageSize(input.pageSize ?? input.limit));
  const packsKey = input.packs === undefined ? 'all-packs' : input.packs.join(',');
  const hasPacksParam = input.packs !== undefined;
  const searchKey = input.search?.trim() ?? '';
  const statusKey = input.status ?? 'all';
  const sourceStateKey = input.sourceState ?? 'all';
  const aiScoreKey = input.aiScore ?? 'all';
  const contentKey = input.content ?? 'all';
  const listModeKey = input.deferCounts ? 'deferred-counts' : 'counted';
  const [items, setItems] = useState<WorkspaceListItemHook[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [scopeTotal, setScopeTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [emptyReason, setEmptyReason] = useState<WorkspaceEmptyReason>('none');
  const [resolvedScope, setResolvedScope] = useState<ResolvedWorkspaceScope | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [listState, setListState] = useState<WorkspaceListState>({ kind: 'idle' });
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [optimisticProcessingIds, setOptimisticProcessingIds] = useState<string[]>([]);
  const requestAbortRef = useRef<AbortController | null>(null);
  const requestSequenceRef = useRef(0);
  const itemsRef = useRef<WorkspaceListItemHook[]>([]);
  const emptyReasonRef = useRef<WorkspaceEmptyReason>('none');
  const hasMountedRefreshRef = useRef(false);
  const lastRefreshScopeKeyRef = useRef<string | null>(null);
  const lastLoadedBaseScopeKeyRef = useRef<string | null>(null);
  const baseScopeKey =
    input.projectId && input.fileId
      ? `${input.projectId}:${input.fileId}:${packsKey}:${statusKey}:${sourceStateKey}:${aiScoreKey}:${contentKey}:${searchKey}`
      : null;
  const scopeKey = baseScopeKey ? `${baseScopeKey}:${listModeKey}:page=${page}:size=${pageSize}` : null;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    emptyReasonRef.current = emptyReason;
  }, [emptyReason]);

  const loadPage = useCallback(
    async (reason: 'scope' | 'refresh') => {
      if (input.suspend) {
        requestSequenceRef.current += 1;
        requestAbortRef.current?.abort();
        if (!hasLoadedOnce && itemsRef.current.length === 0) {
          setListState({ kind: 'loading' });
        }
        return;
      }

      if (!input.projectId || !input.fileId) {
        requestSequenceRef.current += 1;
        requestAbortRef.current?.abort();
        lastLoadedBaseScopeKeyRef.current = null;
        startTransition(() => {
          setItems([]);
          setTotalItems(0);
          setScopeTotal(0);
          setTotalPages(1);
          setNextCursor(null);
          setHasMore(false);
          setEmptyReason('none');
          setResolvedScope(null);
          setListState({ kind: 'idle' });
          setHasLoadedOnce(false);
        });
        return;
      }

      if (reason === 'scope' && lastLoadedBaseScopeKeyRef.current !== baseScopeKey) {
        lastLoadedBaseScopeKeyRef.current = baseScopeKey;
        if (page !== 1) {
          setPageState(1);
          return;
        }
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

      if ((reason === 'refresh' || reason === 'scope') && (itemsRef.current.length > 0 || emptyReasonRef.current !== 'none')) {
        setListState({ kind: 'refetching' });
      } else {
        setListState({ kind: 'loading' });
      }

      try {
        const params = new URLSearchParams({
          projectId: input.projectId,
          fileId: input.fileId,
          page: String(page),
          pageSize: String(pageSize),
          limit: String(pageSize),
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

        if (aiScoreKey !== 'all') {
          params.set('aiScore', aiScoreKey);
        }

        if (contentKey !== 'all') {
          params.set('content', contentKey);
        }

        if (searchKey) {
          params.set('search', searchKey);
        }

        if (input.deferCounts) {
          params.set('deferCounts', '1');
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
        const nextTotalPages = Math.max(1, payload.totalPages ?? (Math.ceil(nextFilteredTotal / pageSize) || 1));
        const nextEmptyReason =
          nextItems.length === 0 ? payload.emptyReason ?? (nextScopeTotal > 0 ? 'filtered' : 'truly_empty') : 'none';

        if (page > nextTotalPages) {
          setPageState(nextTotalPages);
          return;
        }

        startTransition(() => {
          if (requestSequenceRef.current !== requestId) return;
          setItems(nextItems);
          setTotalItems(nextFilteredTotal);
          setScopeTotal(nextScopeTotal);
          setTotalPages(nextTotalPages);
          setResolvedScope(payload.resolvedScope ?? null);
          setNextCursor(payload.nextCursor ?? null);
          setHasMore(page < nextTotalPages);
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
      }
    },
    [
      baseScopeKey,
      hasLoadedOnce,
      hasPacksParam,
      input.deferCounts,
      input.fileId,
      input.projectId,
      input.sourceState,
      input.suspend,
      page,
      pageSize,
      packsKey,
      searchKey,
      statusKey,
      aiScoreKey,
      contentKey,
    ]
  );

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      void loadPage('scope');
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
      void loadPage('refresh');
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
    };
  }, [input.refreshToken, loadPage, scopeKey]);

  const setPage = useCallback((nextPage: number) => {
    setPageState(Math.max(1, Math.floor(nextPage || 1)));
  }, []);

  const setPageSize = useCallback((nextPageSize: number) => {
    setPageSizeState(clampWorkspacePageSize(nextPageSize));
    setPageState(1);
  }, []);

  const refreshPage = useCallback(() => loadPage('refresh'), [loadPage]);

  const loadMore = useCallback(async () => {
    if (listState.kind !== 'ready' || !hasMore) return;
    setPageState((current) => current + 1);
  }, [hasMore, listState.kind]);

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
  const refresh = useCallback(() => loadPage('refresh'), [loadPage]);

  return {
    items,
    setItems,
    totalItems,
    scopeTotal,
    page,
    pageSize,
    totalPages,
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
    setPage,
    setPageSize,
    refreshPage,
    removeItem,
    removeItems,
    markProcessing,
    clearProcessing,
    replaceItem,
    processingIds,
    refresh,
  };
}
