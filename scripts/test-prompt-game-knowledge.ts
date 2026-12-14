import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import { DEFAULT_FALLBACK_PROMPT, renderFallbackPromptTemplate } from '../lib/prompt-defaults';
import type { GameKnowledgeMatch } from '../services/game-knowledge.service';

process.env.SKIP_ENV_VALIDATION = '1';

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

// Templates using {contextText} already carry game knowledge: no second copy.
const withContext = renderFallbackPromptTemplate('Context:\n{contextText}\n\nEnglish source:\n{englishText}', {
  englishText: 'Hi', contextText: knowledge, gameKnowledgeContext: knowledge,
});
assert.equal(withContext.split('Writing is a skill').length - 1, 1);

// Raw game text with $-patterns is inserted literally.
const dollar = "Costs $' and $$ and $&";
const fromDollar = renderFallbackPromptTemplate(custom, { englishText: 'Hi', gameKnowledgeContext: dollar });
assert.ok(fromDollar.includes(dollar));
assert.equal(fromDollar.split('English source:').length - 1, 1);

// The cutoff uses the raw cosine distance, not the boosted one (imported after SKIP_ENV_VALIDATION is set).
async function main() {
  const { keepRelevantGameKnowledge } = await import('../services/game-knowledge.service');
  const match = (distance: number, rawDistance?: number) => ({ distance, rawDistance, title: 't' }) as GameKnowledgeMatch;
  assert.equal(keepRelevantGameKnowledge([match(0.1, 0.22)]).length, 1);
  assert.equal(keepRelevantGameKnowledge([match(0.1, 0.2201)]).length, 0, 'boost must not let a weak match in');
  assert.equal(keepRelevantGameKnowledge([match(0.3)]).length, 0, 'falls back to distance');

  // Batch translation prompts (both templates) carry the retrieved game knowledge.
  const batchSource = readModuleSource('services/batch-translation.service.ts').replace(/\r\n/g, '\n');
  assert.ok(batchSource.includes('gameKnowledge:\n${item.gameKnowledgeContext}'));
  assert.ok(batchSource.includes('${contextPack.gameKnowledgeContext}'));

  console.log('prompt game knowledge tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
