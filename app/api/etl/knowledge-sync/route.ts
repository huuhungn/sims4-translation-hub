import path from 'node:path';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getKnowledgeSyncQueue, KNOWLEDGE_SYNC_QUEUE_NAME, type KnowledgeSyncJobData } from '@/lib/queue';
import { fail, ok } from '@/app/api/_lib/api-response';
import { ValidationError } from '@/lib/errors';
import { getGameKnowledgeStats } from '@/services/game-knowledge.service';
import { listOpsJobs } from '@/services/ops.service';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  action: z
    .enum([
      'dry_run',
      'upsert_all',
      'embed_changed',
      'upsert_and_embed',
      'sync_wiki_delta',
      'sync_wiki_full',
      'sync_wiki_delta_and_embed',
    ])
    .default('upsert_and_embed'),
  wikiDumpPath: z.string().trim().optional(),
  wikiSince: z.string().trim().optional(),
  wikiLimit: z.number().int().min(1).max(100_000).optional(),
  wikiNamespaceScope: z.enum(['main', 'fanon']).default('main'),
  xmlRoot: z.string().trim().optional(),
  stblPath: z.string().trim().optional(),
  batchSize: z.number().int().min(1).max(100).optional(),
  confirmFullSnapshot: z.boolean().optional(),
});

// The folder the ETL scripts read: the worker's defaults lie in it, and docker-compose mounts it into the worker.
const ETL_DATA_DIR = 'Sims4_XML';
const PATH_FIELDS = ['wikiDumpPath', 'xmlRoot', 'stblPath'] as const;

// The scripts resolve a value against the same cwd. The check is textual because the web container has no such mount.
// shortcut: a symlink inside the folder is followed; check real paths in the worker if untrusted code can write there.
function isInsideEtlDataDir(value: string): boolean {
  if (value.split(/[\\/]/).includes('..') || /^[a-z]:(?![\\/])/i.test(value)) return false;
  const relative = path.relative(path.resolve(ETL_DATA_DIR), path.resolve(value));
  return relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}

export async function GET() {
  try {
    const [stats, activeJobs, waitingJobs, delayedJobs] = await Promise.all([
      getGameKnowledgeStats(),
      listOpsJobs({ kind: 'knowledge_sync', status: 'active', limit: 5 }),
      listOpsJobs({ kind: 'knowledge_sync', status: 'waiting', limit: 5 }),
      listOpsJobs({ kind: 'knowledge_sync', status: 'delayed', limit: 5 }),
    ]);
    const latest = activeJobs.jobs[0] ?? waitingJobs.jobs[0] ?? delayedJobs.jobs[0] ?? null;

    return ok({
      stats,
      latestJob: latest
        ? {
            id: latest.id,
            action: latest.data && typeof latest.data === 'object'
              ? (latest.data as Partial<KnowledgeSyncJobData>).action ?? null
              : null,
            status: latest.status,
            progress: latest.progress,
          }
        : null,
    });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = bodySchema.parse(await request.json().catch(() => ({})));
    if (body.action === 'sync_wiki_full' && body.confirmFullSnapshot !== true) {
      throw new ValidationError('Wiki Full Snapshot requires explicit full-snapshot confirmation.');
    }
    if (body.action === 'sync_wiki_full' && body.wikiNamespaceScope === 'fanon') {
      throw new ValidationError('Fanon full sync is not available from routine Knowledge Sync. Use Fanon Delta + Embed for optional Fanon references.');
    }
    if (body.action === 'sync_wiki_full' && body.wikiLimit && body.wikiLimit > 0) {
      throw new ValidationError('Wiki Full Snapshot cannot run with a row limit. Use an API dry-run/audit for limited crawls, or remove the limit for a complete snapshot.');
    }
    for (const field of PATH_FIELDS) {
      const value = body[field];
      if (value && !isInsideEtlDataDir(value)) {
        throw new ValidationError(`${field} must be a path inside the ${ETL_DATA_DIR} folder, without "..".`);
      }
    }
    const data: KnowledgeSyncJobData = {
      action: body.action,
      wikiDumpPath: body.wikiDumpPath,
      wikiSince: body.wikiSince,
      wikiLimit: body.wikiLimit,
      wikiNamespaceScope: body.wikiNamespaceScope,
      xmlRoot: body.xmlRoot,
      stblPath: body.stblPath,
      batchSize: body.batchSize,
      requestedAt: new Date().toISOString(),
      requestedBy: 'admin',
    };
    const job = await getKnowledgeSyncQueue().add(body.action, data, {
      jobId: `${KNOWLEDGE_SYNC_QUEUE_NAME}-${body.action}-${Date.now()}`,
    });

    return NextResponse.json({
      success: true,
      data: {
        jobId: String((job as { id?: string | number | null }).id ?? ''),
        queueName: KNOWLEDGE_SYNC_QUEUE_NAME,
        action: body.action,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
