/**
 * parse-wiki-dump.ts
 *
 * SAX-based streaming parser for the 324 MB MediaWiki XML dump
 * from Sims Fandom Wiki. Processes the file without loading it
 * into memory, filtering for Sims 4 relevant namespace-0 articles.
 *
 * Features:
 * - SAX streaming: peak memory ~50 MB for a 324 MB file
 * - Namespace filtering: only ns=0 (main articles)
 * - Sims 4 relevance scoring: multi-signal heuristic
 * - Wikitext cleaning: strips templates, HTML, file links
 * - Semantic chunking: splits long articles at paragraph boundaries
 * - Batch upsert into game_knowledge_base
 *
 * Usage:
 *   npx tsx scripts/etl/parse-wiki-dump.ts [--dry-run] [--limit N]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import sax from 'sax';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();
dotenv.config({ path: '.env.local', override: true });

// --- Types ---

interface WikiPage {
  title: string;
  ns: number;
  text: string;
  categories: string[];
  sims4Score: number;
}

interface WikiChunk {
  sourceKey: string;
  title: string;
  summary: string;
  wikiCategories: string[];
  chunkIndex: number;
  totalChunks: number;
}

interface ParseOptions {
  dryRun: boolean;
  limit: number;
  dumpPath: string;
}

// --- Sims 4 relevance detection ---

/** Known Sims 4 worlds (used for title matching) */
const SIMS4_WORLDS = new Set([
  'willow creek', 'oasis springs', 'newcrest', 'windenburg', 'san myshuno',
  'forgotten hollow', 'brindleton bay', 'del sol valley', 'strangerville',
  'sulani', 'glimmerbrook', 'britechester', 'evergreen harbor', 'mt. komorebi',
  'henford-on-bagley', 'tartosa', 'moonwood mill', 'copperdale',
  'san sequoia', 'chestnut ridge', 'tomarang', 'batuu',
]);

/** Sims 4 expansion/game/stuff packs (for content matching) */
const SIMS4_PACK_KEYWORDS = [
  'get to work', 'get together', 'city living', 'cats & dogs',
  'seasons', 'get famous', 'island living', 'discover university',
  'eco lifestyle', 'snowy escape', 'cottage living', 'high school years',
  'growing together', 'horse ranch', 'for rent', 'lovestruck',
  'life & death', 'strangerville', 'realm of magic', 'journey to batuu',
  'parenthood', 'vampires', 'jungle adventure', 'spa day',
  'dine out', 'outdoor retreat', 'werewolves',
];

const SIMS4_TEMPLATE_REGEX = /\{\{(?:Sims\s*4|TS4|The\s+Sims\s+4)[^}]*\}\}/i;
const SIMS4_CATEGORY_REGEX = /\[\[Category:[^\]]*(?:Sims\s*4|TS4|The\s+Sims\s+4)[^\]]*\]\]/gi;
const SIMS123_ONLY_REGEX = /\{\{(?:Sims\s*[123]|TS[123]|The\s+Sims\s+[123])\}\}/i;

function scoreSims4Relevance(page: WikiPage): number {
  let score = 0;
  const titleLower = page.title.toLowerCase();
  const textLower = page.text.toLowerCase();

  // Title-based signals
  if (titleLower.includes('sims 4') || titleLower.includes('ts4')) score += 3;
  if (SIMS4_WORLDS.has(titleLower)) score += 4;
  for (const pack of SIMS4_PACK_KEYWORDS) {
    if (titleLower.includes(pack)) { score += 2; break; }
  }

  // Template signals
  if (SIMS4_TEMPLATE_REGEX.test(page.text)) score += 3;

  // Category signals
  const catMatches = page.text.match(SIMS4_CATEGORY_REGEX);
  if (catMatches && catMatches.length > 0) score += 3;

  // Content keyword signals
  if (textLower.includes('the sims 4')) score += 1;
  if (textLower.includes('simoleon') || textLower.includes('plumbob')) score += 1;
  if (textLower.includes('woohoo')) score += 1;

  // Pack mention signals
  let packMentions = 0;
  for (const pack of SIMS4_PACK_KEYWORDS) {
    if (textLower.includes(pack)) packMentions++;
  }
  if (packMentions >= 2) score += 2;

  // Negative signals — exclusively Sims 1/2/3 content
  if (score <= 1 && SIMS123_ONLY_REGEX.test(page.text)) score -= 5;

  return score;
}

// --- Wikitext cleaning ---

function extractCategories(wikitext: string): string[] {
  const categoryRegex = /\[\[Category:([^\]|]+)(?:\|[^\]]+)?\]\]/gi;
  const categories: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = categoryRegex.exec(wikitext)) !== null) {
    categories.push(match[1].trim());
  }
  return categories;
}

function cleanWikitext(raw: string): string {
  let text = raw;

  // Remove redirects
  if (/^#REDIRECT/i.test(text)) return '';

  // Remove nested templates (up to 3 levels deep)
  for (let i = 0; i < 3; i++) {
    text = text.replace(/\{\{[^{}]*\}\}/g, '');
  }

  // Remove remaining unmatched templates
  text = text.replace(/\{\{[^}]*\}\}/g, '');

  // Remove file/image links: [[File:...]] and [[Image:...]]
  text = text.replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, '');

  // Convert wiki links to plain text: [[Target|Display]] → Display, [[Target]] → Target
  text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');

  // Remove external links [http://... Display] → Display
  text = text.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/g, '$1');
  text = text.replace(/\[https?:\/\/[^\]]+\]/g, '');

  // Remove HTML tags
  text = text.replace(/<ref[^>]*>.*?<\/ref>/gis, '');
  text = text.replace(/<ref[^>]*\/>/gi, '');
  text = text.replace(/<\/?[^>]+>/g, '');

  // Remove infobox tables and wikitables
  text = text.replace(/\{\|[^}]*\|\}/gs, '');

  // Remove category/interwiki links at bottom
  text = text.replace(/\[\[Category:[^\]]*\]\]/gi, '');

  // Remove bold/italic wiki markup
  text = text.replace(/'{2,5}/g, '');

  // Remove section headers markup but keep text
  text = text.replace(/^={2,6}\s*(.+?)\s*={2,6}$/gm, '$1');

  // Collapse whitespace
  text = text.replace(/\n{3,}/g, '\n\n');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.trim();

  return text;
}

// --- Chunking ---

const MAX_CHUNK_CHARS = 2000;

function chunkText(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];

  const paragraphs = text.split(/\n\n+/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > MAX_CHUNK_CHARS && current.length > 0) {
      chunks.push(current.trim());
      current = para;
    } else {
      current += (current ? '\n\n' : '') + para;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks.length > 0 ? chunks : [text.slice(0, MAX_CHUNK_CHARS)];
}

// --- SAX streaming parser ---

function parseWikiDump(
  dumpPath: string,
  options: ParseOptions
): Promise<WikiChunk[]> {
  return new Promise((resolve, reject) => {
    const allChunks: WikiChunk[] = [];
    let pagesProcessed = 0;
    let pagesAccepted = 0;
    let pagesSkipped = 0;

    // Current page state
    let currentTag = '';
    let currentPage: Partial<WikiPage> = {};
    let textBuffer = '';
    let insidePage = false;
    let insideRevision = false;

    const saxStream = sax.createStream(false, {
      trim: false,
      normalize: false,
      lowercase: true,
    });

    saxStream.on('opentag', (node) => {
      currentTag = node.name;
      if (node.name === 'page') {
        insidePage = true;
        currentPage = { title: '', ns: -1, text: '', categories: [], sims4Score: 0 };
        textBuffer = '';
      }
      if (node.name === 'revision') {
        insideRevision = true;
      }
    });

    saxStream.on('text', (text) => {
      if (!insidePage) return;

      if (currentTag === 'title' && !insideRevision) {
        currentPage.title = (currentPage.title || '') + text;
      }
      if (currentTag === 'ns' && !insideRevision) {
        const ns = parseInt(text.trim(), 10);
        if (!isNaN(ns)) currentPage.ns = ns;
      }
      if (currentTag === 'text' && insideRevision) {
        textBuffer += text;
      }
    });

    saxStream.on('cdata', (cdata) => {
      if (insidePage && currentTag === 'text' && insideRevision) {
        textBuffer += cdata;
      }
    });

    saxStream.on('closetag', (tagName) => {
      if (tagName === 'revision') {
        insideRevision = false;
      }

      if (tagName === 'page') {
        insidePage = false;
        pagesProcessed++;

        // Only process namespace 0 (main articles)
        if (currentPage.ns !== 0) {
          pagesSkipped++;
          currentTag = '';
          return;
        }

        currentPage.text = textBuffer;
        currentPage.categories = extractCategories(textBuffer);

        // Score Sims 4 relevance
        currentPage.sims4Score = scoreSims4Relevance(currentPage as WikiPage);
        // User requested to index ALL wiki data including Sims 1/2/3 lore
        // if (score < 2) {
        //   pagesSkipped++;
        //   currentTag = '';
        //   return;
        // }

        // Clean wikitext
        const cleanedText = cleanWikitext(textBuffer);
        if (cleanedText.length < 50) {
          pagesSkipped++;
          currentTag = '';
          return;
        }

        pagesAccepted++;

        // Chunk if needed
        const textChunks = chunkText(cleanedText);
        for (let i = 0; i < textChunks.length; i++) {
          allChunks.push({
            sourceKey: `wiki:${currentPage.title}`,
            title: currentPage.title || 'Unknown',
            summary: textChunks[i],
            wikiCategories: currentPage.categories || [],
            chunkIndex: i,
            totalChunks: textChunks.length,
          });
        }

        if (pagesProcessed % 5000 === 0) {
          console.log(
            `  [progress] ${pagesProcessed} pages scanned, ${pagesAccepted} accepted, ${pagesSkipped} skipped`
          );
        }

        // Check limit
        if (options.limit > 0 && pagesAccepted >= options.limit) {
          stream.destroy();
          resolve(allChunks);
          return;
        }

        currentTag = '';
        return;
      }

      currentTag = '';
    });

    saxStream.on('error', (err) => {
      // SAX errors are recoverable for our use case
      console.warn(`  [SAX warning] ${err.message}`);
      const resumableStream = saxStream as unknown as { resume?: () => void };
      resumableStream.resume?.();
    });

    saxStream.on('end', () => {
      console.log(`  [done] ${pagesProcessed} pages total, ${pagesAccepted} accepted`);
      resolve(allChunks);
    });

    const stream = fs.createReadStream(dumpPath, { encoding: 'utf-8' });
    stream.on('error', reject);
    stream.pipe(saxStream);
  });
}

// --- Database operations ---

async function upsertWikiChunks(chunks: WikiChunk[]): Promise<number> {
  const { db } = await import('../../db');
  const { gameKnowledgeBase } = await import('../../db/schema');

  let upsertedCount = 0;
  const BATCH_SIZE = 100;

  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);

    for (const chunk of batch) {
      try {
        await db
          .insert(gameKnowledgeBase)
          .values({
            sourceType: 'wiki',
            sourceKey: chunk.sourceKey,
            title: chunk.title,
            summary: chunk.summary,
            wikiCategories: chunk.wikiCategories,
            chunkIndex: chunk.chunkIndex,
            totalChunks: chunk.totalChunks,
          })
          .onConflictDoUpdate({
            target: [gameKnowledgeBase.sourceKey, gameKnowledgeBase.chunkIndex],
            set: {
              title: chunk.title,
              summary: chunk.summary,
              wikiCategories: chunk.wikiCategories,
              totalChunks: chunk.totalChunks,
              embedding: (await import('drizzle-orm')).sql`null`,
              updatedAt: new Date(),
            },
          });
        upsertedCount++;
      } catch (err) {
        console.error(`  [ERROR] ${chunk.sourceKey}[${chunk.chunkIndex}]: ${err}`);
      }
    }

    if (i > 0 && i % 500 === 0) {
      console.log(`  [upsert] ${upsertedCount}/${chunks.length} chunks saved`);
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
    dumpPath: path.resolve(
      getArg('--dump') || 'Sims4_XML/sims_pages_current.xml'
    ),
  };

  console.log('=== Sims Wiki Lore ETL ===');
  console.log(`  Dump: ${options.dumpPath}`);
  console.log(`  Limit: ${options.limit || 'unlimited'}`);
  console.log(`  Dry run: ${options.dryRun}`);
  console.log('');

  // Verify file exists
  if (!fs.existsSync(options.dumpPath)) {
    console.error(`File not found: ${options.dumpPath}`);
    process.exit(1);
  }

  const fileSizeMB = (fs.statSync(options.dumpPath).size / 1024 / 1024).toFixed(1);
  console.log(`  File size: ${fileSizeMB} MB`);
  console.log('');

  console.log('Starting SAX streaming parse...');
  const startTime = Date.now();
  const chunks = await parseWikiDump(options.dumpPath, options);
  const parseTime = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`  Parsed in ${parseTime}s → ${chunks.length} chunks from accepted articles`);
  console.log('');

  if (options.dryRun) {
    console.log('=== Sample Chunks (first 5) ===');
    for (const chunk of chunks.slice(0, 5)) {
      console.log(`--- ${chunk.title} [${chunk.chunkIndex + 1}/${chunk.totalChunks}] ---`);
      console.log(`  Categories: ${chunk.wikiCategories.slice(0, 5).join(', ')}`);
      console.log(`  Summary: ${chunk.summary.slice(0, 200)}...`);
      console.log('');
    }
  } else {
    console.log('Upserting to database...');
    const upserted = await upsertWikiChunks(chunks);
    console.log(`  Upserted ${upserted} chunks.`);
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  console.log('=== Results ===');
  console.log(`  Total chunks: ${chunks.length}`);
  console.log(`  Duration: ${elapsed}s`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
