import { db } from '@/db';
import { translations, lot51StringSources, projectFiles, translationVersions, auditLog } from '@/db/schema';
import { and, eq, inArray, or } from 'drizzle-orm';
import { ConflictError, DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type { TranslationStatus } from '@/types';
import { scheduleSemanticRemoval, scheduleSemanticSync, type SemanticScheduleResult } from '@/services/semantic-memory.service';
import type { WorkspaceBatchTransitionItemOf } from '@/contracts/workspace';
import { currentSourceReviewSnapshotSql, currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues, WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import { isProtectedStatus } from '@/domain/translation-status';
import { normalizeWorkspaceVietnameseTextForSave } from '@/lib/workspace-save-text';
import { recordApprovalFeedback } from '@/services/feedback-loop.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import { getWorkspaceStringById, type WorkspaceDetail } from '@/services/workspace/detail.service';
import { makeSourceRowId, makeTargetRowId, parseWorkspaceRowId } from '@/services/workspace/row-id';

export type WorkspaceStatusMutationResult = WorkspaceBatchTransitionItemOf<Date> & { semanticMemory?: SemanticScheduleResult };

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
  /**
   * expectedText: the stored text a find and replace was made on. The save stops when the row holds another text by now,
   * and it is no review: a source that changed since the last review stays marked as changed.
   */
  options: { projectId?: string; fileId?: string; expectedText?: string } = {}
): Promise<{ id: number; rowId: string; translationId: number; status: TranslationStatus; version: number; updatedAt: Date; vietnameseText: string }> {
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
          // Edge spaces follow the live source.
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
      if (options.expectedText !== undefined && existing.vietnameseText !== options.expectedText) {
        throw new ConflictError(`Workspace string #${id} holds another text by now.`);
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
          ...(options.expectedText === undefined ? currentSourceReviewSnapshotSql() : {}),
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
          vietnameseText: translations.vietnameseText,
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
    if (error instanceof NotFoundError || error instanceof ValidationError || error instanceof ConflictError) throw error;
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
