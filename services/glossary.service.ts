import { db } from '@/db';
import { glossary } from '@/db/schema';
import { and, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { ensureDefaultProject, ensureProjectById } from './project.service';

export interface GlossaryListOptions {
  projectId?: string;
  query?: string;
  isLocked?: boolean;
  page?: number;
  pageSize?: number;
}

export interface GlossaryWriteInput {
  projectId?: string;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext?: string;
  isLocked?: boolean;
}

export interface GlossaryPromptEntry {
  id: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string | null;
  isLocked?: boolean;
}

export interface GlossaryMatchOptions {
  limit?: number;
  includeReference?: boolean;
}

const RECOMMENDED_SIMS_GLOSSARY_SEED = [
  {
    englishTerm: 'WooHoo',
    vietnameseTerm: 'WooHoo',
    rulesContext: 'Simlish/game-specific interaction. Keep unchanged.',
  },
  {
    englishTerm: 'Sim',
    vietnameseTerm: 'Sim',
    rulesContext: 'Game identity/proper term. Keep unchanged unless user glossary says otherwise.',
  },
  {
    englishTerm: 'Sims',
    vietnameseTerm: 'Sims',
    rulesContext: 'Plural game identity/proper term. Keep unchanged unless user glossary says otherwise.',
  },
  {
    englishTerm: 'Simoleon',
    vietnameseTerm: 'Simoleon',
    rulesContext: 'The Sims currency. Keep unchanged.',
  },
  {
    englishTerm: 'Simoleons',
    vietnameseTerm: 'Simoleons',
    rulesContext: 'The Sims currency. Keep unchanged.',
  },
  {
    englishTerm: 'Hot Sauce',
    vietnameseTerm: 'Tương Ớt',
    rulesContext: 'Food condiment. Use the Vietnamese culinary term, not a literal temperature-hot sauce translation.',
  },
  {
    englishTerm: 'Plumbob',
    vietnameseTerm: 'Plumbob',
    rulesContext: 'The Sims icon/object name. Keep unchanged.',
  },
  {
    englishTerm: 'The Sims 4',
    vietnameseTerm: 'The Sims 4',
    rulesContext: 'Game title. Keep unchanged.',
  },
  {
    englishTerm: 'Willow Creek',
    vietnameseTerm: 'Willow Creek',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Oasis Springs',
    vietnameseTerm: 'Oasis Springs',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Newcrest',
    vietnameseTerm: 'Newcrest',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Create a Sim',
    vietnameseTerm: 'Tạo Sim',
    rulesContext: 'Core Sims 4 mode. Use the established Vietnamese UI phrase.',
  },
  {
    englishTerm: 'Build Mode',
    vietnameseTerm: 'Chế Độ Xây Dựng',
    rulesContext: 'Core Sims 4 mode. Use Title Case for UI/menu labels.',
  },
  {
    englishTerm: 'Live Mode',
    vietnameseTerm: 'Chế Độ Sống',
    rulesContext: 'Core Sims 4 mode. Use Title Case for UI/menu labels.',
  },
  {
    englishTerm: 'Gallery',
    vietnameseTerm: 'Thư Viện',
    rulesContext: 'The Sims 4 online/library feature. Use the common Vietnamese UI term.',
  },
  {
    englishTerm: 'Household',
    vietnameseTerm: 'Hộ Gia Đình',
    rulesContext: 'Sims household unit. Prefer this term over literal family-only wording.',
  },
  {
    englishTerm: 'Lot',
    vietnameseTerm: 'Lô Đất',
    rulesContext: 'Build/world lot. Use this when the source refers to a place/parcel.',
  },
  {
    englishTerm: 'Trait',
    vietnameseTerm: 'Đặc Điểm',
    rulesContext: 'Sim trait. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Aspiration',
    vietnameseTerm: 'Khát Vọng',
    rulesContext: 'Sim aspiration. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Career',
    vietnameseTerm: 'Sự Nghiệp',
    rulesContext: 'Career/profession gameplay label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Moodlet',
    vietnameseTerm: 'Moodlet',
    rulesContext: 'Sims-specific buff/mood UI concept. Keep unchanged unless a project glossary overrides it.',
  },
  {
    englishTerm: 'Buff',
    vietnameseTerm: 'Buff',
    rulesContext: 'Technical gameplay status term. Keep unchanged unless a project glossary overrides it.',
  },
  {
    englishTerm: 'Sulani',
    vietnameseTerm: 'Sulani',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'San Myshuno',
    vietnameseTerm: 'San Myshuno',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Windenburg',
    vietnameseTerm: 'Windenburg',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Forgotten Hollow',
    vietnameseTerm: 'Forgotten Hollow',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Henford-on-Bagley',
    vietnameseTerm: 'Henford-on-Bagley',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Chestnut Ridge',
    vietnameseTerm: 'Chestnut Ridge',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
  {
    englishTerm: 'Ciudad Enamorada',
    vietnameseTerm: 'Ciudad Enamorada',
    rulesContext: 'World/proper noun. Keep unchanged.',
  },
] as const;

export async function resolveProjectId(projectId?: string): Promise<string> {
  try {
    if (projectId && projectId.trim().length > 0) {
      const existingProject = await ensureProjectById(projectId);
      return existingProject.id;
    }

    const defaultProject = await ensureDefaultProject();
    return defaultProject.id;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
    throw new DatabaseError('Failed to resolve project id for glossary operations', error);
  }
}

export async function listGlossaryEntries(
  options: GlossaryListOptions = {}
): Promise<{
  data: Array<typeof glossary.$inferSelect>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}> {
  const page = options.page && options.page > 0 ? options.page : 1;
  const pageSize = options.pageSize && options.pageSize > 0 ? Math.min(options.pageSize, 200) : 50;
  const offset = (page - 1) * pageSize;

  const resolvedProjectId = await resolveProjectId(options.projectId);
  const query = options.query?.trim();

  try {
    const filter = query
      ? and(
          eq(glossary.projectId, resolvedProjectId),
          or(
            ilike(glossary.englishTerm, `%${query}%`),
            ilike(glossary.vietnameseTerm, `%${query}%`)
          )!,
          options.isLocked === undefined ? undefined : eq(glossary.isLocked, options.isLocked)
        )
      : and(
          eq(glossary.projectId, resolvedProjectId),
          options.isLocked === undefined ? undefined : eq(glossary.isLocked, options.isLocked)
        );

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(glossary)
        .where(filter)
        .orderBy(desc(glossary.updatedAt))
        .limit(pageSize)
        .offset(offset),
      db.select({ total: count() }).from(glossary).where(filter),
    ]);

    const total = totalRows[0]?.total ?? 0;
    return {
      data: rows,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  } catch (error) {
    throw new DatabaseError('Failed to list glossary entries', error);
  }
}

export async function getGlossaryEntryById(id: number): Promise<typeof glossary.$inferSelect> {
  try {
    const [row] = await db.select().from(glossary).where(eq(glossary.id, id)).limit(1);
    if (!row) {
      throw new NotFoundError('Glossary entry', id);
    }
    return row;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to load glossary entry #${id}`, error);
  }
}

export async function createGlossaryEntry(
  input: GlossaryWriteInput,
  createdBy: string
): Promise<typeof glossary.$inferSelect> {
  const projectId = await resolveProjectId(input.projectId);
  const englishTerm = input.englishTerm.trim();
  const vietnameseTerm = input.vietnameseTerm.trim();

  if (!englishTerm || !vietnameseTerm) {
    throw new ValidationError('englishTerm and vietnameseTerm are required');
  }

  try {
    const [row] = await db
      .insert(glossary)
      .values({
        projectId,
        englishTerm,
        vietnameseTerm,
        rulesContext: input.rulesContext?.trim() || null,
        isLocked: input.isLocked ?? true,
        createdBy,
      })
      .returning();

    return row;
  } catch (error) {
    throw new DatabaseError('Failed to create glossary entry', error);
  }
}

export async function seedRecommendedSimsGlossary(
  projectIdInput?: string,
  createdBy: string = 'recommended-glossary-seed'
): Promise<{
  projectId: string;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  entries: Array<typeof glossary.$inferSelect>;
}> {
  const projectId = await resolveProjectId(projectIdInput);
  const englishTerms = RECOMMENDED_SIMS_GLOSSARY_SEED.map((entry) => entry.englishTerm);

  try {
    const existing = await db
      .select({
        englishTerm: glossary.englishTerm,
      })
      .from(glossary)
      .where(and(eq(glossary.projectId, projectId), inArray(glossary.englishTerm, englishTerms)));
    const existingTerms = new Set(existing.map((row) => row.englishTerm));
    const missing = RECOMMENDED_SIMS_GLOSSARY_SEED.filter((entry) => !existingTerms.has(entry.englishTerm));

    const created =
      missing.length === 0
        ? []
        : await db
            .insert(glossary)
            .values(
              missing.map((entry) => ({
                projectId,
                englishTerm: entry.englishTerm,
                vietnameseTerm: entry.vietnameseTerm,
                rulesContext: entry.rulesContext,
                isLocked: true,
                createdBy,
              }))
            )
            .onConflictDoNothing({
              target: [glossary.projectId, glossary.englishTerm],
            })
            .returning();

    return {
      projectId,
      createdCount: created.length,
      updatedCount: 0,
      skippedCount: RECOMMENDED_SIMS_GLOSSARY_SEED.length - created.length,
      entries: created,
    };
  } catch (error) {
    throw new DatabaseError('Failed to seed recommended Sims glossary terms', error);
  }
}

export async function updateGlossaryEntry(
  id: number,
  input: Partial<GlossaryWriteInput>
): Promise<typeof glossary.$inferSelect> {
  const existing = await getGlossaryEntryById(id);
  const projectId = input.projectId ? await resolveProjectId(input.projectId) : existing.projectId;

  const nextEnglish = input.englishTerm ? input.englishTerm.trim() : existing.englishTerm;
  const nextVietnamese = input.vietnameseTerm ? input.vietnameseTerm.trim() : existing.vietnameseTerm;

  if (!nextEnglish || !nextVietnamese) {
    throw new ValidationError('englishTerm and vietnameseTerm cannot be empty');
  }

  try {
    const [row] = await db
      .update(glossary)
      .set({
        projectId,
        englishTerm: nextEnglish,
        vietnameseTerm: nextVietnamese,
        rulesContext: input.rulesContext === undefined ? existing.rulesContext : input.rulesContext?.trim() || null,
        isLocked: input.isLocked === undefined ? existing.isLocked : input.isLocked,
        updatedAt: new Date(),
      })
      .where(eq(glossary.id, id))
      .returning();

    return row;
  } catch (error) {
    throw new DatabaseError(`Failed to update glossary entry #${id}`, error);
  }
}

export async function deleteGlossaryEntry(id: number): Promise<void> {
  await getGlossaryEntryById(id);

  try {
    await db.delete(glossary).where(eq(glossary.id, id));
  } catch (error) {
    throw new DatabaseError(`Failed to delete glossary entry #${id}`, error);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function termAppearsInText(englishTerm: string, englishText: string): boolean {
  const term = englishTerm.trim();
  const text = englishText.trim();
  if (!term || !text) return false;

  const lowerTerm = term.toLowerCase();
  const lowerText = text.toLowerCase();
  if (!lowerText.includes(lowerTerm)) return false;

  // For terms that contain letters/digits, enforce token boundaries to reduce noise.
  const hasAlphaNumeric = /[\p{L}\p{N}]/u.test(term);
  if (!hasAlphaNumeric) return true;

  const escaped = escapeRegExp(term);
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}([^\\p{L}\\p{N}_]|$)`, 'iu');
  return pattern.test(text);
}

export async function getGlossaryMatchesForText(
  projectId: string | null | undefined,
  englishText: string,
  limitOrOptions: number | GlossaryMatchOptions = 25
): Promise<GlossaryPromptEntry[]> {
  if (!projectId || !englishText.trim()) return [];
  const options = typeof limitOrOptions === 'number' ? { limit: limitOrOptions } : limitOrOptions;
  const limit = options.limit ?? 25;
  const includeReference = options.includeReference === true;

  try {
    const rows = await db
      .select({
        id: glossary.id,
        englishTerm: glossary.englishTerm,
        vietnameseTerm: glossary.vietnameseTerm,
        rulesContext: glossary.rulesContext,
        isLocked: glossary.isLocked,
      })
      .from(glossary)
      .where(
        and(
          eq(glossary.projectId, projectId),
          includeReference ? undefined : eq(glossary.isLocked, true)
        )
      );

    return rows
      .filter((row) => termAppearsInText(row.englishTerm, englishText))
      .sort((a, b) => b.englishTerm.length - a.englishTerm.length)
      .slice(0, limit);
  } catch (error) {
    throw new DatabaseError('Failed to resolve glossary matches for prompt injection', error);
  }
}

export function formatGlossaryForPrompt(entries: GlossaryPromptEntry[]): string {
  if (entries.length === 0) return 'None';
  return entries
    .map((entry, index) => {
      const contextSuffix = entry.rulesContext ? ` | Context: ${entry.rulesContext}` : '';
      return `${index + 1}. ${entry.englishTerm} => ${entry.vietnameseTerm}${contextSuffix}`;
    })
    .join('\n');
}
