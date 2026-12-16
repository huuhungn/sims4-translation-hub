// W3-01 golden prompt, site 1; the harness header explains the fixtures.
import { ROW, assertPrompt, captureChatPrompts, setupGoldenHarness } from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateBatchTranslations } from '../services/batch-translation.service';

setupGoldenHarness();

test('1 generateBatchTranslations prompt', async () => {
  const prompts = await captureChatPrompts('batch', () =>
    generateBatchTranslations([
      { ...ROW },
      { ...ROW, id: 102, instanceId: '0x00000000FEEDFACE', englishText: 'Set {"a":{"b":"{0.SimName}"}} for {englishText}.' },
    ])
  );
  assert.equal(prompts.length, 1);
  assertPrompt('batch-translation', prompts[0], 'batchTranslationSchema');
});
