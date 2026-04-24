import { z } from 'zod';
import { getChatModel } from './ollama.service';
import { getTranslationContext } from './context.service';
import { getActivePrompts } from './prompt.service';
import { formatGlossaryForPrompt, getGlossaryMatchesForText } from './glossary.service';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { buildPronounAdvisoryContext } from './pronoun.service';
import type { CandidateScore } from '@/types';
import type { TranslationForEvaluation } from './translation.service';

const candidateEvaluationSchema = z.object({
  winningCandidateIndex: z.number().int().min(0),
  bestScore: z.number().int().min(1).max(10),
  candidateScores: z.array(
    z.object({
      text: z.string(),
      score: z.number().int().min(1).max(10),
      reasoning: z.string(),
    })
  ).min(1),
});

export interface CandidateEvaluationResult {
  winningCandidateIndex: number;
  bestScore: number;
  bestText: string;
  bestReasoning: string;
  candidateScores: CandidateScore[];
}

export async function evaluateTranslationCandidates(
  translation: TranslationForEvaluation
): Promise<CandidateEvaluationResult> {
  const contextDocs = await getTranslationContext(translation.englishText);
  const contextText = contextDocs.map((entry) => `- ${entry.englishText}`).join('\n') || 'None';
  const glossaryMatches = await getGlossaryMatchesForText(translation.projectId, translation.englishText);
  const glossaryText = formatGlossaryForPrompt(glossaryMatches);
  const pronounContext = await buildPronounAdvisoryContext(translation.englishText);
  const prompts = await getActivePrompts();
  const llm = await getChatModel();
  const parser = StructuredOutputParser.fromZodSchema(candidateEvaluationSchema);

  const candidatesText = translation.candidates
    .map((candidate, index) => `[${index}] ${candidate}`)
    .join('\n');

  const evalPrompt = PromptTemplate.fromTemplate(`
You are evaluating Vietnamese translation candidates for a single Sims 4 source string.

Custom evaluation guidance:
{customGuidance}

English Source:
{englishText}

Context Documents:
{contextText}

Relevant Glossary:
{glossaryText}

Pronoun Guidance:
{pronounContext}

Candidates:
{candidatesText}

Rules:
- Evaluate EVERY candidate.
- candidateScores must be returned in the SAME ORDER as the input candidates.
- winningCandidateIndex must be a zero-based index into the input candidates list.
- bestScore must exactly match the selected winning candidate score.
- Do not invent extra candidates or skip any candidate.
- Only use Context Documents if highly relevant. If they appear unrelated, ignore them.
- Prefer candidates that preserve Sims 4 variable and pronoun token structure exactly.
- If the source contains gender-branch pronoun logic, prefer candidates that keep the branch semantically intact and culturally natural in Vietnamese.

{format_instructions}
`);

  const evalChain = RunnableSequence.from([evalPrompt, llm, parser]).withRetry({
    stopAfterAttempt: 3,
    onFailedAttempt: (error) => {
      console.warn(
        `[Evaluation] Candidate scoring failed for translation ${translation.id}. Retrying...`,
        error.message
      );
    },
  });

  const parsed = await evalChain.invoke({
    customGuidance: prompts.evaluationPrompt,
    englishText: translation.englishText,
    contextText,
    glossaryText,
    pronounContext,
    candidatesText,
    format_instructions: parser.getFormatInstructions(),
  });

  if (parsed.candidateScores.length !== translation.candidates.length) {
    throw new Error(
      `LLM returned ${parsed.candidateScores.length} candidate scores for ${translation.candidates.length} candidates`
    );
  }

  if (parsed.winningCandidateIndex < 0 || parsed.winningCandidateIndex >= translation.candidates.length) {
    throw new Error(`LLM selected invalid winningCandidateIndex ${parsed.winningCandidateIndex}`);
  }

  const scoredCandidates = translation.candidates.map((candidate, index) => ({
    id: String.fromCharCode(65 + index),
    text: candidate,
    score: parsed.candidateScores[index]?.score ?? 0,
    reasoning: parsed.candidateScores[index]?.reasoning ?? 'No reasoning provided.',
    rank: 0,
  }));

  const sortedByScore = [...scoredCandidates]
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
    }));

  const rankedById = new Map(sortedByScore.map((candidate) => [candidate.id, candidate.rank]));
  const candidateScores = scoredCandidates.map((candidate) => ({
    ...candidate,
    rank: rankedById.get(candidate.id) ?? scoredCandidates.length,
  }));

  const winner = candidateScores[parsed.winningCandidateIndex];

  return {
    winningCandidateIndex: parsed.winningCandidateIndex,
    bestScore: winner.score,
    bestText: winner.text,
    bestReasoning: winner.reasoning,
    candidateScores,
  };
}
