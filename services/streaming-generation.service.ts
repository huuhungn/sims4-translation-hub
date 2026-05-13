import { getChatModel, runWithOllamaChatSlot } from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { renderFallbackPromptTemplate } from '@/lib/prompt-defaults';
import { aiContextPackToPromptValues, buildAiContextPack } from './ai-context-pack.service';
import { repairGeneratedProtectedSyntax } from '@/lib/protected-syntax';
import type { TranslationForEvaluation } from './translation.service';

export interface StreamingGenerationCallbacks {
  onToken: (token: string) => void;
  onDone: (fullText: string, valid: boolean) => void | Promise<void>;
  onError: (error: string) => void;
}

/**
 * Generates a translation using LLM streaming, calling back with each token.
 * Returns the final validated text or throws on failure.
 */
export async function generateStreamingTranslation(
  translation: TranslationForEvaluation,
  callbacks: StreamingGenerationCallbacks,
  signal?: AbortSignal
): Promise<string> {
  const contextPack = await buildAiContextPack(translation, {
    action: 'stream_generation',
    persistTrace: true,
  });

  // Check for exact memory match first
  if (contextPack.approvedMemoryMatches.length > 0 && contextPack.approvedMemoryMatches[0].distance < 0.01) {
    const exactText = contextPack.approvedMemoryMatches[0].vietnameseText;
    callbacks.onToken(exactText);
    await callbacks.onDone(exactText, true);
    return exactText;
  }

  const prompts = await getActivePrompts();
  const llm = await getChatModel();

  const renderedPrompt = renderFallbackPromptTemplate(prompts.fallbackPrompt, {
    ...aiContextPackToPromptValues(translation, contextPack),
  });

  const guardedPrompt = `${renderedPrompt}

Context usage rule:
- Only use Context Matches if highly relevant.
- If context is unrelated, sparse, or unclear, ignore it and translate naturally.
- Before returning, verify every protected syntax item from the source appears exactly in the translation.
- Never replace the Sims § symbol with ?, S, $, or another symbol.`.trim();

  let fullText = '';

  try {
    await runWithOllamaChatSlot(async () => {
      const stream = await llm.stream(guardedPrompt, { signal });

      for await (const chunk of stream) {
        if (signal?.aborted) {
          callbacks.onError('Stream aborted by client.');
          throw new Error('Stream aborted');
        }

        const token = extractStreamToken(chunk.content);
        if (token) {
          fullText += token;
          callbacks.onToken(token);
        }
      }
    }, { label: `Streaming generation for translation ${translation.id}`, signal });

    // Validate and repair protected syntax
    const repaired = repairGeneratedProtectedSyntax(translation.englishText, fullText.trim());
    const finalText = repaired.text;
    const valid = repaired.comparison.matches;

    if (repaired.changed) {
      console.warn(`[StreamingGeneration] Repaired protected syntax for translation ${translation.id}.`);
    }

    await callbacks.onDone(finalText, valid);
    return finalText;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!signal?.aborted) {
      callbacks.onError(message);
    }
    throw error;
  }
}

function extractStreamToken(content: unknown): string {
  if (typeof content === 'string') return content;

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
      .join('');
  }

  return String(content ?? '');
}
