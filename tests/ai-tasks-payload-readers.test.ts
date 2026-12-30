import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asRecord,
  collectReturnTimingRecords,
  readApprovalResults,
  readApprovalSummary,
  readEvaluationRowTimingReports,
  readProgressNumber,
  readRagSourceCircuitSummary,
  readRecordNumber,
  readRecordString,
  readStringArray,
  readTimingBoolean,
  readTimingNumber,
  readTimingString,
} from '../app/ai-tasks/_lib/payload-readers';
import type { OpsJobDetail, OpsJobScoreDetail } from '../app/ai-tasks/_lib/types';

const NOT_RECORDS = [null, undefined, 7, 'text', [], [{ completed: 1 }]];
const score = (patch: Partial<OpsJobScoreDetail>) => patch as OpsJobScoreDetail;
const detail = (kind: string, progress: unknown, returnValue: unknown) =>
  ({ job: { kind, progress, returnValue } }) as OpsJobDetail;

test('a payload that is not a plain object reads as empty', () => {
  for (const value of NOT_RECORDS) {
    assert.equal(asRecord(value), null);
    assert.equal(readProgressNumber(value, 'completed'), null);
    assert.equal(readApprovalSummary(value), null);
    assert.deepEqual(readApprovalResults(value), []);
    assert.equal(readRagSourceCircuitSummary(value), null);
    assert.deepEqual(collectReturnTimingRecords(value), []);
  }
});

test('numbers, strings and lists drop values the page cannot show', () => {
  const progress = { completed: '3', total: 0, failed: -1, stage: 'x', empty: '  ' };
  assert.equal(readProgressNumber(progress, 'completed'), 3);
  assert.equal(readProgressNumber(progress, 'total'), 0);
  assert.equal(readProgressNumber(progress, 'failed'), null);
  assert.equal(readProgressNumber(progress, 'stage'), null);
  assert.equal(readRecordNumber(progress, 'missing'), null);
  assert.equal(readRecordNumber(null, 'completed'), null);
  assert.equal(readRecordString(progress, 'stage'), 'x');
  assert.equal(readRecordString(progress, 'empty'), null);
  assert.deepEqual(readStringArray(['a', ' ', 1, null, 'b']), ['a', 'b']);
  assert.deepEqual(readStringArray('a'), []);
});

test('the approval summary prefers approvalSummary and falls back to the flat counts', () => {
  const flat = { approvedCount: 4, blockedCount: 5, skippedCount: 6 };
  const nested = { approved: 1, blocked: 2, skipped: 3 };
  assert.deepEqual(readApprovalSummary({ approvalSummary: nested, ...flat }), nested);
  assert.deepEqual(readApprovalSummary({ approvalSummary: { approved: 1 }, ...flat }), {
    approved: 4,
    blocked: 5,
    skipped: 6,
  });
  assert.equal(readApprovalSummary({ approvedCount: 4 }), null);
});

test('approval results skip rows without an id or a known status', () => {
  const ok = { translationId: '7', approvalStatus: 'blocked', blockedReason: 'low score', recommendedOptionKey: 9 };
  const raw = [ok, { ...ok, approvalStatus: 'other' }, { ...ok, translationId: 'x' }, null, [ok]];
  assert.deepEqual(readApprovalResults({ approvalResults: raw }), [
    {
      translationId: 7,
      recommendedOptionKey: null,
      autoApprovedOptionKey: null,
      approvalStatus: 'blocked',
      blockedReason: 'low score',
    },
  ]);
});

test('the circuit summary is found under both keys or at the top level', () => {
  const summary = {
    threshold: '2',
    timeoutCounts: { approved_memory: 3, broken: 'x' },
    openSources: ['approved_memory', ''],
    lastWarnings: { approved_memory: 'timeout', broken: 1 },
  };
  const expected = {
    threshold: 2,
    thresholds: {},
    timeoutCounts: { approved_memory: 3 },
    openSources: ['approved_memory'],
    lastWarnings: { approved_memory: 'timeout' },
  };
  assert.deepEqual(readRagSourceCircuitSummary({ runCircuitSummary: summary }), expected);
  assert.deepEqual(readRagSourceCircuitSummary({ sourceCircuitSummary: summary }), expected);
  assert.deepEqual(readRagSourceCircuitSummary(summary), expected);
  assert.equal(readRagSourceCircuitSummary({ stage: 'completed' }), null);
});

test('timing values come from the progress first, then the return value, then the scores', () => {
  const returned = collectReturnTimingRecords({ parseMs: 20, results: [{ retryMs: 30, evaluationMode: 'deep' }, 5] });
  assert.equal(returned.length, 2);
  const progress = { llmEvalMs: 10, retrySkipped: false, evaluationMode: ' ' };
  const scores = [score({ llmEvalMs: 99, finalizeMs: 40, llmFallbackReason: 'late', thinkingEnabled: true })];
  assert.equal(readTimingNumber(progress, returned, scores, 'llmEvalMs'), 10);
  assert.equal(readTimingNumber(progress, returned, scores, 'parseMs'), 20);
  assert.equal(readTimingNumber(progress, returned, scores, 'retryMs'), 30);
  assert.equal(readTimingNumber(progress, returned, scores, 'finalizeMs'), 40);
  assert.equal(readTimingNumber(progress, returned, scores, 'totalMs'), null);
  assert.equal(readTimingString(progress, returned, scores, 'evaluationMode'), 'deep');
  assert.equal(readTimingString(progress, returned, scores, 'llmFallbackReason'), 'late');
  assert.equal(readTimingBoolean(progress, returned, scores, 'retrySkipped'), false);
  assert.equal(readTimingBoolean(progress, returned, scores, 'thinkingEnabled'), true);
  assert.equal(readTimingBoolean(null, [], [], 'thinkingEnabled'), null);
});

test('row timing reports merge every source per row and put the slowest row first', () => {
  const progress = { rowTimingReports: [{ translationId: 1, durationMs: 100, evaluationMode: 'other' }] };
  const returnValue = {
    rowTimingReports: [{ translationId: 1, durationMs: 200, timedOutSources: ['approved_memory', 3] }],
    results: [{ rowTiming: { translationId: 2, durationMs: 900 } }, { rowTiming: null }],
    approvalResults: [{ timing: { translationId: 3, durationMs: -5 } }, { timing: { durationMs: 1 } }],
  };
  const reports = readEvaluationRowTimingReports(detail('evaluation', progress, returnValue));
  assert.deepEqual(
    reports.map((report) => [report.translationId, report.durationMs, report.evaluationMode, report.timedOutSources]),
    [
      [2, 900, undefined, []],
      [1, 200, undefined, ['approved_memory']],
      [3, undefined, undefined, []],
    ]
  );
  assert.deepEqual(readEvaluationRowTimingReports(detail('bulk_ai', progress, returnValue)), []);
  assert.deepEqual(readEvaluationRowTimingReports(null), []);
});
