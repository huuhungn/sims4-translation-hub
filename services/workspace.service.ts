import path from 'node:path';
import { db } from '@/db';
import {
  translations,
  lot51StringSources,
  projectSourceStrings,
  projectFiles,
  projects,
  translationVersions,
  auditLog,
  gameStringContexts,
} from '@/db/schema';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type { BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import type {
  CandidateScore,
  ProjectKind,
  ResolvedWorkspaceScope,
  SourceScopeKind,
  TranslationStatus,
  WorkspaceEmptyReason,
} from '@/types';
import { getGlossaryMatchesForText } from '@/services/glossary.service';
import { ensureDefaultWorkspaceAssignment } from '@/services/project.service';
import {
  getSemanticTranslationMatches,
  scheduleSemanticRemoval,
  scheduleSemanticSync,
  type SemanticScheduleResult,
} from '@/services/semantic-memory.service';
import { listWorkspaceOptions, type WorkspaceOptionDto } from '@/services/translation-suggestions.service';
import { currentSourceReviewSnapshotSql, currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues, WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import { writeStbl } from '@/lib/stbl-writer';
import { buildStblInstance, writeStblPackage } from '@/lib/package-writer';
import { buildModOverride, checkModOverride, englishTables, overrideFilename } from '@/scripts/release/mod-override';
import { readStbl, stripTestMarker, type StblResource } from '@/scripts/release/package-readback';
import { getLoadedGameVersion } from './game-string-context.service';
import { markTestStringIfFits } from '@/lib/test-package-marker';
import { buildReviewSignalWhere, type WorkspaceContentFilter } from '@/services/workspace-review-signal-sql';
import { isProtectedStatus, PROTECTED_STATUS_SQL_LIST } from '@/domain/translation-status';
import { unprotectedStatusSql } from '@/services/translation-status-sql';
import { buildVisibilityScoreSql, parseVisibilityOffset, type WorkspaceSort } from '@/services/workspace-visibility';
import { preflightStblEntries, type StblPreflightResult } from '@/lib/stbl-preflight';
import { normalizeWorkspaceVietnameseTextForSave } from '@/lib/workspace-save-text';
import { recordApprovalFeedback, recordBulkApprovalFeedback } from '@/services/feedback-loop.service';
import { listLintDismissals } from '@/services/lint-dismissal.service';
import type { LintDismissals } from '@/lib/lint-dismissal';

export type WorkspaceAiScoreFilter = 'all' | 'evaluated' | 'pending' | 'high_confidence' | 'low_confidence';
export { WORKSPACE_CONTENT_FILTERS, type WorkspaceContentFilter } from '@/services/workspace-review-signal-sql';
export { WORKSPACE_SORTS, type WorkspaceSort } from '@/services/workspace-visibility';

export interface WorkspaceListOptions {
  projectId?: string;
  fileId?: string;
  packs?: string[];
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  /** 'visibility' lists the strings players see most first; its cursor is the row offset. Default keeps the stored order. */
  sort?: WorkspaceSort;
  editorId?: string;
  search?: string;
  cursor?: string;
  page?: number;
  limit?: number;
  pageSize?: number;
  deferCounts?: boolean;
}

export interface WorkspaceBulkFilterInput {
  projectId?: string;
  fileId?: string;
  packs?: string[];
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  search?: string;
}

export interface WorkspaceBulkTranslationIdPage {
  resolvedScope: ResolvedWorkspaceScope;
  ids: number[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
}

interface WorkspaceFilterScope {
  resolvedScope: ResolvedWorkspaceScope;
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  search?: string;
}

export const WORKSPACE_DISPLAY_STATUSES = [
  'not_translated',
  'draft',
  'ai_suggested',
  'needs_review',
  'approved',
  'rejected',
] as const;

export type WorkspaceDisplayStatus = (typeof WORKSPACE_DISPLAY_STATUSES)[number];
export type WorkspaceStatusFilter = TranslationStatus | WorkspaceDisplayStatus;
export type WorkspaceSourceStateFilter =
  | 'active'
  | 'missing'
  | 'changed'
  | 'new'
  | 'target_new'
  | 'target_changed'
  | 'target_candidate_added'
  | 'target_unchanged';

export interface WorkspaceListItem {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
  sourceLifecycle: 'active' | 'missing';
  sourceImportState?: string | null;
  targetImportState?: string | null;
  sourceMissingSince: Date | null;
  sourceContentChanged: boolean;
  previousSourceText: string | null;
  currentSourceText: string;
  sourceChangeSummary: {
    changed: boolean;
    missing: boolean;
    previousText: string | null;
    currentText: string;
  };
  translatedText: string;
  instanceId: string;
  dlcTag: string;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  sourceLabel: string | null;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  displayStatus: WorkspaceDisplayStatus;
  hasSuggestions: boolean;
  aiProcessing: boolean;
  aiProcessingSuggestionId: number | null;
  humanDraftSuggestionId: number | null;
  humanDraftText: string | null;
  suggestionCount: number;
  confidenceScore: number | null;
  version: number;
  lastEditedBy: string;
  updatedAt: Date;
  fileId: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
}

export interface WorkspaceDetail extends WorkspaceListItem {
  projectId: string | null;
  projectKey: string | null;
  projectName: string | null;
  projectKind: ProjectKind | null;
  evaluationReason: string | null;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
  vectorContext: Array<{
    memoryId: number;
    englishText: string;
    vietnameseText: string;
    distance: number;
    sourceLabel: string | null;
    instanceId: string;
    dlcTag: string | null;
  }>;
  history: Array<{
    id: number;
    version: number;
    vietnameseText: string;
    editedBy: string;
    editSource: string;
    createdAt: Date;
  }>;
  options: WorkspaceOptionDto[];
  /** Lint warnings a reviewer dismissed that still hold for the saved text (see lib/lint-dismissal.ts). */
  lintDismissals: LintDismissals;
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
    isLocked?: boolean;
  }>;
  translationMemory: Array<{
    memoryId: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
    dlcTag: string | null;
    sourceLabel?: string | null;
    distance: number;
  }>;
}

interface WorkspaceStatusMutationResult {
  id: number;
  status: TranslationStatus;
  version: number;
  updatedAt: Date;
  semanticMemory?: SemanticScheduleResult;
}

interface WorkspaceBulkApproveResult {
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
  updated: WorkspaceStatusMutationResult[];
  /** Status each approved row had before this approve, so the workspace can undo it exactly. */
  previousStatuses: Array<{ id: number; status: TranslationStatus }>;
  semanticMemory?: SemanticBatchScheduleSummary;
}

interface WorkspaceBulkApprovalRevertResult {
  requestedCount: number;
  revertedCount: number;
  skippedCount: number;
  revertedIds: number[];
  updated: WorkspaceStatusMutationResult[];
  semanticMemory?: SemanticBatchScheduleSummary;
}

interface WorkspaceBulkUnapproveResult {
  requestedCount: number;
  unapprovedCount: number;
  skippedCount: number;
  unapprovedIds: number[];
  updated: WorkspaceStatusMutationResult[];
  semanticMemory?: SemanticBatchScheduleSummary;
}

interface SemanticBatchScheduleSummary {
  queuedCount: number;
  failedCount: number;
  results: SemanticScheduleResult[];
}

export interface WorkspaceStblExportResult {
  filename: string;
  projectId: string;
  fileSlug: string;
  recordCount: number;
  binary: Uint8Array;
  preflight: StblPreflightResult;
}

export interface WorkspacePackPreflight extends StblPreflightResult {
  fileId: string;
  fileSlug: string;
  title: string;
  exportableCount: number;
}

export interface WorkspaceMultiPackPreflight {
  packs: WorkspacePackPreflight[];
  errorCount: number;
  warningCount: number;
}

export interface WorkspacePackageBundleResult {
  filename: string;
  recordCount: number;
  packCount: number;
  skippedPacks: string[];
  warningCount: number;
  binary: Uint8Array;
}

export type WorkspaceAssignment = ResolvedWorkspaceScope;

function makeTargetRowId(id: number): string {
  return `target:${id}`;
}

function makeSourceRowId(sourceId: string): string {
  return `source:${sourceId}`;
}

function parseWorkspaceRowId(rowId: string | number): { kind: 'target'; id: number } | { kind: 'source'; sourceId: string } {
  if (typeof rowId === 'number') {
    return { kind: 'target', id: rowId };
  }

  const decoded = decodeURIComponent(String(rowId));
  if (/^\d+$/.test(decoded)) {
    return { kind: 'target', id: Number(decoded) };
  }
  if (decoded.startsWith('target:')) {
    const id = Number(decoded.slice('target:'.length));
    if (Number.isInteger(id) && id > 0) {
      return { kind: 'target', id };
    }
  }
  if (decoded.startsWith('source:')) {
    const sourceId = decoded.slice('source:'.length).trim();
    if (sourceId) {
      return { kind: 'source', sourceId };
    }
  }

  throw new ValidationError('Invalid workspace row id.');
}

export interface WorkspaceDictionarySyncResult {
  syncedCount: number;
  insertedCount: number;
  updatedCount: number;
  workspaceRowCount: number;
  scopeTotalAfterSync: number;
  resolvedScope: ResolvedWorkspaceScope;
  assignment: WorkspaceAssignment;
}

function getUniquePositiveIds(ids: number[]): number[] {
  return [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
}

function getPage(page?: number): number {
  return page && page > 0 ? page : 1;
}

function getPageSize(limit?: number): number {
  if (!limit || limit <= 0) return 100;
  return Math.min(limit, 1000);
}

function sanitizeExportFilename(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return normalized || 'translated_strings';
}

async function resolveWorkspaceAssignment(input: {
  projectId?: string;
  fileId?: string;
} = {}): Promise<WorkspaceAssignment> {
  if (!input.fileId && !input.projectId) {
    return ensureDefaultWorkspaceAssignment();
  }

  try {
    const [assignment] = await db
      .select({
        workspaceKind: projects.kind,
        projectId: projectFiles.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        fileId: projectFiles.id,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
        sourceScopeKind: projectFiles.sourceScopeKind,
        sourceScopeKey: projectFiles.sourceScopeKey,
        sourceLabel: projectFiles.title,
      })
      .from(projectFiles)
      .innerJoin(projects, eq(projectFiles.projectId, projects.id))
      .where(
        and(
          input.fileId ? eq(projectFiles.id, input.fileId) : undefined,
          input.projectId ? eq(projectFiles.projectId, input.projectId) : undefined
        )
      )
      .orderBy(asc(projectFiles.title))
      .limit(1);

    if (!assignment) {
      throw new NotFoundError('Workspace scope', input.fileId ?? input.projectId ?? 'default');
    }

    return assignment;
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(
      `Failed to resolve workspace assignment for file '${input.fileId ?? 'default'}'`,
      error
    );
  }
}

export function buildWorkspaceScopeWhere(scope: ResolvedWorkspaceScope) {
  return and(
    eq(translations.projectId, scope.projectId),
    eq(translations.fileId, scope.fileId),
    eq(translations.sourceScopeKind, scope.sourceScopeKind),
    eq(translations.sourceScopeKey, scope.sourceScopeKey)
  );
}

function anySuggestionExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and coalesce(ts."status", 'ready') = 'ready'
  )`;
}

function manualSuggestionExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and ts."source" = 'human'
      and coalesce(ts."status", 'ready') = 'ready'
      and ts."created_by" not like 'vietnamese-simple-import:%'
      and ts."created_by" not like 'dictionary-import:%'
  )`;
}

function aiProcessingExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and ts."source" = 'ai'
      and ts."status" = 'processing'
  )`;
}

function buildDisplayStatusSql() {
  const hasTargetText = sql`coalesce(${translations.vietnameseText}, '') <> ''`;
  const hasAiSuggestion = sql`coalesce(${translations.aiSuggestion}, '') <> ''`;

  return sql<WorkspaceDisplayStatus>`case
    when ${translations.id} is null then 'not_translated'
    when coalesce(${translations.vietnameseText}, '') = ''
      and coalesce(${translations.aiSuggestion}, '') = ''
      and not (${anySuggestionExistsSql()}) then 'not_translated'
    when ${translations.status} = 'approved' and ${hasTargetText} then 'approved'
    when ${translations.status} = 'needs_review' and ${hasTargetText} then 'needs_review'
    when ${translations.status} = 'human_edited' and ${hasTargetText} then 'draft'
    when ${manualSuggestionExistsSql()} then 'draft'
    when ${translations.status} = 'rejected' and ${hasTargetText} then 'rejected'
    when ${translations.status} = 'ai_translated' or ${hasAiSuggestion} then 'ai_suggested'
    else 'not_translated'
  end`;
}

function normalizeDisplayStatusFilter(status: WorkspaceStatusFilter): WorkspaceDisplayStatus {
  if (status === 'pending') return 'not_translated';
  if (status === 'human_edited') return 'draft';
  if (status === 'ai_translated') return 'ai_suggested';
  return status;
}

function buildDisplayStatusWhere(status: WorkspaceStatusFilter) {
  return sql`${buildDisplayStatusSql()} = ${normalizeDisplayStatusFilter(status)}`;
}

function buildDictionarySourceChangedWhere(scope: ResolvedWorkspaceScope) {
  return sql`(
    ${lot51StringSources.lastImportState} = 'changed'
    or exists (
      select 1
      from "translations" changed_translation
      where changed_translation."source_id" = ${lot51StringSources.id}
        and changed_translation."project_id" = ${scope.projectId}
        and changed_translation."file_id" = ${projectFiles.id}
        and changed_translation."target_locale" = ${WORKSPACE_TARGET_LOCALE}
        and changed_translation."source_scope_kind" = 'pack'
        and changed_translation."source_scope_key" = ${lot51StringSources.pack}
        and changed_translation."source_content_hash_at_last_edit" is not null
        and changed_translation."source_content_hash_at_last_edit" <> ${lot51StringSources.contentHash}
    )
  )`;
}

function buildDictionarySourceStateWhere(sourceState: WorkspaceSourceStateFilter, scope: ResolvedWorkspaceScope) {
  if (sourceState === 'changed') {
    return buildDictionarySourceChangedWhere(scope);
  }

  if (sourceState === 'new') {
    return eq(lot51StringSources.lastImportState, 'new');
  }

  if (sourceState.startsWith('target_')) {
    return eq(translations.lastTargetImportState, sourceState.replace(/^target_/, ''));
  }

  return eq(lot51StringSources.sourceLifecycle, sourceState);
}

function buildWorkspaceSourceStateWhere(sourceState: WorkspaceSourceStateFilter) {
  if (sourceState === 'changed') {
    return sql`(
      coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState}) = 'changed'
      or (
        ${translations.sourceContentHashAtLastEdit} is not null
        and coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash}) is not null
        and ${translations.sourceContentHashAtLastEdit} <> coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash})
      )
    )`;
  }

  if (sourceState === 'new') {
    return sql`coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState}) = 'new'`;
  }

  if (sourceState.startsWith('target_')) {
    return eq(translations.lastTargetImportState, sourceState.replace(/^target_/, ''));
  }

  return sql`coalesce(${lot51StringSources.sourceLifecycle}, ${projectSourceStrings.sourceLifecycle}, 'active') = ${sourceState}`;
}

function buildAiScoreWhere(aiScore: WorkspaceAiScoreFilter) {
  const hasScore = sql`(
    ${translations.confidenceScore} is not null
    or exists (
      select 1
      from jsonb_array_elements(coalesce(${translations.candidateScores}, '[]'::jsonb)) as score_item(value)
      where coalesce(score_item.value ->> 'scoreStatus', 'scored') <> 'not_scored'
    )
  )`;
  const scorePercent = sql<number | null>`coalesce(
    (
      select max(
        case
          when score_item.value ? 'absoluteScore'
            then nullif(score_item.value ->> 'absoluteScore', '')::numeric
          when score_item.value ? 'scorePercent'
            then nullif(score_item.value ->> 'scorePercent', '')::numeric
          when score_item.value ? 'score'
            then nullif(score_item.value ->> 'score', '')::numeric * 10
          else null
        end
      )
      from jsonb_array_elements(coalesce(${translations.candidateScores}, '[]'::jsonb)) as score_item(value)
      where coalesce(score_item.value ->> 'scoreStatus', 'scored') <> 'not_scored'
    ),
    ${translations.confidenceScore} * 10
  )`;

  if (aiScore === 'evaluated') {
    return hasScore;
  }
  if (aiScore === 'pending') {
    return or(isNull(translations.id), sql`not (${hasScore})`);
  }
  if (aiScore === 'high_confidence') {
    return and(hasScore, sql`${scorePercent} >= 85`);
  }
  if (aiScore === 'low_confidence') {
    return and(hasScore, sql`${scorePercent} < 85`);
  }
  return undefined;
}

export interface WorkspaceFocusResolveInput {
  translationId?: number;
  instanceId?: string;
  pack?: string;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string;
  projectId?: string;
  fileId?: string;
  editorId?: string;
}

export interface WorkspaceFocusResolveResult {
  rowId: string;
  item: WorkspaceListItem;
  matchedBy: 'translation_id' | 'instance_id_translation' | 'instance_id_source';
}

function buildContentWhere(content: WorkspaceContentFilter, sourceText: SQL) {
  if (content === 'long_target' || content === 'same_as_source') {
    return buildReviewSignalWhere(content, sourceText);
  }
  if (content === 'empty') {
    return or(isNull(translations.id), isNull(translations.vietnameseText), eq(translations.vietnameseText, ''));
  }
  if (content === 'has_content') {
    return and(isNotNull(translations.vietnameseText), ne(translations.vietnameseText, ''));
  }
  return undefined;
}

const WORKSPACE_INSTANCE_SEARCH_RE = /^(?:0x)?[0-9a-f]{8,16}$/i;

function parseWorkspaceInstanceSearch(search: string): { full: string; short: string } | null {
  const trimmed = search.trim();
  if (!WORKSPACE_INSTANCE_SEARCH_RE.test(trimmed)) {
    return null;
  }

  const body = trimmed.replace(/^0x/i, '').toUpperCase();
  return {
    full: `0x${body}`,
    short: body.length > 8 ? body.slice(-8) : body,
  };
}

function compactSqlClauses(clauses: Array<SQL | undefined>): SQL[] {
  return clauses.filter((clause): clause is SQL => clause !== undefined);
}

function buildWorkspaceTranslationSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(translations.instanceId, instanceSearch.full),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = `%${search}%`;
  return or(
    ilike(translations.instanceId, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`
  );
}

function buildWorkspaceApprovedSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(translations.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceIdShort, instanceSearch.short),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = `%${search}%`;
  return or(
    ilike(translations.instanceId, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`,
    ilike(lot51StringSources.value, wildcard)
  );
}

function buildVanillaSourceSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(lot51StringSources.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceIdShort, instanceSearch.short),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = `%${search}%`;
  return or(
    ilike(lot51StringSources.instanceId, wildcard),
    ilike(lot51StringSources.instanceIdShort, wildcard),
    ilike(lot51StringSources.value, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`
  );
}

function buildWorkspaceWhereClause(scope: WorkspaceFilterScope) {
  const whereClauses = [];
  whereClauses.push(buildWorkspaceScopeWhere(scope.resolvedScope));

  if (scope.status) {
    const statusWhere = buildDisplayStatusWhere(scope.status);
    if (statusWhere) {
      whereClauses.push(statusWhere);
    }
  }

  if (scope.sourceState) {
    whereClauses.push(buildWorkspaceSourceStateWhere(scope.sourceState));
  }

  if (scope.aiScore) {
    const aiWhere = buildAiScoreWhere(scope.aiScore);
    if (aiWhere) whereClauses.push(aiWhere);
  }

  if (scope.content) {
    // Same source text the row and its badge show. Every query that passes a content filter here left-joins
    // lot51StringSources on translations.sourceId (list, counts, bulk ids); bulk delete passes no content filter.
    const contentWhere = buildContentWhere(
      scope.content,
      sql`coalesce(${lot51StringSources.value}, ${translations.englishText})`
    );
    if (contentWhere) whereClauses.push(contentWhere);
  }

  const trimmedSearch = scope.search?.trim();
  if (trimmedSearch) {
    const searchWhere = buildWorkspaceTranslationSearchWhere(trimmedSearch);
    if (searchWhere) whereClauses.push(searchWhere);
  }

  if (whereClauses.length === 0) return undefined;
  if (whereClauses.length === 1) return whereClauses[0];
  return and(...whereClauses);
}

function buildVanillaSourceWhereClause(scope: WorkspaceFilterScope & { packs?: string[] }) {
  const whereClauses = [
    inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME)),
  ];
  const packs = [...new Set((scope.packs ?? []).map((pack) => pack.trim()).filter(Boolean))];

  if (scope.packs && packs.length === 0) {
    whereClauses.push(sql`false`);
  } else if (packs.length > 0) {
    whereClauses.push(inArray(lot51StringSources.pack, packs));
  }

  if (scope.status) {
    const statusWhere = buildDisplayStatusWhere(scope.status);
    if (statusWhere) {
      whereClauses.push(statusWhere);
    }
  }

  if (scope.sourceState) {
    whereClauses.push(buildDictionarySourceStateWhere(scope.sourceState, scope.resolvedScope));
  }

  if (scope.aiScore) {
    const aiWhere = buildAiScoreWhere(scope.aiScore);
    if (aiWhere) whereClauses.push(aiWhere);
  }

  if (scope.content) {
    const contentWhere = buildContentWhere(
      scope.content,
      sql`coalesce(${lot51StringSources.value}, ${translations.englishText})`
    );
    if (contentWhere) whereClauses.push(contentWhere);
  }

  const trimmedSearch = scope.search?.trim();
  if (trimmedSearch) {
    const searchWhere = buildVanillaSourceSearchWhere(trimmedSearch);
    if (searchWhere) whereClauses.push(searchWhere);
  }

  return and(...whereClauses);
}

function buildVanillaSourceFileJoin(scope: ResolvedWorkspaceScope) {
  return and(
    eq(projectFiles.projectId, scope.projectId),
    eq(projectFiles.sourceScopeKind, 'pack'),
    eq(projectFiles.sourceScopeKey, lot51StringSources.pack)
  );
}

function buildVanillaTargetJoinForSource(scope: ResolvedWorkspaceScope) {
  return and(
    eq(translations.sourceId, lot51StringSources.id),
    eq(translations.projectId, scope.projectId),
    eq(translations.fileId, projectFiles.id),
    eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
    eq(translations.sourceScopeKind, 'pack'),
    eq(translations.sourceScopeKey, lot51StringSources.pack)
  );
}

function vanillaCountNeedsTargetJoin(options: WorkspaceListOptions): boolean {
  return Boolean(
    options.status ||
      (options.sourceState && options.sourceState.startsWith('target_')) ||
      (options.aiScore && options.aiScore !== 'all') ||
      (options.content && options.content !== 'all') ||
      options.search?.trim()
  );
}

function vanillaCountHasVisibleFilter(options: WorkspaceListOptions): boolean {
  return Boolean(
    options.status ||
      options.sourceState ||
      (options.aiScore && options.aiScore !== 'all') ||
      (options.content && options.content !== 'all') ||
      options.search?.trim()
  );
}

type WorkspaceSourceCursor = {
  pack: string;
  instanceId: string;
  sourceId: string;
};

function encodeWorkspaceSourceCursor(row: WorkspaceSourceCursor): string {
  return Buffer.from(JSON.stringify(row), 'utf8').toString('base64url');
}

function decodeWorkspaceSourceCursor(cursor?: string | null): WorkspaceSourceCursor | null {
  if (!cursor) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<WorkspaceSourceCursor>;
    if (!parsed.pack || !parsed.instanceId || !parsed.sourceId) {
      return null;
    }

    return {
      pack: parsed.pack,
      instanceId: parsed.instanceId,
      sourceId: parsed.sourceId,
    };
  } catch {
    return null;
  }
}

function buildWorkspaceSourceCursorWhere(cursor: WorkspaceSourceCursor | null) {
  if (!cursor) {
    return undefined;
  }

  return or(
    gt(lot51StringSources.pack, cursor.pack),
    and(eq(lot51StringSources.pack, cursor.pack), gt(lot51StringSources.instanceId, cursor.instanceId)),
    and(
      eq(lot51StringSources.pack, cursor.pack),
      eq(lot51StringSources.instanceId, cursor.instanceId),
      gt(lot51StringSources.id, cursor.sourceId)
    )
  );
}

function buildSuggestionSelects(editorId = 'admin@sims4.local') {
  return {
    displayStatus: buildDisplayStatusSql(),
    suggestionCount: sql<number>`coalesce((
      select count(*)::int
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and coalesce(ts."status", 'ready') = 'ready'
    ), 0)`,
    aiProcessing: sql<boolean>`${aiProcessingExistsSql()}`,
    aiProcessingSuggestionId: sql<number | null>`(
      select ts."id"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'ai'
        and ts."status" = 'processing'
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
    humanDraftSuggestionId: sql<number | null>`(
      select ts."id"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'human'
        and coalesce(ts."status", 'ready') = 'ready'
        and ts."created_by" = ${editorId}
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
    humanDraftText: sql<string | null>`(
      select ts."suggested_text"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'human'
        and coalesce(ts."status", 'ready') = 'ready'
        and ts."created_by" = ${editorId}
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
  };
}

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

function toWorkspaceListItem(row: {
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

async function scheduleSemanticRemovalBatch(ids: number[]) {
  if (ids.length === 0) {
    return;
  }

  const chunkSize = 100;
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    await Promise.all(chunk.map((translationId) => scheduleSemanticRemoval(translationId)));
  }
}

function summarizeSemanticScheduleResults(results: SemanticScheduleResult[]): SemanticBatchScheduleSummary {
  return {
    queuedCount: results.filter((result) => result.status === 'queued').length,
    failedCount: results.filter((result) => result.status === 'failed').length,
    results,
  };
}

export async function syncWorkspaceFromDictionary(fileId?: string): Promise<WorkspaceDictionarySyncResult> {
  const assignment = await resolveWorkspaceAssignment({ fileId });

  if (assignment.workspaceKind !== 'vanilla' || assignment.sourceScopeKind !== 'pack') {
    throw new ValidationError('Dictionary sync is only supported for vanilla pack-scoped workspace files.');
  }

  try {
    const englishQueryValues = getLocaleQueryValues(DEFAULT_LOCALE_NAME);
    const sourceRows = await db
      .select({
        instanceId: lot51StringSources.instanceId,
        value: lot51StringSources.value,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.lang, englishQueryValues),
          eq(lot51StringSources.pack, assignment.sourceScopeKey)
        )
      )
      .orderBy(asc(lot51StringSources.instanceId), asc(lot51StringSources.pack));

    console.log('[WorkspaceSync] Starting vanilla dictionary sync', {
      projectId: assignment.projectId,
      fileId: assignment.fileId,
      fileSlug: assignment.fileSlug,
      fileTitle: assignment.fileTitle,
      englishSourceCount: sourceRows.length,
    });

    const [workspaceCountRow] = await db
      .select({
        total: count(),
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.lang, englishQueryValues),
          eq(lot51StringSources.pack, assignment.sourceScopeKey)
        )
      );
    const workspaceRowCount = Number(workspaceCountRow?.total ?? 0);

    console.log('[WorkspaceSync] Completed vanilla dictionary sync', {
      projectId: assignment.projectId,
      fileId: assignment.fileId,
      fileSlug: assignment.fileSlug,
      fileTitle: assignment.fileTitle,
      englishSourceCount: sourceRows.length,
      insertedCount: 0,
      updatedCount: 0,
      workspaceRowCount,
    });

    return {
      syncedCount: sourceRows.length,
      insertedCount: 0,
      updatedCount: 0,
      workspaceRowCount,
      scopeTotalAfterSync: workspaceRowCount,
      resolvedScope: assignment,
      assignment,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError('Failed to sync workspace rows from dictionary sources', error);
  }
}

async function loadStblExportRows(fileId: string) {
  const [file] = await db
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      slug: projectFiles.slug,
      title: projectFiles.title,
    })
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);

  if (!file) {
    throw new NotFoundError('Workspace file', fileId);
  }

  const rows = await db
    .select({
      instanceId: translations.instanceId,
      vietnameseText: translations.vietnameseText,
      // Preflight compares with the current source: english_text keeps the text from the last edit, so it goes stale
      // when the source changes (a source that gained a <font> tag would flag the matching translation).
      sourceText: currentSourceTextAtReviewSql(),
    })
    .from(translations)
    .where(
      and(
        eq(translations.fileId, fileId),
        eq(translations.status, 'approved'),
        sql`(
          (
            ${translations.sourceId} is not null
            and exists (
              select 1
              from "lot51_string_sources" lss
              where lss."id" = ${translations.sourceId}
                and coalesce(lss."source_lifecycle", 'active') = 'active'
            )
          )
          or (
            ${translations.sourceId} is null
            and exists (
              select 1
              from "project_source_strings" pss
              where pss."file_id" = ${translations.fileId}
                and pss."instance_id" = ${translations.instanceId}
                and pss."source_scope_kind" = ${translations.sourceScopeKind}
                and pss."source_scope_key" = ${translations.sourceScopeKey}
                and coalesce(pss."source_lifecycle", 'active') = 'active'
            )
          )
        )`
      )
    )
    // Duplicate keys: the later row overwrites, so order ties by recency to make the newest approved row win.
    .orderBy(asc(translations.instanceId), asc(translations.updatedAt), asc(translations.id));

  return { file, rows };
}

async function buildStblExport(fileId: string) {
  const { file, rows } = await loadStblExportRows(fileId);
  const preflight = preflightStblEntries(
    rows.map((row) => ({
      instanceId: row.instanceId,
      sourceText: row.sourceText ?? undefined,
      targetText: row.vietnameseText,
    }))
  );
  const exportableRows = rows.filter((row) => row.vietnameseText.trim().length > 0);

  return { file, preflight, exportableRows };
}

function buildPackageInstance(projectId: string, fileSlug: string): bigint {
  return buildStblInstance(`sims4-translation-hub:${projectId}:${fileSlug}`);
}

// Test mode runs after preflight so it never changes preflight results; the marker is applied once, here.
function toStblEntries(rows: Array<{ instanceId: string; vietnameseText: string }>, testMode: boolean) {
  return rows.map((row) => ({
    instance_id: row.instanceId,
    text: testMode ? markTestStringIfFits(row.instanceId, row.vietnameseText) : row.vietnameseText,
  }));
}

const TEST_FILENAME_SUFFIX = '-TEST';

/** "_20261212_g1.130.60.1030": export date (Vietnam time) and the game build the hub's string contexts came from. */
async function exportFilenameStamp(): Promise<string> {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()).replace(/-/g, '');
  const version = await getLoadedGameVersion().catch(() => null);
  return `_${date}${version ? `_g${version}` : ''}`;
}

export async function exportWorkspaceStbl(fileId: string, testMode = false): Promise<WorkspaceStblExportResult> {
  try {
    const { file, preflight, exportableRows } = await buildStblExport(fileId);

    if (preflight.errorCount > 0) {
      const details = preflight.issues
        .filter((issue) => issue.severity === 'error')
        .slice(0, 3)
        .map((issue) => `${issue.instanceId}: ${issue.message}`)
        .join(' ');
      throw new ValidationError(
        `STBL export of ${file.slug} blocked by ${preflight.errorCount} preflight error(s). ${details} Run the export with preflight=1 for the full list.`
      );
    }

    if (exportableRows.length === 0) {
      throw new ValidationError('No approved translations are available to export for this workspace file.');
    }

    return {
      filename: `${sanitizeExportFilename(file.slug || file.title)}${testMode ? TEST_FILENAME_SUFFIX : ''}.stbl`,
      projectId: file.projectId,
      fileSlug: file.slug,
      recordCount: exportableRows.length,
      binary: writeStbl(toStblEntries(exportableRows, testMode)),
      preflight,
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(`Failed to export STBL for workspace file '${fileId}'`, error);
  }
}

export async function exportWorkspacePackage(fileId: string, testMode = false): Promise<WorkspaceStblExportResult> {
  const exported = await exportWorkspaceStbl(fileId, testMode);

  return {
    ...exported,
    filename: exported.filename.replace(/(-TEST)?\.stbl$/, `${await exportFilenameStamp()}$1.package`),
    binary: writeStblPackage([
      { stbl: exported.binary, instance: buildPackageInstance(exported.projectId, exported.fileSlug) },
    ]),
  };
}

/**
 * A mod's translation as an override of the mod's own English tables (scripts/release/mod-override.ts). The hub does
 * not store a mod's table group and instance, so they come from the mod's .package uploaded with the request.
 */
export async function exportWorkspaceModOverride(
  fileId: string,
  modPackage: Uint8Array,
  modFilename: string,
  testMode = false
): Promise<WorkspaceStblExportResult> {
  let tables: StblResource[];
  try {
    tables = englishTables(modPackage);
  } catch (error) {
    throw new ValidationError(`${modFilename} is not a readable .package: ${error instanceof Error ? error.message : error}`);
  }
  if (tables.length === 0) throw new ValidationError(`${modFilename} has no English string table to override.`);

  const [file] = await db
    .select({ sourceScopeKind: projectFiles.sourceScopeKind })
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);
  if (!file) throw new NotFoundError('Workspace file', fileId);
  if (file.sourceScopeKind !== 'mod_file') {
    throw new ValidationError('Only a mod file exports as an override of a mod package; export game packs as usual.');
  }

  const exported = await exportWorkspaceStbl(fileId, testMode);
  const hub = readStbl(exported.binary);
  // The override must hold the unmarked approved text; the test variant's markers are checked on top of it.
  const expected = testMode
    ? new Map([...hub].map(([key, text]) => [key, stripTestMarker(key, text)]))
    : hub;
  const built = buildModOverride(tables, hub);
  const check = checkModOverride(built.binary, tables, expected, testMode);
  if (!check.ok || built.unusedKeys.length > 0) {
    const counts = [
      `${check.tables}/${tables.length} tables`,
      `${check.missing.length} missing`,
      `${check.mismatch.length} mismatched`,
      `${check.extra.length} extra`,
      `${check.notInMod.length} approved keys not in the mod`,
      ...(testMode ? [`${check.unmarked}/${check.translated} without the test marker`] : []),
    ].join(', ');
    throw new ValidationError(
      `The override for ${modFilename} failed its readback check (${counts}). Is this the mod version the strings were imported from?`
    );
  }

  // The name only labels the download; keep it to plain characters so it is safe in a header.
  const modName =
    path.basename(modFilename, path.extname(modFilename)).replace(/[^A-Za-z0-9._ -]+/g, '_') ||
    sanitizeExportFilename(exported.fileSlug);
  return {
    ...exported,
    filename: overrideFilename(`${modName}.package`, testMode),
    recordCount: built.replaced,
    binary: built.binary,
  };
}

/** Combined preflight report for several pack files, one entry per pack in the given order. */
export async function preflightWorkspacePacks(fileIds: string[]): Promise<WorkspaceMultiPackPreflight> {
  try {
    const packs: WorkspacePackPreflight[] = [];
    // Sequential on purpose: each pack runs its own export query against a large table.
    for (const fileId of fileIds) {
      const { file, preflight, exportableRows } = await buildStblExport(fileId);
      packs.push({ ...preflight, fileId, fileSlug: file.slug, title: file.title, exportableCount: exportableRows.length });
    }

    return {
      packs,
      errorCount: packs.reduce((sum, pack) => sum + pack.errorCount, 0),
      warningCount: packs.reduce((sum, pack) => sum + pack.warningCount, 0),
    };
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError('Failed to run STBL preflight for the selected packs', error);
  }
}

/** One .package holding one STBL resource per pack, so a single file installs every selected pack. */
export async function exportWorkspacePackageBundle(
  fileIds: string[],
  testMode = false
): Promise<WorkspacePackageBundleResult> {
  try {
    const packs = [];
    for (const fileId of fileIds) {
      packs.push(await buildStblExport(fileId));
    }

    const blocked = packs.filter((pack) => pack.preflight.errorCount > 0);
    if (blocked.length > 0) {
      const names = blocked.map((pack) => `${pack.file.slug} (${pack.preflight.errorCount})`).join(', ');
      const details = blocked
        .flatMap((pack) =>
          pack.preflight.issues
            .filter((issue) => issue.severity === 'error')
            .map((issue) => `${pack.file.slug} ${issue.instanceId}: ${issue.message}`)
        )
        .slice(0, 3)
        .join(' ');
      throw new ValidationError(
        `Package export blocked by preflight errors in ${blocked.length} pack(s): ${names}. ${details} Run the export with preflight=1 for the full report.`
      );
    }

    const exportable = packs.filter((pack) => pack.exportableRows.length > 0);
    if (exportable.length === 0) {
      throw new ValidationError('No approved translations are available to export for the selected packs.');
    }

    return {
      filename: `sims4_translation_hub_${exportable.length}_packs${await exportFilenameStamp()}${testMode ? TEST_FILENAME_SUFFIX : ''}.package`,
      recordCount: exportable.reduce((sum, pack) => sum + pack.exportableRows.length, 0),
      packCount: exportable.length,
      skippedPacks: packs.filter((pack) => pack.exportableRows.length === 0).map((pack) => pack.file.slug),
      warningCount: packs.reduce((sum, pack) => sum + pack.preflight.warningCount, 0),
      binary: writeStblPackage(
        exportable.map((pack) => ({
          stbl: writeStbl(toStblEntries(pack.exportableRows, testMode)),
          instance: buildPackageInstance(pack.file.projectId, pack.file.slug),
        }))
      ),
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError('Failed to export a package for the selected packs', error);
  }
}

export async function preflightWorkspaceStbl(fileId: string): Promise<StblPreflightResult> {
  try {
    return (await buildStblExport(fileId)).preflight;
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(`Failed to run STBL preflight for workspace file '${fileId}'`, error);
  }
}

export async function listWorkspaceStrings(options: WorkspaceListOptions = {}): Promise<{
  resolvedScope: ResolvedWorkspaceScope;
  data: WorkspaceListItem[];
  nextCursor: string | null;
  hasMore: boolean;
  page: number;
  pageSize: number;
  total: number;
  scopeTotal: number;
  filteredTotal: number;
  emptyReason: WorkspaceEmptyReason;
  totalPages: number;
  countsDeferred?: boolean;
}> {
  const page = getPage(options.page);
  const pageSize = getPageSize(options.limit ?? options.pageSize);
  const visibilitySort = options.sort === 'visibility';
  const offset = (visibilitySort ? parseVisibilityOffset(options.cursor) : null) ?? (page - 1) * pageSize;
  // Joined only for the visibility sort, so the default query stays as it was.
  const withVisibilityJoin = <T extends PgSelect>(query: T, key: SQLWrapper): T =>
    (visibilitySort ? query.leftJoin(gameStringContexts, eq(gameStringContexts.stringKey, key)) : query) as T;
  const visibilityOrder = (scope: SQLWrapper, text: SQLWrapper) =>
    visibilitySort ? [desc(buildVisibilityScoreSql({ scope, text, contexts: gameStringContexts.contexts }))] : [];

	  try {
	    const resolvedScope = await resolveWorkspaceAssignment({
	      projectId: options.projectId,
	      fileId: options.fileId,
	    });
    const suggestionSelects = buildSuggestionSelects(options.editorId);

    if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
      const deferCounts = options.deferCounts === true;
      const approvedTargetFirst =
        options.status === 'approved' &&
        !options.sourceState &&
        (!options.content || options.content === 'all' || options.content === 'has_content');

      if (approvedTargetFirst) {
        const packs = [...new Set((options.packs ?? []).map((pack) => pack.trim()).filter(Boolean))];
        const whereClauses = [
          eq(translations.projectId, resolvedScope.projectId),
          eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
          eq(translations.sourceScopeKind, 'pack'),
          eq(translations.status, 'approved'),
          isNotNull(translations.vietnameseText),
          ne(translations.vietnameseText, ''),
        ];

        if (options.packs && packs.length === 0) {
          whereClauses.push(sql`false`);
        } else if (packs.length > 0) {
          whereClauses.push(inArray(translations.sourceScopeKey, packs));
        }

        if (options.aiScore) {
          const aiWhere = buildAiScoreWhere(options.aiScore);
          if (aiWhere) whereClauses.push(aiWhere);
        }

        const trimmedSearch = options.search?.trim();
        if (trimmedSearch) {
          const searchWhere = buildWorkspaceApprovedSearchWhere(trimmedSearch);
          if (searchWhere) whereClauses.push(searchWhere);
        }

        const approvedWhere = and(...whereClauses);
        const rowsBase = db
          .select({
            id: translations.id,
            sourceId: translations.sourceId,
            dictionarySourceId: lot51StringSources.id,
            entryKey: translations.entryKey,
            entryPack: translations.entryPack,
            sourceInstanceId: lot51StringSources.instanceId,
            instanceId: translations.instanceId,
            sourcePack: lot51StringSources.pack,
            dlcTag: translations.dlcTag,
            sourceScopeKind: translations.sourceScopeKind,
            sourceScopeKey: translations.sourceScopeKey,
            sourceLabel: sql<string | null>`coalesce(${translations.sourceLabel}, ${projectFiles.title})`,
            stringKey: translations.stringKey,
            sourceText: sql<string>`coalesce(${lot51StringSources.value}, ${translations.englishText})`,
            sourceTextAtLastReview: translations.sourceTextAtLastReview,
            sourceLifecycle: sql<string>`coalesce(${lot51StringSources.sourceLifecycle}, 'active')`,
            sourceImportState: lot51StringSources.lastImportState,
            targetImportState: translations.lastTargetImportState,
            sourceMissingSince: lot51StringSources.missingSince,
            sourceContentChanged: sql<boolean>`case
              when ${translations.sourceContentHashAtLastEdit} is null then false
              when ${lot51StringSources.contentHash} is null then false
              else ${translations.sourceContentHashAtLastEdit} <> ${lot51StringSources.contentHash}
            end`,
            englishText: translations.englishText,
            vietnameseText: translations.vietnameseText,
            aiSuggestion: translations.aiSuggestion,
            status: translations.status,
            ...suggestionSelects,
            confidenceScore: translations.confidenceScore,
            version: translations.version,
            lastEditedBy: translations.lastEditedBy,
            updatedAt: translations.updatedAt,
            fileId: projectFiles.id,
            fileSlug: projectFiles.slug,
            fileTitle: projectFiles.title,
          })
          .from(translations)
          .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
          .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
          .$dynamic();
        const rowsQuery = withVisibilityJoin(rowsBase, translations.instanceId)
          .where(approvedWhere)
          .orderBy(
            ...visibilityOrder(translations.sourceScopeKey, translations.englishText),
            asc(translations.sourceScopeKey),
            asc(translations.instanceId),
            asc(translations.id)
          )
          .limit(pageSize + 1)
          .offset(offset);

        const [rows, filteredCountRows] = deferCounts
          ? [await rowsQuery, []]
          : await Promise.all([
              rowsQuery,
              db.select({ total: count() }).from(translations).leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id)).where(approvedWhere),
            ]);

        const visibleRows = rows.slice(0, pageSize);
        const hasMore = rows.length > pageSize;
        const inferredTotal = offset + visibleRows.length + (hasMore ? 1 : 0);
        const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
        const lastRow = visibleRows.at(-1);
        const nextCursor = hasMore && visibilitySort
          ? String(offset + visibleRows.length)
          : hasMore && lastRow?.sourcePack && lastRow.sourceInstanceId && lastRow.dictionarySourceId
          ? encodeWorkspaceSourceCursor({
              pack: lastRow.sourcePack,
              instanceId: lastRow.sourceInstanceId,
              sourceId: lastRow.dictionarySourceId,
            })
          : null;

        return {
          resolvedScope,
          data: visibleRows.map(toWorkspaceListItem),
          nextCursor,
          hasMore,
          page,
          pageSize,
          total: filteredTotal,
          scopeTotal: filteredTotal,
          filteredTotal,
          emptyReason: filteredTotal > 0 ? 'none' : 'filtered',
          totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(filteredTotal / pageSize)),
          countsDeferred: deferCounts,
        };
      }

      const baseSourceWhere = buildVanillaSourceWhereClause({ resolvedScope, packs: options.packs });
      const visibleWhere = buildVanillaSourceWhereClause({
        resolvedScope,
        packs: options.packs,
        status: options.status,
        sourceState: options.sourceState,
        aiScore: options.aiScore,
        content: options.content,
        search: options.search,
      });
      const decodedCursor = decodeWorkspaceSourceCursor(options.cursor);
      const cursorWhere = buildWorkspaceSourceCursorWhere(decodedCursor);
      const visibleWithCursor = cursorWhere ? and(visibleWhere, cursorWhere) : visibleWhere;
      const pageOffset = decodedCursor ? 0 : offset;

      // Without target-side filters, pick the page's source ids first, so translations and the
      // per-row subqueries are joined for one page instead of every string in the packs.
      const sourceOnlyFilters =
        !options.status && !options.sourceState && !options.aiScore && !options.content && !options.search?.trim();
      // Known cost: the visibility sort scores every row of the scope (about 1.2 s a page on 167k rows), so it cannot
      // pick the page's source ids first; a stored score would fix that.
      const pageSourceIds = sourceOnlyFilters && !visibilitySort
        ? (
            await db
              .select({ id: lot51StringSources.id })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .where(visibleWithCursor)
              .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
              .limit(pageSize + 1)
              .offset(pageOffset)
          ).map((row) => row.id)
        : null;

      const rowsBase = db
        .select({
          id: translations.id,
          sourceId: translations.sourceId,
          dictionarySourceId: lot51StringSources.id,
          entryKey: translations.entryKey,
          entryPack: translations.entryPack,
          sourceInstanceId: lot51StringSources.instanceId,
          instanceId: translations.instanceId,
          sourcePack: lot51StringSources.pack,
          dlcTag: translations.dlcTag,
          sourceScopeKind: translations.sourceScopeKind,
          sourceScopeKey: translations.sourceScopeKey,
          sourceLabel: sql<string | null>`coalesce(${translations.sourceLabel}, ${projectFiles.title})`,
          stringKey: translations.stringKey,
          sourceText: lot51StringSources.value,
          sourceTextAtLastReview: translations.sourceTextAtLastReview,
          sourceLifecycle: lot51StringSources.sourceLifecycle,
          sourceImportState: lot51StringSources.lastImportState,
          targetImportState: translations.lastTargetImportState,
          sourceMissingSince: lot51StringSources.missingSince,
          sourceContentChanged: sql<boolean>`case
            when ${translations.id} is null then false
            when ${translations.sourceContentHashAtLastEdit} is null then false
            else ${translations.sourceContentHashAtLastEdit} <> ${lot51StringSources.contentHash}
          end`,
          englishText: translations.englishText,
          vietnameseText: translations.vietnameseText,
          aiSuggestion: translations.aiSuggestion,
          status: translations.status,
          ...suggestionSelects,
          confidenceScore: translations.confidenceScore,
          version: translations.version,
          lastEditedBy: translations.lastEditedBy,
          updatedAt: translations.updatedAt,
          fileId: projectFiles.id,
          fileSlug: projectFiles.slug,
          fileTitle: projectFiles.title,
        })
        .from(lot51StringSources)
        .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
        .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
        .$dynamic();
      const rowsQuery = withVisibilityJoin(rowsBase, lot51StringSources.instanceId)
        .where(pageSourceIds ? inArray(lot51StringSources.id, pageSourceIds) : visibleWithCursor)
        .orderBy(
          ...visibilityOrder(lot51StringSources.pack, lot51StringSources.value),
          asc(lot51StringSources.pack),
          asc(lot51StringSources.instanceId),
          asc(lot51StringSources.id)
        )
        .limit(pageSize + 1)
        .offset(pageSourceIds ? 0 : pageOffset);

      const [rows, scopeCountRows, filteredCountRows] = deferCounts
        ? [await rowsQuery, [], []]
        : await Promise.all([
            rowsQuery,
            db
              .select({ total: count() })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
              .where(baseSourceWhere),
            db
              .select({ total: count() })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
              .where(visibleWhere),
          ]);

      const visibleRows = rows.slice(0, pageSize);
      const hasMore = rows.length > pageSize;
      const inferredTotal = offset + visibleRows.length + (hasMore ? 1 : 0);
      const scopeTotal = deferCounts ? inferredTotal : Number(scopeCountRows[0]?.total ?? 0);
      const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
      const total = filteredTotal;
      const lastRow = visibleRows.at(-1);
      const nextCursor = hasMore && visibilitySort
        ? String(offset + visibleRows.length)
        : hasMore && lastRow
        ? encodeWorkspaceSourceCursor({
            pack: lastRow.sourcePack,
            instanceId: lastRow.sourceInstanceId,
            sourceId: lastRow.dictionarySourceId,
          })
        : null;
      const hasFilters =
        Boolean(options.status) ||
        Boolean(options.sourceState) ||
        Boolean(options.aiScore && options.aiScore !== 'all') ||
        Boolean(options.content && options.content !== 'all') ||
        Boolean(options.search?.trim());
      const emptyReason: WorkspaceEmptyReason =
        filteredTotal > 0
          ? 'none'
          : scopeTotal > 0
            ? 'filtered'
            : hasFilters
              ? 'filtered'
              : 'truly_empty';

      return {
        resolvedScope,
        data: visibleRows.map(toWorkspaceListItem),
        nextCursor,
        hasMore,
        page,
        pageSize,
        total,
        scopeTotal,
        filteredTotal,
        emptyReason,
        totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(total / pageSize)),
        countsDeferred: deferCounts,
      };
    }

    const baseScopeWhere = buildWorkspaceScopeWhere(resolvedScope);
    const visibleWhere = buildWorkspaceWhereClause({
      resolvedScope,
      status: options.status,
      sourceState: options.sourceState,
      aiScore: options.aiScore,
      content: options.content,
      search: options.search,
    });

    const legacyCursor = options.cursor ? Number(options.cursor) : null;
    const legacyOffset = legacyCursor && Number.isFinite(legacyCursor) ? Math.max(0, legacyCursor) : offset;

    const deferCounts = options.deferCounts === true;
    const rowsBase = db
      .select({
        id: translations.id,
        sourceId: translations.sourceId,
        entryKey: translations.entryKey,
        entryPack: translations.entryPack,
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        sourceLabel: translations.sourceLabel,
        stringKey: translations.stringKey,
        sourceText: sql<string>`coalesce(${lot51StringSources.value}, ${translations.englishText})`,
        sourceTextAtLastReview: translations.sourceTextAtLastReview,
        sourceLifecycle: sql<string>`coalesce(${lot51StringSources.sourceLifecycle}, ${projectSourceStrings.sourceLifecycle}, 'active')`,
        sourceImportState: sql<string | null>`coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState})`,
        targetImportState: translations.lastTargetImportState,
        sourceMissingSince: sql<Date | null>`coalesce(${lot51StringSources.missingSince}, ${projectSourceStrings.missingSince})`,
        sourceContentChanged: sql<boolean>`case
          when ${translations.sourceContentHashAtLastEdit} is null then false
          when coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash}) is null then false
          else ${translations.sourceContentHashAtLastEdit} <> coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash})
        end`,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        status: translations.status,
        ...suggestionSelects,
        confidenceScore: translations.confidenceScore,
        version: translations.version,
        lastEditedBy: translations.lastEditedBy,
        updatedAt: translations.updatedAt,
        fileId: translations.fileId,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
      })
      .from(translations)
      .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
      .leftJoin(
        projectSourceStrings,
        and(
          eq(projectSourceStrings.fileId, translations.fileId),
          eq(projectSourceStrings.instanceId, translations.instanceId),
          eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
          eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
        )
      )
      .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
      .$dynamic();
    const rowsQuery = withVisibilityJoin(rowsBase, translations.instanceId)
      .where(visibleWhere)
      .orderBy(
        ...visibilityOrder(translations.sourceScopeKey, translations.englishText),
        asc(translations.id)
      )
      .limit(pageSize + (deferCounts ? 1 : 0))
      .offset(legacyOffset);
    const [rows, scopeCountRows, filteredCountRows] = deferCounts
      ? [await rowsQuery, [], []]
      : await Promise.all([
          rowsQuery,
          db.select({ total: count() }).from(translations).where(baseScopeWhere),
          db
            .select({ total: count() })
            .from(translations)
            .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
            .leftJoin(
              projectSourceStrings,
              and(
                eq(projectSourceStrings.fileId, translations.fileId),
                eq(projectSourceStrings.instanceId, translations.instanceId),
                eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
                eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
              )
            )
            .where(visibleWhere),
        ]);

    const trimmedRows = rows.slice(0, pageSize);
    const nextOffset = legacyOffset + trimmedRows.length;
    const inferredTotal = nextOffset + (rows.length > pageSize ? 1 : 0);
    const scopeTotal = deferCounts ? inferredTotal : Number(scopeCountRows[0]?.total ?? 0);
    const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
    const total = filteredTotal;
    const hasMore = deferCounts ? rows.length > pageSize : nextOffset < filteredTotal;
    const nextCursor = hasMore ? String(nextOffset) : null;
    const hasFilters =
      Boolean(options.status) ||
      Boolean(options.sourceState) ||
      Boolean(options.aiScore && options.aiScore !== 'all') ||
      Boolean(options.content && options.content !== 'all') ||
      Boolean(options.search?.trim());
    const emptyReason: WorkspaceEmptyReason =
      filteredTotal > 0
        ? 'none'
        : scopeTotal > 0
          ? 'filtered'
          : hasFilters
            ? 'filtered'
            : resolvedScope.workspaceKind === 'vanilla'
              ? 'unsynced'
              : 'truly_empty';

    return {
      resolvedScope,
      data: trimmedRows.map(toWorkspaceListItem),
      nextCursor,
      hasMore,
      page,
      pageSize,
      total,
      scopeTotal,
      filteredTotal,
      emptyReason,
      totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(total / pageSize)),
      countsDeferred: deferCounts,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list workspace strings', error);
  }
}

export async function countWorkspaceStrings(options: WorkspaceListOptions = {}): Promise<{
  resolvedScope: ResolvedWorkspaceScope;
  total: number;
  scopeTotal: number;
  filteredTotal: number;
  emptyReason: WorkspaceEmptyReason;
  totalPages: number;
  pageSize: number;
}> {
  const pageSize = getPageSize(options.limit ?? options.pageSize);

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local max_parallel_workers_per_gather = 0`);

      const resolvedScope = await resolveWorkspaceAssignment({
        projectId: options.projectId,
        fileId: options.fileId,
      });

      if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
        const baseSourceWhere = buildVanillaSourceWhereClause({ resolvedScope, packs: options.packs });
        const visibleWhere = buildVanillaSourceWhereClause({
          resolvedScope,
          packs: options.packs,
          status: options.status,
          sourceState: options.sourceState,
          aiScore: options.aiScore,
          content: options.content,
          search: options.search,
        });
        const useTargetJoin = vanillaCountNeedsTargetJoin(options);
        const hasVisibleFilter = vanillaCountHasVisibleFilter(options);
        const sourceCountQuery = (whereClause: SQL | undefined) =>
          tx
            .select({ total: count() })
            .from(lot51StringSources)
            .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
            .where(whereClause);
        const targetCountQuery = (whereClause: SQL | undefined) =>
          tx
            .select({ total: count() })
            .from(lot51StringSources)
            .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
            .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
            .where(whereClause);

        const scopeCountRows = useTargetJoin ? await targetCountQuery(baseSourceWhere) : await sourceCountQuery(baseSourceWhere);
        const filteredCountRows = hasVisibleFilter
          ? useTargetJoin
            ? await targetCountQuery(visibleWhere)
            : await sourceCountQuery(visibleWhere)
          : scopeCountRows;

        const scopeTotal = Number(scopeCountRows[0]?.total ?? 0);
        const filteredTotal = Number(filteredCountRows[0]?.total ?? 0);
        const total = filteredTotal;
        const hasFilters =
          Boolean(options.status) ||
          Boolean(options.sourceState) ||
          Boolean(options.aiScore && options.aiScore !== 'all') ||
          Boolean(options.content && options.content !== 'all') ||
          Boolean(options.search?.trim());
        const emptyReason: WorkspaceEmptyReason =
          filteredTotal > 0
            ? 'none'
            : scopeTotal > 0
              ? 'filtered'
              : hasFilters
                ? 'filtered'
                : 'truly_empty';

        return {
          resolvedScope,
          total,
          scopeTotal,
          filteredTotal,
          emptyReason,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
          pageSize,
        };
      }

      const baseScopeWhere = buildWorkspaceScopeWhere(resolvedScope);
      const visibleWhere = buildWorkspaceWhereClause({
        resolvedScope,
        status: options.status,
        sourceState: options.sourceState,
        aiScore: options.aiScore,
        content: options.content,
        search: options.search,
      });

      const scopeCountRows = await tx.select({ total: count() }).from(translations).where(baseScopeWhere);
      const hasFilters =
        Boolean(options.status) ||
        Boolean(options.sourceState) ||
        Boolean(options.aiScore && options.aiScore !== 'all') ||
        Boolean(options.content && options.content !== 'all') ||
        Boolean(options.search?.trim());
      const filteredCountRows = hasFilters
        ? await tx
            .select({ total: count() })
            .from(translations)
            .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
            .leftJoin(
              projectSourceStrings,
              and(
                eq(projectSourceStrings.fileId, translations.fileId),
                eq(projectSourceStrings.instanceId, translations.instanceId),
                eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
                eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
              )
            )
            .where(visibleWhere)
        : scopeCountRows;

      const scopeTotal = Number(scopeCountRows[0]?.total ?? 0);
      const filteredTotal = Number(filteredCountRows[0]?.total ?? 0);
      const total = filteredTotal;
      const emptyReason: WorkspaceEmptyReason =
        filteredTotal > 0
          ? 'none'
          : scopeTotal > 0
            ? 'filtered'
            : hasFilters
              ? 'filtered'
              : resolvedScope.workspaceKind === 'vanilla'
                ? 'unsynced'
                : 'truly_empty';

      return {
        resolvedScope,
        total,
        scopeTotal,
        filteredTotal,
        emptyReason,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        pageSize,
      };
    });
  } catch (error) {
    throw new DatabaseError('Failed to count workspace strings', error);
  }
}

export async function listWorkspaceTranslationIdsForBulkScope(
  filters: WorkspaceBulkFilterInput = {},
  pagination: { offset?: number; limit?: number } = {}
): Promise<WorkspaceBulkTranslationIdPage> {
  const offset = Math.max(0, Math.floor(pagination.offset ?? 0));
  const limit = getPageSize(pagination.limit ?? 1000);

  try {
    const resolvedScope = await resolveWorkspaceAssignment({
      projectId: filters.projectId,
      fileId: filters.fileId,
    });

    if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
      const visibleWhere = buildVanillaSourceWhereClause({
        resolvedScope,
        packs: filters.packs,
        status: filters.status,
        sourceState: filters.sourceState,
        aiScore: filters.aiScore,
        content: filters.content,
        search: filters.search,
      });
      const eligibleWhere = and(visibleWhere, isNotNull(translations.id));
      const [rows, countRows] = await Promise.all([
        db
          .select({ id: translations.id })
          .from(lot51StringSources)
          .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
          .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
          .where(eligibleWhere)
          .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
          .limit(limit)
          .offset(offset),
        db
          .select({ total: count() })
          .from(lot51StringSources)
          .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
          .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
          .where(eligibleWhere),
      ]);

      const ids = rows
        .map((row) => row.id)
        .filter((id): id is number => id !== null && Number.isInteger(id) && id > 0);
      const total = Number(countRows[0]?.total ?? 0);
      const nextOffset = offset + rows.length < total ? offset + rows.length : null;

      return { resolvedScope, ids, total, offset, limit, nextOffset };
    }

    const visibleWhere = buildWorkspaceWhereClause({
      resolvedScope,
      status: filters.status,
      sourceState: filters.sourceState,
      aiScore: filters.aiScore,
      content: filters.content,
      search: filters.search,
    });
    const eligibleWhere = visibleWhere ? and(visibleWhere, isNotNull(translations.id)) : isNotNull(translations.id);
    const [rows, countRows] = await Promise.all([
      db
        .select({ id: translations.id })
        .from(translations)
        .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
        .leftJoin(
          projectSourceStrings,
          and(
            eq(projectSourceStrings.fileId, translations.fileId),
            eq(projectSourceStrings.instanceId, translations.instanceId),
            eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
            eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
          )
        )
        .where(eligibleWhere)
        .orderBy(asc(translations.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(translations)
        .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
        .leftJoin(
          projectSourceStrings,
          and(
            eq(projectSourceStrings.fileId, translations.fileId),
            eq(projectSourceStrings.instanceId, translations.instanceId),
            eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
            eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
          )
        )
        .where(eligibleWhere),
    ]);

    const ids = rows
      .map((row) => row.id)
      .filter((id): id is number => id !== null && Number.isInteger(id) && id > 0);
    const total = Number(countRows[0]?.total ?? 0);
    const nextOffset = offset + rows.length < total ? offset + rows.length : null;

    return { resolvedScope, ids, total, offset, limit, nextOffset };
  } catch (error) {
    throw new DatabaseError('Failed to resolve workspace translation ids for bulk queueing', error);
  }
}

export async function getWorkspaceStringById(
  id: string | number,
  options: { projectId?: string; fileId?: string; editorId?: string; includeSemanticContext?: boolean } = {}
): Promise<WorkspaceDetail> {
  try {
    const rowId = parseWorkspaceRowId(id);
    const suggestionSelects = buildSuggestionSelects(options.editorId);
    const includeSemanticContext = options.includeSemanticContext === true;

    if (rowId.kind === 'source') {
      const resolvedScope = await resolveWorkspaceAssignment(options);
      const [sourceRow] = await db
        .select({
          sourceId: lot51StringSources.id,
          instanceId: lot51StringSources.instanceId,
          pack: lot51StringSources.pack,
          value: lot51StringSources.value,
          sourceLifecycle: lot51StringSources.sourceLifecycle,
          sourceImportState: lot51StringSources.lastImportState,
          missingSince: lot51StringSources.missingSince,
        })
        .from(lot51StringSources)
        .where(
          and(
            eq(lot51StringSources.id, rowId.sourceId),
            inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME))
          )
        )
        .limit(1);

      if (!sourceRow) {
        throw new NotFoundError('Workspace source string', rowId.sourceId);
      }
      let detailScope = {
        fileId: resolvedScope.fileId,
        fileSlug: resolvedScope.fileSlug,
        fileTitle: resolvedScope.fileTitle,
        sourceScopeKind: resolvedScope.sourceScopeKind,
        sourceScopeKey: resolvedScope.sourceScopeKey,
        sourceLabel: resolvedScope.sourceLabel,
      };

      if (resolvedScope.workspaceKind === 'vanilla') {
        const [packFile] = await db
          .select({
            id: projectFiles.id,
            slug: projectFiles.slug,
            title: projectFiles.title,
            sourceScopeKind: projectFiles.sourceScopeKind,
            sourceScopeKey: projectFiles.sourceScopeKey,
          })
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, resolvedScope.projectId),
              eq(projectFiles.sourceScopeKind, 'pack'),
              eq(projectFiles.sourceScopeKey, sourceRow.pack)
            )
          )
          .limit(1);

        if (packFile) {
          detailScope = {
            fileId: packFile.id,
            fileSlug: packFile.slug,
            fileTitle: packFile.title,
            sourceScopeKind: packFile.sourceScopeKind,
            sourceScopeKey: packFile.sourceScopeKey,
            sourceLabel: packFile.title,
          };
        }
      }

      const translationMemory = includeSemanticContext
        ? await getSemanticTranslationMatches(sourceRow.value, {
            projectId: resolvedScope.projectId,
            projectKind: resolvedScope.workspaceKind,
            dlcTag: sourceRow.pack,
            sourceScopeKind: detailScope.sourceScopeKind,
            sourceScopeKey: detailScope.sourceScopeKey,
            limit: 6,
          })
        : [];
      const glossaryMatches = includeSemanticContext
        ? await getGlossaryMatchesForText(resolvedScope.projectId, sourceRow.value, {
            limit: 20,
            includeReference: true,
          })
        : [];
      const vectorContext = translationMemory.slice(0, 4).map((match) => ({
        memoryId: match.memoryId as number,
        englishText: match.englishText,
        vietnameseText: match.vietnameseText,
        distance: match.distance,
        sourceLabel: match.sourceLabel ?? null,
        instanceId: match.instanceId,
        dlcTag: match.dlcTag ?? null,
      }));
      const base = toWorkspaceListItem({
        id: null,
        dictionarySourceId: sourceRow.sourceId,
        entryKey: sourceRow.instanceId,
        entryPack: sourceRow.pack,
        instanceId: sourceRow.instanceId,
        dlcTag: sourceRow.pack,
        sourceScopeKind: detailScope.sourceScopeKind,
        sourceScopeKey: detailScope.sourceScopeKey,
        sourceLabel: detailScope.sourceLabel,
        stringKey: sourceRow.instanceId,
        sourceText: sourceRow.value,
        sourceTextAtLastReview: null,
        sourceLifecycle: sourceRow.sourceLifecycle,
        sourceImportState: sourceRow.sourceImportState,
        targetImportState: null,
        sourceMissingSince: sourceRow.missingSince,
        sourceContentChanged: false,
        englishText: null,
        vietnameseText: null,
        aiSuggestion: null,
        status: null,
        confidenceScore: null,
        version: null,
        lastEditedBy: null,
        updatedAt: null,
        fileId: detailScope.fileId,
        fileSlug: detailScope.fileSlug,
        fileTitle: detailScope.fileTitle,
      });

      return {
        ...base,
        projectId: resolvedScope.projectId,
        projectKey: resolvedScope.projectKey,
        projectName: resolvedScope.projectName,
        projectKind: resolvedScope.workspaceKind,
        evaluationReason: null,
        candidates: [],
        candidateScores: null,
        vectorContext: vectorContext ?? [],
        history: [],
        options: [],
        lintDismissals: { forText: '', codes: [] },
        glossaryMatches,
        translationMemory:
          (translationMemory ?? []).map((match) => ({
            memoryId: match.memoryId as number,
            translationId: match.translationId,
            englishText: match.englishText,
            vietnameseText: match.vietnameseText,
            dlcTag: match.dlcTag ?? null,
            sourceLabel: match.sourceLabel ?? null,
            distance: match.distance,
          })) ?? [],
      };
    }

    const [row] = await db
      .select({
        id: translations.id,
        sourceId: translations.sourceId,
        dictionarySourceId: lot51StringSources.id,
        entryKey: translations.entryKey,
        entryPack: translations.entryPack,
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        stringKey: translations.stringKey,
        // The current source (lot51, else the project's own source string, else the stored text): lint dismissals hash it.
        sourceText: currentSourceTextAtReviewSql() as SQL<string>,
        sourceTextAtLastReview: translations.sourceTextAtLastReview,
        sourceLifecycle: sql<string>`coalesce(${lot51StringSources.sourceLifecycle}, ${projectSourceStrings.sourceLifecycle}, 'active')`,
        sourceImportState: sql<string | null>`coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState})`,
        targetImportState: translations.lastTargetImportState,
        sourceMissingSince: sql<Date | null>`coalesce(${lot51StringSources.missingSince}, ${projectSourceStrings.missingSince})`,
        sourceContentChanged: sql<boolean>`case
          when ${translations.sourceContentHashAtLastEdit} is null then false
          when coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash}) is null then false
          else ${translations.sourceContentHashAtLastEdit} <> coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash})
        end`,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        status: translations.status,
        ...suggestionSelects,
        confidenceScore: translations.confidenceScore,
        version: translations.version,
        lastEditedBy: translations.lastEditedBy,
        updatedAt: translations.updatedAt,
        fileId: translations.fileId,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
        projectId: translations.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        projectKind: projects.kind,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        sourceLabel: translations.sourceLabel,
        evaluationReason: translations.evaluationReason,
        candidates: translations.candidates,
        candidateScores: translations.candidateScores,
      })
      .from(translations)
      .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
      .leftJoin(
        projectSourceStrings,
        and(
          eq(projectSourceStrings.fileId, translations.fileId),
          eq(projectSourceStrings.instanceId, translations.instanceId),
          eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
          eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
        )
      )
      .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
      .leftJoin(projects, eq(translations.projectId, projects.id))
      .where(eq(translations.id, rowId.id))
      .limit(1);

    if (!row) {
      throw new NotFoundError('Workspace string', id);
    }

    const history = await db
      .select({
        id: translationVersions.id,
        version: translationVersions.version,
        vietnameseText: translationVersions.vietnameseText,
        editedBy: translationVersions.editedBy,
        editSource: translationVersions.editSource,
        createdAt: translationVersions.createdAt,
      })
      .from(translationVersions)
      .where(eq(translationVersions.translationId, rowId.id))
      .orderBy(desc(translationVersions.version), desc(translationVersions.createdAt))
      .limit(100);
    const workspaceOptions = await listWorkspaceOptions(rowId.id);

    const sourceText = row.sourceText ?? row.englishText;
    const translationMemory = includeSemanticContext
      ? await getSemanticTranslationMatches(sourceText, {
          projectId: row.projectId,
          projectKind: row.projectKind ?? undefined,
          dlcTag: row.dlcTag,
          sourceScopeKind: row.sourceScopeKind,
          sourceScopeKey: row.sourceScopeKey,
          limit: 6,
          excludeTranslationId: rowId.id,
        })
      : [];
    const glossaryMatches = includeSemanticContext
      ? await getGlossaryMatchesForText(row.projectId, sourceText, {
          limit: 20,
          includeReference: true,
        })
      : [];
    const vectorContext = translationMemory.slice(0, 4).map((match) => ({
      memoryId: match.memoryId as number,
      englishText: match.englishText,
      vietnameseText: match.vietnameseText,
      distance: match.distance,
      sourceLabel: match.sourceLabel ?? null,
      instanceId: match.instanceId,
      dlcTag: match.dlcTag ?? null,
    }));

    const base = toWorkspaceListItem(row);

    return {
      ...base,
      projectId: row.projectId,
      projectKey: row.projectKey,
      projectName: row.projectName,
      projectKind: row.projectKind ?? null,
      evaluationReason: row.evaluationReason,
      candidates: Array.isArray(row.candidates) ? row.candidates.filter((value): value is string => typeof value === 'string') : [],
      candidateScores: (row.candidateScores as CandidateScore[] | null) ?? null,
      vectorContext: vectorContext ?? [],
      history: history ?? [],
      options: workspaceOptions,
      lintDismissals: await listLintDismissals({
        translationId: rowId.id,
        sourceText,
        targetText: row.vietnameseText ?? '',
      }),
      glossaryMatches: glossaryMatches ?? [],
      translationMemory:
        (translationMemory ?? []).map((match) => ({
          memoryId: match.memoryId as number,
          translationId: match.translationId,
          englishText: match.englishText,
          vietnameseText: match.vietnameseText,
          dlcTag: match.dlcTag ?? null,
          sourceLabel: match.sourceLabel ?? null,
          distance: match.distance,
        })) ?? [],
    };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to load workspace string #${id}`, error);
  }
}

function definedSql(conditions: Array<SQL | undefined>): SQL[] {
  return conditions.filter((condition): condition is SQL => Boolean(condition));
}

export async function resolveWorkspaceFocus(input: WorkspaceFocusResolveInput): Promise<WorkspaceFocusResolveResult> {
  const editorOptions = {
    projectId: input.projectId,
    fileId: input.fileId,
    editorId: input.editorId,
  };

  try {
    if (input.translationId && Number.isFinite(input.translationId)) {
      const rowId = makeTargetRowId(input.translationId);
      const detail = await getWorkspaceStringById(rowId, editorOptions);
      return {
        rowId,
        item: detail,
        matchedBy: 'translation_id',
      };
    }

    const instanceId = input.instanceId?.trim();
    if (!instanceId) {
      throw new ValidationError('Workspace focus requires focusTranslationId or focusInstanceId.');
    }

    const sourceScopeKey = input.sourceScopeKey?.trim() || input.pack?.trim() || null;
    const translationWhere = definedSql([
      eq(translations.instanceId, instanceId),
      eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
      input.projectId ? eq(translations.projectId, input.projectId) : undefined,
      input.fileId ? eq(translations.fileId, input.fileId) : undefined,
      input.sourceScopeKind ? eq(translations.sourceScopeKind, input.sourceScopeKind) : undefined,
      sourceScopeKey
        ? or(
            eq(translations.sourceScopeKey, sourceScopeKey),
            eq(translations.dlcTag, sourceScopeKey),
            eq(translations.entryPack, sourceScopeKey)
          )
        : undefined,
    ]);

    const [translationRow] = await db
      .select({ id: translations.id })
      .from(translations)
      .where(and(...translationWhere))
      .orderBy(desc(translations.updatedAt), desc(translations.id))
      .limit(1);

    if (translationRow) {
      const rowId = makeTargetRowId(translationRow.id);
      const detail = await getWorkspaceStringById(rowId, editorOptions);
      return {
        rowId,
        item: detail,
        matchedBy: 'instance_id_translation',
      };
    }

    const sourceWhere = definedSql([
      eq(lot51StringSources.instanceId, instanceId),
      inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME)),
      sourceScopeKey ? eq(lot51StringSources.pack, sourceScopeKey) : undefined,
    ]);

    const [sourceRow] = await db
      .select({ id: lot51StringSources.id })
      .from(lot51StringSources)
      .where(and(...sourceWhere))
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
      .limit(1);

    if (sourceRow) {
      const rowId = makeSourceRowId(sourceRow.id);
      const detail = await getWorkspaceStringById(rowId, editorOptions);
      return {
        rowId,
        item: detail,
        matchedBy: 'instance_id_source',
      };
    }

    throw new NotFoundError('Workspace focus target', instanceId);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError('Failed to resolve workspace focus target', error);
  }
}

export async function ensureWorkspaceTargetForRowId(
  id: string | number,
  options: { projectId?: string; fileId?: string; editedBy?: string } = {}
): Promise<number> {
  const rowId = parseWorkspaceRowId(id);
  if (rowId.kind === 'target') {
    return rowId.id;
  }

  const resolvedScope = await resolveWorkspaceAssignment(options);

  try {
    return await db.transaction(async (tx) => {
      const [sourceRow] = await tx
        .select({
          sourceId: lot51StringSources.id,
          instanceId: lot51StringSources.instanceId,
          pack: lot51StringSources.pack,
          value: lot51StringSources.value,
          contentHash: lot51StringSources.contentHash,
        })
        .from(lot51StringSources)
        .where(
          and(
            eq(lot51StringSources.id, rowId.sourceId),
            inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME))
          )
        )
        .limit(1);

      if (!sourceRow) {
        throw new NotFoundError('Workspace source string', rowId.sourceId);
      }
      let targetScope = {
        fileId: resolvedScope.fileId,
        sourceScopeKind: resolvedScope.sourceScopeKind,
        sourceScopeKey: resolvedScope.sourceScopeKey,
        sourceLabel: resolvedScope.sourceLabel,
      };

      if (resolvedScope.workspaceKind === 'vanilla') {
        const [packFile] = await tx
          .select({
            id: projectFiles.id,
            title: projectFiles.title,
            sourceScopeKind: projectFiles.sourceScopeKind,
            sourceScopeKey: projectFiles.sourceScopeKey,
          })
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, resolvedScope.projectId),
              eq(projectFiles.sourceScopeKind, 'pack'),
              eq(projectFiles.sourceScopeKey, sourceRow.pack)
            )
          )
          .limit(1);

        if (packFile) {
          targetScope = {
            fileId: packFile.id,
            sourceScopeKind: packFile.sourceScopeKind,
            sourceScopeKey: packFile.sourceScopeKey,
            sourceLabel: packFile.title,
          };
        }
      }

      const targetLink = {
        sourceId: sourceRow.sourceId,
        entryKey: sourceRow.instanceId,
        entryPack: sourceRow.pack,
        targetLocale: WORKSPACE_TARGET_LOCALE,
        instanceId: sourceRow.instanceId,
        projectId: resolvedScope.projectId,
        fileId: targetScope.fileId,
        dlcTag: sourceRow.pack,
        sourceScopeKind: targetScope.sourceScopeKind,
        sourceScopeKey: targetScope.sourceScopeKey,
        sourceLabel: targetScope.sourceLabel,
        stringKey: sourceRow.instanceId,
        englishText: sourceRow.value,
      };

      const [existing] = await tx
        .select({ id: translations.id })
        .from(translations)
        .where(
          or(
            and(
              eq(translations.sourceId, sourceRow.sourceId),
              eq(translations.fileId, targetScope.fileId),
              eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE)
            ),
            and(
              eq(translations.instanceId, sourceRow.instanceId),
              eq(translations.sourceScopeKind, targetScope.sourceScopeKind),
              eq(translations.sourceScopeKey, targetScope.sourceScopeKey),
              eq(translations.fileId, targetScope.fileId)
            )
          )
        )
        .limit(1);

      if (existing) {
        await tx
          .update(translations)
          .set({
            ...targetLink,
            updatedAt: new Date(),
          })
          .where(eq(translations.id, existing.id));
        return existing.id;
      }

      const now = new Date();
      const [created] = await tx
        .insert(translations)
        .values({
          ...targetLink,
          sourceContentHashAtLastEdit: sourceRow.contentHash,
          sourceTextAtLastReview: sourceRow.value,
          vietnameseText: '',
          status: 'pending',
          version: 1,
          lastEditedBy: options.editedBy ?? 'system',
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [translations.sourceId, translations.fileId, translations.targetLocale],
          set: {
            ...targetLink,
            updatedAt: now,
          },
        })
        .returning({ id: translations.id });

      await tx.insert(auditLog).values({
        action: 'workspace.target_created',
        entityType: 'translations',
        entityId: created.id,
        details: {
          sourceId: sourceRow.sourceId,
          fileId: targetScope.fileId,
          targetLocale: WORKSPACE_TARGET_LOCALE,
        },
        performedBy: options.editedBy ?? 'system',
        createdAt: now,
      });

      return created.id;
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to create target translation for workspace row '${id}'`, error);
  }
}

export async function autosaveWorkspaceString(
  id: string | number,
  vietnameseText: string,
  editedBy: string,
  options: { projectId?: string; fileId?: string } = {}
): Promise<{ id: number; rowId: string; translationId: number; status: TranslationStatus; version: number; updatedAt: Date }> {
  if (!normalizeWorkspaceVietnameseTextForSave(vietnameseText).trim()) throw new ValidationError('vietnameseText cannot be empty');

  try {
    const targetId = await ensureWorkspaceTargetForRowId(id, {
      ...options,
      editedBy,
    });
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          englishText: translations.englishText,
          sourceId: translations.sourceId,
          vietnameseText: translations.vietnameseText,
          lastEditedBy: translations.lastEditedBy,
        })
        .from(translations)
        .where(eq(translations.id, targetId))
        .limit(1)
        // FOR UPDATE: the text kept below is the text this autosave overwrites.
        .for('update');

      if (!existing) {
        throw new NotFoundError('Workspace string', id);
      }

      // Edge spaces follow the live source: english_text is the snapshot from the row's first import.
      const [source] = existing.sourceId
        ? await tx.select({ value: lot51StringSources.value }).from(lot51StringSources).where(eq(lot51StringSources.id, existing.sourceId)).limit(1)
        : [];
      const normalizedText = normalizeWorkspaceVietnameseTextForSave(vietnameseText, source?.value ?? existing.englishText);
      let nextVersion = existing.version + 1;

      // An approved or human-edited text no version row holds (imported rows, older writers) would be lost by the
      // overwrite, so keep it in a version row first: in its own version slot when free, else in the next one.
      const previousText = existing.vietnameseText;
      // A same-text autosave needs no kept row: its own version row holds that text.
      const protectedStatus = isProtectedStatus(existing.status);
      if (protectedStatus && previousText && previousText !== normalizedText) {
        // Bounded read: when no row holds the text, the only row left to match is the (unique) own version slot.
        const versions = await tx
          .select({ version: translationVersions.version, vietnameseText: translationVersions.vietnameseText })
          .from(translationVersions)
          .where(
            and(
              eq(translationVersions.translationId, targetId),
              or(eq(translationVersions.vietnameseText, previousText), eq(translationVersions.version, existing.version)),
            ),
          )
          .limit(2);
        if (!versions.some((row) => row.vietnameseText === previousText)) {
          const keptVersion = versions.length > 0 ? nextVersion++ : existing.version;
          await tx.insert(translationVersions).values({
            translationId: targetId,
            version: keptVersion,
            vietnameseText: previousText,
            // last_edited_by is NOT NULL (default 'system'), so the current editor is never credited with this text.
            editedBy: existing.lastEditedBy,
            editSource: 'pre_autosave',
          });
        }
      }
      const nextStatus: TranslationStatus =
        existing.status === 'approved' ? 'approved' : 'human_edited';
      const now = new Date();

      const [updated] = await tx
        .update(translations)
        .set({
          vietnameseText: normalizedText,
          status: nextStatus,
          version: nextVersion,
          ...currentSourceReviewSnapshotSql(),
          lastEditedBy: editedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, targetId))
        .returning({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          updatedAt: translations.updatedAt,
        });

      await tx.insert(translationVersions).values({
        translationId: targetId,
        version: nextVersion,
        vietnameseText: normalizedText,
        editedBy,
        editSource: 'autosave',
      });

      await tx.insert(auditLog).values({
        action: 'workspace.autosave',
        entityType: 'translations',
        entityId: targetId,
        details: {
          version: nextVersion,
          status: nextStatus,
        },
        performedBy: editedBy,
      });

      return updated;
    });

    if (result.status === 'approved') {
      await scheduleSemanticSync(result.id);
    }

    return {
      ...result,
      rowId: makeTargetRowId(result.id),
      translationId: result.id,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to autosave workspace string #${id}`, error);
  }
}

export async function approveWorkspaceString(
  id: number,
  editedBy: string
): Promise<WorkspaceStatusMutationResult> {
  try {
    const result: WorkspaceStatusMutationResult = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
          version: translations.version,
          updatedAt: translations.updatedAt,
        })
        .from(translations)
        .where(eq(translations.id, id))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Workspace string', id);
      }

      if (existing.status === 'approved') {
        return {
          id: existing.id,
          status: existing.status,
          version: existing.version,
          updatedAt: existing.updatedAt,
        };
      }

      const nextVersion = existing.version + 1;
      const now = new Date();

      await tx
        .update(translations)
        .set({
          status: 'approved',
          version: nextVersion,
          ...currentSourceReviewSnapshotSql(),
          lastEditedBy: editedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, id));

      await tx.insert(translationVersions).values({
        translationId: id,
        version: nextVersion,
        vietnameseText: existing.vietnameseText,
        editedBy,
        editSource: 'approve',
      });

      await tx.insert(auditLog).values({
        action: 'workspace.approve',
        entityType: 'translations',
        entityId: id,
        details: {
          version: nextVersion,
          status: 'approved',
        },
        performedBy: editedBy,
      });

      return {
        id,
        status: 'approved',
        version: nextVersion,
        updatedAt: now,
      };
    });

    const semanticMemory = result.status === 'approved' ? await scheduleSemanticSync(result.id) : undefined;

    // Fire-and-forget: Record feedback for RAG continuous learning
    if (result.status === 'approved') {
      const [translationData] = await db
        .select({
          instanceId: translations.instanceId,
          englishText: translations.englishText,
          vietnameseText: translations.vietnameseText,
          aiSuggestion: translations.aiSuggestion,
          projectId: translations.projectId,
          sourceScopeKind: translations.sourceScopeKind,
          sourceScopeKey: translations.sourceScopeKey,
          dlcTag: translations.dlcTag,
        })
        .from(translations)
        .where(eq(translations.id, result.id))
        .limit(1);

      if (translationData?.projectId) {
        const wasAiGenerated = Boolean(translationData.aiSuggestion);
        recordApprovalFeedback({
          translationId: result.id,
          englishText: translationData.englishText,
          approvedVietnameseText: translationData.vietnameseText,
          projectId: translationData.projectId,
          instanceId: translationData.instanceId,
          sourceScopeKind: translationData.sourceScopeKind,
          sourceScopeKey: translationData.sourceScopeKey,
          dlcTag: translationData.dlcTag,
          approvedBy: editedBy,
          wasAiGenerated,
          wasUserEdited: wasAiGenerated && translationData.vietnameseText !== translationData.aiSuggestion,
        }).catch(() => {}); // Never block
      }
    }

    return semanticMemory ? { ...result, semanticMemory } : result;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to approve workspace string #${id}`, error);
  }
}

export async function unapproveWorkspaceString(
  id: number,
  editedBy: string
): Promise<WorkspaceStatusMutationResult> {
  try {
    const result: WorkspaceStatusMutationResult = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
          version: translations.version,
        })
        .from(translations)
        .where(eq(translations.id, id))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Workspace string', id);
      }

      if (existing.status !== 'approved') {
        throw new ValidationError('Only approved strings can be unapproved');
      }

      const nextVersion = existing.version + 1;
      const now = new Date();

      await tx
        .update(translations)
        .set({
          status: 'needs_review',
          version: nextVersion,
          lastEditedBy: editedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, id));

      await tx.insert(translationVersions).values({
        translationId: id,
        version: nextVersion,
        vietnameseText: existing.vietnameseText,
        editedBy,
        editSource: 'unapprove',
      });

      await tx.insert(auditLog).values({
        action: 'workspace.unapprove',
        entityType: 'translations',
        entityId: id,
        details: {
          version: nextVersion,
          status: 'needs_review',
        },
        performedBy: editedBy,
      });

      return {
        id,
        status: 'needs_review',
        version: nextVersion,
        updatedAt: now,
      };
    });

    const semanticMemory = await scheduleSemanticRemoval(result.id);
    return { ...result, semanticMemory };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to unapprove workspace string #${id}`, error);
  }
}

const PROTECTED_DELETE_MESSAGE =
  'Approved and human-edited strings cannot be deleted. Unapprove the string (or change its status) first.';

export async function deleteWorkspaceString(
  id: number,
  editedBy: string
): Promise<{ id: number; replacement: WorkspaceDetail | null }> {
  try {
    const result = await db.transaction(async (tx) => {
      // FOR UPDATE: the status checked below cannot change before the DELETE runs.
      const [existing] = await tx
        .select({
          id: translations.id,
          instanceId: translations.instanceId,
          sourceId: translations.sourceId,
          fileId: translations.fileId,
          projectId: translations.projectId,
          status: translations.status,
        })
        .from(translations)
        .where(eq(translations.id, id))
        .limit(1)
        .for('update');

      if (!existing) {
        throw new NotFoundError('Workspace string', id);
      }

      if (isProtectedStatus(existing.status)) {
        throw new ValidationError(PROTECTED_DELETE_MESSAGE);
      }

      await tx.delete(translations).where(eq(translations.id, id));

      await tx.insert(auditLog).values({
        action: 'workspace.delete',
        entityType: 'translations',
        entityId: id,
        details: {
          instanceId: existing.instanceId,
          fileId: existing.fileId,
          projectId: existing.projectId,
        },
        performedBy: editedBy,
      });

      return {
        id,
        sourceId: existing.sourceId,
        fileId: existing.fileId,
        projectId: existing.projectId,
      };
    });

    await scheduleSemanticRemoval(result.id);
    const replacement = result.sourceId
      ? await getWorkspaceStringById(makeSourceRowId(result.sourceId), {
          projectId: result.projectId ?? undefined,
          fileId: result.fileId ?? undefined,
          editorId: editedBy,
        }).catch(() => null)
      : null;

    return {
      id: result.id,
      replacement,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to delete workspace string #${id}`, error);
  }
}

export async function bulkDeleteTranslations(
  ids: number[],
  editedBy: string
): Promise<{ deletedIds: number[]; deletedCount: number }> {
  const uniqueIds = getUniquePositiveIds(ids);
  if (uniqueIds.length === 0) {
    return { deletedIds: [], deletedCount: 0 };
  }

  try {
    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: translations.id,
          instanceId: translations.instanceId,
          fileId: translations.fileId,
          projectId: translations.projectId,
          status: translations.status,
        })
        .from(translations)
        .where(inArray(translations.id, uniqueIds))
        // Same lock order for every caller, so overlapping selections cannot deadlock.
        .orderBy(asc(translations.id))
        .for('update');

      if (existing.length === 0) {
        return { deletedIds: [], deletedCount: 0 };
      }

      // One protected row refuses the whole request: nothing is deleted.
      const protectedCount = existing.filter((row) => isProtectedStatus(row.status)).length;
      if (protectedCount > 0) {
        throw new ValidationError(
          `${protectedCount} of the selected strings are approved or human-edited and cannot be deleted. ` +
            'Unapprove them (or change their status) first.'
        );
      }

      const deletedIds = existing.map((row) => row.id);

      await tx.delete(translations).where(inArray(translations.id, deletedIds));

      if (existing.length > 0) {
        await tx.insert(auditLog).values(
          existing.map((row) => ({
            action: 'workspace.bulk_delete',
            entityType: 'translations',
            entityId: row.id,
            details: {
              instanceId: row.instanceId,
              fileId: row.fileId,
              projectId: row.projectId,
            },
            performedBy: editedBy,
          }))
        );
      }

      return {
        deletedIds,
        deletedCount: deletedIds.length,
      };
    });

    await scheduleSemanticRemovalBatch(result.deletedIds);
    return result;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError('Failed to bulk delete workspace strings', error);
  }
}

/** A delete without WHERE would empty the whole table: refuse it instead of running it. */
export function requireBulkDeleteWhere(where: SQL | undefined): SQL {
  if (!where) throw new Error('Refusing a workspace bulk delete without a scope');
  return where;
}

export async function bulkDeleteWorkspaceStringsByFilter(input: {
  editedBy: string;
  fileId?: string;
  status?: TranslationStatus;
  search?: string;
  includeApproved?: boolean;
}): Promise<{ deletedCount: number; skippedProtected: number }> {
  try {
    const resolvedScope = await resolveWorkspaceAssignment({ fileId: input.fileId });
    const whereExpr = requireBulkDeleteWhere(
      buildWorkspaceWhereClause({
        resolvedScope,
        status: input.status,
        search: input.search,
      })
    );
    const includeApproved = input.includeApproved === true;
    const deleteWhere = includeApproved
      ? whereExpr
      : and(whereExpr, unprotectedStatusSql(translations.status));

    const result = await db.transaction(async (tx) => {
      const [matched] = await tx
        .select({
          total: count(),
          // The column stays at top level: nested in a helper, drizzle would write it table-qualified in this select.
          protectedTotal: sql<number>`count(*) filter (where ${translations.status} in ${sql.raw(PROTECTED_STATUS_SQL_LIST)})`,
        })
        .from(translations)
        .where(whereExpr);

      const skippedProtected = includeApproved ? 0 : Number(matched?.protectedTotal ?? 0);
      if (Number(matched?.total ?? 0) - skippedProtected === 0) {
        return { deletedCount: 0, skippedProtected };
      }

      // Count what the DELETE removed: rows can change status between the count above and this statement.
      const deleted = await tx.delete(translations).where(deleteWhere).returning({ id: translations.id });
      const deleteCount = deleted.length;

      await tx.insert(auditLog).values({
        action: 'workspace.bulk_delete_filtered',
        entityType: 'translations',
        entityId: null,
        details: {
          deletedCount: deleteCount,
          skippedProtected,
          includeApproved,
          scope: {
            fileId: input.fileId ?? null,
            status: input.status ?? null,
            search: input.search?.trim() || null,
          },
        },
        performedBy: input.editedBy,
      });

      return { deletedCount: deleteCount, skippedProtected };
    });

    return result;
  } catch (error) {
    throw new DatabaseError('Failed to bulk delete workspace strings by filter', error);
  }
}

export async function bulkApproveTranslations(
  ids: number[],
  editedBy: string
): Promise<WorkspaceBulkApproveResult> {
  const uniqueIds = getUniquePositiveIds(ids);
  if (uniqueIds.length === 0) {
    return {
      requestedCount: 0,
      approvedCount: 0,
      skippedCount: 0,
      approvedIds: [],
      updated: [],
      previousStatuses: [],
    };
  }

  try {
    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          vietnameseText: translations.vietnameseText,
        })
        .from(translations)
        .where(inArray(translations.id, uniqueIds));

      const approvable = existing.filter((row) => row.status !== 'approved');
      if (approvable.length === 0) {
        return {
          requestedCount: uniqueIds.length,
          approvedCount: 0,
          skippedCount: uniqueIds.length,
          approvedIds: [],
          updated: [],
          previousStatuses: [],
        };
      }

      const now = new Date();
      const updated: WorkspaceStatusMutationResult[] = [];
      const versionEntries: Array<typeof translationVersions.$inferInsert> = [];
      const auditEntries: Array<typeof auditLog.$inferInsert> = [];

      for (const row of approvable) {
        const nextVersion = row.version + 1;

        await tx
          .update(translations)
          .set({
            status: 'approved',
            version: nextVersion,
            ...currentSourceReviewSnapshotSql(),
            lastEditedBy: editedBy,
            lastEditedAt: now,
            updatedAt: now,
          })
          .where(eq(translations.id, row.id));

        updated.push({
          id: row.id,
          status: 'approved',
          version: nextVersion,
          updatedAt: now,
        });

        versionEntries.push({
          translationId: row.id,
          version: nextVersion,
          vietnameseText: row.vietnameseText,
          editedBy,
          editSource: 'bulk_approve',
        });

        auditEntries.push({
          action: 'workspace.bulk_approve',
          entityType: 'translations',
          entityId: row.id,
          details: {
            version: nextVersion,
            status: 'approved',
          },
          performedBy: editedBy,
        });
      }

      await tx.insert(translationVersions).values(versionEntries);
      await tx.insert(auditLog).values(auditEntries);

      return {
        requestedCount: uniqueIds.length,
        approvedCount: updated.length,
        skippedCount: uniqueIds.length - updated.length,
        approvedIds: updated.map((row) => row.id),
        updated,
        previousStatuses: approvable.map((row) => ({ id: row.id, status: row.status })),
      };
    });

    const semanticMemory = summarizeSemanticScheduleResults(
      await Promise.all(result.approvedIds.map((translationId) => scheduleSemanticSync(translationId)))
    );

    // Fire-and-forget: Record bulk feedback for RAG continuous learning
    if (result.approvedIds.length > 0) {
      const [firstRow] = await db
        .select({ projectId: translations.projectId })
        .from(translations)
        .where(eq(translations.id, result.approvedIds[0]))
        .limit(1);

      if (firstRow?.projectId) {
        recordBulkApprovalFeedback(result.approvedIds, editedBy, firstRow.projectId).catch(() => {});
      }
    }

    return { ...result, semanticMemory };
  } catch (error) {
    throw new DatabaseError('Failed to bulk approve workspace strings', error);
  }
}

/**
 * Undo of a bulk approve: puts each row back to its status before the approve. A row is reverted only while it is
 * still approved at the version that approve wrote; a row edited, unapproved or re-approved since is left alone.
 */
export async function revertBulkApproval(
  entries: BulkApprovalUndoEntry[],
  editedBy: string
): Promise<WorkspaceBulkApprovalRevertResult> {
  try {
    const result = await db.transaction(async (tx) => {
      const now = new Date();
      const updated: WorkspaceStatusMutationResult[] = [];
      const versionEntries: Array<typeof translationVersions.$inferInsert> = [];
      const auditEntries: Array<typeof auditLog.$inferInsert> = [];

      for (const entry of entries) {
        const nextVersion = entry.approvedVersion + 1;
        // The version check in the WHERE clause makes the skip rule atomic with the write.
        const [row] = await tx
          .update(translations)
          .set({
            status: entry.previousStatus,
            version: nextVersion,
            lastEditedBy: editedBy,
            lastEditedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(translations.id, entry.id),
              eq(translations.status, 'approved'),
              eq(translations.version, entry.approvedVersion)
            )
          )
          .returning({ id: translations.id, vietnameseText: translations.vietnameseText });
        if (!row) continue;

        updated.push({ id: row.id, status: entry.previousStatus, version: nextVersion, updatedAt: now });
        versionEntries.push({
          translationId: row.id,
          version: nextVersion,
          vietnameseText: row.vietnameseText,
          editedBy,
          editSource: 'bulk_approve_undo',
        });
        auditEntries.push({
          action: 'workspace.bulk_approve_undo',
          entityType: 'translations',
          entityId: row.id,
          details: { version: nextVersion, status: entry.previousStatus },
          performedBy: editedBy,
        });
      }

      if (versionEntries.length > 0) {
        await tx.insert(translationVersions).values(versionEntries);
        await tx.insert(auditLog).values(auditEntries);
      }

      return {
        requestedCount: entries.length,
        revertedCount: updated.length,
        skippedCount: entries.length - updated.length,
        revertedIds: updated.map((row) => row.id),
        updated,
      };
    });

    const semanticMemory = summarizeSemanticScheduleResults(
      await Promise.all(result.revertedIds.map((translationId) => scheduleSemanticRemoval(translationId)))
    );
    return { ...result, semanticMemory };
  } catch (error) {
    throw new DatabaseError('Failed to undo the bulk approval', error);
  }
}

export async function bulkUnapproveTranslations(
  ids: number[],
  editedBy: string
): Promise<WorkspaceBulkUnapproveResult> {
  const uniqueIds = getUniquePositiveIds(ids);
  if (uniqueIds.length === 0) {
    return {
      requestedCount: 0,
      unapprovedCount: 0,
      skippedCount: 0,
      unapprovedIds: [],
      updated: [],
    };
  }

  try {
    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          vietnameseText: translations.vietnameseText,
        })
        .from(translations)
        .where(inArray(translations.id, uniqueIds));

      const unapprovable = existing.filter((row) => row.status === 'approved');
      if (unapprovable.length === 0) {
        return {
          requestedCount: uniqueIds.length,
          unapprovedCount: 0,
          skippedCount: uniqueIds.length,
          unapprovedIds: [],
          updated: [],
        };
      }

      const now = new Date();
      const updated: WorkspaceStatusMutationResult[] = [];
      const versionEntries: Array<typeof translationVersions.$inferInsert> = [];
      const auditEntries: Array<typeof auditLog.$inferInsert> = [];

      for (const row of unapprovable) {
        const nextVersion = row.version + 1;

        await tx
          .update(translations)
          .set({
            status: 'needs_review',
            version: nextVersion,
            lastEditedBy: editedBy,
            lastEditedAt: now,
            updatedAt: now,
          })
          .where(eq(translations.id, row.id));

        updated.push({
          id: row.id,
          status: 'needs_review',
          version: nextVersion,
          updatedAt: now,
        });

        versionEntries.push({
          translationId: row.id,
          version: nextVersion,
          vietnameseText: row.vietnameseText,
          editedBy,
          editSource: 'bulk_unapprove',
        });

        auditEntries.push({
          action: 'workspace.bulk_unapprove',
          entityType: 'translations',
          entityId: row.id,
          details: {
            version: nextVersion,
            status: 'needs_review',
          },
          performedBy: editedBy,
        });
      }

      await tx.insert(translationVersions).values(versionEntries);
      await tx.insert(auditLog).values(auditEntries);

      return {
        requestedCount: uniqueIds.length,
        unapprovedCount: updated.length,
        skippedCount: uniqueIds.length - updated.length,
        unapprovedIds: updated.map((row) => row.id),
        updated,
      };
    });

    const semanticMemory = summarizeSemanticScheduleResults(
      await Promise.all(result.unapprovedIds.map((translationId) => scheduleSemanticRemoval(translationId)))
    );
    return { ...result, semanticMemory };
  } catch (error) {
    throw new DatabaseError('Failed to bulk unapprove workspace strings', error);
  }
}
