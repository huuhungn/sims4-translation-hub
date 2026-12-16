// W3-01 golden prompts, sites 6-7; the harness header explains the fixtures.
import { ENGLISH, VIETNAMESE, VIETNAMESE_ALT, assertPrompt, captureChatPrompts, setupGoldenHarness } from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTieWithLlmJudge } from '../services/evaluation.service';
import { predictVietnamesePronoun } from '../services/pronoun.service';

setupGoldenHarness();

test('6 invokeTieBreakJudge prompt (through resolveTieWithLlmJudge)', async () => {
  const prompts = await captureChatPrompts('tieBreak', () =>
    resolveTieWithLlmJudge({
      englishText: ENGLISH,
      candidates: [
        { id: 'A', text: VIETNAMESE, scorePercent: 91, reasoning: 'Keeps {englishText}.' },
        { id: 'B', text: VIETNAMESE_ALT, scorePercent: 90, reasoning: 'Keeps {"mood":{"level":2}}.' },
      ],
    })
  );
  // Two passes, the second with the candidates swapped.
  assert.equal(prompts.length, 2);
  assertPrompt('tie-break', prompts[0], 'tieBreakSchema');
  assertPrompt('tie-break-swapped', prompts[1], 'tieBreakSchema');
});

test('7 predictVietnamesePronoun prompt', async () => {
  const prompts = await captureChatPrompts('pronoun', () => predictVietnamesePronoun(ENGLISH, ['him', 'her', '{englishText}']));
  assert.equal(prompts.length, 1);
  assertPrompt('pronoun-prediction', prompts[0], 'pronounPredictionSchema');
});
