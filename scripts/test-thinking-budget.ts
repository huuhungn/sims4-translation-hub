import assert from 'node:assert/strict';
import { numPredictWithThinking, THINKING_TOKEN_ALLOWANCE } from '../lib/thinking-budget';

assert.equal(numPredictWithThinking(900, false), 900);
assert.equal(numPredictWithThinking(900, true), 900 + THINKING_TOKEN_ALLOWANCE);
// gemma4 used 2,030 thinking tokens on a 6 KB hub prompt (2026-12-13); the allowance must cover that with room to spare.
assert.ok(THINKING_TOKEN_ALLOWANCE >= 2 * 2030);
console.log('thinking budget tests passed');
