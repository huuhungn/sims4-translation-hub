'use client';

// Legacy candidate spreadsheet importer. The canonical TS4 Extractor source and
// Vietnamese target import flow lives in UploadCenterPage at /upload.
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
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminStatCard } from '@/components/admin/AdminStatCard';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { AdminWorkflowSteps, type AdminWorkflowStep } from '@/components/admin/AdminWorkflowSteps';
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
      return 'Đang đọc tệp…';
    case 'mapping':
      return 'Ghép cột';
    case 'grouping':
      return 'Đang gom nhóm dữ liệu…';
    case 'lookup':
      if (!lookupProgress) {
        return 'Đang tra dữ liệu có sẵn…';
      }
      return `Đang tra dữ liệu có sẵn: lô ${lookupProgress.currentBatch}/${lookupProgress.totalBatches} (${lookupProgress.percentage}%)`;
    case 'uploading':
      if (!uploadProgress) {
        return 'Đang tải dữ liệu lên…';
      }
      return `Đang tải dữ liệu lên: phần ${uploadProgress.currentBatch}/${uploadProgress.totalBatches} (${uploadProgress.percentage}%)`;
    default:
      return 'Sẵn sàng';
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
  const uploadWorkflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Đọc tệp',
      description: selectedFileName ?? 'Chọn CSV hoặc XLSX',
      state: sheet ? 'done' : phase === 'parsing' ? 'current' : 'current',
    },
    {
      label: 'Ghép cột',
      description: preview ? 'Đã nhận diện cột' : 'Ghép các trường bắt buộc',
      state: !sheet ? 'pending' : preview?.missingColumns.length ? 'current' : 'done',
    },
    {
      label: 'Kiểm tra',
      description: preview?.missingColumns.length ? 'Thiếu cột bắt buộc' : 'Lọc trùng và gom nhóm',
      state: !preview ? 'pending' : preview.missingColumns.length ? 'blocked' : phase === 'lookup' ? 'current' : 'done',
    },
    {
      label: 'Tải lên',
      description: uploadSummary ? 'Đã cập nhật Không gian dịch' : 'Ghi các chuỗi đã gom nhóm',
      state: uploadSummary ? 'done' : phase === 'uploading' || phase === 'lookup' ? 'current' : 'pending',
    },
  ];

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
        text: error instanceof Error ? error.message : 'Không đọc được tệp.',
      });
      setPhase('idle');
    }
  };

  const handleUpload = async () => {
    if (!preview || preview.payload.length === 0 || preview.missingColumns.length > 0) {
      setMessage({
        type: 'error',
        text: 'Hãy chọn tệp hợp lệ và ghép đủ cột trước khi tải lên.',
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
          throw new Error(payload.error?.message || 'Không tra được số phương án đã có.');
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
        const errorMessage = error instanceof Error ? error.message : 'Lỗi tra cứu không rõ.';
        setMessage({
          type: 'error',
          text: `Lỗi ở lô tra cứu ${currentBatch}/${lookupBatchCount}. ${errorMessage} Hãy thử lại.`,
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
        text: `Đã xử lý ${totalItems} chuỗi đã gom nhóm. Giữ: 0, bỏ qua: ${skippedCount}. Mọi thứ đã được cập nhật.`,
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
          throw new Error(payload.error?.message || 'Không tải lên được dữ liệu đã gom nhóm.');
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
        const errorMessage = error instanceof Error ? error.message : 'Lỗi tải lên không rõ.';
        setMessage({
          type: 'error',
          text: `Lỗi ở phần ${currentChunk}/${totalChunks}. ${errorMessage} Hãy thử lại.`,
        });
        setUploadProgress(null);
        setPhase('mapping');
        return;
      }
    }

    try {
      setMessage({
        type: 'success',
        text: `Đã xử lý ${totalItems} chuỗi đã gom nhóm. Giữ: ${filteredPayload.length}, bỏ qua: ${skippedCount}. Thêm mới: ${insertedCount}, cập nhật: ${updatedCount}.`,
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
        text: error instanceof Error ? error.message : 'Không tải lên được dữ liệu đã gom nhóm.',
      });
      setPhase('mapping');
    } finally {
      setUploadProgress(null);
    }
  };

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-8 relative z-10">
      <AdminToolbar
        eyebrow="Tải lên"
        title="Tải lên CSV / XLSX"
        description="Tải lên bảng tính bản dịch cộng đồng, ghép cột, kiểm tra dữ liệu và đưa các chuỗi đã gom nhóm sạch vào quy trình nhập."
      />

      <AdminWorkflowSteps steps={uploadWorkflowSteps} />

      <AdminInfoCallout title="Xử lý văn bản an toàn cho Sims" tone="slate">
        Tải lên lưu các dòng bản tiếng Anh đã chuẩn hóa và văn bản phương án cho Không gian dịch. Thực thể HTML được giải mã để soát; việc escape STBL XML do công cụ xuất/chuyển đổi xử lý sau, nên thẻ Sims và placeholder vẫn hiện trong phần xem trước.
      </AdminInfoCallout>

      <div className="bg-card p-8 rounded-3xl border border-border shadow-sm space-y-8">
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
                  ? 'border-badge-blue-foreground bg-badge-blue'
                  : 'border-border bg-muted/80 hover:border-badge-blue-border hover:bg-badge-blue/30'
              )}
            >
              <FileSpreadsheet className="h-10 w-10 text-muted-foreground" />
              <span className="mt-4 text-lg font-bold text-foreground">Chọn tệp CSV hoặc XLSX</span>
              <span className="mt-2 text-sm text-muted-foreground">
                Hỗ trợ CSV UTF-8 và XLSX. Thực thể HTML như <code>&amp;quot;</code> sẽ được giải mã tự động.
              </span>
              <span className="mt-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {dragActive ? 'Thả tệp để đọc ngay' : 'Kéo và thả tệp vào đây'}
              </span>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold uppercase tracking-[0.12em] text-muted-foreground">Mẫu Từ điển</span>
                <a
                  href="/api/dictionary/template?format=csv"
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-foreground/70 transition hover:border-border hover:text-foreground"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </a>
                <a
                  href="/api/dictionary/template?format=xlsx"
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-foreground/70 transition hover:border-border hover:text-foreground"
                >
                  <Download className="h-3.5 w-3.5" />
                  XLSX
                </a>
              </div>
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="mt-6 block text-sm"
                onChange={handleFileSelected}
              />
            </label>

            <div className="rounded-2xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Pack mặc định</span>
                <select
                  value={fallbackPackTag}
                  onChange={(event) => setFallbackPackTag(event.target.value)}
                  className="mt-2 w-full rounded-xl border border-border bg-card px-3 py-3 text-sm font-medium text-foreground"
                >
                  {PACK_OPTIONS.map((option) => (
                    <option key={option.tag} value={option.tag}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <div className="text-xs text-muted-foreground">
                  Dùng khi bảng tính không có cột Pack/DLC.
                </div>
              </label>
            </div>

            <div className="rounded-2xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
              <span className="font-semibold text-foreground/90">Trạng thái:</span>{' '}
              {getPhaseLabel(phase, lookupProgress, uploadProgress)}
              {selectedFileName ? <span className="ml-2 text-muted-foreground">({selectedFileName})</span> : null}
              {sheet ? <span className="ml-2 text-muted-foreground">[{sheet.sourceType.toUpperCase()} / {sheet.sheetName}]</span> : null}
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminStatCard title="Dòng đã đọc" value={sheet?.rowCount ?? 0} icon={FileSpreadsheet} />
              <AdminStatCard title="Chuỗi không trùng" value={preview?.groupedCount ?? 0} icon={TableProperties} />
            </div>
            <div className="rounded-2xl border border-border bg-muted p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Tóm tắt tải lên</h2>
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tổng số phương án</span>
                  <span className="font-semibold text-foreground">{preview?.dedupedCandidateCount ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Giai đoạn hiện tại</span>
                  <span className="font-semibold text-foreground">{getPhaseLabel(phase, lookupProgress, uploadProgress)}</span>
                </div>
                {uploadSummary ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Bỏ qua</span>
                      <span className="font-semibold text-foreground">{uploadSummary.skippedCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Thêm mới</span>
                      <span className="font-semibold text-foreground">{uploadSummary.insertedCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Cập nhật</span>
                      <span className="font-semibold text-foreground">{uploadSummary.updatedCount}</span>
                    </div>
                  </>
                ) : null}
              </div>

              {preview ? (
                <div className="mt-6 space-y-2 text-xs text-muted-foreground">
                  <div>
                    <span className="font-bold uppercase tracking-wide text-muted-foreground">Ghép cột:</span>{' '}
                    <span>instanceId={preview.mapping.instanceId ?? 'chưa chọn'}</span>,{' '}
                    <span>englishText={preview.mapping.englishText ?? 'chưa chọn'}</span>,{' '}
                    <span>translation={preview.mapping.translation ?? 'chưa chọn'}</span>,{' '}
                    <span>pack={preview.mapping.pack ?? `fallback:${fallbackPackTag}`}</span>
                  </div>
                  {preview.missingColumns.length > 0 ? (
                    <div className="text-rose-600">
                      Thiếu cột bắt buộc: {preview.missingColumns.join(', ')}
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
                ? 'border-badge-emerald-border bg-badge-emerald text-badge-emerald-foreground'
                : 'border-badge-rose-border bg-badge-rose text-badge-rose-foreground'
            )}
          >
            {message.type === 'success' ? <CheckCircle2 className="h-5 w-5" /> : <AlertCircle className="h-5 w-5" />}
            {message.text}
          </div>
        ) : null}

        {sheet ? (
          <div className="space-y-6">
            <div className="rounded-2xl border border-border bg-card shadow-sm">
              <div className="border-b border-border px-5 py-4 flex items-center gap-2">
                <TableProperties className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Ghép cột</h2>
              </div>
              <div className="grid gap-4 px-5 py-5 md:grid-cols-3">
                {([
                  ['instanceId', 'Instance ID'],
                  ['englishText', 'Bản tiếng Anh'],
                  ['translation', 'Bản dịch'],
                  ['pack', 'Pack / DLC'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
                    <select
                      value={mapping[key] ?? ''}
                      onChange={(event) =>
                        setMapping((current) => ({
                          ...current,
                          [key]: event.target.value || null,
                        }))
                      }
                      className="w-full rounded-xl border border-border bg-muted px-3 py-3 text-sm font-medium text-foreground"
                    >
                      <option value="">Chọn cột</option>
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

            <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
              <div className="border-b border-border px-5 py-4">
                <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Xem trước 5 dòng đầu</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-border text-sm">
                  <thead className="bg-muted text-left text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    <tr>
                      {sheet.headers.map((header) => (
                        <th key={header} className="px-4 py-3">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {previewRows.map((row, rowIndex) => (
                      <tr key={`preview-row-${rowIndex}`}>
                        {sheet.headers.map((header) => (
                          <td key={`${rowIndex}-${header}`} className="px-4 py-3 text-foreground/70 max-w-[260px]">
                            <div className="line-clamp-2 whitespace-pre-wrap">{row[header] || '-'}</div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
              <div className="border-b border-border px-5 py-4">
                <h2 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Xem trước dữ liệu đã gom nhóm</h2>
              </div>
              <div className="max-h-[360px] overflow-y-auto divide-y divide-border">
                {preview?.payload.length ? (
                  preview.payload.slice(0, 20).map((item) => (
                    <div key={item.instanceId} className="px-5 py-4">
                      <div className="flex items-center justify-between gap-4">
                        <span className="font-mono text-xs text-muted-foreground">{item.instanceId}</span>
                        <span className="text-xs font-semibold text-muted-foreground">{item.options.length} phương án</span>
                      </div>
                      <p className="mt-2 text-sm font-medium text-foreground">{item.englishText}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {item.options.map((option) => (
                          <span
                            key={`${item.instanceId}-${option}`}
                            className="inline-flex rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground/70"
                          >
                            {option}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="px-5 py-12 text-center text-sm text-muted-foreground">
                    Ghép đủ cột để xem trước dữ liệu nhập đã gom nhóm.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between pt-2">
          <div className="text-sm text-muted-foreground">
            {preview?.payload.length
              ? `Sẵn sàng tải lên ${preview.payload.length} chuỗi đã gom nhóm.`
              : 'Chưa có dữ liệu gom nhóm nào sẵn sàng.'}
          </div>
          <button
            onClick={handleUpload}
            disabled={isBusy || !preview || preview.payload.length === 0 || preview.missingColumns.length > 0}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" />}
            {phase === 'lookup'
              ? lookupProgress
                ? `Đang tra ${lookupProgress.currentBatch}/${lookupProgress.totalBatches}`
                : 'Đang tra…'
              : phase === 'uploading'
              ? uploadProgress
                ? `Đang tải lên ${uploadProgress.currentBatch}/${uploadProgress.totalBatches}`
                : 'Đang tải lên…'
              : 'Tải lên dữ liệu đã gom nhóm'}
          </button>
        </div>
      </div>
    </div>
  );
}
