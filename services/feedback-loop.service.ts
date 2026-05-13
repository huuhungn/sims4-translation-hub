import { db } from '@/db';
import { ragEvaluationCases, translations } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import type { SourceScopeKind } from '@/types';

export interface ApprovalFeedbackInput {
  translationId: number;
  englishText: string;
  approvedVietnameseText: string;
  projectId: string;
  instanceId: string;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  dlcTag?: string | null;
  approvedBy: string;
  wasAiGenerated: boolean;
  wasUserEdited: boolean;
}

/**
 * Records user approval as a RAG evaluation case for continuous learning.
 * When a user approves or corrects a translation, the feedback is saved
 * as a new evaluation case so the RAG quality system can learn from it.
 *
 * This runs fire-and-forget — failures are logged but never block the approval flow.
 */
export async function recordApprovalFeedback(input: ApprovalFeedbackInput): Promise<void> {
  try {
    // Check for existing case to avoid duplicates
    const existing = await db
      .select({ id: ragEvaluationCases.id })
      .from(ragEvaluationCases)
      .where(
        and(
          eq(ragEvaluationCases.translationId, input.translationId),
          eq(ragEvaluationCases.caseType, 'user_approval')
        )
      )
      .limit(1);

    if (existing.length > 0) {
      return; // Already recorded
    }

    const notes = buildFeedbackNotes(input);

    await db.insert(ragEvaluationCases).values({
      translationId: input.translationId,
      projectId: input.projectId,
      instanceId: input.instanceId,
      caseType: 'user_approval',
      englishText: input.englishText,
      expectedVietnameseText: input.approvedVietnameseText,
      expectedEvidenceTier: 'approved_memory',
      dlcTag: input.dlcTag ?? undefined,
      sourceScopeKind: input.sourceScopeKind,
      sourceScopeKey: input.sourceScopeKey,
      notes,
    });

    console.log(
      `[FeedbackLoop] Recorded approval feedback for translation #${input.translationId} (${input.wasUserEdited ? 'user-corrected' : 'direct-approve'}).`
    );
  } catch (error) {
    // Never block the approval flow — log and continue
    console.warn(
      `[FeedbackLoop] Failed to record approval feedback for translation #${input.translationId}.`,
      error
    );
  }
}

function buildFeedbackNotes(input: ApprovalFeedbackInput): string {
  const parts: string[] = [
    `Approved by: ${input.approvedBy}`,
    `AI generated: ${input.wasAiGenerated ? 'yes' : 'no'}`,
    `User edited: ${input.wasUserEdited ? 'yes' : 'no'}`,
  ];

  if (input.wasUserEdited && input.wasAiGenerated) {
    parts.push('User corrected AI translation before approval.');
  } else if (!input.wasAiGenerated) {
    parts.push('User manually translated and approved.');
  } else {
    parts.push('AI translation approved without modifications.');
  }

  return parts.join(' | ');
}

/**
 * Records feedback for bulk approvals (batched insert).
 * Efficient for batch approve operations — skips already-recorded cases.
 */
export async function recordBulkApprovalFeedback(
  approvedTranslationIds: number[],
  editedBy: string,
  projectId: string
): Promise<{ recorded: number; skipped: number }> {
  if (approvedTranslationIds.length === 0) {
    return { recorded: 0, skipped: 0 };
  }

  try {
    // Fetch translation data for all approved IDs
    const translationRows = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        dlcTag: translations.dlcTag,
      })
      .from(translations)
      .where(
        and(
          ...approvedTranslationIds.map((id) => eq(translations.id, id))
        )
      );

    // Check existing cases
    const existingCases = await db
      .select({ translationId: ragEvaluationCases.translationId })
      .from(ragEvaluationCases)
      .where(
        and(
          eq(ragEvaluationCases.caseType, 'user_approval'),
          ...approvedTranslationIds.map((id) =>
            eq(ragEvaluationCases.translationId, id)
          )
        )
      );

    const existingIds = new Set(
      existingCases
        .map((row) => row.translationId)
        .filter((id): id is number => id !== null)
    );

    const newCases = translationRows
      .filter((row) => !existingIds.has(row.id))
      .map((row) => {
        const wasAiGenerated = Boolean(row.aiSuggestion);
        const wasUserEdited =
          wasAiGenerated && row.vietnameseText !== row.aiSuggestion;

        return {
          translationId: row.id,
          projectId,
          instanceId: row.instanceId,
          caseType: 'user_approval' as const,
          englishText: row.englishText,
          expectedVietnameseText: row.vietnameseText,
          expectedEvidenceTier: 'approved_memory' as const,
          dlcTag: row.dlcTag ?? undefined,
          sourceScopeKind: row.sourceScopeKind,
          sourceScopeKey: row.sourceScopeKey,
          notes: `Bulk approved by: ${editedBy} | AI generated: ${wasAiGenerated ? 'yes' : 'no'} | User edited: ${wasUserEdited ? 'yes' : 'no'}`,
        };
      });

    if (newCases.length > 0) {
      await db.insert(ragEvaluationCases).values(newCases);
    }

    console.log(
      `[FeedbackLoop] Bulk approval feedback: ${newCases.length} recorded, ${existingIds.size} skipped.`
    );

    return {
      recorded: newCases.length,
      skipped: existingIds.size,
    };
  } catch (error) {
    console.warn('[FeedbackLoop] Failed to record bulk approval feedback.', error);
    return { recorded: 0, skipped: 0 };
  }
}
