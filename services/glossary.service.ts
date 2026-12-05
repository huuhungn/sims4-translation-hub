import { db } from '@/db';
import { glossary, translations } from '@/db/schema';
import { and, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { resolveExcludedReason, type GlossaryStatus } from '@/lib/glossary-status';
import { SIMS_LOT_EXCLUDE_PATTERN, formatAcceptedVariants, sourceHasTerm, type GlossaryMatchRule } from '@/lib/glossary-matching';
import { ensureDefaultProject, ensureProjectById } from './project.service';

export interface GlossaryListOptions {
  projectId?: string;
  query?: string;
  isLocked?: boolean;
  status?: GlossaryStatus;
  page?: number;
  pageSize?: number;
}

export interface GlossaryWriteInput {
  projectId?: string;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext?: string;
  isLocked?: boolean;
  status?: GlossaryStatus;
  excludedReason?: string | null;
  acceptVariants?: string[];
  sourceVariants?: string[];
  excludePattern?: string | null;
  caseSensitive?: boolean;
  ambiguous?: boolean;
}

export interface GlossaryPromptEntry extends GlossaryMatchRule {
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

type RecommendedSimsGlossarySeedEntry = {
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string;
  isLocked?: boolean;
  sourceVariants?: string[];
  excludePattern?: string;
};

type RecommendedSimsGlossarySeedUpdate = RecommendedSimsGlossarySeedEntry & {
  id: number;
  createdBy: string;
  previousVietnameseTerm: string;
  previousRulesContext: string | null;
  previousIsLocked: boolean;
};

type PreservedManualGlossarySeedEntry = {
  englishTerm: string;
  currentVietnameseTerm: string;
  recommendedVietnameseTerm: string;
  createdBy: string;
  reason: string;
};

type AmbiguousSimsGlossarySeedEntry = {
  englishTerm: string;
  reason: string;
};

const RECOMMENDED_SIMS_GLOSSARY_SEED: readonly RecommendedSimsGlossarySeedEntry[] = [
  {
    englishTerm: 'WooHoo',
    vietnameseTerm: 'WooHoo',
    rulesContext: 'Simlish/game-specific interaction. Keep unchanged.',
  },
  {
    englishTerm: 'Sim',
    vietnameseTerm: 'Sim',
    rulesContext: 'Core The Sims identity term. Keep unchanged.',
  },
  {
    englishTerm: 'Sims',
    vietnameseTerm: 'Sims',
    rulesContext: 'Plural core The Sims identity term. Keep unchanged.',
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
    englishTerm: 'The Sims™ 4',
    vietnameseTerm: 'The Sims™ 4',
    rulesContext: 'Official game title with trademark symbol. Keep unchanged.',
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
    rulesContext: 'Build/world parcel term. Use only when the source refers to a playable place/parcel, not the idiom "a lot".',
    sourceVariants: ['Lots'],
    excludePattern: SIMS_LOT_EXCLUDE_PATTERN,
  },
  {
    englishTerm: 'Trait',
    vietnameseTerm: 'Đặc Điểm',
    rulesContext: 'Sim trait/gameplay attribute. Use Đặc Điểm in UI labels; sentence-case usage is acceptable in prose.',
  },
  {
    englishTerm: 'Aspiration',
    vietnameseTerm: 'Khát Vọng',
    rulesContext: 'Sim aspiration/long-term goal category. Use Khát Vọng in UI labels; sentence-case usage is acceptable in prose.',
  },
  {
    englishTerm: 'Career',
    vietnameseTerm: 'Sự Nghiệp',
    rulesContext: 'Career/profession gameplay label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Moodlet',
    vietnameseTerm: 'Moodlet',
    rulesContext: 'Sims-specific temporary mood/buff UI concept. Keep the gameplay term Moodlet unchanged.',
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
  {
    englishTerm: 'Manage Worlds',
    vietnameseTerm: 'Quản Lý Thế Giới',
    rulesContext: 'Core Sims 4 menu action. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Build/Buy',
    vietnameseTerm: 'Xây Dựng/Mua Sắm',
    rulesContext: 'Combined build and buy mode label. Use for UI/menu labels.',
  },
  {
    englishTerm: 'CAS',
    vietnameseTerm: 'CAS',
    rulesContext: 'Create a Sim acronym. Keep unchanged.',
  },
  {
    englishTerm: 'Needs',
    vietnameseTerm: 'Nhu Cầu',
    rulesContext: 'Core Sim motives panel label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Skill',
    vietnameseTerm: 'Kỹ Năng',
    rulesContext: 'Gameplay skill label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Milestone',
    vietnameseTerm: 'Cột Mốc',
    rulesContext: 'Life-event/gameplay milestone label.',
  },
  {
    englishTerm: 'Werewolf',
    vietnameseTerm: 'Người Sói',
    rulesContext: 'Occult Sim type. Use the Vietnamese supernatural noun.',
    isLocked: false,
  },
  {
    englishTerm: 'Vampire',
    vietnameseTerm: 'Ma Cà Rồng',
    rulesContext: 'Occult Sim type. Use the Vietnamese supernatural noun.',
    isLocked: false,
  },
  {
    englishTerm: 'Mermaid',
    vietnameseTerm: 'Người Cá',
    rulesContext: 'Occult Sim type. Use the Vietnamese supernatural noun.',
    isLocked: false,
  },
  {
    englishTerm: 'Spellcaster',
    vietnameseTerm: 'Pháp Sư',
    rulesContext: 'Occult Sim type in Realm of Magic. Use a concise Vietnamese fantasy term.',
    isLocked: false,
  },
  {
    englishTerm: 'Practical Magic',
    vietnameseTerm: 'Ma Thuật Thực Dụng',
    rulesContext: 'Realm of Magic school label. Use this concise UI term for the Practical magic category.',
  },
  {
    englishTerm: 'Mischief Magic',
    vietnameseTerm: 'Ma Thuật Tinh Quái',
    rulesContext: 'Realm of Magic school label. Keep the playful mischief meaning; do not translate as evil/violent magic.',
  },
  {
    englishTerm: 'Untamed Magic',
    vietnameseTerm: 'Ma Thuật Hoang Dã',
    rulesContext: 'Realm of Magic school label. Preserve the untamed/uncontrolled meaning.',
  },
  {
    englishTerm: 'Practical Spellcaster',
    vietnameseTerm: 'Pháp Sư Thực Dụng',
    rulesContext: 'Realm of Magic spellcaster specialization. Use in prose and aspiration descriptions.',
  },
  {
    englishTerm: 'Mischief Spellcaster',
    vietnameseTerm: 'Pháp Sư Tinh Quái',
    rulesContext: 'Realm of Magic spellcaster specialization. Keep the playful mischief meaning.',
  },
  {
    englishTerm: 'Untamed Spellcaster',
    vietnameseTerm: 'Pháp Sư Hoang Dã',
    rulesContext: 'Realm of Magic spellcaster specialization. Preserve the untamed/uncontrolled meaning.',
  },
  {
    englishTerm: 'Alchemy',
    vietnameseTerm: 'Giả Kim Thuật',
    rulesContext: 'Realm of Magic potions/alchemy school label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Spell Book',
    vietnameseTerm: 'Sách Phép',
    rulesContext: 'Realm of Magic UI object/book label. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'The Schools of Magic',
    vietnameseTerm: 'Các Trường Phái Ma Thuật',
    rulesContext: 'Realm of Magic category heading for magic schools. Use Title Case for UI labels.',
  },
  {
    englishTerm: 'Sugar Skull',
    vietnameseTerm: 'Đầu Lâu Đường',
    rulesContext: 'Day of the Dead collectible/item label. Prefer this over candy/box wording.',
  },
  {
    englishTerm: 'Sugar Skulls',
    vietnameseTerm: 'Đầu Lâu Đường',
    rulesContext: 'Day of the Dead collectible/item label. Prefer this over candy/box wording.',
  },
  {
    englishTerm: 'PlantSim',
    vietnameseTerm: 'Sim Thực Vật',
    rulesContext: 'Occult/event Sim type used by the PlantSim Challenge. Prefer this established Vietnamese event term over Sim Cây, Sim Người Cây, or untranslated PlantSim.',
  },
  {
    englishTerm: 'PlantSims',
    vietnameseTerm: 'Sim Thực Vật',
    rulesContext: 'Plural PlantSim reference. Vietnamese does not need plural marking; keep the established event term.',
  },
  {
    englishTerm: 'PlantSim Challenge',
    vietnameseTerm: 'Thử Thách Sim Thực Vật',
    rulesContext: 'Base Game limited-time event label. Match approved memory and Magic Beans references.',
  },
  {
    englishTerm: 'Magic Beans',
    vietnameseTerm: 'Đậu Thần',
    rulesContext: 'PlantSim Challenge collectible item label. Prefer the concise established event term over Đậu Ma Thuật.',
  },
  {
    englishTerm: 'Magic PlantSim Stump',
    vietnameseTerm: 'Gốc Cây Sim Thực Vật Thần Bí',
    rulesContext: 'PlantSim Challenge object label used with Magic Beans. Preserve the established object wording.',
  },
] as const;

const AMBIGUOUS_SIMS_GLOSSARY_SEED: readonly AmbiguousSimsGlossarySeedEntry[] = [
  {
    englishTerm: 'Club',
    reason: 'Can mean social club, venue, or object/weapon in unrelated text; seed manually per context.',
  },
  {
    englishTerm: 'Party',
    reason: 'Can be event, group, celebration, or proper pack/theme wording.',
  },
  {
    englishTerm: 'Romance',
    reason: 'Can be a category, tone, relationship state, or pack/flavor text; avoid locking globally.',
  },
  {
    englishTerm: 'Mood',
    reason: 'Can mean player tone, emotional state, UI category, or flavor prose; do not lock globally.',
  },
  {
    englishTerm: 'Emotion',
    reason: 'Can be an emotion system term or ordinary prose. Prefer context-aware review instead of a global lock.',
  },
  {
    englishTerm: 'Buff',
    reason: 'Technical gameplay term, status effect, or ordinary adjective; seed manually per context.',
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
          options.isLocked === undefined ? undefined : eq(glossary.isLocked, options.isLocked),
          options.status === undefined ? undefined : eq(glossary.status, options.status)
        )
      : and(
          eq(glossary.projectId, resolvedProjectId),
          options.isLocked === undefined ? undefined : eq(glossary.isLocked, options.isLocked),
          options.status === undefined ? undefined : eq(glossary.status, options.status)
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
        acceptVariants: input.acceptVariants ?? [],
        sourceVariants: input.sourceVariants ?? [],
        excludePattern: input.excludePattern?.trim() || null,
        caseSensitive: input.caseSensitive ?? false,
        ambiguous: input.ambiguous ?? false,
        createdBy,
      })
      .returning();

    return row;
  } catch (error) {
    throw new DatabaseError('Failed to create glossary entry', error);
  }
}

async function getRecommendedGlossaryAffectedRows(
  projectId: string,
  entries: readonly RecommendedSimsGlossarySeedEntry[]
): Promise<Array<{
  englishTerm: string;
  approvedCount: number;
  reviewCount: number;
  totalCount: number;
}>> {
  const rows = await Promise.all(
    entries.slice(0, 50).map(async (entry) => {
      const candidates = await db
        .select({
          status: translations.status,
          englishText: translations.englishText,
        })
        .from(translations)
        .where(and(
          eq(translations.projectId, projectId),
          ilike(translations.englishText, `%${entry.englishTerm}%`)
        ));
      const matches = candidates.filter((row) => sourceHasTerm(entry.englishTerm, row.englishText, entry));
      const approvedCount = matches.filter((row) => row.status === 'approved').length;

      return {
        englishTerm: entry.englishTerm,
        approvedCount,
        reviewCount: matches.length - approvedCount,
        totalCount: matches.length,
      };
    })
  );

  return rows
    .filter((row) => row.totalCount > 0)
    .sort((left, right) => right.totalCount - left.totalCount)
    .slice(0, 20);
}

function normalizeRecommendedSeedText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

function seedEntryMatchesExisting(
  existing: Pick<typeof glossary.$inferSelect, 'vietnameseTerm' | 'rulesContext' | 'isLocked'>,
  entry: RecommendedSimsGlossarySeedEntry
): boolean {
  return (
    normalizeRecommendedSeedText(existing.vietnameseTerm) === normalizeRecommendedSeedText(entry.vietnameseTerm) &&
    normalizeRecommendedSeedText(existing.rulesContext) === normalizeRecommendedSeedText(entry.rulesContext) &&
    existing.isLocked === (entry.isLocked ?? true)
  );
}

function canUpgradeRecommendedGlossaryRow(
  existing: Pick<typeof glossary.$inferSelect, 'createdBy' | 'rulesContext'>
): boolean {
  const createdBy = existing.createdBy.trim().toLocaleLowerCase('en-US');
  const rulesContext = existing.rulesContext?.trim() ?? '';
  return (
    createdBy === 'system' ||
    createdBy === 'recommended-glossary-seed' ||
    rulesContext.startsWith('Auto-imported') ||
    rulesContext.includes('Recommended Sims glossary seed')
  );
}

export async function seedRecommendedSimsGlossary(
  projectIdInput?: string,
  createdBy: string = 'recommended-glossary-seed',
  options: { dryRun?: boolean } = {}
): Promise<{
  projectId: string;
  dryRun: boolean;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  entries: Array<typeof glossary.$inferSelect>;
  toInsert: RecommendedSimsGlossarySeedEntry[];
  toUpdate: RecommendedSimsGlossarySeedUpdate[];
  preservedManual: PreservedManualGlossarySeedEntry[];
  alreadyPresent: string[];
  skippedAmbiguous: AmbiguousSimsGlossarySeedEntry[];
  affectedRows: Array<{
    englishTerm: string;
    approvedCount: number;
    reviewCount: number;
    totalCount: number;
  }>;
}> {
  const projectId = await resolveProjectId(projectIdInput);
  const englishTerms = RECOMMENDED_SIMS_GLOSSARY_SEED.map((entry) => entry.englishTerm);
  const dryRun = options.dryRun === true;

  try {
    const existing = await db
      .select({
        id: glossary.id,
        englishTerm: glossary.englishTerm,
        vietnameseTerm: glossary.vietnameseTerm,
        rulesContext: glossary.rulesContext,
        isLocked: glossary.isLocked,
        createdBy: glossary.createdBy,
      })
      .from(glossary)
      .where(and(eq(glossary.projectId, projectId), inArray(glossary.englishTerm, englishTerms)));
    const existingByTerm = new Map(existing.map((row) => [row.englishTerm, row]));
    const missing = RECOMMENDED_SIMS_GLOSSARY_SEED.filter((entry) => !existingByTerm.has(entry.englishTerm));
    const updateCandidates = RECOMMENDED_SIMS_GLOSSARY_SEED.flatMap((entry) => {
      const current = existingByTerm.get(entry.englishTerm);
      if (!current || seedEntryMatchesExisting(current, entry)) return [];
      const update: RecommendedSimsGlossarySeedUpdate = {
        ...entry,
        id: current.id,
        createdBy: current.createdBy,
        previousVietnameseTerm: current.vietnameseTerm,
        previousRulesContext: current.rulesContext,
        previousIsLocked: current.isLocked,
      };
      return [update];
    });
    const toUpdate = updateCandidates.filter((entry) =>
      canUpgradeRecommendedGlossaryRow({
        createdBy: entry.createdBy,
        rulesContext: entry.previousRulesContext,
      })
    );
    const updateIds = new Set(toUpdate.map((entry) => entry.id));
    const preservedManual = updateCandidates
      .filter((entry) => !updateIds.has(entry.id))
      .map((entry) => ({
        englishTerm: entry.englishTerm,
        currentVietnameseTerm: entry.previousVietnameseTerm,
        recommendedVietnameseTerm: entry.vietnameseTerm,
        createdBy: entry.createdBy,
        reason: 'Manual/admin glossary row preserved; seed did not overwrite it.',
      }));
    const alreadyPresent = existing
      .filter((row) => {
        const recommended = RECOMMENDED_SIMS_GLOSSARY_SEED.find((entry) => entry.englishTerm === row.englishTerm);
        return recommended ? seedEntryMatchesExisting(row, recommended) : false;
      })
      .map((row) => row.englishTerm)
      .sort((left, right) => left.localeCompare(right));
    const affectedRows = await getRecommendedGlossaryAffectedRows(projectId, [...missing, ...toUpdate]);

    const created =
      dryRun || missing.length === 0
        ? []
        : await db
            .insert(glossary)
            .values(
              missing.map((entry) => ({
                projectId,
                englishTerm: entry.englishTerm,
                vietnameseTerm: entry.vietnameseTerm,
                rulesContext: entry.rulesContext,
                isLocked: entry.isLocked ?? true,
                sourceVariants: entry.sourceVariants ?? [],
                excludePattern: entry.excludePattern ?? null,
                createdBy,
              }))
            )
            .onConflictDoNothing({
              target: [glossary.projectId, glossary.englishTerm],
            })
            .returning();
    const updated: Array<typeof glossary.$inferSelect> = [];
    if (!dryRun) {
      for (const entry of toUpdate) {
        const [row] = await db
          .update(glossary)
          .set({
            vietnameseTerm: entry.vietnameseTerm,
            rulesContext: entry.rulesContext,
            isLocked: entry.isLocked ?? true,
            updatedAt: new Date(),
          })
          .where(eq(glossary.id, entry.id))
          .returning();
        if (row) updated.push(row);
      }
    }

    return {
      projectId,
      dryRun,
      createdCount: created.length,
      updatedCount: updated.length,
      skippedCount: alreadyPresent.length + preservedManual.length + AMBIGUOUS_SIMS_GLOSSARY_SEED.length,
      entries: [...created, ...updated],
      toInsert: [...missing],
      toUpdate,
      preservedManual,
      alreadyPresent,
      skippedAmbiguous: [...AMBIGUOUS_SIMS_GLOSSARY_SEED],
      affectedRows,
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

  const nextStatus = input.status ?? existing.status;
  const nextExcludedReason = resolveExcludedReason(nextStatus, input.excludedReason, existing.excludedReason);

  try {
    const [row] = await db
      .update(glossary)
      .set({
        projectId,
        englishTerm: nextEnglish,
        vietnameseTerm: nextVietnamese,
        rulesContext: input.rulesContext === undefined ? existing.rulesContext : input.rulesContext?.trim() || null,
        isLocked: input.isLocked === undefined ? existing.isLocked : input.isLocked,
        acceptVariants: input.acceptVariants ?? existing.acceptVariants,
        sourceVariants: input.sourceVariants ?? existing.sourceVariants,
        excludePattern: input.excludePattern === undefined ? existing.excludePattern : input.excludePattern?.trim() || null,
        caseSensitive: input.caseSensitive ?? existing.caseSensitive,
        ambiguous: input.ambiguous ?? existing.ambiguous,
        status: nextStatus,
        excludedReason: nextExcludedReason,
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
        acceptVariants: glossary.acceptVariants,
        sourceVariants: glossary.sourceVariants,
        excludePattern: glossary.excludePattern,
        caseSensitive: glossary.caseSensitive,
        ambiguous: glossary.ambiguous,
      })
      .from(glossary)
      .where(
        and(
          eq(glossary.projectId, projectId),
          eq(glossary.status, 'accepted'),
          // Ambiguous terms are reference hints only, never authoritative locked terms for prompts.
          includeReference ? undefined : and(eq(glossary.isLocked, true), eq(glossary.ambiguous, false))
        )
      );

    return rows
      .filter((row) => sourceHasTerm(row.englishTerm, englishText, row))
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
      return `${index + 1}. ${entry.englishTerm} => ${entry.vietnameseTerm}${formatAcceptedVariants(entry.acceptVariants)}${contextSuffix}`;
    })
    .join('\n');
}
