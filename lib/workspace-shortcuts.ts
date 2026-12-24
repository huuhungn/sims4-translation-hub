export type WorkspaceShortcutAction =
  | { type: 'apply-suggestion'; index: number }
  | { type: 'copy-source' }
  | { type: 'insert-missing-tag' }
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

  if (event.altKey && !isMod && !event.shiftKey && event.key.toLowerCase() === 'm') {
    return { type: 'insert-missing-tag' };
  }

  if (event.altKey && !isMod && !event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    return { type: 'jump-unapproved', direction: event.key === 'ArrowDown' ? 1 : -1 };
  }

  return null;
}

/**
 * What has the focus when a plain key (no modifier) is pressed:
 * page = nothing in particular, or the open-row button of the selected list row,
 * button = any other button (the open-row button of another row included: Enter there opens that row, it must not approve
 * the selected one), or a tabindex="-1" place that took the focus from a button or dialog that went away,
 * control = something that needs the key itself (input, select, link, scroll area, open menu).
 */
export type WorkspaceKeyFocus = 'page' | 'button' | 'control';

export function getWorkspaceKeyFocus(target: Element | null): WorkspaceKeyFocus {
  if (!target || target.matches('html, body, [data-virtuoso-scroller], [data-workspace-row][aria-current]')) return 'page';
  return target.matches('button:not([aria-haspopup]), [tabindex="-1"]') ? 'button' : 'control';
}

/** Maps a plain key to a list action. Enter on a button must press that button, so it approves only from the page. */
export function getWorkspaceRowKeyAction(
  event: WorkspaceShortcutEvent,
  context: { modalOpen: boolean; focus: WorkspaceKeyFocus }
): 'next-row' | 'previous-row' | 'approve' | null {
  const { modalOpen, focus } = context;
  if (modalOpen || focus === 'control' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.key === 'ArrowDown') return 'next-row';
  if (event.key === 'ArrowUp') return 'previous-row';
  return event.key === 'Enter' && focus === 'page' ? 'approve' : null;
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

/** Which option of an open filter menu a key moves the focus to; null when the key is not for the menu. */
export function getMenuFocusIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowDown') return Math.min(current + 1, count - 1);
  if (key === 'ArrowUp') return Math.max(current - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
