'use client';

import type { ReactNode } from 'react';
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
    tone = 'danger',
    onCancel,
    onConfirm,
    children,
  } = props;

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
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-foreground/55 px-4 py-6">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-secondary p-5 shadow-2xl shadow-black/50">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={cn('mt-0.5 flex h-10 w-10 items-center justify-center rounded-2xl border', toneClasses.icon)}>
              <AlertCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-black tracking-tight text-foreground">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={confirming}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-foreground/70 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {children ? <div className="mt-4">{children}</div> : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={confirming}
            className="rounded-lg border border-border bg-background px-4 py-2 text-sm text-foreground/80 transition hover:border-ring/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirming || confirmDisabled}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-40',
              toneClasses.button
            )}
          >
            {confirming ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertCircle className="h-4 w-4" />}
            {confirming ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
