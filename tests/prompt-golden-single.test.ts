// W3-01 golden prompt, site 5; the harness header explains the fixtures.
import { ENGLISH, VIETNAMESE, assertPrompt, captureChatPrompts, setupGoldenHarness } from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSingleTranslationText } from '../services/evaluation.service';

setupGoldenHarness();

test('5 evaluateSingleTranslationText evalPrompt', async () => {
  const prompts = await captureChatPrompts('single', () => evaluateSingleTranslationText('golden-project', ENGLISH, VIETNAMESE));
  assert.equal(prompts.length, 1);
  assertPrompt('single-candidate-evaluation', prompts[0], 'singleCandidateEvaluationSchema');
});
