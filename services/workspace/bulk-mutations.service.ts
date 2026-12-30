import { db } from '@/db';
import { translations, translationVersions, auditLog } from '@/db/schema';
import { and, asc, count, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { DatabaseError, ValidationError } from '@/lib/errors';
import type { BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import type { TranslationStatus } from '@/types';
import { scheduleSemanticRemoval, scheduleSemanticSync, type SemanticScheduleResult } from '@/services/semantic-memory.service';
import type { WorkspaceBulkApprovalRevertDataOf, WorkspaceBulkApproveDataOf, WorkspaceBulkUnapproveDataOf } from '@/contracts/workspace';
import { currentSourceReviewSnapshotSql } from '@/services/source-snapshot.service';
import { isProtectedStatus, PROTECTED_STATUS_SQL_LIST } from '@/domain/translation-status';
import { unprotectedStatusSql } from '@/services/translation-status-sql';
import { archiveLockedTranslations, lockTranslationsForDelete, translationIdIn } from '@/services/translation-archive.service';
import { recordBulkApprovalFeedback } from '@/services/feedback-loop.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import {
  bulkDeleteRowSet,
  ConfirmationRequiredError,
  createBulkDeleteConfirmationToken,
  readBulkDeleteConfirmationToken,
} from '@/services/workspace/bulk-delete-confirmation';
import { buildWorkspaceWhereClause } from '@/services/workspace/filters-sql';
import type { WorkspaceStatusMutationResult } from '@/services/workspace/mutations.service';
import { getUniquePositiveIds } from '@/services/workspace/row-id';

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

      await archiveLockedTranslations(tx, deletedIds, editedBy);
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

interface BulkDeleteFilterInput {
  editedBy: string;
  fileId?: string;
  status?: TranslationStatus;
  search?: string;
  includeApproved?: boolean;
}

async function resolveBulkDeleteScope(input: BulkDeleteFilterInput) {
  const resolvedScope = await resolveWorkspaceAssignment({ fileId: input.fileId });
  const whereExpr = requireBulkDeleteWhere(
    buildWorkspaceWhereClause({
      resolvedScope,
      status: input.status,
      search: input.search,
    })
  );
  const includeApproved = input.includeApproved === true;
  return {
    whereExpr,
    deleteWhere: includeApproved
      ? whereExpr
      : requireBulkDeleteWhere(and(whereExpr, unprotectedStatusSql(translations.status))),
    includeApproved,
    confirmationScope: {
      actor: input.editedBy,
      fileId: resolvedScope.fileId,
      status: input.status,
      search: input.search,
      includeApproved,
    },
  };
}

async function countBulkDeleteScope(executor: Pick<typeof db, 'select'>, whereExpr: SQL, includeApproved: boolean) {
  const [matched] = await executor
    .select({
      total: count(),
      // The column stays at top level: nested in a helper, drizzle would write it table-qualified in this select.
      protectedTotal: sql<number>`count(*) filter (where ${translations.status} in ${sql.raw(PROTECTED_STATUS_SQL_LIST)})`,
    })
    .from(translations)
    .where(whereExpr);

  const skippedProtected = includeApproved ? 0 : Number(matched?.protectedTotal ?? 0);
  return { deletableCount: Number(matched?.total ?? 0) - skippedProtected, skippedProtected };
}

/** What a scope delete would do now, with the token that lets exactly this delete run. */
export async function confirmBulkDeleteByFilter(
  input: BulkDeleteFilterInput
): Promise<{ confirmationToken: string; deletableCount: number; skippedProtected: number }> {
  try {
    const { whereExpr, deleteWhere, includeApproved, confirmationScope } = await resolveBulkDeleteScope(input);
    const { skippedProtected } = await countBulkDeleteScope(db, whereExpr, includeApproved);
    // Same order as lockTranslationsForDelete, so the same rows give the same row set.
    const rows = await db.select({ id: translations.id }).from(translations).where(deleteWhere).orderBy(asc(translations.id));
    const ids = rows.map((row) => row.id);
    return { deletableCount: ids.length, skippedProtected, confirmationToken: createBulkDeleteConfirmationToken(confirmationScope, ids) };
  } catch (error) {
    throw new DatabaseError('Failed to count the workspace strings to delete', error);
  }
}

export async function bulkDeleteWorkspaceStringsByFilter(
  input: BulkDeleteFilterInput & { confirmationToken?: string }
): Promise<{ deletedCount: number; skippedProtected: number }> {
  try {
    const { whereExpr, deleteWhere, includeApproved, confirmationScope } = await resolveBulkDeleteScope(input);
    const confirmedRowSet = readBulkDeleteConfirmationToken(confirmationScope, input.confirmationToken);

    const result = await db.transaction(async (tx) => {
      const { deletableCount, skippedProtected } = await countBulkDeleteScope(tx, whereExpr, includeApproved);
      if (deletableCount === 0) {
        return { deletedIds: [], deletedCount: 0, skippedProtected };
      }

      // Count what is locked and deleted: rows can change status between the count above and the lock.
      const deletedIds = await lockTranslationsForDelete(tx, deleteWhere);
      if (bulkDeleteRowSet(deletedIds) !== confirmedRowSet) {
        throw new ConfirmationRequiredError('The strings in this scope changed after the confirmation.', confirmationScope);
      }
      await archiveLockedTranslations(tx, deletedIds, input.editedBy);
      await tx.delete(translations).where(translationIdIn(deletedIds));
      const deleteCount = deletedIds.length;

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

      return { deletedIds, deletedCount: deleteCount, skippedProtected };
    });

    await scheduleSemanticRemovalBatch(result.deletedIds);
    return { deletedCount: result.deletedCount, skippedProtected: result.skippedProtected };
  } catch (error) {
    if (error instanceof ConfirmationRequiredError) throw error;
    throw new DatabaseError('Failed to bulk delete workspace strings by filter', error);
  }
}

/**
 * The rows a bulk status change may write, locked in id order (same order for every caller, so overlapping selections
 * cannot deadlock). Postgres checks `statusGuard` again on a row it had to wait for and returns its newest values, so
 * the caller can count on status, version and text until its transaction ends.
 */
async function lockRowsForStatusChange(tx: Pick<typeof db, 'select'>, ids: number[], statusGuard: SQL) {
  return await tx
    .select({
      id: translations.id,
      status: translations.status,
      version: translations.version,
      vietnameseText: translations.vietnameseText,
    })
    .from(translations)
    .where(and(inArray(translations.id, ids), statusGuard))
    .orderBy(asc(translations.id))
    .for('no key update');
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
      const approvable = await lockRowsForStatusChange(tx, uniqueIds, ne(translations.status, 'approved'));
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

      await tx
        .update(translations)
        .set({
          status: 'approved',
          version: sql`${translations.version} + 1`,
          ...currentSourceReviewSnapshotSql(),
          lastEditedBy: editedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(inArray(translations.id, approvable.map((row) => row.id)));

      for (const row of approvable) {
        const nextVersion = row.version + 1;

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
      const unapprovable = await lockRowsForStatusChange(tx, uniqueIds, eq(translations.status, 'approved'));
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

      await tx
        .update(translations)
        .set({
          status: 'needs_review',
          version: sql`${translations.version} + 1`,
          lastEditedBy: editedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(inArray(translations.id, unapprovable.map((row) => row.id)));

      for (const row of unapprovable) {
        const nextVersion = row.version + 1;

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
