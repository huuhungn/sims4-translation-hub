// W3-01 golden prompt, site 2; the harness header explains the fixtures.
import { EVALUATION_ROW, assertPrompt, captureChatPrompts, setupGoldenHarness } from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTranslationCandidates } from '../services/evaluation.service';

setupGoldenHarness();

test('2 evaluateTranslationCandidates evalPrompt', async () => {
  const prompts = await captureChatPrompts('candidates', () => evaluateTranslationCandidates(EVALUATION_ROW));
  assert.equal(prompts.length, 1);
  assertPrompt('candidate-evaluation', prompts[0], 'candidateEvaluationSchema');
});
