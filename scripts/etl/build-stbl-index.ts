/**
 * build-stbl-index.ts
 *
 * Pre-processes "Reference - All Strings.txt" into a Map<hexId, englishText>
 * for fast lookup by the tuning XML parser.
 *
 * Usage: imported as a module by parse-tuning-xmls.ts
 */
import * as fs from 'node:fs';
import * as readline from 'node:readline';

/**
 * Parses the STBL reference file and returns a map of hex ID → English text.
 * Format per line: `0xHEXID\tEnglish Text`
 */
export async function buildStblIndex(
  filePath: string
): Promise<Map<string, string>> {
  const index = new Map<string, string>();

  const stream = fs.createReadStream(filePath, { encoding: 'utf-8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Format: 0xHEXID\tEnglish Text
    const tabIndex = trimmed.indexOf('\t');
    if (tabIndex === -1) continue;

    const hexId = trimmed.slice(0, tabIndex).trim().toUpperCase();
    const englishText = trimmed.slice(tabIndex + 1).trim();

    if (hexId.startsWith('0X') && englishText.length > 0) {
      index.set(hexId, englishText);
    }
  }

  return index;
}

/** Normalize hex IDs for consistent lookup */
export function normalizeHexId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('0x') || trimmed.startsWith('0X')) {
    return '0X' + trimmed.slice(2).toUpperCase();
  }
  return '0X' + trimmed.toUpperCase();
}

// Direct execution for testing
if (require.main === module) {
  const filePath =
    process.argv[2] ||
    'Sims4_XML/ALL XML/Reference - All Strings.txt';

  buildStblIndex(filePath).then((index) => {
    console.log(`Loaded ${index.size} STBL string entries.`);
    // Print first 5 entries as sample
    let count = 0;
    for (const [id, text] of index) {
      if (count++ >= 5) break;
      console.log(`  ${id} → ${text.slice(0, 60)}${text.length > 60 ? '...' : ''}`);
    }
  });
}
