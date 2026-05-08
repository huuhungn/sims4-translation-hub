'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Papa from 'papaparse';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Gamepad2,
  Languages,
  Loader2,
  RotateCcw,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminWorkflowSteps, type AdminWorkflowStep } from '@/components/admin/AdminWorkflowSteps';
import { cn } from '@/lib/utils';

const CHUNK_SIZE = 500;
const SOURCE_PRIMARY_HEADERS = ['Key', 'Value', 'Locale', 'Pack'] as const;
const SOURCE_LEGACY_HEADERS = ['Key', 'Pack', 'Locale', 'Source Text'] as const;
const VIETNAMESE_HEADERS = ['Key', 'Translated Text'] as const;

type UploadMode = 'source' | 'vietnamese';
type UploadPhase = 'idle' | 'parsing' | 'ready' | 'uploading' | 'success' | 'error';
type UploadRow = Record<string, string>;
type UploadSummary = Record<string, number>;

type UploadMessage = {
  type: 'success' | 'error' | 'info';
  text: string;
};

type UploadProgressState = {
  currentChunk: number;
  totalChunks: number;
  uploadedRows: number;
  totalRows: number;
  percentage: number;
};

type ParsedCsv = {
  rows: UploadRow[];
  previewRows: UploadRow[];
  previewColumns: string[];
};

type UploadConfig = {
  mode: UploadMode;
  eyebrow: string;
  title: string;
  description: string;
  endpoint: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClassName: string;
  acceptedHeaders: string;
  templateFilename: string;
  templateRows: UploadRow[];
  summaryFields: Array<{ key: string; label: string }>;
};

type ApiChunkResponse = {
  success?: boolean;
  data?: Record<string, unknown>;
  errorsSample?: Array<{ index: number; reason: string }>;
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
    validationErrors?: Array<{ path?: Array<string | number>; message?: string }>;
    errors?: Array<{ path?: Array<string | number>; message?: string }>;
  };
  validationErrors?: Array<{ path?: Array<string | number>; message?: string }>;
  errors?: Array<{ path?: Array<string | number>; message?: string }>;
} & Record<string, unknown>;

type PacksApiResponse = {
  success?: boolean;
  data?: {
    packCodes?: string[];
  };
  error?: {
    message?: string;
  };
};

type TemplateDownloadResult = {
  warning?: string;
};

const UPLOAD_CONFIGS: Record<UploadMode, UploadConfig> = {
  source: {
    mode: 'source',
    eyebrow: 'Game Source',
    title: 'Game Source (English)',
    description:
      'Import immutable English source strings from the Desktop Extractor. Primary CSV format is Key,Value,Locale,Pack; legacy Key,Pack,Locale,Source Text is still accepted.',
    endpoint: '/api/ingest/source',
    icon: Gamepad2,
    accentClassName: 'text-blue-600',
    acceptedHeaders: 'Key,Value,Locale,Pack or Key,Pack,Locale,Source Text',
    templateFilename: 'source-example.csv',
    templateRows: [
      { Key: '0x3810DE7A', Value: 'Enable Checkbox', Locale: 'English', Pack: 'Base Game' },
      { Key: '0x4A20BC91', Value: 'Skyward Palms', Locale: 'English', Pack: 'Base Game' },
      { Key: '0x8E11A012', Value: 'Visit the Festival Grounds', Locale: 'English', Pack: 'EP03' },
      { Key: '0x91AF33CC', Value: 'Start Club Gathering', Locale: 'English', Pack: 'EP02' },
    ],
    summaryFields: [
      { key: 'receivedCount', label: 'Received' },
      { key: 'processedCount', label: 'Processed' },
      { key: 'sourceInsertedCount', label: 'Source Inserted' },
      { key: 'sourceUpdatedCount', label: 'Source Updated' },
      { key: 'changedCount', label: 'Changed' },
      { key: 'unchangedCount', label: 'Unchanged' },
      { key: 'missingCount', label: 'Missing' },
      { key: 'staleMarkedCount', label: 'Marked Stale' },
      { key: 'pendingVectorRefresh', label: 'Pending Vector Refresh' },
      { key: 'invalidCount', label: 'Invalid' },
    ],
  },
  vietnamese: {
    mode: 'vietnamese',
    eyebrow: 'Vietnamese Target',
    title: 'Vietnamese Translation',
    description:
      'Import existing Vietnamese translations with a compact two-column CSV. The system matches each key against English source rows and updates every matching pack.',
    endpoint: '/api/ingest/vietnamese-simple',
    icon: Languages,
    accentClassName: 'text-sky-600',
    acceptedHeaders: 'Key,Translated Text',
    templateFilename: 'vietnamese-example.csv',
    templateRows: [
      { Key: '0x3810DE7A', 'Translated Text': 'Bat/Tat Hop Kiem' },
      { Key: '0x4A20BC91', 'Translated Text': 'Skyward Palms' },
      { Key: '0x8E11A012', 'Translated Text': 'Ghe tham Khu Le Hoi' },
      { Key: '0x91AF33CC', 'Translated Text': 'Bat dau Buoi hop Cau lac bo' },
    ],
    summaryFields: [
      { key: 'receivedCount', label: 'Received' },
      { key: 'processedCount', label: 'Processed Keys' },
      { key: 'matchedSourceCount', label: 'Matched Sources' },
      { key: 'targetInsertedCount', label: 'Targets Inserted' },
      { key: 'targetUpdatedCount', label: 'Targets Updated' },
      { key: 'orphanCount', label: 'Orphans' },
      { key: 'invalidCount', label: 'Invalid' },
    ],
  },
};

function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' }) {
  const { className, variant = 'secondary', ...rest } = props;
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-primary text-primary-foreground shadow-sm shadow-primary/20 hover:bg-primary/90',
        variant === 'secondary' && 'border border-border bg-card text-foreground/70 hover:border-border hover:bg-muted',
        variant === 'danger' && 'border border-badge-rose-border bg-badge-rose text-badge-rose-foreground hover:bg-badge-rose/20',
        className
      )}
    />
  );
}

function Card(props: React.HTMLAttributes<HTMLElement>) {
  const { className, ...rest } = props;
  return <section {...rest} className={cn('rounded-2xl border border-border bg-card shadow-sm', className)} />;
}

function Alert(props: { message: UploadMessage }) {
  const tone = props.message.type;
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold',
        tone === 'success' && 'border-badge-emerald-border bg-badge-emerald text-badge-emerald-foreground',
        tone === 'error' && 'border-badge-rose-border bg-badge-rose text-badge-rose-foreground',
        tone === 'info' && 'border-badge-blue-border bg-badge-blue text-badge-blue-foreground'
      )}
    >
      {tone === 'success' ? <CheckCircle2 className="mt-0.5 h-5 w-5" /> : <AlertCircle className="mt-0.5 h-5 w-5" />}
      <span>{props.message.text}</span>
    </div>
  );
}

function Progress(props: { value: number }) {
  return (
    <div className="h-3 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-blue-600 transition-all duration-300" style={{ width: `${props.value}%` }} />
    </div>
  );
}

function normalizeHeader(value: string): string {
  return value.trim().replace(/^\uFEFF/, '').trim();
}

function headersEqual(actual: string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && expected.every((header, index) => actual[index] === header);
}

function parseUploadCsv(file: File, mode: UploadMode): Promise<ParsedCsv> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      // Papa workers receive config through postMessage; function callbacks like
      // transformHeader cannot be cloned by the browser.
      worker: false,
      transformHeader: normalizeHeader,
      complete: (results) => {
        try {
          if (results.errors.length > 0) {
            const first = results.errors[0];
            throw new Error(`CSV parse error on row ${first.row ?? 'unknown'}: ${first.message}`);
          }

          const headers = (results.meta.fields ?? []).map(normalizeHeader);
          resolve(buildParsedResult(headers, results.data, mode));
        } catch (error) {
          reject(error);
        }
      },
      error: (error) => reject(new Error(error.message)),
    });
  });
}

async function parseUploadXlsx(file: File, mode: UploadMode): Promise<ParsedCsv> {
  try {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error('The uploaded file has no worksheet.');
    }

    const headers = Array.from({ length: worksheet.columnCount }, (_, index) =>
      normalizeHeader(worksheet.getRow(1).getCell(index + 1).text)
    ).filter(Boolean);

    const normalizedData: Record<string, string>[] = [];
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const record: Record<string, string> = {};
      headers.forEach((header, index) => {
        record[header] = row.getCell(index + 1).text.trim();
      });
      if (Object.values(record).some((value) => value.length > 0)) {
        normalizedData.push(record);
      }
    }

    return buildParsedResult(headers, normalizedData, mode);
  } catch (error) {
    throw error instanceof Error ? error : new Error('Failed to parse XLSX file.');
  }
}

function buildParsedResult(
  headers: string[],
  data: Record<string, string>[],
  mode: UploadMode
): ParsedCsv {
  if (mode === 'source') {
    const isPrimary = headersEqual(headers, SOURCE_PRIMARY_HEADERS);
    const isLegacy = headersEqual(headers, SOURCE_LEGACY_HEADERS);
    if (!isPrimary && !isLegacy) {
      throw new Error(`Header must be exactly ${SOURCE_PRIMARY_HEADERS.join(', ')} or ${SOURCE_LEGACY_HEADERS.join(', ')}.`);
    }

    const rows = data
      .map((row) => ({
        Key: String(row.Key ?? '').trim(),
        Pack: String(row.Pack ?? '').trim(),
        Locale: String(row.Locale ?? '').trim(),
        'Source Text': String((isPrimary ? row.Value : row['Source Text']) ?? '').trim(),
      }))
      .filter((row) => row.Key || row.Pack || row.Locale || row['Source Text']);

    if (rows.length === 0) throw new Error('File parsed successfully, but no data rows were found.');
    return {
      rows,
      previewColumns: [...SOURCE_PRIMARY_HEADERS],
      previewRows: rows.slice(0, 5).map((row) => ({
        Key: row.Key,
        Value: row['Source Text'],
        Locale: row.Locale,
        Pack: row.Pack,
      })),
    };
  }

  if (!headersEqual(headers, VIETNAMESE_HEADERS)) {
    throw new Error(`Header must be exactly: ${VIETNAMESE_HEADERS.join(', ')}`);
  }

  const rows = data
    .map((row) => ({
      Key: String(row.Key ?? '').trim(),
      'Translated Text': String(row['Translated Text'] ?? '').trim(),
    }))
    .filter((row) => row.Key || row['Translated Text']);

  if (rows.length === 0) throw new Error('File parsed successfully, but no data rows were found.');
  return { rows, previewColumns: [...VIETNAMESE_HEADERS], previewRows: rows.slice(0, 5) };
}

function chunkRows<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

function createUploadRunId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function csvEscape(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function getTemplateColumns(config: UploadConfig): string[] {
  return config.mode === 'source' ? [...SOURCE_PRIMARY_HEADERS] : [...VIETNAMESE_HEADERS];
}

function getTemplateFilename(config: UploadConfig, format: 'csv' | 'xlsx'): string {
  return config.templateFilename.replace(/\.csv$/i, `.${format}`);
}

function buildTemplateCsv(config: UploadConfig): string {
  const columns = getTemplateColumns(config);
  return [
    columns.join(','),
    ...config.templateRows.map((row) => columns.map((column) => csvEscape(row[column])).join(',')),
  ].join('\r\n');
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadCsvTemplate(config: UploadConfig) {
  const csv = buildTemplateCsv(config);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, getTemplateFilename(config, 'csv'));
}

async function fetchPackCodesForTemplate(): Promise<string[]> {
  const response = await fetch('/api/packs', { cache: 'no-store' });
  const payload = (await response.json().catch(() => null)) as PacksApiResponse | null;

  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? `Failed to load pack codes (HTTP ${response.status}).`);
  }

  return payload?.data?.packCodes?.filter(Boolean) ?? [];
}

async function downloadXlsxTemplate(config: UploadConfig): Promise<TemplateDownloadResult> {
  const columns = getTemplateColumns(config);
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Sims 4 Translation Hub';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet(config.mode === 'source' ? 'Game Source' : 'Vietnamese');
  worksheet.addRow(columns);
  for (const row of config.templateRows) {
    worksheet.addRow(columns.map((column) => row[column] ?? ''));
  }

  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.getRow(1).font = { bold: true };
  worksheet.columns = columns.map((column) => ({
    header: column,
    key: column,
    width: column === 'Value' || column === 'Translated Text' ? 42 : 20,
  }));

  if (config.mode !== 'source') {
    const buffer = await workbook.xlsx.writeBuffer();
    downloadBlob(
      new Blob([buffer as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      getTemplateFilename(config, 'xlsx')
    );
    return {};
  }

  let packCodes: string[] = [];
  try {
    packCodes = await fetchPackCodesForTemplate();
  } catch (error) {
    console.error('[upload-template] Failed to load pack codes for XLSX validation.', error);
  }

  if (packCodes.length > 0) {
    const packSheet = workbook.addWorksheet('PackCodes');
    packSheet.state = 'veryHidden';
    packCodes.forEach((packCode, index) => {
      packSheet.getCell(`A${index + 1}`).value = packCode;
    });

    const packColumnIndex = columns.indexOf('Pack') + 1;
    if (packColumnIndex > 0) {
      for (let rowIndex = 2; rowIndex <= 5001; rowIndex += 1) {
        worksheet.getCell(rowIndex, packColumnIndex).dataValidation = {
          type: 'list',
          allowBlank: false,
          formulae: [`PackCodes!$A$1:$A$${packCodes.length}`],
          showErrorMessage: true,
          errorTitle: 'Invalid Pack Code',
          error: 'Choose a pack code from the dropdown.',
        };
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buffer as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    getTemplateFilename(config, 'xlsx')
  );

  return packCodes.length > 0
    ? {}
    : { warning: 'XLSX downloaded without Pack dropdown validation. Sync the Packs catalog first, then download the Source template again.' };
}

async function downloadTemplate(config: UploadConfig, format: 'csv' | 'xlsx'): Promise<TemplateDownloadResult> {
  if (format === 'csv') {
    downloadCsvTemplate(config);
    return {};
  }

  try {
    return await downloadXlsxTemplate(config);
  } catch (error) {
    console.error('[upload-template] Failed to generate XLSX template.', error);
    downloadCsvTemplate(config);
    throw new Error('Could not generate the XLSX template. A CSV fallback was downloaded instead.');
  }
}

function extractErrorMessage(response: Response, payload: ApiChunkResponse | null): string {
  const details = payload?.error?.details;
  const detailsSummary = Array.isArray(details)
    ? details
        .slice(0, 3)
        .map((issue) => {
          if (issue && typeof issue === 'object' && 'message' in issue) {
            return String((issue as { message?: unknown }).message ?? 'Invalid value');
          }
          return String(issue);
        })
        .join(' | ')
    : '';
  const validationErrors = payload?.error?.validationErrors ?? payload?.error?.errors ?? payload?.validationErrors ?? payload?.errors ?? [];
  const validationSummary = validationErrors
    .slice(0, 3)
    .map((issue) => {
      const path = issue.path?.length ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message ?? 'Invalid value'}`;
    })
    .join(' | ');
  const sample = payload?.errorsSample?.[0]?.reason ? ` First row issue: ${payload.errorsSample[0].reason}` : '';
  const base = payload?.error?.message ?? `Server returned HTTP ${response.status}.`;
  return [base, detailsSummary, validationSummary, sample].filter(Boolean).join(' ');
}

function getNumericCounter(payload: ApiChunkResponse, key: string): number {
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const value = (data as Record<string, unknown>)[key];
  if (typeof value === 'boolean') return value ? 1 : 0;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function UploadModePanel({ config }: { config: UploadConfig }) {
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [previewRows, setPreviewRows] = useState<UploadRow[]>([]);
  const [previewColumns, setPreviewColumns] = useState<string[]>([]);
  const [message, setMessage] = useState<UploadMessage | null>(null);
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const [summary, setSummary] = useState<UploadSummary | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const isAbortedRef = useRef(false);
  const Icon = config.icon;
  const chunks = useMemo(() => chunkRows(rows, CHUNK_SIZE), [rows]);
  const isBusy = phase === 'parsing' || phase === 'uploading';
  const workflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Parse',
      description: fileName || 'Choose CSV or XLSX',
      state: rows.length > 0 ? 'done' : phase === 'parsing' ? 'current' : phase === 'error' ? 'blocked' : 'current',
    },
    {
      label: 'Map',
      description: config.acceptedHeaders,
      state: rows.length > 0 ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Validate',
      description: rows.length > 0 ? `${rows.length.toLocaleString()} rows ready` : 'Header and row rules',
      state: rows.length > 0 ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Upload',
      description: summary ? 'Chunk upload complete' : `Chunks of ${CHUNK_SIZE.toLocaleString()}`,
      state: phase === 'success' ? 'done' : phase === 'uploading' ? 'current' : 'pending',
    },
  ];

  useEffect(() => {
    if (phase !== 'uploading') return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [phase]);

  const reset = useCallback(() => {
    isAbortedRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('idle');
    setFileName('');
    setRows([]);
    setPreviewRows([]);
    setPreviewColumns([]);
    setMessage(null);
    setProgress(null);
    setSummary(null);
    setDragActive(false);
  }, []);

  const handleFile = useCallback(async (file: File) => {
    isAbortedRef.current = false;
    setFileName(file.name);
    setMessage(null);
    setSummary(null);
    setRows([]);
    setPreviewRows([]);
    setPreviewColumns([]);
    setProgress(null);
    setPhase('parsing');

    try {
      const isXlsx = /\.xlsx?$/i.test(file.name);
      const parsed = isXlsx
        ? await parseUploadXlsx(file, config.mode)
        : await parseUploadCsv(file, config.mode);
      setRows(parsed.rows);
      setPreviewRows(parsed.previewRows);
      setPreviewColumns(parsed.previewColumns);
      setPhase('ready');
      setMessage({
        type: 'success',
        text: `Parsed ${parsed.rows.length.toLocaleString()} rows. Review the preview, then start upload.`,
      });
    } catch (error) {
      setPhase('error');
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to parse file.' });
    }
  }, [config.mode]);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void handleFile(file);
    event.target.value = '';
  };

  const handleUpload = async () => {
    if (rows.length === 0 || phase === 'uploading') return;

    const uploadChunks = chunkRows(rows, CHUNK_SIZE);
    const importRunId = config.mode === 'source' ? createUploadRunId() : undefined;
    const totals = Object.fromEntries(config.summaryFields.map((field) => [field.key, 0])) as UploadSummary;
    let uploadedRows = 0;

    isAbortedRef.current = false;
    setPhase('uploading');
    setMessage(null);
    setSummary(null);
    setProgress({ currentChunk: 0, totalChunks: uploadChunks.length, uploadedRows: 0, totalRows: rows.length, percentage: 0 });

    for (let index = 0; index < uploadChunks.length; index += 1) {
      if (isAbortedRef.current) {
        setPhase('ready');
        setMessage({ type: 'error', text: 'Upload was cancelled. You can run it again from the parsed preview.' });
        setSummary(totals);
        abortRef.current = null;
        return;
      }

      const currentChunk = index + 1;
      const chunk = uploadChunks[index];
      const controller = new AbortController();
      abortRef.current = controller;
      setProgress({
        currentChunk,
        totalChunks: uploadChunks.length,
        uploadedRows,
        totalRows: rows.length,
        percentage: Math.round((uploadedRows / rows.length) * 100),
      });

      try {
        const response = await fetch(config.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rows: chunk,
            chunkIndex: currentChunk,
            totalChunks: uploadChunks.length,
            importRunId,
            mode: config.mode === 'source' ? 'merge_mark_missing' : undefined,
          }),
          signal: controller.signal,
        });

        let payload: ApiChunkResponse | null = null;
        try {
          payload = (await response.json()) as ApiChunkResponse;
        } catch {
          payload = null;
        }

        if (!response.ok || payload?.success === false || !payload) {
          throw new Error(extractErrorMessage(response, payload));
        }

        for (const field of config.summaryFields) {
          totals[field.key] = (totals[field.key] ?? 0) + getNumericCounter(payload, field.key);
        }

        uploadedRows = Math.min(rows.length, uploadedRows + chunk.length);
        setProgress({
          currentChunk,
          totalChunks: uploadChunks.length,
          uploadedRows,
          totalRows: rows.length,
          percentage: Math.round((uploadedRows / rows.length) * 100),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          setPhase('ready');
          setMessage({ type: 'error', text: 'Upload was cancelled. You can run it again from the parsed preview.' });
        } else {
          setPhase('error');
          setMessage({
            type: 'error',
            text: `Upload stopped at chunk ${currentChunk} of ${uploadChunks.length}. ${error instanceof Error ? error.message : 'Unknown upload error.'}`,
          });
        }
        setSummary(totals);
        abortRef.current = null;
        return;
      }
    }

    setProgress({ currentChunk: uploadChunks.length, totalChunks: uploadChunks.length, uploadedRows: rows.length, totalRows: rows.length, percentage: 100 });
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    setSummary(totals);
    setPhase('success');
    setMessage({ type: 'success', text: `Upload complete. ${rows.length.toLocaleString()} rows were sent in ${uploadChunks.length.toLocaleString()} chunks.` });
    abortRef.current = null;
    isAbortedRef.current = false;
  };

  const handleTemplateDownload = async (format: 'csv' | 'xlsx') => {
    try {
      const result = await downloadTemplate(config, format);
      if (result.warning) {
        setMessage({ type: 'info', text: result.warning });
      } else if (format === 'xlsx') {
        setMessage({ type: 'info', text: 'XLSX example template downloaded.' });
      }
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Could not download the example template.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="grid gap-0 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="p-6 md:p-8">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-muted">
                <Icon className={cn('h-6 w-6', config.accentClassName)} />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">{config.eyebrow}</p>
                <h2 className="text-2xl font-black tracking-tight text-foreground">{config.title}</h2>
              </div>
            </div>
            <p className="mt-4 max-w-3xl text-sm leading-6 text-muted-foreground">{config.description}</p>
            <AdminWorkflowSteps steps={workflowSteps} className="mt-5" />
            <div className="mt-5 flex flex-wrap gap-2">
              <div className="inline-flex overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <button
                  type="button"
                  onClick={() => void handleTemplateDownload('csv')}
                  className="inline-flex min-h-11 items-center gap-2 border-r border-border px-4 py-2.5 text-sm font-bold text-foreground/70 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  <Download className="h-4 w-4" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => void handleTemplateDownload('xlsx')}
                  className="inline-flex min-h-11 items-center gap-2 px-4 py-2.5 text-sm font-bold text-foreground/70 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  XLSX
                </button>
              </div>
              {rows.length > 0 ? (
                <Button type="button" variant="secondary" onClick={reset} disabled={phase === 'uploading'}>
                  <RotateCcw className="h-4 w-4" />
                  Reset
                </Button>
              ) : null}
            </div>
          </div>
          <div className="border-t border-border bg-muted p-6 lg:border-l lg:border-t-0">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{rows.length.toLocaleString()}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Parsed Rows</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{chunks.length.toLocaleString()}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Chunks</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{CHUNK_SIZE.toLocaleString()}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Rows / Chunk</div>
              </div>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-4 md:p-6">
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
            'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition-all duration-200 focus-within:ring-2 focus-within:ring-blue-500',
            dragActive ? 'border-badge-blue-foreground bg-badge-blue' : 'border-border bg-muted hover:border-badge-blue-border hover:bg-badge-blue/30',
            isBusy && 'cursor-not-allowed opacity-70'
          )}
        >
          {phase === 'parsing' ? <Loader2 className="h-12 w-12 animate-spin text-blue-600" /> : <FileSpreadsheet className="h-12 w-12 text-muted-foreground" />}
          <span className="mt-4 text-lg font-black text-foreground">{phase === 'parsing' ? 'Parsing file in browser...' : 'Drop CSV / XLSX here or choose a file'}</span>
          <span className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Required header: <code>{config.acceptedHeaders}</code></span>
          {fileName ? <span className="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{fileName}</span> : null}
          <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={isBusy} onChange={handleInputChange} className="mt-6 block text-sm" />
        </label>
      </Card>

      {message ? <Alert message={message} /> : null}

      {progress ? (
        <Card className="p-5 md:p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-lg font-black text-foreground">Uploading chunk {progress.currentChunk} of {progress.totalChunks}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{progress.uploadedRows.toLocaleString()} of {progress.totalRows.toLocaleString()} rows uploaded.</p>
            </div>
            {phase === 'uploading' ? (
              <Button type="button" variant="danger" onClick={() => {
                isAbortedRef.current = true;
                abortRef.current?.abort();
              }}>
                <XCircle className="h-4 w-4" />
                Cancel
              </Button>
            ) : null}
          </div>
          <div className="mt-5">
            <Progress value={progress.percentage} />
            <div className="mt-2 text-right text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{progress.percentage}%</div>
          </div>
        </Card>
      ) : null}

      {summary ? (
        <Card className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {config.summaryFields.map((field) => (
            <div key={field.key}>
              <div className="text-2xl font-black text-foreground">{(summary[field.key] ?? 0).toLocaleString()}</div>
              <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{field.label}</div>
            </div>
          ))}
        </Card>
      ) : null}

      {rows.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-border px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Preview</h3>
              <p className="mt-1 text-sm text-muted-foreground">First {previewRows.length} rows from the parsed file.</p>
            </div>
            <Button type="button" variant="primary" onClick={handleUpload} disabled={phase === 'uploading' || phase === 'parsing'}>
              {phase === 'uploading' ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" />}
              {phase === 'uploading' ? 'Uploading...' : 'Start Chunked Upload'}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border text-sm">
              <thead className="bg-muted text-left text-xs uppercase tracking-[0.18em] text-muted-foreground">
                <tr>{previewColumns.map((column) => <th key={column} className="px-4 py-3">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {previewRows.map((row, index) => (
                  <tr key={`${row.Key}-${index}`}>
                    {previewColumns.map((column) => (
                      <td key={`${row.Key}-${index}-${column}`} className="max-w-[520px] px-4 py-3 text-foreground/90">
                        <div className="line-clamp-2 whitespace-pre-wrap break-words">{row[column]}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

export default function UploadCenterPage() {
  const [activeMode, setActiveMode] = useState<UploadMode>('source');
  const activeConfig = UPLOAD_CONFIGS[activeMode];

  return (
    <main className="min-h-screen bg-muted px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="bg-card px-6 py-8 md:px-8 border-b border-border">
            <p className="text-xs font-bold uppercase tracking-[0.28em] text-badge-blue-foreground">Upload Center</p>
            <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h1 className="text-4xl font-black tracking-tight text-foreground md:text-5xl">Import source and target strings</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
                  One controlled ingestion surface for the Dictionary source table and Vietnamese Workspace targets. Files are parsed locally, validated before upload, then sent in safe sequential chunks.
                </p>
              </div>
              <div className="rounded-xl border border-badge-blue-border bg-badge-blue px-4 py-3 text-sm font-semibold text-badge-blue-foreground">
                No full-page reloads. Cancel-safe chunk uploads.
              </div>
            </div>
            <AdminInfoCallout title="Import/export boundaries" tone="amber" className="mt-5">
              Upload parses, maps, validates, and writes Workspace or dictionary rows. XML entity encoding is handled by export/converter tools, so Sims tags, placeholders, and source text stay readable for search, RAG, and review.
            </AdminInfoCallout>
          </div>

          <div className="border-t border-border p-2">
            <div className="grid gap-2 rounded-2xl bg-muted p-1 md:grid-cols-2" role="tablist" aria-label="Upload modes">
              {(['source', 'vietnamese'] as const).map((mode) => {
                const config = UPLOAD_CONFIGS[mode];
                const Icon = config.icon;
                const active = activeMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveMode(mode)}
                    className={cn(
                      'flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                      active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground/90'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {config.title}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <UploadModePanel key={activeMode} config={activeConfig} />
      </div>
    </main>
  );
}
