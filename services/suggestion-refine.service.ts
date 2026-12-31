import { renderPromptTemplate } from '@/domain/prompts/render';
import { REFINE_FROM_FEEDBACK_PROMPT_TEMPLATE } from '@/domain/prompts/templates';
import { repairGeneratedProtectedSyntax } from '@/domain/text/protected-syntax';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';
import type { MqmError } from '@/types';
import type { GeneratedTranslationResult, GenerationRuntimeHooks } from './generation.service';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredChatRuntimeModelName,
  invokeConfiguredChatTextWithSlotResult,
} from './ollama.service';

/** Rewrites one scored suggestion with the judge's error list. Only returns the text; the caller stores it. */
export async function refineSuggestionFromFeedback(
  input: { englishText: string; suggestionId: number; text: string; errors: MqmError[] },
  runtime: GenerationRuntimeHooks = {}
): Promise<GeneratedTranslationResult> {
  const draftModelName = getTranslationDraftModelName(runtime.draftModelName);
  const chatResult = await invokeConfiguredChatTextWithSlotResult(
    {
      prompt: renderPromptTemplate(REFINE_FROM_FEEDBACK_PROMPT_TEMPLATE, {
        englishText: JSON.stringify(input.englishText),
        vietnameseText: JSON.stringify(input.text),
        errorsText: JSON.stringify(input.errors),
      }),
      modelName: draftModelName,
      timeoutMs: runtime.llmTimeoutMs ?? getAiJobLlmTimeoutMs(),
      useFallbackBaseUrls: true,
    },
    {
      label: `Refine of suggestion ${input.suggestionId}`,
      queueTimeoutMs: runtime.ollamaChatQueueTimeoutMs ?? getAiJobOllamaChatQueueTimeoutMs(),
      onQueueWaitStart: runtime.onLlmQueueWaitStart,
      onAcquired: runtime.onLlmStart,
    }
  );
  if (!chatResult.text) throw new Error(`The refine of suggestion ${input.suggestionId} returned an empty response.`);

  const { text, comparison } = repairGeneratedProtectedSyntax(input.englishText, chatResult.text);
  if (!comparison.matches) {
    throw new Error(
      `The refine of suggestion ${input.suggestionId} changed protected Sims 4 syntax. ` +
        `Missing: ${comparison.missing.join(', ') || 'none'}. Unexpected: ${comparison.unexpected.join(', ') || 'none'}. ` +
        `Line breaks: expected ${comparison.sourceLineBreaks}, got ${comparison.candidateLineBreaks}.`
    );
  }

  return {
    text,
    provider: chatResult.provider,
    modelName: chatResult.modelName || getConfiguredChatRuntimeModelName(draftModelName),
    draftProfile: getTranslationDraftProfile(draftModelName),
    requestedModelName: draftModelName,
  };
}
