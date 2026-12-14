/**
 * Read-only RAG retrieval benchmark.
 *
 * Runs retrieveRagEvidence (persistTrace=false) over a deterministic sample of
 * translations and reports latency plus how many Ollama embedding calls were made.
 * It never writes to the database.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/qa/bench-rag-retrieval.ts --limit=40 --seed=bench1 \
 *     [--unload-embed] [--out=result.json] [--compare=previous.json]
 *
 * --unload-embed unloads the embedding model before each item, which is what
 * OLLAMA_UNLOAD_EMBED_BEFORE_CHAT=1 does between RAG and chat in the real worker.
 */
import { readFileSync, writeFileSync } from 'node:fs';

type Args = {
  limit: number;
  seed: string;
  unloadEmbed: boolean;
  out: string | null;
  compare: string | null;
};

type ItemResult = {
  translationId: number;
  latencyMs: number;
  embedCalls: number;
  timedOutSources: string[];
  selected: string[];
};

function parseArgs(argv: string[]): Args {
  const get = (name: string) => argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
  return {
    limit: Math.max(1, Number(get('limit') ?? 40)),
    seed: get('seed') ?? 'bench1',
    unloadEmbed: argv.includes('--unload-embed'),
    out: get('out') ?? null,
    compare: get('compare') ?? null,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

let embedCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (/\/api\/embed(dings)?$/.test(url)) embedCalls += 1;
  return originalFetch(input, init);
}) as typeof fetch;

async function unloadEmbeddingModel(baseUrl: string, model: string): Promise<void> {
  await originalFetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt: '', stream: false, keep_alive: 0 }),
  }).catch(() => undefined);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { sql } = await import('drizzle-orm');
  const { db } = await import('../../db');
  const { env } = await import('../../lib/env');
  const { retrieveRagEvidence } = await import('../../services/rag-retrieval.service');

  const rows = await db.execute(sql`
    select id, instance_id, project_id, file_id, source_scope_kind, source_scope_key,
           source_label, dlc_tag, category_tag, english_text
    from translations
    where length(trim(english_text)) > 0
    order by md5(id::text || ${args.seed})
    limit ${args.limit}
  `);
  const sample = (rows as unknown as { rows?: Record<string, unknown>[] }).rows ?? (rows as unknown as Record<string, unknown>[]);

  const items: ItemResult[] = [];
  const startedAt = Date.now();
  for (const row of sample) {
    if (args.unloadEmbed) await unloadEmbeddingModel(env.OLLAMA_BASE_URL, env.OLLAMA_EMBED_MODEL);
    const callsBefore = embedCalls;
    const itemStartedAt = Date.now();
    const result = await retrieveRagEvidence(
      {
        id: Number(row.id),
        instanceId: String(row.instance_id),
        projectId: (row.project_id as string | null) ?? null,
        fileId: (row.file_id as string | null) ?? null,
        sourceScopeKind: (row.source_scope_kind as never) ?? null,
        sourceScopeKey: (row.source_scope_key as string | null) ?? null,
        sourceLabel: (row.source_label as string | null) ?? null,
        dlcTag: (row.dlc_tag as string | null) ?? null,
        categoryTag: (row.category_tag as string | null) ?? null,
        englishText: String(row.english_text),
      },
      { action: 'bench', persistTrace: false }
    );
    items.push({
      translationId: Number(row.id),
      latencyMs: Date.now() - itemStartedAt,
      embedCalls: embedCalls - callsBefore,
      // @ts-expect-error refactor-baseline(W0-03): RagTimedOutSource has no source field (always undefined); switching to label would change the bench output.
      timedOutSources: result.timedOutSources.map((item) => item.source),
      selected: result.selectedEvidence.map((item) => `${item.kind}:${item.id}`),
    });
  }

  const latencies = items.map((item) => item.latencyMs).sort((a, b) => a - b);
  const summary = {
    items: items.length,
    unloadEmbed: args.unloadEmbed,
    totalMs: Date.now() - startedAt,
    meanMs: Math.round(latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    embedCalls: items.reduce((sum, item) => sum + item.embedCalls, 0),
    itemsWithEmbedCall: items.filter((item) => item.embedCalls > 0).length,
    itemsWithTimedOutSource: items.filter((item) => item.timedOutSources.length > 0).length,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (args.compare) {
    const previous = JSON.parse(readFileSync(args.compare, 'utf8')) as { items: ItemResult[] };
    const previousById = new Map(previous.items.map((item) => [item.translationId, item.selected.join('|')]));
    const previousTimedOut = new Set(previous.items.filter((item) => item.timedOutSources?.length).map((item) => item.translationId));
    const changed = items.filter((item) => previousById.has(item.translationId) && previousById.get(item.translationId) !== item.selected.join('|'));
    const changedWithoutTimeout = changed.filter((item) => item.timedOutSources.length === 0 && !previousTimedOut.has(item.translationId));
    console.log(
      `Selected evidence changed for ${changed.length}/${items.length} items ` +
        `(${changedWithoutTimeout.length} where no source timed out in either run).`
    );
    for (const item of changed.slice(0, 10)) console.log(`  translation ${item.translationId}`);
  }

  if (args.out) writeFileSync(args.out, JSON.stringify({ summary, items }, null, 2));
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
