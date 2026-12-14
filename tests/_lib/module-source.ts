// One path map for every test that reads production source as text, so a refactor that moves or splits a file edits
// only this map, never a regex in a test. A key is the file's path when the map was written; its value is the current
// path, or an ordered list of paths whose contents are joined by '\n' when a later wave splits the file.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..', '..');

export const MODULE_SOURCES: Record<string, string | readonly string[]> = {
  'app/ai-tasks/page.tsx': 'app/ai-tasks/page.tsx',
  'app/api/ai/rag-health/warmup/route.ts': 'app/api/ai/rag-health/warmup/route.ts',
  'app/api/debug/seed/route.ts': 'app/api/debug/seed/route.ts',
  'app/api/dictionary/reference-reindex/route.ts': 'app/api/dictionary/reference-reindex/route.ts',
  'app/api/etl/knowledge-sync/route.ts': 'app/api/etl/knowledge-sync/route.ts',
  'app/api/workspace/approved-quality-audit/route.ts': 'app/api/workspace/approved-quality-audit/route.ts',
  'app/api/workspace/batch-translate/route.ts': 'app/api/workspace/batch-translate/route.ts',
  'app/api/workspace/evaluate/route.ts': 'app/api/workspace/evaluate/route.ts',
  'app/api/workspace/full-translate/route.ts': 'app/api/workspace/full-translate/route.ts',
  'app/api/workspace/full-translate/shared.ts': 'app/api/workspace/full-translate/shared.ts',
  'app/api/workspace/full-translate/stop/route.ts': 'app/api/workspace/full-translate/stop/route.ts',
  'app/api/workspace/strings/[id]/route.ts': 'app/api/workspace/strings/[id]/route.ts',
  'app/api/workspace/strings/route.ts': 'app/api/workspace/strings/route.ts',
  'app/knowledge-base/page.tsx': 'app/knowledge-base/page.tsx',
  'app/login/page.tsx': 'app/login/page.tsx',
  'app/prompts/page.tsx': 'app/prompts/page.tsx',
  'app/workspace/page.tsx': 'app/workspace/page.tsx',
  'components/UploadCenterPage.tsx': 'components/UploadCenterPage.tsx',
  'db/schema/sourceImportRuns.ts': 'db/schema/sourceImportRuns.ts',
  'hooks/workspace/useWorkspaceInsights.ts': 'hooks/workspace/useWorkspaceInsights.ts',
  'hooks/workspace/useWorkspaceList.ts': 'hooks/workspace/useWorkspaceList.ts',
  'hooks/workspace/useWorkspaceScope.ts': 'hooks/workspace/useWorkspaceScope.ts',
  'lib/env.ts': 'lib/env.ts',
  'lib/evaluation-metadata.ts': 'lib/evaluation-metadata.ts',
  'lib/evaluation-model.ts': 'lib/evaluation-model.ts',
  'lib/knowledge-sync-progress.ts': 'lib/knowledge-sync-progress.ts',
  'lib/queue.ts': 'lib/queue.ts',
  'lib/translation-review-audit.ts': 'lib/translation-review-audit.ts',
  'lib/workspace-save-text.ts': 'lib/workspace-save-text.ts',
  'proxy.ts': 'proxy.ts',
  'scripts/etl/embed-knowledge-base.ts': 'scripts/etl/embed-knowledge-base.ts',
  'scripts/etl/extract-glossary-candidates.ts': 'scripts/etl/extract-glossary-candidates.ts',
  'scripts/etl/parse-tuning-xmls.ts': 'scripts/etl/parse-tuning-xmls.ts',
  'scripts/etl/sync-sims-fandom-api.ts': 'scripts/etl/sync-sims-fandom-api.ts',
  'scripts/live-evaluation-regression.ts': 'scripts/live-evaluation-regression.ts',
  'scripts/ops/approved-quality-sweep.ts': 'scripts/ops/approved-quality-sweep.ts',
  'scripts/ops/approved-warning-review.ts': 'scripts/ops/approved-warning-review.ts',
  'scripts/ops/ensure-workspace-performance.ts': 'scripts/ops/ensure-workspace-performance.ts',
  'scripts/ops/evaluation-quality-review.ts': 'scripts/ops/evaluation-quality-review.ts',
  'scripts/ops/quality-evaluation-run.ts': 'scripts/ops/quality-evaluation-run.ts',
  'scripts/ops/reevaluate-fallback-scores.ts': 'scripts/ops/reevaluate-fallback-scores.ts',
  'scripts/qa/check-glossary-violations.ts': 'scripts/qa/check-glossary-violations.ts',
  'services/ai-context-pack.service.ts': 'services/ai-context-pack.service.ts',
  'services/batch-translation.service.ts': 'services/batch-translation.service.ts',
  'services/context.service.ts': 'services/context.service.ts',
  'services/dictionary-reference-memory.service.ts': 'services/dictionary-reference-memory.service.ts',
  'services/evaluation.service.ts': 'services/evaluation.service.ts',
  'services/game-knowledge.service.ts': 'services/game-knowledge.service.ts',
  'services/generation.service.ts': 'services/generation.service.ts',
  'services/glossary-impact-audit.service.ts': 'services/glossary-impact-audit.service.ts',
  'services/glossary.service.ts': 'services/glossary.service.ts',
  'services/ollama.service.ts': 'services/ollama.service.ts',
  'services/ops.service.ts': 'services/ops.service.ts',
  'services/rag-health.service.ts': 'services/rag-health.service.ts',
  'services/rag-retrieval.service.ts': 'services/rag-retrieval.service.ts',
  'services/semantic-memory.service.ts': 'services/semantic-memory.service.ts',
  'services/translation-suggestions.service.ts': 'services/translation-suggestions.service.ts',
  'services/workspace.service.ts': 'services/workspace.service.ts',
  'workers/batch-translate.worker.ts': 'workers/batch-translate.worker.ts',
  'workers/evaluation.worker.ts': 'workers/evaluation.worker.ts',
  'workers/knowledge-sync.worker.ts': 'workers/knowledge-sync.worker.ts',
  'workers/workspace-ai-generation.worker.ts': 'workers/workspace-ai-generation.worker.ts',
  'workers/workspace-bulk-ai.worker.ts': ['workers/workspace-bulk-ai.worker.ts', 'lib/full-translate-args.ts'],
};

export function readSources(paths: string | readonly string[]): string {
  return (typeof paths === 'string' ? [paths] : paths).map((p) => readFileSync(path.join(ROOT, p), 'utf8')).join('\n');
}

export function readModuleSource(key: string): string {
  if (!Object.hasOwn(MODULE_SOURCES, key)) throw new Error(`readModuleSource: unknown key ${key}; add it to tests/_lib/module-source.ts`);
  return readSources(MODULE_SOURCES[key]);
}
