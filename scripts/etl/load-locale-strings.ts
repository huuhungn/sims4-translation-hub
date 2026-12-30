/**
 * load-locale-strings.ts
 *
 * Merges the other-language string files written by export_locale_strings.py into lot51_string_sources,
 * through the same source import path as dictionary uploads (merge mode: rows missing from the files stay).
 * English is skipped there; it comes from the hub's own source import.
 *
 * Usage: npx tsx scripts/etl/load-locale-strings.ts <dir with <Language>.jsonl files>
 */
import '../../lib/env-loader-config';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { printDbTarget } from '../../lib/env-loader';
import { DEFAULT_LOCALE_NAME, normalizeLocaleName } from '../../lib/sims-reference';

const CHUNK = 5000;

async function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: npx tsx scripts/etl/load-locale-strings.ts <dir>');
    process.exit(1);
  }
  const { ingestSourceDictionaryPayload } = await import('../../services/dictionary.service');
  printDbTarget(); // after the import: `@/db` may load `.env.local`
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort()) {
    const rows = readFileSync(path.join(dir, file), 'utf-8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    // A row without a language would default to English and overwrite the hub's own English source.
    if (rows.some((row) => !row.lang || normalizeLocaleName(row.lang) === DEFAULT_LOCALE_NAME)) throw new Error(`${file}: only non-English rows with a language are loaded here`);
    const importRunId = randomUUID();
    const totals = { inserted: 0, changed: 0, unchanged: 0, invalid: 0 };
    const totalChunks = Math.ceil(rows.length / CHUNK);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const result = await ingestSourceDictionaryPayload(rows.slice(i, i + CHUNK), {
        importRunId,
        mode: 'merge',
        chunkIndex: i / CHUNK + 1,
        totalChunks,
      });
      totals.inserted += result.sourceInsertedCount;
      totals.changed += result.changedCount;
      totals.unchanged += result.unchangedCount;
      totals.invalid += result.invalidCount;
    }
    console.log(`[load-locale-strings] ${file}: ${rows.length} rows ${JSON.stringify(totals)}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
