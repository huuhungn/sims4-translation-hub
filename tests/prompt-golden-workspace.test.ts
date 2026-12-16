// W3-01 golden prompts, sites 3-4; the harness header explains the fixtures.
import {
  EVALUATION_ROW,
  VIETNAMESE,
  VIETNAMESE_ALT,
  assertPrompt,
  captureAllChatPrompts,
  setupGoldenHarness,
  withOpening,
} from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateWorkspaceOptionsBatch } from '../services/evaluation.service';

setupGoldenHarness();

test('3-4 evaluateWorkspaceOptionsBatch evalPrompt and retryEvalPrompt', async () => {
  const options = [
    { optionKey: 'suggestion:1', suggestedText: VIETNAMESE, sourceLabel: 'AI {draft}', kind: 'suggestion' },
    { optionKey: 'history:2', suggestedText: VIETNAMESE_ALT, sourceLabel: '', kind: 'history' },
  ] as const;
  // The unparsable reply leaves every option unscored: one batch retry, then one single-option rescue per option, all
  // on the retry template.
  const prompts = await captureAllChatPrompts(() => evaluateWorkspaceOptionsBatch(EVALUATION_ROW, [...options]));
  const batch = withOpening(prompts, 'workspaceBatch');
  const retry = withOpening(prompts, 'workspaceRetry');
  assert.equal(batch.length, 1);
  assert.equal(retry.length, 1 + options.length);
  // The prompt aliases option keys as opt_N; the batch retry lists both, a rescue lists one.
  assert.ok(retry[0].includes('missing optionKey values only: opt_1, opt_2.'), 'retry[0] is the batch retry');
  assertPrompt('workspace-option-batch', batch[0], 'workspaceOptionBatchEvaluationSchema');
  assertPrompt('workspace-option-retry', retry[0], 'workspaceOptionBatchEvaluationSchema');
});
