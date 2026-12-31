// Parity of the score freshness rule: `isCandidateScoreStale` (TS) against `staleScoreSql`/`freshScoreSql` run in the
// TEST Postgres over the same scores. The SQL text of the three production copies is pinned separately by
// tests/fixtures/evaluation/freshness-sql.json (tests/workspace-scope-sql.test.ts).
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { POST as evaluateSingle } from '@/app/api/workspace/evaluate-single/route';
import { db } from '@/db';
import { translations, translationSuggestions } from '@/db/schema';
import {
  EVALUATION_VERSION,
  freshScoreSql,
  hashSourceText,
  isCandidateScoreStale,
  staleScoreSql,
  type ScoreFreshnessSqlInput,
} from '@/domain/evaluation/freshness';
import { buildEvaluationPromptHash } from '@/lib/evaluation-metadata';
import { getConfiguredEvaluationChatModelName } from '@/services/ollama.service';
import { getActivePrompts } from '@/services/prompt.service';
import { listWorkspaceOptions, recordWorkspaceOptionEvaluationScore } from '@/services/translation-suggestions.service';
import { upsertProjectSourceProjection } from '@/services/translation.service';
import type { CandidateScore } from '@/types';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();
// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env without the schema defaults; the
// freshness context of `listWorkspaceOptions` reads these two.
process.env.AI_CHAT_PROVIDER_ORDER ??= 'ollama';
process.env.OLLAMA_CHAT_MODEL ??= 'freshness-eval:test';

const CURRENT = { evaluationVersion: EVALUATION_VERSION, promptHash: 'hash-current', modelName: 'model-current' };
const ENGLISH = 'Go to {0.SimFirstName}';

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
  'same source': { ...CURRENT, sourceHash: hashSourceText(ENGLISH) },
  'changed source': { ...CURRENT, sourceHash: hashSourceText('Go to {1.SimFirstName}') },
  'same source, other model': { ...CURRENT, modelName: 'model-old', sourceHash: hashSourceText(ENGLISH) },
  'null source hash': { ...CURRENT, sourceHash: null },
  'empty source hash': { ...CURRENT, sourceHash: '' },
};

async function sqlVerdicts(
  input: ScoreFreshnessSqlInput,
  scores = SCORES,
  englishText = ENGLISH
): Promise<Record<string, { stale: boolean; fresh: boolean | null }>> {
  const { promptHash } = input;
  const fresh = promptHash === null ? sql`null::boolean` : freshScoreSql(sql, 'score', 'source.english_text', { ...input, promptHash }, ' and ');
  const elements = Object.entries(scores).map(([key, score]) => ({ ...score, key }));
  const rows = await db.execute<{ key: string; stale: boolean; fresh: boolean | null }>(sql`
    select
      score ->> 'key' as key,
      (${staleScoreSql(sql, 'score', 'source.english_text', input, ' or ')}) as stale,
      (${fresh}) as fresh
    from jsonb_array_elements(${JSON.stringify(elements)}::jsonb) as score
    cross join (select ${englishText}::text as english_text) as source
  `);
  return Object.fromEntries(Array.from(rows, (row) => [row.key, { stale: row.stale, fresh: row.fresh }]));
}

function tsStale(key: string, freshness: typeof CURRENT | null): boolean {
  return isCandidateScoreStale(SCORES[key] as unknown as CandidateScore, freshness, ENGLISH);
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
  assert.equal(tsStale('same source', CURRENT), false);
  assert.equal(tsStale('changed source', CURRENT), true);
  assert.equal(tsStale('changed source', null), true, 'the source is compared without a freshness context too');
  assert.equal(tsStale('null source hash', CURRENT), false);
});

// Recorded divergence, preserved on purpose (not fixed by W5-05): with no prompt hash (the rag-health fallback when the
// active prompt fails to load) the SQL still compares the model name, while `isCandidateScoreStale(score, null, text)` checks
// the evaluation version and the source only.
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

test('the source hash is the same in TS and SQL for Vietnamese, emoji, edge spaces and line breaks', async () => {
  for (const text of ['Chào buổi sáng, ngôi nhà!', 'Woohoo 🎉👩‍👩‍👧', ' edge spaces ', 'line\r\nbreak\ttab', '']) {
    const verdicts = await sqlVerdicts(
      CURRENT,
      { same: { ...CURRENT, sourceHash: hashSourceText(text) }, other: { ...CURRENT, sourceHash: hashSourceText(`${text}.`) } },
      text
    );
    assert.deepEqual(verdicts, { same: { stale: false, fresh: true }, other: { stale: true, fresh: false } }, JSON.stringify(text));
  }
});

const SCORED_TEXT = 'Đi tới chỗ {0.SimFirstName}';

/** One project-file row with one suggestion, scored through the writer that the worker and evaluate-single share. */
async function seedScoredRow(score: { sourceHash?: string }, englishText = ENGLISH) {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([{
    projectId: project.id, fileId: file.id, sourceScopeKind: 'mod_file', sourceScopeKey: 'mod.package', englishText,
  }]);
  const [suggestion] = await db
    .insert(translationSuggestions)
    .values({ translationId: row.id, suggestedText: SCORED_TEXT, source: 'ai' })
    .returning();
  const { evaluationPrompt } = await getActivePrompts();
  const current = {
    evaluationVersion: EVALUATION_VERSION,
    promptHash: buildEvaluationPromptHash(evaluationPrompt),
    modelName: getConfiguredEvaluationChatModelName(),
  };
  await recordWorkspaceOptionEvaluationScore({
    translationId: row.id, optionKey: `suggestion:${suggestion.id}`, suggestedText: SCORED_TEXT, score: 9, reasoning: 'ok',
    ...current, ...score, evaluatedBy: 'test',
  });
  const stale = async () => {
    const [{ sqlStale }] = await db
      .select({ sqlStale: sql<boolean>`(select ${staleScoreSql(sql, 'score', 'translations.english_text', current, ' or ')}
        from jsonb_array_elements(translations.candidate_scores) as score)` })
      .from(translations)
      .where(eq(translations.id, row.id));
    const [option] = await listWorkspaceOptions(row.id);
    return { ts: option.isScoreStale, sql: sqlStale };
  };
  const changeSource = (nextEnglishText: string) => upsertProjectSourceProjection({
    instanceId: row.instanceId, englishText: nextEnglishText, projectId: project.id, fileId: file.id,
    sourceScopeKind: 'mod_file', sourceScopeKey: 'mod.package',
  });
  return { row, suggestion, stale, changeSource };
}

const FRESH = { ts: false, sql: false };
const STALE = { ts: true, sql: true };

test('a project source change makes the stored score stale, and the old source makes it fresh again', async () => {
  const { stale, changeSource } = await seedScoredRow({ sourceHash: hashSourceText(ENGLISH) });
  assert.deepEqual(await stale(), FRESH);
  await changeSource('Go to the new {0.SimFirstName}');
  assert.deepEqual(await stale(), STALE);
  await changeSource(ENGLISH);
  assert.deepEqual(await stale(), FRESH);
});

test('a score stored without a source hash stays fresh after a source change, as before', async () => {
  const { stale, changeSource } = await seedScoredRow({});
  await changeSource('Go to the new {0.SimFirstName}');
  assert.deepEqual(await stale(), FRESH);
});

test('a score whose source changed while the model answered is stale at once', async () => {
  const { stale } = await seedScoredRow({ sourceHash: hashSourceText('The source before the import') });
  assert.deepEqual(await stale(), STALE);
});

/** Scores the suggestion through the evaluate-single route; `duringModelCall` runs while the stubbed model answers. */
async function evaluateSingleRow(
  { row, suggestion }: Awaited<ReturnType<typeof seedScoredRow>>,
  englishText: string,
  duringModelCall?: () => Promise<unknown>
) {
  const { fetch } = globalThis;
  let modelCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
    if (pathname !== '/api/chat') throw new Error('stub: service is down');
    modelCalls += 1;
    await duringModelCall?.();
    const rubric = Object.fromEntries(['meaningAccuracy', 'vietnameseNaturalness', 'terminologyConsistency', 'simsTone', 'formatIntegrity', 'contextFit'].map((key) => [key, 70]));
    return Response.json({ message: { content: JSON.stringify({ score: 70, rubric, reasoning: 'Stubbed score' }) } });
  }) as typeof fetch;
  try {
    const response = await evaluateSingle(new NextRequest('http://localhost/api/workspace/evaluate-single', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await signedInHeaders()) },
      body: JSON.stringify({
        projectId: row.projectId, englishText, vietnameseText: SCORED_TEXT, translationId: row.id, suggestionId: suggestion.id,
      }),
    }));
    assert.equal(response.status, 200);
    assert.ok(modelCalls > 0, 'the stubbed model answered');
  } finally {
    globalThis.fetch = fetch;
  }
}

test('evaluate-single: a trimmed copy of the stored text gets its hash, any other client text gets none', async () => {
  const trimmed = await seedScoredRow({}, ` ${ENGLISH} `);
  await evaluateSingleRow(trimmed, ENGLISH);
  assert.deepEqual(await trimmed.stale(), FRESH);
  await trimmed.changeSource('Go to the new {0.SimFirstName}');
  assert.deepEqual(await trimmed.stale(), STALE);

  const currentSource = await seedScoredRow({ sourceHash: hashSourceText('An older source') });
  await evaluateSingleRow(currentSource, 'The current {0.SimFirstName}');
  assert.deepEqual(await currentSource.stale(), FRESH);
});

test('evaluate-single: a score whose source changed while the model answered is stale at once', async () => {
  const scored = await seedScoredRow({});
  await evaluateSingleRow(scored, ENGLISH, () => scored.changeSource('Go to the new {0.SimFirstName}'));
  assert.deepEqual(await scored.stale(), STALE);
});
