import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseSiteInfoResponse } from './etl/sync-sims-fandom-api';

const syncSource = readFileSync('scripts/etl/sync-sims-fandom-api.ts', 'utf8');
const upsertSource = readFileSync('scripts/etl/wiki-knowledge-utils.ts', 'utf8');
const routeSource = readFileSync('app/api/etl/knowledge-sync/route.ts', 'utf8');
const listRouteSource = readFileSync('app/api/knowledge/wiki-runs/route.ts', 'utf8');
const detailRouteSource = readFileSync('app/api/knowledge/wiki-runs/[id]/route.ts', 'utf8');
const pageSource = readFileSync('app/knowledge-base/page.tsx', 'utf8');
const backfillSource = readFileSync('scripts/backfill-wiki-context-metadata.ts', 'utf8');
const archiveRunsSource = readFileSync('scripts/archive-superseded-wiki-runs.ts', 'utf8');
const packageSource = readFileSync('package.json', 'utf8');

function testSiteInfoParsing() {
  const parsed = parseSiteInfoResponse({
    query: {
      general: {
        sitename: 'The Sims Wiki',
        wikiid: 'sims',
        server: 'https://sims.fandom.com',
        base: 'https://sims.fandom.com/wiki/The_Sims_Wiki',
        articlepath: '/wiki/$1',
      },
      statistics: {
        pages: 1000,
        articles: 800,
        edits: 5000,
        images: 200,
        users: 50,
        activeusers: 12,
        jobs: 0,
      },
    },
  });

  assert.equal(parsed.siteName, 'The Sims Wiki');
  assert.equal(parsed.wikiId, 'sims');
  assert.equal(parsed.statistics.articles, 800);
  assert.equal(parsed.statistics.activeUsers, 12);
}

function testFullSnapshotSafetyGuards() {
  assert.match(syncSource, /Wiki Full Snapshot with --limit is audit\/dry-run only/);
  assert.match(syncSource, /coverageStatus: 'complete' \| 'delta' \| 'limited' \| 'incomplete'/);
  assert.match(syncSource, /allowMarkMissing: complete/);
  assert.match(syncSource, /apiContinuationExhausted/);
  assert.match(syncSource, /limitApplied/);
  assert.match(syncSource, /contextKindCounts/);
  assert.match(syncSource, /latestChangedPages/);
  assert.match(syncSource, /sampleImportedPages/);

  assert.match(routeSource, /body\.action === 'sync_wiki_full' && body\.wikiLimit/);
  assert.match(routeSource, /cannot run with a row limit/);

  assert.match(upsertSource, /allowMarkMissing\?: boolean/);
  assert.match(upsertSource, /const shouldMarkMissing =[\s\S]*options\.allowMarkMissing !== false/);
  assert.match(upsertSource, /const runMode = shouldMarkMissing \? 'merge_mark_missing' : 'merge'/);
  assert.match(upsertSource, /if \(shouldMarkMissing\) \{/);
  assert.match(upsertSource, /missingSafety/);
  assert.match(upsertSource, /shouldPreserveExistingWikiRevision/);
  assert.match(upsertSource, /preserve_newer_existing_revisions/);
  assert.match(upsertSource, /localSnapshotCutoff/);
  assert.match(upsertSource, /skippedOlderCount/);
  assert.match(upsertSource, /embeddingsPreservedCount/);
  assert.match(upsertSource, /embeddingsResetCount/);
  assert.match(upsertSource, /pendingEmbeddingCount/);
  assert.match(upsertSource, /pendingVectorRefresh: pendingEmbeddingCount > 0/);
  assert.match(upsertSource, /shouldResetWikiEmbeddingForChunk/);
}

function testAuditApiRoutes() {
  assert.ok(existsSync('app/api/knowledge/wiki-runs/route.ts'));
  assert.ok(existsSync('app/api/knowledge/wiki-runs/[id]/route.ts'));
  assert.match(listRouteSource, /scopeKey\} = 'knowledge:wiki'/);
  assert.match(listRouteSource, /coverageStatus/);
  assert.match(listRouteSource, /local_xml_dump/);
  assert.match(listRouteSource, /Needs Embed/);
  assert.match(listRouteSource, /Legacy/);
  assert.match(listRouteSource, /Superseded/);
  assert.match(listRouteSource, /getWikiRunFingerprint/);
  assert.match(listRouteSource, /fingerprint: getWikiRunFingerprint/);
  assert.match(listRouteSource, /includeSuperseded/);
  assert.match(listRouteSource, /supersededBy/);
  assert.match(listRouteSource, /current_database\(\)/);
  assert.match(listRouteSource, /pending_wiki_embeddings/);
  assert.match(listRouteSource, /activeWikiSourceMix/);
  assert.match(listRouteSource, /does not list separate databases/);
  assert.match(detailRouteSource, /lastImportRunId/);
  assert.match(detailRouteSource, /sampleImportedPages/);
  assert.match(detailRouteSource, /sampleSource/);
  assert.match(detailRouteSource, /compactSummarySample/);
  assert.match(detailRouteSource, /byContextKind/);
  assert.match(detailRouteSource, /counterSource/);
  assert.match(detailRouteSource, /maxRevisionTimestamp/);
  assert.match(detailRouteSource, /titleLookup/);
  assert.match(detailRouteSource, /ilike/);
}

function testKnowledgeUiAuditPanel() {
  assert.match(pageSource, /Wiki Import Runs/);
  assert.match(pageSource, /Fandom Coverage Audit/);
  assert.match(pageSource, /not separate databases/);
  assert.match(pageSource, /Active Database/);
  assert.match(pageSource, /Current DB Wiki Time/);
  assert.match(pageSource, /Pending by Source/);
  assert.match(pageSource, /\/api\/knowledge\/wiki-runs/);
  assert.match(pageSource, /Check title, e\.g\. The Sims 4: Growing Together/);
  assert.match(pageSource, /Local Wiki Dump/);
  assert.match(pageSource, /Latest Revision/);
  assert.match(pageSource, /Context Kind Distribution/);
  assert.match(pageSource, /Needs Embed/);
  assert.match(pageSource, /Show archived history/);
  assert.match(pageSource, /Hide archived history/);
  assert.match(pageSource, /Superseded by/);
  assert.match(pageSource, /legacy\/unknown/);
  assert.match(pageSource, /Historical Sample/);
  assert.match(pageSource, /Current DB Sample/);
  assert.match(pageSource, /siteArticles === null \? 'n\/a'/);
  assert.match(pageSource, /RAG Quality Lab/);
  assert.match(pageSource, /\/api\/ai\/debug-bundle/);
  assert.match(pageSource, /\/api\/ai\/context-preview/);
  assert.match(pageSource, /\/api\/ai\/rag-quality/);
  assert.match(pageSource, /Glossary \/ Locked Terms/);
  assert.match(pageSource, /Selected Evidence \/ Trace/);

  assert.match(backfillSource, /dryRun: true/);
  assert.match(backfillSource, /--write/);
  assert.match(backfillSource, /classifyWikiContext/);
  assert.match(backfillSource, /buildGameKnowledgeEmbeddingText/);
  assert.match(backfillSource, /shouldResetEmbedding/);
  assert.match(backfillSource, /embedding: null/);

  assert.match(archiveRunsSource, /duplicate_wiki_run_fingerprint/);
  assert.match(archiveRunsSource, /supersededBy/);
  assert.match(archiveRunsSource, /--write/);
  assert.match(archiveRunsSource, /No source rows or embeddings are deleted/);
  assert.match(packageSource, /archive:wiki-runs/);
}

testSiteInfoParsing();
testFullSnapshotSafetyGuards();
testAuditApiRoutes();
testKnowledgeUiAuditPanel();

console.log('Wiki audit regression tests passed.');
