import { z } from 'zod';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
  MqmError,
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

// How the error list affects a new score (SPEC default answer 26): the stored score stays the judge's own number, with no
// weight formula. A `critical` error adds the risk flag `mqm_critical`, which blocks auto-approve like the other hard
// blockers, and so does an error whose severity cannot be read; `major` and `minor` errors are shown to the reviewer only.
// A score without a list keeps its old meaning.
const MQM_MAX_ERRORS = 10;
const MQM_CATEGORIES = ['accuracy', 'fluency', 'terminology', 'style', 'locale'] as const;
const MQM_SEVERITIES = ['minor', 'major', 'critical'] as const;
// `meta` keeps the two fallback values out of the schema text the judge sees.
const mqmErrorSchema = z.object({
  category: z.enum([...MQM_CATEGORIES, 'other']).meta({ enum: [...MQM_CATEGORIES] }),
  severity: z.enum([...MQM_SEVERITIES, 'unknown']).meta({ enum: [...MQM_SEVERITIES] }),
  span: z.string().optional(),
});
const mqmErrorListSchema = z.array(mqmErrorSchema).max(MQM_MAX_ERRORS).optional();

export function isBlockingMqmError({ severity }: MqmError): boolean {
  return severity === 'critical' || severity === 'unknown';
}

function readMqmValue<T extends string>(value: unknown, known: readonly T[]): T | undefined {
  return known.find((item) => item === String(value).trim().toLowerCase());
}

// Fails closed: a bad entry never fails the reply, but it is kept with a fallback value, because a dropped entry could
// have been the critical one. For the same reason the cap cuts blocking errors last.
export function readMqmErrors(value: unknown): MqmError[] | undefined {
  if (value === undefined || value === null) return undefined;
  const entries: unknown[] = Array.isArray(value) ? value : [value];
  const errors = entries
    .map((entry): MqmError => {
      const { category, severity, span } = (entry ?? {}) as Record<string, unknown>;
      return {
        category: readMqmValue(category, MQM_CATEGORIES) ?? 'other',
        severity: readMqmValue(severity, MQM_SEVERITIES) ?? 'unknown',
        ...(typeof span === 'string' && span.trim() ? { span } : {}),
      };
    })
    .sort((a, b) => Number(isBlockingMqmError(b)) - Number(isBlockingMqmError(a)));
  const unreadable = errors.filter((error) => error.category === 'other' || error.severity === 'unknown').length;
  const surplus = Math.max(0, errors.length - MQM_MAX_ERRORS);
  if (unreadable + surplus > 0) {
    console.warn(`[Evaluation] MQM errors of a judge reply: ${unreadable} unreadable, ${surplus} over the limit.`);
  }
  return errors.slice(0, MQM_MAX_ERRORS);
}

const judgeErrorsSchema = z.preprocess(readMqmErrors, mqmErrorListSchema).optional();

export const candidateEvaluationSchema = z.object({
  winningCandidateIndex: z.number().int().min(0),
  bestScore: z.number().min(1).max(100),
  candidateScores: z.array(
    z.object({
      text: z.string(),
      score: z.number().min(1).max(100),
      rubric: rubricSchema,
      reasoning: z.string(),
      errors: judgeErrorsSchema,
    })
  ).min(1),
});

export const singleCandidateEvaluationSchema = z.object({
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
  qualityVerdict: qualityVerdictSchema.optional(),
  errors: judgeErrorsSchema,
});

const workspaceOptionScoreSchema = z.object({
  optionKey: z.string().min(1).optional(),
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
  qualityVerdict: qualityVerdictSchema.optional(),
  errors: judgeErrorsSchema,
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
            errors: mqmErrorListSchema,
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
  mqmErrors?: MqmError[];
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
  errors?: MqmError[];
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
  errors?: MqmError[];
};

export type { LlmEvaluationDraft, WorkspaceOptionBatchParsed, WorkspaceOptionParsedScore };
