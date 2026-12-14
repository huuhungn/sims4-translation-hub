import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import { existsSync, readFileSync } from 'node:fs';
import { parseSiteInfoResponse } from './etl/sync-sims-fandom-api';

const syncSource = readModuleSource('scripts/etl/sync-sims-fandom-api.ts');
const upsertSource = readModuleSource('scripts/etl/wiki-knowledge-utils.ts');
const routeSource = readModuleSource('app/api/etl/knowledge-sync/route.ts');
const listRouteSource = readModuleSource('app/api/knowledge/wiki-runs/route.ts');
const detailRouteSource = readModuleSource('app/api/knowledge/wiki-runs/[id]/route.ts');
const pageSource = readModuleSource('app/knowledge-base/page.tsx');
const backfillSource = readModuleSource('scripts/backfill-wiki-context-metadata.ts');
const archiveRunsSource = readModuleSource('scripts/archive-superseded-wiki-runs.ts');
const archiveServiceSource = readModuleSource('services/wiki-run-archive.service.ts');
const archiveRouteSource = readModuleSource('app/api/knowledge/wiki-runs/archive-superseded/route.ts');
const pruneRouteSource = readModuleSource('app/api/knowledge/wiki-runs/prune-archived/route.ts');
const packageSource = readFileSync('package.json', 'utf8');
const ragKnowledgeAuditSource = readModuleSource('scripts/audit-rag-knowledge-quality.ts');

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
  assert.match(upsertSource, /gameKnowledgeSourceObservations/);
  assert.match(upsertSource, /source_observation_ledger/);
  assert.match(upsertSource, /api_observation_wins_when_present_with_dump_fallback/);
  assert.match(upsertSource, /api_missing_preserved/);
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
  assert.match(listRouteSource, /getWikiRunDisplayGroupKey/);
  assert.match(listRouteSource, /groups: includeSuperseded \? groups : defaultGroups/);
  assert.match(listRouteSource, /latestDeltas/);
  assert.match(listRouteSource, /includeSuperseded/);
  assert.match(listRouteSource, /supersededBy/);
  assert.match(listRouteSource, /current_database\(\)/);
  assert.match(listRouteSource, /pending_wiki_embeddings/);
  assert.match(listRouteSource, /activeWikiSourceMix/);
  assert.match(listRouteSource, /currentCoverage/);
  assert.match(listRouteSource, /sourceObservationCoverage/);
  assert.match(listRouteSource, /fetchRecentChangesForFreshness/);
  assert.match(listRouteSource, /namespaceScope/);
  assert.match(listRouteSource, /excludedRecentChanges/);
  assert.match(listRouteSource, /rcnamespace: '0'/);
  assert.match(listRouteSource, /sims_fandom_api_fanon/);
  assert.match(listRouteSource, /SIMS_FANDOM_API_URL/);
  assert.match(listRouteSource, /wikiFreshness/);
  assert.match(listRouteSource, /stalePages/);
  assert.match(listRouteSource, /needs_delta/);
  assert.match(listRouteSource, /latestRecentChangeTimestamp/);
  assert.match(listRouteSource, /does not list separate databases/);
  assert.match(detailRouteSource, /lastImportRunId/);
  assert.match(detailRouteSource, /sampleImportedPages/);
  assert.match(detailRouteSource, /sampleSource/);
  assert.match(detailRouteSource, /compactSummarySample/);
  assert.match(detailRouteSource, /byContextKind/);
  assert.match(detailRouteSource, /counterSource/);
  assert.match(detailRouteSource, /maxRevisionTimestamp/);
  assert.match(detailRouteSource, /titleLookup/);
  assert.match(detailRouteSource, /gameKnowledgeSourceObservations/);
  assert.match(detailRouteSource, /totalChunks/);
  assert.match(detailRouteSource, /observations/);
  assert.match(detailRouteSource, /ilike/);
}

function testKnowledgeUiAuditPanel() {
  assert.match(pageSource, /Các lượt nhập wiki/);
  assert.match(pageSource, /Kiểm tra độ phủ Fandom/);
  assert.match(pageSource, /không phải các cơ sở dữ liệu riêng/);
  assert.match(pageSource, /Cơ sở dữ liệu đang dùng/);
  assert.match(pageSource, /Độ mới của wiki/);
  assert.match(pageSource, /Chỉ namespace chính/);
  assert.match(pageSource, /Thay đổi ngoài namespace chính bị loại/);
  assert.match(pageSource, /Delta Fanon \+ Embed/);
  assert.match(pageSource, /wikiNamespaceScope: 'fanon'/);
  assert.match(pageSource, /Tham khảo Fanon/);
  assert.match(pageSource, /Cũ hơn so với RecentChanges/);
  assert.match(pageSource, /formatWikiTimestamp/);
  assert.doesNotMatch(pageSource, /\/ local \{formatAuditDate\(.*wikiRevisionTimestamp/);
  assert.match(pageSource, /dedupeWikiSamplesByPage/);
  assert.match(pageSource, /dedupeWikiObservationsByPage/);
  assert.match(pageSource, /Đã lập chỉ mục \$\{totalChunks\.toLocaleString\(\)\} đoạn RAG/);
  assert.doesNotMatch(pageSource, /chunk \{sample\.chunkIndex \+ 1\}\/\{sample\.totalChunks\}/);
  assert.match(pageSource, /Thời điểm wiki trong DB hiện tại/);
  assert.match(pageSource, /Đang chờ theo nguồn/);
  assert.match(pageSource, /Độ phủ hiện tại/);
  assert.match(pageSource, /Quan sát nguồn/);
  assert.match(pageSource, /Dự phòng từ dump/);
  assert.match(pageSource, /API hiện hành/);
  assert.match(pageSource, /\/api\/knowledge\/wiki-runs/);
  assert.match(pageSource, /Kiểm tra tiêu đề, ví dụ The Sims 4: Growing Together/);
  assert.match(pageSource, /Bản dump wiki cục bộ/);
  assert.match(pageSource, /Bản sửa mới nhất/);
  assert.match(pageSource, /Phân bố loại ngữ cảnh/);
  assert.match(pageSource, /Needs Embed/);
  assert.match(pageSource, /Xem lịch sử đã lưu trữ/);
  assert.match(pageSource, /Ẩn lịch sử đã lưu trữ/);
  assert.match(pageSource, /Bị thay thế bởi/);
  assert.match(pageSource, /cũ\/không rõ/);
  assert.match(pageSource, /Mẫu lịch sử/);
  assert.match(pageSource, /Mẫu từ DB hiện tại/);
  assert.match(pageSource, /siteArticles === null \? '—'/);
  assert.match(pageSource, /Phòng thử chất lượng RAG/);
  assert.match(pageSource, /Bảo trì RAG/);
  assert.match(pageSource, /Bổ sung bộ nhớ đã duyệt/);
  assert.match(pageSource, /Chấm chất lượng RAG/);
  assert.match(pageSource, /\/api\/ai\/debug-bundle/);
  assert.match(pageSource, /\/api\/ai\/context-preview/);
  assert.match(pageSource, /\/api\/ai\/rag-quality/);
  assert.match(pageSource, /\/api\/ai\/rag-health/);
  assert.match(pageSource, /\/api\/semantic-memory\/backfill-approved/);
  assert.match(pageSource, /Bảng thuật ngữ \/ thuật ngữ khóa/);
  assert.match(pageSource, /Bằng chứng đã chọn \/ truy vết/);
  assert.match(pageSource, /Lưu trữ lượt chạy bị thay thế/);
  assert.match(pageSource, /\/api\/knowledge\/wiki-runs\/archive-superseded/);
  assert.match(pageSource, /Dọn lượt chạy nâng cao/);
  assert.match(pageSource, /Xem trước việc dọn/);
  assert.match(pageSource, /Dọn lịch sử lượt chạy đã lưu trữ/);
  assert.match(pageSource, /PRUNE_ARCHIVED_WIKI_RUNS/);
  assert.match(pageSource, /\/api\/knowledge\/wiki-runs\/prune-archived/);

  assert.match(backfillSource, /dryRun: true/);
  assert.match(backfillSource, /--write/);
  assert.match(backfillSource, /--all/);
  assert.match(backfillSource, /--v2-priority/);
  assert.match(backfillSource, /isV2PriorityRow/);
  assert.match(backfillSource, /classifyWikiContext/);
  assert.match(backfillSource, /buildGameKnowledgeEmbeddingText/);
  assert.match(backfillSource, /shouldResetEmbedding/);
  assert.match(backfillSource, /embedding: null/);

  assert.match(archiveRunsSource, /archiveSupersededWikiRuns/);
  assert.match(archiveRunsSource, /--write/);
  assert.match(archiveRunsSource, /No source rows or embeddings are deleted/);
  assert.match(archiveServiceSource, /export async function archiveSupersededWikiRuns/);
  assert.match(archiveServiceSource, /duplicate_wiki_run_fingerprint/);
  assert.match(archiveServiceSource, /archive_superseded_wiki_run_policy/);
  assert.match(archiveServiceSource, /export async function pruneArchivedWikiRuns/);
  assert.match(archiveServiceSource, /olderThanDays/);
  assert.match(archiveServiceSource, /keepRecentDeltas/);
  assert.match(archiveServiceSource, /delete\(sourceImportRuns\)/);
  assert.match(archiveServiceSource, /keepRecentDeltas/);
  assert.match(archiveServiceSource, /supersededBy/);
  assert.match(archiveRouteSource, /archiveSupersededWikiRuns/);
  assert.match(archiveRouteSource, /export async function POST/);
  assert.match(pruneRouteSource, /PRUNE_ARCHIVED_WIKI_RUNS/);
  assert.match(pruneRouteSource, /dryRun/);
  assert.match(pruneRouteSource, /pruneArchivedWikiRuns/);
  assert.match(packageSource, /archive:wiki-runs/);
  assert.match(packageSource, /audit:rag-knowledge/);
  assert.match(ragKnowledgeAuditSource, /RAG Knowledge Quality Audit/);
  assert.match(ragKnowledgeAuditSource, /searchGameKnowledge/);
  assert.match(ragKnowledgeAuditSource, /missing_source_url/);
  assert.match(ragKnowledgeAuditSource, /low_value_chunk_text/);
  assert.match(ragKnowledgeAuditSource, /fanon_reference/);
}

testSiteInfoParsing();
testFullSnapshotSafetyGuards();
testAuditApiRoutes();
testKnowledgeUiAuditPanel();

console.log('Wiki audit regression tests passed.');
