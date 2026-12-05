'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Ban, CheckCircle2, Loader2, PencilLine, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminDataTable, type AdminDataTableColumn } from '@/components/admin/AdminDataTable';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminSearchInput } from '@/components/admin/AdminSearchInput';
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
  status: 'accepted' | 'excluded';
  excludedReason: string | null;
  acceptVariants: string[];
  sourceVariants: string[];
  excludePattern: string | null;
  caseSensitive: boolean;
  ambiguous: boolean;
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
  acceptVariants: string;
  sourceVariants: string;
  excludePattern: string;
  caseSensitive: boolean;
  ambiguous: boolean;
};

const INITIAL_FORM: FormState = {
  englishTerm: '',
  vietnameseTerm: '',
  rulesContext: '',
  isLocked: true,
  acceptVariants: '',
  sourceVariants: '',
  excludePattern: '',
  caseSensitive: false,
  ambiguous: false,
};

export default function GlossaryPage() {
  const [entries, setEntries] = useState<GlossaryEntry[]>([]);
  const [query, setQuery] = useState('');
  const [lockedFilter, setLockedFilter] = useState<'all' | 'locked' | 'unlocked'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | GlossaryEntry['status']>('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [modalOpen, setModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<number | null>(null);
  const [excludingEntry, setExcludingEntry] = useState<GlossaryEntry | null>(null);
  const [excludeReason, setExcludeReason] = useState('');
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
      if (statusFilter !== 'all') params.set('status', statusFilter);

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
  }, [lockedFilter, page, query, statusFilter]);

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
      acceptVariants: entry.acceptVariants.join(', '),
      sourceVariants: entry.sourceVariants.join(', '),
      excludePattern: entry.excludePattern ?? '',
      caseSensitive: entry.caseSensitive,
      ambiguous: entry.ambiguous,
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
        body: JSON.stringify({
          ...form,
          acceptVariants: form.acceptVariants.split(',').map((variant) => variant.trim()).filter(Boolean),
          sourceVariants: form.sourceVariants.split(',').map((variant) => variant.trim()).filter(Boolean),
          excludePattern: form.excludePattern.trim() || null,
        }),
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

  const handleStatusChange = async (entry: GlossaryEntry, excludedReason?: string): Promise<boolean> => {
    const nextStatus = entry.status === 'excluded' ? 'accepted' : 'excluded';
    setStatusUpdatingId(entry.id);
    setMessage(null);

    try {
      const response = await fetch(`/api/glossary/${entry.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify(
          nextStatus === 'excluded' ? { status: nextStatus, excludedReason: excludedReason?.trim() || null } : { status: nextStatus }
        ),
      });
      const payload = (await response.json()) as GlossaryMutationResponse;
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Failed to update glossary status');
      }

      setMessage({
        type: 'success',
        text: nextStatus === 'excluded' ? 'Glossary term excluded.' : 'Glossary term accepted.',
      });
      await loadEntries();
      return true;
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to update glossary status',
      });
      return false;
    } finally {
      setStatusUpdatingId(null);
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

  const columns: AdminDataTableColumn<GlossaryEntry>[] = [
    {
      key: 'english',
      header: 'English',
      render: (entry) => <span className="font-semibold text-foreground">{entry.englishTerm}</span>,
    },
    {
      key: 'vietnamese',
      header: 'Vietnamese',
      render: (entry) => <span className="text-emerald-700">{entry.vietnameseTerm}</span>,
    },
    {
      key: 'rules',
      header: 'Rules',
      className: 'max-w-[320px] px-5 py-4',
      render: (entry) => entry.rulesContext || <span className="text-muted-foreground">No extra rules</span>,
    },
    {
      key: 'lock',
      header: 'Lock',
      render: (entry) => (
        <span
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide',
            entry.isLocked
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
              : 'border-border bg-muted text-muted-foreground'
          )}
        >
          {entry.isLocked ? <ShieldCheck className="h-3.5 w-3.5" /> : <BookOpen className="h-3.5 w-3.5" />}
          {entry.isLocked ? 'Locked' : 'Unlocked'}
        </span>
      ),
    },
    {
      key: 'ambiguous',
      header: 'Matching',
      render: (entry) =>
        entry.ambiguous ? (
          <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-700">
            Ambiguous
          </span>
        ) : null,
    },
    {
      key: 'status',
      header: 'Status',
      render: (entry) => (
        <div className="max-w-[240px]">
          <span
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide',
              entry.status === 'excluded'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700'
                : 'border-border bg-muted text-muted-foreground'
            )}
          >
            {entry.status === 'excluded' ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {entry.status === 'excluded' ? 'Excluded' : 'Accepted'}
          </span>
          {entry.status === 'excluded' && entry.excludedReason ? (
            <p className="mt-1.5 break-words text-xs text-muted-foreground">{entry.excludedReason}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'updated',
      header: 'Updated',
      render: (entry) => <span className="text-xs text-muted-foreground">{new Date(entry.updatedAt).toLocaleString()}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (entry) => (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              if (entry.status === 'excluded') {
                void handleStatusChange(entry);
              } else {
                setExcludeReason('');
                setExcludingEntry(entry);
              }
            }}
            disabled={statusUpdatingId === entry.id}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground/80 transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60"
          >
            {statusUpdatingId === entry.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : entry.status === 'excluded' ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Ban className="h-3.5 w-3.5" />
            )}
            {entry.status === 'excluded' ? 'Accept' : 'Exclude'}
          </button>
          <button
            type="button"
            onClick={() => openEditModal(entry)}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground/80 transition hover:bg-background"
          >
            <PencilLine className="h-3.5 w-3.5" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => setDeletingId(entry.id)}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      ),
    },
  ];

  return (
    <AdminPageShell>
        <AdminToolbar
          eyebrow="Glossary"
          title="Terminology Management"
          description="Curate locked Sims terms, edit terminology rules, and search canonical translations quickly."
          searchSlot={
            <AdminSearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
              placeholder="Search English or Vietnamese terms..."
            />
          }
          actionsSlot={
            <>
              <select
                value={lockedFilter}
                onChange={(event) => {
                  setLockedFilter(event.target.value as typeof lockedFilter);
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground"
              >
                <option value="all">All terms</option>
                <option value="locked">Locked only</option>
                <option value="unlocked">Unlocked only</option>
              </select>
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as typeof statusFilter);
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="all">All statuses</option>
                <option value="accepted">Accepted</option>
                <option value="excluded">Excluded</option>
              </select>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Quick Add
              </button>
            </>
          }
        />

        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-5 py-4 text-sm leading-6 text-emerald-700">
          Locked terms are prompt constraints: they are injected into evaluation and generation prompts, so locked glossary edits can change recommendations and auto-approve behavior.
        </div>

        <AdminInfoCallout title="Lock states and bulk seeding" tone="slate">
          Locked terms are treated as canonical terminology. Use Prompt Settings to seed the recommended Sims baseline in bulk; this table is for precise search, edit, lock/unlock, and delete review of individual terms. Excluded terms stay listed as a record but are ignored by prompts, matching, and audits.
        </AdminInfoCallout>

        {message ? (
          <div
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-700'
            )}
          >
            {message.text}
          </div>
        ) : null}

        <WorkspaceConfirmDialog
          isOpen={excludingEntry !== null}
          title={`Exclude "${excludingEntry?.englishTerm ?? ''}"?`}
          description="Excluded terms stay listed as a record but are ignored by prompts, matching, and audits. You can accept the term again later."
          confirmLabel="Exclude Term"
          confirming={excludingEntry !== null && statusUpdatingId === excludingEntry.id}
          tone="warning"
          onCancel={() => setExcludingEntry(null)}
          onConfirm={() => {
            if (!excludingEntry) return;
            // Keep the dialog (and the typed reason) open when the update fails.
            void handleStatusChange(excludingEntry, excludeReason).then((ok) => ok && setExcludingEntry(null));
          }}
        >
          <label className="block text-sm font-semibold text-foreground">
            Reason <span className="font-normal text-muted-foreground">(optional)</span>
            <textarea
              value={excludeReason}
              onChange={(event) => setExcludeReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Why this term should not be enforced"
              className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </WorkspaceConfirmDialog>

        <WorkspaceConfirmDialog
          isOpen={deletingId !== null}
          title="Delete glossary term?"
          description="This will permanently remove the selected glossary term. If it is locked, future AI prompts will no longer receive that terminology constraint."
          confirmLabel="Delete Term"
          confirming={false}
          tone="danger"
          onCancel={() => setDeletingId(null)}
          onConfirm={() => void handleDelete()}
        />

        {modalOpen ? (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-foreground/45 px-4">
            <div className="w-full max-w-2xl rounded-2xl border border-border bg-background shadow-2xl shadow-foreground/10">
              <div className="border-b border-border px-5 py-4">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                  {editingId ? 'Edit Term' : 'New Term'}
                </div>
                <div className="mt-1 text-lg font-bold text-foreground">
                  {editingId ? 'Update terminology guidance' : 'Create a new glossary term'}
                </div>
              </div>
              <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">English Term</span>
                    <input
                      value={form.englishTerm}
                      onChange={(event) => setForm((current) => ({ ...current, englishTerm: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                    />
                  </label>
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Vietnamese Term</span>
                    <input
                      value={form.vietnameseTerm}
                      onChange={(event) => setForm((current) => ({ ...current, vietnameseTerm: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                    />
                  </label>
                </div>
                <label className="space-y-2 block">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Rules / Context</span>
                  <textarea
                    value={form.rulesContext}
                    onChange={(event) => setForm((current) => ({ ...current, rulesContext: event.target.value }))}
                    className="min-h-[180px] w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground/80">
                  <input
                    type="checkbox"
                    checked={form.isLocked}
                    onChange={(event) => setForm((current) => ({ ...current, isLocked: event.target.checked }))}
                    className="h-4 w-4 rounded border-border bg-secondary text-emerald-700"
                  />
                  Lock this term for prompt injection
                </label>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Accept Variants (comma-separated)</span>
                    <input
                      value={form.acceptVariants}
                      onChange={(event) => setForm((current) => ({ ...current, acceptVariants: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                    />
                  </label>
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Source Variants (comma-separated)</span>
                    <input
                      value={form.sourceVariants}
                      onChange={(event) => setForm((current) => ({ ...current, sourceVariants: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                    />
                  </label>
                </div>
                <label className="space-y-2 block">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Exclude phrases (separate with |)</span>
                  <input
                    value={form.excludePattern}
                    placeholder="a lot|lots of"
                    onChange={(event) => setForm((current) => ({ ...current, excludePattern: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground/80">
                  <input
                    type="checkbox"
                    checked={form.caseSensitive}
                    onChange={(event) => setForm((current) => ({ ...current, caseSensitive: event.target.checked }))}
                    className="h-4 w-4 rounded border-border bg-secondary text-emerald-700"
                  />
                  Case sensitive
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground/80">
                  <input
                    type="checkbox"
                    checked={form.ambiguous}
                    onChange={(event) => setForm((current) => ({ ...current, ambiguous: event.target.checked }))}
                    className="h-4 w-4 rounded border-border bg-secondary text-emerald-700"
                  />
                  Ambiguous (reference only)
                </label>
                <div className="flex justify-end gap-3">
                  <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-border bg-secondary px-4 py-3 text-sm font-semibold text-foreground/70">
                    <X className="mr-2 inline h-4 w-4" />
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-emerald-950 disabled:opacity-50"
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
              <AdminPagination page={page} totalPages={totalPages} onPageChange={setPage} />
            }
          >
            <AdminDataTable rows={entries} columns={columns} getRowKey={(entry) => entry.id} />
          </AdminTableShell>
        </AppErrorBoundary>
    </AdminPageShell>
  );
}
