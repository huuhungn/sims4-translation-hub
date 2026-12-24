'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Bare modal <dialog>. Mount it to open it: focus starts in the first field and returns to the opener. The page behind
 * is inert, so errors and messages about the dialog belong inside it.
 */
export function ModalDialog(props: {
  labelledBy: string;
  /** While a save runs, Escape does not close the dialog. */
  busy?: boolean;
  /** For dialogs that hold no typed text: a click beside the dialog closes it. */
  closeOnBackdrop?: boolean;
  onClose: () => void;
  className: string;
  children?: ReactNode;
}) {
  const { labelledBy, busy = false, closeOnBackdrop = false, onClose, className, children } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBackdropRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input, textarea')?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      // Both ends of the click: selecting text and letting go beside the dialog must not close it.
      onPointerDown={(event) => {
        pressedBackdropRef.current = event.target === dialogRef.current;
      }}
      onClick={(event) => {
        if (closeOnBackdrop && !busy && pressedBackdropRef.current && event.target === dialogRef.current) onClose();
      }}
      onCancel={(event) => {
        // A file input inside also fires `cancel` when its picker is closed, and it bubbles.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      // Chromium closes the dialog on a second Escape in a row without a cancelable event.
      onClose={() => {
        if (busy) dialogRef.current?.showModal();
        else onClose();
      }}
      className={className}
    >
      {children}
    </dialog>
  );
}
