import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import * as api from '../app/workspace/_lib/workspace-api';

// What each call of the workspace page puts on the wire. The expected values were copied from the page's own fetch
// calls before they moved into this client (W9-02); NET-CHECK compares no headers, so they are pinned here.

type Sent = { url: string; init: RequestInit | undefined };
type Case = [name: string, call: () => Promise<unknown>, url: string, init: RequestInit | undefined, fallback: string];

const JSON_ONLY = { 'Content-Type': 'application/json' };
const EDITOR = { 'x-editor-id': 'admin@sims4.local' };
const EDITOR_JSON = { ...JSON_ONLY, ...EDITOR };
const NO_STORE: RequestInit = { cache: 'no-store' };
const send = (method: string, headers: Record<string, string>, body: unknown): RequestInit => ({
  method,
  headers,
  body: JSON.stringify(body),
});
const { signal } = new AbortController();

const sent: Sent[] = [];
let answer: () => Response;
const realFetch = globalThis.fetch;
const realConsoleError = console.error;

beforeEach(() => {
  sent.length = 0;
  globalThis.fetch = async (input, init) => {
    sent.push({ url: String(input), init });
    return answer();
  };
  console.error = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realConsoleError;
});

const DATA = [{ marker: true }];
const selection = { mode: 'filter' as const, filters: { projectId: 'p', packs: ['EP01'], status: undefined } };

const cases: Case[] = [
  ['accepted glossary of a project', () => api.fetchAcceptedGlossary('p 1', signal),
    '/api/glossary?pageSize=200&status=accepted&projectId=p+1', { ...NO_STORE, signal }, 'Không tải được bảng thuật ngữ.'],
  ['accepted glossary without a project', () => api.fetchAcceptedGlossary(null, signal),
    '/api/glossary?pageSize=200&status=accepted', { ...NO_STORE, signal }, 'Không tải được bảng thuật ngữ.'],
  ['focus target', () => api.resolveFocusTarget(new URLSearchParams({ focusTranslationId: '7' }), signal),
    '/api/workspace/focus?focusTranslationId=7', { ...NO_STORE, signal }, 'Không xác định được dòng cần mở trong Không gian dịch.'],
  ['approved counts', () => api.fetchApprovedCounts(),
    '/api/workspace/approved-counts', NO_STORE, 'Không tải được số chuỗi đã duyệt.'],
  ['sync from the dictionary', () => api.syncFromDictionary('f'),
    '/api/workspace/sync-from-dictionary', send('POST', JSON_ONLY, { fileId: 'f' }), 'Không đồng bộ được Không gian dịch từ Từ điển.'],
  ['approved quality audit', () => api.fetchApprovedQualityAudit(),
    '/api/workspace/approved-quality-audit?maxFindings=1000', NO_STORE, 'Không tải được kết quả kiểm tra chất lượng dòng đã duyệt'],
  ['evaluate listed rows', () => api.queueEvaluation({ translationIds: [1, 2], autoApprove: true, forceApprove: false, rowTimeoutMs: undefined, chunkSize: 1 }),
    '/api/workspace/evaluate', send('POST', EDITOR_JSON, { translationIds: [1, 2], autoApprove: true, forceApprove: false, chunkSize: 1 }), 'Không xếp hàng được tác vụ chấm điểm AI'],
  ['evaluate the filter scope', () => api.queueEvaluation({ selection, autoApprove: false, forceApprove: false }),
    '/api/workspace/evaluate', send('POST', EDITOR_JSON, { selection, autoApprove: false, forceApprove: false }), 'Không xếp hàng được việc chấm điểm AI hàng loạt'],
  ['translate listed rows (no editor id)', () => api.queueBatchTranslate({ translationIds: [1] }),
    '/api/workspace/batch-translate', send('POST', JSON_ONLY, { translationIds: [1] }), 'Không xếp hàng được tác vụ dịch AI hàng loạt'],
  ['translate the filter scope', () => api.queueBatchTranslate({ selection }),
    '/api/workspace/batch-translate', send('POST', EDITOR_JSON, { selection }), 'Không xếp hàng được việc dịch AI hàng loạt'],
  ['create a suggestion', () => api.createSuggestion('source:a/b', { projectId: 'p', fileId: 'f' }, { suggestedText: 't', source: 'human', sourceId: undefined, targetLocale: 'Vietnamese' }),
    '/api/workspace/strings/source%3Aa%2Fb/suggestions?projectId=p&fileId=f', send('POST', EDITOR_JSON, { suggestedText: 't', source: 'human', targetLocale: 'Vietnamese' }), 'Không tạo được gợi ý'],
  ['generate an AI suggestion', () => api.generateAiSuggestion('target:1', { projectId: null, fileId: null }),
    '/api/workspace/strings/target%3A1/generate-ai-suggestion', send('POST', EDITOR_JSON, {}), 'Không tạo được gợi ý AI'],
  ['refine a suggestion', () => api.refineSuggestion('target:1', 5),
    '/api/workspace/strings/target%3A1/refine-suggestion', send('POST', EDITOR_JSON, { suggestionId: 5 }), 'Không viết lại được phương án theo lỗi AI nêu'],
  ['approve a suggestion', () => api.approveSuggestion(5),
    '/api/workspace/suggestions/5/approve', { method: 'POST', headers: EDITOR, body: undefined }, 'Không duyệt được gợi ý'],
  ['approve a suggestion despite warnings', () => api.approveSuggestion(5, 'why'),
    '/api/workspace/suggestions/5/approve', send('POST', EDITOR_JSON, { warningOverrideReason: 'why' }), 'Không duyệt được gợi ý'],
  ['delete a suggestion', () => api.deleteSuggestion(5),
    '/api/workspace/suggestions/5', { method: 'DELETE', headers: EDITOR }, 'Không xóa được gợi ý'],
  ['evaluate one text', () => api.evaluateSuggestion({ projectId: 'p', englishText: 'e', vietnameseText: 'v' }),
    '/api/workspace/evaluate-single', send('POST', EDITOR_JSON, { projectId: 'p', englishText: 'e', vietnameseText: 'v' }), 'Không chấm điểm được gợi ý'],
  ['clear scores', () => api.clearEvaluationScores({ translationId: 1, optionKey: 'suggestion:5' }),
    '/api/workspace/evaluation-scores', send('DELETE', EDITOR_JSON, { translationId: 1, optionKey: 'suggestion:5' }), 'Không xóa được điểm chấm AI'],
  ['dismiss a lint warning', () => api.setLintDismissal(1, true, { code: 'c', sourceText: 's', targetText: 't' }),
    '/api/workspace/strings/1/lint-dismissals', send('POST', EDITOR_JSON, { code: 'c', sourceText: 's', targetText: 't' }), 'Không lưu được thao tác bỏ qua cảnh báo'],
  ['restore a lint warning', () => api.setLintDismissal(1, false, { code: 'c', sourceText: 's', targetText: 't' }),
    '/api/workspace/strings/1/lint-dismissals', send('DELETE', EDITOR_JSON, { code: 'c', sourceText: 's', targetText: 't' }), 'Không lưu được thao tác bỏ qua cảnh báo'],
  ['unapprove a string', () => api.unapproveString(1),
    '/api/workspace/strings/1/unapprove', { method: 'POST', headers: EDITOR_JSON }, 'Không bỏ duyệt được bản dịch'],
  ['delete a string', () => api.deleteString(1),
    '/api/workspace/strings/1', { method: 'DELETE', headers: EDITOR }, 'Không xóa được bản dịch'],
  ['delete a memory entry', () => api.deleteSemanticMemory(9),
    '/api/workspace/memory/9', { method: 'DELETE', headers: EDITOR }, 'Không xóa được bản ghi bộ nhớ vector.'],
  ['approve rows', () => api.bulkApprove([1, 2]),
    '/api/workspace/strings/bulk-approve', send('POST', EDITOR_JSON, { ids: [1, 2] }), 'Không duyệt hàng loạt được các bản dịch'],
  ['approve the best options', () => api.bulkApproveBest([1, 2]),
    '/api/workspace/strings/bulk-approve-best', send('POST', EDITOR_JSON, { ids: [1, 2] }), 'Không duyệt hàng loạt được phương án tốt nhất'],
  ['undo a bulk approve', () => api.revertBulkApprove([]),
    '/api/workspace/strings/bulk-approve/revert', send('POST', EDITOR_JSON, { entries: [] }), 'Không hoàn tác được lần duyệt hàng loạt.'],
  ['unapprove rows', () => api.bulkUnapprove([1, 2]),
    '/api/workspace/strings/bulk-unapprove', send('POST', EDITOR_JSON, { ids: [1, 2] }), 'Không bỏ duyệt hàng loạt được các bản dịch'],
  ['count a scope delete', () => api.confirmBulkDelete({ scope: 'all', filters: { fileId: 'f' } }),
    '/api/workspace/strings/bulk-delete/confirmation', send('POST', EDITOR_JSON, { scope: 'all', filters: { fileId: 'f' } }), 'Không đếm được số chuỗi sẽ xóa'],
  ['delete rows', () => api.bulkDelete({ ids: [1] }),
    '/api/workspace/strings/bulk-delete', send('POST', EDITOR_JSON, { ids: [1] }), 'Không xóa hàng loạt được các bản dịch'],
  ['cancel queued jobs (no headers)', () => api.cancelQueuedJobs(),
    '/api/workspace/queue-cancel', { method: 'POST' }, 'Không hủy được các tác vụ đang chờ'],
  ['row to open from the audit', () => api.fetchRowToOpen(7),
    '/api/workspace/focus?focusTranslationId=7', NO_STORE, 'Không mở được dòng này.'],
];

for (const [name, call, url, init, fallback] of cases) {
  test(`${name}: same request, returns data, throws the server message or the fallback`, async () => {
    answer = () => Response.json({ success: true, data: DATA });
    assert.deepEqual(await call(), DATA);
    assert.deepEqual(sent, [{ url, init }]);

    answer = () => Response.json({ success: false, error: { message: 'server says no' } }, { status: 400 });
    await assert.rejects(call, { message: 'server says no' });
    answer = () => Response.json({ success: true, data: DATA }, { status: 500 });
    await assert.rejects(call, { message: fallback });
    answer = () => Response.json({ success: true });
    await assert.rejects(call, { message: fallback });
  });
}

test('an answer that is not JSON names the status and the call', async () => {
  answer = () => new Response('<html>', { status: 502, headers: { 'content-type': 'text/html' } });
  await assert.rejects(api.syncFromDictionary('f'), {
    message: 'Lỗi máy chủ (502): nhận phản hồi không phải JSON từ /api/workspace/sync-from-dictionary selected file.',
  });
  answer = () => new Response('{', { status: 200, headers: { 'content-type': 'application/json' } });
  await assert.rejects(api.fetchApprovedCounts(), {
    message: 'Lỗi máy chủ (200): nhận phản hồi JSON không hợp lệ từ /api/workspace/approved-counts.',
  });
});
test('a bulk delete refused with 409 asks to confirm again, whatever the server says', async () => {
  answer = () => Response.json({ success: false, error: { message: 'token expired' } }, { status: 409 });
  await assert.rejects(api.bulkDelete({ ids: [1] }), { message: /^Chưa xóa chuỗi nào: xác nhận đã hết hạn/ });
});

test('an export returns the raw answer, and throws the server message or the fallback', async () => {
  answer = () => new Response('file', { headers: { 'x-export-record-count': '3' } });
  const response = await api.requestExport('file_id=f', 'stbl', true, null);
  assert.equal(await response.text(), 'file');
  await api.requestExport('file_ids=a,b', 'package', false, null);

  const modPackage = new File(['mod'], 'mod.package');
  await api.requestExport('file_id=f', 'package', true, { fileId: 'f', modPackage });
  assert.deepEqual(sent.slice(0, 2), [
    { url: '/api/workspace/export?file_id=f&format=stbl&test=1', init: undefined },
    { url: '/api/workspace/export?file_ids=a,b&format=package', init: undefined },
  ]);
  const upload = sent[2];
  assert.equal(upload.url, '/api/workspace/export');
  assert.equal(upload.init?.method, 'POST');
  assert.equal(upload.init?.headers, undefined);
  const form = upload.init?.body as FormData;
  assert.deepEqual([...form.keys()], ['file_id', 'mod', 'test']);
  assert.equal(form.get('file_id'), 'f');
  assert.equal((form.get('mod') as File).name, 'mod.package');

  answer = () => Response.json({ error: { message: 'preflight failed' } }, { status: 422 });
  await assert.rejects(api.requestExport('file_id=f', 'stbl', false, null), { message: 'preflight failed' });
  answer = () => Response.json({}, { status: 500 });
  await assert.rejects(api.requestExport('file_id=f', 'stbl', false, null), { message: 'Xuất thất bại.' });
});
