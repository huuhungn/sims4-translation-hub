import type { WorkspaceOptionDto } from '@/contracts/workspace-options';
import { normalizeRubric } from '@/domain/evaluation/safety';
import type { EvaluationSafetyCheck, LlmEvaluationDraft } from '@/domain/evaluation/schemas';
import type { EvaluationMode } from '@/lib/evaluation-mode';
import type { CandidateScore } from '@/types';

const WORKSPACE_FORCE_SAFE_FALLBACK_SCORE_PERCENT = 86;

export function buildDeterministicWorkspaceDraft(safety: EvaluationSafetyCheck): LlmEvaluationDraft {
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

export function shouldUseForceApprovalSafetyFallback(safety: EvaluationSafetyCheck): boolean {
  return safety.riskFlags.length === 0 && safety.languageStatus === 'vietnamese' && safety.formatStatus === 'pass';
}

export function buildForceApprovalSafetyFallbackWorkspaceDraft(optionKey: string): LlmEvaluationDraft {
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

export function buildMissingLlmWorkspaceDraft(optionKey: string): LlmEvaluationDraft {
  return {
    scoreStatus: 'not_scored',
    score: 1,
    rubric: normalizeRubric(null, 1),
    reasoning: `LLM did not return a score for workspace option ${optionKey}. Manual re-evaluation is required.`,
  };
}

export function buildDeferredWorkspaceDraft(optionKey: string, evaluationMode: EvaluationMode): LlmEvaluationDraft {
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

export function buildManualReviewDeferredWorkspaceDraft(optionKey: string, reason: string): LlmEvaluationDraft {
  return {
    scoreStatus: 'not_scored',
    score: 1,
    rubric: normalizeRubric(null, 1),
    reasoning:
      `Workspace option ${optionKey} was not sent to the LLM because ${reason}. ` +
      'Manual re-evaluation is required.',
  };
}

export function categorizeNotScoredReason(reason: string | null | undefined): CandidateScore['notScoredReasonCategory'] | undefined {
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

export function getWorkspaceOptionLlmPriority(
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
