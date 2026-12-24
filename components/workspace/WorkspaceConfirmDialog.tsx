'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

type WorkspaceConfirmDialogProps = {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  confirming: boolean;
  /** Disables only the confirm button, e.g. while a required input is empty. */
  confirmDisabled?: boolean;
  /** Why the last confirm failed. Shown here because the page behind an open dialog is inert. */
  error?: string | null;
  tone?: 'danger' | 'warning';
  onCancel: () => void;
  onConfirm: () => void;
  /** Optional extra content, such as an input, shown between the description and the buttons. */
  children?: ReactNode;
};

export function WorkspaceConfirmDialog(props: WorkspaceConfirmDialogProps) {
  const {
    isOpen,
    title,
    description,
    confirmLabel,
    confirming,
    confirmDisabled = false,
    error,
    tone = 'danger',
    onCancel,
    onConfirm,
    children,
  } = props;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // An error from before this dialog opened is not about its action.
  const [attempted, setAttempted] = useState(false);

  // showModal() makes the page behind inert and keeps Tab inside. Focus starts on the field to fill in, else on Cancel,
  // so Enter never confirms by accident, and goes back to the opener afterwards.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>('input, textarea') ?? cancelRef.current)?.focus();
    return () => {
      setAttempted(false);
      if (!(opener instanceof HTMLElement)) return;
      opener.focus();
      // An opener that the action disabled or removed cannot take the focus. The page heading does, because with the
      // focus on nothing the next Enter approves a row.
      if (document.activeElement !== opener) document.querySelector<HTMLElement>('[data-dialog-return]')?.focus();
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const toneClasses =
    tone === 'warning'
      ? {
          icon: 'border-amber-500/30 bg-amber-500/10 text-amber-800',
          button: 'border-amber-500/40 bg-amber-500/15 text-amber-800 hover:border-amber-400/50 hover:text-foreground',
        }
      : {
          icon: 'border-rose-500/30 bg-rose-500/10 text-rose-700',
          button: 'border-rose-500/40 bg-rose-500/15 text-rose-700 hover:border-rose-400/50 hover:text-foreground',
        };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (!confirming) onCancel();
      }}
      // Chromium closes the dialog on a second Escape in a row without a cancelable event.
      onClose={() => {
        if (confirming) dialogRef.current?.showModal();
        else onCancel();
      }}
      className="m-auto max-h-[calc(100dvh-3rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-border bg-secondary p-5 text-foreground shadow-2xl shadow-black/50 backdrop:bg-foreground/55"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className={cn('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border', toneClasses.icon)}>
            <AlertCircle className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-black tracking-tight text-foreground">{title}</h2>
            <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={confirming}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground/70 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Đóng hộp thoại xác nhận"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {children ? <div className="mt-4">{children}</div> : null}

      {attempted && error ? (
        <div role="alert" className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-700">
          {error}
        </div>
      ) : null}

      <div className="mt-5 flex items-center justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          disabled={confirming}
          className="rounded-lg border border-border bg-background px-4 py-2 text-sm text-foreground/80 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        >
          Hủy
        </button>
        <button
          type="button"
          onClick={() => {
            setAttempted(true);
            onConfirm();
          }}
          disabled={confirming || confirmDisabled}
          className={cn(
            'inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-40',
            toneClasses.button
          )}
        >
          {confirming ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertCircle className="h-4 w-4" />}
          {confirming ? 'Đang xử lý…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
