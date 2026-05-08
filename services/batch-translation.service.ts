import { z } from 'zod';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { getChatModel } from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { generateFallbackTranslation } from './generation.service';
import { buildAiContextPack } from './ai-context-pack.service';
import type { TranslationForBatchTranslation } from './translation.service';

const batchTranslationSchema = z.object({
  items: z.array(
    z.object({
      text: z.string().min(1),
      reasoning: z.string().min(1),
    })
  ).min(1),
});

export interface BatchTranslationResultItem {
  translationId: number;
  text: string;
  reasoning: string;
}

export async function generateBatchTranslations(
  translations: TranslationForBatchTranslation[]
): Promise<BatchTranslationResultItem[]> {
  if (translations.length === 0) {
    return [];
  }

  console.log(
    `[BatchTranslate] Generating batch suggestions for translations: ${translations.map((item) => item.id).join(', ')}`
  );

  const prompts = await getActivePrompts();
  const llm = await getChatModel();
  const parser = StructuredOutputParser.fromZodSchema(batchTranslationSchema);

  const items = await Promise.all(
    translations.map(async (translation) => {
      const contextPack = await buildAiContextPack(translation, {
        action: 'batch_translation',
        persistTrace: true,
      });

      return {
        translationId: translation.id,
        instanceId: translation.instanceId,
        dlcTag: translation.dlcTag,
        englishText: translation.englishText,
        sourceMeta: contextPack.sourceMeta,
        formatRules: contextPack.formatRules,
        glossaryText: contextPack.glossaryText,
        approvedMemory: contextPack.approvedMemory,
        crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
        dictionaryContext: contextPack.dictionaryContext,
        candidateMemory: contextPack.candidateMemory,
        pronounContext: contextPack.pronounContext,
      };
    })
  );

  const prompt = PromptTemplate.fromTemplate(`
You are batch-translating English strings for The Sims 4 into Vietnamese.

Generation guidance:
{customGuidance}

Rules:
- Translate every item.
- Preserve all game tags exactly, including placeholders like {{0.SimName}}, XML tags, and formatting tokens.
- Keep tone consistent across the whole batch.
- Use approved memory and glossary entries only when they are clearly relevant and improve consistency.
- Treat same-instance cross-locale references and dictionary references as context clues only; they are not approved Vietnamese memory.
- Cross-locale references can help tone, Simlish, and meaning, but they must not be copied or used as approval evidence by themselves.
- If Context Matches look unrelated, weak, or noisy, ignore them and translate naturally.
- Return one result per input item and preserve the same order.

Items:
{itemsText}

{format_instructions}
`);

  const chain = RunnableSequence.from([prompt, llm, parser]).withRetry({
    stopAfterAttempt: 2,
    onFailedAttempt: (error) => {
      console.warn('[BatchTranslate] Batch prompt failed, retrying...', error.message);
    },
  });

  const itemsText = items
    .map(
      (item, index) => `
[${index}]
translationId: ${item.translationId}
instanceId: ${item.instanceId}
dlcTag: ${item.dlcTag}
englishText: ${item.englishText}
sourceMeta:
${item.sourceMeta}
formatRules:
${item.formatRules}
glossary: ${item.glossaryText}
approvedMemory:
${item.approvedMemory}
crossLocaleExactReferences:
${item.crossLocaleExactReferences}
dictionaryContext:
${item.dictionaryContext}
candidateMemory:
${item.candidateMemory}
pronounGuidance: ${item.pronounContext}
`.trim()
    )
    .join('\n\n');

  const parsed = await chain.invoke({
    customGuidance: prompts.fallbackPrompt,
    itemsText,
    format_instructions: parser.getFormatInstructions(),
  });

  if (parsed.items.length !== translations.length) {
    throw new Error(
      `Batch translation parser returned ${parsed.items.length} items for ${translations.length} requested rows`
    );
  }

  return parsed.items.map((item, index) => ({
    translationId: translations[index]?.id,
    text: item.text.trim(),
    reasoning: item.reasoning.trim(),
  })).filter((item): item is BatchTranslationResultItem => Number.isInteger(item.translationId));
}

export async function generateBatchTranslationsWithFallback(
  translations: TranslationForBatchTranslation[]
): Promise<BatchTranslationResultItem[]> {
  try {
    return await generateBatchTranslations(translations);
  } catch (error) {
    console.warn('[BatchTranslate] Falling back to per-row generation after batch failure.', error);

    const fallbackResults = await Promise.all(
      translations.map(async (translation) => {
        try {
          const text = await generateFallbackTranslation({
            id: translation.id,
            instanceId: translation.instanceId,
            projectId: translation.projectId,
            fileId: translation.fileId,
            sourceScopeKind: translation.sourceScopeKind,
            sourceScopeKey: translation.sourceScopeKey,
            sourceLabel: translation.sourceLabel,
            dlcTag: translation.dlcTag,
            categoryTag: translation.categoryTag,
            englishText: translation.englishText,
            vietnameseText: translation.vietnameseText,
            aiSuggestion: translation.aiSuggestion,
            status: translation.status,
            candidates: [],
            candidateScores: null,
          });

          return {
            translationId: translation.id,
            text,
            reasoning: 'Generated via per-row fallback after batch prompt failure.',
          };
        } catch (fallbackError) {
          console.error(
            `[BatchTranslate] Per-row fallback failed for translation ${translation.id}.`,
            fallbackError
          );
          throw fallbackError;
        }
      })
    );

    return fallbackResults;
  }
}
