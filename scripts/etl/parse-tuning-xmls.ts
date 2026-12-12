/**
 * parse-tuning-xmls.ts
 *
 * ETL script that processes 157K+ Sims 4 XML tuning files and extracts
 * structured game knowledge for the RAG pipeline.
 *
 * Features:
 * - Extracts tuning metadata (class, type, name) from XML headers
 * - Regex-scans for STBL string references (hex + inline comment)
 * - Cross-references with Reference - All Strings.txt
 * - Generates compact summaries for RAG injection
 * - Batch-upserts into game_knowledge_base table
 *
 * Usage:
 *   npx tsx scripts/etl/parse-tuning-xmls.ts [--dry-run] [--limit N] [--pack BG]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();
dotenv.config({ path: '.env.local', override: true });
import { buildStblIndex, normalizeHexId } from './build-stbl-index';

// --- Types ---

export interface TuningRecord {
  sourceKey: string;
  pack: string;
  tuningType: string;
  tuningName: string;
  tuningClass: string;
  title: string;
  summary: string;
  linkedStringIds: string[];
  linkedStrings: Record<string, string>;
}

interface ParseOptions {
  dryRun: boolean;
  limit: number;
  packFilter: string | null;
  xmlRoot: string;
  stblPath: string;
}

function computeContentHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

// --- Regex patterns ---

/** Matches the root <I> element attributes */
const TUNING_HEADER_REGEX =
  /<I\s+c="([^"]+)"\s+i="([^"]+)"\s+m="[^"]*"\s+n="([^"]+)"\s+s="(\d+)"/;

/** Matches STBL string references like: 0x310A016<!--String: "Bath Time is Best Time"--> */
const STRING_REF_REGEX =
  /0x([0-9A-Fa-f]{4,16})<!--String:\s*"([\s\S]*?)"-->/g;

/** Matches bare hex IDs in <T> tags that reference strings without inline comments */
const BARE_HEX_REGEX =
  /<T[^>]*n="(display_name|buff_name|buff_description|trait_name|trait_description|career_name|career_description|interaction_name|tooltip|display_name_gender_neutral|display_text|object_name|recipe_name|recipe_description|aspiration_name|aspiration_description)"[^>]*>0x([0-9A-Fa-f]{4,16})<\/T>/g;

/** Tuning name prefix → human-readable category */
export const TUNING_TYPE_DISPLAY: Record<string, string> = {
  buff: 'Buff/Moodlet',
  trait: 'Trait',
  interaction: 'Interaction',
  career: 'Career',
  aspiration: 'Aspiration',
  recipe: 'Recipe',
  object: 'Object',
  lot: 'Lot/Venue',
  situation: 'Situation',
  reward: 'Reward',
  tutorial: 'Tutorial',
  notification: 'Notification',
  spell: 'Spell',
  club_interaction_group: 'Club',
  drama_node: 'Drama',
  holiday_tradition: 'Holiday',
  region: 'Region/World',
  venue: 'Venue',
  mood: 'Mood',
  skill: 'Skill',
  statistic: 'Statistic',
  commodity: 'Commodity',
  relationship_bit: 'Relationship',
  sim_info: 'SimInfo',
  cas_part: 'CAS Part',
};

// --- Core parsing ---

function parseTuningFile(
  filePath: string,
  pack: string,
  stblIndex: Map<string, string>
): TuningRecord | null {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }

  // Extract header
  const headerMatch = content.match(TUNING_HEADER_REGEX);
  if (!headerMatch) return null;

  const tuningClass = headerMatch[1];
  const tuningType = headerMatch[2];
  const tuningName = headerMatch[3];
  const tuningId = headerMatch[4];

  // Extract inline string references
  const linkedStrings: Record<string, string> = {};
  const linkedStringIds: string[] = [];

  let match: RegExpExecArray | null;

  // 1. Inline comment strings: 0xHEX<!--String: "..."-->
  const stringRefRegex = new RegExp(STRING_REF_REGEX.source, 'g');
  while ((match = stringRefRegex.exec(content)) !== null) {
    const hexId = normalizeHexId(match[1]);
    const englishText = match[2];
    if (englishText.length > 0) {
      linkedStrings[hexId] = englishText;
      if (!linkedStringIds.includes(hexId)) {
        linkedStringIds.push(hexId);
      }
    }
  }

  // 2. Bare hex IDs in named <T> tags — cross-reference with STBL index
  const bareHexRegex = new RegExp(BARE_HEX_REGEX.source, 'g');
  while ((match = bareHexRegex.exec(content)) !== null) {
    const hexId = normalizeHexId(match[2]);
    if (!linkedStrings[hexId]) {
      const stblText = stblIndex.get(hexId);
      if (stblText) {
        linkedStrings[hexId] = stblText;
        if (!linkedStringIds.includes(hexId)) {
          linkedStringIds.push(hexId);
        }
      }
    }
  }

  // Skip files with no string links — they have no translation relevance
  if (linkedStringIds.length === 0) return null;

  // Build human-readable summary
  const typeLabel = TUNING_TYPE_DISPLAY[tuningType] ?? tuningType;
  const summaryParts: string[] = [];
  summaryParts.push(`[${typeLabel}] ${tuningName} (${pack})`);

  // Add linked strings with their roles
  const roleRegex =
    /<T[^>]*n="([^"]+)"[^>]*>0x([0-9A-Fa-f]{4,16})/g;
  const roleMap: Record<string, string> = {};
  let roleMatch: RegExpExecArray | null;
  const roleRegexCopy = new RegExp(roleRegex.source, 'g');
  while ((roleMatch = roleRegexCopy.exec(content)) !== null) {
    const role = roleMatch[1];
    const hexId = normalizeHexId(roleMatch[2]);
    if (linkedStrings[hexId]) {
      roleMap[hexId] = role;
    }
  }

  for (const hexId of linkedStringIds.slice(0, 8)) {
    const text = linkedStrings[hexId];
    const role = roleMap[hexId];
    const roleLabel = role ? formatRole(role) : 'Text';
    const truncated = text.length > 120 ? text.slice(0, 117) + '...' : text;
    summaryParts.push(`${roleLabel}: "${truncated}"`);
  }

  const title = formatTitle(tuningName, tuningType, typeLabel);
  const summary = summaryParts.join('\n');
  const sourceKey = `${path.basename(filePath)}:${tuningId}`;

  return {
    sourceKey,
    pack,
    tuningType,
    tuningName,
    tuningClass,
    title,
    summary,
    linkedStringIds,
    linkedStrings,
  };
}

export function formatRole(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/^Display Name$/, 'Name')
    .replace(/^Buff Name$/, 'Name')
    .replace(/^Buff Description$/, 'Description')
    .replace(/^Trait Name$/, 'Name')
    .replace(/^Trait Description$/, 'Description');
}

export function formatTitle(
  tuningName: string,
  tuningType: string,
  typeLabel: string
): string {
  // Convert snake_case to title case
  const cleaned = tuningName
    .replace(/^(buff_|trait_|interaction_|career_|aspiration_|recipe_)/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return `${typeLabel}: ${cleaned}`;
}

// --- Directory walker ---

async function* walkXmlFiles(
  rootDir: string,
  packFilter: string | null
): AsyncGenerator<{ filePath: string; pack: string }> {
  const packDirs = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .filter((d) => !packFilter || d.name.toUpperCase() === packFilter.toUpperCase())
    .map((d) => d.name);

  for (const pack of packDirs) {
    const packPath = path.join(rootDir, pack);
    yield* walkDir(packPath, pack);
  }
}

async function* walkDir(
  dir: string,
  pack: string
): AsyncGenerator<{ filePath: string; pack: string }> {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkDir(fullPath, pack);
    } else if (entry.name.endsWith('.xml')) {
      yield { filePath: fullPath, pack };
    }
  }
}

// --- Database operations ---

function shouldMarkMissingTuningRows(options: ParseOptions): boolean {
  return !options.dryRun && options.limit === 0 && !options.packFilter;
}

export async function ensureTuningImportRun(
  importRunId: string,
  expectedCount: number,
  markMissing: boolean,
  options: ParseOptions
): Promise<void> {
  // Dynamic import to avoid requiring DB in dry-run mode
  const { db } = await import('../../db');
  const { sourceImportRuns } = await import('../../db/schema');
  const now = new Date();

  await db.insert(sourceImportRuns).values({
    id: importRunId,
    sourceKind: 'knowledge',
    mode: markMissing ? 'merge_mark_missing' : 'merge',
    scopeKey: 'knowledge:tuning',
    receivedCount: expectedCount,
    processedCount: expectedCount,
    summary: {
      sourceType: 'tuning',
      fullSnapshot: markMissing,
      packFilter: options.packFilter,
      limit: options.limit || null,
    },
    createdAt: now,
    updatedAt: now,
  });
}

export async function finalizeTuningImportRun(
  importRunId: string,
  upsertedCount: number,
  markMissing: boolean
): Promise<number> {
  const { db } = await import('../../db');
  const { gameKnowledgeBase, sourceImportRuns } = await import('../../db/schema');
  const { sql } = await import('drizzle-orm');

  if (!markMissing) {
    await db
      .update(sourceImportRuns)
      .set({
        insertedCount: upsertedCount,
        processedCount: upsertedCount,
        missingCount: 0,
        updatedAt: new Date(),
      })
      .where(sql`${sourceImportRuns.id} = ${importRunId}`);

    return 0;
  }

  const missingRows = await db
    .update(gameKnowledgeBase)
    .set({
      knowledgeLifecycle: 'missing',
      lastImportState: 'missing',
      missingSince: new Date(),
      updatedAt: new Date(),
    })
    .where(sql`
      ${gameKnowledgeBase.sourceType} = 'tuning'
      and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
      and ${gameKnowledgeBase.sourceKey} not like 'game-context:%'
      and ${gameKnowledgeBase.lastImportRunId} is distinct from ${importRunId}
    `)
    .returning({ id: gameKnowledgeBase.id });

  await db
    .update(sourceImportRuns)
    .set({
      insertedCount: upsertedCount,
      processedCount: upsertedCount,
      missingCount: missingRows.length,
      updatedAt: new Date(),
    })
    .where(sql`${sourceImportRuns.id} = ${importRunId}`);

  return missingRows.length;
}

export async function upsertBatch(records: TuningRecord[], importRunId: string): Promise<number> {
  // Dynamic import to avoid requiring DB in dry-run mode
  const { db } = await import('../../db');
  const { gameKnowledgeBase } = await import('../../db/schema');
  const { sql } = await import('drizzle-orm');

  let upsertedCount = 0;

  for (const record of records) {
    try {
      const contentHash = computeContentHash(
        JSON.stringify({
          pack: record.pack,
          tuningType: record.tuningType,
          tuningName: record.tuningName,
          tuningClass: record.tuningClass,
          title: record.title,
          summary: record.summary,
          linkedStringIds: record.linkedStringIds,
          linkedStrings: record.linkedStrings,
        })
      );
      await db
        .insert(gameKnowledgeBase)
        .values({
          sourceType: 'tuning',
          sourceKey: record.sourceKey,
          pack: record.pack,
          tuningType: record.tuningType,
          tuningName: record.tuningName,
          tuningClass: record.tuningClass,
          title: record.title,
          summary: record.summary,
          contentHash,
          linkedStringIds: record.linkedStringIds,
          linkedStrings: record.linkedStrings,
          chunkIndex: 0,
          totalChunks: 1,
          knowledgeLifecycle: 'active',
          lastImportRunId: importRunId,
          lastImportState: 'new',
          missingSince: null,
        })
        .onConflictDoUpdate({
          target: [gameKnowledgeBase.sourceKey, gameKnowledgeBase.chunkIndex],
          set: {
            pack: record.pack,
            tuningType: record.tuningType,
            tuningName: record.tuningName,
            tuningClass: record.tuningClass,
            title: record.title,
            summary: record.summary,
            contentHash,
            linkedStringIds: record.linkedStringIds,
            linkedStrings: record.linkedStrings,
            knowledgeLifecycle: 'active',
            lastImportRunId: importRunId,
            lastImportState: sql`case
              when ${gameKnowledgeBase.contentHash} is null then 'new'
              when ${gameKnowledgeBase.contentHash} is distinct from ${contentHash} then 'changed'
              else 'unchanged'
            end`,
            missingSince: null,
            embedding: sql`case
              when ${gameKnowledgeBase.contentHash} is distinct from ${contentHash} then null
              else ${gameKnowledgeBase.embedding}
            end`,
            embeddingModel: sql`case
              when ${gameKnowledgeBase.contentHash} is distinct from ${contentHash} then null
              else ${gameKnowledgeBase.embeddingModel}
            end`,
            updatedAt: new Date(),
          },
        });
      upsertedCount++;
    } catch (err) {
      console.error(`  [ERROR] Failed to upsert ${record.sourceKey}: ${err}`);
    }
  }

  return upsertedCount;
}

// --- Main ---

async function main() {
  const args = process.argv.slice(2);
  function getArg(flag: string): string | undefined {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
  }
  const options: ParseOptions = {
    dryRun: args.includes('--dry-run'),
    limit: parseInt(getArg('--limit') || '0', 10) || 0,
    packFilter: getArg('--pack') || null,
    xmlRoot: path.resolve(getArg('--root') || 'Sims4_XML/ALL XML'),
    stblPath: path.resolve(
      getArg('--stbl') || 'Sims4_XML/ALL XML/Reference - All Strings.txt'
    ),
  };

  console.log('=== Sims 4 Tuning XML ETL ===');
  console.log(`  Root: ${options.xmlRoot}`);
  console.log(`  STBL: ${options.stblPath}`);
  console.log(`  Pack filter: ${options.packFilter ?? 'ALL'}`);
  console.log(`  Limit: ${options.limit || 'unlimited'}`);
  console.log(`  Dry run: ${options.dryRun}`);
  console.log('');

  // 1. Build STBL index
  console.log('Loading STBL reference index...');
  const stblIndex = await buildStblIndex(options.stblPath);
  console.log(`  Loaded ${stblIndex.size} entries.`);
  console.log('');

  // 2. Walk and parse XML files
  let totalScanned = 0;
  let totalParsed = 0;
  let totalUpserted = 0;
  let batch: TuningRecord[] = [];
  const BATCH_SIZE = 100;
  const startTime = Date.now();
  const importRunId = randomUUID();
  const markMissing = shouldMarkMissingTuningRows(options);

  if (!options.dryRun) {
    await ensureTuningImportRun(importRunId, options.limit > 0 ? options.limit : 0, markMissing, options);
  }

  for await (const { filePath, pack } of walkXmlFiles(
    options.xmlRoot,
    options.packFilter
  )) {
    if (options.limit > 0 && totalScanned >= options.limit) break;
    totalScanned++;

    if (totalScanned % 5000 === 0) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(
        `  [progress] ${totalScanned} XML files scanned, ${totalParsed} with strings, ${elapsed}s`
      );
    }

    const record = parseTuningFile(filePath, pack, stblIndex);
    if (!record) continue;
    totalParsed++;

    if (options.dryRun) {
      if (totalParsed <= 5) {
        console.log(`--- ${record.sourceKey} ---`);
        console.log(record.summary);
        console.log(`  Linked strings: ${record.linkedStringIds.length}`);
        console.log('');
      }
    } else {
      batch.push(record);
      if (batch.length >= BATCH_SIZE) {
        const count = await upsertBatch(batch, importRunId);
        totalUpserted += count;
        batch = [];

        if (totalUpserted % 1000 === 0) {
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          console.log(
            `  [${totalUpserted}] upserted (${totalScanned} scanned, ${elapsed}s)`
          );
        }
      }
    }
  }

  // Flush remaining batch
  if (!options.dryRun && batch.length > 0) {
    totalUpserted += await upsertBatch(batch, importRunId);
  }

  let missingCount = 0;
  if (!options.dryRun) {
    missingCount = await finalizeTuningImportRun(importRunId, totalUpserted, markMissing);
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  console.log('=== Results ===');
  console.log(`  Scanned: ${totalScanned}`);
  console.log(`  With strings: ${totalParsed}`);
  if (!options.dryRun) {
    console.log(`  Upserted: ${totalUpserted}`);
    console.log(`  Marked missing: ${missingCount}`);
  }
  console.log(`  Duration: ${elapsed}s`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
