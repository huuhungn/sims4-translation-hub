// Parity of the score freshness rule: `isCandidateScoreStale` (TS) against `staleScoreSql`/`freshScoreSql` run in the
// TEST Postgres over the same scores. The SQL text of the three production copies is pinned separately by
// tests/fixtures/evaluation/freshness-sql.json (tests/workspace-scope-sql.test.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  EVALUATION_VERSION,
  freshScoreSql,
  isCandidateScoreStale,
  staleScoreSql,
  type ScoreFreshnessSqlInput,
} from '@/domain/evaluation/freshness';
import type { CandidateScore } from '@/types';
import { registerTestDatabaseHooks } from './harness';

registerTestDatabaseHooks();

const CURRENT = { evaluationVersion: EVALUATION_VERSION, promptHash: 'hash-current', modelName: 'model-current' };

// Each case differs from the current score in one field (missing, null, empty or other value).
const SCORES: Record<string, Record<string, unknown>> = {
  current: { ...CURRENT },
  'old version': { ...CURRENT, evaluationVersion: 'sims4-eval-v2.9' },
  'no version': { promptHash: CURRENT.promptHash, modelName: CURRENT.modelName },
  'null version': { ...CURRENT, evaluationVersion: null },
  'empty version': { ...CURRENT, evaluationVersion: '' },
  'other prompt hash': { ...CURRENT, promptHash: 'hash-old' },
  'no prompt hash': { evaluationVersion: CURRENT.evaluationVersion, modelName: CURRENT.modelName },
  'other model': { ...CURRENT, modelName: 'model-old' },
  'no model': { evaluationVersion: CURRENT.evaluationVersion, promptHash: CURRENT.promptHash },
  'no fields': {},
};

async function sqlVerdicts(input: ScoreFreshnessSqlInput): Promise<Record<string, { stale: boolean; fresh: boolean | null }>> {
  const { promptHash } = input;
  const fresh = promptHash === null ? sql`null::boolean` : freshScoreSql(sql, 'score', { ...input, promptHash }, ' and ');
  const elements = Object.entries(SCORES).map(([key, score]) => ({ ...score, key }));
  const rows = await db.execute<{ key: string; stale: boolean; fresh: boolean | null }>(sql`
    select
      score ->> 'key' as key,
      (${staleScoreSql(sql, 'score', input, ' or ')}) as stale,
      (${fresh}) as fresh
    from jsonb_array_elements(${JSON.stringify(elements)}::jsonb) as score
  `);
  return Object.fromEntries(Array.from(rows, (row) => [row.key, { stale: row.stale, fresh: row.fresh }]));
}

function tsStale(key: string, freshness: typeof CURRENT | null): boolean {
  return isCandidateScoreStale(SCORES[key] as unknown as CandidateScore, freshness);
}

test('staleScoreSql and freshScoreSql agree with isCandidateScoreStale on every score', async () => {
  const verdicts = await sqlVerdicts(CURRENT);
  assert.deepEqual(Object.keys(verdicts).sort(), Object.keys(SCORES).sort());
  for (const key of Object.keys(SCORES)) {
    const expected = tsStale(key, CURRENT);
    assert.equal(verdicts[key].stale, expected, `${key}: stale`);
    assert.equal(verdicts[key].fresh, !expected, `${key}: fresh`);
  }
  assert.equal(tsStale('current', CURRENT), false);
  assert.equal(tsStale('other model', CURRENT), true);
});

// Recorded divergence, preserved on purpose (not fixed by W5-05): with no prompt hash (the rag-health fallback when the
// active prompt fails to load) the SQL still compares the model name, while `isCandidateScoreStale(score, null)` checks
// the evaluation version only.
test('with no prompt hash the SQL still compares the model name; isCandidateScoreStale(score, null) does not', async () => {
  const verdicts = await sqlVerdicts({ ...CURRENT, promptHash: null });
  for (const key of Object.keys(SCORES)) {
    const versionStale = tsStale(key, null);
    const modelStale = !(SCORES[key].modelName === CURRENT.modelName);
    assert.equal(verdicts[key].stale, versionStale || modelStale, `${key}: SQL stale`);
  }
  assert.equal(verdicts['other model'].stale, true);
  assert.equal(tsStale('other model', null), false, 'the TS rule ignores the model without a freshness context');
  assert.equal(verdicts['other prompt hash'].stale, false, 'no prompt hash: the hash is not compared');
});
