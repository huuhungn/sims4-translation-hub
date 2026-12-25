// The Knowledge Sync route hands wikiDumpPath, xmlRoot and stblPath to ETL scripts that open them: only a path inside
// the Sims4_XML folder may be queued, everything else is answered with 400 before a job exists.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { POST } from '../app/api/etl/knowledge-sync/route';
import { getKnowledgeSyncQueue, type KnowledgeSyncJobData } from '../lib/queue';

// The build phase hands out a queue without Redis; the instance is cached for the route.
const lifecycleEvent = process.env.npm_lifecycle_event;
process.env.npm_lifecycle_event = 'build';
const queue = getKnowledgeSyncQueue();
process.env.npm_lifecycle_event = lifecycleEvent;

const FIELDS = ['wikiDumpPath', 'xmlRoot', 'stblPath'] as const;

const GOOD = [
  'Sims4_XML',
  'Sims4_XML/ALL XML',
  'Sims4_XML/ALL XML/sims_pages_current.xml',
  'Sims4_XML/ALL XML/Reference - All Strings.txt',
  'Sims4_XML/sims_pages_current.xml',
  'Sims4_XML/..notes/a.xml',
  path.resolve('Sims4_XML/ALL XML'),
];

const BAD = [
  '..',
  '../secret.xml',
  'Sims4_XML/../.env',
  'Sims4_XML\\..\\.env',
  'Sims4_XML/ALL XML/../../.env',
  // `..` is refused even where it would end up back inside.
  'Sims4_XML/ALL XML/../sims_pages_current.xml',
  '.env',
  'Sims4_XML_other/a.xml',
  '/etc/passwd',
  'C:\\Windows\\win.ini',
  'C:Sims4_XML/a.xml',
  'D:..\\a.xml',
  '\\\\server\\share\\a.xml',
  '//server/share/a.xml',
  '\\\\?\\C:\\Windows\\win.ini',
  '--dry-run',
  path.resolve('.env'),
];

function post(body: Record<string, unknown>) {
  return POST(new Request('http://localhost/api/etl/knowledge-sync', { method: 'POST', body: JSON.stringify(body) }));
}

function mockAdd(t: test.TestContext) {
  return t.mock.method(queue, 'add', async () => ({ id: 'job-1' }) as never);
}

for (const field of FIELDS) {
  test(`a ${field} inside Sims4_XML is queued as sent`, async (t) => {
    const add = mockAdd(t);
    for (const value of GOOD) {
      const response = await post({ [field]: value });
      assert.equal(response.status, 200, value);
      assert.equal((add.mock.calls.at(-1)?.arguments[1] as unknown as KnowledgeSyncJobData)[field], value);
    }
    assert.equal(add.mock.callCount(), GOOD.length);
  });

  test(`a ${field} outside Sims4_XML answers 400 and queues nothing`, async (t) => {
    const add = mockAdd(t);
    t.mock.method(console, 'error', () => {});
    for (const value of BAD) {
      const response = await post({ action: 'dry_run', [field]: value });
      assert.equal(response.status, 400, value);
      const payload = await response.json();
      assert.match(payload.error.message, new RegExp(`${field} must be a path inside the Sims4_XML folder`), value);
    }
    assert.equal(add.mock.callCount(), 0);
  });
}

test('a body without paths, or with blank ones, is still queued so the worker uses its defaults', async (t) => {
  const add = mockAdd(t);
  assert.equal((await post({ action: 'upsert_and_embed', batchSize: 50 })).status, 200);
  assert.equal((await post({ wikiDumpPath: '', xmlRoot: '  ', stblPath: '' })).status, 200);
  assert.equal(add.mock.callCount(), 2);
});
