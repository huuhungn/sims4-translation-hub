'use client';

import { useId, type ReactNode } from 'react';
import { ModalDialog } from './ModalDialog';

/** Modal shell for an edit form: ModalDialog with a heading and a place for the error. */
export function AdminFormDialog(props: {
  eyebrow?: string;
  title: string;
  /** Why the last save failed. Shown here because the page behind an open dialog is inert. */
  error?: string | null;
  /** While a save runs, Escape does not close the dialog. */
  busy?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { eyebrow, title, error, busy, onClose, children } = props;
  const titleId = useId();

  return (
    <ModalDialog
      labelledBy={titleId}
      busy={busy}
      onClose={onClose}
      className="m-auto max-h-[calc(100dvh-3rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-border bg-background text-foreground shadow-2xl shadow-foreground/10 backdrop:bg-foreground/45"
    >
      <div className="border-b border-border px-5 py-4">
        {eyebrow ? <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">{eyebrow}</div> : null}
        <h2 id={titleId} className="mt-1 text-lg font-bold text-foreground">{title}</h2>
      </div>
      {error ? (
        <div role="alert" className="mx-5 mt-5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-700">
          {error}
        </div>
      ) : null}
      {children}
    </ModalDialog>
  );
}
