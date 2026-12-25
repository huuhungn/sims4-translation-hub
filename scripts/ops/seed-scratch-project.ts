// Seeds one small project on the SCRATCH stack for MCP-CHECK and NET-CHECK captures (refactor ROADMAP, W0-13b).
// The program's only scratch seeder: it refuses any DATABASE_URL whose database name does not end in `_scratch`.
// Usage, from a worktree: DATABASE_URL=<SCRATCH url> npx tsx scripts/ops/seed-scratch-project.ts [--page-fixture]
// --page-fixture also seeds the NET-CHECK page project (W3-09) and leaves the W0-13b project as it is.
import { parseFlags } from './_lib/cli';

export const SEED_PROJECT_KEY = 'scratch-mcp-capture';
export const SEED_FILE_SLUG = 'scratch-mcp-capture-file';
// A mod project: the workspace lists a `mod_file` file from `translations`, while a vanilla pack file lists the
// restored game sources, where seeded rows would not show.
const SEED_SCOPE_KEY = 'scratch-mcp-capture.package';

// One row per role the MCP route capture needs; `englishText` is how the capture finds each row through the API.
export const SEED_ROWS = [
  { role: 'read', status: 'ai_translated' },
  { role: 'suggestion', status: 'pending' },
  { role: 'generate', status: 'pending' },
  { role: 'approve', status: 'ai_translated' },
  { role: 'bulk-1', status: 'ai_translated' },
  { role: 'bulk-2', status: 'human_edited' },
] as const;

export type SeedRole = (typeof SEED_ROWS)[number]['role'];

export function seedEnglishText(role: SeedRole): string {
  return `Scratch MCP capture row: ${role}`;
}

// NET-CHECK page project (W3-09): 40 rows over every status, AI suggestions, one gendered and one token string.
const PAGE_FIXTURE_PROJECT_KEY = 'scratch-page-fixture';
const PAGE_FIXTURE_SCOPE_KEY = 'scratch-page-fixture.package';
const PAGE_FIXTURE_STATUSES = ['pending', 'ai_translated', 'human_edited', 'approved', 'rejected', 'needs_review'] as const;
// Row 2 is the gendered string and row 3 the token string; the other rows cycle through every status.
const PAGE_FIXTURE_SPECIAL: Record<number, [string, string]> = {
  2: ['{M0.He}{F0.She} is ready for the party.', '{M0.Anh ấy}{F0.Cô ấy} đã sẵn sàng cho bữa tiệc.'],
  3: ['{0.SimFirstName} found {1.Number} coins.', '{0.SimFirstName} đã tìm thấy {1.Number} đồng xu.'],
};

function pageFixtureRows() {
  return Array.from({ length: 40 }, (_, index) => {
    const label = String(index + 1).padStart(2, '0');
    const special = PAGE_FIXTURE_SPECIAL[index + 1];
    const [englishText, vietnameseText] = special ?? [`Scratch page fixture row ${label}`, `Dòng thử trang ${label}`];
    const status = special ? 'ai_translated' : PAGE_FIXTURE_STATUSES[index % PAGE_FIXTURE_STATUSES.length];
    const instanceId = `0x5C4A7C4100000${String(index + 1).padStart(3, '0')}`;
    return { instanceId, englishText, vietnameseText: status === 'pending' ? '' : vietnameseText, status };
  });
}

const LIVE_DB_PORTS = new Set(['5433']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

export function scratchDatabaseRefusal(url: string | undefined): string | null {
  if (!url) return 'DATABASE_URL is not set';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'DATABASE_URL is not a URL';
  }
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!dbName.endsWith('_scratch')) return `database '${dbName}' does not end in _scratch`;
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) return `host '${parsed.hostname}' is not loopback`;
  if (LIVE_DB_PORTS.has(parsed.port)) return `port ${parsed.port} is the live Postgres port`;
  return null;
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2), [], ['--page-fixture']);
  const refusal = scratchDatabaseRefusal(process.env.DATABASE_URL);
  if (refusal) throw new Error(`[seed-scratch-project] refused: ${refusal}.`);

  // Imported only after the guard: `@/db` connects with whatever DATABASE_URL holds.
  const { db } = await import('../../db');
  const { projectFiles, projects, translations, translationSuggestions } = await import('../../db/schema');
  const { eq } = await import('drizzle-orm');

  const [existing] = await db.select({ id: projects.id }).from(projects).where(eq(projects.key, SEED_PROJECT_KEY));
  if (existing) console.log(JSON.stringify({ projectId: existing.id, seeded: false }));

  const result = existing ? null : await db.transaction(async (tx) => {
    const [project] = await tx
      .insert(projects)
      .values({ key: SEED_PROJECT_KEY, name: 'Scratch MCP capture', kind: 'mod' })
      .returning({ id: projects.id });
    const [file] = await tx
      .insert(projectFiles)
      .values({
        projectId: project.id,
        slug: SEED_FILE_SLUG,
        title: 'Scratch MCP capture file',
        sourceScopeKind: 'mod_file',
        sourceScopeKey: SEED_SCOPE_KEY,
      })
      .returning({ id: projectFiles.id });
    const rows = await tx
      .insert(translations)
      .values(
        SEED_ROWS.map((row, index) => ({
          instanceId: `0x5C4A7C4000000${String(index + 1).padStart(3, '0')}`,
          projectId: project.id,
          fileId: file.id,
          sourceScopeKind: 'mod_file' as const,
          sourceScopeKey: SEED_SCOPE_KEY,
          englishText: seedEnglishText(row.role),
          vietnameseText: row.status === 'pending' ? '' : `Dòng thử MCP: ${row.role}`,
          status: row.status,
          lastEditedBy: 'scratch-seed',
        })),
      )
      .returning({ id: translations.id });
    // MCP-CHECK only: pins the item shape of the suggestions route, on a row whose detail route is not captured.
    // The NET-CHECK baselines were captured without it.
    if (!flags.has('--page-fixture')) {
      await tx.insert(translationSuggestions).values({
        translationId: rows[SEED_ROWS.findIndex((row) => row.role === 'generate')].id,
        suggestedText: 'Gợi ý có sẵn',
        source: 'ai',
        status: 'ready',
        createdBy: 'scratch-seed',
      });
    }
    return { projectId: project.id, fileId: file.id, translationIds: rows.map((row) => row.id) };
  });
  if (result) console.log(JSON.stringify({ ...result, seeded: true }));

  if (flags.has('--page-fixture')) {
    const [page] = await db.select({ id: projects.id }).from(projects).where(eq(projects.key, PAGE_FIXTURE_PROJECT_KEY));
    if (page) {
      console.log(JSON.stringify({ pageFixtureProjectId: page.id, seeded: false }));
      process.exit(0);
    }
    const seeded = await db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({ key: PAGE_FIXTURE_PROJECT_KEY, name: 'Scratch page fixture', kind: 'mod' })
        .returning({ id: projects.id });
      const [file] = await tx
        .insert(projectFiles)
        .values({
          projectId: project.id,
          slug: 'scratch-page-fixture-file',
          title: 'Scratch page fixture file',
          sourceScopeKind: 'mod_file',
          sourceScopeKey: PAGE_FIXTURE_SCOPE_KEY,
        })
        .returning({ id: projectFiles.id });
      const rows = await tx
        .insert(translations)
        .values(pageFixtureRows().map((row) => ({
          ...row, projectId: project.id, fileId: file.id, sourceScopeKind: 'mod_file' as const,
          sourceScopeKey: PAGE_FIXTURE_SCOPE_KEY, lastEditedBy: 'scratch-seed',
        })))
        .returning({ id: translations.id, status: translations.status });
      // Two AI suggestions on every row that is not approved, so the suggestion list has more than one entry.
      const suggestions = rows.flatMap((row, index) => (row.status === 'approved' ? [] : ['A', 'B']).map((option) => ({
        translationId: row.id,
        suggestedText: `Gợi ý ${option} cho dòng ${String(index + 1).padStart(2, '0')}`,
        source: 'ai' as const,
        status: 'ready' as const,
        createdBy: 'scratch-seed',
      })));
      await tx.insert(translationSuggestions).values(suggestions);
      return { pageFixtureProjectId: project.id, fileId: file.id, rows: rows.length, suggestions: suggestions.length };
    });
    console.log(JSON.stringify({ ...seeded, seeded: true }));
  }
  process.exit(0);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
