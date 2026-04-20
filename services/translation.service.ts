import { db } from '@/db';
import {
  translations,
  auditLog,
  type NewTranslation,
} from '@/db/schema';
import {
  eq,
  and,
  inArray,
  sql,
  count,
  ne,
  desc,
} from 'drizzle-orm';
import { DatabaseError, NotFoundError } from '@/lib/errors';
import type {
  TranslationStatus,
  TranslationGroup,
  TranslationOption,
  PaginatedResult,
} from '@/types';

// ─── Public API ─────────────────────────────────────────────

/**
 * Find InstanceIDs that have multiple translation candidates (duplicates)
 * which haven't been evaluated yet. This is the entry point for the
 * AI evaluation pipeline — equivalent to the "Lấy IDs Cần Xử Lý"
 * node in the original n8n workflow.
 *
 * @param limit - Maximum number of InstanceIDs to return per batch
 * @returns Array of InstanceIDs ready for evaluation
 */
export async function findDuplicateInstanceIds(limit: number = 10): Promise<string[]> {
  try {
    const result = await db
      .select({ instanceId: translations.instanceId })
      .from(translations)
      .where(eq(translations.status, 'pending'))
      .groupBy(translations.instanceId)
      .having(sql`count(${translations.instanceId}) > 1`)
      .orderBy(sql`min(${translations.originalRow}) asc`)
      .limit(limit);

    return result.map((row) => row.instanceId);
  } catch (error) {
    throw new DatabaseError(
      'Failed to query duplicate InstanceIDs',
      error
    );
  }
}

/**
 * Fetch all translation candidates for a given InstanceID and
 * group them into the structured format expected by the AI evaluator.
 * Equivalent to the "Code (Nhóm dữ liệu)" node in n8n.
 *
 * @param instanceId - The Sims 4 string identifier to look up
 * @returns A TranslationGroup with labeled options (A, B, C...)
 */
export async function getTranslationGroup(
  instanceId: string
): Promise<TranslationGroup | null> {
  try {
    const rows = await db
      .select()
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, instanceId),
          eq(translations.status, 'pending')
        )
      )
      .orderBy(translations.originalRow);

    if (rows.length === 0) return null;

    const vietnameseOptions: TranslationOption[] = rows.map((row, index) => ({
      id: String.fromCharCode(65 + index), // A, B, C, D...
      text: row.vietnameseText.trim(),
      translationId: row.id,
      originalRow: row.originalRow,
    }));

    return {
      instanceId,
      englishText: rows[0].englishText.trim(),
      vietnameseOptions,
    };
  } catch (error) {
    throw new DatabaseError(
      `Failed to fetch translations for InstanceID '${instanceId}'`,
      error
    );
  }
}

/**
 * Mark the selected translation as approved and all others as rejected.
 * This is the core mutation that replaces the old NocoDB "Update a row"
 * step — now executed directly against PostgreSQL via Drizzle.
 *
 * @param instanceId - The InstanceID being evaluated
 * @param approvedTranslationId - DB ID of the winning translation
 * @param confidenceScore - AI confidence (1-10)
 * @param reason - AI reasoning for the selection
 */
export async function applyEvaluationResult(
  instanceId: string,
  approvedTranslationId: number,
  confidenceScore: number,
  reason: string
): Promise<{ approved: number; rejected: number }> {
  try {
    const now = new Date();

    // Fetch all pending translations for this InstanceID
    const allPending = await db
      .select({ id: translations.id })
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, instanceId),
          eq(translations.status, 'pending')
        )
      );

    const rejectedIds = allPending
      .map((row) => row.id)
      .filter((id) => id !== approvedTranslationId);

    // Use a transaction to ensure both updates succeed or both fail
    await db.transaction(async (tx) => {
      // 1. Approve the selected translation
      await tx
        .update(translations)
        .set({
          status: 'approved',
          confidenceScore,
          evaluationReason: reason,
          evaluatedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, approvedTranslationId));

      // 2. Reject all other candidates for this InstanceID
      if (rejectedIds.length > 0) {
        await tx
          .update(translations)
          .set({
            status: 'rejected',
            confidenceScore,
            evaluationReason: `Rejected in favor of translation #${approvedTranslationId}: ${reason}`,
            evaluatedAt: now,
            updatedAt: now,
          })
          .where(inArray(translations.id, rejectedIds));
      }

      // 3. Audit trail
      await tx.insert(auditLog).values({
        action: 'translation.evaluated',
        entityType: 'translations',
        entityId: approvedTranslationId,
        details: {
          instanceId,
          confidenceScore,
          reason,
          rejectedIds,
          rejectedCount: rejectedIds.length,
        },
        performedBy: 'system',
      });
    });

    return { approved: 1, rejected: rejectedIds.length };
  } catch (error) {
    throw new DatabaseError(
      `Failed to apply evaluation result for InstanceID '${instanceId}'`,
      error
    );
  }
}

/**
 * Insert an AI-generated fallback translation when all existing
 * options scored below the confidence threshold.
 * The new row is created with status 'ai_generated' and flagged
 * for human review in the dashboard.
 *
 * @param instanceId - The InstanceID that needed a fallback
 * @param englishText - Original English source text
 * @param generatedVietnamese - The AI-generated Vietnamese text
 * @param reason - Why the fallback was triggered
 * @returns The newly created translation record
 */
export async function insertFallbackTranslation(
  instanceId: string,
  englishText: string,
  generatedVietnamese: string,
  reason: string
): Promise<{ id: number }> {
  try {
    const result = await db.transaction(async (tx) => {
      // 1. Mark all existing pending options as rejected
      await tx
        .update(translations)
        .set({
          status: 'rejected',
          evaluationReason: `All options below confidence threshold. Fallback generated.`,
          evaluatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(translations.instanceId, instanceId),
            eq(translations.status, 'pending')
          )
        );

      // 2. Insert the AI-generated translation
      const [inserted] = await tx
        .insert(translations)
        .values({
          instanceId,
          englishText,
          vietnameseText: generatedVietnamese,
          status: 'ai_generated',
          evaluationReason: reason,
          evaluatedAt: new Date(),
        })
        .returning({ id: translations.id });

      // 3. Audit trail
      await tx.insert(auditLog).values({
        action: 'translation.fallback_generated',
        entityType: 'translations',
        entityId: inserted.id,
        details: { instanceId, reason },
        performedBy: 'system',
      });

      return inserted;
    });

    return result;
  } catch (error) {
    throw new DatabaseError(
      `Failed to insert fallback translation for InstanceID '${instanceId}'`,
      error
    );
  }
}

/**
 * Manually override an AI decision from the HITL dashboard.
 * Allows an admin to change the status and optionally edit
 * the Vietnamese text of any translation.
 *
 * @param translationId - DB ID of the translation to update
 * @param status - New status to set
 * @param vietnameseText - Optional corrected text
 * @param performedBy - Username of the admin
 */
export async function overrideTranslation(
  translationId: number,
  status: TranslationStatus,
  performedBy: string,
  vietnameseText?: string
): Promise<void> {
  try {
    const existing = await db
      .select()
      .from(translations)
      .where(eq(translations.id, translationId))
      .limit(1);

    if (existing.length === 0) {
      throw new NotFoundError('Translation', translationId);
    }

    await db.transaction(async (tx) => {
      const updateData: Record<string, unknown> = {
        status,
        updatedAt: new Date(),
      };

      if (vietnameseText !== undefined) {
        updateData.vietnameseText = vietnameseText;
      }

      await tx
        .update(translations)
        .set(updateData)
        .where(eq(translations.id, translationId));

      await tx.insert(auditLog).values({
        action: 'translation.overridden',
        entityType: 'translations',
        entityId: translationId,
        details: {
          previousStatus: existing[0].status,
          newStatus: status,
          textEdited: vietnameseText !== undefined,
        },
        performedBy,
      });
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(
      `Failed to override translation #${translationId}`,
      error
    );
  }
}

/**
 * Retrieve a paginated list of translations filtered by status.
 * Powers the dashboard's evaluation review queue.
 */
export async function listTranslations(
  options: {
    status?: TranslationStatus;
    page?: number;
    pageSize?: number;
  } = {}
): Promise<PaginatedResult<typeof translations.$inferSelect>> {
  const { status, page = 1, pageSize = 20 } = options;
  const offset = (page - 1) * pageSize;

  try {
    const whereClause = status
      ? eq(translations.status, status)
      : undefined;

    const [data, totalResult] = await Promise.all([
      db
        .select()
        .from(translations)
        .where(whereClause)
        .orderBy(desc(translations.updatedAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ total: count() })
        .from(translations)
        .where(whereClause),
    ]);

    const total = totalResult[0]?.total ?? 0;

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  } catch (error) {
    throw new DatabaseError('Failed to list translations', error);
  }
}

/**
 * Get summary statistics for the dashboard overview.
 */
export async function getTranslationStats(): Promise<{
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  aiGenerated: number;
  needsReview: number;
  duplicateGroups: number;
}> {
  try {
    const [stats, duplicates] = await Promise.all([
      db
        .select({
          status: translations.status,
          count: count(),
        })
        .from(translations)
        .groupBy(translations.status),
      db
        .select({ count: count() })
        .from(
          db
            .select({ instanceId: translations.instanceId })
            .from(translations)
            .where(eq(translations.status, 'pending'))
            .groupBy(translations.instanceId)
            .having(sql`count(${translations.instanceId}) > 1`)
            .as('duplicates')
        ),
    ]);

    const statusMap = Object.fromEntries(
      stats.map((s) => [s.status, s.count])
    );

    return {
      total: stats.reduce((sum, s) => sum + s.count, 0),
      pending: statusMap.pending ?? 0,
      approved: statusMap.approved ?? 0,
      rejected: statusMap.rejected ?? 0,
      aiGenerated: statusMap.ai_generated ?? 0,
      needsReview: statusMap.needs_review ?? 0,
      duplicateGroups: duplicates[0]?.count ?? 0,
    };
  } catch (error) {
    throw new DatabaseError('Failed to get translation stats', error);
  }
}
