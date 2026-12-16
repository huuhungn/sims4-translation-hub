import { z } from 'zod';
import { numPredictWithThinking } from '@/lib/thinking-budget';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredEvaluationChatModelName,
  invokeConfiguredChatTextWithSlot,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { buildAiContextPack, type AiContextPack } from './ai-context-pack.service';
import {
  hasStrongApprovedEvidence,
  RAG_RETRIEVAL_VERSION,
  type RagRetrievalBudgetProfile,
  type RagSourceCircuitBreaker,
} from './rag-retrieval.service';
import { decodeSimsText } from '@/lib/textUtils';
import {
  compareProtectedSyntax,
  stripProtectedSyntax as stripSimsProtectedSyntax,
} from '@/lib/protected-syntax';
import { getRagContextProfile } from '@/lib/rag-profile';
import { env } from '@/lib/env';
import { buildEvaluationMetadata } from '@/lib/evaluation-metadata';
import type { EvaluationMode } from '@/lib/evaluation-mode';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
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

const qualityVerdictSchema = z.enum(['excellent', 'usable', 'weak', 'bad']);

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
  qualityVerdict: qualityVerdictSchema.optional(),
});

const workspaceOptionScoreSchema = z.object({
  optionKey: z.string().min(1).optional(),
  score: z.number().min(1).max(100),
  rubric: rubricSchema,
  reasoning: z.string(),
  qualityVerdict: qualityVerdictSchema.optional(),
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

type EvaluationGlossaryMatch = Pick<AiContextPack['glossaryMatches'][number], 'englishTerm' | 'vietnameseTerm'>;

interface EvaluationSafetyOptions {
  glossaryMatches?: EvaluationGlossaryMatch[];
  groundingWarnings?: string[];
}

function extractModelTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('')
      .trim();
  }

  if (content && typeof content === 'object' && 'content' in content) {
    return extractModelTextContent((content as { content?: unknown }).content);
  }

  return String(content ?? '').trim();
}

function stripJsonCodeFence(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractBalancedJsonObject(text: string): string | null {
  const source = stripJsonCodeFence(text);
  const start = source.indexOf('{');
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }

  return source.slice(start);
}

function parseWorkspaceOptionBatchJson(text: string): WorkspaceOptionBatchParsed | null {
  const jsonText = extractBalancedJsonObject(text);
  if (!jsonText) return null;

  try {
    const parsed = JSON.parse(jsonText) as unknown;
    const result = workspaceOptionBatchEvaluationSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function extractNumberField(text: string, field: string): number | null {
  const match = new RegExp(`"${escapeRegExp(field)}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`, 'i').exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function extractReasoningField(text: string): string {
  const marker = /"reasoning"\s*:\s*"/i.exec(text);
  if (!marker) return 'LLM returned malformed reasoning; recovered numeric score and rubric from raw output.';

  const start = marker.index + marker[0].length;
  let end = text.length;
  const closingPatterns = [
    /"\s*,\s*"[^"]+"\s*:/g,
    /"\s*}\s*,\s*"qualityVerdict"\s*:/g,
    /"\s*}\s*,\s*"suggestion:[^"]+"\s*:/g,
    /"\s*}\s*"suggestion:[^"]+"\s*:/g,
    /"\s*(?:}\s*){1,4}\s*```/g,
    /"\s*(?:}\s*){1,4}\s*$/g,
    /"\s*}\s*,?\s*$/g,
    /"\s*}\s*,?\s*```/g,
  ];

  for (const pattern of closingPatterns) {
    pattern.lastIndex = start;
    const match = pattern.exec(text);
    if (match) {
      end = Math.min(end, match.index);
    }
  }

  return text
    .slice(start, end)
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .trim()
    .replace(/["\s,}]+$/g, '')
    .trim() || 'Recovered from malformed LLM JSON output.';
}

function extractOptionScoreFromMalformedText(text: string, optionKey: string): WorkspaceOptionParsedScore | null {
  const keyIndex = text.indexOf(`"${optionKey}"`);
  if (keyIndex < 0) return null;

  const optionSlice = text.slice(keyIndex);
  const score = extractNumberField(optionSlice, 'score');
  if (score === null) return null;

  return {
    optionKey,
    score: Math.max(1, Math.min(100, Math.round(score))),
    rubric: {
      meaningAccuracy: extractNumberField(optionSlice, 'meaningAccuracy') ?? score,
      vietnameseNaturalness: extractNumberField(optionSlice, 'vietnameseNaturalness') ?? score,
      terminologyConsistency: extractNumberField(optionSlice, 'terminologyConsistency') ?? score,
      simsTone: extractNumberField(optionSlice, 'simsTone') ?? score,
      formatIntegrity: extractNumberField(optionSlice, 'formatIntegrity') ?? score,
      contextFit: extractNumberField(optionSlice, 'contextFit') ?? score,
    },
    reasoning: extractReasoningField(optionSlice),
  };
}

export function parseWorkspaceOptionBatchEvaluationOutput(
  rawOutput: unknown,
  validOptionKeys: string[]
): WorkspaceOptionBatchParsed {
  const text = extractModelTextContent(rawOutput);
  const parsedJson = parseWorkspaceOptionBatchJson(text);
  if (parsedJson) return parsedJson;

  const recoveredScores = validOptionKeys
    .map((optionKey) => extractOptionScoreFromMalformedText(text, optionKey))
    .filter((score): score is WorkspaceOptionParsedScore => Boolean(score));

  if (recoveredScores.length > 0) {
    return { optionScores: recoveredScores };
  }

  throw new Error(`Unable to parse workspace option batch evaluation output. Raw preview: ${text.slice(0, 500)}`);
}

export class EvaluationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvaluationTimeoutError';
  }
}

export async function withEvaluationLlmTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = getAiJobLlmTimeoutMs(),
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

async function runEvaluationLlmTaskWithSlot<T>(
  task: (signal: AbortSignal) => Promise<T>,
  options: {
    label: string;
    timeoutMs?: number;
    onQueueWaitStart?: () => void | Promise<void>;
    onAcquired?: () => void | Promise<void>;
  }
): Promise<T> {
  return withEvaluationLlmTimeout(task, options.timeoutMs ?? getAiJobLlmTimeoutMs(), options.label);
}

const SCORE_WEIGHTS: Record<keyof CandidateEvaluationRubric, number> = {
  meaningAccuracy: 0.20,
  vietnameseNaturalness: 0.40,
  terminologyConsistency: 0.15,
  simsTone: 0.05,
  formatIntegrity: 0.15,
  contextFit: 0.05,
};
const WORKSPACE_BATCH_EVAL_NUM_PREDICT = 2800;
const WORKSPACE_BATCH_EVAL_RETRY_NUM_PREDICT = 900;
const EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH = 180;
const EVALUATION_LONG_SOURCE_LLM_OPTION_LIMIT = 2;
const EVALUATION_DEFAULT_LLM_OPTION_LIMIT = 5;
const EVALUATION_WORKSPACE_BATCH_LLM_TIMEOUT_MS = 90_000;
const EVALUATION_WORKSPACE_BATCH_RETRY_TIMEOUT_MS = 45_000;
const WORKSPACE_FORCE_SAFE_FALLBACK_SCORE_PERCENT = 86;
export const EVALUATION_RAG_BUDGET_PROFILE: RagRetrievalBudgetProfile = {
  label: 'evaluation_hybrid_reliable',
  criticalSourceTimeoutMs: 18_000,
  optionalSourceTimeoutMs: 18_000,
  dictionaryVectorTimeoutMs: 24_000,
  rerankTimeoutMs: 8_000,
  gameKnowledgeTimeoutMs: 10_000,
};

export function getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode: EvaluationMode = 'quality'): number {
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return getAiJobLlmTimeoutMs();
  }
  return Math.min(getAiJobLlmTimeoutMs(), EVALUATION_WORKSPACE_BATCH_LLM_TIMEOUT_MS);
}

export function getEvaluationWorkspaceRetryLlmTimeoutMs(evaluationMode: EvaluationMode = 'quality'): number {
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return getAiJobLlmTimeoutMs();
  }
  return Math.min(getAiJobLlmTimeoutMs(), EVALUATION_WORKSPACE_BATCH_RETRY_TIMEOUT_MS);
}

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
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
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

function normalizeKnownTermText(value: string): string {
  return stripVietnameseMarks(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getLetterWords(value: string): string[] {
  return decodeSimsText(value)
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .match(/\p{L}[\p{L}\p{M}'’.-]*/gu) ?? [];
}

function isWordInitialUppercase(word: string): boolean {
  const firstLetter = word.match(/\p{L}/u)?.[0] ?? '';
  if (!firstLetter) return false;
  return firstLetter === firstLetter.toLocaleUpperCase('vi-VN');
}

function isTitleCaseLikeText(value: string): boolean {
  const words = getLetterWords(value).filter((word) => normalizeKnownTermText(word).length > 0);
  if (words.length === 0) return false;
  return words.every(isWordInitialUppercase);
}

function extractStructuralSeparators(value: string): string[] {
  return (decodeSimsText(value).match(/\s[-–—]\s/g) ?? []).map(() => ' - ');
}

function structuralSeparatorsMatch(sourceText: string, candidateText: string): boolean {
  const sourceSeparators = extractStructuralSeparators(sourceText);
  if (sourceSeparators.length === 0) return true;
  const candidateSeparators = extractStructuralSeparators(candidateText);
  return (
    sourceSeparators.length === candidateSeparators.length &&
    sourceSeparators.every((separator, index) => separator === candidateSeparators[index])
  );
}

type KnownTermTranslationAdjustment = {
  minScorePercent?: number;
  maxScorePercent?: number;
  riskFlag?: EvaluationRiskFlag;
  reasoning: string;
};

type KnownTermTranslationPolicy = {
  source: string;
  preferred: Set<string>;
  acceptable?: Set<string>;
  rejectedLiteral?: Set<string>;
  preferredMinScorePercent: number;
  preferredNonTitleCaseMinScorePercent?: number;
  preferredNonTitleCaseMaxScorePercent?: number;
  acceptableMinScorePercent?: number;
  acceptableMaxScorePercent?: number;
  rejectedMaxScorePercent?: number;
  preferTitleCaseWhenSourceTitleCase?: boolean;
  preferredReasoning: string;
  preferredNonTitleCaseReasoning?: string;
  acceptableReasoning?: string;
  rejectedReasoning?: string;
};

const KNOWN_TERM_TRANSLATION_POLICIES: KnownTermTranslationPolicy[] = [
  {
    source: 'hot sauce',
    preferred: new Set(['tuong ot']),
    acceptable: new Set(['nuoc sot cay']),
    rejectedLiteral: new Set(['sot nong']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Hot Sauce" is a chili sauce condiment in Vietnamese, so "Tương Ớt" is the most natural title-case UI translation.',
    preferredNonTitleCaseReasoning:
      'Terminology note: "Tương ớt" has the right condiment meaning, but the English source is Title Case, so "Tương Ớt" better preserves the UI-label style.',
    acceptableReasoning:
      'Terminology note: "Nước sốt cay" captures the condiment meaning, but it is wordier than the preferred "Tương Ớt".',
    rejectedReasoning:
      'Terminology error: "Sốt nóng" reads as temperature-hot sauce, not the Vietnamese condiment meaning of "Hot Sauce".',
  },
  {
    source: 'invalid diagonal intersection',
    preferred: new Set(['giao diem duong cheo khong hop le']),
    acceptable: new Set(['giao diem cheo khong hop le', 'giao lo duong cheo khong hop le']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMaxScorePercent: 88,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Invalid Diagonal Intersection." is a title-case technical UI label, so "Giao Điểm Đường Chéo Không Hợp Lệ." best preserves meaning and source style.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right meaning, but the English source is Title Case, so title-casing the Vietnamese label is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate is understandable, but it is less precise than "Giao Điểm Đường Chéo Không Hợp Lệ." for a diagonal-intersection UI label.',
  },
  {
    source: 'roof flat round',
    preferred: new Set(['mai nha phang tron']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Roof - Flat Round" is a structured object label, so "Mái Nhà - Phẳng Tròn" best preserves the source meaning, separator, and title-case style.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right meaning, but the English source is Title Case, so "Mái Nhà - Phẳng Tròn" better preserves the UI-label style.',
  },
  {
    source: 'coat markings',
    preferred: new Set(['hoa van bo long', 'hoa van long']),
    acceptable: new Set(['dau bo long', 'dau long']),
    rejectedLiteral: new Set(['dau ao']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 88,
    acceptableMaxScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Coat Markings" is a pet/CAS fur-marking label, so "Hoa Văn Bộ Lông" preserves the animal coat meaning.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right pet/CAS fur-marking meaning, but the English source is Title Case, so title-casing the Vietnamese UI label is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the animal coat/fur meaning, but "Hoa Văn Bộ Lông" is clearer for a pet/CAS markings label.',
    rejectedReasoning:
      'Terminology error: "Dấu Áo" reads as marks on clothing and loses the pet/CAS fur-marking meaning of "Coat Markings".',
  },
  {
    source: 'practical magic',
    preferred: new Set(['ma thuat thuc dung']),
    acceptable: new Set(['ma thuat huu ich']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 84,
    acceptableMaxScorePercent: 88,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Practical Magic" is a Realm of Magic school label, so "Ma Thuat Thuc Dung" preserves the gameplay category.',
    acceptableReasoning:
      'Terminology note: "Ma Thuat Huu Ich" is understandable, but "Ma Thuat Thuc Dung" better matches the Practical school label.',
  },
  {
    source: 'mischief magic',
    preferred: new Set(['ma thuat tinh quai']),
    acceptable: new Set(['ma thuat tinh nghich', 'ma thuat nghich ngom']),
    rejectedLiteral: new Set(['ma thuat tan ac']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 88,
    acceptableMaxScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Mischief Magic" is a playful Realm of Magic school label, so "Ma Thuat Tinh Quai" is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the playful mischief meaning, but "Ma Thuat Tinh Quai" is the preferred concise UI label.',
    rejectedReasoning:
      'Terminology error: "Ma Thuat Tan Ac" shifts Mischief Magic into evil/violent meaning instead of playful magical pranks.',
  },
  {
    source: 'untamed magic',
    preferred: new Set(['ma thuat hoang da', 'ma thuat bat kham']),
    rejectedLiteral: new Set(['ma thuat bi an']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Untamed Magic" is the uncontrolled Realm of Magic school label, so "Ma Thuat Hoang Da" or "Ma Thuat Bat Kham" preserves the meaning.',
    rejectedReasoning:
      'Terminology error: "Ma Thuat Bi An" means mysterious magic and loses the untamed/uncontrolled school meaning.',
  },
  {
    source: 'sugar skulls',
    preferred: new Set(['dau lau duong']),
    acceptable: new Set(['dau lau duong ngot', 'so duong']),
    rejectedLiteral: new Set(['keo so duong', 'hop so duong']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 82,
    acceptableMaxScorePercent: 88,
    rejectedMaxScorePercent: 55,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Sugar Skulls" in the Day of the Dead event should use "Dau Lau Duong", matching existing collection/reference wording.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the sugar-skull meaning, but "Dau Lau Duong" is the cleaner Sims UI label.',
    rejectedReasoning:
      'Terminology error: this wording adds a candy/box meaning and is less accurate than the established Day of the Dead item label "Dau Lau Duong".',
  },
  {
    source: 'plantsim challenge',
    preferred: new Set(['thu thach sim thuc vat']),
    acceptable: new Set(['thu thach sim cay', 'thu thach sim nguoi cay', 'thu thach plantsim']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 78,
    acceptableMaxScorePercent: 84,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "PlantSim Challenge" should follow approved memory as "Thu Thach Sim Thuc Vat".',
    acceptableReasoning:
      'Terminology note: this candidate is understandable, but approved memory uses "Thu Thach Sim Thuc Vat" for the PlantSim event.',
  },
  {
    source: 'magic beans',
    preferred: new Set(['dau than']),
    acceptable: new Set(['dau ma thuat', 'hat dau than', 'hat dau ma thuat']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 78,
    acceptableMaxScorePercent: 84,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: PlantSim Challenge "Magic Beans" should use the established Sims UI label "Dau Than".',
    acceptableReasoning:
      'Terminology note: this candidate keeps the item meaning, but approved memory uses the shorter event label "Dau Than".',
  },
];

function getPlantSimTerminologyAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!source || !candidate) return null;

  const mentionsPlantSim =
    /\bplantsims?\b/.test(source) ||
    source.includes('plantsim challenge') ||
    source.includes('magic plantsim stump');
  const mentionsPlantSimChallenge = source.includes('plantsim challenge');
  const mentionsMagicBeans = source.includes('magic beans');
  const mentionsMagicPlantSimStump = source.includes('magic plantsim stump');

  if (!mentionsPlantSim && !mentionsMagicBeans && !mentionsMagicPlantSimStump) {
    return null;
  }

  const missing: string[] = [];
  if (mentionsPlantSim && !candidate.includes('sim thuc vat')) {
    missing.push('Sim Thuc Vat');
  }
  if (mentionsPlantSimChallenge && !candidate.includes('thu thach sim thuc vat')) {
    missing.push('Thu Thach Sim Thuc Vat');
  }
  if (mentionsMagicBeans && !candidate.includes('dau than')) {
    missing.push('Dau Than');
  }
  if (mentionsMagicPlantSimStump && !candidate.includes('goc cay sim thuc vat than bi')) {
    missing.push('Goc Cay Sim Thuc Vat Than Bi');
  }

  if (missing.length === 0) {
    return {
      minScorePercent: isTitleCaseLikeText(englishText) && !isTitleCaseLikeText(vietnameseText) ? 94 : 98,
      reasoning:
        'Terminology preference: PlantSim event wording follows approved memory with "Sim Thuc Vat", "Dau Than", and "Goc Cay Sim Thuc Vat Than Bi".',
    };
  }

  return {
    maxScorePercent: 84,
    reasoning: `Terminology note: PlantSim event wording should follow approved memory; missing preferred term(s): ${missing.join(', ')}.`,
  };
}

function getDecorTerminologyAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!source || !candidate) return null;

  const issues: string[] = [];
  const mentionsCountryInspiredDecor =
    source.includes('country inspired') &&
    (source.includes('decor') || source.includes('home') || source.includes('rug') || source.includes('rugs'));
  const usesCountryAsNation = candidate.includes('cam hung tu dat nuoc') || candidate.includes('lay cam hung tu dat nuoc');
  if (mentionsCountryInspiredDecor && usesCountryAsNation) {
    issues.push(
      '"country-inspired" decor should read as rustic/countryside style, not a nation/country literal.'
    );
  }

  const mentionsSucculents = /\bsucculents?\b/.test(source);
  const hasSucculentPlantNoun =
    candidate.includes('cay mong nuoc') ||
    candidate.includes('sen da') ||
    candidate.includes('xuong rong') ||
    candidate.includes('cay xuong rong');
  const usesSucculentAsAdjective =
    candidate.includes('mong nuoc song dong') || (candidate.includes('mong nuoc') && !hasSucculentPlantNoun);
  if (mentionsSucculents && usesSucculentAsAdjective) {
    issues.push(
      '"succulents" should be localized as succulent plants, such as "cay mong nuoc" or "sen da", not the adjective "mong nuoc".'
    );
  }

  if (issues.length === 0) return null;

  return {
    maxScorePercent: 35,
    riskFlag: 'literal_mistranslation',
    reasoning: `Terminology error: ${issues.join(' ')}`,
  };
}

function withTitleCasePolicyAdjustment(
  policy: KnownTermTranslationPolicy,
  englishText: string,
  vietnameseText: string,
  base: KnownTermTranslationAdjustment,
  category: 'preferred' | 'acceptable'
): KnownTermTranslationAdjustment {
  if (!policy.preferTitleCaseWhenSourceTitleCase || !isTitleCaseLikeText(englishText)) {
    return base;
  }

  if (isTitleCaseLikeText(vietnameseText)) {
    return {
      ...base,
      reasoning: `${base.reasoning} Title Case aligns with the English source style.`,
    };
  }

  if (category === 'preferred') {
    return {
      ...base,
      minScorePercent: policy.preferredNonTitleCaseMinScorePercent ?? base.minScorePercent,
      maxScorePercent: policy.preferredNonTitleCaseMaxScorePercent ?? base.maxScorePercent,
      reasoning: policy.preferredNonTitleCaseReasoning ?? base.reasoning,
    };
  }

  return {
    ...base,
    reasoning: `${base.reasoning} Title Case would better preserve the English source style.`,
  };
}

function getKnownTermTranslationAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  const policy = KNOWN_TERM_TRANSLATION_POLICIES.find((item) => item.source === source);
  if (!policy || !candidate) return null;

  if (policy.preferred.has(candidate)) {
    return withTitleCasePolicyAdjustment(policy, englishText, vietnameseText, {
      minScorePercent: policy.preferredMinScorePercent,
      reasoning: policy.preferredReasoning,
    }, 'preferred');
  }
  if (policy.acceptable?.has(candidate)) {
    return withTitleCasePolicyAdjustment(policy, englishText, vietnameseText, {
      minScorePercent: policy.acceptableMinScorePercent,
      maxScorePercent: policy.acceptableMaxScorePercent,
      reasoning: policy.acceptableReasoning ?? 'Terminology note: this candidate is acceptable but not preferred.',
    }, 'acceptable');
  }
  if (policy.rejectedLiteral?.has(candidate)) {
    return {
      maxScorePercent: policy.rejectedMaxScorePercent,
      riskFlag: 'literal_mistranslation',
      reasoning: policy.rejectedReasoning ?? 'Terminology error: literal translation changes the intended meaning.',
    };
  }

  return null;
}

function getCommonVietnameseQualityAdjustment(
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!candidate) return null;

  if (/\bnhap nhau\b/.test(candidate)) {
    return {
      maxScorePercent: 35,
      riskFlag: 'literal_mistranslation',
      reasoning:
        'Vietnamese typo/terminology error: "nhập nhẩu" is not a valid localization form; use "nhập khẩu" only for imported goods, or "ngoại lai"/"kỳ lạ" for "Exotic" depending on context.',
    };
  }

  return null;
}

function getDeterministicTranslationAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const commonQualityAdjustment = getCommonVietnameseQualityAdjustment(vietnameseText);
  if (commonQualityAdjustment?.riskFlag) return commonQualityAdjustment;

  const plantSimAdjustment = getPlantSimTerminologyAdjustment(englishText, vietnameseText);
  if (plantSimAdjustment) return plantSimAdjustment;

  const decorAdjustment = getDecorTerminologyAdjustment(englishText, vietnameseText);
  if (decorAdjustment) return decorAdjustment;

  return getKnownTermTranslationAdjustment(englishText, vietnameseText);
}

function applyRubricFloor(
  rubric: CandidateEvaluationRubric,
  minScorePercent: number
): CandidateEvaluationRubric {
  const floor = clampPercent(minScorePercent);
  return {
    meaningAccuracy: Math.max(rubric.meaningAccuracy, floor),
    vietnameseNaturalness: Math.max(rubric.vietnameseNaturalness, floor),
    terminologyConsistency: Math.max(rubric.terminologyConsistency, floor),
    simsTone: Math.max(rubric.simsTone, floor),
    formatIntegrity: rubric.formatIntegrity,
    contextFit: Math.max(rubric.contextFit, floor),
  };
}

function composeKnownTermReasoning(
  reasoning: string,
  adjustment: KnownTermTranslationAdjustment | null
): string {
  if (!adjustment) return reasoning;
  return `${adjustment.reasoning} ${reasoning}`.trim();
}

function stripProtectedSyntax(value: string): string {
  return stripSimsProtectedSyntax(value);
}

function getWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(value)).match(/[a-z0-9]+/g) ?? [];
}

function getLanguageGuardWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(value).replace(/\|[A-Za-z0-9_.-]+/g, ' ')).match(/[a-z0-9]+/g) ?? [];
}

const LANGUAGE_GUARD_IGNORED_ENGLISH_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'onto',
  'that',
  'this',
  'these',
  'those',
  'your',
  'you',
  'are',
  'can',
  'will',
  'has',
  'have',
  'had',
  'its',
  'game',
  'games',
  'pack',
  'packs',
  'kit',
  'kits',
  'bundle',
  'content',
  'digital',
  'edition',
  'expansion',
  'stuff',
  'sims',
  'sim',
  'sims4',
  'simmer',
  'ea',
  'web',
  'pizza',
  'bar',
  'beta',
  'bull',
  'terrier',
  'legacy',
  'hip',
  'hop',
  'camera',
  'flash',
  'menu',
  'internet',
  'vip',
  'spa',
  'gym',
  'nocc',
  'simcity',
  'gsi',
  'moodlet',
]);

function getLanguageGuardIgnoredWords(glossaryMatches?: EvaluationGlossaryMatch[]): Set<string> {
  const ignored = new Set(LANGUAGE_GUARD_IGNORED_ENGLISH_WORDS);
  for (const entry of glossaryMatches ?? []) {
    if (!isSameAsSourceGlossaryTerm(entry)) continue;
    for (const word of getWords(entry.englishTerm)) {
      ignored.add(word);
    }
  }
  return ignored;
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

function sourceHasPreservableContextToken(sourceText: string, normalizedWord: string): boolean {
  if (!normalizedWord) return false;
  if (PROPER_NAME_COPY_BLOCKLIST.has(normalizedWord)) return false;
  if (PROPER_NAME_CONNECTOR_WORDS.has(normalizedWord)) return false;
  if (/^\d+$/.test(normalizedWord)) return true;
  if (/[0-9]/.test(normalizedWord)) return true;

  const sourceTokens = getLetterWords(sourceText);
  return sourceTokens.some((token) => {
    const tokenWords = normalizeKnownTermText(token).split(' ').filter(Boolean);
    if (!tokenWords.includes(normalizedWord)) return false;

    const asciiToken = token.replace(/[.'\u2019-]/g, '');
    if (/^[A-Z]{2,}$/.test(asciiToken)) return true;
    if (isLikelyProperNameWord(token)) return true;

    // Hyphenated/apostrophe stylizations such as Jack-O'-Meduso can contain
    // a preserved proper-name segment even when the whole token is translated.
    if (/[-'\u2019]/.test(token) && isWordInitialUppercase(token)) return true;

    // Unicode names and places, e.g. Aland/Åland-style wiki rows, should be
    // treated like preserved names when the translated text is otherwise Vietnamese.
    return isWordInitialUppercase(token) && normalizedWord.length > 2;
  });
}

function getPreservedContextIgnoredWords(sourceText: string, candidateText: string): Set<string> {
  if (!hasVietnameseSignal(candidateText)) return new Set();

  const candidateWords = new Set(getLanguageGuardWords(candidateText));
  const ignored = new Set<string>();
  for (const word of new Set(getLanguageGuardWords(sourceText))) {
    if (!candidateWords.has(word)) continue;
    if (sourceHasPreservableContextToken(sourceText, word)) {
      ignored.add(word);
    }
  }
  return ignored;
}

function getEnglishSourceOverlap(
  sourceText: string,
  candidateText: string,
  glossaryMatches?: EvaluationGlossaryMatch[]
): number {
  const ignoredWords = getLanguageGuardIgnoredWords(glossaryMatches);
  for (const word of getPreservedContextIgnoredWords(sourceText, candidateText)) {
    ignoredWords.add(word);
  }
  const sourceWords = [
    ...new Set(
      getLanguageGuardWords(sourceText).filter((word) => word.length > 2 && !ignoredWords.has(word) && !/^\d+$/.test(word))
    ),
  ];
  const candidateWords = new Set(
    getLanguageGuardWords(candidateText).filter((word) => word.length > 2 && !ignoredWords.has(word) && !/^\d+$/.test(word))
  );
  if (sourceWords.length === 0) return 0;
  const overlap = sourceWords.filter((word) => candidateWords.has(word)).length;
  return overlap / sourceWords.length;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceTermWithBoundaries(value: string, term: string): { text: string; changed: boolean } {
  const trimmedTerm = term.trim();
  if (!trimmedTerm) return { text: value, changed: false };

  const hasAlphaNumeric = /[\p{L}\p{N}]/u.test(trimmedTerm);
  const escaped = escapeRegExp(trimmedTerm);
  const pattern = hasAlphaNumeric
    ? new RegExp(`(^|[^\\p{L}\\p{N}_])(${escaped})(?=[^\\p{L}\\p{N}_]|$)`, 'giu')
    : new RegExp(escaped, 'gu');
  let changed = false;
  const text = value.replace(pattern, (...args: unknown[]) => {
    changed = true;
    if (!hasAlphaNumeric) return ' ';
    const prefix = typeof args[1] === 'string' ? args[1] : '';
    return `${prefix} `;
  });

  return { text, changed };
}

const GLOSSARY_PRESERVED_WRAPPER_WORDS = new Set(['from']);
const PROPER_NAME_CONNECTOR_WORDS = new Set([
  'al',
  'da',
  'de',
  'del',
  'di',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'of',
  'the',
  'van',
  'von',
]);
const PROPER_NAME_COPY_BLOCKLIST = new Set([
  'a',
  'about',
  'alien',
  'aliens',
  'all',
  'an',
  'and',
  'aqua',
  'base',
  'blue',
  'broom',
  'brooms',
  'boundaries',
  'break',
  'bull',
  'buried',
  'camper',
  'campers',
  'broken',
  'cat',
  'collection',
  'complete',
  'career',
  'clues',
  'cooking',
  'dating',
  'detective',
  'discourage',
  'divorce',
  'dog',
  'down',
  'earn',
  'eat',
  'engagement',
  'exclusivity',
  'family',
  'foe',
  'friend',
  'game',
  'gold',
  'gourmet',
  'happy',
  'helpful',
  'homestyle',
  'in',
  'information',
  'ingredients',
  'investigation',
  'inventions',
  'jealous',
  'learn',
  'learned',
  'life',
  'listen',
  'make',
  'marriage',
  'magical',
  'memory',
  'mentor',
  'microscope',
  'notes',
  'on',
  'open',
  'pack',
  'physical',
  'prints',
  'put',
  'relationship',
  'review',
  'romance',
  'romantic',
  'scientist',
  'serums',
  'rock',
  'rocks',
  'sad',
  'season',
  'seasons',
  'seashell',
  'seashells',
  'sim',
  'sims',
  'splicing',
  'source',
  'space',
  'terrier',
  'the',
  'this',
  'to',
  'treasure',
  'trigger',
  'wand',
  'wands',
  'white',
  'wheeee',
]);

function isSameAsSourceGlossaryTerm(entry: EvaluationGlossaryMatch): boolean {
  return normalizeComparableText(entry.englishTerm) === normalizeComparableText(entry.vietnameseTerm);
}

function isGlossaryPreservedSourceCopy(
  englishText: string,
  vietnameseText: string,
  glossaryMatches: EvaluationGlossaryMatch[] | undefined
): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;

  const sameAsSourceTerms = (glossaryMatches ?? [])
    .filter(isSameAsSourceGlossaryTerm)
    .sort((left, right) => right.englishTerm.length - left.englishTerm.length);
  if (sameAsSourceTerms.length === 0) return false;

  let remaining = stripProtectedSyntax(englishText)
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ');
  let removedGlossaryTerm = false;

  for (const entry of sameAsSourceTerms) {
    const replaced = replaceTermWithBoundaries(remaining, entry.englishTerm);
    remaining = replaced.text;
    removedGlossaryTerm = removedGlossaryTerm || replaced.changed;
  }

  if (!removedGlossaryTerm) return false;

  const remainingWords = stripVietnameseMarks(remaining).match(/[a-z]+/g) ?? [];
  return remainingWords.every((word) => GLOSSARY_PRESERVED_WRAPPER_WORDS.has(word));
}

function getEnglishLikeWords(value: string): string[] {
  return value.match(/[A-Za-z][A-Za-z'\u2019.-]*/g) ?? [];
}

function isLikelyProperNameWord(value: string): boolean {
  const normalized = value.replace(/[.'\u2019]/g, '');
  return (
    /^[A-Z][a-z]+(?:-[A-Z][a-z]+)?$/.test(normalized) ||
    /^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(normalized) ||
    /^Mc[A-Z][a-z]+$/.test(normalized) ||
    /^[A-Z]{2,}$/.test(normalized)
  );
}

function isLikelyPreservedProperNameSourceCopy(englishText: string, vietnameseText: string): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;

  const decoded = decodeSimsText(englishText).trim();
  if (!decoded || decoded.length > 48) return false;
  if (/[{}<>\[\]"!?;:\u00a7\d()]|\\r\\n|\\n|\\r|\r\n|\n|\r/.test(decoded)) return false;

  const words = getEnglishLikeWords(decoded);
  if (words.length === 0 || words.length > 4) return false;
  const decodedNameText = decoded.replace(/\s*&\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (words.join(' ').length !== decodedNameText.length) return false;

  let properWordCount = 0;
  for (const word of words) {
    const normalizedWord = stripVietnameseMarks(word).replace(/[^a-z]/g, '');
    if (!normalizedWord) return false;
    if (PROPER_NAME_COPY_BLOCKLIST.has(normalizedWord)) return false;

    if (PROPER_NAME_CONNECTOR_WORDS.has(normalizedWord)) continue;
    if (!isLikelyProperNameWord(word)) return false;
    properWordCount += 1;
  }

  return properWordCount > 0;
}

function isEditorPlaceholderExpansion(englishText: string, vietnameseText: string): boolean {
  const decodedSource = decodeSimsText(englishText);
  if (!/\b[A-Z][a-z]+\s+to\s+change\s+this\b/.test(decodedSource)) return false;

  const sourceWordCount = getLetterWords(decodedSource).length;
  const candidateWordCount = getLetterWords(vietnameseText).length;
  if (candidateWordCount <= Math.max(16, sourceWordCount * 2)) return false;

  const comparableCandidate = normalizeComparableText(vietnameseText);
  const keepsEditorNote =
    /\bjill\b/.test(comparableCandidate) &&
    /\b(?:chinh|sua|doi|thay doi|change|edit)\b/.test(comparableCandidate);
  return !keepsEditorNote;
}

function isProtectedSyntaxOnlySourceCopy(
  englishText: string,
  vietnameseText: string,
  protectedSyntax: ReturnType<typeof compareProtectedSyntax>
): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;
  if (!protectedSyntax.matches || !structuralSeparatorsMatch(englishText, vietnameseText)) return false;
  if (protectedSyntax.source.length === 0) return false;
  return getWords(englishText).length === 0 && getWords(vietnameseText).length === 0;
}

function isPreservedNeutralUiSymbolSourceCopy(englishText: string, vietnameseText: string): boolean {
  const source = englishText.trim();
  const candidate = vietnameseText.trim();
  if (!source || source !== candidate || source.length > 12) return false;
  if (/[A-Za-z0-9]/.test(source)) return false;
  if (getLetterWords(source).length > 0) return false;
  return /^[\p{P}\p{S}\s]+$/u.test(source);
}

function isPreservedNumericOrSymbolLiteralSourceCopy(englishText: string, vietnameseText: string): boolean {
  const source = englishText.trim();
  const candidate = vietnameseText.trim();
  if (!source || source !== candidate || source.length > 32) return false;
  if (getLetterWords(source).length > 0) return false;
  return /^[\p{N}\p{P}\p{S}\s]+$/u.test(source);
}

const GROUNDING_PHRASE_WRAPPER_WORDS = new Set([
  'co',
  'cua',
  'la',
  'mot',
  'phan',
  'tu',
  'trong',
  'xem',
]);

function getGroundingWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(normalizeGroundingPhrase(value))).match(/[a-z0-9]+/g) ?? [];
}

function countOrderedGroundingWordMatches(phraseWords: string[], targetWords: string[]): number {
  let targetIndex = 0;
  let matches = 0;
  for (const phraseWord of phraseWords) {
    while (targetIndex < targetWords.length && targetWords[targetIndex] !== phraseWord) {
      targetIndex += 1;
    }
    if (targetIndex >= targetWords.length) continue;
    matches += 1;
    targetIndex += 1;
  }
  return matches;
}

function isFuzzilyGroundedPhrase(phrase: string, texts: string[]): boolean {
  const phraseWords = getGroundingWords(phrase);
  if (phraseWords.length < 2) return false;

  const requiredMatches =
    phraseWords.length <= 4 ? phraseWords.length :
    phraseWords.length <= 7 ? phraseWords.length - 1 :
    Math.ceil(phraseWords.length * 0.8);

  return texts.some((text) => {
    const targetWords = getGroundingWords(text);
    if (targetWords.length === 0) return false;
    if (!targetWords.includes(phraseWords[0]) || !targetWords.includes(phraseWords[phraseWords.length - 1])) {
      return false;
    }
    return countOrderedGroundingWordMatches(phraseWords, targetWords) >= requiredMatches;
  });
}

function isQuotedAlternativePhrase(reasoning: string, quoteIndex: number): boolean {
  const before = reasoning.slice(Math.max(0, quoteIndex - 16), quoteIndex).toLocaleLowerCase('en-US');
  return /(?:\bor|\/)\s*$/.test(before);
}

function collectReasoningGroundingWarnings(
  candidateText: string,
  reasoning: string,
  referenceTexts: string[] = []
): string[] {
  const hallucinations: string[] = [];
  const candidateComparable = normalizeComparableText(candidateText);
  const candidateGroundingComparable = normalizeComparableText(normalizeGroundingPhrase(candidateText));
  const referenceComparables = referenceTexts.map(normalizeComparableText).filter(Boolean);
  const referenceGroundingComparables = referenceTexts
    .map((text) => normalizeComparableText(normalizeGroundingPhrase(text)))
    .filter(Boolean);
  const isCandidateWrappedByPhrase = (comparable: string) => {
    if (!candidateComparable || candidateComparable.length < 8) return false;
    if (!comparable.includes(candidateComparable)) return false;
    const remaining = stripVietnameseMarks(comparable.replace(candidateComparable, ' ')).match(/[a-z0-9]+/g) ?? [];
    return remaining.length <= 3 && remaining.every((word) => GROUNDING_PHRASE_WRAPPER_WORDS.has(word));
  };
  const isGrounded = (phrase: string) => {
    const comparable = normalizeComparableText(phrase);
    return (
      candidateComparable.includes(comparable) ||
      candidateGroundingComparable.includes(comparable) ||
      isCandidateWrappedByPhrase(comparable) ||
      isFuzzilyGroundedPhrase(phrase, [candidateText, ...referenceTexts]) ||
      referenceComparables.some((text) => text.includes(comparable) || comparable.includes(text)) ||
      referenceGroundingComparables.some((text) => text.includes(comparable) || comparable.includes(text))
    );
  };

  const quotedPatterns = [
    /['\u2018\u2019]([^'\u2018\u2019]{3,})['\u2018\u2019]/g,
    /["\u201C\u201D]([^"\u201C\u201D]{3,})["\u201C\u201D]/g,
  ];

  for (const pattern of quotedPatterns) {
    for (const match of reasoning.matchAll(pattern)) {
      const phrase = normalizeGroundingPhrase(match[1]);
      if (!isGroundingPhraseCheckable(phrase)) continue;
      if (typeof match.index === 'number' && isQuotedAlternativePhrase(reasoning, match.index)) continue;
      if (!isGrounded(phrase)) {
        hallucinations.push(phrase);
      }
    }
  }

  const translatePattern = /translat(?:ing|ed|es?)\s+['"]?[\w\s]+['"]?\s+(?:to|as|into)\s+['"]?([^'".,;!?]{3,})['"]?/gi;
  for (const match of reasoning.matchAll(translatePattern)) {
    const phrase = normalizeGroundingPhrase(match[1]);
    if (!isGroundingPhraseCheckable(phrase)) continue;
    if (!isGrounded(phrase) && !hallucinations.includes(phrase)) {
      hallucinations.push(phrase);
    }
  }

  return hallucinations;
}

function normalizeGroundingPhrase(phrase: string): string {
  return decodeSimsText(phrase)
    .replace(/^\s*(?:VI|VN|Vietnamese|Candidate|Option)\s*[:：]\s*/i, '')
    .replace(/(?:\.{3,}|\u2026)+/g, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'\u2018\u2019\u201C\u201D,;:.!?-]+|[\s"'\u2018\u2019\u201C\u201D,;:.!?-]+$/g, '')
    .trim();
}

function getVietnameseSignalRatio(value: string): number {
  const words = getLetterWords(value);
  if (words.length === 0) return 0;
  const vietnameseLikeCount = words.filter((word) => {
    const decoded = decodeSimsText(word);
    const hasMarks = /[\u0300-\u036f]/.test(decoded.normalize('NFD')) || /[\u0110\u0111]/.test(decoded);
    return hasMarks || VIETNAMESE_COMMON_WORDS.has(normalizeKnownTermText(decoded));
  }).length;
  return vietnameseLikeCount / words.length;
}

function isGroundingPhraseCheckable(phrase: string): boolean {
  if (phrase.length < 3 || phrase.length > 160) return false;
  if (/[\r\n]/.test(phrase)) return false;
  if (/=>|->|\u2192/.test(phrase)) return false;
  if (/[\[\]]/.test(phrase)) return false;
  if (/\b[XY]\b/.test(phrase)) return false;
  if (/\bquá\s+để\b/i.test(phrase)) return false;
  const words = getLetterWords(phrase);
  if (words.length > 24) return false;
  if (!hasVietnameseSignal(phrase)) return false;
  return getVietnameseSignalRatio(phrase) >= 0.35;
}

export function validateReasoningGroundingWithMetadata(
  candidateText: string,
  reasoning: string,
  options: { referenceTexts?: string[] } = {}
): { reasoning: string; groundingWarnings: string[] } {
  const groundingWarnings = collectReasoningGroundingWarnings(candidateText, reasoning, options.referenceTexts);
  if (groundingWarnings.length > 0) {
    console.warn(
      `[Evaluation] Reasoning grounding issue: LLM referenced text not in candidate: "${groundingWarnings.join('", "')}"`
    );
  }
  const groundedReasoning =
    groundingWarnings.length > 0
      ? `${reasoning} [Grounding warning: reasoning references text not found in candidate: "${groundingWarnings.join('", "')}"]`
      : validateReasoningGrounding(candidateText, reasoning, options.referenceTexts);
  return {
    reasoning: groundedReasoning,
    groundingWarnings,
  };
}

/**
 * Post-validates LLM reasoning against the actual candidate text.
 * If the reasoning references Vietnamese phrases that don't exist in the candidate,
 * appends a warning suffix. Returns the (possibly amended) reasoning string.
 */
function validateReasoningGrounding(
  candidateText: string,
  reasoning: string,
  referenceTexts: string[] = []
): string {
  const hallucinations = collectReasoningGroundingWarnings(candidateText, reasoning, referenceTexts);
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
  if (flags.includes('literal_mistranslation')) return 'Candidate uses a literal translation that changes the intended meaning.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, separators, or line breaks.';
  if (flags.includes('grounding_hallucination')) return 'Evaluator reasoning cites translated text that is not present in the candidate.';
  if (flags.includes('close_tie')) return 'Multiple high-scoring options are too close; manual review is required.';
  return null;
}

export function inspectTranslationCandidate(
  englishText: string,
  vietnameseText: string,
  options: EvaluationSafetyOptions = {}
): EvaluationSafetyCheck {
  const source = normalizeComparableText(englishText);
  const candidate = normalizeComparableText(vietnameseText);
  const riskFlags: EvaluationRiskFlag[] = [];
  const knownTermAdjustment = getDeterministicTranslationAdjustment(englishText, vietnameseText);

  const protectedSyntax = compareProtectedSyntax(englishText, vietnameseText);
  const sourceTags = protectedSyntax.tags.source;
  const candidateTags = protectedSyntax.tags.candidate;
  const sourceTokens = protectedSyntax.tokens.source;
  const candidateTokens = protectedSyntax.tokens.candidate;
  const formatStatus: EvaluationFormatStatus =
    protectedSyntax.matches && structuralSeparatorsMatch(englishText, vietnameseText) ? 'pass' : 'mismatch';
  let languageStatus: EvaluationLanguageStatus = 'unknown';
  let deterministicPassReason: string | null = null;

  if (!candidate) riskFlags.push('empty_translation');
  if (formatStatus === 'mismatch') riskFlags.push('format_mismatch');
  if (candidate && source && candidate === source) {
    if (isGlossaryPreservedSourceCopy(englishText, vietnameseText, options.glossaryMatches)) {
      languageStatus = 'vietnamese';
      deterministicPassReason =
        'Candidate preserves locked same-as-source glossary terms and only neutral syntax remains.';
    } else if (isProtectedSyntaxOnlySourceCopy(englishText, vietnameseText, protectedSyntax)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a non-translatable protected syntax string exactly.';
    } else if (isPreservedNeutralUiSymbolSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a neutral UI symbol exactly.';
    } else if (isPreservedNumericOrSymbolLiteralSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a non-translatable numeric or symbol literal exactly.';
    } else if (isLikelyPreservedProperNameSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a likely proper name that should remain unchanged.';
    } else {
      riskFlags.push('source_copy');
      languageStatus = 'source_copy';
    }
  } else if (candidate) {
    const englishOverlap = getEnglishSourceOverlap(englishText, vietnameseText, options.glossaryMatches);
    if (englishOverlap >= 0.65) {
      riskFlags.push('english_dominant');
      languageStatus = 'english';
    } else if (englishOverlap >= 0.3) {
      riskFlags.push('mixed_language');
      languageStatus = 'mixed';
    } else if (hasVietnameseSignal(vietnameseText)) {
      languageStatus = 'vietnamese';
    }
  }
  if (knownTermAdjustment?.riskFlag && !riskFlags.includes(knownTermAdjustment.riskFlag)) {
    riskFlags.push(knownTermAdjustment.riskFlag);
  }
  if (isEditorPlaceholderExpansion(englishText, vietnameseText) && !riskFlags.includes('grounding_hallucination')) {
    riskFlags.push('grounding_hallucination');
  }

  let maxScorePercent = 100;
  if (riskFlags.includes('empty_translation')) maxScorePercent = Math.min(maxScorePercent, 0);
  if (riskFlags.includes('source_copy')) maxScorePercent = Math.min(maxScorePercent, 20);
  if (riskFlags.includes('english_dominant')) maxScorePercent = Math.min(maxScorePercent, 30);
  if (riskFlags.includes('mixed_language')) maxScorePercent = Math.min(maxScorePercent, 60);
  if (riskFlags.includes('literal_mistranslation')) maxScorePercent = Math.min(maxScorePercent, 35);
  if (riskFlags.includes('format_mismatch')) maxScorePercent = Math.min(maxScorePercent, 50);
  if (knownTermAdjustment?.maxScorePercent !== undefined) {
    maxScorePercent = Math.min(maxScorePercent, knownTermAdjustment.maxScorePercent);
  }

  return {
    riskFlags,
    languageStatus,
    formatStatus,
    maxScorePercent,
    autoApproveBlockedReason: buildBlockedReason(riskFlags),
    deterministicPassReason,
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

export function getEvaluationQualityVerdict(scorePercent: number): EvaluationQualityVerdict {
  const score = clampPercent(scorePercent);
  if (score >= 90) return 'excellent';
  if (score >= 75) return 'usable';
  if (score >= 50) return 'weak';
  return 'bad';
}

function composeReasoning(reasoning: string, safety: EvaluationSafetyCheck): string {
  if (safety.riskFlags.length === 0) return reasoning;
  const blocker = safety.autoApproveBlockedReason ?? 'Manual review is required.';
  return `${blocker} ${reasoning}`.trim();
}

export function finalizeCandidateEvaluation(
  englishText: string,
  vietnameseText: string,
  draft: LlmEvaluationDraft,
  options: EvaluationSafetyOptions = {}
): SingleTranslationEvaluationResult {
  const safety = inspectTranslationCandidate(englishText, vietnameseText, options);
  const groundingWarnings = [...new Set(options.groundingWarnings ?? [])];
  const riskFlags = [...safety.riskFlags];
  if (groundingWarnings.length > 0 && !riskFlags.includes('grounding_hallucination')) {
    riskFlags.push('grounding_hallucination');
  }
  const finalSafety: EvaluationSafetyCheck = {
    ...safety,
    riskFlags,
    autoApproveBlockedReason: buildBlockedReason(riskFlags),
  };
  const rawScorePercent = draft.score > 10 ? draft.score : draft.score * 10;
  const llmScorePercent = clampPercent(rawScorePercent);
  const knownTermAdjustment = getDeterministicTranslationAdjustment(englishText, vietnameseText);
  const semanticScoreFloor =
    riskFlags.length === 0 && knownTermAdjustment?.minScorePercent !== undefined
      ? knownTermAdjustment.minScorePercent
      : null;
  const adjustedLlmScorePercent =
    semanticScoreFloor === null ? llmScorePercent : Math.max(llmScorePercent, semanticScoreFloor);
  const rubric = normalizeRubric(draft.rubric, adjustedLlmScorePercent);
  const adjustedRubric =
    semanticScoreFloor === null ? rubric : applyRubricFloor(rubric, semanticScoreFloor);
  const rubricScorePercent = weightedRubricScore(adjustedRubric);
  const scorePercent = clampPercent(
    Math.min(adjustedLlmScorePercent, rubricScorePercent, safety.maxScorePercent)
  );
  const autoApproveBlockedReason = buildBlockedReason(riskFlags);
  const autoApproveEligible =
    scorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    safety.formatStatus === 'pass' &&
    riskFlags.length === 0;

  return {
    score: scorePercentToScore(scorePercent),
    scorePercent,
    absoluteScore: scorePercent,
    qualityVerdict: getEvaluationQualityVerdict(scorePercent),
    reasoning: composeReasoning(composeKnownTermReasoning(draft.reasoning, knownTermAdjustment), finalSafety),
    rubric: adjustedRubric,
    riskFlags,
    groundingWarnings,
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
  if (safety.deterministicPassReason && safety.riskFlags.length === 0 && safety.formatStatus === 'pass') return true;
  if (safety.riskFlags.includes('empty_translation')) return true;
  if (safety.riskFlags.includes('source_copy')) return true;
  if (safety.riskFlags.includes('english_dominant')) return true;
  if (safety.riskFlags.includes('literal_mistranslation')) return true;
  return safety.riskFlags.includes('format_mismatch') && safety.maxScorePercent <= 20;
}

function buildDeterministicWorkspaceDraft(safety: EvaluationSafetyCheck): LlmEvaluationDraft {
  if (safety.deterministicPassReason && safety.riskFlags.length === 0 && safety.formatStatus === 'pass') {
    return {
      score: 98,
      rubric: {
        meaningAccuracy: 100,
        vietnameseNaturalness: 96,
        terminologyConsistency: 100,
        simsTone: 95,
        formatIntegrity: 100,
        contextFit: 98,
      },
      reasoning: safety.deterministicPassReason,
    };
  }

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

function shouldUseForceApprovalSafetyFallback(safety: EvaluationSafetyCheck): boolean {
  return safety.riskFlags.length === 0 && safety.languageStatus === 'vietnamese' && safety.formatStatus === 'pass';
}

function buildForceApprovalSafetyFallbackWorkspaceDraft(optionKey: string): LlmEvaluationDraft {
  const score = WORKSPACE_FORCE_SAFE_FALLBACK_SCORE_PERCENT;
  return {
    score,
    rubric: {
      meaningAccuracy: score,
      vietnameseNaturalness: score,
      terminologyConsistency: score,
      simsTone: score,
      formatIntegrity: 100,
      contextFit: score,
    },
    reasoning:
      `Workspace option ${optionKey} passed deterministic language and format guards. ` +
      'The LLM evaluator was skipped under explicit force-approve latency mode, so this remains below strict auto-approve threshold.',
  };
}

function buildMissingLlmWorkspaceDraft(optionKey: string): LlmEvaluationDraft {
  return {
    scoreStatus: 'not_scored',
    score: 1,
    rubric: normalizeRubric(null, 1),
    reasoning: `LLM did not return a score for workspace option ${optionKey}. Manual re-evaluation is required.`,
  };
}

function buildDeferredWorkspaceDraft(optionKey: string, evaluationMode: EvaluationMode): LlmEvaluationDraft {
  const modeReason = evaluationMode === 'quality'
    ? 'the quality-first evaluator had already selected the strongest LLM-scored options'
    : 'the long-source evaluation latency budget was reached';
  return {
    scoreStatus: 'not_scored',
    score: 1,
    rubric: normalizeRubric(null, 1),
    reasoning:
      `Workspace option ${optionKey} was not sent to the LLM because ${modeReason}. ` +
      'Manual re-evaluation is required.',
  };
}

function buildManualReviewDeferredWorkspaceDraft(optionKey: string, reason: string): LlmEvaluationDraft {
  return {
    scoreStatus: 'not_scored',
    score: 1,
    rubric: normalizeRubric(null, 1),
    reasoning:
      `Workspace option ${optionKey} was not sent to the LLM because ${reason}. ` +
      'Manual re-evaluation is required.',
  };
}

function categorizeNotScoredReason(reason: string | null | undefined): CandidateScore['notScoredReasonCategory'] | undefined {
  if (!reason) return undefined;
  const normalized = reason.toLowerCase();
  if (normalized.includes('row_timeout') || normalized.includes('row deadline') || normalized.includes('deadline')) {
    return 'row_timeout';
  }
  if (normalized.includes('did not receive done or success') || normalized.includes('stream')) {
    return 'llm_stream_error';
  }
  if (normalized.includes('parse') || normalized.includes('json') || normalized.includes('unparseable')) {
    return 'parse_error';
  }
  if (normalized.includes('timed out') || normalized.includes('timeout')) {
    return 'llm_timeout';
  }
  return undefined;
}

function getWorkspaceOptionLlmPriority(
  option: Pick<WorkspaceOptionDto, 'sourceLabel' | 'kind'>,
  safety: EvaluationSafetyCheck | undefined
): number {
  if (!safety) return 0;
  const languageScore =
    safety.languageStatus === 'vietnamese'
      ? 80
      : safety.languageStatus === 'mixed'
        ? 25
        : safety.languageStatus === 'unknown'
          ? 0
          : -100;
  const formatScore =
    safety.formatStatus === 'pass'
      ? 45
      : -45;
  const riskScore = safety.riskFlags.length === 0
    ? 30
    : -25 * safety.riskFlags.length;
  const sourceLabel = option.sourceLabel.toLowerCase();
  const sourceScore =
    option.kind === 'history' || sourceLabel.includes('upload') || sourceLabel.includes('manual')
      ? 12
      : sourceLabel.includes('ai')
        ? 6
        : 0;
  return languageScore + formatScore + riskScore + sourceScore;
}

export function isCompactEvaluationSource(englishText: string, contextPack?: Pick<AiContextPack, 'glossaryMatches'>): boolean {
  void contextPack;
  const profile = getRagContextProfile(englishText);
  if (profile === 'compact_label' || profile === 'long_marketing_or_tagged') return true;
  return decodeSimsText(englishText).trim().length >= EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH;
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

function takeReferenceLines(value: string, referencePrefix: string, maxReferences: number): string {
  if (value === 'None') return value;
  const lines = value.split('\n');
  let referenceCount = 0;
  const selected: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith(referencePrefix)) {
      referenceCount += 1;
      if (referenceCount > maxReferences) {
        continue;
      }
    }
    selected.push(line);
  }

  return selected.join('\n').trim() || 'None';
}

function applyCharacterBudget(value: string, maxChars: number, reason = 'evaluation prompt budget'): string {
  if (value === 'None' || value.length <= maxChars) return value;
  const clipped = value.slice(0, Math.max(0, maxChars - 80)).replace(/\s+\S*$/, '').trim();
  return `${clipped}\n[context clipped for ${reason}]`;
}

export function compactContextPackForEvaluation(
  contextPack: AiContextPack,
  englishText: string,
  evaluationMode: EvaluationMode = 'latency'
): AiContextPack {
  if (!isCompactEvaluationSource(englishText, contextPack)) {
    return contextPack;
  }

  const profile = getRagContextProfile(englishText);
  const sourceLength = decodeSimsText(englishText).trim().length;
  const isLongSource =
    profile === 'long_marketing_or_tagged' ||
    sourceLength >= EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH;
  const qualityMode = evaluationMode === 'quality' || evaluationMode === 'deep';
  const veryLongSource = sourceLength >= Number(env.EVALUATION_LONG_ROW_MIN_LENGTH ?? 700);
  const qualityVeryLongSource = sourceLength >= Number(env.EVALUATION_QUALITY_LONG_ROW_MIN_LENGTH ?? 2_500);
  const budgetReason = evaluationMode === 'deep'
    ? 'deep evaluation prompt budget'
    : qualityMode
      ? 'quality evaluation prompt budget'
      : 'evaluation latency budget';
  const approvedMemory = applyCharacterBudget(
    takeNumberedBlocks(contextPack.approvedMemory, 2),
    qualityMode ? (qualityVeryLongSource ? 1_400 : 1_800) : (veryLongSource ? 900 : 1_400),
    budgetReason
  );
  const crossLocaleExactReferences = isLongSource
    ? applyCharacterBudget(
        takeReferenceLines(contextPack.crossLocaleExactReferences, '[cross-locale-', 3),
        qualityMode ? (qualityVeryLongSource ? 1_000 : 1_200) : (veryLongSource ? 700 : 1_000),
        budgetReason
      )
    : contextPack.crossLocaleExactReferences;
  const dictionaryContext = applyCharacterBudget(
    takeDictionaryReferences(contextPack.dictionaryContext, 3),
    qualityMode ? (qualityVeryLongSource ? 1_000 : 1_200) : (veryLongSource ? 700 : 1_000),
    budgetReason
  );
  const gameKnowledgeContext = 'None';
  const candidateMemory = isLongSource && (!qualityMode || qualityVeryLongSource) ? 'None' : contextPack.candidateMemory;
  const contextText = [
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    candidateMemory,
  ]
    .filter((value) => value !== 'None')
    .join('\n\n') || 'None';

  return {
    ...contextPack,
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    candidateMemory,
    vectorDictionaryReferences: contextPack.vectorDictionaryReferences.slice(0, 3),
    gameKnowledgeContext,
    gameKnowledgeMatches: [],
    contextText,
  };
}

export function getEvaluationPromptMode(
  englishText: string,
  contextPack?: Pick<AiContextPack, 'glossaryMatches'>
): 'compact' | 'long_compact' | 'full' {
  if (!isCompactEvaluationSource(englishText, contextPack)) return 'full';
  const profile = getRagContextProfile(englishText);
  return profile === 'compact_label' ? 'compact' : 'long_compact';
}

function getRemainingRowDeadlineMs(rowDeadlineAtMs?: number): number | null {
  if (!rowDeadlineAtMs || !Number.isFinite(rowDeadlineAtMs)) return null;
  return Math.max(0, Math.floor(rowDeadlineAtMs - Date.now()));
}

function getRowDeadlineFallbackReason(rowDeadlineAtMs?: number, minimumRemainingMs = 5_000): string | null {
  const remainingMs = getRemainingRowDeadlineMs(rowDeadlineAtMs);
  if (remainingMs === null || remainingMs > minimumRemainingMs) return null;
  return `row_timeout: ${remainingMs}ms remaining in the per-row evaluation budget`;
}

function capAttemptTimeoutForRowDeadline(
  requestedTimeoutMs: number,
  rowDeadlineAtMs?: number
): number | null {
  const remainingMs = getRemainingRowDeadlineMs(rowDeadlineAtMs);
  if (remainingMs === null) return requestedTimeoutMs;
  const reserveMs = 1_500;
  if (remainingMs <= reserveMs + 1_000) return null;
  return Math.max(1_000, Math.min(requestedTimeoutMs, remainingMs - reserveMs));
}

function shouldUseManualReviewOnlyContext(reason: string | null, rowDeadlineAtMs?: number): boolean {
  if (!reason) return false;
  return Boolean(rowDeadlineAtMs) || reason.includes('long_source_manual_review');
}

function buildManualReviewOnlyContextPack(
  translation: TranslationForEvaluation,
  reason: string,
  contextBuildMs: number
): AiContextPack {
  const contextProfile = getRagContextProfile(translation.englishText);
  const operationalWarnings = ['row_timeout', reason, 'context_skipped_for_manual_review'];
  const latencyBreakdown = {
    glossaryMs: 0,
    approvedMemoryMs: 0,
    exactReferenceMs: 0,
    dictionaryVectorMs: 0,
    gameKnowledgeMs: 0,
    rerankMs: 0,
    totalMs: contextBuildMs,
    contextBuildMs,
  };
  const retrievalPlan = {
    contextProfile,
    reason: 'Evaluation requested manual-review fallback before heavy RAG context build.',
    dictionaryLimit: 0,
    selectedEvidenceLimit: 0,
    skippedOptionalSources: ['approved_memory', 'dictionary_vector_lexical', 'game_knowledge', 'cross_encoder_rerank'],
    routingReasons: ['row_timeout_manual_review_context_skip'],
  };
  const retrievalTrace = {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    queryHash: `manual-review:${translation.id ?? translation.instanceId}`,
    modelName: getConfiguredEvaluationChatModelName(),
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    latencyMs: contextBuildMs,
    evidence: [],
    selectedEvidence: [],
    evidenceWarnings: ['row_timeout_context_skipped'],
    qualityWarnings: [],
    operationalWarnings,
    timedOutSources: [],
    contextCompleteness: 'degraded_review_required',
    contextProfile,
    retrievalPlan,
    latencyBreakdown,
    skippedOptionalSources: retrievalPlan.skippedOptionalSources,
    cacheHits: [],
    sourceCacheStats: {},
    rerank: {
      requested: false,
      used: false,
      reason: 'Skipped because row timeout/manual-review fallback was selected before RAG rerank.',
      selectedIds: [],
      warning: null,
      latencyMs: 0,
    },
    glossaryMatches: [],
    approvedMemoryMatches: [],
    exactDictionaryReferences: [],
    vectorDictionaryReferences: [],
  } satisfies AiContextPack['retrievalTrace'];

  return {
    sourceMeta: [
      `translationId: ${translation.id ?? 'unknown'}`,
      `instanceId: ${translation.instanceId}`,
      `pack: ${translation.dlcTag || translation.sourceScopeKey || 'unknown'}`,
    ].join('\n'),
    formatRules: 'Preserve protected syntax exactly. Full RAG context was skipped because this row exceeded the evaluation budget.',
    glossaryText: 'None',
    approvedMemory: 'None',
    crossLocaleExactReferences: 'None',
    dictionaryContext: 'None',
    qualityHintsText: 'Manual review required because evaluation context was skipped for latency.',
    candidateMemory: 'None',
    pronounContext: 'None',
    gameKnowledgeContext: 'None',
    contextText: 'Manual-review fallback context only.',
    approvedMemoryMatches: [],
    exactDictionaryReferences: [],
    vectorDictionaryReferences: [],
    gameKnowledgeMatches: [],
    retrievalTrace,
    selectedEvidence: [],
    evidenceWarnings: retrievalTrace.evidenceWarnings,
    qualityWarnings: [],
    operationalWarnings,
    timedOutSources: [],
    contextCompleteness: 'degraded_review_required',
    contextProfile,
    retrievalPlan,
    latencyBreakdown,
    skippedOptionalSources: retrievalPlan.skippedOptionalSources,
    cacheHits: [],
    sourceCacheStats: {},
    qualityHints: [],
    glossaryMatches: [],
    rerankUsed: false,
  };
}

function toCandidateScore(input: {
  id: string;
  text: string;
  finalized: SingleTranslationEvaluationResult;
  rank?: number;
  metadata?: ReturnType<typeof buildEvaluationMetadata>;
  scoreStatus?: CandidateScore['scoreStatus'];
}): CandidateScore {
  const scoreStatus = input.scoreStatus ?? 'scored';
  return {
    id: input.id,
    text: input.text,
    scoreStatus,
    score: input.finalized.score,
    scorePercent: input.finalized.scorePercent,
    absoluteScore: input.finalized.absoluteScore,
    relativeRank: input.rank ?? 0,
    qualityVerdict: input.finalized.qualityVerdict,
    reasoning: input.finalized.reasoning,
    rank: input.rank ?? 0,
    rubric: input.finalized.rubric,
    riskFlags: input.finalized.riskFlags,
    groundingWarnings: input.finalized.groundingWarnings ?? [],
    languageStatus: input.finalized.languageStatus,
    formatStatus: input.finalized.formatStatus,
    autoApproveEligible: scoreStatus === 'not_scored' ? false : input.finalized.autoApproveEligible,
    autoApproveBlockedReason:
      scoreStatus === 'not_scored'
        ? 'The evaluator did not return a usable score; retry evaluation before approval.'
        : input.finalized.autoApproveBlockedReason,
    ...input.metadata,
  };
}

function getCandidateScorePercent(candidate: CandidateScore): number {
  if (candidate.scoreStatus === 'not_scored') return 0;
  return clampPercent(candidate.absoluteScore ?? candidate.scorePercent ?? candidate.score * 10);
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
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>,
  sourceText: string
): TCandidate {
  if (!candidate.autoApproveEligible) return candidate;
  const longSourceReviewThreshold = env.EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH;
  if ((candidate.evaluationMode ?? 'quality') === 'quality' && sourceText.trim().length >= longSourceReviewThreshold) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: `Long source text (${sourceText.trim().length} chars) requires manual review before auto-approve.`,
      reasoning: `Long source text requires manual review before auto-approve. ${candidate.reasoning}`.trim(),
    };
  }
  if (candidate.qualityFallbackReason) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Quality-first evaluation fell back to manual review before auto-approve.',
      reasoning: `Quality-first evaluation fell back to manual review: ${candidate.qualityFallbackReason}. ${candidate.reasoning}`.trim(),
    };
  }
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
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>,
  sourceText: string
): SingleTranslationEvaluationResult {
  if (!result.autoApproveEligible) return result;
  const longSourceReviewThreshold = env.EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH;
  if ((result.evaluationMode ?? 'quality') === 'quality' && sourceText.trim().length >= longSourceReviewThreshold) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: `Long source text (${sourceText.trim().length} chars) requires manual review before auto-approve.`,
      reasoning: `Long source text requires manual review before auto-approve. ${result.reasoning}`.trim(),
    };
  }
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
  translation: TranslationForEvaluation,
  buildContextPack: typeof buildAiContextPack = buildAiContextPack // test seam: replay tests pass a fixture pack
): Promise<CandidateEvaluationResult> {
  const contextPack = await buildContextPack(translation, {
    action: 'candidate_evaluation',
    persistTrace: true,
    includeSelfMemory: translation.status === 'approved',
    forceSkipGameKnowledge: true,
  });
  const prompts = await getActivePrompts();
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

Quality Hints:
{qualityHintsText}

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
- GAME UI TITLE CASE: Vietnamese text inside UI highlight tags (<b>, <i>) representing a button label, menu item, or named feature SHOULD use Title Case (e.g. "Trung Tâm Trợ Giúp"). If the English source itself is Title Case, prefer Vietnamese Title Case too. Reward this; do not penalize it as stiff or overly formal.
- Preserve source structural separators. If the source uses " - " between label parts, the Vietnamese candidate should keep " - " in the same position.
- Do not penalize a candidate solely for possible UI width, wrapping, or overflow. Score translation quality, meaning, source-style alignment, and Vietnamese suitability.
- candidateScores must be returned in the SAME ORDER as the input candidates.
- winningCandidateIndex must be a zero-based index into the input candidates list.
- bestScore must exactly match the selected winning candidate score.
- Do not invent extra candidates or skip any candidate.
- Only use context or memory if highly relevant. If they appear unrelated, ignore them.
- Dictionary references are not approved memory and cannot by themselves justify auto-approval.
- Cross-locale references are reference-only tone/meaning clues and must not justify auto-approval by themselves.
- Locked glossary terms are authoritative. If a locked glossary term maps to itself, preserving that exact term is correct and must not be penalized as source copy.
- If a candidate changes, singularizes, or pluralizes a locked glossary term (for example "Sims" to "Sim"), reduce terminologyConsistency and meaningAccuracy.
- Food condiment terms must use Vietnamese culinary meaning, not literal temperature meaning. For "Hot Sauce", prefer "Tương Ớt"; "Nước Sốt Cay" is acceptable but wordier; "Sốt Nóng" is wrong because it means temperature-hot sauce.
- Prefer candidates that preserve Sims 4 variable and pronoun token structure exactly.
- If the source contains gender-branch pronoun logic, prefer candidates that keep the branch semantically intact and culturally natural in Vietnamese.
- A candidate that is identical or nearly identical to the English source is not a Vietnamese translation and must score very low.
- Score with this rubric from 0 to 100: meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, contextFit.
- vietnameseNaturalness is the HIGHEST-PRIORITY dimension: a translation that is semantically correct but reads unnaturally to a Vietnamese player is worse than one that is slightly less literal but reads smoothly.

{format_instructions}
`);

  const parsed = await runEvaluationLlmTaskWithSlot(
    async (signal) => {
      const formattedPrompt = await evalPrompt.format({
          customGuidance: prompts.evaluationPrompt,
          englishText: translation.englishText,
          sourceMeta: contextPack.sourceMeta,
          formatRules: contextPack.formatRules,
          approvedMemory: contextPack.approvedMemory,
          crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
          dictionaryContext: contextPack.dictionaryContext,
          qualityHintsText: contextPack.qualityHintsText,
          candidateMemory: contextPack.candidateMemory,
          glossaryText: contextPack.glossaryText,
          pronounContext: contextPack.pronounContext,
          candidatesText,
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
          label: `Candidate scoring for translation ${translation.id}`,
          queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
        }
      );
      return await parser.parse(rawOutput);
    },
    {
      label: `Candidate scoring for translation ${translation.id}`,
    }
  );
  const evaluationMetadata = buildEvaluationMetadata({
    evaluationPrompt: prompts.evaluationPrompt,
    modelName: getConfiguredEvaluationChatModelName(),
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

    const grounded = validateReasoningGroundingWithMetadata(candidate, rawReasoning);

    return toCandidateScore({
      id: String.fromCharCode(65 + index),
      text: candidate,
      finalized: finalizeCandidateEvaluation(translation.englishText, candidate, {
        score: parsedScore?.score ?? 1,
        rubric: parsedScore?.rubric,
        reasoning: grounded.reasoning,
      }, {
        glossaryMatches: contextPack.glossaryMatches,
        groundingWarnings: grounded.groundingWarnings,
      }),
      metadata: evaluationMetadata,
    });
  });

  const sortedByScore = [...scoredCandidates]
    .sort((left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));

  const rankedById = new Map(sortedByScore.map((candidate) => [candidate.id, candidate.rank]));
  let candidateScores: CandidateScore[] = scoredCandidates.map((candidate) =>
    applyRagEvidenceGateToCandidate({
      ...candidate,
      rank: rankedById.get(candidate.id) ?? scoredCandidates.length,
      relativeRank: rankedById.get(candidate.id) ?? scoredCandidates.length,
    }, contextPack, translation.englishText)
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
    sourceCircuitBreaker?: RagSourceCircuitBreaker;
    ragBudgetProfile?: RagRetrievalBudgetProfile;
    useForceApprovalSafetyFallback?: boolean;
    llmTimeoutMs?: number;
    retryLlmTimeoutMs?: number;
    maxLlmOptions?: number;
    skipLlmRetry?: boolean;
    forceSkipPronounAdvisory?: boolean;
    forceManualReviewReason?: string;
    rowDeadlineAtMs?: number;
    evaluationMode?: EvaluationMode;
  } = {},
  buildContextPack: typeof buildAiContextPack = buildAiContextPack // test seam: replay tests pass a fixture pack
): Promise<WorkspaceOptionBatchEvaluation[]> {
  const evaluationStartedAt = Date.now();
  const evaluationMode = runtime.evaluationMode ?? 'quality';
  const evaluableOptions = options.filter((option) => option.suggestedText.trim().length > 0);
  if (evaluableOptions.length === 0) return [];
  const initialRowDeadlineFallbackReason = getRowDeadlineFallbackReason(runtime.rowDeadlineAtMs, 10_000);
  const initialForceManualReviewReason =
    runtime.forceManualReviewReason?.trim() ||
    initialRowDeadlineFallbackReason ||
    null;
  const contextBuildStartedAt = Date.now();
  const contextPack = shouldUseManualReviewOnlyContext(initialForceManualReviewReason, runtime.rowDeadlineAtMs)
    ? buildManualReviewOnlyContextPack(
        translation,
        initialForceManualReviewReason ?? 'row_timeout',
        Date.now() - contextBuildStartedAt
      )
    : compactContextPackForEvaluation(await buildContextPack({
        ...translation,
        candidates: evaluableOptions.map((option) => option.suggestedText),
      }, {
        action: 'candidate_evaluation',
        persistTrace: true,
        includeSelfMemory: translation.status === 'approved',
        sourceCircuitBreaker: runtime.sourceCircuitBreaker,
        budgetProfile: runtime.ragBudgetProfile ?? EVALUATION_RAG_BUDGET_PROFILE,
        forceSkipGameKnowledge: true,
        forceSkipPronounAdvisory: runtime.forceSkipPronounAdvisory === true,
        suppressCandidateMemory: true,
      }), translation.englishText, evaluationMode);
  const contextBuildMs = Date.now() - contextBuildStartedAt;
  const safetyByOptionKey = new Map(
    evaluableOptions.map((option) => [
      option.optionKey,
      inspectTranslationCandidate(translation.englishText, option.suggestedText, {
        glossaryMatches: contextPack.glossaryMatches,
      }),
    ])
  );
  const hasForceApprovalSafetyFallbackCandidate =
    runtime.useForceApprovalSafetyFallback === true &&
    [...safetyByOptionKey.values()].some((safety) => shouldUseForceApprovalSafetyFallback(safety));
  const candidateLlmOptions = evaluableOptions.filter((option) => {
    const safety = safetyByOptionKey.get(option.optionKey);
    if (!safety) return true;
    if (shouldUseDeterministicWorkspaceScore(safety)) return false;
    if (hasForceApprovalSafetyFallbackCandidate) return false;
    if (runtime.useForceApprovalSafetyFallback === true && shouldUseForceApprovalSafetyFallback(safety)) return false;
    return true;
  });
  const promptMode = getEvaluationPromptMode(translation.englishText);
  const rowDeadlineFallbackReason =
    initialRowDeadlineFallbackReason ?? getRowDeadlineFallbackReason(runtime.rowDeadlineAtMs, 10_000);
  const forceManualReviewReason =
    runtime.forceManualReviewReason?.trim() ||
    rowDeadlineFallbackReason ||
    null;
  const profileLlmOptionLimit =
    evaluationMode === 'deep'
      ? Math.max(3, runtime.maxLlmOptions ?? env.EVALUATION_DEEP_MAX_LLM_OPTIONS)
      : evaluationMode === 'quality'
      ? Math.max(1, runtime.maxLlmOptions ?? EVALUATION_DEFAULT_LLM_OPTION_LIMIT)
      : promptMode === 'long_compact'
        ? EVALUATION_LONG_SOURCE_LLM_OPTION_LIMIT
        : EVALUATION_DEFAULT_LLM_OPTION_LIMIT;
  const llmOptionLimit = forceManualReviewReason
    ? 0
    : Math.max(0, Math.min(profileLlmOptionLimit, runtime.maxLlmOptions ?? profileLlmOptionLimit));
  const prioritizedLlmOptions = candidateLlmOptions
    .map((option, index) => ({
      option,
      index,
      priority: getWorkspaceOptionLlmPriority(option, safetyByOptionKey.get(option.optionKey)),
    }))
    .sort((left, right) => right.priority - left.priority || left.index - right.index);
  const llmOptions = prioritizedLlmOptions.slice(0, llmOptionLimit).map((entry) => entry.option);
  const deferredLlmOptionKeys = prioritizedLlmOptions
    .slice(llmOptionLimit)
    .map((entry) => entry.option.optionKey);
  const deferredLlmOptionKeySet = new Set(deferredLlmOptionKeys);
  const prompts = await getActivePrompts();
  const parsedByOptionKey = new Map<string, WorkspaceOptionParsedScore>();
  const evaluatedByLlmOptionKeys: string[] = [];
  const thinkingEnabled = evaluationMode === 'deep';
  let ollamaQueueWaitMs = 0;
  let llmEvalMs = 0;
  let parseMs = 0;
  let retryMs = 0;
  let llmAttemptCount = 0;
  let missingLlmOptionCount = 0;
  let llmFallbackReason: string | null = forceManualReviewReason;
  let retrySkipped = false;

  if (llmOptions.length > 0) {
    const batchLlmTimeoutMs = runtime.llmTimeoutMs ?? getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode);
    const retryLlmTimeoutMs = runtime.retryLlmTimeoutMs ?? getEvaluationWorkspaceRetryLlmTimeoutMs(evaluationMode);
    const parser = StructuredOutputParser.fromZodSchema(workspaceOptionBatchEvaluationSchema);

    const evalPrompt = PromptTemplate.fromTemplate(`
Score Vietnamese translation options for one Sims 4 source string. Return raw JSON only.

Custom guidance:
{customGuidance}

English Source:
{englishText}

Mode: {promptMode}

Source Metadata:
{sourceMeta}

Format Rules:
{formatRules}

Approved Memory:
{approvedMemory}

Exact/Cross-locale References:
{crossLocaleExactReferences}

Dictionary References:
{dictionaryContext}

Locked Glossary:
{glossaryText}

Quality/Pronoun Hints:
{qualityHintsText}
{pronounContext}

Candidate/Upload Memory:
{candidateMemory}

Options:
{optionsText}

Hard rules:
- Evaluate every optionKey exactly once: {validOptionKeys}.
- Preserve optionKey values exactly. Do not invent, skip, rename, or duplicate keys.
- Score absolute production quality from 1 to 100 using meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, and contextFit.
- Return qualityVerdict: excellent (90-100), usable (75-89), weak (50-74), or bad (<50).
- vietnameseNaturalness is highest priority.
- HTML tags, Sims placeholders, Â§ literals, and line breaks must be preserved exactly. Gender branches such as {{M0.he}}{{F0.she}} must keep their braces, letter and slot; Vietnamese words inside them are correct, not a format error.
- Render mentally after stripping tags; repeated words, tag-adjacent duplicated meaning, or awkward flow must score lower.
- Reasoning must quote only text that literally appears in that option. Do not cite invented Vietnamese text.
- Preserve source structural separators, especially " - ".
- Use context, glossary, and pronoun guidance only when relevant.
- Locked glossary terms are authoritative. Same-as-source locked terms are allowed; changed or pluralized locked terms reduce score.
- Food condiment terms must use Vietnamese culinary meaning, not literal temperature meaning. For "Hot Sauce", prefer "Tương Ớt"; "Nước Sốt Cay" is acceptable but wordier; "Sốt Nóng" is wrong because it means temperature-hot sauce.
- Dictionary and cross-locale references are reference-only; they cannot by themselves justify auto-approval.
- In compact modes, prefer direct source meaning, exact dictionary/cross-locale clues, and the option text itself.
- Source-copy or English-dominant options must score very low.
- Return raw JSON only. No Markdown fences or backticks.

{format_instructions}
`);

    const retryEvalPrompt = PromptTemplate.fromTemplate(`
Return raw JSON scores for the missing optionKey values only: {validOptionKeys}.

English Source:
{englishText}

Format Rules:
{formatRules}

Locked Glossary:
{glossaryText}

Options:
{optionsText}

Rules:
- Score 1 to 100 for Vietnamese quality and source meaning.
- Preserve tags, placeholders, line breaks, and separators. Keep gender branch structure ({{M0.…}}{{F0.…}}) and translate the words inside into Vietnamese.
- Reasoning must quote only text present in the option.
- Return every listed optionKey exactly once as optionScores.

{format_instructions}
`);

    const invokeWorkspaceOptionScores = async (
      optionsToScore: typeof llmOptions,
      attemptLabel: string,
      options: { retry?: boolean } = {}
    ): Promise<typeof llmOptions> => {
      const llmOptionKeyByOptionKey = new Map(
        optionsToScore.map((option, index) => [option.optionKey, `opt_${index + 1}`])
      );
      const optionKeyByLlmOptionKey = new Map(
        [...llmOptionKeyByOptionKey.entries()].map(([optionKey, llmOptionKey]) => [llmOptionKey, optionKey])
      );
      const validOptionKeys = optionsToScore.map((option) => option.optionKey);
      const validLlmOptionKeys = optionsToScore.map((option) => llmOptionKeyByOptionKey.get(option.optionKey) ?? option.optionKey);
      const optionsText = optionsToScore
        .map((option, index) => [
          `[${index + 1}] optionKey=${llmOptionKeyByOptionKey.get(option.optionKey) ?? option.optionKey}`,
          `Source: ${option.sourceLabel || option.kind}`,
          `VI: ${option.suggestedText}`,
        ].join('\n'))
        .join('\n\n');

      let queueWaitStartedAt: number | null = null;
      let acquiredAt: number | null = null;
      const llmAttemptStartedAt = Date.now();
      llmAttemptCount += 1;
      let rawEvaluationOutput: unknown;
      try {
        const requestedTimeoutMs = options.retry ? retryLlmTimeoutMs : batchLlmTimeoutMs;
        const effectiveTimeoutMs = capAttemptTimeoutForRowDeadline(
          requestedTimeoutMs,
          runtime.rowDeadlineAtMs
        );
        if (effectiveTimeoutMs === null) {
          llmFallbackReason =
            `${attemptLabel}: ${getRowDeadlineFallbackReason(runtime.rowDeadlineAtMs, 0) ?? 'row_timeout'}`;
          return optionsToScore;
        }
        const llmSlotOptions = {
          label: `Batch option scoring for translation ${translation.id}`,
          queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
          onQueueWaitStart: async () => {
            queueWaitStartedAt = Date.now();
            await runtime.onLlmQueueWaitStart?.();
          },
          onAcquired: async () => {
            acquiredAt = Date.now();
            if (queueWaitStartedAt !== null) {
              ollamaQueueWaitMs += acquiredAt - queueWaitStartedAt;
            }
            await runtime.onLlmBatchStart?.();
          },
        };
        rawEvaluationOutput = await runEvaluationLlmTaskWithSlot(
          async (signal) => {
            if (options.retry) {
              const promptInput = {
                englishText: translation.englishText,
                formatRules: contextPack.formatRules,
                glossaryText: contextPack.glossaryText,
                optionsText,
                validOptionKeys: validLlmOptionKeys.join(', '),
                format_instructions: parser.getFormatInstructions(),
              };
              const prompt = await retryEvalPrompt.format(promptInput);
              return invokeConfiguredChatTextWithSlot(
                {
                  prompt,
                  modelName: getConfiguredEvaluationChatModelName(),
                  timeoutMs: effectiveTimeoutMs,
                  useFallbackBaseUrls: true,
                  numPredict: numPredictWithThinking(WORKSPACE_BATCH_EVAL_RETRY_NUM_PREDICT, thinkingEnabled),
                  format: 'json',
                  think: thinkingEnabled,
                  signal,
                },
                llmSlotOptions
              );
            }

            const promptInput = {
              customGuidance: prompts.evaluationPrompt,
              englishText: translation.englishText,
              promptMode,
              sourceMeta: contextPack.sourceMeta,
              formatRules: contextPack.formatRules,
              approvedMemory: contextPack.approvedMemory,
              crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
              dictionaryContext: contextPack.dictionaryContext,
              qualityHintsText: contextPack.qualityHintsText,
              candidateMemory: contextPack.candidateMemory,
              glossaryText: contextPack.glossaryText,
              pronounContext: contextPack.pronounContext,
              optionsText,
              validOptionKeys: validLlmOptionKeys.join(', '),
              format_instructions: parser.getFormatInstructions(),
            };
            const prompt = await evalPrompt.format(promptInput);
            return invokeConfiguredChatTextWithSlot(
              {
                prompt,
                modelName: getConfiguredEvaluationChatModelName(),
                timeoutMs: effectiveTimeoutMs,
                useFallbackBaseUrls: true,
                numPredict: numPredictWithThinking(WORKSPACE_BATCH_EVAL_NUM_PREDICT, thinkingEnabled),
                format: 'json',
                think: thinkingEnabled,
                signal,
              },
              llmSlotOptions
            );
          },
          {
            label: `Batch option scoring for translation ${translation.id}`,
            timeoutMs: effectiveTimeoutMs,
          }
        );
      } catch (error) {
        const attemptDurationMs = Date.now() - (acquiredAt ?? llmAttemptStartedAt);
        llmEvalMs += attemptDurationMs;
        if (options.retry) {
          retryMs += attemptDurationMs;
        }
        const reason = error instanceof Error ? error.message : 'Unknown workspace option batch LLM failure';
        llmFallbackReason = `${attemptLabel}: ${reason}`;
        console.warn(
          `[Evaluation] ${attemptLabel} for translation ${translation.id}: ${reason}. ` +
            'Keeping unscored options for the manual-review fallback.'
        );
        return optionsToScore;
      }
      const attemptDurationMs = Date.now() - (acquiredAt ?? llmAttemptStartedAt);
      llmEvalMs += attemptDurationMs;
      if (options.retry) {
        retryMs += attemptDurationMs;
      }
      const parseStartedAt = Date.now();
      let parsed: WorkspaceOptionBatchParsed;
      try {
        parsed = parseWorkspaceOptionBatchEvaluationOutput(rawEvaluationOutput, validLlmOptionKeys);
      } catch (error) {
        parseMs += Date.now() - parseStartedAt;
        const reason = error instanceof Error ? error.message : 'Unknown workspace option batch parse failure';
        llmFallbackReason = `${attemptLabel}: ${reason}`;
        console.warn(
          `[Evaluation] ${attemptLabel} for translation ${translation.id}: ${reason}. ` +
            'Keeping unparsed options for the manual-review fallback.'
        );
        return optionsToScore;
      }
      parsed = {
        optionScores: parsed.optionScores.map((score) => ({
          ...score,
          optionKey: optionKeyByLlmOptionKey.get(score.optionKey) ?? score.optionKey,
        })),
      };
      parseMs += Date.now() - parseStartedAt;
      const reconciled = reconcileWorkspaceOptionBatchScores(
        parsed,
        validOptionKeys,
        [...parsedByOptionKey.keys()]
      );

      for (const warning of reconciled.warnings) {
        console.warn(`[Evaluation] ${attemptLabel} for translation ${translation.id}: ${warning}`);
      }
      for (const score of reconciled.acceptedScores) {
        parsedByOptionKey.set(score.optionKey, score);
        if (!evaluatedByLlmOptionKeys.includes(score.optionKey)) {
          evaluatedByLlmOptionKeys.push(score.optionKey);
        }
      }

      const missingOptionKeySet = new Set(reconciled.missingOptionKeys);
      return optionsToScore.filter((option) => missingOptionKeySet.has(option.optionKey));
    };

    let missingLlmOptions = await invokeWorkspaceOptionScores(llmOptions, 'batch option scoring');
    if (missingLlmOptions.length > 0 && !runtime.skipLlmRetry) {
      missingLlmOptions = await invokeWorkspaceOptionScores(missingLlmOptions, 'batch option scoring retry', {
        retry: true,
      });
      if ((evaluationMode === 'quality' || evaluationMode === 'deep') && missingLlmOptions.length > 1) {
        const stillMissingAfterSingleOptionRescue: typeof llmOptions = [];
        for (const option of missingLlmOptions) {
          const missingSingleOption = await invokeWorkspaceOptionScores(
            [option],
            `single-option quality rescue for ${option.optionKey}`,
            { retry: true }
          );
          stillMissingAfterSingleOptionRescue.push(...missingSingleOption);
        }
        missingLlmOptions = stillMissingAfterSingleOptionRescue;
      }
    } else if (missingLlmOptions.length > 0 && runtime.skipLlmRetry) {
      retrySkipped = true;
      llmFallbackReason =
        llmFallbackReason ??
        `LLM retry skipped for latency-sensitive row; ${missingLlmOptions.length} option score(s) require manual review.`;
    }

    missingLlmOptionCount = missingLlmOptions.length;
    if (missingLlmOptions.length > 0) {
      llmFallbackReason =
        llmFallbackReason ??
        `LLM omitted ${missingLlmOptions.length} option score(s): ${missingLlmOptions
          .map((option) => option.optionKey)
          .join(', ')}`;
      console.warn(
        `[Evaluation] Translation ${translation.id}: using manual-review fallback for ${missingLlmOptions.length} ` +
          `workspace option(s) omitted by LLM: ${missingLlmOptions.map((option) => option.optionKey).join(', ')}`
      );
    }
  } else if (forceManualReviewReason && deferredLlmOptionKeys.length > 0) {
    missingLlmOptionCount = deferredLlmOptionKeys.length;
  }

  const deferredFallbackReason = deferredLlmOptionKeys.length > 0
    ? `Deferred ${deferredLlmOptionKeys.length} option(s) due ${
        evaluationMode === 'deep'
          ? 'deep-evaluate LLM option budget'
          : evaluationMode === 'quality'
            ? 'quality LLM option budget'
            : 'long-source LLM latency budget'
      }: ${deferredLlmOptionKeys.join(', ')}`
    : null;
  const finalLlmFallbackReason = llmFallbackReason ?? deferredFallbackReason;
  const notScoredReasonCategory = categorizeNotScoredReason(finalLlmFallbackReason);
  const evaluationMetadata = buildEvaluationMetadata({
    evaluationPrompt: prompts.evaluationPrompt,
    modelName: getConfiguredEvaluationChatModelName(),
    contextPack,
    performance: {
      contextBuildMs: contextPack.latencyBreakdown?.contextBuildMs ?? contextBuildMs,
      ragOnlyMs: contextPack.retrievalTrace.latencyMs,
      ollamaQueueWaitMs,
      llmEvalMs,
      llmOnlyMs: llmEvalMs,
      parseMs,
      retryMs,
      totalMs: Date.now() - evaluationStartedAt,
      deterministicOnly: llmOptions.length === 0,
      evaluatedByLlmOptionKeys,
      llmAttemptCount,
      llmScoredOptionCount: evaluatedByLlmOptionKeys.length,
      deterministicScoredOptionCount: evaluableOptions.length - llmOptions.length,
      missingLlmOptionCount,
      llmFallbackReason: finalLlmFallbackReason,
      notScoredReasonCategory,
      evaluationMode,
      thinkingEnabled,
      deepEvaluateReason: evaluationMode === 'deep' ? 'Manual Deep Evaluate uses thinking-enabled scoring and evaluate-only safety.' : null,
      pronounAdvisoryUsed: runtime.forceSkipPronounAdvisory !== true,
      retrySkipped,
      qualityFallbackReason: evaluationMode === 'quality' || evaluationMode === 'deep' ? finalLlmFallbackReason : null,
    },
  });

  const scoredOptions = evaluableOptions.map((option) => {
    const safety = safetyByOptionKey.get(option.optionKey);
    const parsedScore = parsedByOptionKey.get(option.optionKey);
    const deterministicDraft =
      safety && shouldUseDeterministicWorkspaceScore(safety)
        ? buildDeterministicWorkspaceDraft(safety)
        : safety && runtime.useForceApprovalSafetyFallback === true && shouldUseForceApprovalSafetyFallback(safety)
          ? buildForceApprovalSafetyFallbackWorkspaceDraft(option.optionKey)
        : null;
    const missingLlmDraft = !parsedScore && !deterministicDraft
      ? (
          deferredLlmOptionKeySet.has(option.optionKey)
            ? forceManualReviewReason
              ? buildManualReviewDeferredWorkspaceDraft(option.optionKey, forceManualReviewReason)
              : buildDeferredWorkspaceDraft(option.optionKey, evaluationMode)
            : buildMissingLlmWorkspaceDraft(option.optionKey)
        )
      : null;
    const rawReasoning =
      parsedScore?.reasoning ?? deterministicDraft?.reasoning ?? missingLlmDraft?.reasoning ?? 'No reasoning provided.';
    const scoreStatus: CandidateScore['scoreStatus'] =
      parsedScore || deterministicDraft ? 'scored' : missingLlmDraft?.scoreStatus ?? 'scored';
    const grounded = parsedScore
      ? validateReasoningGroundingWithMetadata(option.suggestedText, rawReasoning, {
          referenceTexts: [
            ...evaluableOptions
              .filter((candidate) => candidate.optionKey !== option.optionKey)
              .map((candidate) => candidate.suggestedText),
            ...contextPack.selectedEvidence.flatMap((evidence) => [
              evidence.vietnameseText ?? '',
              evidence.referenceText,
            ]),
            ...contextPack.approvedMemoryMatches.map((match) => match.vietnameseText),
            ...contextPack.exactDictionaryReferences.map((match) => match.text),
            ...contextPack.vectorDictionaryReferences.map((match) => match.text),
          ],
        })
      : { reasoning: rawReasoning, groundingWarnings: [] };

    return toCandidateScore({
      id: option.optionKey,
      text: option.suggestedText,
      scoreStatus,
      finalized: finalizeCandidateEvaluation(translation.englishText, option.suggestedText, {
        score: parsedScore?.score ?? deterministicDraft?.score ?? missingLlmDraft?.score ?? 1,
        rubric: parsedScore?.rubric ?? deterministicDraft?.rubric ?? missingLlmDraft?.rubric,
        reasoning: grounded.reasoning,
      }, {
        glossaryMatches: contextPack.glossaryMatches,
        groundingWarnings: grounded.groundingWarnings,
      }),
      metadata: evaluationMetadata,
    });
  });

  const sortedByScore = [...scoredOptions]
    .sort((left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));
  const rankedById = new Map(sortedByScore.map((candidate) => [candidate.id, candidate.rank]));
  const gatedOptions = applyCandidateCloseTiePolicy(
    scoredOptions.map((candidate) =>
      applyRagEvidenceGateToCandidate({
        ...candidate,
        rank: rankedById.get(candidate.id) ?? scoredOptions.length,
        relativeRank: rankedById.get(candidate.id) ?? scoredOptions.length,
      }, contextPack, translation.englishText)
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
        scoreStatus: candidate.scoreStatus,
        scorePercent,
        absoluteScore: candidate.absoluteScore ?? scorePercent,
        relativeRank: candidate.relativeRank ?? candidate.rank,
        qualityVerdict: candidate.qualityVerdict ?? getEvaluationQualityVerdict(scorePercent),
        reasoning: candidate.reasoning,
        rubric: normalizeRubric(candidate.rubric, scorePercent),
        riskFlags: candidate.riskFlags ?? [],
        groundingWarnings: candidate.groundingWarnings ?? [],
        languageStatus: candidate.languageStatus ?? 'unknown',
        formatStatus: candidate.formatStatus ?? inspectTranslationCandidate(translation.englishText, option.suggestedText, {
          glossaryMatches: contextPack.glossaryMatches,
        }).formatStatus,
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
        contextProfile: candidate.contextProfile,
        contextBuildMs: candidate.contextBuildMs,
        ragOnlyMs: candidate.ragOnlyMs,
        ollamaQueueWaitMs: candidate.ollamaQueueWaitMs,
        llmEvalMs: candidate.llmEvalMs,
        parseMs: candidate.parseMs,
        retryMs: candidate.retryMs,
        finalizeMs: candidate.finalizeMs,
        totalMs: candidate.totalMs,
        deterministicOnly: candidate.deterministicOnly,
        evaluatedByLlmOptionKeys: candidate.evaluatedByLlmOptionKeys,
        llmAttemptCount: candidate.llmAttemptCount,
        llmScoredOptionCount: candidate.llmScoredOptionCount,
        deterministicScoredOptionCount: candidate.deterministicScoredOptionCount,
        missingLlmOptionCount: candidate.missingLlmOptionCount,
        llmFallbackReason: candidate.llmFallbackReason,
        notScoredReasonCategory: candidate.notScoredReasonCategory,
        evaluationMode: candidate.evaluationMode,
        thinkingEnabled: candidate.thinkingEnabled,
        deepEvaluateReason: candidate.deepEvaluateReason,
        pronounAdvisoryUsed: candidate.pronounAdvisoryUsed,
        retrySkipped: candidate.retrySkipped,
        qualityFallbackReason: candidate.qualityFallbackReason,
        sourceCacheStats: candidate.sourceCacheStats,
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
        modelName: getConfiguredEvaluationChatModelName(),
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
    forceSkipGameKnowledge: true,
  });
  const prompts = await getActivePrompts();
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
Quality Hints:
{qualityHintsText}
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
- score as absolute production quality from 1 to 100, not relative to available alternatives.
- qualityVerdict: excellent (90-100), usable (75-89), weak (50-74), or bad (<50).
- rubric from 0 to 100 for meaningAccuracy, vietnameseNaturalness, terminologyConsistency, simsTone, formatIntegrity, contextFit.
- concise reasoning.

Hard rules:
- If the candidate is identical or nearly identical to the English source, verify if it is a proper noun, brand name, or technical term that SHOULD remain in English (e.g. "Bull Terrier", "The Sims 4").
  - If it is a generic word or sentence that failed to translate (e.g. "Eat", "This is a book"), it is not Vietnamese and must score very low.
  - If it is a valid identity translation, evaluate its accuracy and naturalness normally.
- Vietnamese naturalness matters: a fluent Vietnamese UI string should beat a literal or mixed-English string. vietnameseNaturalness is the HIGHEST-PRIORITY rubric dimension.
- Do not be lenient because this is the only available Vietnamese option. A weak single option must still get a weak/bad absolute score so it can be found by Low Confidence.
- If score is 85 or higher, reasoning must cite concrete evidence that the translation is genuinely strong.
- HTML tags, Sims placeholders, § literals, and line breaks must be preserved exactly. Gender branches such as {{M0.he}}{{F0.she}} must keep their braces, letter and slot; Vietnamese words inside them are correct, not a format error.
- MENTAL RENDER TEST: Mentally strip all HTML/XML tags and read the plain text aloud as one sentence. If a word or phrase is repeated (stuttering), or the sentence does not flow naturally, score vietnameseNaturalness at 20 or lower.
- TAG-ADJACENT REDUNDANCY: If Vietnamese text immediately before or after an HTML tag semantically duplicates the content inside that tag, this is a severe fluency defect. Example: "các bài học hữu ích <b>Bài học</b>" renders as "the useful lessons Lessons". Penalize heavily.
- REASONING GROUNDING: Your reasoning MUST reference ONLY text that actually appears in the candidate string. Never fabricate or substitute translations not present. If the candidate says "Bài Học", write "Bài Học" — not "Hướng Dẫn" or any other text.
- GAME UI TITLE CASE: Vietnamese text inside <b>/<i> tags representing a button, menu label, or named feature SHOULD use Title Case. If the English source itself is Title Case, prefer Vietnamese Title Case too. Reward this; do not penalize it as stiff or overly formal.
- Preserve source structural separators. If the source uses " - " between label parts, the Vietnamese candidate should keep " - " in the same position.
- Do not penalize the candidate solely for possible UI width, wrapping, or overflow. Score translation quality, meaning, source-style alignment, and Vietnamese suitability.
- Use context, glossary, and pronoun guidance only when relevant.
- Locked glossary terms are authoritative. If a locked glossary term maps to itself, preserving that exact term is correct and must not be penalized as source copy.
- If the candidate changes, singularizes, or pluralizes a locked glossary term (for example "Sims" to "Sim"), reduce terminologyConsistency and meaningAccuracy.
- Food condiment terms must use Vietnamese culinary meaning, not literal temperature meaning. For "Hot Sauce", prefer "Tương Ớt"; "Nước Sốt Cay" is acceptable but wordier; "Sốt Nóng" is wrong because it means temperature-hot sauce.
- Cross-locale references are reference-only tone/meaning clues and must not justify auto-approval by themselves.
DO NOT provide any other text.
{format_instructions}
`);

  const parsed = await runEvaluationLlmTaskWithSlot(
    async (signal) => {
      const formattedPrompt = await evalPrompt.format({
          systemPrompt: prompts.evaluationPrompt,
          englishText,
          sourceMeta: contextPack.sourceMeta,
          approvedMemory: contextPack.approvedMemory,
          crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
          dictionaryContext: contextPack.dictionaryContext,
          qualityHintsText: contextPack.qualityHintsText,
          candidateMemory: contextPack.candidateMemory,
          glossaryText: contextPack.glossaryText,
          pronounContext: contextPack.pronounContext,
          vietnameseText,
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
          label: 'Single translation evaluation',
          queueTimeoutMs: getAiJobOllamaChatQueueTimeoutMs(),
        }
      );
      return await parser.parse(rawOutput);
    },
    {
      label: 'Single translation evaluation',
    }
  );

  const grounded = validateReasoningGroundingWithMetadata(vietnameseText, parsed.reasoning);
  const finalized = applyRagEvidenceGateToSingleResult(
    finalizeCandidateEvaluation(englishText, vietnameseText, {
      ...parsed,
      reasoning: grounded.reasoning,
    }, {
      glossaryMatches: contextPack.glossaryMatches,
      groundingWarnings: grounded.groundingWarnings,
    }),
    contextPack,
    englishText
  );
  return {
    ...finalized,
    ...buildEvaluationMetadata({
      evaluationPrompt: prompts.evaluationPrompt,
      modelName: getConfiguredEvaluationChatModelName(),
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

    const result = await runEvaluationLlmTaskWithSlot(
      async (signal) => {
        const formattedPrompt = await prompt.format({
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
