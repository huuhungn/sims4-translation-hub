import assert from 'node:assert/strict';
import { readModuleSource } from './_lib/module-source';
import { bulkApprovalUndoSchema, toBulkApprovalUndoEntries } from '../lib/bulk-approval-undo';

// Entries cover exactly the rows the approve changed, with the status each had before and the version it wrote.
assert.deepEqual(
  toBulkApprovalUndoEntries({
    approvedIds: [1002, 1003],
    updated: [
      { id: 1002, version: 4 },
      { id: 1003, version: 7 },
    ],
    previousStatuses: [
      { id: 1002, status: 'ai_translated' },
      { id: 1003, status: 'needs_review' },
    ],
  }),
  [
    { id: 1002, previousStatus: 'ai_translated', approvedVersion: 4 },
    { id: 1003, previousStatus: 'needs_review', approvedVersion: 7 },
  ]
);

// A row the server skipped, a row with no known previous status, and an older server without previousStatuses give no entry.
assert.deepEqual(
  toBulkApprovalUndoEntries({
    approvedIds: [1, 2],
    updated: [{ id: 1, version: 2 }],
    previousStatuses: [{ id: 2, status: 'rejected' }],
  }),
  []
);
assert.deepEqual(toBulkApprovalUndoEntries({ approvedIds: [1], updated: [{ id: 1, version: 2 }] }), []);

// The API refuses to "restore" a row to approved and caps a request at 1000 rows.
assert.equal(bulkApprovalUndoSchema.safeParse({ entries: [{ id: 1, previousStatus: 'approved', approvedVersion: 2 }] }).success, false);
assert.equal(bulkApprovalUndoSchema.safeParse({ entries: [{ id: 1, previousStatus: 'pending', approvedVersion: 2 }] }).success, true);
assert.equal(bulkApprovalUndoSchema.safeParse({ entries: [] }).success, false);
assert.equal(
  bulkApprovalUndoSchema.safeParse({
    entries: Array.from({ length: 1001 }, (_, i) => ({ id: i + 1, previousStatus: 'pending', approvedVersion: 2 })),
  }).success,
  false
);

// The workspace undo posts the entries built from the bulk-approve response to the revert endpoint.
const page = readModuleSource('app/workspace/page.tsx');
assert.match(page, /const undoEntries = toBulkApprovalUndoEntries\(data\)/);
assert.match(page, /const handleUndoBulkApprove = async[\s\S]{0,400}workspaceApi\.revertBulkApprove\(entries\)/);
assert.match(page, /body: JSON\.stringify\(\{ entries \}\)/);
assert.doesNotMatch(page, /const handleUndoBulkApprove = async[\s\S]{0,400}(bulk-unapprove|bulkUnapprove)/);

// The service reverts only rows still approved at the version the approve wrote.
const service = readModuleSource('services/workspace.service.ts');
assert.match(service, /eq\(translations\.status, 'approved'\),\s*eq\(translations\.version, entry\.approvedVersion\)/);
assert.match(service, /previousStatuses: approvable\.map\(\(row\) => \(\{ id: row\.id, status: row\.status \}\)\)/);

console.log('bulk-approval-undo: ok');
