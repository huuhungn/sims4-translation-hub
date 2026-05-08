'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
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
import {
  getLocaleDisplayName,
  getPackDisplayName,
} from '@/lib/sims-reference';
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
    page: number;
    limit: number;
    totalPages: number;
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

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  return JSON.parse(text) as T;
}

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
  const summary = selected.length === 0 ? 'All' : selected.length <= 2 ? selected.map(renderLabel).join(', ') : `${selected.length} selected`;

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    const lowerQuery = searchQuery.toLowerCase();
    return options.filter((option) => renderLabel(option).toLowerCase().includes(lowerQuery) || option.toLowerCase().includes(lowerQuery));
  }, [options, searchQuery, renderLabel]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => { setOpen(!open); setSearchQuery(''); }}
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
              placeholder={`Search ${options.length} options...`}
              className="min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <div className="overflow-y-auto p-2" style={{ maxHeight: '14rem' }}>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="mb-2 min-h-10 w-full rounded-lg border border-border bg-secondary px-2 py-2 text-left text-xs font-semibold text-secondary-foreground transition hover:bg-accent hover:text-accent-foreground"
            >
              Clear selection
            </button>
            {filteredOptions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-2 py-3 text-xs text-muted-foreground">
                No options match your search.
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
  const [totalPages, setTotalPages] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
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
  const showingEnd = useMemo(() => Math.min(page * limit, total), [limit, page, total]);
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
          throw new Error(payload.error?.message || 'Failed to load dictionary rows.');
        }

        if (cancelled) {
          return;
        }

        setItems(payload.data.items);
        setTotal(payload.data.total);
        setPage(payload.data.page);
        setLimit(payload.data.limit);
        setTotalPages(payload.data.totalPages);
        setAvailableLocales(payload.data.availableFilters.locales);
        setAvailablePacks(payload.data.availableFilters.packs);
        setSelectedSourceIds((current) =>
          current.filter((sourceId) => payload.data?.items.some((item) => item.sourceId === sourceId))
        );
      } catch (error) {
        if (!cancelled) {
          setMessage({
            type: 'error',
            text: error instanceof Error ? error.message : 'Failed to load dictionary rows.',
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
          throw new Error(payload.error?.message || 'Failed to load dictionary stats.');
        }

        if (!cancelled) {
          setTotalDictionaryRecords(payload.data.totalRecords);
        }
      } catch {
        if (!cancelled) {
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
      setCopyToast({ text: `${label} copied.` });
    } catch {
      setMessage({
        type: 'error',
        text: `Failed to copy ${label.toLowerCase()}.`,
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
        text: 'Select at least one dictionary row before deleting.',
      });
      return;
    }

    setDeleteModal({
      mode: 'selected',
      title: 'Delete selected dictionary rows?',
      description: `This permanently removes ${selectedRows.length} selected uploaded source row${selectedRows.length === 1 ? '' : 's'} from Dictionary Explorer. Dictionary vectors are a separate cache and can be rebuilt or reset from Prompt Settings.`,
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
      title: 'Clear entire dictionary?',
      description: 'This permanently removes every uploaded dictionary source row from the database. It does not run a vector reset; use Prompt Settings for dictionary vector cache cleanup, runs, and failure records.',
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
        throw new Error(payload.error?.message || 'Delete failed.');
      }

      setMessage({
        type: 'success',
        text: deleteModal.mode === 'all'
          ? `Cleared the entire dictionary. Deleted ${payload.data.deletedCount} rows.`
          : `Deleted ${payload.data.deletedCount} dictionary row${payload.data.deletedCount === 1 ? '' : 's'}.`,
      });
      setDeleteModal(null);
      setSelectedSourceIds([]);
      setReloadToken((current) => current + 1);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Delete failed.',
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
              <p className="text-xs font-bold uppercase tracking-[0.24em] text-muted-foreground">Material Warehouse</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">Dictionary Explorer</h1>
              <p className="mt-2 max-w-4xl text-sm text-muted-foreground">
                Browse manually ingested STBL source rows across Base Game and DLC packs. These rows are raw reference data; dictionary vector embeddings are managed separately in Prompt Settings.
              </p>
              <div className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-3 py-2 text-sm font-semibold text-badge-emerald-foreground">
                <Database className="h-4 w-4" />
                Total Dictionary Records:{' '}
                <span className="font-black text-foreground">
                  {totalDictionaryRecords === null ? 'Loading...' : totalDictionaryRecords.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openDeleteAllModal}
                disabled={loading || total === 0}
                title={total === 0 ? 'No dictionary rows to delete.' : 'Deletes uploaded dictionary source rows. Vector cache cleanup lives in Prompt Settings.'}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-badge-rose-border bg-badge-rose px-4 py-2.5 text-sm font-semibold text-badge-rose-foreground transition-all duration-200 hover:border-badge-rose-border/40 hover:bg-badge-rose/18 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
                Clear Entire Dictionary
              </button>
            </div>
          </div>
        </section>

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

        <AdminInfoCallout title="Source rows vs vectors" tone="slate">
          This page manages raw uploaded dictionary source rows. Prompt Settings manages dictionary vector embeddings, reindex runs, quarantines, and resets; deleting source rows here does not automatically rebuild or clear vector cache.
        </AdminInfoCallout>

        {copyToast ? (
          <div className="pointer-events-none fixed right-6 top-6 z-50">
            <div className="inline-flex items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-3 py-2 text-sm font-semibold text-badge-emerald-foreground shadow-2xl shadow-black/30">
              <CheckCircle2 className="h-4 w-4" />
              {copyToast.text}
            </div>
          </div>
        ) : null}

        {deleteModal ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-foreground/55 px-4 py-6">
            <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10">
                  <AlertCircle className="h-5 w-5 text-rose-700" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-black tracking-tight text-foreground">{deleteModal.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{deleteModal.description}</p>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteModal(null)}
                  disabled={deleting}
                  className="min-h-11 rounded-lg border border-border bg-secondary px-4 py-2 text-sm text-secondary-foreground transition-all duration-200 hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleting}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-700 transition-all duration-200 hover:border-rose-400/50 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="grid gap-3 lg:grid-cols-[1.7fr_1fr_1fr_0.8fr]">
            <label className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 py-2">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search text, hex key, short id..."
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>

            <MultiSelectDropdown
              label="Locales"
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
              label="Packs"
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
              value={String(limit)}
              onChange={(event) => {
                setLimit(Number(event.target.value));
                setPage(1);
              }}
              className="min-h-11 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none"
            >
              <option value="100">100 rows</option>
              <option value="200">200 rows</option>
              <option value="500">500 rows</option>
              <option value="1000">1000 rows</option>
            </select>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          {selectedRows.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted px-4 py-3 shadow-sm">
              <div className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-foreground">
                {selectedRows.length} selected
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSourceIds([])}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground transition-all duration-200 hover:bg-accent hover:text-accent-foreground"
                >
                  <X className="h-4 w-4" />
                  Clear Selection
                </button>
                <button
                  type="button"
                  onClick={openDeleteSelectedModal}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3 py-2 text-sm font-semibold text-rose-700 transition-all duration-200 hover:border-rose-400/40 hover:bg-rose-500/18"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Selected
                </button>
              </div>
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading dictionary rows...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
              No rows match current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm text-foreground/80">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-4 w-4 rounded border-border bg-background text-blue-700 focus:ring-blue-400"
                        aria-label="Select all visible dictionary rows"
                      />
                    </th>
                    <th className="px-3 py-2">String Text</th>
                    <th className="px-3 py-2">Pack</th>
                    <th className="px-3 py-2">Locale</th>
                    <th className="px-3 py-2">Hex InstanceID</th>
                    <th className="px-3 py-2">Quick Actions</th>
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
                          aria-label={`Select dictionary row ${item.hexKey}`}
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
                            onClick={() => void handleCopy(item.text, 'Text')}
                            title="Copy Text"
                            aria-label={`Copy text for ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'Hex Key')}
                            title="Copy Hex Key"
                            aria-label={`Copy hex key ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <Hash className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'String Reference')}
                            title="Copy String Reference"
                            aria-label={`Copy string reference for ${item.hexKey}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-foreground/80 transition hover:bg-accent hover:text-foreground"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(JSON.stringify(item, null, 2), 'Row JSON')}
                            title="Copy Row JSON"
                            aria-label={`Copy row JSON for ${item.hexKey}`}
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
              Showing {showingStart} to {showingEnd} of {total.toLocaleString()} results
            </div>

            <div className="flex items-center gap-3 text-sm text-foreground/80">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                className="min-h-11 rounded-lg border border-border px-3 py-2 transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                Prev
              </button>
              <span>
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                disabled={page >= totalPages || loading}
                className="min-h-11 rounded-lg border border-border px-3 py-2 transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
