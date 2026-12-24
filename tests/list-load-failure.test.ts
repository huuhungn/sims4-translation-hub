import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminFormDialog } from '../components/admin/AdminFormDialog';
import { getFailedListState } from '../hooks/workspace/useWorkspaceList';

test('a failed reload keeps the loaded rows usable and says that they are old', () => {
  const state = getFailedListState({ hasItems: true, timedOut: false, error: new Error('HTTP 500') });
  assert.equal(state.kind, 'ready');
  assert.match(state.kind === 'ready' ? (state.refreshError ?? '') : '', /^HTTP 500\. Đang giữ trang đã tải gần nhất/);
});

test('a reload that times out names the timeout', () => {
  const state = getFailedListState({ hasItems: true, timedOut: true, error: new Error('aborted') });
  assert.match(state.kind === 'ready' ? (state.refreshError ?? '') : '', /quá thời gian.*Đang giữ trang đã tải gần nhất/);
});

test('a failed first load is an error without rows', () => {
  assert.deepEqual(getFailedListState({ hasItems: false, timedOut: false, error: new Error('HTTP 500') }), {
    kind: 'error',
    message: 'HTTP 500',
  });
});

test('the form dialog is named by its title and shows why the save failed', () => {
  const html = renderToStaticMarkup(
    createElement(
      AdminFormDialog,
      {
        eyebrow: 'Sửa thuật ngữ',
        title: 'Cập nhật hướng dẫn thuật ngữ',
        error: 'Không lưu được thuật ngữ.',
        onClose: () => undefined,
      },
      createElement('input')
    )
  );
  const titleId = html.match(/<dialog aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(titleId && html.includes(`<h2 id="${titleId}"`));
  assert.match(html, /role="alert"[^>]*>Không lưu được thuật ngữ\./);
});
