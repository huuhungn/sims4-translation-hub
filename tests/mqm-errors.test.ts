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
import { recommendNextAction } from '../scripts/ops/evaluation-quality-review';
import { buildEvaluationPromptHash, EVALUATION_VERSION, isCandidateScoreStale } from '../lib/evaluation-metadata';
import type { CandidateScore, MqmError } from '../types';

test('readMqmErrors keeps at most 10 entries and warns once about what it could not read', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const minor: MqmError = { category: 'locale', severity: 'minor' };
  assert.equal(readMqmErrors(undefined), undefined);
  assert.equal(readMqmErrors(null), undefined);
  assert.deepEqual(readMqmErrors([]), []);
  assert.deepEqual(readMqmErrors([{ ...minor, span: ' ', extra: 1 }]), [minor]);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(readMqmErrors([...Array(12).fill(minor), null])?.length, 10);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /1 unreadable, 3 over the limit/);
  const surplus = readMqmErrors([...Array(10).fill(minor), { category: 'accuracy', severity: 'critical' }]);
  assert.equal(surplus?.[0].severity, 'critical', 'the cap never cuts a critical error');
});

const RUBRIC = { meaningAccuracy: 97, vietnameseNaturalness: 97, terminologyConsistency: 97, simsTone: 97, formatIntegrity: 97, contextFit: 97 };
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
  assert.equal(critical.autoApproveBlockedReason, 'The evaluator reported a critical translation error or an error list that could not be read.');
  const hotSauce = (errors?: MqmError[]) => finalizeCandidateEvaluation('Hot Sauce', 'Tương Ớt', { score: 60, reasoning: 'ok', errors }, 95);
  assert.equal(hotSauce().scorePercent, 98, 'the floor of a known term');
  assert.equal(hotSauce([{ category: 'accuracy', severity: 'critical' }]).scorePercent, 98);
  assert.equal(hotSauce([{ category: 'accuracy', severity: 'critical' }]).autoApproveEligible, false);
});

test('the quality report asks for a new evaluation, not for a fix, when the error list could not be read', () => {
  const advice = (severity: MqmError['severity'], hardBlockers = ['mqm_critical']) => {
    const best = { id: 'SUG-1', text: 'x', score: 10, mqmErrors: [{ category: 'other', severity }] } as CandidateScore;
    return recommendNextAction({ best, scores: [best], hardBlockers, operationalWarnings: [], groundingWarnings: [] });
  };
  assert.match(advice('unknown'), /^Run Deep Evaluate/);
  assert.match(advice('critical'), /^Fix candidate first/);
  assert.match(advice('unknown', ['mqm_critical', 'source_copy']), /^Fix candidate first/);
});

test('an error entry that cannot be read fails closed: the option is not eligible for auto-approve', () => {
  const minor = { category: 'style', severity: 'minor' };
  const unreadable: Array<[string, unknown, MqmError]> = [
    ['unknown category', [minor, { category: 'mistranslation', severity: 'critical' }], { category: 'other', severity: 'critical' }],
    ['missing category', [minor, { severity: 'Critical' }], { category: 'other', severity: 'critical' }],
    ['unknown severity', [minor, { category: 'accuracy', severity: 'blocker' }], { category: 'accuracy', severity: 'unknown' }],
    ['missing severity', [minor, { category: 'accuracy' }], { category: 'accuracy', severity: 'unknown' }],
    ['not a list', 'critical: wrong meaning', { category: 'other', severity: 'unknown' }],
  ];
  for (const [name, errors, first] of unreadable) {
    const reply = JSON.stringify({ optionScores: [{ optionKey: 'opt_1', score: 97, rubric: RUBRIC, reasoning: 'ok', errors }] });
    const { optionScores } = parseWorkspaceOptionBatchEvaluationOutput(reply, ['opt_1']);
    assert.deepEqual(optionScores[0].errors?.[0], first, name);
    const result = finalize(optionScores[0].errors);
    assert.equal(result.scorePercent, finalize().scorePercent, name);
    assert.equal(result.autoApproveEligible, false, name);
  }
});

test('a score recovered from a reply that is not valid JSON is never eligible for auto-approve', () => {
  const lists = {
    'severity before category': '[{"severity": "critical", "category": "accuracy"}]',
    'a key between the two': '[{"category": "accuracy", "span": "x", "severity": "critical"}]',
    'cut inside the list': '[{"category": "accuracy", "sever',
    'no error': '[]',
  };
  for (const [name, errors] of Object.entries(lists)) {
    const reply = `{"optionScores": {"opt_1": {"score": 97, "reasoning": "says "hi" twice", "errors": ${errors}}}`;
    const { optionScores } = parseWorkspaceOptionBatchEvaluationOutput(reply, ['opt_1']);
    assert.equal(optionScores[0].score, 97, name);
    assert.equal(finalize(optionScores[0].errors).autoApproveEligible, false, name);
  }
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
