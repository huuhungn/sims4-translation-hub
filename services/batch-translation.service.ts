import { z } from 'zod';
import { env } from '@/lib/env';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredChatRuntimeModelName,
  invokeConfiguredChatTextWithSlotResult,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { generateFallbackTranslationWithMetadata } from './generation.service';
import { buildAiContextPack, type AiContextPack } from './ai-context-pack.service';
import { finalizeCandidateEvaluation } from './evaluation.service';
import {
  createRagSourceCircuitBreaker,
  type RagRetrievalBudgetProfile,
  type RagSourceCircuitBreaker,
} from './rag-retrieval.service';
import { repairGeneratedProtectedSyntax } from '@/lib/protected-syntax';
import {
  getTranslationDraftModelName,
  getTranslationDraftProfile,
  type TranslationDraftProfile,
} from '@/lib/translation-draft-model';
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
  modelName: string;
  draftProfile: TranslationDraftProfile;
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
  modelName?: string | null;
}

const BATCH_TRANSLATION_VALIDATION_VERSION = 'batch-translation-deterministic-v1';
const BATCH_TRANSLATION_RAG_BUDGET_PROFILE: RagRetrievalBudgetProfile = {
  label: 'batch_translation_draft',
  criticalSourceTimeoutMs: 6_000,
  optionalSourceTimeoutMs: 2_000,
  dictionaryVectorTimeoutMs: 2_000,
  rerankTimeoutMs: 1_500,
  gameKnowledgeTimeoutMs: 3_000,
};
const BATCH_TRANSLATION_RAG_CIRCUIT_THRESHOLDS = {
  approved_memory: 2,
  dictionary_vector_lexical: 1,
  cross_encoder_rerank: 1,
} as const;

type BatchValidationGlossaryMatch = Pick<AiContextPack['glossaryMatches'][number], 'englishTerm' | 'vietnameseTerm'>;

export type BatchTranslationRuntimeHooks = {
  onContextRowStart?: (completed: number, total: number, translationId: number) => void | Promise<void>;
  onContextRowComplete?: (completed: number, total: number, translationId: number) => void | Promise<void>;
  onLlmQueueWaitStart?: () => void | Promise<void>;
  onLlmStart?: () => void | Promise<void>;
  onLlmHeartbeat?: (llmElapsedMs: number) => void | Promise<void>;
  onFallbackRowStart?: (completed: number, total: number, translationId: number) => void | Promise<void>;
  onFallbackRowComplete?: (completed: number, total: number, translationId: number) => void | Promise<void>;
};

export type BatchTranslationOptions = {
  draftModelName?: string | null;
};

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(items.length, Math.floor(concurrency)));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await mapper(items[index] as T, index);
      }
    })
  );

  return results;
}

function getBatchTranslateContextConcurrency(): number {
  return Math.max(1, Math.min(10, Math.floor(Number(env.BATCH_TRANSLATE_CONTEXT_CONCURRENCY) || 1)));
}

function getBatchTranslateFallbackConcurrency(): number {
  return Math.max(1, Math.min(10, Math.floor(Number(env.BATCH_TRANSLATE_FALLBACK_CONCURRENCY) || 1)));
}

function getBatchTranslateLlmTimeoutMs(): number {
  return Math.max(60_000, Math.min(getAiJobLlmTimeoutMs(), Math.floor(Number(env.BATCH_TRANSLATE_LLM_TIMEOUT_MS) || 600_000)));
}

function getBatchTranslateBatchRetryAttempts(): number {
  return Math.max(1, Math.min(3, Math.floor(Number(env.BATCH_TRANSLATE_BATCH_RETRY_ATTEMPTS) || 1)));
}

function getBatchTranslateFallbackRowTimeoutMs(): number {
  return Math.max(60_000, Math.min(getAiJobLlmTimeoutMs(), Math.floor(Number(env.BATCH_TRANSLATE_FALLBACK_ROW_TIMEOUT_MS) || 600_000)));
}

function createBatchTranslationRagCircuitBreaker(): RagSourceCircuitBreaker {
  return createRagSourceCircuitBreaker({
    thresholds: BATCH_TRANSLATION_RAG_CIRCUIT_THRESHOLDS,
  });
}

async function buildBatchTranslationContextPack(
  translation: TranslationForBatchTranslation,
  sourceCircuitBreaker: RagSourceCircuitBreaker,
  persistTrace = true
): Promise<AiContextPack> {
  return buildAiContextPack(translation, {
    action: 'batch_translation',
    persistTrace,
    sourceCircuitBreaker,
    budgetProfile: BATCH_TRANSLATION_RAG_BUDGET_PROFILE,
  });
}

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

function buildTranslateGemmaPrompt(
  translation: TranslationForBatchTranslation,
  contextPack: AiContextPack
): string {
  return `
You are a professional English (en) to Vietnamese (vi-VN) game localization translator.
Your goal is to accurately convey the meaning, tone, and Sims 4 context while using natural Vietnamese for Simmers in Vietnam.
Produce only the Vietnamese translation, without explanations, markdown, quotes, or commentary.

Use the reference context below only when it is relevant. If reference context is sparse or unrelated, ignore it and translate naturally.

Rules:
- Preserve placeholders, XML/HTML tags, formatting codes, URLs, Sims literals, line breaks, and the Sims § symbol exactly.
- Gender branches such as {M0.he}{F0.she} keep their braces, letter and slot, but translate the words inside into Vietnamese (e.g. {M0.cậu ấy}{F0.cô ấy}).
- Preserve pack/product names, IDs, variable names, and file keys unless locked glossary says otherwise.
- Follow locked glossary terms exactly.
- Keep playful Sims 4 tone without adding new facts.

Source metadata:
${contextPack.sourceMeta}

Protected format rules:
${contextPack.formatRules}

Locked glossary and terminology:
${contextPack.glossaryText}

Approved Vietnamese memory:
${contextPack.approvedMemory}

Same-instance cross-locale references:
${contextPack.crossLocaleExactReferences}

Semantic dictionary/reference context:
${contextPack.dictionaryContext}

Quality hints:
${contextPack.qualityHintsText}

Unapproved candidate/upload memory:
${contextPack.candidateMemory}

Pronoun guidance:
${contextPack.pronounContext}

Game knowledge (wiki/tuning, background only):
${contextPack.gameKnowledgeContext}

Please translate the following English text into Vietnamese:


${translation.englishText}
`.trim();
}

export function validateBatchTranslationResult(
  translation: Pick<TranslationForBatchTranslation, 'englishText'>,
  generatedText: string,
  reasoning: string,
  options: { glossaryMatches?: BatchValidationGlossaryMatch[]; modelName?: string | null } = {}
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
      modelName: options.modelName ?? null,
    },
  };
}

export async function generateBatchTranslations(
  translations: TranslationForBatchTranslation[],
  runtime: BatchTranslationRuntimeHooks = {},
  options: BatchTranslationOptions = {}
): Promise<BatchTranslationResultItem[]> {
  if (translations.length === 0) {
    return [];
  }

  const draftModelName = getTranslationDraftModelName(options.draftModelName);
  const draftProfile = getTranslationDraftProfile(draftModelName);
  let runtimeModelName = getConfiguredChatRuntimeModelName(draftModelName);
  const sourceCircuitBreaker = createBatchTranslationRagCircuitBreaker();

  if (draftProfile === 'translategemma') {
    return await generateTranslateGemmaTranslations(translations, runtime, draftModelName, draftProfile, sourceCircuitBreaker);
  }

  console.log(
    `[BatchTranslate] Generating batch suggestions for translations: ${translations.map((item) => item.id).join(', ')}`
  );

  const prompts = await getActivePrompts();
  const parser = StructuredOutputParser.fromZodSchema(batchTranslationSchema);

  let completedContexts = 0;
  const items = await mapWithConcurrency(
    translations,
    getBatchTranslateContextConcurrency(),
    async (translation) => {
      await runtime.onContextRowStart?.(completedContexts, translations.length, translation.id);
      const contextPack = await buildBatchTranslationContextPack(translation, sourceCircuitBreaker);
      completedContexts += 1;
      await runtime.onContextRowComplete?.(completedContexts, translations.length, translation.id);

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
        gameKnowledgeContext: contextPack.gameKnowledgeContext,
        glossaryMatches: contextPack.glossaryMatches,
      };
    }
  );

  const prompt = PromptTemplate.fromTemplate(`
You are batch-translating English strings for The Sims 4 into Vietnamese.

Generation guidance:
{customGuidance}

Rules:
- Translate every item.
- Preserve all game tags exactly, including placeholders like {{0.SimName}}, XML tags, and formatting tokens.
- Gender branches such as {{M0.he}}{{F0.she}} keep their braces, letter and slot, but translate the words inside into Vietnamese.
- Preserve HTML attributes, URLs, CSS classes, Sims literals, line breaks, trademarks, pack/product names, and official-looking feature titles unless glossary context says otherwise.
- Keep tone consistent across the whole batch.
- Use approved memory and glossary entries only when they are clearly relevant and improve consistency.
- Treat same-instance cross-locale references and dictionary references as context clues only; they are not approved Vietnamese memory.
- Cross-locale references can help tone, Simlish, and meaning, but they must not be copied or used as approval evidence by themselves.
- Game knowledge (wiki/tuning) only explains what a term means in the game; never copy its English wording.
- If Context Matches look unrelated, weak, or noisy, ignore them and translate naturally.
- Return one result per input item and preserve the same order.

Items:
{itemsText}

{format_instructions}
`);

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
gameKnowledge:
${item.gameKnowledgeContext}
`.trim()
    )
    .join('\n\n');

  const formattedPrompt = await prompt.format({
    customGuidance: prompts.fallbackPrompt,
    itemsText,
    format_instructions: parser.getFormatInstructions(),
  });
  let heartbeat: NodeJS.Timeout | null = null;
  const parsed = await (async () => {
    try {
      let lastError: unknown;
      const maxAttempts = getBatchTranslateBatchRetryAttempts();
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const chatResult = await invokeConfiguredChatTextWithSlotResult(
            {
              prompt: formattedPrompt,
              modelName: draftModelName,
              timeoutMs: getBatchTranslateLlmTimeoutMs(),
              useFallbackBaseUrls: true,
              format: 'json',
            },
            {
              label: 'Batch translation generation',
              queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
              onQueueWaitStart: runtime.onLlmQueueWaitStart,
              onAcquired: async () => {
                const llmStartedAtMs = Date.now();
                heartbeat = setInterval(() => {
                  void runtime.onLlmHeartbeat?.(Date.now() - llmStartedAtMs);
                }, 15_000);
                await runtime.onLlmStart?.();
              },
            }
          );
          runtimeModelName = chatResult.modelName;
          return await parser.parse(chatResult.text);
        } catch (error) {
          lastError = error;
          if (attempt < maxAttempts) {
            console.warn('[BatchTranslate] Batch prompt failed, retrying...', error);
          }
        } finally {
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error('Batch translation generation failed.');
    } finally {
      if (heartbeat) {
        clearInterval(heartbeat);
      }
    }
  })();

  if (parsed.items.length !== translations.length) {
    throw new Error(
      `Batch translation parser returned ${parsed.items.length} items for ${translations.length} requested rows`
    );
  }

  return parsed.items.map((item, index): BatchTranslationResultItem | null => {
    const translation = translations[index];
    if (!translation) return null;
    const validated = validateBatchTranslationResult(
      translation,
      item.text.trim(),
      item.reasoning.trim(),
      { glossaryMatches: items[index]?.glossaryMatches, modelName: runtimeModelName }
    );
    return {
      translationId: translation.id,
      text: validated.text,
      reasoning: validated.reasoning,
      validation: validated.validation,
      modelName: runtimeModelName,
      draftProfile,
    };
  }).filter((item): item is BatchTranslationResultItem => Boolean(item));
}

async function generateTranslateGemmaTranslations(
  translations: TranslationForBatchTranslation[],
  runtime: BatchTranslationRuntimeHooks,
  requestedModelName: string,
  draftProfile: TranslationDraftProfile,
  sourceCircuitBreaker = createBatchTranslationRagCircuitBreaker()
): Promise<BatchTranslationResultItem[]> {
  const configuredRuntimeModelName = getConfiguredChatRuntimeModelName(requestedModelName);
  console.log(
    `[BatchTranslate] Generating per-row TranslateGemma suggestions with ${configuredRuntimeModelName} for translations: ${translations.map((item) => item.id).join(', ')}`
  );

  let completedContexts = 0;
  let completedRows = 0;

  return await mapWithConcurrency(
    translations,
    getBatchTranslateFallbackConcurrency(),
    async (translation) => {
      await runtime.onFallbackRowStart?.(completedRows, translations.length, translation.id);
      await runtime.onContextRowStart?.(completedContexts, translations.length, translation.id);
      const contextPack = await buildBatchTranslationContextPack(translation, sourceCircuitBreaker);
      completedContexts += 1;
      await runtime.onContextRowComplete?.(completedContexts, translations.length, translation.id);

      const prompt = buildTranslateGemmaPrompt(translation, contextPack);
      const chatResult = await invokeConfiguredChatTextWithSlotResult(
        {
          prompt,
          modelName: requestedModelName,
          timeoutMs: getBatchTranslateFallbackRowTimeoutMs(),
          useFallbackBaseUrls: true,
        },
        {
          label: `TranslateGemma batch translation for ${translation.id}`,
          queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
          onQueueWaitStart: runtime.onLlmQueueWaitStart,
          onAcquired: runtime.onLlmStart,
        }
      );

      const validated = validateBatchTranslationResult(
        translation,
        chatResult.text,
        `Generated by ${chatResult.modelName} using the ${draftProfile} draft profile with RAG context.`,
        { glossaryMatches: contextPack.glossaryMatches, modelName: chatResult.modelName }
      );
      completedRows += 1;
      await runtime.onFallbackRowComplete?.(completedRows, translations.length, translation.id);

      return {
        translationId: translation.id,
        text: validated.text,
        reasoning: validated.reasoning,
        validation: validated.validation,
        modelName: chatResult.modelName,
        draftProfile,
      };
    }
  );
}

export async function generateBatchTranslationsWithFallback(
  translations: TranslationForBatchTranslation[],
  runtime: BatchTranslationRuntimeHooks = {},
  options: BatchTranslationOptions = {}
): Promise<BatchTranslationResultItem[]> {
  try {
    return await generateBatchTranslations(translations, runtime, options);
  } catch (error) {
    console.warn('[BatchTranslate] Falling back to per-row generation after batch failure.', error);

    const fallbackModelName = getTranslationDraftModelName(options.draftModelName);
    const fallbackDraftProfile = getTranslationDraftProfile(fallbackModelName);
    const sourceCircuitBreaker = createBatchTranslationRagCircuitBreaker();
    let completedFallbackRows = 0;
    const fallbackResults = await mapWithConcurrency(
      translations,
      getBatchTranslateFallbackConcurrency(),
      async (translation) => {
        try {
          await runtime.onFallbackRowStart?.(completedFallbackRows, translations.length, translation.id);
          const generated = await generateFallbackTranslationWithMetadata(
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
            {
              llmTimeoutMs: getBatchTranslateFallbackRowTimeoutMs(),
              ollamaChatQueueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
              draftModelName: fallbackModelName,
            }
          );

          const validationContext = await buildBatchTranslationContextPack(
            translation,
            sourceCircuitBreaker,
            false
          );
          const validated = validateBatchTranslationResult(
            translation,
            generated.text,
            `Generated via per-row fallback after batch prompt failure using ${generated.modelName}.`,
            { glossaryMatches: validationContext.glossaryMatches, modelName: generated.modelName }
          );
          completedFallbackRows += 1;
          await runtime.onFallbackRowComplete?.(completedFallbackRows, translations.length, translation.id);

          return {
            translationId: translation.id,
            text: validated.text,
            reasoning: validated.reasoning,
            validation: validated.validation,
            modelName: generated.modelName,
            draftProfile: generated.draftProfile ?? fallbackDraftProfile,
          };
        } catch (fallbackError) {
          console.error(
            `[BatchTranslate] Per-row fallback failed for translation ${translation.id}.`,
            fallbackError
          );
          throw fallbackError;
        }
      }
    );

    return fallbackResults;
  }
}
