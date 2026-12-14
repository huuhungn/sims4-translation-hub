// Run: npm run test:focus-handoff
import assert from 'node:assert/strict';
import { readModuleSource } from './_lib/module-source';
import { handOffFocus } from '../hooks/workspace/focus-handoff';

function target(isConnected = true) {
  const calls: Array<FocusOptions | undefined> = [];
  return { isConnected, calls, focus: (options?: FocusOptions) => void calls.push(options) };
}

const button = { id: 'undo' };

// The leaving button holds focus: the list takes it, without scrolling the page.
const list = target();
const heading = target();
assert.equal(handOffFocus(button, [list, heading], button), true);
assert.deepEqual(list.calls, [{ preventScroll: true }]);
assert.equal(heading.calls.length, 0);

// The list is not on the page (empty state): the heading takes focus instead.
const detachedList = target(false);
const heading2 = target();
assert.equal(handOffFocus(button, [detachedList, null, heading2], button), true);
assert.equal(detachedList.calls.length, 0);
assert.equal(heading2.calls.length, 1);

// Focus is elsewhere (a mouse user, or the user moved on): nothing is stolen.
const list3 = target();
assert.equal(handOffFocus(button, [list3], { id: 'search' }), false);
assert.equal(list3.calls.length, 0);
assert.equal(handOffFocus(null, [list3], null), false);

// No target left on the page: nothing to do.
assert.equal(handOffFocus(button, [null, target(false)], button), false);

// The workspace page wires the undo button to the hand-off and keeps it focusable while the undo runs.
const page = readModuleSource('app/workspace/page.tsx');
assert.match(page, /ref=\{bulkApproveUndoButtonRef\}/);
assert.match(page, /handOffFocus\(button, \[workspaceListRef\.current, workspaceHeadingRef\.current\]\)/);
assert.match(page, /aria-disabled=\{undoingBulkApprove\}/);
assert.match(page, /ref=\{workspaceListRef\}\s+tabIndex=\{-1\}/);
// Both targets are named or visible when they take focus: the list is a named region, the heading shows a focus ring.
assert.match(page, /ref=\{workspaceListRef\}\s+tabIndex=\{-1\}\s+role="region"\s+aria-label="Danh sách chuỗi"/);
assert.match(page, /ref=\{workspaceHeadingRef\}\s+tabIndex=\{-1\}\s+className="[^"]*focus-visible:ring-2[^"]*"/);
assert.doesNotMatch(page, /ref=\{workspaceHeadingRef\}\s+tabIndex=\{-1\}\s+className="[^"]*focus:outline-none/);

console.log('focus hand-off tests passed');
