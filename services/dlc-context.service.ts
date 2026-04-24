import { db } from '@/db';
import {
  dlcCatalog,
  projectFiles,
  translationContextRules,
  translations,
} from '@/db/schema';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { DEFAULT_PACK_TAG, normalizePackTag } from '@/lib/sims-reference';
import { extractXmlContext } from '@/lib/xml-context-extractor';
import type { DlcRuleType } from '@/types';

type RuleProvenance = 'manual' | 'xml_import';

export interface TranslationContextRuleInput {
  ruleType: DlcRuleType;
  pattern: string;
  dlcTag?: string | null;
  categoryTag?: string | null;
  priority?: number;
  sourceLabel?: string | null;
  notes?: string | null;
  isActive?: boolean;
}

export interface DlcImportInput {
  fileName: string;
  xmlContent: string;
  dlcTag: string;
  displayName: string;
  categoryTag?: string | null;
}

const XML_IMPORT_PRIORITY = 50;
const activeRulesCache: {
  expiresAt: number;
  rules: Array<typeof translationContextRules.$inferSelect>;
} = {
  expiresAt: 0,
  rules: [],
};

function normalizeTag(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeOptionalTag(value?: string | null): string | null {
  if (!value) return null;
  const normalized = normalizeTag(value);
  return normalized.length > 0 ? normalized : null;
}

function normalizePattern(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ValidationError('pattern is required');
  }
  return trimmed;
}

function normalizeSourceLabel(value?: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function invalidateRulesCache(): void {
  activeRulesCache.expiresAt = 0;
  activeRulesCache.rules = [];
}

async function ensureDlcCatalogEntry(tag: string, displayName?: string): Promise<void> {
  const normalizedTag = normalizeTag(tag);
  if (!normalizedTag) {
    throw new ValidationError('dlcTag is required');
  }

  const normalizedDisplayName = (displayName?.trim() || normalizedTag).trim();

  const [existing] = await db
    .select({ id: dlcCatalog.id })
    .from(dlcCatalog)
    .where(eq(dlcCatalog.tag, normalizedTag))
    .limit(1);

  if (existing) {
    await db
      .update(dlcCatalog)
      .set({
        displayName: normalizedDisplayName,
        updatedAt: new Date(),
      })
      .where(eq(dlcCatalog.id, existing.id));
    return;
  }

  await db.insert(dlcCatalog).values({
    tag: normalizedTag,
    displayName: normalizedDisplayName,
  });
}

export async function listDlcCatalogEntries() {
  try {
    const entries = await db.select().from(dlcCatalog).orderBy(asc(dlcCatalog.displayName));
    return entries ?? [];
  } catch (error) {
    throw new DatabaseError('Failed to list DLC catalog entries', error);
  }
}

export async function listTranslationContextRules() {
  try {
    return await db.select().from(translationContextRules).orderBy(
      asc(translationContextRules.priority),
      asc(translationContextRules.id)
    );
  } catch (error) {
    throw new DatabaseError('Failed to list translation context rules', error);
  }
}

async function getActiveContextRules(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && activeRulesCache.expiresAt > now) {
    return activeRulesCache.rules;
  }

  const rules = await db
    .select()
    .from(translationContextRules)
    .where(eq(translationContextRules.isActive, true))
    .orderBy(asc(translationContextRules.priority), asc(translationContextRules.id));

  activeRulesCache.rules = rules;
  activeRulesCache.expiresAt = now + 10_000;
  return rules;
}

function matchesKeywordRule(englishText: string, pattern: string): boolean {
  return englishText.toLowerCase().includes(pattern.toLowerCase());
}

function matchesRegexRule(englishText: string, pattern: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(englishText);
  } catch {
    return false;
  }
}

function matchesSourceFileRule(sourceFile: string | null | undefined, pattern: string): boolean {
  if (!sourceFile) return false;
  return sourceFile.toLowerCase().includes(pattern.toLowerCase());
}

function pickMatchingRule(
  rules: Array<typeof translationContextRules.$inferSelect>,
  input: { instanceId: string; englishText: string; sourceFile?: string | null }
) {
  const normalizedInstanceId = input.instanceId.trim().toUpperCase();
  const sourceFile = input.sourceFile ?? null;

  const manualInstanceRule = rules.find(
    (rule) =>
      rule.ruleType === 'instance_id' &&
      rule.provenance === 'manual' &&
      rule.pattern.trim().toUpperCase() === normalizedInstanceId
  );
  if (manualInstanceRule) return manualInstanceRule;

  const xmlInstanceRule = rules.find(
    (rule) =>
      rule.ruleType === 'instance_id' &&
      rule.provenance === 'xml_import' &&
      rule.pattern.trim().toUpperCase() === normalizedInstanceId
  );
  if (xmlInstanceRule) return xmlInstanceRule;

  const manualTextRule = rules.find((rule) => {
    if (rule.provenance !== 'manual') return false;
    if (rule.ruleType === 'english_keyword') {
      return matchesKeywordRule(input.englishText, rule.pattern);
    }
    if (rule.ruleType === 'english_regex') {
      return matchesRegexRule(input.englishText, rule.pattern);
    }
    return false;
  });
  if (manualTextRule) return manualTextRule;

  const sourceFileRule = rules.find(
    (rule) => rule.ruleType === 'source_file' && matchesSourceFileRule(sourceFile, rule.pattern)
  );
  if (sourceFileRule) return sourceFileRule;

  return null;
}

export async function resolveTranslationContextTags(input: {
  instanceId: string;
  englishText: string;
  sourceFile?: string | null;
}) {
  const rules = await getActiveContextRules();
  const matchedRule = pickMatchingRule(rules, input);

  return {
    dlcTag: matchedRule?.dlcTag ?? null,
    categoryTag: matchedRule?.categoryTag ?? null,
    matchedRuleId: matchedRule?.id ?? null,
    matchedRuleType: matchedRule?.ruleType ?? null,
  };
}

async function backfillRows(rows: Array<{
  id: number;
  instanceId: string;
  englishText: string;
  dlcTag: string | null;
  categoryTag: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
}>): Promise<number> {
  const rules = await getActiveContextRules(true);
  let updatedCount = 0;

  for (const row of rows) {
    const resolved = pickMatchingRule(rules, {
      instanceId: row.instanceId,
      englishText: row.englishText,
      sourceFile: row.fileSlug || row.fileTitle,
    });

    const nextDlcTag = normalizePackTag(resolved?.dlcTag) || DEFAULT_PACK_TAG;
    const nextCategoryTag = resolved?.categoryTag ?? null;

    if (row.dlcTag === nextDlcTag && row.categoryTag === nextCategoryTag) {
      continue;
    }

    await db
      .update(translations)
      .set({
        dlcTag: nextDlcTag,
        categoryTag: nextCategoryTag,
        updatedAt: new Date(),
      })
      .where(eq(translations.id, row.id));

    updatedCount += 1;
  }

  return updatedCount;
}

export async function backfillTranslationContextTags(options?: { instanceIds?: string[] }): Promise<number> {
  try {
    const whereExpr =
      options?.instanceIds && options.instanceIds.length > 0
        ? inArray(translations.instanceId, options.instanceIds)
        : undefined;

    const rows = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        englishText: translations.englishText,
        dlcTag: translations.dlcTag,
        categoryTag: translations.categoryTag,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
      })
      .from(translations)
      .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
      .where(whereExpr);

    return await backfillRows(rows);
  } catch (error) {
    throw new DatabaseError('Failed to backfill translation context tags', error);
  }
}

async function persistRule(
  input: TranslationContextRuleInput,
  provenance: RuleProvenance,
  existingId?: number
) {
  const normalizedRuleType = input.ruleType;
  const normalizedPattern = normalizePattern(input.pattern);
  const normalizedDlcTag = normalizeOptionalTag(input.dlcTag);
  const normalizedCategoryTag = normalizeOptionalTag(input.categoryTag);
  const normalizedSourceLabel = normalizeSourceLabel(input.sourceLabel);

  if (!normalizedDlcTag && !normalizedCategoryTag) {
    throw new ValidationError('At least one of dlcTag or categoryTag is required');
  }

  if (normalizedDlcTag) {
    await ensureDlcCatalogEntry(normalizedDlcTag);
  }

  const payload = {
    ruleType: normalizedRuleType,
    pattern: normalizedPattern,
    dlcTag: normalizedDlcTag,
    categoryTag: normalizedCategoryTag,
    priority: input.priority ?? (provenance === 'xml_import' ? XML_IMPORT_PRIORITY : 10),
    provenance,
    sourceLabel: normalizedSourceLabel,
    notes: input.notes?.trim() || null,
    isActive: input.isActive ?? true,
    updatedAt: new Date(),
  };

  if (existingId) {
    const [updated] = await db
      .update(translationContextRules)
      .set(payload)
      .where(eq(translationContextRules.id, existingId))
      .returning();
    return updated;
  }

  const [created] = await db.insert(translationContextRules).values(payload).returning();
  return created;
}

export async function createTranslationContextRule(input: TranslationContextRuleInput) {
  try {
    const created = await persistRule(input, 'manual');
    invalidateRulesCache();

    const backfilledCount =
      created.ruleType === 'instance_id'
        ? await backfillTranslationContextTags({ instanceIds: [created.pattern] })
        : await backfillTranslationContextTags();

    return { rule: created, backfilledCount };
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError('Failed to create translation context rule', error);
  }
}

export async function updateTranslationContextRule(id: number, input: Partial<TranslationContextRuleInput>) {
  try {
    const [existing] = await db
      .select()
      .from(translationContextRules)
      .where(eq(translationContextRules.id, id))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Translation context rule', id);
    }

    const updated = await persistRule(
      {
        ruleType: input.ruleType ?? existing.ruleType,
        pattern: input.pattern ?? existing.pattern,
        dlcTag: input.dlcTag ?? existing.dlcTag,
        categoryTag: input.categoryTag ?? existing.categoryTag,
        priority: input.priority ?? existing.priority,
        sourceLabel: input.sourceLabel ?? existing.sourceLabel,
        notes: input.notes ?? existing.notes,
        isActive: input.isActive ?? existing.isActive,
      },
      existing.provenance,
      id
    );

    invalidateRulesCache();
    const backfilledCount =
      updated.ruleType === 'instance_id'
        ? await backfillTranslationContextTags({ instanceIds: [updated.pattern] })
        : await backfillTranslationContextTags();

    return { rule: updated, backfilledCount };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to update translation context rule #${id}`, error);
  }
}

export async function deleteTranslationContextRule(id: number) {
  try {
    const [existing] = await db
      .select()
      .from(translationContextRules)
      .where(eq(translationContextRules.id, id))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Translation context rule', id);
    }

    await db.delete(translationContextRules).where(eq(translationContextRules.id, id));
    invalidateRulesCache();

    const backfilledCount =
      existing.ruleType === 'instance_id'
        ? await backfillTranslationContextTags({ instanceIds: [existing.pattern] })
        : await backfillTranslationContextTags();

    return { deletedId: id, backfilledCount };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to delete translation context rule #${id}`, error);
  }
}

export async function importDlcXmlRules(input: DlcImportInput) {
  const extracted = extractXmlContext(input.fileName, input.xmlContent);
  const normalizedDlcTag = normalizeTag(input.dlcTag);
  const normalizedCategoryTag =
    normalizeOptionalTag(input.categoryTag) ?? extracted.heuristicCategoryTags[0] ?? null;
  const sourceLabel = normalizeSourceLabel(input.fileName) ?? input.fileName;

  try {
    await ensureDlcCatalogEntry(normalizedDlcTag, input.displayName);

    let createdCount = 0;
    let updatedCount = 0;
    let deletedCount = 0;

    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(translationContextRules)
        .where(
          and(
            eq(translationContextRules.provenance, 'xml_import'),
            eq(translationContextRules.ruleType, 'instance_id'),
            eq(translationContextRules.sourceLabel, sourceLabel)
          )
        );

      const existingByPattern = new Map(existing.map((rule) => [rule.pattern.toUpperCase(), rule]));
      const incomingPatterns = new Set(extracted.instanceIds.map((instanceId) => instanceId.toUpperCase()));

      const staleRuleIds = existing
        .filter((rule) => !incomingPatterns.has(rule.pattern.toUpperCase()))
        .map((rule) => rule.id);

      if (staleRuleIds.length > 0) {
        await tx.delete(translationContextRules).where(inArray(translationContextRules.id, staleRuleIds));
        deletedCount = staleRuleIds.length;
      }

      for (const instanceId of extracted.instanceIds) {
        const existingRule = existingByPattern.get(instanceId.toUpperCase());
        const payload = {
          ruleType: 'instance_id' as const,
          pattern: instanceId,
          dlcTag: normalizedDlcTag,
          categoryTag: normalizedCategoryTag,
          priority: XML_IMPORT_PRIORITY,
          provenance: 'xml_import' as const,
          sourceLabel,
          notes: extracted.parserValidated ? null : 'Imported from XML with regex-assisted fallback validation.',
          isActive: true,
          updatedAt: new Date(),
        };

        if (existingRule) {
          await tx
            .update(translationContextRules)
            .set(payload)
            .where(eq(translationContextRules.id, existingRule.id));
          updatedCount += 1;
        } else {
          await tx.insert(translationContextRules).values({
            ...payload,
            createdAt: new Date(),
          });
          createdCount += 1;
        }
      }
    });

    invalidateRulesCache();
    const backfilledCount = await backfillTranslationContextTags({ instanceIds: extracted.instanceIds });

    return {
      fileName: extracted.fileName,
      parserValidated: extracted.parserValidated,
      dlcTag: normalizedDlcTag,
      categoryTag: normalizedCategoryTag,
      totalInstanceIds: extracted.instanceIds.length,
      createdCount,
      updatedCount,
      deletedCount,
      backfilledCount,
      sourcePaths: extracted.sourcePaths,
      semanticHints: extracted.semanticHints,
      suggestedKeywordRules: extracted.suggestedKeywordRules,
      heuristicCategoryTags: extracted.heuristicCategoryTags,
      crossPackCandidate: extracted.crossPackCandidate,
      ambiguousHintCount: extracted.ambiguousHintCount,
    };
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to import DLC XML for ${input.fileName}`, error);
  }
}
