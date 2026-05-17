import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import dotenv from 'dotenv';
import { db } from '../db';
import { sourceImportRuns } from '../db/schema';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

type Options = {
  dryRun: boolean;
};

function parseArgs(argv: string[]): Options {
  return {
    dryRun: !argv.includes('--write'),
  };
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readNumber(summary: Record<string, unknown>, key: string): number | string {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 'n/a';
}

function getWikiRunFingerprint(input: {
  processedCount: number;
  summary: Record<string, unknown>;
}): string {
  return [
    readString(input.summary, 'sourceLabel') ?? 'unknown_source',
    readString(input.summary, 'apiMode') ?? 'local',
    readNumber(input.summary, 'pageCount'),
    readNumber(input.summary, 'chunkCount') === 'n/a'
      ? input.processedCount
      : readNumber(input.summary, 'chunkCount'),
    readNumber(input.summary, 'maxRevisionId'),
    readString(input.summary, 'maxRevisionTimestamp') ??
      readString(input.summary, 'dumpTimestamp') ??
      'n/a',
  ].join('|');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rows = await db
    .select({
      id: sourceImportRuns.id,
      processedCount: sourceImportRuns.processedCount,
      pendingVectorRefresh: sourceImportRuns.pendingVectorRefresh,
      summary: sourceImportRuns.summary,
      createdAt: sourceImportRuns.createdAt,
    })
    .from(sourceImportRuns)
    .where(sql`${sourceImportRuns.sourceKind} = 'knowledge' and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'`)
    .orderBy(desc(sourceImportRuns.createdAt));

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const summary = asObject(row.summary);
    if (typeof summary.supersededBy === 'string') continue;
    const fingerprint = getWikiRunFingerprint({
      processedCount: row.processedCount,
      summary,
    });
    const group = groups.get(fingerprint) ?? [];
    group.push(row);
    groups.set(fingerprint, group);
  }

  const now = new Date().toISOString();
  const updates: Array<{
    id: string;
    canonicalId: string;
    fingerprint: string;
    createdAt: Date;
  }> = [];

  for (const [fingerprint, group] of groups.entries()) {
    if (group.length <= 1) continue;
    const canonical = group[0];
    if (!canonical) continue;

    for (const run of group.slice(1)) {
      updates.push({
        id: run.id,
        canonicalId: canonical.id,
        fingerprint,
        createdAt: run.createdAt,
      });

      if (!options.dryRun) {
        const summary = asObject(run.summary);
        await db
          .update(sourceImportRuns)
          .set({
            summary: {
              ...summary,
              supersededBy: canonical.id,
              supersededAt: now,
              supersededReason: 'duplicate_wiki_run_fingerprint',
              supersededFingerprint: fingerprint,
            },
            updatedAt: new Date(),
          })
          .where(eq(sourceImportRuns.id, run.id));
      }
    }
  }

  console.log('=== Archive Superseded Wiki Runs ===');
  console.log(`Mode: ${options.dryRun ? 'dry-run' : 'write'}`);
  console.log(`Wiki runs scanned: ${rows.length.toLocaleString()}`);
  console.log(`Duplicate groups: ${[...groups.values()].filter((group) => group.length > 1).length.toLocaleString()}`);
  console.log(`Runs ${options.dryRun ? 'that would be archived' : 'archived'}: ${updates.length.toLocaleString()}`);
  for (const update of updates.slice(0, 20)) {
    console.log(`  ${update.id} -> ${update.canonicalId} (${update.createdAt.toISOString()})`);
  }
  if (updates.length > 20) {
    console.log(`  ... +${updates.length - 20} more`);
  }
  if (options.dryRun) {
    console.log('Run with --write to mark older duplicate runs as superseded. No source rows or embeddings are deleted.');
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
