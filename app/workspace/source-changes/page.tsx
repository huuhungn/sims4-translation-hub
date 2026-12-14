'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, FileDiff, Loader2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getPackDisplayName } from '@/lib/sims-reference';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import type { ResolvedWorkspaceScope } from '@/types';
import { diffWords } from '@/components/workspace/source-diff';

// Rows whose English source changed after the Vietnamese was saved: the API's sourceState=changed filter.
type ChangedRow = {
  id: string;
  translationId: number | null;
  instanceId: string;
  stringKey: string | null;
  dlcTag: string;
  sourceScopeKind: string;
  sourceScopeKey: string;
  displayStatus: string;
  translatedText: string;
  vietnameseText: string;
  sourceText: string;
  previousSourceText: string | null;
  sourceChangeSummary?: { previousText: string | null; currentText: string };
};

type ListResponse = {
  success: boolean;
  data?: ChangedRow[];
  filteredTotal?: number;
  total?: number;
  totalPages?: number;
  resolvedScope?: ResolvedWorkspaceScope;
  error?: { message?: string };
};

type OptionsResponse = {
  success: boolean;
  data?: {
    defaults: { resolvedScope: ResolvedWorkspaceScope };
    filesByProject: Record<string, Array<{ sourceScopeKey: string; title: string }>>;
  };
  error?: { message?: string };
};

type StatusScope = 'approved' | 'all';

const PAGE_SIZE = 25;

const controlClassName =
  'h-10 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const buttonClassName =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const statusLabels: Record<string, string> = {
  approved: 'Đã duyệt',
  needs_review: 'Cần soát',
  ai_suggested: 'AI gợi ý',
  draft: 'Nháp',
  rejected: 'Từ chối',
  not_translated: 'Chưa dịch',
};

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(`Máy chủ trả về dữ liệu không đọc được (HTTP ${response.status}).`);
  }
}

function SourceDiff({ previous, current }: { previous: string | null; current: string }) {
  const parts = useMemo(() => (previous === null ? [] : diffWords(previous, current)), [previous, current]);
  if (previous === null || previous === current) {
    return (
      <p className="text-sm text-foreground">
        {current}
        <span className="mt-1 block text-xs text-muted-foreground">Không lưu bản tiếng Anh lúc duyệt, chỉ có bản hiện tại.</span>
      </p>
    );
  }
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground" lang="en">
      {parts.map((part, index) =>
        part.kind === 'same' ? (
          <span key={index}>{part.text}</span>
        ) : part.kind === 'removed' ? (
          <del key={index} className="rounded bg-rose-100 px-0.5 text-rose-800 line-through decoration-rose-500/70">
            <span className="sr-only">cũ: </span>
            {part.text}
          </del>
        ) : (
          <ins key={index} className="rounded bg-emerald-100 px-0.5 font-semibold text-emerald-800 no-underline">
            <span className="sr-only">mới: </span>
            {part.text}
          </ins>
        )
      )}
    </p>
  );
}

export default function SourceChangesPage() {
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense fallback={null}>
      <SourceChangesContent />
    </Suspense>
  );
}

function SourceChangesContent() {
  const [scope, setScope] = useState<ResolvedWorkspaceScope | null>(null);
  const [packs, setPacks] = useState<Array<{ key: string; label: string }>>([]);
  // Filters and page live in the URL so a filtered view can be reloaded, shared and returned to with Back.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const pack = searchParams.get('pack') ?? '';
  const statusScope: StatusScope = searchParams.get('status') === 'all' ? 'all' : 'approved';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const updateQuery = useCallback(
    (changes: { pack?: string; status?: StatusScope; page?: number }) => {
      const next = new URLSearchParams(searchParams.toString());
      const apply = (key: string, value: string | undefined, defaultValue: string) => {
        if (value === undefined) return;
        if (value === defaultValue) next.delete(key);
        else next.set(key, value);
      };
      apply('pack', changes.pack, '');
      apply('status', changes.status, 'approved');
      apply('page', changes.page === undefined ? undefined : String(changes.page), '1');
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [result, setResult] = useState<{ key: string; rows: ChangedRow[]; total: number; totalPages: number } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const requestUrl = useMemo(() => {
    if (!scope) return null;
    const params = new URLSearchParams({
      projectId: scope.projectId,
      fileId: scope.fileId,
      sourceState: 'changed',
      page: String(page),
      pageSize: String(PAGE_SIZE),
      limit: String(PAGE_SIZE),
    });
    if (statusScope === 'approved') params.set('status', 'approved');
    if (pack) params.set('packs', pack);
    return `/api/workspace/strings?${params.toString()}`;
  }, [scope, page, pack, statusScope]);
  // The reload token makes "Thử lại" a new request even when the URL is unchanged.
  const requestKey = requestUrl ? `${requestUrl}#${reloadToken}` : null;
  const loading =
    (!scope && !optionsError) || (requestKey !== null && result?.key !== requestKey && failure?.key !== requestKey);
  const error = optionsError ?? (failure && failure.key === requestKey ? failure.message : null);
  const rows = result?.rows ?? [];
  const total = result?.total ?? 0;
  const totalPages = result?.totalPages ?? 1;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/workspace/options', { cache: 'no-store' });
        const payload = await readJson<OptionsResponse>(response);
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được danh sách pack.');
        }
        if (cancelled) return;
        const defaults = payload.data.defaults.resolvedScope;
        setOptionsError(null);
        setScope(defaults);
        setPacks(
          (payload.data.filesByProject[defaults.projectId] ?? []).map((file) => ({
            key: file.sourceScopeKey,
            label: getPackDisplayName(file.sourceScopeKey) || file.title || file.sourceScopeKey,
          }))
        );
      } catch (loadError) {
        if (cancelled) return;
        setOptionsError(loadError instanceof Error ? loadError.message : 'Không tải được danh sách pack.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    if (!requestUrl || !requestKey) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(requestUrl, { cache: 'no-store', signal: controller.signal });
        const payload = await readJson<ListResponse>(response);
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được các dòng có bản tiếng Anh thay đổi.');
        }
        setResult({
          key: requestKey,
          rows: payload.data,
          total: payload.filteredTotal ?? payload.total ?? payload.data.length,
          totalPages: Math.max(1, payload.totalPages ?? 1),
        });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setFailure({ key: requestKey, message: loadError instanceof Error ? loadError.message : 'Không tải được dữ liệu.' });
      }
    })();
    return () => controller.abort();
  }, [requestUrl, requestKey]);

  const retry = useCallback(() => {
    setOptionsError(null);
    setReloadToken((token) => token + 1);
  }, []);

  // A stale or hand-edited ?page= past the end lands on the last page instead of an empty list.
  const lastPage = result && result.key === requestKey ? result.totalPages : null;
  useEffect(() => {
    if (lastPage !== null && page > lastPage) updateQuery({ page: lastPage });
  }, [lastPage, page, updateQuery]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-8" lang="vi">
      <header className="flex flex-col gap-3">
        <Link
          href="/workspace"
          className="inline-flex w-fit items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Không gian dịch
        </Link>
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-border bg-secondary text-primary">
            <FileDiff className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Bản tiếng Anh đã đổi</h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Những dòng mà bản tiếng Anh thay đổi sau khi bản dịch được lưu. So phần gạch đỏ (cũ) với phần tô xanh
              (mới), rồi mở dòng trong Không gian dịch nếu bản dịch cần sửa.
            </p>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
          Pack
          <select
            className={controlClassName}
            value={pack}
            onChange={(event) => {
              updateQuery({ pack: event.target.value, page: 1 });
            }}
          >
            <option value="">Tất cả pack</option>
            {packs.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
          Trạng thái bản dịch
          <select
            className={controlClassName}
            value={statusScope}
            onChange={(event) => {
              updateQuery({ status: event.target.value as StatusScope, page: 1 });
            }}
          >
            <option value="approved">Chỉ dòng đã duyệt</option>
            <option value="all">Mọi trạng thái (cả dòng chưa dịch)</option>
          </select>
        </label>
        <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
          {loading ? 'Đang tải…' : error ? '' : `${total.toLocaleString('vi-VN')} dòng`}
        </p>
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm text-rose-800">{error}</p>
          <button type="button" onClick={retry} className={buttonClassName}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Thử lại
          </button>
        </div>
      ) : loading && rows.length === 0 ? (
        <ul className="flex flex-col gap-3" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <li key={key} className="h-36 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </ul>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <p className="text-base font-semibold text-foreground">Không có dòng nào cần so lại</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {statusScope === 'approved'
              ? 'Mọi dòng đã duyệt đều khớp bản tiếng Anh hiện tại. Chọn “Mọi trạng thái” để xem cả dòng chưa duyệt.'
              : 'Không dòng nào có bản tiếng Anh thay đổi sau lần lưu bản dịch.'}
          </p>
        </div>
      ) : (
        <ul className={cn('flex flex-col gap-3 transition-opacity', loading && 'opacity-60')} aria-busy={loading}>
          {rows.map((row) => {
            const previous = row.sourceChangeSummary?.previousText ?? row.previousSourceText;
            const current = row.sourceChangeSummary?.currentText ?? row.sourceText;
            const translation = row.translatedText || row.vietnameseText;
            const packLabel = getPackDisplayName(row.dlcTag) || row.dlcTag;
            return (
              <li key={row.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-muted-foreground">{row.stringKey || row.instanceId}</span>
                  <span className="rounded-full border border-border bg-secondary px-2 py-0.5 font-semibold text-foreground/75">
                    {packLabel}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-semibold',
                      row.displayStatus === 'approved'
                        ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-700'
                        : 'border-amber-400/45 bg-amber-500/15 text-amber-800'
                    )}
                  >
                    {statusLabels[row.displayStatus] ?? row.displayStatus}
                  </span>
                  <Link
                    href={buildWorkspaceFocusHref({
                      translationId: row.translationId,
                      instanceId: row.instanceId,
                      pack: row.dlcTag,
                      sourceScopeKind: row.sourceScopeKind,
                      sourceScopeKey: row.sourceScopeKey,
                      projectId: scope?.projectId,
                      fileId: scope?.fileId,
                    })}
                    className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 font-semibold text-primary transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Mở trong Không gian dịch
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
                <dl className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl bg-background p-3">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Tiếng Anh: cũ → mới</dt>
                    <dd className="mt-1.5">
                      <SourceDiff previous={previous} current={current} />
                    </dd>
                  </div>
                  <div className="rounded-xl bg-background p-3">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Bản dịch hiện tại</dt>
                    <dd className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                      {translation || <span className="text-muted-foreground">Chưa có bản dịch</span>}
                    </dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}

      {!error && totalPages > 1 ? (
        <nav aria-label="Phân trang" className="flex items-center justify-center gap-3">
          <button type="button" className={buttonClassName} disabled={page <= 1 || loading} onClick={() => updateQuery({ page: page - 1 })}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Trước
          </button>
          <span className="text-sm tabular-nums text-muted-foreground">
            Trang {page}/{totalPages}
          </span>
          <button
            type="button"
            className={buttonClassName}
            disabled={page >= totalPages || loading}
            onClick={() => updateQuery({ page: page + 1 })}
          >
            Tiếp
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-label="Đang tải…" /> : null}
        </nav>
      ) : null}
    </div>
  );
}
