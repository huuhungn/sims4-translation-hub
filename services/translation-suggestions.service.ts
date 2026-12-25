// Facade: importers keep this path; the code lives in services/suggestions/.
export type { WorkspaceOptionDto, WorkspaceOptionKind } from '@/contracts/workspace-options';
export { isForceApprovalEligibleCandidate } from '@/domain/approval-policy/auto-approval';
export {
  approveTranslationSuggestion,
  completeProcessingAiSuggestion,
  createProcessingAiSuggestion,
  createTranslationSuggestion,
  deleteTranslationHistory,
  deleteTranslationSuggestion,
  failProcessingAiSuggestion,
  updateTranslationSuggestion,
  type TranslationSuggestionDto,
} from './suggestions/crud.service';
export {
  approvalReasonKey,
  dedupeWorkspaceOptionsForDisplay,
  listWorkspaceOptions,
  toSuggestionOption,
  warningOverrideReasonsByApproval,
} from './suggestions/workspace-options.service';
export {
  clearWorkspaceEvaluationScores,
  clearWorkspaceOptionEvaluationScore,
  finalizeWorkspaceOptionEvaluations,
  recordWorkspaceOptionEvaluationScore,
} from './suggestions/scores.service';
export { bulkApproveHighestScoredTranslations } from './suggestions/bulk-approve.service';
