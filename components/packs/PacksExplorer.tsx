'use client';

import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Edit3,
  ExternalLink,
  PackageOpen,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  ImageIcon,
  X,
} from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import type { SimsPackDto } from '@/services/pack-sync.service';
import type { SimsPackType } from '@/db/schema';

type SortKey = 'releaseDate' | 'name' | 'packCode' | 'packType';
type SortDirection = 'asc' | 'desc';

type ApiErrorShape = {
  message?: string;
  details?: unknown;
};

type PacksApiResponse = {
  success: boolean;
  data?: {
    packs: SimsPackDto[];
    total: number;
    availableTypes: SimsPackType[];
  };
  error?: ApiErrorShape;
};

type PackUpdateApiResponse = {
  success: boolean;
  data?: SimsPackDto;
  error?: ApiErrorShape;
};

type PackDeleteApiResponse = {
  success: boolean;
  data?: {
    deletedId?: number;
    deletedCount?: number;
    packCode?: string;
    preservedManualCount?: number;
  };
  error?: ApiErrorShape;
};

type SyncApiResponse = {
  success: boolean;
  data?: {
    insertedCount: number;
    updatedCount: number;
    unchangedCount: number;
    insertedPacks?: Array<{
      packCode: string;
      name: string;
      changedFields: string[];
      fieldSources?: Record<string, string>;
      sourceLabels?: string[];
      preservedFields?: Array<{ field: string; source: string; reason: string }>;
    }>;
    updatedPacks?: Array<{
      packCode: string;
      name: string;
      changedFields: string[];
      fieldSources?: Record<string, string>;
      sourceLabels?: string[];
      preservedFields?: Array<{ field: string; source: string; reason: string }>;
    }>;
    unmappedSteamDlc: Array<{ steamAppId: number; name: string }>;
    failedFetches: Array<{ steamAppId: number; reason: string }>;
    sourceCoverage?: Array<{
      source: string;
      status: 'ok' | 'skipped' | 'failed';
      fetchedCount: number;
      matchedCount: number;
      sourceUrl?: string;
      message?: string;
    }>;
    sourceConflicts?: Array<{
      source: string;
      field: string;
      reason: string;
      packCode?: string;
      title?: string;
      sourceUrl?: string;
      existingValue?: string | number | null;
      incomingValue?: string | number | null;
    }>;
    preservedFields?: Array<{
      packCode: string;
      field: string;
      source: string;
      reason: string;
    }>;
  };
  error?: ApiErrorShape;
};

type PackSyncDetails = NonNullable<SyncApiResponse['data']>;

type PackFormState = {
  packCode: string;
  name: string;
  packType: SimsPackType;
  releaseDate: string;
  steamAppId: string;
  headerImage: string;
  customStoreUrl: string;
};

const PACK_TYPE_LABELS: Record<SimsPackType, string> = {
  base_game: 'Base Game',
  expansion: 'Gói mở rộng',
  game_pack: 'Gói trò chơi',
  stuff_pack: 'Gói đồ',
  kit: 'Kit',
  creator_kit: 'Creator Kit',
  extra_content: 'Nội dung thêm',
  unknown: 'Không rõ',
};

const PACK_TYPE_CLASSES: Record<SimsPackType, string> = {
  base_game: 'border-badge-emerald-border bg-badge-emerald text-badge-emerald-foreground',
  expansion: 'border-badge-blue-border bg-badge-blue text-badge-blue-foreground',
  game_pack: 'border-badge-indigo-border bg-badge-indigo text-badge-indigo-foreground',
  stuff_pack: 'border-badge-amber-border bg-badge-amber text-badge-amber-foreground',
  kit: 'border-badge-fuchsia-border bg-badge-fuchsia text-badge-fuchsia-foreground',
  creator_kit: 'border-badge-indigo-border bg-badge-indigo text-badge-indigo-foreground',
  extra_content: 'border-badge-teal-border bg-badge-teal text-badge-teal-foreground',
  unknown: 'border-border bg-muted text-foreground/70',
};

const PACK_TYPE_ORDER: SimsPackType[] = [
  'base_game',
  'expansion',
  'game_pack',
  'stuff_pack',
  'kit',
  'creator_kit',
  'extra_content',
  'unknown',
];

const GROUPED_PACK_TYPE_ORDER: SimsPackType[] = [
  'expansion',
  'game_pack',
  'stuff_pack',
  'kit',
  'creator_kit',
  'extra_content',
  'base_game',
  'unknown',
];

const PACK_SYNC_FIELD_LABELS: Record<string, string> = {
  packType: 'loại',
  name: 'tên',
  slug: 'slug',
  steamAppId: 'ứng dụng Steam',
  releaseDate: 'ngày phát hành',
  headerImage: 'ảnh bìa',
  customStoreUrl: 'URL cửa hàng',
  capsuleImage: 'ảnh capsule',
  description: 'mô tả',
  priceFinal: 'giá',
  priceCurrency: 'tiền tệ',
  themeColor: 'màu chủ đề',
  isActive: 'cờ kích hoạt',
  syncSource: 'nguồn đồng bộ',
};

const PACK_SYNC_SOURCE_LABELS: Record<string, string> = {
  registry: 'Danh mục mã pack',
  seed: 'Danh mục mã pack',
  override: 'Ghi đè',
  steam: 'Steam',
  modders_reference: 'Modders Ref',
  ea_store: 'EA Store',
  manual: 'Thủ công',
  ea_dlc_unlocker: 'EA DLC Unlocker',
};

const MONTHS = ['thg 1', 'thg 2', 'thg 3', 'thg 4', 'thg 5', 'thg 6', 'thg 7', 'thg 8', 'thg 9', 'thg 10', 'thg 11', 'thg 12'];

function formatDate(value: string | null): string {
  if (!value) return 'Chưa rõ ngày phát hành';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return `${day} ${MONTHS[month - 1]}, ${year}`;
}

function compareNullableDate(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b);
}

function comparePackType(a: SimsPackType, b: SimsPackType): number {
  return GROUPED_PACK_TYPE_ORDER.indexOf(a) - GROUPED_PACK_TYPE_ORDER.indexOf(b);
}

function extractErrorDetailsMessage(details: unknown): string | null {
  if (!details) return null;
  if (typeof details === 'string') return details;
  if (typeof details !== 'object') return null;

  const maybeDetails = details as { message?: unknown; originalError?: { message?: unknown } };
  if (typeof maybeDetails.originalError?.message === 'string') return maybeDetails.originalError.message;
  if (typeof maybeDetails.message === 'string') return maybeDetails.message;
  return null;
}

function extractApiError(payload: { error?: ApiErrorShape } | null, fallback: string): string {
  return extractErrorDetailsMessage(payload?.error?.details) ?? payload?.error?.message ?? fallback;
}

function formatPackSyncChanges(
  changes: Array<{ packCode: string; name: string; changedFields: string[]; fieldSources?: Record<string, string> }> | undefined,
  label: string
): string {
  if (!changes || changes.length === 0) return '';

  const visibleChanges = changes.slice(0, 4).map((change) => {
    const fields = change.changedFields
      .slice(0, 4)
      .map((field) => PACK_SYNC_FIELD_LABELS[field] ?? field)
      .join(', ');
    const suffix = fields ? ` (${fields}${change.changedFields.length > 4 ? ', ...' : ''})` : '';
    return `${change.packCode} - ${change.name}${suffix}`;
  });

  const overflow = changes.length > visibleChanges.length
    ? `, +${changes.length - visibleChanges.length} mục khác`
    : '';
  return `${label}: ${visibleChanges.join('; ')}${overflow}.`;
}

function formatSourceLabel(value: string | null | undefined): string {
  if (!value) return 'Danh mục mã pack';
  return PACK_SYNC_SOURCE_LABELS[value] ?? value.replace(/_/g, ' ');
}

function PackSyncDetailPanel({ result }: { result: PackSyncDetails | null }) {
  if (!result) return null;

  const changedGroups = [
    { label: 'đã cập nhật', rows: result.updatedPacks ?? [] },
    { label: 'đã thêm', rows: result.insertedPacks ?? [] },
  ].filter((group) => group.rows.length > 0);

  const sourceCoverage = result.sourceCoverage ?? [];
  const sourceConflicts = result.sourceConflicts ?? [];
  const preservedFields = result.preservedFields ?? [];

  if (
    changedGroups.length === 0 &&
    result.failedFetches.length === 0 &&
    sourceCoverage.length === 0 &&
    sourceConflicts.length === 0 &&
    preservedFields.length === 0
  ) return null;

  return (
    <div className="rounded-2xl border border-border bg-card px-5 py-4 shadow-sm">
      <div className="mb-3 text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Chi tiết đồng bộ</div>
      <div className="grid gap-3 md:grid-cols-2">
        {sourceCoverage.length > 0 ? (
          <div className="rounded-xl border border-border bg-background/70 p-3 md:col-span-2">
            <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-foreground/70">
              Độ phủ nguồn
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {sourceCoverage.map((source) => (
                <div key={`${source.source}-${source.sourceUrl ?? source.message ?? 'source'}`} className="rounded-lg border border-border bg-card px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-foreground">{formatSourceLabel(source.source)}</span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.14em]',
                        source.status === 'ok' && 'bg-emerald-50 text-emerald-700',
                        source.status === 'skipped' && 'bg-slate-100 text-slate-600',
                        source.status === 'failed' && 'bg-rose-50 text-rose-700'
                      )}
                    >
                      {source.status}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
                    {source.matchedCount.toLocaleString('vi-VN')} khớp / {source.fetchedCount.toLocaleString('vi-VN')} đã lấy
                  </div>
                  {source.message ? <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground/80">{source.message}</div> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {changedGroups.map((group) => (
          <div key={group.label} className="rounded-xl border border-border bg-background/70 p-3">
            <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-foreground/70">
              Pack {group.label}
            </div>
            <div className="space-y-2">
              {group.rows.slice(0, 8).map((change) => (
                <div key={`${group.label}-${change.packCode}`} className="text-xs font-semibold leading-5 text-muted-foreground">
                  <span className="font-black text-foreground">{change.packCode}</span> - {change.name}
                  {change.changedFields.length > 0 ? (
                    <span className="ml-1 text-muted-foreground/80">
                      ({change.changedFields.map((field) => {
                        const fieldLabel = PACK_SYNC_FIELD_LABELS[field] ?? field;
                        const sourceLabel = formatSourceLabel(change.fieldSources?.[field]);
                        return `${fieldLabel}: ${sourceLabel}`;
                      }).join(', ')})
                    </span>
                  ) : null}
                  {change.sourceLabels && change.sourceLabels.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {change.sourceLabels.map((source) => (
                        <span key={`${change.packCode}-${source}`} className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">
                          {formatSourceLabel(source)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {group.rows.length > 8 ? (
                <div className="text-xs font-bold text-muted-foreground">+{group.rows.length - 8} mục khác</div>
              ) : null}
            </div>
          </div>
        ))}
        {result.failedFetches.length > 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-amber-900">
              Cảnh báo khi lấy dữ liệu Steam
            </div>
            <div className="space-y-2">
              {result.failedFetches.slice(0, 6).map((failure) => (
                <div key={failure.steamAppId} className="text-xs font-semibold leading-5 text-amber-900">
                  <span className="font-black">{failure.steamAppId}</span>: {failure.reason}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {preservedFields.length > 0 ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-emerald-900">
              Trường thủ công được giữ
            </div>
            <div className="space-y-2">
              {preservedFields.slice(0, 8).map((field, index) => (
                <div key={`${field.packCode}-${field.field}-${index}`} className="text-xs font-semibold leading-5 text-emerald-900">
                  <span className="font-black">{field.packCode}</span>: giữ {PACK_SYNC_FIELD_LABELS[field.field] ?? field.field} từ {field.reason === 'manual_row' ? 'dòng thủ công' : 'CSDL hiện có'} thay vì {formatSourceLabel(field.source)}.
                </div>
              ))}
              {preservedFields.length > 8 ? (
                <div className="text-xs font-bold text-emerald-900">+{preservedFields.length - 8} trường được giữ khác</div>
              ) : null}
            </div>
          </div>
        ) : null}
        {sourceConflicts.length > 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-amber-900">
              Xung đột nguồn
            </div>
            <div className="space-y-2">
              {sourceConflicts.slice(0, 8).map((conflict, index) => (
                <div key={`${conflict.source}-${conflict.packCode ?? conflict.title ?? index}-${index}`} className="text-xs font-semibold leading-5 text-amber-900">
                  <span className="font-black">{conflict.packCode ?? conflict.title ?? formatSourceLabel(conflict.source)}</span>: {conflict.reason}
                </div>
              ))}
              {sourceConflicts.length > 8 ? (
                <div className="text-xs font-bold text-amber-900">+{sourceConflicts.length - 8} xung đột khác</div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function toFormState(pack: SimsPackDto): PackFormState {
  return {
    packCode: pack.packCode,
    name: pack.name,
    packType: pack.packType,
    releaseDate: pack.releaseDate ?? '',
    steamAppId: pack.steamAppId ? String(pack.steamAppId) : '',
    headerImage: pack.headerImage ?? '',
    customStoreUrl: pack.customStoreUrl ?? '',
  };
}

function PackTypeBadge({ type }: { type: SimsPackType }) {
  return (
    <span className={cn('rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-[0.18em]', PACK_TYPE_CLASSES[type])}>
      {PACK_TYPE_LABELS[type]}
    </span>
  );
}

function StatsStrip({ packs }: { packs: SimsPackDto[] }) {
  const counts = useMemo(() => {
    const next = new Map<SimsPackType, number>();
    for (const type of PACK_TYPE_ORDER) next.set(type, 0);
    for (const pack of packs) next.set(pack.packType, (next.get(pack.packType) ?? 0) + 1);
    return next;
  }, [packs]);

  const visibleCounts = PACK_TYPE_ORDER.filter((type) => (counts.get(type) ?? 0) > 0);

  return (
    <section className="grid gap-3 md:grid-cols-[minmax(180px,0.7fr)_1.3fr]">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="text-xs font-black uppercase tracking-[0.22em] text-muted-foreground">Tổng số pack</div>
        <div className="mt-2 text-3xl font-black tracking-tight text-foreground">{packs.length.toLocaleString('vi-VN')}</div>
      </div>
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="text-xs font-black uppercase tracking-[0.22em] text-muted-foreground">Phân loại pack</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {visibleCounts.map((type) => (
            <span key={type} className={cn('rounded-full border px-3 py-1.5 text-xs font-black', PACK_TYPE_CLASSES[type])}>
              {(counts.get(type) ?? 0).toLocaleString('vi-VN')} {PACK_TYPE_LABELS[type]}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

function EditPackModal({
  pack,
  onClose,
  onSaved,
  onDeleted,
}: {
  pack: SimsPackDto | null;
  onClose: () => void;
  onSaved: (pack: SimsPackDto) => void;
  onDeleted: (pack: SimsPackDto) => void;
}) {
  return pack ? <EditPackModalForm key={pack.id} pack={pack} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} /> : null;
}

function EditPackModalForm({
  pack,
  onClose,
  onSaved,
  onDeleted,
}: {
  pack: SimsPackDto;
  onClose: () => void;
  onSaved: (pack: SimsPackDto) => void;
  onDeleted: (pack: SimsPackDto) => void;
}) {
  const [form, setForm] = useState<PackFormState>(() => toFormState(pack));
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateField = <TKey extends keyof PackFormState>(key: TKey, value: PackFormState[TKey]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleImageUpload = async (file: File) => {
    setIsUploading(true);
    setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch('/api/packs/upload-image', { method: 'POST', body });
      const payload = await response.json().catch(() => null) as { success: boolean; data?: { url: string }; error?: { message: string } } | null;
      if (!response.ok || !payload?.success || !payload.data?.url) {
        throw new Error(payload?.error?.message ?? `Tải lên thất bại (HTTP ${response.status})`);
      }
      updateField('headerImage', payload.data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tải ảnh lên thất bại.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(`/api/packs/${pack.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packCode: form.packCode,
          name: form.name,
          packType: form.packType,
          releaseDate: form.releaseDate || null,
          steamAppId: form.steamAppId ? Number(form.steamAppId) : null,
          headerImage: form.headerImage || null,
          customStoreUrl: form.customStoreUrl || null,
        }),
      });
      const payload = (await response.json().catch(() => null)) as PackUpdateApiResponse | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(extractApiError(payload, `Không cập nhật được pack (HTTP ${response.status}).`));
      }

      onSaved(payload.data);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không cập nhật được pack.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (isDeleting || isSaving) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }

    setIsDeleting(true);
    setError(null);

    try {
      const response = await fetch(`/api/packs/${pack.id}`, {
        method: 'DELETE',
      });
      const payload = (await response.json().catch(() => null)) as PackDeleteApiResponse | null;
      if (!response.ok || !payload?.success) {
        throw new Error(extractApiError(payload, `Không xóa được pack (HTTP ${response.status}).`));
      }

      onDeleted(pack);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không xóa được pack.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/45 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
      <form onSubmit={(event) => void handleSubmit(event)} className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border p-6">
          <div>
            <div className="text-xs font-black uppercase tracking-[0.22em] text-muted-foreground">Sửa pack</div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground">{pack.packCode}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border border-border p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground" aria-label="Đóng hộp thoại sửa">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-4 p-6 md:grid-cols-2">
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Mã pack</span>
            <input value={form.packCode} onChange={(event) => updateField('packCode', event.target.value)} className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30" required />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Loại pack</span>
            <select value={form.packType} onChange={(event) => updateField('packType', event.target.value as SimsPackType)} className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30">
              {PACK_TYPE_ORDER.map((type) => (
                <option key={type} value={type}>{PACK_TYPE_LABELS[type]}</option>
              ))}
            </select>
          </label>
          <label className="space-y-2 md:col-span-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Tên</span>
            <input value={form.name} onChange={(event) => updateField('name', event.target.value)} className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30" required />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Ngày phát hành</span>
            <input type="date" value={form.releaseDate} onChange={(event) => updateField('releaseDate', event.target.value)} className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30" />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Steam App ID</span>
            <input inputMode="numeric" value={form.steamAppId} onChange={(event) => updateField('steamAppId', event.target.value.replace(/[^0-9]/g, ''))} className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30" />
          </label>
          <div className="space-y-2 md:col-span-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Ảnh bìa</span>

            {/* Preview */}
            {form.headerImage && (
              <div className="relative aspect-[460/215] overflow-hidden rounded-xl border border-border bg-muted">
                <Image
                  src={form.headerImage}
                  alt="Xem trước ảnh bìa"
                  fill
                  sizes="(max-width: 768px) 100vw, 672px"
                  className="object-fill"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
                <button
                  type="button"
                  onClick={() => updateField('headerImage', '')}
                  className="absolute right-2 top-2 rounded-full border border-slate-900/10 bg-white/90 p-1.5 text-slate-800 shadow-sm backdrop-blur transition hover:bg-white"
                  aria-label="Gỡ ảnh"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Upload zone */}
            {!form.headerImage && (
              <label
                className={cn(
                  'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/50 px-4 py-6 text-center transition hover:border-ring hover:bg-muted',
                  isUploading && 'pointer-events-none opacity-60'
                )}
                onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('border-ring', 'bg-muted'); }}
                onDragLeave={(e) => { e.currentTarget.classList.remove('border-ring', 'bg-muted'); }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.currentTarget.classList.remove('border-ring', 'bg-muted');
                  const file = e.dataTransfer.files[0];
                  if (file?.type.startsWith('image/')) void handleImageUpload(file);
                }}
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImageUpload(file);
                    e.target.value = '';
                  }}
                />
                {isUploading ? (
                  <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
                ) : (
                  <Upload className="h-6 w-6 text-muted-foreground" />
                )}
                <span className="text-sm font-bold text-muted-foreground">
                  {isUploading ? 'Đang tải lên…' : 'Bấm hoặc kéo ảnh vào đây'}
                </span>
                <span className="text-[11px] font-semibold text-muted-foreground/60">JPEG, PNG, WebP, GIF, AVIF - tối đa 10 MB</span>
              </label>
            )}

            {/* URL fallback */}
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={form.headerImage}
                onChange={(event) => updateField('headerImage', event.target.value)}
                placeholder="Hoặc dán URL ảnh…"
                className="h-9 w-full rounded-lg border border-border bg-transparent px-3 text-xs font-bold text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-ring focus:ring-2 focus:ring-ring/20"
              />
            </div>
          </div>
          <label className="space-y-2 md:col-span-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">URL cửa hàng tùy chỉnh</span>
            <input
              value={form.customStoreUrl}
              onChange={(event) => updateField('customStoreUrl', event.target.value)}
              placeholder="https://store.steampowered.com/app/1222670/The_Sims_4/"
              className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30"
            />
            <p className="text-xs font-semibold text-muted-foreground">Ghi đè URL Steam tự tạo. Hữu ích cho pack miễn phí hoặc khuyến mãi có metadata Steam sai.</p>
          </label>
          {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700 md:col-span-2">{error}</div> : null}
        </div>

        <div className="flex flex-col gap-3 border-t border-border bg-muted p-5 sm:flex-row sm:items-center sm:justify-between">
          {deleteArmed ? (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs font-semibold leading-5 text-rose-700 sm:max-w-sm">
              Xác nhận sẽ xóa dòng danh mục cục bộ của {pack.packCode}. Lần đồng bộ sau có thể khôi phục metadata từ danh mục mã pack nếu mã này vẫn còn.
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={isDeleting || isSaving}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-5 py-2.5 text-sm font-black text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isDeleting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {deleteArmed ? 'Xác nhận xóa' : 'Xóa pack'}
          </button>
          <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-black text-foreground/70 hover:bg-muted">Hủy</button>
          <button type="submit" disabled={isSaving || isDeleting} className="min-h-11 rounded-xl bg-primary px-5 py-2.5 text-sm font-black text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60">
            {isSaving ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function PackCard({ pack, onEdit, priority = false }: { pack: SimsPackDto; onEdit: (pack: SimsPackDto) => void; priority?: boolean }) {
  const storeHref = pack.customStoreUrl || (pack.steamAppId ? `https://store.steampowered.com/app/${pack.steamAppId}` : null);
  const artworkCandidates = useMemo(
    () => [pack.headerImage, pack.capsuleImage].filter((value): value is string => Boolean(value)),
    [pack.capsuleImage, pack.headerImage]
  );
  const artworkKey = artworkCandidates.join('\0');
  const [artworkState, setArtworkState] = useState({ key: '', index: 0 });
  const artworkIndex = artworkState.key === artworkKey ? artworkState.index : 0;
  const artworkUrl = artworkCandidates[artworkIndex] ?? null;

  return (
    <article className="group overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-colors duration-200 hover:border-ring/30">
      <div className="relative aspect-[460/215] overflow-hidden bg-muted" style={{ borderTop: `4px solid ${pack.themeColor}` }}>
        {artworkUrl ? (
          <Image
            src={artworkUrl}
            alt={`Ảnh minh họa ${pack.name}`}
            fill
            priority={priority}
            unoptimized
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
            className="object-fill"
            onError={(event) => {
              if (artworkIndex + 1 < artworkCandidates.length) {
                setArtworkState((current) => {
                  const currentIndex = current.key === artworkKey ? current.index : 0;
                  return { key: artworkKey, index: currentIndex + 1 };
                });
              } else {
                event.currentTarget.style.display = 'none';
              }
            }}
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-black/18 via-transparent to-transparent" />
        <div className="absolute right-3 top-3 flex gap-2">
          {storeHref ? (
            <a
              href={storeHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-900/10 bg-white/90 text-slate-800 shadow-sm backdrop-blur transition hover:border-slate-900/20 hover:bg-white"
              aria-label={`Mở ${pack.name} trên Steam`}
              title={pack.customStoreUrl ? 'Mở liên kết cửa hàng tùy chỉnh' : 'Mở trang cửa hàng Steam'}
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => onEdit(pack)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-900/10 bg-white/90 text-slate-800 shadow-sm backdrop-blur transition hover:border-slate-900/20 hover:bg-white"
            aria-label={`Sửa ${pack.name}`}
            title="Sửa metadata và ảnh của pack"
          >
            <Edit3 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-primary/20 bg-primary px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-primary-foreground">{pack.packCode}</span>
          <PackTypeBadge type={pack.packType} />
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
            <CalendarDays className="h-3.5 w-3.5" />
            {formatDate(pack.releaseDate)}
          </span>
        </div>
        <div>
          <h2 className="text-lg font-black tracking-tight text-foreground">{pack.name}</h2>
          <p className="mt-2 line-clamp-2 min-h-[3rem] text-sm leading-6 text-muted-foreground">
            {pack.description || 'Metadata sẽ hiện ở đây sau lần đồng bộ bổ sung nguồn tiếp theo. Danh mục mã pack cục bộ vẫn giữ pack này để lọc và ánh xạ trong Không gian dịch.'}
          </p>
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3 text-xs font-semibold text-muted-foreground">
          <span>{pack.syncSource === 'manual' ? 'Sửa thủ công' : pack.syncSource.includes('ea_store') || pack.syncSource.includes('modders_reference') || pack.syncSource.includes('steam') ? 'Đã bổ sung nguồn' : 'Danh mục gốc'}</span>
          {storeHref ? (
            <a href={storeHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700">
              {pack.customStoreUrl ? 'Cửa hàng tùy chỉnh' : 'Cửa hàng'} <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : (
            <span>Không có liên kết cửa hàng</span>
          )}
        </div>
      </div>
    </article>
  );
}

export function PacksExplorer({
  initialPacks,
  initialAvailableTypes,
}: {
  initialPacks: SimsPackDto[];
  initialAvailableTypes: SimsPackType[];
}) {
  const [packs, setPacks] = useState(initialPacks);
  const [availableTypes, setAvailableTypes] = useState(initialAvailableTypes);
  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState<SimsPackType | 'all'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('releaseDate');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [editingPack, setEditingPack] = useState<SimsPackDto | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<PackSyncDetails | null>(null);
  const [syncPreviewReady, setSyncPreviewReady] = useState(false);

  const typeOptions = useMemo(() => {
    const seen = new Set<SimsPackType>(availableTypes.length > 0 ? availableTypes : packs.map((pack) => pack.packType));
    return PACK_TYPE_ORDER.filter((type) => seen.has(type));
  }, [availableTypes, packs]);

  const visiblePacks = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = packs.filter((pack) => {
      const matchesType = selectedType === 'all' || pack.packType === selectedType;
      const matchesQuery = !normalizedQuery || [pack.packCode, pack.name, pack.description ?? ''].some((value) => value.toLowerCase().includes(normalizedQuery));
      return matchesType && matchesQuery;
    });

    return filtered.sort((a, b) => {
      let result = 0;
      if (sortKey === 'name') result = a.name.localeCompare(b.name);
      if (sortKey === 'packCode') result = a.packCode.localeCompare(b.packCode, undefined, { numeric: true });
      if (sortKey === 'releaseDate') result = compareNullableDate(a.releaseDate, b.releaseDate);
      if (sortKey === 'packType') {
        result = comparePackType(a.packType, b.packType) || -compareNullableDate(a.releaseDate, b.releaseDate);
        return result;
      }
      return sortDirection === 'asc' ? result : -result;
    });
  }, [packs, query, selectedType, sortDirection, sortKey]);

  const reloadPacks = async () => {
    const params = new URLSearchParams({ sort: 'releaseDate', direction: 'desc' });
    const response = await fetch(`/api/packs?${params.toString()}`, { cache: 'no-store' });
    const payload = (await response.json().catch(() => null)) as PacksApiResponse | null;
    if (!response.ok || !payload?.success || !payload.data) {
      throw new Error(extractApiError(payload, `Không tải được danh sách pack (HTTP ${response.status}).`));
    }
    setPacks(payload.data.packs);
    setAvailableTypes(payload.data.availableTypes);
  };

  const handlePackSaved = (updatedPack: SimsPackDto) => {
    setPacks((current) => current.map((pack) => (pack.id === updatedPack.id ? updatedPack : pack)));
    setAvailableTypes((current) => [...new Set([...current, updatedPack.packType])]);
    setLastSyncResult(null);
    setSyncPreviewReady(false);
    setNotice({ tone: 'success', text: `Đã cập nhật ${updatedPack.packCode}.` });
  };

  const handlePackDeleted = (deletedPack: SimsPackDto) => {
    setPacks((current) => current.filter((pack) => pack.id !== deletedPack.id));
    setLastSyncResult(null);
    setSyncPreviewReady(false);
    setNotice({ tone: 'success', text: `Đã xóa ${deletedPack.packCode} khỏi danh mục.` });
  };

  const handleSync = async (mode: 'preview' | 'apply' = 'preview') => {
    if (isSyncing) return;
    const isPreview = mode === 'preview';
    setIsSyncing(true);
    setLastSyncResult(null);
    setNotice({
      tone: 'info',
      text: isPreview
        ? 'Đang xem trước đồng bộ pack đa nguồn từ danh mục mã pack, Steam, EA Store và Modders Reference…'
        : 'Đang áp dụng đồng bộ pack đa nguồn…',
    });

    try {
      const response = await fetch('/api/packs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dryRun: isPreview,
          previewOnly: isPreview,
          includeSteam: true,
          includeEaStore: true,
          includeModdersReference: true,
        }),
      });
      const payload = (await response.json().catch(() => null)) as SyncApiResponse | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(extractApiError(payload, `Đồng bộ pack thất bại (HTTP ${response.status}).`));
      }

      if (!isPreview) {
        await reloadPacks();
      }
      setLastSyncResult(payload.data);
      setSyncPreviewReady(isPreview);
      const updatedDetails = formatPackSyncChanges(payload.data.updatedPacks, 'Đã cập nhật');
      const insertedDetails = formatPackSyncChanges(payload.data.insertedPacks, 'Đã thêm');
      setNotice({
        tone: isPreview ? 'info' : 'success',
        text: [
          isPreview
            ? `Đã có bản xem trước: ${payload.data.insertedCount} sẽ thêm, ${payload.data.updatedCount} sẽ cập nhật, ${payload.data.unchangedCount} không đổi, ${payload.data.unmappedSteamDlc.length} DLC Steam chưa ánh xạ. Xem chi tiết rồi áp dụng nếu thay đổi hợp lý.`
            : `Đồng bộ pack hoàn tất: ${payload.data.insertedCount} đã thêm, ${payload.data.updatedCount} đã cập nhật, ${payload.data.unchangedCount} không đổi, ${payload.data.unmappedSteamDlc.length} DLC Steam chưa ánh xạ.`,
          updatedDetails,
          insertedDetails,
        ].filter(Boolean).join(' '),
      });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Đồng bộ pack thất bại.' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearAll = async () => {
    if (isClearing || isSyncing) return;
    setLastSyncResult(null);
    setSyncPreviewReady(false);
    const manualCount = packs.filter((pack) => pack.syncSource === 'manual').length;
    const syncedCount = Math.max(0, packs.length - manualCount);
    if (!clearArmed) {
      setClearArmed(true);
      setNotice({
        tone: 'error',
        text: `Bấm lại nút đặt lại pack đã đồng bộ để xóa ${syncedCount.toLocaleString('vi-VN')} dòng do đồng bộ quản lý. ${manualCount.toLocaleString('vi-VN')} dòng thủ công, gồm cả ảnh đã tải lên, sẽ được giữ lại.`,
      });
      return;
    }

    setIsClearing(true);
    setClearArmed(false);
    setNotice({ tone: 'info', text: 'Đang đặt lại danh mục pack do đồng bộ quản lý…' });

    try {
      const response = await fetch('/api/packs/all', { method: 'DELETE' });
      const payload = (await response.json().catch(() => null)) as PackDeleteApiResponse | null;
      if (!response.ok || !payload?.success) {
        throw new Error(extractApiError(payload, `Không xóa được danh sách pack (HTTP ${response.status}).`));
      }

      await reloadPacks();
      setNotice({
        tone: 'success',
        text: `Đã đặt lại ${payload.data?.deletedCount ?? 0} dòng pack do đồng bộ quản lý. Đã giữ ${payload.data?.preservedManualCount ?? 0} dòng thủ công, gồm cả ảnh đã tải lên. Chạy đồng bộ để nạp lại bách khoa pack.`,
      });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Không xóa được danh sách pack.' });
    } finally {
      setIsClearing(false);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setSelectedType('all');
    setSortKey('releaseDate');
    setSortDirection('desc');
    setClearArmed(false);
  };

  return (
    <div className="min-h-screen bg-background px-4 py-4 text-foreground md:px-6">
      <div className="mx-auto max-w-[1600px] space-y-5">
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="grid gap-0 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="p-6 md:p-8 lg:p-10">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-sky-700">
                <Sparkles className="h-4 w-4" />
                Bách khoa DLC Sims 4
              </div>
              <h1 className="mt-5 max-w-4xl text-3xl font-black tracking-tight text-foreground md:text-4xl">
                Mã pack, metadata phát hành và ảnh minh họa trong một danh mục.
              </h1>
              <p className="mt-5 max-w-3xl text-base leading-8 text-muted-foreground">
                Duyệt danh mục mã pack EA cục bộ, được bổ sung metadata từ Steam, EA Store và Modders Reference. Danh mục mã pack vẫn là nguồn định danh, nên bộ lọc trong Không gian dịch luôn ổn định kể cả khi metadata cửa hàng thay đổi.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleSync('preview')}
                  disabled={isSyncing || isClearing}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-black text-primary-foreground shadow-lg shadow-primary/20 transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw className={cn('h-4 w-4', isSyncing && 'animate-spin')} />
                  {isSyncing ? 'Đang kiểm tra…' : 'Xem trước đồng bộ'}
                </button>
                {syncPreviewReady ? (
                  <button
                    type="button"
                    onClick={() => void handleSync('apply')}
                    disabled={isSyncing || isClearing}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-black text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <RefreshCw className={cn('h-4 w-4', isSyncing && 'animate-spin')} />
                    Áp dụng đồng bộ đã xem trước
                  </button>
                ) : null}
                <Link
                  href="/packs/unmapped"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-5 py-3 text-sm font-black text-foreground/70 transition hover:border-border hover:bg-muted"
                >
                  <PackageOpen className="h-4 w-4" />
                  Xem DLC chưa ánh xạ
                </Link>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-5 py-3 text-sm font-black text-foreground/70 transition hover:border-border hover:bg-muted"
                >
                  <X className="h-4 w-4" />
                  Đặt lại chế độ xem
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  disabled={isSyncing || isClearing || packs.length === 0}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-black text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isClearing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  {clearArmed ? 'Xác nhận đặt lại' : 'Đặt lại pack đã đồng bộ'}
                </button>
              </div>
            </div>
            <div className="border-t border-sidebar-foreground/15 bg-sidebar p-6 text-sidebar-foreground lg:border-l lg:border-t-0 lg:p-10">
              <div className="grid h-full content-center gap-4 sm:grid-cols-3 lg:grid-cols-1">
                <div className="rounded-2xl border border-sidebar-foreground/25 bg-white/10 p-5 shadow-sm shadow-black/10">
                  <div className="text-3xl font-black">{packs.length.toLocaleString('vi-VN')}</div>
                  <div className="mt-1 text-xs font-bold uppercase tracking-[0.2em] text-sidebar-foreground/78">Pack đã biết</div>
                </div>
                <div className="rounded-2xl border border-sidebar-foreground/25 bg-white/10 p-5 shadow-sm shadow-black/10">
                  <div className="text-3xl font-black">{typeOptions.length.toLocaleString('vi-VN')}</div>
                  <div className="mt-1 text-xs font-bold uppercase tracking-[0.2em] text-sidebar-foreground/78">Loại pack</div>
                </div>
                <div className="rounded-2xl border border-sidebar-foreground/25 bg-white/10 p-5 shadow-sm shadow-black/10">
                  <div className="text-3xl font-black">{packs.filter((pack) => pack.syncSource.includes('steam') || pack.syncSource.includes('ea_store') || pack.syncSource.includes('modders_reference')).length.toLocaleString('vi-VN')}</div>
                  <div className="mt-1 text-xs font-bold uppercase tracking-[0.2em] text-sidebar-foreground/78">Đã bổ sung nguồn</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <StatsStrip packs={packs} />

        {notice ? (
          <div
            className={cn(
              'rounded-2xl border px-5 py-4 text-sm font-semibold shadow-sm',
              notice.tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
              notice.tone === 'error' && 'border-rose-200 bg-rose-50 text-rose-800',
              notice.tone === 'info' && 'border-sky-200 bg-sky-50 text-sky-800'
            )}
          >
            {notice.text}
          </div>
        ) : null}

        <PackSyncDetailPanel result={lastSyncResult} />

        <section className="sticky top-4 z-10 rounded-[1.5rem] border border-border bg-card/90 p-4 shadow-lg shadow-zinc-950/5 backdrop-blur">
          <div className="grid gap-3 lg:grid-cols-[1fr_auto_auto]">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Tìm tên pack, mã hoặc mô tả…"
                className="h-12 w-full rounded-xl border border-border bg-card pl-12 pr-4 text-sm font-semibold text-foreground outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/30"
              />
            </label>
            <select
              value={sortKey}
              onChange={(event) => setSortKey(event.target.value as SortKey)}
              className="h-12 rounded-xl border border-border bg-card px-4 text-sm font-bold text-foreground/70 outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/30"
            >
              <option value="releaseDate">Sắp theo ngày phát hành</option>
              <option value="packType">Nhóm theo loại pack</option>
              <option value="name">Sắp theo tên</option>
              <option value="packCode">Sắp theo mã pack</option>
            </select>
            <select
              value={sortDirection}
              onChange={(event) => setSortDirection(event.target.value as SortDirection)}
              disabled={sortKey === 'packType'}
              className="h-12 rounded-xl border border-border bg-card px-4 text-sm font-bold text-foreground/70 outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/30 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
            >
              <option value="desc">Giảm dần</option>
              <option value="asc">Tăng dần</option>
            </select>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedType('all')}
              className={cn(
                'min-h-11 rounded-full border px-4 py-2 text-xs font-black uppercase tracking-[0.16em] transition',
                selectedType === 'all' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:border-border'
              )}
            >
              Tất cả
            </button>
            {typeOptions.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setSelectedType(type)}
                className={cn(
                  'min-h-11 rounded-full border px-4 py-2 text-xs font-black uppercase tracking-[0.16em] transition',
                  selectedType === type ? PACK_TYPE_CLASSES[type] : 'border-border bg-card text-muted-foreground hover:border-border'
                )}
              >
                {PACK_TYPE_LABELS[type]}
              </button>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-between gap-3 text-sm font-bold text-muted-foreground">
          <span>Đang hiện {visiblePacks.length.toLocaleString('vi-VN')} / {packs.length.toLocaleString('vi-VN')} pack</span>
          <span>{selectedType === 'all' ? 'Mọi loại pack' : PACK_TYPE_LABELS[selectedType]}</span>
        </div>

        {visiblePacks.length === 0 ? (
          <section className="rounded-2xl border border-dashed border-border bg-card p-10 text-center shadow-sm">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <PackageOpen className="h-8 w-8" />
            </div>
            <h2 className="mt-5 text-2xl font-black tracking-tight text-foreground">Không có pack nào khớp bộ lọc</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
              Xóa tìm kiếm và bộ lọc loại pack, hoặc chạy đồng bộ metadata nếu danh mục chưa có dữ liệu.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <button type="button" onClick={resetFilters} className="min-h-11 rounded-xl border border-border bg-card px-5 py-3 text-sm font-black text-foreground/70 hover:bg-muted">
                Xóa bộ lọc
              </button>
              <button type="button" onClick={() => void handleSync('preview')} className="min-h-11 rounded-xl bg-primary px-5 py-3 text-sm font-black text-primary-foreground hover:bg-primary/90">
                Xem trước đồng bộ
              </button>
            </div>
          </section>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visiblePacks.map((pack, index) => (
              <PackCard key={pack.id} pack={pack} onEdit={setEditingPack} priority={index < 3} />
            ))}
          </div>
        )}
      </div>
      <EditPackModal pack={editingPack} onClose={() => setEditingPack(null)} onSaved={handlePackSaved} onDeleted={handlePackDeleted} />
    </div>
  );
}
