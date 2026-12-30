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
