'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { CommunityTmImportCard } from '@/components/CommunityTmImportCard';
import {
  buildDictionaryValidationSummary,
  orderDictionarySourceFiles,
  type DictionaryImportShape,
  type DictionaryValidationSummary,
} from '@/lib/dictionary-import-validation';
import { cn } from '@/lib/utils';

const CHUNK_SIZE = 1000;
const MAX_CHUNK_UPLOAD_ATTEMPTS = 4;
const CHUNK_RETRY_BASE_DELAY_MS = 750;
const SOURCE_PRIMARY_HEADERS = ['Key', 'Pack', 'Locale', 'Source Text'] as const;
const SOURCE_COMPAT_HEADERS = ['Key', 'Value', 'Locale', 'Pack'] as const;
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
  validationSummary?: DictionaryValidationSummary;
  importShape?: DictionaryImportShape;
  fileNames?: string[];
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

type UploadDiagnosticSample = {
  index?: number;
  translationId?: number;
  instanceId?: string;
  pack?: string | null;
  reason?: string;
  message?: string;
  importedText?: string;
  existingText?: string | null;
  previousText?: string | null;
  variantCount?: number;
  variants?: string[];
};

type UploadDiagnostics = {
  exactDuplicateSkippedCount: number;
  keysWithVariantCount: number;
  variantRecordCount: number;
  orphanReasonCounts: Record<string, number>;
  orphanSamples: UploadDiagnosticSample[];
  protectedApprovedSamples: UploadDiagnosticSample[];
  updatedSamples: UploadDiagnosticSample[];
  candidateSamples: UploadDiagnosticSample[];
  variantSamples: UploadDiagnosticSample[];
};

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

type ImportRunSummary = {
  id: string;
  sourceKind: string;
  mode: string;
  scopeKey: string;
  receivedCount: number;
  processedCount: number;
  insertedCount: number;
  changedCount: number;
  unchangedCount: number;
  missingCount: number;
  staleTranslationsCount: number;
  orphanCount: number;
  pendingVectorRefresh: boolean;
  summary: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

type ImportRunsApiResponse = {
  success?: boolean;
  data?: {
    runs?: ImportRunSummary[];
  };
  error?: {
    message?: string;
  };
};

type SnapshotPreviewPhase = 'idle' | 'loading' | 'success' | 'error';

type SnapshotPreviewResult = {
  totalIncomingRows: number;
  incomingSourceRows: number;
  uniqueIncomingKeys: number;
  scopeCount: number;
  activeRowCount: number;
  missingCount: number;
  scopes: Array<{
    pack: string;
    locale: string;
    incomingCount: number;
    activeCount: number;
    missingCount: number;
  }>;
  missingSamples: Array<{
    instanceId: string;
    instanceIdShort: string;
    pack: string;
    locale: string;
  }>;
};

type SnapshotPreviewApiResponse = {
  success?: boolean;
  data?: SnapshotPreviewResult;
  error?: {
    message?: string;
  };
};

type SnapshotPreviewRequestScope = {
  Pack: string;
  Locale: string;
  Keys: string;
};

class UploadChunkError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = 'UploadChunkError';
  }
}

const UPLOAD_CONFIGS: Record<UploadMode, UploadConfig> = {
  source: {
    mode: 'source',
    eyebrow: 'Bản gốc của game',
    title: 'Bản gốc của game (tiếng Anh)',
    description:
      'Nhập chuỗi bản tiếng Anh (không sửa được) từ Desktop Extractor. Định dạng CSV chính là Key,Pack,Locale,Source Text; định dạng cũ Key,Value,Locale,Pack vẫn được chấp nhận.',
    endpoint: '/api/ingest/source',
    icon: Gamepad2,
    accentClassName: 'text-blue-600',
    acceptedHeaders: 'Key,Pack,Locale,Source Text hoặc Key,Value,Locale,Pack',
    templateFilename: 'source-example.csv',
    templateRows: [
      { Key: '0x3810DE7A', Pack: 'Base Game', Locale: 'English', 'Source Text': 'Enable Checkbox' },
      { Key: '0x4A20BC91', Pack: 'Base Game', Locale: 'English', 'Source Text': 'Skyward Palms' },
      { Key: '0x8E11A012', Pack: 'EP03', Locale: 'English', 'Source Text': 'Visit the Festival Grounds' },
      { Key: '0x91AF33CC', Pack: 'EP02', Locale: 'English', 'Source Text': 'Start Club Gathering' },
    ],
    summaryFields: [
      { key: 'receivedCount', label: 'Đã nhận' },
      { key: 'processedCount', label: 'Đã xử lý' },
      { key: 'sourceInsertedCount', label: 'Bản gốc thêm mới' },
      { key: 'sourceUpdatedCount', label: 'Bản gốc cập nhật' },
      { key: 'changedCount', label: 'Đã đổi' },
      { key: 'unchangedCount', label: 'Không đổi' },
      { key: 'missingCount', label: 'Bị thiếu' },
      { key: 'staleMarkedCount', label: 'Đánh dấu lỗi thời' },
      { key: 'pendingVectorRefresh', label: 'Chờ làm mới vector' },
      { key: 'invalidCount', label: 'Không hợp lệ' },
    ],
  },
  vietnamese: {
    mode: 'vietnamese',
    eyebrow: 'Bản dịch tiếng Việt',
    title: 'Bản dịch tiếng Việt',
    description:
      'Nhập bản dịch tiếng Việt có sẵn bằng CSV gọn hai cột. Hệ thống khớp từng key với các dòng bản tiếng Anh và cập nhật mọi pack khớp.',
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
      { key: 'receivedCount', label: 'Đã nhận' },
      { key: 'processedCount', label: 'Bản ghi đã xử lý' },
      { key: 'matchedSourceCount', label: 'Bản gốc khớp' },
      { key: 'targetInsertedCount', label: 'Bản dịch thêm mới' },
      { key: 'targetUpdatedCount', label: 'Bản dịch cập nhật' },
      { key: 'targetUnchangedCount', label: 'Không đổi' },
      { key: 'protectedApprovedCount', label: 'Đã duyệt được giữ' },
      { key: 'candidateAddedCount', label: 'Phương án đã thêm' },
      { key: 'orphanCount', label: 'Mồ côi' },
      { key: 'invalidCount', label: 'Không hợp lệ' },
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
    <div
      role="progressbar"
      aria-label="Tiến độ tải lên"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(props.value)}
      className="h-3 overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-blue-600 transition-all duration-300" style={{ width: `${props.value}%` }} />
    </div>
  );
}

function DiagnosticsDownloadButton({
  label,
  filename,
  samples,
}: {
  label: string;
  filename: string;
  samples: UploadDiagnosticSample[];
}) {
  if (samples.length === 0) {
    return null;
  }

  return (
    <Button
      type="button"
      variant="secondary"
      onClick={() => {
        downloadBlob(
          new Blob([`\uFEFF${buildDiagnosticSamplesCsv(samples)}`], { type: 'text/csv;charset=utf-8' }),
          filename
        );
      }}
    >
      <Download className="h-4 w-4" />
      {label}
    </Button>
  );
}

function ImportDiagnosticsCard({ summary, diagnostics }: { summary: UploadSummary; diagnostics: UploadDiagnostics }) {
  const inserted = summary.targetInsertedCount ?? 0;
  const updated = summary.targetUpdatedCount ?? 0;
  const unchanged = summary.targetUnchangedCount ?? 0;
  const protectedApproved = summary.protectedApprovedCount ?? 0;
  const matched = summary.matchedSourceCount ?? 0;
  const matchedBreakdown = inserted + updated + unchanged + protectedApproved;
  const orphanReasonEntries = Object.entries(diagnostics.orphanReasonCounts).filter(([, count]) => count > 0);

  return (
    <Card className="space-y-5 p-5 md:p-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Chẩn đoán lượt nhập</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Chi tiết khớp: {inserted.toLocaleString('vi-VN')} thêm mới + {updated.toLocaleString('vi-VN')} cập nhật + {unchanged.toLocaleString('vi-VN')} không đổi + {protectedApproved.toLocaleString('vi-VN')} được giữ = {matchedBreakdown.toLocaleString('vi-VN')} / {matched.toLocaleString('vi-VN')} bản gốc khớp.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DiagnosticsDownloadButton label="CSV mồ côi" filename="vietnamese-import-orphans.csv" samples={diagnostics.orphanSamples} />
          <DiagnosticsDownloadButton label="CSV được giữ" filename="vietnamese-import-protected-approved.csv" samples={diagnostics.protectedApprovedSamples} />
          <DiagnosticsDownloadButton label="CSV biến thể" filename="vietnamese-import-variants.csv" samples={diagnostics.variantSamples} />
          <DiagnosticsDownloadButton label="CSV phương án" filename="vietnamese-import-candidates.csv" samples={diagnostics.candidateSamples} />
        </div>
      </div>

      {protectedApproved > 0 ? (
        <div className="rounded-xl border border-badge-emerald-border bg-badge-emerald px-4 py-3 text-sm font-semibold text-badge-emerald-foreground">
          Đã giữ nguyên {protectedApproved.toLocaleString('vi-VN')} dòng đã duyệt. Văn bản nhập vào được thêm thành phương án của người dịch thay vì ghi đè bản dịch đã duyệt.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Trùng khớp hoàn toàn, bỏ qua', diagnostics.exactDuplicateSkippedCount],
          ['Key có biến thể', diagnostics.keysWithVariantCount],
          ['Bản ghi biến thể', diagnostics.variantRecordCount],
          ['Mẫu mồ côi', diagnostics.orphanSamples.length],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-muted px-4 py-3">
            <div className="text-xl font-black text-foreground">{Number(value).toLocaleString('vi-VN')}</div>
            <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>

      {orphanReasonEntries.length > 0 ? (
        <div className="rounded-xl border border-border bg-muted px-4 py-3">
          <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Lý do mồ côi</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {orphanReasonEntries.map(([reason, count]) => (
              <span key={reason} className="rounded-full border border-border bg-card px-3 py-1 text-xs font-bold text-foreground/70">
                {reason.replace(/_/g, ' ')}: {count.toLocaleString('vi-VN')}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function normalizeHeader(value: string): string {
  return value.trim().replace(/^\uFEFF/, '').trim();
}

function headersEqual(actual: string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && expected.every((header, index) => actual[index] === header);
}

async function parseUploadCsv(file: File, mode: UploadMode): Promise<ParsedCsv> {
  const { default: Papa } = await import('papaparse').catch(() => {
    throw new Error('Không tải được bộ đọc CSV. Hãy tải lại trang rồi chọn lại tệp.');
  });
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
            throw new Error(`Lỗi đọc CSV ở dòng ${first.row ?? 'không rõ'}: ${first.message}`);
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
    const ExcelJS = await import('exceljs').catch(() => {
      throw new Error('Không tải được bộ đọc Excel. Hãy tải lại trang rồi chọn lại tệp.');
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error('Tệp tải lên không có trang tính nào.');
    }

    const headers = Array.from({ length: worksheet.columnCount }, (_, index) =>
      normalizeHeader(worksheet.getRow(1).getCell(index + 1).text)
    ).filter(Boolean);

    const normalizedData: Record<string, string>[] = [];
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const record: Record<string, string> = {};
      headers.forEach((header, index) => {
        const cellText = row.getCell(index + 1).text;
        const preserveSourceText =
          mode === 'source' && (header === 'Source Text' || header === 'Value');
        record[header] = preserveSourceText ? cellText : cellText.trim();
      });
      if (Object.values(record).some((value) => value.length > 0)) {
        normalizedData.push(record);
      }
    }

    return buildParsedResult(headers, normalizedData, mode);
  } catch (error) {
    throw error instanceof Error ? error : new Error('Không đọc được tệp XLSX.');
  }
}

function buildParsedResult(
  headers: string[],
  data: Record<string, string>[],
  mode: UploadMode
): ParsedCsv {
  if (mode === 'source') {
    const isPrimary = headersEqual(headers, SOURCE_PRIMARY_HEADERS);
    const isCompat = headersEqual(headers, SOURCE_COMPAT_HEADERS);
    if (!isPrimary && !isCompat) {
      throw new Error(`Dòng tiêu đề phải đúng là ${SOURCE_PRIMARY_HEADERS.join(', ')} hoặc ${SOURCE_COMPAT_HEADERS.join(', ')}.`);
    }

    const rows = data
      .map((row) => ({
        Key: String(row.Key ?? '').trim(),
        Pack: String(row.Pack ?? '').trim(),
        Locale: String(row.Locale ?? '').trim(),
        'Source Text': String((isPrimary ? row['Source Text'] : row.Value) ?? ''),
      }))
      .filter((row) => row.Key || row.Pack || row.Locale || row['Source Text'].trim());

    if (rows.length === 0) throw new Error('Đã đọc tệp nhưng không tìm thấy dòng dữ liệu nào.');
    return {
      rows,
      previewColumns: [...SOURCE_PRIMARY_HEADERS],
      previewRows: rows.slice(0, 5).map((row) => ({
        Key: row.Key,
        Pack: row.Pack,
        Locale: row.Locale,
        'Source Text': row['Source Text'],
      })),
    };
  }

  if (!headersEqual(headers, VIETNAMESE_HEADERS)) {
    throw new Error(`Dòng tiêu đề phải đúng là: ${VIETNAMESE_HEADERS.join(', ')}`);
  }

  const rows = data
    .map((row) => ({
      Key: String(row.Key ?? '').trim(),
      'Translated Text': String(row['Translated Text'] ?? '').trim(),
    }))
    .filter((row) => row.Key || row['Translated Text']);

  if (rows.length === 0) throw new Error('Đã đọc tệp nhưng không tìm thấy dòng dữ liệu nào.');
  return { rows, previewColumns: [...VIETNAMESE_HEADERS], previewRows: rows.slice(0, 5) };
}

async function parseUploadFiles(files: File[], mode: UploadMode): Promise<ParsedCsv> {
  if (files.length === 0) {
    throw new Error('Hãy chọn tệp CSV hoặc XLSX trước khi đọc.');
  }

  if (mode !== 'source') {
    if (files.length > 1) {
      throw new Error('Nhập bản dịch tiếng Việt chỉ nhận một tệp mỗi lần.');
    }
    const file = files[0];
    const isXlsx = /\.xlsx?$/i.test(file.name);
    return isXlsx ? await parseUploadXlsx(file, mode) : await parseUploadCsv(file, mode);
  }

  const ordered = orderDictionarySourceFiles(files);
  if (ordered.blockingErrors.length > 0) {
    throw new Error(ordered.blockingErrors.join(' '));
  }

  const parsedParts: ParsedCsv[] = [];
  for (const file of ordered.files) {
    const isXlsx = /\.xlsx?$/i.test(file.name);
    if (ordered.shape === 'multipart' && isXlsx) {
      throw new Error('Các phần Dictionary_Import nhiều phần phải là tệp CSV.');
    }
    parsedParts.push(isXlsx ? await parseUploadXlsx(file, mode) : await parseUploadCsv(file, mode));
  }

  const rows = parsedParts.flatMap((part) => part.rows);
  const summary = buildDictionaryValidationSummary(rows, ordered.blockingErrors, ordered.warnings);
  if (summary.blockingErrors.length > 0) {
    throw new Error(summary.blockingErrors.join(' '));
  }

  return {
    rows,
    previewColumns: [...SOURCE_PRIMARY_HEADERS],
    previewRows: rows.slice(0, 5).map((row) => ({
      Key: row.Key,
      Pack: row.Pack,
      Locale: row.Locale,
      'Source Text': row['Source Text'],
    })),
    validationSummary: summary,
    importShape: ordered.shape,
    fileNames: ordered.files.map((file) => file.name),
  };
}

function chunkRows<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function getUnknownErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Lỗi tải lên không rõ.';
}

function isRetryableUploadStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 502 || status === 503 || status === 504;
}

function isImportableSourceRow(row: UploadRow): boolean {
  return String(row['Source Text'] ?? '').trim().length > 0;
}

function compactPreviewKey(value: string): string {
  return value.trim().replace(/^0x/i, '');
}

function buildSnapshotPreviewScopes(rows: UploadRow[]): SnapshotPreviewRequestScope[] {
  const scopes = new Map<string, { Pack: string; Locale: string; keys: Set<string> }>();

  for (const row of rows) {
    const key = compactPreviewKey(String(row.Key ?? ''));
    const pack = String(row.Pack ?? '').trim();
    const locale = String(row.Locale ?? '').trim();
    if (!key || !pack || !locale) continue;

    const scopeKey = `${pack}\u0000${locale}`;
    const scope = scopes.get(scopeKey) ?? { Pack: pack, Locale: locale, keys: new Set<string>() };
    scope.keys.add(key);
    scopes.set(scopeKey, scope);
  }

  return [...scopes.values()].map((scope) => ({
    Pack: scope.Pack,
    Locale: scope.Locale,
    Keys: [...scope.keys].join('\n'),
  }));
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

function createEmptyUploadDiagnostics(): UploadDiagnostics {
  return {
    exactDuplicateSkippedCount: 0,
    keysWithVariantCount: 0,
    variantRecordCount: 0,
    orphanReasonCounts: {},
    orphanSamples: [],
    protectedApprovedSamples: [],
    updatedSamples: [],
    candidateSamples: [],
    variantSamples: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getChunkData(payload: ApiChunkResponse): Record<string, unknown> {
  return payload.data && isRecord(payload.data) ? payload.data : payload;
}

function getNumberFromRecord(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function normalizeDiagnosticSamples(value: unknown): UploadDiagnosticSample[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isRecord).map((sample) => ({
    index: typeof sample.index === 'number' ? sample.index : undefined,
    translationId: typeof sample.translationId === 'number' ? sample.translationId : undefined,
    instanceId: typeof sample.instanceId === 'string' ? sample.instanceId : undefined,
    pack: typeof sample.pack === 'string' || sample.pack === null ? sample.pack : undefined,
    reason: typeof sample.reason === 'string' ? sample.reason : undefined,
    message: typeof sample.message === 'string' ? sample.message : undefined,
    importedText: typeof sample.importedText === 'string' ? sample.importedText : undefined,
    existingText: typeof sample.existingText === 'string' || sample.existingText === null ? sample.existingText : undefined,
    previousText: typeof sample.previousText === 'string' || sample.previousText === null ? sample.previousText : undefined,
    variantCount: typeof sample.variantCount === 'number' ? sample.variantCount : undefined,
    variants: Array.isArray(sample.variants) ? sample.variants.filter((item): item is string => typeof item === 'string') : undefined,
  }));
}

function appendDiagnosticSamples(target: UploadDiagnosticSample[], incoming: UploadDiagnosticSample[]) {
  const remaining = Math.max(0, 20 - target.length);
  if (remaining > 0) {
    target.push(...incoming.slice(0, remaining));
  }
}

function mergeUploadDiagnostics(target: UploadDiagnostics, payload: ApiChunkResponse) {
  const data = getChunkData(payload);
  target.exactDuplicateSkippedCount += getNumberFromRecord(data, 'exactDuplicateSkippedCount');
  target.keysWithVariantCount += getNumberFromRecord(data, 'keysWithVariantCount');
  target.variantRecordCount += getNumberFromRecord(data, 'variantRecordCount');

  const diagnostics = isRecord(data.diagnostics) ? data.diagnostics : {};
  const orphanReasonCounts = isRecord(diagnostics.orphanReasonCounts) ? diagnostics.orphanReasonCounts : {};
  for (const [reason, count] of Object.entries(orphanReasonCounts)) {
    if (typeof count === 'number' && Number.isFinite(count)) {
      target.orphanReasonCounts[reason] = (target.orphanReasonCounts[reason] ?? 0) + count;
    }
  }

  appendDiagnosticSamples(target.orphanSamples, normalizeDiagnosticSamples(diagnostics.orphanSamples));
  appendDiagnosticSamples(target.protectedApprovedSamples, normalizeDiagnosticSamples(diagnostics.protectedApprovedSamples));
  appendDiagnosticSamples(target.updatedSamples, normalizeDiagnosticSamples(diagnostics.updatedSamples));
  appendDiagnosticSamples(target.candidateSamples, normalizeDiagnosticSamples(diagnostics.candidateSamples));
  appendDiagnosticSamples(target.variantSamples, normalizeDiagnosticSamples(diagnostics.variantSamples));
}

function hasUploadDiagnostics(diagnostics: UploadDiagnostics): boolean {
  return diagnostics.exactDuplicateSkippedCount > 0
    || diagnostics.keysWithVariantCount > 0
    || diagnostics.variantRecordCount > 0
    || Object.values(diagnostics.orphanReasonCounts).some((count) => count > 0)
    || diagnostics.orphanSamples.length > 0
    || diagnostics.protectedApprovedSamples.length > 0
    || diagnostics.updatedSamples.length > 0
    || diagnostics.candidateSamples.length > 0
    || diagnostics.variantSamples.length > 0;
}

function buildDiagnosticSamplesCsv(samples: UploadDiagnosticSample[]): string {
  const columns = [
    'index',
    'translationId',
    'instanceId',
    'pack',
    'reason',
    'message',
    'importedText',
    'existingText',
    'previousText',
    'variantCount',
    'variants',
  ];

  return [
    columns.join(','),
    ...samples.map((sample) =>
      columns.map((column) => {
        const value = column === 'variants'
          ? (sample.variants ?? []).join(' | ')
          : (sample as Record<string, unknown>)[column];
        return csvEscape(value);
      }).join(',')
    ),
  ].join('\r\n');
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

function buildSnapshotMissingSampleCsv(preview: SnapshotPreviewResult): string {
  const columns = ['Key', 'Pack', 'Locale'];
  return [
    columns.join(','),
    ...preview.missingSamples.map((row) =>
      [row.instanceId, row.pack, row.locale].map((value) => csvEscape(value)).join(',')
    ),
  ].join('\r\n');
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
    throw new Error(payload?.error?.message ?? `Không tải được mã pack (HTTP ${response.status}).`);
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
    width: column === 'Source Text' || column === 'Value' || column === 'Translated Text' ? 42 : 20,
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
          errorTitle: 'Mã pack không hợp lệ',
          error: 'Hãy chọn mã pack trong danh sách.',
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
    : { warning: 'Đã tải XLSX xuống nhưng không có danh sách chọn Pack. Hãy đồng bộ danh mục Pack trước, rồi tải lại mẫu bản gốc.' };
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
    throw new Error('Không tạo được mẫu XLSX. Đã tải mẫu CSV thay thế.');
  }
}

function extractErrorMessage(response: Response, payload: ApiChunkResponse | null): string {
  const details = payload?.error?.details;
  const detailsSummary = Array.isArray(details)
    ? details
        .slice(0, 3)
        .map((issue) => {
          if (issue && typeof issue === 'object' && 'message' in issue) {
            return String((issue as { message?: unknown }).message ?? 'Giá trị không hợp lệ');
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
      return `${path}${issue.message ?? 'Giá trị không hợp lệ'}`;
    })
    .join(' | ');
  const sample = payload?.errorsSample?.[0]?.reason ? ` Lỗi ở dòng đầu tiên: ${payload.errorsSample[0].reason}` : '';
  const base = payload?.error?.message ?? `Máy chủ trả về HTTP ${response.status}.`;
  return [base, detailsSummary, validationSummary, sample].filter(Boolean).join(' ');
}

async function postUploadChunk({
  config,
  chunk,
  currentChunk,
  totalChunks,
  importRunId,
  fullSnapshot,
  importShape,
  sourceFileNames,
  signal,
}: {
  config: UploadConfig;
  chunk: UploadRow[];
  currentChunk: number;
  totalChunks: number;
  importRunId: string;
  fullSnapshot: boolean;
  importShape: DictionaryImportShape | null;
  sourceFileNames: string[];
  signal: AbortSignal;
}): Promise<ApiChunkResponse> {
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rows: chunk,
      chunkIndex: currentChunk,
      totalChunks,
      importRunId,
      mode: config.mode === 'source'
        ? fullSnapshot && importShape !== null
          ? 'merge_mark_missing'
          : 'merge'
        : 'merge_only',
      snapshot: config.mode === 'source'
        ? {
            fullSnapshot,
            shape: importShape ?? 'single',
            fileNames: sourceFileNames,
          }
        : undefined,
    }),
    signal,
  });

  let payload: ApiChunkResponse | null = null;
  try {
    payload = (await response.json()) as ApiChunkResponse;
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.success === false || !payload) {
    throw new UploadChunkError(
      extractErrorMessage(response, payload),
      isRetryableUploadStatus(response.status)
    );
  }

  return payload;
}

function getNumericCounter(payload: ApiChunkResponse, key: string): number {
  const data = getChunkData(payload);
  const value = (data as Record<string, unknown>)[key];
  if (typeof value === 'boolean') return value ? 1 : 0;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function getRunModeLabel(run: ImportRunSummary): string {
  if (run.mode === 'merge_mark_missing') return 'Snapshot đầy đủ';
  if (run.mode === 'merge_only') return 'Gộp bản dịch';
  return 'Gộp';
}

function getRunSnapshotSummary(run: ImportRunSummary): { fullSnapshot?: boolean; shape?: string; fileNames: string[] } | null {
  const snapshot = run.summary?.snapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;

  const value = snapshot as Record<string, unknown>;
  return {
    fullSnapshot: typeof value.fullSnapshot === 'boolean' ? value.fullSnapshot : undefined,
    shape: typeof value.shape === 'string' ? value.shape : undefined,
    fileNames: Array.isArray(value.fileNames)
      ? value.fileNames.filter((fileName): fileName is string => typeof fileName === 'string')
      : [],
  };
}

function getRunTargetDiagnostics(run: ImportRunSummary): {
  protectedApprovedCount: number;
  candidateAddedCount: number;
  exactDuplicateSkippedCount: number;
  keysWithVariantCount: number;
  variantRecordCount: number;
  orphanReasonCounts: Record<string, number>;
} | null {
  if (run.scopeKey !== 'vietnamese-simple:target') {
    return null;
  }

  const diagnostics = isRecord(run.summary?.diagnostics) ? run.summary.diagnostics : {};
  const orphanReasonCounts = isRecord(diagnostics.orphanReasonCounts) ? diagnostics.orphanReasonCounts : {};
  return {
    protectedApprovedCount: getNumberFromRecord(run.summary, 'protectedApprovedCount'),
    candidateAddedCount: getNumberFromRecord(run.summary, 'candidateAddedCount'),
    exactDuplicateSkippedCount: getNumberFromRecord(run.summary, 'exactDuplicateSkippedCount'),
    keysWithVariantCount: getNumberFromRecord(run.summary, 'keysWithVariantCount'),
    variantRecordCount: getNumberFromRecord(run.summary, 'variantRecordCount'),
    orphanReasonCounts: Object.fromEntries(
      Object.entries(orphanReasonCounts).filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
    ) as Record<string, number>,
  };
}

function getRunCreatedAt(run: ImportRunSummary): string {
  return new Date(run.createdAt).toLocaleString('vi-VN');
}

function RecentImportsPanel({ refreshKey }: { refreshKey: number }) {
  const [runs, setRuns] = useState<ImportRunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadRuns() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch('/api/ingest/runs?sourceKind=dictionary&sourceKind=translation_target&limit=8', {
          cache: 'no-store',
        });
        const payload = (await response.json().catch(() => null)) as ImportRunsApiResponse | null;
        if (!response.ok || payload?.success === false) {
          throw new Error(payload?.error?.message ?? `Không tải được các lượt nhập (HTTP ${response.status}).`);
        }
        if (!cancelled) {
          setRuns(payload?.data?.runs ?? []);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Không tải được các lượt nhập gần đây.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadRuns();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return (
    <Card className="p-5 md:p-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Lượt nhập gần đây</h2>
          <p className="mt-1 text-sm text-muted-foreground">Các lượt nhập bản gốc và bản dịch tiếng Việt mới nhất.</p>
        </div>
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : null}
      </div>

      {error ? (
        <div role="alert" className="mt-4 rounded-xl border border-badge-amber-border bg-badge-amber px-4 py-3 text-sm font-semibold text-badge-amber-foreground">
          {error}
        </div>
      ) : null}

      {!loading && runs.length === 0 && !error ? (
        <div className="mt-4 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
          Chưa có lượt nhập nào.
        </div>
      ) : null}

      {runs.length > 0 ? (
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="text-left text-xs uppercase tracking-[0.18em] text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Loại</th>
                <th className="px-3 py-2">Chế độ</th>
                <th className="px-3 py-2">Dòng</th>
                <th className="px-3 py-2">Thay đổi</th>
                <th className="px-3 py-2">Bị thiếu</th>
                <th className="px-3 py-2">Cập nhật lúc</th>
                <th className="px-3 py-2">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runs.map((run) => {
                const snapshot = getRunSnapshotSummary(run);
                const targetDiagnostics = getRunTargetDiagnostics(run);
                const isExpanded = expandedRunId === run.id;

                return (
                  <React.Fragment key={run.id}>
                    <tr>
                      <td className="px-3 py-3 font-semibold text-foreground">{run.sourceKind}</td>
                      <td className="px-3 py-3 text-foreground/80">{getRunModeLabel(run)}</td>
                      <td className="px-3 py-3 text-foreground/80">
                        {run.processedCount.toLocaleString('vi-VN')} / {run.receivedCount.toLocaleString('vi-VN')}
                      </td>
                      <td className="px-3 py-3 text-foreground/80">
                        +{run.insertedCount.toLocaleString('vi-VN')} / {run.changedCount.toLocaleString('vi-VN')} đã đổi
                      </td>
                      <td className="px-3 py-3 text-foreground/80">{run.missingCount.toLocaleString('vi-VN')}</td>
                      <td className="px-3 py-3 text-muted-foreground">{new Date(run.updatedAt).toLocaleString('vi-VN')}</td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                          className="rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-foreground/70 transition-colors hover:bg-muted"
                        >
                          {isExpanded ? 'Ẩn' : 'Xem'}
                        </button>
                      </td>
                    </tr>
                    {isExpanded ? (
                      <tr>
                        <td colSpan={7} className="bg-muted px-3 py-4">
                          <div className="grid gap-3 text-xs text-muted-foreground md:grid-cols-2 xl:grid-cols-4">
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">ID lượt chạy</div>
                              <div className="mt-1 break-all">{run.id}</div>
                            </div>
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Phạm vi</div>
                              <div className="mt-1">{run.scopeKey || 'global'}</div>
                            </div>
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Bộ đếm</div>
                              <div className="mt-1">
                                {run.unchangedCount.toLocaleString('vi-VN')} không đổi, {run.staleTranslationsCount.toLocaleString('vi-VN')} lỗi thời, {run.orphanCount.toLocaleString('vi-VN')} mồ côi
                              </div>
                            </div>
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Làm mới vector</div>
                              <div className="mt-1">{run.pendingVectorRefresh ? 'Chờ xử lý' : 'Không có lượt làm mới đang chờ'}</div>
                            </div>
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Snapshot</div>
                              <div className="mt-1">
                                {snapshot
                                  ? `${snapshot.fullSnapshot ? 'Đầy đủ' : 'Gộp'} / ${snapshot.shape ?? 'không rõ'}`
                                  : 'Không có metadata snapshot'}
                              </div>
                            </div>
                            <div className="md:col-span-2">
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Tệp</div>
                              <div className="mt-1 break-words">
                                {snapshot?.fileNames.length ? snapshot.fileNames.join(', ') : 'Không ghi nhận tệp nào'}
                              </div>
                            </div>
                            <div>
                              <div className="font-bold uppercase tracking-widest text-foreground/70">Tạo lúc</div>
                              <div className="mt-1">{getRunCreatedAt(run)}</div>
                            </div>
                            {targetDiagnostics ? (
                              <div className="md:col-span-2 xl:col-span-4">
                                <div className="font-bold uppercase tracking-widest text-foreground/70">Chẩn đoán gộp bản dịch</div>
                                <div className="mt-1">
                                  {targetDiagnostics.protectedApprovedCount.toLocaleString('vi-VN')} đã duyệt được giữ, {targetDiagnostics.candidateAddedCount.toLocaleString('vi-VN')} phương án đã thêm, {targetDiagnostics.exactDuplicateSkippedCount.toLocaleString('vi-VN')} trùng khớp hoàn toàn bị bỏ qua, {targetDiagnostics.keysWithVariantCount.toLocaleString('vi-VN')} key có biến thể, {targetDiagnostics.variantRecordCount.toLocaleString('vi-VN')} bản ghi biến thể.
                                </div>
                                {Object.keys(targetDiagnostics.orphanReasonCounts).length > 0 ? (
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {Object.entries(targetDiagnostics.orphanReasonCounts).map(([reason, count]) => (
                                      <span key={reason} className="rounded-full border border-border bg-card px-3 py-1 text-xs font-bold text-foreground/70">
                                        {reason.replace(/_/g, ' ')}: {count.toLocaleString('vi-VN')}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

function UploadModePanel({ config, onUploadComplete }: { config: UploadConfig; onUploadComplete?: () => void }) {
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [previewRows, setPreviewRows] = useState<UploadRow[]>([]);
  const [previewColumns, setPreviewColumns] = useState<string[]>([]);
  const [validationSummary, setValidationSummary] = useState<DictionaryValidationSummary | null>(null);
  const [importShape, setImportShape] = useState<DictionaryImportShape | null>(null);
  const [sourceFileNames, setSourceFileNames] = useState<string[]>([]);
  const [fullSnapshot, setFullSnapshot] = useState(false);
  const [snapshotPreviewPhase, setSnapshotPreviewPhase] = useState<SnapshotPreviewPhase>('idle');
  const [snapshotPreview, setSnapshotPreview] = useState<SnapshotPreviewResult | null>(null);
  const [snapshotPreviewError, setSnapshotPreviewError] = useState<string | null>(null);
  const [snapshotMissingAcknowledged, setSnapshotMissingAcknowledged] = useState(false);
  const [message, setMessage] = useState<UploadMessage | null>(null);
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const [summary, setSummary] = useState<UploadSummary | null>(null);
  const [diagnostics, setDiagnostics] = useState<UploadDiagnostics | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const isAbortedRef = useRef(false);
  const Icon = config.icon;
  const uploadRows = useMemo(
    () => (config.mode === 'source' ? rows.filter(isImportableSourceRow) : rows),
    [config.mode, rows]
  );
  const chunks = useMemo(() => chunkRows(uploadRows, CHUNK_SIZE), [uploadRows]);
  const isBusy = phase === 'parsing' || phase === 'uploading';
  const hasBlockingValidationErrors = (validationSummary?.blockingErrors.length ?? 0) > 0;
  const hasUploadableRows = uploadRows.length > 0;
  const fullSnapshotRequiresPreview = config.mode === 'source' && fullSnapshot;
  const fullSnapshotPreviewReady = !fullSnapshotRequiresPreview || snapshotPreviewPhase === 'success';
  const fullSnapshotNeedsMissingAck =
    fullSnapshotRequiresPreview && snapshotPreviewPhase === 'success' && (snapshotPreview?.missingCount ?? 0) > 0;
  const fullSnapshotUploadReady = fullSnapshotPreviewReady && (!fullSnapshotNeedsMissingAck || snapshotMissingAcknowledged);
  const workflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Đọc tệp',
      description: fileName || 'Chọn CSV hoặc XLSX',
      state: rows.length > 0 ? 'done' : phase === 'parsing' ? 'current' : phase === 'error' ? 'blocked' : 'current',
    },
    {
      label: 'Ghép cột',
      description: config.acceptedHeaders,
      state: rows.length > 0 ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Kiểm tra',
      description: rows.length > 0 ? `${rows.length.toLocaleString('vi-VN')} dòng sẵn sàng` : 'Quy tắc tiêu đề và dòng',
      state: rows.length > 0 ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Tải lên',
      description: summary ? 'Đã tải lên xong các phần' : `Mỗi phần ${CHUNK_SIZE.toLocaleString('vi-VN')} dòng`,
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

  useEffect(() => {
    if (config.mode !== 'source' || !fullSnapshot) {
      return;
    }

    if (uploadRows.length === 0 || hasBlockingValidationErrors || importShape === null) {
      return;
    }

    const controller = new AbortController();

    async function loadSnapshotPreview() {
      try {
        setSnapshotPreviewPhase('loading');
        setSnapshotPreview(null);
        setSnapshotPreviewError(null);
        setSnapshotMissingAcknowledged(false);
        const response = await fetch('/api/ingest/source/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scopes: buildSnapshotPreviewScopes(uploadRows),
            snapshot: {
              fullSnapshot: true,
              shape: importShape,
              fileNames: sourceFileNames,
            },
          }),
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as SnapshotPreviewApiResponse | null;
        if (!response.ok || payload?.success === false || !payload?.data) {
          throw new Error(payload?.error?.message ?? `Không xem trước được snapshot (HTTP ${response.status}).`);
        }
        setSnapshotPreview(payload.data);
        setSnapshotPreviewPhase('success');
      } catch (previewError) {
        if (previewError instanceof DOMException && previewError.name === 'AbortError') {
          return;
        }
        setSnapshotPreview(null);
        setSnapshotPreviewPhase('error');
        setSnapshotPreviewError(previewError instanceof Error ? previewError.message : 'Không xem trước được snapshot.');
      }
    }

    void Promise.resolve().then(loadSnapshotPreview);
    return () => {
      controller.abort();
    };
  }, [config.mode, fullSnapshot, hasBlockingValidationErrors, importShape, uploadRows, sourceFileNames]);

  const reset = useCallback(() => {
    isAbortedRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('idle');
    setFileName('');
    setRows([]);
    setPreviewRows([]);
    setPreviewColumns([]);
    setValidationSummary(null);
    setImportShape(null);
    setSourceFileNames([]);
    setFullSnapshot(false);
    setSnapshotPreviewPhase('idle');
    setSnapshotPreview(null);
    setSnapshotPreviewError(null);
    setSnapshotMissingAcknowledged(false);
    setMessage(null);
    setProgress(null);
    setSummary(null);
    setDiagnostics(null);
    setDragActive(false);
  }, []);

  const handleFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    isAbortedRef.current = false;
    setFileName(files.length === 1 ? files[0].name : `Đã chọn ${files.length} tệp`);
    setMessage(null);
    setSummary(null);
    setDiagnostics(null);
    setRows([]);
    setPreviewRows([]);
    setPreviewColumns([]);
    setValidationSummary(null);
    setImportShape(null);
    setSourceFileNames([]);
    setFullSnapshot(false);
    setSnapshotPreviewPhase('idle');
    setSnapshotPreview(null);
    setSnapshotPreviewError(null);
    setSnapshotMissingAcknowledged(false);
    setProgress(null);
    setPhase('parsing');

    try {
      const parsed = await parseUploadFiles(files, config.mode);
      setRows(parsed.rows);
      setPreviewRows(parsed.previewRows);
      setPreviewColumns(parsed.previewColumns);
      setValidationSummary(parsed.validationSummary ?? (config.mode === 'source' ? buildDictionaryValidationSummary(parsed.rows) : null));
      setImportShape(parsed.importShape ?? (config.mode === 'source' ? 'single' : null));
      setSourceFileNames(parsed.fileNames ?? files.map((file) => file.name));
      setFileName(parsed.fileNames?.length ? parsed.fileNames.join(', ') : (files.length === 1 ? files[0].name : `Đã chọn ${files.length} tệp`));
      setPhase('ready');
      const skippedBlankRows = parsed.validationSummary?.missingTextCount ?? 0;
      setMessage({
        type: 'success',
        text: skippedBlankRows > 0
          ? `Đã đọc ${parsed.rows.length.toLocaleString('vi-VN')} dòng. Sẽ bỏ qua ${skippedBlankRows.toLocaleString('vi-VN')} dòng có Source Text trống.`
          : `Đã đọc ${parsed.rows.length.toLocaleString('vi-VN')} dòng. Hãy xem lại phần xem trước rồi bắt đầu tải lên.`,
      });
    } catch (error) {
      setPhase('error');
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Không đọc được tệp.' });
    }
  }, [config.mode]);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    if (files.length > 0) void handleFiles(files);
    event.target.value = '';
  };

  const handleUpload = async () => {
    if (rows.length === 0 || phase === 'uploading') return;
    if (hasBlockingValidationErrors) {
      setMessage({ type: 'error', text: 'Hãy sửa các lỗi kiểm tra đang chặn trước khi tải lên.' });
      return;
    }
    if (!hasUploadableRows) {
      setMessage({ type: 'error', text: 'Không có dòng nào nhập được để tải lên.' });
      return;
    }
    if (!fullSnapshotPreviewReady) {
      setMessage({ type: 'error', text: 'Hãy chờ chạy thử snapshot đầy đủ xong rồi mới tải lên.' });
      return;
    }
    if (fullSnapshotNeedsMissingAck && !snapshotMissingAcknowledged) {
      setMessage({ type: 'error', text: 'Hãy xác nhận cảnh báo dòng bị thiếu trước khi tải lên snapshot đầy đủ.' });
      return;
    }

    const uploadChunks = chunkRows(uploadRows, CHUNK_SIZE);
    const importRunId = createUploadRunId();
    const totals = Object.fromEntries(config.summaryFields.map((field) => [field.key, 0])) as UploadSummary;
    const diagnosticsTotals = createEmptyUploadDiagnostics();
    let uploadedRows = 0;

    isAbortedRef.current = false;
    setPhase('uploading');
    setMessage(null);
    setSummary(null);
    setDiagnostics(null);
    setProgress({ currentChunk: 0, totalChunks: uploadChunks.length, uploadedRows: 0, totalRows: uploadRows.length, percentage: 0 });

    for (let index = 0; index < uploadChunks.length; index += 1) {
      if (isAbortedRef.current) {
        setPhase('ready');
        setMessage({ type: 'error', text: 'Đã hủy tải lên. Bạn có thể chạy lại từ phần xem trước đã đọc.' });
        setSummary(totals);
        abortRef.current = null;
        return;
      }

      const currentChunk = index + 1;
      const chunk = uploadChunks[index];
      setProgress({
        currentChunk,
        totalChunks: uploadChunks.length,
        uploadedRows,
        totalRows: uploadRows.length,
        percentage: Math.round((uploadedRows / uploadRows.length) * 100),
      });

      let payload: ApiChunkResponse | null = null;

      for (let attempt = 1; attempt <= MAX_CHUNK_UPLOAD_ATTEMPTS; attempt += 1) {
        if (isAbortedRef.current) {
          setPhase('ready');
          setMessage({ type: 'error', text: 'Đã hủy tải lên. Bạn có thể chạy lại từ phần xem trước đã đọc.' });
          setSummary(totals);
          abortRef.current = null;
          return;
        }

        const controller = new AbortController();
        abortRef.current = controller;

        try {
          payload = await postUploadChunk({
            config,
            chunk,
            currentChunk,
            totalChunks: uploadChunks.length,
            importRunId,
            fullSnapshot,
            importShape,
            sourceFileNames,
            signal: controller.signal,
          });
          break;
        } catch (error) {
          if (isAbortError(error)) {
            setPhase('ready');
            setMessage({ type: 'error', text: 'Đã hủy tải lên. Bạn có thể chạy lại từ phần xem trước đã đọc.' });
            setSummary(totals);
            abortRef.current = null;
            return;
          }

          const retryable = !(error instanceof UploadChunkError) || error.retryable;
          if (!retryable || attempt === MAX_CHUNK_UPLOAD_ATTEMPTS) {
            setPhase('error');
            setMessage({
              type: 'error',
              text: `Tải lên dừng ở phần ${currentChunk}/${uploadChunks.length}. ${getUnknownErrorMessage(error)}`,
            });
            setSummary(totals);
            abortRef.current = null;
            return;
          }

          const nextAttempt = attempt + 1;
          setMessage({
            type: 'info',
            text: `Phần ${currentChunk}/${uploadChunks.length} thất bại (${getUnknownErrorMessage(error)}). Đang thử lại lần ${nextAttempt}/${MAX_CHUNK_UPLOAD_ATTEMPTS}…`,
          });
          await delay(CHUNK_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
        }
      }

      if (!payload) {
        setPhase('error');
        setMessage({
          type: 'error',
          text: `Tải lên dừng ở phần ${currentChunk}/${uploadChunks.length}. Máy chủ trả về rỗng sau khi thử lại.`,
        });
        setSummary(totals);
        abortRef.current = null;
        return;
      }

      for (const field of config.summaryFields) {
        totals[field.key] = (totals[field.key] ?? 0) + getNumericCounter(payload, field.key);
      }
      if (config.mode === 'vietnamese') {
        mergeUploadDiagnostics(diagnosticsTotals, payload);
      }

      uploadedRows = Math.min(uploadRows.length, uploadedRows + chunk.length);
      setProgress({
        currentChunk,
        totalChunks: uploadChunks.length,
        uploadedRows,
        totalRows: uploadRows.length,
        percentage: Math.round((uploadedRows / uploadRows.length) * 100),
      });
    }

    setProgress({ currentChunk: uploadChunks.length, totalChunks: uploadChunks.length, uploadedRows: uploadRows.length, totalRows: uploadRows.length, percentage: 100 });
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    setSummary(totals);
    setDiagnostics(config.mode === 'vietnamese' && hasUploadDiagnostics(diagnosticsTotals) ? diagnosticsTotals : null);
    setPhase('success');
    setMessage({ type: 'success', text: `Tải lên hoàn tất. Đã gửi ${uploadRows.length.toLocaleString('vi-VN')} dòng trong ${uploadChunks.length.toLocaleString('vi-VN')} phần.` });
    abortRef.current = null;
    isAbortedRef.current = false;
    onUploadComplete?.();
  };

  const handleTemplateDownload = async (format: 'csv' | 'xlsx') => {
    try {
      const result = await downloadTemplate(config, format);
      if (result.warning) {
        setMessage({ type: 'info', text: result.warning });
      } else if (format === 'xlsx') {
        setMessage({ type: 'info', text: 'Đã tải mẫu XLSX xuống.' });
      }
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Không tải được mẫu.',
      });
    }
  };

  const handleMissingSampleDownload = () => {
    if (!snapshotPreview?.missingSamples.length) return;
    downloadBlob(
      new Blob([`\uFEFF${buildSnapshotMissingSampleCsv(snapshotPreview)}`], { type: 'text/csv;charset=utf-8' }),
      'full-snapshot-missing-sample.csv'
    );
  };

  const missingPreviewScopes = snapshotPreview?.scopes
    .filter((scope) => scope.missingCount > 0)
    .sort((left, right) => right.missingCount - left.missingCount || left.pack.localeCompare(right.pack))
    .slice(0, 8) ?? [];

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
                  Đặt lại
                </Button>
              ) : null}
            </div>
          </div>
          <div className="border-t border-border bg-muted p-6 lg:border-l lg:border-t-0">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{rows.length.toLocaleString('vi-VN')}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Dòng đã đọc</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{chunks.length.toLocaleString('vi-VN')}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Số phần</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xl font-black text-foreground">{CHUNK_SIZE.toLocaleString('vi-VN')}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Dòng / phần</div>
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
            const files = event.dataTransfer.files ? Array.from(event.dataTransfer.files) : [];
            if (files.length > 0) void handleFiles(files);
          }}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition-all duration-200 focus-within:ring-2 focus-within:ring-blue-500',
            dragActive ? 'border-badge-blue-foreground bg-badge-blue' : 'border-border bg-muted hover:border-badge-blue-border hover:bg-badge-blue/30',
            isBusy && 'cursor-not-allowed opacity-70'
          )}
        >
          {phase === 'parsing' ? <Loader2 className="h-12 w-12 animate-spin text-blue-600" /> : <FileSpreadsheet className="h-12 w-12 text-muted-foreground" />}
          <span className="mt-4 text-lg font-black text-foreground">{phase === 'parsing' ? 'Đang đọc tệp trong trình duyệt…' : config.mode === 'source' ? 'Thả các phần CSV / XLSX vào đây hoặc chọn tệp' : 'Thả CSV / XLSX vào đây hoặc chọn tệp'}</span>
          <span className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Tiêu đề bắt buộc: <code>{config.acceptedHeaders}</code></span>
          {fileName ? <span className="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{fileName}</span> : null}
          <input type="file" multiple={config.mode === 'source'} accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={isBusy} onChange={handleInputChange} className="mt-6 block text-sm" />
        </label>
      </Card>

      <p className="sr-only" role="status">{message?.text}</p>
      {message ? <Alert message={message} /> : null}

      {progress ? (
        <Card className="p-5 md:p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-lg font-black text-foreground">Đang tải lên phần {progress.currentChunk}/{progress.totalChunks}</h3>
              <p className="mt-1 text-sm text-muted-foreground">Đã tải lên {progress.uploadedRows.toLocaleString('vi-VN')}/{progress.totalRows.toLocaleString('vi-VN')} dòng.</p>
            </div>
            {phase === 'uploading' ? (
              <Button type="button" variant="danger" onClick={() => {
                isAbortedRef.current = true;
                abortRef.current?.abort();
              }}>
                <XCircle className="h-4 w-4" />
                Hủy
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
              <div className="text-2xl font-black text-foreground">{(summary[field.key] ?? 0).toLocaleString('vi-VN')}</div>
              <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{field.label}</div>
            </div>
          ))}
        </Card>
      ) : null}

      {config.mode === 'vietnamese' && summary && diagnostics ? (
        <ImportDiagnosticsCard summary={summary} diagnostics={diagnostics} />
      ) : null}

      {validationSummary ? (
        <Card className="space-y-5 p-5 md:p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Tóm tắt kiểm tra</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {validationSummary.totalRows.toLocaleString('vi-VN')} dòng, {validationSummary.importableTextCount.toLocaleString('vi-VN')} nhập được, {validationSummary.localeCount.toLocaleString('vi-VN')} locale, {validationSummary.packCount.toLocaleString('vi-VN')} pack.
              </p>
            </div>
            {config.mode === 'source' ? (
              <label className="flex max-w-md cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted px-4 py-3 text-sm">
                <input
                  type="checkbox"
                  checked={fullSnapshot}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setFullSnapshot(checked);
                    if (!checked) {
                      setSnapshotPreviewPhase('idle');
                      setSnapshotPreview(null);
                      setSnapshotPreviewError(null);
                      setSnapshotMissingAcknowledged(false);
                    }
                  }}
                  disabled={phase === 'uploading' || hasBlockingValidationErrors}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  <span className="block font-bold text-foreground">Nhập snapshot đầy đủ</span>
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                    Chỉ chế độ này mới đánh dấu bị thiếu cho các dòng từ điển đang hoạt động trước đó. Hãy tắt khi nhập bản xuất extractor không đầy đủ.
                  </span>
                </span>
              </label>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Trùng lặp', validationSummary.duplicateNaturalKeyCount],
              ['Thiếu key', validationSummary.missingKeyCount],
              ['Thiếu văn bản', validationSummary.missingTextCount],
              ['Nhiều dòng', validationSummary.multilineCount],
              ['Thẻ', validationSummary.taggedTextCount],
              ['Biến', validationSummary.variableTokenCount],
              ['Pack không rõ', validationSummary.unknownPacks.length],
              ['Locale không rõ', validationSummary.unknownLocales.length],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-card px-4 py-3">
                <div className="text-xl font-black text-foreground">{Number(value).toLocaleString('vi-VN')}</div>
                <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
              </div>
            ))}
          </div>

          {validationSummary.blockingErrors.length > 0 ? (
            <div className="rounded-xl border border-badge-rose-border bg-badge-rose px-4 py-3 text-sm font-semibold text-badge-rose-foreground">
              {validationSummary.blockingErrors.join(' ')}
            </div>
          ) : null}
          {validationSummary.warnings.length > 0 ? (
            <div className="rounded-xl border border-badge-amber-border bg-badge-amber px-4 py-3 text-sm font-semibold text-badge-amber-foreground">
              {validationSummary.warnings.join(' ')}
            </div>
          ) : null}
          {validationSummary.unknownLocales.length > 0 ? (
            <div className="rounded-xl border border-badge-amber-border bg-card px-4 py-3 text-xs text-muted-foreground">
              <span className="font-bold uppercase tracking-widest text-foreground/70">Locale không rõ: </span>
              {validationSummary.unknownLocales.slice(0, 12).join(', ')}
              {validationSummary.unknownLocales.length > 12 ? `, +${validationSummary.unknownLocales.length - 12} khác` : ''}
            </div>
          ) : null}
          {validationSummary.unknownPacks.length > 0 ? (
            <div className="rounded-xl border border-badge-amber-border bg-card px-4 py-3 text-xs text-muted-foreground">
              <span className="font-bold uppercase tracking-widest text-foreground/70">Pack không rõ: </span>
              {validationSummary.unknownPacks.slice(0, 12).join(', ')}
              {validationSummary.unknownPacks.length > 12 ? `, +${validationSummary.unknownPacks.length - 12} khác` : ''}
            </div>
          ) : null}

          {config.mode === 'source' && fullSnapshot ? (
            <div className="rounded-xl border border-border bg-muted px-4 py-4">
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="text-sm font-bold text-foreground">Chạy thử snapshot đầy đủ</div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">
                    Chưa thể tải lên cho đến khi máy chủ đếm xong số dòng đang hoạt động sẽ bị đánh dấu thiếu.
                  </div>
                </div>
                {snapshotPreviewPhase === 'loading' ? (
                  <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Đang xem trước
                  </div>
                ) : null}
              </div>
              {snapshotPreviewPhase === 'error' ? (
                <div className="mt-3 rounded-xl border border-badge-rose-border bg-badge-rose px-4 py-3 text-sm font-semibold text-badge-rose-foreground">
                  {snapshotPreviewError ?? 'Không xem trước được snapshot.'}
                </div>
              ) : null}
              {snapshotPreviewPhase === 'success' && snapshotPreview ? (
                <div className="mt-4 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      ['Key nhận vào', snapshotPreview.uniqueIncomingKeys],
                      ['Đang hoạt động trong phạm vi', snapshotPreview.activeRowCount],
                      ['Sẽ đánh dấu thiếu', snapshotPreview.missingCount],
                      ['Phạm vi', snapshotPreview.scopeCount],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-xl border border-border bg-card px-4 py-3">
                        <div className="text-xl font-black text-foreground">{Number(value).toLocaleString('vi-VN')}</div>
                        <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
                      </div>
                    ))}
                  </div>
                  {missingPreviewScopes.length > 0 ? (
                    <div className="overflow-hidden rounded-xl border border-border bg-card">
                      <table className="min-w-full divide-y divide-border text-xs">
                        <thead className="bg-muted text-left uppercase tracking-widest text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2">Pack</th>
                            <th className="px-3 py-2">Locale</th>
                            <th className="px-3 py-2">Nhận vào</th>
                            <th className="px-3 py-2">Đang hoạt động</th>
                            <th className="px-3 py-2">Bị thiếu</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {missingPreviewScopes.map((scope) => (
                            <tr key={`${scope.pack}-${scope.locale}`}>
                              <td className="px-3 py-2 font-semibold text-foreground">{scope.pack}</td>
                              <td className="px-3 py-2 text-foreground/80">{scope.locale}</td>
                              <td className="px-3 py-2 text-foreground/80">{scope.incomingCount.toLocaleString('vi-VN')}</td>
                              <td className="px-3 py-2 text-foreground/80">{scope.activeCount.toLocaleString('vi-VN')}</td>
                              <td className="px-3 py-2 font-bold text-badge-amber-foreground">{scope.missingCount.toLocaleString('vi-VN')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                  {snapshotPreview.missingSamples.length > 0 ? (
                    <div className="rounded-xl border border-badge-amber-border bg-badge-amber px-4 py-3 text-xs text-badge-amber-foreground">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="font-bold uppercase tracking-widest">Mẫu dòng bị thiếu</div>
                        <button
                          type="button"
                          onClick={handleMissingSampleDownload}
                          className="inline-flex min-h-8 items-center justify-center rounded-lg border border-badge-amber-border bg-card px-3 py-1.5 text-xs font-bold text-foreground/70 transition-colors hover:bg-muted"
                        >
                          Tải CSV mẫu xuống
                        </button>
                      </div>
                      <div className="mt-2 break-words">
                        {snapshotPreview.missingSamples
                          .slice(0, 5)
                          .map((row) => `${row.instanceId} (${row.pack}/${row.locale})`)
                          .join(', ')}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-badge-emerald-border bg-badge-emerald px-4 py-3 text-sm font-semibold text-badge-emerald-foreground">
                      Không có dòng bản gốc đang hoạt động nào trong các phạm vi đã phát hiện bị đánh dấu thiếu.
                    </div>
                  )}
                  {snapshotPreview.missingCount > 0 ? (
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-badge-rose-border bg-badge-rose px-4 py-3 text-sm text-badge-rose-foreground">
                      <input
                        type="checkbox"
                        checked={snapshotMissingAcknowledged}
                        onChange={(event) => setSnapshotMissingAcknowledged(event.target.checked)}
                        disabled={phase === 'uploading'}
                        className="mt-1 h-4 w-4"
                      />
                      <span>
                        <span className="block font-bold">Xác nhận cập nhật dòng bị thiếu</span>
                        <span className="mt-1 block text-xs leading-5">
                          Tôi hiểu snapshot đầy đủ này có thể đánh dấu thiếu {snapshotPreview.missingCount.toLocaleString('vi-VN')} dòng bản gốc đang hoạt động.
                        </span>
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      {rows.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-border px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Xem trước</h3>
              <p className="mt-1 text-sm text-muted-foreground">{previewRows.length} dòng đầu của tệp đã đọc.</p>
            </div>
            <Button type="button" variant="primary" onClick={handleUpload} disabled={phase === 'uploading' || phase === 'parsing' || hasBlockingValidationErrors || !hasUploadableRows || !fullSnapshotUploadReady}>
              {phase === 'uploading' ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" />}
              {phase === 'uploading' ? 'Đang tải lên…' : fullSnapshot ? 'Bắt đầu tải lên snapshot đầy đủ' : 'Bắt đầu tải lên kiểu gộp'}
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
  const [recentImportsRefreshKey, setRecentImportsRefreshKey] = useState(0);
  const activeConfig = UPLOAD_CONFIGS[activeMode];

  return (
    <div className="min-h-screen bg-muted px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="bg-card px-6 py-8 md:px-8 border-b border-border">
            <p className="text-xs font-bold uppercase tracking-[0.28em] text-badge-blue-foreground">Trung tâm tải lên</p>
            <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h1 className="text-4xl font-black tracking-tight text-foreground md:text-5xl">Nhập chuỗi bản gốc và bản dịch</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
                  Một nơi nhập dữ liệu có kiểm soát cho bảng bản gốc của Từ điển và bản dịch tiếng Việt trong Không gian dịch. Tệp được đọc ngay trên máy, kiểm tra trước khi tải lên, rồi gửi lần lượt từng phần an toàn.
                </p>
              </div>
              <div className="rounded-xl border border-badge-blue-border bg-badge-blue px-4 py-3 text-sm font-semibold text-badge-blue-foreground">
                Không tải lại cả trang. Tải lên từng phần, hủy an toàn.
              </div>
            </div>
            <AdminInfoCallout title="Phạm vi nhập/xuất" tone="amber" className="mt-5">
              Tải lên sẽ đọc, ghép cột, kiểm tra và ghi các dòng vào Không gian dịch hoặc Từ điển. Việc mã hóa thực thể XML do công cụ xuất/chuyển đổi xử lý, nên thẻ Sims, placeholder và bản tiếng Anh vẫn dễ đọc khi tìm, dùng RAG và soát.
            </AdminInfoCallout>
          </div>

          <div className="border-t border-border p-2">
            <div className="grid gap-2 rounded-2xl bg-muted p-1 md:grid-cols-2" role="tablist" aria-label="Chế độ tải lên">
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

        <RecentImportsPanel refreshKey={recentImportsRefreshKey} />

        <UploadModePanel
          key={activeMode}
          config={activeConfig}
          onUploadComplete={() => setRecentImportsRefreshKey((value) => value + 1)}
        />

        <CommunityTmImportCard />
      </div>
    </div>
  );
}
