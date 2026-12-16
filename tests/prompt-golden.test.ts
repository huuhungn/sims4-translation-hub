// W3-01 golden prompts: the rendered text of the 7 `PromptTemplate.fromTemplate` sites and the `getFormatInstructions()`
// output of the 6 `StructuredOutputParser.fromZodSchema` parsers, byte for byte, so the LangChain removal (W5-07) can
// prove its local renderer. Each site runs for real and the prompt is read from the `/api/chat` request body that a
// `globalThis.fetch` stub records. The runner's dead DB makes every context source fall back to its empty text, so the
// context-pack sections are stable. Inputs carry braces (`{0.SimFirstName}`, `{M0.}{F0.}`, a literal `{englishText}`,
// JSON) to pin f-string semantics: substituted values are never parsed again.
// UPDATE_PROMPT_GOLDEN_FIXTURES=1 rewrites the fixtures.
process.env.AI_CHAT_PROVIDER_ORDER = 'ollama';
process.env.OLLAMA_CHAT_MODEL = 'golden-chat';
process.env.EVALUATION_CHAT_MODEL = '';
process.env.TRANSLATION_DRAFT_MODEL = '';
process.env.TRANSLATION_DRAFT_PROFILE = 'default';

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import { generateBatchTranslations } from '../services/batch-translation.service';
import {
  evaluateSingleTranslationText,
  evaluateTranslationCandidates,
  evaluateWorkspaceOptionsBatch,
  resolveTieWithLlmJudge,
} from '../services/evaluation.service';
import { predictVietnamesePronoun } from '../services/pronoun.service';
import type { TranslationForEvaluation } from '../services/translation.service';

const UPDATE = process.env.UPDATE_PROMPT_GOLDEN_FIXTURES === '1';
// First line of LangChain's StructuredOutputParser format instructions.
const FORMAT_INSTRUCTIONS_START = 'You must format your output as a JSON value that adheres to a given "JSON Schema" instance.';

const ENGLISH = '{0.SimFirstName} told {M0.him}{F0.her}: "{englishText}" means {"mood":{"level":2}}.';
const VIETNAMESE = '{0.SimFirstName} nói với {M0.anh ấy}{F0.cô ấy}: "{englishText}" nghĩa là {"mood":{"level":2}}.';
const VIETNAMESE_ALT = '{0.SimFirstName} bảo {M0.anh ấy}{F0.cô ấy}: "{englishText}" là {"mood":{"level":2}}.';

const ROW = {
  id: 101,
  instanceId: '0x00000000DEADBEEF',
  projectId: null,
  fileId: null,
  sourceScopeKind: 'pack',
  sourceScopeKey: 'BASE_GAME',
  sourceLabel: null,
  dlcTag: 'BASE_GAME',
  categoryTag: null,
  englishText: ENGLISH,
  vietnameseText: '',
  aiSuggestion: null,
  status: 'pending',
} as const;

const EVALUATION_ROW: TranslationForEvaluation = {
  ...ROW,
  candidates: [VIETNAMESE, VIETNAMESE_ALT],
  candidateScores: null,
};

const chatPrompts: string[] = [];
const originalFetch = globalThis.fetch;

test.before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'golden-chat' }] });
    if (url.endsWith('/api/chat')) {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      chatPrompts.push(body.messages[0].content);
      // Not valid for any schema: only the request is pinned, each site's reply handling is not.
      return Response.json({ message: { content: '{}' } });
    }
    return new Response('offline', { status: 503 });
  }) as typeof fetch;
});

test.after(() => {
  globalThis.fetch = originalFetch;
});

// First template line of each site; context building can add other chat calls (the pronoun advisory on `{M0.}{F0.}`).
const OPENING = {
  batch: 'You are batch-translating English strings for The Sims 4 into Vietnamese.',
  candidates: 'You are evaluating Vietnamese translation candidates for a single Sims 4 source string.',
  workspaceBatch: 'Score Vietnamese translation options for one Sims 4 source string. Return raw JSON only.',
  workspaceRetry: 'Return raw JSON scores for the missing optionKey values only:',
  single: 'You are evaluating a Vietnamese translation for a single Sims 4 source string.',
  tieBreak: 'You are a native Vietnamese Sims 4 player acting as a tie-breaker judge.',
  pronoun: 'You are a Vietnamese localization specialist for The Sims 4.',
} as const;

async function captureChatPrompts(opening: keyof typeof OPENING, run: () => Promise<unknown>): Promise<string[]> {
  return withOpening(await captureAllChatPrompts(run), opening);
}

function withOpening(prompts: string[], opening: keyof typeof OPENING): string[] {
  return prompts.filter((prompt) => prompt.startsWith(`\n${OPENING[opening]}`));
}

async function captureAllChatPrompts(run: () => Promise<unknown>): Promise<string[]> {
  chatPrompts.length = 0;
  for (const method of ['log', 'warn', 'error'] as const) mock.method(console, method, () => {});
  try {
    await run();
  } catch {
    // The '{}' reply fails the parsers of most sites; the prompt was already recorded.
  } finally {
    mock.restoreAll();
  }
  return [...chatPrompts];
}

function assertFixture(name: string, actual: string) {
  if (UPDATE) writeFileSync(path.join(__dirname, 'fixtures', 'prompts', name), actual, 'utf8');
  const expected = readFileSync(path.join(__dirname, 'fixtures', 'prompts', name), 'utf8');
  assert.equal(actual, expected, `${name} differs from the rendered text`);
}

function assertPrompt(name: string, prompt: string | undefined, formatFixture: string) {
  assert.ok(prompt, `${name}: no /api/chat request was recorded`);
  assertFixture(`${name}.prompt.txt`, prompt);
  // Every template ends with `{format_instructions}` and a newline, so the instructions are the prompt's tail.
  const start = prompt.indexOf(FORMAT_INSTRUCTIONS_START);
  assert.ok(start >= 0 && start === prompt.lastIndexOf(FORMAT_INSTRUCTIONS_START), `${name}: one format block`);
  assert.ok(prompt.endsWith('\n'), `${name}: ends with the template newline`);
  assertFixture(`${formatFixture}.format.txt`, prompt.slice(start, -1));
}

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

test('2 evaluateTranslationCandidates evalPrompt', async () => {
  const prompts = await captureChatPrompts('candidates', () => evaluateTranslationCandidates(EVALUATION_ROW));
  assert.equal(prompts.length, 1);
  assertPrompt('candidate-evaluation', prompts[0], 'candidateEvaluationSchema');
});

test('3-4 evaluateWorkspaceOptionsBatch evalPrompt and retryEvalPrompt', async () => {
  const options = [
    { optionKey: 'suggestion:1', suggestedText: VIETNAMESE, sourceLabel: 'AI {draft}', kind: 'suggestion' },
    { optionKey: 'history:2', suggestedText: VIETNAMESE_ALT, sourceLabel: '', kind: 'history' },
  ] as const;
  // The unparsable reply leaves every option unscored, so the retry prompt (and single-option rescues) follow.
  const prompts = await captureAllChatPrompts(() => evaluateWorkspaceOptionsBatch(EVALUATION_ROW, [...options]));
  const batch = withOpening(prompts, 'workspaceBatch');
  const retry = withOpening(prompts, 'workspaceRetry');
  assert.equal(batch.length, 1);
  assert.ok(retry.length >= 1, 'no retry request was recorded');
  assertPrompt('workspace-option-batch', batch[0], 'workspaceOptionBatchEvaluationSchema');
  assertPrompt('workspace-option-retry', retry[0], 'workspaceOptionBatchEvaluationSchema');
});

test('5 evaluateSingleTranslationText evalPrompt', async () => {
  const prompts = await captureChatPrompts('single', () => evaluateSingleTranslationText('golden-project', ENGLISH, VIETNAMESE));
  assert.equal(prompts.length, 1);
  assertPrompt('single-candidate-evaluation', prompts[0], 'singleCandidateEvaluationSchema');
});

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
