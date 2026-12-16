// W3-09: tests/e2e/capture-network.mjs (NET-CHECK) may only drive the SCRATCH web, and its normalizers must not hide
// a real difference. The script is outside the `npm test` glob, so its pure parts are pinned here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseUrlRefusal, normalizeRequest, normalizeText } from './e2e/capture-network.mjs';

test('the capture refuses every base but the SCRATCH web', () => {
  assert.equal(baseUrlRefusal('http://127.0.0.1:3100'), null);
  assert.equal(baseUrlRefusal('http://127.0.0.1:3100/'), null);
  for (const base of [undefined, '', 'http://127.0.0.1:3000', 'http://localhost:3000', 'http://localhost:3100', 'http://127.0.0.1:3100.evil']) {
    assert.ok(baseUrlRefusal(base), String(base));
  }
});

test('request paths replace id segments only, and keep the origin of a non-SCRATCH host', () => {
  const url = (u: string) => normalizeRequest('GET', u, null).url;
  assert.equal(url('http://127.0.0.1:3100/api/workspace/strings/target:123/suggestions'), '/api/workspace/strings/target:<id>/suggestions');
  assert.equal(url('http://127.0.0.1:3100/api/ops/jobs/semantic-remove-12-345'), '/api/ops/jobs/semantic-remove-<id>-<id>');
  assert.equal(url('http://127.0.0.1:3100/api/workspace/suggestions/77/approve'), '/api/workspace/suggestions/<id>/approve');
  assert.equal(url('http://127.0.0.1:3100/api/sync/lot51/status'), '/api/sync/lot51/status');
  assert.equal(url('http://127.0.0.1:11434/api/tags'), 'http://127.0.0.1:11434/api/tags');
});

test('durations and relative times are matched on letter edges, Vietnamese letters included', () => {
  assert.equal(normalizeText('mất 12 ms, 1.5s và 3 giây'), 'mất <duration>, <duration> và <duration>');
  assert.equal(normalizeText('5 phút trước, vừa xong'), '<ago>, <ago>');
  assert.equal(normalizeText('2 số, 3 sẽ, 4 sách'), '2 số, 3 sẽ, 4 sách');
});
