'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BrainCircuit, Cpu, Database, Loader2, Search, Trash2, X } from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminBulkActionBar } from '@/components/admin/AdminBulkActionBar';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminLoadFailedState } from '@/components/admin/AdminLoadFailedState';
import { AdminTableShell } from '@/components/admin/AdminTableShell';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { getRequestErrorMessage, readJson } from '@/lib/api-response';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { cn } from '@/lib/utils';

type MemoryRow = {
  id: number;
  translationId: number;
  englishText: string;
  vietnameseText: string;
  projectId: string | null;
  fileId: string | null;
  projectKind: 'vanilla' | 'mod';
  dlcTag: string | null;
  sourceScopeKind: 'pack' | 'mod_file';
  sourceScopeKey: string;
  sourceLabel: string | null;
  updatedAt: string;
  projectName: string | null;
};

type MemoryResponse = {
  success: boolean;
  data?: MemoryRow[];
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
  error?: { message?: string };
};

type BulkDeleteResponse = {
  success: boolean;
  data?: {
    deletedIds: number[];
    deletedCount: number;
    scopePrefix?: string;
  };
  error?: { message?: string };
};

type ProjectResponse = {
  success: boolean;
  data?: Array<{ id: string; name: string; kind: 'vanilla' | 'mod' }>;
};

type ConfirmState =
  | { mode: 'ids'; ids: number[]; label: string }
  | { mode: 'testScope'; prefix: 'E2E_'; count: number; label: string };

export default function MemoryPage() {
  const [rows, setRows] = useState<MemoryRow[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string; kind: 'vanilla' | 'mod' }>>([]);
  const [query, setQuery] = useState('');
  const [projectKind, setProjectKind] = useState<'all' | 'vanilla' | 'mod'>('all');
  const [projectId, setProjectId] = useState('');
  const [scopePrefix, setScopePrefix] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [e2eMemoryCount, setE2eMemoryCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [deletingIds, setDeletingIds] = useState<number[]>([]);
  const [deletingTestScope, setDeletingTestScope] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const filteredProjectOptions = useMemo(
    () => projects.filter((project) => projectKind === 'all' || project.kind === projectKind),
    [projectKind, projects]
  );

  useEffect(() => {
    let cancelled = false;

    const loadProjects = async () => {
      const response = await fetch('/api/projects?includeArchived=false', { cache: 'no-store' });
      const payload = await readJson<ProjectResponse>(response);
      if (!cancelled && payload.success) {
        setProjects(payload.data ?? []);
      }
    };

    // The project filter is optional: without it the table still loads and reports its own failure.
    loadProjects().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const loadE2eMemoryCount = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        page: '1',
        pageSize: '1',
        scopePrefix: 'E2E_',
      });
      const response = await fetch(`/api/memory?${params.toString()}`, { cache: 'no-store' });
      const payload = await readJson<MemoryResponse>(response);
      if (response.ok && payload.success) {
        setE2eMemoryCount(payload.total ?? 0);
      }
    } catch {
      // Cleanup count is advisory; the table itself remains the source of truth.
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadE2eMemoryCount();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadE2eMemoryCount]);

  useEffect(() => {
    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      setMessage(null);

      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: '50',
        });
        if (query.trim()) params.set('q', query.trim());
        if (projectKind !== 'all') params.set('projectKind', projectKind);
        if (projectId) params.set('projectId', projectId);
        if (scopePrefix) params.set('scopePrefix', scopePrefix);

        const response = await fetch(`/api/memory?${params.toString()}`, { cache: 'no-store' });
        const payload = await readJson<MemoryResponse>(response);
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được bộ nhớ ngữ nghĩa.');
        }

        if (!cancelled) {
          setLoadFailed(false);
          setRows(payload.data);
          setTotal(payload.total ?? 0);
          setTotalPages(Math.max(payload.totalPages ?? 1, 1));
          setSelectedIds((current) => current.filter((id) => payload.data?.some((row) => row.id === id)));
        }
      } catch (error) {
        if (!cancelled) {
          setLoadFailed(true);
          setRows([]);
          setTotal(0);
          setTotalPages(1);
          setMessage({
            type: 'error',
            text: getRequestErrorMessage(error, 'Không tải được bộ nhớ ngữ nghĩa.'),
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [page, projectId, projectKind, query, reloadToken, scopePrefix]);

  const allVisibleSelected = rows.length > 0 && rows.every((row) => selectedIds.includes(row.id));

  const deleteMemoryIds = async (ids: number[]) => {
    if (ids.length === 0) return;

    setDeletingIds(ids);
    setMessage(null);

    try {
      const isSingle = ids.length === 1;
      const response = await fetch(isSingle ? `/api/workspace/memory/${ids[0]}` : '/api/memory/bulk', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: isSingle ? undefined : JSON.stringify({ memoryIds: ids }),
      });

      const payload = await readJson<BulkDeleteResponse>(response);
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Không xóa được bộ nhớ vector.');
      }

      setRows((current) => current.filter((row) => !ids.includes(row.id)));
      setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
      setTotal((current) => Math.max(0, current - ids.length));
      void loadE2eMemoryCount();
      setMessage({
        type: 'success',
        text: `Đã xóa ${ids.length} bản ghi bộ nhớ vector.`,
      });
      setConfirmState(null);
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không xóa được bộ nhớ vector.'),
      });
    } finally {
      setDeletingIds([]);
    }
  };

  const deleteE2eTestMemory = async () => {
    setDeletingTestScope(true);
    setMessage(null);

    try {
      const response = await fetch('/api/memory/bulk', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify({
          testScopePrefix: 'E2E_',
          confirmation: 'DELETE_E2E_MEMORY',
        }),
      });

      const payload = await readJson<BulkDeleteResponse>(response);
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Không xóa được bộ nhớ kiểm thử E2E.');
      }

      const deletedIds = payload.data?.deletedIds ?? [];
      setRows((current) => current.filter((row) => !deletedIds.includes(row.id)));
      setSelectedIds((current) => current.filter((id) => !deletedIds.includes(id)));
      setTotal((current) => Math.max(0, current - deletedIds.length));
      setE2eMemoryCount(0);
      setConfirmState(null);
      setMessage({
        type: 'success',
        text: `Đã xóa ${Number(payload.data?.deletedCount ?? 0).toLocaleString('vi-VN')} bản ghi bộ nhớ kiểm thử E2E.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không xóa được bộ nhớ kiểm thử E2E.'),
      });
    } finally {
      setDeletingTestScope(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-4 text-foreground md:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <AdminToolbar
          eyebrow="Bộ nhớ"
          title="Quản lý bộ nhớ vector chung"
          description="Xem bộ nhớ dịch ngữ nghĩa đã duyệt. Phần này tách biệt với chỉ mục vector của từ điển dùng để truy xuất tham khảo bản tiếng Anh."
          searchSlot={
            <label className="flex min-w-[320px] items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground/70 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="Tìm bản tiếng Anh hoặc tiếng Việt…"
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>
          }
          actionsSlot={
            <>
              <select
                aria-label="Lọc theo phạm vi"
                value={projectKind}
                onChange={(event) => {
                  setProjectKind(event.target.value as typeof projectKind);
                  setProjectId('');
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground"
              >
                <option value="all">Tất cả phạm vi</option>
                <option value="vanilla">Game gốc</option>
                <option value="mod">Mod</option>
              </select>
              <select
                aria-label="Lọc theo dự án"
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setPage(1);
                }}
                className="min-h-12 w-[220px] rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground"
              >
                <option value="">Tất cả dự án</option>
                {filteredProjectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <label className="flex min-h-12 min-w-[220px] items-center gap-2 rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground/70 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring">
                <input
                  value={scopePrefix}
                  onChange={(event) => {
                    setScopePrefix(event.target.value);
                    setPage(1);
                  }}
                  aria-label="Lọc bộ nhớ ngữ nghĩa theo tiền tố dự án hoặc phạm vi"
                  placeholder="Tiền tố phạm vi, ví dụ E2E_"
                  className="w-full bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground"
                />
              </label>
            </>
          }
        />

        <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground md:grid-cols-3">
          <div className="flex gap-3">
            <BrainCircuit className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
            <div>
              <div className="font-bold text-foreground">Bộ nhớ ngữ nghĩa đã duyệt</div>
              <p className="mt-1 leading-6">Các dòng ở đây lấy từ bản dịch đã duyệt, giúp AI dùng lại cách diễn đạt tiếng Việt đáng tin cậy.</p>
            </div>
          </div>
          <div className="flex gap-3">
            <Database className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
            <div>
              <div className="font-bold text-foreground">Vector từ điển nằm ở chỗ khác</div>
              <p className="mt-1 leading-6">Các dòng nguồn của từ điển và độ phủ embedding được quản lý trong cài đặt Prompt, không phải ở trang này.</p>
            </div>
          </div>
          <div className="flex gap-3">
            <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
            <div>
              <div className="font-bold text-foreground">Cấu hình embedding đang dùng</div>
              <p className="mt-1 leading-6">
                Mô hình đặt trong OLLAMA_EMBED_MODEL, {EMBEDDING_VECTOR_DIMENSIONS.toLocaleString('vi-VN')} chiều. Chẩn đoán phiên bản và độ phủ nằm trong cài đặt Prompt.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-800">Dọn bộ nhớ kiểm thử</div>
              <div className="mt-1 text-sm font-bold text-foreground">
                {e2eMemoryCount.toLocaleString('vi-VN')} bản ghi bộ nhớ ngữ nghĩa E2E
              </div>
              <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                Chỉ dùng cho dữ liệu mẫu cục bộ. Thao tác này gỡ các bản ghi bộ nhớ ngữ nghĩa có dự án hoặc phạm vi bắt đầu bằng E2E_, không xóa vector từ điển hay bản dịch gốc.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setScopePrefix('E2E_');
                  setPage(1);
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs font-black uppercase tracking-[0.12em] text-amber-800 hover:bg-amber-500/15"
              >
                Xem E2E
              </button>
              {scopePrefix ? (
                <button
                  type="button"
                  onClick={() => {
                    setScopePrefix('');
                    setPage(1);
                  }}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border bg-secondary px-3 py-2.5 text-xs font-black uppercase tracking-[0.12em] text-foreground/70 hover:bg-muted"
                >
                  Bỏ lọc phạm vi
                </button>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  setConfirmState({
                    mode: 'testScope',
                    prefix: 'E2E_',
                    count: e2eMemoryCount,
                    label: `${e2eMemoryCount.toLocaleString('vi-VN')} bản ghi bộ nhớ ngữ nghĩa E2E`,
                  })
                }
                disabled={deletingTestScope || e2eMemoryCount === 0}
                title={e2eMemoryCount === 0 ? 'Không có bản ghi bộ nhớ ngữ nghĩa E2E nào để xóa.' : 'Xóa bộ nhớ ngữ nghĩa kiểm thử E2E sau khi xác nhận.'}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2.5 text-xs font-black uppercase tracking-[0.12em] text-rose-700 hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingTestScope ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Xóa E2E
              </button>
            </div>
          </div>
        </div>

        <p className="sr-only" role="status">{message?.text}</p>
        {message ? (
          <div
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                : 'border-rose-500/25 bg-rose-500/10 text-rose-700'
            )}
          >
            {message.text}
          </div>
        ) : null}

        <WorkspaceConfirmDialog
          isOpen={Boolean(confirmState)}
          title={confirmState?.mode === 'testScope' ? 'Xóa bộ nhớ kiểm thử E2E?' : 'Xóa bộ nhớ vector?'}
          description={
            confirmState?.mode === 'testScope'
              ? `Thao tác này xóa vĩnh viễn ${confirmState.count.toLocaleString('vi-VN')} bản ghi bộ nhớ ngữ nghĩa có dự án hoặc phạm vi bắt đầu bằng ${confirmState.prefix}. Vector từ điển và bản dịch gốc không bị xóa.`
              : `Thao tác này xóa vĩnh viễn ${confirmState?.label ?? 'các bản ghi bộ nhớ vector đã chọn'}.`
          }
          confirmLabel={confirmState?.mode === 'testScope' ? 'Xóa bộ nhớ E2E' : 'Xóa bộ nhớ'}
          confirming={deletingIds.length > 0 || deletingTestScope}
          error={message?.type === 'error' ? message.text : null}
          tone="danger"
          onCancel={() => {
            if (deletingIds.length === 0 && !deletingTestScope) setConfirmState(null);
          }}
          onConfirm={() => {
            if (confirmState?.mode === 'testScope') {
              void deleteE2eTestMemory();
              return;
            }
            void deleteMemoryIds(confirmState?.mode === 'ids' ? confirmState.ids : []);
          }}
        />

        <AppErrorBoundary
          title="Lỗi khi tải trang quản lý bộ nhớ"
          description="Phần quản lý bộ nhớ gặp lỗi hiển thị. Phần còn lại của ứng dụng vẫn dùng được."
        >
          <AdminTableShell
            title="Bảng bộ nhớ ngữ nghĩa"
            subtitle="Chỉ hiện bộ nhớ dịch đã duyệt. Vector nguồn của từ điển được quản lý riêng."
            countLabel="dòng"
            countValue={total}
            loading={loading}
            empty={!loading && rows.length === 0}
            emptyState={
              loadFailed ? (
                <AdminLoadFailedState
                  title="Không tải được bộ nhớ ngữ nghĩa"
                  onRetry={() => setReloadToken((current) => current + 1)}
                />
              ) : (
                <AdminEmptyState
                  icon={<BrainCircuit className="h-10 w-10" />}
                  title="Không tìm thấy bộ nhớ vector"
                  description="Không có bản ghi bộ nhớ ngữ nghĩa nào khớp bộ lọc hiện tại."
                />
              )
            }
            footer={
              <div className="flex items-center justify-between border-t border-border px-5 py-4 text-sm text-muted-foreground">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1}
                  className="min-h-10 rounded-lg border border-border px-3 py-2 disabled:opacity-40"
                >
                  Trước
                </button>
                <span>
                  Trang {page} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page >= totalPages}
                  className="min-h-10 rounded-lg border border-border px-3 py-2 disabled:opacity-40"
                >
                  Tiếp
                </button>
              </div>
            }
          >
            <div className="p-5">
              {selectedIds.length > 0 ? (
                <AdminBulkActionBar count={selectedIds.length}>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-2.5 text-sm font-semibold text-foreground/70"
                  >
                    <X className="h-4 w-4" />
                    Bỏ chọn
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        mode: 'ids',
                        ids: selectedIds,
                        label: `${selectedIds.length} bản ghi bộ nhớ vector đã chọn`,
                      })
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2.5 text-sm font-semibold text-rose-700"
                  >
                    <Trash2 className="h-4 w-4" />
                    Xóa mục đã chọn
                  </button>
                </AdminBulkActionBar>
              ) : null}

              <div className="overflow-x-auto">
                <table className="min-w-[760px] w-full divide-y divide-border text-sm">
                  <thead className="bg-card text-left text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label="Chọn tất cả dòng đang hiển thị"
                          checked={allVisibleSelected}
                          onChange={() =>
                            setSelectedIds((current) =>
                              allVisibleSelected ? current.filter((id) => !rows.some((row) => row.id === id)) : [...new Set([...current, ...rows.map((row) => row.id)])]
                            )
                          }
                          className="h-4 w-4 rounded border-border bg-secondary text-blue-700"
                        />
                      </th>
                      <th className="px-4 py-3">Tiếng Anh</th>
                      <th className="px-4 py-3">Tiếng Việt</th>
                      <th className="px-4 py-3">Phạm vi</th>
                      <th className="px-4 py-3">Cập nhật</th>
                      <th className="px-4 py-3">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((row) => (
                      <tr key={row.id} className="bg-secondary/40 align-top">
                        <td className="px-4 py-4">
                          <input
                            type="checkbox"
                            aria-label={`Chọn dòng: ${row.englishText}`}
                            checked={selectedIds.includes(row.id)}
                            onChange={() =>
                              setSelectedIds((current) =>
                                current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]
                              )
                            }
                            className="h-4 w-4 rounded border-border bg-secondary text-blue-700"
                          />
                        </td>
                        <td className="max-w-[340px] px-4 py-4 text-foreground">
                          <div className="line-clamp-3">{row.englishText}</div>
                        </td>
                        <td className="max-w-[340px] px-4 py-4 text-blue-700">
                          <div className="line-clamp-3">{row.vietnameseText}</div>
                        </td>
                        <td className="px-4 py-4 text-xs text-muted-foreground">
                          <div>{row.projectName ?? row.projectKind}</div>
                          <div className="mt-1">{row.sourceLabel ?? row.sourceScopeKey}</div>
                        </td>
                        <td className="px-4 py-4 text-xs text-muted-foreground">{new Date(row.updatedAt).toLocaleString('vi-VN')}</td>
                        <td className="px-4 py-4">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                mode: 'ids',
                                ids: [row.id],
                                label: 'bản ghi bộ nhớ vector này',
                              })
                            }
                            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-500/10"
                          >
                            {deletingIds.includes(row.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            Xóa
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </AdminTableShell>
        </AppErrorBoundary>
      </div>
    </div>
  );
}
