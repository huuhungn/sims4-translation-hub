import { z } from 'zod';
import { createJsonOutputParser } from '@/domain/prompts/json-output-parser';
import { renderPromptTemplate } from '@/domain/prompts/render';
import { TIE_BREAK_PROMPT_TEMPLATE } from '@/domain/prompts/templates';
import { runEvaluationLlmTaskWithSlot } from '@/services/evaluation/timeouts';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredEvaluationChatModelName,
  invokeConfiguredChatTextWithSlot,
} from '@/services/ollama.service';

// ---------------------------------------------------------------------------
// LLM Judge: Tie-Breaker for Close-Tie Candidates
// ---------------------------------------------------------------------------

export const tieBreakSchema = z.object({
  winnerId: z.string().min(1),
  reasoning: z.string(),
});

export interface TieBreakCandidate {
  id: string;
  text: string;
  scorePercent: number;
  reasoning: string;
}

export interface TieBreakResult {
  winnerId: string;
  reasoning: string;
}

export function resolveConsistentTieBreakResults(
  first: TieBreakResult | null,
  second: TieBreakResult | null
): TieBreakResult | null {
  if (!first || !second || first.winnerId !== second.winnerId) {
    return null;
  }

  return {
    winnerId: first.winnerId,
    reasoning: `${first.reasoning} Position-swap check agreed.`,
  };
}

async function invokeTieBreakJudge(input: {
  englishText: string;
  candidates: TieBreakCandidate[];
}): Promise<TieBreakResult | null> {
  try {
    const parser = createJsonOutputParser(tieBreakSchema);

    const candidatesList = input.candidates
      .map((c) => `[${c.id}] (${c.scorePercent}%) ${c.text}`)
      .join('\n');

    const validIds = input.candidates.map((c) => c.id);

    const result = await runEvaluationLlmTaskWithSlot(
      async (signal) => {
        const formattedPrompt = renderPromptTemplate(TIE_BREAK_PROMPT_TEMPLATE, {
            englishText: input.englishText,
            candidatesList,
            validIds: validIds.join(', '),
            format_instructions: parser.getFormatInstructions(),
        });
        const rawOutput = await invokeConfiguredChatTextWithSlot(
          {
            prompt: formattedPrompt,
            modelName: getConfiguredEvaluationChatModelName(),
            timeoutMs: getAiJobLlmTimeoutMs(),
            useFallbackBaseUrls: true,
            format: 'json',
            signal,
          },
          {
            label: 'Evaluation tie-break judge',
            queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
          }
        );
        return await parser.parse(rawOutput);
      },
      {
        label: 'Evaluation tie-break judge',
      }
    );

    if (!validIds.includes(result.winnerId)) {
      console.warn(
        `[LLM Judge] Returned winnerId "${result.winnerId}" is not in candidate list [${validIds.join(', ')}]. Discarding.`
      );
      return null;
    }

    return {
      winnerId: result.winnerId,
      reasoning: result.reasoning,
    };
  } catch (error) {
    console.warn('[LLM Judge] Tie-break resolution failed. Falling back to manual review.', error);
    return null;
  }
}

/**
 * Invokes a lightweight LLM prompt twice, swapping candidate order on the
 * second pass. Inconsistent winners are treated as unresolved close ties so
 * auto-approve falls back to manual review.
 */
export async function resolveTieWithLlmJudge(input: {
  englishText: string;
  candidates: TieBreakCandidate[];
}): Promise<TieBreakResult | null> {
  if (input.candidates.length < 2) return null;

  const first = await invokeTieBreakJudge(input);
  const second = await invokeTieBreakJudge({
    ...input,
    candidates: [...input.candidates].reverse(),
  });
  const consistent = resolveConsistentTieBreakResults(first, second);
  if (!consistent) {
    console.warn('[LLM Judge] Position-swap tie-break check disagreed. Falling back to manual review.');
  }
  return consistent;
}
