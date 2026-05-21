import { desc, sql } from 'drizzle-orm';
import { db } from '../db';
import { translations } from '../db/schema';
import { embedTextWithOllama } from '../services/context.service';
import { searchGameKnowledge } from '../services/game-knowledge.service';

type Options = {
  limit: number;
  minLength: number;
  maxLength: number;
  matchLimit: number;
  embedTimeoutMs: number;
};

function parseArgs(argv: string[]): Options {
  const options: Options = {
    limit: 20,
    minLength: 60,
    maxLength: 1200,
    matchLimit: 6,
    embedTimeoutMs: 30000,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--limit') {
      options.limit = Number(argv[++i] ?? options.limit);
    } else if (arg.startsWith('--limit=')) {
      options.limit = Number(arg.slice('--limit='.length));
    } else if (arg === '--min-length') {
      options.minLength = Number(argv[++i] ?? options.minLength);
    } else if (arg.startsWith('--min-length=')) {
      options.minLength = Number(arg.slice('--min-length='.length));
    } else if (arg === '--max-length') {
      options.maxLength = Number(argv[++i] ?? options.maxLength);
    } else if (arg.startsWith('--max-length=')) {
      options.maxLength = Number(arg.slice('--max-length='.length));
    } else if (arg === '--match-limit') {
      options.matchLimit = Number(argv[++i] ?? options.matchLimit);
    } else if (arg.startsWith('--match-limit=')) {
      options.matchLimit = Number(arg.slice('--match-limit='.length));
    } else if (arg === '--embed-timeout-ms') {
      options.embedTimeoutMs = Number(argv[++i] ?? options.embedTimeoutMs);
    } else if (arg.startsWith('--embed-timeout-ms=')) {
      options.embedTimeoutMs = Number(arg.slice('--embed-timeout-ms='.length));
    }
  }

  for (const [key, value] of Object.entries(options)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${key} must be a positive number.`);
    }
  }

  return options;
}

function hasLowValueChunkText(value: string): boolean {
  return /(?:^|\n)\s*(?:references|external links|gallery)\s*(?:\n|$)/i.test(value)
    || /\.(?:png|jpe?g|gif|webp|svg)\b/i.test(value)
    || /\b(?:Category:|File:|Image:)\b/i.test(value);
}

function getWikiEvidenceLabel(input: {
  sourceConfidence?: string | null;
  canonicalSourceLabel?: string | null;
}): string {
  if (input.sourceConfidence === 'fanon_reference' || input.canonicalSourceLabel === 'sims_fandom_api_fanon') {
    return 'reference/fanon';
  }
  if (input.sourceConfidence === 'api_current') return 'canonical/main-api';
  if (input.sourceConfidence === 'dump_fallback') return 'fallback/local-dump';
  if (input.sourceConfidence === 'api_missing_preserved') return 'stale/api-missing-preserved';
  return `unknown/${input.sourceConfidence ?? 'unknown'}`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rows = await db
    .select({
      id: translations.id,
      instanceId: translations.instanceId,
      dlcTag: translations.dlcTag,
      englishText: translations.englishText,
    })
    .from(translations)
    .where(sql`length(${translations.englishText}) between ${options.minLength} and ${options.maxLength}`)
    .orderBy(desc(translations.updatedAt))
    .limit(options.limit);

  console.log('=== RAG Knowledge Quality Audit ===');
  console.log(`Rows sampled: ${rows.length}`);
  console.log(`Length range: ${options.minLength}-${options.maxLength}`);
  console.log('');
  const sourceCounters = new Map<string, number>();
  const issueCounters = new Map<string, number>();

  for (const row of rows) {
    console.log(`Translation #${row.id} ${row.instanceId} ${row.dlcTag ?? ''}`.trim());
    console.log(`Source: ${row.englishText.slice(0, 180)}${row.englishText.length > 180 ? '...' : ''}`);
    try {
      const embedding = await embedTextWithOllama(row.englishText, options.embedTimeoutMs);
      const matches = await searchGameKnowledge({
        queryEmbedding: embedding,
        packBoost: row.dlcTag,
        limit: options.matchLimit,
      });
      if (matches.length === 0) {
        console.log('  No RAG knowledge matches returned.');
        console.log('');
        continue;
      }
      for (const match of matches) {
        const evidenceLabel = match.sourceType === 'wiki'
          ? getWikiEvidenceLabel({
              sourceConfidence: match.sourceConfidence,
              canonicalSourceLabel: match.canonicalSourceLabel,
            })
          : 'tuning';
        const flags = [
          match.sourceType === 'wiki' && match.sourceConfidence !== 'api_current' ? `confidence=${match.sourceConfidence ?? 'unknown'}` : '',
          match.sourceType === 'wiki' && !match.sourceUrl ? 'missing_source_url' : '',
          match.sourceType === 'wiki' && match.contextKind === 'unknown' ? 'unknown_context_kind' : '',
          hasLowValueChunkText(match.summary) ? 'low_value_chunk_text' : '',
        ].filter(Boolean);
        sourceCounters.set(evidenceLabel, (sourceCounters.get(evidenceLabel) ?? 0) + 1);
        for (const flag of flags) {
          issueCounters.set(flag, (issueCounters.get(flag) ?? 0) + 1);
        }
        const type = match.sourceType === 'wiki'
          ? `wiki:${match.contextKind ?? 'unknown'}:${evidenceLabel}:${match.sourceConfidence ?? 'unknown'}`
          : `tuning:${match.tuningType ?? 'unknown'}`;
        console.log(
          `  - ${type} | ${match.title} | score ${(1 - match.distance).toFixed(3)}${flags.length ? ` | flags ${flags.join(',')}` : ''}`
        );
      }
    } catch (error) {
      console.log(`  Audit failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.log('');
  }
  console.log('=== Source utilization summary ===');
  for (const [label, count] of [...sourceCounters.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${label}: ${count}`);
  }
  console.log('=== Top issues ===');
  if (issueCounters.size === 0) {
    console.log('  none');
  } else {
    for (const [label, count] of [...issueCounters.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${label}: ${count}`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
