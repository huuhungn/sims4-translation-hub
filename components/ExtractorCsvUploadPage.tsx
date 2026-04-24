'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Papa from 'papaparse';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { AdminStatCard } from '@/components/admin/AdminStatCard';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { cn } from '@/lib/utils';

const REQUIRED_HEADERS = ['Key', 'Pack', 'Locale', 'Source Text'] as const;
const UPLOAD_CHUNK_SIZE = 500;

type UploadPhase = 'idle' | 'parsing' | 'ready' | 'uploading' | 'success' | 'error';

type ExtractorCsvRow = {
  Key: string;
  Pack: string;
  Locale: string;
  'Source Text': string;
};

type UploadMessage = {
  type: 'success' | 'error';
  text: string;
};

type UploadProgress = {
  currentChunk: number;
  totalChunks: number;
  uploadedRows: number;
  totalRows: number;
  percentage: number;
};

type UploadSummary = {
  receivedCount: number;
  processedCount: number;
  insertedCount: number;
  updatedCount: number;
  invalidCount: number;
};

type IngestChunkResponse = {
  success: boolean;
  receivedCount?: number;
  processedCount?: number;
  insertedCount?: number;
  updatedCount?: number;
  invalidCount?: number;
  errorsSample?: Array<{ index: number; reason: string }>;
  error?: {
    code?: string;
    message?: string;
    validationErrors?: Array<{ path?: Array<string | number>; message?: string }>;
    errors?: Array<{ path?: Array<string | number>; message?: string }>;
  };
  validationErrors?: Array<{ path?: Array<string | number>; message?: string }>;
  errors?: Array<{ path?: Array<string | number>; message?: string }>;
};

function normalizeHeader(value: string): string {
  return value.trim().replace(/^\uFEFF/, '').trim();
}

function getIngestErrorMessage(response: Response, payload: IngestChunkResponse | null): string {
  const validationErrors =
    payload?.error?.validationErrors ??
    payload?.error?.errors ??
    payload?.validationErrors ??
    payload?.errors ??
    [];
  const validationSummary = validationErrors
    .slice(0, 3)
    .map((issue) => {
      const path = issue.path?.length ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message ?? 'Invalid value'}`;
    })
    .join(' | ');
  const invalidSample = payload?.errorsSample?.[0]?.reason
    ? ` First row issue: ${payload.errorsSample[0].reason}`
    : '';
  const baseMessage = payload?.error?.message ?? `Server returned HTTP ${response.status}.`;

  return [baseMessage, validationSummary, invalidSample].filter(Boolean).join(' ');
}

function validateHeaders(fields: string[] | undefined) {
  const normalized = (fields ?? []).map(normalizeHeader);
  const expected = [...REQUIRED_HEADERS];

  if (normalized.length !== expected.length) {
    throw new Error(`CSV header must be exactly: ${expected.join(', ')}`);
  }

  for (let index = 0; index < expected.length; index += 1) {
    if (normalized[index] !== expected[index]) {
      throw new Error(`Invalid column ${index + 1}. Expected "${expected[index]}", received "${normalized[index] || 'empty'}".`);
    }
  }
}

function parseExtractorCsv(file: File): Promise<ExtractorCsvRow[]> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      worker: true,
      transformHeader: normalizeHeader,
      complete: (results) => {
        try {
          validateHeaders(results.meta.fields);

          if (results.errors.length > 0) {
            const firstError = results.errors[0];
            throw new Error(`CSV parse error on row ${firstError.row ?? 'unknown'}: ${firstError.message}`);
          }

          const rows = results.data
            .map((row) => ({
              Key: String(row.Key ?? '').trim(),
              Pack: String(row.Pack ?? '').trim(),
              Locale: String(row.Locale ?? '').trim(),
              'Source Text': String(row['Source Text'] ?? '').trim(),
            }))
            .filter((row) => row.Key || row.Pack || row.Locale || row['Source Text']);

          if (rows.length === 0) {
            throw new Error('CSV parsed successfully, but no data rows were found.');
          }

          resolve(rows);
        } catch (error) {
          reject(error);
        }
      },
      error: (error) => {
        reject(new Error(error.message));
      },
    });
  });
}

function chunkRows(rows: ExtractorCsvRow[], size: number): ExtractorCsvRow[][] {
  const chunks: ExtractorCsvRow[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

function waitForProgressPaint(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

export default function ExtractorCsvUploadPage() {
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ExtractorCsvRow[]>([]);
  const [message, setMessage] = useState<UploadMessage | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [summary, setSummary] = useState<UploadSummary | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const isAbortedRef = useRef(false);

  const previewRows = useMemo(() => rows.slice(0, 5), [rows]);
  const totalChunks = useMemo(() => Math.max(1, Math.ceil(rows.length / UPLOAD_CHUNK_SIZE)), [rows.length]);
  const isBusy = phase === 'parsing' || phase === 'uploading';

  useEffect(() => {
    if (phase !== 'uploading') {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [phase]);

  const resetUpload = useCallback(() => {
    isAbortedRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('idle');
    setFileName('');
    setRows([]);
    setMessage(null);
    setProgress(null);
    setSummary(null);
  }, []);

  const handleFile = useCallback(async (file: File) => {
    isAbortedRef.current = false;
    setFileName(file.name);
    setMessage(null);
    setSummary(null);
    setRows([]);
    setProgress(null);
    setPhase('parsing');

    try {
      const parsedRows = await parseExtractorCsv(file);
      setRows(parsedRows);
      setPhase('ready');
      setMessage({
        type: 'success',
        text: `Parsed ${parsedRows.length.toLocaleString()} dictionary rows. Review the preview, then start upload.`,
      });
    } catch (error) {
      setPhase('error');
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to parse CSV file.',
      });
    }
  }, []);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleFile(file);
    }
  };

  const handleUpload = async () => {
    if (rows.length === 0 || phase === 'uploading') {
      return;
    }

    const chunks = chunkRows(rows, UPLOAD_CHUNK_SIZE);
    const controller = new AbortController();
    abortRef.current = controller;
    isAbortedRef.current = false;
    setPhase('uploading');
    setMessage(null);
    setProgress({
      currentChunk: 0,
      totalChunks: chunks.length,
      uploadedRows: 0,
      totalRows: rows.length,
      percentage: 0,
    });

    const totals: UploadSummary = {
      receivedCount: 0,
      processedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      invalidCount: 0,
    };

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
      if (isAbortedRef.current) {
        setPhase('ready');
        setMessage({ type: 'error', text: 'Upload đã bị hủy. Bạn có thể chạy lại từ bản preview đã parse.' });
        setSummary(totals);
        abortRef.current = null;
        return;
      }

      const currentChunk = chunkIndex + 1;
      const chunk = chunks[chunkIndex];
      const uploadedRowsBeforeChunk = chunkIndex * UPLOAD_CHUNK_SIZE;

      setProgress({
        currentChunk,
        totalChunks: chunks.length,
        uploadedRows: uploadedRowsBeforeChunk,
        totalRows: rows.length,
        percentage: Math.round((uploadedRowsBeforeChunk / rows.length) * 100),
      });

      try {
        const response = await fetch('/api/dictionary/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rows: chunk,
            chunkIndex: currentChunk,
            totalChunks: chunks.length,
          }),
          signal: controller.signal,
        });

        const payload = (await response.json().catch(() => null)) as IngestChunkResponse | null;
        if (!response.ok || !payload?.success) {
          throw new Error(getIngestErrorMessage(response, payload));
        }

        if (isAbortedRef.current) {
          setPhase('ready');
          setMessage({ type: 'error', text: 'Upload đã bị hủy. Bạn có thể chạy lại từ bản preview đã parse.' });
          setSummary(totals);
          abortRef.current = null;
          return;
        }

        totals.receivedCount += payload.receivedCount ?? 0;
        totals.processedCount += payload.processedCount ?? 0;
        totals.insertedCount += payload.insertedCount ?? 0;
        totals.updatedCount += payload.updatedCount ?? 0;
        totals.invalidCount += payload.invalidCount ?? 0;

        const uploadedRowsAfterChunk = Math.min(rows.length, uploadedRowsBeforeChunk + chunk.length);
        setProgress({
          currentChunk,
          totalChunks: chunks.length,
          uploadedRows: uploadedRowsAfterChunk,
          totalRows: rows.length,
          percentage: Math.round((uploadedRowsAfterChunk / rows.length) * 100),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          setPhase('ready');
          setMessage({ type: 'error', text: 'Upload đã bị hủy. Bạn có thể chạy lại từ bản preview đã parse.' });
        } else {
          const errorMessage = error instanceof Error ? error.message : 'Unknown upload error.';
          setPhase('error');
          setMessage({
            type: 'error',
            text: `Upload stopped at chunk ${currentChunk} of ${chunks.length}. ${errorMessage} Re-run upload to retry from the parsed CSV.`,
          });
        }
        setSummary(totals);
        abortRef.current = null;
        return;
      }
    }

    setProgress({
      currentChunk: chunks.length,
      totalChunks: chunks.length,
      uploadedRows: rows.length,
      totalRows: rows.length,
      percentage: 100,
    });
    await waitForProgressPaint(200);
    setSummary(totals);
    setPhase('success');
    setMessage({
      type: 'success',
      text: `Ingested ${totals.processedCount.toLocaleString()} dictionary strings. Inserted ${totals.insertedCount.toLocaleString()}, updated ${totals.updatedCount.toLocaleString()}.`,
    });
    isAbortedRef.current = false;
    abortRef.current = null;
  };

  const handleCancelUpload = () => {
    isAbortedRef.current = true;
    abortRef.current?.abort();
  };

  return (
    <div className="relative z-10 mx-auto max-w-6xl space-y-8 p-10">
      <AdminToolbar
        eyebrow="Dictionary Import"
        title="Desktop Extractor CSV Upload"
        description="Import Dictionary_Import.csv exports with browser parsing, strict header validation, and chunked server upserts."
        actionsSlot={
          rows.length > 0 ? (
            <button
              type="button"
              onClick={resetUpload}
              disabled={phase === 'uploading'}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-sm font-bold text-zinc-100 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              Reset
            </button>
          ) : null
        }
      />

      <div className="grid gap-5 md:grid-cols-3">
        <AdminStatCard title="Parsed Rows" value={rows.length} icon={FileSpreadsheet} accentClassName="text-blue-600" />
        <AdminStatCard title="Upload Chunks" value={rows.length > 0 ? totalChunks : 0} icon={UploadCloud} accentClassName="text-emerald-600" />
        <AdminStatCard title="Chunk Size" value={UPLOAD_CHUNK_SIZE} icon={Database} accentClassName="text-zinc-700" />
      </div>

      <section className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-sm">
        <label
          onDragOver={(event) => {
            event.preventDefault();
            if (!isBusy) setDragActive(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setDragActive(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            if (isBusy) return;
            const file = event.dataTransfer.files?.[0];
            if (file) void handleFile(file);
          }}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition',
            dragActive
              ? 'border-emerald-400 bg-emerald-50'
              : 'border-zinc-200 bg-zinc-50 hover:border-emerald-300 hover:bg-emerald-50/50',
            isBusy && 'cursor-not-allowed opacity-70'
          )}
        >
          {phase === 'parsing' ? (
            <Loader2 className="h-11 w-11 animate-spin text-emerald-600" />
          ) : (
            <FileSpreadsheet className="h-11 w-11 text-zinc-400" />
          )}
          <span className="mt-4 text-lg font-black text-zinc-900">
            {phase === 'parsing' ? 'Parsing CSV in browser...' : 'Drop Dictionary_Import.csv here'}
          </span>
          <span className="mt-2 max-w-2xl text-sm text-zinc-500">
            Required header: <code>Key,Pack,Locale,Source Text</code>. The file is parsed locally, then uploaded in {UPLOAD_CHUNK_SIZE.toLocaleString()}-row chunks.
          </span>
          {fileName ? <span className="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">{fileName}</span> : null}
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={isBusy}
            onChange={handleInputChange}
            className="mt-6 block text-sm"
          />
        </label>
      </section>

      {message ? (
        <div
          className={cn(
            'flex items-start gap-3 rounded-xl border px-4 py-3 text-sm font-semibold',
            message.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          )}
        >
          {message.type === 'success' ? <CheckCircle2 className="mt-0.5 h-5 w-5" /> : <AlertCircle className="mt-0.5 h-5 w-5" />}
          <span>{message.text}</span>
        </div>
      ) : null}

      {progress ? (
        <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-lg font-black text-zinc-900">Uploading chunk {progress.currentChunk} of {progress.totalChunks}</h2>
              <p className="mt-1 text-sm text-zinc-500">
                {progress.uploadedRows.toLocaleString()} of {progress.totalRows.toLocaleString()} rows uploaded.
              </p>
            </div>
            {phase === 'uploading' ? (
              <button
                type="button"
                onClick={handleCancelUpload}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <XCircle className="h-4 w-4" />
                Hủy bỏ
              </button>
            ) : null}
          </div>
          <div className="mt-5 h-3 overflow-hidden rounded-full bg-zinc-100">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${progress.percentage}%` }}
            />
          </div>
          <div className="mt-2 text-right text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">
            {progress.percentage}%
          </div>
        </section>
      ) : null}

      {summary ? (
        <section className="grid gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm sm:grid-cols-5">
          <div>
            <div className="text-2xl font-black text-zinc-900">{summary.receivedCount.toLocaleString()}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-zinc-500">Received</div>
          </div>
          <div>
            <div className="text-2xl font-black text-zinc-900">{summary.processedCount.toLocaleString()}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-zinc-500">Processed</div>
          </div>
          <div>
            <div className="text-2xl font-black text-zinc-900">{summary.insertedCount.toLocaleString()}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-zinc-500">Inserted</div>
          </div>
          <div>
            <div className="text-2xl font-black text-zinc-900">{summary.updatedCount.toLocaleString()}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-zinc-500">Updated</div>
          </div>
          <div>
            <div className="text-2xl font-black text-zinc-900">{summary.invalidCount.toLocaleString()}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-zinc-500">Invalid</div>
          </div>
        </section>
      ) : null}

      {rows.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <div className="border-b border-zinc-100 px-5 py-4">
            <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-500">Preview</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-zinc-100 text-sm">
              <thead className="bg-zinc-50 text-left text-xs uppercase tracking-[0.18em] text-zinc-500">
                <tr>
                  {REQUIRED_HEADERS.map((header) => (
                    <th key={header} className="px-4 py-3">{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 bg-white">
                {previewRows.map((row, index) => (
                  <tr key={`${row.Key}-${index}`}>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-600">{row.Key}</td>
                    <td className="px-4 py-3 text-zinc-700">{row.Pack}</td>
                    <td className="px-4 py-3 text-zinc-700">{row.Locale}</td>
                    <td className="max-w-[520px] px-4 py-3 text-zinc-900">
                      <div className="line-clamp-2 whitespace-pre-wrap">{row['Source Text']}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-3 border-t border-zinc-100 px-5 py-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-zinc-500">
              Ready to upload {rows.length.toLocaleString()} rows across {totalChunks.toLocaleString()} chunks.
            </p>
            <button
              type="button"
              onClick={handleUpload}
              disabled={phase === 'uploading' || phase === 'parsing'}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 px-6 py-3 text-sm font-bold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-black disabled:cursor-not-allowed disabled:opacity-50"
            >
              {phase === 'uploading' ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" />}
              {phase === 'uploading' ? 'Uploading...' : 'Start Chunked Import'}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
