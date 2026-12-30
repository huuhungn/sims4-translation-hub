import { db } from '@/db';
import {
  translations,
  lot51StringSources,
  projectSourceStrings,
  projectFiles,
  projects,
  translationVersions,
} from '@/db/schema';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type { CandidateScore, SourceScopeKind } from '@/types';
import { getGlossaryMatchesForText } from '@/services/glossary.service';
import { getSemanticTranslationMatches } from '@/services/semantic-memory.service';
import { listWorkspaceOptions } from '@/services/translation-suggestions.service';
import type { WorkspaceDetailOf } from '@/contracts/workspace';
import type { WorkspaceOptionDto } from '@/contracts/workspace-options';
import { currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues, WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import { listLintDismissals } from '@/services/lint-dismissal.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import { buildSuggestionSelects } from '@/services/workspace/filters-sql';
import { toWorkspaceListItem, type WorkspaceListItem } from '@/services/workspace/list-item';
import { makeSourceRowId, makeTargetRowId, parseWorkspaceRowId } from '@/services/workspace/row-id';

export type WorkspaceDetail = WorkspaceDetailOf<Date, WorkspaceOptionDto>;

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
