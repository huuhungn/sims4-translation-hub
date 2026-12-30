import { db } from '@/db';
import { translations, lot51StringSources, projectFiles, translationVersions, auditLog } from '@/db/schema';
import { and, asc, count, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type { BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import type { TranslationStatus } from '@/types';
import {
  scheduleSemanticRemoval,
  scheduleSemanticSync,
  type SemanticScheduleResult,
} from '@/services/semantic-memory.service';
import type {
  WorkspaceBatchTransitionItemOf,
  WorkspaceBulkApprovalRevertDataOf,
  WorkspaceBulkApproveDataOf,
  WorkspaceBulkUnapproveDataOf,
} from '@/contracts/workspace';
import { currentSourceReviewSnapshotSql, currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues, WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import { isProtectedStatus, PROTECTED_STATUS_SQL_LIST } from '@/domain/translation-status';
import { unprotectedStatusSql } from '@/services/translation-status-sql';
import { normalizeWorkspaceVietnameseTextForSave } from '@/lib/workspace-save-text';
import { recordApprovalFeedback, recordBulkApprovalFeedback } from '@/services/feedback-loop.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import { getWorkspaceStringById, type WorkspaceDetail } from '@/services/workspace/detail.service';
import { buildWorkspaceWhereClause } from '@/services/workspace/filters-sql';
import {
  getUniquePositiveIds,
  makeSourceRowId,
  makeTargetRowId,
  parseWorkspaceRowId,
} from '@/services/workspace/row-id';

export { WORKSPACE_CONTENT_FILTERS, type WorkspaceContentFilter } from '@/services/workspace-review-signal-sql';
export { WORKSPACE_SORTS, type WorkspaceSort } from '@/services/workspace-visibility';
export type { WorkspaceAssignment } from '@/services/workspace/assignment';
export {
  getWorkspaceStringById,
  resolveWorkspaceFocus,
  type WorkspaceDetail,
  type WorkspaceFocusResolveInput,
  type WorkspaceFocusResolveResult,
} from '@/services/workspace/detail.service';
export { syncWorkspaceFromDictionary, type WorkspaceDictionarySyncResult } from '@/services/workspace/dictionary-sync.service';
export {
  exportWorkspaceModOverride,
  exportWorkspacePackage,
  exportWorkspacePackageBundle,
  exportWorkspaceStbl,
  preflightWorkspacePacks,
  preflightWorkspaceStbl,
  type WorkspaceMultiPackPreflight,
  type WorkspacePackageBundleResult,
  type WorkspacePackPreflight,
  type WorkspaceStblExportResult,
} from '@/services/workspace/export.service';
export {
  buildWorkspaceScopeWhere,
  type WorkspaceAiScoreFilter,
  type WorkspaceListOptions,
  type WorkspaceSourceStateFilter,
  type WorkspaceStatusFilter,
} from '@/services/workspace/filters-sql';
export type { WorkspaceListItem } from '@/services/workspace/list-item';
export {
  countWorkspaceStrings,
  listWorkspaceStrings,
  listWorkspaceTranslationIdsForBulkScope,
  type WorkspaceBulkFilterInput,
  type WorkspaceBulkTranslationIdPage,
} from '@/services/workspace/query.service';

export type { WorkspaceDisplayStatus } from '@/contracts/workspace';

type WorkspaceStatusMutationResult = WorkspaceBatchTransitionItemOf<Date> & { semanticMemory?: SemanticScheduleResult };
type WithSemanticSummary<T> = T & { semanticMemory?: SemanticBatchScheduleSummary };
type WorkspaceBulkApproveResult = WithSemanticSummary<WorkspaceBulkApproveDataOf<Date>>;
type WorkspaceBulkApprovalRevertResult = WithSemanticSummary<WorkspaceBulkApprovalRevertDataOf<Date>>;
type WorkspaceBulkUnapproveResult = WithSemanticSummary<WorkspaceBulkUnapproveDataOf<Date>>;

interface SemanticBatchScheduleSummary {
  queuedCount: number;
  failedCount: number;
  results: SemanticScheduleResult[];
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
          // Edge spaces follow the live source; english_text of a game-string row is its first-import snapshot.
          sourceText: currentSourceTextAtReviewSql(),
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

      const normalizedText = normalizeWorkspaceVietnameseTextForSave(vietnameseText, existing.sourceText);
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
