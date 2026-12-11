/**
 * Replace game_string_contexts with the JSONL written by extract_tuning_context.py.
 * Run after each game update; the whole table is swapped in one transaction.
 *
 * Usage: npx tsx scripts/etl/load-string-contexts.ts <tuning-context.jsonl> <game version, e.g. 1.130.60.1030>
 */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { sql } from 'drizzle-orm';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { normalizeGameStringKey } from '../../lib/game-string-context';
import type { GameStringUse, NewGameStringContext } from '../../db/schema/gameStringContexts';

const BATCH = 2000;

interface ExtractedRecord {
  key: string;
  contexts: GameStringUse[];
  gender_slots?: number[];
  gender_locales?: string[];
}

async function main() {
  const [file, gameVersion] = process.argv.slice(2);
  if (!file || !gameVersion) {
    console.error('Usage: npx tsx scripts/etl/load-string-contexts.ts <tuning-context.jsonl> <game version>');
    process.exit(1);
  }

  const rows: NewGameStringContext[] = [];
  let lineNo = 0;
  for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    lineNo += 1;
    if (!line.trim()) continue;
    const rec = JSON.parse(line) as ExtractedRecord;
    const key = normalizeGameStringKey(rec.key);
    if (!key || !Array.isArray(rec.contexts)) throw new Error(`Bad record on line ${lineNo}`);
    rows.push({
      stringKey: key,
      contexts: rec.contexts,
      genderSlots: rec.gender_slots ?? [],
      genderLocales: rec.gender_locales ?? [],
      gameVersion,
    });
  }
  if (rows.length === 0) throw new Error('No records: refusing to empty the table');

  loadLocalEnvFile();
  const { db } = await import('../../db');
  const { gameStringContexts } = await import('../../db/schema');

  await db.transaction(async (tx) => {
    await tx.delete(gameStringContexts);
    for (let i = 0; i < rows.length; i += BATCH) {
      await tx.insert(gameStringContexts).values(rows.slice(i, i + BATCH));
    }
  });

  const [check] = (await db.execute(sql`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE cardinality(gender_slots) > 0)::int AS gendered,
           (SELECT count(DISTINCT t.instance_id)::int FROM translations t
              JOIN game_string_contexts g ON g.string_key = t.instance_id) AS matched_translations
    FROM game_string_contexts
  `)) as unknown as Array<{ total: number; gendered: number; matched_translations: number }>;
  console.log(`[load-string-contexts] game ${gameVersion}: ${JSON.stringify(check)}`);
  process.exit(0);
}

main().catch((error) => {
  console.error('[load-string-contexts] failed:', error);
  process.exit(1);
});
