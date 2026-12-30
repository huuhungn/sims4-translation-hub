import { localizeWorkspaceOriginLabels } from '@/lib/workspace-origin-labels';
import { normalizeDisplayStatus, type WorkspaceDetail } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';

export function getWorkspaceOptionKey(option: Pick<WorkspaceSuggestion, 'id' | 'optionKey' | 'kind' | 'rawId'>): string {
  if (option.optionKey) return option.optionKey;
  if (option.kind === 'history' || option.id < 0) return `history:${Math.abs(option.rawId ?? option.id)}`;
  return `suggestion:${option.rawId ?? option.id}`;
}

export function getWorkspaceOptionOriginLabel(option: Pick<WorkspaceSuggestion, 'source' | 'kind' | 'editSource' | 'createdBy' | 'sourceLabel'>): string {
  const source = option.source;
  const editSource = (option.editSource ?? '').toLowerCase();
  const createdBy = (option.createdBy ?? '').toLowerCase();
  const existingLabel = option.sourceLabel?.trim();

  if (option.kind === 'history') return 'Lịch sử phiên bản';
  if (source === 'ai') return 'Gợi ý AI';
  if (source === 'tm') return 'Bộ nhớ dịch';
  if (editSource.includes('import') || createdBy.includes('import') || existingLabel?.toLowerCase() === 'upload') {
    return 'Bản nháp đã nhập';
  }
  if (existingLabel && !/^version\s+\d+$/i.test(existingLabel)) {
    if (existingLabel === 'Human Draft') return 'Thủ công';
    if (existingLabel === 'AI Suggestion') return 'Gợi ý AI';
    if (existingLabel === 'Approved') return 'Thủ công';
    return existingLabel;
  }
  return 'Thủ công';
}

export function getWorkspaceOptionOriginBadgeClass(label: string): string {
  if (label === 'Gợi ý AI') return 'border border-blue-500/30 bg-blue-500/10 text-blue-700';
  if (label === 'Bộ nhớ dịch') return 'border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700';
  if (label === 'Bản nháp đã nhập') return 'border border-cyan-400/35 bg-cyan-500/12 text-cyan-800';
  if (label === 'Lịch sử phiên bản') return 'border border-violet-400/35 bg-violet-500/12 text-violet-700';
  if (label === 'Approved') return 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700';
  return 'border border-amber-500/30 bg-amber-500/10 text-amber-800';
}

export function getWorkspaceOptionTextKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export function withWorkspaceOptionOriginLabels(options: WorkspaceSuggestion[]): WorkspaceSuggestion[] {
  const labelsByText = new Map<string, string[]>();

  for (const option of options) {
    const textKey = getWorkspaceOptionTextKey(option.suggestedText ?? option.text ?? '');
    if (!textKey) continue;
    const labels = labelsByText.get(textKey) ?? [];
    const primaryLabel = getWorkspaceOptionOriginLabel(option);
    for (const label of localizeWorkspaceOriginLabels([primaryLabel, ...(option.originLabels ?? [])])) {
      if (label && !labels.includes(label)) {
        labels.push(label);
      }
    }
    labelsByText.set(textKey, labels);
  }

  return options.map((option) => {
    const textKey = getWorkspaceOptionTextKey(option.suggestedText ?? option.text ?? '');
    const labels = labelsByText.get(textKey);
    return {
      ...option,
      originLabels: labels && labels.length > 0 ? labels : [getWorkspaceOptionOriginLabel(option)],
    };
  });
}

export function normalizeWorkspaceOption(option: WorkspaceSuggestion): WorkspaceSuggestion {
  const kind = option.kind ?? (option.id < 0 ? 'history' : 'suggestion');
  const rawId = option.rawId ?? Math.abs(option.id);
  const now = new Date().toISOString();
  const suggestedText = typeof option.suggestedText === 'string' ? option.suggestedText : option.text ?? '';
  const source = option.source ?? (kind === 'history' ? 'history' : 'human');
  const normalizedOption = {
    ...option,
    source,
    kind,
  };
  const sourceLabel = getWorkspaceOptionOriginLabel(normalizedOption);
  return {
    ...option,
    id: Number.isInteger(option.id) ? option.id : -Date.now(),
    kind,
    rawId,
    optionKey: option.optionKey ?? `${kind}:${rawId}`,
    suggestedText,
    text: option.text ?? suggestedText,
    source,
    sourceLabel,
    originLabels: option.originLabels?.length ? localizeWorkspaceOriginLabels(option.originLabels) : [sourceLabel],
    status: option.status ?? 'ready',
    errorMessage: option.errorMessage ?? null,
    completedAt: option.completedAt ?? null,
    createdBy: option.createdBy ?? 'system',
    createdAt: option.createdAt ?? now,
    updatedAt: option.updatedAt ?? option.createdAt ?? now,
  };
}

function areWorkspaceSuggestionsEquivalent(left: WorkspaceSuggestion, right: WorkspaceSuggestion): boolean {
  return (
    left.id === right.id &&
    left.rawId === right.rawId &&
    getWorkspaceOptionKey(left) === getWorkspaceOptionKey(right) &&
    left.kind === right.kind &&
    left.translationId === right.translationId &&
    left.suggestedText === right.suggestedText &&
    left.text === right.text &&
    left.source === right.source &&
    left.sourceLabel === right.sourceLabel &&
    JSON.stringify(left.originLabels ?? []) === JSON.stringify(right.originLabels ?? []) &&
    left.status === right.status &&
    left.errorMessage === right.errorMessage &&
    left.completedAt === right.completedAt &&
    left.createdBy === right.createdBy &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.score === right.score &&
    left.scorePercent === right.scorePercent &&
    left.absoluteScore === right.absoluteScore &&
    left.relativeRank === right.relativeRank &&
    left.qualityVerdict === right.qualityVerdict &&
    left.scoreReasoning === right.scoreReasoning &&
    left.scoreRank === right.scoreRank &&
    left.isRecommended === right.isRecommended &&
    JSON.stringify(left.riskFlags ?? []) === JSON.stringify(right.riskFlags ?? []) &&
    left.languageStatus === right.languageStatus &&
    left.formatStatus === right.formatStatus &&
    left.autoApproveEligible === right.autoApproveEligible &&
    left.autoApproveBlockedReason === right.autoApproveBlockedReason &&
    left.evaluationVersion === right.evaluationVersion &&
    left.promptHash === right.promptHash &&
    left.modelName === right.modelName &&
    left.contextPackHash === right.contextPackHash &&
    left.evaluatedAt === right.evaluatedAt &&
    left.isScoreStale === right.isScoreStale
  );
}

export function upsertWorkspaceOption(options: WorkspaceSuggestion[], option: WorkspaceSuggestion): WorkspaceSuggestion[] {
  const optionKey = getWorkspaceOptionKey(option);
  const existingIndex = options.findIndex((existing) => getWorkspaceOptionKey(existing) === optionKey);

  if (existingIndex === 0 && areWorkspaceSuggestionsEquivalent(options[0], option)) {
    return options;
  }

  return [option, ...options.filter((existing) => getWorkspaceOptionKey(existing) !== optionKey)];
}

export function isWorkspaceOptionApproved(detail: WorkspaceDetail | null, option: WorkspaceSuggestion | null | undefined): boolean {
  if (!detail || !option) return false;
  return (
    normalizeDisplayStatus(detail.displayStatus) === 'approved' &&
    (detail.vietnameseText ?? '').trim().length > 0 &&
    (detail.vietnameseText ?? '').trim() === (option.suggestedText ?? '').trim()
  );
}
