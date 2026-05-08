import { z } from 'zod';
import { getChatModel } from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { buildAiContextPack } from './ai-context-pack.service';
import { hasStrongApprovedEvidence } from './rag-retrieval.service';
import { decodeSimsText } from '@/lib/textUtils';
import {
  compareProtectedSyntax,
  stripProtectedSyntax as stripSimsProtectedSyntax,
} from '@/lib/protected-syntax';
import { env } from '@/lib/env';
import { buildEvaluationMetadata } from '@/lib/evaluation-metadata';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationRiskFlag,
} from '@/types';
import type { TranslationForEvaluation } from './translation.service';

const rubricSchema = z.object({
  meaningAccuracy: z.number().int().min(0).max(100),
  vietnameseNaturalness: z.number().int().min(0).max(100),
  terminologyConsistency: z.number().int().min(0).max(100),
  simsTone: z.number().int().min(0).max(100),
  formatIntegrity: z.number().int().min(0).max(100),
  contextFit: z.number().int().min(0).max(100),
});

const candidateEvaluationSchema = z.object({
  winningCandidateIndex: z.number().int().min(0),
  bestScore: z.number().int().min(1).max(10),
  candidateScores: z.array(
    z.object({
      text: z.string(),
      score: z.number().int().min(1).max(10),
      rubric: rubricSchema,
      reasoning: z.string(),
    })
  ).min(1),
});

const singleCandidateEvaluationSchema = z.object({
  score: z.number().int().min(1).max(10),
  rubric: rubricSchema,
  reasoning: z.string(),
});

export interface CandidateEvaluationResult {
  winningCandidateIndex: number;
  bestScore: number;
  bestText: string;
  bestReasoning: string;
  candidateScores: CandidateScore[];
}

export interface SingleTranslationEvaluationResult {
  score: number;
  scorePercent: number;
  reasoning: string;
  rubric: CandidateEvaluationRubric;
  riskFlags: EvaluationRiskFlag[];
  languageStatus: EvaluationLanguageStatus;
  formatStatus: EvaluationFormatStatus;
  autoApproveEligible: boolean;
  autoApproveBlockedReason: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  evaluatedAt?: string | null;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
}

export interface EvaluationSafetyCheck {
  riskFlags: EvaluationRiskFlag[];
  languageStatus: EvaluationLanguageStatus;
  formatStatus: EvaluationFormatStatus;
  maxScorePercent: number;
  autoApproveBlockedReason: string | null;
  tags: {
    source: string[];
    candidate: string[];
  };
  tokens: {
    source: string[];
    candidate: string[];
  };
  protectedSyntax: {
    source: string[];
    candidate: string[];
    missing: string[];
    unexpected: string[];
    simsLiterals: {
      source: string[];
      candidate: string[];
    };
  };
}

type LlmEvaluationDraft = {
  score: number;
  reasoning: string;
  rubric?: CandidateEvaluationRubric | null;
};

const SCORE_WEIGHTS: Record<keyof CandidateEvaluationRubric, number> = {
  meaningAccuracy: 0.3,
  vietnameseNaturalness: 0.2,
  terminologyConsistency: 0.15,
  simsTone: 0.15,
  formatIntegrity: 0.15,
  contextFit: 0.05,
};

const VIETNAMESE_COMMON_WORDS = new Set([
  'ban',
  'co',
  'the',
  'xem',
  'lai',
  'thong',
  'tin',
  'va',
  'cac',
  'bai',
  'hoc',
  'huu',
  'ich',
  'bat',
  'cu',
  'luc',
  'nao',
  'tu',
  'nut',
  'trung',
  'tam',
  'tro',
  'giup',
  'khong',
  'duoc',
  'hay',
  'cho',
  'nguoi',
  'dich',
  'viet',
  'hoa',
]);

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeComparableText(value: string): string {
  return decodeSimsText(value)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripVietnameseMarks(value: string): string {
  return decodeSimsText(value)
    .replace(/[\u0110\u0111]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function stripProtectedSyntax(value: string): string {
  return stripSimsProtectedSyntax(value);
}

function getWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(value)).match(/[a-z0-9]+/g) ?? [];
}

function hasVietnameseSignal(value: string): boolean {
  const decoded = decodeSimsText(value);
  const hasMarks = /[\u0300-\u036f]/.test(decoded.normalize('NFD')) || /[\u0110\u0111]/.test(decoded);
  if (hasMarks) return true;

  const words = getWords(decoded);
  if (words.length === 0) return false;
  const commonCount = words.filter((word) => VIETNAMESE_COMMON_WORDS.has(word)).length;
  return commonCount / words.length >= 0.25 || commonCount >= 3;
}

function getEnglishSourceOverlap(sourceText: string, candidateText: string): number {
  const sourceWords = [...new Set(getWords(sourceText).filter((word) => word.length > 2))];
  const candidateWords = new Set(getWords(candidateText).filter((word) => word.length > 2));
  if (sourceWords.length === 0) return 0;
  const overlap = sourceWords.filter((word) => candidateWords.has(word)).length;
  return overlap / sourceWords.length;
}

function buildBlockedReason(flags: EvaluationRiskFlag[]): string | null {
  if (flags.includes('empty_translation')) return 'Translation is empty.';
  if (flags.includes('source_copy')) return 'Candidate copies the English source instead of providing Vietnamese.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, or line breaks.';
  if (flags.includes('english_dominant')) return 'Candidate is still mostly English, so it needs manual review.';
  if (flags.includes('mixed_language')) return 'Candidate mixes too much English with Vietnamese for auto-approval.';
  if (flags.includes('close_tie')) return 'Multiple high-scoring options are too close; manual review is required.';
  return null;
}

export function inspectTranslationCandidate(englishText: string, vietnameseText: string): EvaluationSafetyCheck {
  const source = normalizeComparableText(englishText);
  const candidate = normalizeComparableText(vietnameseText);
  const riskFlags: EvaluationRiskFlag[] = [];

  const protectedSyntax = compareProtectedSyntax(englishText, vietnameseText);
  const sourceTags = protectedSyntax.tags.source;
  const candidateTags = protectedSyntax.tags.candidate;
  const sourceTokens = protectedSyntax.tokens.source;
  const candidateTokens = protectedSyntax.tokens.candidate;
  const formatStatus: EvaluationFormatStatus = protectedSyntax.matches ? 'pass' : 'mismatch';

  if (!candidate) riskFlags.push('empty_translation');
  if (source && candidate && source === candidate) riskFlags.push('source_copy');
  if (formatStatus === 'mismatch') riskFlags.push('format_mismatch');

  const overlap = getEnglishSourceOverlap(englishText, vietnameseText);
  const vietnameseSignal = hasVietnameseSignal(vietnameseText);
  let languageStatus: EvaluationLanguageStatus = vietnameseSignal ? 'vietnamese' : 'unknown';

  if (riskFlags.includes('source_copy')) {
    languageStatus = 'source_copy';
  } else if (!vietnameseSignal && overlap >= 0.65) {
    languageStatus = 'english';
    riskFlags.push('english_dominant');
  } else if (vietnameseSignal && overlap >= 0.45) {
    languageStatus = 'mixed';
    riskFlags.push('mixed_language');
  } else if (!vietnameseSignal && getWords(vietnameseText).length > 2) {
    languageStatus = 'english';
    riskFlags.push('english_dominant');
  }

  let maxScorePercent = 100;
  if (riskFlags.includes('empty_translation')) maxScorePercent = Math.min(maxScorePercent, 0);
  if (riskFlags.includes('source_copy')) maxScorePercent = Math.min(maxScorePercent, 20);
  if (riskFlags.includes('english_dominant')) maxScorePercent = Math.min(maxScorePercent, 40);
  if (riskFlags.includes('mixed_language')) maxScorePercent = Math.min(maxScorePercent, 70);
  if (riskFlags.includes('format_mismatch')) maxScorePercent = Math.min(maxScorePercent, 50);

  return {
    riskFlags,
    languageStatus,
    formatStatus,
    maxScorePercent,
    autoApproveBlockedReason: buildBlockedReason(riskFlags),
    tags: {
      source: sourceTags,
      candidate: candidateTags,
    },
    tokens: {
      source: sourceTokens,
      candidate: candidateTokens,
    },
    protectedSyntax: {
      source: protectedSyntax.source,
      candidate: protectedSyntax.candidate,
      missing: protectedSyntax.missing,
      unexpected: protectedSyntax.unexpected,
      simsLiterals: protectedSyntax.simsLiterals,
    },
  };
}

function normalizeRubric(
  rubric: CandidateEvaluationRubric | null | undefined,
  fallbackScorePercent: number
): CandidateEvaluationRubric {
  if (!rubric) {
    return {
      meaningAccuracy: fallbackScorePercent,
      vietnameseNaturalness: fallbackScorePercent,
      terminologyConsistency: fallbackScorePercent,
      simsTone: fallbackScorePercent,
      formatIntegrity: fallbackScorePercent,
      contextFit: fallbackScorePercent,
    };
  }

  return {
    meaningAccuracy: clampPercent(rubric.meaningAccuracy),
    vietnameseNaturalness: clampPercent(rubric.vietnameseNaturalness),
    terminologyConsistency: clampPercent(rubric.terminologyConsistency),
    simsTone: clampPercent(rubric.simsTone),
    formatIntegrity: clampPercent(rubric.formatIntegrity),
    contextFit: clampPercent(rubric.contextFit),
  };
}

function weightedRubricScore(rubric: CandidateEvaluationRubric): number {
  return clampPercent(
    Object.entries(SCORE_WEIGHTS).reduce(
      (total, [key, weight]) => total + rubric[key as keyof CandidateEvaluationRubric] * weight,
      0
    )
  );
}

function scorePercentToScore(scorePercent: number): number {
  return Math.max(1, Math.min(10, Math.ceil(clampPercent(scorePercent) / 10)));
}

function composeReasoning(reasoning: string, safety: EvaluationSafetyCheck): string {
  if (safety.riskFlags.length === 0) return reasoning;
  const blocker = safety.autoApproveBlockedReason ?? 'Manual review is required.';
  return `${blocker} ${reasoning}`.trim();
}

export function finalizeCandidateEvaluation(
  englishText: string,
  vietnameseText: string,
  draft: LlmEvaluationDraft
): SingleTranslationEvaluationResult {
  const safety = inspectTranslationCandidate(englishText, vietnameseText);
  const llmScorePercent = clampPercent(draft.score * 10);
  const rubric = normalizeRubric(draft.rubric, llmScorePercent);
  const rubricScorePercent = weightedRubricScore(rubric);
  const scorePercent = clampPercent(Math.min(llmScorePercent, rubricScorePercent, safety.maxScorePercent));
  const autoApproveBlockedReason = buildBlockedReason(safety.riskFlags);
  const autoApproveEligible =
    scorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    safety.riskFlags.length === 0 &&
    safety.languageStatus === 'vietnamese' &&
    safety.formatStatus === 'pass';

  return {
    score: scorePercentToScore(scorePercent),
    scorePercent,
    reasoning: composeReasoning(draft.reasoning, safety),
    rubric,
    riskFlags: safety.riskFlags,
    languageStatus: safety.languageStatus,
    formatStatus: safety.formatStatus,
    autoApproveEligible,
    autoApproveBlockedReason: autoApproveEligible ? null : autoApproveBlockedReason,
  };
}

function deterministicBlockedEvaluation(
  englishText: string,
  vietnameseText: string,
  reasoning: string
): SingleTranslationEvaluationResult {
  return finalizeCandidateEvaluation(englishText, vietnameseText, {
    score: 10,
    rubric: {
      meaningAccuracy: 0,
      vietnameseNaturalness: 0,
      terminologyConsistency: 0,
      simsTone: 0,
      formatIntegrity: 100,
      contextFit: 0,
    },
    reasoning,
  });
}

function toCandidateScore(input: {
  id: string;
  text: string;
  finalized: SingleTranslationEvaluationResult;
  rank?: number;
  metadata?: ReturnType<typeof buildEvaluationMetadata>;
}): CandidateScore {
  return {
    id: input.id,
    text: input.text,
    score: input.finalized.score,
    scorePercent: input.finalized.scorePercent,
    reasoning: input.finalized.reasoning,
    rank: input.rank ?? 0,
    rubric: input.finalized.rubric,
    riskFlags: input.finalized.riskFlags,
    languageStatus: input.finalized.languageStatus,
    formatStatus: input.finalized.formatStatus,
    autoApproveEligible: input.finalized.autoApproveEligible,
    autoApproveBlockedReason: input.finalized.autoApproveBlockedReason,
    ...input.metadata,
  };
}

function getCandidateScorePercent(candidate: CandidateScore): number {
  return clampPercent(candidate.scorePercent ?? candidate.score * 10);
}

export function applyCandidateCloseTiePolicy(candidates: CandidateScore[]): CandidateScore[] {
  const sortedByScore = [...candidates].sort(
    (left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id)
  );
  const winner = sortedByScore[0] ?? null;
  const runnerUp = sortedByScore[1] ?? null;
  if (!winner || !runnerUp) return candidates;

  const topScorePercent = getCandidateScorePercent(winner);
  const runnerUpScorePercent = getCandidateScorePercent(runnerUp);
  const hasCloseTie =
    topScorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    runnerUpScorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    topScorePercent - runnerUpScorePercent < 4;

  if (!hasCloseTie) return candidates;

  const closeTieCandidateIds = new Set(
    sortedByScore
      .filter((candidate) => topScorePercent - getCandidateScorePercent(candidate) < 4)
      .map((candidate) => candidate.id)
  );
  const tieReason = 'Multiple high-scoring options are within 4 points, so manual review is required.';

  return candidates.map((candidate) => {
    if (!closeTieCandidateIds.has(candidate.id)) return candidate;
    const riskFlags = [...new Set([...(candidate.riskFlags ?? []), 'close_tie' as const])];
    return {
      ...candidate,
      riskFlags,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Multiple high-scoring options are too close; manual review is required.',
      reasoning: candidate.reasoning.includes(tieReason)
        ? candidate.reasoning
        : `${tieReason} ${candidate.reasoning}`.trim(),
    };
  });
}

function applyRagEvidenceGateToCandidate<TCandidate extends CandidateScore>(
  candidate: TCandidate,
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>
): TCandidate {
  if (!candidate.autoApproveEligible) return candidate;
  if (contextPack.evidenceWarnings.includes('locked_glossary_not_selected')) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Locked glossary evidence was not selected, so manual review is required.',
      reasoning: `Locked glossary evidence was not selected, so manual review is required. ${candidate.reasoning}`.trim(),
    };
  }
  if (!hasStrongApprovedEvidence(contextPack.selectedEvidence)) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Auto-approve requires strong approved-memory evidence; dictionary and cross-locale references are context only.',
      reasoning: `Auto-approve requires strong approved-memory evidence. ${candidate.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('reference_only_context')) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Only reference context was selected; approved memory evidence is required for auto-approve.',
      reasoning: `Only reference context was selected; approved memory evidence is required. ${candidate.reasoning}`.trim(),
    };
  }

  return candidate;
}

function applyRagEvidenceGateToSingleResult(
  result: SingleTranslationEvaluationResult,
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>
): SingleTranslationEvaluationResult {
  if (!result.autoApproveEligible) return result;
  if (contextPack.evidenceWarnings.includes('locked_glossary_not_selected')) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Locked glossary evidence was not selected, so manual review is required.',
      reasoning: `Locked glossary evidence was not selected, so manual review is required. ${result.reasoning}`.trim(),
    };
  }
  if (!hasStrongApprovedEvidence(contextPack.selectedEvidence)) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Auto-approve requires strong approved-memory evidence; dictionary and cross-locale references are context only.',
      reasoning: `Auto-approve requires strong approved-memory evidence. ${result.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('reference_only_context')) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Only reference context was selected; approved memory evidence is required for auto-approve.',
      reasoning: `Only reference context was selected; approved memory evidence is required. ${result.reasoning}`.trim(),
    };
  }
  return result;
}

export async function evaluateTranslationCandidates(
  translation: TranslationForEvaluation
): Promise<CandidateEvaluationResult> {
  const contextPack = await buildAiContextPack(translation, {
    action: 'candidate_evaluation',
    persistTrace: true,
  });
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

Source Metadata:
{sourceMeta}

Format Rules:
{formatRules}

Approved Translation Memory:
{approvedMemory}

Same-Instance Cross-Locale References:
{crossLocaleExactReferences}

Dictionary / Reference Context:
{dictionaryContext}

Candidate / Upload Memory:
{candidateMemory}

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
- Only use context or memory if highly relevant. If they appear unrelated, ignore them.
- Dictionary references are not approved memory and cannot by themselves justify auto-approval.
- Cross-locale references are reference-only tone/meaning clues and must not justify auto-approval by themselves.
- Prefer candidates that preserve Sims 4 variable and pronoun token structure exactly.
- If the source contains gender-branch pronoun logic, prefer candidates that keep the branch semantically intact and culturally natural in Vietnamese.
- A candidate that is identical or nearly identical to the English source is not a Vietnamese translation and must score very low.
- Score with this rubric from 0 to 100: meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, contextFit.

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
    sourceMeta: contextPack.sourceMeta,
    formatRules: contextPack.formatRules,
    approvedMemory: contextPack.approvedMemory,
    crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
    dictionaryContext: contextPack.dictionaryContext,
    candidateMemory: contextPack.candidateMemory,
    glossaryText: contextPack.glossaryText,
    pronounContext: contextPack.pronounContext,
    candidatesText,
    format_instructions: parser.getFormatInstructions(),
  });
  const evaluationMetadata = buildEvaluationMetadata({
    evaluationPrompt: prompts.evaluationPrompt,
    contextPack,
  });

  if (parsed.candidateScores.length !== translation.candidates.length) {
    throw new Error(
      `LLM returned ${parsed.candidateScores.length} candidate scores for ${translation.candidates.length} candidates`
    );
  }

  const scoredCandidates = translation.candidates.map((candidate, index) => {
    const parsedScore = parsed.candidateScores[index];
    return toCandidateScore({
      id: String.fromCharCode(65 + index),
      text: candidate,
      finalized: finalizeCandidateEvaluation(translation.englishText, candidate, {
        score: parsedScore?.score ?? 1,
        rubric: parsedScore?.rubric,
        reasoning: parsedScore?.reasoning ?? 'No reasoning provided.',
      }),
      metadata: evaluationMetadata,
    });
  });

  const sortedByScore = [...scoredCandidates]
    .sort((left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
    }));

  const rankedById = new Map(sortedByScore.map((candidate) => [candidate.id, candidate.rank]));
  let candidateScores = scoredCandidates.map((candidate) =>
    applyRagEvidenceGateToCandidate({
      ...candidate,
      rank: rankedById.get(candidate.id) ?? scoredCandidates.length,
    }, contextPack)
  );

  const winner = sortedByScore[0] ?? candidateScores[0];
  candidateScores = applyCandidateCloseTiePolicy(candidateScores);

  const finalWinner = candidateScores.find((candidate) => candidate.id === winner.id) ?? winner;
  const winningCandidateIndex = Math.max(
    0,
    candidateScores.findIndex((candidate) => candidate.id === finalWinner.id)
  );

  return {
    winningCandidateIndex,
    bestScore: finalWinner.score,
    bestText: finalWinner.text,
    bestReasoning: finalWinner.reasoning,
    candidateScores,
  };
}

export async function evaluateSingleTranslationText(
  projectId: string,
  englishText: string,
  vietnameseText: string
): Promise<SingleTranslationEvaluationResult> {
  const safety = inspectTranslationCandidate(englishText, vietnameseText);
  if (safety.riskFlags.includes('source_copy')) {
    const [contextPack, prompts] = await Promise.all([
      buildAiContextPack({
        instanceId: 'ad-hoc-evaluation',
        projectId,
        englishText,
        vietnameseText,
        candidates: [vietnameseText],
      }, { action: 'single_evaluation_blocked' }),
      getActivePrompts(),
    ]);
    return {
      ...deterministicBlockedEvaluation(
        englishText,
        vietnameseText,
        'The candidate is identical to the English source. It is not a Vietnamese translation and cannot be recommended or auto-approved.'
      ),
      ...buildEvaluationMetadata({
        evaluationPrompt: prompts.evaluationPrompt,
        contextPack,
      }),
    };
  }

  if (safety.riskFlags.includes('empty_translation')) {
    const prompts = await getActivePrompts();
    return {
      ...deterministicBlockedEvaluation(
        englishText,
        vietnameseText,
        'The candidate is empty, so it cannot be evaluated as a Vietnamese translation.'
      ),
      ...buildEvaluationMetadata({
        evaluationPrompt: prompts.evaluationPrompt,
        contextPack: { englishText, vietnameseText, riskFlags: safety.riskFlags },
      }),
    };
  }

  const contextPack = await buildAiContextPack({
    instanceId: 'ad-hoc-evaluation',
    projectId,
    englishText,
    vietnameseText,
    candidates: [vietnameseText],
  }, {
    action: 'single_evaluation',
    persistTrace: true,
  });
  const prompts = await getActivePrompts();
  const llm = await getChatModel();
  const parser = StructuredOutputParser.fromZodSchema(singleCandidateEvaluationSchema);

  const evalPrompt = PromptTemplate.fromTemplate(`
You are evaluating a Vietnamese translation for a single Sims 4 source string.

---
Sims 4 Persona/Style Guide:
{systemPrompt}
---
English Source:
{englishText}
---
Source Metadata:
{sourceMeta}
---
Approved Translation Memory:
{approvedMemory}
---
Same-Instance Cross-Locale References:
{crossLocaleExactReferences}
---
Dictionary / Reference Context:
{dictionaryContext}
---
Candidate / Upload Memory:
{candidateMemory}
---
Relevant Glossary Terms:
{glossaryText}
---
Pronoun Advisory:
{pronounContext}
---
Translation to Evaluate:
{vietnameseText}
---

Provide:
- score from 1 to 10.
- rubric from 0 to 100 for meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, contextFit.
- concise reasoning.

Hard rules:
- If the candidate is identical or nearly identical to the English source, it is not Vietnamese and must score very low.
- Vietnamese naturalness matters: a fluent Vietnamese UI string should beat a literal or mixed-English string.
- HTML tags, Sims placeholders, § literals, line breaks, and pronoun/gender branches must be preserved exactly.
- Use context, glossary, and pronoun guidance only when relevant.
- Cross-locale references are reference-only tone/meaning clues and must not justify auto-approval by themselves.
DO NOT provide any other text.
{format_instructions}
`);

  const chain = RunnableSequence.from([evalPrompt, llm, parser]);
  const parsed = await chain.invoke({
    systemPrompt: prompts.evaluationPrompt,
    englishText,
    sourceMeta: contextPack.sourceMeta,
    approvedMemory: contextPack.approvedMemory,
    crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
    dictionaryContext: contextPack.dictionaryContext,
    candidateMemory: contextPack.candidateMemory,
    glossaryText: contextPack.glossaryText,
    pronounContext: contextPack.pronounContext,
    vietnameseText,
    format_instructions: parser.getFormatInstructions(),
  });

  const finalized = applyRagEvidenceGateToSingleResult(
    finalizeCandidateEvaluation(englishText, vietnameseText, parsed),
    contextPack
  );
  return {
    ...finalized,
    ...buildEvaluationMetadata({
      evaluationPrompt: prompts.evaluationPrompt,
      contextPack,
    }),
  };
}
