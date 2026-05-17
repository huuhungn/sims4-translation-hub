import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const knowledgePageSource = readFileSync('app/knowledge-base/page.tsx', 'utf8');
const debugBundleRouteSource = readFileSync('app/api/ai/debug-bundle/route.ts', 'utf8');
const contextPreviewRouteSource = readFileSync('app/api/ai/context-preview/route.ts', 'utf8');
const ragQualityRouteSource = readFileSync('app/api/ai/rag-quality/route.ts', 'utf8');

assert.match(knowledgePageSource, /function RagQualityLabPanel/);
assert.match(knowledgePageSource, /\/api\/ai\/debug-bundle/);
assert.match(knowledgePageSource, /\/api\/ai\/context-preview/);
assert.match(knowledgePageSource, /\/api\/ai\/rag-quality\?limit=20/);
assert.match(knowledgePageSource, /Source Text/);
assert.match(knowledgePageSource, /Retrieved Wiki \/ Tuning Context/);
assert.match(knowledgePageSource, /Glossary \/ Locked Terms/);
assert.match(knowledgePageSource, /Selected Evidence \/ Trace/);
assert.match(knowledgePageSource, /Candidates \/ Scores/);

assert.match(debugBundleRouteSource, /buildAiContextPack/);
assert.match(debugBundleRouteSource, /listWorkspaceOptions/);
assert.match(debugBundleRouteSource, /ragRetrievalTraces/);
assert.match(contextPreviewRouteSource, /renderedFallbackPrompt/);
assert.match(contextPreviewRouteSource, /contextPack/);
assert.match(ragQualityRouteSource, /getRagQualityReport/);
assert.match(ragQualityRouteSource, /runRagQualityEvaluation/);

console.log('RAG quality lab source tests passed.');
