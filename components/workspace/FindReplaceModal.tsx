'use client';

import { useEffect, useRef } from 'react';
import { AlertCircle, Loader2, RefreshCcw, Search, X } from 'lucide-react';

type FindReplaceModalProps = {
  isOpen: boolean;
  findWhat: string;
  replaceWith: string;
  matchCase: boolean;
  includeProtectedSyntax: boolean;
  replacing: boolean;
  previewMatches: number;
  previewRows: number;
  skippedProtectedMatches: number;
  scopeLabel: string;
  hasUnsavedReplacements: boolean;
  onFindWhatChange: (value: string) => void;
  onReplaceWithChange: (value: string) => void;
  onMatchCaseChange: (value: boolean) => void;
  onIncludeProtectedSyntaxChange: (value: boolean) => void;
  onClearUnsavedReplacements: () => void;
  onClose: () => void;
  onReplaceAll: () => void;
};

export function FindReplaceModal(props: FindReplaceModalProps) {
  const {
    isOpen,
    findWhat,
    replaceWith,
    matchCase,
    includeProtectedSyntax,
    replacing,
    previewMatches,
    previewRows,
    skippedProtectedMatches,
    scopeLabel,
    hasUnsavedReplacements,
    onFindWhatChange,
    onReplaceWithChange,
    onMatchCaseChange,
    onIncludeProtectedSyntaxChange,
    onClearUnsavedReplacements,
    onClose,
    onReplaceAll,
  } = props;

  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timeout = window.setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 30);

    return () => window.clearTimeout(timeout);
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/55 px-4 py-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-border bg-secondary p-5 shadow-2xl shadow-black/50"
        data-find-replace-modal="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-find-replace-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="workspace-find-replace-title" className="text-xl font-black tracking-tight text-foreground">
              Tìm và thay thế
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Thay thế văn bản trong {scopeLabel}. Thay đổi được giữ dưới dạng nháp cục bộ và có thể hoàn tác.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={replacing}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-foreground/70 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Đóng hộp thoại tìm và thay thế"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <label className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Tìm gì</span>
            <input
              ref={findInputRef}
              value={findWhat}
              onChange={(event) => onFindWhatChange(event.target.value)}
              placeholder="Nhập nội dung cần tìm"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-blue-500/50"
            />
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Thay bằng</span>
            <input
              value={replaceWith}
              onChange={(event) => onReplaceWithChange(event.target.value)}
              placeholder="Nội dung thay thế"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-blue-500/50"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-sm text-foreground/70">
              <input
                type="checkbox"
                checked={matchCase}
                onChange={(event) => onMatchCaseChange(event.target.checked)}
                className="h-4 w-4 rounded border-border bg-secondary text-blue-700 focus:ring-blue-400"
              />
              Phân biệt hoa thường
            </label>
            <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-sm text-foreground/70">
              <input
                type="checkbox"
                checked={includeProtectedSyntax}
                onChange={(event) => onIncludeProtectedSyntaxChange(event.target.checked)}
                className="h-4 w-4 rounded border-border bg-secondary text-blue-700 focus:ring-blue-400"
              />
              Gồm cả cú pháp được bảo vệ
            </label>
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-blue-400/25 bg-blue-500/10 px-2 py-0.5 font-semibold text-blue-700">
                {scopeLabel}
              </span>
              <span>
                {previewMatches > 0
                  ? `${previewMatches} kết quả khớp trong ${previewRows} dòng sẽ được thay thế.`
                  : `Không tìm thấy kết quả nào trong ${scopeLabel}.`}
              </span>
            </div>
            {skippedProtectedMatches > 0 && !includeProtectedSyntax ? (
              <div className="inline-flex items-start gap-2 text-amber-800">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Đã bỏ qua {skippedProtectedMatches} kết quả khớp thuộc cú pháp được bảo vệ.
              </div>
            ) : null}
            <div>
              Cú pháp được bảo vệ gồm placeholder của Sims, thẻ, URL và ký tự §. Hãy để bỏ qua, trừ khi bạn chủ ý sửa cú pháp.
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            {hasUnsavedReplacements ? (
              <button
                type="button"
                onClick={onClearUnsavedReplacements}
                disabled={replacing}
                className="mr-auto inline-flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-800 transition hover:bg-amber-500/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCcw className="h-4 w-4" />
                Xóa các thay thế chưa lưu
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              disabled={replacing}
              className="rounded-lg border border-border bg-background px-4 py-2 text-sm text-foreground/80 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={onReplaceAll}
              disabled={replacing || !findWhat.trim() || previewMatches === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/15 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:border-blue-400/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              {replacing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {replacing ? 'Đang thay thế…' : `Thay thế trong ${scopeLabel}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
