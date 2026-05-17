/**
 * parse-wiki-dump.ts
 *
 * SAX-based streaming parser for the local Sims Fandom MediaWiki XML dump.
 * Full dump imports are treated as explicit full snapshots and may mark older
 * wiki chunks missing. API delta imports use sync-sims-fandom-api.ts instead.
 *
 * Usage:
 *   npx tsx scripts/etl/parse-wiki-dump.ts --dump "Sims4_XML/ALL XML/sims_pages_current.xml" [--dry-run] [--limit N]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import sax from 'sax';
import dotenv from 'dotenv';
import {
  buildWikiChunksFromPage,
  extractCategories,
  type WikiChunk,
} from './wiki-knowledge-utils';
import { upsertWikiChunks } from './wiki-knowledge-utils';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

interface DumpPageState {
  title: string;
  nsText: string;
  pageIdText: string;
  revisionIdText: string;
  revisionTimestamp: string;
  revisionSha1: string;
  text: string;
}

interface ParseOptions {
  dryRun: boolean;
  limit: number;
  dumpPath: string;
}

function parseOptionalInt(value: string): number | null {
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function createEmptyPage(): DumpPageState {
  return {
    title: '',
    nsText: '',
    pageIdText: '',
    revisionIdText: '',
    revisionTimestamp: '',
    revisionSha1: '',
    text: '',
  };
}

function countChunksByContextKind(chunks: WikiChunk[]): Record<string, number> {
  return chunks.reduce<Record<string, number>>((counts, chunk) => {
    counts[chunk.contextKind] = (counts[chunk.contextKind] ?? 0) + 1;
    return counts;
  }, {});
}

function getRevisionRange(chunks: WikiChunk[]): { maxRevisionTimestamp: string | null; maxRevisionId: number | null } {
  let maxRevisionTimestamp: string | null = null;
  let maxRevisionId: number | null = null;

  for (const chunk of chunks) {
    if (
      chunk.wikiRevisionTimestamp &&
      (!maxRevisionTimestamp || Date.parse(chunk.wikiRevisionTimestamp) > Date.parse(maxRevisionTimestamp))
    ) {
      maxRevisionTimestamp = chunk.wikiRevisionTimestamp;
    }
    if (typeof chunk.wikiRevisionId === 'number' && (maxRevisionId === null || chunk.wikiRevisionId > maxRevisionId)) {
      maxRevisionId = chunk.wikiRevisionId;
    }
  }

  return { maxRevisionTimestamp, maxRevisionId };
}

function sampleImportedChunks(chunks: WikiChunk[], limit = 10) {
  return chunks.slice(0, limit).map((chunk) => ({
    title: chunk.title,
    sourceKey: chunk.sourceKey,
    chunkIndex: chunk.chunkIndex,
    totalChunks: chunk.totalChunks,
    sourceUrl: chunk.sourceUrl,
    revisionId: chunk.wikiRevisionId,
    revisionTimestamp: chunk.wikiRevisionTimestamp,
    contextKind: chunk.contextKind,
    lifecycleState: 'active',
    summaryPreview: chunk.summary.slice(0, 260),
  }));
}

export function parseWikiDump(dumpPath: string, options: ParseOptions): Promise<WikiChunk[]> {
  return new Promise((resolve, reject) => {
    const allChunks: WikiChunk[] = [];
    let pagesProcessed = 0;
    let pagesAccepted = 0;
    let pagesSkipped = 0;
    let resolvedEarly = false;

    let currentTag = '';
    let currentPage: DumpPageState = createEmptyPage();
    let insidePage = false;
    let insideRevision = false;
    let insideContributor = false;

    const saxStream = sax.createStream(false, {
      trim: false,
      normalize: false,
      lowercase: true,
    });
    const stream = fs.createReadStream(dumpPath, { encoding: 'utf-8' });

    function finishEarly() {
      if (resolvedEarly) return;
      resolvedEarly = true;
      stream.destroy();
      resolve(allChunks);
    }

    function appendText(text: string) {
      if (!insidePage) return;

      if (currentTag === 'title' && !insideRevision) {
        currentPage.title += text;
      } else if (currentTag === 'ns' && !insideRevision) {
        currentPage.nsText += text;
      } else if (currentTag === 'id' && insideRevision && !insideContributor) {
        currentPage.revisionIdText += text;
      } else if (currentTag === 'id' && !insideRevision) {
        currentPage.pageIdText += text;
      } else if (currentTag === 'timestamp' && insideRevision) {
        currentPage.revisionTimestamp += text;
      } else if (currentTag === 'sha1' && insideRevision) {
        currentPage.revisionSha1 += text;
      } else if (currentTag === 'text' && insideRevision) {
        currentPage.text += text;
      }
    }

    saxStream.on('opentag', (node) => {
      currentTag = node.name;
      if (node.name === 'page') {
        insidePage = true;
        currentPage = createEmptyPage();
      } else if (node.name === 'revision') {
        insideRevision = true;
      } else if (node.name === 'contributor') {
        insideContributor = true;
      }
    });

    saxStream.on('text', appendText);
    saxStream.on('cdata', appendText);

    saxStream.on('closetag', (tagName) => {
      if (tagName === 'revision') {
        insideRevision = false;
      } else if (tagName === 'contributor') {
        insideContributor = false;
      }

      if (tagName !== 'page') {
        currentTag = '';
        return;
      }

      insidePage = false;
      pagesProcessed++;

      const ns = parseOptionalInt(currentPage.nsText) ?? -1;
      const pageId = parseOptionalInt(currentPage.pageIdText);
      const revisionId = parseOptionalInt(currentPage.revisionIdText);
      const chunks = buildWikiChunksFromPage({
        title: currentPage.title,
        ns,
        text: currentPage.text,
        categories: extractCategories(currentPage.text),
        metadata: {
          pageId,
          revisionId,
          revisionTimestamp: currentPage.revisionTimestamp.trim() || null,
          revisionSha1: currentPage.revisionSha1.trim() || null,
        },
      });

      if (chunks.length > 0) {
        pagesAccepted++;
        allChunks.push(...chunks);
      } else {
        pagesSkipped++;
      }

      if (pagesProcessed % 5000 === 0) {
        console.log(
          `  [progress] ${pagesProcessed} pages scanned, ${pagesAccepted} accepted, ${pagesSkipped} skipped`
        );
      }

      if (options.limit > 0 && pagesAccepted >= options.limit) {
        finishEarly();
        return;
      }

      currentTag = '';
    });

    saxStream.on('error', (err) => {
      console.warn(`  [SAX warning] ${err.message}`);
      const resumableStream = saxStream as unknown as { resume?: () => void };
      resumableStream.resume?.();
    });

    saxStream.on('end', () => {
      if (resolvedEarly) return;
      console.log(`  [done] ${pagesProcessed} pages total, ${pagesAccepted} accepted`);
      resolve(allChunks);
    });

    stream.on('error', reject);
    stream.pipe(saxStream);
  });
}

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

export async function main() {
  const args = process.argv.slice(2);
  const options: ParseOptions = {
    dryRun: args.includes('--dry-run'),
    limit: Number.parseInt(getArg(args, '--limit') || '0', 10) || 0,
    dumpPath: path.resolve(getArg(args, '--dump') || 'Sims4_XML/ALL XML/sims_pages_current.xml'),
  };

  console.log('=== Sims Wiki Lore Dump ETL ===');
  console.log(`  Dump: ${options.dumpPath}`);
  console.log(`  Mode: full_snapshot`);
  console.log(`  Limit: ${options.limit || 'unlimited'}`);
  console.log(`  Dry run: ${options.dryRun}`);
  console.log('');

  if (!fs.existsSync(options.dumpPath)) {
    console.error(`File not found: ${options.dumpPath}`);
    process.exit(1);
  }

  const fileStat = fs.statSync(options.dumpPath);
  const fileSizeMB = (fileStat.size / 1024 / 1024).toFixed(1);
  console.log(`  File size: ${fileSizeMB} MB`);
  console.log('');

  console.log('Starting SAX streaming parse...');
  const startTime = Date.now();
  const chunks = await parseWikiDump(options.dumpPath, options);
  const parseTime = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`  Parsed in ${parseTime}s -> ${chunks.length} chunks from accepted articles`);
  console.log('');

  if (options.dryRun) {
    console.log('=== Sample Chunks (first 5) ===');
    for (const chunk of chunks.slice(0, 5)) {
      console.log(`--- ${chunk.title} [${chunk.chunkIndex + 1}/${chunk.totalChunks}] ---`);
      console.log(`  Categories: ${chunk.wikiCategories.slice(0, 5).join(', ')}`);
      console.log(`  Source URL: ${chunk.sourceUrl ?? '(none)'}`);
      console.log(`  Revision: ${chunk.wikiRevisionId ?? '(unknown)'}`);
      console.log(`  Summary: ${chunk.summary.slice(0, 200)}...`);
      console.log('');
    }
  } else {
    console.log('Upserting to database...');
    const result = await upsertWikiChunks(chunks, {
      mode: 'full_snapshot',
      sourceLabel: 'local_xml_dump',
      summary: {
        dumpPath: options.dumpPath,
        dumpTimestamp: fileStat.mtime.toISOString(),
        coverageStatus: 'complete',
        pageCount: new Set(chunks.map((chunk) => chunk.sourceKey)).size,
        chunkCount: chunks.length,
        contextKindCounts: countChunksByContextKind(chunks),
        ...getRevisionRange(chunks),
        sampleImportedPages: sampleImportedChunks(chunks),
      },
    });
    console.log(
      `  Upserted ${result.insertedCount + result.changedCount + result.unchangedCount} chunks; marked ${result.missingCount} missing.`
    );
    console.log(
      `  Preserved ${result.preservedNewerCount} newer existing chunks; skipped ${result.skippedOlderCount} older local chunks.`
    );
    console.log(
      `  Embeddings preserved ${result.embeddingsPreservedCount}; reset ${result.embeddingsResetCount}; pending ${result.pendingEmbeddingCount}.`
    );
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  console.log('=== Results ===');
  console.log(`  Total chunks: ${chunks.length}`);
  console.log(`  Duration: ${elapsed}s`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
