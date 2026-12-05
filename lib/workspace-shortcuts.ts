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
