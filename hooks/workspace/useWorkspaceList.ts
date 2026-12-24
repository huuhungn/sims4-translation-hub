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

type LoadedWorkspaceListResponse = WorkspaceListResponse & {
  data: WorkspaceListItemHook[];
  resolvedScope: ResolvedWorkspaceScope;
};

type WorkspaceCountsResponse = {
  success: boolean;
  total?: number;
  filteredTotal?: number;
  scopeTotal?: number;
  pageSize?: number;
  totalPages?: number;
  emptyReason?: WorkspaceEmptyReason;
  resolvedScope?: ResolvedWorkspaceScope;
  countsOnly?: boolean;
  countsUnavailable?: boolean;
  countsUnavailableReason?: string;
  error?: { message?: string };
};

type ExactWorkspaceCounts = {
  key: string;
  filteredTotal?: number;
  scopeTotal?: number;
  totalPages?: number;
  emptyReason?: WorkspaceEmptyReason;
  resolvedScope?: ResolvedWorkspaceScope;
};

export type WorkspaceListState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  /** refreshError: the last reload failed, so the rows are from the load before it. */
  | { kind: 'ready'; refreshError?: string }
  | { kind: 'empty'; emptyReason: WorkspaceEmptyReason }
  | { kind: 'refetching' }
  | { kind: 'error'; message: string };

export function getFailedListState(input: { hasItems: boolean; timedOut: boolean; error: unknown }): WorkspaceListState {
  const message = input.timedOut
    ? 'Yêu cầu tải danh sách chuỗi bị quá thời gian.'
    : input.error instanceof Error
      ? input.error.message
      : 'Không tải được danh sách chuỗi.';
  return input.hasItems
    ? { kind: 'ready', refreshError: `${message.replace(/[.\s]+$/, '')}. Đang giữ trang đã tải gần nhất, có thể không khớp bộ lọc hay số trang đang chọn.` }
    : { kind: 'error', message };
}

const WORKSPACE_LIST_TIMEOUT_MS = 15000;
const WORKSPACE_LIST_MAX_RETRIES = 2;
const WORKSPACE_LIST_RETRY_DELAY_MS = 500;
const WORKSPACE_COUNTS_TIMEOUT_MS = 30000;
const WORKSPACE_COUNTS_MAX_RETRIES = 2;
const WORKSPACE_COUNTS_RETRY_DELAY_MS = 350;
const DEFAULT_WORKSPACE_PAGE_SIZE = 50;
const MIN_WORKSPACE_PAGE_SIZE = 10;
const MAX_WORKSPACE_PAGE_SIZE = 500;

function clampWorkspacePageSize(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_WORKSPACE_PAGE_SIZE;
  return Math.min(MAX_WORKSPACE_PAGE_SIZE, Math.max(MIN_WORKSPACE_PAGE_SIZE, Math.floor(value)));
}

function createWorkspaceCountAbortError(): Error {
  const error = new Error('Workspace count request was cancelled.');
  error.name = 'AbortError';
  return error;
}

function createWorkspaceListAbortError(): Error {
  const error = new Error('Workspace list request was cancelled.');
  error.name = 'AbortError';
  return error;
}

function isTransientWorkspaceRequestStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function isRetryableWorkspaceCountError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  const status = (error as Error & { status?: number }).status;
  return typeof status === 'number' && isTransientWorkspaceRequestStatus(status);
}

function waitForWorkspaceCountRetry(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function isRetryableWorkspaceListError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  const status = (error as Error & { status?: number }).status;
  return typeof status === 'number' && isTransientWorkspaceRequestStatus(status);
}

function waitForWorkspaceListRetry(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function fetchWorkspaceListWithRetry(input: {
  url: string;
  parentSignal: AbortSignal;
  isCurrent: () => boolean;
  markTimedOut: () => void;
}): Promise<LoadedWorkspaceListResponse> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= WORKSPACE_LIST_MAX_RETRIES; attempt += 1) {
    if (input.parentSignal.aborted || !input.isCurrent()) {
      throw createWorkspaceListAbortError();
    }

    const attemptController = new AbortController();
    const abortAttempt = () => attemptController.abort();
    input.parentSignal.addEventListener('abort', abortAttempt, { once: true });
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      input.markTimedOut();
      attemptController.abort();
    }, WORKSPACE_LIST_TIMEOUT_MS);

    try {
      const response = await fetch(input.url, {
        cache: 'no-store',
        signal: attemptController.signal,
      });
      const payload = (await response.json()) as WorkspaceListResponse;

      if (!response.ok || !payload.success || !payload.data || !payload.resolvedScope) {
        const error = new Error(payload.error?.message || 'Không tải được danh sách chuỗi.') as Error & {
          status?: number;
        };
        error.status = response.status;
        throw error;
      }

      return payload as LoadedWorkspaceListResponse;
    } catch (error) {
      if (input.parentSignal.aborted || !input.isCurrent()) {
        throw createWorkspaceListAbortError();
      }

      lastError = timedOut ? new Error('Yêu cầu tải danh sách chuỗi bị quá thời gian.') : error;
      if (attempt < WORKSPACE_LIST_MAX_RETRIES && isRetryableWorkspaceListError(error)) {
        await waitForWorkspaceListRetry(WORKSPACE_LIST_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }

      throw lastError;
    } finally {
      window.clearTimeout(timeout);
      input.parentSignal.removeEventListener('abort', abortAttempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Không tải được danh sách chuỗi.');
}

async function fetchWorkspaceCountsWithRetry(input: {
  url: string;
  parentSignal: AbortSignal;
  isCurrent: () => boolean;
}): Promise<WorkspaceCountsResponse> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= WORKSPACE_COUNTS_MAX_RETRIES; attempt += 1) {
    if (input.parentSignal.aborted || !input.isCurrent()) {
      throw createWorkspaceCountAbortError();
    }

    const attemptController = new AbortController();
    const abortAttempt = () => attemptController.abort();
    input.parentSignal.addEventListener('abort', abortAttempt, { once: true });
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, WORKSPACE_COUNTS_TIMEOUT_MS);

    try {
      const countResponse = await fetch(input.url, {
        cache: 'no-store',
        signal: attemptController.signal,
      });
      const countPayload = (await countResponse.json()) as WorkspaceCountsResponse;

      if (!countResponse.ok || !countPayload.success) {
        const error = new Error(
          countPayload.error?.message || `Không đếm được số dòng (HTTP ${countResponse.status}).`
        ) as Error & { status?: number };
        error.status = countResponse.status;
        throw error;
      }

      return countPayload;
    } catch (error) {
      if (input.parentSignal.aborted || !input.isCurrent()) {
        throw createWorkspaceCountAbortError();
      }

      lastError = timedOut ? new Error('Yêu cầu đếm số dòng bị quá thời gian.') : error;
      if (attempt < WORKSPACE_COUNTS_MAX_RETRIES && isRetryableWorkspaceCountError(error)) {
        await waitForWorkspaceCountRetry(WORKSPACE_COUNTS_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }

      throw lastError;
    } finally {
      window.clearTimeout(timeout);
      input.parentSignal.removeEventListener('abort', abortAttempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Không đếm được số dòng.');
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
  sort?: string;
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
  const sortKey = input.sort ?? 'default';
  const listModeKey = input.deferCounts ? 'deferred-counts' : 'counted';
  const [items, setItems] = useState<WorkspaceListItemHook[]>([]);
  /** A new object for every page that finished loading, so a caller can wait for the next load. */
  const [loadedPage, setLoadedPage] = useState<{ page: number } | null>(null);
  const [totalItems, setTotalItems] = useState(0);
  const [scopeTotal, setScopeTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [emptyReason, setEmptyReason] = useState<WorkspaceEmptyReason>('none');
  const [resolvedScope, setResolvedScope] = useState<ResolvedWorkspaceScope | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [listState, setListState] = useState<WorkspaceListState>({ kind: 'idle' });
  const [countsExact, setCountsExact] = useState(true);
  const [countsPending, setCountsPending] = useState(false);
  const [countsUnavailable, setCountsUnavailable] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [optimisticProcessingIds, setOptimisticProcessingIds] = useState<string[]>([]);
  const requestAbortRef = useRef<AbortController | null>(null);
  const countAbortRef = useRef<AbortController | null>(null);
  const requestSequenceRef = useRef(0);
  const countSequenceRef = useRef(0);
  const currentCountScopeKeyRef = useRef<string | null>(null);
  const pendingCountKeyRef = useRef<string | null>(null);
  const exactCountsRef = useRef<ExactWorkspaceCounts | null>(null);
  const itemsRef = useRef<WorkspaceListItemHook[]>([]);
  const emptyReasonRef = useRef<WorkspaceEmptyReason>('none');
  const hasMountedRefreshRef = useRef(false);
  const lastRefreshScopeKeyRef = useRef<string | null>(null);
  const lastLoadedBaseScopeKeyRef = useRef<string | null>(null);
  // The totals do not depend on the sort, so the count key leaves it out and a sort change does not refetch them.
  const countBaseKey =
    input.projectId && input.fileId
      ? `${input.projectId}:${input.fileId}:${packsKey}:${statusKey}:${sourceStateKey}:${aiScoreKey}:${contentKey}:${searchKey}`
      : null;
  const baseScopeKey = countBaseKey ? `${countBaseKey}:sort=${sortKey}` : null;
  const countScopeKey = countBaseKey ? `${countBaseKey}:size=${pageSize}` : null;
  const scopeKey = baseScopeKey ? `${baseScopeKey}:${listModeKey}:page=${page}:size=${pageSize}` : null;

  useEffect(() => {
    currentCountScopeKeyRef.current = countScopeKey;
  }, [countScopeKey]);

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
        countSequenceRef.current += 1;
        countAbortRef.current?.abort();
        pendingCountKeyRef.current = null;
        setCountsPending(false);
        if (!hasLoadedOnce && itemsRef.current.length === 0) {
          setListState({ kind: 'loading' });
        }
        return;
      }

      if (!input.projectId || !input.fileId) {
        requestSequenceRef.current += 1;
        requestAbortRef.current?.abort();
        countSequenceRef.current += 1;
        countAbortRef.current?.abort();
        pendingCountKeyRef.current = null;
        exactCountsRef.current = null;
        lastLoadedBaseScopeKeyRef.current = null;
        startTransition(() => {
          setItems([]);
          setTotalItems(0);
          setScopeTotal(0);
          setTotalPages(1);
          setNextCursor(null);
          setHasMore(false);
          setCountsExact(true);
          setCountsPending(false);
          setCountsUnavailable(false);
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

        if (sortKey !== 'default') {
          params.set('sort', sortKey);
        }

        if (searchKey) {
          params.set('search', searchKey);
        }

        if (input.deferCounts) {
          params.set('deferCounts', '1');
        }

        const payload = await fetchWorkspaceListWithRetry({
          url: `/api/workspace/strings?${params.toString()}`,
          parentSignal: controller.signal,
          isCurrent: () => requestSequenceRef.current === requestId,
          markTimedOut: () => {
            timedOut = true;
          },
        });

        if (requestSequenceRef.current !== requestId) {
          return;
        }

        const nextItems = payload.data;
        const nextFilteredTotal = payload.filteredTotal ?? payload.total ?? nextItems.length;
        const nextScopeTotal = payload.scopeTotal ?? nextFilteredTotal;
        const nextTotalPages = Math.max(1, payload.totalPages ?? (Math.ceil(nextFilteredTotal / pageSize) || 1));
        const exactCounts =
          input.deferCounts && exactCountsRef.current?.key === countScopeKey ? exactCountsRef.current : null;
        const displayFilteredTotal = exactCounts?.filteredTotal ?? nextFilteredTotal;
        const displayScopeTotal = exactCounts?.scopeTotal ?? nextScopeTotal;
        const displayTotalPages = exactCounts?.totalPages ?? nextTotalPages;
        const hasExactCounts = !input.deferCounts || exactCounts !== null;
        const nextEmptyReason =
          nextItems.length === 0
            ? exactCounts?.emptyReason ?? payload.emptyReason ?? (displayScopeTotal > 0 ? 'filtered' : 'truly_empty')
            : 'none';

        if (page > displayTotalPages) {
          setPageState(displayTotalPages);
          return;
        }

        startTransition(() => {
          if (requestSequenceRef.current !== requestId) return;
          setItems(nextItems);
          setLoadedPage({ page });
          setTotalItems(displayFilteredTotal);
          setScopeTotal(displayScopeTotal);
          setTotalPages(displayTotalPages);
          setCountsExact(hasExactCounts);
          setCountsPending(Boolean(input.deferCounts) && !hasExactCounts);
          setCountsUnavailable(false);
          setResolvedScope(exactCounts?.resolvedScope ?? payload.resolvedScope ?? null);
          setNextCursor(payload.nextCursor ?? null);
          setHasMore(page < displayTotalPages);
          setEmptyReason(nextEmptyReason);
          setHasLoadedOnce(true);
          setListState(
            nextItems.length > 0 ? { kind: 'ready' } : { kind: 'empty', emptyReason: nextEmptyReason }
          );
        });

        if (input.deferCounts && countScopeKey) {
          if (pendingCountKeyRef.current === countScopeKey) {
            return;
          }
          const countRequestId = countSequenceRef.current + 1;
          countSequenceRef.current = countRequestId;
          countAbortRef.current?.abort();
          const countController = new AbortController();
          countAbortRef.current = countController;
          pendingCountKeyRef.current = countScopeKey;
          const countParams = new URLSearchParams(params);
          countParams.delete('page');
          countParams.delete('cursor');
          countParams.delete('sort');
          countParams.delete('deferCounts');
          countParams.set('countsOnly', '1');
          const countUrl = `/api/workspace/strings?${countParams.toString()}`;
          const isCurrentCountRequest = () =>
            currentCountScopeKeyRef.current === countScopeKey && countSequenceRef.current === countRequestId;

          void fetchWorkspaceCountsWithRetry({
            url: countUrl,
            parentSignal: countController.signal,
            isCurrent: isCurrentCountRequest,
          })
            .then((countPayload) => {
              if (!isCurrentCountRequest()) {
                return;
              }

              if (countPayload.countsUnavailable) {
                startTransition(() => {
                  if (!isCurrentCountRequest()) {
                    return;
                  }
                  setCountsExact(false);
                  setCountsPending(false);
                  setCountsUnavailable(true);
                });
                return;
              }

              const exactFilteredTotal = countPayload.filteredTotal ?? countPayload.total;
              const exactScopeTotal = countPayload.scopeTotal ?? exactFilteredTotal;
              const exactTotalPages =
                countPayload.totalPages ??
                (exactFilteredTotal !== undefined
                  ? Math.max(1, Math.ceil(exactFilteredTotal / pageSize))
                  : undefined);
              exactCountsRef.current = {
                key: countScopeKey,
                filteredTotal: exactFilteredTotal,
                scopeTotal: exactScopeTotal,
                totalPages: exactTotalPages,
                emptyReason: countPayload.emptyReason,
                resolvedScope: countPayload.resolvedScope,
              };

              startTransition(() => {
                if (!isCurrentCountRequest()) {
                  return;
                }
                if (exactFilteredTotal !== undefined) {
                  setTotalItems(exactFilteredTotal);
                }
                if (exactScopeTotal !== undefined) {
                  setScopeTotal(exactScopeTotal);
                }
                if (exactTotalPages !== undefined) {
                  setTotalPages(exactTotalPages);
                  setHasMore(page < exactTotalPages);
                }
                setCountsExact(true);
                setCountsPending(false);
                setCountsUnavailable(false);
                if (countPayload.emptyReason) {
                  setEmptyReason(countPayload.emptyReason);
                }
                if (countPayload.resolvedScope) {
                  setResolvedScope(countPayload.resolvedScope);
                }
              });
            })
            .catch((error) => {
              if (error instanceof Error && error.name === 'AbortError') return;
              startTransition(() => {
                setCountsExact(false);
                setCountsPending(false);
                setCountsUnavailable(true);
              });
              console.warn('Workspace count request failed; keeping deferred totals.', error);
            })
            .finally(() => {
              if (countAbortRef.current === countController) {
                countAbortRef.current = null;
              }
              if (pendingCountKeyRef.current === countScopeKey) {
                pendingCountKeyRef.current = null;
              }
            });
        }
      } catch (error) {
        if (requestSequenceRef.current !== requestId) {
          return;
        }

        if (error instanceof Error && error.name === 'AbortError' && !timedOut) {
          return;
        }

        setListState(getFailedListState({ hasItems: itemsRef.current.length > 0, timedOut, error }));
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
      }
    },
    [
      baseScopeKey,
      countScopeKey,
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
      sortKey,
    ]
  );

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      void loadPage('scope');
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
      requestAbortRef.current?.abort();
      countAbortRef.current?.abort();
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
  const listError =
    listState.kind === 'error' ? listState.message : listState.kind === 'ready' ? (listState.refreshError ?? null) : null;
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
    loadedPage,
    pageSize,
    totalPages,
    countsExact,
    countsPending,
    countsUnavailable,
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
