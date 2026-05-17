import { z } from 'zod';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getChatModel,
  runWithOllamaChatSlot,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { generateFallbackTranslation } from './generation.service';
import { buildAiContextPack, type AiContextPack } from './ai-context-pack.service';
import { finalizeCandidateEvaluation } from './evaluation.service';
import { repairGeneratedProtectedSyntax } from '@/lib/protected-syntax';
import type { CandidateScore } from '@/types';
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
  validation: BatchGeneratedSuggestionValidation | null;
}

export interface BatchGeneratedSuggestionValidation {
  score: number;
  scorePercent: number;
  absoluteScore?: number | null;
  qualityVerdict?: CandidateScore['qualityVerdict'];
  reasoning: string;
  rubric: NonNullable<CandidateScore['rubric']>;
  riskFlags: NonNullable<CandidateScore['riskFlags']>;
  languageStatus: NonNullable<CandidateScore['languageStatus']>;
  formatStatus: NonNullable<CandidateScore['formatStatus']>;
  autoApproveBlockedReason: string;
  evaluationVersion: string;
}

const BATCH_TRANSLATION_VALIDATION_VERSION = 'batch-translation-deterministic-v1';

type BatchValidationGlossaryMatch = Pick<AiContextPack['glossaryMatches'][number], 'englishTerm' | 'vietnameseTerm'>;

export type BatchTranslationRuntimeHooks = {
  onLlmQueueWaitStart?: () => void | Promise<void>;
  onLlmStart?: () => void | Promise<void>;
};

function buildBatchValidationRubric(scorePercent: number, formatStatus: CandidateScore['formatStatus']): NonNullable<CandidateScore['rubric']> {
  const score = Math.max(0, Math.min(100, Math.round(scorePercent)));
  return {
    meaningAccuracy: score,
    vietnameseNaturalness: score,
    terminologyConsistency: score,
    simsTone: score,
    formatIntegrity: formatStatus === 'pass' ? score : Math.min(score, 40),
    contextFit: score,
  };
}

function getBatchBlockedReason(result: ReturnType<typeof finalizeCandidateEvaluation>): string {
  const flags = result.riskFlags ?? [];
  if (flags.includes('source_copy')) return 'Batch output copies the English source and needs manual review.';
  if (flags.includes('english_dominant')) return 'Batch output is still mostly English and needs manual review.';
  if (flags.includes('mixed_language')) return 'Batch output mixes English and Vietnamese heavily and needs manual review.';
  if (flags.includes('literal_mistranslation')) return 'Batch output uses a literal translation that changes the intended meaning.';
  if (flags.includes('format_mismatch')) return 'Batch output changes protected tags, placeholders, Sims literals, separators, or line breaks.';
  if (flags.includes('empty_translation')) return 'Batch output is empty and needs manual review.';
  return 'Batch output failed deterministic safety validation.';
}

export function validateBatchTranslationResult(
  translation: Pick<TranslationForBatchTranslation, 'englishText'>,
  generatedText: string,
  reasoning: string,
  options: { glossaryMatches?: BatchValidationGlossaryMatch[] } = {}
): { text: string; reasoning: string; validation: BatchGeneratedSuggestionValidation | null } {
  const repaired = repairGeneratedProtectedSyntax(translation.englishText, generatedText);
  const normalizedReasoning = repaired.changed
    ? `Protected syntax was normalized after batch generation. ${reasoning}`.trim()
    : reasoning;
  const finalized = finalizeCandidateEvaluation(translation.englishText, repaired.text, {
    score: 8,
    rubric: buildBatchValidationRubric(80, repaired.comparison.matches ? 'pass' : 'mismatch'),
    reasoning: normalizedReasoning,
  }, {
    glossaryMatches: options.glossaryMatches,
  });
  const riskFlags = finalized.riskFlags ?? [];
  const shouldPersistValidation =
    riskFlags.length > 0 ||
    finalized.languageStatus !== 'vietnamese' ||
    finalized.formatStatus !== 'pass';

  if (!shouldPersistValidation) {
    return {
      text: repaired.text,
      reasoning: normalizedReasoning,
      validation: null,
    };
  }

  const scorePercent = Math.max(0, Math.min(100, Math.round(finalized.scorePercent ?? finalized.score * 10)));
  return {
    text: repaired.text,
    reasoning: normalizedReasoning,
    validation: {
      score: finalized.score,
      scorePercent,
      absoluteScore: finalized.absoluteScore,
      qualityVerdict: finalized.qualityVerdict,
      reasoning: finalized.reasoning,
      rubric: buildBatchValidationRubric(scorePercent, finalized.formatStatus ?? 'mismatch'),
      riskFlags,
      languageStatus: finalized.languageStatus ?? 'unknown',
      formatStatus: finalized.formatStatus ?? 'mismatch',
      autoApproveBlockedReason: finalized.autoApproveBlockedReason ?? getBatchBlockedReason(finalized),
      evaluationVersion: BATCH_TRANSLATION_VALIDATION_VERSION,
    },
  };
}

export async function generateBatchTranslations(
  translations: TranslationForBatchTranslation[],
  runtime: BatchTranslationRuntimeHooks = {}
): Promise<BatchTranslationResultItem[]> {
  if (translations.length === 0) {
    return [];
  }

  console.log(
    `[BatchTranslate] Generating batch suggestions for translations: ${translations.map((item) => item.id).join(', ')}`
  );

  const prompts = await getActivePrompts();
  const llm = await getChatModel({
    timeoutMs: getAiJobLlmTimeoutMs(),
    maxRetries: 0,
    useFallbackBaseUrls: true,
  });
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
        qualityHintsText: contextPack.qualityHintsText,
        candidateMemory: contextPack.candidateMemory,
        pronounContext: contextPack.pronounContext,
        glossaryMatches: contextPack.glossaryMatches,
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
- Preserve HTML attributes, URLs, CSS classes, Sims literals, line breaks, trademarks, pack/product names, and official-looking feature titles unless glossary context says otherwise.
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
qualityHints:
${item.qualityHintsText}
candidateMemory:
${item.candidateMemory}
pronounGuidance: ${item.pronounContext}
`.trim()
    )
    .join('\n\n');

  await runtime.onLlmQueueWaitStart?.();
  const parsed = await runWithOllamaChatSlot(
    () =>
      chain.invoke({
        customGuidance: prompts.fallbackPrompt,
        itemsText,
        format_instructions: parser.getFormatInstructions(),
      }),
    {
      label: 'Batch translation generation',
      queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
      onAcquired: runtime.onLlmStart,
    }
  );

  if (parsed.items.length !== translations.length) {
    throw new Error(
      `Batch translation parser returned ${parsed.items.length} items for ${translations.length} requested rows`
    );
  }

  return parsed.items.map((item, index) => {
    const translation = translations[index];
    if (!translation) return null;
    const validated = validateBatchTranslationResult(
      translation,
      item.text.trim(),
      item.reasoning.trim(),
      { glossaryMatches: items[index]?.glossaryMatches }
    );
    return {
      translationId: translation.id,
      text: validated.text,
      reasoning: validated.reasoning,
      validation: validated.validation,
    };
  }).filter((item): item is BatchTranslationResultItem => Boolean(item));
}

export async function generateBatchTranslationsWithFallback(
  translations: TranslationForBatchTranslation[],
  runtime: BatchTranslationRuntimeHooks = {}
): Promise<BatchTranslationResultItem[]> {
  try {
    return await generateBatchTranslations(translations, runtime);
  } catch (error) {
    console.warn('[BatchTranslate] Falling back to per-row generation after batch failure.', error);

    const fallbackResults = await Promise.all(
      translations.map(async (translation) => {
        try {
          const text = await generateFallbackTranslation(
            {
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
            },
            runtime
          );

          const validationContext = await buildAiContextPack(translation, {
            action: 'batch_translation_validation',
            persistTrace: false,
          });
          const validated = validateBatchTranslationResult(
            translation,
            text,
            'Generated via per-row fallback after batch prompt failure.',
            { glossaryMatches: validationContext.glossaryMatches }
          );

          return {
            translationId: translation.id,
            text: validated.text,
            reasoning: validated.reasoning,
            validation: validated.validation,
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
