// W11-05a: the judge's error list. Its parsing in the three reply schemas is in domain-prompts.test.ts, the replayed
// evaluation flows in evaluation-flow.test.ts and the stored result in db/evaluation-worker.db.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderWhyThisScore } from '../components/workspace/review-audit';
import type { WorkspaceSuggestion } from '../contracts/workspace-options';
import { isSafeAutoApprovalCandidate } from '../domain/approval-policy/auto-approval';
import { finalizeCandidateEvaluation } from '../domain/evaluation/candidate-policy';
import { parseWorkspaceOptionBatchEvaluationOutput } from '../domain/evaluation/llm-output-parse';
import { readMqmErrors } from '../domain/evaluation/schemas';
import { buildEvaluationPromptHash, EVALUATION_VERSION, isCandidateScoreStale } from '../lib/evaluation-metadata';
import type { CandidateScore, MqmError } from '../types';

test('readMqmErrors keeps at most 10 valid entries and warns once with the number it dropped', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const minor: MqmError = { category: 'locale', severity: 'minor' };
  assert.equal(readMqmErrors(undefined), undefined);
  assert.equal(readMqmErrors(null), undefined);
  assert.deepEqual(readMqmErrors([]), []);
  assert.deepEqual(readMqmErrors([{ ...minor, span: ' ', extra: 1 }]), [minor]);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(readMqmErrors([...Array(12).fill(minor), null])?.length, 10);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /Dropped 3 /);
  const surplus = readMqmErrors([...Array(10).fill(minor), { category: 'accuracy', severity: 'critical' }]);
  assert.equal(surplus?.[0].severity, 'critical', 'the cap never cuts a critical error');
  assert.equal(readMqmErrors([{ category: 'other', severity: 'minor' }]), undefined, 'nothing valid is no list, not no errors');
});

test('a reply that is not valid JSON keeps the critical error of the option it belongs to', () => {
  const option = (key: string, errors: string) => `"${key}": {"score": 97, "reasoning": "says "hi" twice", "errors": ${errors}}`;
  const reply = `{"optionScores": {${option('opt_1', '[]')}, ${option('opt_2', '[{"category": "accuracy", "severity": "critical", "span": "{0.SimName}"}]')}}`;
  const { optionScores } = parseWorkspaceOptionBatchEvaluationOutput(reply, ['opt_1', 'opt_2']);
  assert.deepEqual(optionScores.map(({ score, errors }) => ({ score, errors })), [
    { score: 97, errors: undefined },
    { score: 97, errors: [{ category: 'accuracy', severity: 'critical' }] },
  ]);
});

const finalize = (errors?: MqmError[]) =>
  finalizeCandidateEvaluation('Go to the garden', 'Đi ra khu vườn', { score: 97, reasoning: 'ok', errors }, 95);

test('only a critical error blocks auto-approve, and no error changes the numeric score', () => {
  const none = finalize();
  assert.equal(none.autoApproveEligible, true);
  assert.equal('mqmErrors' in none, false);
  const advisory = finalize([{ category: 'style', severity: 'minor' }, { category: 'fluency', severity: 'major' }]);
  assert.deepEqual({ ...advisory, mqmErrors: undefined }, { ...none, mqmErrors: undefined });
  const critical = finalize([{ category: 'accuracy', severity: 'critical' }]);
  assert.equal(critical.scorePercent, none.scorePercent);
  assert.deepEqual(critical.riskFlags, ['mqm_critical']);
  assert.equal(critical.autoApproveEligible, false);
  assert.equal(critical.autoApproveBlockedReason, 'The evaluator reported a critical translation error.');
});

test('a score stored before the error list keeps its freshness and its auto-approve result', () => {
  // Recorded before W11-05a: neither the version nor the hash inputs may change, or every stored score turns stale.
  assert.equal(EVALUATION_VERSION, 'sims4-eval-v3.0');
  assert.equal(buildEvaluationPromptHash('Judge the text.'), '99b259bc6b9498e311c6eb307423bddca19106f3647756be722a87a2193289af');
  const stored: CandidateScore = {
    id: 'SUG-1', text: 'Đi ra khu vườn', reasoning: 'ok', rank: 1, score: 10, absoluteScore: 97, riskFlags: [],
    languageStatus: 'vietnamese', formatStatus: 'pass',
    evaluationVersion: 'sims4-eval-v3.0', promptHash: '99b259bc6b9498e311c6eb307423bddca19106f3647756be722a87a2193289af', modelName: 'judge',
  };
  const freshness = { evaluationVersion: EVALUATION_VERSION, promptHash: buildEvaluationPromptHash('Judge the text.'), modelName: 'judge' };
  assert.equal(isCandidateScoreStale(stored, freshness, 'Go to the garden'), false);
  assert.equal(isSafeAutoApprovalCandidate(stored, 95), true);
});

test('the score panel lists the errors, and shows nothing for a score without a list', () => {
  const render = (mqmErrors?: MqmError[]) => renderToStaticMarkup(renderWhyThisScore(
    { score: 10, absoluteScore: 97, mqmErrors } as WorkspaceSuggestion,
    { qualityWarnings: [], operationalWarnings: [] }
  ));
  const html = render([{ category: 'accuracy', severity: 'critical', span: 'khu <b>vườn</b>' }, { category: 'style', severity: 'minor' }]);
  assert.ok(html.includes('- Nghiêm trọng, sai nghĩa: &quot;khu &lt;b&gt;vườn&lt;/b&gt;&quot;'), html);
  assert.ok(html.includes('- Nhẹ, văn phong</li>'), html);
  assert.equal(render([]), render());
});
