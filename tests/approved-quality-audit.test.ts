// The approved-quality audit runs inside the web process. On 2026-12-25 one request blocked every other request for
// more than 20 minutes, so these cases pin that a scan shares the event loop, stops with its client and runs alone.
// No database: the real `db` runs every query through a fake postgres.js transport that answers from generated rows.
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test, { mock } from 'node:test';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/workspace/approved-quality-audit/route';
import { db } from '../db';
import { buildApprovedQualityAudit } from '../scripts/ops/approved-quality-sweep';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ROW_COUNT = 1200;
const TERM_COUNT = 400;

type Answer = Record<string, unknown>[];

// Key order = field order of the select: drizzle maps `.values()` arrays by position.
const approvedRow = (id: number) => ({
  id,
  projectId: PROJECT_ID,
  sourceScopeKey: 'BASE_GAME',
  dlcTag: null,
  englishText: `Buy Term${id % TERM_COUNT} for the household today`,
  storedEnglishText: `Buy Term${id % TERM_COUNT} for the household today`,
  vietnameseText: 'Mua món này cho cả nhà hôm nay',
  candidateScores: null,
});

const glossaryRow = (_: unknown, id: number) => ({
  id,
  projectId: PROJECT_ID,
  englishTerm: `Term${id}`,
  vietnameseTerm: `Mục ${id}`,
  rulesContext: null,
  isLocked: true,
  acceptVariants: null,
  sourceVariants: null,
  excludePattern: null,
  caseSensitive: false,
  ambiguous: false,
});

/** Answers the audit's queries and returns the first id asked for by each page of rows. */
function fakeDatabase(options: { failRows?: boolean; copiedFrom?: number } = {}): number[] {
  const pages: number[] = [];
  const answer = (sql: string, params: unknown[]): Answer => {
    if (sql.includes('from "glossary"')) return Array.from({ length: TERM_COUNT }, glossaryRow);
    if (!sql.includes('from "translations"')) return [];
    if (options.failRows) throw new Error('rows query failed');
    // A query without a limit or a start id gets every row.
    const [limit, afterId] = [Number(params.at(-1)) || ROW_COUNT, Number(params.at(-2)) || 0];
    pages.push(afterId);
    const count = Math.max(0, Math.min(limit, ROW_COUNT - afterId));
    return Array.from({ length: count }, (_, index) => {
      const row = approvedRow(afterId + index + 1);
      return row.id >= (options.copiedFrom ?? Infinity) ? { ...row, vietnameseText: row.englishText } : row;
    });
  };
  const unsafe = (sql: string, params: unknown[] = []) => {
    const rows = new Promise<Answer>((resolve) => resolve(answer(sql, params)));
    const values = () => rows.then((list) => list.map((row) => Object.values(row)));
    return Object.assign(rows.catch(() => []), { values });
  };
  mock.method(db.$client, 'unsafe', unsafe as never);
  return pages;
}

/** Every clock reading is one time slice later, so the number of pauses does not depend on the speed of the machine. */
function slowClock(): void {
  let now = 0;
  mock.method(performance, 'now', () => (now += 20));
}

const scan = (query = '', signal?: AbortSignal) =>
  GET(new NextRequest(`http://localhost/api/workspace/approved-quality-audit?maxFindings=1000${query}`, { signal }));

test.beforeEach(() => {
  // The prompt lookup has no rows here; its log lines are expected.
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
});
test.afterEach(() => mock.restoreAll());

test('serves other work while a scan runs', async () => {
  fakeDatabase();
  slowClock();
  let running = true;
  let turns = 0;
  const other = (async () => {
    while (running) {
      await nextTurn();
      if (running) turns += 1;
    }
  })();
  const response = await scan();
  running = false;
  await other;
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.data.auditedCount, ROW_COUNT);
  assert.ok(turns >= 100, `other work got ${turns} turns during the scan`);
});

test('reads every approved row once, in pages, and respects the limit', async () => {
  const pages = fakeDatabase();
  const all = await buildApprovedQualityAudit({ includePasses: true });
  assert.deepEqual(pages, [0, 500, 1000]);
  assert.deepEqual(all.findings.map((finding) => finding.translationId), Array.from({ length: ROW_COUNT }, (_, index) => index + 1));
  assert.deepEqual(all.findings[4].lockedMissing, ['Term5 -> Mục 5']);

  const limited = await buildApprovedQualityAudit({ includePasses: true, limit: 501 });
  assert.equal(limited.auditedCount, 501);
});

test('shares a short list between the reasons, so a common one does not hide a rare one', async () => {
  fakeDatabase({ copiedFrom: 1196 });
  const audit = await buildApprovedQualityAudit({ maxFindings: 100 });
  const ids = audit.findings.map((finding) => finding.translationId);
  assert.equal(audit.topReasons.find((item) => item.reason === 'source_copy')?.count, 5);
  assert.equal(audit.findings.filter((finding) => finding.reasons.includes('source_copy')).length, 5);
  assert.equal(ids.length, 100);
  assert.deepEqual(ids, [...new Set(ids)].sort((left, right) => left - right));

  const single = await buildApprovedQualityAudit({ maxFindings: 1 });
  assert.equal(single.findings.length, 1);
  assert.equal(single.severeCount, audit.severeCount);
});

test('stops when the client disconnects, and a new scan works', async () => {
  const pages = fakeDatabase();
  slowClock();
  const client = new AbortController();
  setImmediate(() => client.abort());
  const response = await scan('', client.signal);
  assert.equal(response.status, 499);
  assert.ok(pages.length < 3, `stopped after ${pages.length} pages`);

  assert.equal((await scan('&limit=1')).status, 200);
});

test('refuses a second scan while one runs, and works again after it', async () => {
  fakeDatabase();
  const first = scan();
  const second = await scan('&limit=1');
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), {
    success: false,
    error: {
      code: 'APPROVED_QUALITY_SCAN_RUNNING',
      message: 'An approved-quality scan is already running. Wait for it to finish, then try again.',
    },
  });
  assert.equal((await first).status, 200);
  assert.equal((await scan('&limit=1')).status, 200);
});

test('a failed scan does not block the next one', async () => {
  fakeDatabase({ failRows: true });
  assert.equal((await scan()).status, 500);
  mock.restoreAll();
  fakeDatabase();
  assert.equal((await scan('&limit=1')).status, 200);
});
