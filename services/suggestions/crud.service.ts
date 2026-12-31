import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { AppError, DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { isProtectedStatus } from '@/domain/translation-status';
import { scheduleSemanticSync, type SemanticScheduleResult } from '../semantic-memory.service';
import { currentSourceReviewSnapshotSql } from '../source-snapshot.service';
import { protectedStatusSql, unprotectedStatusSql } from '../translation-status-sql';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
  TranslationStatus,
  TranslationSuggestionSource,
  TranslationSuggestionStatus,
} from '@/types';

export interface TranslationSuggestionDto {
  id: number;
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  status: TranslationSuggestionStatus;
  errorMessage: string | null;
  completedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
  rubric?: CandidateEvaluationRubric | null;
  riskFlags?: EvaluationRiskFlag[];
  groundingWarnings?: string[];
  languageStatus?: EvaluationLanguageStatus;
  formatStatus?: EvaluationFormatStatus;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  evaluatedAt?: string | null;
  isScoreStale?: boolean;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: CandidateScore['notScoredReasonCategory'];
  evaluationMode?: CandidateScore['evaluationMode'];
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  sourceCacheStats?: CandidateScore['sourceCacheStats'];
}

export function preserveSuggestedTextInput(value: string): string {
  if (!/\S/u.test(value)) {
    throw new ValidationError('suggestedText cannot be empty');
  }
  return value;
}

const AI_PROCESSING_PLACEHOLDER = 'AI generation in progress...';

export const suggestionSelect = {
  id: translationSuggestions.id,
  translationId: translationSuggestions.translationId,
  suggestedText: translationSuggestions.suggestedText,
  source: translationSuggestions.source,
  status: translationSuggestions.status,
  errorMessage: translationSuggestions.errorMessage,
  completedAt: translationSuggestions.completedAt,
  createdBy: translationSuggestions.createdBy,
  createdAt: translationSuggestions.createdAt,
  updatedAt: translationSuggestions.updatedAt,
};

export async function deleteTranslationHistory(input: {
  historyId: number;
  deletedBy: string;
}): Promise<{ deletedId: number; translationId: number }> {
  const realId = Math.abs(input.historyId);
  try {
    return await db.transaction(async (tx) => {
      const [version] = await tx
        .select({
          id: translationVersions.id,
          translationId: translationVersions.translationId,
          editSource: translationVersions.editSource,
        })
        .from(translationVersions)
        .where(eq(translationVersions.id, realId))
        .limit(1);

      if (!version) {
        throw new NotFoundError('Translation version', realId);
      }

      await tx.delete(translationVersions).where(eq(translationVersions.id, realId));

      await tx.insert(auditLog).values({
        action: 'translation.history_deleted',
        entityType: 'translation_versions',
        entityId: realId,
        details: {
          translationId: version.translationId,
          editSource: version.editSource,
        },
        performedBy: input.deletedBy,
        createdAt: new Date(),
      });

      return {
        deletedId: input.historyId,
        translationId: version.translationId,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to delete history entry #${realId}`, error);
  }
}

export async function createTranslationSuggestion(input: {
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  createdBy: string;
  touchStatus?: boolean;
  evaluationReason?: string | null;
  executor?: {
    select: typeof db.select;
    insert: typeof db.insert;
    update: typeof db.update;
  };
}): Promise<{ suggestion: TranslationSuggestionDto; created: boolean }> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    const executor = (input.executor ?? db) as {
      select: typeof db.select;
      insert: typeof db.insert;
      update: typeof db.update;
    };

    const run = async (tx: typeof db) => {
      const [translation] = await tx
        .select({
          id: translations.id,
          status: translations.status,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const [existingSuggestion] = await tx
        .select({
          ...suggestionSelect,
        })
        .from(translationSuggestions)
        .where(
          input.source === 'human'
            ? and(
                eq(translationSuggestions.translationId, input.translationId),
                eq(translationSuggestions.source, 'human'),
                eq(translationSuggestions.createdBy, input.createdBy)
              )
            : and(
                eq(translationSuggestions.translationId, input.translationId),
                eq(translationSuggestions.suggestedText, suggestedText),
                eq(translationSuggestions.source, input.source)
              )
        )
        .limit(1);

      if (existingSuggestion) {
        if (input.source === 'human' && existingSuggestion.suggestedText !== suggestedText) {
          const now = new Date();
          const [updatedSuggestion] = await tx
            .update(translationSuggestions)
          .set({
            suggestedText,
            status: 'ready',
            errorMessage: null,
            completedAt: null,
            updatedAt: now,
          })
            .where(eq(translationSuggestions.id, existingSuggestion.id))
            .returning({
              ...suggestionSelect,
            });

          await tx.update(translations).set({ updatedAt: now }).where(eq(translations.id, input.translationId));

          await tx.insert(auditLog).values({
            action: 'translation.suggestion_updated',
            entityType: 'translation_suggestions',
            entityId: updatedSuggestion.id,
            details: {
              translationId: input.translationId,
              source: input.source,
              draft: true,
            },
            performedBy: input.createdBy,
            createdAt: now,
          });

          return {
            suggestion: updatedSuggestion,
            created: false,
          };
        }

        return {
          suggestion: existingSuggestion,
          created: false,
        };
      }

      const now = new Date();
      const [suggestion] = await tx
        .insert(translationSuggestions)
        .values({
          translationId: input.translationId,
          suggestedText,
          source: input.source,
          status: 'ready',
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning({
          ...suggestionSelect,
        });

      const updateData: Record<string, unknown> = {
        updatedAt: now,
      };

      if (input.source === 'ai') {
        updateData.aiSuggestion = suggestedText;
        updateData.aiSuggestedAt = now;
        updateData.evaluationReason = input.evaluationReason ?? 'AI suggestion created.';
        if (!isProtectedStatus(translation.status)) {
          updateData.status = 'ai_translated';
        }
      }

      if (input.touchStatus !== false || Object.keys(updateData).length > 1) {
        await tx.update(translations).set(updateData).where(eq(translations.id, input.translationId));
      }

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_created',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: input.translationId,
          source: input.source,
          created: true,
          draft: input.source === 'human',
        },
        performedBy: input.createdBy,
        createdAt: now,
      });

      return {
        suggestion,
        created: true,
      };
    };

    if (input.executor) {
      return await run(executor as typeof db);
    }

    return await db.transaction(async (tx) => run(tx as unknown as typeof db));
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to create suggestion for translation #${input.translationId}`, error);
  }
}

export async function createProcessingAiSuggestion(input: {
  translationId: number;
  createdBy: string;
  /** Answers 409 while another AI suggestion of the row is running, instead of handing that one back. */
  rejectIfProcessing?: boolean;
}): Promise<{ suggestion: TranslationSuggestionDto; created: boolean }> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('workspace-ai-generation'), hashtext(${String(input.translationId)}))`
      );

      const [translation] = await tx
        .select({ id: translations.id })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const [existingProcessing] = await tx
        .select({ ...suggestionSelect })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.translationId, input.translationId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.status, 'processing')
          )
        )
        .orderBy(desc(translationSuggestions.updatedAt), desc(translationSuggestions.id))
        .limit(1);

      if (existingProcessing) {
        if (input.rejectIfProcessing) {
          throw new AppError('An AI suggestion for this row is still being generated.', 409, 'AI_GENERATION_RUNNING');
        }
        return { suggestion: existingProcessing, created: false };
      }

      const now = new Date();
      const [existingPlaceholder] = await tx
        .select({ ...suggestionSelect })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.translationId, input.translationId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.suggestedText, AI_PROCESSING_PLACEHOLDER),
            eq(translationSuggestions.createdBy, input.createdBy)
          )
        )
        .orderBy(desc(translationSuggestions.updatedAt), desc(translationSuggestions.id))
        .limit(1);

      if (existingPlaceholder) {
        const [updated] = await tx
          .update(translationSuggestions)
          .set({
            status: 'processing',
            errorMessage: null,
            completedAt: null,
            updatedAt: now,
          })
          .where(eq(translationSuggestions.id, existingPlaceholder.id))
          .returning({ ...suggestionSelect });

        return { suggestion: updated, created: false };
      }

      const [suggestion] = await tx
        .insert(translationSuggestions)
        .values({
          translationId: input.translationId,
          suggestedText: AI_PROCESSING_PLACEHOLDER,
          source: 'ai',
          status: 'processing',
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ ...suggestionSelect });

      await tx.insert(auditLog).values({
        action: 'translation.ai_generation_queued',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: input.translationId,
          source: 'ai',
        },
        performedBy: input.createdBy,
        createdAt: now,
      });

      return { suggestion, created: true };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError(`Failed to queue AI suggestion for translation #${input.translationId}`, error);
  }
}

export async function completeProcessingAiSuggestion(input: {
  suggestionId: number;
  suggestedText: string;
  evaluationReason: string;
  completedBy: string;
  /** Set for a refine: the `translations` row is not written at all, and the audit entry keeps the reason. */
  refinedFromSuggestionId?: number;
}): Promise<TranslationSuggestionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
          status: translationSuggestions.status,
          createdBy: translationSuggestions.createdBy,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }
      if (suggestion.source !== 'ai') {
        throw new ValidationError('Only AI suggestions can be completed by the AI worker.');
      }
      if (suggestion.status !== 'processing' || suggestion.createdBy !== input.completedBy) {
        throw new ValidationError('AI suggestion is not owned by this worker or is no longer processing.');
      }

      const [translation] = await tx
        .select({
          id: translations.id,
          status: translations.status,
        })
        .from(translations)
        .where(eq(translations.id, suggestion.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', suggestion.translationId);
      }

      const now = new Date();
      const [updatedSuggestion] = await tx
        .update(translationSuggestions)
        .set({
          suggestedText,
          status: 'ready',
          errorMessage: null,
          completedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(translationSuggestions.id, input.suggestionId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.status, 'processing'),
            eq(translationSuggestions.createdBy, input.completedBy)
          )
        )
        .returning({ ...suggestionSelect });

      if (!updatedSuggestion) {
        throw new ValidationError('AI suggestion is not owned by this worker or is no longer processing.');
      }

      if (input.refinedFromSuggestionId === undefined) {
        await tx
          .update(translations)
          .set({
            aiSuggestion: suggestedText,
            aiSuggestedAt: now,
            status: sql`case
              when ${protectedStatusSql(translations.status)}
                then ${translations.status}
              else 'ai_translated'
            end`,
            evaluationReason: input.evaluationReason,
            evaluatedAt: null,
            updatedAt: now,
          })
          .where(eq(translations.id, suggestion.translationId));
      }

      await tx.insert(auditLog).values({
        action: 'translation.ai_generation_completed',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
          ...(input.refinedFromSuggestionId === undefined
            ? {}
            : { refinedFromSuggestionId: input.refinedFromSuggestionId, evaluationReason: input.evaluationReason }),
        },
        performedBy: input.completedBy,
        createdAt: now,
      });

      return updatedSuggestion;
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to complete AI suggestion #${input.suggestionId}`, error);
  }
}

export async function failProcessingAiSuggestion(input: {
  suggestionId: number;
  reason: string;
  failedBy: string;
}): Promise<TranslationSuggestionDto | null> {
  try {
    const now = new Date();
    const [suggestion] = await db
      .select({
        id: translationSuggestions.id,
        source: translationSuggestions.source,
        status: translationSuggestions.status,
        createdBy: translationSuggestions.createdBy,
      })
      .from(translationSuggestions)
      .where(eq(translationSuggestions.id, input.suggestionId))
      .limit(1);

    if (!suggestion || suggestion.source !== 'ai' || suggestion.status !== 'processing') {
      return null;
    }

    if (suggestion.createdBy !== input.failedBy && input.failedBy !== 'system') {
      return null;
    }

    const [updated] = await db
      .update(translationSuggestions)
      .set({
        status: 'failed',
        errorMessage: input.reason,
        completedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(translationSuggestions.id, input.suggestionId),
          eq(translationSuggestions.source, 'ai'),
          eq(translationSuggestions.status, 'processing')
        )
      )
      .returning({ ...suggestionSelect });

    if (!updated) return null;

    await db.insert(auditLog).values({
      action: 'translation.ai_generation_failed',
      entityType: 'translation_suggestions',
      entityId: input.suggestionId,
      details: {
        translationId: updated.translationId,
        reason: input.reason,
      },
      performedBy: input.failedBy,
      createdAt: now,
    });

    return updated;
  } catch (error) {
    throw new DatabaseError(`Failed to mark AI suggestion #${input.suggestionId} as failed`, error);
  }
}

export async function updateTranslationSuggestion(input: {
  suggestionId: number;
  suggestedText: string;
  updatedBy: string;
}): Promise<TranslationSuggestionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
          createdBy: translationSuggestions.createdBy,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }

      const now = new Date();
      const [updated] = await tx
        .update(translationSuggestions)
        .set({
          suggestedText,
          status: 'ready',
          errorMessage: null,
          completedAt: null,
          updatedAt: now,
        })
        .where(eq(translationSuggestions.id, input.suggestionId))
        .returning({
          ...suggestionSelect,
        });

      await tx.update(translations).set({ updatedAt: now }).where(eq(translations.id, suggestion.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_updated',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
        },
        performedBy: input.updatedBy,
        createdAt: now,
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to update suggestion #${input.suggestionId}`, error);
  }
}

type SuggestionApprovalInput = {
  suggestionId: number;
  approvedBy: string;
  /** Reviewer's reason for approving past audit warnings; kept in the audit log details. */
  warningOverrideReason?: string;
};

type SuggestionApprovalResult = {
  translationId: number;
  suggestionId: number;
  status: TranslationStatus;
  version: number;
  updatedAt: Date;
  approvedText: string;
  semanticMemory?: SemanticScheduleResult;
};

/**
 * `explicit: true` is for a person's own choice and replaces the text of any row. Without it the approval is
 * automatic: a row that is approved or human_edited at UPDATE time keeps its text, nothing is written, and the
 * result is null. `explicit: 'drafts'` also replaces human_edited drafts, but never the text of an approved row.
 */
export async function approveTranslationSuggestion(
  input: SuggestionApprovalInput & { explicit: true }
): Promise<SuggestionApprovalResult>;
export async function approveTranslationSuggestion(
  input: SuggestionApprovalInput & { explicit?: boolean | 'drafts' }
): Promise<SuggestionApprovalResult | null>;
export async function approveTranslationSuggestion(
  input: SuggestionApprovalInput & { explicit?: boolean | 'drafts' }
): Promise<SuggestionApprovalResult | null> {
  if (input.suggestionId < 0) {
    throw new ValidationError('History entries are audit-only and cannot be approved.');
  }

  try {
    const statusGuard = input.explicit === true
      ? undefined
      : input.explicit === 'drafts'
        ? ne(translations.status, 'approved')
        : unprotectedStatusSql(translations.status);
    const result = await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
          source: translationSuggestions.source,
          status: translationSuggestions.status,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }
      if (suggestion.status !== 'ready') {
        throw new ValidationError('Only completed suggestions can be approved.');
      }

      const [translation] = await tx
        .select({
          id: translations.id,
          version: translations.version,
        })
        .from(translations)
        .where(eq(translations.id, suggestion.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', suggestion.translationId);
      }

      const now = new Date();
      const nextVersion = translation.version + 1;

      const [updated] = await tx
        .update(translations)
        .set({
          vietnameseText: suggestion.suggestedText,
          status: 'approved',
          version: nextVersion,
          ...currentSourceReviewSnapshotSql(),
          lastEditedBy: input.approvedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(and(eq(translations.id, suggestion.translationId), statusGuard))
        .returning({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          updatedAt: translations.updatedAt,
        });

      if (!updated) {
        if (input.explicit === true) throw new NotFoundError('Translation', suggestion.translationId);
        return null;
      }

      await tx.insert(translationVersions).values({
        translationId: suggestion.translationId,
        version: nextVersion,
        vietnameseText: suggestion.suggestedText,
        editedBy: input.approvedBy,
        editSource: 'approve_suggestion',
        createdAt: now,
      });

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_approved',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
          version: nextVersion,
          ...(input.warningOverrideReason ? { warningOverrideReason: input.warningOverrideReason } : {}),
        },
        performedBy: input.approvedBy,
        createdAt: now,
      });

      return {
        translationId: suggestion.translationId,
        suggestionId: suggestion.id,
        status: updated.status,
        version: updated.version,
        updatedAt: updated.updatedAt,
        approvedText: suggestion.suggestedText,
      };
    });

    if (!result) return null;

    const semanticMemory = await scheduleSemanticSync(result.translationId);
    return { ...result, semanticMemory };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to approve suggestion #${input.suggestionId}`, error);
  }
}

export async function deleteTranslationSuggestion(input: {
  suggestionId: number;
  deletedBy: string;
}): Promise<{ deletedId: number; translationId: number }> {
  if (input.suggestionId < 0) {
    return deleteTranslationHistory({
      historyId: input.suggestionId,
      deletedBy: input.deletedBy,
    });

  }

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }

      await tx.delete(translationSuggestions).where(eq(translationSuggestions.id, input.suggestionId));

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_deleted',
        entityType: 'translation_suggestions',
        entityId: input.suggestionId,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
        },
        performedBy: input.deletedBy,
        createdAt: new Date(),
      });

      return {
        deletedId: suggestion.id,
        translationId: suggestion.translationId,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to delete suggestion #${input.suggestionId}`, error);
  }
}
