/**
 * sync-sims-fandom-api.ts
 *
 * MediaWiki API sync for The Sims Wiki on Fandom.
 *
 * Delta mode is the safe default: it merges changed pages and never marks rows
 * missing. Full mode is an explicit full snapshot and may mark older wiki rows
 * missing after a successful crawl.
 *
 * Usage:
 *   npx tsx scripts/etl/sync-sims-fandom-api.ts --since 2026-04-20T00:57:05Z --dry-run --limit 20
 *   npx tsx scripts/etl/sync-sims-fandom-api.ts --mode full --limit 500
 */
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import dotenv from 'dotenv';
import { sql } from 'drizzle-orm';
import {
  buildWikiChunksFromPage,
  DEFAULT_WIKI_DELTA_SINCE,
  SIMS_FANDOM_API_URL,
  type WikiChunk,
  type WikiPageInput,
} from './wiki-knowledge-utils';
import { upsertWikiChunks } from './wiki-knowledge-utils';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

type ApiMode = 'delta' | 'full';
type WikiNamespaceScope = 'main' | 'fanon';

interface SyncOptions {
  mode: ApiMode;
  since: string;
  limit: number;
  dryRun: boolean;
  namespaceScope: WikiNamespaceScope;
  namespaceId: number;
  sourceLabel: string;
}

export interface MediaWikiSiteInfo {
  siteName: string | null;
  wikiId: string | null;
  server: string | null;
  baseUrl: string | null;
  articlePath: string | null;
  statistics: {
    pages: number | null;
    articles: number | null;
    edits: number | null;
    images: number | null;
    users: number | null;
    activeUsers: number | null;
    jobs: number | null;
  };
}

export interface RecentChangePageRef {
  title: string;
  pageId: number | null;
  revisionId: number | null;
  timestamp: string | null;
}

interface MediaWikiFetchOptions {
  throttleMs?: number;
  fetcher?: typeof fetch;
}

type QueryParams = Record<string, string | number | undefined>;

interface RecentChangePageResult {
  pages: RecentChangePageRef[];
  continuationExhausted: boolean;
  limitApplied: boolean;
}

interface FullPageResult {
  pages: WikiPageInput[];
  continuationExhausted: boolean;
  limitApplied: boolean;
}

interface RevisionRange {
  minRevisionTimestamp: string | null;
  maxRevisionTimestamp: string | null;
  maxRevisionId: number | null;
}

const USER_AGENT = 'sims4-translation-hub/0.3.0 (local knowledge sync)';
const DEFAULT_THROTTLE_MS = 250;
const PROGRESS_LOG_INTERVAL_MS = 5_000;
const MAIN_NAMESPACE_ID = 0;
const FANON_NAMESPACE_ID = 112;
const DEFAULT_MAIN_SOURCE_LABEL = 'sims_fandom_api';
const DEFAULT_FANON_SOURCE_LABEL = 'sims_fandom_api_fanon';

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

function parseMode(value: string | undefined): ApiMode {
  if (value === 'full') return 'full';
  return 'delta';
}

function parseNamespaceScope(value: string | undefined): WikiNamespaceScope {
  return value === 'fanon' ? 'fanon' : 'main';
}

function getDefaultNamespaceForScope(scope: WikiNamespaceScope): number {
  return scope === 'fanon' ? FANON_NAMESPACE_ID : MAIN_NAMESPACE_ID;
}

function getDefaultSourceLabelForScope(scope: WikiNamespaceScope): string {
  return scope === 'fanon' ? DEFAULT_FANON_SOURCE_LABEL : DEFAULT_MAIN_SOURCE_LABEL;
}

function normalizeNamespaceId(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) ? parsed : fallback;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function continuationFromPayload(payload: unknown): Record<string, string> | null {
  const root = asObject(payload);
  const continuation = asObject(root?.continue);
  if (!continuation) return null;

  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(continuation)) {
    if (typeof value === 'string') result[key] = value;
  }
  return Object.keys(result).length > 0 ? result : null;
}

export function parseSiteInfoResponse(payload: unknown): MediaWikiSiteInfo {
  const root = asObject(payload);
  const query = asObject(root?.query);
  const general = asObject(query?.general);
  const statistics = asObject(query?.statistics);

  return {
    siteName: asString(general?.sitename),
    wikiId: asString(general?.wikiid),
    server: asString(general?.server),
    baseUrl: asString(general?.base),
    articlePath: asString(general?.articlepath),
    statistics: {
      pages: asNumber(statistics?.pages),
      articles: asNumber(statistics?.articles),
      edits: asNumber(statistics?.edits),
      images: asNumber(statistics?.images),
      users: asNumber(statistics?.users),
      activeUsers: asNumber(statistics?.activeusers),
      jobs: asNumber(statistics?.jobs),
    },
  };
}

export function parseRecentChangesResponse(payload: unknown, options: { allowedNamespace?: number } = {}): {
  pages: RecentChangePageRef[];
  continuation: Record<string, string> | null;
} {
  const allowedNamespace = options.allowedNamespace ?? MAIN_NAMESPACE_ID;
  const root = asObject(payload);
  const query = asObject(root?.query);
  const recentChanges = asArray(query?.recentchanges);
  const seen = new Map<string, RecentChangePageRef>();

  for (const item of recentChanges) {
    const change = asObject(item);
    if (!change) continue;

    const ns = asNumber(change.ns);
    const title = asString(change.title);
    if (ns !== allowedNamespace || !title) continue;

    const pageId = asNumber(change.pageid);
    const revisionId = asNumber(change.revid);
    const timestamp = asString(change.timestamp);
    const key = pageId ? `id:${pageId}` : `title:${title}`;

    if (!seen.has(key)) {
      seen.set(key, { title, pageId, revisionId, timestamp });
    }
  }

  return {
    pages: [...seen.values()],
    continuation: continuationFromPayload(payload),
  };
}

function revisionText(revision: Record<string, unknown> | null): string | null {
  if (!revision) return null;

  const directContent = asString(revision.content) ?? asString(revision['*']);
  if (directContent !== null) return directContent;

  const slots = asObject(revision.slots);
  const mainSlot = asObject(slots?.main);
  return asString(mainSlot?.content) ?? asString(mainSlot?.['*']);
}

export function parsePagesFromRevisionsResponse(payload: unknown, options: { allowedNamespace?: number } = {}): {
  pages: WikiPageInput[];
  continuation: Record<string, string> | null;
} {
  const allowedNamespace = options.allowedNamespace ?? MAIN_NAMESPACE_ID;
  const root = asObject(payload);
  const query = asObject(root?.query);
  const rawPages = asArray(query?.pages);
  const pages: WikiPageInput[] = [];

  for (const rawPage of rawPages) {
    const page = asObject(rawPage);
    if (!page) continue;

    if (page.missing || page.invalid || page.redirect) continue;

    const ns = asNumber(page.ns);
    const title = asString(page.title);
    if (ns !== allowedNamespace || !title) continue;

    const revisions = asArray(page.revisions);
    const revision = asObject(revisions[0]);
    const text = revisionText(revision);
    if (!text) continue;

    const pageId = asNumber(page.pageid);
    const revisionId = asNumber(revision?.revid);
    const revisionTimestamp = asString(revision?.timestamp);
    const revisionSha1 = asString(revision?.sha1);

    pages.push({
      title,
      ns,
      text,
      metadata: {
        pageId,
        revisionId,
        revisionTimestamp,
        revisionSha1,
      },
    });
  }

  return {
    pages,
    continuation: continuationFromPayload(payload),
  };
}

async function fetchMediaWikiJson(
  params: QueryParams,
  options: MediaWikiFetchOptions = {}
): Promise<unknown> {
  const fetcher = options.fetcher ?? fetch;
  const url = new URL(SIMS_FANDOM_API_URL);

  const normalizedParams: QueryParams = {
    format: 'json',
    formatversion: '2',
    origin: '*',
    ...params,
  };

  for (const [key, value] of Object.entries(normalizedParams)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const response = await fetcher(url.toString(), {
    headers: {
      'User-Agent': USER_AGENT,
    },
  });

  if (!response.ok) {
    throw new Error(`MediaWiki API HTTP ${response.status}: ${await response.text()}`);
  }

  const payload = (await response.json()) as unknown;
  const root = asObject(payload);
  const error = asObject(root?.error);
  if (error) {
    throw new Error(`MediaWiki API error ${asString(error.code) ?? 'unknown'}: ${asString(error.info) ?? 'unknown'}`);
  }

  if (options.throttleMs && options.throttleMs > 0) {
    await delay(options.throttleMs);
  }

  return payload;
}

async function fetchSiteInfo(): Promise<MediaWikiSiteInfo> {
  const payload = await fetchMediaWikiJson(
    {
      action: 'query',
      meta: 'siteinfo',
      siprop: 'statistics|general',
    },
    { throttleMs: DEFAULT_THROTTLE_MS }
  );
  return parseSiteInfoResponse(payload);
}

async function listRecentChangedPages(options: SyncOptions): Promise<RecentChangePageResult> {
  const seen = new Map<string, RecentChangePageRef>();
  let lastProgressLogAt = 0;
  let continuationExhausted = false;
  let limitApplied = false;
  let params: QueryParams = {
    action: 'query',
    list: 'recentchanges',
    rcnamespace: options.namespaceId,
    rctype: 'edit|new',
    rcshow: '!bot',
    rcprop: 'title|ids|timestamp|flags',
    rclimit: 500,
    rcend: options.since,
  };

  for (;;) {
    const payload = await fetchMediaWikiJson(params, { throttleMs: DEFAULT_THROTTLE_MS });
    const parsed = parseRecentChangesResponse(payload, { allowedNamespace: options.namespaceId });

    for (const page of parsed.pages) {
      const key = page.pageId ? `id:${page.pageId}` : `title:${page.title}`;
      if (!seen.has(key)) seen.set(key, page);
      if (options.limit > 0 && seen.size >= options.limit) break;
    }

    if (Date.now() - lastProgressLogAt >= PROGRESS_LOG_INTERVAL_MS) {
      lastProgressLogAt = Date.now();
      console.log(`  [progress] ${seen.size} recent change page reference(s) found`);
    }

    limitApplied = options.limit > 0 && seen.size >= options.limit;
    if (limitApplied || !parsed.continuation) {
      continuationExhausted = !parsed.continuation;
      break;
    }

    params = { ...params, ...parsed.continuation };
  }

  return {
    pages: [...seen.values()].slice(0, options.limit || undefined),
    continuationExhausted,
    limitApplied,
  };
}

function chunkArray<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size));
  }
  return chunks;
}

async function fetchPagesByRefs(refs: RecentChangePageRef[], options: SyncOptions): Promise<WikiPageInput[]> {
  const byId = refs.filter((ref) => ref.pageId).map((ref) => String(ref.pageId));
  const byTitle = refs.filter((ref) => !ref.pageId).map((ref) => ref.title);
  const pages: WikiPageInput[] = [];
  const totalRefs = refs.length;
  let lastProgressLogAt = 0;

  function logRevisionProgress() {
    if (Date.now() - lastProgressLogAt < PROGRESS_LOG_INTERVAL_MS && pages.length < totalRefs) return;
    lastProgressLogAt = Date.now();
    console.log(`  [progress] ${pages.length}/${totalRefs} API revision page(s) fetched`);
  }

  for (const batch of chunkArray(byId, 50)) {
    const payload = await fetchMediaWikiJson(
      {
        action: 'query',
        prop: 'revisions',
        pageids: batch.join('|'),
        rvprop: 'ids|timestamp|content|sha1',
        rvslots: 'main',
      },
      { throttleMs: DEFAULT_THROTTLE_MS }
    );
    pages.push(...parsePagesFromRevisionsResponse(payload, { allowedNamespace: options.namespaceId }).pages);
    logRevisionProgress();
  }

  for (const batch of chunkArray(byTitle, 50)) {
    const payload = await fetchMediaWikiJson(
      {
        action: 'query',
        prop: 'revisions',
        titles: batch.join('|'),
        rvprop: 'ids|timestamp|content|sha1',
        rvslots: 'main',
      },
      { throttleMs: DEFAULT_THROTTLE_MS }
    );
    pages.push(...parsePagesFromRevisionsResponse(payload, { allowedNamespace: options.namespaceId }).pages);
    logRevisionProgress();
  }

  return pages;
}

async function fetchFullPages(options: SyncOptions): Promise<FullPageResult> {
  const pages: WikiPageInput[] = [];
  let lastProgressLogAt = 0;
  let continuationExhausted = false;
  let limitApplied = false;
  let params: QueryParams = {
    action: 'query',
    generator: 'allpages',
    gapnamespace: options.namespaceId,
    gapfilterredir: 'nonredirects',
    gaplimit: 50,
    prop: 'revisions',
    rvprop: 'ids|timestamp|content|sha1',
    rvslots: 'main',
  };

  for (;;) {
    const payload = await fetchMediaWikiJson(params, { throttleMs: DEFAULT_THROTTLE_MS });
    const parsed = parsePagesFromRevisionsResponse(payload, { allowedNamespace: options.namespaceId });
    pages.push(...parsed.pages);

    if (Date.now() - lastProgressLogAt >= PROGRESS_LOG_INTERVAL_MS) {
      lastProgressLogAt = Date.now();
      console.log(`  [progress] ${pages.length} API full page(s) fetched`);
    }

    limitApplied = options.limit > 0 && pages.length >= options.limit;
    if (limitApplied || !parsed.continuation) {
      continuationExhausted = !parsed.continuation;
      break;
    }

    params = { ...params, ...parsed.continuation };
  }

  return {
    pages: pages.slice(0, options.limit || undefined),
    continuationExhausted,
    limitApplied,
  };
}

async function getDefaultDeltaSince(sourceLabel = DEFAULT_MAIN_SOURCE_LABEL): Promise<string> {
  try {
    const { db } = await import('../../db');
    const { sourceImportRuns } = await import('../../db/schema');

    const rows = await db
      .select({
        summary: sourceImportRuns.summary,
        createdAt: sourceImportRuns.createdAt,
        updatedAt: sourceImportRuns.updatedAt,
      })
      .from(sourceImportRuns)
      .where(sql`${sourceImportRuns.sourceKind} = 'knowledge'
        and ${sourceImportRuns.scopeKey} = 'knowledge:wiki'
        and ${sourceImportRuns.summary}->>'sourceLabel' = ${sourceLabel}`)
      .orderBy(sql`${sourceImportRuns.updatedAt} desc`)
      .limit(20);

    for (const row of rows) {
      const summary = asObject(row.summary);
      const candidate =
        asString(summary?.dumpTimestamp) ??
        asString(summary?.importedAt) ??
        row.updatedAt?.toISOString() ??
        row.createdAt?.toISOString();
      if (candidate) return candidate;
    }
  } catch (error) {
    console.warn(`  [default-since] Falling back because DB lookup failed: ${String(error)}`);
  }

  return DEFAULT_WIKI_DELTA_SINCE;
}

function chunksFromPages(pages: WikiPageInput[], options: SyncOptions): WikiChunk[] {
  return pages.flatMap((page) => buildWikiChunksFromPage(page, { allowedNamespaces: [options.namespaceId] }));
}

function getRevisionRange(pages: WikiPageInput[]): RevisionRange {
  let minRevisionTimestamp: string | null = null;
  let maxRevisionTimestamp: string | null = null;
  let maxRevisionId: number | null = null;

  for (const page of pages) {
    const timestamp = page.metadata?.revisionTimestamp ?? null;
    const revisionId = page.metadata?.revisionId ?? null;

    if (timestamp) {
      if (!minRevisionTimestamp || Date.parse(timestamp) < Date.parse(minRevisionTimestamp)) {
        minRevisionTimestamp = timestamp;
      }
      if (!maxRevisionTimestamp || Date.parse(timestamp) > Date.parse(maxRevisionTimestamp)) {
        maxRevisionTimestamp = timestamp;
      }
    }

    if (typeof revisionId === 'number' && (maxRevisionId === null || revisionId > maxRevisionId)) {
      maxRevisionId = revisionId;
    }
  }

  return { minRevisionTimestamp, maxRevisionTimestamp, maxRevisionId };
}

function countChunksByContextKind(chunks: WikiChunk[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const chunk of chunks) {
    counts[chunk.contextKind] = (counts[chunk.contextKind] ?? 0) + 1;
  }
  return counts;
}

function sampleLatestPages(pages: WikiPageInput[], limit = 10) {
  return [...pages]
    .sort((a, b) => {
      const aTime = Date.parse(a.metadata?.revisionTimestamp ?? '') || 0;
      const bTime = Date.parse(b.metadata?.revisionTimestamp ?? '') || 0;
      return bTime - aTime;
    })
    .slice(0, limit)
    .map((page) => ({
      title: page.title,
      pageId: page.metadata?.pageId ?? null,
      revisionId: page.metadata?.revisionId ?? null,
      revisionTimestamp: page.metadata?.revisionTimestamp ?? null,
      sourceUrl: page.metadata?.sourceUrl ?? null,
    }));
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

function getCoverageAudit(input: {
  mode: ApiMode;
  limit: number;
  pageCount: number;
  chunkCount: number;
  continuationExhausted: boolean | null;
  limitApplied: boolean;
}): {
  coverageStatus: 'complete' | 'delta' | 'limited' | 'incomplete';
  coverageWarnings: string[];
  allowMarkMissing: boolean;
} {
  const coverageWarnings: string[] = [];

  if (input.mode === 'delta') {
    return {
      coverageStatus: 'delta',
      coverageWarnings,
      allowMarkMissing: false,
    };
  }

  if (input.limit > 0 || input.limitApplied) {
    coverageWarnings.push('Full API crawl used a limit, so it is audit-only and cannot mark missing rows.');
    return {
      coverageStatus: 'limited',
      coverageWarnings,
      allowMarkMissing: false,
    };
  }

  if (input.continuationExhausted !== true) {
    coverageWarnings.push('Full API crawl did not exhaust MediaWiki continuation tokens.');
  }

  if (input.pageCount <= 0 || input.chunkCount <= 0) {
    coverageWarnings.push('Full API crawl produced no importable wiki pages/chunks.');
  }

  const complete = coverageWarnings.length === 0;
  return {
    coverageStatus: complete ? 'complete' : 'incomplete',
    coverageWarnings,
    allowMarkMissing: complete,
  };
}

async function runSync(options: SyncOptions) {
  if (options.namespaceScope === 'fanon' && options.mode === 'full' && !options.dryRun) {
    throw new Error('Fanon full sync is advanced/audit-only in this pass. Use Fanon delta, or run a dry-run preview first.');
  }
  if (options.mode === 'full' && options.limit > 0 && !options.dryRun) {
    throw new Error('Wiki Full Snapshot with --limit is audit/dry-run only; remove --limit before mutating rows.');
  }

  console.log('=== Sims Fandom Wiki API Sync ===');
  console.log(`  API: ${SIMS_FANDOM_API_URL}`);
  console.log(`  Mode: ${options.mode}`);
  console.log(`  Namespace scope: ${options.namespaceScope} (ns ${options.namespaceId})`);
  console.log(`  Source label: ${options.sourceLabel}`);
  if (options.mode === 'delta') console.log(`  Since: ${options.since}`);
  console.log(`  Limit: ${options.limit || 'unlimited'}`);
  console.log(`  Dry run: ${options.dryRun}`);
  console.log('');

  const startTime = Date.now();
  let pages: WikiPageInput[];
  let continuationExhausted: boolean | null = null;
  let limitApplied = false;
  let siteInfo: MediaWikiSiteInfo | null = null;

  try {
    siteInfo = await fetchSiteInfo();
    console.log(`  Site: ${siteInfo.siteName ?? '(unknown)'} (${siteInfo.wikiId ?? 'unknown wiki id'})`);
    console.log(`  Site statistics: ${siteInfo.statistics.articles ?? 'unknown'} articles, ${siteInfo.statistics.pages ?? 'unknown'} pages`);
  } catch (error) {
    if (options.mode === 'full') {
      throw error;
    }
    console.warn(`  [siteinfo] Failed to load siteinfo for audit metadata: ${String(error)}`);
  }

  if (options.mode === 'delta') {
    console.log('Listing recent changes...');
    const refsResult = await listRecentChangedPages(options);
    const refs = refsResult.pages;
    continuationExhausted = refsResult.continuationExhausted;
    limitApplied = refsResult.limitApplied;
    console.log(`  Found ${refs.length} changed page reference(s).`);
    console.log('Fetching latest page revisions...');
    pages = await fetchPagesByRefs(refs, options);
  } else {
    console.log(`Fetching all ${options.namespaceScope}-namespace pages...`);
    const fullResult = await fetchFullPages(options);
    pages = fullResult.pages;
    continuationExhausted = fullResult.continuationExhausted;
    limitApplied = fullResult.limitApplied;
  }

  const chunks = chunksFromPages(pages, options);
  const revisionRange = getRevisionRange(pages);
  const contextKindCounts = countChunksByContextKind(chunks);
  const coverageAudit = getCoverageAudit({
    mode: options.mode,
    limit: options.limit,
    pageCount: pages.length,
    chunkCount: chunks.length,
    continuationExhausted,
    limitApplied,
  });
  console.log(`  Fetched ${pages.length} page(s), built ${chunks.length} chunk(s).`);
  console.log(`  Coverage: ${coverageAudit.coverageStatus}${coverageAudit.allowMarkMissing ? ' (missing detection enabled)' : ' (merge-only)'}`);
  for (const warning of coverageAudit.coverageWarnings) {
    console.warn(`  [coverage] ${warning}`);
  }
  console.log('');

  const auditSummary = {
    apiUrl: SIMS_FANDOM_API_URL,
    apiMode: options.mode,
    namespaceScope: options.namespaceScope,
    namespaceId: options.namespaceId,
    sourceLabel: options.sourceLabel,
    since: options.mode === 'delta' ? options.since : undefined,
    siteInfo,
    pageCount: pages.length,
    chunkCount: chunks.length,
    apiContinuationExhausted: continuationExhausted,
    limitApplied,
    coverageStatus: coverageAudit.coverageStatus,
    coverageWarnings: coverageAudit.coverageWarnings,
    minRevisionTimestamp: revisionRange.minRevisionTimestamp,
    maxRevisionTimestamp: revisionRange.maxRevisionTimestamp,
    maxRevisionId: revisionRange.maxRevisionId,
    contextKindCounts,
    latestChangedPages: sampleLatestPages(pages),
    sampleImportedPages: sampleImportedChunks(chunks),
  };

  if (options.dryRun) {
    console.log('=== Audit Summary ===');
    console.log(JSON.stringify(auditSummary, null, 2));
    console.log('');
    console.log('=== Sample Chunks (first 5) ===');
    for (const chunk of chunks.slice(0, 5)) {
      console.log(`--- ${chunk.title} [${chunk.chunkIndex + 1}/${chunk.totalChunks}] ---`);
      console.log(`  Source URL: ${chunk.sourceUrl ?? '(none)'}`);
      console.log(`  Revision: ${chunk.wikiRevisionId ?? '(unknown)'}`);
      console.log(`  Timestamp: ${chunk.wikiRevisionTimestamp ?? '(unknown)'}`);
      console.log(`  Summary: ${chunk.summary.slice(0, 200)}...`);
      console.log('');
    }
  } else {
    const result = await upsertWikiChunks(chunks, {
      mode: options.mode === 'full' ? 'full_snapshot' : 'delta_merge',
      sourceLabel: options.sourceLabel,
      allowMarkMissing: coverageAudit.allowMarkMissing,
      missingSafetyReason: coverageAudit.allowMarkMissing ? null : coverageAudit.coverageWarnings.join(' '),
      summary: auditSummary,
    });
    console.log(
      `  Saved ${result.insertedCount} new, ${result.changedCount} changed, ${result.unchangedCount} unchanged; marked ${result.missingCount} missing.`
    );
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  console.log('=== Results ===');
  console.log(`  Pages: ${pages.length}`);
  console.log(`  Chunks: ${chunks.length}`);
  console.log(`  Duration: ${elapsed}s`);
}

export async function main() {
  const args = process.argv.slice(2);
  const mode = parseMode(getArg(args, '--mode'));
  const namespaceScope = parseNamespaceScope(getArg(args, '--scope'));
  const namespaceId = normalizeNamespaceId(
    getArg(args, '--namespace'),
    getDefaultNamespaceForScope(namespaceScope)
  );
  const sinceArg = getArg(args, '--since');
  const sourceLabel = getArg(args, '--source-label') || getDefaultSourceLabelForScope(namespaceScope);
  const since = mode === 'delta' ? sinceArg || (await getDefaultDeltaSince(sourceLabel)) : '';
  const options: SyncOptions = {
    mode,
    since,
    limit: Number.parseInt(getArg(args, '--limit') || '0', 10) || 0,
    dryRun: args.includes('--dry-run'),
    namespaceScope,
    namespaceId,
    sourceLabel,
  };

  await runSync(options);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
