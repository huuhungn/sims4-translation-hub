import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import {
  buildKnowledgeSyncUiProgress,
  formatKnowledgeCount,
  parseKnowledgeSyncLogLine,
} from '../lib/knowledge-sync-progress';

const workerSource = readModuleSource('workers/knowledge-sync.worker.ts');
const pageSource = readModuleSource('app/knowledge-base/page.tsx');
const routeSource = readModuleSource('app/api/etl/knowledge-sync/route.ts');
const tuningSource = readModuleSource('scripts/etl/parse-tuning-xmls.ts');
const wikiApiSyncSource = readModuleSource('scripts/etl/sync-sims-fandom-api.ts');
const glossarySource = readModuleSource('scripts/etl/extract-glossary-candidates.ts');
const embedSource = readModuleSource('scripts/etl/embed-knowledge-base.ts');
const gameKnowledgeServiceSource = readModuleSource('services/game-knowledge.service.ts');
const progressHelperSource = readModuleSource('lib/knowledge-sync-progress.ts');

assert.match(workerSource, /type ScriptProgressContext/);
assert.match(workerSource, /function getScriptLogLines/);
assert.match(workerSource, /lastLog: line/);
assert.match(workerSource, /lastLogAt: new Date\(\)\.toISOString\(\)/);
assert.match(workerSource, /scripts\/etl\/parse-wiki-dump\.ts[\s\S]*stage: 'parsing_wiki'/);
assert.match(workerSource, /scripts\/etl\/parse-tuning-xmls\.ts[\s\S]*stage: 'parsing_tuning'/);
assert.match(workerSource, /scripts\/etl\/sync-sims-fandom-api\.ts[\s\S]*stage: 'syncing_wiki_api'/);

assert.doesNotMatch(pageSource, /EventSource\('\/api\/etl\/embed'\)/);
assert.doesNotMatch(pageSource, /SYMMETRY SYNC|COGNITIVE CORE|Pending Nodes|Ingested/);
assert.match(pageSource, /Embedding đang chờ/);
assert.match(pageSource, /Đã embed/);
assert.match(pageSource, /fetchKnowledgeStatus/);
assert.match(pageSource, /\/api\/ops\/jobs\/\$\{encodeURIComponent\(jobId\)\}/);
assert.match(pageSource, /confirmFullSnapshot: true/);
assert.match(pageSource, /Ảnh chụp wiki toàn bộ/);
assert.match(pageSource, /Giai đoạn hiện tại/);
assert.match(pageSource, /Theo dõi chi tiết trong Tác vụ AI/);
assert.match(progressHelperSource, /export type KnowledgeSyncPhase/);
assert.match(progressHelperSource, /parseKnowledgeSyncLogLine/);
assert.match(progressHelperSource, /buildKnowledgeSyncUiProgress/);

assert.match(routeSource, /confirmFullSnapshot: z\.boolean\(\)\.optional\(\)/);
assert.match(routeSource, /wikiNamespaceScope: z\.enum\(\['main', 'fanon'\]\)\.default\('main'\)/);
assert.match(routeSource, /body\.action === 'sync_wiki_full' && body\.wikiNamespaceScope === 'fanon'/);
assert.match(routeSource, /body\.action === 'sync_wiki_full' && body\.confirmFullSnapshot !== true/);
assert.match(routeSource, /export async function GET/);
assert.match(routeSource, /getGameKnowledgeStats/);
assert.match(routeSource, /latestJob/);

assert.match(pageSource, /const remaining = readKnowledgeProgressNumber\(rawProgress, 'remaining'\)/);
assert.match(pageSource, /stage === 'embedding_changed_missing'/);
assert.match(pageSource, /body: JSON\.stringify\(\{/);
assert.match(pageSource, /batchSize: 50/);
assert.match(pageSource, /wikiNamespaceScope: options\.wikiNamespaceScope \?\? 'main'/);
assert.match(pageSource, /Delta Fanon \+ Embed/);
assert.match(pageSource, /\(đã chạy \$\{formatElapsed\(/);

assert.ok(tuningSource.includes('<!--String:\\s*"([\\s\\S]*?)"-->'));
assert.match(tuningSource, /function shouldMarkMissingTuningRows/);
assert.match(tuningSource, /options\.limit === 0 && !options\.packFilter/);
assert.match(tuningSource, /knowledgeLifecycle\} = 'active'/);
assert.match(tuningSource, /\[progress\] \$\{totalScanned\} XML files scanned/);
assert.match(tuningSource, /totalScanned % 5000 === 0/);
assert.match(wikiApiSyncSource, /API full page\(s\) fetched/);
assert.match(wikiApiSyncSource, /API revision page\(s\) fetched/);
assert.match(wikiApiSyncSource, /recent change page reference\(s\) found/);
assert.match(wikiApiSyncSource, /--scope/);
assert.match(wikiApiSyncSource, /sims_fandom_api_fanon/);
assert.match(workerSource, /syncArgs\.push\('--scope', wikiNamespaceScope\)/);

assert.match(glossarySource, /eq\(gameKnowledgeBase\.knowledgeLifecycle, 'active'\)/);
assert.match(embedSource, /eq\(gameKnowledgeBase\.knowledgeLifecycle, 'active'\)/);
assert.match(gameKnowledgeServiceSource, /excludeIds/);
assert.match(gameKnowledgeServiceSource, /notInArray\(gameKnowledgeBase\.id, options\.excludeIds\)/);
assert.match(gameKnowledgeServiceSource, /perRowFallback\?: boolean/);
assert.match(gameKnowledgeServiceSource, /batchErrorCode\?: 'ollama_timeout' \| 'ollama_batch_error'/);
assert.match(gameKnowledgeServiceSource, /worker may reduce batch size before fallback/);
assert.match(gameKnowledgeServiceSource, /falling back to per-row embedding/);
assert.match(gameKnowledgeServiceSource, /clearCompletedKnowledgePendingVectorRefresh/);
assert.match(gameKnowledgeServiceSource, /all_active_wiki_embeddings_complete/);
assert.match(gameKnowledgeServiceSource, /all_active_tuning_embeddings_complete/);
assert.match(workerSource, /buildAdaptiveBatchPlan/);
assert.match(workerSource, /\[requested, 20, 10\]/);
assert.match(workerSource, /currentBatchSize/);
assert.match(workerSource, /batchStrategy: 'adaptive'/);
assert.match(workerSource, /timeoutCount/);
assert.match(workerSource, /lastFallbackReason/);
assert.match(workerSource, /rowsPerMinute/);
assert.match(workerSource, /etaSeconds/);
assert.match(workerSource, /skippedThisRun: failedIds\.size/);
assert.match(workerSource, /excludeIds: \[\.\.\.failedIds\]/);
assert.match(workerSource, /pendingVectorRefreshCleared/);
assert.match(pageSource, /Tiếp tục embed/);
assert.match(pageSource, /Dòng\/phút/);
assert.match(pageSource, /activeProgress\.currentBatchSize/);
assert.match(pageSource, /activeProgress\.timeoutCount/);
assert.match(progressHelperSource, /currentBatchSize: number \| null/);
assert.match(progressHelperSource, /lastFallbackReason: string/);

assert.deepEqual(
  parseKnowledgeSyncLogLine('  [progress] 2,000 pages scanned, 120 accepted, 8 skipped')?.counterLabel,
  '2,000 pages scanned, 120 accepted, 8 skipped'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  [progress] 5,000 XML files scanned, 2,300 with strings')?.counterLabel,
  '5,000 XML files scanned, 2,300 with strings'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  [upsert] 100/250 chunks processed')?.remaining,
  150
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  Fetched 42 page(s), built 80 chunk(s).')?.counterLabel,
  '42 pages fetched, 80 chunks built'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  [progress] 1,250 API full page(s) fetched')?.counterLabel,
  '1,250 API full pages fetched'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  [progress] 40/100 API revision page(s) fetched')?.counterLabel,
  '40/100 API revision pages fetched'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  [progress] 75 recent change page reference(s) found')?.counterLabel,
  '75 recent change page references found'
);
assert.deepEqual(
  parseKnowledgeSyncLogLine('  Saved 1 new, 2 changed, 3 unchanged; marked 4 missing.')?.counterLabel,
  '1 new, 2 changed, 3 unchanged, 4 missing'
);
assert.equal(parseKnowledgeSyncLogLine('unknown log line'), null);
const embeddingProgress = buildKnowledgeSyncUiProgress({
  jobId: 'job-1',
  status: 'active',
  progress: {
    stage: 'embedding_changed_missing',
    action: 'embed_changed',
    total: 100,
    remaining: 20,
    failed: 2,
    skippedThisRun: 1,
    currentBatchSize: 20,
    batchStrategy: 'adaptive',
    timeoutCount: 1,
    lastFallbackReason: 'Batch size 50 timed out; reduced to 20.',
    rowsPerMinute: 120,
    etaSeconds: 10,
    lastLog: 'anything',
  },
  rate: '4.5',
  etaSeconds: '5',
});
assert.equal(embeddingProgress.phase, 'embedding');
assert.equal(embeddingProgress.processed, 80);
assert.equal(embeddingProgress.failed, 2);
assert.equal(embeddingProgress.skippedThisRun, 1);
assert.equal(embeddingProgress.currentBatchSize, 20);
assert.equal(embeddingProgress.batchStrategy, 'adaptive');
assert.equal(embeddingProgress.timeoutCount, 1);
assert.equal(embeddingProgress.lastFallbackReason, 'Batch size 50 timed out; reduced to 20.');
assert.equal(embeddingProgress.rate, '120.00');
assert.equal(embeddingProgress.etaSeconds, '10');

// The page is Vietnamese; the labels above quote the English job log.
assert.equal(formatKnowledgeCount(4096), '4.096');

console.log('knowledge sync progress tests passed');
