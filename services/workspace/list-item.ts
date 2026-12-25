import type { SourceScopeKind, TranslationStatus } from '@/types';
import type { WorkspaceDisplayStatus, WorkspaceListItemOf } from '@/contracts/workspace';
import { makeSourceRowId, makeTargetRowId } from '@/services/workspace/row-id';

export type WorkspaceListItem = WorkspaceListItemOf<Date>;

function deriveWorkspaceDisplayStatus(input: {
  translationId: number | null;
  status: TranslationStatus | null;
  translatedText: string;
  aiSuggestion: string | null;
  suggestionCount: number;
  humanDraftSuggestionId: number | null;
  displayStatus?: WorkspaceDisplayStatus | null;
}): WorkspaceDisplayStatus {
  if (
    input.displayStatus === 'not_translated' ||
    input.displayStatus === 'draft' ||
    input.displayStatus === 'ai_suggested' ||
    input.displayStatus === 'needs_review' ||
    input.displayStatus === 'approved' ||
    input.displayStatus === 'rejected'
  ) {
    return input.displayStatus;
  }

  if (!input.translationId) {
    return 'not_translated';
  }

  if (!input.translatedText.trim() && !input.aiSuggestion?.trim() && input.suggestionCount === 0) {
    return 'not_translated';
  }

  if (input.status === 'approved' && input.translatedText.trim()) return 'approved';
  if (input.status === 'needs_review' && input.translatedText.trim()) return 'needs_review';

  if (
    input.humanDraftSuggestionId !== null ||
    (input.status === 'human_edited' && input.translatedText.trim().length > 0)
  ) {
    return 'draft';
  }

  if (input.status === 'rejected' && input.translatedText.trim()) return 'rejected';

  if (input.status === 'ai_translated' || input.aiSuggestion?.trim()) {
    return 'ai_suggested';
  }

  return 'not_translated';
}

export function toWorkspaceListItem(row: {
  id: number | null;
  sourceId?: string | null;
  dictionarySourceId?: string | null;
  entryKey?: string | null;
  entryPack?: string | null;
  instanceId: string | null;
  sourceInstanceId?: string | null;
  dlcTag: string | null;
  sourcePack?: string | null;
  sourceScopeKind: SourceScopeKind | null;
  sourceScopeKey: string | null;
  sourceLabel: string | null;
  stringKey: string | null;
  englishText: string | null;
  sourceText?: string | null;
  sourceTextAtLastReview?: string | null;
  sourceLifecycle?: string | null;
  sourceImportState?: string | null;
  targetImportState?: string | null;
  sourceMissingSince?: Date | null;
  sourceContentChanged?: boolean | null;
  vietnameseText: string | null;
  aiSuggestion: string | null;
  status: TranslationStatus | null;
  displayStatus?: WorkspaceDisplayStatus | null;
  suggestionCount?: number | null;
  aiProcessing?: boolean | null;
  aiProcessingSuggestionId?: number | null;
  humanDraftSuggestionId?: number | null;
  humanDraftText?: string | null;
  confidenceScore: number | null;
  version: number | null;
  lastEditedBy: string | null;
  updatedAt: Date | null;
  fileId: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
}): WorkspaceListItem {
  const sourceId = row.sourceId ?? row.dictionarySourceId ?? null;
  const translationId = row.id ?? null;
  const instanceId = row.instanceId ?? row.sourceInstanceId ?? row.entryKey ?? '';
  const dlcTag = row.dlcTag ?? row.sourcePack ?? row.entryPack ?? 'BASE_GAME';
  const sourceText = row.sourceText ?? row.englishText ?? '';
  const previousSourceText = row.sourceTextAtLastReview ?? row.englishText ?? null;
  const sourceLifecycle = row.sourceLifecycle === 'missing' ? 'missing' : 'active';
  const translatedText = row.vietnameseText ?? '';
  const suggestionCount = Number(row.suggestionCount ?? 0);
  const aiProcessing = Boolean(row.aiProcessing);
  const humanDraftSuggestionId = row.humanDraftSuggestionId ?? null;
  const displayStatus = deriveWorkspaceDisplayStatus({
    translationId,
    status: row.status,
    translatedText,
    aiSuggestion: row.aiSuggestion ?? null,
    suggestionCount,
    humanDraftSuggestionId,
    displayStatus: row.displayStatus ?? null,
  });

  return {
    id: translationId ? makeTargetRowId(translationId) : makeSourceRowId(sourceId ?? instanceId),
    translationId,
    sourceId,
    entryKey: row.entryKey ?? instanceId,
    entryPack: row.entryPack ?? dlcTag,
    sourceText,
    sourceLifecycle,
    sourceImportState: row.sourceImportState ?? null,
    targetImportState: row.targetImportState ?? null,
    sourceMissingSince: row.sourceMissingSince ?? null,
    sourceContentChanged: Boolean(row.sourceContentChanged),
    previousSourceText,
    currentSourceText: sourceText,
    sourceChangeSummary: {
      changed: Boolean(row.sourceContentChanged),
      missing: sourceLifecycle === 'missing',
      previousText: previousSourceText,
      currentText: sourceText,
    },
    translatedText,
    instanceId,
    dlcTag,
    sourceScopeKind: row.sourceScopeKind ?? 'pack',
    sourceScopeKey: row.sourceScopeKey ?? dlcTag,
    sourceLabel: row.sourceLabel ?? null,
    stringKey: row.stringKey ?? instanceId,
    englishText: sourceText,
    vietnameseText: translatedText,
    aiSuggestion: row.aiSuggestion ?? null,
    status: row.status ?? 'pending',
    displayStatus,
    hasSuggestions: suggestionCount > 0,
    aiProcessing,
    aiProcessingSuggestionId: row.aiProcessingSuggestionId ?? null,
    humanDraftSuggestionId,
    humanDraftText: row.humanDraftText ?? null,
    suggestionCount,
    confidenceScore: row.confidenceScore ?? null,
    version: row.version ?? 1,
    lastEditedBy: row.lastEditedBy ?? 'system',
    updatedAt: row.updatedAt ?? new Date(0),
    fileId: row.fileId ?? null,
    fileSlug: row.fileSlug ?? null,
    fileTitle: row.fileTitle ?? null,
  };
}
