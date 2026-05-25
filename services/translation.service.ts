import { db } from '@/db';
import {
  translations,
  auditLog,
} from '@/db/schema';
import {
  eq,
  and,
  inArray,
  isNull,
  sql,
  count,
  desc,
} from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { resolveTranslationContextTags } from './dlc-context.service';
import { scheduleSemanticRemoval, scheduleSemanticSync } from './semantic-memory.service';
import { ensureDefaultWorkspaceAssignment } from './project.service';
import { DEFAULT_PACK_TAG, getPackDisplayName, normalizePackTag } from '@/lib/sims-reference';
import type { SourceScopeKind } from '@/types';
import { createTranslationSuggestion } from './translation-suggestions.service';
import type {
  IngestTranslationPayloadItem,
  CandidateScore,
  CandidateEvaluationRubric,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationRiskFlag,
  TranslationStatus,
  TranslationGroup,
  TranslationOption,
  PaginatedResult,
} from '@/types';

export interface CanonicalIngestItem {
  instanceId: string;
  dlcTag?: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string;
  candidates: string[];
  originalRow: number | null;
  projectId?: string | null;
  fileId?: string | null;
}

export interface TranslationForEvaluation {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string | null;
  sourceLabel?: string | null;
  dlcTag?: string | null;
  categoryTag?: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
}

export interface TranslationForBatchTranslation {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  sourceLabel?: string | null;
  dlcTag: string;
  categoryTag?: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
}

export interface BatchGeneratedSuggestionValidationInput {
  score: number;
  scorePercent: number;
  absoluteScore?: number | null;
  qualityVerdict?: CandidateScore['qualityVerdict'];
  reasoning: string;
  rubric: CandidateEvaluationRubric;
  riskFlags: EvaluationRiskFlag[];
  languageStatus: EvaluationLanguageStatus;
  formatStatus: EvaluationFormatStatus;
  autoApproveBlockedReason: string;
  evaluationVersion: string;
  modelName?: string | null;
}

export interface Lot51EnglishProjectionInput {
  instanceId: string;
  englishText: string;
  pack: string;
  projectId?: string | null;
  fileId?: string | null;
  fileSlug?: string | null;
  fileTitle?: string | null;
}

export interface ProjectSourceProjectionInput {
  instanceId: string;
  englishText: string;
  sourceContentHash?: string | null;
  projectId: string;
  fileId: string;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  sourceLabel?: string | null;
}

export function normalizeIngestPayload(
  items: Array<IngestTranslationPayloadItem | {
    instanceId: string;
    dlcTag?: string | null;
    englishText: string;
    options: Array<string | number | boolean>;
  }>
): CanonicalIngestItem[] {
  const grouped = new Map<string, CanonicalIngestItem>();

  items.forEach((item, payloadIndex) => {
    const instanceId = item.instanceId?.trim();
    const dlcTag = normalizePackTag(item.dlcTag) || DEFAULT_PACK_TAG;
    const englishText = item.englishText?.trim();

    if (!instanceId || !englishText || !Array.isArray(item.options) || item.options.length === 0) {
      return;
    }

    const normalizedCandidates = item.options
      .map((option) => String(option).trim())
      .filter((option) => option.length > 0);

    if (normalizedCandidates.length === 0) {
      return;
    }

    const naturalKey = `${instanceId}|${dlcTag}`;
    const existing = grouped.get(naturalKey);
    if (!existing) {
      const dedupedCandidates = [...new Set(normalizedCandidates)];
      grouped.set(naturalKey, {
        instanceId,
        dlcTag,
        englishText,
        vietnameseText: dedupedCandidates[0],
        aiSuggestion: dedupedCandidates[0],
        candidates: dedupedCandidates,
        originalRow: payloadIndex,
      });
      return;
    }

    const mergedCandidates = [...new Set([...existing.candidates, ...normalizedCandidates])];
    existing.candidates = mergedCandidates;
    existing.vietnameseText = mergedCandidates[0];
    existing.aiSuggestion = mergedCandidates[0];
  });

  return [...grouped.values()];
}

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
      .select({
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        fileId: translations.fileId,
      })
      .from(translations)
      .where(eq(translations.status, 'pending'))
      .groupBy(translations.instanceId, translations.dlcTag, translations.fileId)
      .having(sql`count(${translations.instanceId}) > 1`)
      .orderBy(sql`min(${translations.originalRow}) asc`)
      .limit(limit);

    return result.map((row) => `${row.instanceId}|${row.dlcTag}|${row.fileId ?? 'none'}`);
  } catch (error) {
    throw new DatabaseError(
      'Failed to query duplicate InstanceIDs',
      error
    );
  }
}

export async function resolveDefaultWorkspaceAssignment(): Promise<{
  projectId: string;
  fileId: string;
  fileSlug: string | null;
  fileTitle: string | null;
}> {
  try {
    return await ensureDefaultWorkspaceAssignment();
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError('Failed to resolve default workspace assignment', error);
  }
}

export async function upsertIngestedTranslation(
  input: CanonicalIngestItem
): Promise<{ id: number; created: boolean; status: TranslationStatus }> {
  try {
    const assignment =
      input.projectId && input.fileId
        ? { projectId: input.projectId, fileId: input.fileId, fileSlug: null, fileTitle: null }
        : await resolveDefaultWorkspaceAssignment();

    const resolvedContext = await resolveTranslationContextTags({
      instanceId: input.instanceId,
      englishText: input.englishText,
      sourceFile: assignment.fileSlug || assignment.fileTitle,
    });
    const resolvedDlcTag =
      normalizePackTag(input.dlcTag) ||
      normalizePackTag(resolvedContext.dlcTag) ||
      DEFAULT_PACK_TAG;
    const sourceLabel = getPackDisplayName(resolvedDlcTag) || resolvedDlcTag;

    const [existing] = await db
      .select({ id: translations.id })
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, input.instanceId),
          eq(translations.sourceScopeKind, 'pack'),
          eq(translations.sourceScopeKey, resolvedDlcTag),
          eq(translations.fileId, assignment.fileId)
        )
      )
      .limit(1);

    const now = new Date();
    const [row] = await db
      .insert(translations)
      .values({
        instanceId: input.instanceId,
        projectId: assignment.projectId,
        fileId: assignment.fileId,
        dlcTag: resolvedDlcTag,
        sourceScopeKind: 'pack',
        sourceScopeKey: resolvedDlcTag,
        sourceLabel,
        categoryTag: resolvedContext.categoryTag,
        englishText: input.englishText,
        vietnameseText: '',
        aiSuggestion: null,
        aiSuggestedAt: null,
        candidates: [],
        candidateScores: null,
        originalRow: input.originalRow,
        status: 'pending',
        lastEditedBy: 'system',
        lastEditedAt: now,
      })
      .onConflictDoUpdate({
        target: [translations.instanceId, translations.sourceScopeKind, translations.sourceScopeKey, translations.fileId],
        set: {
          englishText: input.englishText,
          dlcTag: resolvedDlcTag,
          sourceScopeKind: 'pack',
          sourceScopeKey: resolvedDlcTag,
          sourceLabel,
          categoryTag: resolvedContext.categoryTag,
          originalRow: input.originalRow,
          updatedAt: now,
        },
      })
      .returning({
        id: translations.id,
        status: translations.status,
      });

    for (const candidate of input.candidates) {
      await createTranslationSuggestion({
        translationId: row.id,
        suggestedText: candidate,
        source: 'human',
        createdBy: 'system',
        touchStatus: false,
      });
    }

    return {
      id: row.id,
      created: !existing,
      status: row.status,
    };
  } catch (error) {
    throw new DatabaseError(
      `Failed to upsert ingested translation for InstanceID '${input.instanceId}'`,
      error
    );
  }
}

function normalizeLot51PackTag(pack: string): string {
  return normalizePackTag(pack) || DEFAULT_PACK_TAG;
}

export async function upsertLot51EnglishProjection(
  input: Lot51EnglishProjectionInput
): Promise<{ id: number; created: boolean; status: TranslationStatus; projected: boolean }> {
  try {
    const assignment =
      input.projectId && input.fileId
        ? {
            projectId: input.projectId,
            fileId: input.fileId,
            fileSlug: input.fileSlug ?? null,
            fileTitle: input.fileTitle ?? null,
          }
        : await resolveDefaultWorkspaceAssignment();
    const resolvedContext = await resolveTranslationContextTags({
      instanceId: input.instanceId,
      englishText: input.englishText,
      sourceFile: input.fileSlug || input.fileTitle || input.pack,
    });

    const projectedDlcTag = resolvedContext.dlcTag ?? normalizeLot51PackTag(input.pack);
    const sourceLabel = getPackDisplayName(projectedDlcTag) || projectedDlcTag;
    const now = new Date();

    const [existing] = await db
      .select({
        id: translations.id,
        status: translations.status,
      })
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, input.instanceId),
          eq(translations.sourceScopeKind, 'pack'),
          eq(translations.sourceScopeKey, projectedDlcTag),
          eq(translations.fileId, assignment.fileId)
        )
      )
      .limit(1);

    const [row] = await db
      .insert(translations)
      .values({
        instanceId: input.instanceId,
        projectId: assignment.projectId,
        fileId: assignment.fileId,
        dlcTag: projectedDlcTag,
        sourceScopeKind: 'pack',
        sourceScopeKey: projectedDlcTag,
        sourceLabel,
        categoryTag: resolvedContext.categoryTag,
        englishText: input.englishText,
        vietnameseText: '',
        aiSuggestion: null,
        candidates: [],
        candidateScores: null,
        status: 'pending',
        lastEditedBy: 'system',
        lastEditedAt: now,
      })
      .onConflictDoUpdate({
        target: [translations.instanceId, translations.sourceScopeKind, translations.sourceScopeKey, translations.fileId],
        set: {
          englishText: input.englishText,
          dlcTag: projectedDlcTag,
          sourceScopeKind: 'pack',
          sourceScopeKey: projectedDlcTag,
          sourceLabel,
          categoryTag: resolvedContext.categoryTag,
          vietnameseText: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.vietnameseText}
            else ''
          end`,
          aiSuggestion: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.aiSuggestion}
            else null
          end`,
          candidates: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.candidates}
            else '[]'::jsonb
          end`,
          candidateScores: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.candidateScores}
            else null
          end`,
          status: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.status}
            else 'pending'
          end`,
          updatedAt: now,
          lastEditedAt: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.lastEditedAt}
            else ${now.toISOString()}
          end`,
          lastEditedBy: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.lastEditedBy}
            else 'system'
          end`,
        },
      })
      .returning({
        id: translations.id,
        status: translations.status,
      });

    if (row.status === 'approved') {
      await scheduleSemanticSync(row.id);
    }

    return {
      id: row.id,
      created: !existing,
      status: row.status,
      projected: true,
    };
  } catch (error) {
    throw new DatabaseError(`Failed to project Lot51 source for InstanceID '${input.instanceId}'`, error);
  }
}

export async function upsertProjectSourceProjection(
  input: ProjectSourceProjectionInput
): Promise<{ id: number; created: boolean; status: TranslationStatus; projected: boolean }> {
  const sourceScopeKey = input.sourceScopeKey.trim();
  if (!sourceScopeKey) {
    throw new ValidationError('sourceScopeKey cannot be empty');
  }

  try {
    const now = new Date();
    const [existing] = await db
      .select({
        id: translations.id,
        status: translations.status,
      })
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, input.instanceId),
          eq(translations.sourceScopeKind, input.sourceScopeKind),
          eq(translations.sourceScopeKey, sourceScopeKey),
          eq(translations.fileId, input.fileId)
        )
      )
      .limit(1);

    const [row] = await db
      .insert(translations)
      .values({
        instanceId: input.instanceId,
        projectId: input.projectId,
        fileId: input.fileId,
        dlcTag: null,
        sourceScopeKind: input.sourceScopeKind,
        sourceScopeKey,
        sourceLabel: input.sourceLabel?.trim() || sourceScopeKey,
        categoryTag: null,
        englishText: input.englishText,
        sourceContentHashAtLastEdit: input.sourceContentHash ?? null,
        sourceTextAtLastReview: input.englishText,
        vietnameseText: '',
        aiSuggestion: null,
        candidates: [],
        candidateScores: null,
        status: 'pending',
        lastEditedBy: 'system',
        lastEditedAt: now,
      })
      .onConflictDoUpdate({
        target: [translations.instanceId, translations.sourceScopeKind, translations.sourceScopeKey, translations.fileId],
        set: {
          englishText: input.englishText,
          sourceLabel: input.sourceLabel?.trim() || sourceScopeKey,
          updatedAt: now,
        },
      })
      .returning({
        id: translations.id,
        status: translations.status,
      });

    return {
      id: row.id,
      created: !existing,
      status: row.status,
      projected: true,
    };
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to project project source for InstanceID '${input.instanceId}'`, error);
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
  instanceId: string,
  options?: {
    dlcTag?: string | null;
    fileId?: string | null;
  }
): Promise<TranslationGroup | null> {
  try {
    const normalizedDlcTag = normalizePackTag(options?.dlcTag) || null;
    const rows = await db
      .select()
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, instanceId),
          ...(normalizedDlcTag ? [eq(translations.dlcTag, normalizedDlcTag)] : []),
          ...(options?.fileId ? [eq(translations.fileId, options.fileId)] : []),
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
      projectId: rows[0].projectId,
      fileId: rows[0].fileId,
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

function normalizeCandidateList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((candidate) => (typeof candidate === 'string' ? candidate.trim() : ''))
    .filter((candidate) => candidate.length > 0);
}

function rankCandidateScores(scores: CandidateScore[]): CandidateScore[] {
  return [...scores]
    .sort((left, right) => {
      const leftScore =
        left.scoreStatus === 'not_scored'
          ? -1
          :
        typeof left.absoluteScore === 'number'
          ? left.absoluteScore
          : typeof left.scorePercent === 'number'
            ? left.scorePercent
            : left.score * 10;
      const rightScore =
        right.scoreStatus === 'not_scored'
          ? -1
          :
        typeof right.absoluteScore === 'number'
          ? right.absoluteScore
          : typeof right.scorePercent === 'number'
            ? right.scorePercent
            : right.score * 10;
      const scoreDelta = rightScore - leftScore;
      if (scoreDelta !== 0) return scoreDelta;
      return left.id.localeCompare(right.id);
    })
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));
}

export async function listTranslationsForEvaluation(ids: number[]): Promise<TranslationForEvaluation[]> {
  if (ids.length === 0) return [];

  try {
    const rows = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        projectId: translations.projectId,
        fileId: translations.fileId,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        sourceLabel: translations.sourceLabel,
        dlcTag: translations.dlcTag,
        categoryTag: translations.categoryTag,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        status: translations.status,
        candidates: translations.candidates,
        candidateScores: translations.candidateScores,
      })
      .from(translations)
      .where(inArray(translations.id, ids));

    return rows
      .map((row) => ({
        ...row,
        candidates: normalizeCandidateList(row.candidates),
        candidateScores: (row.candidateScores as CandidateScore[] | null) ?? null,
      }))
      .filter((row) => row.candidates.length > 0) as TranslationForEvaluation[];
  } catch (error) {
    throw new DatabaseError('Failed to list translations ready for evaluation', error);
  }
}

export async function getTranslationForEvaluation(id: number): Promise<TranslationForEvaluation | null> {
  const rows = await listTranslationsForEvaluation([id]);
  return rows[0] ?? null;
}

export async function listTranslationsForBatchTranslation(
  ids: number[]
): Promise<TranslationForBatchTranslation[]> {
  if (ids.length === 0) return [];

  try {
    const rows = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        projectId: translations.projectId,
        fileId: translations.fileId,
        dlcTag: translations.dlcTag,
        categoryTag: translations.categoryTag,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        status: translations.status,
      })
      .from(translations)
      .where(inArray(translations.id, ids));

    return rows as TranslationForBatchTranslation[];
  } catch (error) {
    throw new DatabaseError('Failed to list translations for batch generation', error);
  }
}

export async function applyBatchGeneratedSuggestion(
  translationId: number,
  input: {
    aiSuggestion: string;
    evaluationReason: string;
    validation?: BatchGeneratedSuggestionValidationInput | null;
  }
): Promise<{ id: number; status: TranslationStatus }> {
  try {
    const now = new Date();
    const createdSuggestion = await createTranslationSuggestion({
      translationId,
      suggestedText: input.aiSuggestion,
      source: 'ai',
      createdBy: 'system',
      evaluationReason: input.evaluationReason,
    });
    const [currentTranslation] = await db
      .select({
        candidateScores: translations.candidateScores,
      })
      .from(translations)
      .where(eq(translations.id, translationId))
      .limit(1);
    const currentCandidateScores = (currentTranslation?.candidateScores as CandidateScore[] | null) ?? [];
    const preservedCandidateScores = currentCandidateScores.filter(
      (candidate) =>
        candidate.id !== `SUG-${createdSuggestion.suggestion.id}` &&
        candidate.text.trim() !== input.aiSuggestion.trim()
    );
    const nextCandidateScores = input.validation
      ? rankCandidateScores([
          ...preservedCandidateScores,
          {
            id: `SUG-${createdSuggestion.suggestion.id}`,
            text: input.aiSuggestion,
            score: input.validation.score,
            scorePercent: input.validation.scorePercent,
            absoluteScore: input.validation.absoluteScore ?? input.validation.scorePercent,
            qualityVerdict: input.validation.qualityVerdict,
            reasoning: input.validation.reasoning,
            rank: 0,
            rubric: input.validation.rubric,
            riskFlags: input.validation.riskFlags,
            languageStatus: input.validation.languageStatus,
            formatStatus: input.validation.formatStatus,
            autoApproveEligible: false,
            autoApproveBlockedReason: input.validation.autoApproveBlockedReason,
            evaluationVersion: input.validation.evaluationVersion,
            modelName: input.validation.modelName ?? null,
            evaluatedAt: now.toISOString(),
          },
        ])
      : preservedCandidateScores.length !== currentCandidateScores.length
        ? rankCandidateScores(preservedCandidateScores)
      : null;

    const [updated] = await db
      .update(translations)
      .set({
        aiSuggestion: input.aiSuggestion,
        aiSuggestedAt: now,
        ...(nextCandidateScores ? { candidateScores: nextCandidateScores } : {}),
        status: sql`case
          when ${translations.status} in ('approved', 'human_edited')
            then ${translations.status}
          else 'ai_translated'
        end`,
        evaluationReason: input.evaluationReason,
        evaluatedAt: null,
        updatedAt: now,
      })
      .where(eq(translations.id, translationId))
      .returning({
        id: translations.id,
        status: translations.status,
      });

    await db.insert(auditLog).values({
      action: 'translation.batch_ai_translated',
      entityType: 'translations',
      entityId: translationId,
      details: {
        status: updated.status,
        suggestionId: createdSuggestion.suggestion.id,
        validation: input.validation
          ? {
              riskFlags: input.validation.riskFlags,
              languageStatus: input.validation.languageStatus,
              formatStatus: input.validation.formatStatus,
              autoApproveBlockedReason: input.validation.autoApproveBlockedReason,
            }
          : null,
      },
      performedBy: 'system',
    });

    return updated;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to apply batch AI suggestion for translation #${translationId}`, error);
  }
}

export async function markBatchTranslationFailure(
  translationId: number,
  reason: string
): Promise<void> {
  try {
    const now = new Date();
    await db
      .update(translations)
      .set({
        status: 'needs_review',
        evaluationReason: reason,
        updatedAt: now,
      })
      .where(eq(translations.id, translationId));

    await db.insert(auditLog).values({
      action: 'translation.batch_ai_failed',
      entityType: 'translations',
      entityId: translationId,
      details: {
        reason,
      },
      performedBy: 'system',
    });
  } catch (error) {
    throw new DatabaseError(`Failed to mark batch translation failure for translation #${translationId}`, error);
  }
}

/**
 * Mark the selected translation as AI-translated and all others as rejected.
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
): Promise<{ aiTranslated: number; rejected: number }> {
  try {
    const now = new Date();
    const [approvedTranslation] = await db
      .select({
        id: translations.id,
        fileId: translations.fileId,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
      })
      .from(translations)
      .where(eq(translations.id, approvedTranslationId))
      .limit(1);

    if (!approvedTranslation) {
      throw new NotFoundError('Translation', approvedTranslationId);
    }

    // Fetch all pending translations for this InstanceID
    const allPending = await db
      .select({ id: translations.id })
      .from(translations)
      .where(
        and(
          eq(translations.instanceId, instanceId),
          approvedTranslation.fileId
            ? eq(translations.fileId, approvedTranslation.fileId)
            : isNull(translations.fileId),
          eq(translations.sourceScopeKind, approvedTranslation.sourceScopeKind),
          eq(translations.sourceScopeKey, approvedTranslation.sourceScopeKey),
          eq(translations.status, 'pending')
        )
      );

    const rejectedIds = allPending
      .map((row) => row.id)
      .filter((id) => id !== approvedTranslationId);

    // Use a transaction to ensure both updates succeed or both fail
    await db.transaction(async (tx) => {
      // 1. Mark the selected translation as the AI-preferred draft
      await tx
        .update(translations)
        .set({
          status: 'ai_translated',
          aiSuggestion: sql`coalesce(${translations.aiSuggestion}, ${translations.vietnameseText})`,
          aiSuggestedAt: now,
          lastEditedBy: 'system',
          lastEditedAt: now,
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
          status: 'ai_translated',
          confidenceScore,
          reason,
          rejectedIds,
          rejectedCount: rejectedIds.length,
        },
        performedBy: 'system',
      });
    });

    return { aiTranslated: 1, rejected: rejectedIds.length };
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
 * The new row is created with status 'ai_translated' and flagged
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
  projectId: string | null,
  fileId: string | null,
  englishText: string,
  generatedVietnamese: string,
  reason: string
): Promise<{ id: number }> {
  try {
    const assignment =
      projectId && fileId
        ? { projectId, fileId, fileSlug: null, fileTitle: null }
        : await resolveDefaultWorkspaceAssignment();

    const resolvedContext = await resolveTranslationContextTags({
      instanceId,
      englishText,
      sourceFile: assignment.fileSlug || assignment.fileTitle,
    });
    const resolvedDlcTag = normalizePackTag(resolvedContext.dlcTag) || DEFAULT_PACK_TAG;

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
            eq(translations.fileId, assignment.fileId),
            eq(translations.dlcTag, resolvedDlcTag),
            eq(translations.status, 'pending')
          )
        );

      // 2. Insert the AI-generated translation
      const [inserted] = await tx
        .insert(translations)
        .values({
          instanceId,
          projectId: assignment.projectId,
          fileId: assignment.fileId,
          dlcTag: resolvedDlcTag,
          categoryTag: resolvedContext.categoryTag,
          englishText,
          vietnameseText: generatedVietnamese,
          aiSuggestion: generatedVietnamese,
          aiSuggestedAt: new Date(),
          status: 'ai_translated',
          evaluationReason: reason,
          evaluatedAt: new Date(),
          lastEditedBy: 'system',
          lastEditedAt: new Date(),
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

export async function applyGeneratedFallbackResult(
  translationId: number,
  input: {
    generatedText: string;
    bestScore: number;
    bestReasoning: string;
    candidateScores: CandidateScore[];
  }
): Promise<{
  id: number;
  status: TranslationStatus;
  updatedText: string | null;
}> {
  try {
    const now = new Date();

    const updateResult = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          instanceId: translations.instanceId,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
        })
        .from(translations)
        .where(eq(translations.id, translationId))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Translation', translationId);
      }

      const isProtected = existing.status === 'approved' || existing.status === 'human_edited';
      const generatedReason = `Fallback generated after low-confidence evaluation. ${input.bestReasoning}`;
      const nextStatus: TranslationStatus = isProtected ? existing.status : 'ai_translated';
      const createdSuggestion = await createTranslationSuggestion({
        translationId,
        suggestedText: input.generatedText,
        source: 'ai',
        createdBy: 'system',
        evaluationReason: generatedReason,
        executor: tx as unknown as typeof db,
      });

      const [updated] = await tx
        .update(translations)
        .set({
          aiSuggestion: input.generatedText,
          aiSuggestedAt: now,
          candidates: [],
          candidateScores: input.candidateScores,
          confidenceScore: input.bestScore,
          evaluationReason: generatedReason,
          evaluatedAt: now,
          updatedAt: now,
          status: nextStatus,
        })
        .where(eq(translations.id, translationId))
        .returning({
          id: translations.id,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
        });

      await tx.insert(auditLog).values({
        action: 'translation.fallback_generated',
        entityType: 'translations',
        entityId: translationId,
        details: {
          instanceId: existing.instanceId,
          bestScore: input.bestScore,
          protectedStatus: isProtected,
          candidateCount: input.candidateScores.length,
          suggestionId: createdSuggestion.suggestion.id,
        },
        performedBy: 'system',
      });

      return {
        id: updated.id,
        status: updated.status,
        updatedText: updated.vietnameseText,
      };
    });
    return updateResult;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to apply generated fallback for translation #${translationId}`, error);
  }
}

export async function applyCandidateEvaluationResult(
  translationId: number,
  result: {
    winningCandidateIndex: number;
    bestScore: number;
    bestText: string;
    bestReasoning: string;
    candidateScores: CandidateScore[];
  }
): Promise<{
  id: number;
  status: TranslationStatus;
  updatedText: string | null;
}> {
  try {
    const now = new Date();

    const updateResult = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          instanceId: translations.instanceId,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
        })
        .from(translations)
        .where(eq(translations.id, translationId))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Translation', translationId);
      }

      const isProtected = existing.status === 'approved' || existing.status === 'human_edited';
      const nextStatus: TranslationStatus = isProtected
        ? existing.status
        : 'ai_translated';
      const createdSuggestion = await createTranslationSuggestion({
        translationId,
        suggestedText: result.bestText,
        source: 'ai',
        createdBy: 'system',
        evaluationReason: result.bestReasoning,
        executor: tx as unknown as typeof db,
      });

      const [updated] = await tx
        .update(translations)
        .set({
          aiSuggestion: result.bestText,
          aiSuggestedAt: now,
          candidates: [],
          candidateScores: result.candidateScores,
          confidenceScore: result.bestScore,
          evaluationReason: result.bestReasoning,
          evaluatedAt: now,
          updatedAt: now,
          status: nextStatus,
        })
        .where(eq(translations.id, translationId))
        .returning({
          id: translations.id,
          status: translations.status,
          vietnameseText: translations.vietnameseText,
        });

      await tx.insert(auditLog).values({
        action: 'translation.candidates_evaluated',
        entityType: 'translations',
        entityId: translationId,
        details: {
          instanceId: existing.instanceId,
          bestScore: result.bestScore,
          winningCandidateIndex: result.winningCandidateIndex,
          protectedStatus: isProtected,
          candidateCount: result.candidateScores.length,
          suggestionId: createdSuggestion.suggestion.id,
        },
        performedBy: 'system',
      });

      return {
        id: updated.id,
        status: updated.status,
        updatedText: updated.vietnameseText,
      };
    });
    return updateResult;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to apply candidate evaluation for translation #${translationId}`, error);
  }
}

export async function markCandidateEvaluationFailure(
  translationId: number,
  reason: string
): Promise<void> {
  try {
    const now = new Date();
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: translations.id,
          status: translations.status,
          instanceId: translations.instanceId,
        })
        .from(translations)
        .where(eq(translations.id, translationId))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Translation', translationId);
      }

      const isProtected = existing.status === 'approved' || existing.status === 'human_edited';

      await tx
        .update(translations)
        .set({
          candidateScores: null,
          confidenceScore: null,
          evaluationReason: reason,
          evaluatedAt: now,
          updatedAt: now,
          ...(isProtected ? {} : { status: 'needs_review' as const }),
        })
        .where(eq(translations.id, translationId));

      await tx.insert(auditLog).values({
        action: 'translation.candidate_evaluation_failed',
        entityType: 'translations',
        entityId: translationId,
        details: {
          instanceId: existing.instanceId,
          reason,
          protectedStatus: isProtected,
        },
        performedBy: 'system',
      });
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to mark candidate evaluation failure for translation #${translationId}`, error);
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

    if (status === 'approved') {
      await scheduleSemanticSync(translationId);
    } else if (existing[0].status === 'approved') {
      await scheduleSemanticRemoval(translationId);
    }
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
            .select({
              instanceId: translations.instanceId,
              dlcTag: translations.dlcTag,
              fileId: translations.fileId,
            })
            .from(translations)
            .where(eq(translations.status, 'pending'))
            .groupBy(translations.instanceId, translations.dlcTag, translations.fileId)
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
      aiGenerated: statusMap.ai_translated ?? 0,
      needsReview: statusMap.needs_review ?? 0,
      duplicateGroups: duplicates[0]?.count ?? 0,
    };
  } catch (error) {
    throw new DatabaseError('Failed to get translation stats', error);
  }
}
