// Seed builders for DB tests. At most MAX_SEED_ROWS rows per test (the budget resets in `resetTestData`).
// Until W4-01 merges, seeds avoid the `extra_content` pack type (the fresh replay and live disagree on that enum).
import { db } from '@/db';
import { projectFiles, projects, translations } from '@/db/schema';

export const MAX_SEED_ROWS = 30;

let seededRows = 0;
let sequence = 0;

export function resetSeedBudget(): void {
  seededRows = 0;
}

/** Count rows a test inserts directly (not through a builder here) against the budget. */
export function spend(rows: number): void {
  seededRows += rows;
  if (seededRows > MAX_SEED_ROWS) {
    throw new Error(`DB test seeds: more than ${MAX_SEED_ROWS} rows in one test.`);
  }
}

function next(): number {
  sequence += 1;
  return sequence;
}

export async function seedProject(overrides: Partial<typeof projects.$inferInsert> = {}) {
  spend(1);
  const n = next();
  const [row] = await db
    .insert(projects)
    .values({ key: `test-project-${n}`, name: `Test project ${n}`, ...overrides })
    .returning();
  return row;
}

export async function seedProjectFile(
  projectId: string,
  overrides: Partial<typeof projectFiles.$inferInsert> = {},
) {
  spend(1);
  const n = next();
  const [row] = await db
    .insert(projectFiles)
    .values({ projectId, slug: `test-file-${n}`, title: `Test file ${n}`, sourceScopeKey: 'BASE_GAME', ...overrides })
    .returning();
  return row;
}

export async function seedTranslations(
  rows: Array<Partial<typeof translations.$inferInsert>>,
) {
  if (rows.length === 0) return [];
  spend(rows.length);
  return await db
    .insert(translations)
    .values(
      rows.map((overrides) => {
        const n = next();
        return {
          instanceId: `0x${n.toString(16).padStart(16, '0')}`,
          englishText: `English text ${n}`,
          vietnameseText: `Văn bản tiếng Việt ${n}`,
          // Set explicitly: live has DEFAULT 'BASE_GAME' here, the fresh migration replay has no default (W0-08b gap).
          sourceScopeKey: 'BASE_GAME',
          ...overrides,
        };
      }),
    )
    .returning();
}
