'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Ban, CheckCircle2, Loader2, PencilLine, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminDataTable, type AdminDataTableColumn } from '@/components/admin/AdminDataTable';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminLoadFailedState } from '@/components/admin/AdminLoadFailedState';
import { AdminFormDialog } from '@/components/admin/AdminFormDialog';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminSearchInput } from '@/components/admin/AdminSearchInput';
import { AdminTableShell } from '@/components/admin/AdminTableShell';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { getRequestErrorMessage, readJson } from '@/lib/api-response';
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const requestRef = useRef(0);
  // Reloads run from the effect, so they use the search and filters of that moment.
  const [reloadToken, setReloadToken] = useState(0);

  const loadEntries = useCallback(async () => {
    const request = (requestRef.current += 1);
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
      const payload = await readJson<GlossaryResponse>(response);
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Không tải được bảng thuật ngữ.');
      }
      // A slow answer to an older search must not replace the newest one.
      if (request !== requestRef.current) return;

      setLoadFailed(false);
      setEntries(payload.data ?? []);
      setTotal(payload.total ?? 0);
      setTotalPages(Math.max(payload.totalPages || 1, 1));
    } catch (error) {
      if (request !== requestRef.current) return;
      setLoadFailed(true);
      setEntries([]);
      setTotal(0);
      setTotalPages(1);
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không tải được bảng thuật ngữ.'),
      });
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [lockedFilter, page, query, statusFilter]);

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      void loadEntries();
    }, 0);

    return () => {
      window.clearTimeout(kickoff);
    };
  }, [loadEntries, reloadToken]);

  const openCreateModal = () => {
    setMessage(null);
    setEditingId(null);
    setForm(INITIAL_FORM);
    setModalOpen(true);
  };

  const openEditModal = (entry: GlossaryEntry) => {
    setMessage(null);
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

      const payload = await readJson<GlossaryMutationResponse>(response);
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không lưu được thuật ngữ.');
      }

      setModalOpen(false);
      setForm(INITIAL_FORM);
      setEditingId(null);
      setMessage({
        type: 'success',
        text: editingId ? 'Đã cập nhật thuật ngữ.' : 'Đã tạo thuật ngữ.',
      });
      setReloadToken((current) => current + 1);
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không lưu được thuật ngữ.'),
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
      const payload = await readJson<GlossaryMutationResponse>(response);
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Không cập nhật được trạng thái thuật ngữ.');
      }

      setMessage({
        type: 'success',
        text: nextStatus === 'excluded' ? 'Đã loại thuật ngữ.' : 'Đã chấp nhận thuật ngữ.',
      });
      setReloadToken((current) => current + 1);
      return true;
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không cập nhật được trạng thái thuật ngữ.'),
      });
      return false;
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deletingId) return;

    setMessage(null);
    try {
      const response = await fetch(`/api/glossary/${deletingId}`, {
        method: 'DELETE',
      });
      const payload = await readJson<{ success: boolean; error?: { message?: string } }>(response);
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message || 'Không xóa được thuật ngữ.');
      }

      setDeletingId(null);
      setMessage({ type: 'success', text: 'Đã xóa thuật ngữ.' });
      setReloadToken((current) => current + 1);
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không xóa được thuật ngữ.'),
      });
    }
  };

  const columns: AdminDataTableColumn<GlossaryEntry>[] = [
    {
      key: 'english',
      header: 'Tiếng Anh',
      render: (entry) => <span className="font-semibold text-foreground">{entry.englishTerm}</span>,
    },
    {
      key: 'vietnamese',
      header: 'Tiếng Việt',
      render: (entry) => <span className="text-emerald-700">{entry.vietnameseTerm}</span>,
    },
    {
      key: 'rules',
      header: 'Quy tắc',
      className: 'max-w-[320px] px-5 py-4',
      render: (entry) => entry.rulesContext || <span className="text-muted-foreground">Không có quy tắc thêm</span>,
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (entry) => (
        <div className="flex max-w-[240px] flex-col items-start gap-1.5 whitespace-nowrap">
          <span
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide',
              entry.isLocked
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                : 'border-border bg-muted text-muted-foreground'
            )}
          >
            {entry.isLocked ? <ShieldCheck className="h-3.5 w-3.5" /> : <BookOpen className="h-3.5 w-3.5" />}
            {entry.isLocked ? 'Đã khóa' : 'Không khóa'}
          </span>
          {entry.ambiguous ? (
            <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-700">
              Mơ hồ
            </span>
          ) : null}
          <span
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide',
              entry.status === 'excluded'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700'
                : 'border-border bg-muted text-muted-foreground'
            )}
          >
            {entry.status === 'excluded' ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {entry.status === 'excluded' ? 'Đã loại' : 'Đã chấp nhận'}
          </span>
          {entry.status === 'excluded' && entry.excludedReason ? (
            <p className="whitespace-normal break-words text-xs text-muted-foreground">{entry.excludedReason}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'updated',
      header: 'Cập nhật',
      render: (entry) => <span className="text-xs text-muted-foreground">{new Date(entry.updatedAt).toLocaleString('vi-VN')}</span>,
    },
    {
      key: 'actions',
      header: 'Thao tác',
      render: (entry) => (
        <div className="flex gap-2 whitespace-nowrap">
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
            {entry.status === 'excluded' ? 'Chấp nhận' : 'Loại'}
          </button>
          <button
            type="button"
            onClick={() => openEditModal(entry)}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground/80 transition hover:bg-background"
          >
            <PencilLine className="h-3.5 w-3.5" />
            Sửa
          </button>
          <button
            type="button"
            onClick={() => setDeletingId(entry.id)}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Xóa
          </button>
        </div>
      ),
    },
  ];

  return (
    <AdminPageShell>
        <AdminToolbar
          eyebrow="Bảng thuật ngữ"
          title="Quản lý thuật ngữ"
          description="Quản lý thuật ngữ khóa của Sims, sửa quy tắc thuật ngữ và tìm nhanh bản dịch chuẩn."
          searchSlot={
            <AdminSearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
              placeholder="Tìm thuật ngữ tiếng Anh hoặc tiếng Việt…"
            />
          }
          actionsSlot={
            <>
              <select
                aria-label="Lọc theo trạng thái khóa"
                value={lockedFilter}
                onChange={(event) => {
                  setLockedFilter(event.target.value as typeof lockedFilter);
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground"
              >
                <option value="all">Tất cả thuật ngữ</option>
                <option value="locked">Chỉ thuật ngữ khóa</option>
                <option value="unlocked">Chỉ thuật ngữ không khóa</option>
              </select>
              <select
                aria-label="Lọc theo trạng thái"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as typeof statusFilter);
                  setPage(1);
                }}
                className="min-h-12 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="accepted">Đã chấp nhận</option>
                <option value="excluded">Đã loại</option>
              </select>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-12 items-center gap-2 whitespace-nowrap rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Thêm nhanh
              </button>
            </>
          }
        />

        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-5 py-4 text-sm leading-6 text-emerald-700">
          Thuật ngữ khóa là ràng buộc của prompt: chúng được chèn vào prompt chấm điểm và prompt dịch, nên sửa thuật ngữ khóa có thể đổi phương án đề xuất và cách tự động duyệt.
        </div>

        <AdminInfoCallout title="Trạng thái khóa và nạp hàng loạt" tone="slate" className="text-foreground/80">
          Thuật ngữ khóa được coi là thuật ngữ chuẩn. Dùng trang cài đặt Prompt để nạp hàng loạt bộ thuật ngữ Sims đề xuất; bảng này dùng để tìm chính xác, sửa, khóa/mở khóa và xóa từng thuật ngữ. Thuật ngữ đã loại vẫn được giữ trong danh sách làm hồ sơ nhưng prompt, việc khớp và kiểm tra sẽ bỏ qua chúng.
        </AdminInfoCallout>

        <p className="sr-only" role="status">{message?.text}</p>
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
          title={`Loại "${excludingEntry?.englishTerm ?? ''}"?`}
          description="Thuật ngữ đã loại vẫn được giữ trong danh sách làm hồ sơ nhưng prompt, việc khớp và kiểm tra sẽ bỏ qua chúng. Bạn có thể chấp nhận lại thuật ngữ sau."
          confirmLabel="Loại thuật ngữ"
          confirming={excludingEntry !== null && statusUpdatingId === excludingEntry.id}
          error={message?.type === 'error' ? message.text : null}
          tone="warning"
          onCancel={() => setExcludingEntry(null)}
          onConfirm={() => {
            if (!excludingEntry) return;
            // Keep the dialog (and the typed reason) open when the update fails.
            void handleStatusChange(excludingEntry, excludeReason).then((ok) => ok && setExcludingEntry(null));
          }}
        >
          <label className="block text-sm font-semibold text-foreground">
            Lý do <span className="font-normal text-muted-foreground">(không bắt buộc)</span>
            <textarea
              value={excludeReason}
              onChange={(event) => setExcludeReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Vì sao không áp dụng thuật ngữ này"
              className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </WorkspaceConfirmDialog>

        <WorkspaceConfirmDialog
          isOpen={deletingId !== null}
          title="Xóa thuật ngữ?"
          description="Thao tác này xóa vĩnh viễn thuật ngữ đã chọn. Nếu thuật ngữ đang khóa, các prompt AI sau này sẽ không còn nhận ràng buộc thuật ngữ đó."
          confirmLabel="Xóa thuật ngữ"
          confirming={false}
          error={message?.type === 'error' ? message.text : null}
          tone="danger"
          onCancel={() => setDeletingId(null)}
          onConfirm={() => void handleDelete()}
        />

        {modalOpen ? (
          <AdminFormDialog
            eyebrow={editingId ? 'Sửa thuật ngữ' : 'Thuật ngữ mới'}
            title={editingId ? 'Cập nhật hướng dẫn thuật ngữ' : 'Tạo thuật ngữ mới'}
            error={message?.type === 'error' ? message.text : null}
            busy={saving}
            onClose={() => setModalOpen(false)}
          >
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-5">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Thuật ngữ tiếng Anh</span>
                  <input
                    value={form.englishTerm}
                    onChange={(event) => setForm((current) => ({ ...current, englishTerm: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Thuật ngữ tiếng Việt</span>
                  <input
                    value={form.vietnameseTerm}
                    onChange={(event) => setForm((current) => ({ ...current, vietnameseTerm: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
              </div>
              <label className="space-y-2 block">
                <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Quy tắc / ngữ cảnh</span>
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
                Khóa thuật ngữ này để chèn vào prompt
              </label>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Biến thể chấp nhận (cách nhau bằng dấu phẩy)</span>
                  <input
                    value={form.acceptVariants}
                    onChange={(event) => setForm((current) => ({ ...current, acceptVariants: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Biến thể bản tiếng Anh (cách nhau bằng dấu phẩy)</span>
                  <input
                    value={form.sourceVariants}
                    onChange={(event) => setForm((current) => ({ ...current, sourceVariants: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
              </div>
              <label className="space-y-2 block">
                <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Cụm từ loại trừ (cách nhau bằng |)</span>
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
                Phân biệt hoa thường
              </label>
              <label className="flex items-center gap-3 rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground/80">
                <input
                  type="checkbox"
                  checked={form.ambiguous}
                  onChange={(event) => setForm((current) => ({ ...current, ambiguous: event.target.checked }))}
                  className="h-4 w-4 rounded border-border bg-secondary text-emerald-700"
                />
                Mơ hồ (chỉ để tham khảo)
              </label>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setModalOpen(false)} disabled={saving} className="rounded-xl border border-border bg-secondary px-4 py-3 text-sm font-semibold text-foreground/70 disabled:opacity-50">
                  <X className="mr-2 inline h-4 w-4" />
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-emerald-950 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? <PencilLine className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {editingId ? 'Cập nhật thuật ngữ' : 'Tạo thuật ngữ'}
                </button>
              </div>
            </form>
          </AdminFormDialog>
        ) : null}

        <AppErrorBoundary
          title="Lỗi khi tải bảng thuật ngữ"
          description="Phần quản lý thuật ngữ gặp lỗi hiển thị. Khung ứng dụng và thanh điều hướng vẫn dùng được."
        >
          <AdminTableShell
            title="Bảng thuật ngữ"
            subtitle="Thuật ngữ khóa được chèn vào prompt và dùng để giữ thống nhất khi xuất."
            countLabel="đang hiển thị"
            countValue={total}
            loading={loading && entries.length === 0}
            empty={!loading && entries.length === 0}
            emptyState={
              loadFailed ? (
                <AdminLoadFailedState
                  title="Không tải được bảng thuật ngữ"
                  onRetry={() => {
                    setMessage(null);
                    void loadEntries();
                  }}
                />
              ) : (
                <AdminEmptyState
                  icon={<BookOpen className="h-8 w-8" />}
                  title="Chưa có thuật ngữ"
                  description="Không có thuật ngữ nào khớp bộ lọc hiện tại."
                />
              )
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
