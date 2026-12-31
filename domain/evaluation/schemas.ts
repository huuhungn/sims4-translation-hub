import { z } from 'zod';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
} from '@/types';
import type { EvaluationMode } from './mode';

const rubricSchema = z.object({
  meaningAccuracy: z.number().min(0).max(100),
  vietnameseNaturalness: z.number().min(0).max(100),
  terminologyConsistency: z.number().min(0).max(100),
  simsTone: z.number().min(0).max(100),
  formatIntegrity: z.number().min(0).max(100),
  contextFit: z.number().min(0).max(100),
});

const qualityVerdictSchema = z.enum(['excellent', 'usable', 'weak', 'bad']);

export const candidateEvaluationSchema = z.object({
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

export const singleCandidateEvaluationSchema = z.object({
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
  qualityVerdict: qualityVerdictSchema.optional(),
});

const workspaceOptionScoreSchema = z.object({
  optionKey: z.string().min(1).optional(),
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
  qualityVerdict: qualityVerdictSchema.optional(),
});

export const workspaceOptionBatchEvaluationSchema = z.object({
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
            qualityVerdict: qualityVerdictSchema.optional(),
          })
        )
        .min(1)
    ),
});

type WorkspaceOptionBatchParsed = z.infer<typeof workspaceOptionBatchEvaluationSchema>;

export interface CandidateEvaluationResult {
  winningCandidateIndex: number;
  bestScore: number;
  bestText: string;
  bestReasoning: string;
  candidateScores: CandidateScore[];
}

export interface SingleTranslationEvaluationResult {
  scoreStatus?: CandidateScore['scoreStatus'];
  score: number;
  scorePercent: number;
  absoluteScore: number;
  relativeRank?: number | null;
  qualityVerdict: EvaluationQualityVerdict;
  reasoning: string;
  rubric: CandidateEvaluationRubric;
  riskFlags: EvaluationRiskFlag[];
  groundingWarnings?: string[];
  languageStatus: EvaluationLanguageStatus;
  formatStatus: EvaluationFormatStatus;
  autoApproveEligible: boolean;
  autoApproveBlockedReason: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  sourceHash?: string;
  evaluatedAt?: string | null;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: CandidateScore['notScoredReasonCategory'];
  evaluationMode?: EvaluationMode;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  sourceCacheStats?: CandidateScore['sourceCacheStats'];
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
  deterministicPassReason: string | null;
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
  qualityVerdict?: EvaluationQualityVerdict;
};

export function reconcileWorkspaceOptionBatchScores(
  parsed: WorkspaceOptionBatchParsed,
  expectedOptionKeys: string[],
  existingOptionKeys: string[] = []
): {
  acceptedScores: WorkspaceOptionParsedScore[];
  missingOptionKeys: string[];
  warnings: string[];
} {
  const expectedOptionKeySet = new Set(expectedOptionKeys);
  const seenOptionKeys = new Set(existingOptionKeys);
  const acceptedScores: WorkspaceOptionParsedScore[] = [];
  const warnings: string[] = [];

  for (const score of parsed.optionScores) {
    if (!expectedOptionKeySet.has(score.optionKey)) {
      warnings.push(`LLM returned an unknown workspace option key: ${score.optionKey}`);
      continue;
    }
    if (seenOptionKeys.has(score.optionKey)) {
      warnings.push(`LLM returned a duplicate score for workspace option ${score.optionKey}`);
      continue;
    }

    seenOptionKeys.add(score.optionKey);
    acceptedScores.push(score);
  }

  const missingOptionKeys = expectedOptionKeys.filter((optionKey) => !seenOptionKeys.has(optionKey));
  if (missingOptionKeys.length > 0) {
    warnings.push(
      `LLM omitted ${missingOptionKeys.length} workspace option score(s): ${missingOptionKeys.join(', ')}`
    );
  }

  return {
    acceptedScores,
    missingOptionKeys,
    warnings,
  };
}

type LlmEvaluationDraft = {
  score: number;
  reasoning: string;
  rubric?: CandidateEvaluationRubric | null;
  qualityVerdict?: EvaluationQualityVerdict;
  scoreStatus?: CandidateScore['scoreStatus'];
};

export type { LlmEvaluationDraft, WorkspaceOptionBatchParsed, WorkspaceOptionParsedScore };
