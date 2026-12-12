import assert from 'node:assert/strict';
import { DEFAULT_FALLBACK_PROMPT, renderFallbackPromptTemplate } from '../lib/prompt-defaults';

const knowledge = '1. [wiki:skill | BG] Writing (similarity: 0.71)\n   Writing is a skill...';
const header = 'Game knowledge (wiki/tuning, background only):';

// Default prompt: the placeholder is filled in place, once, before the English source.
const fromDefault = renderFallbackPromptTemplate(DEFAULT_FALLBACK_PROMPT, { englishText: 'Practice Writing', gameKnowledgeContext: knowledge });
assert.equal(fromDefault.split(header).length - 1, 1);
assert.ok(fromDefault.includes(`${header}\n${knowledge}`));
assert.ok(fromDefault.indexOf(header) < fromDefault.indexOf('English source:'));
assert.ok(!fromDefault.includes('{gameKnowledgeContext}'));

// Saved custom prompts without the placeholder still get the section, before the English source.
const custom = 'Translate.\n\nEnglish source:\n{englishText}';
const fromCustom = renderFallbackPromptTemplate(custom, { englishText: 'Practice Writing', gameKnowledgeContext: knowledge });
assert.ok(fromCustom.indexOf(header) > 0 && fromCustom.indexOf(header) < fromCustom.indexOf('English source:'));

// Nothing retrieved: no empty section is added to custom prompts.
for (const empty of [undefined, 'None', 'None available']) {
  const rendered = renderFallbackPromptTemplate(custom, { englishText: 'Hi', gameKnowledgeContext: empty });
  assert.ok(!rendered.includes(header), String(empty));
}

console.log('prompt game knowledge tests passed');
