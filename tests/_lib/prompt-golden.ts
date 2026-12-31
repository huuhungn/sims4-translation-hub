// W3-01 golden prompts: the rendered text of the 7 `PromptTemplate.fromTemplate` sites and the `getFormatInstructions()`
// output of the 6 `StructuredOutputParser.fromZodSchema` parsers, byte for byte, so the LangChain removal (W5-07) can
// prove its local renderer. Each site runs for real and the prompt is read from the `/api/chat` request body that a
// `globalThis.fetch` stub records. The runner's dead DB makes every context source fall back to its empty text, so the
// context-pack sections are stable. Inputs carry braces (`{0.SimFirstName}`, `{M0.}{F0.}`, a literal `{englishText}`,
// JSON) to pin f-string semantics: substituted values are never parsed again.
// The fixtures assume DB errors fail fast: a context source that ends by its own timeout instead (a timeout renders the
// same today, but sets skip windows and trips breakers) would make them racy, so keep DB failure the first outcome.
// That is also why each slow site has its own test file: one process per site, so postgres.js reconnect backoff from
// an earlier site never delays the next one.
// UPDATE_PROMPT_GOLDEN_FIXTURES=1 rewrites the fixtures.
// Test files import this module before any service, so the env below is set before the services read it.
process.env.AI_CHAT_PROVIDER_ORDER = 'ollama';
process.env.OLLAMA_CHAT_MODEL = 'golden-chat';
process.env.EVALUATION_CHAT_MODEL = '';
process.env.TRANSLATION_DRAFT_MODEL = '';
process.env.TRANSLATION_DRAFT_PROFILE = 'default';

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import { FORCED_ENV } from '../../scripts/run-tests.mjs';
import type { TranslationForEvaluation } from '../../services/translation.service';

const UPDATE = process.env.UPDATE_PROMPT_GOLDEN_FIXTURES === '1';
// First line of LangChain's StructuredOutputParser format instructions.
const FORMAT_INSTRUCTIONS_START = 'You must format your output as a JSON value that adheres to a given "JSON Schema" instance.';

export const ENGLISH = '{0.SimFirstName} told {M0.him}{F0.her}: "{englishText}" means {"mood":{"level":2}}.';
export const VIETNAMESE = '{0.SimFirstName} nói với {M0.anh ấy}{F0.cô ấy}: "{englishText}" nghĩa là {"mood":{"level":2}}.';
export const VIETNAMESE_ALT = '{0.SimFirstName} bảo {M0.anh ấy}{F0.cô ấy}: "{englishText}" là {"mood":{"level":2}}.';

export const ROW = {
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

export const EVALUATION_ROW: TranslationForEvaluation = {
  ...ROW,
  candidates: [VIETNAMESE, VIETNAMESE_ALT],
  candidateScores: null,
};

const chatPrompts: string[] = [];

// Call once at the top of each golden test file.
export function setupGoldenHarness() {
  const originalFetch = globalThis.fetch;
  test.before(() => {
    // Outside `npm test` the imports load `.env.local`: live glossary and memory would reach the fixtures, and the
    // retrieval trace would be written to the live DB.
    assert.equal(process.env.DATABASE_URL, FORCED_ENV.DATABASE_URL, 'run through npm test: fixtures assume the dead stack');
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
}

// First template line of each site; context building can add other chat calls (the pronoun advisory on `{M0.}{F0.}`).
const OPENING = {
  batch: 'You are batch-translating English strings for The Sims 4 into Vietnamese.',
  candidates: 'You are evaluating Vietnamese translation candidates for a single Sims 4 source string.',
  workspaceBatch: 'Score Vietnamese translation options for one Sims 4 source string. Return raw JSON only.',
  workspaceRetry: 'Return raw JSON scores for the missing optionKey values only:',
  single: 'You are evaluating a Vietnamese translation for a single Sims 4 source string.',
  tieBreak: 'You are a native Vietnamese Sims 4 player acting as a tie-breaker judge.',
  pronoun: 'You are a Vietnamese localization specialist for The Sims 4.',
  refine: 'You are improving one Vietnamese translation of a Sims 4 source string.',
} as const;

export async function captureChatPrompts(opening: keyof typeof OPENING, run: () => Promise<unknown>): Promise<string[]> {
  return withOpening(await captureAllChatPrompts(run), opening);
}

export function withOpening(prompts: string[], opening: keyof typeof OPENING): string[] {
  return prompts.filter((prompt) => prompt.startsWith(`\n${OPENING[opening]}`));
}

export async function captureAllChatPrompts(run: () => Promise<unknown>): Promise<string[]> {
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
  if (UPDATE) writeFileSync(path.join(__dirname, '..', 'fixtures', 'prompts', name), actual, 'utf8');
  const expected = readFileSync(path.join(__dirname, '..', 'fixtures', 'prompts', name), 'utf8');
  assert.equal(actual, expected, `${name} differs from the rendered text`);
}

/** `formatFixture` is null only for a site that asks for plain text, so its prompt has no format block. */
export function assertPrompt(name: string, prompt: string | undefined, formatFixture: string | null) {
  assert.ok(prompt, `${name}: no /api/chat request was recorded`);
  assertFixture(`${name}.prompt.txt`, prompt);
  if (formatFixture === null) return assert.ok(!prompt.includes(FORMAT_INSTRUCTIONS_START), `${name}: no format block`);
  // Every template ends with `{format_instructions}` and a newline, so the instructions are the prompt's tail.
  const start = prompt.indexOf(FORMAT_INSTRUCTIONS_START);
  assert.ok(start >= 0 && start === prompt.lastIndexOf(FORMAT_INSTRUCTIONS_START), `${name}: one format block`);
  assert.ok(prompt.endsWith('\n'), `${name}: ends with the template newline`);
  assertFixture(`${formatFixture}.format.txt`, prompt.slice(start, -1));
}
