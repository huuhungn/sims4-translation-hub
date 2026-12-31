import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRequest, formatAnswer, UsageError } from '../src/cli.js';

test('commands map to read-only hub routes', () => {
  assert.deepEqual(buildRequest('search', ['sul', 'sul'], { status: 'approved', pack: ['EP01'] }), {
    path: '/api/workspace/strings',
    query: { limit: '20', page: undefined, search: 'sul sul', status: 'approved', packs: ['EP01'], deferCounts: '1' },
  });
  assert.deepEqual(buildRequest('term', ['plumbob'], { limit: '5' }), {
    path: '/api/glossary',
    query: { query: 'plumbob', status: 'accepted', page: undefined, pageSize: '5' },
  });
  assert.equal(buildRequest('show', ['target:12/3'], {}).path, '/api/workspace/strings/target%3A12%2F3');
  assert.deepEqual(buildRequest('get', ['/api/packs', 'a=b=c'], {}), { path: '/api/packs', query: { a: 'b=c' } });
});

test('a missing text, an unknown command and a foreign path are usage errors', () => {
  assert.throws(() => buildRequest('search', [], {}), UsageError);
  assert.throws(() => buildRequest('drop', [], {}), UsageError);
  assert.throws(() => buildRequest('get', ['https://example.com/api/x'], {}), UsageError);
  assert.throws(() => buildRequest('get', ['/api/packs', 'novalue'], {}), UsageError);
});

test('text lists print one line per row, other answers print JSON', () => {
  const row = { id: 'target:1', displayStatus: 'approved', sourceText: 'Lot\nsize', vietnameseText: 'Lô đất' };
  assert.equal(formatAnswer('search', { data: [row] }), 'target:1 | approved | Lot size | Lô đất');
  const entry = { instanceId: '0x1', text: 'Plumbob', pack: 'EP01', locale: 'English' };
  assert.equal(formatAnswer('dict', { data: { items: [entry] } }), '0x1 | EP01 | Plumbob');
  assert.equal(formatAnswer('dict', { data: { items: [] } }), 'No match.');
  assert.equal(formatAnswer('stats', { data: { total: 1 } }), '{\n  "total": 1\n}');
});
