'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  Database,
  FileJson,
  FileText,
  Hash,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminLoadFailedState } from '@/components/admin/AdminLoadFailedState';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { getRequestErrorMessage, readJson } from '@/lib/api-response';
import {
  getLocaleDisplayName,
  getPackDisplayName,
} from '@/lib/sims-reference';
import { isTooShortToSearch, MIN_DICTIONARY_QUERY_LENGTH } from '@/lib/like-pattern';
import { cn } from '@/lib/utils';

type DictionaryItem = {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  hexKey: string;
  text: string;
  pack: string;
  locale: string;
};

type DictionarySearchResponse = {
  success: boolean;
  data?: {
    items: DictionaryItem[];
    total: number;
    totalCapped: boolean;
    page: number;
    limit: number;
    totalPages: number;
    hasMore: boolean;
    availableFilters: {
      locales: string[];
      packs: string[];
    };
  };
  error?: {
    message?: string;
  };
};

type DictionaryStatsResponse = {
  success: boolean;
  data?: {
    totalRecords: number;
  };
  error?: {
    message?: string;
  };
};

type DictionaryDeleteRequest =
  | {
      deleteAll: true;
    }
  | {
      deleteAll?: false;
      rows: Array<{
        instanceId: string;
        dlcTag: string;
        locale?: string;
      }>;
    };

type DictionaryDeleteResponse = {
  success: boolean;
  data?: {
    deletedCount: number;
    deleteAll: boolean;
  };
  error?: {
    message?: string;
  };
};

type MessageState = {
  type: 'success' | 'error' | 'info';
  text: string;
} | null;

type CopyToastState = {
  text: string;
} | null;

type DeleteModalState =
  | {
      mode: 'selected';
      title: string;
      description: string;
      payload: DictionaryDeleteRequest;
    }
  | {
      mode: 'all';
      title: string;
      description: string;
      payload: DictionaryDeleteRequest;
    }
  | null;

function toggleInArray(values: string[], value: string): string[] {
  if (values.includes(value)) {
    return values.filter((entry) => entry !== value);
  }

  return [...values, value];
}

interface MultiSelectProps {
  label: string;
  options: string[];
  selected: string[];
  setSelected: (next: string[]) => void;
  open: boolean;
  setOpen: (next: boolean) => void;
  formatOptionLabel?: (value: string) => string;
}

function MultiSelectDropdown(props: MultiSelectProps) {
  const { label, options, selected, setSelected, open, setOpen, formatOptionLabel } = props;
  const [searchQuery, setSearchQuery] = useState('');
  const renderLabel = useCallback((value: string) => formatOptionLabel?.(value) ?? value, [formatOptionLabel]);
  const summary = selected.length === 0 ? 'Tất cả' : selected.length <= 2 ? selected.map(renderLabel).join(', ') : `Đã chọn ${selected.length}`;

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    const lowerQuery = searchQuery.toLowerCase();
    return options.filter((option) => renderLabel(option).toLowerCase().includes(lowerQuery) || option.toLowerCase().includes(lowerQuery));
  }, [options, searchQuery, renderLabel]);

  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        event.currentTarget.querySelector('button')?.focus();
      }}
    >
      <button
        type="button"
        onClick={() => { setOpen(!open); setSearchQuery(''); }}
        aria-expanded={open}
        className="inline-flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 text-left text-sm text-foreground transition hover:border-ring/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="truncate">
          {label}: <span className="text-foreground/70">{summary}</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition', open ? 'rotate-180' : '')} />
      </button>

      {open ? (
        <div className="absolute z-30 mt-2 max-h-72 w-full flex flex-col rounded-xl border border-border bg-popover shadow-2xl">
          <div className="p-2 border-b border-border sticky top-0 bg-popover z-10 rounded-t-xl">
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Tìm trong ${options.length} lựa chọn…`}
              aria-label={`Tìm trong ${label}`}
              className="min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <div className="overflow-y-auto p-2" style={{ maxHeight: '14rem' }}>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="mb-2 min-h-10 w-full rounded-lg border border-border bg-secondary px-2 py-2 text-left text-xs font-semibold text-secondary-foreground transition hover:bg-accent hover:text-accent-foreground"
            >
              Bỏ chọn
            </button>
            {filteredOptions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-2 py-3 text-xs text-muted-foreground">
                Không có lựa chọn nào khớp tìm kiếm.
              </div>
            ) : (
              <ul className="space-y-1">
                {filteredOptions.map((option) => {
                  const checked = selected.includes(option);
                  return (
                    <li key={option}>
                      <button
                        type="button"
                        onClick={() => setSelected(toggleInArray(selected, option))}
                        aria-pressed={checked}
                        className={cn(
                          'inline-flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition',
                          checked
                            ? 'bg-badge-emerald text-badge-emerald-foreground border border-badge-emerald-border'
                            : 'text-foreground/70 hover:bg-accent hover:text-foreground'
                        )}
                      >
                        <span
                          className={cn(
                            'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]',
                            checked ? 'border-emerald-500 bg-emerald-500/20' : 'border-border'
                          )}
                        >
                          {checked ? <CheckCircle2 className="h-3 w-3" /> : null}
                        </span>
                        <span className="truncate">{renderLabel(option)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function DictionaryExplorerPage() {
  const [items, setItems] = useState<DictionaryItem[]>([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(100);
  const [total, setTotal] = useState(0);
  const [totalCapped, setTotalCapped] = useState(false);
  const [totalPages, setTotalPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [statsFailed, setStatsFailed] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [availableLocales, setAvailableLocales] = useState<string[]>([]);
  const [availablePacks, setAvailablePacks] = useState<string[]>([]);
  const [selectedLocales, setSelectedLocales] = useState<string[]>([]);
  const [selectedPacks, setSelectedPacks] = useState<string[]>([]);
  const [localesOpen, setLocalesOpen] = useState(false);
  const [packsOpen, setPacksOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [totalDictionaryRecords, setTotalDictionaryRecords] = useState<number | null>(null);
  const [message, setMessage] = useState<MessageState>(null);
  const [copyToast, setCopyToast] = useState<CopyToastState>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>(null);
  const [deleting, setDeleting] = useState(false);

  const showingStart = useMemo(() => (total === 0 ? 0 : (page - 1) * limit + 1), [limit, page, total]);
  const showingEnd = items.length === 0 ? 0 : (page - 1) * limit + items.length;
  const selectedRows = useMemo(
    () => items.filter((item) => selectedSourceIds.includes(item.sourceId)),
    [items, selectedSourceIds]
  );
  const allVisibleSelected = items.length > 0 && selectedRows.length === items.length;

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 280);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [searchInput]);

  useEffect(() => {
    if (!copyToast) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setCopyToast(null);
    }, 1500);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [copyToast]);

  useEffect(() => {
    let cancelled = false;

    const loadRows = async () => {
      // No request for 1-2 characters. The old rows go too, so a hidden row cannot stay selected for deletion.
      if (isTooShortToSearch(searchQuery)) {
        setItems([]);
        setSelectedSourceIds([]);
        setTotal(0);
        setTotalCapped(false);
        setTotalPages(1);
        setHasMore(false);
        setLoadFailed(false);
        setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(limit),
        });

        if (searchQuery) {
          params.set('q', searchQuery);
        }

        selectedLocales.forEach((locale) => params.append('locales[]', locale));
        selectedPacks.forEach((pack) => params.append('packs[]', pack));

        const response = await fetch(`/api/dictionary/search?${params.toString()}`, {
          cache: 'no-store',
        });
        const payload = await readJson<DictionarySearchResponse>(response);

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được các dòng từ điển.');
        }

        if (cancelled) {
          // The filter lists cover the whole dictionary, so a superseded load still fills empty ones: no load follows
          // for 1-2 characters.
          const { locales, packs } = payload.data.availableFilters;
          setAvailableLocales((current) => (current.length > 0 ? current : locales));
          setAvailablePacks((current) => (current.length > 0 ? current : packs));
          return;
        }

        // The last rows of this page were deleted: step back to a page that still has some.
        if (payload.data.items.length === 0 && payload.data.page > 1) {
          setPage(Math.min(payload.data.page - 1, payload.data.totalPages));
          return;
        }

        setLoadFailed(false);
        setItems(payload.data.items);
        setTotal(payload.data.total);
        setPage(payload.data.page);
        setLimit(payload.data.limit);
        setTotalCapped(payload.data.totalCapped);
        setTotalPages(payload.data.totalPages);
        setHasMore(payload.data.hasMore);
        setAvailableLocales(payload.data.availableFilters.locales);
        setAvailablePacks(payload.data.availableFilters.packs);
        setSelectedSourceIds((current) =>
          current.filter((sourceId) => payload.data?.items.some((item) => item.sourceId === sourceId))
        );
      } catch (error) {
        if (!cancelled) {
          setLoadFailed(true);
          setMessage({
            type: 'error',
            text: getRequestErrorMessage(error, 'Không tải được các dòng từ điển.'),
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadRows();

    return () => {
      cancelled = true;
    };
  }, [limit, page, reloadToken, searchQuery, selectedLocales, selectedPacks]);

  useEffect(() => {
    let cancelled = false;

    const loadStats = async () => {
      try {
        const response = await fetch('/api/dictionary/stats', {
          cache: 'no-store',
        });
        const payload = await readJson<DictionaryStatsResponse>(response);

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được thống kê từ điển.');
        }

        if (!cancelled) {
          setStatsFailed(false);
          setTotalDictionaryRecords(payload.data.totalRecords);
        }
      } catch {
        if (!cancelled) {
          setStatsFailed(true);
          setTotalDictionaryRecords(null);
        }
      }
    };

    void loadStats();

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyToast({ text: `Đã sao chép ${label}.` });
    } catch {
      setMessage({
        type: 'error',
        text: `Không sao chép được ${label.toLowerCase()}.`,
      });
    }
  };

  const toggleRowSelection = (sourceId: string) => {
    setSelectedSourceIds((current) =>
      current.includes(sourceId)
        ? current.filter((value) => value !== sourceId)
        : [...current, sourceId]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleIds = new Set(items.map((item) => item.sourceId));
      setSelectedSourceIds((current) => current.filter((sourceId) => !visibleIds.has(sourceId)));
      return;
    }

    setSelectedSourceIds((current) => [
      ...new Set([...current, ...items.map((item) => item.sourceId)]),
    ]);
  };

  const openDeleteSelectedModal = () => {
    if (selectedRows.length === 0) {
      setMessage({
        type: 'error',
        text: 'Hãy chọn ít nhất một dòng từ điển trước khi xóa.',
      });
      return;
    }

    setDeleteModal({
      mode: 'selected',
      title: 'Xóa các dòng từ điển đã chọn?',
      description: `Thao tác này xóa vĩnh viễn ${selectedRows.length} dòng bản tiếng Anh đã tải lên khỏi Từ điển. Vector từ điển là bộ nhớ đệm riêng, có thể dựng lại hoặc đặt lại trong Cài đặt prompt.`,
      payload: {
        rows: selectedRows.map((row) => ({
          instanceId: row.instanceId,
          dlcTag: row.pack,
          locale: row.locale,
        })),
      },
    });
  };

  const openDeleteAllModal = () => {
    setDeleteModal({
      mode: 'all',
      title: 'Xóa toàn bộ từ điển?',
      description: 'Thao tác này xóa vĩnh viễn mọi dòng bản tiếng Anh đã tải lên khỏi cơ sở dữ liệu. Nó không đặt lại vector; hãy dùng Cài đặt prompt để dọn bộ nhớ đệm vector từ điển, lượt chạy và bản ghi lỗi.',
      payload: {
        deleteAll: true,
      },
    });
  };

  const handleDelete = async () => {
    if (!deleteModal) {
      return;
    }

    setDeleting(true);
    setMessage(null);

    try {
      const response = await fetch('/api/dictionary/strings', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(deleteModal.payload),
      });
      const payload = await readJson<DictionaryDeleteResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Xóa thất bại.');
      }

      setMessage({
        type: 'success',
        text: deleteModal.mode === 'all'
          ? `Đã xóa toàn bộ từ điển. Đã xóa ${payload.data.deletedCount} dòng.`
          : `Đã xóa ${payload.data.deletedCount} dòng từ điển.`,
      });
      setDeleteModal(null);
      setSelectedSourceIds([]);
      setReloadToken((current) => current + 1);
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Xóa thất bại.'),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-4 text-foreground md:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <section className="rounded-2xl border border-border bg-card px-5 py-4 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.24em] text-muted-foreground">Kho dữ liệu nguồn</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">Từ điển</h1>
              <p className="mt-2 max-w-4xl text-sm text-muted-foreground">
                Duyệt các dòng STBL tiếng Anh đã nạp thủ công từ Base Game và các pack DLC. Đây là dữ liệu tham khảo thô; embedding vector của từ điển được quản lý riêng trong Cài đặt prompt.
              </p>
              <div className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-3 py-2 text-sm font-semibold text-badge-emerald-foreground">
                <Database className="h-4 w-4" />
                Tổng số dòng từ điển:{' '}
                <span className="font-black text-foreground">
                  {totalDictionaryRecords === null
                    ? statsFailed ? 'Không tải được' : 'Đang tải…'
                    : totalDictionaryRecords.toLocaleString('vi-VN')}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openDeleteAllModal}
                disabled={loading || total === 0}
                title={total === 0 ? 'Không có dòng từ điển nào để xóa.' : 'Xóa các dòng bản tiếng Anh đã tải lên. Việc dọn bộ nhớ đệm vector nằm trong Cài đặt prompt.'}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-badge-rose-border bg-badge-rose px-4 py-2.5 text-sm font-semibold text-badge-rose-foreground transition-all duration-200 hover:border-badge-rose-border/40 hover:bg-badge-rose/18 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
                Xóa toàn bộ từ điển
              </button>
            </div>
          </div>
        </section>

        <p className="sr-only" role="status">{message?.text}</p>
        {message ? (
          <section
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                : message.type === 'error'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700'
                  : 'border-blue-500/30 bg-blue-500/10 text-blue-700'
            )}
          >
            {message.text}
          </section>
        ) : null}

        <AdminInfoCallout title="Dòng nguồn và vector" tone="slate" className="text-foreground/80">
          Trang này quản lý các dòng bản tiếng Anh thô đã tải lên. Cài đặt prompt quản lý embedding vector của từ điển, lượt lập chỉ mục lại, cách ly và đặt lại; xóa dòng nguồn ở đây không tự dựng lại hay xóa bộ nhớ đệm vector.
        </AdminInfoCallout>

        <p className="sr-only" role="status">{copyToast?.text}</p>
        {copyToast ? (
          <div className="pointer-events-none fixed right-6 top-6 z-50">
            <div className="inline-flex items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-3 py-2 text-sm font-semibold text-badge-emerald-foreground shadow-2xl shadow-black/30">
              <CheckCircle2 className="h-4 w-4" />
              {copyToast.text}
            </div>
          </div>
        ) : null}

        <WorkspaceConfirmDialog
          isOpen={deleteModal !== null}
          title={deleteModal?.title ?? ''}
          description={deleteModal?.description ?? ''}
          confirmLabel="Xác nhận xóa"
          confirming={deleting}
          error={message?.type === 'error' ? message.text : null}
          onCancel={() => setDeleteModal(null)}
          onConfirm={() => void handleDelete()}
        />

        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="grid gap-3 lg:grid-cols-[1.7fr_1fr_1fr_0.8fr]">
            <label className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Tìm văn bản, hex key, ID ngắn…"
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>

            <MultiSelectDropdown
              label="Ngôn ngữ"
              options={availableLocales}
              selected={selectedLocales}
              setSelected={(next) => {
                setSelectedLocales(next);
                setPage(1);
              }}
              open={localesOpen}
              setOpen={setLocalesOpen}
              formatOptionLabel={getLocaleDisplayName}
            />

            <MultiSelectDropdown
              label="Pack"
              options={availablePacks}
              selected={selectedPacks}
              setSelected={(next) => {
                setSelectedPacks(next);
                setPage(1);
              }}
              open={packsOpen}
              setOpen={setPacksOpen}
              formatOptionLabel={getPackDisplayName}
            />

            <select
              aria-label="Số dòng mỗi trang"
              value={String(limit)}
              onChange={(event) => {
                setLimit(Number(event.target.value));
                setPage(1);
              }}
              className="min-h-11 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="100">100 dòng</option>
              <option value="200">200 dòng</option>
              <option value="500">500 dòng</option>
              <option value="1000">1000 dòng</option>
            </select>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          {selectedRows.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted px-4 py-3 shadow-sm">
              <div className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-foreground">
                Đã chọn {selectedRows.length}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSourceIds([])}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground transition-all duration-200 hover:bg-accent hover:text-accent-foreground"
                >
                  <X className="h-4 w-4" />
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  onClick={openDeleteSelectedModal}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3 py-2 text-sm font-semibold text-rose-700 transition-all duration-200 hover:border-rose-400/40 hover:bg-rose-500/18"
                >
                  <Trash2 className="h-4 w-4" />
                  Xóa mục đã chọn
                </button>
              </div>
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang tải các dòng từ điển…
            </div>
          ) : items.length === 0 && loadFailed ? (
            <AdminLoadFailedState
              title="Không tải được các dòng từ điển"
              onRetry={() => {
                setMessage(null);
                setReloadToken((current) => current + 1);
              }}
            />
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
              {isTooShortToSearch(searchQuery)
                ? `Nhập ít nhất ${MIN_DICTIONARY_QUERY_LENGTH} ký tự để tìm kiếm.`
                : 'Không có dòng nào khớp bộ lọc hiện tại.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-[760px] w-full text-left text-sm text-foreground/80">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-4 w-4 rounded border-border bg-background text-blue-700 focus:ring-blue-400"
                        aria-label="Chọn mọi dòng từ điển đang hiện"
                      />
                    </th>
                    <th className="px-3 py-2">Văn bản chuỗi</th>
                    <th className="px-3 py-2">Pack</th>
                    <th className="px-3 py-2">Ngôn ngữ</th>
                    <th className="px-3 py-2">Instance ID (hex)</th>
                    <th className="px-3 py-2">Thao tác nhanh</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.sourceId}
                      className={cn(
                        'border-t border-border align-top transition-all duration-200 hover:bg-accent/50',
                        selectedSourceIds.includes(item.sourceId) && 'bg-blue-500/10'
                      )}
                    >
                      <td className="px-3 py-3 align-top">
                        <input
                          type="checkbox"
                          checked={selectedSourceIds.includes(item.sourceId)}
                          onChange={() => toggleRowSelection(item.sourceId)}
                          className="h-4 w-4 rounded border-border bg-background text-blue-700 focus:ring-blue-400"
                          aria-label={`Chọn dòng từ điển ${item.hexKey}`}
                        />
                      </td>
                      <td className="max-w-[820px] px-3 py-3 text-sm text-foreground">
                        <div className="whitespace-pre-wrap break-words">{item.text}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-foreground/70">{getPackDisplayName(item.pack)}</td>
                      <td className="px-3 py-3 text-xs text-foreground/70">{getLocaleDisplayName(item.locale)}</td>
                      <td className="px-3 py-3 font-mono text-xs text-foreground/80">{item.hexKey}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.text, 'Văn bản')}
                            title="Sao chép văn bản"
                            aria-label={`Sao chép văn bản của ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'Hex key')}
                            title="Sao chép hex key"
                            aria-label={`Sao chép hex key ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <Hash className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'Tham chiếu chuỗi')}
                            title="Sao chép tham chiếu chuỗi"
                            aria-label={`Sao chép tham chiếu chuỗi của ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(JSON.stringify(item, null, 2), 'JSON của dòng')}
                            title="Sao chép JSON của dòng"
                            aria-label={`Sao chép JSON của dòng ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <FileJson className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 flex w-full items-center justify-between gap-3 border-t border-border pt-3">
            <div className="text-sm text-muted-foreground">
              Đang hiện {showingStart}–{showingEnd} trên {totalCapped ? 'hơn ' : ''}{total.toLocaleString('vi-VN')} kết quả
            </div>

            <div className="flex items-center gap-3 text-sm text-foreground/80">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                className="min-h-11 rounded-lg border border-border px-3 py-2 transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                Trước
              </button>
              <span>
                Trang {page}{totalCapped ? '' : ` / ${totalPages}`}
              </span>
              <button
                type="button"
                onClick={() => setPage((current) => current + 1)}
                disabled={!hasMore || loading}
                className="min-h-11 rounded-lg border border-border px-3 py-2 transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                Tiếp
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
