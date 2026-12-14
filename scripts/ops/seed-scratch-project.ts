// Seeds one small project on the SCRATCH stack for MCP-CHECK and NET-CHECK captures (refactor ROADMAP, W0-13b).
// The program's only scratch seeder: it refuses any DATABASE_URL whose database name does not end in `_scratch`.
// Usage, from a worktree: DATABASE_URL=<SCRATCH url> npx tsx scripts/ops/seed-scratch-project.ts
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
  const refusal = scratchDatabaseRefusal(process.env.DATABASE_URL);
  if (refusal) throw new Error(`[seed-scratch-project] refused: ${refusal}.`);

  // Imported only after the guard: `@/db` connects with whatever DATABASE_URL holds.
  const { db } = await import('../../db');
  const { projectFiles, projects, translations } = await import('../../db/schema');
  const { eq } = await import('drizzle-orm');

  const [existing] = await db.select({ id: projects.id }).from(projects).where(eq(projects.key, SEED_PROJECT_KEY));
  if (existing) {
    console.log(JSON.stringify({ projectId: existing.id, seeded: false }));
    process.exit(0);
  }

  const result = await db.transaction(async (tx) => {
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
    return { projectId: project.id, fileId: file.id, translationIds: rows.map((row) => row.id) };
  });
  console.log(JSON.stringify({ ...result, seeded: true }));
  process.exit(0);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
