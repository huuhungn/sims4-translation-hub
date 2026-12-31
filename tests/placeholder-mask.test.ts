// W11-07: the markers themselves, and what the two translation call sites send and store with the flag on and off.
import { ROW } from './_lib/prompt-golden';
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { formatMarkerRules, maskProtectedSyntax, replaceMarkers, unmaskProtectedSyntax } from '../domain/text/placeholder-mask';
import { env } from '../lib/env';
import { FORCED_ENV } from '../scripts/run-tests.mjs';

// Each failed query of the dead DB then uses a fresh connection instead of waiting out a reconnect backoff (40 s in
// all). The pool is built when a service is first loaded, so the services are imported inside the tests.
process.env.DB_POOL_SIZE = '200';
const generateBatch = async (rows: Array<typeof row | typeof plainRow>) =>
  (await import('../services/batch-translation.service')).generateBatchTranslations(rows);

function mask(source: string) {
  const masked = maskProtectedSyntax(source);
  assert.ok(masked, `nothing masked in ${source}`);
  return masked;
}

test('every protected kind makes the round trip', () => {
  for (const [source, text] of [
    ['{0.SimFirstName} is here.', '⟦1⟧ is here.'],
    ['{0.SimLastName|xxUpper} met {1.SimFirstName}.', '⟦1⟧ met ⟦2⟧.'],
    ['Press <b>Play</b><br/>now', 'Press ⟦1⟧Play⟦2⟧⟦3⟧now'],
    ['<font color="{0.String}">Red</font>', '⟦1⟧Red⟦2⟧'],
    ['[PH] costs %s, 50%% off', '⟦1⟧ costs ⟦2⟧, 50⟦3⟧ off'],
    ['Hug {M0.{0.SimFirstName}}{F0.{1.SimFirstName}}', 'Hug ⟦1⟧⟦2⟧'],
    ['{0.SimFirstName} and {0.SimFirstName}', '⟦1⟧ and ⟦2⟧'],
  ]) {
    const masked = mask(source);
    assert.equal(masked.text, text);
    assert.equal(unmaskProtectedSyntax(masked, masked.text), source);
  }
});

test('branches, § literals and line breaks stay in the masked text', () => {
  const masked = mask('{0.SimFirstName} lost {M0.his}{F0.her} {S1.cat}{P1.cats}.\\n§5 fee\n<i>Ouch</i>');
  assert.equal(masked.text, '⟦1⟧ lost {M0.his}{F0.her} {S1.cat}{P1.cats}.\\n§5 fee\n⟦2⟧Ouch⟦3⟧');
  assert.equal(maskProtectedSyntax('{M0.He}{F0.She} pays §5.'), null);
  assert.equal(maskProtectedSyntax('Plain text'), null);
});

test('a pronoun token stays, because a translation may leave it out or write a gender branch for it', () => {
  assert.equal(mask('{0.SimFirstName} lost {0.SimPronounPossessiveDependent} tea.').text, '⟦1⟧ lost {0.SimPronounPossessiveDependent} tea.');
  assert.equal(maskProtectedSyntax('{0.SimPronounSubjective|xxUpper} waves.'), null);
});

test('the rules of a masked row name each marker and keep the style rules of its tags', async () => {
  const { buildModelSource } = await import('../services/generation.service');
  const { formatRulesForSource } = await import('../services/ai-context-pack.service');
  const rules = (source: string) => buildModelSource(source, formatRulesForSource(source), true).formatRules;
  const bold = rules('{0.SimFirstName}<br/>pressed <b>Play</b>.');
  assert.ok(bold.startsWith('Markers: ⟦1⟧ = placeholder; ⟦2⟧ = br tag; ⟦3⟧ = opening b tag; ⟦4⟧ = closing b tag\n'));
  assert.match(bold, /TAG INTEGRATION/);
  assert.match(bold, /UI TITLE CASE: Vietnamese text between the markers of a b or i tag that/);
  assert.match(bold, /HTML\/XML tags: None/);
  assert.doesNotMatch(bold, /<b>|SimFirstName/);
  assert.doesNotMatch(rules('{0.SimFirstName} waves.'), /TAG INTEGRATION|UI TITLE CASE/);
});

test('an encoded source is masked in its decoded form, also when it was encoded twice', () => {
  assert.deepEqual(mask('&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;'), { text: '⟦1⟧Tom & Jerry⟦2⟧', items: ['<b>', '</b>'] });
  assert.equal(maskProtectedSyntax('&amp;lt;b&amp;gt; {0.String}')?.text, '&lt;b&gt; ⟦1⟧');
});

test('an English-only modifier does not come back with the item', () => {
  assert.deepEqual(mask('Buy {0.String|enAn}.'), { text: 'Buy ⟦1⟧.', items: ['{0.String}'] });
});

test('a source that already uses the marker brackets is not masked', () => {
  assert.equal(maskProtectedSyntax('{0.SimFirstName} saw ⟦1⟧'), null);
  assert.equal(maskProtectedSyntax('{0.SimFirstName} saw ⟧'), null);
});

test('a missing, repeated, unknown or altered marker is reported', () => {
  const masked = mask('{0.SimFirstName} likes <b>tea</b>');
  assert.equal(unmaskProtectedSyntax(masked, '⟦2⟧Trà⟦3⟧ là món ⟦1⟧ thích'), '<b>Trà</b> là món {0.SimFirstName} thích');
  for (const output of [
    '⟦1⟧ thích ⟦2⟧trà',
    '⟦1⟧ thích ⟦1⟧ ⟦2⟧trà⟦3⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦2⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦4⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦3⟧⟦4⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦ 3 ⟧',
    '[1] thích ⟦2⟧trà⟦3⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦3⟧⟧',
  ]) {
    assert.equal(unmaskProtectedSyntax(masked, output), null, output);
  }
});

test('reasoning never keeps a marker, whatever the model wrote', () => {
  const masked = mask('{0.SimFirstName} waves');
  assert.equal(replaceMarkers(masked, 'Kept ⟦1⟧ and ⟦1⟧, dropped ⟦7⟧ and ⟦x⟧.'), 'Kept {0.SimFirstName} and {0.SimFirstName}, dropped  and x.');
});

const SOURCE = '{0.SimFirstName} gave {M1.him}{F1.her} <b>tea</b>.';
const MASKED = '⟦1⟧ gave {M1.him}{F1.her} ⟦2⟧tea⟦3⟧.';
const GOOD = '⟦1⟧ tặng {M1.cậu ấy}{F1.cô ấy} ⟦2⟧trà⟦3⟧.';
const RESTORED = '{0.SimFirstName} tặng {M1.cậu ấy}{F1.cô ấy} <b>trà</b>.';
const row = { ...ROW, englishText: SOURCE };
const plainRow = { ...ROW, id: 102, englishText: 'Drink tea.' };
const batchReply = (...texts: string[]) =>
  JSON.stringify({ items: texts.map((text) => ({ text, reasoning: 'Kept ⟦1⟧.' })) });

const originalFetch = globalThis.fetch;
const originalFlag = env.TRANSLATION_MASK_PROTECTED_SYNTAX;
test.after(() => {
  globalThis.fetch = originalFetch;
  env.TRANSLATION_MASK_PROTECTED_SYNTAX = originalFlag;
});

// Answers the translation calls in order and returns their prompts; other chat calls (the pronoun advisory) get '{}'.
async function run<T>(flag: '0' | '1', isTranslation: (prompt: string) => boolean, replies: string[], call: () => Promise<T>) {
  assert.equal(process.env.DATABASE_URL, FORCED_ENV.DATABASE_URL, 'run through npm test: the services must not reach a real DB');
  const prompts: string[] = [];
  env.TRANSLATION_MASK_PROTECTED_SYNTAX = flag;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'golden-chat' }] });
    if (!url.endsWith('/api/chat')) return new Response('offline', { status: 503 });
    const prompt = (JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[0].content;
    if (!isTranslation(prompt)) return Response.json({ message: { content: '{}' } });
    prompts.push(prompt);
    return Response.json({ message: { content: replies[prompts.length - 1] ?? '' } });
  }) as typeof fetch;
  for (const method of ['log', 'warn', 'error'] as const) mock.method(console, method, () => {});
  try {
    return { result: await call(), prompts };
  } finally {
    mock.restoreAll();
  }
}

const isBatch = (prompt: string) => prompt.startsWith('\nYou are batch-translating');
const isSingle = (prompt: string) => prompt.startsWith('You are a professional Vietnamese localization translator');
const isTranslationPrompt = (prompt: string) => isBatch(prompt) || isSingle(prompt);

function assertMasked(prompt: string) {
  assert.ok(prompt.includes(MASKED));
  assert.ok(prompt.includes(formatMarkerRules(mask(SOURCE))));
  for (const hidden of ['{0.SimFirstName}', '<b>tea</b>']) assert.ok(!prompt.includes(hidden), hidden);
}

function assertUnmasked(prompt: string) {
  assert.ok(prompt.includes(SOURCE));
  assert.doesNotMatch(prompt, /[⟦⟧]/);
}

test('batch, flag on: the model sees markers and the stored text has the items back', async () => {
  const { result, prompts } = await run('1', isBatch, [batchReply(GOOD, 'Uống trà đi.')], () => generateBatch([row, plainRow]));
  assert.equal(prompts.length, 1);
  assertMasked(prompts[0]);
  assert.deepEqual(result.map((item) => item.text), [RESTORED, 'Uống trà đi.']);
  assert.match(result[0].reasoning, /Kept \{0\.SimFirstName\}\./);
  assert.doesNotMatch(JSON.stringify(result), /[⟦⟧]/);
  assert.ok(result.every((item) => !('restoreFallback' in item)));
});

test('batch, flag on: only the row that lost a marker is generated again, unmasked', async () => {
  const { result, prompts } = await run('1', isBatch, [batchReply('⟦1⟧ tặng trà.', 'Uống trà đi.'), batchReply(RESTORED)], () =>
    generateBatch([row, plainRow])
  );
  assert.equal(prompts.length, 2);
  assertUnmasked(prompts[1]);
  assert.ok(!prompts[1].includes(plainRow.englishText));
  assert.deepEqual(result.map((item) => [item.translationId, item.text, item.restoreFallback]), [
    [ROW.id, RESTORED, true],
    [plainRow.id, 'Uống trà đi.', undefined],
  ]);
});

test('batch, flag on: a marker that strays into a row without markers is not stored', async () => {
  const { result, prompts } = await run('1', isBatch, [batchReply(GOOD, '⟦1⟧ uống trà đi.'), batchReply('Uống trà đi.')], () =>
    generateBatch([row, plainRow])
  );
  assert.equal(prompts.length, 2);
  assert.ok(prompts[1].includes(plainRow.englishText) && !/[⟦⟧]/.test(prompts[1]));
  assert.deepEqual(result.map((item) => [item.text, item.restoreFallback]), [[RESTORED, undefined], ['Uống trà đi.', true]]);
  assert.doesNotMatch(JSON.stringify(result[0]), /[⟦⟧]/);
});

test('batch, flag on: broken JSON for the second generation of one row does not touch the other rows', async () => {
  const { result, prompts } = await run('1', isTranslationPrompt, [batchReply('⟦1⟧ tặng trà.', 'Uống trà đi.'), 'not json', RESTORED], () =>
    generateBatch([row, plainRow])
  );
  assert.equal(prompts.length, 3);
  assert.ok(isSingle(prompts[2]));
  for (const prompt of prompts.slice(1)) {
    assertUnmasked(prompt);
    assert.ok(!prompt.includes(plainRow.englishText));
  }
  assert.deepEqual(result.map((item) => [item.translationId, item.text, item.restoreFallback]), [
    [ROW.id, RESTORED, true],
    [plainRow.id, 'Uống trà đi.', undefined],
  ]);
});

test('batch, flag off: the prompt carries the source as it is', async () => {
  const { result, prompts } = await run('0', isBatch, [batchReply(RESTORED)], () => generateBatch([row]));
  assert.equal(prompts.length, 1);
  assertUnmasked(prompts[0]);
  assert.equal(result[0].text, RESTORED);
});

test('single row: masked and restored, unmasked after a lost marker, unchanged with the flag off', async () => {
  const { generateFallbackTranslationWithMetadata } = await import('../services/generation.service');
  const generate = () => generateFallbackTranslationWithMetadata({ ...row, candidates: [], candidateScores: null });

  const on = await run('1', isSingle, [GOOD], generate);
  assert.equal(on.prompts.length, 1);
  assertMasked(on.prompts[0]);
  assert.equal(on.result.text, RESTORED);

  const lost = await run('1', isSingle, ['⟦1⟧ tặng trà.', RESTORED], generate);
  assert.equal(lost.prompts.length, 2);
  assertUnmasked(lost.prompts[1]);
  assert.equal(lost.result.text, RESTORED);

  const off = await run('0', isSingle, [RESTORED], generate);
  assert.equal(off.prompts.length, 1);
  assertUnmasked(off.prompts[0]);
  assert.equal(off.result.text, RESTORED);
});
