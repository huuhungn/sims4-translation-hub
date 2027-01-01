'use client';

import { AlertCircle, Loader2, Replace } from 'lucide-react';
import { memo, useId, type ReactNode } from 'react';
import { AdminFormDialog } from '@/components/admin/AdminFormDialog';
import { DiffText } from '@/components/DiffText';
import type { useFindReplace } from '@/hooks/workspace/useFindReplace';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import { formatNumber } from '@/lib/format-number';
import type { ReplacePreviewRow } from '@/lib/workspace-replace-preview';

type FindReplaceModalProps = ReturnType<typeof useFindReplace>['replaceForm'] & {
  isOpen: boolean;
  /** Why the last save left rows out. */
  error?: string | null;
  saveProgress: ReturnType<typeof useWorkspaceEditHistory>['saveProgress'];
  onClose: () => void;
};

const fieldClass =
  'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-blue-500/50';

function Option({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return (
    <label className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-sm text-foreground/70">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 rounded border-border bg-secondary text-blue-700 focus:ring-blue-400"
      />
      {children}
    </label>
  );
}

const PreviewRow = memo(function PreviewRow({
  row,
  ticked,
  disabled,
  onTick,
}: {
  row: ReplacePreviewRow;
  ticked: boolean;
  disabled: boolean;
  onTick: FindReplaceModalProps['setRowTicks'];
}) {
  const id = useId();
  return (
    <li className="[contain-intrinsic-size:auto_4rem] [content-visibility:auto]">
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-accent/50">
        <input
          type="checkbox"
          checked={ticked}
          disabled={disabled}
          aria-labelledby={`${id}-key`}
          aria-describedby={`${id}-text`}
          onChange={(event) => onTick([row.id], event.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-border bg-secondary text-blue-700 focus:ring-blue-400"
        />
        <span id={`${id}-text`} className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
          <span id={`${id}-key`} className="block font-mono text-xs text-muted-foreground wrap-anywhere">{row.label}</span>
          <span className="block whitespace-pre-wrap wrap-anywhere">
            <DiffText before={row.before} after={row.after} />
          </span>
          {row.newIssues.length > 0 ? (
            <span className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-amber-800">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Lỗi mới nếu ghi: {row.newIssues.join(', ')}
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
});

export function FindReplaceModal(props: FindReplaceModalProps) {
  const { isOpen, error, saveProgress, onClose, scopeLabel, preview, previewError, previewPending, tickedIds, setRowTicks } = props;
  const errorId = useId();
  if (!isOpen) return null;

  const saving = saveProgress !== null;
  const rows = preview?.rows ?? [];
  const riskyRows = rows.filter((row) => row.newIssues.length > 0).length;
  const notes = preview
    ? [
        riskyRows > 0 ? `${formatNumber(riskyRows)} dòng sẽ có lỗi mới nên chưa được chọn sẵn.` : '',
        preview.blankRows > 0 ? `Bỏ qua ${formatNumber(preview.blankRows)} dòng vì thay xong sẽ trống.` : '',
        preview.skippedProtected > 0
          ? `Bỏ qua ${formatNumber(preview.skippedProtected)} kết quả chạm vào cú pháp được bảo vệ (placeholder, thẻ, URL, ký tự §, xuống dòng).`
          : '',
      ].filter(Boolean)
    : [];

  return (
    <AdminFormDialog title="Tìm và thay thế" error={error} busy={saving} onClose={onClose}>
      <div className="space-y-4 px-5 py-5">
        <p className="text-sm text-muted-foreground">
          Tìm trong {scopeLabel}. Các dòng được chọn ghi thẳng vào hub và có thể hoàn tác. Dòng đã duyệt vẫn là đã duyệt, dòng chưa duyệt thành bản sửa tay.
        </p>

        <label className="block space-y-2">
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Tìm gì</span>
          <input
            value={props.findWhat}
            disabled={saving}
            spellCheck={false}
            aria-invalid={previewError !== null}
            aria-describedby={previewError ? errorId : undefined}
            onFocus={(event) => event.target.select()}
            onChange={(event) => props.setFindWhat(event.target.value)}
            placeholder={props.regex ? 'Ví dụ: (\\d+) Simoleon' : 'Nhập nội dung cần tìm'}
            className={`${fieldClass} ${props.regex ? 'font-mono' : ''}`}
          />
        </label>

        <label className="block space-y-2">
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Thay bằng</span>
          <input
            value={props.replaceWith}
            disabled={saving}
            spellCheck={false}
            onChange={(event) => props.setReplaceWith(event.target.value)}
            placeholder={props.regex ? 'Ví dụ: §$1' : 'Để trống để xóa'}
            className={`${fieldClass} ${props.regex ? 'font-mono' : ''}`}
          />
        </label>

        <fieldset disabled={saving} className="flex flex-wrap gap-2">
          <legend className="sr-only">Cách tìm</legend>
          <Option checked={props.regex} onChange={props.setRegex}>Biểu thức chính quy (regex)</Option>
          <Option checked={props.matchCase} onChange={props.setMatchCase}>Phân biệt hoa thường</Option>
          <Option checked={props.includeProtectedSyntax} onChange={props.setIncludeProtectedSyntax}>Gồm cả cú pháp được bảo vệ</Option>
        </fieldset>
        {props.regex ? (
          <p className="text-xs text-muted-foreground">
            <code>$1</code> là nhóm ngoặc thứ nhất, <code>$&amp;</code> là cả đoạn khớp. <code>\b</code> và <code>\w</code> hiểu chữ có dấu.
            Chỗ xuống dòng được lưu là hai ký tự <code>\n</code>, muốn tìm thì gõ <code>\\n</code> và chọn cả cú pháp được bảo vệ.
          </p>
        ) : null}

        <div role="status" className="flex min-h-5 items-center gap-2 text-sm font-semibold text-foreground">
          {previewPending || saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {saving
            ? `Đang ghi ${formatNumber(saveProgress.saved)}/${formatNumber(saveProgress.total)} dòng…`
            : previewPending
              ? 'Đang tìm…'
              : preview
                ? rows.length > 0
                  ? `${formatNumber(preview.matches)} chỗ thay trong ${formatNumber(rows.length)} dòng, đang chọn ${formatNumber(tickedIds.size)}.`
                  : `Không có gì để thay trong ${scopeLabel}.`
                : ''}
        </div>
        {previewError ? <p id={errorId} role="alert" className="text-sm font-semibold text-rose-700 wrap-anywhere">{previewError}</p> : null}
        {notes.length > 0 ? (
          <ul className="space-y-1 text-xs text-amber-800">
            {notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        ) : null}

        {rows.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <label className="flex cursor-pointer items-center gap-3 border-b border-border bg-secondary/50 px-3 py-2 text-xs font-semibold text-muted-foreground">
              <input
                type="checkbox"
                checked={tickedIds.size === rows.length}
                disabled={saving}
                ref={(input) => {
                  if (input) input.indeterminate = tickedIds.size > 0 && tickedIds.size < rows.length;
                }}
                onChange={(event) => setRowTicks(rows.map((row) => row.id), event.target.checked)}
                className="h-4 w-4 rounded border-border bg-secondary text-blue-700 focus:ring-blue-400"
              />
              Chọn tất cả
            </label>
            <ul aria-label="Các dòng sẽ đổi" aria-busy={previewPending} className={`max-h-[40dvh] divide-y divide-border overflow-y-auto ${previewPending ? 'opacity-60' : ''}`}>
              {rows.map((row) => (
                <PreviewRow key={row.id} row={row} ticked={tickedIds.has(row.id)} disabled={saving} onTick={setRowTicks} />
              ))}
            </ul>
          </div>
        ) : null}

        <div className="sticky bottom-0 -mx-5 -mb-5 flex items-center justify-end gap-2 border-t border-border bg-background px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="min-h-11 rounded-lg border border-border bg-background px-4 py-2 text-sm text-foreground/80 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={props.onReplace}
            disabled={saving || previewPending || tickedIds.size === 0}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/15 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:border-blue-400/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Replace className="h-4 w-4" aria-hidden="true" />
            {`Thay và ghi ${formatNumber(tickedIds.size)} dòng`}
          </button>
        </div>
      </div>
    </AdminFormDialog>
  );
}
