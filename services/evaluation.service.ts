import { numPredictWithThinking } from '@/lib/thinking-budget';
import {
  getAiJobLlmTimeoutMs,
  getAiJobOllamaChatQueueTimeoutMs,
  getConfiguredEvaluationChatModelName,
  invokeConfiguredChatTextWithSlot,
} from './ollama.service';
import { getActivePrompts } from './prompt.service';
import { createJsonOutputParser } from '@/domain/prompts/json-output-parser';
import { renderPromptTemplate } from '@/domain/prompts/render';
import {
  CANDIDATE_EVALUATION_PROMPT_TEMPLATE,
  SINGLE_CANDIDATE_EVALUATION_PROMPT_TEMPLATE,
  WORKSPACE_OPTION_BATCH_PROMPT_TEMPLATE,
  WORKSPACE_OPTION_RETRY_PROMPT_TEMPLATE,
} from '@/domain/prompts/templates';
import { buildAiContextPack } from './ai-context-pack.service';
import type { RagRetrievalBudgetProfile, RagSourceCircuitBreaker } from './rag-retrieval.service';
import { env } from '@/lib/env';
import { buildEvaluationMetadata } from '@/lib/evaluation-metadata';
import type { EvaluationMode } from '@/lib/evaluation-mode';
import type { CandidateScore } from '@/types';
import type { TranslationForEvaluation } from '@/contracts/translation-input';
import type { WorkspaceOptionDto } from '@/contracts/workspace-options';
import {
  candidateEvaluationSchema,
  reconcileWorkspaceOptionBatchScores,
  singleCandidateEvaluationSchema,
  workspaceOptionBatchEvaluationSchema,
  type CandidateEvaluationResult,
  type SingleTranslationEvaluationResult,
  type WorkspaceOptionBatchEvaluation,
  type WorkspaceOptionBatchParsed,
  type WorkspaceOptionParsedScore,
} from '@/domain/evaluation/schemas';
import { parseWorkspaceOptionBatchEvaluationOutput } from '@/domain/evaluation/llm-output-parse';
import { validateReasoningGroundingWithMetadata } from '@/domain/evaluation/deterministic-checks';
import {
  getEvaluationQualityVerdict,
  inspectTranslationCandidate,
  normalizeRubric,
  shouldUseDeterministicWorkspaceScore,
} from '@/domain/evaluation/safety';
import { getCandidateScorePercent } from '@/domain/evaluation/candidate-policy';
import {
  applyCandidateCloseTiePolicy,
  applyRagEvidenceGateToCandidate,
  applyRagEvidenceGateToSingleResult,
  deterministicBlockedEvaluation,
  finalizeCandidateEvaluation,
  toCandidateScore,
} from './evaluation/candidate-scoring';
import {
  buildManualReviewOnlyContextPack,
  compactContextPackForEvaluation,
  getEvaluationPromptMode,
  shouldUseManualReviewOnlyContext,
} from './evaluation/context-compaction';
import {
  capAttemptTimeoutForRowDeadline,
  EVALUATION_RAG_BUDGET_PROFILE,
  getEvaluationWorkspaceBatchLlmTimeoutMs,
  getEvaluationWorkspaceRetryLlmTimeoutMs,
  getRowDeadlineFallbackReason,
  runEvaluationLlmTaskWithSlot,
} from './evaluation/timeouts';
import {
  buildDeferredWorkspaceDraft,
  buildDeterministicWorkspaceDraft,
  buildForceApprovalSafetyFallbackWorkspaceDraft,
  buildManualReviewDeferredWorkspaceDraft,
  buildMissingLlmWorkspaceDraft,
  categorizeNotScoredReason,
  getWorkspaceOptionLlmPriority,
  shouldUseForceApprovalSafetyFallback,
} from './evaluation/workspace-drafts';

export {
  candidateEvaluationSchema,
  reconcileWorkspaceOptionBatchScores,
  singleCandidateEvaluationSchema,
  workspaceOptionBatchEvaluationSchema,
  type CandidateEvaluationResult,
  type EvaluationSafetyCheck,
  type SingleTranslationEvaluationResult,
  type WorkspaceOptionBatchEvaluation,
} from '@/domain/evaluation/schemas';
export { parseWorkspaceOptionBatchEvaluationOutput } from '@/domain/evaluation/llm-output-parse';
export { validateReasoningGroundingWithMetadata } from '@/domain/evaluation/deterministic-checks';
export {
  getEvaluationQualityVerdict,
  inspectTranslationCandidate,
  shouldUseDeterministicWorkspaceScore,
} from '@/domain/evaluation/safety';
export { applyCandidateCloseTiePolicy, finalizeCandidateEvaluation } from './evaluation/candidate-scoring';
export {
  compactContextPackForEvaluation,
  getEvaluationPromptMode,
  isCompactEvaluationSource,
} from './evaluation/context-compaction';
export {
  resolveConsistentTieBreakResults,
  resolveTieWithLlmJudge,
  tieBreakSchema,
  type TieBreakCandidate,
  type TieBreakResult,
} from './evaluation/tie-break';
export {
  EVALUATION_RAG_BUDGET_PROFILE,
  EvaluationTimeoutError,
  getEvaluationWorkspaceBatchLlmTimeoutMs,
  getEvaluationWorkspaceRetryLlmTimeoutMs,
  withEvaluationLlmTimeout,
} from './evaluation/timeouts';

const WORKSPACE_BATCH_EVAL_NUM_PREDICT = 2800;
// Fits 5 options with 3 errors each; a cut reply blocks auto-approve for every option it holds.
const WORKSPACE_BATCH_EVAL_RETRY_NUM_PREDICT = 1800;
const EVALUATION_LONG_SOURCE_LLM_OPTION_LIMIT = 2;
const EVALUATION_DEFAULT_LLM_OPTION_LIMIT = 5;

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
  const parser = createJsonOutputParser(candidateEvaluationSchema);

  const candidatesText = translation.candidates
    .map((candidate, index) => `[${index}] ${JSON.stringify(candidate)}`)
    .join('\n');

  const parsed = await runEvaluationLlmTaskWithSlot(
    async (signal) => {
      const formattedPrompt = renderPromptTemplate(CANDIDATE_EVALUATION_PROMPT_TEMPLATE, {
          customGuidance: prompts.evaluationPrompt,
          englishText: JSON.stringify(translation.englishText),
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
    englishText: translation.englishText,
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
        errors: parsedScore?.errors,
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

type WorkspaceBatchOption = Pick<WorkspaceOptionDto, 'optionKey' | 'suggestedText' | 'sourceLabel' | 'kind'>;

interface WorkspaceBatchRuntime {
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
}

// The inputs every phase reads, plus `progress`, the only part that the LLM and retry passes change.
type WorkspaceBatch = Awaited<ReturnType<typeof prepareWorkspaceBatch>>;

async function prepareWorkspaceBatch(
  translation: TranslationForEvaluation,
  evaluableOptions: WorkspaceBatchOption[],
  runtime: WorkspaceBatchRuntime,
  buildContextPack: typeof buildAiContextPack,
  evaluationStartedAt: number
) {
  const evaluationMode = runtime.evaluationMode ?? 'quality';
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
  const thinkingEnabled = evaluationMode === 'deep';

  return {
    translation,
    runtime,
    evaluationStartedAt,
    evaluationMode,
    evaluableOptions,
    contextPack,
    contextBuildMs,
    safetyByOptionKey,
    promptMode,
    forceManualReviewReason,
    llmOptions,
    deferredLlmOptionKeys,
    deferredLlmOptionKeySet,
    prompts,
    thinkingEnabled,
    progress: {
      parsedByOptionKey: new Map<string, WorkspaceOptionParsedScore>(),
      evaluatedByLlmOptionKeys: [] as string[],
      ollamaQueueWaitMs: 0,
      llmEvalMs: 0,
      parseMs: 0,
      retryMs: 0,
      llmAttemptCount: 0,
      // A forced manual review sends no option to the LLM, so every deferred option counts as missing.
      missingLlmOptionCount: forceManualReviewReason ? deferredLlmOptionKeys.length : 0,
      llmFallbackReason: forceManualReviewReason,
      retrySkipped: false,
    },
  };
}

// One LLM attempt: records the accepted scores in `progress` and returns the options that are still unscored.
async function runWorkspaceBatchLlmPass(
  batch: WorkspaceBatch,
  optionsToScore: WorkspaceBatchOption[],
  attemptLabel: string,
  options: { retry?: boolean } = {}
): Promise<WorkspaceBatchOption[]> {
  const { translation, runtime, evaluationMode, contextPack, promptMode, prompts, thinkingEnabled, progress } = batch;
  const { parsedByOptionKey, evaluatedByLlmOptionKeys } = progress;
  const batchLlmTimeoutMs = runtime.llmTimeoutMs ?? getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode);
  const retryLlmTimeoutMs = runtime.retryLlmTimeoutMs ?? getEvaluationWorkspaceRetryLlmTimeoutMs(evaluationMode);
  const parser = createJsonOutputParser(workspaceOptionBatchEvaluationSchema);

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
      `VI: ${JSON.stringify(option.suggestedText)}`,
    ].join('\n'))
    .join('\n\n');

  let queueWaitStartedAt: number | null = null;
  let acquiredAt: number | null = null;
  const llmAttemptStartedAt = Date.now();
  progress.llmAttemptCount += 1;
  let rawEvaluationOutput: unknown;
  try {
    const requestedTimeoutMs = options.retry ? retryLlmTimeoutMs : batchLlmTimeoutMs;
    const effectiveTimeoutMs = capAttemptTimeoutForRowDeadline(
      requestedTimeoutMs,
      runtime.rowDeadlineAtMs
    );
    if (effectiveTimeoutMs === null) {
      progress.llmFallbackReason =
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
          progress.ollamaQueueWaitMs += acquiredAt - queueWaitStartedAt;
        }
        await runtime.onLlmBatchStart?.();
      },
    };
    rawEvaluationOutput = await runEvaluationLlmTaskWithSlot(
      async (signal) => {
        if (options.retry) {
          const promptInput = {
            englishText: JSON.stringify(translation.englishText),
            formatRules: contextPack.formatRules,
            glossaryText: contextPack.glossaryText,
            optionsText,
            validOptionKeys: validLlmOptionKeys.join(', '),
            format_instructions: parser.getFormatInstructions(),
          };
          const prompt = renderPromptTemplate(WORKSPACE_OPTION_RETRY_PROMPT_TEMPLATE, promptInput);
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
          englishText: JSON.stringify(translation.englishText),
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
        const prompt = renderPromptTemplate(WORKSPACE_OPTION_BATCH_PROMPT_TEMPLATE, promptInput);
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
    progress.llmEvalMs += attemptDurationMs;
    if (options.retry) {
      progress.retryMs += attemptDurationMs;
    }
    const reason = error instanceof Error ? error.message : 'Unknown workspace option batch LLM failure';
    progress.llmFallbackReason = `${attemptLabel}: ${reason}`;
    console.warn(
      `[Evaluation] ${attemptLabel} for translation ${translation.id}: ${reason}. ` +
        'Keeping unscored options for the manual-review fallback.'
    );
    return optionsToScore;
  }
  const attemptDurationMs = Date.now() - (acquiredAt ?? llmAttemptStartedAt);
  progress.llmEvalMs += attemptDurationMs;
  if (options.retry) {
    progress.retryMs += attemptDurationMs;
  }
  const parseStartedAt = Date.now();
  let parsed: WorkspaceOptionBatchParsed;
  try {
    parsed = parseWorkspaceOptionBatchEvaluationOutput(rawEvaluationOutput, validLlmOptionKeys);
  } catch (error) {
    progress.parseMs += Date.now() - parseStartedAt;
    const reason = error instanceof Error ? error.message : 'Unknown workspace option batch parse failure';
    progress.llmFallbackReason = `${attemptLabel}: ${reason}`;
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
  progress.parseMs += Date.now() - parseStartedAt;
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
}

async function runWorkspaceBatchRetryPass(batch: WorkspaceBatch, missingLlmOptions: WorkspaceBatchOption[]): Promise<void> {
  const { translation, runtime, evaluationMode, progress } = batch;
  if (missingLlmOptions.length > 0 && !runtime.skipLlmRetry) {
    missingLlmOptions = await runWorkspaceBatchLlmPass(batch, missingLlmOptions, 'batch option scoring retry', {
      retry: true,
    });
    if ((evaluationMode === 'quality' || evaluationMode === 'deep') && missingLlmOptions.length > 1) {
      const stillMissingAfterSingleOptionRescue: WorkspaceBatchOption[] = [];
      for (const option of missingLlmOptions) {
        const missingSingleOption = await runWorkspaceBatchLlmPass(
          batch,
          [option],
          `single-option quality rescue for ${option.optionKey}`,
          { retry: true }
        );
        stillMissingAfterSingleOptionRescue.push(...missingSingleOption);
      }
      missingLlmOptions = stillMissingAfterSingleOptionRescue;
    }
  } else if (missingLlmOptions.length > 0 && runtime.skipLlmRetry) {
    progress.retrySkipped = true;
    progress.llmFallbackReason =
      progress.llmFallbackReason ??
      `LLM retry skipped for latency-sensitive row; ${missingLlmOptions.length} option score(s) require manual review.`;
  }

  progress.missingLlmOptionCount = missingLlmOptions.length;
  if (missingLlmOptions.length > 0) {
    progress.llmFallbackReason =
      progress.llmFallbackReason ??
      `LLM omitted ${missingLlmOptions.length} option score(s): ${missingLlmOptions
        .map((option) => option.optionKey)
        .join(', ')}`;
    console.warn(
      `[Evaluation] Translation ${translation.id}: using manual-review fallback for ${missingLlmOptions.length} ` +
        `workspace option(s) omitted by LLM: ${missingLlmOptions.map((option) => option.optionKey).join(', ')}`
    );
  }
}

function reconcileWorkspaceBatch(batch: WorkspaceBatch): WorkspaceOptionBatchEvaluation[] {
  const { translation, runtime, evaluationStartedAt, evaluationMode, evaluableOptions, contextPack, contextBuildMs } = batch;
  const { safetyByOptionKey, forceManualReviewReason, llmOptions, deferredLlmOptionKeys } = batch;
  const { deferredLlmOptionKeySet, prompts, thinkingEnabled } = batch;
  const { parsedByOptionKey, evaluatedByLlmOptionKeys, ollamaQueueWaitMs, llmEvalMs, parseMs, retryMs } = batch.progress;
  const { llmAttemptCount, missingLlmOptionCount, llmFallbackReason, retrySkipped } = batch.progress;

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
    englishText: translation.englishText,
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
        errors: parsedScore?.errors,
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
        mqmErrors: candidate.mqmErrors,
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
        sourceHash: candidate.sourceHash,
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

export async function evaluateWorkspaceOptionsBatch(
  translation: TranslationForEvaluation,
  options: WorkspaceBatchOption[],
  runtime: WorkspaceBatchRuntime = {},
  buildContextPack: typeof buildAiContextPack = buildAiContextPack // test seam: replay tests pass a fixture pack
): Promise<WorkspaceOptionBatchEvaluation[]> {
  const evaluationStartedAt = Date.now();
  const evaluableOptions = options.filter((option) => option.suggestedText.trim().length > 0);
  if (evaluableOptions.length === 0) return [];
  const batch = await prepareWorkspaceBatch(translation, evaluableOptions, runtime, buildContextPack, evaluationStartedAt);
  if (batch.llmOptions.length > 0) {
    const missingLlmOptions = await runWorkspaceBatchLlmPass(batch, batch.llmOptions, 'batch option scoring');
    await runWorkspaceBatchRetryPass(batch, missingLlmOptions);
  }
  return reconcileWorkspaceBatch(batch);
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
  const parser = createJsonOutputParser(singleCandidateEvaluationSchema);

  const parsed = await runEvaluationLlmTaskWithSlot(
    async (signal) => {
      const formattedPrompt = renderPromptTemplate(SINGLE_CANDIDATE_EVALUATION_PROMPT_TEMPLATE, {
          systemPrompt: prompts.evaluationPrompt,
          englishText: JSON.stringify(englishText),
          sourceMeta: contextPack.sourceMeta,
          approvedMemory: contextPack.approvedMemory,
          crossLocaleExactReferences: contextPack.crossLocaleExactReferences,
          dictionaryContext: contextPack.dictionaryContext,
          qualityHintsText: contextPack.qualityHintsText,
          candidateMemory: contextPack.candidateMemory,
          glossaryText: contextPack.glossaryText,
          pronounContext: contextPack.pronounContext,
          vietnameseText: JSON.stringify(vietnameseText),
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
