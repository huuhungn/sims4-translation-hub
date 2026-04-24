'use client';

import { useEffect, useMemo, useState } from 'react';
import { BrainCircuit, Loader2, Search, Trash2, X } from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminBulkActionBar } from '@/components/admin/AdminBulkActionBar';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminTableShell } from '@/components/admin/AdminTableShell';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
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
  };
  error?: { message?: string };
};

type ProjectResponse = {
  success: boolean;
  data?: Array<{ id: string; name: string; kind: 'vanilla' | 'mod' }>;
};

export default function MemoryPage() {
  const [rows, setRows] = useState<MemoryRow[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string; kind: 'vanilla' | 'mod' }>>([]);
  const [query, setQuery] = useState('');
  const [projectKind, setProjectKind] = useState<'all' | 'vanilla' | 'mod'>('all');
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [deletingIds, setDeletingIds] = useState<number[]>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmState, setConfirmState] = useState<{ ids: number[]; label: string } | null>(null);

  const filteredProjectOptions = useMemo(
    () => projects.filter((project) => projectKind === 'all' || project.kind === projectKind),
    [projectKind, projects]
  );

  useEffect(() => {
    let cancelled = false;

    const loadProjects = async () => {
      const response = await fetch('/api/projects?includeArchived=false', { cache: 'no-store' });
      const payload = (await response.json()) as ProjectResponse;
      if (!cancelled && payload.success) {
        setProjects(payload.data ?? []);
      }
    };

    void loadProjects();
    return () => {
      cancelled = true;
    };
  }, []);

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

        const response = await fetch(`/api/memory?${params.toString()}`, { cache: 'no-store' });
        const payload = (await response.json()) as MemoryResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Failed to load semantic memories.');
        }

        if (!cancelled) {
          setRows(payload.data);
          setTotal(payload.total ?? 0);
          setTotalPages(Math.max(payload.totalPages ?? 1, 1));
          setSelectedIds((current) => current.filter((id) => payload.data?.some((row) => row.id === id)));
        }
      } catch (error) {
        if (!cancelled) {
          setRows([]);
          setTotal(0);
          setTotalPages(1);
          setMessage({
            type: 'error',
            text: error instanceof Error ? error.message : 'Failed to load semantic memories.',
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
  }, [page, projectId, projectKind, query]);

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

      const payload = (await response.json()) as BulkDeleteResponse;
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Failed to delete vector memory.');
      }

      setRows((current) => current.filter((row) => !ids.includes(row.id)));
      setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
      setTotal((current) => Math.max(0, current - ids.length));
      setMessage({
        type: 'success',
        text: `Deleted ${ids.length} vector memor${ids.length === 1 ? 'y record' : 'ies'}.`,
      });
      setConfirmState(null);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete vector memory.',
      });
    } finally {
      setDeletingIds([]);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-4 text-zinc-100 md:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <AdminToolbar
          eyebrow="Memory"
          title="Global Vector Memory Manager"
          description="Inspect every saved semantic vector, search noisy context, and delete low-value memory records globally."
          searchSlot={
            <label className="flex min-w-[320px] items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-zinc-300">
              <Search className="h-4 w-4 text-zinc-500" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="Search English or Vietnamese text..."
                className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
              />
            </label>
          }
          actionsSlot={
            <>
              <select
                value={projectKind}
                onChange={(event) => {
                  setProjectKind(event.target.value as typeof projectKind);
                  setProjectId('');
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm font-semibold text-zinc-100"
              >
                <option value="all">All scopes</option>
                <option value="vanilla">Vanilla</option>
                <option value="mod">Mods</option>
              </select>
              <select
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setPage(1);
                }}
                className="min-h-12 min-w-[220px] rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm font-semibold text-zinc-100"
              >
                <option value="">All projects</option>
                {filteredProjectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </>
          }
        />

        {message ? (
          <div
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-100'
                : 'border-rose-500/25 bg-rose-500/10 text-rose-100'
            )}
          >
            {message.text}
          </div>
        ) : null}

        <WorkspaceConfirmDialog
          isOpen={Boolean(confirmState)}
          title="Delete vector memory?"
          description={`This will permanently remove ${confirmState?.label ?? 'the selected vector memory records'}.`}
          confirmLabel="Delete Memory"
          confirming={deletingIds.length > 0}
          tone="danger"
          onCancel={() => {
            if (deletingIds.length === 0) setConfirmState(null);
          }}
          onConfirm={() => void deleteMemoryIds(confirmState?.ids ?? [])}
        />

        <AppErrorBoundary
          title="Error loading memory manager"
          description="This memory management section hit a rendering error. The rest of the app shell should remain usable."
        >
          <AdminTableShell
            title="Semantic Memory Table"
            subtitle="All persisted vectorized approved translations."
            countLabel="rows"
            countValue={total}
            loading={loading}
            empty={!loading && rows.length === 0}
            emptyState={
              <AdminEmptyState
                icon={<BrainCircuit className="h-10 w-10" />}
                title="No vector memories found"
                description="There are no semantic memory records matching the current filters."
              />
            }
            footer={
              <div className="flex items-center justify-between border-t border-zinc-800 px-5 py-4 text-sm text-zinc-400">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1}
                  className="rounded-lg border border-zinc-800 px-3 py-2 disabled:opacity-40"
                >
                  Prev
                </button>
                <span>
                  Page {page} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page >= totalPages}
                  className="rounded-lg border border-zinc-800 px-3 py-2 disabled:opacity-40"
                >
                  Next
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
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-300"
                  >
                    <X className="h-4 w-4" />
                    Clear Selection
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        ids: selectedIds,
                        label: `${selectedIds.length} selected vector memor${selectedIds.length === 1 ? 'y record' : 'ies'}`,
                      })
                    }
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-200"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Selected
                  </button>
                </AdminBulkActionBar>
              ) : null}

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-zinc-800 text-sm">
                  <thead className="bg-zinc-950/80 text-left text-xs uppercase tracking-[0.18em] text-zinc-500">
                    <tr>
                      <th className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={() =>
                            setSelectedIds((current) =>
                              allVisibleSelected ? current.filter((id) => !rows.some((row) => row.id === id)) : [...new Set([...current, ...rows.map((row) => row.id)])]
                            )
                          }
                          className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-blue-400"
                        />
                      </th>
                      <th className="px-4 py-3">English</th>
                      <th className="px-4 py-3">Vietnamese</th>
                      <th className="px-4 py-3">Scope</th>
                      <th className="px-4 py-3">Updated</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800">
                    {rows.map((row) => (
                      <tr key={row.id} className="bg-zinc-900/40 align-top">
                        <td className="px-4 py-4">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(row.id)}
                            onChange={() =>
                              setSelectedIds((current) =>
                                current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]
                              )
                            }
                            className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-blue-400"
                          />
                        </td>
                        <td className="max-w-[340px] px-4 py-4 text-zinc-100">
                          <div className="line-clamp-3">{row.englishText}</div>
                        </td>
                        <td className="max-w-[340px] px-4 py-4 text-blue-100">
                          <div className="line-clamp-3">{row.vietnameseText}</div>
                        </td>
                        <td className="px-4 py-4 text-xs text-zinc-400">
                          <div>{row.projectName ?? row.projectKind}</div>
                          <div className="mt-1">{row.sourceLabel ?? row.sourceScopeKey}</div>
                        </td>
                        <td className="px-4 py-4 text-xs text-zinc-400">{new Date(row.updatedAt).toLocaleString()}</td>
                        <td className="px-4 py-4">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                ids: [row.id],
                                label: 'this vector memory record',
                              })
                            }
                            className="inline-flex items-center gap-2 rounded-lg border border-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                          >
                            {deletingIds.includes(row.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            Delete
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
