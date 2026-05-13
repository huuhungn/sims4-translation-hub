import { z } from 'zod';
import { getChatModel, runWithOllamaChatSlot } from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { buildAiContextPack, type AiContextPack } from './ai-context-pack.service';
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
import type { WorkspaceOptionDto } from './translation-suggestions.service';

const rubricSchema = z.object({
  meaningAccuracy: z.number().min(0).max(100),
  vietnameseNaturalness: z.number().min(0).max(100),
  terminologyConsistency: z.number().min(0).max(100),
  simsTone: z.number().min(0).max(100),
  formatIntegrity: z.number().min(0).max(100),
  contextFit: z.number().min(0).max(100),
});

const candidateEvaluationSchema = z.object({
  winningCandidateIndex: z.number().int().min(0),
  bestScore: z.number().min(1).max(100),
  candidateScores: z.array(
    z.object({
      text: z.string(),
      score: z.number().min(1).max(100),
      rubric: rubricSchema,
      reasoning: z.string(),
    })
  ).min(1),
});

const singleCandidateEvaluationSchema = z.object({
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
});

const workspaceOptionScoreSchema = z.object({
  optionKey: z.string().min(1).optional(),
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
});

const workspaceOptionBatchEvaluationSchema = z.object({
  optionScores: z
    .union([z.array(workspaceOptionScoreSchema), z.record(z.string(), workspaceOptionScoreSchema)])
    .transform((value) =>
      Array.isArray(value)
        ? value.map((score) => ({
            ...score,
            optionKey: score.optionKey ?? '',
          }))
        : Object.entries(value).map(([optionKey, score]) => ({
            ...score,
            optionKey: score.optionKey ?? optionKey,
          }))
    )
    .pipe(
      z
        .array(
          z.object({
            optionKey: z.string().min(1),
            score: z.number().min(1).max(100),
            rubric: rubricSchema,
            reasoning: z.string(),
          })
        )
        .min(1)
    ),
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
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
}

export interface WorkspaceOptionBatchEvaluation {
  optionKey: string;
  suggestedText: string;
  result: SingleTranslationEvaluationResult;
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

type WorkspaceOptionParsedScore = {
  optionKey: string;
  score: number;
  rubric: CandidateEvaluationRubric;
  reasoning: string;
};

type LlmEvaluationDraft = {
  score: number;
  reasoning: string;
  rubric?: CandidateEvaluationRubric | null;
};

export class EvaluationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvaluationTimeoutError';
  }
}

export async function withEvaluationLlmTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = env.EVALUATION_LLM_TIMEOUT_MS,
  label = 'Evaluation LLM call'
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const error = new EvaluationTimeoutError(`${label} timed out after ${timeoutMs}ms.`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const SCORE_WEIGHTS: Record<keyof CandidateEvaluationRubric, number> = {
  meaningAccuracy: 0.20,
  vietnameseNaturalness: 0.40,
  terminologyConsistency: 0.15,
  simsTone: 0.05,
  formatIntegrity: 0.15,
  contextFit: 0.05,
};

const VIETNAMESE_COMMON_WORDS = new Set([
  'ban',
  'co',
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

/**
 * Post-validates LLM reasoning against the actual candidate text.
 * If the reasoning references Vietnamese phrases that don't exist in the candidate,
 * appends a warning suffix. Returns the (possibly amended) reasoning string.
 */
function validateReasoningGrounding(candidateText: string, reasoning: string): string {
  const hallucinations: string[] = [];
  const candidateLower = candidateText.toLowerCase();

  // Extract quoted Vietnamese phrases from reasoning: 'phrase' or "phrase" or 'translating X to Y'
  const quotedPatterns = [
    /['\u2018\u2019]([^'\u2018\u2019]{3,})['\u2018\u2019]/g,
    /["\u201C\u201D]([^"\u201C\u201D]{3,})["\u201C\u201D]/g,
  ];

  for (const pattern of quotedPatterns) {
    for (const match of reasoning.matchAll(pattern)) {
      const phrase = match[1].trim();
      if (phrase.length < 3) continue;
      // Only check phrases that look like Vietnamese (contain diacritics)
      if (!hasVietnameseSignal(phrase)) continue;
      if (!candidateLower.includes(phrase.toLowerCase())) {
        hallucinations.push(phrase);
      }
    }
  }

  // Also catch "translating X to Y" pattern
  const translatePattern = /translat(?:ing|ed|es?)\s+['"]?[\w\s]+['"]?\s+(?:to|as|into)\s+['"]?([^'".,;!?]{3,})['"]?/gi;
  for (const match of reasoning.matchAll(translatePattern)) {
    const phrase = match[1].trim();
    if (phrase.length < 3 || !hasVietnameseSignal(phrase)) continue;
    if (!candidateLower.includes(phrase.toLowerCase()) && !hallucinations.includes(phrase)) {
      hallucinations.push(phrase);
    }
  }

  if (hallucinations.length === 0) return reasoning;

  console.warn(
    `[Evaluation] Reasoning grounding issue: LLM referenced text not in candidate: "${hallucinations.join('", "')}"`
  );
  return `${reasoning} [⚠ Grounding warning: reasoning references text not found in candidate: "${hallucinations.join('", "')}"]`;
}

function buildBlockedReason(flags: EvaluationRiskFlag[]): string | null {
  if (flags.includes('empty_translation')) return 'Translation is empty.';
  if (flags.includes('source_copy')) return 'Candidate copies the English source instead of translating it.';
  if (flags.includes('english_dominant')) return 'Candidate is still mostly English.';
  if (flags.includes('mixed_language')) return 'Candidate mixes too much English with Vietnamese.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, or line breaks.';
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
  let languageStatus: EvaluationLanguageStatus = 'unknown';

  if (!candidate) riskFlags.push('empty_translation');
  if (formatStatus === 'mismatch') riskFlags.push('format_mismatch');
  if (candidate && source && candidate === source) {
    riskFlags.push('source_copy');
    languageStatus = 'source_copy';
  } else if (candidate && hasVietnameseSignal(vietnameseText)) {
    languageStatus = 'vietnamese';
  } else if (candidate) {
    const englishOverlap = getEnglishSourceOverlap(englishText, vietnameseText);
    if (englishOverlap >= 0.65) {
      riskFlags.push('english_dominant');
      languageStatus = 'english';
    } else if (englishOverlap >= 0.3) {
      riskFlags.push('mixed_language');
      languageStatus = 'mixed';
    }
  }

  let maxScorePercent = 100;
  if (riskFlags.includes('empty_translation')) maxScorePercent = Math.min(maxScorePercent, 0);
  if (riskFlags.includes('source_copy')) maxScorePercent = Math.min(maxScorePercent, 20);
  if (riskFlags.includes('english_dominant')) maxScorePercent = Math.min(maxScorePercent, 30);
  if (riskFlags.includes('mixed_language')) maxScorePercent = Math.min(maxScorePercent, 60);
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
  const rawScorePercent = draft.score > 10 ? draft.score : draft.score * 10;
  const llmScorePercent = clampPercent(rawScorePercent);
  const rubric = normalizeRubric(draft.rubric, llmScorePercent);
  const rubricScorePercent = weightedRubricScore(rubric);
  const scorePercent = clampPercent(Math.min(llmScorePercent, rubricScorePercent, safety.maxScorePercent));
  const autoApproveBlockedReason = buildBlockedReason(safety.riskFlags);
  const autoApproveEligible =
    scorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    safety.formatStatus === 'pass' &&
    safety.riskFlags.length === 0;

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

export function shouldUseDeterministicWorkspaceScore(safety: EvaluationSafetyCheck): boolean {
  if (safety.riskFlags.includes('empty_translation')) return true;
  if (safety.riskFlags.includes('source_copy')) return true;
  if (safety.riskFlags.includes('english_dominant')) return true;
  return safety.riskFlags.includes('format_mismatch') && safety.maxScorePercent <= 20;
}

function buildDeterministicWorkspaceDraft(safety: EvaluationSafetyCheck): LlmEvaluationDraft {
  const score = Math.max(1, Math.min(100, safety.maxScorePercent));
  const reasoning =
    safety.autoApproveBlockedReason ??
    'This option has a deterministic safety issue and does not need LLM scoring.';

  return {
    score,
    rubric: {
      meaningAccuracy: score,
      vietnameseNaturalness: score,
      terminologyConsistency: score,
      simsTone: score,
      formatIntegrity: safety.formatStatus === 'pass' ? 100 : 0,
      contextFit: score,
    },
    reasoning,
  };
}

export function isCompactEvaluationSource(englishText: string, contextPack?: Pick<AiContextPack, 'glossaryMatches'>): boolean {
  if ((contextPack?.glossaryMatches ?? []).length > 0) return false;
  const words = getWords(englishText);
  const protectedSyntax = compareProtectedSyntax(englishText, englishText);
  const hasProtectedSyntax = protectedSyntax.source.length > 0 || protectedSyntax.sourceLineBreaks > 0;
  return !hasProtectedSyntax && words.length > 0 && words.length <= 5 && englishText.length <= 80;
}

function takeNumberedBlocks(value: string, maxBlocks: number): string {
  if (value === 'None') return value;
  const blocks = value
    .split(/\n{2,}(?=\d+\.\s)/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length <= maxBlocks) return value;
  return blocks.slice(0, maxBlocks).join('\n\n');
}

function takeDictionaryReferences(value: string, maxReferences: number): string {
  if (value === 'None') return value;
  const lines = value.split('\n');
  let referenceCount = 0;
  const selected: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith('[dictionary-')) {
      referenceCount += 1;
      if (referenceCount > maxReferences) {
        continue;
      }
    }
    selected.push(line);
  }

  return selected.join('\n').trim() || 'None';
}

export function compactContextPackForEvaluation(contextPack: AiContextPack, englishText: string): AiContextPack {
  if (!isCompactEvaluationSource(englishText, contextPack)) {
    return contextPack;
  }

  const approvedMemory = takeNumberedBlocks(contextPack.approvedMemory, 2);
  const dictionaryContext = takeDictionaryReferences(contextPack.dictionaryContext, 3);
  const gameKnowledgeContext = 'None';
  const contextText = [
    approvedMemory,
    contextPack.crossLocaleExactReferences,
    dictionaryContext,
    contextPack.candidateMemory,
  ]
    .filter((value) => value !== 'None')
    .join('\n\n') || 'None';

  return {
    ...contextPack,
    approvedMemory,
    dictionaryContext,
    vectorDictionaryReferences: contextPack.vectorDictionaryReferences.slice(0, 3),
    gameKnowledgeContext,
    gameKnowledgeMatches: [],
    contextText,
  };
}

export function getEvaluationPromptMode(englishText: string, contextPack?: Pick<AiContextPack, 'glossaryMatches'>): 'compact' | 'full' {
  return isCompactEvaluationSource(englishText, contextPack) ? 'compact' : 'full';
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
  if (contextPack.contextCompleteness === 'degraded_review_required') {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'RAG context is degraded and requires manual review before auto-approve.',
      reasoning: `RAG context is degraded and requires manual review before auto-approve. ${candidate.reasoning}`.trim(),
    };
  }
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
  if (contextPack.contextCompleteness === 'degraded_review_required') {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'RAG context is degraded and requires manual review before auto-approve.',
      reasoning: `RAG context is degraded and requires manual review before auto-approve. ${result.reasoning}`.trim(),
    };
  }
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
  const llm = await getChatModel({
    timeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
    maxRetries: 0,
    useFallbackBaseUrls: true,
  });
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
- MENTAL RENDER TEST: For each candidate, mentally strip all HTML/XML tags and read the resulting plain text aloud as one sentence. If a word or phrase is repeated (stuttering), or the sentence does not flow naturally, the candidate has a critical fluency defect — score vietnameseNaturalness at 20 or lower.
- TAG-ADJACENT REDUNDANCY: If Vietnamese text immediately before or after an HTML tag semantically duplicates the content inside that tag, this is a severe stutter. Example: "các bài học hữu ích <b>Bài học</b>" renders as "the useful lessons Lessons". Penalize heavily.
- REASONING GROUNDING: Your reasoning for each candidate MUST quote ONLY text that literally appears in that candidate string. Never fabricate or substitute translations that are not present. If the candidate says "Bài Học", write "Bài Học" in your reasoning — not "Hướng Dẫn" or any other text.
- GAME UI TITLE CASE: Vietnamese text inside UI highlight tags (<b>, <i>) representing a button label, menu item, or named feature SHOULD use Title Case (e.g. "Trung Tâm Trợ Giúp"). This is standard game UI typography. Reward this; do not penalize it.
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
- vietnameseNaturalness is the HIGHEST-PRIORITY dimension: a translation that is semantically correct but reads unnaturally to a Vietnamese player is worse than one that is slightly less literal but reads smoothly.

{format_instructions}
`);

  const evalChain = RunnableSequence.from([evalPrompt, llm, parser]);

  const parsed = await withEvaluationLlmTimeout(
    (signal) =>
      runWithOllamaChatSlot(
        () =>
          evalChain.invoke(
            {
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
            },
            { signal }
          ),
        {
          label: `Candidate scoring for translation ${translation.id}`,
          signal,
          queueTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
        }
      ),
    env.EVALUATION_LLM_TIMEOUT_MS,
    `Candidate scoring for translation ${translation.id}`
  );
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
    const rawReasoning = parsedScore?.reasoning ?? 'No reasoning provided.';

    // Post-validate: flag reasoning that references text not in the candidate
    const groundedReasoning = validateReasoningGrounding(candidate, rawReasoning);

    return toCandidateScore({
      id: String.fromCharCode(65 + index),
      text: candidate,
      finalized: finalizeCandidateEvaluation(translation.englishText, candidate, {
        score: parsedScore?.score ?? 1,
        rubric: parsedScore?.rubric,
        reasoning: groundedReasoning,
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

export async function evaluateWorkspaceOptionsBatch(
  translation: TranslationForEvaluation,
  options: Array<Pick<WorkspaceOptionDto, 'optionKey' | 'suggestedText' | 'sourceLabel' | 'kind'>>,
  runtime: {
    onLlmQueueWaitStart?: () => void | Promise<void>;
    onLlmBatchStart?: () => void | Promise<void>;
  } = {}
): Promise<WorkspaceOptionBatchEvaluation[]> {
  const evaluableOptions = options.filter((option) => option.suggestedText.trim().length > 0);
  if (evaluableOptions.length === 0) return [];
  const safetyByOptionKey = new Map(
    evaluableOptions.map((option) => [
      option.optionKey,
      inspectTranslationCandidate(translation.englishText, option.suggestedText),
    ])
  );
  const llmOptions = evaluableOptions.filter((option) => {
    const safety = safetyByOptionKey.get(option.optionKey);
    return !safety || !shouldUseDeterministicWorkspaceScore(safety);
  });

  const rawContextPack = await buildAiContextPack({
    ...translation,
    candidates: evaluableOptions.map((option) => option.suggestedText),
  }, {
    action: 'candidate_evaluation',
    persistTrace: true,
  });
  const contextPack = compactContextPackForEvaluation(rawContextPack, translation.englishText);
  const prompts = await getActivePrompts();
  const parsedByOptionKey = new Map<string, WorkspaceOptionParsedScore>();

  if (llmOptions.length > 0) {
    const llm = await getChatModel({
      timeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
      maxRetries: 0,
      useFallbackBaseUrls: true,
    });
    const parser = StructuredOutputParser.fromZodSchema(workspaceOptionBatchEvaluationSchema);
    const promptMode = getEvaluationPromptMode(translation.englishText, contextPack);
    const validOptionKeys = llmOptions.map((option) => option.optionKey);
    const validOptionKeySet = new Set(validOptionKeys);
    const optionsText = llmOptions
      .map((option, index) => [
        `[${index + 1}] optionKey=${option.optionKey}`,
        `Source: ${option.sourceLabel || option.kind}`,
        `VI: ${option.suggestedText}`,
      ].join('\n'))
      .join('\n\n');

    const evalPrompt = PromptTemplate.fromTemplate(`
You are evaluating Vietnamese translation options for a single Sims 4 source string.

Custom evaluation guidance:
{customGuidance}

English Source:
{englishText}

Evaluation Mode:
{promptMode}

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

Options to Evaluate:
{optionsText}

Rules:
- Evaluate EVERY option exactly once.
- Return optionScores for these exact optionKey values only: {validOptionKeys}.
- Preserve each optionKey exactly. Do not invent, rename, skip, or duplicate optionKey values.
- Score from 1 to 100 using this rubric: meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, contextFit.
- vietnameseNaturalness is the HIGHEST-PRIORITY dimension.
- HTML tags, Sims placeholders, Â§ literals, line breaks, and pronoun/gender branches must be preserved exactly.
- MENTAL RENDER TEST: Strip HTML/XML tags and read the plain text aloud. Repeated words, tag-adjacent duplicated meaning, or unnatural flow must reduce vietnameseNaturalness heavily.
- REASONING GROUNDING: Reasoning MUST reference only text that literally appears in that option.
- Use context, glossary, and pronoun guidance only when relevant.
- Dictionary and cross-locale references are reference-only; they cannot by themselves justify auto-approval.
- In compact mode, prefer the direct source meaning, exact dictionary/cross-locale clues, and the option text itself; ignore weak unrelated memory.

{format_instructions}
`);

    const chain = RunnableSequence.from([evalPrompt, llm, parser]);

    await runtime.onLlmQueueWaitStart?.();
    const parsed = await withEvaluationLlmTimeout(
      (signal) =>
        runWithOllamaChatSlot(
          () =>
            chain.invoke(
              {
                customGuidance: prompts.evaluationPrompt,
                englishText: translation.englishText,
                promptMode,
                sourceMeta: contextPack.sourceMeta,
                formatRules: contextPack.formatRules,
                approvedMemory: contextPack.approvedMemory,
                crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
                dictionaryContext: contextPack.dictionaryContext,
                candidateMemory: contextPack.candidateMemory,
                glossaryText: contextPack.glossaryText,
                pronounContext: contextPack.pronounContext,
                optionsText,
                validOptionKeys: validOptionKeys.join(', '),
                format_instructions: parser.getFormatInstructions(),
              },
              { signal }
            ),
          {
            label: `Batch option scoring for translation ${translation.id}`,
            signal,
            queueTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
            onAcquired: runtime.onLlmBatchStart,
          }
        ),
      env.EVALUATION_LLM_TIMEOUT_MS,
      `Batch option scoring for translation ${translation.id}`
    );

    if (parsed.optionScores.length !== llmOptions.length) {
      throw new Error(
        `LLM returned ${parsed.optionScores.length} option scores for ${llmOptions.length} workspace options`
      );
    }

    for (const score of parsed.optionScores) {
      if (!validOptionKeySet.has(score.optionKey)) {
        throw new Error(`LLM returned an unknown workspace option key: ${score.optionKey}`);
      }
      if (parsedByOptionKey.has(score.optionKey)) {
        throw new Error(`LLM returned a duplicate score for workspace option ${score.optionKey}`);
      }
      parsedByOptionKey.set(score.optionKey, score);
    }

    for (const optionKey of validOptionKeys) {
      if (!parsedByOptionKey.has(optionKey)) {
        throw new Error(`LLM did not return a score for workspace option ${optionKey}`);
      }
    }
  }

  const evaluationMetadata = buildEvaluationMetadata({
    evaluationPrompt: prompts.evaluationPrompt,
    contextPack,
  });

  const scoredOptions = evaluableOptions.map((option) => {
    const safety = safetyByOptionKey.get(option.optionKey);
    const parsedScore = parsedByOptionKey.get(option.optionKey);
    const deterministicDraft =
      safety && shouldUseDeterministicWorkspaceScore(safety)
        ? buildDeterministicWorkspaceDraft(safety)
        : null;
    if (!parsedScore && !deterministicDraft) {
      throw new Error(`Missing finalized score for workspace option ${option.optionKey}`);
    }
    const rawReasoning = parsedScore?.reasoning ?? deterministicDraft?.reasoning ?? 'No reasoning provided.';
    const groundedReasoning = parsedScore
      ? validateReasoningGrounding(option.suggestedText, rawReasoning)
      : rawReasoning;

    return toCandidateScore({
      id: option.optionKey,
      text: option.suggestedText,
      finalized: finalizeCandidateEvaluation(translation.englishText, option.suggestedText, {
        score: parsedScore?.score ?? deterministicDraft?.score ?? 1,
        rubric: parsedScore?.rubric ?? deterministicDraft?.rubric,
        reasoning: groundedReasoning,
      }),
      metadata: evaluationMetadata,
    });
  });

  const sortedByScore = [...scoredOptions]
    .sort((left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
    }));
  const rankedById = new Map(sortedByScore.map((candidate) => [candidate.id, candidate.rank]));
  const gatedOptions = applyCandidateCloseTiePolicy(
    scoredOptions.map((candidate) =>
      applyRagEvidenceGateToCandidate({
        ...candidate,
        rank: rankedById.get(candidate.id) ?? scoredOptions.length,
      }, contextPack)
    )
  );
  const gatedById = new Map(gatedOptions.map((candidate) => [candidate.id, candidate]));

  return evaluableOptions.map((option) => {
    const candidate = gatedById.get(option.optionKey);
    if (!candidate) {
      throw new Error(`Missing finalized score for workspace option ${option.optionKey}`);
    }
    const scorePercent = getCandidateScorePercent(candidate);
    return {
      optionKey: option.optionKey,
      suggestedText: option.suggestedText,
      result: {
        score: candidate.score,
        scorePercent,
        reasoning: candidate.reasoning,
        rubric: normalizeRubric(candidate.rubric, scorePercent),
        riskFlags: candidate.riskFlags ?? [],
        languageStatus: candidate.languageStatus ?? 'unknown',
        formatStatus: candidate.formatStatus ?? inspectTranslationCandidate(translation.englishText, option.suggestedText).formatStatus,
        autoApproveEligible: candidate.autoApproveEligible ?? false,
        autoApproveBlockedReason: candidate.autoApproveBlockedReason ?? null,
        evaluationVersion: candidate.evaluationVersion,
        promptHash: candidate.promptHash ?? null,
        modelName: candidate.modelName ?? null,
        contextPackHash: candidate.contextPackHash ?? null,
        evaluatedAt: candidate.evaluatedAt ?? null,
        ragTrustLevel: candidate.ragTrustLevel,
        ragEvidenceSummary: candidate.ragEvidenceSummary,
        evidenceWarnings: candidate.evidenceWarnings ?? [],
        qualityWarnings: candidate.qualityWarnings ?? [],
        operationalWarnings: candidate.operationalWarnings ?? [],
        rerankUsed: candidate.rerankUsed,
        retrievalVersion: candidate.retrievalVersion,
        contextCompleteness: candidate.contextCompleteness,
      },
    };
  });
}

export async function evaluateSingleTranslationText(
  projectId: string,
  englishText: string,
  vietnameseText: string
): Promise<SingleTranslationEvaluationResult> {
  const safety = inspectTranslationCandidate(englishText, vietnameseText);
  // Critical technical failures return early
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
  const llm = await getChatModel({
    timeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
    maxRetries: 0,
    useFallbackBaseUrls: true,
  });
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
- If the candidate is identical or nearly identical to the English source, verify if it is a proper noun, brand name, or technical term that SHOULD remain in English (e.g. "Bull Terrier", "The Sims 4").
  - If it is a generic word or sentence that failed to translate (e.g. "Eat", "This is a book"), it is not Vietnamese and must score very low.
  - If it is a valid identity translation, evaluate its accuracy and naturalness normally.
- Vietnamese naturalness matters: a fluent Vietnamese UI string should beat a literal or mixed-English string. vietnameseNaturalness is the HIGHEST-PRIORITY rubric dimension.
- HTML tags, Sims placeholders, § literals, line breaks, and pronoun/gender branches must be preserved exactly.
- MENTAL RENDER TEST: Mentally strip all HTML/XML tags and read the plain text aloud as one sentence. If a word or phrase is repeated (stuttering), or the sentence does not flow naturally, score vietnameseNaturalness at 20 or lower.
- TAG-ADJACENT REDUNDANCY: If Vietnamese text immediately before or after an HTML tag semantically duplicates the content inside that tag, this is a severe fluency defect. Example: "các bài học hữu ích <b>Bài học</b>" renders as "the useful lessons Lessons". Penalize heavily.
- REASONING GROUNDING: Your reasoning MUST reference ONLY text that actually appears in the candidate string. Never fabricate or substitute translations not present. If the candidate says "Bài Học", write "Bài Học" — not "Hướng Dẫn" or any other text.
- GAME UI TITLE CASE: Vietnamese text inside <b>/<i> tags representing a button, menu label, or named feature SHOULD use Title Case. This is standard game UI typography — reward it, do not penalize it.
- Use context, glossary, and pronoun guidance only when relevant.
- Cross-locale references are reference-only tone/meaning clues and must not justify auto-approval by themselves.
DO NOT provide any other text.
{format_instructions}
`);

  const chain = RunnableSequence.from([evalPrompt, llm, parser]);
  const parsed = await withEvaluationLlmTimeout(
    (signal) =>
      runWithOllamaChatSlot(
        () =>
          chain.invoke(
            {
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
            },
            { signal }
          ),
        {
          label: 'Single translation evaluation',
          signal,
          queueTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
        }
      ),
    env.EVALUATION_LLM_TIMEOUT_MS,
    'Single translation evaluation'
  );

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

// ---------------------------------------------------------------------------
// LLM Judge: Tie-Breaker for Close-Tie Candidates
// ---------------------------------------------------------------------------

const tieBreakSchema = z.object({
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
    const llm = await getChatModel({
      timeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
      maxRetries: 0,
      useFallbackBaseUrls: true,
    });
    const parser = StructuredOutputParser.fromZodSchema(tieBreakSchema);

    const candidatesList = input.candidates
      .map((c) => `[${c.id}] (${c.scorePercent}%) ${c.text}`)
      .join('\n');

    const validIds = input.candidates.map((c) => c.id);

    const prompt = PromptTemplate.fromTemplate(`
You are a native Vietnamese Sims 4 player acting as a tie-breaker judge.

Two or more Vietnamese translations scored almost identically for the same English source string.
Your job is to pick the single best translation.

English Source:
{englishText}

Candidates (all scored within a few points of each other):
{candidatesList}

Decision criteria (in priority order):
1. Vietnamese naturalness — which sounds most natural to a native speaker?
2. Sims 4 tone — which best captures the playful, quirky Sims personality?
3. Meaning accuracy — which most faithfully conveys the English meaning?
4. Format integrity — which preserves all tags, placeholders, and special characters?

Rules:
- You MUST pick exactly one winner. No ties allowed.
- winnerId must be one of: {validIds}
- Keep reasoning to 1-2 sentences.

{format_instructions}
`);

    const chain = RunnableSequence.from([prompt, llm, parser]);
    const result = await withEvaluationLlmTimeout(
      (signal) =>
        runWithOllamaChatSlot(
          () =>
            chain.invoke(
              {
                englishText: input.englishText,
                candidatesList,
                validIds: validIds.join(', '),
                format_instructions: parser.getFormatInstructions(),
              },
              { signal }
            ),
          {
            label: 'Evaluation tie-break judge',
            signal,
            queueTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
          }
        ),
      env.EVALUATION_LLM_TIMEOUT_MS,
      'Evaluation tie-break judge'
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
