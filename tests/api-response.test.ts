import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminLoadFailedState } from '../components/admin/AdminLoadFailedState';
import { getRequestErrorMessage, readJson } from '../lib/api-response';

test('a JSON body is returned whatever the status', async () => {
  assert.deepEqual(await readJson(Response.json({ success: false }, { status: 500 })), { success: false });
});

test('an HTML answer names the status instead of the parse error', async () => {
  await assert.rejects(readJson(new Response('<html>502 Bad Gateway</html>', { status: 502 })), (error: Error & { status?: number }) => {
    assert.match(error.message, /HTTP 502/);
    assert.equal(error.status, 502);
    assert.doesNotMatch(error.message, /Unexpected token/);
    return true;
  });
});

test('an expired session is named instead of the English API message', async () => {
  const response = Response.json({ success: false, error: { message: 'Admin authentication is required for this API route.' } }, { status: 401 });
  await assert.rejects(readJson(response), (error: Error & { status?: number }) => error.status === 401 && !/Admin authentication/.test(error.message));
});

test('an abort while the body is read stays an abort', async () => {
  const response = { status: 200, json: () => Promise.reject(new DOMException('aborted', 'AbortError')) } as unknown as Response;
  await assert.rejects(readJson(response), { name: 'AbortError' });
});

test('a request without an answer is not shown in the words of the browser', () => {
  for (const text of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) {
    assert.doesNotMatch(getRequestErrorMessage(new TypeError(text), 'x'), /fetch|NetworkError|Load failed|^x$/);
  }
  assert.equal(getRequestErrorMessage(new TypeError('a is undefined'), 'x'), 'a is undefined');
  assert.equal(getRequestErrorMessage(new Error('HTTP 500'), 'x'), 'HTTP 500');
  assert.equal(getRequestErrorMessage('odd', 'x'), 'x');
});

test('a failed list offers a retry button', () => {
  const html = renderToStaticMarkup(createElement(AdminLoadFailedState, { title: 'List failed', onRetry: () => undefined }));
  assert.match(html, /List failed/);
  assert.match(html, /<button type="button"/);
});
