// A queue item must not repaint the status of a row that a refine or a generation leaves as it is (W11-05b3).
import assert from 'node:assert/strict';
import test from 'node:test';
import { getQueueItemRowPatch } from '../app/workspace/_lib/queue-status';
import type { WorkspaceDisplayStatus } from '../contracts/workspace';
import type { QueueStatusItem } from '../hooks/workspace/useWorkspaceQueueState';

const item = (overrides: Partial<QueueStatusItem> = {}) =>
  ({ translationId: 1, rowId: 'target:1', suggestionId: 9, taskKind: 'generation', state: 'generating', ...overrides }) as QueueStatusItem;
const status = (current: WorkspaceDisplayStatus, overrides?: Partial<QueueStatusItem>) =>
  getQueueItemRowPatch(item(overrides), { displayStatus: current }).displayStatus;

test('only an untranslated row gets the AI-suggested status from the queue', () => {
  for (const state of ['queued', 'generating', 'completed', 'failed'] as const) {
    for (const current of ['approved', 'draft', 'needs_review', 'rejected', 'ai_suggested'] as const) {
      assert.equal(status(current, { state }), current, `${current} ${state}`);
    }
  }
  assert.equal(status('not_translated'), 'ai_suggested');
  assert.equal(status('not_translated', { state: 'failed' }), 'not_translated');
  assert.equal(status('not_translated', { taskKind: 'evaluation' }), 'not_translated');
});

test('the row patch still follows the queue', () => {
  const approved = { displayStatus: 'approved' } as const;
  assert.deepEqual(getQueueItemRowPatch(item(), approved), {
    aiProcessing: true, aiProcessingSuggestionId: 9, hasSuggestions: true, displayStatus: 'approved',
  });
  assert.deepEqual(getQueueItemRowPatch(item({ taskKind: 'evaluation', state: 'completed', suggestionId: null }), approved), {
    aiProcessing: false, aiProcessingSuggestionId: null, displayStatus: 'approved',
  });
});
