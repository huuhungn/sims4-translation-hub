import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import type { WorkspaceConfirmDialogState } from '../app/workspace/_lib/types';
// The hook calls no React hook, so it runs outside a component; the alias keeps the rules-of-hooks lint quiet.
import { useConfirmDialog as confirmDialogOf } from '../hooks/workspace/useConfirmDialog';

// Every side effect of a confirmed dialog, in order. The traces were recorded from the chain of `if` blocks before the
// handler map replaced it (W9-04c).

type Dialog = NonNullable<WorkspaceConfirmDialogState>;
type Action = Dialog['action'];
type Case = { name: string; dialog: object; answer?: unknown; trace: string[] };

/** What an updater function gets as the current state. */
const STATE: Record<string, unknown> = {
  setItems: [{ id: 'target:7' }, { id: 'target:8' }],
  setSuggestions: [{ id: 5 }, { id: 6 }],
  setSelectedIds: ['target:7', 'target:8'],
  setFocusedExternalItem: { id: 'target:7' },
  setEditingSuggestionId: 5,
};

const trace: string[] = [];
let answer: () => Response;
const realFetch = globalThis.fetch;

beforeEach(() => {
  trace.length = 0;
  globalThis.fetch = async (input, init) => {
    trace.push(`${init?.method} ${String(input)}${init?.body ? ` ${String(init.body)}` : ''}`);
    return answer();
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const confirm = async (dialog: object | null, queue: () => Promise<unknown> = async () => ({ bulkJobId: 'job-1' })) => {
  const deps = new Proxy({} as Parameters<typeof confirmDialogOf>[0], {
    get: (_target, name: string) => {
      if (name === 'confirmDialog') return dialog;
      if (name === 'totalItems') return 38;
      return (...args: unknown[]) => {
        const values = args.map((arg) => JSON.stringify(typeof arg === 'function' ? arg(STATE[name]) : arg));
        trace.push([name, ...values].join(' '));
        return name.startsWith('queue') ? queue() : undefined;
      };
    },
  });
  await confirmDialogOf(deps).handleConfirmDialog();
};

const START = ['setErrorMessage null', 'setSuccessMessage null'];
const CLOSE = 'setConfirmDialog null';
const BULK_AI_END = ['setBulkBatchTranslating false', 'setBulkEvaluateApproving false', 'setBulkEvaluating false'];

const cases: Record<Action, Case[]> = {
  'delete-suggestion': [
    {
      name: 'takes the suggestion out of the list',
      dialog: { suggestionId: 5 },
      answer: { deletedId: 5 },
      trace: [
        'setDeletingSuggestionId 5', 'DELETE /api/workspace/suggestions/5', 'setSuggestions [{"id":6}]',
        'setEditingSuggestionId null', 'setSuccessMessage "Đã xóa gợi ý."', CLOSE, 'setDeletingSuggestionId null',
      ],
    },
    {
      name: 'applies the row the server sent back',
      dialog: { suggestionId: 6 },
      answer: { deletedId: 6, workspaceRow: { id: 'target:7' } },
      trace: [
        'setDeletingSuggestionId 6', 'DELETE /api/workspace/suggestions/6', 'applyWorkspaceRowSnapshot {"id":"target:7"}',
        'setEditingSuggestionId 5', 'setSuccessMessage "Đã xóa gợi ý."', CLOSE, 'setDeletingSuggestionId null',
      ],
    },
  ],
  'delete-translation': [
    {
      name: 'only explains a row without a translation',
      dialog: { translationId: null },
      trace: ['setErrorMessage "Dòng này chưa có bản dịch để xóa."', CLOSE],
    },
    {
      name: 'moves on when the row is gone',
      dialog: { translationId: 7 },
      answer: { id: 7 },
      trace: [
        'setDeleting true', 'DELETE /api/workspace/strings/7', 'removeItemAndAdvance "target:7"',
        'setSelectedIds ["target:8"]', 'setSuccessMessage "Đã xóa chuỗi."', CLOSE, 'setDeleting false',
      ],
    },
    {
      name: 'puts the source row in place of the deleted one',
      dialog: { translationId: 7 },
      answer: { id: 7, replacement: { id: 'source:a' } },
      trace: [
        'setDeleting true', 'DELETE /api/workspace/strings/7', 'setItems [{"id":"source:a"},{"id":"target:8"}]',
        'setSelectedIds ["source:a","target:8"]', 'setFocusedExternalItem {"id":"source:a"}', 'setSelectedId "source:a"',
        'setDetail {"id":"source:a"}', 'setSuggestions []', 'setSuccessMessage "Đã xóa chuỗi."', CLOSE, 'setDeleting false',
      ],
    },
  ],
  'cancel-remaining': [
    {
      name: 'reports what was stopped and refreshes',
      dialog: {},
      answer: { cancelledCount: 9, cancelledQueuedCount: 2, activeUntouchedCount: 1, failedSuggestionCount: 3 },
      trace: [
        'setCancellingQueue true', 'POST /api/workspace/queue-cancel',
        'setSuccessMessage "Đã dừng 2 tác vụ đang chờ, 3 gợi ý AI tạm. 1 tác vụ đang chạy vẫn được giữ nguyên."',
        'resumeQueuePolling', 'refreshSuggestions', 'refreshDetail', CLOSE, 'setCancellingQueue false',
      ],
    },
    {
      name: 'says when nothing was waiting',
      dialog: {},
      answer: { cancelledCount: 0 },
      trace: [
        'setCancellingQueue true', 'POST /api/workspace/queue-cancel',
        'setSuccessMessage "Không có tác vụ AI nào đang chờ."',
        'resumeQueuePolling', 'refreshSuggestions', 'refreshDetail', CLOSE, 'setCancellingQueue false',
      ],
    },
  ],
  'bulk-ai': [
    {
      name: 'queues a translation of the filter scope',
      dialog: { operation: 'batch_translate' },
      trace: [
        'setBulkBatchTranslating true', 'queueBatchTranslateFilterScope', 'clearSelection',
        'setSuccessMessage "Đã xếp hàng dịch AI hàng loạt cho 38 dòng khớp bộ lọc. Theo dõi tác vụ job-1 trong Tác vụ AI."',
        'resumeQueuePolling', CLOSE, ...BULK_AI_END,
      ],
    },
    {
      name: 'queues a scoring that approves',
      dialog: { operation: 'evaluate_approve' },
      trace: [
        'setBulkEvaluateApproving true', 'queueEvaluationFilterScope {"autoApprove":true,"forceApprove":true}', 'clearSelection',
        'setSuccessMessage "Đã xếp hàng chấm điểm + duyệt hàng loạt cho 38 dòng khớp bộ lọc. Theo dõi tác vụ job-1 trong Tác vụ AI."',
        'resumeQueuePolling', CLOSE, ...BULK_AI_END,
      ],
    },
    {
      name: 'queues a scoring that approves nothing',
      dialog: { operation: 'evaluate' },
      trace: [
        'setBulkEvaluating true', 'queueEvaluationFilterScope {"autoApprove":false,"forceApprove":false}', 'clearSelection',
        'setSuccessMessage "Đã xếp hàng chấm điểm AI hàng loạt cho 38 dòng khớp bộ lọc. Theo dõi tác vụ job-1 trong Tác vụ AI."',
        'resumeQueuePolling', CLOSE, ...BULK_AI_END,
      ],
    },
  ],
  'bulk-delete': [
    {
      name: 'removes the listed rows',
      dialog: { request: { ids: [7, 8] } },
      answer: { deletedCount: 1, deletedIds: [7] },
      trace: [
        'setBulkDeleting true', 'POST /api/workspace/strings/bulk-delete {"ids":[7,8]}', 'applyBulkRemoval ["target:7"]',
        'setSuccessMessage "Đã xóa 1 chuỗi đã chọn."', CLOSE, 'setBulkDeleting false',
      ],
    },
    {
      name: 'resets the page after a whole scope, and sends the token',
      dialog: { request: { scope: 'all', filters: { fileId: 'f' }, confirmationToken: 't' } },
      answer: { deletedCount: 25, skippedProtected: 13 },
      trace: [
        'setBulkDeleting true',
        'POST /api/workspace/strings/bulk-delete {"scope":"all","filters":{"fileId":"f"},"confirmationToken":"t"}',
        'clearSelection', 'clearEditorState', 'setItems []', 'setPendingTextOverrides {}', 'setHistoryStack []',
        'setFutureStack []', 'refreshWorkspaceData {"list":true,"detail":true,"suggestions":true}',
        'setSuccessMessage "Đã xóa 25 chuỗi trên toàn bộ phạm vi Không gian dịch. Giữ lại 13 chuỗi đã duyệt hoặc đã sửa tay (không xóa hàng loạt được)."',
        CLOSE, 'setBulkDeleting false',
      ],
    },
  ],
};

for (const [action, list] of Object.entries(cases)) {
  for (const { name, dialog, answer: data, trace: expected } of list) {
    test(`${action}: ${name}`, async () => {
      answer = () => Response.json({ success: true, data });
      await confirm({ action, ...dialog });
      assert.deepEqual(trace, [...START, ...expected]);
    });
  }

  test(`${action}: a refusal shows the message, keeps the dialog open and ends the busy state`, async () => {
    const last = list[list.length - 1];
    answer = () => Response.json({ success: false, error: { message: 'server says no' } }, { status: 400 });
    await confirm({ action, ...last.dialog }, async () => {
      throw new Error('server says no');
    });
    const busyAndRequest = last.trace.slice(0, 2);
    const end = action === 'bulk-ai' ? BULK_AI_END : last.trace.slice(-1);
    assert.deepEqual(trace, [...START, ...busyAndRequest, 'setErrorMessage "server says no"', ...end]);
  });
}

test('no open dialog does nothing, and an unknown action only clears the messages', async () => {
  await confirm(null);
  assert.deepEqual(trace, []);
  await confirm({ action: 'something-else' });
  assert.deepEqual(trace, START);
});
