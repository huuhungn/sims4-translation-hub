'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Hash,
  Loader2,
  Save,
  Search,
  TableProperties,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  applyDictionaryColumnPreset,
  buildDictionaryPayloadFromRows,
  EMPTY_DICTIONARY_COLUMN_MAPPING,
  getDefaultDictionaryFallbacks,
  getDictionaryColumnMappingIssues,
  hasDuplicateDictionaryColumnMapping,
  suggestDictionaryColumnMapping,
  type DictionaryColumnMapping,
} from '@/lib/dictionary-import';
import {
  DEFAULT_PACK_TAG,
  getLocaleDisplayName,
  getPackDisplayName,
  getPackOptionByTag,
  LOCALE_OPTIONS,
  normalizePackTag,
  PACK_OPTIONS,
} from '@/lib/sims-reference';
import { parseTabularFile, type ParsedTabularSheet } from '@/lib/tabular-upload';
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

type DictionaryUploadResponse = {
  success: boolean;
  data?: {
    receivedCount: number;
    processedCount: number;
    insertedCount: number;
    updatedCount: number;
    invalidCount: number;
    errorsSample: Array<{ index: number; reason: string }>;
  };
  workspaceSync?: {
    syncedCount: number;
    insertedCount: number;
    updatedCount: number;
    assignment: {
      projectId: string;
      fileId: string;
      fileSlug: string | null;
      fileTitle: string | null;
    };
  };
  workspaceSyncError?: string;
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

type UploadFileKind = 'json' | 'tabular' | null;

type UploadPreset = {
  fallbackLocale: string;
  fallbackPackTag: string;
  columnMapping: DictionaryColumnMapping;
};

type UploadProgress = {
  currentChunk: number;
  totalChunks: number;
  processedRows: number;
  totalRows: number;
};

const DICTIONARY_UPLOAD_PRESET_STORAGE_KEY = 'dictionary-upload-preset:v1';
const DICTIONARY_UPLOAD_CHUNK_SIZE = 500;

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

function getUploadFileKind(file: File): UploadFileKind {
  const filename = file.name.toLowerCase();

  if (filename.endsWith('.json') || file.type.includes('json')) {
    return 'json';
  }

  if (
    filename.endsWith('.csv') ||
    filename.endsWith('.xls') ||
    filename.endsWith('.xlsx')
  ) {
    return 'tabular';
  }

  return null;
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
  const renderLabel = (value: string) => formatOptionLabel?.(value) ?? value;
  const summary = selected.length === 0 ? 'All' : selected.length <= 2 ? selected.map(renderLabel).join(', ') : `${selected.length} selected`;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-left text-sm text-zinc-100 transition hover:border-zinc-700"
      >
        <span className="truncate">
          {label}: <span className="text-zinc-300">{summary}</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-zinc-500 transition', open ? 'rotate-180' : '')} />
      </button>

      {open ? (
        <div className="absolute z-30 mt-2 max-h-72 w-full overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-2 shadow-2xl shadow-black/40">
          <button
            type="button"
            onClick={() => setSelected([])}
            className="mb-2 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left text-xs font-semibold text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100"
          >
            Clear selection
          </button>
          {options.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 px-2 py-3 text-xs text-zinc-500">
              No options yet.
            </div>
          ) : (
            <ul className="space-y-1">
              {options.map((option) => {
                const checked = selected.includes(option);
                return (
                  <li key={option}>
                    <button
                      type="button"
                      onClick={() => setSelected(toggleInArray(selected, option))}
                      className={cn(
                        'inline-flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition',
                        checked
                          ? 'bg-emerald-500/15 text-emerald-100'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-4 w-4 items-center justify-center rounded border text-[10px]',
                          checked ? 'border-emerald-500 bg-emerald-500/20' : 'border-zinc-700'
                        )}
                      >
                        {checked ? 'x' : ''}
                      </span>
                      <span className="truncate">{renderLabel(option)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

type PackComboboxProps = {
  value: string;
  onChange: (nextValue: string) => void;
};

function PackCombobox(props: PackComboboxProps) {
  const { value, onChange } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const normalizedValue = normalizePackTag(value) || DEFAULT_PACK_TAG;
  const selectedOption = getPackOptionByTag(normalizedValue);
  const normalizedQuery = normalizePackTag(query);
  const filteredOptions = PACK_OPTIONS.filter(
    (option) =>
      option.label.toLowerCase().includes(query.trim().toLowerCase()) ||
      option.tag.toLowerCase().includes(query.trim().toLowerCase())
  );
  const hasExactKnownMatch = filteredOptions.some((option) => option.tag === normalizedQuery);
  const showCustomOption = Boolean(query.trim()) && Boolean(normalizedQuery) && !hasExactKnownMatch;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-left text-sm text-zinc-100 transition hover:border-zinc-700"
      >
        <span className="truncate">{selectedOption?.label ?? normalizedValue}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-zinc-500 transition', open ? 'rotate-180' : '')} />
      </button>

      {open ? (
        <div className="absolute z-40 mt-2 w-full rounded-xl border border-zinc-800 bg-zinc-950 p-2 shadow-2xl shadow-black/40">
          <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-2">
            <Search className="h-4 w-4 text-zinc-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search pack name or tag"
              className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
            />
          </div>

          <div className="mt-2 max-h-72 overflow-y-auto space-y-1">
            {showCustomOption ? (
              <button
                type="button"
                onClick={() => {
                  onChange(normalizedQuery);
                  setQuery('');
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm text-amber-100 transition hover:bg-zinc-900"
              >
                <span className="truncate">Use custom tag: {normalizedQuery}</span>
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                  Custom
                </span>
              </button>
            ) : null}

            {filteredOptions.map((option) => {
              const isSelected = option.tag === normalizedValue;
              return (
                <button
                  key={option.tag}
                  type="button"
                  onClick={() => {
                    onChange(option.tag);
                    setQuery('');
                    setOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm transition',
                    isSelected ? 'bg-emerald-500/12 text-emerald-100' : 'text-zinc-200 hover:bg-zinc-900'
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{option.label}</div>
                    <div className="text-xs text-zinc-500">{option.tag}</div>
                  </div>
                  {isSelected ? <Check className="h-4 w-4 shrink-0 text-emerald-300" /> : null}
                </button>
              );
            })}

            {filteredOptions.length === 0 && !showCustomOption ? (
              <div className="rounded-lg border border-dashed border-zinc-800 px-3 py-3 text-xs text-zinc-500">
                No matching packs found.
              </div>
            ) : null}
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
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadFallbackLocale, setUploadFallbackLocale] = useState(getDefaultDictionaryFallbacks().locale);
  const [uploadFallbackPackTag, setUploadFallbackPackTag] = useState(getDefaultDictionaryFallbacks().packTag);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadFileKind, setUploadFileKind] = useState<UploadFileKind>(null);
  const [tabularSheet, setTabularSheet] = useState<ParsedTabularSheet | null>(null);
  const [columnMapping, setColumnMapping] = useState<DictionaryColumnMapping>(EMPTY_DICTIONARY_COLUMN_MAPPING);
  const [savedPreset, setSavedPreset] = useState<UploadPreset | null>(null);
  const [showColumnMapping, setShowColumnMapping] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>(null);
  const [deleting, setDeleting] = useState(false);

  const tabularMappingIssues = useMemo(() => {
    if (!tabularSheet) {
      return [];
    }

    const issues = getDictionaryColumnMappingIssues(columnMapping);
    if (hasDuplicateDictionaryColumnMapping(columnMapping)) {
      return [...issues, 'mapping_conflict'];
    }

    return issues;
  }, [columnMapping, tabularSheet]);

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
      description: `This will permanently remove ${selectedRows.length} selected row${selectedRows.length === 1 ? '' : 's'} from the dictionary.`,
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
      description: 'This will permanently remove every uploaded dictionary row from the database.',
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

  const openUploadModal = () => {
    try {
      const rawPreset = window.localStorage.getItem(DICTIONARY_UPLOAD_PRESET_STORAGE_KEY);
      setSavedPreset(rawPreset ? (JSON.parse(rawPreset) as UploadPreset) : null);
    } catch {
      setSavedPreset(null);
    }

    setUploadModalOpen(true);
  };

  const handleUploadFile = async (file: File | null) => {
    if (!file) {
      return;
    }

    const detectedKind = getUploadFileKind(file);
    if (!detectedKind) {
      setMessage({
        type: 'error',
        text: 'Please select a valid .json, .csv, .xls, or .xlsx file.',
      });
      return;
    }

    setUploadFile(file);
    setUploadFileKind(detectedKind);
    setMessage(null);

    if (detectedKind === 'json') {
      setTabularSheet(null);
      setColumnMapping(EMPTY_DICTIONARY_COLUMN_MAPPING);
      setShowColumnMapping(false);
      return;
    }

    try {
      const parsedSheet = await parseTabularFile(file);
      const suggestedMapping = suggestDictionaryColumnMapping(parsedSheet.headers);
      const mappingIssues = getDictionaryColumnMappingIssues(suggestedMapping);
      const hasConflicts = hasDuplicateDictionaryColumnMapping(suggestedMapping);

      setTabularSheet(parsedSheet);
      setColumnMapping(suggestedMapping);
      setShowColumnMapping(mappingIssues.length > 0 || hasConflicts);
    } catch (error) {
      setUploadFile(null);
      setUploadFileKind(null);
      setTabularSheet(null);
      setColumnMapping(EMPTY_DICTIONARY_COLUMN_MAPPING);
      setShowColumnMapping(false);
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to parse tabular upload file.',
      });
    }
  };

  const saveUploadPreset = (options?: { silent?: boolean }) => {
    const nextPreset: UploadPreset = {
      fallbackLocale: uploadFallbackLocale,
      fallbackPackTag: uploadFallbackPackTag,
      columnMapping,
    };

    window.localStorage.setItem(DICTIONARY_UPLOAD_PRESET_STORAGE_KEY, JSON.stringify(nextPreset));
    setSavedPreset(nextPreset);
    if (!options?.silent) {
      setCopyToast({ text: 'Upload preset saved.' });
    }
  };

  const applySavedPreset = () => {
    if (!savedPreset || !tabularSheet) {
      setMessage({
        type: 'error',
        text: 'No saved preset is available for this file yet.',
      });
      return;
    }

    setUploadFallbackLocale(savedPreset.fallbackLocale);
    setUploadFallbackPackTag(savedPreset.fallbackPackTag);
    setColumnMapping(applyDictionaryColumnPreset(savedPreset.columnMapping, tabularSheet.headers));
    setShowColumnMapping(true);
    setMessage({
      type: 'info',
      text: 'Saved preset applied. Review the mapped columns before uploading.',
    });
  };

  const closeUploadModal = () => {
    setUploadModalOpen(false);
    setDragActive(false);
    setUploadFile(null);
    setUploadFileKind(null);
    setTabularSheet(null);
    setColumnMapping(EMPTY_DICTIONARY_COLUMN_MAPPING);
    setShowColumnMapping(false);
    setUploadProgress(null);
    const defaults = getDefaultDictionaryFallbacks();
    setUploadFallbackLocale(defaults.locale);
    setUploadFallbackPackTag(defaults.packTag);
  };

  const handleUploadSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!uploadFile || !uploadFileKind) {
      setMessage({
        type: 'error',
        text: 'Please choose a supported file before uploading.',
      });
      return;
    }

    if (uploadFileKind === 'tabular' && tabularMappingIssues.length > 0) {
      setMessage({
        type: 'error',
        text: 'Please complete the required Key and Value column mapping before uploading.',
      });
      return;
    }

    setUploading(true);
    setMessage(null);
    setUploadProgress(null);

    try {
      if (uploadFileKind === 'tabular') {
        if (!tabularSheet) {
          throw new Error('Spreadsheet was not parsed. Choose the file again before uploading.');
        }

        const uploadRows = buildDictionaryPayloadFromRows(tabularSheet.rows, columnMapping).map((row) => ({
          ...row,
          locale: row.locale || uploadFallbackLocale,
          pack: row.pack || normalizePackTag(uploadFallbackPackTag) || DEFAULT_PACK_TAG,
        }));
        if (uploadRows.length === 0) {
          throw new Error('No valid dictionary rows were found after applying the column mapping.');
        }

        const totalChunks = Math.max(1, Math.ceil(uploadRows.length / DICTIONARY_UPLOAD_CHUNK_SIZE));
        const totals = {
          receivedCount: 0,
          processedCount: 0,
          insertedCount: 0,
          updatedCount: 0,
          invalidCount: 0,
        };
        let workspaceSync: DictionaryUploadResponse['workspaceSync'];
        let workspaceSyncError: string | undefined;

        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
          const currentChunk = chunkIndex + 1;
          const fromIndex = chunkIndex * DICTIONARY_UPLOAD_CHUNK_SIZE;
          const chunk = uploadRows.slice(fromIndex, fromIndex + DICTIONARY_UPLOAD_CHUNK_SIZE);

          setUploadProgress({
            currentChunk,
            totalChunks,
            processedRows: fromIndex,
            totalRows: uploadRows.length,
          });

          const response = await fetch('/api/dictionary/upload', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              rows: chunk,
              chunkIndex: currentChunk,
              totalChunks,
            }),
          });
          const payload = await readJson<DictionaryUploadResponse>(response);

          if (!response.ok || !payload.success || !payload.data) {
            throw new Error(payload.error?.message || `Upload failed at chunk ${currentChunk} of ${totalChunks}.`);
          }

          totals.receivedCount += payload.data.receivedCount;
          totals.processedCount += payload.data.processedCount;
          totals.insertedCount += payload.data.insertedCount;
          totals.updatedCount += payload.data.updatedCount;
          totals.invalidCount += payload.data.invalidCount;
          workspaceSync = payload.workspaceSync ?? workspaceSync;
          workspaceSyncError = payload.workspaceSyncError ?? workspaceSyncError;

          setUploadProgress({
            currentChunk,
            totalChunks,
            processedRows: Math.min(uploadRows.length, fromIndex + chunk.length),
            totalRows: uploadRows.length,
          });
        }

        setMessage({
          type: 'success',
          text:
            `Upload complete. Processed ${totals.processedCount}, inserted ${totals.insertedCount}, updated ${totals.updatedCount}, invalid ${totals.invalidCount}.` +
            (workspaceSync
              ? ` Workspace sync projected ${workspaceSync.insertedCount} new strings into ${workspaceSync.assignment.fileTitle || workspaceSync.assignment.fileSlug || 'the default workspace'}.`
              : workspaceSyncError
                ? ` Dictionary upload succeeded, but workspace sync failed: ${workspaceSyncError}`
                : ''),
        });
        setCopyToast({ text: 'Dictionary upload completed.' });
        saveUploadPreset({ silent: true });
        closeUploadModal();
        setReloadToken((current) => current + 1);
        return;
      }

      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('fallbackLocale', uploadFallbackLocale);
      formData.append('fallbackPackTag', normalizePackTag(uploadFallbackPackTag) || DEFAULT_PACK_TAG);

      const response = await fetch('/api/dictionary/upload', {
        method: 'POST',
        body: formData,
      });
      const payload = await readJson<DictionaryUploadResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Upload failed.');
      }

      setMessage({
        type: 'success',
        text:
          `Upload complete. Processed ${payload.data.processedCount}, inserted ${payload.data.insertedCount}, updated ${payload.data.updatedCount}, invalid ${payload.data.invalidCount}.` +
          (payload.workspaceSync
            ? ` Workspace sync projected ${payload.workspaceSync.insertedCount} new strings into ${payload.workspaceSync.assignment.fileTitle || payload.workspaceSync.assignment.fileSlug || 'the default workspace'}.`
            : payload.workspaceSyncError
              ? ` Dictionary upload succeeded, but workspace sync failed: ${payload.workspaceSyncError}`
              : ''),
      });
      setCopyToast({ text: 'Dictionary upload completed.' });
      closeUploadModal();
      setReloadToken((current) => current + 1);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Upload failed.',
      });
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-4 text-zinc-100 md:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 px-5 py-4 shadow-2xl shadow-black/20">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.24em] text-zinc-500">Material Warehouse</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-white">Dictionary Explorer</h1>
              <p className="mt-2 max-w-4xl text-sm text-zinc-400">
                Browse manually ingested STBL strings across Base Game and DLC packs. Search by text or hex key and copy values instantly.
              </p>
              <div className="mt-4 inline-flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-emerald-100">
                <Database className="h-4 w-4" />
                Total Dictionary Records:{' '}
                <span className="font-black text-white">
                  {totalDictionaryRecords === null ? 'Loading...' : totalDictionaryRecords.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openUploadModal}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-zinc-100 transition-all duration-200 hover:border-zinc-600 hover:text-white"
              >
                <UploadCloud className="h-4 w-4" />
                Upload STBL / Spreadsheet
              </button>
              <button
                type="button"
                onClick={openDeleteAllModal}
                disabled={loading || total === 0}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/12 px-4 py-2.5 text-sm font-semibold text-rose-200 transition-all duration-200 hover:border-rose-400/40 hover:bg-rose-500/18 disabled:cursor-not-allowed disabled:opacity-40"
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
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : message.type === 'error'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  : 'border-blue-500/30 bg-blue-500/10 text-blue-200'
            )}
          >
            {message.text}
          </section>
        ) : null}

        {copyToast ? (
          <div className="pointer-events-none fixed right-6 top-6 z-50">
            <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-3 py-2 text-sm font-semibold text-emerald-100 shadow-2xl shadow-black/30">
              <CheckCircle2 className="h-4 w-4" />
              {copyToast.text}
            </div>
          </div>
        ) : null}

        {deleteModal ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 px-4 py-6">
            <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl shadow-black/50">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10">
                  <AlertCircle className="h-5 w-5 text-rose-200" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-black tracking-tight text-white">{deleteModal.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">{deleteModal.description}</p>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteModal(null)}
                  disabled={deleting}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm text-zinc-200 transition-all duration-200 hover:border-zinc-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleting}
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-100 transition-all duration-200 hover:border-rose-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {uploadModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6">
            <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl shadow-black/50">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-black tracking-tight text-white">Upload STBL / Spreadsheet</h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    Supports JSON, CSV, XLS, and XLSX dictionary imports with fallback locale and pack metadata.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeUploadModal}
                  disabled={uploading}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-zinc-300 transition hover:border-zinc-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Close upload modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form className="space-y-4" onSubmit={handleUploadSubmit}>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-3 text-xs text-zinc-400">
                  <span className="font-semibold uppercase tracking-[0.12em] text-zinc-500">Example Template</span>
                  <a
                    href="/api/dictionary/template?format=csv"
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </a>
                  <a
                    href="/api/dictionary/template?format=xlsx"
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    XLSX
                  </a>
                  {savedPreset && tabularSheet ? (
                    <button
                      type="button"
                      onClick={applySavedPreset}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-100 transition hover:border-emerald-400/40"
                    >
                      <TableProperties className="h-3.5 w-3.5" />
                      Use Saved Preset
                    </button>
                  ) : null}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Fallback Locale</span>
                    <select
                      value={uploadFallbackLocale}
                      onChange={(event) => setUploadFallbackLocale(event.target.value)}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none"
                    >
                      {LOCALE_OPTIONS.map((locale) => (
                        <option key={locale.name} value={locale.name}>
                          {locale.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-2">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Fallback Pack Tag</span>
                    <PackCombobox value={uploadFallbackPackTag} onChange={setUploadFallbackPackTag} />
                  </div>
                </div>

                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    setDragActive(false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragActive(false);
                    void handleUploadFile(event.dataTransfer.files?.[0] ?? null);
                  }}
                  className={cn(
                    'rounded-xl border-2 border-dashed p-5 text-center transition',
                    dragActive
                      ? 'border-emerald-500/70 bg-emerald-500/10'
                      : 'border-zinc-700 bg-zinc-950'
                  )}
                >
                  <UploadCloud className="mx-auto h-7 w-7 text-zinc-400" />
                  <p className="mt-2 text-sm text-zinc-300">Drop `.json`, `.csv`, `.xls`, or `.xlsx` here, or select manually.</p>
                  <label className="mt-3 inline-flex cursor-pointer items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-zinc-600">
                    Choose Import File
                    <input
                      type="file"
                      accept=".json,.csv,.xls,.xlsx,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      className="hidden"
                      onChange={(event) => {
                        void handleUploadFile(event.target.files?.[0] ?? null);
                      }}
                    />
                  </label>
                  <p className="mt-2 text-xs text-zinc-500">
                    {uploadFile ? `Selected: ${uploadFile.name}` : 'No file selected yet.'}
                  </p>
                  {uploadFileKind ? (
                    <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-300">
                      {uploadFileKind === 'json' ? <FileText className="h-3.5 w-3.5" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
                      {uploadFileKind === 'json' ? 'JSON payload' : `${tabularSheet?.sourceType?.toUpperCase() ?? 'Tabular'} import`}
                    </div>
                  ) : null}
                </div>

                {tabularSheet ? (
                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Detected Spreadsheet</div>
                        <div className="mt-1 text-sm text-zinc-200">
                          {tabularSheet.sheetName} / {tabularSheet.rowCount.toLocaleString()} rows
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowColumnMapping((current) => !current)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                        >
                          <TableProperties className="h-3.5 w-3.5" />
                          {showColumnMapping ? 'Hide Column Mapping' : 'Adjust Column Mapping'}
                        </button>
                        <button
                          type="button"
                          onClick={() => saveUploadPreset()}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                        >
                          <Save className="h-3.5 w-3.5" />
                          Save Preset
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-2 text-xs text-zinc-400 md:grid-cols-2">
                      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
                        Key: <span className="font-semibold text-zinc-100">{columnMapping.instanceId ?? 'Unmapped'}</span>
                      </div>
                      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
                        Value: <span className="font-semibold text-zinc-100">{columnMapping.text ?? 'Unmapped'}</span>
                      </div>
                      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
                        Locale: <span className="font-semibold text-zinc-100">{columnMapping.locale ?? 'Use fallback locale'}</span>
                      </div>
                      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
                        Pack: <span className="font-semibold text-zinc-100">{columnMapping.pack ?? 'Use fallback pack'}</span>
                      </div>
                    </div>

                    {tabularMappingIssues.length > 0 ? (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                        {tabularMappingIssues.includes('mapping_conflict')
                          ? 'Two mapped fields point to the same spreadsheet column. Please adjust the mapping.'
                          : `Missing required mapping: ${tabularMappingIssues.join(', ')}.`}
                      </div>
                    ) : null}

                    {showColumnMapping ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        {([
                          ['instanceId', 'Key / Instance ID'],
                          ['text', 'Value / Text'],
                          ['locale', 'Locale'],
                          ['pack', 'Pack'],
                        ] as const).map(([key, label]) => (
                          <label key={key} className="space-y-2">
                            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">{label}</span>
                            <select
                              value={columnMapping[key] ?? ''}
                              onChange={(event) =>
                                setColumnMapping((current) => ({
                                  ...current,
                                  [key]: event.target.value || null,
                                }))
                              }
                              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none"
                            >
                              <option value="">
                                {key === 'locale' || key === 'pack' ? 'Use fallback value' : 'Select column'}
                              </option>
                              {tabularSheet.headers.map((header) => (
                                <option key={`${key}-${header}`} value={header}>
                                  {header}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {uploadProgress ? (
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-semibold text-zinc-100">
                        Uploading chunk {uploadProgress.currentChunk} of {uploadProgress.totalChunks}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">
                        {uploadProgress.processedRows.toLocaleString()} / {uploadProgress.totalRows.toLocaleString()} rows
                      </span>
                    </div>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{
                          width: `${uploadProgress.totalRows === 0 ? 0 : Math.round((uploadProgress.processedRows / uploadProgress.totalRows) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : null}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeUploadModal}
                    disabled={uploading}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm text-zinc-200 transition hover:border-zinc-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploading || !uploadFile || (uploadFileKind === 'tabular' && tabularMappingIssues.length > 0)}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-100 transition hover:border-emerald-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                    {uploading ? 'Uploading...' : 'Upload Dictionary'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 shadow-2xl shadow-black/20">
          <div className="grid gap-3 lg:grid-cols-[1.7fr_1fr_1fr_0.8fr]">
            <label className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
              <Search className="h-4 w-4 text-zinc-500" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search text, hex key, short id..."
                className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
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
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none"
            >
              <option value="100">100 rows</option>
              <option value="200">200 rows</option>
              <option value="500">500 rows</option>
              <option value="1000">1000 rows</option>
            </select>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 shadow-2xl shadow-black/20">
          {selectedRows.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-700/80 bg-zinc-950/80 px-4 py-3 shadow-lg shadow-black/20">
              <div className="rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-sm font-semibold text-zinc-100">
                {selectedRows.length} selected
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSourceIds([])}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-300 transition-all duration-200 hover:border-zinc-600 hover:text-zinc-100"
                >
                  <X className="h-4 w-4" />
                  Clear Selection
                </button>
                <button
                  type="button"
                  onClick={openDeleteSelectedModal}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3 py-2 text-sm font-semibold text-rose-200 transition-all duration-200 hover:border-rose-400/40 hover:bg-rose-500/18"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Selected
                </button>
              </div>
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading dictionary rows...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-6 text-sm text-zinc-500">
              No rows match current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm text-zinc-300">
                <thead className="text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-blue-400 focus:ring-blue-400"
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
                        'border-t border-zinc-800 align-top transition-all duration-200 hover:bg-zinc-950/60',
                        selectedSourceIds.includes(item.sourceId) && 'bg-blue-500/10'
                      )}
                    >
                      <td className="px-3 py-3 align-top">
                        <input
                          type="checkbox"
                          checked={selectedSourceIds.includes(item.sourceId)}
                          onChange={() => toggleRowSelection(item.sourceId)}
                          className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-blue-400 focus:ring-blue-400"
                          aria-label={`Select dictionary row ${item.hexKey}`}
                        />
                      </td>
                      <td className="max-w-[820px] px-3 py-3 text-sm text-zinc-100">
                        <div className="whitespace-pre-wrap break-words">{item.text}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-zinc-300">{getPackDisplayName(item.pack)}</td>
                      <td className="px-3 py-3 text-xs text-zinc-300">{getLocaleDisplayName(item.locale)}</td>
                      <td className="px-3 py-3 font-mono text-xs text-zinc-200">{item.hexKey}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.text, 'Text')}
                            title="Copy Text"
                            aria-label={`Copy text for ${item.hexKey}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'Hex Key')}
                            title="Copy Hex Key"
                            aria-label={`Copy hex key ${item.hexKey}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                          >
                            <Hash className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.hexKey, 'String Reference')}
                            title="Copy String Reference"
                            aria-label={`Copy string reference for ${item.hexKey}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-zinc-200 transition hover:border-zinc-600 hover:text-white"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 flex w-full items-center justify-between gap-3 border-t border-zinc-800 pt-3">
            <div className="text-sm text-zinc-400">
              Showing {showingStart} to {showingEnd} of {total.toLocaleString()} results
            </div>

            <div className="flex items-center gap-3 text-sm text-zinc-300">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                className="rounded-lg border border-zinc-800 px-3 py-2 transition hover:border-zinc-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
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
                className="rounded-lg border border-zinc-800 px-3 py-2 transition hover:border-zinc-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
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
