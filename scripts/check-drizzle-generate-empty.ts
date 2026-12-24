// SPEC G3 / W4-04: `drizzle-kit generate` must emit nothing, so db/schema and the latest migration snapshot agree.
// Generates into a throwaway copy of db/migrations (never the tracked folder) and fails if any file appears.
// No DB connection: generate only diffs db/schema against meta/*_snapshot.json.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]
  );
}

// drizzle-kit joins an absolute Windows --out onto the cwd, so the copy lives under a relative, git-ignored path
// (process.exitCode, not process.exit, so the finally block removes it).
const cacheDir = path.join('node_modules', '.cache');
mkdirSync(cacheDir, { recursive: true });
const outDir = mkdtempSync(path.join(cacheDir, 'drizzle-generate-check-'));

try {
  cpSync(path.join('db', 'migrations'), outDir, { recursive: true });
  const before = new Set(listFiles(outDir));
  const drizzleKitBin = path.join('node_modules', 'drizzle-kit', 'bin.cjs'); // not in the package's exports map
  const run = spawnSync(
    process.execPath,
    [drizzleKitBin, 'generate', '--dialect', 'postgresql', '--schema', './db/schema/index.ts', '--out', `./${outDir.split(path.sep).join('/')}`],
    // stdin closed: a rename prompt fails the run instead of waiting for input.
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 }
  );
  process.stdout.write(run.stdout ?? '');
  process.stderr.write(run.stderr ?? '');
  const created = listFiles(outDir).filter((file) => !before.has(file));
  if (run.status !== 0) {
    console.error(`[generate-empty] drizzle-kit generate exited with ${run.status ?? run.signal ?? run.error?.message}.`);
    process.exitCode = 1;
  } else if (created.length > 0) {
    console.error(`[generate-empty] drizzle-kit generate emitted ${created.length} file(s): db/schema differs from the latest snapshot.`);
    for (const file of created.filter((name) => name.endsWith('.sql'))) {
      console.error(`--- ${file}\n${readFileSync(path.join(outDir, file), 'utf8')}`);
    }
    console.error('[generate-empty] Add a migration for the schema change (npm run db:generate) and commit its snapshot.');
    process.exitCode = 1;
  } else if (!/No schema changes/.test(`${run.stdout}${run.stderr}`)) {
    // drizzle-kit exits 0 without files when it aborts a rename prompt (no TTY), so only its own "no changes" line passes.
    console.error('[generate-empty] drizzle-kit generate did not report "No schema changes" (a rename prompt or an error aborted it).');
    process.exitCode = 1;
  } else {
    console.log('[generate-empty] drizzle-kit generate emitted nothing.');
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
