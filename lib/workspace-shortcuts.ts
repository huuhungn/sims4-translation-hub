export type WorkspaceShortcutAction =
  | { type: 'apply-suggestion'; index: number }
  | { type: 'copy-source' }
  | { type: 'jump-unapproved'; direction: 1 | -1 };

export type WorkspaceShortcutEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

export type WorkspaceShortcutContext = {
  /** A modal or dialog is open: no shortcut fires. */
  modalOpen: boolean;
  /** Focus is in an input or editable element other than the draft textarea. */
  inOtherEditable: boolean;
};

/** Maps a key event to a workspace editor shortcut, or null when it is not one (or must not fire here). */
export function getWorkspaceShortcutAction(
  event: WorkspaceShortcutEvent,
  context: WorkspaceShortcutContext
): WorkspaceShortcutAction | null {
  if (context.modalOpen || context.inOtherEditable) return null;

  const isMod = event.ctrlKey || event.metaKey;

  if (isMod && !event.shiftKey && !event.altKey && /^[1-9]$/.test(event.key)) {
    return { type: 'apply-suggestion', index: Number(event.key) - 1 };
  }

  if (isMod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
    return { type: 'copy-source' };
  }

  if (event.altKey && !isMod && !event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    return { type: 'jump-unapproved', direction: event.key === 'ArrowDown' ? 1 : -1 };
  }

  return null;
}

/**
 * What has the focus when a plain key (no modifier) is pressed:
 * page = nothing in particular, row = the open-row button of the selected list row, button = any other button (the
 * open-row button of another row included: Enter there opens that row, it must not approve the selected one),
 * control = something that needs the key itself (input, select, link, scroll area, open menu, a panel that took the focus
 * back from a dialog).
 */
export type WorkspaceKeyFocus = 'page' | 'row' | 'button' | 'control';

export function getWorkspaceKeyFocus(target: Element | null): WorkspaceKeyFocus {
  if (target?.matches('[data-dialog-return]')) return 'control';
  if (!target || target.matches('html, body, [tabindex="-1"], [data-virtuoso-scroller]')) return 'page';
  if (target.matches('[data-workspace-row][aria-current]')) return 'row';
  return target.matches('button:not([aria-haspopup])') ? 'button' : 'control';
}

/**
 * Maps a plain key to a list action. Enter on a button must press that button and Tab must leave it, so those two act
 * only while the focus is on the page or a row, and Tab only on a row, or the focus could never reach the toolbar.
 */
export function getWorkspaceRowKeyAction(
  event: WorkspaceShortcutEvent,
  context: { modalOpen: boolean; focus: WorkspaceKeyFocus }
): 'next-row' | 'previous-row' | 'approve' | null {
  const { modalOpen, focus } = context;
  if (modalOpen || focus === 'control' || event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key === 'Tab') return focus !== 'row' ? null : event.shiftKey ? 'previous-row' : 'next-row';
  if (event.shiftKey) return null;
  if (event.key === 'ArrowDown') return 'next-row';
  if (event.key === 'ArrowUp') return 'previous-row';
  return event.key === 'Enter' && focus !== 'button' ? 'approve' : null;
}

/**
 * Index of the nearest row after (direction 1) or before (-1) currentIndex whose status is not approved,
 * or null when there is none. currentIndex -1 means no row is selected. Does not wrap.
 * shortcut: the list carries no per-row blocker or lint data, so "needs attention" means not approved.
 */
export function findNextUnapprovedIndex(
  items: ReadonlyArray<{ status: string }>,
  currentIndex: number,
  direction: 1 | -1
): number | null {
  for (let index = currentIndex + direction; index >= 0 && index < items.length; index += direction) {
    if (items[index].status !== 'approved') return index;
  }

  return null;
}
