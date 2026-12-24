import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FindReplaceModal } from '../components/workspace/FindReplaceModal';
import { WorkspaceConfirmDialog } from '../components/workspace/WorkspaceConfirmDialog';
import { findNextUnapprovedIndex, getMenuFocusIndex, getWorkspaceKeyFocus, getWorkspaceRowKeyAction, getWorkspaceShortcutAction } from '../lib/workspace-shortcuts';

const free = { modalOpen: false, inOtherEditable: false };
const ev = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

// Ctrl/Cmd+1..9 apply the Nth suggestion (0-based index).
assert.deepEqual(getWorkspaceShortcutAction(ev('1', { ctrlKey: true }), free), { type: 'apply-suggestion', index: 0 });
assert.deepEqual(getWorkspaceShortcutAction(ev('9', { metaKey: true }), free), { type: 'apply-suggestion', index: 8 });
assert.equal(getWorkspaceShortcutAction(ev('0', { ctrlKey: true }), free), null);
assert.equal(getWorkspaceShortcutAction(ev('1'), free), null);
assert.equal(getWorkspaceShortcutAction(ev('1', { ctrlKey: true, shiftKey: true }), free), null);
assert.equal(getWorkspaceShortcutAction(ev('1', { ctrlKey: true, altKey: true }), free), null);

// Ctrl/Cmd+Shift+S copies the source text; plain Ctrl+S is left alone.
assert.deepEqual(getWorkspaceShortcutAction(ev('S', { ctrlKey: true, shiftKey: true }), free), { type: 'copy-source' });
assert.deepEqual(getWorkspaceShortcutAction(ev('s', { metaKey: true, shiftKey: true }), free), { type: 'copy-source' });
assert.equal(getWorkspaceShortcutAction(ev('s', { ctrlKey: true }), free), null);

// Alt+M inserts the next missing tag; AltGr (Ctrl+Alt) types a character on some keyboards.
assert.deepEqual(getWorkspaceShortcutAction(ev('m', { altKey: true }), free), { type: 'insert-missing-tag' });
assert.equal(getWorkspaceShortcutAction(ev('m', { altKey: true, ctrlKey: true }), free), null);
assert.equal(getWorkspaceShortcutAction(ev('m'), free), null);

// Alt+ArrowDown/Up jump between rows; other modifier mixes and plain arrows do not.
assert.deepEqual(getWorkspaceShortcutAction(ev('ArrowDown', { altKey: true }), free), { type: 'jump-unapproved', direction: 1 });
assert.deepEqual(getWorkspaceShortcutAction(ev('ArrowUp', { altKey: true }), free), { type: 'jump-unapproved', direction: -1 });
assert.equal(getWorkspaceShortcutAction(ev('ArrowDown'), free), null);
assert.equal(getWorkspaceShortcutAction(ev('ArrowDown', { altKey: true, ctrlKey: true }), free), null);
assert.equal(getWorkspaceShortcutAction(ev('ArrowDown', { altKey: true, shiftKey: true }), free), null);

// Nothing fires with a modal open or while typing in another input.
for (const context of [
  { modalOpen: true, inOtherEditable: false },
  { modalOpen: false, inOtherEditable: true },
]) {
  assert.equal(getWorkspaceShortcutAction(ev('1', { ctrlKey: true }), context), null);
  assert.equal(getWorkspaceShortcutAction(ev('s', { ctrlKey: true, shiftKey: true }), context), null);
  assert.equal(getWorkspaceShortcutAction(ev('ArrowUp', { altKey: true }), context), null);
}

// findNextUnapprovedIndex skips approved rows, does not wrap, and starts from -1 when nothing is selected.
const rows = ['approved', 'draft', 'approved', 'approved', 'needs_review', 'approved'].map((status) => ({ status }));
assert.equal(findNextUnapprovedIndex(rows, 0, 1), 1);
assert.equal(findNextUnapprovedIndex(rows, 1, 1), 4);
assert.equal(findNextUnapprovedIndex(rows, 4, 1), null);
assert.equal(findNextUnapprovedIndex(rows, 4, -1), 1);
assert.equal(findNextUnapprovedIndex(rows, 1, -1), null);
assert.equal(findNextUnapprovedIndex(rows, -1, 1), 1);
assert.equal(findNextUnapprovedIndex([], -1, 1), null);

// Plain keys on the list. Regression: with the bulk-delete confirm dialog open, Enter bulk-approved the selected rows.
const page = { modalOpen: false, focus: 'page' } as const;
for (const focus of ['page', 'button', 'control'] as const) {
  for (const key of ['Enter', 'Tab', 'ArrowDown', 'ArrowUp']) {
    assert.equal(getWorkspaceRowKeyAction(ev(key), { modalOpen: true, focus }), null, `${key} on ${focus} with a dialog open`);
  }
}
assert.equal(getWorkspaceRowKeyAction(ev('Enter'), page), 'approve');
// Enter presses the focused button or link; it must not approve a row instead.
assert.equal(getWorkspaceRowKeyAction(ev('Enter'), { ...page, focus: 'button' }), null);
assert.equal(getWorkspaceRowKeyAction(ev('Enter'), { ...page, focus: 'control' }), null);
assert.equal(getWorkspaceRowKeyAction(ev('Enter', { ctrlKey: true }), page), null);
// Regression: Tab moved rows everywhere, so the focus could never reach the toolbar.
for (const focus of ['page', 'button', 'control'] as const) {
  assert.equal(getWorkspaceRowKeyAction(ev('Tab'), { ...page, focus }), null);
  assert.equal(getWorkspaceRowKeyAction(ev('Tab', { shiftKey: true }), { ...page, focus }), null);
}
assert.equal(getWorkspaceRowKeyAction(ev('ArrowDown'), page), 'next-row');
assert.equal(getWorkspaceRowKeyAction(ev('ArrowUp'), { ...page, focus: 'button' }), 'previous-row');
assert.equal(getWorkspaceRowKeyAction(ev('ArrowDown'), { ...page, focus: 'control' }), null);
assert.equal(getWorkspaceRowKeyAction(ev('ArrowDown', { altKey: true }), page), null);

// What the focus is on. The stub answers the simple selectors the function uses: tag, [attr], [attr="value"], :not([attr]).
const element = (tag: string, attributes: Record<string, string> = {}) => ({
  matches: (selectors: string) =>
    selectors.split(', ').some((selector) => {
      const positive = selector.replace(/:not\(\[([\w-]+)\]\)/g, (_, name: string) => (name in attributes ? '[never-set]' : ''));
      const [, wantedTag] = /^(\w*)/.exec(positive)!;
      return (
        (!wantedTag || wantedTag === tag) &&
        [...positive.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(
          ([, name, value]) => name in attributes && (value === undefined || attributes[name] === value)
        )
      );
    }),
}) as unknown as Element;
assert.equal(getWorkspaceKeyFocus(null), 'page');
assert.equal(getWorkspaceKeyFocus(element('body')), 'page');
assert.equal(getWorkspaceKeyFocus(element('button', { 'data-workspace-row': '', 'aria-current': 'true' })), 'page');
// Regression: Enter on the open-row button of another row approved the selected row.
assert.equal(getWorkspaceKeyFocus(element('button', { 'data-workspace-row': '' })), 'button');
assert.equal(getWorkspaceKeyFocus(element('button')), 'button');
assert.equal(getWorkspaceKeyFocus(element('button', { 'aria-haspopup': 'listbox' })), 'control');
assert.equal(getWorkspaceKeyFocus(element('input')), 'control');
// The heading or list that takes the focus from a button or dialog is not the page: a second Enter must not approve a row.
assert.equal(getWorkspaceKeyFocus(element('h1', { tabindex: '-1' })), 'button');

// The page ignores its keys while `dialog[open]` matches, so its dialogs have to be real <dialog> elements.
const dialogMarkup = renderToStaticMarkup(
  createElement(WorkspaceConfirmDialog, {
    isOpen: true,
    title: 'Title',
    description: 'Description',
    confirmLabel: 'Confirm',
    confirming: false,
    onCancel: () => undefined,
    onConfirm: () => undefined,
  })
);
assert.match(dialogMarkup, /^<dialog [^>]*aria-labelledby=/);
const noop = () => undefined;
const findReplaceProps = {
  isOpen: true,
  findWhat: '',
  replaceWith: '',
  matchCase: false,
  includeProtectedSyntax: false,
  replacing: false,
  previewMatches: 0,
  previewRows: 0,
  skippedProtectedMatches: 0,
  scopeLabel: 'Scope',
  hasUnsavedReplacements: false,
  onFindWhatChange: noop,
  onReplaceWithChange: noop,
  onMatchCaseChange: noop,
  onIncludeProtectedSyntaxChange: noop,
  onClearUnsavedReplacements: noop,
  onClose: noop,
  onReplaceAll: noop,
};
assert.match(renderToStaticMarkup(createElement(FindReplaceModal, findReplaceProps)), /^<dialog [^>]*aria-labelledby=/);
assert.equal(renderToStaticMarkup(createElement(FindReplaceModal, { ...findReplaceProps, isOpen: false })), '');

assert.equal(getMenuFocusIndex('ArrowDown', -1, 3), 0);
assert.equal(getMenuFocusIndex('ArrowDown', 2, 3), 2);
assert.equal(getMenuFocusIndex('ArrowUp', 0, 3), 0);
assert.equal(getMenuFocusIndex('End', 0, 3), 2);
assert.equal(getMenuFocusIndex('Home', 2, 3), 0);
assert.equal(getMenuFocusIndex('Enter', 1, 3), null);
assert.equal(getMenuFocusIndex('ArrowDown', -1, 0), null);

console.log('workspace-shortcuts tests passed');
