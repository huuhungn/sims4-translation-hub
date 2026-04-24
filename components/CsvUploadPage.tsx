'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  TableProperties,
  UploadCloud,
} from 'lucide-react';
import { AdminStatCard } from '@/components/admin/AdminStatCard';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { cn } from '@/lib/utils';
import {
  buildIngestPayloadFromMappedRows,
  parseUploadFile,
  suggestColumnMapping,
  type ParsedUploadSheet,
  type UploadBuildResult,
  type UploadColumnMapping,
} from '@/lib/csv-upload';
import { DEFAULT_PACK_TAG, PACK_OPTIONS } from '@/lib/sims-reference';

type UploadPhase = 'idle' | 'parsing' | 'mapping' | 'grouping' | 'lookup' | 'uploading';

type UploadMessage = {
  type: 'success' | 'error';
  text: string;
};

type LookupProgress = {
  currentBatch: number;
  totalBatches: number;
  percentage: number;
  checkedItems: number;
  totalItems: number;
};

type CsvUploadPageProps = {
  lookupChunkSize?: number;
  uploadChunkSize?: number;
};

type UploadSummary = {
  parsedRows: number;
  groupedStrings: number;
  skippedCount: number;
  insertedCount: number;
  updatedCount: number;
};

type IngestResponse = {
  success: boolean;
  message?: string;
  data?: {
    canonicalCount: number;
    insertedCount: number;
    updatedCount: number;
  };
  error?: { message?: string };
};

type IngestLookupResponse = {
  success: boolean;
  data?: {
    candidateCounts: Record<string, number>;
  };
  error?: { message?: string };
};

const EMPTY_MAPPING: UploadColumnMapping = {
  instanceId: null,
  englishText: null,
  translation: null,
  pack: null,
};

function getPhaseLabel(
  phase: UploadPhase,
  lookupProgress: LookupProgress | null,
  uploadProgress: LookupProgress | null
): string {
  switch (phase) {
    case 'parsing':
      return 'Parsing file...';
    case 'mapping':
      return 'Map columns';
    case 'grouping':
      return 'Grouping data...';
    case 'lookup':
      if (!lookupProgress) {
        return 'Looking up existing data...';
      }
      return `Looking up existing data: Batch ${lookupProgress.currentBatch} of ${lookupProgress.totalBatches} (${lookupProgress.percentage}%)`;
    case 'uploading':
      if (!uploadProgress) {
        return 'Uploading data...';
      }
      return `Uploading data: Chunk ${uploadProgress.currentBatch} of ${uploadProgress.totalBatches} (${uploadProgress.percentage}%)`;
    default:
      return 'Ready';
  }
}

export default function CsvUploadPage({
  lookupChunkSize = 5000,
  uploadChunkSize = 1000,
}: CsvUploadPageProps) {
  const [selectedFileName, setSelectedFileName] = useState('');
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [sheet, setSheet] = useState<ParsedUploadSheet | null>(null);
  const [mapping, setMapping] = useState<UploadColumnMapping>(EMPTY_MAPPING);
  const [fallbackPackTag, setFallbackPackTag] = useState(DEFAULT_PACK_TAG);
  const [message, setMessage] = useState<UploadMessage | null>(null);
  const [lookupProgress, setLookupProgress] = useState<LookupProgress | null>(null);
  const [uploadProgress, setUploadProgress] = useState<LookupProgress | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadSummary, setUploadSummary] = useState<UploadSummary | null>(null);

  const preview = useMemo<UploadBuildResult | null>(() => {
    if (!sheet) return null;
    return buildIngestPayloadFromMappedRows(sheet.rows, mapping, fallbackPackTag);
  }, [sheet, mapping, fallbackPackTag]);

  const previewRows = useMemo(() => sheet?.rows.slice(0, 5) ?? [], [sheet]);
  const isBusy = phase === 'parsing' || phase === 'grouping' || phase === 'lookup' || phase === 'uploading';

  useEffect(() => {
    if (phase !== 'lookup' && phase !== 'uploading') {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [phase]);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setSelectedFileName(file.name);
    setMessage(null);
    setUploadSummary(null);
    setSheet(null);
    setMapping(EMPTY_MAPPING);
    setFallbackPackTag(DEFAULT_PACK_TAG);
    setLookupProgress(null);
    setUploadProgress(null);
    setPhase('parsing');

    try {
      const parsedSheet = await parseUploadFile(file);
      const suggestedMapping = suggestColumnMapping(parsedSheet.headers);
      setSheet(parsedSheet);
      setMapping(suggestedMapping);
      setPhase('mapping');
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to parse file.',
      });
      setPhase('idle');
    }
  };

  const handleUpload = async () => {
    if (!preview || preview.payload.length === 0 || preview.missingColumns.length > 0) {
      setMessage({
        type: 'error',
        text: 'Please provide a valid file and complete the column mapping before uploading.',
      });
      return;
    }

    setPhase('lookup');
    setMessage(null);
    setLookupProgress(null);
    setUploadProgress(null);

    const payloadItems = preview.payload;
    const totalItems = payloadItems.length;
    const lookupCounts: Record<string, number> = {};
    const lookupBatchCount = Math.max(1, Math.ceil(totalItems / lookupChunkSize));

    for (let lookupIndex = 0; lookupIndex < lookupBatchCount; lookupIndex += 1) {
      const currentBatch = lookupIndex + 1;
      const fromIndex = lookupIndex * lookupChunkSize;
      const toIndex = Math.min(fromIndex + lookupChunkSize, totalItems);
      const lookupItems = payloadItems.slice(fromIndex, toIndex).map((item) => ({
        instanceId: item.instanceId,
        dlcTag: item.dlcTag ?? fallbackPackTag,
      }));

      setLookupProgress({
        currentBatch,
        totalBatches: lookupBatchCount,
        percentage: Math.round((lookupIndex / lookupBatchCount) * 100),
        checkedItems: fromIndex,
        totalItems,
      });

      try {
        const response = await fetch('/api/ingest/lookup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ items: lookupItems }),
        });

        const payload = (await response.json()) as IngestLookupResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Failed to lookup existing candidate counts.');
        }

        Object.assign(lookupCounts, payload.data.candidateCounts);
        setLookupProgress({
          currentBatch,
          totalBatches: lookupBatchCount,
          percentage: Math.round((currentBatch / lookupBatchCount) * 100),
          checkedItems: toIndex,
          totalItems,
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown lookup error.';
        setMessage({
          type: 'error',
          text: `Failed during lookup batch ${currentBatch} of ${lookupBatchCount}. ${errorMessage} Please try again.`,
        });
        setLookupProgress(null);
        setPhase('mapping');
        return;
      }
    }

    const filteredPayload = payloadItems.filter((item) => {
      const lookupKey = `${item.instanceId}|${item.dlcTag ?? fallbackPackTag}`;
      const dbCandidateCount = lookupCounts[lookupKey];
      if (typeof dbCandidateCount !== 'number') {
        return true;
      }
      return item.options.length > dbCandidateCount;
    });

    const skippedCount = totalItems - filteredPayload.length;
    setLookupProgress(null);

    if (filteredPayload.length === 0) {
      setMessage({
        type: 'success',
        text: `Processed ${totalItems} grouped strings. Kept: 0, Skipped: ${skippedCount}. Everything is already up to date.`,
      });
      setUploadSummary({
        parsedRows: sheet?.rowCount ?? 0,
        groupedStrings: totalItems,
        skippedCount,
        insertedCount: 0,
        updatedCount: 0,
      });
      setPhase('mapping');
      return;
    }

    setPhase('uploading');
    const totalChunks = Math.max(1, Math.ceil(filteredPayload.length / uploadChunkSize));
    let insertedCount = 0;
    let updatedCount = 0;

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
      const currentChunk = chunkIndex + 1;
      const fromIndex = chunkIndex * uploadChunkSize;
      const toIndex = Math.min(fromIndex + uploadChunkSize, filteredPayload.length);
      const chunkPayload = filteredPayload.slice(fromIndex, toIndex);

      setUploadProgress({
        currentBatch: currentChunk,
        totalBatches: totalChunks,
        percentage: Math.round((chunkIndex / totalChunks) * 100),
        checkedItems: fromIndex,
        totalItems: filteredPayload.length,
      });

      try {
        const response = await fetch('/api/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(chunkPayload),
        });

        const payload = (await response.json()) as IngestResponse;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error?.message || 'Failed to upload grouped payload.');
        }

        insertedCount += payload.data?.insertedCount ?? 0;
        updatedCount += payload.data?.updatedCount ?? 0;

        setUploadProgress({
          currentBatch: currentChunk,
          totalBatches: totalChunks,
          percentage: Math.round((currentChunk / totalChunks) * 100),
          checkedItems: toIndex,
          totalItems: filteredPayload.length,
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown upload error.';
        setMessage({
          type: 'error',
          text: `Failed at chunk ${currentChunk} of ${totalChunks}. ${errorMessage} Please try again.`,
        });
        setUploadProgress(null);
        setPhase('mapping');
        return;
      }
    }

    try {
      setMessage({
        type: 'success',
        text: `Processed ${totalItems} grouped strings. Kept: ${filteredPayload.length}, Skipped: ${skippedCount}. Inserted: ${insertedCount}, Updated: ${updatedCount}.`,
      });
      setUploadSummary({
        parsedRows: sheet?.rowCount ?? 0,
        groupedStrings: filteredPayload.length,
        skippedCount,
        insertedCount,
        updatedCount,
      });
      setPhase('mapping');
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to upload grouped payload.',
      });
      setPhase('mapping');
    } finally {
      setUploadProgress(null);
    }
  };

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-8 relative z-10">
      <AdminToolbar
        eyebrow="Upload"
        title="CSV / XLSX Upload"
        description="Upload community translation spreadsheets, map columns, validate payloads, and ship clean grouped strings into the ingestion pipeline."
      />

      <div className="bg-white p-8 rounded-3xl border border-zinc-200/80 shadow-sm space-y-8">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-4">
            <label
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
                const file = event.dataTransfer.files?.[0];
                if (!file) return;
                const syntheticTarget = { files: [file] } as unknown as HTMLInputElement;
                void handleFileSelected({ target: syntheticTarget } as React.ChangeEvent<HTMLInputElement>);
              }}
              className={cn(
                'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition',
                dragActive
                  ? 'border-blue-400 bg-blue-50/70'
                  : 'border-zinc-200 bg-zinc-50/80 hover:border-blue-300 hover:bg-blue-50/40'
              )}
            >
              <FileSpreadsheet className="h-10 w-10 text-zinc-400" />
              <span className="mt-4 text-lg font-bold text-zinc-900">Select a CSV or XLSX file</span>
              <span className="mt-2 text-sm text-zinc-500">
                UTF-8 CSV and XLSX are supported. HTML entities like <code>&amp;quot;</code> will be decoded automatically.
              </span>
              <span className="mt-2 text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">
                {dragActive ? 'Drop file to parse now' : 'Drag and drop a file here'}
              </span>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-500">
                <span className="font-semibold uppercase tracking-[0.12em] text-zinc-500">Dictionary Explorer Template</span>
                <a
                  href="/api/dictionary/template?format=csv"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-900"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </a>
                <a
                  href="/api/dictionary/template?format=xlsx"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-900"
                >
                  <Download className="h-3.5 w-3.5" />
                  XLSX
                </a>
              </div>
              <input
                type="file"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                className="mt-6 block text-sm"
                onChange={handleFileSelected}
              />
            </label>

            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-600">
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Fallback Pack</span>
                <select
                  value={fallbackPackTag}
                  onChange={(event) => setFallbackPackTag(event.target.value)}
                  className="mt-2 w-full rounded-xl border border-zinc-200 bg-white px-3 py-3 text-sm font-medium text-zinc-900"
                >
                  {PACK_OPTIONS.map((option) => (
                    <option key={option.tag} value={option.tag}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <div className="text-xs text-zinc-500">
                  Used whenever the spreadsheet does not provide a Pack/DLC column.
                </div>
              </label>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-600">
              <span className="font-semibold text-zinc-800">Status:</span>{' '}
              {getPhaseLabel(phase, lookupProgress, uploadProgress)}
              {selectedFileName ? <span className="ml-2 text-zinc-500">({selectedFileName})</span> : null}
              {sheet ? <span className="ml-2 text-zinc-500">[{sheet.sourceType.toUpperCase()} / {sheet.sheetName}]</span> : null}
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminStatCard title="Rows Parsed" value={sheet?.rowCount ?? 0} icon={FileSpreadsheet} />
              <AdminStatCard title="Unique Strings" value={preview?.groupedCount ?? 0} icon={TableProperties} />
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-500">Upload Summary</h2>
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Total candidates</span>
                  <span className="font-semibold text-zinc-900">{preview?.dedupedCandidateCount ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Current phase</span>
                  <span className="font-semibold text-zinc-900">{getPhaseLabel(phase, lookupProgress, uploadProgress)}</span>
                </div>
                {uploadSummary ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Skipped</span>
                      <span className="font-semibold text-zinc-900">{uploadSummary.skippedCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Inserted</span>
                      <span className="font-semibold text-zinc-900">{uploadSummary.insertedCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Updated</span>
                      <span className="font-semibold text-zinc-900">{uploadSummary.updatedCount}</span>
                    </div>
                  </>
                ) : null}
              </div>

              {preview ? (
                <div className="mt-6 space-y-2 text-xs text-zinc-500">
                  <div>
                    <span className="font-bold uppercase tracking-wide text-zinc-600">Mapping:</span>{' '}
                    <span>instanceId={preview.mapping.instanceId ?? 'unset'}</span>,{' '}
                    <span>englishText={preview.mapping.englishText ?? 'unset'}</span>,{' '}
                    <span>translation={preview.mapping.translation ?? 'unset'}</span>,{' '}
                    <span>pack={preview.mapping.pack ?? `fallback:${fallbackPackTag}`}</span>
                  </div>
                  {preview.missingColumns.length > 0 ? (
                    <div className="text-rose-600">
                      Missing required mappings: {preview.missingColumns.join(', ')}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {message ? (
          <div
            className={cn(
              'flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold',
              message.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            )}
          >
            {message.type === 'success' ? <CheckCircle2 className="h-5 w-5" /> : <AlertCircle className="h-5 w-5" />}
            {message.text}
          </div>
        ) : null}

        {sheet ? (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
              <div className="border-b border-zinc-100 px-5 py-4 flex items-center gap-2">
                <TableProperties className="h-4 w-4 text-zinc-400" />
                <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-500">Column Mapping</h2>
              </div>
              <div className="grid gap-4 px-5 py-5 md:grid-cols-3">
                {([
                  ['instanceId', 'Instance ID'],
                  ['englishText', 'English Text'],
                  ['translation', 'Translation'],
                  ['pack', 'Pack / DLC'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">{label}</span>
                    <select
                      value={mapping[key] ?? ''}
                      onChange={(event) =>
                        setMapping((current) => ({
                          ...current,
                          [key]: event.target.value || null,
                        }))
                      }
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-3 text-sm font-medium text-zinc-900"
                    >
                      <option value="">Select column</option>
                      {sheet.headers.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-zinc-100 px-5 py-4">
                <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-500">First 5 Rows Preview</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-zinc-100 text-sm">
                  <thead className="bg-zinc-50 text-left text-xs uppercase tracking-[0.18em] text-zinc-500">
                    <tr>
                      {sheet.headers.map((header) => (
                        <th key={header} className="px-4 py-3">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 bg-white">
                    {previewRows.map((row, rowIndex) => (
                      <tr key={`preview-row-${rowIndex}`}>
                        {sheet.headers.map((header) => (
                          <td key={`${rowIndex}-${header}`} className="px-4 py-3 text-zinc-700 max-w-[260px]">
                            <div className="line-clamp-2 whitespace-pre-wrap">{row[header] || '-'}</div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-zinc-100 px-5 py-4">
                <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-500">Grouped Payload Preview</h2>
              </div>
              <div className="max-h-[360px] overflow-y-auto divide-y divide-zinc-100">
                {preview?.payload.length ? (
                  preview.payload.slice(0, 20).map((item) => (
                    <div key={item.instanceId} className="px-5 py-4">
                      <div className="flex items-center justify-between gap-4">
                        <span className="font-mono text-xs text-zinc-500">{item.instanceId}</span>
                        <span className="text-xs font-semibold text-zinc-400">{item.options.length} candidates</span>
                      </div>
                      <p className="mt-2 text-sm font-medium text-zinc-900">{item.englishText}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {item.options.map((option) => (
                          <span
                            key={`${item.instanceId}-${option}`}
                            className="inline-flex rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700"
                          >
                            {option}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="px-5 py-12 text-center text-sm text-zinc-500">
                    Complete the column mapping to preview the grouped ingestion payload.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between pt-2">
          <div className="text-sm text-zinc-500">
            {preview?.payload.length
              ? `Ready to upload ${preview.payload.length} grouped strings.`
              : 'No grouped payload ready yet.'}
          </div>
          <button
            onClick={handleUpload}
            disabled={isBusy || !preview || preview.payload.length === 0 || preview.missingColumns.length > 0}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-8 py-3.5 text-sm font-bold text-white hover:bg-black shadow-md disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 hover:-translate-y-0.5"
          >
            {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" />}
            {phase === 'lookup'
              ? lookupProgress
                ? `Lookup ${lookupProgress.currentBatch}/${lookupProgress.totalBatches}`
                : 'Looking up...'
              : phase === 'uploading'
              ? uploadProgress
                ? `Uploading ${uploadProgress.currentBatch}/${uploadProgress.totalBatches}`
                : 'Uploading...'
              : 'Upload Grouped Payload'}
          </button>
        </div>
      </div>
    </div>
  );
}
