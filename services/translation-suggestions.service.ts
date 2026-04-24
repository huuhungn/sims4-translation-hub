import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { scheduleSemanticSync } from './semantic-memory.service';
import type { TranslationStatus, TranslationSuggestionSource } from '@/types';

export interface TranslationSuggestionDto {
  id: number;
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  createdAt: Date;
}

export async function listTranslationSuggestions(
  translationId: number
): Promise<TranslationSuggestionDto[]> {
  try {
    return await db
      .select({
        id: translationSuggestions.id,
        translationId: translationSuggestions.translationId,
        suggestedText: translationSuggestions.suggestedText,
        source: translationSuggestions.source,
        createdAt: translationSuggestions.createdAt,
      })
      .from(translationSuggestions)
      .where(eq(translationSuggestions.translationId, translationId))
      .orderBy(desc(translationSuggestions.createdAt), desc(translationSuggestions.id));
  } catch (error) {
    throw new DatabaseError(`Failed to list suggestions for translation #${translationId}`, error);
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
  const suggestedText = input.suggestedText.trim();
  if (!suggestedText) {
    throw new ValidationError('suggestedText cannot be empty');
  }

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
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
          source: translationSuggestions.source,
          createdAt: translationSuggestions.createdAt,
        })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.translationId, input.translationId),
            eq(translationSuggestions.suggestedText, suggestedText),
            eq(translationSuggestions.source, input.source)
          )
        )
        .limit(1);

      if (existingSuggestion) {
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
          createdAt: now,
        })
        .returning({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
          source: translationSuggestions.source,
          createdAt: translationSuggestions.createdAt,
        });

      const updateData: Record<string, unknown> = {
        updatedAt: now,
      };

      if (input.source === 'ai') {
        updateData.aiSuggestion = suggestedText;
        updateData.aiSuggestedAt = now;
        updateData.evaluationReason = input.evaluationReason ?? 'AI suggestion created.';
        if (translation.status !== 'approved' && translation.status !== 'human_edited') {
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

export async function approveTranslationSuggestion(input: {
  suggestionId: number;
  approvedBy: string;
}): Promise<{
  translationId: number;
  suggestionId: number;
  status: TranslationStatus;
  version: number;
  updatedAt: Date;
  approvedText: string;
}> {
  try {
    const result = await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
          source: translationSuggestions.source,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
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
          lastEditedBy: input.approvedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, suggestion.translationId))
        .returning({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          updatedAt: translations.updatedAt,
        });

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

    await scheduleSemanticSync(result.translationId);
    return result;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to approve suggestion #${input.suggestionId}`, error);
  }
}

export async function deleteTranslationSuggestion(input: {
  suggestionId: number;
  deletedBy: string;
}): Promise<{ deletedId: number; translationId: number }> {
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
        entityId: suggestion.id,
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
