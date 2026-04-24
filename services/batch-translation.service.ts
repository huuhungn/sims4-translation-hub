import { z } from 'zod';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { getChatModel } from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { buildPronounAdvisoryContext } from './pronoun.service';
import { formatGlossaryForPrompt, getGlossaryMatchesForText } from './glossary.service';
import { getSemanticTranslationMatches } from './semantic-memory.service';
import { generateFallbackTranslation } from './generation.service';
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

function formatSemanticContext(
  matches: Awaited<ReturnType<typeof getSemanticTranslationMatches>>
): string {
  if (matches.length === 0) {
    return 'None';
  }

  return matches
    .map(
      (match, index) =>
        `${index + 1}. [${match.dlcTag ?? 'BASE_GAME'} | ${(1 - match.distance).toFixed(2)}] ${match.englishText} => ${match.vietnameseText}`
    )
    .join('\n');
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
      const glossaryMatches = await getGlossaryMatchesForText(translation.projectId, translation.englishText, 10);
      const semanticMatches = await getSemanticTranslationMatches(translation.englishText, {
        dlcTag: translation.dlcTag,
        limit: 3,
        excludeTranslationId: translation.id,
      });
      const pronounContext = await buildPronounAdvisoryContext(translation.englishText);

      return {
        translationId: translation.id,
        instanceId: translation.instanceId,
        dlcTag: translation.dlcTag,
        englishText: translation.englishText,
        glossaryText: formatGlossaryForPrompt(glossaryMatches),
        semanticText: formatSemanticContext(semanticMatches),
        pronounContext,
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
- Use semantic matches and glossary entries only when they are clearly relevant and improve consistency.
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
glossary: ${item.glossaryText}
semanticMatches:
${item.semanticText}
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
