import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getChatModel,
  runWithOllamaChatSlot,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { renderFallbackPromptTemplate } from '@/lib/prompt-defaults';
import { aiContextPackToPromptValues, buildAiContextPack } from './ai-context-pack.service';
import { repairGeneratedProtectedSyntax } from '@/lib/protected-syntax';
import type { TranslationForEvaluation } from './translation.service';

export type GenerationRuntimeHooks = {
  onLlmQueueWaitStart?: () => void | Promise<void>;
  onLlmStart?: () => void | Promise<void>;
  llmTimeoutMs?: number;
  ollamaChatQueueTimeoutMs?: number | null;
};

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('')
      .trim();
  }

  return String(content ?? '').trim();
}

export async function generateFallbackTranslation(
  translation: TranslationForEvaluation,
  runtime: GenerationRuntimeHooks = {}
): Promise<string> {
  const contextPack = await buildAiContextPack(translation, {
    action: 'generation',
    persistTrace: true,
  });

  if (contextPack.approvedMemoryMatches.length > 0 && contextPack.approvedMemoryMatches[0].distance < 0.01) {
    console.log(`[GenerationService] Exact approved-memory vector match found for translation ${translation.id}. Reusing approved Vietnamese memory.`);
    return enforceGeneratedProtectedSyntax(
      translation.englishText,
      contextPack.approvedMemoryMatches[0].vietnameseText,
      translation.id
    );
  }

  const prompts = await getActivePrompts();
  const llm = await getChatModel({
    timeoutMs: runtime.llmTimeoutMs ?? getAiJobLlmTimeoutMs(),
    maxRetries: 0,
    useFallbackBaseUrls: true,
  });

  const renderedPrompt = renderFallbackPromptTemplate(prompts.fallbackPrompt, {
    ...aiContextPackToPromptValues(translation, contextPack),
  });

  const guardedPrompt = `${renderedPrompt}

Context usage rule:
- Only use Context Matches if highly relevant.
- If context is unrelated, sparse, or unclear, ignore it and translate naturally.
- Before returning, verify every protected syntax item from the source appears exactly in the translation.
- Never replace the Sims § symbol with ?, S, $, or another symbol.`.trim();

  await runtime.onLlmQueueWaitStart?.();
  const response = await runWithOllamaChatSlot(
    () => llm.invoke(guardedPrompt),
    {
      label: `Fallback generation for translation ${translation.id}`,
      queueTimeoutMs: runtime.ollamaChatQueueTimeoutMs ?? getAiJobOllamaChatQueueTimeoutMs(),
      onAcquired: runtime.onLlmStart,
    }
  );
  const text = extractTextContent(response.content);

  if (!text) {
    throw new Error(`Fallback generation returned an empty response for translation ${translation.id}.`);
  }

  return enforceGeneratedProtectedSyntax(translation.englishText, text, translation.id);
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
