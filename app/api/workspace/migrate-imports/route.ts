import { NextResponse } from 'next/server';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { translations, translationSuggestions, translationVersions } from '@/db/schema';
import { formatErrorResponse } from '@/lib/errors';
import {
  getImportSuggestionCreatedBy,
  normalizeImportedVietnameseText,
  type ImportSuggestionCreatedBySource,
} from '@/services/dictionary.service';
import { currentSourceReviewSnapshotSql } from '@/services/source-snapshot.service';

export const dynamic = 'force-dynamic';

const IMPORT_EDIT_SOURCE_TO_CREATED_BY = {
  vietnamese_simple_import: 'vietnamese-simple-import',
  dictionary_import: 'dictionary-import',
} as const satisfies Record<string, ImportSuggestionCreatedBySource>;

type ImportEditSource = keyof typeof IMPORT_EDIT_SOURCE_TO_CREATED_BY;

type MigratedSuggestionInsert = {
  translationId: number;
  suggestedText: string;
  source: 'human';
  status: 'ready';
  errorMessage: null;
  completedAt: Date;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
};

type ImportedActiveDraft = {
  translationId: number;
  vietnameseText: string;
  editSource: ImportEditSource;
  createdAt: Date;
  version: number;
};

type ExistingTranslationForRepair = {
  id: number;
  status: string;
  vietnameseText: string;
  version: number;
  lastEditedBy: string;
  lastEditedAt: Date | null;
};

function isImportEditSource(value: string): value is ImportEditSource {
  return value in IMPORT_EDIT_SOURCE_TO_CREATED_BY;
}

function normalizeSuggestionTextKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function isImportAuthoredEdit(lastEditedBy: string, importSource: ImportSuggestionCreatedBySource): boolean {
  const normalizedLastEditedBy = lastEditedBy.toLowerCase();
  const normalizedImportSource = importSource.toLowerCase();
  return (
    normalizedLastEditedBy === normalizedImportSource ||
    normalizedLastEditedBy.startsWith(`${normalizedImportSource}:`)
  );
}

function shouldRepairImportedActiveDraft(
  current: ExistingTranslationForRepair,
  draft: ImportedActiveDraft
): boolean {
  if (current.status === 'approved') {
    return false;
  }

  const importSource = IMPORT_EDIT_SOURCE_TO_CREATED_BY[draft.editSource];
  const activeTextIsEmpty = current.vietnameseText.trim() === '';
  const activeEditIsImportAuthored = isImportAuthoredEdit(current.lastEditedBy, importSource);
  const activeEditTime = current.lastEditedAt?.getTime() ?? 0;
  const importedEditTime = draft.createdAt.getTime();
  const activeRowIsBehindImport =
    current.version <= draft.version && (activeEditTime === 0 || activeEditTime <= importedEditTime);

  return activeTextIsEmpty || activeEditIsImportAuthored || activeRowIsBehindImport;
}

export async function POST() {
  try {
    const importEditSources = Object.keys(IMPORT_EDIT_SOURCE_TO_CREATED_BY) as ImportEditSource[];
    const versionRows = await db
      .select({
        id: translationVersions.id,
        translationId: translationVersions.translationId,
        version: translationVersions.version,
        vietnameseText: translationVersions.vietnameseText,
        editSource: translationVersions.editSource,
        createdAt: translationVersions.createdAt,
      })
      .from(translationVersions)
      .where(inArray(translationVersions.editSource, importEditSources))
      .orderBy(desc(translationVersions.createdAt), desc(translationVersions.id));

    const candidateByKey = new Map<string, MigratedSuggestionInsert>();
    const latestDraftByTranslationId = new Map<number, ImportedActiveDraft>();

    for (const versionRow of versionRows) {
      if (!isImportEditSource(versionRow.editSource)) {
        continue;
      }

      const suggestedText = normalizeImportedVietnameseText(versionRow.vietnameseText);
      if (!suggestedText) {
        continue;
      }

      const normalizedTextKey = normalizeSuggestionTextKey(suggestedText);
      if (!normalizedTextKey) {
        continue;
      }

      const createdAt = versionRow.createdAt ?? new Date();
      if (!latestDraftByTranslationId.has(versionRow.translationId)) {
        latestDraftByTranslationId.set(versionRow.translationId, {
          translationId: versionRow.translationId,
          vietnameseText: suggestedText,
          editSource: versionRow.editSource,
          createdAt,
          version: versionRow.version,
        });
      }

      const createdBy = getImportSuggestionCreatedBy(
        suggestedText,
        IMPORT_EDIT_SOURCE_TO_CREATED_BY[versionRow.editSource]
      );
      const candidateKey = `${versionRow.translationId}|${normalizedTextKey}`;

      if (!candidateByKey.has(candidateKey)) {
        candidateByKey.set(candidateKey, {
          translationId: versionRow.translationId,
          suggestedText,
          source: 'human',
          status: 'ready',
          errorMessage: null,
          completedAt: createdAt,
          createdBy,
          createdAt,
          updatedAt: createdAt,
        });
      }
    }

    const candidates = [...candidateByKey.values()];
    if (candidates.length === 0) {
      return NextResponse.json({
        success: true,
        data: {
          totalFound: versionRows.length,
          candidateCount: 0,
          insertedCount: 0,
          skippedCount: 0,
          activeUpdatedCount: 0,
          approvedSkippedCount: 0,
          missingTranslationCount: 0,
        },
      });
    }

    const translationIds = [...new Set(candidates.map((candidate) => candidate.translationId))];
    const repairTimestamp = new Date();
    const migrationResult = await db.transaction(async (tx) => {
      const existingTranslations = await tx
        .select({
          id: translations.id,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
          version: translations.version,
          lastEditedBy: translations.lastEditedBy,
          lastEditedAt: translations.lastEditedAt,
        })
        .from(translations)
        .where(inArray(translations.id, translationIds));
      const translationById = new Map(existingTranslations.map((row) => [row.id, row]));

      const existingSuggestions = await tx
        .select({
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
        })
        .from(translationSuggestions)
        .where(
          and(
            inArray(translationSuggestions.translationId, translationIds),
            eq(translationSuggestions.source, 'human')
          )
        );

      const existingKeys = new Set(
        existingSuggestions.map(
          (suggestion) =>
            `${suggestion.translationId}|${normalizeSuggestionTextKey(suggestion.suggestedText)}`
        )
      );
      const newSuggestions = candidates.filter(
        (candidate) =>
          !existingKeys.has(`${candidate.translationId}|${normalizeSuggestionTextKey(candidate.suggestedText)}`)
      );

      for (let index = 0; index < newSuggestions.length; index += 500) {
        await tx
          .insert(translationSuggestions)
          .values(newSuggestions.slice(index, index + 500))
          .onConflictDoNothing();
      }

      let activeUpdatedCount = 0;
      let approvedSkippedCount = 0;
      let missingTranslationCount = 0;

      for (const draft of latestDraftByTranslationId.values()) {
        const currentTranslation = translationById.get(draft.translationId);
        if (!currentTranslation) {
          missingTranslationCount += 1;
          continue;
        }

        if (currentTranslation.status === 'approved') {
          approvedSkippedCount += 1;
          continue;
        }

        if (!shouldRepairImportedActiveDraft(currentTranslation, draft)) {
          continue;
        }

        const lastEditedBy = IMPORT_EDIT_SOURCE_TO_CREATED_BY[draft.editSource];
        const normalizedLastEditedBy = lastEditedBy.toLowerCase();
        const updatedRows = await tx
          .update(translations)
          .set({
            vietnameseText: draft.vietnameseText,
            status: 'needs_review',
            version: sql`greatest(${translations.version}, ${draft.version})`,
            ...currentSourceReviewSnapshotSql(),
            lastEditedBy,
            lastEditedAt: draft.createdAt,
            updatedAt: repairTimestamp,
          })
          .where(
            and(
              eq(translations.id, draft.translationId),
              sql`${translations.status} <> 'approved'`,
              sql`(
                btrim(${translations.vietnameseText}) = ''
                or lower(${translations.lastEditedBy}) = ${normalizedLastEditedBy}
                or lower(${translations.lastEditedBy}) like ${`${normalizedLastEditedBy}:%`}
                or (
                  ${translations.version} <= ${draft.version}
                  and (
                    ${translations.lastEditedAt} is null
                    or ${translations.lastEditedAt} <= ${draft.createdAt}
                  )
                )
              )`,
              sql`(
                ${translations.vietnameseText} is distinct from ${draft.vietnameseText}
                or ${translations.status} is distinct from ${'needs_review'}
                or ${translations.lastEditedBy} is distinct from ${lastEditedBy}
                or ${translations.lastEditedAt} is distinct from ${draft.createdAt}
                or ${translations.version} < ${draft.version}
              )`
            )
          )
          .returning({ id: translations.id });

        activeUpdatedCount += updatedRows.length;
      }

      return {
        insertedCount: newSuggestions.length,
        skippedCount: candidates.length - newSuggestions.length,
        activeUpdatedCount,
        approvedSkippedCount,
        missingTranslationCount,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        totalFound: versionRows.length,
        candidateCount: candidates.length,
        insertedCount: migrationResult.insertedCount,
        skippedCount: migrationResult.skippedCount,
        activeUpdatedCount: migrationResult.activeUpdatedCount,
        approvedSkippedCount: migrationResult.approvedSkippedCount,
        missingTranslationCount: migrationResult.missingTranslationCount,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
