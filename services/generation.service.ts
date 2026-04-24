import { getChatModel } from './ollama.service';
import { getTranslationContext } from './context.service';
import { getActivePrompts } from './prompt.service';
import { formatGlossaryForPrompt, getGlossaryMatchesForText } from './glossary.service';
import { buildPronounAdvisoryContext } from './pronoun.service';
import { renderFallbackPromptTemplate } from '@/lib/prompt-defaults';
import type { TranslationForEvaluation } from './translation.service';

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

export async function generateFallbackTranslation(translation: TranslationForEvaluation): Promise<string> {
  const contextDocs = await getTranslationContext(translation.englishText, 5);
  const contextText = contextDocs.map((entry) => `- ${entry.englishText}`).join('\n') || 'None';
  const glossaryMatches = await getGlossaryMatchesForText(translation.projectId, translation.englishText);
  const glossaryText = formatGlossaryForPrompt(glossaryMatches);
  const pronounContext = await buildPronounAdvisoryContext(translation.englishText);
  const prompts = await getActivePrompts();
  const llm = await getChatModel();

  const renderedPrompt = renderFallbackPromptTemplate(prompts.fallbackPrompt, {
    englishText: translation.englishText,
    contextText,
    glossaryText,
    pronounContext,
  });

  const guardedPrompt = `${renderedPrompt}

Context usage rule:
- Only use Context Matches if highly relevant.
- If context is unrelated, sparse, or unclear, ignore it and translate naturally.`.trim();

  const response = await llm.invoke(guardedPrompt);
  const text = extractTextContent(response.content);

  if (!text) {
    throw new Error(`Fallback generation returned an empty response for translation ${translation.id}.`);
  }

  return text;
}
