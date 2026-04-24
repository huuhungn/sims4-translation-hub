'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, PencilLine, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminTableShell } from '@/components/admin/AdminTableShell';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { cn } from '@/lib/utils';

type GlossaryEntry = {
  id: number;
  projectId: string;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string | null;
  isLocked: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

type GlossaryResponse = {
  success: boolean;
  data?: GlossaryEntry[];
  page?: number;
  totalPages?: number;
  total?: number;
  error?: { message?: string };
};

type GlossaryMutationResponse = {
  success: boolean;
  data?: GlossaryEntry;
  error?: { message?: string };
};

type FormState = {
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string;
  isLocked: boolean;
};

const INITIAL_FORM: FormState = {
  englishTerm: '',
  vietnameseTerm: '',
  rulesContext: '',
  isLocked: true,
};

export default function GlossaryPage() {
  const [entries, setEntries] = useState<GlossaryEntry[]>([]);
  const [query, setQuery] = useState('');
  const [lockedFilter, setLockedFilter] = useState<'all' | 'locked' | 'unlocked'>('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [modalOpen, setModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '50',
      });
      if (query.trim()) params.set('query', query.trim());
      if (lockedFilter !== 'all') params.set('isLocked', String(lockedFilter === 'locked'));

      const response = await fetch(`/api/glossary?${params.toString()}`, { cache: 'no-store' });
      const payload = (await response.json()) as GlossaryResponse;
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Failed to load glossary');
      }

      setEntries(payload.data ?? []);
      setTotal(payload.total ?? 0);
      setTotalPages(Math.max(payload.totalPages || 1, 1));
    } catch (error) {
      setEntries([]);
      setTotal(0);
      setTotalPages(1);
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to load glossary',
      });
    } finally {
      setLoading(false);
    }
  }, [lockedFilter, page, query]);

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      void loadEntries();
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
    };
  }, [loadEntries]);

  const openCreateModal = () => {
    setEditingId(null);
    setForm(INITIAL_FORM);
    setModalOpen(true);
  };

  const openEditModal = (entry: GlossaryEntry) => {
    setEditingId(entry.id);
    setForm({
      englishTerm: entry.englishTerm,
      vietnameseTerm: entry.vietnameseTerm,
      rulesContext: entry.rulesContext || '',
      isLocked: entry.isLocked,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const endpoint = editingId ? `/api/glossary/${editingId}` : '/api/glossary';
      const method = editingId ? 'PATCH' : 'POST';
      const response = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify(form),
      });

      const payload = (await response.json()) as GlossaryMutationResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to save glossary entry');
      }

      setModalOpen(false);
      setForm(INITIAL_FORM);
      setEditingId(null);
      setMessage({
        type: 'success',
        text: editingId ? 'Glossary term updated.' : 'Glossary term created.',
      });
      await loadEntries();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to save glossary entry',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingId) return;

    try {
      const response = await fetch(`/api/glossary/${deletingId}`, {
        method: 'DELETE',
      });
      const payload = (await response.json()) as { success: boolean; error?: { message?: string } };
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Failed to delete glossary entry');
      }

      setDeletingId(null);
      setMessage({ type: 'success', text: 'Glossary term deleted.' });
      await loadEntries();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete glossary entry',
      });
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-4 text-zinc-100 md:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4">
        <AdminToolbar
          eyebrow="Glossary"
          title="Terminology Management"
          description="Curate locked Sims terms, edit terminology rules, and search canonical translations quickly."
          searchSlot={
            <label className="flex min-w-[320px] items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-zinc-300">
              <Search className="h-4 w-4 text-zinc-500" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="Search English or Vietnamese terms..."
                className="w-full bg-transparent text-sm font-semibold text-zinc-100 outline-none placeholder:text-zinc-600"
              />
            </label>
          }
          actionsSlot={
            <>
              <select
                value={lockedFilter}
                onChange={(event) => {
                  setLockedFilter(event.target.value as typeof lockedFilter);
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm font-semibold text-zinc-100"
              >
                <option value="all">All terms</option>
                <option value="locked">Locked only</option>
                <option value="unlocked">Unlocked only</option>
              </select>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-100"
              >
                <Plus className="h-4 w-4" />
                Quick Add
              </button>
            </>
          }
        />

        {message ? (
          <div
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            )}
          >
            {message.text}
          </div>
        ) : null}

        <WorkspaceConfirmDialog
          isOpen={deletingId !== null}
          title="Delete glossary term?"
          description="This will permanently remove the selected glossary term."
          confirmLabel="Delete Term"
          confirming={false}
          tone="danger"
          onCancel={() => setDeletingId(null)}
          onConfirm={() => void handleDelete()}
        />

        {modalOpen ? (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 px-4">
            <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/40">
              <div className="border-b border-zinc-800 px-5 py-4">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">
                  {editingId ? 'Edit Term' : 'New Term'}
                </div>
                <div className="mt-1 text-lg font-bold text-white">
                  {editingId ? 'Update terminology guidance' : 'Create a new glossary term'}
                </div>
              </div>
              <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">English Term</span>
                    <input
                      value={form.englishTerm}
                      onChange={(event) => setForm((current) => ({ ...current, englishTerm: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-100"
                    />
                  </label>
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Vietnamese Term</span>
                    <input
                      value={form.vietnameseTerm}
                      onChange={(event) => setForm((current) => ({ ...current, vietnameseTerm: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-100"
                    />
                  </label>
                </div>
                <label className="space-y-2 block">
                  <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Rules / Context</span>
                  <textarea
                    value={form.rulesContext}
                    onChange={(event) => setForm((current) => ({ ...current, rulesContext: event.target.value }))}
                    className="min-h-[180px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-100"
                  />
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-200">
                  <input
                    type="checkbox"
                    checked={form.isLocked}
                    onChange={(event) => setForm((current) => ({ ...current, isLocked: event.target.checked }))}
                    className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-400"
                  />
                  Lock this term for prompt injection
                </label>
                <div className="flex justify-end gap-3">
                  <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-semibold text-zinc-300">
                    <X className="mr-2 inline h-4 w-4" />
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-zinc-950 disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? <PencilLine className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {editingId ? 'Update Term' : 'Create Term'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        <AppErrorBoundary
          title="Error loading glossary"
          description="This terminology manager section hit a rendering error. The app shell and navigation should remain usable."
        >
          <AdminTableShell
            title="Glossary Table"
            subtitle="Locked terms are injected into prompts and used for consistency across exports."
            countLabel="visible"
            countValue={total}
            loading={loading}
            empty={!loading && entries.length === 0}
            emptyState={
              <AdminEmptyState
                icon={<BookOpen className="h-8 w-8" />}
                title="No glossary entries"
                description="No glossary terms match the current filters."
              />
            }
            footer={
              <div className="flex items-center justify-between border-t border-zinc-800 px-5 py-4 text-sm text-zinc-400">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1}
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 disabled:opacity-40"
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
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            }
          >
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-zinc-800 text-sm">
                <thead className="bg-zinc-950/80 text-left text-xs uppercase tracking-[0.18em] text-zinc-500">
                  <tr>
                    <th className="px-5 py-4">English</th>
                    <th className="px-5 py-4">Vietnamese</th>
                    <th className="px-5 py-4">Rules</th>
                    <th className="px-5 py-4">Lock</th>
                    <th className="px-5 py-4">Updated</th>
                    <th className="px-5 py-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800">
                  {entries.map((entry) => (
                    <tr key={entry.id} className="bg-zinc-900/40 align-top">
                      <td className="px-5 py-4 font-semibold text-zinc-100">{entry.englishTerm}</td>
                      <td className="px-5 py-4 text-emerald-200">{entry.vietnameseTerm}</td>
                      <td className="max-w-[320px] px-5 py-4 text-zinc-400">
                        {entry.rulesContext || <span className="text-zinc-600">No extra rules</span>}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={cn(
                            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide',
                            entry.isLocked
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                          )}
                        >
                          {entry.isLocked ? <ShieldCheck className="h-3.5 w-3.5" /> : <BookOpen className="h-3.5 w-3.5" />}
                          {entry.isLocked ? 'Locked' : 'Unlocked'}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-xs text-zinc-500">{new Date(entry.updatedAt).toLocaleString()}</td>
                      <td className="px-5 py-4">
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(entry)}
                            className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-950"
                          >
                            <PencilLine className="h-3.5 w-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingId(entry.id)}
                            className="inline-flex items-center gap-2 rounded-lg border border-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AdminTableShell>
        </AppErrorBoundary>
      </div>
    </div>
  );
}
