import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredChatRuntimeModelName,
  invokeConfiguredChatTextWithSlotResult,
  type ChatProviderName,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { renderFallbackPromptTemplate } from '@/lib/prompt-defaults';
import { aiContextPackToPromptValues, buildAiContextPack, formatRulesForSource } from './ai-context-pack.service';
import { env } from '@/lib/env';
import { repairGeneratedProtectedSyntax } from '@/lib/protected-syntax';
import {
  formatMarkerRules,
  maskProtectedSyntax,
  unmaskProtectedSyntax,
  type MaskedSource,
} from '@/domain/text/placeholder-mask';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';
import type { TranslationForEvaluation } from './translation.service';

export type GenerationRuntimeHooks = {
  onLlmQueueWaitStart?: () => void | Promise<void>;
  onLlmStart?: () => void | Promise<void>;
  llmTimeoutMs?: number;
  ollamaChatQueueTimeoutMs?: number | null;
  draftModelName?: string | null;
  /** Overrides TRANSLATION_MASK_PROTECTED_SYNTAX. */
  maskProtectedSyntax?: boolean;
};

export interface GeneratedTranslationResult {
  text: string;
  provider: ChatProviderName | 'approved_memory';
  modelName: string;
  draftProfile: ReturnType<typeof getTranslationDraftProfile>;
  requestedModelName: string;
}

export function isProtectedSyntaxMaskEnabled(): boolean {
  return env.TRANSLATION_MASK_PROTECTED_SYNTAX === '1';
}

/** What the model is shown of one row: the source as it is, or its masked form with format rules that match it. */
export function buildModelSource(
  englishText: string,
  formatRules: string,
  maskProtected: boolean
): { englishText: string; formatRules: string; masked: MaskedSource | null } {
  const masked = maskProtected ? maskProtectedSyntax(englishText) : null;
  if (!masked) return { englishText, formatRules, masked };
  return {
    englishText: masked.text,
    formatRules: `${formatMarkerRules(masked)}\n${formatRulesForSource(englishText, masked.text)}`,
    masked,
  };
}

export async function generateFallbackTranslation(
  translation: TranslationForEvaluation,
  runtime: GenerationRuntimeHooks = {}
): Promise<string> {
  const result = await generateFallbackTranslationWithMetadata(translation, runtime);
  return result.text;
}

export async function generateFallbackTranslationWithMetadata(
  translation: TranslationForEvaluation,
  runtime: GenerationRuntimeHooks = {}
): Promise<GeneratedTranslationResult> {
  const draftModelName = getTranslationDraftModelName(runtime.draftModelName);
  const draftProfile = getTranslationDraftProfile(draftModelName);
  const contextPack = await buildAiContextPack(translation, {
    action: 'generation',
    persistTrace: true,
  });

  if (contextPack.approvedMemoryMatches.length > 0 && contextPack.approvedMemoryMatches[0].distance < 0.01) {
    console.log(`[GenerationService] Exact approved-memory vector match found for translation ${translation.id}. Reusing approved Vietnamese memory.`);
    return {
      text: enforceGeneratedProtectedSyntax(
        translation.englishText,
        contextPack.approvedMemoryMatches[0].vietnameseText,
        translation.id
      ),
      provider: 'approved_memory',
      modelName: 'approved-memory',
      draftProfile,
      requestedModelName: draftModelName,
    };
  }

  const prompts = await getActivePrompts();
  const generate = async (maskProtected: boolean) => {
    const source = buildModelSource(translation.englishText, contextPack.formatRules, maskProtected);
    const renderedPrompt = renderFallbackPromptTemplate(prompts.fallbackPrompt, {
      ...aiContextPackToPromptValues(translation, contextPack),
      englishText: source.englishText,
      formatRules: source.formatRules,
    });

    const guardedPrompt = `${renderedPrompt}

Context usage rule:
- Only use Context Matches if highly relevant.
- If context is unrelated, sparse, or unclear, ignore it and translate naturally.
- Before returning, verify every protected syntax item from the source appears exactly in the translation.
- Never replace the Sims § symbol with ?, S, $, or another symbol.`.trim();

    const chatResult = await invokeConfiguredChatTextWithSlotResult(
      {
        prompt: draftProfile === 'translategemma'
          ? buildTranslateGemmaPrompt(source.englishText, guardedPrompt)
          : guardedPrompt,
        modelName: draftModelName,
        timeoutMs: runtime.llmTimeoutMs ?? getAiJobLlmTimeoutMs(),
        useFallbackBaseUrls: true,
      },
      {
        label: `Fallback generation for translation ${translation.id}`,
        queueTimeoutMs: runtime.ollamaChatQueueTimeoutMs ?? getAiJobOllamaChatQueueTimeoutMs(),
        onQueueWaitStart: runtime.onLlmQueueWaitStart,
        onAcquired: runtime.onLlmStart,
      }
    );

    if (!chatResult.text) {
      throw new Error(`Fallback generation returned an empty response for translation ${translation.id}.`);
    }

    return { chatResult, text: source.masked ? unmaskProtectedSyntax(source.masked, chatResult.text) : chatResult.text };
  };

  let { chatResult, text } = await generate(runtime.maskProtectedSyntax ?? isProtectedSyntaxMaskEnabled());
  if (text === null) {
    console.warn(`[GenerationService] restore_fallback: translation ${translation.id} lost a marker, generating it unmasked.`);
    ({ chatResult, text } = await generate(false));
  }

  return {
    text: enforceGeneratedProtectedSyntax(translation.englishText, text ?? chatResult.text, translation.id),
    provider: chatResult.provider,
    modelName: chatResult.modelName || getConfiguredChatRuntimeModelName(draftModelName),
    draftProfile,
    requestedModelName: draftModelName,
  };
}

function buildTranslateGemmaPrompt(sourceText: string, renderedContextPrompt: string): string {
  return `
You are a professional English (en) to Vietnamese (vi-VN) game localization translator.
Your goal is to accurately convey the meaning, tone, and Sims 4 context while using natural Vietnamese for Simmers in Vietnam.
Produce only the Vietnamese translation, without explanations, markdown, quotes, or commentary.

Use the reference context and rules below. If any context is unrelated, sparse, or unclear, ignore it and translate naturally.

${renderedContextPrompt}

Please translate the following English text into Vietnamese:


${sourceText}
`.trim();
}

function enforceGeneratedProtectedSyntax(sourceText: string, generatedText: string, translationId?: number): string {
  const repaired = repairGeneratedProtectedSyntax(sourceText, generatedText);

  if (repaired.changed) {
    console.warn(
      `[GenerationService] Repaired protected syntax in generated translation ${translationId ?? 'unknown'}.`
    );
  }

  if (!repaired.comparison.matches) {
    throw new Error(
      [
        `Generated translation changed protected Sims 4 syntax for translation ${translationId ?? 'unknown'}.`,
        repaired.comparison.missing.length > 0 ? `Missing: ${repaired.comparison.missing.join(', ')}` : '',
        repaired.comparison.unexpected.length > 0 ? `Unexpected: ${repaired.comparison.unexpected.join(', ')}` : '',
        repaired.comparison.sourceLineBreaks !== repaired.comparison.candidateLineBreaks
          ? `Line breaks changed: expected ${repaired.comparison.sourceLineBreaks}, got ${repaired.comparison.candidateLineBreaks}.`
          : '',
      ].filter(Boolean).join(' ')
    );
  }

  return repaired.text;
}
