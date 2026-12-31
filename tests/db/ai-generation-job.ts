// Runs one job of the workspace AI generation queue through the real BullMQ worker on the TEST Redis, with `/api/chat`
// answered by a fetch stub. Import `./eval-replay-env` before this file.
import type { JobsOptions, Queue } from 'bullmq';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { translations, translationSuggestions, translationVersions } from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { getWorkspaceAiGenerationQueue } from '@/lib/queue';
import { workspaceAiGenerationWorker } from '@/workers/workspace-ai-generation.worker';
import { REPLAY_MODEL } from './eval-replay-env';

/** Runs `run` while the model answers `reply` (null: the service is down). Returns the prompts it was asked. */
export async function withStubbedChat(reply: string | null, run: () => Promise<void>): Promise<string[]> {
  const prompts: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
    if (url.pathname === '/api/embed') {
      const texts = [(JSON.parse(String(init?.body)) as { input: string | string[] }).input].flat();
      return Response.json({ embeddings: texts.map(() => Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, () => 0.5)) });
    }
    if (url.pathname !== '/api/chat' || reply === null) throw new Error('replay: service is down');
    prompts.push((JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[0].content);
    return Response.json({ message: { content: reply } });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
  return prompts;
}

/** Resolves with null when the next job completes, or with its error when its last attempt fails. */
export function nextJobEnd(): Promise<string | null> {
  return new Promise((resolve) => {
    const onCompleted = () => end(null);
    const onFailed: Parameters<typeof workspaceAiGenerationWorker.on<'failed'>>[1] = (job, error) => {
      if (!job || job.attemptsMade >= (job.opts.attempts ?? 1)) end(error.message);
    };
    const end = (result: string | null) => {
      workspaceAiGenerationWorker.off('completed', onCompleted);
      workspaceAiGenerationWorker.off('failed', onFailed);
      resolve(result);
    };
    workspaceAiGenerationWorker.on('completed', onCompleted);
    workspaceAiGenerationWorker.on('failed', onFailed);
  });
}

export async function runGenerationJob(data: Record<string, unknown>, options: JobsOptions = {}): Promise<string | null> {
  const ended = nextJobEnd();
  await (getWorkspaceAiGenerationQueue() as Queue).add('generate-ai-suggestion', data, { attempts: 1, ...options });
  return ended;
}

export async function readRow(translationId: number) {
  const [row] = await db.select().from(translations).where(eq(translations.id, translationId));
  const versions = await db.select().from(translationVersions).where(eq(translationVersions.translationId, translationId));
  const suggestions = await db.select().from(translationSuggestions)
    .where(eq(translationSuggestions.translationId, translationId)).orderBy(asc(translationSuggestions.id));
  return { row, versions, suggestions };
}
