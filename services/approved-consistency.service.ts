import { db } from '@/db';
import { translations } from '@/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import {
  APPROVED_CONSISTENCY_MAX_GROUPS,
  buildApprovedConsistencyGroups,
  buildApprovedReusedGroups,
  partitionDismissedGroups,
  planApprovedConsistencyUpdate,
  type ApprovedConsistencyGroup,
} from '@/lib/approved-consistency';
import { approveTranslationSuggestion, createTranslationSuggestion } from '@/services/translation-suggestions.service';

// Exact source text, trimmed: case and line breaks are meaningful in game strings ("SKILLS" vs "Skills").
const englishKeySql = sql`btrim(${translations.englishText})`;

/** Same English source, different approved Vietnamese texts. */
export async function listApprovedConsistencyGroups(dismissed: string[] = []) {
  return listGroups(translations.englishText, translations.vietnameseText, buildApprovedConsistencyGroups, dismissed);
}

/** Same approved Vietnamese text, different English sources: the two languages swap places in the rows and the groups. */
export async function listApprovedReusedGroups(dismissed: string[] = []) {
  return listGroups(translations.vietnameseText, translations.englishText, buildApprovedReusedGroups, dismissed);
}

type TextColumn = typeof translations.englishText | typeof translations.vietnameseText;

/** Dismissal ids (see approvedConsistencyDismissalId) are applied before the cap so dismissed groups never hide later ones. */
async function listGroups(
  shared: TextColumn,
  variant: TextColumn,
  buildGroups: typeof buildApprovedConsistencyGroups,
  dismissed: string[]
): Promise<{
  groups: ApprovedConsistencyGroup[];
  dismissedGroups: ApprovedConsistencyGroup[];
  visibleTotal: number;
  dismissedTotal: number;
}> {
  try {
    const rows = await db.execute<{
      key: string;
      shared_text: string;
      variant_text: string;
      translation_ids: number[];
      packs: string[];
    }>(sql`
      with variants as (
        select
          btrim(${shared}) as key,
          min(${shared}) as shared_text,
          ${variant} as variant_text,
          array_agg(${translations.id} order by ${translations.id}) as translation_ids,
          array_agg(distinct ${translations.sourceScopeKey}) as packs
        from ${translations}
        where ${translations.status} = 'approved'
          and ${translations.targetLocale} = ${WORKSPACE_TARGET_LOCALE}
          and btrim(${translations.vietnameseText}) <> ''
        group by 1, 3
      )
      select key, shared_text, variant_text, translation_ids, packs
      from variants
      where key in (select key from variants group by key having count(*) > 1)
    `);

    const all = buildGroups(
      rows.map((row) => ({
        key: row.key,
        englishText: row.shared_text,
        vietnameseText: row.variant_text,
        translationIds: row.translation_ids,
        packs: row.packs,
      })),
      Infinity
    );
    const split = partitionDismissedGroups(all, dismissed);
    return {
      groups: split.visible.slice(0, APPROVED_CONSISTENCY_MAX_GROUPS),
      dismissedGroups: split.dismissed.slice(0, APPROVED_CONSISTENCY_MAX_GROUPS),
      visibleTotal: split.visible.length,
      dismissedTotal: split.dismissed.length,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list approved consistency groups', error);
  }
}

/**
 * Makes every approved row of one English-text group use `vietnameseText`.
 * Each row goes through the same suggestion create + approve path as a manual option approval in the
 * workspace, so version history, audit log, option rows and semantic memory sync stay consistent.
 */
export async function applyApprovedConsistencyVariant(input: {
  key: string;
  vietnameseText: string;
  editedBy: string;
}): Promise<{ changedCount: number }> {
  try {
    const rows = await db
      .select({ id: translations.id, vietnameseText: translations.vietnameseText })
      .from(translations)
      .where(
        and(
          eq(translations.status, 'approved'),
          eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
          sql`btrim(${translations.vietnameseText}) <> ''`,
          sql`${englishKeySql} = ${input.key}`
        )
      );

    const plan = planApprovedConsistencyUpdate(rows, input.vietnameseText);
    if (!plan) {
      throw new ValidationError('The chosen text is not a current variant of this group.');
    }

    // Sequential on purpose: each row is its own transaction, and re-running only touches rows still different.
    for (const translationId of plan.idsToChange) {
      const { suggestion } = await createTranslationSuggestion({
        translationId,
        suggestedText: input.vietnameseText,
        source: 'tm',
        createdBy: input.editedBy,
      });
      await approveTranslationSuggestion({ suggestionId: suggestion.id, approvedBy: input.editedBy, explicit: true });
    }

    return { changedCount: plan.idsToChange.length };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
    throw new DatabaseError('Failed to apply approved consistency variant', error);
  }
}
